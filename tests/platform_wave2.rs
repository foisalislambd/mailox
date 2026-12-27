//! Wave2 platform integration tests: settings, API-key management,
//! backup API, guard enforcement (incl. panel-login ban), autoconfig /
//! MTA-STS / TLS-RPT endpoints, and version.

use std::collections::HashMap;
use std::net::SocketAddr;
use std::sync::{Arc, RwLock};

use axum::{
    body::Body,
    extract::ConnectInfo,
    http::{Request, StatusCode},
};
use chrono::Utc;
use mailox::api::{build_router, AppState};
use mailox::autodiscover::AutodiscoverConfig;
use mailox::core::{
    config::GuardConfig, engines::EngineRegistry, models::CreateDomain, oauth2::OidcKeyMaterial,
    totp::compute_totp, MailoxConfig,
};
use mailox::db::InMemoryRepository;
use mailox::guard::{BruteForceGuard, InMemoryGuardStore};
use mailox::scheduler::{HealthWatchdog, MetricsRegistry};
use mailox::tls::{AcmeChallengeStore, DynamicSniResolver};
use serde_json::{json, Value};
use tower::ServiceExt;

fn test_state() -> AppState {
    let mut cfg = MailoxConfig::default();
    cfg.server.bootstrap_api_key = Some("test-secret-key".into());
    cfg.maintenance.backup_dir =
        std::env::temp_dir().join(format!("mailox-platform-test-{}", uuid::Uuid::new_v4()));
    let repo = Arc::new(InMemoryRepository::new());
    let guard = Arc::new(
        BruteForceGuard::new(
            GuardConfig {
                max_failures: 3,
                ..GuardConfig::default()
            },
            Arc::new(InMemoryGuardStore::new()),
        )
        .unwrap(),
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

fn api_req(method: &str, uri: &str, body: Option<Value>) -> Request<Body> {
    let mut builder = Request::builder()
        .method(method)
        .uri(uri)
        .header("x-api-key", "test-secret-key");
    if let Some(json_body) = body {
        builder = builder.header("content-type", "application/json");
        builder.body(Body::from(json_body.to_string())).unwrap()
    } else {
        builder.body(Body::empty()).unwrap()
    }
}

#[tokio::test]
async fn settings_roundtrip_and_validation() {
    let app = build_router(test_state());
    let resp = app
        .clone()
        .oneshot(api_req("GET", "/api/v1/settings", None))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    assert_eq!(read_json(resp).await["mta_sts_mode"], "testing");

    let resp = app
        .clone()
        .oneshot(api_req(
            "PUT",
            "/api/v1/settings",
            Some(json!({"settings": {"display_name": "Example Mail", "mta_sts_mode": "enforce"}})),
        ))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let body = read_json(resp).await;
    assert_eq!(body["display_name"], "Example Mail");
    assert_eq!(body["mta_sts_mode"], "enforce");

    // Non-allowlisted / invalid values are rejected, nothing written.
    let resp = app
        .oneshot(api_req(
            "PUT",
            "/api/v1/settings",
            Some(json!({"settings": {"bootstrap_api_key": "x"}})),
        ))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn api_key_lifecycle_list_revoke_delete() {
    let state = test_state();
    // Owner admin must exist.
    let app = build_router(state.clone());
    let resp = app
        .clone()
        .oneshot(api_req(
            "POST",
            "/api/v1/domain-admins",
            Some(json!({
                "username": "ops@example.com",
                "password": "strong-password-123",
                "role": "super_admin",
                "allowed_domains": [],
                "active": true
            })),
        ))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);

    let resp = app
        .clone()
        .oneshot(api_req(
            "POST",
            "/api/v1/api-keys",
            Some(json!({
                "label": "ci",
                "owner_username": "ops@example.com",
                "read_only": true,
                "expires_in_days": 30
            })),
        ))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);
    let created = read_json(resp).await;
    let key_id = created["id"].as_str().unwrap().to_string();
    assert!(created["plaintext_key"]
        .as_str()
        .unwrap()
        .starts_with("mlx_"));

    // Ghost owner rejected.
    let resp = app
        .clone()
        .oneshot(api_req(
            "POST",
            "/api/v1/api-keys",
            Some(json!({"label": "x", "owner_username": "ghost@example.com"})),
        ))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);

    let resp = app
        .clone()
        .oneshot(api_req("GET", "/api/v1/api-keys", None))
        .await
        .unwrap();
    let list = read_json(resp).await;
    assert_eq!(list.as_array().unwrap().len(), 1);
    assert_eq!(list[0]["label"], "ci");
    assert!(list[0]["expires_at"].is_string());

    let resp = app
        .clone()
        .oneshot(api_req(
            "POST",
            &format!("/api/v1/api-keys/{key_id}/active"),
            Some(json!({"active": false})),
        ))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::NO_CONTENT);

    let resp = app
        .clone()
        .oneshot(api_req(
            "DELETE",
            &format!("/api/v1/api-keys/{key_id}"),
            None,
        ))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::NO_CONTENT);

    let resp = app
        .oneshot(api_req("GET", "/api/v1/api-keys", None))
        .await
        .unwrap();
    assert_eq!(read_json(resp).await.as_array().unwrap().len(), 0);
}

