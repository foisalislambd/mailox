//! Webmail attachment upload/download proxy (`/api/v1/webmail/upload`,
//! `/api/v1/webmail/download/{blob_id}/{name}`) against a mock dovecrate.
//!
//! Contract under test:
//! - Upload forwards raw bytes + Content-Type to
//!   `POST /jmap/upload/{account}/` with Bearer service secret +
//!   `X-Dovecrate-Account`, account pinned to the signed-in mailbox, and
//!   returns dovecrate's `{blobId, size, type}` JSON. Bodies over the
//!   normal 1 MiB API limit are accepted on this route only; over
//!   25 MiB is a 413 JSON error.
//! - Download streams `GET /jmap/download/{account}/{blobId}/{name}`
//!   back with content-type + sanitized attachment disposition;
//!   `?inline=1` is honoured for images only.
//! - Unauthenticated -> 401, no mailbox -> 403, engines not live -> 503.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, RwLock};

use axum::{
    body::Body,
    http::{Request, StatusCode},
};
use mailox::api::{build_router, AppState};
use mailox::autodiscover::AutodiscoverConfig;
use mailox::core::{
    config::GuardConfig, engines::EngineRegistry, models::CreateMailbox, oauth2::OidcKeyMaterial,
    password::hash_password, MailoxConfig,
};
use mailox::db::InMemoryRepository;
use mailox::guard::{BruteForceGuard, InMemoryGuardStore};
use mailox::scheduler::{HealthWatchdog, MetricsRegistry};
use mailox::tls::{AcmeChallengeStore, DynamicSniResolver};
use serde_json::{json, Value};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tower::ServiceExt;

const BOOTSTRAP_KEY: &str = "attachment-test-bootstrap-key";
const CSRF: &str = "attachment-test-csrf";
const SECRET: &str = "attachment-test-service-secret";

#[derive(Debug, Clone)]
struct Captured {
    method: String,
    path: String,
    authorization: String,
    account: String,
    content_type: String,
    body: Vec<u8>,
}

/// Minimal mock dovecrate: records requests, answers upload/download.
async fn spawn_mock_dovecrate() -> (String, Arc<Mutex<Vec<Captured>>>) {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let captured = Arc::new(Mutex::new(Vec::new()));
    let sink = captured.clone();
    tokio::spawn(async move {
        loop {
            let Ok((mut sock, _)) = listener.accept().await else {
                return;
            };
            let sink = sink.clone();
            tokio::spawn(async move {
                let mut buf = Vec::new();
                let mut chunk = [0u8; 16384];
                let header_end = loop {
                    let n = sock.read(&mut chunk).await.unwrap_or(0);
                    if n == 0 {
                        return;
                    }
                    buf.extend_from_slice(&chunk[..n]);
                    if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                        break pos + 4;
                    }
                };
                let head = String::from_utf8_lossy(&buf[..header_end]).to_string();
                let mut lines = head.lines();
                let request_line = lines.next().unwrap_or_default().to_string();
                let mut parts = request_line.split_whitespace();
                let method = parts.next().unwrap_or_default().to_string();
                let path = parts.next().unwrap_or_default().to_string();
                let header = |name: &str| -> String {
                    head.lines()
                        .find_map(|l| {
                            let (k, v) = l.split_once(':')?;
                            k.trim()
                                .eq_ignore_ascii_case(name)
                                .then(|| v.trim().to_string())
                        })
                        .unwrap_or_default()
                };
                let content_length: usize = header("content-length").parse().unwrap_or(0);
                let mut body = buf[header_end..].to_vec();
                while body.len() < content_length {
                    let n = sock.read(&mut chunk).await.unwrap_or(0);
                    if n == 0 {
                        break;
                    }
                    body.extend_from_slice(&chunk[..n]);
                }
                body.truncate(content_length);
                sink.lock().unwrap().push(Captured {
                    method: method.clone(),
                    path: path.clone(),
                    authorization: header("authorization"),
                    account: header("x-dovecrate-account"),
                    content_type: header("content-type"),
                    body: body.clone(),
                });

                let (status, ctype, payload): (&str, &str, Vec<u8>) =
                    if method == "POST" && path.starts_with("/jmap/upload/") {
                        (
                            "201 Created",
                            "application/json",
                            json!({
                                "accountId": "alice@example.com",
                                "blobId": "uploaded-blob-1",
                                "type": header("content-type"),
                                "size": body.len(),
                            })
                            .to_string()
                            .into_bytes(),
                        )
                    } else if method == "GET" && path.contains("/msg-42:att-0/") {
                        ("200 OK", "image/png", b"\x89PNG-fake-image-bytes".to_vec())
                    } else if method == "GET" && path.contains("/msg-42:att-1/") {
                        ("200 OK", "text/html", b"<script>alert(1)</script>".to_vec())
                    } else {
                        (
                            "404 Not Found",
                            "application/json",
                            json!({ "error": "not found" }).to_string().into_bytes(),
                        )
                    };
                let resp = format!(
                    "HTTP/1.1 {status}\r\ncontent-type: {ctype}\r\ncontent-length: {}\r\nconnection: close\r\n\r\n",
                    payload.len()
                );
                let _ = sock.write_all(resp.as_bytes()).await;
                let _ = sock.write_all(&payload).await;
                let _ = sock.shutdown().await;
            });
        }
    });
    (format!("http://{addr}"), captured)
}

