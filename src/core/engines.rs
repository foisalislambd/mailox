//! Integration traits for the 4 standalone Rust engines orchestrated by Mailox:
//! - `SmtpEngine` (`mxwire`)
//! - `MailStoreEngine` (`dovecrate`)
//! - `SpamEngine` (`mxshield`)
//! - `DavEngine` (`davbay`)

use std::sync::{Arc, RwLock};

use async_trait::async_trait;
use chrono::Utc;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::core::{
    clients::{
        davbay::DavBayClient, dovecrate::DovecrateClient, mxshield::MxShieldClient,
        mxwire::MxWireClient,
    },
    config::EnginesConfig,
    error::Result,
    models::{HealthStatus, QueuedMessage, ServiceHealth},
};

/// Outbound or inbound message envelope passed between engines.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MailEnvelope {
    pub sender: String,
    pub recipients: Vec<String>,
    pub raw_rfc5322: Vec<u8>,
}

/// Result of scanning a message through `mxshield`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SpamScanResult {
    pub score: f32,
    pub action: SpamAction,
    pub symbols: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SpamAction {
    Accept,
    AddHeader,
    Greylist,
    Quarantine,
    Reject,
}

/// Standalone SMTP / MTA engine trait (wired to `mxwire`).
#[async_trait]
pub trait SmtpEngine: Send + Sync {
    fn name(&self) -> &'static str;
    async fn health(&self) -> ServiceHealth;
    async fn enqueue_message(&self, envelope: MailEnvelope) -> Result<String>;
    async fn queue_depth(&self) -> Result<u64>;
    async fn list_queue(&self) -> Result<Vec<QueuedMessage>>;
    async fn flush_queue(&self) -> Result<u64>;
    async fn delete_queue_item(&self, id: &str) -> Result<bool>;
    /// Retry one message now (clears hold). False if not found.
    async fn retry_queue_item(&self, id: &str) -> Result<bool>;
    /// Hold one message: no delivery attempts until released.
    async fn hold_queue_item(&self, id: &str) -> Result<bool>;
    /// Release a held message and make it due immediately.
    async fn release_queue_item(&self, id: &str) -> Result<bool>;
    async fn reload_domains(&self, domains: &[String]) -> Result<()>;
}

/// Standalone IMAP/LMTP/POP3/JMAP/Sieve mail store engine trait (wired to `dovecrate`).
#[async_trait]
pub trait MailStoreEngine: Send + Sync {
    fn name(&self) -> &'static str;
    async fn health(&self) -> ServiceHealth;
    async fn provision_mailbox(
        &self,
        email: &str,
        quota_bytes: i64,
        password: Option<&str>,
    ) -> Result<()>;
    async fn delete_mailbox(&self, email: &str) -> Result<()>;
    async fn mailbox_usage_bytes(&self, email: &str) -> Result<i64>;
    async fn deliver_lmtp(&self, recipient: &str, raw_message: &[u8]) -> Result<()>;
}

/// Standalone anti-spam & security engine trait (wired to `mxshield`).
#[async_trait]
pub trait SpamEngine: Send + Sync {
    fn name(&self) -> &'static str;
    async fn health(&self) -> ServiceHealth;
    async fn scan_message(&self, envelope: &MailEnvelope) -> Result<SpamScanResult>;
    async fn learn_spam(&self, raw_message: &[u8]) -> Result<()>;
    async fn learn_ham(&self, raw_message: &[u8]) -> Result<()>;
}

/// Standalone CalDAV / CardDAV engine trait (wired to `davbay`).
#[async_trait]
pub trait DavEngine: Send + Sync {
    fn name(&self) -> &'static str;
    async fn health(&self) -> ServiceHealth;
    /// Provision/update a DAV principal. `password_hash` is the mailbox's
    /// Argon2 PHC copy (davbay stores it as-is); `None` leaves the
    /// credential unchanged for an existing principal.
    async fn provision_principal(
        &self,
        email: &str,
        display_name: &str,
        password_hash: Option<&str>,
    ) -> Result<()>;
    async fn delete_principal(&self, email: &str) -> Result<()>;
}

