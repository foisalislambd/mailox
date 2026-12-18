use std::sync::Arc;

use axum::{
    body::Body,
    http::{Request, StatusCode},
};
use mailox_api::{build_router, AppState};
use mailox_autodiscover::AutodiscoverConfig;
use mailox_core::{config::GuardConfig, engines::EngineRegistry, MailoxConfig};
use mailox_db::InMemoryRepository;
use mailox_guard::{BruteForceGuard, InMemoryGuardStore};
use mailox_scheduler::{HealthWatchdog, MetricsRegistry};
use mailox_tls::AcmeChallengeStore;
use serde_json::{json, Value};
use tower::ServiceExt;

fn test_state() -> AppState {
    let mut cfg = MailoxConfig::default();
    cfg.server.bootstrap_api_key = Some("test-secret-key".into());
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
        engines,
        watchdog,
        metrics,
        autodiscover: AutodiscoverConfig::default(),
    }
}

async fn read_json(resp: axum::response::Response) -> Value {
    let bytes = axum::body::to_bytes(resp.into_body(), 1024 * 1024)
        .await
        .unwrap();
    serde_json::from_slice(&bytes).unwrap()
}

#[tokio::test]
async fn unauthenticated_admin_request_returns_401() {
    let app = build_router(test_state());
    let resp = app
        .oneshot(
            Request::builder()
                .uri("/api/v1/domains")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn full_admin_crud_lifecycle_works() {
    let state = test_state();
    state
        .acme_challenges
        .insert("acme-tok-1", "acme-tok-1.thumb");
    let app = build_router(state);

    // 1. Create domain
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/v1/domains")
                .header("content-type", "application/json")
                .header("x-api-key", "test-secret-key")
                .body(Body::from(
                    json!({ "domain": "foisal.org", "description": "Primary" }).to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);
    let body = read_json(resp).await;
    assert_eq!(body["domain"], "foisal.org");

    // 2. Create mailbox
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/v1/mailboxes")
                .header("content-type", "application/json")
                .header("authorization", "Bearer test-secret-key")
                .body(Body::from(
                    json!({
                        "local_part": "hello",
                        "domain": "foisal.org",
                        "display_name": "Foisal",
                        "password": "StrongPassword!2026"
                    })
                    .to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);
    let mb = read_json(resp).await;
    assert_eq!(mb["username"], "hello@foisal.org");
    assert!(mb.get("password_hash").is_none());

    // 3. Generate DKIM key
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/v1/dkim/foisal.org/generate")
                .header("content-type", "application/json")
                .header("x-api-key", "test-secret-key")
                .body(Body::from(json!({ "selector": "mailox" }).to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);
    let dkim = read_json(resp).await;
    assert!(dkim["dns_txt_record"]
        .as_str()
        .unwrap()
        .starts_with("v=DKIM1; k=ed25519; p="));

    // 4. Create and delete IP ban
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/v1/bans")
                .header("content-type", "application/json")
                .header("x-api-key", "test-secret-key")
                .body(Body::from(
                    json!({ "ip": "198.51.100.10", "reason": "brute force" }).to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);

    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method("DELETE")
                .uri("/api/v1/bans/198.51.100.10")
                .header("x-api-key", "test-secret-key")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::NO_CONTENT);

    // 5. ACME HTTP-01 challenge + Autodiscover + Health + Metrics
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/.well-known/acme-challenge/acme-tok-1")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/.well-known/autoconfig/mail/config-v1.1.xml?domain=foisal.org")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/api/v1/health")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let health = read_json(resp).await;
    assert_eq!(health["overall"], "healthy");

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
}
