//! Engine provisioning sync: mailox DB is the source of truth, this module
//! pushes state into the engines (see `audit/provisioning-design.md`).
//!
//! Two mechanisms, matching what the engines demonstrably read today
//! (verified live 2026-12-25):
//!
//! 1. **dovecrate accounts** — direct upsert into dovecrate's own Postgres
//!    database (`accounts` table). Dovecrate reads the table live, so an
//!    inserted row can IMAP-login immediately, no restart. Wave-2 dovecrate
//!    verifies Argon2id PHC, so mailox copies its own Argon2id PHC hash
//!    verbatim — plaintext passwords are never synced or stored in the
//!    engine. Per-protocol toggles (`imap_access`, `pop3_access`,
//!    `sieve_access`, `dav_access`, `jmap_access`) are synced in the same
//!    upsert; mailox has no separate JMAP toggle, so `jmap_access` follows
//!    `imap_access` (webmail/JMAP is the IMAP-equivalent surface).
//!    Sieve scripts are upserted into `sieve_scripts` directly (ManageSieve
//!    has no service auth and mailox no longer knows plaintext passwords
//!    after creation); JMAP calls use dovecrate service auth
//!    (`DOVECRATE_JMAP_SERVICE_SECRET`, Bearer + `X-Dovecrate-Account`).
//! 2. **mxwire routing + DKIM** — mxwire validates recipients from static
//!    `[routing]` in `mxwire.toml` only (a DB mailbox alone yields
//!    "User unknown in virtual mailbox table"), so mailox regenerates the
//!    whole `mxwire.toml` from a template, preserving non-managed sections
//!    verbatim, then touches a restart-request file that a host systemd
//!    path-unit watcher acts on (`deploy/systemd/mailox-engine-restart.*`).
//!    No docker socket is mounted into mailox. The config is rewritten
//!    **in place** (same inode), never renamed over: compose bind-mounts
//!    the single file into the mxwire container, and a rename would leave
//!    that mount pinned to the old inode, so mxwire's SIGHUP reload would
//!    keep reading the stale routing table (new mailboxes/aliases then
//!    bounce `550 User unknown` until mxwire restarts).
//!
//! DKIM keys are exported to a shared directory for mxwire's `[dkim]`
//! section. Mailox stores Ed25519 keys in a custom PEM wrapper
//! (`BEGIN MAILOX ED25519 PRIVATE KEY`, base64 raw 32-byte seed — see
//! `src/core/dkim.rs`); export converts that to standard PKCS#8 PEM.
//! RSA keys are already PKCS#8 PEM and pass through unchanged. What key
//! format mxwire's signer actually accepts is **unverified** (its example
//! config only shows `key_path`); PKCS#8 PEM is the best-effort standard
//! choice for both algorithms.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use sqlx::postgres::PgPoolOptions;
use sqlx::PgPool;
use uuid::Uuid;

use crate::core::{
    config::EnginesConfig,
    error::{MailoxError, Result},
    models::{validate_domain_name, DkimAlgorithm, DkimKey},
};

/// DKIM signing settings rendered into mxwire's single `[dkim]` table.
///
/// `key_path` is the path **as mxwire sees it** inside its container
/// (default mount `/etc/mxwire/dkim`), not the mailox-side export path.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DkimSigningConfig {
    pub domain: String,
    pub selector: String,
    /// mxwire `algorithm` value: `"ed25519"` or `"rsa"`.
    pub algorithm: String,
    pub key_path: PathBuf,
    /// Second key for dual signing (mxwire `second_*`): the other
    /// algorithm family for the same domain, e.g. primary Ed25519
    /// `mailox` + second RSA `mailox-rsa`. `None` = single signing.
    pub second: Option<SecondDkimSigningConfig>,
}

/// Second DKIM key rendered as mxwire `second_selector` /
/// `second_algorithm` / `second_key_path` (all-or-nothing there).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SecondDkimSigningConfig {
    pub selector: String,
    /// mxwire `second_algorithm` value: `"ed25519"` or `"rsa"`.
    pub algorithm: String,
    pub key_path: PathBuf,
}

/// Full routing state rendered into `mxwire.toml`. Build from active
/// domains / mailboxes / aliases in the mailox DB; inactive entries must
/// be filtered out by the caller (omitting a mailbox makes mxwire reject
/// it at RCPT time, which is the desired behaviour for disabled users).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct MxwireRoutingState {
    /// Active domains -> `[routing] virtual_domains` + `[lmtp] local_domains`.
    pub domains: Vec<String>,
    /// Active mailbox addresses -> `[routing] mailboxes`.
    pub mailboxes: Vec<String>,
    /// Alias address -> goto addresses -> `[routing.aliases]`.
    pub aliases: Vec<(String, Vec<String>)>,
    /// Domain -> goto addresses -> `[routing.catch_alls]`.
    pub catch_alls: Vec<(String, Vec<String>)>,
    /// Single-domain DKIM signing (mxwire config shows one `[dkim]` table;
    /// multi-domain signing is an unverified engine limitation).
    pub dkim: Option<DkimSigningConfig>,
    /// SRS forwarding rewrite (`[srs]`). Rendered on every sync so a
    /// template without it can never silently disable SRS; the secret
    /// comes from the persisted secret file (see
    /// [`Provisioner::prepare_srs`]), never regenerated per render.
    pub srs: Option<SrsSigningConfig>,
}

/// SRS settings rendered into mxwire's `[srs]` table. `secret` is the
/// stable deployment secret; it is rendered inline because
/// `mxwire.toml` is already mode 0600 and holds the database URL and
/// mxshield token, and a separate secret file would need a new
/// single-file bind mount (the inode-pinning hazard documented above).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SrsSigningConfig {
    /// Domain rewritten senders are placed under (mail hostname).
    pub domain: String,
    pub secret: String,
    /// Previous secrets still accepted for bounce reversal (rotation),
    /// carried over from the template's old `[srs]` when present.
    pub previous_secrets: Vec<String>,
}

/// Outcome of [`Provisioner::sync_mxwire`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MxwireSyncOutcome {
    pub config_path: PathBuf,
    /// Rendered config differed from the file on disk and was written.
    pub changed: bool,
    /// The restart-request file was touched for the host watcher.
    pub restart_requested: bool,
}

/// Per-protocol access toggles synced to dovecrate `accounts.*_access`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct AccountAccess {
    pub imap: bool,
    pub pop3: bool,
    pub sieve: bool,
    pub dav: bool,
    pub jmap: bool,
}

impl Default for AccountAccess {
    fn default() -> Self {
        Self {
            imap: true,
            pop3: true,
            sieve: true,
            dav: true,
            jmap: true,
        }
    }
}

impl AccountAccess {
    /// From a mailox mailbox row. Mailox has no JMAP toggle; JMAP follows
    /// IMAP (same mailbox surface, webmail rides on it).
    pub fn from_mailbox(mb: &crate::core::models::Mailbox) -> Self {
        Self {
            imap: mb.imap_access,
            pop3: mb.pop3_access,
            sieve: mb.sieve_access,
            dav: mb.dav_access,
            jmap: mb.imap_access,
        }
    }
}

/// Pushes mailox state into dovecrate (DB) and mxwire (config file).
#[derive(Debug, Clone)]
pub struct Provisioner {
    cfg: EnginesConfig,
    pool: Option<PgPool>,
    disabled: bool,
}

impl Provisioner {
    /// Build from engine config. The dovecrate pool is lazy: no connection
    /// is made until the first account operation. If
    /// `engines.dovecrate_database_url` (`MAILOX_DOVECRATE_DATABASE_URL`)
    /// is unset, account operations return a clear configuration error —
    /// use [`Provisioner::disabled`] for explicit in-memory/dev mode.
    pub fn from_config(cfg: &EnginesConfig) -> Self {
        let pool = cfg.dovecrate_database_url.as_deref().and_then(|url| {
            match PgPoolOptions::new()
                .max_connections(4)
                .connect_lazy(url)
            {
                Ok(pool) => Some(pool),
                Err(e) => {
                    tracing::error!(
                        "invalid MAILOX_DOVECRATE_DATABASE_URL, dovecrate account sync disabled: {e}"
                    );
                    None
                }
            }
        });
        Self {
            cfg: cfg.clone(),
            pool,
            disabled: false,
        }
    }

