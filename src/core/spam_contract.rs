//! Engine contract for per-user spam + routing settings.
//!
//! mailox owns the settings (panel/API + database); mxshield and
//! mxwire consume them. The contract (documented in
//! `docs/ENGINE-CONTRACT-SPAM-ROUTING.md`) is a versioned JSON document
//! mailox writes atomically to `<config_dir>/spam-routing.json`
//! whenever spam settings, spam policies, or routing maps change, and
//! also serves at `GET /api/v1/engine-contract/spam-routing` for
//! engines that prefer polling. Engines must ignore unknown fields
//! and treat a missing file as "server defaults only".

use std::collections::BTreeMap;
use std::path::Path;

use chrono::Utc;
use serde::Serialize;

use crate::core::{
    models::{SpamPolicy, SpamSettings},
    MailoxConfig, Result,
};
use crate::db::MailoxRepository;

/// Contract schema version. Bump only on breaking shape changes.
pub const CONTRACT_VERSION: u32 = 1;

/// Fully-resolved spam thresholds for one scope (no inheritance left).
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct EffectiveSpamSettings {
    pub reject_threshold: f32,
    pub quarantine_threshold: f32,
    pub add_header_threshold: f32,
    pub greylist_enabled: bool,
    pub bayes_autolearn: bool,
}

impl EffectiveSpamSettings {
    pub fn server_defaults(cfg: &MailoxConfig) -> Self {
        Self {
            reject_threshold: cfg.engines.spam.reject_threshold,
            // Quarantine sits between add-header and reject by default.
            quarantine_threshold: f32::midpoint(
                cfg.engines.spam.add_header_threshold,
                cfg.engines.spam.reject_threshold,
            ),
            add_header_threshold: cfg.engines.spam.add_header_threshold,
            greylist_enabled: cfg.engines.spam.greylist_enabled,
            bayes_autolearn: true,
        }
    }

    fn overlay(&mut self, settings: &SpamSettings) {
        if let Some(v) = settings.reject_threshold {
            self.reject_threshold = v;
        }
        if let Some(v) = settings.quarantine_threshold {
            self.quarantine_threshold = v;
        }
        if let Some(v) = settings.add_header_threshold {
            self.add_header_threshold = v;
        }
        if let Some(v) = settings.greylist_enabled {
            self.greylist_enabled = v;
        }
        if let Some(v) = settings.bayes_autolearn {
            self.bayes_autolearn = v;
        }
    }
}

/// Resolve effective settings for a recipient: server defaults, then
/// domain settings, then mailbox settings.
pub fn effective_for(
    cfg: &MailoxConfig,
    all: &[SpamSettings],
    recipient: &str,
) -> EffectiveSpamSettings {
    let recipient = recipient.trim().to_ascii_lowercase();
    let mut effective = EffectiveSpamSettings::server_defaults(cfg);
    if let Some((_, domain)) = recipient.rsplit_once('@') {
        if let Some(domain_settings) = all.iter().find(|s| s.scope == domain) {
            effective.overlay(domain_settings);
        }
    }
    if let Some(mailbox_settings) = all.iter().find(|s| s.scope == recipient) {
        effective.overlay(mailbox_settings);
    }
    effective
}

/// The exported contract document.
#[derive(Debug, Clone, Serialize)]
pub struct SpamRoutingContract {
    pub version: u32,
    pub generated_at: chrono::DateTime<Utc>,
    pub defaults: EffectiveSpamSettings,
    /// scope (mailbox or domain) -> resolved settings for that scope.
    pub scopes: BTreeMap<String, EffectiveSpamSettings>,
    /// Allow/block list entries (existing spam policies).
    pub policies: Vec<SpamPolicy>,
    /// Routing maps mxwire applies (transports/relay/BCC/TLS/recipient).
    pub routing: serde_json::Value,
}

/// Build the contract document from current repository state.
pub async fn build_contract(
    cfg: &MailoxConfig,
    repo: &dyn MailoxRepository,
) -> Result<SpamRoutingContract> {
    let all_settings = repo.list_spam_settings().await?;
    let mut scopes = BTreeMap::new();
    for settings in &all_settings {
        // Resolve each scope against defaults + its parent domain.
        let effective = if settings.scope.contains('@') {
            effective_for(cfg, &all_settings, &settings.scope)
        } else {
            let mut eff = EffectiveSpamSettings::server_defaults(cfg);
            eff.overlay(settings);
            eff
        };
        scopes.insert(settings.scope.clone(), effective);
    }
    let routing = serde_json::json!({
        "transports": repo.list_transports().await?,
        "relayhosts": repo.list_relayhosts().await?,
        "fwdhosts": repo.list_forwarding_hosts().await?,
        "tls_policies": repo.list_tls_policies().await?,
        "bcc_maps": repo.list_bcc_maps().await?,
        "recipient_maps": repo.list_recipient_maps().await?,
        "ratelimits": repo.list_ratelimits().await?,
    });
    Ok(SpamRoutingContract {
        version: CONTRACT_VERSION,
        generated_at: Utc::now(),
        defaults: EffectiveSpamSettings::server_defaults(cfg),
        scopes,
        policies: repo.list_spam_policies(None).await?,
        routing,
    })
}

/// Atomically write the contract to `<dir>/spam-routing.json`
/// (write-temp-then-rename so engines never read a partial file).
pub async fn export_contract(
    cfg: &MailoxConfig,
    repo: &dyn MailoxRepository,
    dir: &Path,
) -> Result<std::path::PathBuf> {
    let contract = build_contract(cfg, repo).await?;
    let json = serde_json::to_vec_pretty(&contract).map_err(|e| {
        crate::core::MailoxError::Internal(format!("spam-routing contract serialize: {e}"))
    })?;
    std::fs::create_dir_all(dir).map_err(|e| {
        crate::core::MailoxError::Internal(format!("spam-routing contract dir: {e}"))
    })?;
    let target = dir.join("spam-routing.json");
    let tmp = dir.join(".spam-routing.json.tmp");
    std::fs::write(&tmp, &json).map_err(|e| {
        crate::core::MailoxError::Internal(format!("spam-routing contract write: {e}"))
    })?;
    std::fs::rename(&tmp, &target).map_err(|e| {
        crate::core::MailoxError::Internal(format!("spam-routing contract rename: {e}"))
    })?;
    Ok(target)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn settings(scope: &str, reject: Option<f32>) -> SpamSettings {
        SpamSettings {
            scope: scope.into(),
            reject_threshold: reject,
            quarantine_threshold: None,
            add_header_threshold: None,
            greylist_enabled: None,
            bayes_autolearn: None,
            updated_at: Utc::now(),
        }
    }

    #[test]
    fn inheritance_mailbox_over_domain_over_defaults() {
        let cfg = MailoxConfig::default();
        let all = vec![
            settings("example.com", Some(20.0)),
            settings("alice@example.com", Some(8.0)),
        ];
        assert_eq!(
            effective_for(&cfg, &all, "alice@example.com").reject_threshold,
            8.0
        );
        assert_eq!(
            effective_for(&cfg, &all, "bob@example.com").reject_threshold,
            20.0
        );
        assert_eq!(
            effective_for(&cfg, &all, "carol@other.org").reject_threshold,
            cfg.engines.spam.reject_threshold
        );
    }
}