/// Holds the active engine implementations for the Mailox orchestrator.
#[derive(Clone)]
pub struct EngineRegistry {
    pub smtp: Arc<dyn SmtpEngine>,
    pub store: Arc<dyn MailStoreEngine>,
    pub spam: Arc<dyn SpamEngine>,
    pub dav: Arc<dyn DavEngine>,
}

impl EngineRegistry {
    /// Construct a registry backed by in-memory local adapters for standalone
    /// development, testing, and single-binary operation.
    pub fn noop() -> Self {
        Self {
            smtp: Arc::new(LocalSmtpEngine::default()),
            store: Arc::new(LocalMailStoreEngine::default()),
            spam: Arc::new(LocalSpamEngine),
            dav: Arc::new(LocalDavEngine),
        }
    }

    /// Construct a live network-backed registry wired to the 4 standalone Rust engines
    /// (`mxwire`, `dovecrate`, `mxshield`, `davbay`) using `EnginesConfig`.
    pub fn live(cfg: &EnginesConfig) -> Self {
        Self {
            smtp: Arc::new(MxWireClient::from_config(cfg)),
            store: Arc::new(DovecrateClient::from_config(cfg)),
            spam: Arc::new(MxShieldClient::from_config(cfg)),
            dav: Arc::new(DavBayClient::from_config(cfg)),
        }
    }

    /// Construct either live network clients (when `cfg.live_mode == true`) or local adapters.
    pub fn from_config(cfg: &EnginesConfig) -> Self {
        if cfg.live_mode {
            Self::live(cfg)
        } else {
            Self::noop()
        }
    }
}

/// In-memory SMTP queue adapter used in standalone/test mode.
#[derive(Default)]
pub struct LocalSmtpEngine {
    queue: RwLock<Vec<QueuedMessage>>,
}

#[async_trait]
impl SmtpEngine for LocalSmtpEngine {
    fn name(&self) -> &'static str {
        "mxwire (local)"
    }

    async fn health(&self) -> ServiceHealth {
        ServiceHealth {
            name: self.name().to_string(),
            status: HealthStatus::Healthy,
            detail: "local in-memory queue active".to_string(),
            checked_at: Utc::now(),
        }
    }

    async fn enqueue_message(&self, envelope: MailEnvelope) -> Result<String> {
        let id = format!("local-{}", Uuid::new_v4().simple());
        let item = QueuedMessage {
            id: id.clone(),
            sender: envelope.sender,
            recipients: envelope.recipients,
            size_bytes: envelope.raw_rfc5322.len() as u64,
            attempts: 0,
            last_error: None,
            next_attempt_at: Some(Utc::now()),
            held: false,
            created_at: Utc::now(),
        };
        if let Ok(mut q) = self.queue.write() {
            q.push(item);
        }
        Ok(id)
    }

    async fn queue_depth(&self) -> Result<u64> {
        Ok(self.queue.read().map_or(0, |q| q.len() as u64))
    }

    async fn list_queue(&self) -> Result<Vec<QueuedMessage>> {
        Ok(self.queue.read().map(|q| q.clone()).unwrap_or_default())
    }

    async fn flush_queue(&self) -> Result<u64> {
        if let Ok(mut q) = self.queue.write() {
            let now = Utc::now();
            let mut count = 0u64;
            for item in q.iter_mut() {
                if !item.held {
                    item.next_attempt_at = Some(now);
                    count += 1;
                }
            }
            return Ok(count);
        }
        Ok(0)
    }

    async fn retry_queue_item(&self, id: &str) -> Result<bool> {
        if let Ok(mut q) = self.queue.write() {
            if let Some(item) = q.iter_mut().find(|i| i.id == id) {
                item.held = false;
                item.next_attempt_at = Some(Utc::now());
                return Ok(true);
            }
        }
        Ok(false)
    }

    async fn hold_queue_item(&self, id: &str) -> Result<bool> {
        if let Ok(mut q) = self.queue.write() {
            if let Some(item) = q.iter_mut().find(|i| i.id == id) {
                item.held = true;
                // Far-future next attempt so a file-queue engine that only
                // honours next_attempt_at also stops retrying.
                item.next_attempt_at = Some(Utc::now() + chrono::Duration::days(3650));
                return Ok(true);
            }
        }
        Ok(false)
    }

    async fn release_queue_item(&self, id: &str) -> Result<bool> {
        self.retry_queue_item(id).await
    }

    async fn delete_queue_item(&self, id: &str) -> Result<bool> {
        if let Ok(mut q) = self.queue.write() {
            let before = q.len();
            q.retain(|item| item.id != id);
            return Ok(q.len() < before);
        }
        Ok(false)
    }

    async fn reload_domains(&self, _domains: &[String]) -> Result<()> {
        Ok(())
    }
}

