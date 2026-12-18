use std::collections::HashMap;
use std::sync::RwLock;

use async_trait::async_trait;
use chrono::{DateTime, Utc};
use mailox_core::{
    models::{
        validate_domain_name, validate_local_part, AdminUser, Alias, ApiKey, AuditLogEntry,
        CreateAlias, CreateDomain, CreateMailbox, DkimKey, Domain, Mailbox, QuarantineItem,
        Session,
    },
    MailoxError, Result,
};
use uuid::Uuid;

use crate::repository::MailoxRepository;

#[derive(Default)]
struct StoreState {
    domains: HashMap<String, Domain>,
    mailboxes: HashMap<String, Mailbox>,
    aliases: HashMap<Uuid, Alias>,
    dkim_keys: HashMap<Uuid, DkimKey>,
    quarantine: HashMap<Uuid, QuarantineItem>,
    admins: HashMap<String, AdminUser>,
    api_keys: HashMap<String, ApiKey>,
    sessions: HashMap<String, Session>,
    audit_logs: Vec<AuditLogEntry>,
}

/// Thread-safe in-memory repository for unit/integration tests and `--in-memory` local runs.
#[derive(Default)]
pub struct InMemoryRepository {
    state: RwLock<StoreState>,
}

impl InMemoryRepository {
    pub fn new() -> Self {
        Self::default()
    }
}

#[async_trait]
impl MailoxRepository for InMemoryRepository {
    async fn ping(&self) -> Result<()> {
        Ok(())
    }

    async fn list_domains(&self) -> Result<Vec<Domain>> {
        let guard = self
            .state
            .read()
            .map_err(|_| MailoxError::Internal("lock poisoned".into()))?;
        let mut items: Vec<Domain> = guard.domains.values().cloned().collect();
        items.sort_by(|a, b| a.domain.cmp(&b.domain));
        Ok(items)
    }

    async fn get_domain(&self, domain: &str) -> Result<Option<Domain>> {
        let key = domain.trim().to_ascii_lowercase();
        let guard = self
            .state
            .read()
            .map_err(|_| MailoxError::Internal("lock poisoned".into()))?;
        Ok(guard.domains.get(&key).cloned())
    }

    async fn create_domain(&self, input: CreateDomain) -> Result<Domain> {
        let normalized = validate_domain_name(&input.domain)?;
        let mut guard = self
            .state
            .write()
            .map_err(|_| MailoxError::Internal("lock poisoned".into()))?;
        if guard.domains.contains_key(&normalized) {
            return Err(MailoxError::Conflict(format!(
                "domain '{normalized}' already exists"
            )));
        }
        let now = Utc::now();
        let record = Domain {
            domain: normalized.clone(),
            description: input.description,
            max_aliases: input.max_aliases,
            max_mailboxes: input.max_mailboxes,
            default_mailbox_quota_bytes: input.default_mailbox_quota_bytes,
            max_domain_quota_bytes: input.max_domain_quota_bytes,
            backup_mx: input.backup_mx,
            relay_all_recipients: input.relay_all_recipients,
            active: input.active,
            created_at: now,
            updated_at: now,
        };
        guard.domains.insert(normalized, record.clone());
        Ok(record)
    }

    async fn delete_domain(&self, domain: &str) -> Result<bool> {
        let key = domain.trim().to_ascii_lowercase();
        let mut guard = self
            .state
            .write()
            .map_err(|_| MailoxError::Internal("lock poisoned".into()))?;
        let removed = guard.domains.remove(&key).is_some();
        if removed {
            guard.mailboxes.retain(|_, m| m.domain != key);
            guard.aliases.retain(|_, a| a.domain != key);
            guard.dkim_keys.retain(|_, k| k.domain != key);
        }
        Ok(removed)
    }

