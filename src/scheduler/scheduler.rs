//! Tokio-native background job scheduler running periodic health probes,
//! alert dispatch, session purge, quarantine expiry, quota warnings, quarantine
//! digests, and optional scheduled backups.

use std::collections::BTreeMap;
use std::sync::{Arc, RwLock};
use std::time::Duration;

use crate::core::{
    backup::{
        backup_is_fresh, create_backup_archive_with_options, prune_old_backups, BackupOptions,
    },
    config::{AlertsConfig, MaintenanceConfig, SchedulerConfig},
    engines::{EngineRegistry, MailEnvelope},
};
use crate::db::MailoxRepository;
use crate::platform::build_snapshot;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use tokio::sync::watch;
use tracing::{info, warn};

use crate::scheduler::{
    alerts::AlertDispatcher, metrics::MetricsRegistry, watchdog::HealthWatchdog,
};

/// Runtime status of a scheduled background job.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct JobStatus {
    pub name: String,
    pub last_run_at: Option<DateTime<Utc>>,
    pub last_outcome: String,
}

/// Detailed summary of a single maintenance pass.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct MaintenanceReport {
    pub purged_sessions: u64,
    pub purged_quarantine: u64,
    pub quota_warnings_sent: u64,
    pub quarantine_digests_sent: u64,
    pub backup_archive: Option<String>,
}

/// Tokio-native background job scheduler.
pub struct JobScheduler {
    config: SchedulerConfig,
    maintenance: MaintenanceConfig,
    hostname: String,
    repo: Arc<dyn MailoxRepository>,
    engines: EngineRegistry,
    watchdog: Arc<HealthWatchdog>,
    metrics: Arc<MetricsRegistry>,
    alerts: Arc<AlertDispatcher>,
    statuses: Arc<RwLock<Vec<JobStatus>>>,
}

impl JobScheduler {
    pub fn new(
        config: SchedulerConfig,
        repo: Arc<dyn MailoxRepository>,
        watchdog: Arc<HealthWatchdog>,
        metrics: Arc<MetricsRegistry>,
    ) -> Self {
        Self::with_full_config(
            config,
            MaintenanceConfig::default(),
            AlertsConfig::default(),
            "mail.example.com".into(),
            repo,
            EngineRegistry::noop(),
            watchdog,
            metrics,
        )
    }

    #[allow(clippy::too_many_arguments)]
    pub fn with_full_config(
        config: SchedulerConfig,
        maintenance: MaintenanceConfig,
        alerts_cfg: AlertsConfig,
        hostname: String,
        repo: Arc<dyn MailoxRepository>,
        engines: EngineRegistry,
        watchdog: Arc<HealthWatchdog>,
        metrics: Arc<MetricsRegistry>,
    ) -> Self {
        let alerts = Arc::new(AlertDispatcher::new(
            alerts_cfg,
            hostname.clone(),
            Some(Arc::clone(&engines.smtp)),
        ));
        Self {
            config,
            maintenance,
            hostname,
            repo,
            engines,
            watchdog,
            metrics,
            alerts,
            statuses: Arc::new(RwLock::new(Vec::new())),
        }
    }

    /// Snapshot recent job execution statuses.
    pub fn job_statuses(&self) -> Vec<JobStatus> {
        self.statuses.read().map(|g| g.clone()).unwrap_or_default()
    }

