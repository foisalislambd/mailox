use std::net::IpAddr;

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

/// A hosted mail domain (Mailcow `domain` parity).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Domain {
    pub domain: String,
    pub description: String,
    pub max_aliases: i32,
    pub max_mailboxes: i32,
    pub default_mailbox_quota_bytes: i64,
    pub max_domain_quota_bytes: i64,
    pub backup_mx: bool,
    pub relay_all_recipients: bool,
    pub active: bool,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CreateDomain {
    pub domain: String,
    #[serde(default)]
    pub description: String,
    #[serde(default = "default_max_aliases")]
    pub max_aliases: i32,
    #[serde(default = "default_max_mailboxes")]
    pub max_mailboxes: i32,
    #[serde(default = "default_mailbox_quota")]
    pub default_mailbox_quota_bytes: i64,
    #[serde(default = "default_domain_quota")]
    pub max_domain_quota_bytes: i64,
    #[serde(default)]
    pub backup_mx: bool,
    #[serde(default)]
    pub relay_all_recipients: bool,
    #[serde(default = "default_true")]
    pub active: bool,
}

fn default_max_aliases() -> i32 {
    400
}
fn default_max_mailboxes() -> i32 {
    50
}
fn default_mailbox_quota() -> i64 {
    3 * 1024 * 1024 * 1024
}
fn default_domain_quota() -> i64 {
    50 * 1024 * 1024 * 1024
}
fn default_true() -> bool {
    true
}