    /// Explicit no-op mode for in-memory/dev runs: every operation returns
    /// `Ok` and logs a warning. Never use in live deployments — mailboxes
    /// created in this mode cannot log in to dovecrate or receive mail.
    pub fn disabled() -> Self {
        Self {
            cfg: EnginesConfig::default(),
            pool: None,
            disabled: true,
        }
    }

    /// True when a dovecrate database URL is configured (account sync can
    /// be attempted). False in disabled mode and when the URL is unset.
    pub fn is_configured(&self) -> bool {
        self.pool.is_some()
    }

    /// True only for the explicit [`Provisioner::disabled`] no-op mode.
    pub fn is_disabled(&self) -> bool {
        self.disabled
    }

    fn pool(&self) -> Result<Option<&PgPool>> {
        if self.disabled {
            return Ok(None);
        }
        self.pool.as_ref().map(Some).ok_or_else(|| {
            MailoxError::Config(
                "dovecrate account sync is not configured: set MAILOX_DOVECRATE_DATABASE_URL \
                 (engines.dovecrate_database_url) to the dovecrate database, \
                 e.g. postgres://mailox:…@postgres:5432/dovecrate"
                    .into(),
            )
        })
    }

    /// Create or update a dovecrate account. `password_hash` is mailox's
    /// Argon2id PHC string, copied verbatim (wave-2 dovecrate verifies
    /// Argon2 PHC). Plaintext is rejected so it can never be synced by
    /// mistake. Call on mailbox create and password change.
    pub async fn upsert_account(
        &self,
        email: &str,
        password_hash: &str,
        quota_bytes: i64,
        active: bool,
        access: AccountAccess,
    ) -> Result<()> {
        let email = normalize_email(email)?;
        validate_phc(password_hash)?;
        let Some(pool) = self.pool()? else {
            tracing::warn!(email = %email, "provisioning disabled: skipping dovecrate account upsert");
            return Ok(());
        };
        sqlx::query(
            "INSERT INTO accounts (id, email, password_hash, active, quota_bytes, \
                                  imap_access, pop3_access, sieve_access, dav_access, jmap_access) \
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) \
             ON CONFLICT (email) DO UPDATE SET \
                 password_hash = EXCLUDED.password_hash, \
                 active = EXCLUDED.active, \
                 quota_bytes = EXCLUDED.quota_bytes, \
                 imap_access = EXCLUDED.imap_access, \
                 pop3_access = EXCLUDED.pop3_access, \
                 sieve_access = EXCLUDED.sieve_access, \
                 dav_access = EXCLUDED.dav_access, \
                 jmap_access = EXCLUDED.jmap_access, \
                 updated_at = NOW()",
        )
        .bind(Uuid::new_v4())
        .bind(&email)
        .bind(password_hash)
        .bind(active)
        .bind(quota_bytes.max(0))
        .bind(access.imap)
        .bind(access.pop3)
        .bind(access.sieve)
        .bind(access.dav)
        .bind(access.jmap)
        .execute(pool)
        .await
        .map_err(|e| db_err("upsert dovecrate account", &email, &e))?;
        Ok(())
    }

    /// Update only the Argon2id PHC hash of an existing dovecrate account.
    /// Errors with `NotFound` if the account does not exist.
    pub async fn set_password_hash(&self, email: &str, password_hash: &str) -> Result<()> {
        let email = normalize_email(email)?;
        validate_phc(password_hash)?;
        let Some(pool) = self.pool()? else {
            tracing::warn!(email = %email, "provisioning disabled: skipping dovecrate password update");
            return Ok(());
        };
        let done = sqlx::query(
            "UPDATE accounts SET password_hash = $2, updated_at = NOW() WHERE email = $1",
        )
        .bind(&email)
        .bind(password_hash)
        .execute(pool)
        .await
        .map_err(|e| db_err("update dovecrate account password", &email, &e))?;
        if done.rows_affected() == 0 {
            return Err(MailoxError::NotFound(format!(
                "dovecrate account {email} does not exist; upsert it first"
            )));
        }
        Ok(())
    }

    /// Sync per-protocol access toggles to an existing dovecrate account.
    pub async fn set_access(&self, email: &str, access: AccountAccess) -> Result<()> {
        let email = normalize_email(email)?;
        let Some(pool) = self.pool()? else {
            tracing::warn!(email = %email, "provisioning disabled: skipping dovecrate access sync");
            return Ok(());
        };
        let done = sqlx::query(
            "UPDATE accounts SET imap_access = $2, pop3_access = $3, sieve_access = $4, \
                    dav_access = $5, jmap_access = $6, updated_at = NOW() \
             WHERE email = $1",
        )
        .bind(&email)
        .bind(access.imap)
        .bind(access.pop3)
        .bind(access.sieve)
        .bind(access.dav)
        .bind(access.jmap)
        .execute(pool)
        .await
        .map_err(|e| db_err("sync dovecrate account access", &email, &e))?;
        if done.rows_affected() == 0 {
            return Err(MailoxError::NotFound(format!(
                "dovecrate account {email} does not exist; upsert it first"
            )));
        }
        Ok(())
    }

    /// Upsert + activate a Sieve script in dovecrate's `sieve_scripts`
    /// table. ManageSieve itself needs the mailbox password, which mailox
    /// deliberately no longer stores; the DB is the same trust boundary as
    /// account sync. Other active scripts for the account are deactivated
    /// (dovecrate enforces one active script per account).
    pub async fn push_sieve_script(&self, email: &str, name: &str, source: &str) -> Result<()> {
        let email = normalize_email(email)?;
        let Some(pool) = self.pool()? else {
            tracing::warn!(email = %email, "provisioning disabled: skipping sieve script push");
            return Ok(());
        };
        let account: Option<(Uuid,)> = sqlx::query_as("SELECT id FROM accounts WHERE email = $1")
            .bind(&email)
            .fetch_optional(pool)
            .await
            .map_err(|e| db_err("look up dovecrate account for sieve", &email, &e))?;
        let Some((account_id,)) = account else {
            return Err(MailoxError::NotFound(format!(
                "dovecrate account {email} does not exist; cannot push sieve script"
            )));
        };
        sqlx::query(
            "UPDATE sieve_scripts SET is_active = FALSE, updated_at = NOW() \
             WHERE account_id = $1 AND name <> $2 AND is_active",
        )
        .bind(account_id)
        .bind(name)
        .execute(pool)
        .await
        .map_err(|e| db_err("deactivate other sieve scripts", &email, &e))?;
        sqlx::query(
            "INSERT INTO sieve_scripts (id, account_id, name, source, is_active) \
             VALUES ($1, $2, $3, $4, TRUE) \
             ON CONFLICT (account_id, name) DO UPDATE SET \
                 source = EXCLUDED.source, is_active = TRUE, updated_at = NOW()",
        )
        .bind(Uuid::new_v4())
        .bind(account_id)
        .bind(name)
        .bind(source)
        .execute(pool)
        .await
        .map_err(|e| db_err("upsert sieve script", &email, &e))?;
        Ok(())
    }

