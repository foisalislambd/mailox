use std::collections::HashMap;
use std::sync::{Arc, RwLock};

use axum::{
    body::Body,
    http::{Request, StatusCode},
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD as B64URL, Engine as _};
use chrono::Utc;
use ed25519_dalek::{Signer, SigningKey};
use mailox::api::{build_router, AppState};
use mailox::autodiscover::AutodiscoverConfig;
use mailox::core::{
    config::GuardConfig,
    engines::{EngineRegistry, MailEnvelope},
    models::QuarantineItem,
    oauth2::OidcKeyMaterial,
    totp::compute_totp,
    MailoxConfig,
};
use mailox::db::InMemoryRepository;
use mailox::guard::{BruteForceGuard, InMemoryGuardStore};
use mailox::scheduler::{HealthWatchdog, MetricsRegistry};
use mailox::tls::{AcmeChallengeStore, DynamicSniResolver};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tower::ServiceExt;
use uuid::Uuid;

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
    let bytes = axum::body::to_bytes(resp.into_body(), 1024 * 1024)
        .await
        .unwrap();
    serde_json::from_slice(&bytes).unwrap()
}

async fn read_text(resp: axum::response::Response) -> String {
    let bytes = axum::body::to_bytes(resp.into_body(), 1024 * 1024)
        .await
        .unwrap();
    String::from_utf8(bytes.to_vec()).unwrap()
}

fn api_req(method: &str, uri: &str, api_key: &str, body: Option<Value>) -> Request<Body> {
    let mut builder = Request::builder()
        .method(method)
        .uri(uri)
        .header("x-api-key", api_key);
    if let Some(json_body) = body {
        builder = builder.header("content-type", "application/json");
        builder.body(Body::from(json_body.to_string())).unwrap()
    } else {
        builder.body(Body::empty()).unwrap()
    }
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
    let q_id = Uuid::new_v4();
    state
        .repo
        .add_quarantine_item(QuarantineItem {
            id: q_id,
            queue_id: "q-1".into(),
            sender: "spam@bad.test".into(),
            recipient: "alice@foisal.org".into(),
            subject: "Spam".into(),
            spam_score: 9.5,
            symbols: vec!["SPAM".into()],
            action: "quarantine".into(),
            raw_size_bytes: 120,
            released: false,
            raw_message: Some("From: spam@bad.test\r\nSubject: Spam\r\n\r\nBody".into()),
            created_at: Utc::now(),
        })
        .await
        .unwrap();
    let app = build_router(state);

    // 1. Create domain
    let resp = app
        .clone()
        .oneshot(api_req(
            "POST",
            "/api/v1/domains",
            "test-secret-key",
            Some(json!({ "domain": "foisal.org", "description": "Primary" })),
        ))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);

    // 1b. DMARC rua mailbox auto-created with the domain
    let resp = app
        .clone()
        .oneshot(api_req(
            "GET",
            "/api/v1/mailboxes/dmarc@foisal.org",
            "test-secret-key",
            None,
        ))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    // 2. Create mailbox
    let resp = app
        .clone()
        .oneshot(api_req(
            "POST",
            "/api/v1/mailboxes",
            "test-secret-key",
            Some(json!({
                "local_part": "alice",
                "domain": "foisal.org",
                "display_name": "Alice",
                "password": "super-secret-password"
            })),
        ))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);

    // 3. Create alias
    let resp = app
        .clone()
        .oneshot(api_req(
            "POST",
            "/api/v1/aliases",
            "test-secret-key",
            Some(json!({
                "address": "sales@foisal.org",
                "goto": ["alice@foisal.org"],
                "domain": "foisal.org"
            })),
        ))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);

    // 4. Generate DKIM key
    let resp = app
        .clone()
        .oneshot(api_req(
            "POST",
            "/api/v1/dkim/foisal.org/generate",
            "test-secret-key",
            Some(json!({ "selector": "mailox" })),
        ))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);

    // 5. Release quarantine item
    let resp = app
        .clone()
        .oneshot(api_req(
            "POST",
            &format!("/api/v1/quarantine/{q_id}/release"),
            "test-secret-key",
            None,
        ))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    // 6. Create and remove IP ban
    let resp = app
        .clone()
        .oneshot(api_req(
            "POST",
            "/api/v1/bans",
            "test-secret-key",
            Some(json!({ "ip": "203.0.113.10", "service": "imap", "reason": "brute force" })),
        ))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);

    let resp = app
        .clone()
        .oneshot(api_req(
            "DELETE",
            "/api/v1/bans/203.0.113.10",
            "test-secret-key",
            None,
        ))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::NO_CONTENT);

    // 7. Health & ACME challenge
    let resp = app
        .clone()
        .oneshot(api_req("GET", "/api/v1/health", "test-secret-key", None))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let resp = app
        .oneshot(
            Request::builder()
                .uri("/.well-known/acme-challenge/acme-tok-1")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    assert_eq!(read_text(resp).await, "acme-tok-1.thumb");
}

