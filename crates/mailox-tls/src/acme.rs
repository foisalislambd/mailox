use std::collections::HashMap;
use std::sync::RwLock;

use chrono::{DateTime, Duration, Utc};
use mailox_core::config::TlsConfig;

/// Thread-safe store for active ACME HTTP-01 challenge tokens
/// served at `GET /.well-known/acme-challenge/{token}`.
#[derive(Default)]
pub struct AcmeChallengeStore {
    tokens: RwLock<HashMap<String, String>>,
}

impl AcmeChallengeStore {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn insert(&self, token: impl Into<String>, key_authorization: impl Into<String>) {
        if let Ok(mut guard) = self.tokens.write() {
            guard.insert(token.into(), key_authorization.into());
        }
    }

    pub fn get(&self, token: &str) -> Option<String> {
        self.tokens
            .read()
            .ok()
            .and_then(|guard| guard.get(token).cloned())
    }

    pub fn remove(&self, token: &str) {
        if let Ok(mut guard) = self.tokens.write() {
            guard.remove(token);
        }
    }
}

/// Manages ACME renewal schedules and challenge lifecycle for Web, SMTP, and IMAP.
pub struct AcmeManager {
    config: TlsConfig,
}

impl AcmeManager {
    pub fn new(config: TlsConfig) -> Self {
        Self { config }
    }

    pub fn directory_url(&self) -> &str {
        &self.config.acme_directory_url
    }

    pub fn managed_domains(&self) -> &[String] {
        &self.config.domains
    }

    /// Returns `true` if a certificate expiring at `expires_at` is within the renewal window.
    pub fn needs_renewal(&self, expires_at: DateTime<Utc>, now: DateTime<Utc>) -> bool {
        let threshold = now + Duration::days(i64::from(self.config.renew_before_days));
        expires_at <= threshold
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn acme_challenge_store_roundtrip() {
        let store = AcmeChallengeStore::new();
        store.insert("tok123", "tok123.thumbprint");
        assert_eq!(store.get("tok123").as_deref(), Some("tok123.thumbprint"));
        store.remove("tok123");
        assert!(store.get("tok123").is_none());
    }

    #[test]
    fn renewal_window_detection() {
        let mgr = AcmeManager::new(TlsConfig {
            renew_before_days: 30,
            ..TlsConfig::default()
        });
        let now = Utc::now();
        assert!(mgr.needs_renewal(now + Duration::days(15), now));
        assert!(!mgr.needs_renewal(now + Duration::days(60), now));
    }
}
