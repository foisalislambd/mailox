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
}

/// A user mailbox (Mailcow `mailbox` parity).
#[allow(clippy::struct_excessive_bools)]
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Mailbox {
    pub username: String,
    pub local_part: String,
    pub domain: String,
    pub display_name: String,
    #[serde(skip_serializing)]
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

/// An email alias / forwarder.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Alias {
    pub id: Uuid,
    pub address: String,
    pub goto: Vec<String>,
    pub domain: String,
    pub active: bool,
    pub is_catch_all: bool,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CreateAlias {
    pub address: String,
    pub goto: Vec<String>,
    pub domain: String,
    #[serde(default = "default_true")]
    pub active: bool,
}

/// App-specific password for legacy IMAP/SMTP/DAV clients.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppPassword {
    pub id: Uuid,
    pub mailbox_username: String,
    pub label: String,
    #[serde(skip_serializing)]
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
}

/// Domain DKIM signing key.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DkimKey {
    pub id: Uuid,
    pub domain: String,
    pub selector: String,
    pub algorithm: DkimAlgorithm,
    #[serde(skip_serializing)]
    pub private_key_pem: String,
    pub public_key_b64: String,
    pub dns_txt_record: String,
    pub active: bool,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RelayHost {
    pub id: Uuid,
    pub hostname: String,
    pub port: u16,
    pub username: Option<String>,
    pub active: bool,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TlsPolicyMode {
    Opportunistic,
    Encrypt,
    Dane,
    DaneOnly,
    Verify,
    Secure,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TlsPolicy {
    pub id: Uuid,
    pub destination: String,
    pub policy: TlsPolicyMode,
    pub active: bool,
    pub created_at: DateTime<Utc>,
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
    pub created_at: DateTime<Utc>,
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
    #[serde(skip_serializing)]
    pub password_hash: String,
    pub role: AdminRole,
    pub active: bool,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ApiKey {
    pub id: Uuid,
    pub label: String,
    #[serde(skip_serializing)]
    pub key_hash: String,
    pub owner_username: String,
    pub read_only: bool,
    pub active: bool,
    pub created_at: DateTime<Utc>,
    pub expires_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Session {
    pub id: Uuid,
    #[serde(skip_serializing)]
    pub token_hash: String,
    pub username: String,
    pub is_admin: bool,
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
pub fn validate_domain_name(domain: &str) -> crate::Result<String> {
    let normalized = domain.trim().to_ascii_lowercase();
    if normalized.is_empty()
        || normalized.len() > 253
        || !normalized.contains('.')
        || normalized.starts_with('.')
        || normalized.ends_with('.')
    {
        return Err(crate::MailoxError::Validation(format!(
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
            return Err(crate::MailoxError::Validation(format!(
                "invalid domain label '{label}' in '{domain}'"
            )));
        }
    }
    Ok(normalized)
}

/// Validate a mailbox local part.
pub fn validate_local_part(local_part: &str) -> crate::Result<String> {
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
        return Err(crate::MailoxError::Validation(format!(
            "invalid local part: '{local_part}'"
        )));
    }
    Ok(normalized)
}
