//! Integration traits for the 4 standalone Rust engines orchestrated by Mailox:
//! - `SmtpEngine` (`mxwire`)
//! - `MailStoreEngine` (`dovecrate`)
//! - `SpamEngine` (`mxshield`)
//! - `DavEngine` (`davbay`)

use std::sync::Arc;

use async_trait::async_trait;
use chrono::Utc;
use serde::{Deserialize, Serialize};

use crate::{
    error::Result,
    models::{HealthStatus, ServiceHealth},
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

/// Standalone SMTP / MTA engine trait (implemented by `mxwire`).
#[async_trait]
pub trait SmtpEngine: Send + Sync {
    fn name(&self) -> &'static str;
    async fn health(&self) -> ServiceHealth;
    async fn enqueue_message(&self, envelope: MailEnvelope) -> Result<String>;
    async fn queue_depth(&self) -> Result<u64>;
    async fn reload_domains(&self, domains: &[String]) -> Result<()>;
}

/// Standalone IMAP/LMTP/POP3/JMAP/Sieve mail store engine trait (implemented by `dovecrate`).
#[async_trait]
pub trait MailStoreEngine: Send + Sync {
    fn name(&self) -> &'static str;
    async fn health(&self) -> ServiceHealth;
    async fn provision_mailbox(&self, email: &str, quota_bytes: i64) -> Result<()>;
    async fn delete_mailbox(&self, email: &str) -> Result<()>;
    async fn mailbox_usage_bytes(&self, email: &str) -> Result<i64>;
    async fn deliver_lmtp(&self, recipient: &str, raw_message: &[u8]) -> Result<()>;
}

/// Standalone anti-spam & security engine trait (implemented by `mxshield`).
#[async_trait]
pub trait SpamEngine: Send + Sync {
    fn name(&self) -> &'static str;
    async fn health(&self) -> ServiceHealth;
    async fn scan_message(&self, envelope: &MailEnvelope) -> Result<SpamScanResult>;
    async fn learn_spam(&self, raw_message: &[u8]) -> Result<()>;
    async fn learn_ham(&self, raw_message: &[u8]) -> Result<()>;
}

/// Standalone CalDAV / CardDAV engine trait (implemented by `davbay`).
#[async_trait]
pub trait DavEngine: Send + Sync {
    fn name(&self) -> &'static str;
    async fn health(&self) -> ServiceHealth;
    async fn provision_principal(&self, email: &str, display_name: &str) -> Result<()>;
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
    /// Construct a registry backed by in-process stub adapters for standalone
    /// development, testing, and bootstrapping before external engines are attached.
    pub fn noop() -> Self {
        Self {
            smtp: Arc::new(StubSmtpEngine),
            store: Arc::new(StubMailStoreEngine),
            spam: Arc::new(StubSpamEngine),
            dav: Arc::new(StubDavEngine),
        }
    }
}

/// Stub adapter for `mxwire` used in standalone/test mode.
pub struct StubSmtpEngine;

#[async_trait]
impl SmtpEngine for StubSmtpEngine {
    fn name(&self) -> &'static str {
        "mxwire (stub)"
    }

    async fn health(&self) -> ServiceHealth {
        ServiceHealth {
            name: self.name().to_string(),
            status: HealthStatus::Healthy,
            detail: "standalone stub adapter active".to_string(),
            checked_at: Utc::now(),
        }
    }

    async fn enqueue_message(&self, _envelope: MailEnvelope) -> Result<String> {
        Ok(format!("Q{}", uuid::Uuid::new_v4().simple()))
    }

    async fn queue_depth(&self) -> Result<u64> {
        Ok(0)
    }

    async fn reload_domains(&self, _domains: &[String]) -> Result<()> {
        Ok(())
    }
}

/// Stub adapter for `dovecrate` used in standalone/test mode.
pub struct StubMailStoreEngine;

#[async_trait]
impl MailStoreEngine for StubMailStoreEngine {
    fn name(&self) -> &'static str {
        "dovecrate (stub)"
    }

    async fn health(&self) -> ServiceHealth {
        ServiceHealth {
            name: self.name().to_string(),
            status: HealthStatus::Healthy,
            detail: "standalone stub adapter active".to_string(),
            checked_at: Utc::now(),
        }
    }

    async fn provision_mailbox(&self, _email: &str, _quota_bytes: i64) -> Result<()> {
        Ok(())
    }

    async fn delete_mailbox(&self, _email: &str) -> Result<()> {
        Ok(())
    }

    async fn mailbox_usage_bytes(&self, _email: &str) -> Result<i64> {
        Ok(0)
    }

    async fn deliver_lmtp(&self, _recipient: &str, _raw_message: &[u8]) -> Result<()> {
        Ok(())
    }
}

/// Stub adapter for `mxshield` used in standalone/test mode.
pub struct StubSpamEngine;

#[async_trait]
impl SpamEngine for StubSpamEngine {
    fn name(&self) -> &'static str {
        "mxshield (stub)"
    }

    async fn health(&self) -> ServiceHealth {
        ServiceHealth {
            name: self.name().to_string(),
            status: HealthStatus::Healthy,
            detail: "standalone stub adapter active".to_string(),
            checked_at: Utc::now(),
        }
    }

    async fn scan_message(&self, _envelope: &MailEnvelope) -> Result<SpamScanResult> {
        Ok(SpamScanResult {
            score: 0.0,
            action: SpamAction::Accept,
            symbols: vec!["STUB_CLEAN".to_string()],
        })
    }

    async fn learn_spam(&self, _raw_message: &[u8]) -> Result<()> {
        Ok(())
    }

    async fn learn_ham(&self, _raw_message: &[u8]) -> Result<()> {
        Ok(())
    }
}

/// Stub adapter for `davbay` used in standalone/test mode.
pub struct StubDavEngine;

#[async_trait]
impl DavEngine for StubDavEngine {
    fn name(&self) -> &'static str {
        "davbay (stub)"
    }

    async fn health(&self) -> ServiceHealth {
        ServiceHealth {
            name: self.name().to_string(),
            status: HealthStatus::Healthy,
            detail: "standalone stub adapter active".to_string(),
            checked_at: Utc::now(),
        }
    }

    async fn provision_principal(&self, _email: &str, _display_name: &str) -> Result<()> {
        Ok(())
    }

    async fn delete_principal(&self, _email: &str) -> Result<()> {
        Ok(())
    }
}