fn test_state(dovecrate_url: &str, live: bool) -> AppState {
    let mut cfg = MailoxConfig::default();
    cfg.server.bootstrap_api_key = Some(BOOTSTRAP_KEY.into());
    cfg.engines.live_mode = live;
    cfg.engines.dovecrate_jmap_url = dovecrate_url.into();
    cfg.engines.dovecrate_jmap_service_secret = Some(SECRET.into());
    let repo = Arc::new(InMemoryRepository::new());
    let guard = Arc::new(
        BruteForceGuard::new(GuardConfig::default(), Arc::new(InMemoryGuardStore::new())).unwrap(),
    );
    let metrics = Arc::new(MetricsRegistry::new());
    let engines = EngineRegistry::noop();
    let watchdog = Arc::new(HealthWatchdog::new(
        repo.clone(),
        guard.clone(),
        engines.clone(),
        metrics.clone(),
    ));
    AppState {
        config: Arc::new(cfg),
        repo,
        guard,
        acme_challenges: Arc::new(AcmeChallengeStore::new()),
        sni_resolver: Arc::new(DynamicSniResolver::new()),
        oidc_keys: Arc::new(OidcKeyMaterial::generate()),
        webauthn_challenges: Arc::new(RwLock::new(HashMap::new())),
        provisioner: mailox::core::provisioning::Provisioner::disabled(),
        engines,
        watchdog,
        metrics,
        autodiscover: AutodiscoverConfig::default(),
        pending_oidc: Arc::new(RwLock::new(HashMap::new())),
        sync_cancels: Arc::new(RwLock::new(HashMap::new())),
    }
}

async fn seeded_app(live: bool) -> (axum::Router, Arc<Mutex<Vec<Captured>>>, String) {
    let (url, captured) = spawn_mock_dovecrate().await;
    let state = test_state(&url, live);
    state
        .repo
        .create_domain(serde_json::from_value(json!({ "domain": "example.com" })).unwrap())
        .await
        .unwrap();
    state
        .repo
        .create_mailbox(
            CreateMailbox {
                local_part: "alice".into(),
                domain: "example.com".into(),
                display_name: "Alice".into(),
                password: "mailbox-password-123".into(),
                quota_bytes: 0,
                active: true,
            },
            hash_password("mailbox-password-123").unwrap(),
        )
        .await
        .unwrap();
    let app = build_router(state);

    // Mailbox browser session, like the panel.
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/v1/auth/login")
                .header("content-type", "application/json")
                .body(Body::from(
                    json!({ "username": "alice@example.com", "password": "mailbox-password-123" })
                        .to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK, "mailbox login");
    let session = resp
        .headers()
        .get("set-cookie")
        .expect("set-cookie")
        .to_str()
        .unwrap()
        .split(';')
        .next()
        .unwrap()
        .trim()
        .strip_prefix("mailox_session=")
        .expect("session cookie")
        .to_string();
    (app, captured, session)
}

fn browser_req(method: &str, uri: &str, session: &str) -> axum::http::request::Builder {
    Request::builder()
        .method(method)
        .uri(uri)
        .header(
            "cookie",
            format!("mailox_session={session}; mailox_csrf={CSRF}"),
        )
        .header("x-csrf-token", CSRF)
}

async fn read_json(resp: axum::response::Response) -> Value {
    let bytes = axum::body::to_bytes(resp.into_body(), 4 * 1024 * 1024)
        .await
        .unwrap();
    serde_json::from_slice(&bytes).unwrap_or(Value::Null)
}

#[tokio::test]
async fn upload_forwards_raw_bytes_over_1mib_and_returns_blob_json() {
    let (app, captured, session) = seeded_app(true).await;
    // 2 MiB: over the normal 1 MiB API body limit, under the 25 MiB cap.
    let payload = vec![0xABu8; 2 * 1024 * 1024];
    let resp = app
        .oneshot(
            browser_req("POST", "/api/v1/webmail/upload", &session)
                .header("content-type", "application/pdf")
                .body(Body::from(payload.clone()))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);
    let body = read_json(resp).await;
    assert_eq!(body["blobId"], "uploaded-blob-1");
    assert_eq!(body["size"], payload.len());
    assert_eq!(body["type"], "application/pdf");

    let seen = captured.lock().unwrap();
    assert_eq!(seen.len(), 1);
    let req = &seen[0];
    assert_eq!(req.method, "POST");
    assert_eq!(req.path, "/jmap/upload/alice@example.com/");
    assert_eq!(req.authorization, format!("Bearer {SECRET}"));
    assert_eq!(req.account, "alice@example.com");
    assert_eq!(req.content_type, "application/pdf");
    assert_eq!(req.body, payload);
}

#[tokio::test]
async fn upload_over_25mib_is_413_json_and_never_reaches_dovecrate() {
    let (app, captured, session) = seeded_app(true).await;
    let payload = vec![0u8; 25 * 1024 * 1024 + 1];
    let resp = app
        .oneshot(
            browser_req("POST", "/api/v1/webmail/upload", &session)
                .header("content-type", "application/octet-stream")
                .body(Body::from(payload))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::PAYLOAD_TOO_LARGE);
    let body = read_json(resp).await;
    assert_eq!(body["error"], "attachment_too_large");
    assert!(captured.lock().unwrap().is_empty());
}

#[tokio::test]
async fn upload_requires_mailbox_session_and_live_engines() {
    let (app, _captured, session) = seeded_app(true).await;
    // No credentials at all.
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/v1/webmail/upload")
                .header("content-type", "text/plain")
                .body(Body::from("hi"))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);
    // Bootstrap admin key: authenticated, but no mailbox.
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/v1/webmail/upload")
                .header("x-api-key", BOOTSTRAP_KEY)
                .header("content-type", "text/plain")
                .body(Body::from("hi"))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::FORBIDDEN);
    // Cookie POST without CSRF token is rejected by the middleware.
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/v1/webmail/upload")
                .header("cookie", format!("mailox_session={session}"))
                .header("content-type", "text/plain")
                .body(Body::from("hi"))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::FORBIDDEN);

    // Engines not live -> honest 503.
    let (app, _c, session) = seeded_app(false).await;
    let resp = app
        .oneshot(
            browser_req("POST", "/api/v1/webmail/upload", &session)
                .header("content-type", "text/plain")
                .body(Body::from("hi"))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::SERVICE_UNAVAILABLE);
}