    /// Upsert an app-password hash into dovecrate's `app_passwords`
    /// table so IMAP/POP3/Sieve/JMAP accept it. SMTP already works:
    /// mxwire verifies app passwords against the mailox DB directly,
    /// but dovecrate has its own database and never saw them — that
    /// asymmetry was the "app password works on SMTP, fails IMAP"
    /// bug. Only the Argon2id PHC hash is copied, never plaintext.
    pub async fn sync_app_password(
        &self,
        id: Uuid,
        email: &str,
        password_hash: &str,
        protocols: &[String],
        active: bool,
    ) -> Result<()> {
        let email = normalize_email(email)?;
        validate_phc(password_hash)?;
        let Some(pool) = self.pool()? else {
            tracing::warn!(email = %email, "provisioning disabled: skipping app-password sync");
            return Ok(());
        };
        // dovecrate migration 0004 owns this table; create-if-absent
        // keeps sync working if mailox deploys before dovecrate.
        sqlx::raw_sql(
            "CREATE TABLE IF NOT EXISTS app_passwords (\
                 id UUID PRIMARY KEY,\
                 account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,\
                 password_hash TEXT NOT NULL,\
                 protocols TEXT[] NOT NULL DEFAULT ARRAY['imap','pop3','dav'],\
                 active BOOLEAN NOT NULL DEFAULT TRUE,\
                 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),\
                 updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())",
        )
        .execute(pool)
        .await
        .map_err(|e| db_err("ensure dovecrate app_passwords table", &email, &e))?;
        let account: Option<(Uuid,)> = sqlx::query_as("SELECT id FROM accounts WHERE email = $1")
            .bind(&email)
            .fetch_optional(pool)
            .await
            .map_err(|e| db_err("look up dovecrate account for app password", &email, &e))?;
        let Some((account_id,)) = account else {
            return Err(MailoxError::NotFound(format!(
                "dovecrate account {email} does not exist; cannot sync app password"
            )));
        };
        let protocols: Vec<String> = protocols
            .iter()
            .map(|p| p.trim().to_ascii_lowercase())
            .collect();
        sqlx::query(
            "INSERT INTO app_passwords (id, account_id, password_hash, protocols, active) \
             VALUES ($1, $2, $3, $4, $5) \
             ON CONFLICT (id) DO UPDATE SET \
                 account_id = EXCLUDED.account_id, \
                 password_hash = EXCLUDED.password_hash, \
                 protocols = EXCLUDED.protocols, \
                 active = EXCLUDED.active, \
                 updated_at = NOW()",
        )
        .bind(id)
        .bind(account_id)
        .bind(password_hash)
        .bind(&protocols)
        .bind(active)
        .execute(pool)
        .await
        .map_err(|e| db_err("upsert dovecrate app password", &email, &e))?;
        Ok(())
    }

    /// Remove an app password from dovecrate. Idempotent; a missing
    /// table (dovecrate not yet upgraded, nothing ever synced) is Ok.
    pub async fn delete_app_password(&self, id: Uuid) -> Result<()> {
        let Some(pool) = self.pool()? else {
            tracing::warn!("provisioning disabled: skipping app-password delete sync");
            return Ok(());
        };
        let table: Option<(bool,)> =
            sqlx::query_as("SELECT to_regclass('public.app_passwords') IS NOT NULL")
                .fetch_optional(pool)
                .await
                .map_err(|e| db_err("check dovecrate app_passwords table", "", &e))?;
        if table.is_some_and(|(exists,)| exists) {
            sqlx::query("DELETE FROM app_passwords WHERE id = $1")
                .bind(id)
                .execute(pool)
                .await
                .map_err(|e| db_err("delete dovecrate app password", "", &e))?;
        }
        Ok(())
    }

    /// Enable/disable a dovecrate account without touching its password.
    /// Errors with `NotFound` if the account does not exist.
    pub async fn set_active(&self, email: &str, active: bool) -> Result<()> {
        let email = normalize_email(email)?;
        let Some(pool) = self.pool()? else {
            tracing::warn!(email = %email, active, "provisioning disabled: skipping dovecrate set_active");
            return Ok(());
        };
        let done = sqlx::query("UPDATE accounts SET active = $2 WHERE email = $1")
            .bind(&email)
            .bind(active)
            .execute(pool)
            .await
            .map_err(|e| db_err("update dovecrate account active flag", &email, &e))?;
        if done.rows_affected() == 0 {
            return Err(MailoxError::NotFound(format!(
                "dovecrate account {email} does not exist; upsert it first"
            )));
        }
        Ok(())
    }

    /// Update only the quota of an existing dovecrate account.
    /// Errors with `NotFound` if the account does not exist.
    pub async fn set_quota(&self, email: &str, quota_bytes: i64) -> Result<()> {
        let email = normalize_email(email)?;
        let Some(pool) = self.pool()? else {
            tracing::warn!(email = %email, "provisioning disabled: skipping dovecrate set_quota");
            return Ok(());
        };
        let done = sqlx::query("UPDATE accounts SET quota_bytes = $2 WHERE email = $1")
            .bind(&email)
            .bind(quota_bytes.max(0))
            .execute(pool)
            .await
            .map_err(|e| db_err("update dovecrate account quota", &email, &e))?;
        if done.rows_affected() == 0 {
            return Err(MailoxError::NotFound(format!(
                "dovecrate account {email} does not exist; upsert it first"
            )));
        }
        Ok(())
    }

    /// Delete a dovecrate account row. Idempotent: deleting an absent
    /// account is `Ok`. Folder/message data in dovecrate is not purged
    /// here (operator action, matching retain-on-delete expectations).
    pub async fn delete_account(&self, email: &str) -> Result<()> {
        let email = normalize_email(email)?;
        let Some(pool) = self.pool()? else {
            tracing::warn!(email = %email, "provisioning disabled: skipping dovecrate account delete");
            return Ok(());
        };
        sqlx::query("DELETE FROM accounts WHERE email = $1")
            .bind(&email)
            .execute(pool)
            .await
            .map_err(|e| db_err("delete dovecrate account", &email, &e))?;
        Ok(())
    }

    /// Export a DKIM private key to the shared DKIM directory
    /// (`MAILOX_DKIM_DIR/{domain}.{selector}.key`, mode 0600 on Unix) in
    /// standard PKCS#8 PEM, and return the mailox-side path.
    pub fn export_dkim_key(&self, key: &DkimKey) -> Result<PathBuf> {
        export_dkim_key_to(
            &self.cfg.dkim_dir,
            &key.domain,
            &key.selector,
            key.algorithm,
            &key.private_key_pem,
        )
    }

    /// Remove an exported DKIM key file. Returns true if a file was removed.
    pub fn remove_dkim_key(&self, domain: &str, selector: &str) -> Result<bool> {
        let path = self.cfg.dkim_dir.join(dkim_key_filename(domain, selector)?);
        match std::fs::remove_file(&path) {
            Ok(()) => Ok(true),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(false),
            Err(e) => Err(MailoxError::Engine {
                engine: "provisioning".into(),
                message: format!("failed to remove DKIM key {}: {e}", path.display()),
            }),
        }
    }

    /// Export `key` and return the `[dkim]` settings to render into
    /// mxwire.toml, with `key_path` translated to the path mxwire sees
    /// (`MAILOX_MXWIRE_DKIM_DIR`, default `/etc/mxwire/dkim`).
    pub fn prepare_dkim(&self, key: &DkimKey) -> Result<DkimSigningConfig> {
        self.prepare_dual_dkim(key, None)
    }

    /// Export the primary key (and the second key, when given) and
    /// return the `[dkim]` settings for dual signing. The second key
    /// must be the same domain, the other algorithm family, and a
    /// different selector — mxwire rejects anything else at startup,
    /// so fail here instead of rendering a config that breaks it.
    pub fn prepare_dual_dkim(
        &self,
        primary: &DkimKey,
        second: Option<&DkimKey>,
    ) -> Result<DkimSigningConfig> {
        let exported = self.export_dkim_key(primary)?;
        let filename = exported
            .file_name()
            .ok_or_else(|| MailoxError::Internal("exported DKIM key has no filename".into()))?;
        let mut config = DkimSigningConfig {
            domain: validate_domain_name(&primary.domain)?,
            selector: normalize_selector(&primary.selector)?,
            algorithm: mxwire_dkim_algorithm(primary.algorithm).to_string(),
            key_path: self.cfg.mxwire_dkim_dir.join(filename),
            second: None,
        };
        if let Some(second_key) = second {
            if validate_domain_name(&second_key.domain)? != config.domain {
                return Err(MailoxError::Validation(
                    "second DKIM key domain differs from primary".into(),
                ));
            }
            let second_selector = normalize_selector(&second_key.selector)?;
            if second_selector == config.selector {
                return Err(MailoxError::Validation(
                    "second DKIM selector must differ from primary selector".into(),
                ));
            }
            if crate::core::dkim::is_rsa_algorithm(second_key.algorithm)
                == crate::core::dkim::is_rsa_algorithm(primary.algorithm)
            {
                return Err(MailoxError::Validation(
                    "second DKIM key must be the other algorithm family".into(),
                ));
            }
            let exported = self.export_dkim_key(second_key)?;
            let filename = exported
                .file_name()
                .ok_or_else(|| MailoxError::Internal("exported DKIM key has no filename".into()))?;
            config.second = Some(SecondDkimSigningConfig {
                selector: second_selector,
                algorithm: mxwire_dkim_algorithm(second_key.algorithm).to_string(),
                key_path: self.cfg.mxwire_dkim_dir.join(filename),
            });
        }
        Ok(config)
    }

