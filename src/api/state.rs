use std::collections::HashMap;
use std::sync::{Arc, RwLock};

use crate::autodiscover::AutodiscoverConfig;
use crate::core::{
    engines::EngineRegistry,
    oauth2::OidcKeyMaterial,
    provisioning::{MxwireRoutingState, Provisioner},
    MailoxConfig,
};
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
    pub provisioner: Provisioner,
    pub watchdog: Arc<HealthWatchdog>,
    pub metrics: Arc<MetricsRegistry>,
    pub autodiscover: AutodiscoverConfig,
}

impl AppState {
    /// Regenerate mxwire routing/DKIM config from current DB state and
    /// request an engine restart if it changed. Errors are returned, never
    /// swallowed; callers decide whether to fail the request.
    pub async fn sync_mxwire(&self) -> crate::core::Result<()> {
        if self.provisioner.is_disabled() {
            return Ok(());
        }
        let domains: Vec<String> = self
            .repo
            .list_domains()
            .await?
            .into_iter()
            .filter(|d| d.active)
            .map(|d| d.domain)
            .collect();
        let mailboxes: Vec<String> = self
            .repo
            .list_mailboxes(None)
            .await?
            .into_iter()
            .filter(|m| m.active)
            .map(|m| m.username)
            .collect();
        let mut aliases = Vec::new();
        let mut catch_alls = Vec::new();
        for alias in self.repo.list_aliases(None).await? {
            if !alias.active {
                continue;
            }
            if alias.is_catch_all {
                catch_alls.push((alias.domain.clone(), alias.goto.clone()));
            } else {
                aliases.push((alias.address.clone(), alias.goto.clone()));
            }
        }
        // mxwire supports a single [dkim] signing domain; use the first
        // active key found across hosted domains.
        let mut dkim = None;
        for domain in &domains {
            if let Ok(keys) = self.repo.list_dkim_keys(domain).await {
                if let Some(key) = keys.into_iter().find(|k| k.active) {
                    dkim = Some(self.provisioner.prepare_dkim(&key)?);
                    break;
                }
            }
        }
        let state = MxwireRoutingState {
            domains,
            mailboxes,
            aliases,
            catch_alls,
            dkim,
        };
        self.provisioner.sync_mxwire(&state)?;
        Ok(())
    }
}