    async fn list_mailboxes(&self, domain: Option<&str>) -> Result<Vec<Mailbox>> {
        let filter = domain.map(|d| d.trim().to_ascii_lowercase());
        let guard = self
            .state
            .read()
            .map_err(|_| MailoxError::Internal("lock poisoned".into()))?;
        let mut items: Vec<Mailbox> = guard
            .mailboxes
            .values()
            .filter(|m| filter.as_ref().map_or(true, |d| &m.domain == d))
            .cloned()
            .collect();
        items.sort_by(|a, b| a.username.cmp(&b.username));
        Ok(items)
    }

    async fn get_mailbox(&self, email: &str) -> Result<Option<Mailbox>> {
        let key = email.trim().to_ascii_lowercase();
        let guard = self
            .state
            .read()
            .map_err(|_| MailoxError::Internal("lock poisoned".into()))?;
        Ok(guard.mailboxes.get(&key).cloned())
    }

    async fn create_mailbox(&self, input: CreateMailbox, password_hash: String) -> Result<Mailbox> {
        let local_part = validate_local_part(&input.local_part)?;
        let domain = validate_domain_name(&input.domain)?;
        let username = format!("{local_part}@{domain}");

        let mut guard = self
            .state
            .write()
            .map_err(|_| MailoxError::Internal("lock poisoned".into()))?;
        if !guard.domains.contains_key(&domain) {
            return Err(MailoxError::NotFound(format!(
                "domain '{domain}' does not exist"
            )));
        }
        if guard.mailboxes.contains_key(&username) {
            return Err(MailoxError::Conflict(format!(
                "mailbox '{username}' already exists"
            )));
        }
        let now = Utc::now();
        let record = Mailbox {
            username: username.clone(),
            local_part,
            domain,
            display_name: input.display_name,
            password_hash,
            quota_bytes: input.quota_bytes,
            used_bytes: 0,
            active: input.active,
            force_pw_update: false,
            imap_access: true,
            pop3_access: true,
            smtp_access: true,
            sieve_access: true,
            dav_access: true,
            created_at: now,
            updated_at: now,
        };
        guard.mailboxes.insert(username, record.clone());
        Ok(record)
    }

    async fn delete_mailbox(&self, email: &str) -> Result<bool> {
        let key = email.trim().to_ascii_lowercase();
        let mut guard = self
            .state
            .write()
            .map_err(|_| MailoxError::Internal("lock poisoned".into()))?;
        Ok(guard.mailboxes.remove(&key).is_some())
    }

    async fn list_aliases(&self, domain: Option<&str>) -> Result<Vec<Alias>> {
        let filter = domain.map(|d| d.trim().to_ascii_lowercase());
        let guard = self
            .state
            .read()
            .map_err(|_| MailoxError::Internal("lock poisoned".into()))?;
        let mut items: Vec<Alias> = guard
            .aliases
            .values()
            .filter(|a| filter.as_ref().map_or(true, |d| &a.domain == d))
            .cloned()
            .collect();
        items.sort_by(|a, b| a.address.cmp(&b.address));
        Ok(items)
    }

    async fn create_alias(&self, input: CreateAlias) -> Result<Alias> {
        let domain = validate_domain_name(&input.domain)?;
        let address = input.address.trim().to_ascii_lowercase();
        if address.is_empty() || !address.contains('@') {
            return Err(MailoxError::Validation(format!(
                "invalid alias address: '{address}'"
            )));
        }
        if input.goto.is_empty() {
            return Err(MailoxError::Validation(
                "alias 'goto' must contain at least one destination".into(),
            ));
        }

        let mut guard = self
            .state
            .write()
            .map_err(|_| MailoxError::Internal("lock poisoned".into()))?;
        if !guard.domains.contains_key(&domain) {
            return Err(MailoxError::NotFound(format!(
                "domain '{domain}' does not exist"
            )));
        }
        if guard.aliases.values().any(|a| a.address == address) {
            return Err(MailoxError::Conflict(format!(
                "alias '{address}' already exists"
            )));
        }

        let now = Utc::now();
        let is_catch_all = address.starts_with('@');
        let record = Alias {
            id: Uuid::new_v4(),
            address,
            goto: input.goto,
            domain,
            active: input.active,
            is_catch_all,
            created_at: now,
            updated_at: now,
        };
        guard.aliases.insert(record.id, record.clone());
        Ok(record)
    }

