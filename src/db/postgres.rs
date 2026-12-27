use std::collections::BTreeMap;
use std::time::Duration;

use crate::core::{
    config::DatabaseConfig,
    models::{
        validate_domain_name, validate_local_part, AdminRole, AdminUser, Alias, ApiKey,
        AppPassword, AuditLogEntry, BccMap, BccType, CreateAlias, CreateDomain, CreateDomainAlias,
        CreateMailbox, CreateSieveFilter, DkimAlgorithm, DkimKey, Domain, DomainAlias,
        ForwardingHost, Mailbox, MailboxForwarding, MailboxTemplate, MtaStsMode, MtaStsPolicy,
        OAuth2AuthCode,
        OAuth2Client, OAuth2Token, QuarantineItem, RateLimitRule, RecipientMap, RelayHost, Session,
        SieveFilter, SpamPolicy, SpamPolicyKind, SpamSettings, SyncJob, TlsPolicy,
        TlsPolicyMode, TotpEnrollment,
        TransportMap, UpdateAlias, UpdateDomain, UpdateDomainAlias, UpdateMailbox,
        UpdateSieveFilter, UpsertForwarding, UpsertVacation, VacationSettings, WebAuthnCredential,
    },
    MailoxError, Result,
};
use async_trait::async_trait;
use chrono::{DateTime, Utc};
use sqlx::{postgres::PgPoolOptions, PgPool, Row};
use uuid::Uuid;

use crate::db::repository::MailoxRepository;

/// PostgreSQL-backed Mailox repository using `sqlx`.
#[derive(Clone)]
pub struct PgRepository {
    pool: PgPool,
}

impl PgRepository {
    /// Connect to PostgreSQL using the configured pool settings.
    pub async fn connect(cfg: &DatabaseConfig) -> Result<Self> {
        let pool = PgPoolOptions::new()
            .max_connections(cfg.max_connections)
            .min_connections(cfg.min_connections)
            .acquire_timeout(Duration::from_secs(cfg.connect_timeout_secs))
            .connect(&cfg.url)
            .await
            .map_err(|e| MailoxError::Database(format!("failed to connect to PostgreSQL: {e}")))?;
        Ok(Self { pool })
    }

    /// Run embedded SQL migrations from `crates/mailox-db/migrations`.
    pub async fn migrate(&self) -> Result<()> {
        sqlx::migrate!("./migrations")
            .run(&self.pool)
            .await
            .map_err(|e| MailoxError::Database(format!("migration failed: {e}")))?;
        // Admin impersonation ("login as user") records the impersonating
        // super-admin on the minted mailbox session. Idempotent so existing
        // deployments gain the column on startup; fold into a numbered
        // migration file when the migrations folder is next touched.
        sqlx::query("ALTER TABLE sessions ADD COLUMN IF NOT EXISTS impersonated_by TEXT")
            .execute(&self.pool)
            .await
            .map_err(|e| MailoxError::Database(format!("migration failed: {e}")))?;
        Ok(())
    }

    pub fn pool(&self) -> &PgPool {
        &self.pool
    }
}

#[allow(clippy::needless_pass_by_value)]
fn map_db_err(err: sqlx::Error) -> MailoxError {
    if let sqlx::Error::Database(ref db_err) = err {
        if db_err.code().as_deref() == Some("23505") {
            return MailoxError::Conflict(db_err.message().to_string());
        }
        if db_err.code().as_deref() == Some("23503") {
            return MailoxError::NotFound(db_err.message().to_string());
        }
    }
    MailoxError::Database(err.to_string())
}

fn row_to_api_key(row: &sqlx::postgres::PgRow) -> ApiKey {
    ApiKey {
        id: row.get("id"),
        label: row.get("label"),
        key_hash: row.get("key_hash"),
        owner_username: row.get("owner_username"),
        read_only: row.get("read_only"),
        active: row.get("active"),
        created_at: row.get("created_at"),
        expires_at: row.get("expires_at"),
        last_used_at: row.try_get("last_used_at").ok().flatten(),
    }
}

fn row_to_domain(row: &sqlx::postgres::PgRow) -> Domain {
    Domain {
        domain: row.get("domain"),
        description: row.get("description"),
        max_aliases: row.get("max_aliases"),
        max_mailboxes: row.get("max_mailboxes"),
        default_mailbox_quota_bytes: row.get("default_mailbox_quota_bytes"),
        max_domain_quota_bytes: row.get("max_domain_quota_bytes"),
        backup_mx: row.get("backup_mx"),
        relay_all_recipients: row.get("relay_all_recipients"),
        active: row.get("active"),
        created_at: row.get("created_at"),
        updated_at: row.get("updated_at"),
    }
}

fn row_to_mailbox(row: &sqlx::postgres::PgRow) -> Mailbox {
    Mailbox {
        username: row.get("username"),
        local_part: row.get("local_part"),
        domain: row.get("domain"),
        display_name: row.get("display_name"),
        password_hash: row.get("password_hash"),
        quota_bytes: row.get("quota_bytes"),
        used_bytes: row.get("used_bytes"),
        active: row.get("active"),
        force_pw_update: row.get("force_pw_update"),
        imap_access: row.get("imap_access"),
        pop3_access: row.get("pop3_access"),
        smtp_access: row.get("smtp_access"),
        sieve_access: row.get("sieve_access"),
        dav_access: row.get("dav_access"),
        created_at: row.get("created_at"),
        updated_at: row.get("updated_at"),
    }
}

fn row_to_alias(row: &sqlx::postgres::PgRow) -> Alias {
    Alias {
        id: row.get("id"),
        address: row.get("address"),
        goto: row.get("goto"),
        domain: row.get("domain"),
        active: row.get("active"),
        is_catch_all: row.get("is_catch_all"),
        expires_at: row.try_get("expires_at").ok().flatten(),
        created_at: row.get("created_at"),
        updated_at: row.get("updated_at"),
    }
}

fn row_to_domain_alias(row: &sqlx::postgres::PgRow) -> DomainAlias {
    DomainAlias {
        alias_domain: row.get("alias_domain"),
        target_domain: row.get("target_domain"),
        active: row.get("active"),
        created_at: row.get("created_at"),
        updated_at: row.try_get("updated_at").ok(),
    }
}

fn row_to_sieve_filter(row: &sqlx::postgres::PgRow) -> SieveFilter {
    SieveFilter {
        id: row.get("id"),
        mailbox_username: row.get("mailbox_username"),
        name: row.get("name"),
        priority: row.get("priority"),
        active: row.get("active"),
        match_field: row.get("match_field"),
        match_header: row.get("match_header"),
        match_type: row.get("match_type"),
        match_value: row.get("match_value"),
        action_type: row.get("action_type"),
        action_value: row.get("action_value"),
        stop: row.get("stop"),
        created_at: row.get("created_at"),
        updated_at: row.get("updated_at"),
    }
}

fn row_to_vacation(row: &sqlx::postgres::PgRow) -> VacationSettings {
    VacationSettings {
        mailbox_username: row.get("mailbox_username"),
        active: row.get("active"),
        subject: row.get("subject"),
        body: row.get("body"),
        start_at: row.get("start_at"),
        end_at: row.get("end_at"),
        interval_days: row.get("interval_days"),
        updated_at: row.get("updated_at"),
    }
}

fn row_to_forwarding(row: &sqlx::postgres::PgRow) -> MailboxForwarding {
    MailboxForwarding {
        mailbox_username: row.get("mailbox_username"),
        destinations: row.get("destinations"),
        keep_copy: row.get("keep_copy"),
        active: row.get("active"),
        updated_at: row.get("updated_at"),
    }
}

fn row_to_dkim(row: &sqlx::postgres::PgRow) -> DkimKey {
    let alg_str: String = row.get("algorithm");
    let algorithm = match alg_str.as_str() {
        "rsa2048" => DkimAlgorithm::Rsa2048,
        "rsa4096" => DkimAlgorithm::Rsa4096,
        _ => DkimAlgorithm::Ed25519,
    };
    DkimKey {
        id: row.get("id"),
        domain: row.get("domain"),
        selector: row.get("selector"),
        algorithm,
        private_key_pem: row.get("private_key_pem"),
        public_key_b64: row.get("public_key_b64"),
        dns_txt_record: row.get("dns_txt_record"),
        active: row.get("active"),
        created_at: row.get("created_at"),
    }
}

fn row_to_quarantine(row: &sqlx::postgres::PgRow) -> QuarantineItem {
    let raw_bytes: Option<Vec<u8>> = row.try_get("raw_message").ok().flatten();
    QuarantineItem {
        id: row.get("id"),
        queue_id: row.get("queue_id"),
        sender: row.get("sender"),
        recipient: row.get("recipient"),
        subject: row.get("subject"),
        spam_score: row.get("spam_score"),
        symbols: row.get("symbols"),
        action: row.get("action"),
        raw_size_bytes: row.get("raw_size_bytes"),
        released: row.get("released"),
        raw_message: raw_bytes.map(|b| String::from_utf8_lossy(&b).to_string()),
        created_at: row.get("created_at"),
    }
}

fn row_to_admin(row: &sqlx::postgres::PgRow) -> AdminUser {
    let role_str: String = row.get("role");
    let role = if role_str == "domain_admin" {
        AdminRole::DomainAdmin
    } else {
        AdminRole::SuperAdmin
    };
    AdminUser {
        username: row.get("username"),
        password_hash: row.get("password_hash"),
        role,
        allowed_domains: row.try_get("allowed_domains").unwrap_or_default(),
        acl_permissions: row.try_get("acl_permissions").unwrap_or_default(),
        active: row.get("active"),
        created_at: row.get("created_at"),
    }
}

fn tls_mode_to_str(mode: TlsPolicyMode) -> &'static str {
    match mode {
        TlsPolicyMode::None => "none",
        TlsPolicyMode::Opportunistic => "opportunistic",
        TlsPolicyMode::Encrypt => "encrypt",
        TlsPolicyMode::Dane => "dane",
        TlsPolicyMode::DaneOnly => "dane_only",
        TlsPolicyMode::Fingerprint => "fingerprint",
        TlsPolicyMode::Verify => "verify",
        TlsPolicyMode::Secure => "secure",
    }
}

