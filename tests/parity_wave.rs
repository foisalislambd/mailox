//! Parity-wave integration tests: firewall desired state, OAuth2/OIDC
//! provider completion (form token endpoint, Basic auth, refresh
//! rotation, browser authorize redirect), SNI status, log tail/SSE,
//! external IdP info + LDAP login against a mock directory, sync jobs,
//! mailbox templates, per-user spam settings + engine contract, and
//! honest backup-restore applied counts.

use std::collections::HashMap;
use std::sync::{Arc, RwLock};

use axum::{
    body::Body,
    http::{Request, StatusCode},
};
use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use mailox::api::{build_router, AppState};
use mailox::autodiscover::AutodiscoverConfig;
use mailox::core::{
    config::GuardConfig, engines::EngineRegistry, oauth2::OidcKeyMaterial, MailoxConfig,
};
use mailox::db::InMemoryRepository;
use mailox::guard::{BruteForceGuard, InMemoryGuardStore};
use mailox::scheduler::{HealthWatchdog, MetricsRegistry};
use mailox::tls::{AcmeChallengeStore, DynamicSniResolver};
use serde_json::{json, Value};
use tower::ServiceExt;

const KEY: &str = "test-bootstrap-key";

fn test_state() -> AppState {
    let mut cfg = MailoxConfig::default();
    cfg.server.bootstrap_api_key = Some(KEY.into());
    cfg.server.public_url = "https://mail.example.com".into();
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

async fn read_json(resp: axum::response::Response) -> Value {
    let bytes = axum::body::to_bytes(resp.into_body(), 4 * 1024 * 1024)
        .await
        .unwrap();
    serde_json::from_slice(&bytes).unwrap_or(Value::Null)
}

fn req(method: &str, uri: &str, body: Option<Value>) -> Request<Body> {
    let mut builder = Request::builder()
        .method(method)
        .uri(uri)
        .header("x-api-key", KEY);
    if let Some(json_body) = body {
        builder = builder.header("content-type", "application/json");
        builder.body(Body::from(json_body.to_string())).unwrap()
    } else {
        builder.body(Body::empty()).unwrap()
    }
}

async fn seed_domain_mailbox(app: &axum::Router) {
    let resp = app
        .clone()
        .oneshot(req(
            "POST",
            "/api/v1/domains",
            Some(json!({"domain": "example.com"})),
        ))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);
    let resp = app
        .clone()
        .oneshot(req(
            "POST",
            "/api/v1/mailboxes",
            Some(json!({
                "local_part": "alice", "domain": "example.com",
                "display_name": "Alice", "password": "correct-horse-1",
                "quota_bytes": 1_073_741_824i64, "active": true
            })),
        ))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);
}

#[tokio::test]
async fn firewall_desired_state_endpoint() {
    let mut state = test_state();
    // Enable firewall bans in config.
    let mut cfg = (*state.config).clone();
    cfg.guard.firewall_enabled = true;
    state.config = Arc::new(cfg);
    let app = build_router(state);
    // Ban an attacker IP and a loopback (withheld from firewall).
    for ip in ["203.0.113.7", "127.0.0.1"] {
        let resp = app
            .clone()
            .oneshot(req(
                "POST",
                "/api/v1/bans",
                Some(json!({"ip": ip, "service": "smtp", "duration_secs": 3600})),
            ))
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::CREATED, "ban {ip}");
    }
    let resp = app
        .clone()
        .oneshot(req("GET", "/api/v1/bans/firewall", None))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let body = read_json(resp).await;
    assert_eq!(body["enabled"], true);
    assert_eq!(body["table"], "mailox");
    assert_eq!(body["bans"].as_array().unwrap().len(), 1);
    assert_eq!(body["bans"][0]["ip"], "203.0.113.7");
    assert_eq!(body["withheld"], 1);

    // nft preview renders only mailox's own table.
    let resp = app
        .clone()
        .oneshot(req("GET", "/api/v1/bans/firewall?format=nft", None))
        .await
        .unwrap();
    let bytes = axum::body::to_bytes(resp.into_body(), 65536).await.unwrap();
    let script = String::from_utf8(bytes.to_vec()).unwrap();
    assert!(script.contains("table inet mailox {"));
    assert!(script.contains("203.0.113.7 timeout"));
    assert!(!script.contains("flush"));
}