    /// Load the stable SRS secret, generating and persisting it once
    /// (mode 0600) at `<mxwire_config_dir>/srs.secret` when absent, and
    /// return the `[srs]` settings to render for `domain` (the mail
    /// hostname unless `MAILOX_SRS_DOMAIN` overrides it). An operator
    /// secret already present in the template's `[srs]` is adopted
    /// into the secret file so existing SRS addresses keep reversing;
    /// template `previous_secrets` are carried over for rotation. The
    /// secret is never logged.
    pub fn prepare_srs(&self, domain: &str) -> Result<SrsSigningConfig> {
        let domain = validate_domain_name(domain)?;
        let secret_path = self.cfg.mxwire_config_dir.join("srs.secret");
        let template = std::fs::read_to_string(&self.cfg.mxwire_template_path).unwrap_or_default();
        let template_srs = template
            .parse::<toml::Value>()
            .ok()
            .and_then(|v| v.get("srs").cloned());
        let previous_secrets: Vec<String> = template_srs
            .as_ref()
            .and_then(|s| s.get("previous_secrets"))
            .and_then(toml::Value::as_array)
            .map(|items| {
                items
                    .iter()
                    .filter_map(|v| v.as_str().map(str::to_string))
                    .filter(|v| !v.trim().is_empty())
                    .collect()
            })
            .unwrap_or_default();
        let existing = std::fs::read_to_string(&secret_path)
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| s.len() >= 16);
        let secret = if let Some(secret) = existing {
            secret
        } else {
            let adopted = template_srs
                .as_ref()
                .and_then(|s| s.get("secret"))
                .and_then(toml::Value::as_str)
                .map(str::trim)
                .filter(|s| s.len() >= 16)
                .map(str::to_string);
            let secret = adopted.unwrap_or_else(generate_srs_secret);
            atomic_write(&secret_path, format!("{secret}\n").as_bytes(), 0o600)?;
            tracing::info!(
                path = %secret_path.display(),
                "persisted stable SRS secret (value not logged)"
            );
            secret
        };
        Ok(SrsSigningConfig {
            domain,
            secret,
            previous_secrets,
        })
    }

    /// Real per-mailbox usage from dovecrate's own database: the same
    /// `SUM(messages.size_bytes)` dovecrate's `get_quota` reports, so
    /// the panel `used_bytes` can never drift from IMAP GETQUOTA / JMAP
    /// Quota/get. Returns `(email, used_bytes)` for every dovecrate
    /// account (0 for empty mailboxes). Disabled mode returns empty.
    pub async fn fetch_mailbox_usage(&self) -> Result<Vec<(String, i64)>> {
        let Some(pool) = self.pool()? else {
            return Ok(Vec::new());
        };
        let rows: Vec<(String, i64)> = sqlx::query_as(
            "SELECT LOWER(a.email), COALESCE(SUM(m.size_bytes), 0)::BIGINT \
             FROM accounts a \
             LEFT JOIN messages m ON m.account_id = a.id \
             GROUP BY a.id, a.email",
        )
        .fetch_all(pool)
        .await
        .map_err(|e| db_err("fetch dovecrate mailbox usage", "", &e))?;
        Ok(rows
            .into_iter()
            .map(|(email, used)| (email, used.max(0)))
            .collect())
    }

    /// Regenerate `mxwire.toml` from the template
    /// (`MAILOX_MXWIRE_TEMPLATE_PATH`) plus `state`, write it in place
    /// (same inode — see module docs) to `MAILOX_MXWIRE_CONFIG_PATH`
    /// if changed, and touch the
    /// restart-request file (`MAILOX_ENGINE_RESTART_FILE`) so the host
    /// watcher restarts mxwire/dovecrate. Unchanged renders write nothing
    /// and request no restart. In disabled mode this is a warned no-op.
    pub fn sync_mxwire(&self, state: &MxwireRoutingState) -> Result<MxwireSyncOutcome> {
        let config_path = self.cfg.mxwire_config_path.clone();
        if self.disabled {
            tracing::warn!("provisioning disabled: skipping mxwire config regeneration");
            return Ok(MxwireSyncOutcome {
                config_path,
                changed: false,
                restart_requested: false,
            });
        }
        let template = std::fs::read_to_string(&self.cfg.mxwire_template_path).map_err(|e| {
            MailoxError::Config(format!(
                "cannot read mxwire config template {}: {e} \
                 (deploy/install.sh copies the generated mxwire.toml to mxwire.toml.template)",
                self.cfg.mxwire_template_path.display()
            ))
        })?;
        let rendered = render_mxwire_config(&template, state)?;
        let existing = std::fs::read_to_string(&config_path).unwrap_or_default();
        if existing == rendered {
            return Ok(MxwireSyncOutcome {
                config_path,
                changed: false,
                restart_requested: false,
            });
        }
        write_in_place(&config_path, rendered.as_bytes(), 0o600)?;
        self.request_engine_restart()?;
        tracing::info!(
            config = %config_path.display(),
            domains = state.domains.len(),
            mailboxes = state.mailboxes.len(),
            aliases = state.aliases.len(),
            "regenerated mxwire.toml and requested engine restart"
        );
        Ok(MxwireSyncOutcome {
            config_path,
            changed: true,
            restart_requested: true,
        })
    }

    /// Touch the restart-request file watched by the host systemd path
    /// unit (`mailox-engine-restart.path`), which restarts mxwire and
    /// dovecrate via docker compose. Written in place (not renamed) so
    /// the path unit reliably observes the change.
    pub fn request_engine_restart(&self) -> Result<()> {
        if self.disabled {
            tracing::warn!("provisioning disabled: skipping engine restart request");
            return Ok(());
        }
        let path = &self.cfg.engine_restart_file;
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|e| engine_err("create restart file dir", &e))?;
        }
        let stamp = format!("{}\n", chrono::Utc::now().to_rfc3339());
        std::fs::write(path, stamp).map_err(|e| MailoxError::Engine {
            engine: "provisioning".into(),
            message: format!(
                "failed to write restart-request file {}: {e}",
                path.display()
            ),
        })
    }
}

/// Reject anything that is not an Argon2 PHC string, so plaintext can
/// never be synced into dovecrate by a caller mistake.
fn validate_phc(password_hash: &str) -> Result<()> {
    if password_hash.starts_with("$argon2") {
        Ok(())
    } else {
        Err(MailoxError::Validation(
            "dovecrate account sync requires an Argon2 PHC password hash ($argon2...); \
             plaintext passwords are never synced"
                .into(),
        ))
    }
}

fn normalize_email(email: &str) -> Result<String> {
    let email = email.trim().to_ascii_lowercase();
    let valid = email.len() > 3
        && email.matches('@').count() == 1
        && !email.starts_with('@')
        && !email.ends_with('@')
        && !email.chars().any(|c| c.is_whitespace() || c.is_control());
    if !valid {
        return Err(MailoxError::Validation(format!(
            "invalid email address: '{email}'"
        )));
    }
    Ok(email)
}

fn normalize_selector(selector: &str) -> Result<String> {
    let selector = selector.trim().to_ascii_lowercase();
    if selector.is_empty()
        || !selector
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-' || b == b'_')
    {
        return Err(MailoxError::Validation(format!(
            "invalid DKIM selector: '{selector}'"
        )));
    }
    Ok(selector)
}

fn db_err(action: &str, email: &str, e: &sqlx::Error) -> MailoxError {
    MailoxError::Engine {
        engine: "dovecrate".into(),
        message: format!("failed to {action} for {email}: {e}"),
    }
}

fn engine_err(action: &str, e: &std::io::Error) -> MailoxError {
    MailoxError::Engine {
        engine: "provisioning".into(),
        message: format!("failed to {action}: {e}"),
    }
}

/// mxwire `[dkim] algorithm` value for a mailox DKIM algorithm
/// (example config: `"ed25519"` or `"rsa"`).
pub fn mxwire_dkim_algorithm(algorithm: DkimAlgorithm) -> &'static str {
    match algorithm {
        DkimAlgorithm::Ed25519 => "ed25519",
        DkimAlgorithm::Rsa2048 | DkimAlgorithm::Rsa4096 => "rsa",
    }
}

fn dkim_key_filename(domain: &str, selector: &str) -> Result<String> {
    Ok(format!(
        "{}.{}.key",
        validate_domain_name(domain)?,
        normalize_selector(selector)?
    ))
}

