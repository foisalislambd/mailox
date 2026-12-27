use std::collections::HashMap;
use std::sync::{Arc, RwLock};

use axum::{
    body::Body,
    http::{header, Request, StatusCode},
};
use chrono::{Duration, Utc};
use mailox::api::{
    build_router,
    middleware::{API_BODY_LIMIT_BYTES, CSRF_COOKIE_NAME, CSRF_HEADER_NAME, SESSION_COOKIE_NAME},
    AppState,
};
use mailox::autodiscover::AutodiscoverConfig;
use mailox::core::{
    config::GuardConfig,
    engines::{EngineRegistry, MailEnvelope, MailStoreEngine},
    models::{
        AdminRole, AdminUser, ApiKey, HealthStatus, OAuth2Client, QuarantineItem, ServiceHealth,
        Session,
    },
    oauth2::OidcKeyMaterial,
    password::hash_token,
    MailoxConfig, MailoxError,
};
use mailox::db::InMemoryRepository;
use mailox::guard::{BruteForceGuard, InMemoryGuardStore};
use mailox::scheduler::{HealthWatchdog, MetricsRegistry};
use mailox::tls::{AcmeChallengeStore, DynamicSniResolver};
use serde_json::{json, Value};
use tower::ServiceExt;
use uuid::Uuid;