#[tokio::test]
async fn oauth2_form_token_basic_auth_and_refresh_rotation() {
    let app = build_router(test_state());
    seed_domain_mailbox(&app).await;
    // Create a confidential client.
    let resp = app
        .clone()
        .oneshot(req(
            "POST",
            "/api/v1/oauth2/clients",
            Some(json!({
                "name": "Test App",
                "redirect_uris": ["https://app.example.com/callback"],
                "allowed_scopes": ["openid", "profile", "email"]
            })),
        ))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);
    let created = read_json(resp).await;
    let client_id = created["client"]["client_id"].as_str().unwrap().to_string();
    let client_secret = created["client_secret"].as_str().unwrap().to_string();

    // Authorize as bootstrap admin (JSON panel flow).
    let resp = app
        .clone()
        .oneshot(req(
            "POST",
            "/oauth2/authorize",
            Some(json!({
                "client_id": client_id,
                "redirect_uri": "https://app.example.com/callback",
                "scope": "openid email",
                "state": "xyz"
            })),
        ))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let code = read_json(resp).await["code"].as_str().unwrap().to_string();

    // Token exchange: form-encoded + client_secret_basic (RFC 6749).
    let basic = B64.encode(format!("{client_id}:{client_secret}"));
    let form = format!(
        "grant_type=authorization_code&code={code}&redirect_uri=https%3A%2F%2Fapp.example.com%2Fcallback"
    );
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/oauth2/token")
                .header("content-type", "application/x-www-form-urlencoded")
                .header("authorization", format!("Basic {basic}"))
                .body(Body::from(form))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let tokens = read_json(resp).await;
    let access = tokens["access_token"].as_str().unwrap().to_string();
    let refresh = tokens["refresh_token"].as_str().unwrap().to_string();
    assert!(tokens["id_token"]
        .as_str()
        .is_some_and(|t| t.matches('.').count() == 2));

    // Userinfo is scope-gated: email present, name absent (no profile).
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/oauth2/userinfo")
                .header("authorization", format!("Bearer {access}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let info = read_json(resp).await;
    assert_eq!(info["sub"], "bootstrap-admin");
    assert!(info.get("name").is_none());

    // Refresh rotates: new pair issued, old refresh token dead.
    let form = format!("grant_type=refresh_token&refresh_token={refresh}&client_id={client_id}&client_secret={client_secret}");
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/oauth2/token")
                .header("content-type", "application/x-www-form-urlencoded")
                .body(Body::from(form.clone()))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let rotated = read_json(resp).await;
    assert_ne!(rotated["refresh_token"].as_str().unwrap(), refresh);
    // Reusing the old refresh token fails.
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/oauth2/token")
                .header("content-type", "application/x-www-form-urlencoded")
                .body(Body::from(form))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);

    // Discovery advertises the completed surface.
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/.well-known/openid-configuration")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    let discovery = read_json(resp).await;
    assert_eq!(
        discovery["authorization_endpoint"],
        "https://mail.example.com/oauth2/authorize"
    );
    assert!(discovery["claims_supported"]
        .as_array()
        .unwrap()
        .iter()
        .any(|c| c == "email"));
}