#[tokio::test]
async fn backup_api_create_list_restore() {
    let state = test_state();
    state
        .repo
        .create_domain(CreateDomain {
            domain: "example.com".into(),
            description: "Primary".into(),
            max_aliases: 100,
            max_mailboxes: 50,
            default_mailbox_quota_bytes: 1024,
            max_domain_quota_bytes: 10240,
            backup_mx: false,
            relay_all_recipients: false,
            active: true,
        })
        .await
        .unwrap();
    let app = build_router(state);

    let resp = app
        .clone()
        .oneshot(api_req("POST", "/api/v1/backups", None))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);
    let created = read_json(resp).await;
    let name = created["name"].as_str().unwrap().to_string();
    assert!(created["file_count"].as_u64().unwrap() >= 2);

    let resp = app
        .clone()
        .oneshot(api_req("GET", "/api/v1/backups", None))
        .await
        .unwrap();
    assert_eq!(read_json(resp).await.as_array().unwrap().len(), 1);

    // Path traversal in backup name is rejected.
    let resp = app
        .clone()
        .oneshot(api_req(
            "POST",
            "/api/v1/backups/restore",
            Some(json!({"name": "../etc/passwd"})),
        ))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);

    let resp = app
        .oneshot(api_req(
            "POST",
            "/api/v1/backups/restore",
            Some(json!({"name": name})),
        ))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
}

#[tokio::test]
async fn guard_check_report_and_ratelimit_enforcement() {
    let app = build_router(test_state());

    for _ in 0..3 {
        let resp = app
            .clone()
            .oneshot(api_req(
                "POST",
                "/api/v1/guard/report-failure",
                Some(json!({"ip": "203.0.113.9", "service": "smtp", "reason": "AUTH failed"})),
            ))
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::OK);
    }
    let resp = app
        .clone()
        .oneshot(api_req(
            "POST",
            "/api/v1/guard/check",
            Some(json!({"ip": "203.0.113.9", "service": "smtp"})),
        ))
        .await
        .unwrap();
    let body = read_json(resp).await;
    assert_eq!(body["allowed"], false);
    assert_eq!(body["decision"], "banned");

    // Ratelimit: no rule → allowed; rule of 1 → second call blocked.
    let resp = app
        .clone()
        .oneshot(api_req(
            "POST",
            "/api/v1/guard/ratelimit",
            Some(json!({"object": "alice@example.com"})),
        ))
        .await
        .unwrap();
    assert_eq!(read_json(resp).await["rule_found"], false);

    let resp = app
        .clone()
        .oneshot(api_req(
            "POST",
            "/api/v1/ratelimits",
            Some(json!({"object": "example.com", "max_messages": 1, "timeframe_secs": 3600})),
        ))
        .await
        .unwrap();
    assert!(
        resp.status().is_success(),
        "ratelimit upsert: {}",
        resp.status()
    );

    let first = app
        .clone()
        .oneshot(api_req(
            "POST",
            "/api/v1/guard/ratelimit",
            Some(json!({"object": "alice@example.com"})),
        ))
        .await
        .unwrap();
    assert_eq!(read_json(first).await["allowed"], true);
    let second = app
        .oneshot(api_req(
            "POST",
            "/api/v1/guard/ratelimit",
            Some(json!({"object": "alice@example.com"})),
        ))
        .await
        .unwrap();
    assert_eq!(read_json(second).await["allowed"], false);
}

