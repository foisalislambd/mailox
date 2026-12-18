use std::fmt::Write as _;
use std::sync::atomic::{AtomicU64, Ordering};

/// Lightweight lock-free Prometheus metrics registry for `GET /metrics`.
#[derive(Default)]
pub struct MetricsRegistry {
    http_requests_total: AtomicU64,
    auth_failures_total: AtomicU64,
    active_bans: AtomicU64,
    quarantine_items: AtomicU64,
    smtp_queue_depth: AtomicU64,
    scheduler_runs_total: AtomicU64,
}

impl MetricsRegistry {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn inc_http_requests(&self) {
        self.http_requests_total.fetch_add(1, Ordering::Relaxed);
    }

    pub fn inc_auth_failures(&self) {
        self.auth_failures_total.fetch_add(1, Ordering::Relaxed);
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

    /// Render metrics in Prometheus 0.0.4 text exposition format.
    pub fn render_prometheus(&self) -> String {
        let mut out = String::with_capacity(512);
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
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn renders_valid_prometheus_text() {
        let m = MetricsRegistry::new();
        m.inc_http_requests();
        m.inc_http_requests();
        m.set_active_bans(3);
        let text = m.render_prometheus();
        assert!(text.contains("mailox_http_requests_total 2"));
        assert!(text.contains("mailox_guard_active_bans 3"));
    }
}
