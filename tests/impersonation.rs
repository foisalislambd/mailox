//! Admin impersonation ("login as user") + admin test-mail.
//!
//! Contract under test:
//! - `POST /api/v1/auth/impersonate {email}`: super-admin *browser
//!   session* only (API key / domain admin / mailbox / already
//!   impersonating are rejected), swaps the cookie to a short-lived
//!   mailbox session recording the impersonator, audit-logged.
//! - `GET /api/v1/auth/me` reports the mailbox identity with
//!   `impersonated_by`, even when a stored API key is also sent.
//! - `POST /api/v1/auth/impersonate/stop` restores a fresh admin
//!   session, audit-logged.
//! - Impersonated sessions are blocked from password change, 2FA, app
//!   passwords, further impersonation, and test-mail.
//! - `POST /api/v1/admin/test-mail {to}` queues via the SMTP engine.

use std::collections::HashMap;
use std::sync::{Arc, RwLock};

use axum::{
    body::Body,
    http::{Request, StatusCode},
};
use chrono::Utc;
use mailox::api::{build_router, AppState};
use mailox::autodiscover::AutodiscoverConfig;
use mailox::core::{
    config::GuardConfig,
    engines::EngineRegistry,
    models::{AdminRole, AdminUser, CreateDomain, CreateMailbox},
    oauth2::OidcKeyMaterial,
    password::hash_password,
    MailoxConfig,
};
use mailox::db::InMemoryRepository;
use mailox::guard::{BruteForceGuard, InMemoryGuardStore};
use mailox::scheduler::{HealthWatchdog, MetricsRegistry};
use mailox::tls::{AcmeChallengeStore, DynamicSniResolver};
use serde_json::{json, Value};
use tower::ServiceExt;

const BOOTSTRAP_KEY: &str = "impersonation-test-bootstrap-key";
const CSRF: &str = "impersonation-test-csrf";