/// In-memory mail store adapter used in standalone/test mode.
#[derive(Default)]
pub struct LocalMailStoreEngine {
    delivered: RwLock<Vec<(String, Vec<u8>)>>,
}

impl LocalMailStoreEngine {
    pub fn delivered_count(&self) -> usize {
        self.delivered.read().map_or(0, |d| d.len())
    }
}

#[async_trait]
impl MailStoreEngine for LocalMailStoreEngine {
    fn name(&self) -> &'static str {
        "dovecrate (local)"
    }

    async fn health(&self) -> ServiceHealth {
        ServiceHealth {
            name: self.name().to_string(),
            status: HealthStatus::Healthy,
            detail: "local mail store adapter active".to_string(),
            checked_at: Utc::now(),
        }
    }

    async fn provision_mailbox(
        &self,
        _email: &str,
        _quota_bytes: i64,
        _password: Option<&str>,
    ) -> Result<()> {
        Ok(())
    }

    async fn delete_mailbox(&self, _email: &str) -> Result<()> {
        Ok(())
    }

    async fn mailbox_usage_bytes(&self, _email: &str) -> Result<i64> {
        Ok(0)
    }

    async fn deliver_lmtp(&self, recipient: &str, raw_message: &[u8]) -> Result<()> {
        if let Ok(mut d) = self.delivered.write() {
            d.push((recipient.to_string(), raw_message.to_vec()));
        }
        Ok(())
    }
}

/// Local anti-spam adapter used in standalone/test mode.
pub struct LocalSpamEngine;

#[async_trait]
impl SpamEngine for LocalSpamEngine {
    fn name(&self) -> &'static str {
        "mxshield (local)"
    }

    async fn health(&self) -> ServiceHealth {
        ServiceHealth {
            name: self.name().to_string(),
            status: HealthStatus::Healthy,
            detail: "local anti-spam adapter active".to_string(),
            checked_at: Utc::now(),
        }
    }

    async fn scan_message(&self, _envelope: &MailEnvelope) -> Result<SpamScanResult> {
        Ok(SpamScanResult {
            score: 0.0,
            action: SpamAction::Accept,
            symbols: Vec::new(),
        })
    }

    async fn learn_spam(&self, _raw_message: &[u8]) -> Result<()> {
        Ok(())
    }

    async fn learn_ham(&self, _raw_message: &[u8]) -> Result<()> {
        Ok(())
    }
}

/// Local CalDAV/CardDAV adapter used in standalone/test mode.
pub struct LocalDavEngine;

#[async_trait]
impl DavEngine for LocalDavEngine {
    fn name(&self) -> &'static str {
        "davbay (local)"
    }

    async fn health(&self) -> ServiceHealth {
        ServiceHealth {
            name: self.name().to_string(),
            status: HealthStatus::Healthy,
            detail: "local DAV adapter active".to_string(),
            checked_at: Utc::now(),
        }
    }

    async fn provision_principal(
        &self,
        _email: &str,
        _display_name: &str,
        _password_hash: Option<&str>,
    ) -> Result<()> {
        Ok(())
    }

    async fn delete_principal(&self, _email: &str) -> Result<()> {
        Ok(())
    }
}
