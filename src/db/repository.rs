use crate::core::{
    models::{
        AdminUser, Alias, ApiKey, AppPassword, AuditLogEntry, BccMap, CreateAlias, CreateDomain,
        CreateDomainAlias, CreateMailbox, CreateSieveFilter, DkimAlgorithm, DkimKey, Domain,
        DomainAlias, ForwardingHost, Mailbox, MailboxForwarding, MtaStsPolicy, OAuth2AuthCode,
        OAuth2Client, OAuth2Token, QuarantineItem, RateLimitRule, RecipientMap, RelayHost, Session,
        MailboxTemplate, SieveFilter, SpamPolicy, SpamSettings, SyncJob, TlsPolicy,
        TotpEnrollment, TransportMap, UpdateAlias,
        UpdateDomain, UpdateDomainAlias, UpdateMailbox, UpdateSieveFilter, UpsertForwarding,
        UpsertVacation, VacationSettings, WebAuthnCredential,
    },
    Result,
};
use std::collections::BTreeMap;

use async_trait::async_trait;
use chrono::{DateTime, Utc};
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
    async fn update_domain(&self, domain: &str, input: UpdateDomain) -> Result<Option<Domain>>;
    async fn delete_domain(&self, domain: &str) -> Result<bool>;

    // Domain aliases (alias domains)
    async fn list_domain_aliases(&self) -> Result<Vec<DomainAlias>>;
    async fn create_domain_alias(&self, input: CreateDomainAlias) -> Result<DomainAlias>;
    async fn update_domain_alias(
        &self,
        alias_domain: &str,
        input: UpdateDomainAlias,
    ) -> Result<Option<DomainAlias>>;
    async fn delete_domain_alias(&self, alias_domain: &str) -> Result<bool>;

    // Mailboxes
    async fn list_mailboxes(&self, domain: Option<&str>) -> Result<Vec<Mailbox>>;
    async fn get_mailbox(&self, email: &str) -> Result<Option<Mailbox>>;
    async fn create_mailbox(&self, input: CreateMailbox, password_hash: String) -> Result<Mailbox>;
    async fn update_mailbox_usage(&self, email: &str, used_bytes: i64) -> Result<bool>;
    async fn delete_mailbox(&self, email: &str) -> Result<bool>;
    async fn update_mailbox_password(&self, email: &str, password_hash: &str) -> Result<bool>;
    /// Partial admin edit; `input.password` is ignored here (routes hash it
    /// and call `update_mailbox_password` + engine sync separately).
    async fn update_mailbox(&self, email: &str, input: UpdateMailbox) -> Result<Option<Mailbox>>;

    // Aliases
    async fn list_aliases(&self, domain: Option<&str>) -> Result<Vec<Alias>>;
    async fn create_alias(&self, input: CreateAlias) -> Result<Alias>;
    async fn update_alias(&self, id: Uuid, input: UpdateAlias) -> Result<Option<Alias>>;
    async fn delete_alias(&self, id: Uuid) -> Result<bool>;
    /// Delete temporary aliases whose expiry has passed; returns count.
    async fn purge_expired_aliases(&self, now: DateTime<Utc>) -> Result<u64>;

    // Sieve filters, vacation, forwarding (per mailbox)
    async fn list_sieve_filters(&self, mailbox: &str) -> Result<Vec<SieveFilter>>;
    async fn create_sieve_filter(
        &self,
        mailbox: &str,
        input: CreateSieveFilter,
    ) -> Result<SieveFilter>;
    async fn update_sieve_filter(
        &self,
        mailbox: &str,
        id: Uuid,
        input: UpdateSieveFilter,
    ) -> Result<Option<SieveFilter>>;
    async fn delete_sieve_filter(&self, mailbox: &str, id: Uuid) -> Result<bool>;
    async fn get_vacation(&self, mailbox: &str) -> Result<Option<VacationSettings>>;
    async fn upsert_vacation(
        &self,
        mailbox: &str,
        input: UpsertVacation,
    ) -> Result<VacationSettings>;
    async fn delete_vacation(&self, mailbox: &str) -> Result<bool>;
    async fn get_forwarding(&self, mailbox: &str) -> Result<Option<MailboxForwarding>>;
    async fn list_forwarding(&self) -> Result<Vec<MailboxForwarding>>;
    async fn upsert_forwarding(
        &self,
        mailbox: &str,
        input: UpsertForwarding,
    ) -> Result<MailboxForwarding>;
    async fn delete_forwarding(&self, mailbox: &str) -> Result<bool>;

    // DKIM Keys
    async fn list_dkim_keys(&self, domain: &str) -> Result<Vec<DkimKey>>;
    async fn save_dkim_key(&self, key: DkimKey) -> Result<DkimKey>;
    /// Deactivate active DKIM keys for `domain`. With `algorithm` set,
    /// only that algorithm family is deactivated (Ed25519, or RSA
    /// 2048+4096) so rotating one key never kills dual signing's other
    /// key. `None` deactivates every active key.
    async fn deactivate_dkim_keys(
        &self,
        domain: &str,
        algorithm: Option<DkimAlgorithm>,
    ) -> Result<u64>;

    // Quarantine
    async fn list_quarantine(&self) -> Result<Vec<QuarantineItem>>;
    async fn get_quarantine_item(&self, id: Uuid) -> Result<Option<QuarantineItem>>;
    async fn add_quarantine_item(&self, item: QuarantineItem) -> Result<QuarantineItem>;
    async fn mark_quarantine_released(&self, id: Uuid) -> Result<Option<QuarantineItem>>;
    async fn delete_quarantine_item(&self, id: Uuid) -> Result<bool>;
    async fn purge_quarantine_older_than(&self, cutoff: DateTime<Utc>) -> Result<u64>;

    // Admins, RBAC, API keys & sessions
    async fn list_admins(&self) -> Result<Vec<AdminUser>>;
    async fn upsert_admin(&self, admin: AdminUser) -> Result<AdminUser>;
    async fn get_admin(&self, username: &str) -> Result<Option<AdminUser>>;
    async fn delete_admin(&self, username: &str) -> Result<bool>;
    async fn save_api_key(&self, key: ApiKey) -> Result<ApiKey>;
    async fn find_api_key_by_hash(&self, key_hash: &str) -> Result<Option<ApiKey>>;
    async fn list_api_keys(&self) -> Result<Vec<ApiKey>>;
    async fn delete_api_key(&self, id: Uuid) -> Result<bool>;
    async fn set_api_key_active(&self, id: Uuid, active: bool) -> Result<bool>;
    async fn touch_api_key_last_used(&self, id: Uuid) -> Result<()>;

    // Operator settings (key/value, panel-editable)
    async fn list_settings(&self) -> Result<BTreeMap<String, String>>;
    async fn set_setting(&self, key: &str, value: &str) -> Result<()>;
    async fn save_session(&self, session: Session) -> Result<Session>;
    async fn find_session_by_hash(&self, token_hash: &str) -> Result<Option<Session>>;
    async fn purge_expired_sessions(&self, now: DateTime<Utc>) -> Result<u64>;
    async fn delete_session_by_hash(&self, token_hash: &str) -> Result<bool>;

    // Audit log
    async fn append_audit_log(&self, entry: AuditLogEntry) -> Result<()>;
    async fn list_audit_logs(&self, limit: usize) -> Result<Vec<AuditLogEntry>>;

    // App passwords
    async fn list_app_passwords(&self, mailbox: Option<&str>) -> Result<Vec<AppPassword>>;
    async fn save_app_password(&self, item: AppPassword) -> Result<AppPassword>;
    async fn delete_app_password(&self, id: Uuid) -> Result<bool>;

    // 2FA: TOTP & WebAuthn
    async fn upsert_totp(&self, enrollment: TotpEnrollment) -> Result<TotpEnrollment>;
    async fn get_totp(&self, username: &str) -> Result<Option<TotpEnrollment>>;
    async fn delete_totp(&self, username: &str) -> Result<bool>;
    async fn list_webauthn_credentials(&self, username: &str) -> Result<Vec<WebAuthnCredential>>;
    async fn save_webauthn_credential(
        &self,
        cred: WebAuthnCredential,
    ) -> Result<WebAuthnCredential>;
    async fn update_webauthn_sign_count(
        &self,
        credential_id: &str,
        sign_count: u32,
    ) -> Result<bool>;
    async fn delete_webauthn_credential(&self, id: Uuid) -> Result<bool>;

    // OAuth2 / OIDC
    async fn list_oauth2_clients(&self) -> Result<Vec<OAuth2Client>>;
    async fn get_oauth2_client(&self, client_id: &str) -> Result<Option<OAuth2Client>>;
    async fn save_oauth2_client(&self, client: OAuth2Client) -> Result<OAuth2Client>;
    async fn delete_oauth2_client(&self, client_id: &str) -> Result<bool>;
    async fn save_oauth2_auth_code(&self, code: OAuth2AuthCode) -> Result<()>;
    async fn consume_oauth2_auth_code(&self, code_hash: &str) -> Result<Option<OAuth2AuthCode>>;
    async fn save_oauth2_token(&self, token: OAuth2Token) -> Result<OAuth2Token>;
    async fn find_oauth2_token_by_access_hash(&self, hash: &str) -> Result<Option<OAuth2Token>>;
    async fn find_oauth2_token_by_refresh_hash(&self, hash: &str) -> Result<Option<OAuth2Token>>;
    async fn revoke_oauth2_token_by_hash(&self, hash: &str) -> Result<bool>;

    // Transports, relayhosts & forwarding hosts
    async fn list_transports(&self) -> Result<Vec<TransportMap>>;
    async fn save_transport(&self, item: TransportMap) -> Result<TransportMap>;
    async fn delete_transport(&self, id: Uuid) -> Result<bool>;
    async fn list_relayhosts(&self) -> Result<Vec<RelayHost>>;
    async fn save_relayhost(&self, item: RelayHost) -> Result<RelayHost>;
    async fn delete_relayhost(&self, id: Uuid) -> Result<bool>;
    async fn list_forwarding_hosts(&self) -> Result<Vec<ForwardingHost>>;
    async fn save_forwarding_host(&self, item: ForwardingHost) -> Result<ForwardingHost>;
    async fn delete_forwarding_host(&self, id: Uuid) -> Result<bool>;

    // TLS policy maps
    async fn list_tls_policies(&self) -> Result<Vec<TlsPolicy>>;
    async fn save_tls_policy(&self, item: TlsPolicy) -> Result<TlsPolicy>;
    async fn delete_tls_policy(&self, id: Uuid) -> Result<bool>;

    // Address rewriting & BCC maps
    async fn list_bcc_maps(&self) -> Result<Vec<BccMap>>;
    async fn save_bcc_map(&self, item: BccMap) -> Result<BccMap>;
    async fn delete_bcc_map(&self, id: Uuid) -> Result<bool>;
    async fn list_recipient_maps(&self) -> Result<Vec<RecipientMap>>;
    async fn save_recipient_map(&self, item: RecipientMap) -> Result<RecipientMap>;
    async fn delete_recipient_map(&self, id: Uuid) -> Result<bool>;

    // Spam policies & outbound ratelimits
    async fn list_spam_policies(&self, scope: Option<&str>) -> Result<Vec<SpamPolicy>>;
    async fn save_spam_policy(&self, item: SpamPolicy) -> Result<SpamPolicy>;
    async fn delete_spam_policy(&self, id: Uuid) -> Result<bool>;
    async fn list_ratelimits(&self) -> Result<Vec<RateLimitRule>>;
    async fn upsert_ratelimit(&self, rule: RateLimitRule) -> Result<RateLimitRule>;
    async fn delete_ratelimit(&self, object: &str) -> Result<bool>;

    // Per-mailbox / per-domain spam settings (mxshield contract)
    async fn list_spam_settings(&self) -> Result<Vec<SpamSettings>>;
    async fn get_spam_settings(&self, scope: &str) -> Result<Option<SpamSettings>>;
    async fn upsert_spam_settings(&self, item: SpamSettings) -> Result<SpamSettings>;
    async fn delete_spam_settings(&self, scope: &str) -> Result<bool>;

    // Mailbox templates
    async fn list_mailbox_templates(&self) -> Result<Vec<MailboxTemplate>>;
    async fn get_mailbox_template(&self, id: Uuid) -> Result<Option<MailboxTemplate>>;
    async fn save_mailbox_template(&self, item: MailboxTemplate) -> Result<MailboxTemplate>;
    async fn delete_mailbox_template(&self, id: Uuid) -> Result<bool>;

    // IMAP sync jobs (imapsync-style migration)
    async fn list_sync_jobs(&self) -> Result<Vec<SyncJob>>;
    async fn get_sync_job(&self, id: Uuid) -> Result<Option<SyncJob>>;
    async fn save_sync_job(&self, item: SyncJob) -> Result<SyncJob>;
    async fn delete_sync_job(&self, id: Uuid) -> Result<bool>;

    // MTA-STS policies
    async fn list_mta_sts_policies(&self) -> Result<Vec<MtaStsPolicy>>;
    async fn get_mta_sts_policy(&self, domain: &str) -> Result<Option<MtaStsPolicy>>;
    async fn upsert_mta_sts_policy(&self, policy: MtaStsPolicy) -> Result<MtaStsPolicy>;
}