#[tokio::test]
async fn oauth2_browser_authorize_redirects_to_login_when_signed_out() {
    let app = build_router(test_state());
    let resp = app
        .oneshot(
            Request::builder()
                .uri("/oauth2/authorize?response_type=code&client_id=mlx_x&redirect_uri=https%3A%2F%2Fapp.example.com%2Fcb&scope=openid&state=s1")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert!(resp.status().is_redirection());
    let location = resp.headers()["location"].to_str().unwrap();
    assert!(location.starts_with("/login?next="), "{location}");
}

#[tokio::test]
async fn logs_tail_and_stream_are_redacted() {
    let tmp = tempfile::tempdir().unwrap();
    let log_path = tmp.path().join("mailox.log");
    std::fs::write(
        &log_path,
        "boot ok\nlogin password=hunter2 token=abc123\nready\n",
    )
    .unwrap();
    let mut state = test_state();
    let mut cfg = (*state.config).clone();
    cfg.logs.sources.clear();
    cfg.logs.sources.insert("mailox".into(), log_path.clone());
    state.config = Arc::new(cfg);
    let app = build_router(state);

    let resp = app
        .clone()
        .oneshot(req("GET", "/api/v1/logs", None))
        .await
        .unwrap();
    let sources = read_json(resp).await;
    assert_eq!(sources[0]["name"], "mailox");
    assert_eq!(sources[0]["available"], true);

    let resp = app
        .clone()
        .oneshot(req("GET", "/api/v1/logs/mailox?lines=10", None))
        .await
        .unwrap();
    let body = read_json(resp).await;
    let lines = body["lines"].as_array().unwrap();
    assert_eq!(lines.len(), 3);
    assert_eq!(lines[1], "login password=[redacted] token=[redacted]");

    // Unknown source is a 404, never arbitrary file access.
    let resp = app
        .clone()
        .oneshot(req("GET", "/api/v1/logs/etc-passwd", None))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::NOT_FOUND);

    // SSE stream delivers the initial tail as events.
    let resp = app
        .clone()
        .oneshot(req("GET", "/api/v1/logs/mailox/stream?lines=2", None))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    assert_eq!(resp.headers()["content-type"], "text/event-stream");
    let mut body = resp.into_body();
    let frame = tokio::time::timeout(
        std::time::Duration::from_secs(5),
        http_body_util::BodyExt::frame(&mut body),
    )
    .await
    .expect("frame in time")
    .expect("frame")
    .expect("ok frame");
    let data = frame.into_data().expect("data frame");
    let text = String::from_utf8(data.to_vec()).unwrap();
    assert!(text.contains("event: line"), "{text}");
    assert!(!text.contains("hunter2"), "{text}");
}

