use std::collections::BTreeMap;
use std::fmt::Write as _;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::RwLock;

use crate::core::models::HealthStatus;

const LATENCY_BUCKETS_SECS: [f64; 10] = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1.0, 2.5, 5.0];

/// Lightweight lock-free Prometheus metrics registry for `GET /metrics`.
pub struct MetricsRegistry {
    http_requests_total: AtomicU64,
    http_request_duration_us_sum: AtomicU64,
    http_request_duration_count: AtomicU64,
    http_latency_buckets: [AtomicU64; 10],
    auth_failures_total: AtomicU64,
    active_sessions: AtomicU64,
    active_bans: AtomicU64,
    quarantine_items: AtomicU64,
    smtp_queue_depth: AtomicU64,
    scheduler_runs_total: AtomicU64,
    backup_last_status: AtomicU64,
    backup_last_success_ts: AtomicU64,
    service_health: RwLock<BTreeMap<String, f64>>,
}

impl Default for MetricsRegistry {
    fn default() -> Self {
        Self {
            http_requests_total: AtomicU64::new(0),
            http_request_duration_us_sum: AtomicU64::new(0),
            http_request_duration_count: AtomicU64::new(0),
            http_latency_buckets: std::array::from_fn(|_| AtomicU64::new(0)),
            auth_failures_total: AtomicU64::new(0),
            active_sessions: AtomicU64::new(0),
            active_bans: AtomicU64::new(0),
            quarantine_items: AtomicU64::new(0),
            smtp_queue_depth: AtomicU64::new(0),
            scheduler_runs_total: AtomicU64::new(0),
            backup_last_status: AtomicU64::new(0),
            backup_last_success_ts: AtomicU64::new(0),
            service_health: RwLock::new(BTreeMap::new()),
        }
    }
}

impl MetricsRegistry {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn inc_http_requests(&self) {
        self.http_requests_total.fetch_add(1, Ordering::Relaxed);
    }

    /// Record an HTTP request and its latency in seconds into the Prometheus histogram.
    pub fn observe_http_request(&self, duration_secs: f64) {
        let clamped = if duration_secs.is_finite() && duration_secs >= 0.0 {
            duration_secs
        } else {
            0.0
        };
        let micros = (clamped * 1_000_000.0).round() as u64;
        self.http_requests_total.fetch_add(1, Ordering::Relaxed);
        self.http_request_duration_us_sum
            .fetch_add(micros, Ordering::Relaxed);
        self.http_request_duration_count
            .fetch_add(1, Ordering::Relaxed);
        for (idx, bound) in LATENCY_BUCKETS_SECS.iter().enumerate() {
            if clamped <= *bound {
                self.http_latency_buckets[idx].fetch_add(1, Ordering::Relaxed);
            }
        }
    }

    pub fn inc_auth_failures(&self) {
        self.auth_failures_total.fetch_add(1, Ordering::Relaxed);
    }

    pub fn set_active_sessions(&self, count: u64) {
        self.active_sessions.store(count, Ordering::Relaxed);
    }

    pub fn set_active_bans(&self, count: u64) {
        self.active_bans.store(count, Ordering::Relaxed);
    }

    pub fn set_quarantine_items(&self, count: u64) {
        self.quarantine_items.store(count, Ordering::Relaxed);
    }

    pub fn set_smtp_queue_depth(&self, count: u64) {
        self.smtp_queue_depth.store(count, Ordering::Relaxed);
    }

    pub fn inc_scheduler_runs(&self) {
        self.scheduler_runs_total.fetch_add(1, Ordering::Relaxed);
    }

    /// Record watchdog health status for a named service (1=healthy, 0.5=degraded, 0=unhealthy).
    pub fn set_service_health(&self, service: &str, status: HealthStatus) {
        let value = match status {
            HealthStatus::Healthy => 1.0,
            HealthStatus::Degraded => 0.5,
            HealthStatus::Unhealthy => 0.0,
        };
        if let Ok(mut guard) = self.service_health.write() {
            guard.insert(service.to_string(), value);
        }
    }

    /// Record outcome of the latest backup run (`1` for success, `0` for failure).
    pub fn record_backup_status(&self, success: bool, timestamp_secs: u64) {
        self.backup_last_status
            .store(u64::from(success), Ordering::Relaxed);
        if success {
            self.backup_last_success_ts
                .store(timestamp_secs, Ordering::Relaxed);
        }
    }