/// Alias domain forwarding all addresses to a target domain.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DomainAlias {
    pub alias_domain: String,
    pub target_domain: String,
    pub active: bool,
    pub created_at: DateTime<Utc>,
    #[serde(default)]
    pub updated_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct UpdateDomain {
    pub description: Option<String>,
    pub max_aliases: Option<i32>,
    pub max_mailboxes: Option<i32>,
    pub default_mailbox_quota_bytes: Option<i64>,
    pub max_domain_quota_bytes: Option<i64>,
    pub backup_mx: Option<bool>,
    pub relay_all_recipients: Option<bool>,
    pub active: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CreateDomainAlias {
    pub alias_domain: String,
    pub target_domain: String,
    #[serde(default = "default_true")]
    pub active: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct UpdateDomainAlias {
    pub target_domain: Option<String>,
    pub active: Option<bool>,
}

/// A user mailbox (Mailcow `mailbox` parity).
#[allow(clippy::struct_excessive_bools)]
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Mailbox {
    pub username: String,
    pub local_part: String,
    pub domain: String,
    pub display_name: String,
    #[serde(default, skip_serializing)]
    pub password_hash: String,
    pub quota_bytes: i64,
    pub used_bytes: i64,
    pub active: bool,
    pub force_pw_update: bool,
    pub imap_access: bool,
    pub pop3_access: bool,
    pub smtp_access: bool,
    pub sieve_access: bool,
    pub dav_access: bool,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CreateMailbox {
    pub local_part: String,
    pub domain: String,
    #[serde(default)]
    pub display_name: String,
    pub password: String,
    #[serde(default = "default_mailbox_quota")]
    pub quota_bytes: i64,
    #[serde(default = "default_true")]
    pub active: bool,
}

/// Partial mailbox update (admin edit). `password` is plaintext on the
/// wire only; it is hashed before storage and never serialized back.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct UpdateMailbox {
    pub display_name: Option<String>,
    pub quota_bytes: Option<i64>,
    pub active: Option<bool>,
    pub force_pw_update: Option<bool>,
    pub imap_access: Option<bool>,
    pub pop3_access: Option<bool>,
    pub smtp_access: Option<bool>,
    pub sieve_access: Option<bool>,
    pub dav_access: Option<bool>,
    #[serde(default, skip_serializing)]
    pub password: Option<String>,
}

/// An email alias / forwarder.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Alias {
    pub id: Uuid,
    pub address: String,
    pub goto: Vec<String>,
    pub domain: String,
    pub active: bool,
    pub is_catch_all: bool,
    /// Temporary (expiring) alias deadline; `None` = permanent.
    #[serde(default)]
    pub expires_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

impl Alias {
    pub fn is_expired(&self, now: DateTime<Utc>) -> bool {
        self.expires_at.is_some_and(|exp| exp <= now)
    }
    pub fn is_temporary(&self) -> bool {
        self.expires_at.is_some()
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CreateAlias {
    pub address: String,
    pub goto: Vec<String>,
    pub domain: String,
    #[serde(default = "default_true")]
    pub active: bool,
    #[serde(default)]
    pub expires_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct UpdateAlias {
    pub goto: Option<Vec<String>>,
    pub active: Option<bool>,
    /// `Some(None)` clears expiry (permanent), `Some(Some(t))` sets it.
    #[serde(default, deserialize_with = "double_option")]
    pub expires_at: Option<Option<DateTime<Utc>>>,
}

fn double_option<'de, D>(de: D) -> std::result::Result<Option<Option<DateTime<Utc>>>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    Ok(Some(Option::deserialize(de)?))
}

/// One structured Sieve filter rule for a mailbox. Rendered into the
/// mailbox's combined Sieve script (see `core::sieve`).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SieveFilter {
    pub id: Uuid,
    pub mailbox_username: String,
    pub name: String,
    pub priority: i32,
    pub active: bool,
    /// from | to | cc | subject | header | body
    pub match_field: String,
    /// Header name when `match_field == "header"`.
    #[serde(default)]
    pub match_header: Option<String>,
    /// contains | is | matches | not_contains
    pub match_type: String,
    pub match_value: String,
    /// fileinto | redirect | discard | reject | keep
    pub action_type: String,
    #[serde(default)]
    pub action_value: Option<String>,
    pub stop: bool,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CreateSieveFilter {
    pub name: String,
    #[serde(default = "default_filter_priority")]
    pub priority: i32,
    #[serde(default = "default_true")]
    pub active: bool,
    pub match_field: String,
    #[serde(default)]
    pub match_header: Option<String>,
    #[serde(default = "default_match_type")]
    pub match_type: String,
    pub match_value: String,
    pub action_type: String,
    #[serde(default)]
    pub action_value: Option<String>,
    #[serde(default = "default_true")]
    pub stop: bool,
}

fn default_filter_priority() -> i32 {
    100
}
fn default_match_type() -> String {
    "contains".to_string()
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct UpdateSieveFilter {
    pub name: Option<String>,
    pub priority: Option<i32>,
    pub active: Option<bool>,
    pub match_field: Option<String>,
    #[serde(default, deserialize_with = "double_option_string")]
    pub match_header: Option<Option<String>>,
    pub match_type: Option<String>,
    pub match_value: Option<String>,
    pub action_type: Option<String>,
    #[serde(default, deserialize_with = "double_option_string")]
    pub action_value: Option<Option<String>>,
    pub stop: Option<bool>,
}

fn double_option_string<'de, D>(de: D) -> std::result::Result<Option<Option<String>>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    Ok(Some(Option::deserialize(de)?))
}

/// Vacation / auto-reply settings (rendered as Sieve `vacation`).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VacationSettings {
    pub mailbox_username: String,
    pub active: bool,
    pub subject: String,
    pub body: String,
    #[serde(default)]
    pub start_at: Option<DateTime<Utc>>,
    #[serde(default)]
    pub end_at: Option<DateTime<Utc>>,
    pub interval_days: i32,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpsertVacation {
    #[serde(default = "default_true")]
    pub active: bool,
    #[serde(default)]
    pub subject: String,
    pub body: String,
    #[serde(default)]
    pub start_at: Option<DateTime<Utc>>,
    #[serde(default)]
    pub end_at: Option<DateTime<Utc>>,
    #[serde(default = "default_vacation_interval")]
    pub interval_days: i32,
}

fn default_vacation_interval() -> i32 {
    1
}

/// Mailbox forwarding (redirect with optional keep-copy).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MailboxForwarding {
    pub mailbox_username: String,
    pub destinations: Vec<String>,
    pub keep_copy: bool,
    pub active: bool,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpsertForwarding {
    pub destinations: Vec<String>,
    #[serde(default = "default_true")]
    pub keep_copy: bool,
    #[serde(default = "default_true")]
    pub active: bool,
}

/// App-specific password for per-protocol access (IMAP/SMTP/DAV/EAS/JMAP/Sieve).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppPassword {
    pub id: Uuid,
    pub mailbox_username: String,
    pub label: String,
    #[serde(default, skip_serializing)]
    pub password_hash: String,
    pub protocols: Vec<String>,
    pub active: bool,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DkimAlgorithm {
    Ed25519,
    Rsa2048,
    Rsa4096,
}

/// Domain DKIM signing key.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DkimKey {
    pub id: Uuid,
    pub domain: String,
    pub selector: String,
    pub algorithm: DkimAlgorithm,
    #[serde(default, skip_serializing)]
    pub private_key_pem: String,
    pub public_key_b64: String,
    pub dns_txt_record: String,
    pub active: bool,
    pub created_at: DateTime<Utc>,
}

/// Sender-dependent outbound relayhost configuration.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RelayHost {
    pub id: Uuid,
    pub hostname: String,
    pub port: u16,
    pub username: Option<String>,
    #[serde(default, skip_serializing)]
    pub password: Option<String>,
    #[serde(default)]
    pub sender_domain: Option<String>,
    pub active: bool,
    pub created_at: DateTime<Utc>,
}

/// Postfix/mxwire-style transport map routing a destination domain or address to a nexthop.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TransportMap {
    pub id: Uuid,
    pub destination: String,
    pub nexthop: String,
    pub username: Option<String>,
    #[serde(default, skip_serializing)]
    pub password: Option<String>,
    pub active: bool,
    pub created_at: DateTime<Utc>,
}

/// Trusted inbound forwarding host (IP or CIDR) with optional spam-filter bypass.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ForwardingHost {
    pub id: Uuid,
    pub host: String,
    pub keep_spam_filter: bool,
    pub description: String,
    pub active: bool,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TlsPolicyMode {
    None,
    Opportunistic,
    Encrypt,
    Dane,
    DaneOnly,
    Fingerprint,
    Verify,
    Secure,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TlsPolicy {
    pub id: Uuid,
    pub destination: String,
    pub policy: TlsPolicyMode,
    #[serde(default)]
    pub params: String,
    pub active: bool,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BccType {
    Sender,
    Recipient,
}

/// Sender or recipient BCC map rule.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BccMap {
    pub id: Uuid,
    pub local_dest: String,
    pub bcc_dest: String,
    pub domain: String,
    pub bcc_type: BccType,
    pub active: bool,
    pub created_at: DateTime<Utc>,
}

/// Recipient or sender canonical address rewrite mapping.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RecipientMap {
    pub id: Uuid,
    pub source_pattern: String,
    pub target_address: String,
    pub active: bool,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SpamPolicyKind {
    Whitelist,
    Blacklist,
}

/// Per-domain or per-mailbox allowlist / blocklist entry.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SpamPolicy {
    pub id: Uuid,
    pub scope: String,
    pub kind: SpamPolicyKind,
    pub value: String,
    pub active: bool,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum MtaStsMode {
    Enforce,
    Testing,
    None,
}

impl MtaStsMode {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Enforce => "enforce",
            Self::Testing => "testing",
            Self::None => "none",
        }
    }
}

