use std::time::Duration;

use async_trait::async_trait;
use chrono::{DateTime, Utc};
use mailox_core::{
    config::DatabaseConfig,
    models::{
        validate_domain_name, validate_local_part, AdminRole, AdminUser, Alias, ApiKey,
        AuditLogEntry, CreateAlias, CreateDomain, CreateMailbox, DkimAlgorithm, DkimKey, Domain,
        Mailbox, QuarantineItem, Session,
    },
    MailoxError, Result,
};
use sqlx::{postgres::PgPoolOptions, PgPool, Row};
use uuid::Uuid;

use crate::repository::MailoxRepository;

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
        created_at: row.get("created_at"),
        updated_at: row.get("updated_at"),
    }
}

fn row_to_dkim(row: &sqlx::postgres::PgRow) -> DkimKey {
    let alg: String = row.get("algorithm");
    let algorithm = if alg == "rsa2048" {
        DkimAlgorithm::Rsa2048
    } else {
        DkimAlgorithm::Ed25519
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
        created_at: row.get("created_at"),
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
        let rows = sqlx::query("SELECT * FROM domains ORDER BY domain ASC")
            .fetch_all(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(rows.iter().map(row_to_domain).collect())
    }

    async fn get_domain(&self, domain: &str) -> Result<Option<Domain>> {
        let key = domain.trim().to_ascii_lowercase();
        let row = sqlx::query("SELECT * FROM domains WHERE domain = $1")
            .bind(key)
            .fetch_optional(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(row.as_ref().map(row_to_domain))
    }

    async fn create_domain(&self, input: CreateDomain) -> Result<Domain> {
        let normalized = validate_domain_name(&input.domain)?;
        let row = sqlx::query(
            "INSERT INTO domains (domain, description, max_aliases, max_mailboxes, default_mailbox_quota_bytes, max_domain_quota_bytes, backup_mx, relay_all_recipients, active)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
             RETURNING *",
        )
        .bind(normalized)
        .bind(input.description)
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

    async fn delete_domain(&self, domain: &str) -> Result<bool> {
        let key = domain.trim().to_ascii_lowercase();
        let res = sqlx::query("DELETE FROM domains WHERE domain = $1")
            .bind(key)
            .execute(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(res.rows_affected() > 0)
    }

    async fn list_mailboxes(&self, domain: Option<&str>) -> Result<Vec<Mailbox>> {
        let rows = if let Some(d) = domain {
            sqlx::query("SELECT * FROM mailboxes WHERE domain = $1 ORDER BY username ASC")
                .bind(d.trim().to_ascii_lowercase())
                .fetch_all(&self.pool)
                .await
                .map_err(map_db_err)?
        } else {
            sqlx::query("SELECT * FROM mailboxes ORDER BY username ASC")
                .fetch_all(&self.pool)
                .await
                .map_err(map_db_err)?
        };
        Ok(rows.iter().map(row_to_mailbox).collect())
    }

    async fn get_mailbox(&self, email: &str) -> Result<Option<Mailbox>> {
        let key = email.trim().to_ascii_lowercase();
        let row = sqlx::query("SELECT * FROM mailboxes WHERE username = $1")
            .bind(key)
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
        .bind(username)
        .bind(local_part)
        .bind(domain)
        .bind(input.display_name)
        .bind(password_hash)
        .bind(input.quota_bytes)
        .bind(input.active)
        .fetch_one(&self.pool)
        .await
        .map_err(map_db_err)?;
        Ok(row_to_mailbox(&row))
    }

    async fn delete_mailbox(&self, email: &str) -> Result<bool> {
        let key = email.trim().to_ascii_lowercase();
        let res = sqlx::query("DELETE FROM mailboxes WHERE username = $1")
            .bind(key)
            .execute(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(res.rows_affected() > 0)
    }

    async fn list_aliases(&self, domain: Option<&str>) -> Result<Vec<Alias>> {
        let rows = if let Some(d) = domain {
            sqlx::query("SELECT * FROM aliases WHERE domain = $1 ORDER BY address ASC")
                .bind(d.trim().to_ascii_lowercase())
                .fetch_all(&self.pool)
                .await
                .map_err(map_db_err)?
        } else {
            sqlx::query("SELECT * FROM aliases ORDER BY address ASC")
                .fetch_all(&self.pool)
                .await
                .map_err(map_db_err)?
        };
        Ok(rows.iter().map(row_to_alias).collect())
    }

    async fn create_alias(&self, input: CreateAlias) -> Result<Alias> {
        let domain = validate_domain_name(&input.domain)?;
        let address = input.address.trim().to_ascii_lowercase();
        let is_catch_all = address.starts_with('@');
        let row = sqlx::query(
            "INSERT INTO aliases (address, goto, domain, active, is_catch_all)
             VALUES ($1, $2, $3, $4, $5)
             RETURNING *",
        )
        .bind(address)
        .bind(input.goto)
        .bind(domain)
        .bind(input.active)
        .bind(is_catch_all)
        .fetch_one(&self.pool)
        .await
        .map_err(map_db_err)?;
        Ok(row_to_alias(&row))
    }

    async fn delete_alias(&self, id: Uuid) -> Result<bool> {
        let res = sqlx::query("DELETE FROM aliases WHERE id = $1")
            .bind(id)
            .execute(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(res.rows_affected() > 0)
    }

    async fn list_dkim_keys(&self, domain: &str) -> Result<Vec<DkimKey>> {
        let rows = sqlx::query("SELECT * FROM dkim_keys WHERE domain = $1 ORDER BY selector ASC")
            .bind(domain.trim().to_ascii_lowercase())
            .fetch_all(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(rows.iter().map(row_to_dkim).collect())
    }

    async fn save_dkim_key(&self, key: DkimKey) -> Result<DkimKey> {
        let alg = match key.algorithm {
            DkimAlgorithm::Ed25519 => "ed25519",
            DkimAlgorithm::Rsa2048 => "rsa2048",
        };
        let row = sqlx::query(
            "INSERT INTO dkim_keys (id, domain, selector, algorithm, private_key_pem, public_key_b64, dns_txt_record, active)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
             ON CONFLICT (domain, selector) DO UPDATE SET
               algorithm = EXCLUDED.algorithm,
               private_key_pem = EXCLUDED.private_key_pem,
               public_key_b64 = EXCLUDED.public_key_b64,
               dns_txt_record = EXCLUDED.dns_txt_record,
               active = EXCLUDED.active
             RETURNING *",
        )
        .bind(key.id)
        .bind(key.domain)
        .bind(key.selector)
        .bind(alg)
        .bind(key.private_key_pem)
        .bind(key.public_key_b64)
        .bind(key.dns_txt_record)
        .bind(key.active)
        .fetch_one(&self.pool)
        .await
        .map_err(map_db_err)?;
        Ok(row_to_dkim(&row))
    }

    async fn list_quarantine(&self) -> Result<Vec<QuarantineItem>> {
        let rows = sqlx::query("SELECT * FROM quarantine ORDER BY created_at DESC LIMIT 200")
            .fetch_all(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(rows.iter().map(row_to_quarantine).collect())
    }

    async fn add_quarantine_item(&self, item: QuarantineItem) -> Result<QuarantineItem> {
        let row = sqlx::query(
            "INSERT INTO quarantine (id, queue_id, sender, recipient, subject, spam_score, symbols, action, raw_size_bytes, released)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
             RETURNING *",
        )
        .bind(item.id)
        .bind(item.queue_id)
        .bind(item.sender)
        .bind(item.recipient)
        .bind(item.subject)
        .bind(item.spam_score)
        .bind(item.symbols)
        .bind(item.action)
        .bind(item.raw_size_bytes)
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

    async fn upsert_admin(&self, admin: AdminUser) -> Result<AdminUser> {
        let role = match admin.role {
            AdminRole::SuperAdmin => "super_admin",
            AdminRole::DomainAdmin => "domain_admin",
        };
        let row = sqlx::query(
            "INSERT INTO admins (username, password_hash, role, active)
             VALUES ($1, $2, $3, $4)
             ON CONFLICT (username) DO UPDATE SET
               password_hash = EXCLUDED.password_hash,
               role = EXCLUDED.role,
               active = EXCLUDED.active
             RETURNING *",
        )
        .bind(&admin.username)
        .bind(&admin.password_hash)
        .bind(role)
        .bind(admin.active)
        .fetch_one(&self.pool)
        .await
        .map_err(map_db_err)?;
        Ok(AdminUser {
            username: row.get("username"),
            password_hash: row.get("password_hash"),
            role: if row.get::<String, _>("role") == "domain_admin" {
                AdminRole::DomainAdmin
            } else {
                AdminRole::SuperAdmin
            },
            active: row.get("active"),
            created_at: row.get("created_at"),
        })
    }

    async fn get_admin(&self, username: &str) -> Result<Option<AdminUser>> {
        let row = sqlx::query("SELECT * FROM admins WHERE username = $1")
            .bind(username)
            .fetch_optional(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(row.map(|r| AdminUser {
            username: r.get("username"),
            password_hash: r.get("password_hash"),
            role: if r.get::<String, _>("role") == "domain_admin" {
                AdminRole::DomainAdmin
            } else {
                AdminRole::SuperAdmin
            },
            active: r.get("active"),
            created_at: r.get("created_at"),
        }))
    }

    async fn save_api_key(&self, key: ApiKey) -> Result<ApiKey> {
        let row = sqlx::query(
            "INSERT INTO api_keys (id, label, key_hash, owner_username, read_only, active, expires_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7)
             RETURNING *",
        )
        .bind(key.id)
        .bind(key.label)
        .bind(key.key_hash)
        .bind(key.owner_username)
        .bind(key.read_only)
        .bind(key.active)
        .bind(key.expires_at)
        .fetch_one(&self.pool)
        .await
        .map_err(map_db_err)?;
        Ok(ApiKey {
            id: row.get("id"),
            label: row.get("label"),
            key_hash: row.get("key_hash"),
            owner_username: row.get("owner_username"),
            read_only: row.get("read_only"),
            active: row.get("active"),
            created_at: row.get("created_at"),
            expires_at: row.get("expires_at"),
        })
    }

    async fn find_api_key_by_hash(&self, key_hash: &str) -> Result<Option<ApiKey>> {
        let row = sqlx::query("SELECT * FROM api_keys WHERE key_hash = $1 AND active = TRUE")
            .bind(key_hash)
            .fetch_optional(&self.pool)
            .await
            .map_err(map_db_err)?;
        Ok(row.map(|r| ApiKey {
            id: r.get("id"),
            label: r.get("label"),
            key_hash: r.get("key_hash"),
            owner_username: r.get("owner_username"),
            read_only: r.get("read_only"),
            active: r.get("active"),
            created_at: r.get("created_at"),
            expires_at: r.get("expires_at"),
        }))
    }

    async fn save_session(&self, session: Session) -> Result<Session> {
        let row = sqlx::query(
            "INSERT INTO sessions (id, token_hash, username, is_admin, expires_at)
             VALUES ($1, $2, $3, $4, $5)
             RETURNING *",
        )
        .bind(session.id)
        .bind(session.token_hash)
        .bind(session.username)
        .bind(session.is_admin)
        .bind(session.expires_at)
        .fetch_one(&self.pool)
        .await
        .map_err(map_db_err)?;
        Ok(Session {
            id: row.get("id"),
            token_hash: row.get("token_hash"),
            username: row.get("username"),
            is_admin: row.get("is_admin"),
            created_at: row.get("created_at"),
            expires_at: row.get("expires_at"),
        })
    }

    async fn find_session_by_hash(&self, token_hash: &str) -> Result<Option<Session>> {
        let row =
            sqlx::query("SELECT * FROM sessions WHERE token_hash = $1 AND expires_at > NOW()")
                .bind(token_hash)
                .fetch_optional(&self.pool)
                .await
                .map_err(map_db_err)?;
        Ok(row.map(|r| Session {
            id: r.get("id"),
            token_hash: r.get("token_hash"),
            username: r.get("username"),
            is_admin: r.get("is_admin"),
            created_at: r.get("created_at"),
            expires_at: r.get("expires_at"),
        }))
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
            "INSERT INTO audit_logs (id, actor, action, target, details, created_at)
             VALUES ($1, $2, $3, $4, $5, $6)",
        )
        .bind(entry.id)
        .bind(entry.actor)
        .bind(entry.action)
        .bind(entry.target)
        .bind(entry.details)
        .bind(entry.created_at)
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
}