    /// Render metrics in Prometheus 0.0.4 text exposition format.
    pub fn render_prometheus(&self) -> String {
        let mut out = String::with_capacity(2048);

        let _ = writeln!(
            out,
            "# HELP mailox_http_requests_total Total HTTP API requests served."
        );
        let _ = writeln!(out, "# TYPE mailox_http_requests_total counter");
        let _ = writeln!(
            out,
            "mailox_http_requests_total {}",
            self.http_requests_total.load(Ordering::Relaxed)
        );

        let count = self.http_request_duration_count.load(Ordering::Relaxed);
        let sum_secs =
            (self.http_request_duration_us_sum.load(Ordering::Relaxed) as f64) / 1_000_000.0;
        let _ = writeln!(
            out,
            "# HELP mailox_http_request_duration_seconds HTTP request latency distribution in seconds."
        );
        let _ = writeln!(out, "# TYPE mailox_http_request_duration_seconds histogram");
        for (idx, bound) in LATENCY_BUCKETS_SECS.iter().enumerate() {
            let bucket_val = self.http_latency_buckets[idx].load(Ordering::Relaxed);
            let _ = writeln!(
                out,
                "mailox_http_request_duration_seconds_bucket{{le=\"{bound}\"}} {bucket_val}"
            );
        }
        let _ = writeln!(
            out,
            "mailox_http_request_duration_seconds_bucket{{le=\"+Inf\"}} {count}"
        );
        let _ = writeln!(
            out,
            "mailox_http_request_duration_seconds_sum {sum_secs:.6}"
        );
        let _ = writeln!(out, "mailox_http_request_duration_seconds_count {count}");

        let _ = writeln!(
            out,
            "# HELP mailox_auth_failures_total Total authentication failures."
        );
        let _ = writeln!(out, "# TYPE mailox_auth_failures_total counter");
        let _ = writeln!(
            out,
            "mailox_auth_failures_total {}",
            self.auth_failures_total.load(Ordering::Relaxed)
        );

        let _ = writeln!(
            out,
            "# HELP mailox_active_sessions Currently active authenticated user/admin sessions."
        );
        let _ = writeln!(out, "# TYPE mailox_active_sessions gauge");
        let _ = writeln!(
            out,
            "mailox_active_sessions {}",
            self.active_sessions.load(Ordering::Relaxed)
        );

        let _ = writeln!(
            out,
            "# HELP mailox_guard_active_bans Currently active IP bans."
        );
        let _ = writeln!(out, "# TYPE mailox_guard_active_bans gauge");
        let _ = writeln!(
            out,
            "mailox_guard_active_bans {}",
            self.active_bans.load(Ordering::Relaxed)
        );

        let _ = writeln!(
            out,
            "# HELP mailox_quarantine_items Messages currently in quarantine."
        );
        let _ = writeln!(out, "# TYPE mailox_quarantine_items gauge");
        let _ = writeln!(
            out,
            "mailox_quarantine_items {}",
            self.quarantine_items.load(Ordering::Relaxed)
        );

        let _ = writeln!(
            out,
            "# HELP mailox_smtp_queue_depth Outbound SMTP queue depth."
        );
        let _ = writeln!(out, "# TYPE mailox_smtp_queue_depth gauge");
        let _ = writeln!(
            out,
            "mailox_smtp_queue_depth {}",
            self.smtp_queue_depth.load(Ordering::Relaxed)
        );

        let _ = writeln!(
            out,
            "# HELP mailox_scheduler_runs_total Total background maintenance job executions."
        );
        let _ = writeln!(out, "# TYPE mailox_scheduler_runs_total counter");
        let _ = writeln!(
            out,
            "mailox_scheduler_runs_total {}",
            self.scheduler_runs_total.load(Ordering::Relaxed)
        );

        let _ = writeln!(
            out,
            "# HELP mailox_backup_last_status Status of the most recent backup (1=ok, 0=none/failed)."
        );
        let _ = writeln!(out, "# TYPE mailox_backup_last_status gauge");
        let _ = writeln!(
            out,
            "mailox_backup_last_status {}",
            self.backup_last_status.load(Ordering::Relaxed)
        );

        let _ = writeln!(
            out,
            "# HELP mailox_backup_last_success_timestamp_seconds Unix timestamp of last successful backup."
        );
        let _ = writeln!(
            out,
            "# TYPE mailox_backup_last_success_timestamp_seconds gauge"
        );
        let _ = writeln!(
            out,
            "mailox_backup_last_success_timestamp_seconds {}",
            self.backup_last_success_ts.load(Ordering::Relaxed)
        );

        let _ = writeln!(
            out,
            "# HELP mailox_watchdog_service_health Watchdog health gauge per service (1=healthy, 0.5=degraded, 0=unhealthy)."
        );
        let _ = writeln!(out, "# TYPE mailox_watchdog_service_health gauge");
        if let Ok(guard) = self.service_health.read() {
            for (svc, val) in guard.iter() {
                let sanitized = svc.replace('"', "");
                let _ = writeln!(
                    out,
                    "mailox_watchdog_service_health{{service=\"{sanitized}\"}} {val}"
                );
            }
        }

        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn renders_valid_prometheus_text() {
        let m = MetricsRegistry::new();
        m.observe_http_request(0.012);
        m.observe_http_request(0.045);
        m.set_active_sessions(5);
        m.set_active_bans(3);
        m.set_quarantine_items(7);
        m.set_service_health("postgres", HealthStatus::Healthy);
        m.set_service_health("mxwire", HealthStatus::Degraded);
        m.record_backup_status(true, 1_766_000_000);
        let text = m.render_prometheus();
        assert!(text.contains("mailox_http_requests_total 2"));
        assert!(text.contains("mailox_http_request_duration_seconds_count 2"));
        assert!(text.contains("mailox_active_sessions 5"));
        assert!(text.contains("mailox_guard_active_bans 3"));
        assert!(text.contains("mailox_quarantine_items 7"));
        assert!(text.contains("mailox_backup_last_status 1"));
        assert!(text.contains("mailox_backup_last_success_timestamp_seconds 1766000000"));
        assert!(text.contains("mailox_watchdog_service_health{service=\"postgres\"} 1"));
        assert!(text.contains("mailox_watchdog_service_health{service=\"mxwire\"} 0.5"));
    }
}