#[tokio::test]
async fn panel_login_ban_blocks_after_failures() {
    let app = build_router(test_state());
    let peer: SocketAddr = "198.51.100.23:12345".parse().unwrap();
    let login_req = || {
        let mut req = Request::builder()
            .method("POST")
            .uri("/api/v1/auth/login")
            .header("content-type", "application/json")
            .body(Body::from(
                json!({"username": "admin@example.com", "password": "wrong-password"}).to_string(),
            ))
            .unwrap();
        req.extensions_mut().insert(ConnectInfo(peer));
        req
    };
    for _ in 0..3 {
        let resp = app.clone().oneshot(login_req()).await.unwrap();
        assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);
    }
    // Fourth attempt: banned before password check.
    let resp = app.oneshot(login_req()).await.unwrap();
    assert_eq!(resp.status(), StatusCode::TOO_MANY_REQUESTS);
}

#[tokio::test]
async fn two_step_login_totp_required_is_not_a_guard_failure() {
    let app = build_router(test_state());
    // Mailbox + verified TOTP enrollment for alice.
    for (uri, body) in [
        ("/api/v1/domains", json!({ "domain": "example.com" })),
        (
            "/api/v1/mailboxes",
            json!({
                "local_part": "alice",
                "domain": "example.com",
                "display_name": "Alice",
                "password": "alice-password-123"
            }),
        ),
    ] {
        let resp = app
            .clone()
            .oneshot(api_req("POST", uri, Some(body)))
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::CREATED, "setup POST {uri}");
    }
    let enroll = app
        .clone()
        .oneshot(api_req(
            "POST",
            "/api/v1/auth/2fa/totp/enroll",
            Some(json!({ "username": "alice@example.com" })),
        ))
        .await
        .unwrap();
    assert_eq!(enroll.status(), StatusCode::CREATED);
    let secret = read_json(enroll).await["secret_base32"]
        .as_str()
        .unwrap()
        .to_string();
    let code_now = |offset: i64| {
        compute_totp(&secret, (Utc::now().timestamp() + offset).max(0) as u64).unwrap()
    };
    let verify = app
        .clone()
        .oneshot(api_req(
            "POST",
            "/api/v1/auth/2fa/totp/verify",
            Some(json!({ "username": "alice@example.com", "code": code_now(0) })),
        ))
        .await
        .unwrap();
    assert_eq!(read_json(verify).await["verified"], true);

    let peer: SocketAddr = "198.51.100.24:12345".parse().unwrap();
    let login_req = |peer: SocketAddr, totp_code: Option<String>| {
        let mut body = json!({
            "username": "alice@example.com",
            "password": "alice-password-123"
        });
        if let Some(code) = totp_code {
            body["totp_code"] = json!(code);
        }
        let mut req = Request::builder()
            .method("POST")
            .uri("/api/v1/auth/login")
            .header("content-type", "application/json")
            .body(Body::from(body.to_string()))
            .unwrap();
        req.extensions_mut().insert(ConnectInfo(peer));
        req
    };

    // Step 1 (correct password, no code): totp_required signal, and
    // repeating it past the guard threshold (3) never bans the IP.
    for _ in 0..5 {
        let resp = app.clone().oneshot(login_req(peer, None)).await.unwrap();
        assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);
        assert_eq!(
            read_json(resp).await["error"],
            "unauthorized: totp_required"
        );
    }
    // Empty code is also step 1, not a failure.
    let resp = app
        .clone()
        .oneshot(login_req(peer, Some(String::new())))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);
    assert_eq!(
        read_json(resp).await["error"],
        "unauthorized: totp_required"
    );

    // Wrong codes DO record guard failures: 3 wrong -> banned next.
    let valid: Vec<String> = [-30, 0, 30].iter().map(|o| code_now(*o)).collect();
    let wrong = ["000000", "111111", "222222", "333333"]
        .iter()
        .find(|c| !valid.iter().any(|v| v == *c))
        .unwrap()
        .to_string();
    for _ in 0..3 {
        let resp = app
            .clone()
            .oneshot(login_req(peer, Some(wrong.clone())))
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);
        assert_eq!(
            read_json(resp).await["error"],
            "unauthorized: invalid TOTP code"
        );
    }
    let resp = app
        .clone()
        .oneshot(login_req(peer, Some(code_now(0))))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::TOO_MANY_REQUESTS);

    // From a clean IP, password + valid code signs straight in.
    let clean_peer: SocketAddr = "198.51.100.25:12345".parse().unwrap();
    let resp = app
        .oneshot(login_req(clean_peer, Some(code_now(0))))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
}

