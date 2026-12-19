use std::collections::HashMap;
use std::sync::{Arc, RwLock};

use crate::autodiscover::AutodiscoverConfig;
use crate::core::{engines::EngineRegistry, oauth2::OidcKeyMaterial, MailoxConfig};
use crate::db::MailoxRepository;
use crate::guard::BruteForceGuard;
use crate::scheduler::{HealthWatchdog, MetricsRegistry};
use crate::tls::{AcmeChallengeStore, DynamicSniResolver};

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
