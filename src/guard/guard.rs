use std::net::IpAddr;
use std::sync::Arc;

use crate::core::{config::GuardConfig, models::BanEntry, Result};
use chrono::{Duration, Utc};
use serde::{Deserialize, Serialize};

use crate::guard::{cidr::CidrNet, store::GuardStore};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "decision", rename_all = "snake_case")]
pub enum GuardDecision {
    Allowed,
    Whitelisted,
    Banned { entry: BanEntry },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RateLimitStatus {
    pub allowed: bool,
    pub current: u64,
    pub limit: u64,
    pub window_secs: u64,
}

/// Brute-force protection and rate-limiting service backed by Valkey/Redis or in-memory store.
pub struct BruteForceGuard {
    config: GuardConfig,
    whitelist: Vec<CidrNet>,
    store: Arc<dyn GuardStore>,
}

impl BruteForceGuard {
    pub fn new(config: GuardConfig, store: Arc<dyn GuardStore>) -> Result<Self> {
        let mut whitelist = Vec::with_capacity(config.whitelist_cidrs.len());
        for cidr in &config.whitelist_cidrs {
            whitelist.push(CidrNet::parse(cidr)?);
        }
        Ok(Self {
            config,
            whitelist,
            store,
        })
    }

    pub async fn ping(&self) -> Result<()> {
        self.store.ping().await
    }

    pub fn is_whitelisted(&self, ip: IpAddr) -> bool {
        self.whitelist.iter().any(|net| net.contains(ip))
    }

    /// Check whether an IP is allowed to connect/authenticate.
    pub async fn check_ip(&self, ip: IpAddr) -> Result<GuardDecision> {
        if !self.config.enabled {
            return Ok(GuardDecision::Allowed);
        }
        if self.is_whitelisted(ip) {
            return Ok(GuardDecision::Whitelisted);
        }
        if let Some(entry) = self.store.get_ban(ip).await? {
            return Ok(GuardDecision::Banned { entry });
        }
        Ok(GuardDecision::Allowed)
    }

    /// Record an authentication failure for `ip`. Automatically bans if the
    /// sliding-window threshold (`max_failures`) is reached.
    pub async fn record_failure(
        &self,
        ip: IpAddr,
        service: &str,
        reason: &str,
    ) -> Result<GuardDecision> {
        if !self.config.enabled {
            return Ok(GuardDecision::Allowed);
        }
        if self.is_whitelisted(ip) {
            return Ok(GuardDecision::Whitelisted);
        }
        if let Some(entry) = self.store.get_ban(ip).await? {
            return Ok(GuardDecision::Banned { entry });
        }

        let key = format!("authfail:{ip}");
        let failures = self
            .store
            .record_window_hit(&key, self.config.window_secs)
            .await?;

        if failures >= u64::from(self.config.max_failures) {
            let entry = self
                .ban_ip(
                    ip,
                    service,
                    &format!(
                        "{reason} ({failures} failures in {}s)",
                        self.config.window_secs
                    ),
                    self.config.ban_duration_secs,
                )
                .await?;
            let _ = self.store.clear_window(&key).await;
            return Ok(GuardDecision::Banned { entry });
        }
        Ok(GuardDecision::Allowed)
    }

    /// Clear recent failure counter after a successful authentication.
    pub async fn record_success(&self, ip: IpAddr) -> Result<()> {
        self.store.clear_window(&format!("authfail:{ip}")).await
    }

    /// Manually ban an IP for `duration_secs`.
    pub async fn ban_ip(
        &self,
        ip: IpAddr,
        service: &str,
        reason: &str,
        duration_secs: u64,
    ) -> Result<BanEntry> {
        let now = Utc::now();
        let entry = BanEntry {
            ip,
            reason: reason.to_string(),
            service: service.to_string(),
            banned_at: now,
            expires_at: now + Duration::seconds(duration_secs as i64),
        };
        self.store.set_ban(entry.clone()).await?;
        Ok(entry)
    }

    pub async fn unban_ip(&self, ip: IpAddr) -> Result<bool> {
        self.store.remove_ban(ip).await
    }

    pub async fn list_bans(&self) -> Result<Vec<BanEntry>> {
        self.store.list_bans().await
    }

    /// Generic sliding-window rate limiter (e.g., per-mailbox outbound mail or API calls).
    pub async fn check_rate_limit(
        &self,
        key: &str,
        limit: u64,
        window_secs: u64,
    ) -> Result<RateLimitStatus> {
        let current = self.store.record_window_hit(key, window_secs).await?;
        Ok(RateLimitStatus {
            allowed: current <= limit,
            current,
            limit,
            window_secs,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::guard::store::InMemoryGuardStore;

    #[tokio::test]
    async fn brute_force_bans_after_threshold_and_respects_whitelist() {
        let cfg = GuardConfig {
            enabled: true,
            max_failures: 3,
            window_secs: 60,
            ban_duration_secs: 300,
            whitelist_cidrs: vec!["127.0.0.1/32".into()],
            ..GuardConfig::default()
        };
        let guard = BruteForceGuard::new(cfg, Arc::new(InMemoryGuardStore::new())).unwrap();

        let attacker: IpAddr = "203.0.113.55".parse().unwrap();
        let local: IpAddr = "127.0.0.1".parse().unwrap();

        // Whitelisted IP is never banned
        for _ in 0..5 {
            assert!(matches!(
                guard
                    .record_failure(local, "imap", "bad pass")
                    .await
                    .unwrap(),
                GuardDecision::Whitelisted
            ));
        }

        // First two failures allowed, third triggers ban
        assert!(matches!(
            guard
                .record_failure(attacker, "imap", "bad pass")
                .await
                .unwrap(),
            GuardDecision::Allowed
        ));
        assert!(matches!(
            guard
                .record_failure(attacker, "imap", "bad pass")
                .await
                .unwrap(),
            GuardDecision::Allowed
        ));
        assert!(matches!(
            guard
                .record_failure(attacker, "imap", "bad pass")
                .await
                .unwrap(),
            GuardDecision::Banned { .. }
        ));

        assert!(matches!(
            guard.check_ip(attacker).await.unwrap(),
            GuardDecision::Banned { .. }
        ));
        assert_eq!(guard.list_bans().await.unwrap().len(), 1);

        assert!(guard.unban_ip(attacker).await.unwrap());
        assert!(matches!(
            guard.check_ip(attacker).await.unwrap(),
            GuardDecision::Allowed
        ));
    }

    #[tokio::test]
    async fn sliding_window_rate_limit_enforces_cap() {
        let guard =
            BruteForceGuard::new(GuardConfig::default(), Arc::new(InMemoryGuardStore::new()))
                .unwrap();

        assert!(
            guard
                .check_rate_limit("send:alice", 2, 60)
                .await
                .unwrap()
                .allowed
        );
        assert!(
            guard
                .check_rate_limit("send:alice", 2, 60)
                .await
                .unwrap()
                .allowed
        );
        let third = guard.check_rate_limit("send:alice", 2, 60).await.unwrap();
        assert!(!third.allowed);
        assert_eq!(third.current, 3);
    }
}
