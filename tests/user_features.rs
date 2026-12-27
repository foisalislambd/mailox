//! Wave2 M1 user features: sieve filters, vacation, forwarding, domain
//! aliases, temporary aliases, mailbox/domain edit, queue hold/retry.

use std::collections::HashMap;
use std::sync::{Arc, RwLock};

use axum::{
    body::Body,
    http::{Request, StatusCode},
};
use chrono::{Duration, Utc};
use mailox::api::{build_router, AppState};
use mailox::autodiscover::AutodiscoverConfig;
use mailox::core::{
    config::GuardConfig,
    engines::{EngineRegistry, MailEnvelope},
    models::CreateAlias,
    oauth2::OidcKeyMaterial,
    MailoxConfig,
};
use mailox::db::InMemoryRepository;
use mailox::guard::{BruteForceGuard, InMemoryGuardStore};
use mailox::scheduler::{HealthWatchdog, MetricsRegistry};
use mailox::tls::{AcmeChallengeStore, DynamicSniResolver};
use serde_json::{json, Value};
use tower::ServiceExt;

const KEY: &str = "test-secret-key";

fn test_state() -> AppState {
    let mut cfg = MailoxConfig::default();
    cfg.server.bootstrap_api_key = Some(KEY.to_string());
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

async fn read_json(resp: axum::response::Response) -> Value {
    let bytes = axum::body::to_bytes(resp.into_body(), 1024 * 1024)
        .await
        .unwrap();
    if bytes.is_empty() {
        return Value::Null;
    }
    serde_json::from_slice(&bytes).unwrap()
}

async fn call(
    app: &axum::Router,
    method: &str,
    uri: &str,
    body: Option<Value>,
) -> (StatusCode, Value) {
    let resp = app.clone().oneshot(req(method, uri, body)).await.unwrap();
    let status = resp.status();
    (status, read_json(resp).await)
}

#[tokio::test]
async fn user_features_end_to_end() {
    let state = test_state();
    let repo = state.repo.clone();
    let engines = state.engines.clone();
    let app = build_router(state);

    let (status, _) = call(
        &app,
        "POST",
        "/api/v1/domains",
        Some(json!({ "domain": "example.com", "max_mailboxes": 2, "max_aliases": 5 })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);

    let (status, mb) = call(
        &app,
        "POST",
        "/api/v1/mailboxes",
        Some(json!({
            "local_part": "alice", "domain": "example.com",
            "display_name": "Alice", "password": "correct horse battery",
            "quota_bytes": 1_073_741_824
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{mb}");

    // Domain edit + limit enforcement.
    let (status, domain) = call(
        &app,
        "PATCH",
        "/api/v1/domains/example.com",
        Some(json!({ "description": "Edited", "max_mailboxes": 1 })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{domain}");
    assert_eq!(domain["description"], "Edited");
    let (status, err) = call(
        &app,
        "POST",
        "/api/v1/mailboxes",
        Some(json!({
            "local_part": "bob", "domain": "example.com",
            "password": "correct horse battery"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT, "{err}");
    let (status, _) = call(
        &app,
        "PATCH",
        "/api/v1/domains/example.com",
        Some(json!({ "max_mailboxes": 0 })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    // Mailbox edit: quota, protocols, password reset, suspend/resume.
    let (status, mb) = call(
        &app,
        "PATCH",
        "/api/v1/mailboxes/alice%40example.com",
        Some(json!({
            "display_name": "Alice A.", "quota_bytes": 2_147_483_648_i64,
            "pop3_access": false, "password": "new correct horse"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{mb}");
    assert_eq!(mb["display_name"], "Alice A.");
    assert_eq!(mb["quota_bytes"], 2_147_483_648_i64);
    assert_eq!(mb["pop3_access"], false);

    // Sieve filter CRUD + rendered script (dev mode: stored, not pushed).
    let (status, created) = call(
        &app,
        "POST",
        "/api/v1/mailboxes/alice%40example.com/sieve-filters",
        Some(json!({
            "name": "news", "match_field": "from", "match_type": "contains",
            "match_value": "news@", "action_type": "fileinto", "action_value": "News"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{created}");
    assert_eq!(created["sieve_sync"]["pushed"], false);
    let filter_id = created["filter"]["id"].as_str().unwrap().to_string();

    let (status, updated) = call(
        &app,
        "PATCH",
        &format!("/api/v1/mailboxes/alice%40example.com/sieve-filters/{filter_id}"),
        Some(json!({ "active": false })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{updated}");
    assert_eq!(updated["filter"]["active"], false);

    // Invalid filter is rejected.
    let (status, _) = call(
        &app,
        "POST",
        "/api/v1/mailboxes/alice%40example.com/sieve-filters",
        Some(json!({
            "name": "bad", "match_field": "from", "match_value": "x",
            "action_type": "redirect", "action_value": "not-an-address"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    // Vacation upsert + script contains vacation and the (disabled) filter is absent.
    let (status, vac) = call(
        &app,
        "PUT",
        "/api/v1/mailboxes/alice%40example.com/vacation",
        Some(json!({
            "active": true, "subject": "Away", "body": "Back on Monday.",
            "interval_days": 2
        })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{vac}");
    let (status, script) = call(
        &app,
        "POST",
        "/api/v1/mailboxes/alice%40example.com/sieve-script",
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{script}");
    let script_text = script["script"].as_str().unwrap();
    assert!(script_text.contains("vacation :days 2"), "{script_text}");
    assert!(!script_text.contains("fileinto"), "{script_text}");

    let (status, _) = call(
        &app,
        "DELETE",
        &format!("/api/v1/mailboxes/alice%40example.com/sieve-filters/{filter_id}"),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (status, _) = call(
        &app,
        "DELETE",
        "/api/v1/mailboxes/alice%40example.com/vacation",
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    // Forwarding with keep-copy; self-forward rejected.
    let (status, fwd) = call(
        &app,
        "PUT",
        "/api/v1/mailboxes/alice%40example.com/forwarding",
        Some(json!({
            "destinations": ["alice@elsewhere.example"], "keep_copy": true, "active": true
        })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{fwd}");
    assert_eq!(fwd["forwarding"]["keep_copy"], true);
    // Forwarding renders as Sieve redirect+keep in the mailbox script.
    let (status, script) = call(
        &app,
        "POST",
        "/api/v1/mailboxes/alice%40example.com/sieve-script",
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{script}");
    let script_text = script["script"].as_str().unwrap();
    assert!(
        script_text.contains("redirect \"alice@elsewhere.example\";"),
        "{script_text}"
    );
    assert!(script_text.contains("keep;"), "{script_text}");
    let (status, _) = call(
        &app,
        "PUT",
        "/api/v1/mailboxes/alice%40example.com/forwarding",
        Some(json!({ "destinations": ["alice@example.com"], "keep_copy": true })),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    // Domain alias CRUD.
    let (status, da) = call(
        &app,
        "POST",
        "/api/v1/domain-aliases",
        Some(json!({ "alias_domain": "example.net", "target_domain": "example.com" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{da}");
    let (status, list) = call(&app, "GET", "/api/v1/domain-aliases", None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(list.as_array().unwrap().len(), 1);
    let (status, da) = call(
        &app,
        "PATCH",
        "/api/v1/domain-aliases/example.net",
        Some(json!({ "active": false })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{da}");
    assert_eq!(da["active"], false);
    let (status, _) = call(&app, "DELETE", "/api/v1/domain-aliases/example.net", None).await;
    assert_eq!(status, StatusCode::NO_CONTENT);

    // Temporary alias: generated, expiring, editable, purged after expiry.
    let (status, temp) = call(
        &app,
        "POST",
        "/api/v1/aliases/temp",
        Some(json!({ "mailbox": "alice@example.com", "ttl_hours": 1, "prefix": "shop" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{temp}");
    assert!(temp["address"].as_str().unwrap().starts_with("shop-"));
    assert!(temp["expires_at"].is_string());
    let temp_id = temp["id"].as_str().unwrap().to_string();
    let (status, updated) = call(
        &app,
        "PATCH",
        &format!("/api/v1/aliases/{temp_id}"),
        Some(json!({ "expires_at": null, "active": true })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{updated}");
    assert!(updated["expires_at"].is_null());

    // An already-expired alias inserted directly is purged on list.
    repo.create_alias(CreateAlias {
        address: "gone@example.com".into(),
        goto: vec!["alice@example.com".into()],
        domain: "example.com".into(),
        active: true,
        expires_at: Some(Utc::now() - Duration::hours(1)),
    })
    .await
    .unwrap();
    let (status, aliases) = call(&app, "GET", "/api/v1/aliases", None).await;
    assert_eq!(status, StatusCode::OK);
    assert!(
        !aliases
            .as_array()
            .unwrap()
            .iter()
            .any(|a| a["address"] == "gone@example.com"),
        "{aliases}"
    );

    // Queue hold / release / retry / delete.
    let qid = engines
        .smtp
        .enqueue_message(MailEnvelope {
            sender: "alice@example.com".into(),
            recipients: vec!["bob@elsewhere.example".into()],
            raw_rfc5322: b"Subject: hi\r\n\r\nbody".to_vec(),
        })
        .await
        .unwrap();
    let (status, held) = call(&app, "POST", &format!("/api/v1/mailq/{qid}/hold"), None).await;
    assert_eq!(status, StatusCode::OK, "{held}");
    assert_eq!(held["queue_state"], "hold");
    let (status, queue) = call(&app, "GET", "/api/v1/mailq", None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(queue[0]["queue_state"], "hold");
    assert_eq!(queue[0]["held"], true);
    // Flush must not touch held messages.
    let (status, flushed) = call(&app, "POST", "/api/v1/mailq/flush", None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(flushed["flushed_count"], 0);
    let (status, released) =
        call(&app, "POST", &format!("/api/v1/mailq/{qid}/release"), None).await;
    assert_eq!(status, StatusCode::OK, "{released}");
    assert_eq!(released["queue_state"], "active");
    let (status, retried) = call(&app, "POST", &format!("/api/v1/mailq/{qid}/retry"), None).await;
    assert_eq!(status, StatusCode::OK, "{retried}");
    let (status, _) = call(&app, "POST", "/api/v1/mailq/nope/retry", None).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _) = call(&app, "DELETE", &format!("/api/v1/mailq/{qid}"), None).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
}