fn test_state() -> AppState {
    let mut cfg = MailoxConfig::default();
    cfg.server.bootstrap_api_key = Some(BOOTSTRAP_KEY.to_string());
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

async fn seed_admin(state: &AppState, username: &str, role: AdminRole, domains: Vec<String>) {
    state
        .repo
        .upsert_admin(AdminUser {
            username: username.into(),
            password_hash: hash_password("admin-password-123").unwrap(),
            role,
            allowed_domains: domains,
            acl_permissions: Vec::new(),
            active: true,
            created_at: Utc::now(),
        })
        .await
        .unwrap();
}

async fn seed_mailbox(state: &AppState, local: &str, domain: &str, active: bool) {
    let mb = state
        .repo
        .create_mailbox(
            CreateMailbox {
                local_part: local.into(),
                domain: domain.into(),
                display_name: local.into(),
                password: "mailbox-password-123".into(),
                quota_bytes: 0,
                active: true,
            },
            hash_password("mailbox-password-123").unwrap(),
        )
        .await
        .unwrap();
    if !active {
        let mut update: mailox::core::models::UpdateMailbox =
            serde_json::from_value(json!({ "active": false })).unwrap();
        update.active = Some(false);
        state
            .repo
            .update_mailbox(&mb.username, update)
            .await
            .unwrap();
    }
}

async fn read_json(resp: axum::response::Response) -> Value {
    let bytes = axum::body::to_bytes(resp.into_body(), 1024 * 1024)
        .await
        .unwrap();
    if bytes.is_empty() {
        return Value::Null;
    }
    serde_json::from_slice(&bytes).unwrap_or(Value::Null)
}

fn session_cookie(resp: &axum::response::Response) -> String {
    resp.headers()
        .get("set-cookie")
        .expect("set-cookie header")
        .to_str()
        .unwrap()
        .split(';')
        .next()
        .unwrap()
        .trim()
        .strip_prefix("mailox_session=")
        .expect("session cookie")
        .to_string()
}

/// Browser request: session cookie + CSRF double-submit, like the panel.
fn browser_req(method: &str, uri: &str, session: &str, body: Option<Value>) -> Request<Body> {
    let mut builder = Request::builder()
        .method(method)
        .uri(uri)
        .header(
            "cookie",
            format!("mailox_session={session}; mailox_csrf={CSRF}"),
        )
        .header("x-csrf-token", CSRF);
    if let Some(json_body) = body {
        builder = builder.header("content-type", "application/json");
        builder.body(Body::from(json_body.to_string())).unwrap()
    } else {
        builder.body(Body::empty()).unwrap()
    }
}

async fn login(app: &axum::Router, username: &str, password: &str) -> String {
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/v1/auth/login")
                .header("content-type", "application/json")
                .body(Body::from(
                    json!({ "username": username, "password": password }).to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK, "login {username}");
    session_cookie(&resp)
}

async fn seeded_app() -> (AppState, axum::Router) {
    let state = test_state();
    seed_admin(&state, "root", AdminRole::SuperAdmin, vec![]).await;
    seed_admin(
        &state,
        "domadmin",
        AdminRole::DomainAdmin,
        vec!["example.com".into()],
    )
    .await;
    state
        .repo
        .create_domain(
            serde_json::from_value::<CreateDomain>(json!({ "domain": "example.com" })).unwrap(),
        )
        .await
        .unwrap();
    seed_mailbox(&state, "alice", "example.com", true).await;
    seed_mailbox(&state, "bob", "example.com", false).await;
    let app = build_router(state.clone());
    (state, app)
}

#[tokio::test]
async fn impersonate_me_stop_round_trip_with_audit() {
    let (state, app) = seeded_app().await;
    let admin_session = login(&app, "root", "admin-password-123").await;

    // Start impersonation.
    let resp = app
        .clone()
        .oneshot(browser_req(
            "POST",
            "/api/v1/auth/impersonate",
            &admin_session,
            Some(json!({ "email": "alice@example.com" })),
        ))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let imp_session = session_cookie(&resp);
    assert_ne!(imp_session, admin_session);
    let body = read_json(resp).await;
    assert_eq!(body["username"], "alice@example.com");
    assert_eq!(body["is_admin"], false);
    assert_eq!(body["impersonated_by"], "root");

    // Old admin session is retired.
    let resp = app
        .clone()
        .oneshot(browser_req("GET", "/api/v1/auth/me", &admin_session, None))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);

    // me reports the mailbox + impersonator, even with a stored API key.
    let mut req = browser_req("GET", "/api/v1/auth/me", &imp_session, None);
    req.headers_mut()
        .insert("x-api-key", BOOTSTRAP_KEY.parse().unwrap());
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let me = read_json(resp).await;
    assert_eq!(me["username"], "alice@example.com");
    assert_eq!(me["is_admin"], false);
    assert_eq!(me["impersonated_by"], "root");

    // Webmail whoami also sees the mailbox identity (cookie wins).
    let mut req = browser_req(
        "POST",
        "/api/v1/webmail/jmap",
        &imp_session,
        Some(json!({ "whoami": true })),
    );
    req.headers_mut()
        .insert("x-api-key", BOOTSTRAP_KEY.parse().unwrap());
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let who = read_json(resp).await;
    assert_eq!(who["username"], "alice@example.com");
    assert_eq!(who["impersonatedBy"], "root");

    // Stop restores a fresh admin session.
    let resp = app
        .clone()
        .oneshot(browser_req(
            "POST",
            "/api/v1/auth/impersonate/stop",
            &imp_session,
            None,
        ))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let restored = session_cookie(&resp);
    let body = read_json(resp).await;
    assert_eq!(body["username"], "root");
    assert_eq!(body["is_admin"], true);
    assert!(body["impersonated_by"].is_null());

    let resp = app
        .clone()
        .oneshot(browser_req("GET", "/api/v1/auth/me", &restored, None))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let me = read_json(resp).await;
    assert_eq!(me["username"], "root");
    assert_eq!(me["role"], "super_admin");
    assert!(me["impersonated_by"].is_null());

    // Impersonated session is dead after stop.
    let resp = app
        .clone()
        .oneshot(browser_req("GET", "/api/v1/auth/me", &imp_session, None))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);

    // Audit log has start + stop.
    let logs = state.repo.list_audit_logs(50).await.unwrap();
    assert!(
        logs.iter().any(|l| l.action == "auth.impersonate.start"
            && l.actor == "root"
            && l.target == "alice@example.com"),
        "start audit entry"
    );
    assert!(
        logs.iter()
            .any(|l| l.action == "auth.impersonate.stop" && l.actor == "root"),
        "stop audit entry"
    );
}