fn test_state() -> AppState {
    let mut cfg = MailoxConfig::default();
    cfg.server.bootstrap_api_key = Some("sec-test-api-key".into());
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

fn assert_security_headers(headers: &axum::http::HeaderMap) {
    assert!(
        headers
            .get(header::STRICT_TRANSPORT_SECURITY)
            .and_then(|v| v.to_str().ok())
            .is_some_and(|v| v.contains("max-age=")),
        "missing Strict-Transport-Security header"
    );
    assert!(
        headers
            .get(header::CONTENT_SECURITY_POLICY)
            .and_then(|v| v.to_str().ok())
            .is_some_and(|v| v.contains("default-src 'self'")),
        "missing Content-Security-Policy header"
    );
    assert_eq!(
        headers
            .get(header::X_CONTENT_TYPE_OPTIONS)
            .and_then(|v| v.to_str().ok()),
        Some("nosniff")
    );
    assert_eq!(
        headers
            .get(header::X_FRAME_OPTIONS)
            .and_then(|v| v.to_str().ok()),
        Some("DENY")
    );
    assert_eq!(
        headers
            .get(header::REFERRER_POLICY)
            .and_then(|v| v.to_str().ok()),
        Some("strict-origin-when-cross-origin")
    );
}

#[tokio::test]
async fn security_headers_applied_to_all_responses() {
    let app = build_router(test_state());

    for uri in [
        "/healthz",
        "/admin",
        "/webmail",
        "/metrics",
        "/api/v1/domains",
    ] {
        let resp = app
            .clone()
            .oneshot(Request::builder().uri(uri).body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_security_headers(resp.headers());
    }
}

#[tokio::test]
async fn csrf_protects_cookie_sessions_while_allowing_bearer_and_api_key() {
    let state = test_state();
    let raw_session = "cookie-session-secret-token";
    state
        .repo
        .upsert_admin(AdminUser {
            username: "cookie-admin".into(),
            password_hash: "unused".into(),
            role: AdminRole::SuperAdmin,
            allowed_domains: Vec::new(),
            acl_permissions: Vec::new(),
            active: true,
            created_at: Utc::now(),
        })
        .await
        .unwrap();
    state
        .repo
        .save_session(Session {
            id: Uuid::new_v4(),
            username: "cookie-admin".into(),
            is_admin: true,
            impersonated_by: None,
            token_hash: hash_token(raw_session),
            created_at: Utc::now(),
            expires_at: Utc::now() + Duration::hours(1),
        })
        .await
        .unwrap();

    let app = build_router(state);

    // 1. Fetch CSRF token endpoint
    let csrf_resp = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/api/v1/csrf-token")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(csrf_resp.status(), StatusCode::OK);
    let set_cookie = csrf_resp
        .headers()
        .get(header::SET_COOKIE)
        .unwrap()
        .to_str()
        .unwrap()
        .to_string();
    assert!(set_cookie.contains(CSRF_COOKIE_NAME));
    assert!(set_cookie.contains("SameSite=Strict"));
    let body_bytes = axum::body::to_bytes(csrf_resp.into_body(), 1024 * 64)
        .await
        .unwrap();
    let csrf_json: Value = serde_json::from_slice(&body_bytes).unwrap();
    let csrf_token = csrf_json["csrf_token"].as_str().unwrap().to_string();
    assert!(csrf_token.len() >= 32);

    // 2. Cookie-authenticated POST without CSRF token -> 403 Forbidden
    let no_csrf = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/v1/domains")
                .header(header::CONTENT_TYPE, "application/json")
                .header(
                    header::COOKIE,
                    format!("{SESSION_COOKIE_NAME}={raw_session}"),
                )
                .body(Body::from(
                    json!({ "domain": "csrf-blocked.example" }).to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(no_csrf.status(), StatusCode::FORBIDDEN);
    assert_security_headers(no_csrf.headers());

    // 3. Cookie-authenticated POST with mismatched CSRF token -> 403 Forbidden
    let bad_csrf = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/v1/domains")
                .header(header::CONTENT_TYPE, "application/json")
                .header(
                    header::COOKIE,
                    format!("{SESSION_COOKIE_NAME}={raw_session}; {CSRF_COOKIE_NAME}={csrf_token}"),
                )
                .header(CSRF_HEADER_NAME, "wrong-csrf-token")
                .body(Body::from(
                    json!({ "domain": "csrf-wrong.example" }).to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(bad_csrf.status(), StatusCode::FORBIDDEN);

    // 4. Cookie-authenticated POST with matching CSRF cookie + header -> 201 Created
    let ok_csrf = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/v1/domains")
                .header(header::CONTENT_TYPE, "application/json")
                .header(
                    header::COOKIE,
                    format!("{SESSION_COOKIE_NAME}={raw_session}; {CSRF_COOKIE_NAME}={csrf_token}"),
                )
                .header(CSRF_HEADER_NAME, &csrf_token)
                .body(Body::from(
                    json!({ "domain": "csrf-ok.example" }).to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(ok_csrf.status(), StatusCode::CREATED);

    // 5. Bearer / X-API-Key POST works cleanly without CSRF token
    let bearer_ok = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/v1/domains")
                .header(header::CONTENT_TYPE, "application/json")
                .header(header::AUTHORIZATION, "Bearer sec-test-api-key")
                .body(Body::from(
                    json!({ "domain": "bearer-ok.example" }).to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(bearer_ok.status(), StatusCode::CREATED);
}

#[tokio::test]
async fn strict_request_body_size_limit_rejects_oversized_payload() {
    let app = build_router(test_state());
    let oversized = vec![b'a'; API_BODY_LIMIT_BYTES + 1024];

    let resp = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/v1/domains")
                .header("x-api-key", "sec-test-api-key")
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(oversized))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::PAYLOAD_TOO_LARGE);
    assert_security_headers(resp.headers());
}

#[tokio::test]
async fn prometheus_metrics_exposes_latency_sessions_bans_watchdog_quarantine_and_backup() {
    let state = test_state();
    state.metrics.set_active_sessions(4);
    state.metrics.record_backup_status(true, 1_766_000_123);
    let _ = state.watchdog.probe_all().await;

    let app = build_router(state);

    // Trigger at least one request so latency histogram is populated
    let _ = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/healthz")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();

    let resp = app
        .oneshot(
            Request::builder()
                .uri("/metrics")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let body = String::from_utf8(
        axum::body::to_bytes(resp.into_body(), 1024 * 1024)
            .await
            .unwrap()
            .to_vec(),
    )
    .unwrap();

    assert!(body.contains("mailox_http_requests_total"));
    assert!(body.contains("mailox_http_request_duration_seconds_bucket{le=\"+Inf\"}"));
    assert!(body.contains("mailox_http_request_duration_seconds_sum"));
    assert!(body.contains("mailox_active_sessions 4"));
    assert!(body.contains("mailox_guard_active_bans 0"));
    assert!(body.contains("mailox_quarantine_items 0"));
    assert!(body.contains("mailox_backup_last_status 1"));
    assert!(body.contains("mailox_backup_last_success_timestamp_seconds 1766000123"));
    assert!(body.contains("mailox_watchdog_service_health{service=\"postgres\"} 1"));
}

// ---------------------------------------------------------------------------
// Backend security fixes: OAuth2 authorize, auth owner checks, RBAC scoping,
// provisioning rollback, brute-force guard feeding.
// ---------------------------------------------------------------------------

const BOOTSTRAP_KEY: &str = "sec-test-api-key";

fn json_req(method: &str, uri: &str, api_key: Option<&str>, body: Option<Value>) -> Request<Body> {
    let mut builder = Request::builder().method(method).uri(uri);
    if let Some(key) = api_key {
        builder = builder.header("x-api-key", key);
    }
    match body {
        Some(value) => builder
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(value.to_string()))
            .unwrap(),
        None => builder.body(Body::empty()).unwrap(),
    }
}

async fn body_json(resp: axum::response::Response) -> Value {
    let bytes = axum::body::to_bytes(resp.into_body(), 1024 * 1024)
        .await
        .unwrap();
    serde_json::from_slice(&bytes).unwrap_or(Value::Null)
}

async fn seed_admin(
    state: &AppState,
    username: &str,
    role: AdminRole,
    domains: &[&str],
    active: bool,
) {
    state
        .repo
        .upsert_admin(AdminUser {
            username: username.into(),
            password_hash: "unused".into(),
            role,
            allowed_domains: domains
                .iter()
                .map(std::string::ToString::to_string)
                .collect(),
            acl_permissions: Vec::new(),
            active,
            created_at: Utc::now(),
        })
        .await
        .unwrap();
}

async fn seed_api_key(state: &AppState, raw_key: &str, owner: &str) {
    state
        .repo
        .save_api_key(ApiKey {
            id: Uuid::new_v4(),
            label: "test key".into(),
            key_hash: hash_token(raw_key),
            owner_username: owner.into(),
            read_only: false,
            active: true,
            created_at: Utc::now(),
            expires_at: None,
            last_used_at: None,
        })
        .await
        .unwrap();
}

async fn seed_session(state: &AppState, raw_token: &str, username: &str, is_admin: bool) {
    state
        .repo
        .save_session(Session {
            id: Uuid::new_v4(),
            username: username.into(),
            is_admin,
            impersonated_by: None,
            token_hash: hash_token(raw_token),
            created_at: Utc::now(),
            expires_at: Utc::now() + Duration::hours(1),
        })
        .await
        .unwrap();
}

#[tokio::test]
async fn oauth2_authorize_requires_identity_and_token_requires_client_secret() {
    let state = test_state();
    // Confidential client (secret on file) + public client (no secret).
    for (client_id, secret_hash) in [
        ("conf-client", hash_token("conf-client-secret")),
        ("public-client", String::new()),
    ] {
        state
            .repo
            .save_oauth2_client(OAuth2Client {
                client_id: client_id.into(),
                client_secret_hash: secret_hash,
                name: client_id.into(),
                redirect_uris: vec!["https://app.example/callback".into()],
                allowed_scopes: vec!["openid".into(), "profile".into(), "email".into()],
                active: true,
                created_at: Utc::now(),
            })
            .await
            .unwrap();
    }
    let app = build_router(state.clone());
    for (uri, body) in [
        ("/api/v1/domains", json!({ "domain": "alpha.test" })),
        (
            "/api/v1/mailboxes",
            json!({
                "local_part": "alice",
                "domain": "alpha.test",
                "password": "alice-password-123"
            }),
        ),
    ] {
        let resp = app
            .clone()
            .oneshot(json_req("POST", uri, Some(BOOTSTRAP_KEY), Some(body)))
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::CREATED, "setup {uri}");
    }
    seed_session(&state, "alice-session-token", "alice@alpha.test", false).await;

    let authorize = |auth: Option<&str>, body: Value| {
        let mut builder = Request::builder()
            .method("POST")
            .uri("/oauth2/authorize")
            .header(header::CONTENT_TYPE, "application/json");
        if let Some(token) = auth {
            builder = builder.header(header::AUTHORIZATION, format!("Bearer {token}"));
        }
        builder.body(Body::from(body.to_string())).unwrap()
    };
    let base_body = |username: &str, scope: &str| {
        json!({
            "client_id": "conf-client",
            "redirect_uri": "https://app.example/callback",
            "username": username,
            "scope": scope
        })
    };

    // Unauthenticated authorize (the old impersonation hole) -> 401.
    let resp = app
        .clone()
        .oneshot(authorize(None, base_body("alice@alpha.test", "openid")))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);

    // Authenticated as alice but naming bob in the body -> 403.
    let resp = app
        .clone()
        .oneshot(authorize(
            Some("alice-session-token"),
            base_body("bob@alpha.test", "openid"),
        ))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::FORBIDDEN);

    // Scope outside the client's allowed_scopes -> 400.
    let resp = app
        .clone()
        .oneshot(authorize(
            Some("alice-session-token"),
            base_body("alice@alpha.test", "openid admin"),
        ))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);

    // Happy path: identity comes from the session.
    let resp = app
        .clone()
        .oneshot(authorize(
            Some("alice-session-token"),
            base_body("alice@alpha.test", "openid profile"),
        ))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let code = body_json(resp).await["code"].as_str().unwrap().to_string();

    // Confidential client: token without / with wrong secret -> 401, and the
    // code is not consumed by those failures.
    for secret in [None, Some("wrong-secret")] {
        let mut body = json!({
            "grant_type": "authorization_code",
            "client_id": "conf-client",
            "code": code,
            "redirect_uri": "https://app.example/callback"
        });
        if let Some(secret) = secret {
            body["client_secret"] = json!(secret);
        }
        let resp = app
            .clone()
            .oneshot(json_req("POST", "/oauth2/token", None, Some(body)))
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);
    }
    let resp = app
        .clone()
        .oneshot(json_req(
            "POST",
            "/oauth2/token",
            None,
            Some(json!({
                "grant_type": "authorization_code",
                "client_id": "conf-client",
                "client_secret": "conf-client-secret",
                "code": code,
                "redirect_uri": "https://app.example/callback"
            })),
        ))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let tokens = body_json(resp).await;
    assert_eq!(tokens["scope"], "openid profile");
    assert!(tokens["id_token"].as_str().is_some());

    // Public client without PKCE: code issues, token exchange refuses.
    let resp = app
        .clone()
        .oneshot(authorize(
            Some("alice-session-token"),
            json!({
                "client_id": "public-client",
                "redirect_uri": "https://app.example/callback",
                "scope": "openid"
            }),
        ))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let public_code = body_json(resp).await["code"].as_str().unwrap().to_string();
    let resp = app
        .oneshot(json_req(
            "POST",
            "/oauth2/token",
            None,
            Some(json!({
                "grant_type": "authorization_code",
                "client_id": "public-client",
                "code": public_code,
                "redirect_uri": "https://app.example/callback"
            })),
        ))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn credentials_with_missing_or_inactive_owner_are_rejected_not_super_admin() {
    let state = test_state();
    // API key whose owner admin row does not exist (old SuperAdmin fallback).
    seed_api_key(&state, "ghost-key", "ghost-admin").await;
    // Inactive admin with API key + session.
    seed_admin(&state, "inactive-admin", AdminRole::SuperAdmin, &[], false).await;
    seed_api_key(&state, "inactive-key", "inactive-admin").await;
    seed_session(&state, "inactive-session", "inactive-admin", true).await;
    // Admin session whose owner row is missing.
    seed_session(&state, "ghost-session", "ghost-admin", true).await;

    let app = build_router(state);
    for credential in [
        "ghost-key",
        "inactive-key",
        "inactive-session",
        "ghost-session",
    ] {
        let resp = app
            .clone()
            .oneshot(json_req("GET", "/api/v1/domains", Some(credential), None))
            .await
            .unwrap();
        assert_eq!(
            resp.status(),
            StatusCode::UNAUTHORIZED,
            "credential {credential} must be rejected"
        );
    }
    // Bootstrap key remains the one ownerless credential.
    let resp = app
        .oneshot(json_req(
            "GET",
            "/api/v1/domains",
            Some(BOOTSTRAP_KEY),
            None,
        ))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
}

#[tokio::test]
async fn domain_admin_rbac_scoping_across_resources() {
    let state = test_state();
    seed_admin(
        &state,
        "alpha_admin",
        AdminRole::DomainAdmin,
        &["alpha.test"],
        true,
    )
    .await;
    seed_api_key(&state, "alpha-admin-key", "alpha_admin").await;
    let alpha = Some("alpha-admin-key");
    let root = Some(BOOTSTRAP_KEY);

    // Queue items: alpha-only, beta-only, mixed recipients.
    let mut queue_ids = Vec::new();
    for recipients in [
        vec!["alice@alpha.test"],
        vec!["bob@beta.test"],
        vec!["alice@alpha.test", "bob@beta.test"],
    ] {
        let id = state
            .engines
            .smtp
            .enqueue_message(MailEnvelope {
                sender: "sender@outside.test".into(),
                recipients: recipients
                    .iter()
                    .map(std::string::ToString::to_string)
                    .collect(),
                raw_rfc5322: b"Subject: hi\r\n\r\nbody\r\n".to_vec(),
            })
            .await
            .unwrap();
        queue_ids.push(id);
    }
    let (q_alpha, q_beta, q_mixed) = (
        queue_ids[0].clone(),
        queue_ids[1].clone(),
        queue_ids[2].clone(),
    );

    let app = build_router(state.clone());
    // Seed domains, mailboxes, aliases, app passwords as SuperAdmin.
    let mut alias_ids = Vec::new();
    let mut app_pw_ids = Vec::new();
    for domain in ["alpha.test", "beta.test"] {
        let resp = app
            .clone()
            .oneshot(json_req(
                "POST",
                "/api/v1/domains",
                root,
                Some(json!({ "domain": domain })),
            ))
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::CREATED);
    }
    for (local, domain) in [("alice", "alpha.test"), ("bob", "beta.test")] {
        let resp = app
            .clone()
            .oneshot(json_req(
                "POST",
                "/api/v1/mailboxes",
                root,
                Some(json!({
                    "local_part": local,
                    "domain": domain,
                    "password": "mailbox-password-123"
                })),
            ))
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::CREATED);
        let resp = app
            .clone()
            .oneshot(json_req(
                "POST",
                "/api/v1/aliases",
                root,
                Some(json!({
                    "address": format!("team@{domain}"),
                    "goto": [format!("{local}@{domain}")],
                    "domain": domain
                })),
            ))
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::CREATED);
        alias_ids.push(body_json(resp).await["id"].as_str().unwrap().to_string());
        let resp = app
            .clone()
            .oneshot(json_req(
                "POST",
                "/api/v1/app-passwords",
                root,
                Some(json!({
                    "mailbox_username": format!("{local}@{domain}"),
                    "label": "phone",
                    "protocols": ["imap"]
                })),
            ))
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::CREATED);
        app_pw_ids.push(
            body_json(resp).await["app_password"]["id"]
                .as_str()
                .unwrap()
                .to_string(),
        );
    }
    let (alias_alpha, alias_beta) = (alias_ids[0].clone(), alias_ids[1].clone());
    let (app_pw_alpha, app_pw_beta) = (app_pw_ids[0].clone(), app_pw_ids[1].clone());

    // Quarantine items for both domains.
    let mut quarantine_ids = Vec::new();
    for recipient in ["alice@alpha.test", "bob@beta.test"] {
        let id = Uuid::new_v4();
        state
            .repo
            .add_quarantine_item(QuarantineItem {
                id,
                queue_id: format!("q-{id}"),
                sender: "spam@outside.test".into(),
                recipient: recipient.into(),
                subject: "spam".into(),
                spam_score: 9.5,
                symbols: Vec::new(),
                action: "quarantine".into(),
                raw_size_bytes: 10,
                released: false,
                raw_message: Some("Subject: spam\r\n\r\nx\r\n".into()),
                created_at: Utc::now(),
            })
            .await
            .unwrap();
        quarantine_ids.push(id);
    }
    let (quar_alpha, quar_beta) = (quarantine_ids[0], quarantine_ids[1]);

    let status =
        |method: &'static str, uri: String, key: Option<&'static str>, body: Option<Value>| {
            let app = app.clone();
            async move {
                app.oneshot(json_req(method, &uri, key, body))
                    .await
                    .unwrap()
                    .status()
            }
        };

    // Mailboxes: list filtered, out-of-scope get/create/delete forbidden.
    let resp = app
        .clone()
        .oneshot(json_req("GET", "/api/v1/mailboxes", alpha, None))
        .await
        .unwrap();
    let listed = body_json(resp).await;
    // alice + auto-created dmarc@alpha.test; nothing from beta.test
    assert_eq!(listed.as_array().unwrap().len(), 2);
    assert!(listed
        .as_array()
        .unwrap()
        .iter()
        .any(|m| m["username"] == "alice@alpha.test"));
    assert!(listed
        .as_array()
        .unwrap()
        .iter()
        .all(|m| m["domain"] == "alpha.test"));
    assert_eq!(
        status(
            "GET",
            "/api/v1/mailboxes?domain=beta.test".into(),
            alpha,
            None
        )
        .await,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        status("GET", "/api/v1/mailboxes/bob@beta.test".into(), alpha, None).await,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        status(
            "POST",
            "/api/v1/mailboxes".into(),
            alpha,
            Some(json!({
                "local_part": "mallory",
                "domain": "beta.test",
                "password": "mailbox-password-123"
            })),
        )
        .await,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        status(
            "DELETE",
            "/api/v1/mailboxes/bob@beta.test".into(),
            alpha,
            None
        )
        .await,
        StatusCode::FORBIDDEN
    );

    // Aliases: list filtered, out-of-scope create/delete forbidden.
    let resp = app
        .clone()
        .oneshot(json_req("GET", "/api/v1/aliases", alpha, None))
        .await
        .unwrap();
    let listed = body_json(resp).await;
    assert_eq!(listed.as_array().unwrap().len(), 1);
    assert_eq!(listed[0]["id"], alias_alpha);
    assert_eq!(
        status(
            "POST",
            "/api/v1/aliases".into(),
            alpha,
            Some(json!({
                "address": "evil@beta.test",
                "goto": ["alice@alpha.test"],
                "domain": "beta.test"
            })),
        )
        .await,
        StatusCode::FORBIDDEN
    );
    // In-scope domain field but out-of-scope address domain is also denied.
    assert_eq!(
        status(
            "POST",
            "/api/v1/aliases".into(),
            alpha,
            Some(json!({
                "address": "evil@beta.test",
                "goto": ["alice@alpha.test"],
                "domain": "alpha.test"
            })),
        )
        .await,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        status(
            "DELETE",
            format!("/api/v1/aliases/{alias_beta}"),
            alpha,
            None
        )
        .await,
        StatusCode::FORBIDDEN
    );

    // Quarantine: list filtered, out-of-scope release/delete forbidden,
    // digest only includes in-scope items.
    let resp = app
        .clone()
        .oneshot(json_req("GET", "/api/v1/quarantine", alpha, None))
        .await
        .unwrap();
    let listed = body_json(resp).await;
    assert_eq!(listed.as_array().unwrap().len(), 1);
    assert_eq!(listed[0]["recipient"], "alice@alpha.test");
    assert_eq!(
        status(
            "POST",
            format!("/api/v1/quarantine/{quar_beta}/release"),
            alpha,
            None,
        )
        .await,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        status(
            "DELETE",
            format!("/api/v1/quarantine/{quar_beta}"),
            alpha,
            None
        )
        .await,
        StatusCode::FORBIDDEN
    );
    let resp = app
        .clone()
        .oneshot(json_req("POST", "/api/v1/quarantine/digest", alpha, None))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    assert_eq!(body_json(resp).await["items_included"], 1);
    let _ = quar_alpha;

    // Bans are global: SuperAdmin only.
    assert_eq!(
        status("GET", "/api/v1/bans".into(), alpha, None).await,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        status(
            "POST",
            "/api/v1/bans".into(),
            alpha,
            Some(json!({ "ip": "203.0.113.7" })),
        )
        .await,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        status("DELETE", "/api/v1/bans/203.0.113.7".into(), alpha, None).await,
        StatusCode::FORBIDDEN
    );

    // Mail queue: list filtered to in-scope recipients, flush SuperAdmin
    // only, delete requires every recipient in scope.
    let resp = app
        .clone()
        .oneshot(json_req("GET", "/api/v1/mailq", alpha, None))
        .await
        .unwrap();
    let listed = body_json(resp).await;
    let listed_ids: Vec<&str> = listed
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|item| item["id"].as_str())
        .collect();
    assert!(listed_ids.contains(&q_alpha.as_str()));
    assert!(listed_ids.contains(&q_mixed.as_str()));
    assert!(!listed_ids.contains(&q_beta.as_str()));
    assert_eq!(
        status("POST", "/api/v1/mailq/flush".into(), alpha, None).await,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        status("DELETE", format!("/api/v1/mailq/{q_beta}"), alpha, None).await,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        status("DELETE", format!("/api/v1/mailq/{q_mixed}"), alpha, None).await,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        status("DELETE", format!("/api/v1/mailq/{q_alpha}"), alpha, None).await,
        StatusCode::NO_CONTENT
    );

    // App passwords: list filtered, out-of-scope list/verify/delete denied.
    let resp = app
        .clone()
        .oneshot(json_req("GET", "/api/v1/app-passwords", alpha, None))
        .await
        .unwrap();
    let listed = body_json(resp).await;
    assert_eq!(listed.as_array().unwrap().len(), 1);
    assert_eq!(listed[0]["id"], app_pw_alpha);
    assert_eq!(
        status(
            "GET",
            "/api/v1/app-passwords?mailbox=bob@beta.test".into(),
            alpha,
            None,
        )
        .await,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        status(
            "POST",
            "/api/v1/app-passwords/verify".into(),
            alpha,
            Some(json!({
                "mailbox_username": "bob@beta.test",
                "protocol": "imap",
                "secret": "whatever"
            })),
        )
        .await,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        status(
            "DELETE",
            format!("/api/v1/app-passwords/{app_pw_beta}"),
            alpha,
            None,
        )
        .await,
        StatusCode::FORBIDDEN
    );

    // Domain delete requires SuperAdmin even for the domain's own admin.
    assert_eq!(
        status("DELETE", "/api/v1/domains/alpha.test".into(), alpha, None).await,
        StatusCode::FORBIDDEN
    );
    // SuperAdmin is unaffected.
    assert_eq!(
        status("DELETE", "/api/v1/domains/beta.test".into(), root, None).await,
        StatusCode::NO_CONTENT
    );
}

