//! Live HTTP/WebDAV client for `davbay` (RFC 4791 CalDAV, RFC 6352 CardDAV,
//! principal provisioning under `/dav/principals/{user}/`, and `/health` probe).

use std::time::Duration;

use async_trait::async_trait;
use chrono::Utc;

use crate::core::{
    config::EnginesConfig,
    engines::DavEngine,
    error::{MailoxError, Result},
    models::{HealthStatus, ServiceHealth},
};

/// HTTP/WebDAV client for the standalone `davbay` CalDAV/CardDAV engine.
#[derive(Debug, Clone)]
pub struct DavBayClient {
    pub base_url: String,
    http: reqwest::Client,
}

impl DavBayClient {
    pub fn from_config(cfg: &EnginesConfig) -> Self {
        let timeout = Duration::from_secs(cfg.request_timeout_secs.max(1));
        let http = reqwest::Client::builder()
            .timeout(timeout)
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());
        Self {
            base_url: cfg.davbay_http_url.trim_end_matches('/').to_string(),
            http,
        }
    }

    fn principal_segment(email: &str) -> String {
        email.trim().to_ascii_lowercase()
    }
}

#[async_trait]
impl DavEngine for DavBayClient {
    fn name(&self) -> &'static str {
        "davbay"
    }

    async fn health(&self) -> ServiceHealth {
        let url = format!("{}/health", self.base_url);
        match self.http.get(&url).send().await {
            Ok(resp) if resp.status().is_success() => ServiceHealth {
                name: self.name().into(),
                status: HealthStatus::Healthy,
                detail: format!("davbay WebDAV healthy ({url})"),
                checked_at: Utc::now(),
            },
            Ok(resp) => ServiceHealth {
                name: self.name().into(),
                status: HealthStatus::Degraded,
                detail: format!("davbay returned HTTP {}", resp.status()),
                checked_at: Utc::now(),
            },
            Err(e) => ServiceHealth {
                name: self.name().into(),
                status: HealthStatus::Unhealthy,
                detail: format!("davbay unreachable ({url}): {e}"),
                checked_at: Utc::now(),
            },
        }
    }

    async fn provision_principal(&self, email: &str, display_name: &str) -> Result<()> {
        let user = Self::principal_segment(email);
        let url = format!("{}/dav/principals/{user}/", self.base_url);
        let method = reqwest::Method::from_bytes(b"MKCOL").map_err(|e| MailoxError::Engine {
            engine: "davbay".into(),
            message: format!("invalid MKCOL method: {e}"),
        })?;
        let resp = self
            .http
            .request(method, &url)
            .header("X-Mailox-Display-Name", display_name)
            .send()
            .await
            .map_err(|e| MailoxError::Engine {
                engine: "davbay".into(),
                message: format!("MKCOL principal failed: {e}"),
            })?;
        if !resp.status().is_success() && resp.status().as_u16() != 405 {
            return Err(MailoxError::Engine {
                engine: "davbay".into(),
                message: format!("MKCOL principal returned HTTP {}", resp.status()),
            });
        }
        Ok(())
    }

    async fn delete_principal(&self, email: &str) -> Result<()> {
        let user = Self::principal_segment(email);
        let url = format!("{}/dav/principals/{user}/", self.base_url);
        let resp = self
            .http
            .delete(&url)
            .send()
            .await
            .map_err(|e| MailoxError::Engine {
                engine: "davbay".into(),
                message: format!("DELETE principal failed: {e}"),
            })?;
        if !resp.status().is_success() && resp.status().as_u16() != 404 {
            return Err(MailoxError::Engine {
                engine: "davbay".into(),
                message: format!("DELETE principal returned HTTP {}", resp.status()),
            });
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use axum::{
        http::StatusCode,
        routing::{any, get},
        Router,
    };
    use tokio::net::TcpListener;

    use super::*;

    #[tokio::test]
    async fn davbay_client_live_health_and_principal_lifecycle_work() {
        let app = Router::new()
            .route("/health", get(|| async { (StatusCode::OK, "ok") }))
            .route(
                "/dav/principals/{user}/",
                any(|req: axum::extract::Request| async move {
                    match req.method().as_str() {
                        "MKCOL" => StatusCode::CREATED,
                        "DELETE" => StatusCode::NO_CONTENT,
                        _ => StatusCode::OK,
                    }
                }),
            );

        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");
        tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });

        let client = DavBayClient {
            base_url: format!("http://{addr}"),
            http: reqwest::Client::new(),
        };

        assert_eq!(client.health().await.status, HealthStatus::Healthy);
        client
            .provision_principal("alice@example.com", "Alice")
            .await
            .expect("provision");
        client
            .delete_principal("alice@example.com")
            .await
            .expect("delete");
    }
}
