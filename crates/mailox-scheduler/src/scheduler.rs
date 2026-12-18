use std::collections::HashMap;
use std::sync::{Arc, RwLock};
use std::time::Duration;

use chrono::{DateTime, Duration as ChronoDuration, Utc};
use mailox_core::config::SchedulerConfig;
use mailox_db::MailoxRepository;
use serde::{Deserialize, Serialize};
use tokio::sync::watch;
use tracing::{debug, warn};

use crate::{metrics::MetricsRegistry, watchdog::HealthWatchdog};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct JobStatus {
    pub name: String,
    pub last_run: Option<DateTime<Utc>>,
    pub runs: u64,
    pub last_detail: String,
}

/// Tokio-native background job runner replacing `ofelia-mailcow`.
pub struct JobScheduler {
    config: SchedulerConfig,
    repo: Arc<dyn MailoxRepository>,
    watchdog: Arc<HealthWatchdog>,
    metrics: Arc<MetricsRegistry>,
    statuses: Arc<RwLock<HashMap<String, JobStatus>>>,
}

impl JobScheduler {
    pub fn new(
        config: SchedulerConfig,
        repo: Arc<dyn MailoxRepository>,
        watchdog: Arc<HealthWatchdog>,
        metrics: Arc<MetricsRegistry>,
    ) -> Self {
        Self {
            config,
            repo,
            watchdog,
            metrics,
            statuses: Arc::new(RwLock::new(HashMap::new())),
        }
    }

    /// Run a single pass of maintenance jobs (useful for tests and CLI doctor).
    pub async fn run_maintenance_once(&self) {
        let now = Utc::now();

        match self.repo.purge_expired_sessions(now).await {
            Ok(purged) => {
                self.record(
                    "session_cleanup",
                    format!("purged {purged} expired sessions"),
                );
            }
            Err(e) => {
                warn!("session_cleanup failed: {e}");
                self.record("session_cleanup", format!("error: {e}"));
            }
        }

        let cutoff = now - ChronoDuration::days(i64::from(self.config.quarantine_retention_days));
        match self.repo.purge_quarantine_older_than(cutoff).await {
            Ok(purged) => {
                self.record("quarantine_purge", format!("purged {purged} old items"));
            }
            Err(e) => {
                warn!("quarantine_purge failed: {e}");
                self.record("quarantine_purge", format!("error: {e}"));
            }
        }

        let report = self.watchdog.probe_all().await;
        self.record("health_probe", format!("overall={:?}", report.overall));
        self.metrics.inc_scheduler_runs();
    }

    /// Spawn background Tokio intervals until `shutdown` receives `true`.
    pub fn spawn(
        self: Arc<Self>,
        mut shutdown: watch::Receiver<bool>,
    ) -> tokio::task::JoinHandle<()> {
        let interval_secs = self.config.health_check_interval_secs.max(5);
        tokio::spawn(async move {
            let mut ticker = tokio::time::interval(Duration::from_secs(interval_secs));
            loop {
                tokio::select! {
                    _ = ticker.tick() => {
                        debug!("running scheduled Mailox maintenance pass");
                        self.run_maintenance_once().await;
                    }
                    changed = shutdown.changed() => {
                        if changed.is_err() || *shutdown.borrow() {
                            debug!("mailox-scheduler shutting down");
                            break;
                        }
                    }
                }
            }
        })
    }

    pub fn job_statuses(&self) -> Vec<JobStatus> {
        self.statuses
            .read()
            .map(|g| g.values().cloned().collect())
            .unwrap_or_default()
    }

    fn record(&self, name: &str, detail: String) {
        if let Ok(mut guard) = self.statuses.write() {
            let entry = guard.entry(name.to_string()).or_insert_with(|| JobStatus {
                name: name.to_string(),
                last_run: None,
                runs: 0,
                last_detail: String::new(),
            });
            entry.last_run = Some(Utc::now());
            entry.runs += 1;
            entry.last_detail = detail;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use mailox_core::{config::GuardConfig, engines::EngineRegistry, models::Session};
    use mailox_db::InMemoryRepository;
    use mailox_guard::{BruteForceGuard, InMemoryGuardStore};
    use uuid::Uuid;

    #[tokio::test]
    async fn maintenance_pass_purges_expired_sessions_and_records_status() {
        let repo = Arc::new(InMemoryRepository::new());
        repo.save_session(Session {
            id: Uuid::new_v4(),
            token_hash: "expired_hash".into(),
            username: "admin".into(),
            is_admin: true,
            created_at: Utc::now() - ChronoDuration::hours(2),
            expires_at: Utc::now() - ChronoDuration::hours(1),
        })
        .await
        .unwrap();

        let guard = Arc::new(
            BruteForceGuard::new(GuardConfig::default(), Arc::new(InMemoryGuardStore::new()))
                .unwrap(),
        );
        let metrics = Arc::new(MetricsRegistry::new());
        let watchdog = Arc::new(HealthWatchdog::new(
            repo.clone(),
            guard,
            EngineRegistry::noop(),
            metrics.clone(),
        ));
        let scheduler =
            JobScheduler::new(SchedulerConfig::default(), repo.clone(), watchdog, metrics);

        scheduler.run_maintenance_once().await;

        assert!(repo
            .find_session_by_hash("expired_hash")
            .await
            .unwrap()
            .is_none());
        let statuses = scheduler.job_statuses();
        assert_eq!(statuses.len(), 3);
    }
}