#[tokio::test]
async fn dkim_rsa_generation_and_key_rotation_api_works() {
    let state = test_state();
    let app = build_router(state);

    app.clone()
        .oneshot(api_req(
            "POST",
            "/api/v1/domains",
            "test-secret-key",
            Some(json!({ "domain": "dkim.test" })),
        ))
        .await
        .unwrap();

    let resp = app
        .clone()
        .oneshot(api_req(
            "POST",
            "/api/v1/dkim/dkim.test/generate",
            "test-secret-key",
            Some(json!({ "selector": "s1", "algorithm": "rsa2048" })),
        ))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);
    let key = read_json(resp).await;
    assert_eq!(key["algorithm"], "rsa2048");
    assert!(key["dns_txt_record"]
        .as_str()
        .unwrap()
        .starts_with("v=DKIM1; k=rsa; p="));

    let rot = app
        .clone()
        .oneshot(api_req(
            "POST",
            "/api/v1/dkim/dkim.test/rotate",
            "test-secret-key",
            Some(json!({ "selector_prefix": "mailox", "algorithm": "ed25519" })),
        ))
        .await
        .unwrap();
    assert_eq!(rot.status(), StatusCode::CREATED);
    let rot_json = read_json(rot).await;
    // Dual signing: rotating Ed25519 must not deactivate the RSA key.
    assert_eq!(rot_json["deactivated_count"], 0);
    assert_eq!(rot_json["active_key"]["active"], true);
    let list = app
        .clone()
        .oneshot(api_req(
            "GET",
            "/api/v1/dkim/dkim.test",
            "test-secret-key",
            None,
        ))
        .await
        .unwrap();
    let keys = read_json(list).await;
    let active: Vec<&str> = keys
        .as_array()
        .unwrap()
        .iter()
        .filter(|k| k["active"] == true)
        .filter_map(|k| k["algorithm"].as_str())
        .collect();
    assert!(active.contains(&"rsa2048"), "RSA stays active: {active:?}");
    assert!(active.contains(&"ed25519"), "Ed25519 active: {active:?}");
}

#[tokio::test]
async fn quarantine_release_reinjects_and_digest_sends_email() {
    let state = test_state();
    let q_id = Uuid::new_v4();
    state
        .repo
        .add_quarantine_item(QuarantineItem {
            id: q_id,
            queue_id: "q-reinject".into(),
            sender: "news@partner.test".into(),
            recipient: "bob@example.com".into(),
            subject: "Invoice".into(),
            spam_score: 8.2,
            symbols: vec!["BAYES".into()],
            action: "quarantine".into(),
            raw_size_bytes: 64,
            released: false,
            raw_message: Some("Subject: Invoice\r\n\r\nAttached".into()),
            created_at: Utc::now(),
        })
        .await
        .unwrap();
    let engines = state.engines.clone();
    let app = build_router(state);

    let dig = app
        .clone()
        .oneshot(api_req(
            "POST",
            "/api/v1/quarantine/digest",
            "test-secret-key",
            None,
        ))
        .await
        .unwrap();
    assert_eq!(dig.status(), StatusCode::OK);
    let dig_json = read_json(dig).await;
    assert_eq!(dig_json["recipients_notified"], 1);
    assert_eq!(engines.smtp.queue_depth().await.unwrap(), 1);

    let rel = app
        .oneshot(api_req(
            "POST",
            &format!("/api/v1/quarantine/{q_id}/release"),
            "test-secret-key",
            None,
        ))
        .await
        .unwrap();
    assert_eq!(rel.status(), StatusCode::OK);
    assert_eq!(read_json(rel).await["released"], true);
}