fn str_to_tls_mode(s: &str) -> TlsPolicyMode {
    match s {
        "none" => TlsPolicyMode::None,
        "encrypt" => TlsPolicyMode::Encrypt,
        "dane" => TlsPolicyMode::Dane,
        "dane_only" => TlsPolicyMode::DaneOnly,
        "fingerprint" => TlsPolicyMode::Fingerprint,
        "verify" => TlsPolicyMode::Verify,
        "secure" => TlsPolicyMode::Secure,
        _ => TlsPolicyMode::Opportunistic,
    }
}

#[async_trait]
impl MailoxRepository for PgRepository {
    async fn ping(&self) -> Result<()> {
        sqlx::query("SELECT 1")
            .execute(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(())
    }

    async fn list_domains(&self) -> Result<Vec<Domain>> {
        let rows = sqlx::query("SELECT * FROM domains ORDER BY domain")
            .fetch_all(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(rows.iter().map(row_to_domain).collect())
    }

    async fn get_domain(&self, domain: &str) -> Result<Option<Domain>> {
        let key = domain.trim().to_ascii_lowercase();
        let row = sqlx::query("SELECT * FROM domains WHERE domain = $1")
            .bind(&key)
            .fetch_optional(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(row.as_ref().map(row_to_domain))
    }

    async fn create_domain(&self, input: CreateDomain) -> Result<Domain> {
        let normalized = validate_domain_name(&input.domain)?;
        let row = sqlx::query(
            "INSERT INTO domains (domain, description, max_aliases, max_mailboxes,
                default_mailbox_quota_bytes, max_domain_quota_bytes, backup_mx,
                relay_all_recipients, active)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
             RETURNING *",
        )
        .bind(&normalized)
        .bind(&input.description)
        .bind(input.max_aliases)
        .bind(input.max_mailboxes)
        .bind(input.default_mailbox_quota_bytes)
        .bind(input.max_domain_quota_bytes)
        .bind(input.backup_mx)
        .bind(input.relay_all_recipients)
        .bind(input.active)
        .fetch_one(&self.pool)
        .await
        .map_err(map_db_err)?;
        Ok(row_to_domain(&row))
    }

    async fn update_domain(&self, domain: &str, input: UpdateDomain) -> Result<Option<Domain>> {
        let key = validate_domain_name(domain)?;
        let row = sqlx::query(
            "UPDATE domains SET
                description = COALESCE($2, description),
                max_aliases = COALESCE($3, max_aliases),
                max_mailboxes = COALESCE($4, max_mailboxes),
                default_mailbox_quota_bytes = COALESCE($5, default_mailbox_quota_bytes),
                max_domain_quota_bytes = COALESCE($6, max_domain_quota_bytes),
                backup_mx = COALESCE($7, backup_mx),
                relay_all_recipients = COALESCE($8, relay_all_recipients),
                active = COALESCE($9, active),
                updated_at = NOW()
             WHERE domain = $1 RETURNING *",
        )
        .bind(&key)
        .bind(&input.description)
        .bind(input.max_aliases.map(|v| v.max(0)))
        .bind(input.max_mailboxes.map(|v| v.max(0)))
        .bind(input.default_mailbox_quota_bytes.map(|v| v.max(0)))
        .bind(input.max_domain_quota_bytes.map(|v| v.max(0)))
        .bind(input.backup_mx)
        .bind(input.relay_all_recipients)
        .bind(input.active)
        .fetch_optional(&self.pool)
        .await
        .map_err(map_db_err)?;
        Ok(row.as_ref().map(row_to_domain))
    }

    async fn list_domain_aliases(&self) -> Result<Vec<DomainAlias>> {
        let rows = sqlx::query("SELECT * FROM domain_aliases ORDER BY alias_domain")
            .fetch_all(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(rows.iter().map(row_to_domain_alias).collect())
    }

    async fn create_domain_alias(&self, input: CreateDomainAlias) -> Result<DomainAlias> {
        let alias_domain = validate_domain_name(&input.alias_domain)?;
        let target_domain = validate_domain_name(&input.target_domain)?;
        if alias_domain == target_domain {
            return Err(MailoxError::Validation(
                "alias domain must differ from target domain".into(),
            ));
        }
        // An alias domain must not shadow a real hosted domain.
        if self.get_domain(&alias_domain).await?.is_some() {
            return Err(MailoxError::Conflict(format!(
                "domain '{alias_domain}' already exists as a hosted domain"
            )));
        }
        let row = sqlx::query(
            "INSERT INTO domain_aliases (alias_domain, target_domain, active)
             VALUES ($1, $2, $3) RETURNING *",
        )
        .bind(&alias_domain)
        .bind(&target_domain)
        .bind(input.active)
        .fetch_one(&self.pool)
        .await
        .map_err(map_db_err)?;
        Ok(row_to_domain_alias(&row))
    }

    async fn update_domain_alias(
        &self,
        alias_domain: &str,
        input: UpdateDomainAlias,
    ) -> Result<Option<DomainAlias>> {
        let key = validate_domain_name(alias_domain)?;
        let target = match &input.target_domain {
            Some(t) => {
                let t = validate_domain_name(t)?;
                if t == key {
                    return Err(MailoxError::Validation(
                        "alias domain must differ from target domain".into(),
                    ));
                }
                Some(t)
            }
            None => None,
        };
        let row = sqlx::query(
            "UPDATE domain_aliases SET
                target_domain = COALESCE($2, target_domain),
                active = COALESCE($3, active),
                updated_at = NOW()
             WHERE alias_domain = $1 RETURNING *",
        )
        .bind(&key)
        .bind(&target)
        .bind(input.active)
        .fetch_optional(&self.pool)
        .await
        .map_err(map_db_err)?;
        Ok(row.as_ref().map(row_to_domain_alias))
    }

    async fn delete_domain_alias(&self, alias_domain: &str) -> Result<bool> {
        let key = alias_domain.trim().to_ascii_lowercase();
        let res = sqlx::query("DELETE FROM domain_aliases WHERE alias_domain = $1")
            .bind(&key)
            .execute(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(res.rows_affected() > 0)
    }

    async fn delete_domain(&self, domain: &str) -> Result<bool> {
        let key = domain.trim().to_ascii_lowercase();
        let res = sqlx::query("DELETE FROM domains WHERE domain = $1")
            .bind(&key)
            .execute(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(res.rows_affected() > 0)
    }

    async fn list_mailboxes(&self, domain: Option<&str>) -> Result<Vec<Mailbox>> {
        let rows = if let Some(d) = domain {
            sqlx::query("SELECT * FROM mailboxes WHERE domain = $1 ORDER BY username")
                .bind(d.trim().to_ascii_lowercase())
                .fetch_all(&self.pool)
                .await
                .map_err(map_db_err)?
        } else {
            sqlx::query("SELECT * FROM mailboxes ORDER BY username")
                .fetch_all(&self.pool)
                .await
                .map_err(map_db_err)?
        };
        Ok(rows.iter().map(row_to_mailbox).collect())
    }

    async fn get_mailbox(&self, email: &str) -> Result<Option<Mailbox>> {
        let key = email.trim().to_ascii_lowercase();
        let row = sqlx::query("SELECT * FROM mailboxes WHERE username = $1")
            .bind(&key)
            .fetch_optional(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(row.as_ref().map(row_to_mailbox))
    }

    async fn create_mailbox(&self, input: CreateMailbox, password_hash: String) -> Result<Mailbox> {
        let local_part = validate_local_part(&input.local_part)?;
        let domain = validate_domain_name(&input.domain)?;
        let username = format!("{local_part}@{domain}");
        let row = sqlx::query(
            "INSERT INTO mailboxes (username, local_part, domain, display_name, password_hash, quota_bytes, active)
             VALUES ($1, $2, $3, $4, $5, $6, $7)
             RETURNING *",
        )
        .bind(&username)
        .bind(&local_part)
        .bind(&domain)
        .bind(&input.display_name)
        .bind(&password_hash)
        .bind(input.quota_bytes)
        .bind(input.active)
        .fetch_one(&self.pool)
        .await
        .map_err(map_db_err)?;
        Ok(row_to_mailbox(&row))
    }

    async fn update_mailbox_usage(&self, email: &str, used_bytes: i64) -> Result<bool> {
        let key = email.trim().to_ascii_lowercase();
        let res = sqlx::query(
            "UPDATE mailboxes SET used_bytes = $2, updated_at = NOW() WHERE username = $1",
        )
        .bind(&key)
        .bind(used_bytes.max(0))
        .execute(&self.pool)
        .await
        .map_err(map_db_err)?;
        Ok(res.rows_affected() > 0)
    }

    async fn delete_mailbox(&self, email: &str) -> Result<bool> {
        let key = email.trim().to_ascii_lowercase();
        let res = sqlx::query("DELETE FROM mailboxes WHERE username = $1")
            .bind(&key)
            .execute(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(res.rows_affected() > 0)
    }

    async fn update_mailbox_password(&self, email: &str, password_hash: &str) -> Result<bool> {
        let key = email.trim().to_ascii_lowercase();
        let res = sqlx::query(
            "UPDATE mailboxes SET password_hash = $2, force_pw_update = FALSE, updated_at = NOW() WHERE username = $1",
        )
        .bind(&key)
        .bind(password_hash)
        .execute(&self.pool)
        .await
        .map_err(map_db_err)?;
        Ok(res.rows_affected() > 0)
    }

    async fn update_mailbox(&self, email: &str, input: UpdateMailbox) -> Result<Option<Mailbox>> {
        let key = email.trim().to_ascii_lowercase();
        let row = sqlx::query(
            "UPDATE mailboxes SET
                display_name = COALESCE($2, display_name),
                quota_bytes = COALESCE($3, quota_bytes),
                active = COALESCE($4, active),
                force_pw_update = COALESCE($5, force_pw_update),
                imap_access = COALESCE($6, imap_access),
                pop3_access = COALESCE($7, pop3_access),
                smtp_access = COALESCE($8, smtp_access),
                sieve_access = COALESCE($9, sieve_access),
                dav_access = COALESCE($10, dav_access),
                updated_at = NOW()
             WHERE username = $1 RETURNING *",
        )
        .bind(&key)
        .bind(&input.display_name)
        .bind(input.quota_bytes.map(|v| v.max(0)))
        .bind(input.active)
        .bind(input.force_pw_update)
        .bind(input.imap_access)
        .bind(input.pop3_access)
        .bind(input.smtp_access)
        .bind(input.sieve_access)
        .bind(input.dav_access)
        .fetch_optional(&self.pool)
        .await
        .map_err(map_db_err)?;
        Ok(row.as_ref().map(row_to_mailbox))
    }

    async fn list_aliases(&self, domain: Option<&str>) -> Result<Vec<Alias>> {
        let rows = if let Some(d) = domain {
            sqlx::query("SELECT * FROM aliases WHERE domain = $1 ORDER BY address")
                .bind(d.trim().to_ascii_lowercase())
                .fetch_all(&self.pool)
                .await
                .map_err(map_db_err)?
        } else {
            sqlx::query("SELECT * FROM aliases ORDER BY address")
                .fetch_all(&self.pool)
                .await
                .map_err(map_db_err)?
        };
        Ok(rows.iter().map(row_to_alias).collect())
    }

    async fn create_alias(&self, input: CreateAlias) -> Result<Alias> {
        let domain = validate_domain_name(&input.domain)?;
        let address = input.address.trim().to_ascii_lowercase();
        if address.is_empty() || !address.contains('@') {
            return Err(MailoxError::Validation(format!(
                "invalid alias address: '{}'",
                input.address
            )));
        }
        if input.goto.is_empty() {
            return Err(MailoxError::Validation(
                "alias 'goto' must have at least one target".into(),
            ));
        }
        let is_catch_all = address.starts_with('@');
        let row = sqlx::query(
            "INSERT INTO aliases (address, goto, domain, active, is_catch_all, expires_at)
             VALUES ($1, $2, $3, $4, $5, $6)
             RETURNING *",
        )
        .bind(&address)
        .bind(&input.goto)
        .bind(&domain)
        .bind(input.active)
        .bind(is_catch_all)
        .bind(input.expires_at)
        .fetch_one(&self.pool)
        .await
        .map_err(map_db_err)?;
        Ok(row_to_alias(&row))
    }

    async fn update_alias(&self, id: Uuid, input: UpdateAlias) -> Result<Option<Alias>> {
        if let Some(goto) = &input.goto {
            if goto.is_empty() {
                return Err(MailoxError::Validation(
                    "alias 'goto' must have at least one target".into(),
                ));
            }
        }
        // expires_at is tri-state: absent = keep, null = clear, value = set.
        let (set_expires, expires_value) = match input.expires_at {
            Some(v) => (true, v),
            None => (false, None),
        };
        let row = sqlx::query(
            "UPDATE aliases SET
                goto = COALESCE($2, goto),
                active = COALESCE($3, active),
                expires_at = CASE WHEN $4 THEN $5 ELSE expires_at END,
                updated_at = NOW()
             WHERE id = $1 RETURNING *",
        )
        .bind(id)
        .bind(&input.goto)
        .bind(input.active)
        .bind(set_expires)
        .bind(expires_value)
        .fetch_optional(&self.pool)
        .await
        .map_err(map_db_err)?;
        Ok(row.as_ref().map(row_to_alias))
    }

    async fn delete_alias(&self, id: Uuid) -> Result<bool> {
        let res = sqlx::query("DELETE FROM aliases WHERE id = $1")
            .bind(id)
            .execute(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(res.rows_affected() > 0)
    }

    async fn purge_expired_aliases(&self, now: DateTime<Utc>) -> Result<u64> {
        let res =
            sqlx::query("DELETE FROM aliases WHERE expires_at IS NOT NULL AND expires_at <= $1")
                .bind(now)
                .execute(&self.pool)
                .await
                .map_err(map_db_err)?;
        Ok(res.rows_affected())
    }

    async fn list_sieve_filters(&self, mailbox: &str) -> Result<Vec<SieveFilter>> {
        let key = mailbox.trim().to_ascii_lowercase();
        let rows = sqlx::query(
            "SELECT * FROM sieve_filters WHERE mailbox_username = $1
             ORDER BY priority, created_at",
        )
        .bind(&key)
        .fetch_all(&self.pool)
        .await
        .map_err(map_db_err)?;
        Ok(rows.iter().map(row_to_sieve_filter).collect())
    }

    async fn create_sieve_filter(
        &self,
        mailbox: &str,
        input: CreateSieveFilter,
    ) -> Result<SieveFilter> {
        let key = mailbox.trim().to_ascii_lowercase();
        let row = sqlx::query(
            "INSERT INTO sieve_filters (mailbox_username, name, priority, active,
                match_field, match_header, match_type, match_value,
                action_type, action_value, stop)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *",
        )
        .bind(&key)
        .bind(&input.name)
        .bind(input.priority)
        .bind(input.active)
        .bind(&input.match_field)
        .bind(&input.match_header)
        .bind(&input.match_type)
        .bind(&input.match_value)
        .bind(&input.action_type)
        .bind(&input.action_value)
        .bind(input.stop)
        .fetch_one(&self.pool)
        .await
        .map_err(map_db_err)?;
        Ok(row_to_sieve_filter(&row))
    }

    async fn update_sieve_filter(
        &self,
        mailbox: &str,
        id: Uuid,
        input: UpdateSieveFilter,
    ) -> Result<Option<SieveFilter>> {
        let key = mailbox.trim().to_ascii_lowercase();
        // Merge in Rust so tri-state header/value fields stay simple.
        let existing = self
            .list_sieve_filters(&key)
            .await?
            .into_iter()
            .find(|f| f.id == id);
        let Some(mut f) = existing else {
            return Ok(None);
        };
        if let Some(v) = input.name {
            f.name = v;
        }
        if let Some(v) = input.priority {
            f.priority = v;
        }
        if let Some(v) = input.active {
            f.active = v;
        }
        if let Some(v) = input.match_field {
            f.match_field = v;
        }
        if let Some(v) = input.match_header {
            f.match_header = v;
        }
        if let Some(v) = input.match_type {
            f.match_type = v;
        }
        if let Some(v) = input.match_value {
            f.match_value = v;
        }
        if let Some(v) = input.action_type {
            f.action_type = v;
        }
        if let Some(v) = input.action_value {
            f.action_value = v;
        }
        if let Some(v) = input.stop {
            f.stop = v;
        }
        let row = sqlx::query(
            "UPDATE sieve_filters SET name=$3, priority=$4, active=$5,
                match_field=$6, match_header=$7, match_type=$8, match_value=$9,
                action_type=$10, action_value=$11, stop=$12, updated_at=NOW()
             WHERE id=$1 AND mailbox_username=$2 RETURNING *",
        )
        .bind(id)
        .bind(&key)
        .bind(&f.name)
        .bind(f.priority)
        .bind(f.active)
        .bind(&f.match_field)
        .bind(&f.match_header)
        .bind(&f.match_type)
        .bind(&f.match_value)
        .bind(&f.action_type)
        .bind(&f.action_value)
        .bind(f.stop)
        .fetch_optional(&self.pool)
        .await
        .map_err(map_db_err)?;
        Ok(row.as_ref().map(row_to_sieve_filter))
    }

    async fn delete_sieve_filter(&self, mailbox: &str, id: Uuid) -> Result<bool> {
        let key = mailbox.trim().to_ascii_lowercase();
        let res = sqlx::query("DELETE FROM sieve_filters WHERE id = $1 AND mailbox_username = $2")
            .bind(id)
            .bind(&key)
            .execute(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(res.rows_affected() > 0)
    }

    async fn get_vacation(&self, mailbox: &str) -> Result<Option<VacationSettings>> {
        let key = mailbox.trim().to_ascii_lowercase();
        let row = sqlx::query("SELECT * FROM vacation_settings WHERE mailbox_username = $1")
            .bind(&key)
            .fetch_optional(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(row.as_ref().map(row_to_vacation))
    }

    async fn upsert_vacation(
        &self,
        mailbox: &str,
        input: UpsertVacation,
    ) -> Result<VacationSettings> {
        let key = mailbox.trim().to_ascii_lowercase();
        let row = sqlx::query(
            "INSERT INTO vacation_settings (mailbox_username, active, subject, body,
                start_at, end_at, interval_days)
             VALUES ($1,$2,$3,$4,$5,$6,$7)
             ON CONFLICT (mailbox_username) DO UPDATE SET
                active=EXCLUDED.active, subject=EXCLUDED.subject, body=EXCLUDED.body,
                start_at=EXCLUDED.start_at, end_at=EXCLUDED.end_at,
                interval_days=EXCLUDED.interval_days, updated_at=NOW()
             RETURNING *",
        )
        .bind(&key)
        .bind(input.active)
        .bind(&input.subject)
        .bind(&input.body)
        .bind(input.start_at)
        .bind(input.end_at)
        .bind(input.interval_days)
        .fetch_one(&self.pool)
        .await
        .map_err(map_db_err)?;
        Ok(row_to_vacation(&row))
    }

    async fn delete_vacation(&self, mailbox: &str) -> Result<bool> {
        let key = mailbox.trim().to_ascii_lowercase();
        let res = sqlx::query("DELETE FROM vacation_settings WHERE mailbox_username = $1")
            .bind(&key)
            .execute(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(res.rows_affected() > 0)
    }

    async fn get_forwarding(&self, mailbox: &str) -> Result<Option<MailboxForwarding>> {
        let key = mailbox.trim().to_ascii_lowercase();
        let row = sqlx::query("SELECT * FROM mailbox_forwarding WHERE mailbox_username = $1")
            .bind(&key)
            .fetch_optional(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(row.as_ref().map(row_to_forwarding))
    }

    async fn list_forwarding(&self) -> Result<Vec<MailboxForwarding>> {
        let rows = sqlx::query("SELECT * FROM mailbox_forwarding ORDER BY mailbox_username")
            .fetch_all(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(rows.iter().map(row_to_forwarding).collect())
    }

    async fn upsert_forwarding(
        &self,
        mailbox: &str,
        input: UpsertForwarding,
    ) -> Result<MailboxForwarding> {
        let key = mailbox.trim().to_ascii_lowercase();
        let row = sqlx::query(
            "INSERT INTO mailbox_forwarding (mailbox_username, destinations, keep_copy, active)
             VALUES ($1,$2,$3,$4)
             ON CONFLICT (mailbox_username) DO UPDATE SET
                destinations=EXCLUDED.destinations, keep_copy=EXCLUDED.keep_copy,
                active=EXCLUDED.active, updated_at=NOW()
             RETURNING *",
        )
        .bind(&key)
        .bind(&input.destinations)
        .bind(input.keep_copy)
        .bind(input.active)
        .fetch_one(&self.pool)
        .await
        .map_err(map_db_err)?;
        Ok(row_to_forwarding(&row))
    }

    async fn delete_forwarding(&self, mailbox: &str) -> Result<bool> {
        let key = mailbox.trim().to_ascii_lowercase();
        let res = sqlx::query("DELETE FROM mailbox_forwarding WHERE mailbox_username = $1")
            .bind(&key)
            .execute(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(res.rows_affected() > 0)
    }

    async fn list_dkim_keys(&self, domain: &str) -> Result<Vec<DkimKey>> {
        let key = domain.trim().to_ascii_lowercase();
        let rows =
            sqlx::query("SELECT * FROM dkim_keys WHERE domain = $1 ORDER BY created_at DESC")
                .bind(&key)
                .fetch_all(&self.pool)
                .await
                .map_err(map_db_err)?;
        Ok(rows.iter().map(row_to_dkim).collect())
    }

    async fn save_dkim_key(&self, key: DkimKey) -> Result<DkimKey> {
        let alg = match key.algorithm {
            DkimAlgorithm::Ed25519 => "ed25519",
            DkimAlgorithm::Rsa2048 => "rsa2048",
            DkimAlgorithm::Rsa4096 => "rsa4096",
        };
        let row = sqlx::query(
            "INSERT INTO dkim_keys (id, domain, selector, algorithm, private_key_pem, public_key_b64, dns_txt_record, active)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
             RETURNING *",
        )
        .bind(key.id)
        .bind(&key.domain)
        .bind(&key.selector)
        .bind(alg)
        .bind(&key.private_key_pem)
        .bind(&key.public_key_b64)
        .bind(&key.dns_txt_record)
        .bind(key.active)
        .fetch_one(&self.pool)
        .await
        .map_err(map_db_err)?;
        Ok(row_to_dkim(&row))
    }

    async fn deactivate_dkim_keys(
        &self,
        domain: &str,
        algorithm: Option<DkimAlgorithm>,
    ) -> Result<u64> {
        let key = domain.trim().to_ascii_lowercase();
        // Algorithm family filter: rotating Ed25519 must not deactivate
        // the RSA dual-signing key and vice versa.
        let algorithms: &[&str] = match algorithm {
            None => &["ed25519", "rsa2048", "rsa4096"],
            Some(DkimAlgorithm::Ed25519) => &["ed25519"],
            Some(DkimAlgorithm::Rsa2048 | DkimAlgorithm::Rsa4096) => &["rsa2048", "rsa4096"],
        };
        let res = sqlx::query(
            "UPDATE dkim_keys SET active = FALSE \
             WHERE domain = $1 AND active = TRUE AND algorithm = ANY($2)",
        )
        .bind(&key)
        .bind(algorithms)
        .execute(&self.pool)
        .await
        .map_err(map_db_err)?;
        Ok(res.rows_affected())
    }

    async fn list_quarantine(&self) -> Result<Vec<QuarantineItem>> {
        let rows = sqlx::query("SELECT * FROM quarantine ORDER BY created_at DESC")
            .fetch_all(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(rows.iter().map(row_to_quarantine).collect())
    }

    async fn get_quarantine_item(&self, id: Uuid) -> Result<Option<QuarantineItem>> {
        let row = sqlx::query("SELECT * FROM quarantine WHERE id = $1")
            .bind(id)
            .fetch_optional(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(row.as_ref().map(row_to_quarantine))
    }

    async fn add_quarantine_item(&self, item: QuarantineItem) -> Result<QuarantineItem> {
        let raw_bytes = item.raw_message.as_ref().map(|s| s.as_bytes().to_vec());
        let row = sqlx::query(
            "INSERT INTO quarantine (id, queue_id, sender, recipient, subject, spam_score, symbols, action, raw_size_bytes, raw_message, released)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
             RETURNING *",
        )
        .bind(item.id)
        .bind(&item.queue_id)
        .bind(&item.sender)
        .bind(&item.recipient)
        .bind(&item.subject)
        .bind(item.spam_score)
        .bind(&item.symbols)
        .bind(&item.action)
        .bind(item.raw_size_bytes)
        .bind(raw_bytes)
        .bind(item.released)
        .fetch_one(&self.pool)
        .await
        .map_err(map_db_err)?;
        Ok(row_to_quarantine(&row))
    }

    async fn mark_quarantine_released(&self, id: Uuid) -> Result<Option<QuarantineItem>> {
        let row = sqlx::query("UPDATE quarantine SET released = TRUE WHERE id = $1 RETURNING *")
            .bind(id)
            .fetch_optional(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(row.as_ref().map(row_to_quarantine))
    }

    async fn delete_quarantine_item(&self, id: Uuid) -> Result<bool> {
        let res = sqlx::query("DELETE FROM quarantine WHERE id = $1")
            .bind(id)
            .execute(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(res.rows_affected() > 0)
    }

    async fn purge_quarantine_older_than(&self, cutoff: DateTime<Utc>) -> Result<u64> {
        let res = sqlx::query("DELETE FROM quarantine WHERE created_at < $1")
            .bind(cutoff)
            .execute(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(res.rows_affected())
    }

    async fn list_admins(&self) -> Result<Vec<AdminUser>> {
        let rows = sqlx::query("SELECT * FROM admins ORDER BY username")
            .fetch_all(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(rows.iter().map(row_to_admin).collect())
    }

    async fn upsert_admin(&self, admin: AdminUser) -> Result<AdminUser> {
        let role = match admin.role {
            AdminRole::SuperAdmin => "super_admin",
            AdminRole::DomainAdmin => "domain_admin",
        };
        let row = sqlx::query(
            "INSERT INTO admins (username, password_hash, role, allowed_domains, acl_permissions, active)
             VALUES ($1, $2, $3, $4, $5, $6)
             ON CONFLICT (username) DO UPDATE SET
                password_hash = EXCLUDED.password_hash,
                role = EXCLUDED.role,
                allowed_domains = EXCLUDED.allowed_domains,
                acl_permissions = EXCLUDED.acl_permissions,
                active = EXCLUDED.active
             RETURNING *",
        )
        .bind(&admin.username)
        .bind(&admin.password_hash)
        .bind(role)
        .bind(&admin.allowed_domains)
        .bind(&admin.acl_permissions)
        .bind(admin.active)
        .fetch_one(&self.pool)
        .await
        .map_err(map_db_err)?;
        Ok(row_to_admin(&row))
    }

    async fn get_admin(&self, username: &str) -> Result<Option<AdminUser>> {
        let row = sqlx::query("SELECT * FROM admins WHERE username = $1")
            .bind(username)
            .fetch_optional(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(row.as_ref().map(row_to_admin))
    }

    async fn delete_admin(&self, username: &str) -> Result<bool> {
        let res = sqlx::query("DELETE FROM admins WHERE username = $1")
            .bind(username)
            .execute(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(res.rows_affected() > 0)
    }

    async fn save_api_key(&self, key: ApiKey) -> Result<ApiKey> {
        let row = sqlx::query(
            "INSERT INTO api_keys (id, label, key_hash, owner_username, read_only, active, expires_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7)
             RETURNING *",
        )
        .bind(key.id)
        .bind(&key.label)
        .bind(&key.key_hash)
        .bind(&key.owner_username)
        .bind(key.read_only)
        .bind(key.active)
        .bind(key.expires_at)
        .fetch_one(&self.pool)
        .await
        .map_err(map_db_err)?;
        Ok(row_to_api_key(&row))
    }

    async fn find_api_key_by_hash(&self, key_hash: &str) -> Result<Option<ApiKey>> {
        let row = sqlx::query("SELECT * FROM api_keys WHERE key_hash = $1")
            .bind(key_hash)
            .fetch_optional(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(row.as_ref().map(row_to_api_key))
    }

    async fn list_api_keys(&self) -> Result<Vec<ApiKey>> {
        let rows = sqlx::query("SELECT * FROM api_keys ORDER BY created_at ASC")
            .fetch_all(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(rows.iter().map(row_to_api_key).collect())
    }

    async fn delete_api_key(&self, id: Uuid) -> Result<bool> {
        let res = sqlx::query("DELETE FROM api_keys WHERE id = $1")
            .bind(id)
            .execute(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(res.rows_affected() > 0)
    }

    async fn set_api_key_active(&self, id: Uuid, active: bool) -> Result<bool> {
        let res = sqlx::query("UPDATE api_keys SET active = $2 WHERE id = $1")
            .bind(id)
            .bind(active)
            .execute(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(res.rows_affected() > 0)
    }

    async fn touch_api_key_last_used(&self, id: Uuid) -> Result<()> {
        sqlx::query("UPDATE api_keys SET last_used_at = NOW() WHERE id = $1")
            .bind(id)
            .execute(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(())
    }

    async fn list_settings(&self) -> Result<BTreeMap<String, String>> {
        let rows = sqlx::query("SELECT key, value FROM settings")
            .fetch_all(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(rows
            .iter()
            .map(|r| (r.get::<String, _>("key"), r.get::<String, _>("value")))
            .collect())
    }

    async fn set_setting(&self, key: &str, value: &str) -> Result<()> {
        sqlx::query(
            "INSERT INTO settings (key, value, updated_at) VALUES ($1, $2, NOW())
             ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()",
        )
        .bind(key)
        .bind(value)
        .execute(&self.pool)
        .await
        .map_err(map_db_err)?;
        Ok(())
    }

    async fn save_session(&self, session: Session) -> Result<Session> {
        let row = sqlx::query(
            "INSERT INTO sessions (id, token_hash, username, is_admin, impersonated_by, expires_at)
             VALUES ($1, $2, $3, $4, $5, $6)
             RETURNING *",
        )
        .bind(session.id)
        .bind(&session.token_hash)
        .bind(&session.username)
        .bind(session.is_admin)
        .bind(&session.impersonated_by)
        .bind(session.expires_at)
        .fetch_one(&self.pool)
        .await
        .map_err(map_db_err)?;
        Ok(Session {
            id: row.get("id"),
            token_hash: row.get("token_hash"),
            username: row.get("username"),
            is_admin: row.get("is_admin"),
            impersonated_by: row.try_get("impersonated_by").ok().flatten(),
            created_at: row.get("created_at"),
            expires_at: row.get("expires_at"),
        })
    }

    async fn find_session_by_hash(&self, token_hash: &str) -> Result<Option<Session>> {
        let row = sqlx::query("SELECT * FROM sessions WHERE token_hash = $1")
            .bind(token_hash)
            .fetch_optional(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(row.map(|r| Session {
            id: r.get("id"),
            token_hash: r.get("token_hash"),
            username: r.get("username"),
            is_admin: r.get("is_admin"),
            impersonated_by: r.try_get("impersonated_by").ok().flatten(),
            created_at: r.get("created_at"),
            expires_at: r.get("expires_at"),
        }))
    }

    async fn delete_session_by_hash(&self, token_hash: &str) -> Result<bool> {
        let res = sqlx::query("DELETE FROM sessions WHERE token_hash = $1")
            .bind(token_hash)
            .execute(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(res.rows_affected() > 0)
    }

    async fn purge_expired_sessions(&self, now: DateTime<Utc>) -> Result<u64> {
        let res = sqlx::query("DELETE FROM sessions WHERE expires_at <= $1")
            .bind(now)
            .execute(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(res.rows_affected())
    }

    async fn append_audit_log(&self, entry: AuditLogEntry) -> Result<()> {
        sqlx::query(
            "INSERT INTO audit_logs (id, actor, action, target, details) VALUES ($1, $2, $3, $4, $5)",
        )
        .bind(entry.id)
        .bind(&entry.actor)
        .bind(&entry.action)
        .bind(&entry.target)
        .bind(&entry.details)
        .execute(&self.pool)
        .await
        .map_err(map_db_err)?;
        Ok(())
    }

    async fn list_audit_logs(&self, limit: usize) -> Result<Vec<AuditLogEntry>> {
        let rows = sqlx::query("SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT $1")
            .bind(limit as i64)
            .fetch_all(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(rows
            .into_iter()
            .map(|r| AuditLogEntry {
                id: r.get("id"),
                actor: r.get("actor"),
                action: r.get("action"),
                target: r.get("target"),
                details: r.get("details"),
                created_at: r.get("created_at"),
            })
            .collect())
    }

    async fn list_app_passwords(&self, mailbox: Option<&str>) -> Result<Vec<AppPassword>> {
        let rows = if let Some(mb) = mailbox {
            sqlx::query(
                "SELECT * FROM app_passwords WHERE mailbox_username = $1 ORDER BY created_at DESC",
            )
            .bind(mb.trim().to_ascii_lowercase())
            .fetch_all(&self.pool)
            .await
            .map_err(map_db_err)?
        } else {
            sqlx::query("SELECT * FROM app_passwords ORDER BY created_at DESC")
                .fetch_all(&self.pool)
                .await
                .map_err(map_db_err)?
        };
        Ok(rows
            .into_iter()
            .map(|r| AppPassword {
                id: r.get("id"),
                mailbox_username: r.get("mailbox_username"),
                label: r.get("label"),
                password_hash: r.get("password_hash"),
                protocols: r.get("protocols"),
                active: r.get("active"),
                created_at: r.get("created_at"),
            })
            .collect())
    }

    async fn save_app_password(&self, item: AppPassword) -> Result<AppPassword> {
        let row = sqlx::query(
            "INSERT INTO app_passwords (id, mailbox_username, label, password_hash, protocols, active)
             VALUES ($1, $2, $3, $4, $5, $6) RETURNING *",
        )
        .bind(item.id)
        .bind(&item.mailbox_username)
        .bind(&item.label)
        .bind(&item.password_hash)
        .bind(&item.protocols)
        .bind(item.active)
        .fetch_one(&self.pool)
        .await
        .map_err(map_db_err)?;
        Ok(AppPassword {
            id: row.get("id"),
            mailbox_username: row.get("mailbox_username"),
            label: row.get("label"),
            password_hash: row.get("password_hash"),
            protocols: row.get("protocols"),
            active: row.get("active"),
            created_at: row.get("created_at"),
        })
    }

    async fn delete_app_password(&self, id: Uuid) -> Result<bool> {
        let res = sqlx::query("DELETE FROM app_passwords WHERE id = $1")
            .bind(id)
            .execute(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(res.rows_affected() > 0)
    }

    async fn upsert_totp(&self, enrollment: TotpEnrollment) -> Result<TotpEnrollment> {
        let row = sqlx::query(
            "INSERT INTO totp_enrollments (username, secret_base32, verified, recovery_code_hashes)
             VALUES ($1, $2, $3, $4)
             ON CONFLICT (username) DO UPDATE SET
                secret_base32 = EXCLUDED.secret_base32,
                verified = EXCLUDED.verified,
                recovery_code_hashes = EXCLUDED.recovery_code_hashes
             RETURNING *",
        )
        .bind(&enrollment.username)
        .bind(&enrollment.secret_base32)
        .bind(enrollment.verified)
        .bind(&enrollment.recovery_code_hashes)
        .fetch_one(&self.pool)
        .await
        .map_err(map_db_err)?;
        Ok(TotpEnrollment {
            username: row.get("username"),
            secret_base32: row.get("secret_base32"),
            verified: row.get("verified"),
            recovery_code_hashes: row.get("recovery_code_hashes"),
            created_at: row.get("created_at"),
        })
    }

    async fn get_totp(&self, username: &str) -> Result<Option<TotpEnrollment>> {
        let row = sqlx::query("SELECT * FROM totp_enrollments WHERE username = $1")
            .bind(username)
            .fetch_optional(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(row.map(|r| TotpEnrollment {
            username: r.get("username"),
            secret_base32: r.get("secret_base32"),
            verified: r.get("verified"),
            recovery_code_hashes: r.get("recovery_code_hashes"),
            created_at: r.get("created_at"),
        }))
    }

    async fn delete_totp(&self, username: &str) -> Result<bool> {
        let res = sqlx::query("DELETE FROM totp_enrollments WHERE username = $1")
            .bind(username)
            .execute(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(res.rows_affected() > 0)
    }

    async fn list_webauthn_credentials(&self, username: &str) -> Result<Vec<WebAuthnCredential>> {
        let rows = sqlx::query("SELECT * FROM webauthn_credentials WHERE username = $1")
            .bind(username)
            .fetch_all(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(rows
            .into_iter()
            .map(|r| WebAuthnCredential {
                id: r.get("id"),
                username: r.get("username"),
                credential_id: r.get("credential_id"),
                public_key_b64: r.get("public_key_b64"),
                label: r.get("label"),
                sign_count: r.get::<i32, _>("sign_count") as u32,
                created_at: r.get("created_at"),
            })
            .collect())
    }

    async fn save_webauthn_credential(
        &self,
        cred: WebAuthnCredential,
    ) -> Result<WebAuthnCredential> {
        let row = sqlx::query(
            "INSERT INTO webauthn_credentials (id, username, credential_id, public_key_b64, label, sign_count)
             VALUES ($1, $2, $3, $4, $5, $6) RETURNING *",
        )
        .bind(cred.id)
        .bind(&cred.username)
        .bind(&cred.credential_id)
        .bind(&cred.public_key_b64)
        .bind(&cred.label)
        .bind(cred.sign_count as i32)
        .fetch_one(&self.pool)
        .await
        .map_err(map_db_err)?;
        Ok(WebAuthnCredential {
            id: row.get("id"),
            username: row.get("username"),
            credential_id: row.get("credential_id"),
            public_key_b64: row.get("public_key_b64"),
            label: row.get("label"),
            sign_count: row.get::<i32, _>("sign_count") as u32,
            created_at: row.get("created_at"),
        })
    }

    async fn update_webauthn_sign_count(
        &self,
        credential_id: &str,
        sign_count: u32,
    ) -> Result<bool> {
        let res =
            sqlx::query("UPDATE webauthn_credentials SET sign_count = $2 WHERE credential_id = $1")
                .bind(credential_id)
                .bind(sign_count as i32)
                .execute(&self.pool)
                .await
                .map_err(map_db_err)?;
        Ok(res.rows_affected() > 0)
    }

    async fn delete_webauthn_credential(&self, id: Uuid) -> Result<bool> {
        let res = sqlx::query("DELETE FROM webauthn_credentials WHERE id = $1")
            .bind(id)
            .execute(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(res.rows_affected() > 0)
    }

    async fn list_oauth2_clients(&self) -> Result<Vec<OAuth2Client>> {
        let rows = sqlx::query("SELECT * FROM oauth2_clients ORDER BY client_id")
            .fetch_all(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(rows
            .into_iter()
            .map(|r| OAuth2Client {
                client_id: r.get("client_id"),
                client_secret_hash: r.get("client_secret_hash"),
                name: r.get("name"),
                redirect_uris: r.get("redirect_uris"),
                allowed_scopes: r.get("allowed_scopes"),
                active: r.get("active"),
                created_at: r.get("created_at"),
            })
            .collect())
    }

    async fn get_oauth2_client(&self, client_id: &str) -> Result<Option<OAuth2Client>> {
        let row = sqlx::query("SELECT * FROM oauth2_clients WHERE client_id = $1")
            .bind(client_id)
            .fetch_optional(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(row.map(|r| OAuth2Client {
            client_id: r.get("client_id"),
            client_secret_hash: r.get("client_secret_hash"),
            name: r.get("name"),
            redirect_uris: r.get("redirect_uris"),
            allowed_scopes: r.get("allowed_scopes"),
            active: r.get("active"),
            created_at: r.get("created_at"),
        }))
    }

    async fn save_oauth2_client(&self, client: OAuth2Client) -> Result<OAuth2Client> {
        let row = sqlx::query(
            "INSERT INTO oauth2_clients (client_id, client_secret_hash, name, redirect_uris, allowed_scopes, active)
             VALUES ($1, $2, $3, $4, $5, $6)
             ON CONFLICT (client_id) DO UPDATE SET
                name = EXCLUDED.name,
                redirect_uris = EXCLUDED.redirect_uris,
                allowed_scopes = EXCLUDED.allowed_scopes,
                active = EXCLUDED.active
             RETURNING *",
        )
        .bind(&client.client_id)
        .bind(&client.client_secret_hash)
        .bind(&client.name)
        .bind(&client.redirect_uris)
        .bind(&client.allowed_scopes)
        .bind(client.active)
        .fetch_one(&self.pool)
        .await
        .map_err(map_db_err)?;
        Ok(OAuth2Client {
            client_id: row.get("client_id"),
            client_secret_hash: row.get("client_secret_hash"),
            name: row.get("name"),
            redirect_uris: row.get("redirect_uris"),
            allowed_scopes: row.get("allowed_scopes"),
            active: row.get("active"),
            created_at: row.get("created_at"),
        })
    }

    async fn delete_oauth2_client(&self, client_id: &str) -> Result<bool> {
        let res = sqlx::query("DELETE FROM oauth2_clients WHERE client_id = $1")
            .bind(client_id)
            .execute(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(res.rows_affected() > 0)
    }

    async fn save_oauth2_auth_code(&self, code: OAuth2AuthCode) -> Result<()> {
        sqlx::query(
            "INSERT INTO oauth2_auth_codes (code_hash, client_id, username, redirect_uri, scope, code_challenge, code_challenge_method, nonce, expires_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
        )
        .bind(&code.code_hash)
        .bind(&code.client_id)
        .bind(&code.username)
        .bind(&code.redirect_uri)
        .bind(&code.scope)
        .bind(&code.code_challenge)
        .bind(&code.code_challenge_method)
        .bind(&code.nonce)
        .bind(code.expires_at)
        .execute(&self.pool)
        .await
        .map_err(map_db_err)?;
        Ok(())
    }

    async fn consume_oauth2_auth_code(&self, code_hash: &str) -> Result<Option<OAuth2AuthCode>> {
        let row = sqlx::query("DELETE FROM oauth2_auth_codes WHERE code_hash = $1 RETURNING *")
            .bind(code_hash)
            .fetch_optional(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(row.map(|r| OAuth2AuthCode {
            code_hash: r.get("code_hash"),
            client_id: r.get("client_id"),
            username: r.get("username"),
            redirect_uri: r.get("redirect_uri"),
            scope: r.get("scope"),
            code_challenge: r.get("code_challenge"),
            code_challenge_method: r.get("code_challenge_method"),
            nonce: r.get("nonce"),
            expires_at: r.get("expires_at"),
        }))
    }

    async fn save_oauth2_token(&self, token: OAuth2Token) -> Result<OAuth2Token> {
        let row = sqlx::query(
            "INSERT INTO oauth2_tokens (id, access_token_hash, refresh_token_hash, client_id, username, scope, expires_at, revoked)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *",
        )
        .bind(token.id)
        .bind(&token.access_token_hash)
        .bind(&token.refresh_token_hash)
        .bind(&token.client_id)
        .bind(&token.username)
        .bind(&token.scope)
        .bind(token.expires_at)
        .bind(token.revoked)
        .fetch_one(&self.pool)
        .await
        .map_err(map_db_err)?;
        Ok(OAuth2Token {
            id: row.get("id"),
            access_token_hash: row.get("access_token_hash"),
            refresh_token_hash: row.get("refresh_token_hash"),
            client_id: row.get("client_id"),
            username: row.get("username"),
            scope: row.get("scope"),
            expires_at: row.get("expires_at"),
            revoked: row.get("revoked"),
            created_at: row.get("created_at"),
        })
    }

    async fn find_oauth2_token_by_access_hash(&self, hash: &str) -> Result<Option<OAuth2Token>> {
        let row = sqlx::query("SELECT * FROM oauth2_tokens WHERE access_token_hash = $1")
            .bind(hash)
            .fetch_optional(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(row.map(|r| OAuth2Token {
            id: r.get("id"),
            access_token_hash: r.get("access_token_hash"),
            refresh_token_hash: r.get("refresh_token_hash"),
            client_id: r.get("client_id"),
            username: r.get("username"),
            scope: r.get("scope"),
            expires_at: r.get("expires_at"),
            revoked: r.get("revoked"),
            created_at: r.get("created_at"),
        }))
    }

    async fn find_oauth2_token_by_refresh_hash(&self, hash: &str) -> Result<Option<OAuth2Token>> {
        let row = sqlx::query("SELECT * FROM oauth2_tokens WHERE refresh_token_hash = $1")
            .bind(hash)
            .fetch_optional(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(row.map(|r| OAuth2Token {
            id: r.get("id"),
            access_token_hash: r.get("access_token_hash"),
            refresh_token_hash: r.get("refresh_token_hash"),
            client_id: r.get("client_id"),
            username: r.get("username"),
            scope: r.get("scope"),
            expires_at: r.get("expires_at"),
            revoked: r.get("revoked"),
            created_at: r.get("created_at"),
        }))
    }

    async fn revoke_oauth2_token_by_hash(&self, hash: &str) -> Result<bool> {
        let res = sqlx::query(
            "UPDATE oauth2_tokens SET revoked = TRUE WHERE access_token_hash = $1 OR refresh_token_hash = $1",
        )
        .bind(hash)
        .execute(&self.pool)
        .await
        .map_err(map_db_err)?;
        Ok(res.rows_affected() > 0)
    }

    async fn list_transports(&self) -> Result<Vec<TransportMap>> {
        let rows = sqlx::query("SELECT * FROM transport_maps ORDER BY destination")
            .fetch_all(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(rows
            .into_iter()
            .map(|r| TransportMap {
                id: r.get("id"),
                destination: r.get("destination"),
                nexthop: r.get("nexthop"),
                username: r.get("username"),
                password: r.get("password"),
                active: r.get("active"),
                created_at: r.get("created_at"),
            })
            .collect())
    }

    async fn save_transport(&self, item: TransportMap) -> Result<TransportMap> {
        let row = sqlx::query(
            "INSERT INTO transport_maps (id, destination, nexthop, username, password, active)
             VALUES ($1, $2, $3, $4, $5, $6) RETURNING *",
        )
        .bind(item.id)
        .bind(&item.destination)
        .bind(&item.nexthop)
        .bind(&item.username)
        .bind(&item.password)
        .bind(item.active)
        .fetch_one(&self.pool)
        .await
        .map_err(map_db_err)?;
        Ok(TransportMap {
            id: row.get("id"),
            destination: row.get("destination"),
            nexthop: row.get("nexthop"),
            username: row.get("username"),
            password: row.get("password"),
            active: row.get("active"),
            created_at: row.get("created_at"),
        })
    }

    async fn delete_transport(&self, id: Uuid) -> Result<bool> {
        let res = sqlx::query("DELETE FROM transport_maps WHERE id = $1")
            .bind(id)
            .execute(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(res.rows_affected() > 0)
    }

    async fn list_relayhosts(&self) -> Result<Vec<RelayHost>> {
        let rows = sqlx::query("SELECT * FROM relayhosts ORDER BY hostname")
            .fetch_all(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(rows
            .into_iter()
            .map(|r| RelayHost {
                id: r.get("id"),
                hostname: r.get("hostname"),
                port: r.get::<i32, _>("port") as u16,
                username: r.get("username"),
                password: r.try_get("password_enc").ok().flatten(),
                sender_domain: r.try_get("sender_domain").ok().flatten(),
                active: r.get("active"),
                created_at: r.get("created_at"),
            })
            .collect())
    }

    async fn save_relayhost(&self, item: RelayHost) -> Result<RelayHost> {
        let row = sqlx::query(
            "INSERT INTO relayhosts (id, hostname, port, username, password_enc, sender_domain, active)
             VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *",
        )
        .bind(item.id)
        .bind(&item.hostname)
        .bind(i32::from(item.port))
        .bind(&item.username)
        .bind(&item.password)
        .bind(&item.sender_domain)
        .bind(item.active)
        .fetch_one(&self.pool)
        .await
        .map_err(map_db_err)?;
        Ok(RelayHost {
            id: row.get("id"),
            hostname: row.get("hostname"),
            port: row.get::<i32, _>("port") as u16,
            username: row.get("username"),
            password: row.try_get("password_enc").ok().flatten(),
            sender_domain: row.try_get("sender_domain").ok().flatten(),
            active: row.get("active"),
            created_at: row.get("created_at"),
        })
    }

    async fn delete_relayhost(&self, id: Uuid) -> Result<bool> {
        let res = sqlx::query("DELETE FROM relayhosts WHERE id = $1")
            .bind(id)
            .execute(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(res.rows_affected() > 0)
    }

    async fn list_forwarding_hosts(&self) -> Result<Vec<ForwardingHost>> {
        let rows = sqlx::query("SELECT * FROM forwarding_hosts ORDER BY host")
            .fetch_all(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(rows
            .into_iter()
            .map(|r| ForwardingHost {
                id: r.get("id"),
                host: r.get("host"),
                keep_spam_filter: r.get("keep_spam_filter"),
                description: r.get("description"),
                active: r.get("active"),
                created_at: r.get("created_at"),
            })
            .collect())
    }

    async fn save_forwarding_host(&self, item: ForwardingHost) -> Result<ForwardingHost> {
        let row = sqlx::query(
            "INSERT INTO forwarding_hosts (id, host, keep_spam_filter, description, active)
             VALUES ($1, $2, $3, $4, $5) RETURNING *",
        )
        .bind(item.id)
        .bind(&item.host)
        .bind(item.keep_spam_filter)
        .bind(&item.description)
        .bind(item.active)
        .fetch_one(&self.pool)
        .await
        .map_err(map_db_err)?;
        Ok(ForwardingHost {
            id: row.get("id"),
            host: row.get("host"),
            keep_spam_filter: row.get("keep_spam_filter"),
            description: row.get("description"),
            active: row.get("active"),
            created_at: row.get("created_at"),
        })
    }

    async fn delete_forwarding_host(&self, id: Uuid) -> Result<bool> {
        let res = sqlx::query("DELETE FROM forwarding_hosts WHERE id = $1")
            .bind(id)
            .execute(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(res.rows_affected() > 0)
    }

    async fn list_tls_policies(&self) -> Result<Vec<TlsPolicy>> {
        let rows = sqlx::query("SELECT * FROM tls_policies ORDER BY destination")
            .fetch_all(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(rows
            .into_iter()
            .map(|r| TlsPolicy {
                id: r.get("id"),
                destination: r.get("destination"),
                policy: str_to_tls_mode(r.get::<String, _>("policy").as_str()),
                params: r.try_get("params").unwrap_or_default(),
                active: r.get("active"),
                created_at: r.get("created_at"),
            })
            .collect())
    }

    async fn save_tls_policy(&self, item: TlsPolicy) -> Result<TlsPolicy> {
        let row = sqlx::query(
            "INSERT INTO tls_policies (id, destination, policy, params, active)
             VALUES ($1, $2, $3, $4, $5) RETURNING *",
        )
        .bind(item.id)
        .bind(&item.destination)
        .bind(tls_mode_to_str(item.policy))
        .bind(&item.params)
        .bind(item.active)
        .fetch_one(&self.pool)
        .await
        .map_err(map_db_err)?;
        Ok(TlsPolicy {
            id: row.get("id"),
            destination: row.get("destination"),
            policy: str_to_tls_mode(row.get::<String, _>("policy").as_str()),
            params: row.try_get("params").unwrap_or_default(),
            active: row.get("active"),
            created_at: row.get("created_at"),
        })
    }

    async fn delete_tls_policy(&self, id: Uuid) -> Result<bool> {
        let res = sqlx::query("DELETE FROM tls_policies WHERE id = $1")
            .bind(id)
            .execute(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(res.rows_affected() > 0)
    }

    async fn list_bcc_maps(&self) -> Result<Vec<BccMap>> {
        let rows = sqlx::query("SELECT * FROM bcc_maps ORDER BY local_dest")
            .fetch_all(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(rows
            .into_iter()
            .map(|r| BccMap {
                id: r.get("id"),
                local_dest: r.get("local_dest"),
                bcc_dest: r.get("bcc_dest"),
                domain: r.get("domain"),
                bcc_type: if r.get::<String, _>("bcc_type") == "recipient" {
                    BccType::Recipient
                } else {
                    BccType::Sender
                },
                active: r.get("active"),
                created_at: r.get("created_at"),
            })
            .collect())
    }

    async fn save_bcc_map(&self, item: BccMap) -> Result<BccMap> {
        let bt = match item.bcc_type {
            BccType::Sender => "sender",
            BccType::Recipient => "recipient",
        };
        let row = sqlx::query(
            "INSERT INTO bcc_maps (id, local_dest, bcc_dest, domain, bcc_type, active)
             VALUES ($1, $2, $3, $4, $5, $6) RETURNING *",
        )
        .bind(item.id)
        .bind(&item.local_dest)
        .bind(&item.bcc_dest)
        .bind(&item.domain)
        .bind(bt)
        .bind(item.active)
        .fetch_one(&self.pool)
        .await
        .map_err(map_db_err)?;
        Ok(BccMap {
            id: row.get("id"),
            local_dest: row.get("local_dest"),
            bcc_dest: row.get("bcc_dest"),
            domain: row.get("domain"),
            bcc_type: item.bcc_type,
            active: row.get("active"),
            created_at: row.get("created_at"),
        })
    }

    async fn delete_bcc_map(&self, id: Uuid) -> Result<bool> {
        let res = sqlx::query("DELETE FROM bcc_maps WHERE id = $1")
            .bind(id)
            .execute(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(res.rows_affected() > 0)
    }

    async fn list_recipient_maps(&self) -> Result<Vec<RecipientMap>> {
        let rows = sqlx::query("SELECT * FROM recipient_maps ORDER BY source_pattern")
            .fetch_all(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(rows
            .into_iter()
            .map(|r| RecipientMap {
                id: r.get("id"),
                source_pattern: r.get("source_pattern"),
                target_address: r.get("target_address"),
                active: r.get("active"),
                created_at: r.get("created_at"),
            })
            .collect())
    }

    async fn save_recipient_map(&self, item: RecipientMap) -> Result<RecipientMap> {
        let row = sqlx::query(
            "INSERT INTO recipient_maps (id, source_pattern, target_address, active)
             VALUES ($1, $2, $3, $4) RETURNING *",
        )
        .bind(item.id)
        .bind(&item.source_pattern)
        .bind(&item.target_address)
        .bind(item.active)
        .fetch_one(&self.pool)
        .await
        .map_err(map_db_err)?;
        Ok(RecipientMap {
            id: row.get("id"),
            source_pattern: row.get("source_pattern"),
            target_address: row.get("target_address"),
            active: row.get("active"),
            created_at: row.get("created_at"),
        })
    }

    async fn delete_recipient_map(&self, id: Uuid) -> Result<bool> {
        let res = sqlx::query("DELETE FROM recipient_maps WHERE id = $1")
            .bind(id)
            .execute(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(res.rows_affected() > 0)
    }

    async fn list_spam_policies(&self, scope: Option<&str>) -> Result<Vec<SpamPolicy>> {
        let rows = if let Some(s) = scope {
            sqlx::query("SELECT * FROM spam_policies WHERE scope = $1 ORDER BY created_at DESC")
                .bind(s.trim().to_ascii_lowercase())
                .fetch_all(&self.pool)
                .await
                .map_err(map_db_err)?
        } else {
            sqlx::query("SELECT * FROM spam_policies ORDER BY created_at DESC")
                .fetch_all(&self.pool)
                .await
                .map_err(map_db_err)?
        };
        Ok(rows
            .into_iter()
            .map(|r| SpamPolicy {
                id: r.get("id"),
                scope: r.get("scope"),
                kind: if r.get::<String, _>("kind") == "blacklist" {
                    SpamPolicyKind::Blacklist
                } else {
                    SpamPolicyKind::Whitelist
                },
                value: r.get("value"),
                active: r.get("active"),
                created_at: r.get("created_at"),
            })
            .collect())
    }

    async fn save_spam_policy(&self, item: SpamPolicy) -> Result<SpamPolicy> {
        let kind = match item.kind {
            SpamPolicyKind::Whitelist => "whitelist",
            SpamPolicyKind::Blacklist => "blacklist",
        };
        let row = sqlx::query(
            "INSERT INTO spam_policies (id, scope, kind, value, active)
             VALUES ($1, $2, $3, $4, $5) RETURNING *",
        )
        .bind(item.id)
        .bind(&item.scope)
        .bind(kind)
        .bind(&item.value)
        .bind(item.active)
        .fetch_one(&self.pool)
        .await
        .map_err(map_db_err)?;
        Ok(SpamPolicy {
            id: row.get("id"),
            scope: row.get("scope"),
            kind: item.kind,
            value: row.get("value"),
            active: row.get("active"),
            created_at: row.get("created_at"),
        })
    }

    async fn delete_spam_policy(&self, id: Uuid) -> Result<bool> {
        let res = sqlx::query("DELETE FROM spam_policies WHERE id = $1")
            .bind(id)
            .execute(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(res.rows_affected() > 0)
    }

    async fn list_ratelimits(&self) -> Result<Vec<RateLimitRule>> {
        let rows = sqlx::query("SELECT * FROM ratelimits ORDER BY object")
            .fetch_all(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(rows
            .into_iter()
            .map(|r| RateLimitRule {
                id: r.get("id"),
                object: r.get("object"),
                max_messages: r.get("max_messages"),
                timeframe_secs: r.get("timeframe_secs"),
                created_at: r.get("created_at"),
            })
            .collect())
    }

    async fn upsert_ratelimit(&self, rule: RateLimitRule) -> Result<RateLimitRule> {
        let row = sqlx::query(
            "INSERT INTO ratelimits (id, object, max_messages, timeframe_secs)
             VALUES ($1, $2, $3, $4)
             ON CONFLICT (object) DO UPDATE SET
                max_messages = EXCLUDED.max_messages,
                timeframe_secs = EXCLUDED.timeframe_secs
             RETURNING *",
        )
        .bind(rule.id)
        .bind(&rule.object)
        .bind(rule.max_messages)
        .bind(rule.timeframe_secs)
        .fetch_one(&self.pool)
        .await
        .map_err(map_db_err)?;
        Ok(RateLimitRule {
            id: row.get("id"),
            object: row.get("object"),
            max_messages: row.get("max_messages"),
            timeframe_secs: row.get("timeframe_secs"),
            created_at: row.get("created_at"),
        })
    }

    async fn delete_ratelimit(&self, object: &str) -> Result<bool> {
        let res = sqlx::query("DELETE FROM ratelimits WHERE object = $1")
            .bind(object)
            .execute(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(res.rows_affected() > 0)
    }

    async fn list_mta_sts_policies(&self) -> Result<Vec<MtaStsPolicy>> {
        let rows = sqlx::query("SELECT * FROM mta_sts_policies ORDER BY domain")
            .fetch_all(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(rows
            .into_iter()
            .map(|r| MtaStsPolicy {
                domain: r.get("domain"),
                mode: match r.get::<String, _>("mode").as_str() {
                    "enforce" => MtaStsMode::Enforce,
                    "none" => MtaStsMode::None,
                    _ => MtaStsMode::Testing,
                },
                mx_hosts: r.get("mx_hosts"),
                max_age: r.get::<i64, _>("max_age") as u64,
                updated_at: r.get("updated_at"),
            })
            .collect())
    }

    async fn get_mta_sts_policy(&self, domain: &str) -> Result<Option<MtaStsPolicy>> {
        let key = domain.trim().to_ascii_lowercase();
        let row = sqlx::query("SELECT * FROM mta_sts_policies WHERE domain = $1")
            .bind(&key)
            .fetch_optional(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(row.map(|r| MtaStsPolicy {
            domain: r.get("domain"),
            mode: match r.get::<String, _>("mode").as_str() {
                "enforce" => MtaStsMode::Enforce,
                "none" => MtaStsMode::None,
                _ => MtaStsMode::Testing,
            },
            mx_hosts: r.get("mx_hosts"),
            max_age: r.get::<i64, _>("max_age") as u64,
            updated_at: r.get("updated_at"),
        }))
    }

    async fn upsert_mta_sts_policy(&self, policy: MtaStsPolicy) -> Result<MtaStsPolicy> {
        let key = validate_domain_name(&policy.domain)?;
        let row = sqlx::query(
            "INSERT INTO mta_sts_policies (domain, mode, mx_hosts, max_age, updated_at)
             VALUES ($1, $2, $3, $4, NOW())
             ON CONFLICT (domain) DO UPDATE SET
                mode = EXCLUDED.mode,
                mx_hosts = EXCLUDED.mx_hosts,
                max_age = EXCLUDED.max_age,
                updated_at = NOW()
             RETURNING *",
        )
        .bind(&key)
        .bind(policy.mode.as_str())
        .bind(&policy.mx_hosts)
        .bind(policy.max_age as i64)
        .fetch_one(&self.pool)
        .await
        .map_err(map_db_err)?;
        Ok(MtaStsPolicy {
            domain: row.get("domain"),
            mode: policy.mode,
            mx_hosts: row.get("mx_hosts"),
            max_age: row.get::<i64, _>("max_age") as u64,
            updated_at: row.get("updated_at"),
        })
    }

    async fn list_spam_settings(&self) -> Result<Vec<SpamSettings>> {
        let rows = sqlx::query("SELECT payload FROM spam_settings ORDER BY scope")
            .fetch_all(&self.pool)
            .await
            .map_err(map_db_err)?;
        rows.iter()
            .map(|r| {
                serde_json::from_value(r.get::<serde_json::Value, _>("payload"))
                    .map_err(|e| MailoxError::Database(format!("spam_settings payload: {e}")))
            })
            .collect()
    }

    async fn get_spam_settings(&self, scope: &str) -> Result<Option<SpamSettings>> {
        let key = scope.trim().to_ascii_lowercase();
        let row = sqlx::query("SELECT payload FROM spam_settings WHERE scope = $1")
            .bind(&key)
            .fetch_optional(&self.pool)
            .await
            .map_err(map_db_err)?;
        row.map(|r| {
            serde_json::from_value(r.get::<serde_json::Value, _>("payload"))
                .map_err(|e| MailoxError::Database(format!("spam_settings payload: {e}")))
        })
        .transpose()
    }

    async fn upsert_spam_settings(&self, item: SpamSettings) -> Result<SpamSettings> {
        item.validate()?;
        let mut stored = item;
        stored.scope = stored.scope.trim().to_ascii_lowercase();
        let payload = serde_json::to_value(&stored)
            .map_err(|e| MailoxError::Database(format!("spam_settings payload: {e}")))?;
        sqlx::query(
            "INSERT INTO spam_settings (scope, payload, updated_at) VALUES ($1, $2, NOW())
             ON CONFLICT (scope) DO UPDATE SET payload = EXCLUDED.payload, updated_at = NOW()",
        )
        .bind(&stored.scope)
        .bind(payload)
        .execute(&self.pool)
        .await
        .map_err(map_db_err)?;
        Ok(stored)
    }

    async fn delete_spam_settings(&self, scope: &str) -> Result<bool> {
        let key = scope.trim().to_ascii_lowercase();
        let res = sqlx::query("DELETE FROM spam_settings WHERE scope = $1")
            .bind(&key)
            .execute(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(res.rows_affected() > 0)
    }

    async fn list_mailbox_templates(&self) -> Result<Vec<MailboxTemplate>> {
        let rows = sqlx::query("SELECT payload FROM mailbox_templates ORDER BY name")
            .fetch_all(&self.pool)
            .await
            .map_err(map_db_err)?;
        rows.iter()
            .map(|r| {
                serde_json::from_value(r.get::<serde_json::Value, _>("payload"))
                    .map_err(|e| MailoxError::Database(format!("mailbox_templates payload: {e}")))
            })
            .collect()
    }

    async fn get_mailbox_template(&self, id: Uuid) -> Result<Option<MailboxTemplate>> {
        let row = sqlx::query("SELECT payload FROM mailbox_templates WHERE id = $1")
            .bind(id)
            .fetch_optional(&self.pool)
            .await
            .map_err(map_db_err)?;
        row.map(|r| {
            serde_json::from_value(r.get::<serde_json::Value, _>("payload"))
                .map_err(|e| MailoxError::Database(format!("mailbox_templates payload: {e}")))
        })
        .transpose()
    }

    async fn save_mailbox_template(&self, item: MailboxTemplate) -> Result<MailboxTemplate> {
        let payload = serde_json::to_value(&item)
            .map_err(|e| MailoxError::Database(format!("mailbox_templates payload: {e}")))?;
        sqlx::query(
            "INSERT INTO mailbox_templates (id, name, payload, updated_at)
             VALUES ($1, $2, $3, NOW())
             ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name,
                payload = EXCLUDED.payload, updated_at = NOW()",
        )
        .bind(item.id)
        .bind(&item.name)
        .bind(payload)
        .execute(&self.pool)
        .await
        .map_err(map_db_err)?;
        Ok(item)
    }

    async fn delete_mailbox_template(&self, id: Uuid) -> Result<bool> {
        let res = sqlx::query("DELETE FROM mailbox_templates WHERE id = $1")
            .bind(id)
            .execute(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(res.rows_affected() > 0)
    }

    async fn list_sync_jobs(&self) -> Result<Vec<SyncJob>> {
        let rows = sqlx::query("SELECT payload FROM sync_jobs ORDER BY mailbox")
            .fetch_all(&self.pool)
            .await
            .map_err(map_db_err)?;
        rows.iter()
            .map(|r| sync_job_from_payload(r.get::<serde_json::Value, _>("payload")))
            .collect()
    }

    async fn get_sync_job(&self, id: Uuid) -> Result<Option<SyncJob>> {
        let row = sqlx::query("SELECT payload FROM sync_jobs WHERE id = $1")
            .bind(id)
            .fetch_optional(&self.pool)
            .await
            .map_err(map_db_err)?;
        row.map(|r| sync_job_from_payload(r.get::<serde_json::Value, _>("payload")))
            .transpose()
    }

    async fn save_sync_job(&self, item: SyncJob) -> Result<SyncJob> {
        let payload = sync_job_to_payload(&item)?;
        let status = serde_json::to_value(item.status)
            .ok()
            .and_then(|v| v.as_str().map(str::to_string))
            .unwrap_or_else(|| "idle".into());
        sqlx::query(
            "INSERT INTO sync_jobs (id, mailbox, status, payload, updated_at)
             VALUES ($1, $2, $3, $4, NOW())
             ON CONFLICT (id) DO UPDATE SET mailbox = EXCLUDED.mailbox,
                status = EXCLUDED.status, payload = EXCLUDED.payload, updated_at = NOW()",
        )
        .bind(item.id)
        .bind(&item.mailbox)
        .bind(&status)
        .bind(payload)
        .execute(&self.pool)
        .await
        .map_err(map_db_err)?;
        Ok(item)
    }

    async fn delete_sync_job(&self, id: Uuid) -> Result<bool> {
        let res = sqlx::query("DELETE FROM sync_jobs WHERE id = $1")
            .bind(id)
            .execute(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(res.rows_affected() > 0)
    }
}

/// Serialize a sync job for storage. The encrypted source password is
/// `skip_serializing` on the model (so the API can never leak it), so
/// storage re-attaches it explicitly under a storage-only key.
fn sync_job_to_payload(item: &SyncJob) -> Result<serde_json::Value> {
    let mut payload = serde_json::to_value(item)
        .map_err(|e| MailoxError::Database(format!("sync_jobs payload: {e}")))?;
    if let Some(obj) = payload.as_object_mut() {
        if let Some(enc) = item.source_password_encrypted.as_ref() {
            obj.insert(
                "_source_password_encrypted".into(),
                serde_json::Value::String(enc.clone()),
            );
        }
        if let Some(enc) = item.dest_password_encrypted.as_ref() {
            obj.insert(
                "_dest_password_encrypted".into(),
                serde_json::Value::String(enc.clone()),
            );
        }
    }
    Ok(payload)
}

fn sync_job_from_payload(mut payload: serde_json::Value) -> Result<SyncJob> {
    let (encrypted, dest_encrypted) = match payload.as_object_mut() {
        Some(obj) => (
            obj.remove("_source_password_encrypted")
                .and_then(|v| v.as_str().map(str::to_string)),
            obj.remove("_dest_password_encrypted")
                .and_then(|v| v.as_str().map(str::to_string)),
        ),
        None => (None, None),
    };
    let mut job: SyncJob = serde_json::from_value(payload)
        .map_err(|e| MailoxError::Database(format!("sync_jobs payload: {e}")))?;
    job.source_password_encrypted = encrypted;
    job.has_stored_password = job.source_password_encrypted.is_some();
    job.dest_password_encrypted = dest_encrypted;
    job.has_stored_dest_password = job.dest_password_encrypted.is_some();
    Ok(job)
}
