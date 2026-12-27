use std::collections::{BTreeMap, HashMap};
use std::sync::RwLock;

use crate::core::{
    models::{
        validate_domain_name, validate_local_part, AdminUser, Alias, ApiKey, AppPassword,
        AuditLogEntry, BccMap, CreateAlias, CreateDomain, CreateDomainAlias, CreateMailbox,
        CreateSieveFilter, DkimAlgorithm, DkimKey, Domain, DomainAlias, ForwardingHost, Mailbox,
        MailboxForwarding, MailboxTemplate, MtaStsPolicy, OAuth2AuthCode, OAuth2Client,
        OAuth2Token, QuarantineItem, RateLimitRule, RecipientMap, RelayHost, Session, SieveFilter,
        SpamPolicy, SpamSettings, SyncJob, TlsPolicy, TotpEnrollment, TransportMap, UpdateAlias,
        UpdateDomain, UpdateDomainAlias, UpdateMailbox, UpdateSieveFilter, UpsertForwarding,
        UpsertVacation, VacationSettings, WebAuthnCredential,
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
    domain_aliases: HashMap<String, DomainAlias>,
    sieve_filters: HashMap<Uuid, SieveFilter>,
    vacation: HashMap<String, VacationSettings>,
    forwarding: HashMap<String, MailboxForwarding>,
    settings: BTreeMap<String, String>,
    spam_settings: HashMap<String, SpamSettings>,
    mailbox_templates: HashMap<Uuid, MailboxTemplate>,
    sync_jobs: HashMap<Uuid, SyncJob>,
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
            guard.domain_aliases.retain(|_, a| a.target_domain != key);
            guard
                .sieve_filters
                .retain(|_, f| !f.mailbox_username.ends_with(&format!("@{key}")));
            guard
                .vacation
                .retain(|m, _| !m.ends_with(&format!("@{key}")));
            guard
                .forwarding
                .retain(|m, _| !m.ends_with(&format!("@{key}")));
        }
        Ok(existed)
    }

    async fn update_domain(&self, domain: &str, input: UpdateDomain) -> Result<Option<Domain>> {
        let key = domain.trim().to_ascii_lowercase();
        let mut guard = self.write_state()?;
        let Some(d) = guard.domains.get_mut(&key) else {
            return Ok(None);
        };
        if let Some(v) = input.description {
            d.description = v;
        }
        if let Some(v) = input.max_aliases {
            d.max_aliases = v.max(0);
        }
        if let Some(v) = input.max_mailboxes {
            d.max_mailboxes = v.max(0);
        }
        if let Some(v) = input.default_mailbox_quota_bytes {
            d.default_mailbox_quota_bytes = v.max(0);
        }
        if let Some(v) = input.max_domain_quota_bytes {
            d.max_domain_quota_bytes = v.max(0);
        }
        if let Some(v) = input.backup_mx {
            d.backup_mx = v;
        }
        if let Some(v) = input.relay_all_recipients {
            d.relay_all_recipients = v;
        }
        if let Some(v) = input.active {
            d.active = v;
        }
        d.updated_at = Utc::now();
        Ok(Some(d.clone()))
    }

    async fn list_domain_aliases(&self) -> Result<Vec<DomainAlias>> {
        let mut items: Vec<DomainAlias> = self
            .read_state()?
            .domain_aliases
            .values()
            .cloned()
            .collect();
        items.sort_by(|a, b| a.alias_domain.cmp(&b.alias_domain));
        Ok(items)
    }

    async fn create_domain_alias(&self, input: CreateDomainAlias) -> Result<DomainAlias> {
        let alias_domain = validate_domain_name(&input.alias_domain)?;
        let target_domain = validate_domain_name(&input.target_domain)?;
        if alias_domain == target_domain {
            return Err(MailoxError::Validation(
                "alias domain must differ from target domain".into(),
            ));
        }
        let mut guard = self.write_state()?;
        if !guard.domains.contains_key(&target_domain) {
            return Err(MailoxError::NotFound(format!(
                "target domain '{target_domain}' does not exist"
            )));
        }
        if guard.domains.contains_key(&alias_domain)
            || guard.domain_aliases.contains_key(&alias_domain)
        {
            return Err(MailoxError::Conflict(format!(
                "domain '{alias_domain}' already exists as a domain or domain alias"
            )));
        }
        let now = Utc::now();
        let item = DomainAlias {
            alias_domain: alias_domain.clone(),
            target_domain,
            active: input.active,
            created_at: now,
            updated_at: Some(now),
        };
        guard.domain_aliases.insert(alias_domain, item.clone());
        Ok(item)
    }

    async fn update_domain_alias(
        &self,
        alias_domain: &str,
        input: UpdateDomainAlias,
    ) -> Result<Option<DomainAlias>> {
        let key = validate_domain_name(alias_domain)?;
        let mut guard = self.write_state()?;
        if let Some(target) = &input.target_domain {
            let target = validate_domain_name(target)?;
            if target == key {
                return Err(MailoxError::Validation(
                    "alias domain must differ from target domain".into(),
                ));
            }
            if !guard.domains.contains_key(&target) {
                return Err(MailoxError::NotFound(format!(
                    "target domain '{target}' does not exist"
                )));
            }
        }
        let Some(item) = guard.domain_aliases.get_mut(&key) else {
            return Ok(None);
        };
        if let Some(target) = input.target_domain {
            item.target_domain = validate_domain_name(&target)?;
        }
        if let Some(active) = input.active {
            item.active = active;
        }
        item.updated_at = Some(Utc::now());
        Ok(Some(item.clone()))
    }

    async fn delete_domain_alias(&self, alias_domain: &str) -> Result<bool> {
        let key = alias_domain.trim().to_ascii_lowercase();
        Ok(self.write_state()?.domain_aliases.remove(&key).is_some())
    }

    async fn list_mailboxes(&self, domain: Option<&str>) -> Result<Vec<Mailbox>> {
        let guard = self.read_state()?;
        let filter = domain.map(|d| d.trim().to_ascii_lowercase());
        let mut items: Vec<Mailbox> = guard
            .mailboxes
            .values()
            .filter(|m| filter.as_ref().is_none_or(|f| &m.domain == f))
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
        let mut guard = self.write_state()?;
        let existed = guard.mailboxes.remove(&key).is_some();
        if existed {
            guard.sieve_filters.retain(|_, f| f.mailbox_username != key);
            guard.vacation.remove(&key);
            guard.forwarding.remove(&key);
        }
        Ok(existed)
    }

    async fn update_mailbox(&self, email: &str, input: UpdateMailbox) -> Result<Option<Mailbox>> {
        let key = email.trim().to_ascii_lowercase();
        let mut guard = self.write_state()?;
        let Some(m) = guard.mailboxes.get_mut(&key) else {
            return Ok(None);
        };
        if let Some(v) = input.display_name {
            m.display_name = v;
        }
        if let Some(v) = input.quota_bytes {
            m.quota_bytes = v.max(0);
        }
        if let Some(v) = input.active {
            m.active = v;
        }
        if let Some(v) = input.force_pw_update {
            m.force_pw_update = v;
        }
        if let Some(v) = input.imap_access {
            m.imap_access = v;
        }
        if let Some(v) = input.pop3_access {
            m.pop3_access = v;
        }
        if let Some(v) = input.smtp_access {
            m.smtp_access = v;
        }
        if let Some(v) = input.sieve_access {
            m.sieve_access = v;
        }
        if let Some(v) = input.dav_access {
            m.dav_access = v;
        }
        m.updated_at = Utc::now();
        Ok(Some(m.clone()))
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
            .filter(|a| filter.as_ref().is_none_or(|f| &a.domain == f))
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
            expires_at: input.expires_at,
            created_at: now,
            updated_at: now,
        };
        guard.aliases.insert(alias.id, alias.clone());
        Ok(alias)
    }

    async fn update_alias(&self, id: Uuid, input: UpdateAlias) -> Result<Option<Alias>> {
        let mut guard = self.write_state()?;
        let Some(a) = guard.aliases.get_mut(&id) else {
            return Ok(None);
        };
        if let Some(goto) = input.goto {
            if goto.is_empty() {
                return Err(MailoxError::Validation(
                    "alias 'goto' must have at least one target".into(),
                ));
            }
            a.goto = goto;
        }
        if let Some(active) = input.active {
            a.active = active;
        }
        if let Some(expires_at) = input.expires_at {
            a.expires_at = expires_at;
        }
        a.updated_at = Utc::now();
        Ok(Some(a.clone()))
    }

    async fn delete_alias(&self, id: Uuid) -> Result<bool> {
        Ok(self.write_state()?.aliases.remove(&id).is_some())
    }

    async fn purge_expired_aliases(&self, now: DateTime<Utc>) -> Result<u64> {
        let mut guard = self.write_state()?;
        let before = guard.aliases.len();
        guard.aliases.retain(|_, a| !a.is_expired(now));
        Ok((before - guard.aliases.len()) as u64)
    }

    async fn list_sieve_filters(&self, mailbox: &str) -> Result<Vec<SieveFilter>> {
        let key = mailbox.trim().to_ascii_lowercase();
        let mut items: Vec<SieveFilter> = self
            .read_state()?
            .sieve_filters
            .values()
            .filter(|f| f.mailbox_username == key)
            .cloned()
            .collect();
        items.sort_by(|a, b| {
            a.priority
                .cmp(&b.priority)
                .then_with(|| a.created_at.cmp(&b.created_at))
        });
        Ok(items)
    }

    async fn create_sieve_filter(
        &self,
        mailbox: &str,
        input: CreateSieveFilter,
    ) -> Result<SieveFilter> {
        let key = mailbox.trim().to_ascii_lowercase();
        let mut guard = self.write_state()?;
        if !guard.mailboxes.contains_key(&key) {
            return Err(MailoxError::NotFound(format!("mailbox '{key}' not found")));
        }
        let now = Utc::now();
        let item = SieveFilter {
            id: Uuid::new_v4(),
            mailbox_username: key,
            name: input.name,
            priority: input.priority,
            active: input.active,
            match_field: input.match_field,
            match_header: input.match_header,
            match_type: input.match_type,
            match_value: input.match_value,
            action_type: input.action_type,
            action_value: input.action_value,
            stop: input.stop,
            created_at: now,
            updated_at: now,
        };
        guard.sieve_filters.insert(item.id, item.clone());
        Ok(item)
    }

    async fn update_sieve_filter(
        &self,
        mailbox: &str,
        id: Uuid,
        input: UpdateSieveFilter,
    ) -> Result<Option<SieveFilter>> {
        let key = mailbox.trim().to_ascii_lowercase();
        let mut guard = self.write_state()?;
        let Some(f) = guard
            .sieve_filters
            .get_mut(&id)
            .filter(|f| f.mailbox_username == key)
        else {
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
        f.updated_at = Utc::now();
        Ok(Some(f.clone()))
    }

    async fn delete_sieve_filter(&self, mailbox: &str, id: Uuid) -> Result<bool> {
        let key = mailbox.trim().to_ascii_lowercase();
        let mut guard = self.write_state()?;
        match guard.sieve_filters.get(&id) {
            Some(f) if f.mailbox_username == key => {
                guard.sieve_filters.remove(&id);
                Ok(true)
            }
            _ => Ok(false),
        }
    }

    async fn get_vacation(&self, mailbox: &str) -> Result<Option<VacationSettings>> {
        let key = mailbox.trim().to_ascii_lowercase();
        Ok(self.read_state()?.vacation.get(&key).cloned())
    }

    async fn upsert_vacation(
        &self,
        mailbox: &str,
        input: UpsertVacation,
    ) -> Result<VacationSettings> {
        let key = mailbox.trim().to_ascii_lowercase();
        let mut guard = self.write_state()?;
        if !guard.mailboxes.contains_key(&key) {
            return Err(MailoxError::NotFound(format!("mailbox '{key}' not found")));
        }
        let item = VacationSettings {
            mailbox_username: key.clone(),
            active: input.active,
            subject: input.subject,
            body: input.body,
            start_at: input.start_at,
            end_at: input.end_at,
            interval_days: input.interval_days,
            updated_at: Utc::now(),
        };
        guard.vacation.insert(key, item.clone());
        Ok(item)
    }

    async fn delete_vacation(&self, mailbox: &str) -> Result<bool> {
        let key = mailbox.trim().to_ascii_lowercase();
        Ok(self.write_state()?.vacation.remove(&key).is_some())
    }

    async fn get_forwarding(&self, mailbox: &str) -> Result<Option<MailboxForwarding>> {
        let key = mailbox.trim().to_ascii_lowercase();
        Ok(self.read_state()?.forwarding.get(&key).cloned())
    }

    async fn list_forwarding(&self) -> Result<Vec<MailboxForwarding>> {
        let mut items: Vec<MailboxForwarding> =
            self.read_state()?.forwarding.values().cloned().collect();
        items.sort_by(|a, b| a.mailbox_username.cmp(&b.mailbox_username));
        Ok(items)
    }

    async fn upsert_forwarding(
        &self,
        mailbox: &str,
        input: UpsertForwarding,
    ) -> Result<MailboxForwarding> {
        let key = mailbox.trim().to_ascii_lowercase();
        let mut guard = self.write_state()?;
        if !guard.mailboxes.contains_key(&key) {
            return Err(MailoxError::NotFound(format!("mailbox '{key}' not found")));
        }
        let item = MailboxForwarding {
            mailbox_username: key.clone(),
            destinations: input.destinations,
            keep_copy: input.keep_copy,
            active: input.active,
            updated_at: Utc::now(),
        };
        guard.forwarding.insert(key, item.clone());
        Ok(item)
    }

    async fn delete_forwarding(&self, mailbox: &str) -> Result<bool> {
        let key = mailbox.trim().to_ascii_lowercase();
        Ok(self.write_state()?.forwarding.remove(&key).is_some())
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

    async fn deactivate_dkim_keys(
        &self,
        domain: &str,
        algorithm: Option<DkimAlgorithm>,
    ) -> Result<u64> {
        let key = domain.trim().to_ascii_lowercase();
        let mut guard = self.write_state()?;
        let mut count = 0u64;
        for item in guard.dkim_keys.values_mut() {
            let family_matches = algorithm.is_none_or(|alg| {
                crate::core::dkim::is_rsa_algorithm(item.algorithm)
                    == crate::core::dkim::is_rsa_algorithm(alg)
            });
            if item.domain == key && item.active && family_matches {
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

    async fn list_api_keys(&self) -> Result<Vec<ApiKey>> {
        let mut items: Vec<ApiKey> = self.read_state()?.api_keys.values().cloned().collect();
        items.sort_by_key(|k| k.created_at);
        Ok(items)
    }

    async fn delete_api_key(&self, id: Uuid) -> Result<bool> {
        let mut guard = self.write_state()?;
        let before = guard.api_keys.len();
        guard.api_keys.retain(|_, k| k.id != id);
        Ok(guard.api_keys.len() != before)
    }

    async fn set_api_key_active(&self, id: Uuid, active: bool) -> Result<bool> {
        let mut guard = self.write_state()?;
        for key in guard.api_keys.values_mut() {
            if key.id == id {
                key.active = active;
                return Ok(true);
            }
        }
        Ok(false)
    }

    async fn touch_api_key_last_used(&self, id: Uuid) -> Result<()> {
        let mut guard = self.write_state()?;
        for key in guard.api_keys.values_mut() {
            if key.id == id {
                key.last_used_at = Some(Utc::now());
            }
        }
        Ok(())
    }

    async fn list_settings(&self) -> Result<BTreeMap<String, String>> {
        Ok(self.read_state()?.settings.clone())
    }

    async fn set_setting(&self, key: &str, value: &str) -> Result<()> {
        self.write_state()?
            .settings
            .insert(key.to_string(), value.to_string());
        Ok(())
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
            .filter(|a| filter.as_ref().is_none_or(|f| &a.mailbox_username == f))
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
            .filter(|p| filter.as_ref().is_none_or(|f| &p.scope == f))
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

    async fn list_spam_settings(&self) -> Result<Vec<SpamSettings>> {
        let mut items: Vec<SpamSettings> =
            self.read_state()?.spam_settings.values().cloned().collect();
        items.sort_by(|a, b| a.scope.cmp(&b.scope));
        Ok(items)
    }

    async fn get_spam_settings(&self, scope: &str) -> Result<Option<SpamSettings>> {
        let key = scope.trim().to_ascii_lowercase();
        Ok(self.read_state()?.spam_settings.get(&key).cloned())
    }

    async fn upsert_spam_settings(&self, item: SpamSettings) -> Result<SpamSettings> {
        item.validate()?;
        let key = item.scope.trim().to_ascii_lowercase();
        let mut stored = item;
        stored.scope.clone_from(&key);
        self.write_state()?
            .spam_settings
            .insert(key, stored.clone());
        Ok(stored)
    }

    async fn delete_spam_settings(&self, scope: &str) -> Result<bool> {
        let key = scope.trim().to_ascii_lowercase();
        Ok(self.write_state()?.spam_settings.remove(&key).is_some())
    }

    async fn list_mailbox_templates(&self) -> Result<Vec<MailboxTemplate>> {
        let mut items: Vec<MailboxTemplate> = self
            .read_state()?
            .mailbox_templates
            .values()
            .cloned()
            .collect();
        items.sort_by(|a, b| a.name.cmp(&b.name));
        Ok(items)
    }

    async fn get_mailbox_template(&self, id: Uuid) -> Result<Option<MailboxTemplate>> {
        Ok(self.read_state()?.mailbox_templates.get(&id).cloned())
    }

    async fn save_mailbox_template(&self, item: MailboxTemplate) -> Result<MailboxTemplate> {
        self.write_state()?
            .mailbox_templates
            .insert(item.id, item.clone());
        Ok(item)
    }

    async fn delete_mailbox_template(&self, id: Uuid) -> Result<bool> {
        Ok(self.write_state()?.mailbox_templates.remove(&id).is_some())
    }

    async fn list_sync_jobs(&self) -> Result<Vec<SyncJob>> {
        let mut items: Vec<SyncJob> = self.read_state()?.sync_jobs.values().cloned().collect();
        items.sort_by(|a, b| a.mailbox.cmp(&b.mailbox));
        Ok(items)
    }

    async fn get_sync_job(&self, id: Uuid) -> Result<Option<SyncJob>> {
        Ok(self.read_state()?.sync_jobs.get(&id).cloned())
    }

    async fn save_sync_job(&self, item: SyncJob) -> Result<SyncJob> {
        self.write_state()?.sync_jobs.insert(item.id, item.clone());
        Ok(item)
    }

    async fn delete_sync_job(&self, id: Uuid) -> Result<bool> {
        Ok(self.write_state()?.sync_jobs.remove(&id).is_some())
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

    #[tokio::test]
    async fn deactivate_dkim_keys_only_same_family() {
        let repo = InMemoryRepository::new();
        repo.create_domain(CreateDomain {
            domain: "example.com".into(),
            description: String::new(),
            max_aliases: 100,
            max_mailboxes: 50,
            default_mailbox_quota_bytes: 1024 * 1024,
            max_domain_quota_bytes: 10 * 1024 * 1024,
            backup_mx: false,
            relay_all_recipients: false,
            active: true,
        })
        .await
        .expect("domain");
        for (selector, algorithm) in [
            ("mailox", DkimAlgorithm::Ed25519),
            ("mailox-rsa", DkimAlgorithm::Rsa2048),
        ] {
            let key = crate::core::dkim::generate_dkim_key("example.com", selector, algorithm)
                .expect("key");
            repo.save_dkim_key(key).await.expect("save");
        }
        // Rotating Ed25519 must not deactivate the RSA dual-signing key.
        let n = repo
            .deactivate_dkim_keys("example.com", Some(DkimAlgorithm::Ed25519))
            .await
            .expect("deactivate ed");
        assert_eq!(n, 1);
        let keys = repo.list_dkim_keys("example.com").await.expect("list");
        let rsa = keys.iter().find(|k| k.selector == "mailox-rsa").unwrap();
        assert!(rsa.active, "RSA key stays active after Ed25519 rotation");
        let ed = keys.iter().find(|k| k.selector == "mailox").unwrap();
        assert!(!ed.active);
    }
}
