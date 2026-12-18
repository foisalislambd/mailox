use async_trait::async_trait;
use chrono::{DateTime, Utc};
use mailox_core::{
    models::{
        AdminUser, Alias, ApiKey, AuditLogEntry, CreateAlias, CreateDomain, CreateMailbox, DkimKey,
        Domain, Mailbox, QuarantineItem, Session,
    },
    Result,
};
use uuid::Uuid;

/// Storage abstraction implemented by PostgreSQL (`PgRepository`) and
/// the test/standalone in-memory backend (`InMemoryRepository`).
#[async_trait]
pub trait MailoxRepository: Send + Sync {
    async fn ping(&self) -> Result<()>;

    // Domains
    async fn list_domains(&self) -> Result<Vec<Domain>>;
    async fn get_domain(&self, domain: &str) -> Result<Option<Domain>>;
    async fn create_domain(&self, input: CreateDomain) -> Result<Domain>;
    async fn delete_domain(&self, domain: &str) -> Result<bool>;

    // Mailboxes
    async fn list_mailboxes(&self, domain: Option<&str>) -> Result<Vec<Mailbox>>;
    async fn get_mailbox(&self, email: &str) -> Result<Option<Mailbox>>;
    async fn create_mailbox(&self, input: CreateMailbox, password_hash: String) -> Result<Mailbox>;
    async fn delete_mailbox(&self, email: &str) -> Result<bool>;

    // Aliases
    async fn list_aliases(&self, domain: Option<&str>) -> Result<Vec<Alias>>;
    async fn create_alias(&self, input: CreateAlias) -> Result<Alias>;
    async fn delete_alias(&self, id: Uuid) -> Result<bool>;

    // DKIM Keys
    async fn list_dkim_keys(&self, domain: &str) -> Result<Vec<DkimKey>>;
    async fn save_dkim_key(&self, key: DkimKey) -> Result<DkimKey>;

    // Quarantine
    async fn list_quarantine(&self) -> Result<Vec<QuarantineItem>>;
    async fn add_quarantine_item(&self, item: QuarantineItem) -> Result<QuarantineItem>;
    async fn mark_quarantine_released(&self, id: Uuid) -> Result<Option<QuarantineItem>>;
    async fn delete_quarantine_item(&self, id: Uuid) -> Result<bool>;
    async fn purge_quarantine_older_than(&self, cutoff: DateTime<Utc>) -> Result<u64>;

    // Admins, API keys & sessions
    async fn upsert_admin(&self, admin: AdminUser) -> Result<AdminUser>;
    async fn get_admin(&self, username: &str) -> Result<Option<AdminUser>>;
    async fn save_api_key(&self, key: ApiKey) -> Result<ApiKey>;
    async fn find_api_key_by_hash(&self, key_hash: &str) -> Result<Option<ApiKey>>;
    async fn save_session(&self, session: Session) -> Result<Session>;
    async fn find_session_by_hash(&self, token_hash: &str) -> Result<Option<Session>>;
    async fn purge_expired_sessions(&self, now: DateTime<Utc>) -> Result<u64>;

    // Audit log
    async fn append_audit_log(&self, entry: AuditLogEntry) -> Result<()>;
    async fn list_audit_logs(&self, limit: usize) -> Result<Vec<AuditLogEntry>>;
}
