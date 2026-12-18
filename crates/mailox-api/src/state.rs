use std::collections::HashMap;
use std::sync::{Arc, RwLock};

use mailox_autodiscover::AutodiscoverConfig;
use mailox_core::{engines::EngineRegistry, oauth2::OidcKeyMaterial, MailoxConfig};
use mailox_db::MailoxRepository;
use mailox_guard::BruteForceGuard;
use mailox_scheduler::{HealthWatchdog, MetricsRegistry};
use mailox_tls::{AcmeChallengeStore, DynamicSniResolver};

/// Shared application state injected into every Axum handler.
#[derive(Clone)]
pub struct AppState {
    pub config: Arc<MailoxConfig>,
    pub repo: Arc<dyn MailoxRepository>,
    pub guard: Arc<BruteForceGuard>,
    pub acme_challenges: Arc<AcmeChallengeStore>,
    pub sni_resolver: Arc<DynamicSniResolver>,
    pub oidc_keys: Arc<OidcKeyMaterial>,
    pub webauthn_challenges: Arc<RwLock<HashMap<String, String>>>,
    pub engines: EngineRegistry,
    pub watchdog: Arc<HealthWatchdog>,
    pub metrics: Arc<MetricsRegistry>,
    pub autodiscover: AutodiscoverConfig,
}