    /// Run a single complete maintenance pass:
    /// 1. Purge expired sessions
    /// 2. Purge expired quarantine items older than `quarantine_retention_days`
    /// 3. Send quota warning emails for mailboxes at or above `quota_warn_percent`
    /// 4. Send per-recipient quarantine digest emails when enabled
    /// 5. Create a scheduled backup archive when `backup_enabled` is true
    pub async fn run_maintenance_once(&self) -> MaintenanceReport {
        let now = Utc::now();
        let mut report = MaintenanceReport::default();

        match self.repo.purge_expired_sessions(now).await {
            Ok(purged) => {
                report.purged_sessions = purged;
                self.record_status(
                    "purge_expired_sessions",
                    format!("purged {purged} sessions"),
                );
            }
            Err(e) => {
                warn!(error = %e, "session purge failed");
                self.record_status("purge_expired_sessions", format!("error: {e}"));
            }
        }

        let cutoff =
            now - chrono::Duration::days(i64::from(self.maintenance.quarantine_retention_days));
        match self.repo.purge_quarantine_older_than(cutoff).await {
            Ok(purged) => {
                report.purged_quarantine = purged;
                self.record_status(
                    "purge_expired_quarantine",
                    format!("purged {purged} quarantine items"),
                );
            }
            Err(e) => {
                warn!(error = %e, "quarantine expiry purge failed");
                self.record_status("purge_expired_quarantine", format!("error: {e}"));
            }
        }

        if let Ok(mailboxes) = self.repo.list_mailboxes(None).await {
            let mut warned = 0u64;
            for mb in mailboxes {
                if !mb.active || mb.quota_bytes <= 0 {
                    continue;
                }
                let pct = ((mb.used_bytes as f64 / mb.quota_bytes as f64) * 100.0) as u64;
                if pct >= u64::from(self.maintenance.quota_warn_percent) {
                    let raw = format!(
                        "From: postmaster@{}\r\nTo: {}\r\nSubject: Mailbox quota warning ({pct}% used)\r\n\r\nYour mailbox {} is using {} of {} bytes ({pct}%). Please archive or delete old messages.\r\n",
                        self.hostname, mb.username, mb.username, mb.used_bytes, mb.quota_bytes
                    );
                    let env = MailEnvelope {
                        sender: format!("postmaster@{}", self.hostname),
                        recipients: vec![mb.username.clone()],
                        raw_rfc5322: raw.into_bytes(),
                    };
                    if self.engines.smtp.enqueue_message(env).await.is_ok() {
                        warned += 1;
                    }
                }
            }
            report.quota_warnings_sent = warned;
            self.record_status("quota_notifications", format!("sent {warned} warnings"));
        }

        if self.maintenance.quarantine_digest_enabled {
            if let Ok(items) = self.repo.list_quarantine().await {
                let mut grouped: BTreeMap<String, Vec<String>> = BTreeMap::new();
                for item in items.into_iter().filter(|q| !q.released) {
                    grouped
                        .entry(item.recipient.clone())
                        .or_default()
                        .push(format!(
                            "- [{}] From: {} | Subject: {} (score {:.1})",
                            item.id, item.sender, item.subject, item.spam_score
                        ));
                }
                let mut digests = 0u64;
                for (rcpt, lines) in grouped {
                    let raw = format!(
                        "From: postmaster@{}\r\nTo: {rcpt}\r\nSubject: Mailox Quarantine Digest ({} held messages)\r\n\r\nThe following messages are currently held in quarantine:\r\n\r\n{}\r\n",
                        self.hostname,
                        lines.len(),
                        lines.join("\r\n")
                    );
                    let env = MailEnvelope {
                        sender: format!("postmaster@{}", self.hostname),
                        recipients: vec![rcpt],
                        raw_rfc5322: raw.into_bytes(),
                    };
                    if self.engines.smtp.enqueue_message(env).await.is_ok() {
                        digests += 1;
                    }
                }
                report.quarantine_digests_sent = digests;
                self.record_status("quarantine_digest", format!("sent {digests} digests"));
            }
        }

        if self.maintenance.backup_enabled
            && !backup_is_fresh(
                &self.maintenance.backup_dir,
                self.maintenance.backup_interval_hours,
            )
        {
            // Full v2 snapshot (incl. password hashes, admins, settings) —
            // the old scheduler snapshot silently omitted secret side-maps,
            // certs, mail and DAV data, and ran on every maintenance tick.
            match build_snapshot(self.repo.as_ref(), &self.hostname).await {
                Ok(snapshot) => {
                    let filename = format!("mailox-backup-{}.tar.gz", now.format("%Y%m%d-%H%M%S"));
                    let path = self.maintenance.backup_dir.join(filename);
                    let mut extra_dirs = Vec::new();
                    if let Some(dir) = &self.maintenance.backup_mail_dir {
                        extra_dirs.push(("mail".to_string(), dir.clone()));
                    }
                    if let Some(dir) = &self.maintenance.backup_dav_dir {
                        extra_dirs.push(("dav".to_string(), dir.clone()));
                    }
                    if let Some(dir) = &self.maintenance.backup_config_dir {
                        extra_dirs.push(("config".to_string(), dir.clone()));
                    }
                    let options = BackupOptions {
                        extra_dirs,
                        passphrase: self.maintenance.backup_passphrase.clone(),
                    };
                    match create_backup_archive_with_options(&path, &snapshot, &options) {
                        Ok(bk) => {
                            let p = bk.archive_path.display().to_string();
                            let pruned = prune_old_backups(
                                &self.maintenance.backup_dir,
                                self.maintenance.backup_retention_count,
                            )
                            .unwrap_or(0);
                            report.backup_archive = Some(p.clone());
                            self.metrics
                                .record_backup_status(true, now.timestamp().max(0) as u64);
                            self.record_status(
                                "scheduled_backup",
                                format!("created {p} (pruned {pruned} old)"),
                            );
                        }
                        Err(e) => {
                            warn!(error = %e, "scheduled backup failed");
                            self.metrics.record_backup_status(false, 0);
                            self.record_status("scheduled_backup", format!("error: {e}"));
                        }
                    }
                }
                Err(e) => {
                    warn!(error = %e, "scheduled backup snapshot failed");
                    self.metrics.record_backup_status(false, 0);
                    self.record_status("scheduled_backup", format!("error: {e}"));
                }
            }
        }

        report
    }