/// Per-domain RFC 8461 MTA-STS policy configuration.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MtaStsPolicy {
    pub domain: String,
    pub mode: MtaStsMode,
    pub mx_hosts: Vec<String>,
    pub max_age: u64,
    pub updated_at: DateTime<Utc>,
}

/// Quarantined message held by `mxshield` for admin/user review.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QuarantineItem {
    pub id: Uuid,
    pub queue_id: String,
    pub sender: String,
    pub recipient: String,
    pub subject: String,
    pub spam_score: f32,
    pub symbols: Vec<String>,
    pub action: String,
    pub raw_size_bytes: i64,
    pub released: bool,
    #[serde(default)]
    pub raw_message: Option<String>,
    pub created_at: DateTime<Utc>,
}

/// Outbound queued message entry reported by `mxwire`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QueuedMessage {
    pub id: String,
    pub sender: String,
    pub recipients: Vec<String>,
    pub size_bytes: u64,
    pub attempts: u32,
    pub last_error: Option<String>,
    pub next_attempt_at: Option<DateTime<Utc>>,
    /// Held messages are not retried until released.
    #[serde(default)]
    pub held: bool,
    pub created_at: DateTime<Utc>,
}

impl QueuedMessage {
    /// active (due) | deferred (waiting) | hold
    pub fn queue_state(&self, now: DateTime<Utc>) -> &'static str {
        if self.held {
            "hold"
        } else if self.next_attempt_at.is_some_and(|t| t > now) {
            "deferred"
        } else {
            "active"
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RateLimitRule {
    pub id: Uuid,
    pub object: String,
    pub max_messages: i32,
    pub timeframe_secs: i32,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AuditLogEntry {
    pub id: Uuid,
    pub actor: String,
    pub action: String,
    pub target: String,
    pub details: String,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AdminRole {
    SuperAdmin,
    DomainAdmin,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AdminUser {
    pub username: String,
    #[serde(default, skip_serializing)]
    pub password_hash: String,
    pub role: AdminRole,
    #[serde(default)]
    pub allowed_domains: Vec<String>,
    #[serde(default)]
    pub acl_permissions: Vec<String>,
    pub active: bool,
    pub created_at: DateTime<Utc>,
}

/// TOTP (RFC 6238) 2FA enrollment record for an admin or mailbox user.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TotpEnrollment {
    pub username: String,
    #[serde(default, skip_serializing)]
    pub secret_base32: String,
    pub verified: bool,
    #[serde(default, skip_serializing)]
    pub recovery_code_hashes: Vec<String>,
    pub created_at: DateTime<Utc>,
}

/// Stored WebAuthn / FIDO2 credential for passwordless or 2FA login.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WebAuthnCredential {
    pub id: Uuid,
    pub username: String,
    pub credential_id: String,
    pub public_key_b64: String,
    pub label: String,
    pub sign_count: u32,
    pub created_at: DateTime<Utc>,
}

/// Registered OAuth2 / OIDC client application.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OAuth2Client {
    pub client_id: String,
    #[serde(default, skip_serializing)]
    pub client_secret_hash: String,
    pub name: String,
    pub redirect_uris: Vec<String>,
    pub allowed_scopes: Vec<String>,
    pub active: bool,
    pub created_at: DateTime<Utc>,
}

/// Issued OAuth2 authorization code (short-lived, single-use).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OAuth2AuthCode {
    pub code_hash: String,
    pub client_id: String,
    pub username: String,
    pub redirect_uri: String,
    pub scope: String,
    pub code_challenge: Option<String>,
    pub code_challenge_method: Option<String>,
    pub nonce: Option<String>,
    pub expires_at: DateTime<Utc>,
}

/// Issued OAuth2 access & refresh token pair.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OAuth2Token {
    pub id: Uuid,
    pub access_token_hash: String,
    pub refresh_token_hash: Option<String>,
    pub client_id: String,
    pub username: String,
    pub scope: String,
    pub expires_at: DateTime<Utc>,
    pub revoked: bool,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ApiKey {
    pub id: Uuid,
    pub label: String,
    #[serde(default, skip_serializing)]
    pub key_hash: String,
    pub owner_username: String,
    pub read_only: bool,
    pub active: bool,
    pub created_at: DateTime<Utc>,
    pub expires_at: Option<DateTime<Utc>>,
    #[serde(default)]
    pub last_used_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Session {
    pub id: Uuid,
    #[serde(default, skip_serializing)]
    pub token_hash: String,
    pub username: String,
    pub is_admin: bool,
    /// Super-admin username when this mailbox session was minted by admin
    /// impersonation ("login as user"); `None` for ordinary logins. Such a
    /// session is blocked from credential changes (password, 2FA, app
    /// passwords, further impersonation, OAuth2 grants).
    #[serde(default)]
    pub impersonated_by: Option<String>,
    pub created_at: DateTime<Utc>,
    pub expires_at: DateTime<Utc>,
}

/// Active IP ban record from `mailox-guard`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BanEntry {
    pub ip: IpAddr,
    pub reason: String,
    pub service: String,
    pub banned_at: DateTime<Utc>,
    pub expires_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum HealthStatus {
    Healthy,
    Degraded,
    Unhealthy,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ServiceHealth {
    pub name: String,
    pub status: HealthStatus,
    pub detail: String,
    pub checked_at: DateTime<Utc>,
}

/// Validate a domain name in lowercase ASCII form.
pub fn validate_domain_name(domain: &str) -> crate::core::Result<String> {
    let normalized = domain.trim().to_ascii_lowercase();
    if normalized.is_empty()
        || normalized.len() > 253
        || !normalized.contains('.')
        || normalized.starts_with('.')
        || normalized.ends_with('.')
    {
        return Err(crate::core::MailoxError::Validation(format!(
            "invalid domain name: '{domain}'"
        )));
    }
    for label in normalized.split('.') {
        if label.is_empty()
            || label.len() > 63
            || label.starts_with('-')
            || label.ends_with('-')
            || !label
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        {
            return Err(crate::core::MailoxError::Validation(format!(
                "invalid domain label '{label}' in '{domain}'"
            )));
        }
    }
    Ok(normalized)
}

/// Validate a mailbox local part.
pub fn validate_local_part(local_part: &str) -> crate::core::Result<String> {
    let normalized = local_part.trim().to_ascii_lowercase();
    if normalized.is_empty()
        || normalized.len() > 64
        || normalized.starts_with('.')
        || normalized.ends_with('.')
        || normalized.contains("..")
        || !normalized.bytes().all(|b| {
            b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'.' | b'_' | b'-' | b'+')
        })
    {
        return Err(crate::core::MailoxError::Validation(format!(
            "invalid local part: '{local_part}'"
        )));
    }
    Ok(normalized)
}

/// Validate + normalize a full email address (`local@domain`).
pub fn validate_email_address(address: &str) -> crate::core::Result<String> {
    let normalized = address.trim().to_ascii_lowercase();
    let (local, domain) = normalized.split_once('@').ok_or_else(|| {
        crate::core::MailoxError::Validation(format!("invalid email address: '{address}'"))
    })?;
    if normalized.matches('@').count() != 1 {
        return Err(crate::core::MailoxError::Validation(format!(
            "invalid email address: '{address}'"
        )));
    }
    // External destinations may use characters validate_local_part rejects
    // (e.g. `!#$`), so only enforce structural sanity here.
    if local.is_empty()
        || local.len() > 64
        || local.starts_with('.')
        || local.ends_with('.')
        || local.contains("..")
        || local.chars().any(|c| {
            c.is_whitespace()
                || c.is_control()
                || matches!(c, '<' | '>' | '(' | ')' | '[' | ']' | ':' | ';' | ',' | '"')
        })
    {
        return Err(crate::core::MailoxError::Validation(format!(
            "invalid email local part in '{address}'"
        )));
    }
    let domain = validate_domain_name(domain)?;
    Ok(format!("{local}@{domain}"))
}