/// Convert a stored mailox DKIM private key to the bytes exported for
/// mxwire: standard PKCS#8 PEM for both algorithms.
///
/// - Ed25519 legacy wrapper (`BEGIN MAILOX ED25519 PRIVATE KEY`, base64
///   raw 32-byte seed) is re-encoded as PKCS#8 (`BEGIN PRIVATE KEY`).
///   A bare base64 seed is accepted too.
/// - Already-standard PKCS#8 PEM passes through (Ed25519 and RSA).
/// - RSA `BEGIN RSA PRIVATE KEY` (PKCS#1) passes through unchanged.
///
/// Whether mxwire accepts PKCS#8 PEM is unverified; it is the standard
/// format a Rust signer (ring/ed25519-dalek/rsa crates) would load.
pub fn convert_dkim_private_key(
    private_key_pem: &str,
    algorithm: DkimAlgorithm,
) -> Result<Vec<u8>> {
    let trimmed = private_key_pem.trim();
    match algorithm {
        DkimAlgorithm::Ed25519 => {
            if trimmed.contains("BEGIN PRIVATE KEY") {
                let b64: String = trimmed
                    .lines()
                    .filter(|l| !l.starts_with("-----"))
                    .collect::<Vec<_>>()
                    .join("");
                let der = B64.decode(&b64).map_err(|e| {
                    MailoxError::Validation(format!(
                        "stored Ed25519 DKIM key is not valid base64: {e}"
                    ))
                })?;
                if der.len() < 32 {
                    return Err(MailoxError::Validation(
                        "stored Ed25519 DKIM PKCS#8 key too short".into(),
                    ));
                }
                let seed = &der[der.len() - 32..];
                return Ok(format!("{}\n", B64.encode(seed)).into_bytes());
            }
            let b64: String = trimmed
                .lines()
                .filter(|l| !l.starts_with("-----"))
                .collect::<Vec<_>>()
                .join("")
                .chars()
                .filter(|c| !c.is_whitespace())
                .collect();
            let seed = B64.decode(&b64).map_err(|e| {
                MailoxError::Validation(format!("stored Ed25519 DKIM key is not valid base64: {e}"))
            })?;
            if seed.len() != 32 {
                return Err(MailoxError::Validation(format!(
                    "stored Ed25519 DKIM seed must be 32 bytes, got {}",
                    seed.len()
                )));
            }
            // mxwire expects the raw Ed25519 secret as base64 text
            // (verified live 2026-12-25: PEM input crash-loops mxwire
            // with "invalid base64 secret").
            Ok(format!("{}\n", B64.encode(&seed)).into_bytes())
        }
        DkimAlgorithm::Rsa2048 | DkimAlgorithm::Rsa4096 => {
            if trimmed.contains("BEGIN PRIVATE KEY") || trimmed.contains("BEGIN RSA PRIVATE KEY") {
                Ok(format!("{trimmed}\n").into_bytes())
            } else {
                Err(MailoxError::Validation(
                    "stored RSA DKIM key is not a PEM private key".into(),
                ))
            }
        }
    }
}

/// Free-function form of [`Provisioner::export_dkim_key`] for callers that
/// manage their own directory. Writes atomically, mode 0600 on Unix.
pub fn export_dkim_key_to(
    dir: &Path,
    domain: &str,
    selector: &str,
    algorithm: DkimAlgorithm,
    private_key_pem: &str,
) -> Result<PathBuf> {
    let bytes = convert_dkim_private_key(private_key_pem, algorithm)?;
    let path = dir.join(dkim_key_filename(domain, selector)?);
    atomic_write(&path, &bytes, 0o600)?;
    Ok(path)
}

/// Write `bytes` to `path` atomically (temp file in the same directory,
/// fsync, rename), creating parent directories. `mode` is applied on Unix.
pub fn atomic_write(path: &Path, bytes: &[u8], mode: u32) -> Result<()> {
    use std::io::Write;
    let parent = path.parent().ok_or_else(|| {
        MailoxError::Validation(format!("path {} has no parent directory", path.display()))
    })?;
    std::fs::create_dir_all(parent).map_err(|e| engine_err("create parent directory", &e))?;
    let filename = path
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| MailoxError::Validation(format!("invalid path {}", path.display())))?;
    let tmp = parent.join(format!(".{filename}.tmp.{}", std::process::id()));
    let write_tmp = || -> std::io::Result<()> {
        let mut file = std::fs::File::create(&tmp)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            file.set_permissions(std::fs::Permissions::from_mode(mode))?;
        }
        #[cfg(not(unix))]
        let _ = mode;
        file.write_all(bytes)?;
        file.sync_all()
    };
    if let Err(e) = write_tmp() {
        let _ = std::fs::remove_file(&tmp);
        return Err(engine_err(&format!("write {}", tmp.display()), &e));
    }
    std::fs::rename(&tmp, path).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        engine_err(
            &format!("rename {} to {}", tmp.display(), path.display()),
            &e,
        )
    })?;
    #[cfg(unix)]
    if let Ok(dir) = std::fs::File::open(parent) {
        let _ = dir.sync_all();
    }
    Ok(())
}

/// Write `bytes` to `path` **in place**, preserving the existing file's
/// inode, creating parent directories. `mode` is applied on Unix.
///
/// This must be used for `mxwire.toml`: docker compose bind-mounts that
/// single file into the mxwire container, and a bind mount is pinned to
/// the inode that existed when the container started. An atomic
/// temp-file + rename (see [`atomic_write`]) replaces the host file with
/// a new inode that the container never sees, so mxwire's SIGHUP reload
/// kept re-reading the stale routing table and new mailboxes/aliases
/// bounced `550 5.1.1 User unknown in virtual mailbox table` until
/// mxwire restarted and re-created the mount. Truncating and rewriting
/// the same inode is visible through the mount immediately. The reload
/// signal is only requested after this write completes (and the host
/// watcher debounces), so mxwire never reloads a half-written file in
/// normal operation. A not-yet-existing file is created atomically —
/// there is no mount to preserve yet.
pub fn write_in_place(path: &Path, bytes: &[u8], mode: u32) -> Result<()> {
    use std::io::{Seek, SeekFrom, Write};
    if !path.exists() {
        return atomic_write(path, bytes, mode);
    }
    let write = || -> std::io::Result<()> {
        let mut file = std::fs::OpenOptions::new().write(true).open(path)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            file.set_permissions(std::fs::Permissions::from_mode(mode))?;
        }
        #[cfg(not(unix))]
        let _ = mode;
        file.seek(SeekFrom::Start(0))?;
        file.write_all(bytes)?;
        // Drop any tail of a longer previous render.
        file.set_len(bytes.len() as u64)?;
        file.sync_all()
    };
    write().map_err(|e| engine_err(&format!("write {} in place", path.display()), &e))
}

fn toml_string(value: &str) -> String {
    toml::Value::String(value.to_string()).to_string()
}

fn toml_string_array(values: &[String]) -> String {
    let items: Vec<String> = values.iter().map(|v| toml_string(v)).collect();
    format!("[{}]", items.join(", "))
}

fn sorted_dedup(values: &[String]) -> Vec<String> {
    let mut out: Vec<String> = values
        .iter()
        .map(|v| v.trim().to_ascii_lowercase())
        .filter(|v| !v.is_empty())
        .collect();
    out.sort();
    out.dedup();
    out
}

fn sorted_map(entries: &[(String, Vec<String>)]) -> BTreeMap<String, Vec<String>> {
    let mut map: BTreeMap<String, Vec<String>> = BTreeMap::new();
    for (key, gotos) in entries {
        let key = key.trim().to_ascii_lowercase();
        if key.is_empty() {
            continue;
        }
        map.entry(key).or_default().extend(gotos.iter().cloned());
    }
    for gotos in map.values_mut() {
        *gotos = sorted_dedup(gotos);
    }
    map.retain(|_, gotos| !gotos.is_empty());
    map
}