#[tokio::test]
async fn domain_admin_rbac_scopes_access_and_logs_audit() {
    let state = test_state();
    let app = build_router(state);

    for d in ["alpha.test", "beta.test"] {
        app.clone()
            .oneshot(api_req(
                "POST",
                "/api/v1/domains",
                "test-secret-key",
                Some(json!({ "domain": d })),
            ))
            .await
            .unwrap();
    }

    // Create a domain-admin scoped ONLY to alpha.test
    let resp = app
        .clone()
        .oneshot(api_req(
            "POST",
            "/api/v1/domain-admins",
            "test-secret-key",
            Some(json!({
                "username": "alpha_admin",
                "password": "strong-password-123",
                "role": "domain_admin",
                "allowed_domains": ["alpha.test"],
                "acl_permissions": ["manage_dkim", "manage_mailboxes"]
            })),
        ))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);

    let key_resp = app
        .clone()
        .oneshot(api_req(
            "POST",
            "/api/v1/api-keys",
            "test-secret-key",
            Some(json!({
                "label": "alpha key",
                "owner_username": "alpha_admin",
                "read_only": false
            })),
        ))
        .await
        .unwrap();
    assert_eq!(key_resp.status(), StatusCode::CREATED);
    let alpha_key = read_json(key_resp).await["plaintext_key"]
        .as_str()
        .unwrap()
        .to_string();

    // Allowed: get alpha.test
    let ok_resp = app
        .clone()
        .oneshot(api_req(
            "GET",
            "/api/v1/domains/alpha.test",
            &alpha_key,
            None,
        ))
        .await
        .unwrap();
    assert_eq!(ok_resp.status(), StatusCode::OK);

    // Forbidden: get beta.test
    let denied = app
        .clone()
        .oneshot(api_req(
            "GET",
            "/api/v1/domains/beta.test",
            &alpha_key,
            None,
        ))
        .await
        .unwrap();
    assert_eq!(denied.status(), StatusCode::FORBIDDEN);

    // Audit log records domain & admin actions
    let audit = app
        .oneshot(api_req(
            "GET",
            "/api/v1/audit-logs?limit=10",
            "test-secret-key",
            None,
        ))
        .await
        .unwrap();
    assert_eq!(audit.status(), StatusCode::OK);
    assert_ne!(read_json(audit).await.as_array().unwrap().len(), 0);
}

#[tokio::test]
async fn app_passwords_crud_and_protocol_verification_work() {
    let app = build_router(test_state());

    let created = app
        .clone()
        .oneshot(api_req(
            "POST",
            "/api/v1/app-passwords",
            "test-secret-key",
            Some(json!({
                "mailbox_username": "alice@example.com",
                "label": "iPhone Mail",
                "protocols": ["imap", "smtp", "dav"]
            })),
        ))
        .await
        .unwrap();
    assert_eq!(created.status(), StatusCode::CREATED);
    let body = read_json(created).await;
    let secret = body["plaintext_secret"].as_str().unwrap().to_string();
    let id = body["app_password"]["id"].as_str().unwrap().to_string();

    // Valid protocol
    let ok = app
        .clone()
        .oneshot(api_req(
            "POST",
            "/api/v1/app-passwords/verify",
            "test-secret-key",
            Some(json!({
                "mailbox_username": "alice@example.com",
                "protocol": "imap",
                "secret": secret
            })),
        ))
        .await
        .unwrap();
    assert_eq!(read_json(ok).await["valid"], true);

    // Disallowed protocol
    let bad = app
        .clone()
        .oneshot(api_req(
            "POST",
            "/api/v1/app-passwords/verify",
            "test-secret-key",
            Some(json!({
                "mailbox_username": "alice@example.com",
                "protocol": "eas",
                "secret": secret
            })),
        ))
        .await
        .unwrap();
    assert_eq!(read_json(bad).await["valid"], false);

    let del = app
        .oneshot(api_req(
            "DELETE",
            &format!("/api/v1/app-passwords/{id}"),
            "test-secret-key",
            None,
        ))
        .await
        .unwrap();
    assert_eq!(del.status(), StatusCode::NO_CONTENT);
}

