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
    engines::EngineRegistry,
    models::{AdminRole, AdminUser, Session},
    oauth2::OidcKeyMaterial,
    password::hash_token,
    MailoxConfig,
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
        engines,
        watchdog,
        metrics,
        autodiscover: AutodiscoverConfig::default(),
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
