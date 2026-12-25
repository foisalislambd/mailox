use std::collections::HashMap;
use std::sync::RwLock;

use crate::core::{
    models::{
        validate_domain_name, validate_local_part, AdminUser, Alias, ApiKey, AppPassword,
        AuditLogEntry, BccMap, CreateAlias, CreateDomain, CreateMailbox, DkimKey, Domain,
        ForwardingHost, Mailbox, MtaStsPolicy, OAuth2AuthCode, OAuth2Client, OAuth2Token,
        QuarantineItem, RateLimitRule, RecipientMap, RelayHost, Session, SpamPolicy, TlsPolicy,
        TotpEnrollment, TransportMap, WebAuthnCredential,
    },
    MailoxError, Result,
};
use async_trait::async_trait;
use chrono::{DateTime, Utc};
use uuid::Uuid;

use crate::db::repository::MailoxRepository;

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
    app_passwords: HashMap<Uuid, AppPassword>,
    totp: HashMap<String, TotpEnrollment>,
    webauthn: HashMap<Uuid, WebAuthnCredential>,
    oauth2_clients: HashMap<String, OAuth2Client>,
    oauth2_codes: HashMap<String, OAuth2AuthCode>,
    oauth2_tokens: HashMap<Uuid, OAuth2Token>,
    transports: HashMap<Uuid, TransportMap>,
    relayhosts: HashMap<Uuid, RelayHost>,
    fwdhosts: HashMap<Uuid, ForwardingHost>,
    tls_policies: HashMap<Uuid, TlsPolicy>,
    bcc_maps: HashMap<Uuid, BccMap>,
    recipient_maps: HashMap<Uuid, RecipientMap>,
    spam_policies: HashMap<Uuid, SpamPolicy>,
    ratelimits: HashMap<String, RateLimitRule>,
    mta_sts: HashMap<String, MtaStsPolicy>,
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

    fn read_state(&self) -> Result<std::sync::RwLockReadGuard<'_, StoreState>> {
        self.state
            .read()
            .map_err(|_| MailoxError::Internal("lock poisoned".into()))
    }

    fn write_state(&self) -> Result<std::sync::RwLockWriteGuard<'_, StoreState>> {
        self.state
            .write()
            .map_err(|_| MailoxError::Internal("lock poisoned".into()))
    }
}

#[async_trait]
impl MailoxRepository for InMemoryRepository {
    async fn ping(&self) -> Result<()> {
        Ok(())
    }

    async fn list_domains(&self) -> Result<Vec<Domain>> {
        let guard = self.read_state()?;
        let mut items: Vec<Domain> = guard.domains.values().cloned().collect();
        items.sort_by(|a, b| a.domain.cmp(&b.domain));
        Ok(items)
    }

    async fn get_domain(&self, domain: &str) -> Result<Option<Domain>> {
        let key = domain.trim().to_ascii_lowercase();
        Ok(self.read_state()?.domains.get(&key).cloned())
    }

