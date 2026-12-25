//! Operator settings: panel-editable key/value settings persisted in the
//! `settings` table, layered over file/env config. Only allowlisted keys
//! with validated values can be written through the API; secrets are never
//! settings (they stay in env/config files).

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use crate::core::{error::MailoxError, MailoxConfig, Result};

/// Typed view returned by `GET /api/v1/settings`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OperatorSettings {
    pub display_name: String,
    pub admin_email: String,
    pub hostname: String,
    pub public_url: String,
    /// Default MTA-STS mode for domains without an explicit policy.
    pub mta_sts_mode: String,
    pub mta_sts_max_age: u64,
    /// TLS-RPT report mailbox local part (rua=mailto:<this>@<domain>).
    pub tls_rpt_local_part: String,
    pub backup_enabled: bool,
    pub backup_retention_count: usize,
    pub backup_interval_hours: u64,
    pub backup_encrypted: bool,
    pub guard_enabled: bool,
    pub guard_max_failures: u32,
    pub guard_ban_duration_secs: u64,
    /// Settings that need a restart to take effect are listed here so the
    /// panel can say so honestly instead of pretending they applied live.
    pub restart_required_for: Vec<String>,
}

/// Keys writable via `PUT /api/v1/settings`.
pub const WRITABLE_KEYS: &[&str] = &[
    "display_name",
    "admin_email",
    "mta_sts_mode",
    "mta_sts_max_age",
    "tls_rpt_local_part",
    "backup_enabled",
    "backup_retention_count",
    "backup_interval_hours",
    "guard_max_failures",
    "guard_ban_duration_secs",
];

/// Merge persisted settings over config defaults.
pub fn effective_settings(
    cfg: &MailoxConfig,
    stored: &BTreeMap<String, String>,
) -> OperatorSettings {
    let get = |key: &str| stored.get(key).cloned();
    OperatorSettings {
        // Example-config placeholders never surface as the real name.
        display_name: crate::autodiscover::resolve_display_name(
            &get("display_name").unwrap_or_else(|| cfg.server.display_name.clone()),
            &cfg.server.hostname,
        ),
        admin_email: get("admin_email").unwrap_or_else(|| cfg.server.admin_email.clone()),
        hostname: cfg.server.hostname.clone(),
        public_url: cfg.server.public_url.clone(),
        mta_sts_mode: get("mta_sts_mode").unwrap_or_else(|| cfg.mta_sts.default_mode.clone()),
        mta_sts_max_age: get("mta_sts_max_age")
            .and_then(|v| v.parse().ok())
            .unwrap_or(cfg.mta_sts.default_max_age),
        tls_rpt_local_part: get("tls_rpt_local_part").unwrap_or_else(|| "tlsrpt".into()),
        backup_enabled: get("backup_enabled")
            .map_or(cfg.maintenance.backup_enabled, |v| v == "true"),
        backup_retention_count: get("backup_retention_count")
            .and_then(|v| v.parse().ok())
            .unwrap_or(cfg.maintenance.backup_retention_count),
        backup_interval_hours: get("backup_interval_hours")
            .and_then(|v| v.parse().ok())
            .unwrap_or(cfg.maintenance.backup_interval_hours),
        backup_encrypted: cfg.maintenance.backup_passphrase.is_some(),
        guard_enabled: cfg.guard.enabled,
        guard_max_failures: get("guard_max_failures")
            .and_then(|v| v.parse().ok())
            .unwrap_or(cfg.guard.max_failures),
        guard_ban_duration_secs: get("guard_ban_duration_secs")
            .and_then(|v| v.parse().ok())
            .unwrap_or(cfg.guard.ban_duration_secs),
        restart_required_for: vec![
            "guard_max_failures".into(),
            "guard_ban_duration_secs".into(),
            "backup_enabled".into(),
            "backup_interval_hours".into(),
        ],
    }
}