#[tokio::test]
async fn spam_settings_templates_sync_jobs_and_contract() {
    let app = build_router(test_state());
    seed_domain_mailbox(&app).await;

    // Per-mailbox spam settings with inheritance.
    let resp = app
        .clone()
        .oneshot(req(
            "PUT",
            "/api/v1/spam-settings/example.com",
            Some(json!({"reject_threshold": 20.0})),
        ))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let resp = app
        .clone()
        .oneshot(req(
            "PUT",
            "/api/v1/spam-settings/alice@example.com",
            Some(json!({"reject_threshold": 8.0, "greylist_enabled": false})),
        ))
        .await
        .unwrap();
    let view = read_json(resp).await;
    assert_eq!(view["effective"]["reject_threshold"], 8.0);
    assert_eq!(view["effective"]["greylist_enabled"], false);

    // Invalid ordering rejected.
    let resp = app
        .clone()
        .oneshot(req(
            "PUT",
            "/api/v1/spam-settings/alice@example.com",
            Some(json!({"reject_threshold": 5.0, "add_header_threshold": 9.0})),
        ))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);

    // Engine contract carries resolved scopes.
    let resp = app
        .clone()
        .oneshot(req("GET", "/api/v1/engine-contract/spam-routing", None))
        .await
        .unwrap();
    let contract = read_json(resp).await;
    assert_eq!(contract["version"], 1);
    assert_eq!(
        contract["scopes"]["alice@example.com"]["reject_threshold"],
        8.0
    );
    assert_eq!(contract["scopes"]["example.com"]["reject_threshold"], 20.0);

    // Mailbox template + apply.
    let resp = app
        .clone()
        .oneshot(req(
            "POST",
            "/api/v1/mailbox-templates",
            Some(json!({
                "name": "Standard user",
                "quota_bytes": 2_147_483_648i64,
                "spam": {"reject_threshold": 12.0},
                "sieve_filters": [{
                    "name": "Junk rule", "priority": 1, "active": true,
                    "match_field": "subject", "match_type": "contains",
                    "match_value": "[SPAM]",
                    "action_type": "fileinto", "action_value": "Junk"
                }]
            })),
        ))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);
    let template = read_json(resp).await;
    let template_id = template["id"].as_str().unwrap().to_string();
    let resp = app
        .clone()
        .oneshot(req(
            "POST",
            &format!("/api/v1/mailbox-templates/{template_id}/apply"),
            Some(json!({
                "local_part": "bob", "domain": "example.com",
                "password": "correct-horse-2", "display_name": "Bob"
            })),
        ))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);
    let mailbox = read_json(resp).await;
    assert_eq!(mailbox["username"], "bob@example.com");
    assert_eq!(mailbox["quota_bytes"], 2_147_483_648i64);
    // Template spam settings landed on the new mailbox.
    let resp = app
        .clone()
        .oneshot(req("GET", "/api/v1/spam-settings/bob@example.com", None))
        .await
        .unwrap();
    let view = read_json(resp).await;
    assert_eq!(view["settings"]["reject_threshold"], 12.0);

    // Sync job CRUD; storing a password without MAILOX_SYNC_SECRET fails loudly.
    let resp = app
        .clone()
        .oneshot(req(
            "POST",
            "/api/v1/sync-jobs",
            Some(json!({
                "mailbox": "alice@example.com",
                "source_host": "imap.old.example",
                "source_username": "alice@old.example",
                "source_password": "secret"
            })),
        ))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
    let resp = app
        .clone()
        .oneshot(req(
            "POST",
            "/api/v1/sync-jobs",
            Some(json!({
                "mailbox": "alice@example.com",
                "source_host": "imap.old.example",
                "source_username": "alice@old.example"
            })),
        ))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);
    let job = read_json(resp).await;
    assert_eq!(job["status"], "idle");
    assert_eq!(job["has_stored_password"], false);
    // Run without passwords is a validation error, not a silent no-op.
    let job_id = job["id"].as_str().unwrap();
    let resp = app
        .clone()
        .oneshot(req(
            "POST",
            &format!("/api/v1/sync-jobs/{job_id}/run"),
            Some(json!({})),
        ))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn sni_status_and_external_auth_info() {
    let app = build_router(test_state());
    let resp = app
        .clone()
        .oneshot(req("GET", "/api/v1/tls/sni", None))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let body = read_json(resp).await;
    assert_eq!(body["https_enabled"], false);
    assert_eq!(body["loaded_domains"].as_array().unwrap().len(), 0);

    let resp = app
        .clone()
        .oneshot(req("GET", "/api/v1/auth/external", None))
        .await
        .unwrap();
    let info = read_json(resp).await;
    assert_eq!(info["ldap_enabled"], false);
    assert_eq!(info["oidc_enabled"], false);

    // LDAP login while disabled is a 404, not a credential oracle.
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/v1/auth/ldap/login")
                .header("content-type", "application/json")
                .body(Body::from(
                    json!({"username": "alice", "password": "x"}).to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn backup_restore_counts_are_honest() {
    use mailox::core::models::{CreateDomain, CreateMailbox};
    use mailox::db::MailoxRepository;
    use mailox::platform::{apply_snapshot, build_snapshot};

    let src = InMemoryRepository::new();
    src.create_domain(CreateDomain {
        domain: "example.com".into(),
        description: String::new(),
        max_aliases: 400,
        max_mailboxes: 50,
        default_mailbox_quota_bytes: 1024,
        max_domain_quota_bytes: 10240,
        backup_mx: false,
        relay_all_recipients: false,
        active: true,
    })
    .await
    .unwrap();
    src.create_mailbox(
        CreateMailbox {
            local_part: "alice".into(),
            domain: "example.com".into(),
            display_name: "Alice".into(),
            password: String::new(),
            quota_bytes: 1024,
            active: true,
        },
        "$argon2id$hash".into(),
    )
    .await
    .unwrap();
    let snapshot = build_snapshot(&src, "mail.example.com").await.unwrap();

    // Fresh target: everything applied, nothing skipped/failed.
    let dst = InMemoryRepository::new();
    let summary = apply_snapshot(&dst, snapshot.clone()).await;
    assert_eq!(summary.domains, 1);
    assert_eq!(summary.mailboxes, 1);
    assert_eq!(summary.skipped_existing, 0);
    assert_eq!(summary.failed, 0);

    // Second restore into the same target: existing domain/mailbox are
    // reported as skipped, not silently dropped or double-counted.
    let summary = apply_snapshot(&dst, snapshot).await;
    assert_eq!(summary.domains, 0);
    assert_eq!(summary.mailboxes, 0);
    assert_eq!(summary.skipped_existing, 2);
    assert_eq!(summary.failed, 0);
}
