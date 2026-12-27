use std::collections::HashMap;
use std::sync::{
    atomic::{AtomicBool, AtomicU64, Ordering},
    Arc, Mutex, RwLock,
};

use axum::{
    http::{Method, StatusCode},
    routing::{any, get, post},
    Json, Router,
};
use chrono::Utc;
use mailox::api::{build_router, AppState};
use mailox::autodiscover::AutodiscoverConfig;
use mailox::core::{
    backup::{create_backup_archive, restore_backup_archive, BackupStateSnapshot},
    config::{AlertsConfig, GuardConfig},
    engines::{EngineRegistry, MailEnvelope},
    models::QuarantineItem,
    oauth2::OidcKeyMaterial,
    MailoxConfig,
};
use mailox::db::{InMemoryRepository, MailoxRepository};
use mailox::guard::{BruteForceGuard, InMemoryGuardStore};
use mailox::scheduler::{AlertDispatcher, HealthWatchdog, MetricsRegistry};
use mailox::tls::{AcmeChallengeStore, DynamicSniResolver};
use serde_json::{json, Value};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    net::TcpListener,
};
use uuid::Uuid;

async fn spawn_mock_smtp_or_lmtp(
    protocol_greeting: &'static str,
    helo_verb: &'static str,
    captured: Arc<Mutex<Vec<String>>>,
) -> std::net::SocketAddr {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        while let Ok((stream, _)) = listener.accept().await {
            let captured = captured.clone();
            tokio::spawn(async move {
                let (read_half, mut write_half) = stream.into_split();
                let mut reader = BufReader::new(read_half);
                let _ = write_half
                    .write_all(
                        format!(
                            "220 {protocol_greeting}
"
                        )
                        .as_bytes(),
                    )
                    .await;
                let mut line = String::new();
                while reader.read_line(&mut line).await.unwrap_or(0) > 0 {
                    let upper = line.trim().to_ascii_uppercase();
                    if upper.starts_with(helo_verb) {
                        let _ = write_half
                            .write_all(
                                b"250-mock.local
250 OK
",
                            )
                            .await;
                    } else if upper.starts_with("MAIL FROM") || upper.starts_with("RCPT TO") {
                        let _ = write_half
                            .write_all(
                                b"250 2.1.0 OK
",
                            )
                            .await;
                    } else if upper == "DATA" {
                        let _ = write_half
                            .write_all(
                                b"354 End data with <CR><LF>.<CR><LF>
",
                            )
                            .await;
                        let mut msg = String::new();
                        let mut data_line = String::new();
                        while reader.read_line(&mut data_line).await.unwrap_or(0) > 0 {
                            if data_line == ".\r\n" || data_line == ".\n" {
                                break;
                            }
                            msg.push_str(&data_line);
                            data_line.clear();
                        }
                        captured.lock().unwrap().push(msg);
                        let _ = write_half
                            .write_all(
                                b"250 2.0.0 Queued
",
                            )
                            .await;
                    } else if upper == "QUIT" {
                        let _ = write_half
                            .write_all(
                                b"221 2.0.0 Bye
",
                            )
                            .await;
                        break;
                    } else {
                        let _ = write_half
                            .write_all(
                                b"250 OK
",
                            )
                            .await;
                    }
                    line.clear();
                }
            });
        }
    });
    addr
}

