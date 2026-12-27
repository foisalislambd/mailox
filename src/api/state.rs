use std::collections::HashMap;
use std::sync::{Arc, RwLock};

use crate::autodiscover::AutodiscoverConfig;
use std::collections::BTreeMap;

use chrono::Utc;
use serde::Serialize;

use crate::core::{
    clients::managesieve,
    engines::EngineRegistry,
    oauth2::OidcKeyMaterial,
    provisioning::{MxwireRoutingState, Provisioner},
    sieve, MailoxConfig,
};

/// Outcome of pushing a mailbox's Sieve script to dovecrate. `pushed`
/// false with a detail is an honest "stored in DB, not yet live" state
/// (dev/disabled provisioning); a live push failure is an `Err`, not this.
#[derive(Debug, Clone, Serialize)]
pub struct SieveSyncOutcome {
    pub pushed: bool,
    pub detail: String,
    pub script: String,
}
use crate::db::MailoxRepository;
use crate::guard::BruteForceGuard;
use crate::scheduler::{HealthWatchdog, MetricsRegistry};
use crate::tls::{AcmeChallengeStore, DynamicSniResolver};

/// In-flight external OIDC login (state -> nonce + PKCE verifier).
#[derive(Debug, Clone)]
pub struct PendingOidcFlow {
    pub nonce: String,
    pub code_verifier: String,
    pub expires_at: chrono::DateTime<chrono::Utc>,
}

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
    /// Pending external-OIDC logins by `state` value.
    pub pending_oidc: Arc<RwLock<HashMap<String, PendingOidcFlow>>>,
    /// Cancel flags for running IMAP sync jobs by job id.
    pub sync_cancels: Arc<RwLock<HashMap<uuid::Uuid, Arc<std::sync::atomic::AtomicBool>>>>,
}

impl AppState {
    /// Regenerate mxwire routing/DKIM config from current DB state and
    /// request an engine restart if it changed. Errors are returned, never
    /// swallowed; callers decide whether to fail the request.
    /// Export the spam/routing engine contract file for mxshield/
    /// mxwire (see docs/ENGINE-CONTRACT-SPAM-ROUTING.md) AND push the
    /// per-user/domain spam settings + allow/block policies to
    /// mxshield's `/v1/settings` API, where they apply to scans
    /// immediately. Best-effort with loud logging: the DB write
    /// already succeeded, and the periodic reconcile re-pushes.
    pub async fn export_spam_routing_contract(&self) {
        if self.provisioner.is_disabled() {
            return;
        }
        let dir = self.config.engines.mxwire_config_dir.clone();
        if let Err(err) =
            crate::core::spam_contract::export_contract(&self.config, self.repo.as_ref(), &dir)
                .await
        {
            tracing::error!(%err, "spam-routing contract export failed");
        }
        self.sync_spam_settings_to_mxshield().await;
    }

    /// Push current spam settings/policies to mxshield (see
    /// [`AppState::export_spam_routing_contract`]). Returns
    /// `(pushed, deleted)` scopes; failures are error-logged.
    pub async fn sync_spam_settings_to_mxshield(&self) -> (usize, usize) {
        if self.provisioner.is_disabled() {
            return (0, 0);
        }
        let scopes = match crate::core::spam_contract::build_mxshield_scopes(
            &self.config,
            self.repo.as_ref(),
        )
        .await
        {
            Ok(scopes) => scopes,
            Err(err) => {
                tracing::error!(%err, "building mxshield spam settings failed");
                return (0, 0);
            }
        };
        let client =
            crate::core::clients::mxshield::MxShieldClient::from_config(&self.config.engines);
        match client.sync_settings(&scopes).await {
            Ok((pushed, deleted)) => {
                tracing::info!(pushed, deleted, "spam settings synced to mxshield");
                (pushed, deleted)
            }
            Err(err) => {
                tracing::error!(%err, "spam settings sync to mxshield failed");
                (0, 0)
            }
        }
    }

    /// Sync `mailboxes.used_bytes` from dovecrate's real stored
    /// message sizes (same SUM its quota reporting uses). Best-effort
    /// with loud logging; returns how many mailboxes were updated.
    pub async fn sync_mailbox_usage(&self) -> usize {
        if self.provisioner.is_disabled() {
            return 0;
        }
        let usage = match self.provisioner.fetch_mailbox_usage().await {
            Ok(usage) => usage,
            Err(err) => {
                tracing::error!(%err, "fetching dovecrate mailbox usage failed");
                return 0;
            }
        };
        let mut updated = 0;
        for (email, used_bytes) in usage {
            match self.repo.update_mailbox_usage(&email, used_bytes).await {
                Ok(true) => updated += 1,
                Ok(false) => {}
                Err(err) => {
                    tracing::error!(mailbox = %email, %err, "mailbox usage update failed");
                }
            }
        }
        updated
    }