struct FailingMailStore;

#[async_trait::async_trait]
impl MailStoreEngine for FailingMailStore {
    fn name(&self) -> &'static str {
        "failing-store"
    }
    async fn health(&self) -> ServiceHealth {
        ServiceHealth {
            name: self.name().into(),
            status: HealthStatus::Unhealthy,
            detail: "down".into(),
            checked_at: Utc::now(),
        }
    }
    async fn provision_mailbox(
        &self,
        _email: &str,
        _quota_bytes: i64,
        _password: Option<&str>,
    ) -> mailox::core::Result<()> {
        Err(MailoxError::Engine {
            engine: "dovecrate".into(),
            message: "connection refused".into(),
        })
    }
    async fn delete_mailbox(&self, _email: &str) -> mailox::core::Result<()> {
        Ok(())
    }
    async fn mailbox_usage_bytes(&self, _email: &str) -> mailox::core::Result<i64> {
        Ok(0)
    }
    async fn deliver_lmtp(
        &self,
        _recipient: &str,
        _raw_message: &[u8],
    ) -> mailox::core::Result<()> {
        Ok(())
    }
}

#[tokio::test]
async fn mailbox_create_provision_failure_rolls_back_with_502() {
    let mut state = test_state();
    state.engines.store = Arc::new(FailingMailStore);
    let app = build_router(state);

    let resp = app
        .clone()
        .oneshot(json_req(
            "POST",
            "/api/v1/domains",
            Some(BOOTSTRAP_KEY),
            Some(json!({ "domain": "alpha.test" })),
        ))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);

    let resp = app
        .clone()
        .oneshot(json_req(
            "POST",
            "/api/v1/mailboxes",
            Some(BOOTSTRAP_KEY),
            Some(json!({
                "local_part": "alice",
                "domain": "alpha.test",
                "password": "alice-password-123"
            })),
        ))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_GATEWAY);
    let body = body_json(resp).await;
    assert!(
        body["error"]
            .as_str()
            .unwrap()
            .contains("provisioning failed"),
        "502 body should explain the failure: {body}"
    );

    // The database row was rolled back.
    let resp = app
        .clone()
        .oneshot(json_req(
            "GET",
            "/api/v1/mailboxes/alice@alpha.test",
            Some(BOOTSTRAP_KEY),
            None,
        ))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::NOT_FOUND);

    // The failure was audit-logged, not swallowed.
    let resp = app
        .oneshot(json_req(
            "GET",
            "/api/v1/audit-logs?limit=10",
            Some(BOOTSTRAP_KEY),
            None,
        ))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let logs = body_json(resp).await;
    assert!(
        logs.as_array()
            .unwrap()
            .iter()
            .any(|entry| entry["action"] == "mailbox.create.provision_failed"),
        "audit log should record the provisioning failure: {logs}"
    );
}

