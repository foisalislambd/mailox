//! Live HTTP client for `mxshield` (Rspamd-compatible `/checkv2`, `/learnspam`,
//! `/learnham`, and `/v1/health` / `/ping` endpoints).

use std::collections::HashMap;
use std::time::Duration;

use async_trait::async_trait;
use chrono::Utc;
use serde::Deserialize;

use crate::core::{
    config::EnginesConfig,
    engines::{MailEnvelope, SpamAction, SpamEngine, SpamScanResult},
    error::{MailoxError, Result},
    models::{HealthStatus, ServiceHealth},
    spam_contract::MxShieldScopeSettings,
};

/// HTTP client speaking `mxshield`'s Rspamd-compatible `/checkv2` protocol.
#[derive(Debug, Clone)]
pub struct MxShieldClient {
    pub base_url: String,
    /// API token (`MXSHIELD_API_TOKEN`) sent as Bearer when set; mxshield
    /// requires it on scan/learn endpoints when configured there.
    api_token: Option<String>,
    http: reqwest::Client,
}

#[derive(Debug, Deserialize)]
struct CheckV2Response {
    score: f32,
    action: String,
    #[serde(default)]
    symbols: HashMap<String, serde_json::Value>,
}

impl MxShieldClient {
    pub fn from_config(cfg: &EnginesConfig) -> Self {
        let timeout = Duration::from_secs(cfg.request_timeout_secs.max(1));
        let http = reqwest::Client::builder()
            .timeout(timeout)
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());
        Self {
            base_url: cfg.mxshield_http_url.trim_end_matches('/').to_string(),
            api_token: cfg.mxshield_api_token.clone(),
            http,
        }
    }

    fn auth(&self, req: reqwest::RequestBuilder) -> reqwest::RequestBuilder {
        match &self.api_token {
            Some(token) => req.bearer_auth(token),
            None => req,
        }
    }

    /// Push the full per-user/domain spam settings set to mxshield's
    /// `/v1/settings` API (token-guarded there; edits apply to scans
    /// immediately and persist to its `MXSHIELD_SETTINGS_PATH`).
    /// Scopes present in mxshield but absent from `scopes` are deleted
    /// so a removed mailox override stops applying live. Returns
    /// `(pushed, deleted)`.
    pub async fn sync_settings(&self, scopes: &[MxShieldScopeSettings]) -> Result<(usize, usize)> {
        // Current mxshield state, for stale-scope cleanup.
        let list_url = format!("{}/v1/settings", self.base_url);
        let resp = self
            .auth(self.http.get(&list_url))
            .send()
            .await
            .map_err(|e| engine_err(format!("GET /v1/settings failed: {e}")))?;
        if !resp.status().is_success() {
            return Err(engine_err(format!(
                "GET /v1/settings returned HTTP {}",
                resp.status()
            )));
        }
        let current: serde_json::Value = resp
            .json()
            .await
            .map_err(|e| engine_err(format!("invalid /v1/settings JSON: {e}")))?;
        let current_users: Vec<String> = current
            .get("users")
            .and_then(serde_json::Value::as_object)
            .map(|m| m.keys().cloned().collect())
            .unwrap_or_default();
        let current_domains: Vec<String> = current
            .get("domains")
            .and_then(serde_json::Value::as_object)
            .map(|m| m.keys().cloned().collect())
            .unwrap_or_default();

        let mut pushed = 0;
        for scope in scopes {
            let kind = if scope.is_user { "users" } else { "domains" };
            let url = format!("{}/v1/settings/{kind}/{}", self.base_url, scope.scope);
            let resp = self
                .auth(self.http.put(&url).json(&scope.payload))
                .send()
                .await
                .map_err(|e| engine_err(format!("PUT /v1/settings/{kind} failed: {e}")))?;
            if !resp.status().is_success() {
                let status = resp.status();
                let body = resp.text().await.unwrap_or_default();
                return Err(engine_err(format!(
                    "PUT /v1/settings/{kind}/{} returned HTTP {status}: {}",
                    scope.scope,
                    body.chars().take(200).collect::<String>()
                )));
            }
            pushed += 1;
        }
        let mut deleted = 0;
        for (kind, existing, is_user) in [
            ("users", current_users, true),
            ("domains", current_domains, false),
        ] {
            for scope in existing {
                if scopes
                    .iter()
                    .any(|s| s.is_user == is_user && s.scope.eq_ignore_ascii_case(&scope))
                {
                    continue;
                }
                let url = format!("{}/v1/settings/{kind}/{scope}", self.base_url);
                let resp = self
                    .auth(self.http.delete(&url))
                    .send()
                    .await
                    .map_err(|e| engine_err(format!("DELETE /v1/settings/{kind} failed: {e}")))?;
                if resp.status().is_success() || resp.status().as_u16() == 404 {
                    deleted += 1;
                } else {
                    return Err(engine_err(format!(
                        "DELETE /v1/settings/{kind}/{scope} returned HTTP {}",
                        resp.status()
                    )));
                }
            }
        }
        Ok((pushed, deleted))
    }

    fn parse_action(raw: &str) -> SpamAction {
        match raw.trim().to_ascii_lowercase().as_str() {
            "reject" => SpamAction::Reject,
            "quarantine" => SpamAction::Quarantine,
            "greylist" | "soft reject" | "soft_reject" => SpamAction::Greylist,
            "add header" | "add_header" | "rewrite subject" => SpamAction::AddHeader,
            _ => SpamAction::Accept,
        }
    }
}