/// Render a complete `mxwire.toml` from `template` plus routing state.
///
/// Managed sections — `[routing]` (incl. `[routing.aliases]` /
/// `[routing.catch_alls]`), `[dkim]`, and the `local_domains` key of
/// `[lmtp]` — are replaced from `state`; every other template line is
/// preserved verbatim (listeners, TLS, queue, auth, …). If the template
/// has no `[lmtp]` section one is appended with only `local_domains`.
/// `allow_authenticated_relay` is carried over from the template's old
/// `[routing]` when present, defaulting to `true`. The result is parsed
/// as TOML before returning, so a malformed template fails here instead
/// of at mxwire startup. Pure function: no I/O.
pub fn render_mxwire_config(template: &str, state: &MxwireRoutingState) -> Result<String> {
    let domains = sorted_dedup(&state.domains);
    let mailboxes = sorted_dedup(&state.mailboxes);
    let aliases = sorted_map(&state.aliases);
    let catch_alls = sorted_map(&state.catch_alls);

    let allow_authenticated_relay = template
        .parse::<toml::Value>()
        .ok()
        .and_then(|v| {
            v.get("routing")
                .and_then(|r| r.get("allow_authenticated_relay"))
                .and_then(toml::Value::as_bool)
        })
        .unwrap_or(true);

    let local_domains_line = format!("local_domains = {}", toml_string_array(&domains));

    let mut out: Vec<String> = Vec::new();
    let mut section = String::new();
    let mut saw_lmtp = false;
    let mut wrote_local_domains = false;
    let mut skipping_multiline_value = false;

    for line in template.lines() {
        let trimmed = line.trim();
        if skipping_multiline_value {
            if trimmed.contains(']') {
                skipping_multiline_value = false;
            }
            continue;
        }
        if let Some(header) = section_header(trimmed) {
            section = header;
            if section == "lmtp" {
                saw_lmtp = true;
                out.push(line.to_string());
                out.push(local_domains_line.clone());
                wrote_local_domains = true;
                continue;
            }
            if is_managed_section(&section) {
                continue;
            }
            out.push(line.to_string());
            continue;
        }
        if is_managed_section(&section) {
            continue;
        }
        if section == "lmtp" && is_key_line(trimmed, "local_domains") {
            // Replaced by the line inserted after the [lmtp] header.
            let value = trimmed.split_once('=').map_or("", |(_, v)| v);
            if value.contains('[') && !value.contains(']') {
                skipping_multiline_value = true;
            }
            continue;
        }
        out.push(line.to_string());
    }

    while out.last().is_some_and(|l| l.trim().is_empty()) {
        out.pop();
    }
    let mut rendered = out.join("\n");
    if !rendered.is_empty() {
        rendered.push_str("\n\n");
    }
    rendered.push_str("# --- Managed by mailox provisioning; do not edit by hand. ---\n");
    if !saw_lmtp || !wrote_local_domains {
        rendered.push_str("[lmtp]\n");
        rendered.push_str(&local_domains_line);
        rendered.push_str("\n\n");
    }
    rendered.push_str("[routing]\n");
    rendered.push_str(&format!(
        "virtual_domains = {}\n",
        toml_string_array(&domains)
    ));
    rendered.push_str(&format!("mailboxes = {}\n", toml_string_array(&mailboxes)));
    rendered.push_str(&format!(
        "allow_authenticated_relay = {allow_authenticated_relay}\n"
    ));
    if !aliases.is_empty() {
        rendered.push_str("\n[routing.aliases]\n");
        for (address, gotos) in &aliases {
            rendered.push_str(&format!(
                "{} = {}\n",
                toml_string(address),
                toml_string_array(gotos)
            ));
        }
    }
    if !catch_alls.is_empty() {
        rendered.push_str("\n[routing.catch_alls]\n");
        for (domain, gotos) in &catch_alls {
            rendered.push_str(&format!(
                "{} = {}\n",
                toml_string(domain),
                toml_string_array(gotos)
            ));
        }
    }
    if let Some(dkim) = &state.dkim {
        rendered.push_str("\n[dkim]\n");
        rendered.push_str(&format!("domain = {}\n", toml_string(&dkim.domain)));
        rendered.push_str(&format!("selector = {}\n", toml_string(&dkim.selector)));
        rendered.push_str(&format!("algorithm = {}\n", toml_string(&dkim.algorithm)));
        rendered.push_str(&format!(
            "key_path = {}\n",
            toml_string(&dkim.key_path.to_string_lossy())
        ));
        if let Some(second) = &dkim.second {
            rendered.push_str(&format!(
                "second_selector = {}\n",
                toml_string(&second.selector)
            ));
            rendered.push_str(&format!(
                "second_algorithm = {}\n",
                toml_string(&second.algorithm)
            ));
            rendered.push_str(&format!(
                "second_key_path = {}\n",
                toml_string(&second.key_path.to_string_lossy())
            ));
        }
    }

    if let Some(srs) = &state.srs {
        rendered.push_str("\n[srs]\n");
        rendered.push_str("enabled = true\n");
        rendered.push_str(&format!("domain = {}\n", toml_string(&srs.domain)));
        rendered.push_str(&format!("secret = {}\n", toml_string(&srs.secret)));
        if !srs.previous_secrets.is_empty() {
            rendered.push_str(&format!(
                "previous_secrets = {}\n",
                toml_string_array(&srs.previous_secrets)
            ));
        }
        rendered.push_str("max_age_days = 21\n");
    }

    rendered.parse::<toml::Value>().map_err(|e| {
        MailoxError::Config(format!(
            "rendered mxwire.toml is not valid TOML (check the template): {e}"
        ))
    })?;
    Ok(rendered)
}

/// Convenience form of [`render_mxwire_config`] taking the routing pieces
/// separately.
pub fn render_mxwire_routing(
    template: &str,
    domains: &[String],
    mailboxes: &[String],
    aliases: &[(String, Vec<String>)],
    catch_alls: &[(String, Vec<String>)],
    dkim: Option<&DkimSigningConfig>,
) -> Result<String> {
    render_mxwire_config(
        template,
        &MxwireRoutingState {
            domains: domains.to_vec(),
            mailboxes: mailboxes.to_vec(),
            aliases: aliases.to_vec(),
            catch_alls: catch_alls.to_vec(),
            dkim: dkim.cloned(),
            srs: None,
        },
    )
}

/// Normalized section name for an uncommented `[section]` / `[[section]]`
/// header line, or `None` for non-header lines.
fn section_header(trimmed: &str) -> Option<String> {
    let inner = trimmed
        .strip_prefix("[[")
        .and_then(|s| s.strip_suffix("]]"))
        .or_else(|| trimmed.strip_prefix('[').and_then(|s| s.strip_suffix(']')))?;
    // Reject array values etc.: a header is a bare/quoted dotted key.
    let inner = inner.trim();
    if inner.is_empty()
        || !inner
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.' | '"' | '\'' | ' '))
    {
        return None;
    }
    Some(
        inner
            .split('.')
            .map(|part| part.trim().trim_matches(['"', '\'']).to_ascii_lowercase())
            .collect::<Vec<_>>()
            .join("."),
    )
}

fn is_managed_section(section: &str) -> bool {
    section == "routing" || section.starts_with("routing.") || section == "dkim" || section == "srs"
}

/// 32 random bytes, hex-encoded, from the OS CSPRNG.
fn generate_srs_secret() -> String {
    use rand::RngCore;
    let mut bytes = [0u8; 32];
    rand::rngs::OsRng.fill_bytes(&mut bytes);
    bytes.iter().fold(String::with_capacity(64), |mut acc, b| {
        use std::fmt::Write as _;
        let _ = write!(acc, "{b:02x}");
        acc
    })
}

fn is_key_line(trimmed: &str, key: &str) -> bool {
    trimmed
        .split_once('=')
        .is_some_and(|(k, _)| k.trim().trim_matches(['"', '\'']) == key)
}

#[cfg(test)]
mod tests {
    use super::*;

    const TEMPLATE: &str = r#"[server]
hostname = "mail.example.com"

[[listeners]]
bind = "0.0.0.0:25"
mode = "start_tls"

[queue]
data_dir = "/var/lib/mxwire/queue"

# Optional routing (commented example stays verbatim):
# [routing]
# virtual_domains = ["old.example"]

[lmtp]
target_addr = "dovecrate:2424"
local_domains = [
  "stale.example",
]

[auth]
database_url = "postgres://mailox:secret@postgres:5432/mailox"

[routing]
virtual_domains = ["stale.example"]
mailboxes = ["gone@stale.example"]
allow_authenticated_relay = false

[routing.aliases]
"old@stale.example" = ["gone@stale.example"]

[dkim]
domain = "stale.example"
selector = "old"
algorithm = "rsa"
key_path = "/etc/mxwire/dkim/old.key"

[observability]
bind = "0.0.0.0:8081"
"#;