#[tokio::test]
async fn auth_failures_feed_guard_and_banned_ip_is_rejected() {
    let mut state = test_state();
    state.guard = Arc::new(
        BruteForceGuard::new(
            GuardConfig {
                enabled: true,
                max_failures: 3,
                window_secs: 600,
                ban_duration_secs: 3600,
                whitelist_cidrs: Vec::new(),
                ..GuardConfig::default()
            },
            Arc::new(InMemoryGuardStore::new()),
        )
        .unwrap(),
    );
    let app = build_router(state);
    let attacker: std::net::SocketAddr = "203.0.113.9:4242".parse().unwrap();

    let from_ip = |key: &str| {
        Request::builder()
            .method("GET")
            .uri("/api/v1/domains")
            .header("x-api-key", key)
            .extension(axum::extract::ConnectInfo(attacker))
            .body(Body::empty())
            .unwrap()
    };

    for attempt in 1..=3 {
        let resp = app.clone().oneshot(from_ip("guessed-key")).await.unwrap();
        assert_eq!(resp.status(), StatusCode::UNAUTHORIZED, "attempt {attempt}");
    }
    // Threshold reached: even the valid bootstrap key is refused from the
    // banned IP (429), while other/no-IP requests still work.
    let resp = app.clone().oneshot(from_ip(BOOTSTRAP_KEY)).await.unwrap();
    assert_eq!(resp.status(), StatusCode::TOO_MANY_REQUESTS);

    let resp = app
        .oneshot(json_req(
            "GET",
            "/api/v1/domains",
            Some(BOOTSTRAP_KEY),
            None,
        ))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
}