#[tokio::test]
async fn other_api_routes_keep_the_1mib_body_limit() {
    let (app, _captured, session) = seeded_app(true).await;
    let big = json!({ "whoami": true, "pad": "x".repeat(2 * 1024 * 1024) }).to_string();
    let resp = app
        .oneshot(
            browser_req("POST", "/api/v1/webmail/jmap", &session)
                .header("content-type", "application/json")
                .body(Body::from(big))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::PAYLOAD_TOO_LARGE);
}

#[tokio::test]
async fn download_streams_bytes_with_sanitized_disposition() {
    let (app, captured, session) = seeded_app(true).await;
    let resp = app
        .clone()
        .oneshot(
            browser_req(
                "GET",
                "/api/v1/webmail/download/msg-42%3Aatt-0/my%20photo.png",
                &session,
            )
            .body(Body::empty())
            .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    assert_eq!(resp.headers().get("content-type").unwrap(), "image/png");
    let disposition = resp
        .headers()
        .get("content-disposition")
        .unwrap()
        .to_str()
        .unwrap()
        .to_string();
    assert!(
        disposition.starts_with("attachment; filename=\"my photo.png\""),
        "{disposition}"
    );
    assert_eq!(
        resp.headers().get("x-content-type-options").unwrap(),
        "nosniff"
    );
    let bytes = axum::body::to_bytes(resp.into_body(), 1024 * 1024)
        .await
        .unwrap();
    assert_eq!(&bytes[..], b"\x89PNG-fake-image-bytes");

    let seen = captured.lock().unwrap();
    assert_eq!(seen.len(), 1);
    assert_eq!(seen[0].method, "GET");
    assert_eq!(
        seen[0].path,
        "/jmap/download/alice@example.com/msg-42:att-0/my%20photo.png"
    );
    assert_eq!(seen[0].authorization, format!("Bearer {SECRET}"));
    assert_eq!(seen[0].account, "alice@example.com");
}

#[tokio::test]
async fn download_inline_only_for_images_and_missing_blob_is_404() {
    let (app, _captured, session) = seeded_app(true).await;
    // Image + inline=1 -> inline (reader preview).
    let resp = app
        .clone()
        .oneshot(
            browser_req(
                "GET",
                "/api/v1/webmail/download/msg-42%3Aatt-0/photo.png?inline=1",
                &session,
            )
            .body(Body::empty())
            .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    assert!(resp
        .headers()
        .get("content-disposition")
        .unwrap()
        .to_str()
        .unwrap()
        .starts_with("inline;"));

    // HTML + inline=1 -> forced download, never inline on the panel origin.
    let resp = app
        .clone()
        .oneshot(
            browser_req(
                "GET",
                "/api/v1/webmail/download/msg-42%3Aatt-1/evil.html?inline=1",
                &session,
            )
            .body(Body::empty())
            .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    assert!(resp
        .headers()
        .get("content-disposition")
        .unwrap()
        .to_str()
        .unwrap()
        .starts_with("attachment;"));

    // Unknown blob -> 404 JSON.
    let resp = app
        .oneshot(
            browser_req(
                "GET",
                "/api/v1/webmail/download/nope%3Aatt-9/x.bin",
                &session,
            )
            .body(Body::empty())
            .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::NOT_FOUND);
    assert_eq!(read_json(resp).await["error"], "attachment_not_found");
}
