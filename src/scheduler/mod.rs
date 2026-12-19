//! Tokio-native background job scheduler, service health watchdog, alert
//! dispatcher (Webhook / Pushover / Email), and Prometheus metrics exporter.

pub mod alerts;
pub mod metrics;
#[allow(clippy::module_inception)]
pub mod scheduler;
pub mod watchdog;

pub use alerts::{AlertChannelResult, AlertDispatcher, AlertEvent};
pub use metrics::MetricsRegistry;
pub use scheduler::{JobScheduler, JobStatus, MaintenanceReport};
pub use watchdog::{HealthWatchdog, SystemHealthReport};