    async fn delete_alias(&self, id: Uuid) -> Result<bool> {
        let mut guard = self
            .state
            .write()
            .map_err(|_| MailoxError::Internal("lock poisoned".into()))?;
        Ok(guard.aliases.remove(&id).is_some())
    }

    async fn list_dkim_keys(&self, domain: &str) -> Result<Vec<DkimKey>> {
        let key = domain.trim().to_ascii_lowercase();
        let guard = self
            .state
            .read()
            .map_err(|_| MailoxError::Internal("lock poisoned".into()))?;
        let mut items: Vec<DkimKey> = guard
            .dkim_keys
            .values()
            .filter(|k| k.domain == key)
            .cloned()
            .collect();
        items.sort_by(|a, b| a.selector.cmp(&b.selector));
        Ok(items)
    }

    async fn save_dkim_key(&self, key: DkimKey) -> Result<DkimKey> {
        let mut guard = self
            .state
            .write()
            .map_err(|_| MailoxError::Internal("lock poisoned".into()))?;
        if !guard.domains.contains_key(&key.domain) {
            return Err(MailoxError::NotFound(format!(
                "domain '{}' does not exist",
                key.domain
            )));
        }
        guard.dkim_keys.retain(|_, existing| {
            !(existing.domain == key.domain && existing.selector == key.selector)
        });
        guard.dkim_keys.insert(key.id, key.clone());
        Ok(key)
    }

    async fn list_quarantine(&self) -> Result<Vec<QuarantineItem>> {
        let guard = self
            .state
            .read()
            .map_err(|_| MailoxError::Internal("lock poisoned".into()))?;
        let mut items: Vec<QuarantineItem> = guard.quarantine.values().cloned().collect();
        items.sort_by_key(|a| std::cmp::Reverse(a.created_at));
        Ok(items)
    }

    async fn add_quarantine_item(&self, item: QuarantineItem) -> Result<QuarantineItem> {
        let mut guard = self
            .state
            .write()
            .map_err(|_| MailoxError::Internal("lock poisoned".into()))?;
        guard.quarantine.insert(item.id, item.clone());
        Ok(item)
    }

    async fn mark_quarantine_released(&self, id: Uuid) -> Result<Option<QuarantineItem>> {
        let mut guard = self
            .state
            .write()
            .map_err(|_| MailoxError::Internal("lock poisoned".into()))?;
        if let Some(item) = guard.quarantine.get_mut(&id) {
            item.released = true;
            return Ok(Some(item.clone()));
        }
        Ok(None)
    }

    async fn delete_quarantine_item(&self, id: Uuid) -> Result<bool> {
        let mut guard = self
            .state
            .write()
            .map_err(|_| MailoxError::Internal("lock poisoned".into()))?;
        Ok(guard.quarantine.remove(&id).is_some())
    }

    async fn purge_quarantine_older_than(&self, cutoff: DateTime<Utc>) -> Result<u64> {
        let mut guard = self
            .state
            .write()
            .map_err(|_| MailoxError::Internal("lock poisoned".into()))?;
        let before = guard.quarantine.len();
        guard.quarantine.retain(|_, item| item.created_at >= cutoff);
        Ok((before - guard.quarantine.len()) as u64)
    }

    async fn upsert_admin(&self, admin: AdminUser) -> Result<AdminUser> {
        let mut guard = self
            .state
            .write()
            .map_err(|_| MailoxError::Internal("lock poisoned".into()))?;
        guard.admins.insert(admin.username.clone(), admin.clone());
        Ok(admin)
    }

