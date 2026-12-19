use std::sync::{Arc, RwLock};

use crate::core::{
    engines::EngineRegistry,
    models::{HealthStatus, ServiceHealth},
};
use crate::db::MailoxRepository;
use crate::guard::BruteForceGuard;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

use crate::scheduler::metrics::MetricsRegistry;

/// Aggregated health report across database, cache/guard, and all 4 engines.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SystemHealthReport {
    pub overall: HealthStatus,
    pub services: Vec<ServiceHealth>,
    pub checked_at: DateTime<Utc>,
}

/// Probes Mailox subsystems and engines, replacing `watchdog-mailcow`.
pub struct HealthWatchdog {
    repo: Arc<dyn MailoxRepository>,
    guard: Arc<BruteForceGuard>,
    engines: EngineRegistry,
    metrics: Arc<MetricsRegistry>,
    last_report: RwLock<Option<SystemHealthReport>>,
}

impl HealthWatchdog {
    pub fn new(
        repo: Arc<dyn MailoxRepository>,
        guard: Arc<BruteForceGuard>,
        engines: EngineRegistry,
        metrics: Arc<MetricsRegistry>,
    ) -> Self {
        Self {
            repo,
            guard,
            engines,
            metrics,
            last_report: RwLock::new(None),
        }
    }

    /// Execute live probes against PostgreSQL, Valkey/Guard, and the 4 Rust engines.
    pub async fn probe_all(&self) -> SystemHealthReport {
        let now = Utc::now();
        let mut services = Vec::with_capacity(6);

        let db_health = match self.repo.ping().await {
            Ok(()) => ServiceHealth {
                name: "postgres".into(),
                status: HealthStatus::Healthy,
                detail: "connected".into(),
                checked_at: now,
            },
            Err(e) => ServiceHealth {
                name: "postgres".into(),
                status: HealthStatus::Unhealthy,
                detail: e.to_string(),
                checked_at: now,
            },
        };
        services.push(db_health);

        let guard_health = match self.guard.ping().await {
            Ok(()) => ServiceHealth {
                name: "valkey-guard".into(),
                status: HealthStatus::Healthy,
                detail: "connected".into(),
                checked_at: now,
            },
            Err(e) => ServiceHealth {
                name: "valkey-guard".into(),
                status: HealthStatus::Degraded,
                detail: e.to_string(),
                checked_at: now,
            },
        };
        services.push(guard_health);

        services.push(self.engines.smtp.health().await);
        services.push(self.engines.store.health().await);
        services.push(self.engines.spam.health().await);
        services.push(self.engines.dav.health().await);

        for svc in &services {
            self.metrics.set_service_health(&svc.name, svc.status);
        }

        if let Ok(bans) = self.guard.list_bans().await {
            self.metrics.set_active_bans(bans.len() as u64);
        }
        if let Ok(q) = self.repo.list_quarantine().await {
            self.metrics.set_quarantine_items(q.len() as u64);
        }
        if let Ok(depth) = self.engines.smtp.queue_depth().await {
            self.metrics.set_smtp_queue_depth(depth);
        }

        let overall = if services.iter().any(|s| s.status == HealthStatus::Unhealthy) {
            HealthStatus::Unhealthy
        } else if services.iter().any(|s| s.status == HealthStatus::Degraded) {
            HealthStatus::Degraded
        } else {
            HealthStatus::Healthy
        };

        let report = SystemHealthReport {
            overall,
            services,
            checked_at: now,
        };
        if let Ok(mut guard) = self.last_report.write() {
            *guard = Some(report.clone());
        }
        report
    }

    pub fn cached_report(&self) -> Option<SystemHealthReport> {
        self.last_report.read().ok().and_then(|g| g.clone())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::config::GuardConfig;
    use crate::db::InMemoryRepository;
    use crate::guard::InMemoryGuardStore;

    #[tokio::test]
    async fn watchdog_probes_all_six_components() {
        let repo = Arc::new(InMemoryRepository::new());
        let guard = Arc::new(
            BruteForceGuard::new(GuardConfig::default(), Arc::new(InMemoryGuardStore::new()))
                .unwrap(),
        );
        let metrics = Arc::new(MetricsRegistry::new());
        let watchdog = HealthWatchdog::new(repo, guard, EngineRegistry::noop(), metrics);

        let report = watchdog.probe_all().await;
        assert_eq!(report.overall, HealthStatus::Healthy);
        assert_eq!(report.services.len(), 6);
        assert!(watchdog.cached_report().is_some());
    }
}