    /// Spawn background health probe, alert dispatch, and maintenance loops until `shutdown` fires.
    pub fn spawn(
        self: Arc<Self>,
        mut shutdown: watch::Receiver<bool>,
    ) -> tokio::task::JoinHandle<()> {
        tokio::spawn(async move {
            let health_period = Duration::from_secs(self.config.health_check_interval_secs.max(1));
            let maint_period =
                Duration::from_secs(self.config.session_cleanup_interval_secs.max(5));

            let mut health_tick = tokio::time::interval(health_period);
            let mut maint_tick = tokio::time::interval(maint_period);

            info!(
                health_secs = health_period.as_secs(),
                maint_secs = maint_period.as_secs(),
                "Mailox background job scheduler started"
            );

            loop {
                tokio::select! {
                    _ = shutdown.changed() => {
                        if *shutdown.borrow() {
                            info!("Mailox background job scheduler stopping");
                            break;
                        }
                    }
                    _ = health_tick.tick() => {
                        let report = self.watchdog.probe_all().await;
                        self.metrics.inc_scheduler_runs();
                        let _ = self.alerts.notify_from_report(&report).await;
                        self.record_status("health_watchdog", format!("overall={:?}", report.overall));
                    }
                    _ = maint_tick.tick() => {
                        let _ = self.run_maintenance_once().await;
                    }
                }
            }
        })
    }

