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
    models::{SpamPolicy, SpamPolicyKind, SpamSettings},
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

/// One scope's settings in mxshield's `/v1/settings` wire shape
/// (`SpamSettings` there): fully-resolved thresholds plus allow/block
/// lists from spam policies. mxshield resolves user-over-domain with
/// no merging, so each scope is pushed fully resolved.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct MxShieldScopeSettings {
    /// Mailbox address (user scope) or bare domain (domain scope).
    pub scope: String,
    pub is_user: bool,
    pub payload: serde_json::Value,
}

/// Map mailox effective thresholds onto mxshield's five monotonic
/// cut-offs. `greylist`/`soft_reject` interpolate between add-header
/// and quarantine; out-of-order effective values (e.g. a lone very low
/// reject threshold) are clamped so mxshield never rejects the PUT.
fn mxshield_thresholds(eff: &EffectiveSpamSettings) -> serde_json::Value {
    let reject = f64::from(eff.reject_threshold);
    let quarantine = f64::from(eff.quarantine_threshold).min(reject);
    let add_header = f64::from(eff.add_header_threshold).min(quarantine);
    let span = quarantine - add_header;
    serde_json::json!({
        "add_header": add_header,
        "greylist": add_header + span / 3.0,
        "soft_reject": add_header + 2.0 * span / 3.0,
        "quarantine": quarantine,
        "reject": reject,
    })
}

/// Build the per-scope payloads to push to mxshield from current
/// repository state: every scope with spam settings and/or active
/// allow/block policies. Policy values that look like addresses go to
/// `allow_senders`/`block_senders`, bare domains to
/// `allow_domains`/`block_domains`.
pub async fn build_mxshield_scopes(
    cfg: &MailoxConfig,
    repo: &dyn MailoxRepository,
) -> Result<Vec<MxShieldScopeSettings>> {
    let all_settings = repo.list_spam_settings().await?;
    let policies = repo.list_spam_policies(None).await?;
    let mut scopes: BTreeMap<
        String,
        (
            EffectiveSpamSettings,
            Vec<String>,
            Vec<String>,
            Vec<String>,
            Vec<String>,
        ),
    > = BTreeMap::new();
    let mut entry_for = |scope: &str,
                         scopes: &mut BTreeMap<
        String,
        (
            EffectiveSpamSettings,
            Vec<String>,
            Vec<String>,
            Vec<String>,
            Vec<String>,
        ),
    >| {
        let scope = scope.trim().to_ascii_lowercase();
        scopes.entry(scope.clone()).or_insert_with(|| {
            let eff = if scope.contains('@') {
                effective_for(cfg, &all_settings, &scope)
            } else {
                effective_for(cfg, &all_settings, &format!("postmaster@{scope}"))
            };
            (eff, Vec::new(), Vec::new(), Vec::new(), Vec::new())
        });
        scope
    };
    for settings in &all_settings {
        entry_for(&settings.scope, &mut scopes);
    }
    // `global` policies apply to every scope; mxshield has no global
    // scope, so they are merged into each pushed scope below (seeding
    // one scope per active domain when nothing else exists).
    let global_policies: Vec<&SpamPolicy> = policies
        .iter()
        .filter(|p| p.active && p.scope.trim().eq_ignore_ascii_case("global"))
        .collect();
    if !global_policies.is_empty() && scopes.is_empty() {
        if let Ok(domains) = repo.list_domains().await {
            for domain in domains.iter().filter(|d| d.active) {
                entry_for(&domain.domain, &mut scopes);
            }
        }
    }
    for policy in policies
        .iter()
        .filter(|p| p.active && !p.scope.trim().eq_ignore_ascii_case("global"))
    {
        let scope = entry_for(&policy.scope, &mut scopes);
        let value = policy.value.trim().to_ascii_lowercase();
        if value.is_empty() {
            continue;
        }
        let entry = scopes.get_mut(&scope).expect("entry just inserted");
        let list = match (policy.kind, value.contains('@')) {
            (SpamPolicyKind::Whitelist, true) => &mut entry.1,
            (SpamPolicyKind::Blacklist, true) => &mut entry.2,
            (SpamPolicyKind::Whitelist, false) => &mut entry.3,
            (SpamPolicyKind::Blacklist, false) => &mut entry.4,
        };
        if !list.contains(&value) {
            list.push(value);
        }
    }
    // Merge global allow/block entries into every scope.
    if !global_policies.is_empty() {
        for entry in scopes.values_mut() {
            for policy in &global_policies {
                let value = policy.value.trim().to_ascii_lowercase();
                if value.is_empty() {
                    continue;
                }
                let list = match (policy.kind, value.contains('@')) {
                    (SpamPolicyKind::Whitelist, true) => &mut entry.1,
                    (SpamPolicyKind::Blacklist, true) => &mut entry.2,
                    (SpamPolicyKind::Whitelist, false) => &mut entry.3,
                    (SpamPolicyKind::Blacklist, false) => &mut entry.4,
                };
                if !list.contains(&value) {
                    list.push(value);
                }
            }
        }
    }
    Ok(scopes
        .into_iter()
        .map(
            |(scope, (eff, allow_senders, block_senders, allow_domains, block_domains))| {
                MxShieldScopeSettings {
                    is_user: scope.contains('@'),
                    payload: serde_json::json!({
                        "thresholds": mxshield_thresholds(&eff),
                        "allow_senders": allow_senders,
                        "block_senders": block_senders,
                        "allow_domains": allow_domains,
                        "block_domains": block_domains,
                        "custom_rules": [],
                        "greylist_enabled": eff.greylist_enabled,
                        // mailox bayes_autolearn=false means no Bayes for
                        // the scope; mxshield's opt-out is bayes_enabled.
                        "bayes_enabled": eff.bayes_autolearn,
                    }),
                    scope,
                }
            },
        )
        .collect())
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
    #[test]
    fn mxshield_thresholds_are_monotonic_even_for_lone_low_reject() {
        let eff = EffectiveSpamSettings {
            reject_threshold: -100.0,
            quarantine_threshold: 10.5,
            add_header_threshold: 6.0,
            greylist_enabled: true,
            bayes_autolearn: true,
        };
        let t = mxshield_thresholds(&eff);
        let vals: Vec<f64> = [
            "add_header",
            "greylist",
            "soft_reject",
            "quarantine",
            "reject",
        ]
        .iter()
        .map(|k| t[*k].as_f64().expect("number"))
        .collect();
        assert!(vals.windows(2).all(|w| w[0] <= w[1]), "{vals:?}");
        assert_eq!(vals[4], -100.0);
    }
}