#[tokio::test]
async fn two_factor_totp_and_webauthn_lifecycle_works() {
    let app = build_router(test_state());

    // TOTP enroll + verify
    let enroll = app
        .clone()
        .oneshot(api_req(
            "POST",
            "/api/v1/auth/2fa/totp/enroll",
            "test-secret-key",
            Some(json!({ "username": "alice@example.com" })),
        ))
        .await
        .unwrap();
    assert_eq!(enroll.status(), StatusCode::CREATED);
    let enroll_json = read_json(enroll).await;
    let secret = enroll_json["secret_base32"].as_str().unwrap();
    let code = compute_totp(secret, Utc::now().timestamp() as u64).unwrap();

    let verify = app
        .clone()
        .oneshot(api_req(
            "POST",
            "/api/v1/auth/2fa/totp/verify",
            "test-secret-key",
            Some(json!({ "username": "alice@example.com", "code": code })),
        ))
        .await
        .unwrap();
    assert_eq!(read_json(verify).await["verified"], true);

    // WebAuthn register + auth: real ceremony (none attestation, Ed25519
    // COSE key, signed authenticatorData||SHA256(clientDataJSON)).
    let reg_start = app
        .clone()
        .oneshot(api_req(
            "POST",
            "/api/v1/auth/2fa/webauthn/register/start",
            "test-secret-key",
            Some(json!({ "username": "alice@example.com" })),
        ))
        .await
        .unwrap();
    assert_eq!(reg_start.status(), StatusCode::OK);
    let reg_challenge = read_json(reg_start).await["challenge"]
        .as_str()
        .unwrap()
        .to_string();

    let sk = SigningKey::from_bytes(&[7u8; 32]);
    let cose_key = cbor_map(&[
        (cbor_int(1), cbor_int(1)),
        (cbor_int(3), cbor_int(-8)),
        (cbor_int(-1), cbor_int(6)),
        (cbor_int(-2), cbor_bytes(&sk.verifying_key().to_bytes())),
    ]);
    let cred_id = [7u8; 16];
    let mut auth_data = Sha256::digest(b"mail.example.com").to_vec();
    auth_data.push(0x41 | 0x04);
    auth_data.extend_from_slice(&0u32.to_be_bytes());
    auth_data.extend_from_slice(&[0u8; 16]);
    auth_data.extend_from_slice(&(cred_id.len() as u16).to_be_bytes());
    auth_data.extend_from_slice(&cred_id);
    auth_data.extend_from_slice(&cose_key);
    let att_obj = cbor_map(&[
        (cbor_text("fmt"), cbor_text("none")),
        (cbor_text("attStmt"), cbor_map(&[])),
        (cbor_text("authData"), cbor_bytes(&auth_data)),
    ]);
    let client_data = format!(
        "{{\"type\":\"webauthn.create\",\"challenge\":\"{reg_challenge}\",\"origin\":\"https://mail.example.com\",\"crossOrigin\":false}}"
    );
    let reg_fin = app
        .clone()
        .oneshot(api_req(
            "POST",
            "/api/v1/auth/2fa/webauthn/register/finish",
            "test-secret-key",
            Some(json!({
                "username": "alice@example.com",
                "credential_id": B64URL.encode(cred_id),
                "client_data_json": B64URL.encode(client_data.as_bytes()),
                "attestation_object": B64URL.encode(&att_obj),
                "label": "YubiKey 5"
            })),
        ))
        .await
        .unwrap();
    assert_eq!(reg_fin.status(), StatusCode::CREATED);

    let auth_start = app
        .clone()
        .oneshot(api_req(
            "POST",
            "/api/v1/auth/2fa/webauthn/auth/start",
            "test-secret-key",
            Some(json!({ "username": "alice@example.com" })),
        ))
        .await
        .unwrap();
    let challenge = read_json(auth_start).await["challenge"]
        .as_str()
        .unwrap()
        .to_string();
    let client_data2 = format!(
        "{{\"type\":\"webauthn.get\",\"challenge\":\"{challenge}\",\"origin\":\"https://mail.example.com\",\"crossOrigin\":false}}"
    );
    let mut auth_data2 = Sha256::digest(b"mail.example.com").to_vec();
    auth_data2.push(0x01 | 0x04);
    auth_data2.extend_from_slice(&1u32.to_be_bytes());
    let mut signed = auth_data2.clone();
    signed.extend_from_slice(&Sha256::digest(client_data2.as_bytes()));
    let sig_b64 = B64URL.encode(sk.sign(&signed).to_bytes());

    let auth_fin = app
        .oneshot(api_req(
            "POST",
            "/api/v1/auth/2fa/webauthn/auth/finish",
            "test-secret-key",
            Some(json!({
                "username": "alice@example.com",
                "credential_id": B64URL.encode(cred_id),
                "client_data_json": B64URL.encode(client_data2.as_bytes()),
                "authenticator_data": B64URL.encode(&auth_data2),
                "signature": sig_b64
            })),
        ))
        .await
        .unwrap();
    assert_eq!(read_json(auth_fin).await["verified"], true);
}