    fn sample_state() -> MxwireRoutingState {
        MxwireRoutingState {
            domains: vec![
                "Example.com".into(),
                "example.com".into(),
                "tufily.com".into(),
            ],
            mailboxes: vec!["bob@example.com".into(), "alice@example.com".into()],
            aliases: vec![(
                "team@example.com".into(),
                vec!["bob@example.com".into(), "alice@example.com".into()],
            )],
            catch_alls: vec![("tufily.com".into(), vec!["alice@example.com".into()])],
            dkim: Some(DkimSigningConfig {
                domain: "example.com".into(),
                selector: "mailox".into(),
                algorithm: "ed25519".into(),
                key_path: PathBuf::from("/etc/mxwire/dkim/example.com.mailox.key"),
                second: Some(SecondDkimSigningConfig {
                    selector: "mailox-rsa".into(),
                    algorithm: "rsa".into(),
                    key_path: PathBuf::from("/etc/mxwire/dkim/example.com.mailox-rsa.key"),
                }),
            }),
            srs: Some(SrsSigningConfig {
                domain: "mail.example.com".into(),
                secret: "stable-test-secret-0123456789".into(),
                previous_secrets: vec!["old-secret".into()],
            }),
        }
    }

    #[test]
    fn render_replaces_managed_sections_and_preserves_template() {
        let rendered = render_mxwire_config(TEMPLATE, &sample_state()).expect("render");
        let parsed: toml::Value = rendered.parse().expect("valid toml");

        // Preserved verbatim.
        assert_eq!(
            parsed["server"]["hostname"].as_str(),
            Some("mail.example.com")
        );
        assert_eq!(parsed["listeners"][0]["bind"].as_str(), Some("0.0.0.0:25"));
        assert_eq!(
            parsed["queue"]["data_dir"].as_str(),
            Some("/var/lib/mxwire/queue")
        );
        assert_eq!(
            parsed["auth"]["database_url"].as_str(),
            Some("postgres://mailox:secret@postgres:5432/mailox")
        );
        assert_eq!(
            parsed["observability"]["bind"].as_str(),
            Some("0.0.0.0:8081")
        );
        assert!(rendered.contains("# [routing]"), "commented example kept");

        // Managed sections replaced, sorted + deduped.
        assert_eq!(
            parsed["lmtp"]["target_addr"].as_str(),
            Some("dovecrate:2424")
        );
        let local: Vec<&str> = parsed["lmtp"]["local_domains"]
            .as_array()
            .expect("local_domains")
            .iter()
            .filter_map(|v| v.as_str())
            .collect();
        assert_eq!(local, ["example.com", "tufily.com"]);
        let virtual_domains: Vec<&str> = parsed["routing"]["virtual_domains"]
            .as_array()
            .expect("virtual_domains")
            .iter()
            .filter_map(|v| v.as_str())
            .collect();
        assert_eq!(virtual_domains, ["example.com", "tufily.com"]);
        let mailboxes: Vec<&str> = parsed["routing"]["mailboxes"]
            .as_array()
            .expect("mailboxes")
            .iter()
            .filter_map(|v| v.as_str())
            .collect();
        assert_eq!(mailboxes, ["alice@example.com", "bob@example.com"]);
        // Carried over from the template's old [routing].
        assert_eq!(
            parsed["routing"]["allow_authenticated_relay"].as_bool(),
            Some(false)
        );
        assert_eq!(
            parsed["routing"]["aliases"]["team@example.com"][0].as_str(),
            Some("alice@example.com")
        );
        assert_eq!(
            parsed["routing"]["catch_alls"]["tufily.com"][0].as_str(),
            Some("alice@example.com")
        );
        assert_eq!(parsed["dkim"]["domain"].as_str(), Some("example.com"));
        assert_eq!(parsed["dkim"]["selector"].as_str(), Some("mailox"));
        assert_eq!(parsed["dkim"]["algorithm"].as_str(), Some("ed25519"));
        assert_eq!(
            parsed["dkim"]["key_path"].as_str(),
            Some("/etc/mxwire/dkim/example.com.mailox.key")
        );
        assert_eq!(
            parsed["dkim"]["second_selector"].as_str(),
            Some("mailox-rsa")
        );
        assert_eq!(parsed["dkim"]["second_algorithm"].as_str(), Some("rsa"));
        assert_eq!(
            parsed["dkim"]["second_key_path"].as_str(),
            Some("/etc/mxwire/dkim/example.com.mailox-rsa.key")
        );
        // [srs] rendered from state (template had none).
        assert_eq!(parsed["srs"]["enabled"].as_bool(), Some(true));
        assert_eq!(parsed["srs"]["domain"].as_str(), Some("mail.example.com"));
        assert_eq!(
            parsed["srs"]["secret"].as_str(),
            Some("stable-test-secret-0123456789")
        );
        assert_eq!(
            parsed["srs"]["previous_secrets"][0].as_str(),
            Some("old-secret")
        );
        assert!(
            !rendered.contains("stale.example\""),
            "stale values gone: {rendered}"
        );
        assert!(!rendered.contains("gone@stale.example"));
    }

    #[test]
    fn render_without_lmtp_or_dkim_and_empty_state() {
        let rendered = render_mxwire_routing(
            "[server]\nhostname = \"mail.example.com\"\n",
            &[],
            &[],
            &[],
            &[],
            None,
        )
        .expect("render");
        let parsed: toml::Value = rendered.parse().expect("valid toml");
        assert_eq!(
            parsed["lmtp"]["local_domains"].as_array().map(Vec::len),
            Some(0)
        );
        assert_eq!(
            parsed["routing"]["virtual_domains"]
                .as_array()
                .map(Vec::len),
            Some(0)
        );
        assert_eq!(
            parsed["routing"]["mailboxes"].as_array().map(Vec::len),
            Some(0)
        );
        assert_eq!(
            parsed["routing"]["allow_authenticated_relay"].as_bool(),
            Some(true)
        );
        assert!(parsed.get("dkim").is_none());
        assert!(parsed["routing"].get("aliases").is_none());
    }

    #[test]
    fn render_escapes_hostile_values() {
        let state = MxwireRoutingState {
            domains: vec!["example.com".into()],
            mailboxes: vec![],
            aliases: vec![(
                "team@example.com".into(),
                vec!["evil\"\n[dkim]\ndomain=\"x".into()],
            )],
            catch_alls: vec![],
            dkim: None,
            srs: None,
        };
        let rendered =
            render_mxwire_config("[server]\nhostname = \"h\"\n", &state).expect("render");
        let parsed: toml::Value = rendered.parse().expect("still valid toml");
        assert!(
            parsed.get("dkim").is_none(),
            "injection must not create [dkim]"
        );
    }

    #[test]
    fn ed25519_legacy_wrapper_converts_to_base64_seed() {
        // mxwire expects the raw Ed25519 secret as base64 text (verified
        // live: PEM input crash-loops mxwire with "invalid base64 secret").
        let seed = [7u8; 32];
        let legacy = format!(
            "-----BEGIN MAILOX ED25519 PRIVATE KEY-----\n{}\n-----END MAILOX ED25519 PRIVATE KEY-----",
            B64.encode(seed)
        );
        let out = convert_dkim_private_key(&legacy, DkimAlgorithm::Ed25519).expect("convert");
        assert_eq!(
            String::from_utf8(out).expect("utf8"),
            format!("{}\n", B64.encode(seed))
        );
    }

    #[test]
    fn rsa_pem_passes_through_and_garbage_is_rejected() {
        let rsa = "-----BEGIN PRIVATE KEY-----\nZm9v\n-----END PRIVATE KEY-----";
        let out = convert_dkim_private_key(rsa, DkimAlgorithm::Rsa2048).expect("rsa");
        assert_eq!(String::from_utf8(out).expect("utf8"), format!("{rsa}\n"));
        assert!(convert_dkim_private_key("not a key", DkimAlgorithm::Rsa4096).is_err());
        assert!(convert_dkim_private_key("aGVsbG8=", DkimAlgorithm::Ed25519).is_err());
    }