    async fn create_domain(&self, input: CreateDomain) -> Result<Domain> {
        let normalized = validate_domain_name(&input.domain)?;
        let mut guard = self.write_state()?;
        if guard.domains.contains_key(&normalized) {
            return Err(MailoxError::Conflict(format!(
                "domain '{normalized}' already exists"
            )));
        }
        let now = Utc::now();
        let domain = Domain {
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
        guard.domains.insert(normalized, domain.clone());
        Ok(domain)
    }

    async fn delete_domain(&self, domain: &str) -> Result<bool> {
        let key = domain.trim().to_ascii_lowercase();
        let mut guard = self.write_state()?;
        let existed = guard.domains.remove(&key).is_some();
        if existed {
            guard.mailboxes.retain(|_, m| m.domain != key);
            guard.aliases.retain(|_, a| a.domain != key);
            guard.dkim_keys.retain(|_, k| k.domain != key);
        }
        Ok(existed)
    }

    async fn list_mailboxes(&self, domain: Option<&str>) -> Result<Vec<Mailbox>> {
        let guard = self.read_state()?;
        let filter = domain.map(|d| d.trim().to_ascii_lowercase());
        let mut items: Vec<Mailbox> = guard
            .mailboxes
            .values()
            .filter(|m| filter.as_ref().map_or(true, |f| &m.domain == f))
            .cloned()
            .collect();
        items.sort_by(|a, b| a.username.cmp(&b.username));
        Ok(items)
    }

    async fn get_mailbox(&self, email: &str) -> Result<Option<Mailbox>> {
        let key = email.trim().to_ascii_lowercase();
        Ok(self.read_state()?.mailboxes.get(&key).cloned())
    }

    async fn create_mailbox(&self, input: CreateMailbox, password_hash: String) -> Result<Mailbox> {
        let local_part = validate_local_part(&input.local_part)?;
        let domain = validate_domain_name(&input.domain)?;
        let username = format!("{local_part}@{domain}");

        let mut guard = self.write_state()?;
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
        let mailbox = Mailbox {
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
        guard.mailboxes.insert(username, mailbox.clone());
        Ok(mailbox)
    }

    async fn update_mailbox_usage(&self, email: &str, used_bytes: i64) -> Result<bool> {
        let key = email.trim().to_ascii_lowercase();
        let mut guard = self.write_state()?;
        if let Some(mb) = guard.mailboxes.get_mut(&key) {
            mb.used_bytes = used_bytes.max(0);
            mb.updated_at = Utc::now();
            return Ok(true);
        }
        Ok(false)
    }

    async fn delete_mailbox(&self, email: &str) -> Result<bool> {
        let key = email.trim().to_ascii_lowercase();
        Ok(self.write_state()?.mailboxes.remove(&key).is_some())
    }

    async fn update_mailbox_password(&self, email: &str, password_hash: &str) -> Result<bool> {
        let key = email.trim().to_ascii_lowercase();
        let mut guard = self.write_state()?;
        match guard.mailboxes.get_mut(&key) {
            Some(m) => {
                m.password_hash = password_hash.to_string();
                m.force_pw_update = false;
                Ok(true)
            }
            None => Ok(false),
        }
    }

    async fn list_aliases(&self, domain: Option<&str>) -> Result<Vec<Alias>> {
        let guard = self.read_state()?;
        let filter = domain.map(|d| d.trim().to_ascii_lowercase());
        let mut items: Vec<Alias> = guard
            .aliases
            .values()
            .filter(|a| filter.as_ref().map_or(true, |f| &a.domain == f))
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
                "invalid alias address: '{}'",
                input.address
            )));
        }
        if input.goto.is_empty() {
            return Err(MailoxError::Validation(
                "alias 'goto' must have at least one target".into(),
            ));
        }

        let mut guard = self.write_state()?;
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

        let is_catch_all = address.starts_with('@');
        let now = Utc::now();
        let alias = Alias {
            id: Uuid::new_v4(),
            address,
            goto: input.goto,
            domain,
            active: input.active,
            is_catch_all,
            created_at: now,
            updated_at: now,
        };
        guard.aliases.insert(alias.id, alias.clone());
        Ok(alias)
    }

    async fn delete_alias(&self, id: Uuid) -> Result<bool> {
        Ok(self.write_state()?.aliases.remove(&id).is_some())
    }

    async fn list_dkim_keys(&self, domain: &str) -> Result<Vec<DkimKey>> {
        let key = domain.trim().to_ascii_lowercase();
        let guard = self.read_state()?;
        let mut items: Vec<DkimKey> = guard
            .dkim_keys
            .values()
            .filter(|k| k.domain == key)
            .cloned()
            .collect();
        items.sort_by_key(|a| std::cmp::Reverse(a.created_at));
        Ok(items)
    }

    async fn save_dkim_key(&self, key: DkimKey) -> Result<DkimKey> {
        let mut guard = self.write_state()?;
        if !guard.domains.contains_key(&key.domain) {
            return Err(MailoxError::NotFound(format!(
                "domain '{}' does not exist",
                key.domain
            )));
        }
        guard.dkim_keys.insert(key.id, key.clone());
        Ok(key)
    }

    async fn deactivate_dkim_keys(&self, domain: &str) -> Result<u64> {
        let key = domain.trim().to_ascii_lowercase();
        let mut guard = self.write_state()?;
        let mut count = 0u64;
        for item in guard.dkim_keys.values_mut() {
            if item.domain == key && item.active {
                item.active = false;
                count += 1;
            }
        }
        Ok(count)
    }

    async fn list_quarantine(&self) -> Result<Vec<QuarantineItem>> {
        let guard = self.read_state()?;
        let mut items: Vec<QuarantineItem> = guard.quarantine.values().cloned().collect();
        items.sort_by_key(|a| std::cmp::Reverse(a.created_at));
        Ok(items)
    }

    async fn get_quarantine_item(&self, id: Uuid) -> Result<Option<QuarantineItem>> {
        Ok(self.read_state()?.quarantine.get(&id).cloned())
    }

    async fn add_quarantine_item(&self, item: QuarantineItem) -> Result<QuarantineItem> {
        let mut guard = self.write_state()?;
        guard.quarantine.insert(item.id, item.clone());
        Ok(item)
    }

    async fn mark_quarantine_released(&self, id: Uuid) -> Result<Option<QuarantineItem>> {
        let mut guard = self.write_state()?;
        if let Some(item) = guard.quarantine.get_mut(&id) {
            item.released = true;
            return Ok(Some(item.clone()));
        }
        Ok(None)
    }

    async fn delete_quarantine_item(&self, id: Uuid) -> Result<bool> {
        Ok(self.write_state()?.quarantine.remove(&id).is_some())
    }

    async fn purge_quarantine_older_than(&self, cutoff: DateTime<Utc>) -> Result<u64> {
        let mut guard = self.write_state()?;
        let before = guard.quarantine.len();
        guard.quarantine.retain(|_, q| q.created_at >= cutoff);
        Ok((before - guard.quarantine.len()) as u64)
    }

    async fn list_admins(&self) -> Result<Vec<AdminUser>> {
        let guard = self.read_state()?;
        let mut items: Vec<AdminUser> = guard.admins.values().cloned().collect();
        items.sort_by(|a, b| a.username.cmp(&b.username));
        Ok(items)
    }

    async fn upsert_admin(&self, admin: AdminUser) -> Result<AdminUser> {
        let mut guard = self.write_state()?;
        guard.admins.insert(admin.username.clone(), admin.clone());
        Ok(admin)
    }

    async fn get_admin(&self, username: &str) -> Result<Option<AdminUser>> {
        Ok(self.read_state()?.admins.get(username).cloned())
    }

    async fn delete_admin(&self, username: &str) -> Result<bool> {
        Ok(self.write_state()?.admins.remove(username).is_some())
    }

    async fn save_api_key(&self, key: ApiKey) -> Result<ApiKey> {
        let mut guard = self.write_state()?;
        guard.api_keys.insert(key.key_hash.clone(), key.clone());
        Ok(key)
    }

    async fn find_api_key_by_hash(&self, key_hash: &str) -> Result<Option<ApiKey>> {
        Ok(self.read_state()?.api_keys.get(key_hash).cloned())
    }

    async fn save_session(&self, session: Session) -> Result<Session> {
        let mut guard = self.write_state()?;
        guard
            .sessions
            .insert(session.token_hash.clone(), session.clone());
        Ok(session)
    }

    async fn find_session_by_hash(&self, token_hash: &str) -> Result<Option<Session>> {
        Ok(self.read_state()?.sessions.get(token_hash).cloned())
    }

    async fn delete_session_by_hash(&self, token_hash: &str) -> Result<bool> {
        Ok(self.write_state()?.sessions.remove(token_hash).is_some())
    }

    async fn purge_expired_sessions(&self, now: DateTime<Utc>) -> Result<u64> {
        let mut guard = self.write_state()?;
        let before = guard.sessions.len();
        guard.sessions.retain(|_, s| s.expires_at > now);
        Ok((before - guard.sessions.len()) as u64)
    }

    async fn append_audit_log(&self, entry: AuditLogEntry) -> Result<()> {
        let mut guard = self.write_state()?;
        guard.audit_logs.push(entry);
        Ok(())
    }

    async fn list_audit_logs(&self, limit: usize) -> Result<Vec<AuditLogEntry>> {
        let guard = self.read_state()?;
        let mut logs = guard.audit_logs.clone();
        logs.sort_by_key(|a| std::cmp::Reverse(a.created_at));
        logs.truncate(limit);
        Ok(logs)
    }

    async fn list_app_passwords(&self, mailbox: Option<&str>) -> Result<Vec<AppPassword>> {
        let guard = self.read_state()?;
        let filter = mailbox.map(|m| m.trim().to_ascii_lowercase());
        let mut items: Vec<AppPassword> = guard
            .app_passwords
            .values()
            .filter(|a| filter.as_ref().map_or(true, |f| &a.mailbox_username == f))
            .cloned()
            .collect();
        items.sort_by_key(|a| std::cmp::Reverse(a.created_at));
        Ok(items)
    }

    async fn save_app_password(&self, item: AppPassword) -> Result<AppPassword> {
        let mut guard = self.write_state()?;
        guard.app_passwords.insert(item.id, item.clone());
        Ok(item)
    }

    async fn delete_app_password(&self, id: Uuid) -> Result<bool> {
        Ok(self.write_state()?.app_passwords.remove(&id).is_some())
    }

    async fn upsert_totp(&self, enrollment: TotpEnrollment) -> Result<TotpEnrollment> {
        let mut guard = self.write_state()?;
        guard
            .totp
            .insert(enrollment.username.clone(), enrollment.clone());
        Ok(enrollment)
    }

    async fn get_totp(&self, username: &str) -> Result<Option<TotpEnrollment>> {
        Ok(self.read_state()?.totp.get(username).cloned())
    }

    async fn delete_totp(&self, username: &str) -> Result<bool> {
        Ok(self.write_state()?.totp.remove(username).is_some())
    }

    async fn list_webauthn_credentials(&self, username: &str) -> Result<Vec<WebAuthnCredential>> {
        let guard = self.read_state()?;
        Ok(guard
            .webauthn
            .values()
            .filter(|c| c.username == username)
            .cloned()
            .collect())
    }

    async fn save_webauthn_credential(
        &self,
        cred: WebAuthnCredential,
    ) -> Result<WebAuthnCredential> {
        let mut guard = self.write_state()?;
        guard.webauthn.insert(cred.id, cred.clone());
        Ok(cred)
    }

    async fn update_webauthn_sign_count(
        &self,
        credential_id: &str,
        sign_count: u32,
    ) -> Result<bool> {
        let mut guard = self.write_state()?;
        for cred in guard.webauthn.values_mut() {
            if cred.credential_id == credential_id {
                cred.sign_count = sign_count;
                return Ok(true);
            }
        }
        Ok(false)
    }

    async fn delete_webauthn_credential(&self, id: Uuid) -> Result<bool> {
        Ok(self.write_state()?.webauthn.remove(&id).is_some())
    }

    async fn list_oauth2_clients(&self) -> Result<Vec<OAuth2Client>> {
        let guard = self.read_state()?;
        let mut items: Vec<OAuth2Client> = guard.oauth2_clients.values().cloned().collect();
        items.sort_by(|a, b| a.client_id.cmp(&b.client_id));
        Ok(items)
    }

    async fn get_oauth2_client(&self, client_id: &str) -> Result<Option<OAuth2Client>> {
        Ok(self.read_state()?.oauth2_clients.get(client_id).cloned())
    }

    async fn save_oauth2_client(&self, client: OAuth2Client) -> Result<OAuth2Client> {
        let mut guard = self.write_state()?;
        guard
            .oauth2_clients
            .insert(client.client_id.clone(), client.clone());
        Ok(client)
    }

    async fn delete_oauth2_client(&self, client_id: &str) -> Result<bool> {
        Ok(self
            .write_state()?
            .oauth2_clients
            .remove(client_id)
            .is_some())
    }

    async fn save_oauth2_auth_code(&self, code: OAuth2AuthCode) -> Result<()> {
        let mut guard = self.write_state()?;
        guard.oauth2_codes.insert(code.code_hash.clone(), code);
        Ok(())
    }

    async fn consume_oauth2_auth_code(&self, code_hash: &str) -> Result<Option<OAuth2AuthCode>> {
        Ok(self.write_state()?.oauth2_codes.remove(code_hash))
    }

    async fn save_oauth2_token(&self, token: OAuth2Token) -> Result<OAuth2Token> {
        let mut guard = self.write_state()?;
        guard.oauth2_tokens.insert(token.id, token.clone());
        Ok(token)
    }

    async fn find_oauth2_token_by_access_hash(&self, hash: &str) -> Result<Option<OAuth2Token>> {
        let guard = self.read_state()?;
        Ok(guard
            .oauth2_tokens
            .values()
            .find(|t| t.access_token_hash == hash)
            .cloned())
    }

    async fn find_oauth2_token_by_refresh_hash(&self, hash: &str) -> Result<Option<OAuth2Token>> {
        let guard = self.read_state()?;
        Ok(guard
            .oauth2_tokens
            .values()
            .find(|t| t.refresh_token_hash.as_deref() == Some(hash))
            .cloned())
    }

    async fn revoke_oauth2_token_by_hash(&self, hash: &str) -> Result<bool> {
        let mut guard = self.write_state()?;
        for t in guard.oauth2_tokens.values_mut() {
            if t.access_token_hash == hash || t.refresh_token_hash.as_deref() == Some(hash) {
                t.revoked = true;
                return Ok(true);
            }
        }
        Ok(false)
    }

    async fn list_transports(&self) -> Result<Vec<TransportMap>> {
        let guard = self.read_state()?;
        let mut items: Vec<TransportMap> = guard.transports.values().cloned().collect();
        items.sort_by(|a, b| a.destination.cmp(&b.destination));
        Ok(items)
    }

    async fn save_transport(&self, item: TransportMap) -> Result<TransportMap> {
        let mut guard = self.write_state()?;
        guard.transports.insert(item.id, item.clone());
        Ok(item)
    }

    async fn delete_transport(&self, id: Uuid) -> Result<bool> {
        Ok(self.write_state()?.transports.remove(&id).is_some())
    }

    async fn list_relayhosts(&self) -> Result<Vec<RelayHost>> {
        let guard = self.read_state()?;
        let mut items: Vec<RelayHost> = guard.relayhosts.values().cloned().collect();
        items.sort_by(|a, b| a.hostname.cmp(&b.hostname));
        Ok(items)
    }

    async fn save_relayhost(&self, item: RelayHost) -> Result<RelayHost> {
        let mut guard = self.write_state()?;
        guard.relayhosts.insert(item.id, item.clone());
        Ok(item)
    }

    async fn delete_relayhost(&self, id: Uuid) -> Result<bool> {
        Ok(self.write_state()?.relayhosts.remove(&id).is_some())
    }

    async fn list_forwarding_hosts(&self) -> Result<Vec<ForwardingHost>> {
        let guard = self.read_state()?;
        let mut items: Vec<ForwardingHost> = guard.fwdhosts.values().cloned().collect();
        items.sort_by(|a, b| a.host.cmp(&b.host));
        Ok(items)
    }

    async fn save_forwarding_host(&self, item: ForwardingHost) -> Result<ForwardingHost> {
        let mut guard = self.write_state()?;
        guard.fwdhosts.insert(item.id, item.clone());
        Ok(item)
    }

    async fn delete_forwarding_host(&self, id: Uuid) -> Result<bool> {
        Ok(self.write_state()?.fwdhosts.remove(&id).is_some())
    }

    async fn list_tls_policies(&self) -> Result<Vec<TlsPolicy>> {
        let guard = self.read_state()?;
        let mut items: Vec<TlsPolicy> = guard.tls_policies.values().cloned().collect();
        items.sort_by(|a, b| a.destination.cmp(&b.destination));
        Ok(items)
    }

    async fn save_tls_policy(&self, item: TlsPolicy) -> Result<TlsPolicy> {
        let mut guard = self.write_state()?;
        guard.tls_policies.insert(item.id, item.clone());
        Ok(item)
    }

    async fn delete_tls_policy(&self, id: Uuid) -> Result<bool> {
        Ok(self.write_state()?.tls_policies.remove(&id).is_some())
    }

    async fn list_bcc_maps(&self) -> Result<Vec<BccMap>> {
        let guard = self.read_state()?;
        let mut items: Vec<BccMap> = guard.bcc_maps.values().cloned().collect();
        items.sort_by(|a, b| a.local_dest.cmp(&b.local_dest));
        Ok(items)
    }

    async fn save_bcc_map(&self, item: BccMap) -> Result<BccMap> {
        let mut guard = self.write_state()?;
        guard.bcc_maps.insert(item.id, item.clone());
        Ok(item)
    }

    async fn delete_bcc_map(&self, id: Uuid) -> Result<bool> {
        Ok(self.write_state()?.bcc_maps.remove(&id).is_some())
    }

    async fn list_recipient_maps(&self) -> Result<Vec<RecipientMap>> {
        let guard = self.read_state()?;
        let mut items: Vec<RecipientMap> = guard.recipient_maps.values().cloned().collect();
        items.sort_by(|a, b| a.source_pattern.cmp(&b.source_pattern));
        Ok(items)
    }

    async fn save_recipient_map(&self, item: RecipientMap) -> Result<RecipientMap> {
        let mut guard = self.write_state()?;
        guard.recipient_maps.insert(item.id, item.clone());
        Ok(item)
    }

    async fn delete_recipient_map(&self, id: Uuid) -> Result<bool> {
        Ok(self.write_state()?.recipient_maps.remove(&id).is_some())
    }

    async fn list_spam_policies(&self, scope: Option<&str>) -> Result<Vec<SpamPolicy>> {
        let guard = self.read_state()?;
        let filter = scope.map(|s| s.trim().to_ascii_lowercase());
        let mut items: Vec<SpamPolicy> = guard
            .spam_policies
            .values()
            .filter(|p| filter.as_ref().map_or(true, |f| &p.scope == f))
            .cloned()
            .collect();
        items.sort_by(|a, b| a.scope.cmp(&b.scope));
        Ok(items)
    }

    async fn save_spam_policy(&self, item: SpamPolicy) -> Result<SpamPolicy> {
        let mut guard = self.write_state()?;
        guard.spam_policies.insert(item.id, item.clone());
        Ok(item)
    }

    async fn delete_spam_policy(&self, id: Uuid) -> Result<bool> {
        Ok(self.write_state()?.spam_policies.remove(&id).is_some())
    }

    async fn list_ratelimits(&self) -> Result<Vec<RateLimitRule>> {
        let guard = self.read_state()?;
        let mut items: Vec<RateLimitRule> = guard.ratelimits.values().cloned().collect();
        items.sort_by(|a, b| a.object.cmp(&b.object));
        Ok(items)
    }

    async fn upsert_ratelimit(&self, rule: RateLimitRule) -> Result<RateLimitRule> {
        let mut guard = self.write_state()?;
        guard.ratelimits.insert(rule.object.clone(), rule.clone());
        Ok(rule)
    }

    async fn delete_ratelimit(&self, object: &str) -> Result<bool> {
        Ok(self.write_state()?.ratelimits.remove(object).is_some())
    }

    async fn list_mta_sts_policies(&self) -> Result<Vec<MtaStsPolicy>> {
        let guard = self.read_state()?;
        let mut items: Vec<MtaStsPolicy> = guard.mta_sts.values().cloned().collect();
        items.sort_by(|a, b| a.domain.cmp(&b.domain));
        Ok(items)
    }

    async fn get_mta_sts_policy(&self, domain: &str) -> Result<Option<MtaStsPolicy>> {
        let key = domain.trim().to_ascii_lowercase();
        Ok(self.read_state()?.mta_sts.get(&key).cloned())
    }

    async fn upsert_mta_sts_policy(&self, policy: MtaStsPolicy) -> Result<MtaStsPolicy> {
        let key = validate_domain_name(&policy.domain)?;
        let mut normalized = policy;
        normalized.domain.clone_from(&key);
        let mut guard = self.write_state()?;
        guard.mta_sts.insert(key, normalized.clone());
        Ok(normalized)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn domain_and_mailbox_lifecycle() {
        let repo = InMemoryRepository::new();
        let dom = repo
            .create_domain(CreateDomain {
                domain: "Example.COM".into(),
                description: "Primary".into(),
                max_aliases: 100,
                max_mailboxes: 50,
                default_mailbox_quota_bytes: 1024 * 1024,
                max_domain_quota_bytes: 10 * 1024 * 1024,
                backup_mx: false,
                relay_all_recipients: false,
                active: true,
            })
            .await
            .expect("create domain");
        assert_eq!(dom.domain, "example.com");

        let mb = repo
            .create_mailbox(
                CreateMailbox {
                    local_part: "Alice".into(),
                    domain: "example.com".into(),
                    display_name: "Alice".into(),
                    password: "ignored-here".into(),
                    quota_bytes: 1024 * 1024,
                    active: true,
                },
                "$argon2id$hash".into(),
            )
            .await
            .expect("create mailbox");
        assert_eq!(mb.username, "alice@example.com");
        assert!(repo.delete_domain("example.com").await.expect("delete"));
        assert!(repo
            .get_mailbox("alice@example.com")
            .await
            .expect("get")
            .is_none());
    }
}