fn engine_err(message: String) -> MailoxError {
    MailoxError::Engine {
        engine: "mxshield".into(),
        message,
    }
}

#[async_trait]
impl SpamEngine for MxShieldClient {
    fn name(&self) -> &'static str {
        "mxshield"
    }

    async fn health(&self) -> ServiceHealth {
        for path in ["/v1/health", "/ping"] {
            let url = format!("{}{path}", self.base_url);
            if let Ok(resp) = self.http.get(&url).send().await {
                if resp.status().is_success() {
                    return ServiceHealth {
                        name: self.name().into(),
                        status: HealthStatus::Healthy,
                        detail: format!("mxshield HTTP healthy ({url})"),
                        checked_at: Utc::now(),
                    };
                }
            }
        }
        ServiceHealth {
            name: self.name().into(),
            status: HealthStatus::Unhealthy,
            detail: format!("mxshield unreachable at {}", self.base_url),
            checked_at: Utc::now(),
        }
    }

    async fn scan_message(&self, envelope: &MailEnvelope) -> Result<SpamScanResult> {
        let url = format!("{}/checkv2", self.base_url);
        let mut req = self
            .http
            .post(&url)
            .header("From", &envelope.sender)
            .body(envelope.raw_rfc5322.clone());
        if let Some(first_rcpt) = envelope.recipients.first() {
            req = req.header("Rcpt", first_rcpt);
        }

        let resp = self
            .auth(req)
            .send()
            .await
            .map_err(|e| MailoxError::Engine {
                engine: "mxshield".into(),
                message: format!("POST /checkv2 failed: {e}"),
            })?;
        if !resp.status().is_success() {
            return Err(MailoxError::Engine {
                engine: "mxshield".into(),
                message: format!("/checkv2 returned HTTP {}", resp.status()),
            });
        }
        let parsed: CheckV2Response = resp.json().await.map_err(|e| MailoxError::Engine {
            engine: "mxshield".into(),
            message: format!("invalid /checkv2 JSON: {e}"),
        })?;

        let mut symbols: Vec<String> = parsed.symbols.into_keys().collect();
        symbols.sort();
        Ok(SpamScanResult {
            score: parsed.score,
            action: Self::parse_action(&parsed.action),
            symbols,
        })
    }

    async fn learn_spam(&self, raw_message: &[u8]) -> Result<()> {
        let url = format!("{}/learnspam", self.base_url);
        let resp = self
            .auth(self.http.post(&url).body(raw_message.to_vec()))
            .send()
            .await
            .map_err(|e| MailoxError::Engine {
                engine: "mxshield".into(),
                message: format!("POST /learnspam failed: {e}"),
            })?;
        if !resp.status().is_success() {
            return Err(MailoxError::Engine {
                engine: "mxshield".into(),
                message: format!("/learnspam returned HTTP {}", resp.status()),
            });
        }
        Ok(())
    }

    async fn learn_ham(&self, raw_message: &[u8]) -> Result<()> {
        let url = format!("{}/learnham", self.base_url);
        let resp = self
            .auth(self.http.post(&url).body(raw_message.to_vec()))
            .send()
            .await
            .map_err(|e| MailoxError::Engine {
                engine: "mxshield".into(),
                message: format!("POST /learnham failed: {e}"),
            })?;
        if !resp.status().is_success() {
            return Err(MailoxError::Engine {
                engine: "mxshield".into(),
                message: format!("/learnham returned HTTP {}", resp.status()),
            });
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use axum::{
        routing::{get, post},
        Json, Router,
    };
    use tokio::net::TcpListener;

    use super::*;

    #[tokio::test]
    async fn mxshield_client_live_checkv2_and_bayes_learning_work() {
        let app = Router::new()
            .route(
                "/v1/health",
                get(|| async { Json(serde_json::json!({"status": "ok"})) }),
            )
            .route(
                "/checkv2",
                post(|| async {
                    Json(serde_json::json!({
                        "score": 9.4,
                        "action": "quarantine",
                        "symbols": {
                            "SPF_FAIL": { "score": 5.0 },
                            "BAYES_SPAM": { "score": 4.4 }
                        }
                    }))
                }),
            )
            .route(
                "/learnspam",
                post(|| async { Json(serde_json::json!({"success": true})) }),
            )
            .route(
                "/learnham",
                post(|| async { Json(serde_json::json!({"success": true})) }),
            );

        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");
        tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });

        let client = MxShieldClient {
            base_url: format!("http://{addr}"),
            api_token: None,
            http: reqwest::Client::new(),
        };

        assert_eq!(client.health().await.status, HealthStatus::Healthy);

        let verdict = client
            .scan_message(&MailEnvelope {
                sender: "spammer@bad.test".into(),
                recipients: vec!["alice@example.com".into()],
                raw_rfc5322: b"Subject: Win prize\r\n\r\nClick now".to_vec(),
            })
            .await
            .expect("scan");
        assert_eq!(verdict.action, SpamAction::Quarantine);
        assert!(verdict.score > 9.0);
        assert_eq!(verdict.symbols, vec!["BAYES_SPAM", "SPF_FAIL"]);

        client.learn_spam(b"spam body").await.expect("learn spam");
        client.learn_ham(b"ham body").await.expect("learn ham");
    }
    #[tokio::test]
    async fn sync_settings_puts_scopes_and_deletes_stale() {
        use std::sync::{Arc, Mutex};
        let seen: Arc<Mutex<Vec<String>>> = Arc::new(Mutex::new(Vec::new()));
        let seen_put = Arc::clone(&seen);
        let seen_del = Arc::clone(&seen);
        let app = Router::new()
            .route(
                "/v1/settings",
                get(|| async {
                    Json(serde_json::json!({
                        "users": {"stale@example.com": {}},
                        "domains": {"example.com": {}}
                    }))
                }),
            )
            .route(
                "/v1/settings/users/{user}",
                axum::routing::put(
                    move |axum::extract::Path(user): axum::extract::Path<String>| {
                        let seen = Arc::clone(&seen_put);
                        async move {
                            seen.lock().expect("lock").push(format!("PUT user {user}"));
                            Json(serde_json::json!({}))
                        }
                    },
                )
                .delete(
                    move |axum::extract::Path(user): axum::extract::Path<String>| {
                        let seen = Arc::clone(&seen_del);
                        async move {
                            seen.lock()
                                .expect("lock")
                                .push(format!("DELETE user {user}"));
                            Json(serde_json::json!({}))
                        }
                    },
                ),
            );
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");
        tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });
        let client = MxShieldClient {
            base_url: format!("http://{addr}"),
            api_token: Some("test-token".into()),
            http: reqwest::Client::new(),
        };
        let scopes = vec![MxShieldScopeSettings {
            scope: "alice@example.com".into(),
            is_user: true,
            payload: serde_json::json!({"thresholds": {"reject": 1.0}}),
        }];
        let (pushed, deleted) = client.sync_settings(&scopes).await.expect("sync");
        assert_eq!((pushed, deleted), (1, 2));
        let seen = seen.lock().expect("lock").clone();
        assert!(
            seen.contains(&"PUT user alice@example.com".to_string()),
            "{seen:?}"
        );
        assert!(
            seen.contains(&"DELETE user stale@example.com".to_string()),
            "{seen:?}"
        );
    }
}