#[tokio::test]
async fn oauth2_pkce_oidc_discovery_jwks_and_userinfo_work() {
    let app = build_router(test_state());

    // OIDC discovery & JWKS
    let disc = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/.well-known/openid-configuration")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(disc.status(), StatusCode::OK);
    assert_eq!(
        read_json(disc).await["id_token_signing_alg_values_supported"][0],
        "EdDSA"
    );

    let jwks = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/.well-known/jwks.json")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(jwks.status(), StatusCode::OK);

    // Register client
    let cli = app
        .clone()
        .oneshot(api_req(
            "POST",
            "/api/v1/oauth2/clients",
            "test-secret-key",
            Some(json!({
                "name": "Webmail SSO",
                "redirect_uris": ["https://mail.example.com/callback"]
            })),
        ))
        .await
        .unwrap();
    assert_eq!(cli.status(), StatusCode::CREATED);
    let cli_json = read_json(cli).await;
    let client_id = cli_json["client"]["client_id"]
        .as_str()
        .unwrap()
        .to_string();
    let client_secret = cli_json["client_secret"].as_str().unwrap().to_string();

    // Authorize requires an authenticated identity: create the mailbox and
    // log in as alice so the session (not the request body) names the user.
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
            .oneshot(api_req("POST", uri, "test-secret-key", Some(body)))
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::CREATED, "setup POST {uri}");
    }
    let login = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/v1/auth/login")
                .header("content-type", "application/json")
                .body(Body::from(
                    json!({
                        "username": "alice@example.com",
                        "password": "alice-password-123"
                    })
                    .to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(login.status(), StatusCode::OK);
    let session_token = login
        .headers()
        .get("set-cookie")
        .unwrap()
        .to_str()
        .unwrap()
        .split(';')
        .next()
        .unwrap()
        .trim()
        .strip_prefix("mailox_session=")
        .unwrap()
        .to_string();

    // Authorize with PKCE S256
    let verifier = "pkce-verifier-with-sufficient-entropy-0123456789abcdef";
    let challenge = B64URL.encode(Sha256::digest(verifier.as_bytes()));
    let authz = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/oauth2/authorize")
                .header("content-type", "application/json")
                .header("authorization", format!("Bearer {session_token}"))
                .body(Body::from(
                    json!({
                        "client_id": client_id,
                        "redirect_uri": "https://mail.example.com/callback",
                        "username": "alice@example.com",
                        "scope": "openid profile email",
                        "code_challenge": challenge,
                        "code_challenge_method": "S256",
                        "nonce": "nonce-abc"
                    })
                    .to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(authz.status(), StatusCode::OK);
    let code = read_json(authz).await["code"].as_str().unwrap().to_string();

    // Exchange authorization_code for access_token + id_token
    let tok = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/oauth2/token")
                .header("content-type", "application/json")
                .body(Body::from(
                    json!({
                        "grant_type": "authorization_code",
                        "client_id": client_id,
                        "client_secret": client_secret,
                        "code": code,
                        "redirect_uri": "https://mail.example.com/callback",
                        "code_verifier": verifier
                    })
                    .to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(tok.status(), StatusCode::OK);
    let tok_json = read_json(tok).await;
    let access_token = tok_json["access_token"].as_str().unwrap().to_string();
    assert_eq!(tok_json["id_token"].as_str().unwrap().split('.').count(), 3);

    // Call /oauth2/userinfo
    let ui = app
        .oneshot(
            Request::builder()
                .uri("/oauth2/userinfo")
                .header("authorization", format!("Bearer {access_token}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(ui.status(), StatusCode::OK);
    assert_eq!(read_json(ui).await["sub"], "alice@example.com");
}

#[tokio::test]
async fn transports_relayhosts_fwdhosts_tls_policies_and_rewriting_work() {
    let app = build_router(test_state());

    // Transport, Relayhost, ForwardingHost, TLS Policy
    assert_eq!(
        app.clone()
            .oneshot(api_req(
                "POST",
                "/api/v1/transports",
                "test-secret-key",
                Some(json!({ "destination": "partner.test", "nexthop": "[10.0.0.5]:2525" })),
            ))
            .await
            .unwrap()
            .status(),
        StatusCode::CREATED
    );
    assert_eq!(
        app.clone()
            .oneshot(api_req(
                "POST",
                "/api/v1/relayhosts",
                "test-secret-key",
                Some(json!({ "hostname": "smtp.relay.test", "port": 587, "sender_domain": "example.com" })),
            ))
            .await
            .unwrap()
            .status(),
        StatusCode::CREATED
    );
    assert_eq!(
        app.clone()
            .oneshot(api_req(
                "POST",
                "/api/v1/fwdhosts",
                "test-secret-key",
                Some(json!({ "host": "198.51.100.0/24", "keep_spam_filter": false })),
            ))
            .await
            .unwrap()
            .status(),
        StatusCode::CREATED
    );
    assert_eq!(
        app.clone()
            .oneshot(api_req(
                "POST",
                "/api/v1/tls-policies",
                "test-secret-key",
                Some(json!({ "destination": "bank.test", "policy": "dane_only" })),
            ))
            .await
            .unwrap()
            .status(),
        StatusCode::CREATED
    );

    // BCC & Recipient rewriting + live evaluation
    assert_eq!(
        app.clone()
            .oneshot(api_req(
                "POST",
                "/api/v1/bcc-maps",
                "test-secret-key",
                Some(json!({
                    "local_dest": "@example.com",
                    "bcc_dest": "archive@example.com",
                    "domain": "example.com",
                    "bcc_type": "sender"
                })),
            ))
            .await
            .unwrap()
            .status(),
        StatusCode::CREATED
    );
    assert_eq!(
        app.clone()
            .oneshot(api_req(
                "POST",
                "/api/v1/recipient-maps",
                "test-secret-key",
                Some(json!({
                    "source_pattern": "info@example.com",
                    "target_address": "team@example.com"
                })),
            ))
            .await
            .unwrap()
            .status(),
        StatusCode::CREATED
    );

    let eval = app
        .oneshot(api_req(
            "POST",
            "/api/v1/rewriting/evaluate",
            "test-secret-key",
            Some(json!({ "sender": "alice@example.com", "recipients": ["info@example.com"] })),
        ))
        .await
        .unwrap();
    assert_eq!(eval.status(), StatusCode::OK);
    let eval_json = read_json(eval).await;
    assert_eq!(eval_json["rewritten_recipients"][0], "team@example.com");
    assert_eq!(eval_json["added_bcc"][0], "archive@example.com");
}

#[tokio::test]
async fn spam_policies_and_ratelimits_api_works() {
    let app = build_router(test_state());

    let p = app
        .clone()
        .oneshot(api_req(
            "POST",
            "/api/v1/policies",
            "test-secret-key",
            Some(json!({
                "scope": "example.com",
                "kind": "whitelist",
                "value": "*@trusted.org"
            })),
        ))
        .await
        .unwrap();
    assert_eq!(p.status(), StatusCode::CREATED);

    let rl = app
        .clone()
        .oneshot(api_req(
            "POST",
            "/api/v1/ratelimits",
            "test-secret-key",
            Some(json!({
                "object": "alice@example.com",
                "max_messages": 60,
                "timeframe_secs": 3600
            })),
        ))
        .await
        .unwrap();
    assert_eq!(rl.status(), StatusCode::CREATED);

    let list = app
        .oneshot(api_req(
            "GET",
            "/api/v1/ratelimits",
            "test-secret-key",
            None,
        ))
        .await
        .unwrap();
    assert_eq!(read_json(list).await.as_array().unwrap().len(), 1);
}

#[tokio::test]
async fn mail_queue_control_inspect_flush_and_delete_work() {
    let state = test_state();
    let qid = state
        .engines
        .smtp
        .enqueue_message(MailEnvelope {
            sender: "alice@example.com".into(),
            recipients: vec!["bob@remote.test".into()],
            raw_rfc5322: b"Subject: Test\r\n\r\nHello".to_vec(),
        })
        .await
        .unwrap();
    let app = build_router(state);

    let list = app
        .clone()
        .oneshot(api_req("GET", "/api/v1/mailq", "test-secret-key", None))
        .await
        .unwrap();
    assert_eq!(read_json(list).await.as_array().unwrap().len(), 1);

    let flush = app
        .clone()
        .oneshot(api_req(
            "POST",
            "/api/v1/mailq/flush",
            "test-secret-key",
            None,
        ))
        .await
        .unwrap();
    assert_eq!(read_json(flush).await["flushed_count"], 1);

    let del = app
        .oneshot(api_req(
            "DELETE",
            &format!("/api/v1/mailq/{qid}"),
            "test-secret-key",
            None,
        ))
        .await
        .unwrap();
    assert_eq!(del.status(), StatusCode::NO_CONTENT);
}

#[tokio::test]
async fn mta_sts_well_known_serves_rfc8461_policy() {
    let app = build_router(test_state());

    app.clone()
        .oneshot(api_req(
            "POST",
            "/api/v1/mta-sts",
            "test-secret-key",
            Some(json!({
                "domain": "foisal.org",
                "mode": "enforce",
                "mx_hosts": ["mail.foisal.org"],
                "max_age": 604_800
            })),
        ))
        .await
        .unwrap();

    let resp = app
        .oneshot(
            Request::builder()
                .uri("/.well-known/mta-sts.txt")
                .header("host", "mta-sts.foisal.org")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let body = read_text(resp).await;
    assert!(body.contains("version: STSv1"));
    assert!(body.contains("mode: enforce"));
    assert!(body.contains("mx: mail.foisal.org"));
    assert!(body.contains("max_age: 604800"));
}

#[tokio::test]
async fn admin_console_and_webmail_jmap_dav_ui_work() {
    let app = build_router(test_state());

    let admin_html = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/admin")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(admin_html.status(), StatusCode::OK);
    let admin_body = read_text(admin_html).await;
    assert!(
        admin_body.contains("Mailox Admin Console")
            || admin_body.contains(r#"<div id="root"></div>"#),
        "expected either embedded Admin Console or Vite SPA index.html"
    );

    let webmail_html = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/webmail")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(webmail_html.status(), StatusCode::OK);
    let webmail_body = read_text(webmail_html).await;
    assert!(
        webmail_body.contains("Mailox Webmail")
            || webmail_body.contains(r#"<div id="root"></div>"#),
        "expected either embedded Webmail UI or Vite SPA index.html"
    );

    let jmap = app
        .clone()
        .oneshot(api_req(
            "POST",
            "/api/v1/webmail/jmap",
            "test-secret-key",
            Some(json!({ "using": ["urn:ietf:params:jmap:mail"], "methodCalls": [] })),
        ))
        .await
        .unwrap();
    // Bootstrap admin has no mailbox: webmail must honestly refuse (403)
    // instead of returning canned JMAP data.
    assert_eq!(jmap.status(), StatusCode::FORBIDDEN);

    let dav = app
        .oneshot(api_req(
            "GET",
            "/api/v1/webmail/dav/summary",
            "test-secret-key",
            None,
        ))
        .await
        .unwrap();
    assert_eq!(dav.status(), StatusCode::OK);
    assert!(read_json(dav).await["caldav_url"]
        .as_str()
        .unwrap()
        .contains("/dav/calendars/"));
}

fn cbor_head(major: u8, arg: u64) -> Vec<u8> {
    if arg < 24 {
        vec![(major << 5) | arg as u8]
    } else {
        vec![(major << 5) | 0x18, arg as u8]
    }
}
fn cbor_int(v: i64) -> Vec<u8> {
    if v >= 0 {
        cbor_head(0, v as u64)
    } else {
        cbor_head(1, (-1 - v) as u64)
    }
}
fn cbor_bytes(b: &[u8]) -> Vec<u8> {
    let mut v = cbor_head(2, b.len() as u64);
    v.extend_from_slice(b);
    v
}
fn cbor_text(t: &str) -> Vec<u8> {
    let mut v = cbor_head(3, t.len() as u64);
    v.extend_from_slice(t.as_bytes());
    v
}
fn cbor_map(entries: &[(Vec<u8>, Vec<u8>)]) -> Vec<u8> {
    let mut v = cbor_head(5, entries.len() as u64);
    for (k, val) in entries {
        v.extend_from_slice(k);
        v.extend_from_slice(val);
    }
    v
}