    fn record_status(&self, name: &str, outcome: String) {
        if let Ok(mut guard) = self.statuses.write() {
            let now = Utc::now();
            if let Some(existing) = guard.iter_mut().find(|s| s.name == name) {
                existing.last_run_at = Some(now);
                existing.last_outcome = outcome;
            } else {
                guard.push(JobStatus {
                    name: name.to_string(),
                    last_run_at: Some(now),
                    last_outcome: outcome,
                });
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use crate::core::{
        config::GuardConfig,
        engines::EngineRegistry,
        models::{CreateDomain, CreateMailbox, QuarantineItem, Session},
    };
    use crate::db::InMemoryRepository;
    use crate::guard::{BruteForceGuard, InMemoryGuardStore};
    use chrono::Duration as ChronoDuration;
    use uuid::Uuid;

    use super::*;

    #[tokio::test]
    async fn maintenance_pass_purges_expired_sessions_and_records_status() {
        let repo = Arc::new(InMemoryRepository::new());
        repo.save_session(Session {
            id: Uuid::new_v4(),
            token_hash: "expired-hash".into(),
            username: "admin".into(),
            is_admin: true,
            impersonated_by: None,
            created_at: Utc::now() - ChronoDuration::hours(2),
            expires_at: Utc::now() - ChronoDuration::hours(1),
        })
        .await
        .expect("save session");

        let guard = Arc::new(
            BruteForceGuard::new(GuardConfig::default(), Arc::new(InMemoryGuardStore::new()))
                .expect("guard"),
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

        let report = scheduler.run_maintenance_once().await;
        assert_eq!(report.purged_sessions, 1);
        assert!(repo
            .find_session_by_hash("expired-hash")
            .await
            .expect("lookup")
            .is_none());
        assert!(!scheduler.job_statuses().is_empty());
    }

    #[tokio::test]
    async fn maintenance_pass_handles_quota_warnings_quarantine_expiry_digest_and_backup() {
        let tmp = tempfile::tempdir().expect("tempdir");
        let repo = Arc::new(InMemoryRepository::new());
        repo.create_domain(CreateDomain {
            domain: "example.com".into(),
            description: "Test".into(),
            max_aliases: 100,
            max_mailboxes: 50,
            default_mailbox_quota_bytes: 1000,
            max_domain_quota_bytes: 10000,
            backup_mx: false,
            relay_all_recipients: false,
            active: true,
        })
        .await
        .expect("domain");
        repo.create_mailbox(
            CreateMailbox {
                local_part: "alice".into(),
                domain: "example.com".into(),
                display_name: "Alice".into(),
                password: "password123".into(),
                quota_bytes: 1000,
                active: true,
            },
            "hash".into(),
        )
        .await
        .expect("mailbox");
        repo.update_mailbox_usage("alice@example.com", 900)
            .await
            .expect("usage");

        // Add one expired quarantine item (30 days old) and one recent item
        repo.add_quarantine_item(QuarantineItem {
            id: Uuid::new_v4(),
            queue_id: "q-old".into(),
            sender: "spam@old.test".into(),
            recipient: "alice@example.com".into(),
            subject: "Old Spam".into(),
            spam_score: 12.0,
            symbols: vec!["SPAM".into()],
            action: "quarantine".into(),
            raw_size_bytes: 128,
            released: false,
            raw_message: None,
            created_at: Utc::now() - ChronoDuration::days(30),
        })
        .await
        .expect("old q");
        repo.add_quarantine_item(QuarantineItem {
            id: Uuid::new_v4(),
            queue_id: "q-new".into(),
            sender: "promo@shop.test".into(),
            recipient: "alice@example.com".into(),
            subject: "Recent Promo".into(),
            spam_score: 8.5,
            symbols: vec!["PROMO".into()],
            action: "quarantine".into(),
            raw_size_bytes: 256,
            released: false,
            raw_message: None,
            created_at: Utc::now(),
        })
        .await
        .expect("new q");

        let guard = Arc::new(
            BruteForceGuard::new(GuardConfig::default(), Arc::new(InMemoryGuardStore::new()))
                .expect("guard"),
        );
        let engines = EngineRegistry::noop();
        let metrics = Arc::new(MetricsRegistry::new());
        let watchdog = Arc::new(HealthWatchdog::new(
            repo.clone(),
            guard,
            engines.clone(),
            metrics.clone(),
        ));
        let maint_cfg = MaintenanceConfig {
            quota_warn_percent: 80,
            quarantine_retention_days: 14,
            quarantine_digest_enabled: true,
            backup_dir: tmp.path().join("backups"),
            backup_enabled: true,
            ..MaintenanceConfig::default()
        };
        let scheduler = JobScheduler::with_full_config(
            SchedulerConfig::default(),
            maint_cfg,
            AlertsConfig::default(),
            "mail.example.com".into(),
            repo.clone(),
            engines.clone(),
            watchdog,
            metrics,
        );

        let report = scheduler.run_maintenance_once().await;
        assert_eq!(report.purged_quarantine, 1);
        assert_eq!(report.quota_warnings_sent, 1);
        assert_eq!(report.quarantine_digests_sent, 1);
        assert!(report.backup_archive.is_some());
        assert_eq!(engines.smtp.queue_depth().await.expect("depth"), 2);
    }
}