/// Validate one setting write. Returns the normalized value to persist.
pub fn validate_setting(key: &str, value: &str) -> Result<String> {
    let value = value.trim();
    if !WRITABLE_KEYS.contains(&key) {
        return Err(MailoxError::Validation(format!(
            "setting '{key}' is not writable (allowed: {})",
            WRITABLE_KEYS.join(", ")
        )));
    }
    match key {
        "display_name" => {
            if value.is_empty() || value.len() > 120 {
                return Err(MailoxError::Validation(
                    "display_name must be 1-120 characters".into(),
                ));
            }
            Ok(value.to_string())
        }
        "admin_email" => {
            let valid = value
                .rsplit_once('@')
                .is_some_and(|(l, d)| !l.is_empty() && d.contains('.'));
            if !valid {
                return Err(MailoxError::Validation(
                    "admin_email must be an email address".into(),
                ));
            }
            Ok(value.to_ascii_lowercase())
        }
        "mta_sts_mode" => match value.to_ascii_lowercase().as_str() {
            "enforce" | "testing" | "none" => Ok(value.to_ascii_lowercase()),
            _ => Err(MailoxError::Validation(
                "mta_sts_mode must be enforce, testing, or none".into(),
            )),
        },
        "mta_sts_max_age" => {
            let n: u64 = value
                .parse()
                .map_err(|_| MailoxError::Validation("mta_sts_max_age must be a number".into()))?;
            if !(300..=31_557_600).contains(&n) {
                return Err(MailoxError::Validation(
                    "mta_sts_max_age must be between 300 and 31557600".into(),
                ));
            }
            Ok(n.to_string())
        }
        "tls_rpt_local_part" => {
            if value.is_empty()
                || !value
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-' | '+'))
            {
                return Err(MailoxError::Validation(
                    "tls_rpt_local_part must be a valid mailbox local part".into(),
                ));
            }
            Ok(value.to_ascii_lowercase())
        }
        "backup_enabled" => match value.to_ascii_lowercase().as_str() {
            "true" | "false" => Ok(value.to_ascii_lowercase()),
            _ => Err(MailoxError::Validation(
                "backup_enabled must be true or false".into(),
            )),
        },
        "backup_retention_count" => {
            let n: usize = value.parse().map_err(|_| {
                MailoxError::Validation("backup_retention_count must be a number".into())
            })?;
            if n > 365 {
                return Err(MailoxError::Validation(
                    "backup_retention_count must be at most 365".into(),
                ));
            }
            Ok(n.to_string())
        }
        "backup_interval_hours" => {
            let n: u64 = value.parse().map_err(|_| {
                MailoxError::Validation("backup_interval_hours must be a number".into())
            })?;
            if !(1..=720).contains(&n) {
                return Err(MailoxError::Validation(
                    "backup_interval_hours must be between 1 and 720".into(),
                ));
            }
            Ok(n.to_string())
        }
        "guard_max_failures" => {
            let n: u32 = value.parse().map_err(|_| {
                MailoxError::Validation("guard_max_failures must be a number".into())
            })?;
            if !(1..=1000).contains(&n) {
                return Err(MailoxError::Validation(
                    "guard_max_failures must be between 1 and 1000".into(),
                ));
            }
            Ok(n.to_string())
        }
        "guard_ban_duration_secs" => {
            let n: u64 = value.parse().map_err(|_| {
                MailoxError::Validation("guard_ban_duration_secs must be a number".into())
            })?;
            if !(60..=2_592_000).contains(&n) {
                return Err(MailoxError::Validation(
                    "guard_ban_duration_secs must be between 60 and 2592000".into(),
                ));
            }
            Ok(n.to_string())
        }
        _ => unreachable!("allowlist checked above"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn settings_validation_and_merge() {
        assert_eq!(
            validate_setting("mta_sts_mode", "ENFORCE").expect("ok"),
            "enforce"
        );
        assert!(validate_setting("mta_sts_mode", "bogus").is_err());
        assert!(validate_setting("bootstrap_api_key", "x").is_err());
        assert!(validate_setting("backup_retention_count", "9999").is_err());
        assert_eq!(
            validate_setting("admin_email", "Admin@Example.COM").expect("ok"),
            "admin@example.com"
        );

        let cfg = MailoxConfig::default();
        let mut stored = BTreeMap::new();
        stored.insert("display_name".to_string(), "Acme Mail".to_string());
        stored.insert("mta_sts_mode".to_string(), "enforce".to_string());
        let eff = effective_settings(&cfg, &stored);
        assert_eq!(eff.display_name, "Acme Mail");
        assert_eq!(eff.mta_sts_mode, "enforce");
        assert_eq!(eff.hostname, cfg.server.hostname);

        // Placeholder from the example config is replaced by a derived name.
        let mut cfg2 = MailoxConfig::default();
        cfg2.server.hostname = "mail.tufily.com".to_string();
        cfg2.server.display_name = "Example Mailox Server".to_string();
        let eff2 = effective_settings(&cfg2, &BTreeMap::new());
        assert_eq!(eff2.display_name, "tufily.com Mail");
    }
}