    #[test]
    fn export_dkim_key_writes_0600_file() {
        let tmp = tempfile::tempdir().expect("tempdir");
        let legacy = format!(
            "-----BEGIN MAILOX ED25519 PRIVATE KEY-----\n{}\n-----END MAILOX ED25519 PRIVATE KEY-----",
            B64.encode([9u8; 32])
        );
        let path = export_dkim_key_to(
            tmp.path(),
            "Example.com",
            "mailox",
            DkimAlgorithm::Ed25519,
            &legacy,
        )
        .expect("export");
        assert_eq!(
            path.file_name().and_then(|n| n.to_str()),
            Some("example.com.mailox.key")
        );
        let body = std::fs::read_to_string(&path).expect("read key");
        assert_eq!(body.trim(), B64.encode([9u8; 32]));
        assert!(!body.contains("MAILOX ED25519"));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(&path).expect("meta").permissions().mode() & 0o777;
            assert_eq!(mode, 0o600);
        }
        // Path traversal via selector/domain is rejected.
        assert!(export_dkim_key_to(
            tmp.path(),
            "example.com",
            "../evil",
            DkimAlgorithm::Ed25519,
            &legacy
        )
        .is_err());
    }

    async fn disabled_plaintext_check() -> String {
        Provisioner::disabled()
            .upsert_account(
                "alice@example.com",
                "hunter2-hunter2",
                1024,
                true,
                AccountAccess::default(),
            )
            .await
            .expect_err("plaintext rejected")
            .to_string()
    }

    #[tokio::test]
    async fn unconfigured_provisioner_errors_clearly_and_disabled_is_noop() {
        let unconfigured = Provisioner::from_config(&EnginesConfig::default());
        assert!(!unconfigured.is_configured());
        assert!(!unconfigured.is_disabled());
        let err = unconfigured
            .upsert_account(
                "alice@example.com",
                "$argon2id$v=19$m=19456,t=2,p=1$c2FsdA$aGFzaA",
                1024,
                true,
                AccountAccess::default(),
            )
            .await
            .expect_err("must not silently succeed");
        assert!(
            err.to_string().contains("MAILOX_DOVECRATE_DATABASE_URL"),
            "{err}"
        );
        // Plaintext must never be synced, even when unconfigured/disabled.
        let err = disabled_plaintext_check().await;
        assert!(err.contains("Argon2 PHC"), "{err}");
        assert!(unconfigured
            .delete_account("alice@example.com")
            .await
            .is_err());
        assert!(unconfigured
            .set_active("alice@example.com", false)
            .await
            .is_err());

        let disabled = Provisioner::disabled();
        assert!(disabled.is_disabled());
        assert!(!disabled.is_configured());
        disabled
            .upsert_account(
                "alice@example.com",
                "$argon2id$v=19$m=19456,t=2,p=1$c2FsdA$aGFzaA",
                1024,
                true,
                AccountAccess::default(),
            )
            .await
            .expect("disabled noop");
        disabled
            .delete_account("alice@example.com")
            .await
            .expect("noop");
        let outcome = disabled
            .sync_mxwire(&MxwireRoutingState::default())
            .expect("disabled sync noop");
        assert!(!outcome.changed && !outcome.restart_requested);
    }

    #[test]
    fn sync_mxwire_writes_in_place_and_touches_restart_file_once() {
        let tmp = tempfile::tempdir().expect("tempdir");
        let template_path = tmp.path().join("mxwire.toml.template");
        let config_path = tmp.path().join("mxwire.toml");
        let restart_path = tmp.path().join(".restart-engines");
        std::fs::write(&template_path, TEMPLATE).expect("template");

        let cfg = EnginesConfig {
            mxwire_template_path: template_path,
            mxwire_config_path: config_path.clone(),
            engine_restart_file: restart_path.clone(),
            dkim_dir: tmp.path().join("dkim"),
            ..EnginesConfig::default()
        };
        let provisioner = Provisioner::from_config(&cfg);

        let outcome = provisioner.sync_mxwire(&sample_state()).expect("sync");
        assert!(outcome.changed && outcome.restart_requested);
        let written = std::fs::read_to_string(&config_path).expect("config written");
        assert!(written.contains("alice@example.com"));
        assert!(restart_path.is_file());

        // Regression (bind-mount inode pinning): a changed render must
        // rewrite the SAME inode, or the mxwire container's single-file
        // bind mount keeps serving the old routing table on SIGHUP and
        // new mailboxes/aliases bounce 550 until mxwire restarts.
        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            let inode_before = std::fs::metadata(&config_path).expect("meta").ino();
            let mut grown = sample_state();
            grown.mailboxes.push("dave@example.com".to_string());
            let outcome = provisioner.sync_mxwire(&grown).expect("sync grown");
            assert!(outcome.changed && outcome.restart_requested);
            assert_eq!(
                std::fs::metadata(&config_path).expect("meta").ino(),
                inode_before,
                "mxwire.toml inode must be preserved across provisioning syncs"
            );
            assert!(std::fs::read_to_string(&config_path)
                .expect("config")
                .contains("dave@example.com"));
            // Restore the sample state for the no-op check below (also
            // exercises shrinking the file in place).
            let outcome = provisioner.sync_mxwire(&sample_state()).expect("sync back");
            assert!(outcome.changed);
            assert_eq!(
                std::fs::metadata(&config_path).expect("meta").ino(),
                inode_before
            );
            assert!(!std::fs::read_to_string(&config_path)
                .expect("config")
                .contains("dave@example.com"));
        }

        // Identical state: no rewrite, no new restart request.
        let stamp_before_noop = std::fs::read_to_string(&restart_path).expect("stamp");
        let outcome = provisioner
            .sync_mxwire(&sample_state())
            .expect("sync again");
        assert!(!outcome.changed && !outcome.restart_requested);
        assert_eq!(
            std::fs::read_to_string(&restart_path).expect("stamp"),
            stamp_before_noop
        );
    }

    #[test]
    fn prepare_srs_generates_once_and_persists_stable_secret() {
        let tmp = tempfile::tempdir().expect("tempdir");
        let cfg = EnginesConfig {
            mxwire_config_dir: tmp.path().to_path_buf(),
            mxwire_template_path: tmp.path().join("mxwire.toml.template"),
            ..EnginesConfig::default()
        };
        std::fs::write(
            &cfg.mxwire_template_path,
            "[server]\nhostname = \"mail.example.com\"\n",
        )
        .expect("template");
        let provisioner = Provisioner::from_config(&cfg);
        let first = provisioner.prepare_srs("mail.example.com").expect("first");
        assert!(first.secret.len() >= 32);
        let second = provisioner.prepare_srs("mail.example.com").expect("second");
        assert_eq!(first.secret, second.secret, "secret must be stable");
        let on_disk = std::fs::read_to_string(tmp.path().join("srs.secret")).expect("secret file");
        assert_eq!(on_disk.trim(), first.secret);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(tmp.path().join("srs.secret"))
                .expect("meta")
                .permissions()
                .mode()
                & 0o777;
            assert_eq!(mode, 0o600);
        }
        // A fresh Provisioner (restart) reads the same secret back.
        let restarted = Provisioner::from_config(&cfg);
        assert_eq!(
            restarted
                .prepare_srs("mail.example.com")
                .expect("restart")
                .secret,
            first.secret
        );
    }

    #[test]
    fn prepare_srs_adopts_template_secret_and_previous_secrets() {
        let tmp = tempfile::tempdir().expect("tempdir");
        let cfg = EnginesConfig {
            mxwire_config_dir: tmp.path().to_path_buf(),
            mxwire_template_path: tmp.path().join("mxwire.toml.template"),
            ..EnginesConfig::default()
        };
        std::fs::write(
            &cfg.mxwire_template_path,
            "[srs]\ndomain = \"mail.example.com\"\nsecret = \"operator-secret-0123456789\"\nprevious_secrets = [\"older-secret\"]\n",
        )
        .expect("template");
        let provisioner = Provisioner::from_config(&cfg);
        let srs = provisioner.prepare_srs("mail.example.com").expect("adopt");
        assert_eq!(srs.secret, "operator-secret-0123456789");
        assert_eq!(srs.previous_secrets, vec!["older-secret".to_string()]);
        // Rendering replaces the template [srs] instead of duplicating it.
        let mut state = sample_state();
        state.srs = Some(srs);
        let rendered = render_mxwire_config(
            &std::fs::read_to_string(&cfg.mxwire_template_path).expect("template"),
            &state,
        )
        .expect("render");
        assert_eq!(rendered.matches("[srs]").count(), 1, "{rendered}");
    }
}