#[tokio::test]
async fn full_multi_engine_orchestration_e2e() {
    let tmp = tempfile::tempdir().unwrap();

    // 1. Mock mxwire SMTP server
    let smtp_captured = Arc::new(Mutex::new(Vec::<String>::new()));
    let mxwire_addr = spawn_mock_smtp_or_lmtp("mxwire ESMTP", "EHLO", smtp_captured.clone()).await;

    // 2. Mock dovecrate LMTP + JMAP servers
    let lmtp_captured = Arc::new(Mutex::new(Vec::<String>::new()));
    let lmtp_addr = spawn_mock_smtp_or_lmtp("dovecrate LMTP", "LHLO", lmtp_captured.clone()).await;

    let jmap_listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let jmap_addr = jmap_listener.local_addr().unwrap();
    let jmap_router = Router::new()
        .route(
            "/.well-known/jmap",
            get(|| async {
                Json(json!({
                    "apiUrl": "/jmap",
                    "capabilities": { "urn:ietf:params:jmap:mail": {} }
                }))
            }),
        )
        .route(
            "/jmap",
            post(|Json(body): Json<Value>| async move {
                let method = body["methodCalls"][0][0]
                    .as_str()
                    .unwrap_or("Mailbox/get")
                    .to_string();
                let result = if method.ends_with("/set") {
                    json!({ "created": { "inbox": { "id": "inbox-1" } }, "notCreated": {} })
                } else {
                    json!({ "list": [] })
                };
                Json(json!({ "methodResponses": [[method, result, "c1"]] }))
            }),
        );
    tokio::spawn(async move {
        let _ = axum::serve(jmap_listener, jmap_router).await;
    });

    // 3. Mock mxshield HTTP server (toggleable health + /checkv2 + /learnspam)
    let mxshield_healthy = Arc::new(AtomicBool::new(true));
    let spam_learned = Arc::new(AtomicU64::new(0));
    let mxshield_listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let mxshield_addr = mxshield_listener.local_addr().unwrap();
    let mh_flag = mxshield_healthy.clone();
    let sl_count = spam_learned.clone();
    let mxshield_router = Router::new()
        .route(
            "/v1/health",
            get(move || {
                let mh_flag = mh_flag.clone();
                async move {
                    if mh_flag.load(Ordering::Relaxed) {
                        (StatusCode::OK, "ok")
                    } else {
                        (StatusCode::SERVICE_UNAVAILABLE, "degraded")
                    }
                }
            }),
        )
        .route(
            "/checkv2",
            post(|| async {
                Json(json!({
                    "score": 8.5,
                    "required_score": 15.0,
                    "action": "add header",
                    "symbols": { "BAYES_SPAM": { "score": 5.0 } }
                }))
            }),
        )
        .route(
            "/learnspam",
            post(move || {
                let sl_count = sl_count.clone();
                async move {
                    sl_count.fetch_add(1, Ordering::Relaxed);
                    (StatusCode::OK, Json(json!({ "success": true })))
                }
            }),
        );
    tokio::spawn(async move {
        let _ = axum::serve(mxshield_listener, mxshield_router).await;
    });

    // 4. Mock davbay HTTP/WebDAV server
    let dav_principals = Arc::new(Mutex::new(Vec::<String>::new()));
    let davbay_listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let davbay_addr = davbay_listener.local_addr().unwrap();
    let dp_ref = dav_principals.clone();
    let davbay_router = Router::new()
        .route("/health", get(|| async { (StatusCode::OK, "ok") }))
        .route(
            "/admin/principals",
            post(
                move |headers: axum::http::HeaderMap, Json(payload): Json<Value>| {
                    let dp_ref = dp_ref.clone();
                    async move {
                        // Wave-2 davbay contract: service token + Argon2 PHC copy.
                        assert_eq!(
                            headers.get("x-service-token").and_then(|v| v.to_str().ok()),
                            Some("e2e-davbay-token")
                        );
                        assert!(payload["password_hash"]
                            .as_str()
                            .is_some_and(|h| h.starts_with("$argon2")));
                        if let Some(user) = payload["username"].as_str() {
                            dp_ref.lock().unwrap().push(user.to_string());
                        }
                        StatusCode::CREATED
                    }
                },
            ),
        )
        .route(
            "/dav/principals/{user}/",
            any(|method: Method| async move {
                if method == Method::DELETE {
                    StatusCode::NO_CONTENT
                } else {
                    StatusCode::OK
                }
            }),
        );
    tokio::spawn(async move {
        let _ = axum::serve(davbay_listener, davbay_router).await;
    });

    // 5. Mock alert webhook server
    let webhook_alerts = Arc::new(Mutex::new(Vec::<Value>::new()));
    let webhook_listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let webhook_addr = webhook_listener.local_addr().unwrap();
    let wa_ref = webhook_alerts.clone();
    let webhook_router = Router::new().route(
        "/webhook",
        post(move |Json(payload): Json<Value>| {
            let wa_ref = wa_ref.clone();
            async move {
                wa_ref.lock().unwrap().push(payload);
                StatusCode::OK
            }
        }),
    );
    tokio::spawn(async move {
        let _ = axum::serve(webhook_listener, webhook_router).await;
    });

    // 6. Wire live mailox Axum server with real engine clients pointing at all 4 mocks
    let mut cfg = MailoxConfig::default();
    cfg.server.hostname = "mail.e2e.example".into();
    cfg.server.bootstrap_api_key = Some("e2e-master-key".into());
    cfg.engines.live_mode = true;
    cfg.engines.mxwire_smtp_addr = mxwire_addr.to_string();
    cfg.engines.mxwire_queue_dir = tmp.path().join("mxwire-queue");
    cfg.engines.mxwire_config_dir = tmp.path().join("mxwire-config");
    cfg.engines.dovecrate_lmtp_addr = lmtp_addr.to_string();
    cfg.engines.dovecrate_jmap_url = format!("http://{jmap_addr}");
    cfg.engines.mxshield_http_url = format!("http://{mxshield_addr}");
    cfg.engines.davbay_http_url = format!("http://{davbay_addr}");
    cfg.engines.davbay_service_token = Some("e2e-davbay-token".into());

    let repo = Arc::new(InMemoryRepository::new());
    let guard = Arc::new(
        BruteForceGuard::new(GuardConfig::default(), Arc::new(InMemoryGuardStore::new())).unwrap(),
    );
    let metrics = Arc::new(MetricsRegistry::new());
    let engines = EngineRegistry::from_config(&cfg.engines);
    let watchdog = Arc::new(HealthWatchdog::new(
        repo.clone(),
        guard.clone(),
        engines.clone(),
        metrics.clone(),
    ));

    let state = AppState {
        config: Arc::new(cfg.clone()),
        repo: repo.clone(),
        guard: guard.clone(),
        acme_challenges: Arc::new(AcmeChallengeStore::new()),
        sni_resolver: Arc::new(DynamicSniResolver::new()),
        oidc_keys: Arc::new(OidcKeyMaterial::generate()),
        webauthn_challenges: Arc::new(RwLock::new(HashMap::new())),
        provisioner: mailox::core::provisioning::Provisioner::disabled(),
        engines: engines.clone(),
        watchdog: watchdog.clone(),
        metrics: metrics.clone(),
        autodiscover: AutodiscoverConfig::default(),
        pending_oidc: Arc::new(RwLock::new(HashMap::new())),
        sync_cancels: Arc::new(RwLock::new(HashMap::new())),
    };

    let mailox_listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let mailox_addr = mailox_listener.local_addr().unwrap();
    let app = build_router(state);
    tokio::spawn(async move {
        let _ = axum::serve(mailox_listener, app).await;
    });

    let http = reqwest::Client::new();
    let base = format!("http://{mailox_addr}");

    // Step A: Domain creation
    let dom_resp = http
        .post(format!("{base}/api/v1/domains"))
        .header("x-api-key", "e2e-master-key")
        .json(&json!({ "domain": "e2e.example", "description": "E2E domain" }))
        .send()
        .await
        .unwrap();
    assert_eq!(dom_resp.status(), StatusCode::CREATED);

    // Step B: DKIM generation & rotation
    let gen_resp = http
        .post(format!("{base}/api/v1/dkim/e2e.example/generate"))
        .header("x-api-key", "e2e-master-key")
        .json(&json!({ "selector": "s1", "algorithm": "ed25519" }))
        .send()
        .await
        .unwrap();
    assert_eq!(gen_resp.status(), StatusCode::CREATED);

    let rot_resp = http
        .post(format!("{base}/api/v1/dkim/e2e.example/rotate"))
        .header("x-api-key", "e2e-master-key")
        .json(&json!({ "selector_prefix": "rot", "algorithm": "ed25519" }))
        .send()
        .await
        .unwrap();
    assert_eq!(rot_resp.status(), StatusCode::CREATED);
    let rot_json: Value = rot_resp.json().await.unwrap();
    assert_eq!(rot_json["deactivated_count"], 1);
    assert!(rot_json["active_key"]["selector"]
        .as_str()
        .unwrap()
        .starts_with("rot-"));
    assert!(rot_json["active_key"]["dns_txt_record"]
        .as_str()
        .unwrap()
        .contains("v=DKIM1"));

    // Step C: Mailbox provisioning -> triggers davbay POST /admin/principals
    let mb_resp = http
        .post(format!("{base}/api/v1/mailboxes"))
        .header("x-api-key", "e2e-master-key")
        .json(&json!({
            "local_part": "alice",
            "domain": "e2e.example",
            "display_name": "Alice E2E",
            "password": "SuperSecurePassword123!"
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(mb_resp.status(), StatusCode::CREATED);
    assert!(dav_principals
        .lock()
        .unwrap()
        .iter()
        .any(|p| p == "alice@e2e.example"));

    // Step D: Quarantine release -> LMTP reinjection into mock dovecrate
    let q_id = Uuid::new_v4();
    let raw_msg = "From: partner@outside.test
To: alice@e2e.example
Subject: Quarantined Invoice

Hello Alice!
";
    repo.add_quarantine_item(QuarantineItem {
        id: q_id,
        queue_id: "E2E-Q1".into(),
        sender: "partner@outside.test".into(),
        recipient: "alice@e2e.example".into(),
        subject: "Quarantined Invoice".into(),
        spam_score: 7.4,
        symbols: vec!["BAYES_SPAM".into()],
        action: "quarantine".into(),
        raw_size_bytes: raw_msg.len() as i64,
        released: false,
        raw_message: Some(raw_msg.into()),
        created_at: Utc::now(),
    })
    .await
    .unwrap();

    let rel_resp = http
        .post(format!("{base}/api/v1/quarantine/{q_id}/release"))
        .header("x-api-key", "e2e-master-key")
        .send()
        .await
        .unwrap();
    assert_eq!(rel_resp.status(), StatusCode::OK);
    assert_eq!(lmtp_captured.lock().unwrap().len(), 1);
    assert!(lmtp_captured.lock().unwrap()[0].contains("Quarantined Invoice"));

    // Step E: Spam scan & spam learning via mock mxshield
    let scan_res = engines
        .spam
        .scan_message(&MailEnvelope {
            sender: "spammer@bad.test".into(),
            recipients: vec!["alice@e2e.example".into()],
            raw_rfc5322: raw_msg.as_bytes().to_vec(),
        })
        .await
        .unwrap();
    assert!(scan_res.score >= 8.0);
    engines.spam.learn_spam(raw_msg.as_bytes()).await.unwrap();
    assert_eq!(spam_learned.load(Ordering::Relaxed), 1);

    // Step F: Watchdog health probe (all healthy) + degradation alert dispatch
    let health_resp = http
        .get(format!("{base}/api/v1/health"))
        .send()
        .await
        .unwrap();
    assert_eq!(health_resp.status(), StatusCode::OK);
    let health_json: Value = health_resp.json().await.unwrap();
    assert_eq!(health_json["overall"], "healthy");

    // Flip mxshield unhealthy and dispatch alert -> webhook + SMTP email alert
    mxshield_healthy.store(false, Ordering::Relaxed);
    let degraded_report = watchdog.probe_all().await;
    assert_ne!(
        degraded_report.overall,
        mailox::core::models::HealthStatus::Healthy
    );

    let alerts_cfg = AlertsConfig {
        webhook_url: Some(format!("http://{webhook_addr}/webhook")),
        alert_email_to: Some("ops@e2e.example".into()),
        cooldown_secs: 60,
        ..Default::default()
    };
    let dispatcher =
        AlertDispatcher::new(alerts_cfg, &cfg.server.hostname, Some(engines.smtp.clone()));
    let alert_results = dispatcher.notify_from_report(&degraded_report).await;
    assert!(!alert_results.is_empty());
    assert!(!webhook_alerts.lock().unwrap().is_empty());
    assert!(!smtp_captured.lock().unwrap().is_empty());

    // Step G: Backup & restore verification + Prometheus metrics check
    let snapshot = BackupStateSnapshot {
        version: 1,
        created_at: Utc::now(),
        hostname: cfg.server.hostname.clone(),
        domains: repo.list_domains().await.unwrap(),
        mailboxes: repo.list_mailboxes(None).await.unwrap(),
        aliases: repo.list_aliases(None).await.unwrap(),
        dkim_keys: repo.list_dkim_keys("e2e.example").await.unwrap(),
        ..Default::default()
    };
    let archive_path = tmp.path().join("e2e-backup.tar.gz");
    let bk_report = create_backup_archive(&archive_path, &snapshot, None).unwrap();
    assert!(bk_report.archive_path.exists());
    metrics.record_backup_status(true, Utc::now().timestamp().max(0) as u64);

    let (restored, _restored_files) = restore_backup_archive(&archive_path, None).unwrap();
    assert_eq!(restored.domains.len(), 1);
    assert_eq!(restored.domains[0].domain, "e2e.example");
    // alice + auto-created DMARC report mailbox for the domain
    assert_eq!(restored.mailboxes.len(), 2);
    assert!(restored
        .mailboxes
        .iter()
        .any(|m| m.username == "alice@e2e.example"));
    assert!(restored
        .mailboxes
        .iter()
        .any(|m| m.username == "dmarc@e2e.example"));
    assert_eq!(restored.dkim_keys.len(), 2);

    let metrics_text = http
        .get(format!("{base}/metrics"))
        .send()
        .await
        .unwrap()
        .text()
        .await
        .unwrap();
    assert!(metrics_text.contains("mailox_backup_last_status 1"));
    assert!(metrics_text.contains("mailox_watchdog_service_health{service=\"mxwire\"} 1"));
    assert!(metrics_text.contains("mailox_watchdog_service_health{service=\"dovecrate\"} 1"));
    assert!(metrics_text.contains("mailox_watchdog_service_health{service=\"davbay\"} 1"));
}
