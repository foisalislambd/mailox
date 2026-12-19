//! Watchdog alert dispatcher supporting Webhook (HTTP POST JSON),
//! Pushover API, and Email (via `SmtpEngine`) with per-service cooldown deduplication.

use std::collections::HashMap;
use std::sync::{Arc, RwLock};
use std::time::Duration;

use crate::core::{
    config::AlertsConfig,
    engines::{MailEnvelope, SmtpEngine},
    models::HealthStatus,
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

use crate::scheduler::watchdog::SystemHealthReport;

/// Structured alert event emitted when a watchdog component degrades or recovers.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AlertEvent {
    pub service: String,
    pub status: HealthStatus,
    pub detail: String,
    pub hostname: String,
    pub timestamp: DateTime<Utc>,
}

/// Outcome of dispatching an alert across configured channels.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[allow(clippy::struct_excessive_bools)]
pub struct AlertChannelResult {
    pub webhook_sent: bool,
    pub pushover_sent: bool,
    pub email_sent: bool,
    pub skipped_cooldown: bool,
    pub errors: Vec<String>,
}

/// Multi-channel alert dispatcher with per-service cooldown tracking.
pub struct AlertDispatcher {
    config: AlertsConfig,
    hostname: String,
    smtp: Option<Arc<dyn SmtpEngine>>,
    http: reqwest::Client,
    last_sent: RwLock<HashMap<String, DateTime<Utc>>>,
}

