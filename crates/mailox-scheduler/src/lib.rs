//! Tokio-native background job scheduler, service health watchdog, and
//! Prometheus metrics exporter (replaces `ofelia-mailcow`, `watchdog-mailcow`,
//! and `dockerapi-mailcow`).

pub mod metrics;
pub mod scheduler;
pub mod watchdog;

pub use metrics::MetricsRegistry;
pub use scheduler::{JobScheduler, JobStatus};
pub use watchdog::{HealthWatchdog, SystemHealthReport};