    async fn get_admin(&self, username: &str) -> Result<Option<AdminUser>> {
        let guard = self
            .state
            .read()
            .map_err(|_| MailoxError::Internal("lock poisoned".into()))?;
        Ok(guard.admins.get(username).cloned())
    }

    async fn save_api_key(&self, key: ApiKey) -> Result<ApiKey> {
        let mut guard = self
            .state
            .write()
            .map_err(|_| MailoxError::Internal("lock poisoned".into()))?;
        guard.api_keys.insert(key.key_hash.clone(), key.clone());
        Ok(key)
    }

    async fn find_api_key_by_hash(&self, key_hash: &str) -> Result<Option<ApiKey>> {
        let guard = self
            .state
            .read()
            .map_err(|_| MailoxError::Internal("lock poisoned".into()))?;
        Ok(guard.api_keys.get(key_hash).cloned())
    }

    async fn save_session(&self, session: Session) -> Result<Session> {
        let mut guard = self
            .state
            .write()
            .map_err(|_| MailoxError::Internal("lock poisoned".into()))?;
        guard
            .sessions
            .insert(session.token_hash.clone(), session.clone());
        Ok(session)
    }

    async fn find_session_by_hash(&self, token_hash: &str) -> Result<Option<Session>> {
        let guard = self
            .state
            .read()
            .map_err(|_| MailoxError::Internal("lock poisoned".into()))?;
        Ok(guard.sessions.get(token_hash).cloned())
    }

    async fn purge_expired_sessions(&self, now: DateTime<Utc>) -> Result<u64> {
        let mut guard = self
            .state
            .write()
            .map_err(|_| MailoxError::Internal("lock poisoned".into()))?;
        let before = guard.sessions.len();
        guard.sessions.retain(|_, s| s.expires_at > now);
        Ok((before - guard.sessions.len()) as u64)
    }

    async fn append_audit_log(&self, entry: AuditLogEntry) -> Result<()> {
        let mut guard = self
            .state
            .write()
            .map_err(|_| MailoxError::Internal("lock poisoned".into()))?;
        guard.audit_logs.push(entry);
        Ok(())
    }

    async fn list_audit_logs(&self, limit: usize) -> Result<Vec<AuditLogEntry>> {
        let guard = self
            .state
            .read()
            .map_err(|_| MailoxError::Internal("lock poisoned".into()))?;
        let mut items: Vec<AuditLogEntry> =
            guard.audit_logs.iter().rev().take(limit).cloned().collect();
        items.sort_by_key(|a| std::cmp::Reverse(a.created_at));
        Ok(items)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use mailox_core::password::hash_password;

    #[tokio::test]
    async fn domain_and_mailbox_lifecycle() {
        let repo = InMemoryRepository::new();
        let domain = repo
            .create_domain(CreateDomain {
                domain: "Example.ORG".into(),
                description: "Primary".into(),
                max_aliases: 100,
                max_mailboxes: 20,
                default_mailbox_quota_bytes: 1024 * 1024 * 1024,
                max_domain_quota_bytes: 10 * 1024 * 1024 * 1024,
                backup_mx: false,
                relay_all_recipients: false,
                active: true,
            })
            .await
            .expect("create domain");
        assert_eq!(domain.domain, "example.org");

        let pw_hash = hash_password("StrongPassword!99").expect("hash");
        let mb = repo
            .create_mailbox(
                CreateMailbox {
                    local_part: "alice".into(),
                    domain: "example.org".into(),
                    display_name: "Alice".into(),
                    password: String::new(),
                    quota_bytes: 1024 * 1024 * 512,
                    active: true,
                },
                pw_hash,
            )
            .await
            .expect("create mailbox");
        assert_eq!(mb.username, "alice@example.org");

        assert!(repo.delete_domain("example.org").await.expect("delete"));
        assert!(repo
            .get_mailbox("alice@example.org")
            .await
            .expect("get")
            .is_none());
    }
}