    pub async fn sync_mxwire(&self) -> crate::core::Result<()> {
        if self.provisioner.is_disabled() {
            return Ok(());
        }
        // Temporary aliases past expiry stop routing immediately and are
        // purged so the panel list matches reality.
        let purged = self.repo.purge_expired_aliases(Utc::now()).await?;
        if purged > 0 {
            tracing::info!(
                purged,
                "purged expired temporary aliases during routing sync"
            );
        }
        let mut domains: Vec<String> = self
            .repo
            .list_domains()
            .await?
            .into_iter()
            .filter(|d| d.active)
            .map(|d| d.domain)
            .collect();
        let mailbox_rows = self.repo.list_mailboxes(None).await?;
        let mailboxes: Vec<String> = mailbox_rows
            .iter()
            .filter(|m| m.active)
            .map(|m| m.username.clone())
            .collect();
        // address -> goto, merged across aliases / forwarding / domain
        // aliases so one address never renders twice in mxwire.toml.
        let mut alias_map: BTreeMap<String, Vec<String>> = BTreeMap::new();
        let mut catch_alls: Vec<(String, Vec<String>)> = Vec::new();
        let mut add_alias = |address: String, goto: Vec<String>| {
            let entry = alias_map.entry(address).or_default();
            for target in goto {
                if !entry.contains(&target) {
                    entry.push(target);
                }
            }
        };
        let alias_rows = self.repo.list_aliases(None).await?;
        for alias in &alias_rows {
            if !alias.active || alias.is_expired(Utc::now()) {
                continue;
            }
            if alias.is_catch_all {
                catch_alls.push((alias.domain.clone(), alias.goto.clone()));
            } else {
                add_alias(alias.address.clone(), alias.goto.clone());
            }
        }
        // Mailbox forwarding is NOT an mxwire alias: it renders as
        // Sieve redirect (+keep) in the mailbox script and dovecrate
        // executes it at LMTP delivery (see sync_sieve). That takes
        // effect on push, without waiting for an mxwire config
        // reload, and keep-copy cannot be lost to alias cycle
        // detection.
        // Domain aliases: the alias domain becomes a virtual domain and
        // every mailbox/alias of the target domain is reachable at the
        // same local part under the alias domain.
        for da in self.repo.list_domain_aliases().await? {
            if !da.active || !domains.contains(&da.target_domain) {
                continue;
            }
            if !domains.contains(&da.alias_domain) {
                domains.push(da.alias_domain.clone());
            }
            for mb in mailbox_rows
                .iter()
                .filter(|m| m.active && m.domain == da.target_domain)
            {
                add_alias(
                    format!("{}@{}", mb.local_part, da.alias_domain),
                    vec![mb.username.clone()],
                );
            }
            for alias in alias_rows.iter().filter(|a| {
                a.active
                    && !a.is_catch_all
                    && a.domain == da.target_domain
                    && !a.is_expired(Utc::now())
            }) {
                if let Some((local, _)) = alias.address.split_once('@') {
                    add_alias(format!("{local}@{}", da.alias_domain), alias.goto.clone());
                }
            }
            for (domain, goto) in catch_alls.clone() {
                if domain == da.target_domain {
                    catch_alls.push((da.alias_domain.clone(), goto));
                }
            }
        }
        let aliases: Vec<(String, Vec<String>)> = alias_map.into_iter().collect();
        // mxwire supports a single [dkim] signing domain; use the first
        // hosted domain with an active key, dual-signed (Ed25519 + RSA)
        // when both families exist. Reconcile first so existing
        // Ed25519-only domains gain their RSA-2048 counterpart.
        let mut dkim = None;
        for domain in &domains {
            if let Ok(keys) = self.ensure_dual_dkim(domain).await {
                if let Some((primary, second)) = crate::core::dkim::dual_dkim_pair(&keys) {
                    dkim = Some(self.provisioner.prepare_dual_dkim(primary, second)?);
                    break;
                }
            }
        }
        // SRS forwarding rewrite, always rendered with the stable
        // persisted secret so external-sender forwards are SPF-safe
        // and bounces reverse. Domain defaults to the mail hostname.
        let srs_domain = self
            .config
            .engines
            .srs_domain
            .clone()
            .unwrap_or_else(|| self.config.server.hostname.clone());
        let srs = Some(self.provisioner.prepare_srs(&srs_domain)?);
        let state = MxwireRoutingState {
            domains,
            mailboxes,
            aliases,
            catch_alls,
            dkim,
            srs,
        };
        self.provisioner.sync_mxwire(&state)?;
        Ok(())
    }

