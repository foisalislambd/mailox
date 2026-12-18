use std::sync::Arc;

use mailox_autodiscover::AutodiscoverConfig;
use mailox_core::{engines::EngineRegistry, MailoxConfig};
use mailox_db::MailoxRepository;
use mailox_guard::BruteForceGuard;
use mailox_scheduler::{HealthWatchdog, MetricsRegistry};
use mailox_tls::AcmeChallengeStore;

/// Shared application state injected into every Axum handler.
#[derive(Clone)]
pub struct AppState {
    pub config: Arc<MailoxConfig>,
    pub repo: Arc<dyn MailoxRepository>,
    pub guard: Arc<BruteForceGuard>,
    pub acme_challenges: Arc<AcmeChallengeStore>,
    pub engines: EngineRegistry,
    pub watchdog: Arc<HealthWatchdog>,
    pub metrics: Arc<MetricsRegistry>,
    pub autodiscover: AutodiscoverConfig,
}