impl AlertDispatcher {
    pub fn new(
        config: AlertsConfig,
        hostname: impl Into<String>,
        smtp: Option<Arc<dyn SmtpEngine>>,
    ) -> Self {
        let http = reqwest::Client::builder()
            .timeout(Duration::from_secs(10))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());
        Self {
            config,
            hostname: hostname.into(),
            smtp,
            http,
            last_sent: RwLock::new(HashMap::new()),
        }
    }

    /// Inspect a `SystemHealthReport` and dispatch alerts for any degraded or unhealthy component.
    pub async fn notify_from_report(&self, report: &SystemHealthReport) -> Vec<AlertChannelResult> {
        let mut results = Vec::new();
        for svc in &report.services {
            if svc.status != HealthStatus::Healthy {
                let event = AlertEvent {
                    service: svc.name.clone(),
                    status: svc.status,
                    detail: svc.detail.clone(),
                    hostname: self.hostname.clone(),
                    timestamp: svc.checked_at,
                };
                results.push(self.dispatch(&event).await);
            }
        }
        results
    }

    /// Dispatch a single `AlertEvent` to all configured channels (respecting cooldown).
    pub async fn dispatch(&self, event: &AlertEvent) -> AlertChannelResult {
        let now = Utc::now();
        let cooldown = chrono::Duration::seconds(self.config.cooldown_secs as i64);
        if let Ok(guard) = self.last_sent.read() {
            if let Some(prev) = guard.get(&event.service) {
                if now.signed_duration_since(*prev) < cooldown {
                    return AlertChannelResult {
                        skipped_cooldown: true,
                        ..Default::default()
                    };
                }
            }
        }

        let mut res = AlertChannelResult::default();

        if let Some(ref url) = self.config.webhook_url {
            if !url.trim().is_empty() {
                match self.http.post(url).json(event).send().await {
                    Ok(resp) if resp.status().is_success() => res.webhook_sent = true,
                    Ok(resp) => res.errors.push(format!("webhook HTTP {}", resp.status())),
                    Err(e) => res.errors.push(format!("webhook error: {e}")),
                }
            }
        }

        if let (Some(token), Some(user)) = (&self.config.pushover_token, &self.config.pushover_user)
        {
            if !token.trim().is_empty() && !user.trim().is_empty() {
                let title = format!("Mailox Alert ({}): {}", self.hostname, event.service);
                let message = format!("[{:?}] {}", event.status, event.detail);
                let form = [
                    ("token", token.as_str()),
                    ("user", user.as_str()),
                    ("title", title.as_str()),
                    ("message", message.as_str()),
                ];
                match self
                    .http
                    .post(&self.config.pushover_api_url)
                    .form(&form)
                    .send()
                    .await
                {
                    Ok(resp) if resp.status().is_success() => res.pushover_sent = true,
                    Ok(resp) => res.errors.push(format!("pushover HTTP {}", resp.status())),
                    Err(e) => res.errors.push(format!("pushover error: {e}")),
                }
            }
        }

        if let (Some(to), Some(ref smtp)) = (&self.config.alert_email_to, &self.smtp) {
            if !to.trim().is_empty() {
                let raw = format!(
                    "From: {}\r\nTo: {to}\r\nSubject: [Mailox Alert] {} is {:?}\r\n\r\nHost: {}\r\nService: {}\r\nStatus: {:?}\r\nDetail: {}\r\n",
                    self.config.alert_email_from,
                    event.service,
                    event.status,
                    event.hostname,
                    event.service,
                    event.status,
                    event.detail
                );
                let env = MailEnvelope {
                    sender: self.config.alert_email_from.clone(),
                    recipients: vec![to.clone()],
                    raw_rfc5322: raw.into_bytes(),
                };
                match smtp.enqueue_message(env).await {
                    Ok(_) => res.email_sent = true,
                    Err(e) => res.errors.push(format!("email alert error: {e}")),
                }
            }
        }

        if res.webhook_sent || res.pushover_sent || res.email_sent {
            if let Ok(mut guard) = self.last_sent.write() {
                guard.insert(event.service.clone(), now);
            }
        }

        res
    }
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicUsize, Ordering};

    use crate::core::engines::LocalSmtpEngine;
    use axum::{http::StatusCode, routing::post, Router};
    use tokio::net::TcpListener;

    use super::*;

    #[tokio::test]
    async fn alert_dispatcher_sends_webhook_pushover_email_and_enforces_cooldown() {
        let hits = Arc::new(AtomicUsize::new(0));
        let h1 = Arc::clone(&hits);
        let h2 = Arc::clone(&hits);

        let app = Router::new()
            .route(
                "/webhook",
                post(move || {
                    let c = Arc::clone(&h1);
                    async move {
                        c.fetch_add(1, Ordering::SeqCst);
                        StatusCode::OK
                    }
                }),
            )
            .route(
                "/pushover",
                post(move || {
                    let c = Arc::clone(&h2);
                    async move {
                        c.fetch_add(1, Ordering::SeqCst);
                        StatusCode::OK
                    }
                }),
            );

        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");
        tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });

        let smtp = Arc::new(LocalSmtpEngine::default());
        let dispatcher = AlertDispatcher::new(
            AlertsConfig {
                webhook_url: Some(format!("http://{addr}/webhook")),
                pushover_api_url: format!("http://{addr}/pushover"),
                pushover_token: Some("tok".into()),
                pushover_user: Some("usr".into()),
                alert_email_to: Some("ops@example.com".into()),
                alert_email_from: "watchdog@example.com".into(),
                cooldown_secs: 300,
            },
            "mail.example.com",
            Some(smtp.clone()),
        );

        let event = AlertEvent {
            service: "mxwire".into(),
            status: HealthStatus::Unhealthy,
            detail: "SMTP port 25 unreachable".into(),
            hostname: "mail.example.com".into(),
            timestamp: Utc::now(),
        };

        let r1 = dispatcher.dispatch(&event).await;
        assert!(r1.webhook_sent && r1.pushover_sent && r1.email_sent);
        assert!(!r1.skipped_cooldown);
        assert_eq!(hits.load(Ordering::SeqCst), 2);
        assert_eq!(smtp.queue_depth().await.expect("depth"), 1);

        // Second alert within cooldown is deduplicated
        let r2 = dispatcher.dispatch(&event).await;
        assert!(r2.skipped_cooldown);
        assert_eq!(hits.load(Ordering::SeqCst), 2);
    }
}