    /// Ensure `domain` can dual-sign DKIM: if it has an active key of
    /// one algorithm family but not the other, generate and save the
    /// missing counterpart (RSA-2048 at selector `mailox-rsa`, or
    /// Ed25519 at `mailox`). Domains with no active key are left
    /// alone. Returns the domain's keys after reconciliation.
    pub async fn ensure_dual_dkim(
        &self,
        domain: &str,
    ) -> crate::core::Result<Vec<crate::core::models::DkimKey>> {
        let mut keys = self.repo.list_dkim_keys(domain).await?;
        for (selector, algorithm) in crate::core::dkim::missing_dual_dkim_keys(&keys) {
            // A stale inactive key may already own the default selector;
            // generating a second key with it is fine (selectors only
            // need to be unique among active signing keys), but skip if
            // an active key already uses it.
            if keys.iter().any(|k| k.active && k.selector == selector) {
                continue;
            }
            let key = crate::core::dkim::generate_dkim_key(domain, selector, algorithm)?;
            let saved = self.repo.save_dkim_key(key).await?;
            tracing::info!(
                domain = %saved.domain,
                selector = %saved.selector,
                algorithm = ?saved.algorithm,
                "generated missing DKIM counterpart for dual signing; publish its DNS TXT record"
            );
            keys.insert(0, saved);
        }
        Ok(keys)
    }

    /// Render the mailbox's combined Sieve script (active filters +
    /// in-window vacation) from DB state and push it to dovecrate via
    /// ManageSieve. In disabled/dev provisioning the script is rendered
    /// and returned with `pushed: false`; in live mode a push failure is
    /// an error so callers can fail loudly instead of faking success.
    pub async fn sync_sieve(&self, mailbox: &str) -> crate::core::Result<SieveSyncOutcome> {
        let filters = self.repo.list_sieve_filters(mailbox).await?;
        let vacation = self.repo.get_vacation(mailbox).await?;
        let now = Utc::now();
        let vacation_arg = vacation.as_ref().and_then(|v| {
            if v.active && sieve::vacation_in_window(v.start_at, v.end_at, now) {
                Some((v.subject.as_str(), v.body.as_str(), v.interval_days))
            } else {
                None
            }
        });
        let forwarding = self.repo.get_forwarding(mailbox).await?;
        let forwarding_arg = forwarding.as_ref().and_then(|f| {
            if f.active && !f.destinations.is_empty() {
                Some((f.destinations.as_slice(), f.keep_copy))
            } else {
                None
            }
        });
        let script = sieve::render_script(&filters, vacation_arg, forwarding_arg);
        if self.provisioner.is_disabled() {
            return Ok(SieveSyncOutcome {
                pushed: false,
                detail: "provisioning disabled (dev/in-memory mode); script stored in DB only"
                    .into(),
                script,
            });
        }
        // Push straight into dovecrate's sieve_scripts table: ManageSieve
        // needs the mailbox password, which mailox no longer stores.
        self.provisioner
            .push_sieve_script(mailbox, managesieve::SCRIPT_NAME, &script)
            .await?;
        Ok(SieveSyncOutcome {
            pushed: true,
            detail: format!(
                "pushed active script '{}' to dovecrate sieve_scripts (DB sync)",
                managesieve::SCRIPT_NAME
            ),
            script,
        })
    }

    /// Push every mailbox's Sieve script (filters + vacation +
    /// forwarding) to dovecrate. Startup/restore reconcile: scripts
    /// rendered by older versions gain forwarding redirects, and
    /// vacation windows are re-evaluated. Best-effort per mailbox;
    /// returns how many pushes succeeded.
    pub async fn sync_sieve_all(&self) -> usize {
        if self.provisioner.is_disabled() {
            return 0;
        }
        let mailboxes = match self.repo.list_mailboxes(None).await {
            Ok(rows) => rows,
            Err(err) => {
                tracing::error!(%err, "sieve reconcile: listing mailboxes failed");
                return 0;
            }
        };
        let mut pushed = 0;
        for mb in mailboxes.iter().filter(|m| m.active) {
            match self.sync_sieve(&mb.username).await {
                Ok(_) => pushed += 1,
                Err(err) => {
                    tracing::warn!(mailbox = %mb.username, %err, "sieve reconcile push failed");
                }
            }
        }
        pushed
    }

    /// Sync every app password hash into dovecrate's `app_passwords`
    /// table so IMAP/POP3 accept them (SMTP already verifies against
    /// this DB via mxwire). Startup/restore reconcile for app
    /// passwords created before dovecrate sync existed.
    /// Best-effort per item; returns how many synced.
    pub async fn sync_app_passwords_all(&self) -> usize {
        if self.provisioner.is_disabled() {
            return 0;
        }
        let items = match self.repo.list_app_passwords(None).await {
            Ok(items) => items,
            Err(err) => {
                tracing::error!(%err, "app-password reconcile: listing failed");
                return 0;
            }
        };
        let mut synced = 0;
        for item in &items {
            match self
                .provisioner
                .sync_app_password(
                    item.id,
                    &item.mailbox_username,
                    &item.password_hash,
                    &item.protocols,
                    item.active,
                )
                .await
            {
                Ok(()) => synced += 1,
                Err(err) => {
                    tracing::warn!(mailbox = %item.mailbox_username, %err, "app-password reconcile sync failed");
                }
            }
        }
        synced
    }
}