#[tokio::test]
async fn discovery_and_policy_endpoints() {
    let state = test_state();
    state
        .repo
        .create_domain(CreateDomain {
            domain: "example.com".into(),
            description: String::new(),
            max_aliases: 100,
            max_mailboxes: 50,
            default_mailbox_quota_bytes: 1024,
            max_domain_quota_bytes: 10240,
            backup_mx: false,
            relay_all_recipients: false,
            active: true,
        })
        .await
        .unwrap();
    let app = build_router(state);

    for uri in [
        "/mail/config-v1.1.xml?emailaddress=alice@example.com",
        "/.well-known/autoconfig/mail/config-v1.1.xml?emailaddress=alice@example.com",
        "/autodiscover/autodiscover.xml?emailaddress=alice@example.com",
        "/mobileconfig?emailaddress=alice@example.com",
    ] {
        let resp = app
            .clone()
            .oneshot(Request::builder().uri(uri).body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::OK, "{uri}");
        let text = String::from_utf8(
            axum::body::to_bytes(resp.into_body(), 1024 * 1024)
                .await
                .unwrap()
                .to_vec(),
        )
        .unwrap();
        assert!(text.contains("mail.example.com"), "{uri}: {text}");
    }

    // Mobileconfig carries DAV payloads, not just mail.
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/mobileconfig?emailaddress=alice@example.com")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    let text = String::from_utf8(
        axum::body::to_bytes(resp.into_body(), 1024 * 1024)
            .await
            .unwrap()
            .to_vec(),
    )
    .unwrap();
    assert!(text.contains("com.apple.caldav.account"));
    assert!(text.contains("com.apple.carddav.account"));

    // MTA-STS via Host header.
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/.well-known/mta-sts.txt")
                .header("host", "mta-sts.example.com")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let text = String::from_utf8(
        axum::body::to_bytes(resp.into_body(), 1024 * 1024)
            .await
            .unwrap()
            .to_vec(),
    )
    .unwrap();
    assert!(text.starts_with("version: STSv1\r\n"), "{text}");

    // DAV well-known redirects.
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/.well-known/caldav")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::MOVED_PERMANENTLY);

    // TLS-RPT ingestion.
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/tls-rpt/report")
                .header("content-type", "application/json")
                .body(Body::from(
                    json!({
                        "organization-name": "Example",
                        "policies": [{"policy": {"policy-type": "sts"}, "summary": {"total-successful-session-count": 1}}]
                    })
                    .to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::ACCEPTED);

    // Version endpoint.
    let resp = app
        .oneshot(api_req("GET", "/api/v1/version", None))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    assert!(read_json(resp).await["version"].is_string());
}