#[tokio::test]
async fn impersonate_rejects_non_super_admin_browser_sessions_and_api_keys() {
    let (_state, app) = seeded_app().await;

    // API key only (bootstrap super-admin key, no browser session).
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/v1/auth/impersonate")
                .header("x-api-key", BOOTSTRAP_KEY)
                .header("content-type", "application/json")
                .body(Body::from(
                    json!({ "email": "alice@example.com" }).to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);

    // Domain admin browser session.
    let dom_session = login(&app, "domadmin", "admin-password-123").await;
    let resp = app
        .clone()
        .oneshot(browser_req(
            "POST",
            "/api/v1/auth/impersonate",
            &dom_session,
            Some(json!({ "email": "alice@example.com" })),
        ))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::FORBIDDEN);

    // Mailbox browser session.
    let mb_session = login(&app, "alice@example.com", "mailbox-password-123").await;
    let resp = app
        .clone()
        .oneshot(browser_req(
            "POST",
            "/api/v1/auth/impersonate",
            &mb_session,
            Some(json!({ "email": "alice@example.com" })),
        ))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::FORBIDDEN);

    // Unknown + inactive targets for a real super admin.
    let admin_session = login(&app, "root", "admin-password-123").await;
    let resp = app
        .clone()
        .oneshot(browser_req(
            "POST",
            "/api/v1/auth/impersonate",
            &admin_session,
            Some(json!({ "email": "nobody@example.com" })),
        ))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::NOT_FOUND);
    let resp = app
        .clone()
        .oneshot(browser_req(
            "POST",
            "/api/v1/auth/impersonate",
            &admin_session,
            Some(json!({ "email": "bob@example.com" })),
        ))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn impersonated_session_blocked_from_credential_ops() {
    let (_state, app) = seeded_app().await;
    let admin_session = login(&app, "root", "admin-password-123").await;
    let resp = app
        .clone()
        .oneshot(browser_req(
            "POST",
            "/api/v1/auth/impersonate",
            &admin_session,
            Some(json!({ "email": "alice@example.com" })),
        ))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let imp = session_cookie(&resp);

    // Further impersonation.
    let resp = app
        .clone()
        .oneshot(browser_req(
            "POST",
            "/api/v1/auth/impersonate",
            &imp,
            Some(json!({ "email": "alice@example.com" })),
        ))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::FORBIDDEN);

    // Password change (even knowing the mailbox password).
    let resp = app
        .clone()
        .oneshot(browser_req(
            "POST",
            "/api/v1/auth/change-password",
            &imp,
            Some(json!({
                "current_password": "mailbox-password-123",
                "new_password": "brand-new-password-123"
            })),
        ))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::FORBIDDEN);

    // 2FA enroll + app passwords: blocked even with a stored API key
    // that would otherwise authorize admin calls.
    for (uri, body) in [
        (
            "/api/v1/auth/2fa/totp/enroll",
            json!({ "username": "alice@example.com" }),
        ),
        (
            "/api/v1/app-passwords",
            json!({ "mailbox_username": "alice@example.com", "label": "x" }),
        ),
        (
            "/api/v1/admin/test-mail",
            json!({ "to": "alice@example.com" }),
        ),
    ] {
        let mut req = browser_req("POST", uri, &imp, Some(body));
        req.headers_mut()
            .insert("x-api-key", BOOTSTRAP_KEY.parse().unwrap());
        let resp = app.clone().oneshot(req).await.unwrap();
        assert_eq!(resp.status(), StatusCode::FORBIDDEN, "blocked: {uri}");
    }

    // Stop when not impersonating (fresh admin) is a conflict.
    let resp = app
        .clone()
        .oneshot(browser_req(
            "POST",
            "/api/v1/auth/impersonate/stop",
            &imp,
            None,
        ))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let restored = session_cookie(&resp);
    let resp = app
        .clone()
        .oneshot(browser_req(
            "POST",
            "/api/v1/auth/impersonate/stop",
            &restored,
            None,
        ))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::CONFLICT);
}

#[tokio::test]
async fn admin_test_mail_queues_and_validates() {
    let (state, app) = seeded_app().await;

    // Super admin via API key.
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/v1/admin/test-mail")
                .header("x-api-key", BOOTSTRAP_KEY)
                .header("content-type", "application/json")
                .body(Body::from(json!({ "to": "alice@example.com" }).to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let body = read_json(resp).await;
    assert_eq!(body["queued"], true);
    assert_eq!(body["to"], "alice@example.com");
    assert!(body["queue_id"].as_str().is_some_and(|s| !s.is_empty()));
    assert_eq!(state.engines.smtp.queue_depth().await.unwrap(), 1);

    // Invalid recipient + header injection attempt.
    for to in ["not-an-address", "a@example.com\r\nBcc: x@example.com"] {
        let resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/api/v1/admin/test-mail")
                    .header("x-api-key", BOOTSTRAP_KEY)
                    .header("content-type", "application/json")
                    .body(Body::from(json!({ "to": to }).to_string()))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::BAD_REQUEST, "to={to:?}");
    }

    // Domain admin cannot test-mail outside their scope.
    let dom_session = login(&app, "domadmin", "admin-password-123").await;
    let resp = app
        .clone()
        .oneshot(browser_req(
            "POST",
            "/api/v1/admin/test-mail",
            &dom_session,
            Some(json!({ "to": "someone@other.example" })),
        ))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::FORBIDDEN);

    // Unauthenticated.
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/v1/admin/test-mail")
                .header("content-type", "application/json")
                .body(Body::from(json!({ "to": "alice@example.com" }).to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);
}
