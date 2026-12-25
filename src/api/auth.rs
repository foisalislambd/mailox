//! API Key, Session, and Scoped Domain-Admin RBAC authentication extractors.
//!
//! Security rules enforced here:
//! - An API key / admin session whose owner admin row is missing or
//!   `active = false` is rejected. It must never fall back to SuperAdmin
//!   (the configured bootstrap key is the only ownerless credential).
//! - Mailbox-user sessions (`is_admin = false`) are not admin credentials;
//!   they only authenticate through [`AuthenticatedIdentity`] (e.g. OAuth2
//!   authorize), never through [`AuthenticatedAdmin`].
//! - When the peer IP is available (`ConnectInfo<SocketAddr>` extension,
//!   wired by the server via `into_make_service_with_connect_info`), auth
//!   is checked against the brute-force guard before credential validation
//!   and credential failures are recorded into it. Without `ConnectInfo`
//!   there is no trustworthy client IP (forwarded headers are spoofable),
//!   so guard feeding is skipped rather than faked.

use std::net::SocketAddr;

use crate::core::{
    models::{AdminRole, AuditLogEntry},
    password::hash_token,
    MailoxError,
};
use axum::extract::{ConnectInfo, FromRequestParts};
use chrono::Utc;
use http::request::Parts;
use uuid::Uuid;

use crate::api::{
    error::ApiError,
    middleware::{extract_cookie, SESSION_COOKIE_NAME},
    state::AppState,
};
use crate::guard::GuardDecision;

/// Authenticated administrator extracted from `X-API-Key`,
/// `Authorization: Bearer <token>`, or the `mailox_session` cookie.
#[derive(Debug, Clone)]
pub struct AuthenticatedAdmin {
    pub username: String,
    pub role: AdminRole,
    pub allowed_domains: Vec<String>,
    pub acl_permissions: Vec<String>,
    pub read_only: bool,
}

impl AuthenticatedAdmin {
    /// Reject requests from read-only API keys.
    pub fn require_write(&self) -> Result<(), ApiError> {
        if self.read_only {
            return Err(MailoxError::Forbidden("read-only API key".into()).into());
        }
        Ok(())
    }

    /// Reject requests from non-SuperAdmin accounts (read-only keys allowed).
    pub fn require_super_admin_role(&self) -> Result<(), ApiError> {
        if self.role != AdminRole::SuperAdmin {
            return Err(MailoxError::Forbidden("super_admin role required".into()).into());
        }
        Ok(())
    }

    /// Reject requests from non-SuperAdmin accounts and read-only API keys.
    pub fn require_super_admin(&self) -> Result<(), ApiError> {
        self.require_write()?;
        self.require_super_admin_role()
    }

    pub fn is_super_admin(&self) -> bool {
        self.role == AdminRole::SuperAdmin
    }

    /// Whether this admin may access `domain`: SuperAdmins may access all
    /// domains, DomainAdmins only domains listed in `allowed_domains`.
    pub fn can_access_domain(&self, domain: &str) -> bool {
        if self.is_super_admin() {
            return true;
        }
        let target = domain.trim();
        !target.is_empty()
            && self
                .allowed_domains
                .iter()
                .any(|d| d.trim().eq_ignore_ascii_case(target))
    }

    /// Enforce per-domain RBAC scope (see [`Self::can_access_domain`]).
    pub fn require_domain_access(&self, domain: &str) -> Result<(), ApiError> {
        if self.can_access_domain(domain) {
            Ok(())
        } else {
            Err(MailoxError::Forbidden(format!(
                "domain_admin '{}' does not have access to domain '{}'",
                self.username,
                domain.trim().to_ascii_lowercase()
            ))
            .into())
        }
    }

    /// Enforce RBAC scope for an email address (`user@domain`). Addresses
    /// without a domain part are SuperAdmin-only.
    pub fn require_address_access(&self, address: &str) -> Result<(), ApiError> {
        match domain_of_address(address) {
            Some(domain) => self.require_domain_access(&domain),
            None if self.is_super_admin() => Ok(()),
            None => Err(MailoxError::Forbidden(format!(
                "domain_admin '{}' does not have access to '{address}'",
                self.username
            ))
            .into()),
        }
    }

    /// Whether this admin may access the domain part of `address`.
    pub fn can_access_address(&self, address: &str) -> bool {
        match domain_of_address(address) {
            Some(domain) => self.can_access_domain(&domain),
            None => self.is_super_admin(),
        }
    }
}

/// Extract the lowercased domain part of an email address, if present.
pub(crate) fn domain_of_address(address: &str) -> Option<String> {
    let (_, domain) = address.trim().rsplit_once('@')?;
    let domain = domain.trim().trim_end_matches('.').to_ascii_lowercase();
    if domain.is_empty() || domain.contains(char::is_whitespace) {
        None
    } else {
        Some(domain)
    }
}

/// Append an audit-log entry, logging (not swallowing) any failure.
/// Audit failures never fail the request that already succeeded.
pub(crate) async fn append_audit_log_logged(
    state: &AppState,
    actor: &str,
    action: &str,
    target: &str,
    details: String,
) {
    let entry = AuditLogEntry {
        id: Uuid::new_v4(),
        actor: actor.to_string(),
        action: action.to_string(),
        target: target.to_string(),
        details,
        created_at: Utc::now(),
    };
    if let Err(err) = state.repo.append_audit_log(entry).await {
        tracing::error!(%err, action, target, "failed to append audit log entry");
    }
}

/// Any authenticated identity: an admin (API key / admin session /
/// bootstrap key) or a mailbox user (mailbox session). Used where the
/// authorizing user may be a mailbox user, e.g. OAuth2 authorize. The
/// username always comes from the credential, never from request data.
#[derive(Debug, Clone)]
pub struct AuthenticatedIdentity {
    pub username: String,
    /// Present when the credential is an admin credential.
    pub admin: Option<AuthenticatedAdmin>,
    /// Super-admin username when this is an impersonated mailbox session
    /// (admin "login as user"); `None` otherwise.
    pub impersonated_by: Option<String>,
}

impl AuthenticatedIdentity {
    pub fn is_read_only(&self) -> bool {
        self.admin.as_ref().is_some_and(|a| a.read_only)
    }

    pub fn is_impersonated(&self) -> bool {
        self.impersonated_by.is_some()
    }
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (&x, &y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

fn peer_ip(parts: &Parts) -> Option<std::net::IpAddr> {
    parts
        .extensions
        .get::<ConnectInfo<SocketAddr>>()
        .map(|info| info.0.ip())
}

/// Real client IP behind Traefik: `X-Forwarded-For` is honored only when
/// the direct peer is a configured trusted proxy; the client is the
/// right-most XFF entry that is not itself a trusted proxy (entries a
/// client spoofed to the left of the real one are ignored). Direct
/// clients cannot spoof their IP with forwarded headers.
pub fn client_ip(
    peer: Option<std::net::IpAddr>,
    forwarded_for: Option<&str>,
    trusted_proxy_cidrs: &[String],
) -> Option<std::net::IpAddr> {
    let peer = peer?;
    let trusted: Vec<crate::guard::cidr::CidrNet> = trusted_proxy_cidrs
        .iter()
        .filter_map(|c| crate::guard::cidr::CidrNet::parse(c).ok())
        .collect();
    let is_trusted = |ip: std::net::IpAddr| trusted.iter().any(|net| net.contains(ip));
    if !is_trusted(peer) {
        return Some(peer);
    }
    let Some(xff) = forwarded_for else {
        return Some(peer);
    };
    let chain: Vec<std::net::IpAddr> = xff
        .split(',')
        .filter_map(|part| part.trim().parse().ok())
        .collect();
    for ip in chain.iter().rev() {
        if !is_trusted(*ip) {
            return Some(*ip);
        }
    }
    chain.first().copied().or(Some(peer))
}

/// Client IP for a request, honoring trusted-proxy forwarded headers.
pub fn request_client_ip(parts: &Parts, state: &AppState) -> Option<std::net::IpAddr> {
    let xff = parts
        .headers
        .get("x-forwarded-for")
        .and_then(|v| v.to_str().ok());
    client_ip(
        peer_ip(parts),
        xff,
        &state.config.server.trusted_proxy_cidrs,
    )
}

/// Record a credential failure into the brute-force guard (best effort;
/// guard store errors are logged, never mask the auth result).
async fn record_auth_failure(state: &AppState, ip: Option<std::net::IpAddr>, reason: &str) {
    state.metrics.inc_auth_failures();
    if let Some(ip) = ip {
        match state.guard.record_failure(ip, "api", reason).await {
            Ok(GuardDecision::Banned { entry }) => {
                tracing::warn!(%ip, expires_at = %entry.expires_at, "IP banned after repeated API auth failures");
            }
            Ok(_) => {}
            Err(err) => {
                tracing::error!(%err, %ip, "failed to record API auth failure in guard");
            }
        }
    }
}

async fn record_auth_success(state: &AppState, ip: Option<std::net::IpAddr>) {
    if let Some(ip) = ip {
        if let Err(err) = state.guard.record_success(ip).await {
            tracing::error!(%err, %ip, "failed to clear API auth failures in guard");
        }
    }
}

fn unauthorized(message: &str) -> ApiError {
    ApiError(MailoxError::Unauthorized(message.into()))
}

/// Resolve the presented credential to an identity, enforcing owner
/// existence/activity and feeding the brute-force guard.
async fn resolve_identity(
    parts: &Parts,
    state: &AppState,
) -> Result<AuthenticatedIdentity, ApiError> {
    let ip = request_client_ip(parts, state);
    let token = extract_token(parts);
    resolve_identity_for_token(state, token, ip).await
}

/// Resolve one specific credential token (used by browser-session
/// endpoints, where the session cookie must win over a stored API key the
/// panel also sends). Same owner/activity and guard rules as the
/// extractor path.
pub(crate) async fn resolve_identity_for_token(
    state: &AppState,
    token: Option<String>,
    ip: Option<std::net::IpAddr>,
) -> Result<AuthenticatedIdentity, ApiError> {
    // Fail2ban gate: a banned IP is rejected before credential checks.
    // Guard store errors fail open (logged) so a cache outage cannot lock
    // every admin out; an actual ban decision is always enforced.
    if let Some(ip) = ip {
        match state.guard.check_ip(ip).await {
            Ok(GuardDecision::Banned { entry }) => {
                state.metrics.inc_auth_failures();
                return Err(ApiError(MailoxError::RateLimited(format!(
                    "IP {ip} is temporarily banned until {}",
                    entry.expires_at.to_rfc3339()
                ))));
            }
            Ok(_) => {}
            Err(err) => {
                tracing::error!(%err, %ip, "guard check_ip failed; continuing auth");
            }
        }
    }

    let Some(token) = token else {
        // No credential presented: not a brute-force guess, don't feed guard.
        state.metrics.inc_auth_failures();
        return Err(unauthorized(
            "missing X-API-Key or Authorization Bearer token",
        ));
    };

    // Bootstrap key: the only credential without an owner admin row.
    if let Some(ref bootstrap) = state.config.server.bootstrap_api_key {
        if !bootstrap.is_empty() && constant_time_eq(token.as_bytes(), bootstrap.as_bytes()) {
            record_auth_success(state, ip).await;
            let admin = AuthenticatedAdmin {
                username: "bootstrap-admin".into(),
                role: AdminRole::SuperAdmin,
                allowed_domains: Vec::new(),
                acl_permissions: Vec::new(),
                read_only: false,
            };
            return Ok(AuthenticatedIdentity {
                username: admin.username.clone(),
                admin: Some(admin),
                impersonated_by: None,
            });
        }
    }

    let digest = hash_token(&token);

    if let Some(api_key) = state.repo.find_api_key_by_hash(&digest).await? {
        let expired = api_key.expires_at.is_some_and(|exp| exp <= Utc::now());
        if !api_key.active || expired {
            record_auth_failure(state, ip, "inactive or expired API key").await;
            return Err(unauthorized("invalid or expired credentials"));
        }
        // Owner must exist and be active; never fall back to SuperAdmin.
        let Some(owner) = state.repo.get_admin(&api_key.owner_username).await? else {
            tracing::warn!(
                owner = %api_key.owner_username,
                "API key owner admin row missing; rejecting (no SuperAdmin fallback)"
            );
            record_auth_failure(state, ip, "API key owner missing").await;
            return Err(unauthorized("invalid or expired credentials"));
        };
        if !owner.active {
            record_auth_failure(state, ip, "API key owner inactive").await;
            return Err(unauthorized("invalid or expired credentials"));
        }
        record_auth_success(state, ip).await;
        let _ = state.repo.touch_api_key_last_used(api_key.id).await;
        let admin = AuthenticatedAdmin {
            username: api_key.owner_username,
            role: owner.role,
            allowed_domains: owner.allowed_domains,
            acl_permissions: owner.acl_permissions,
            read_only: api_key.read_only,
        };
        return Ok(AuthenticatedIdentity {
            username: admin.username.clone(),
            admin: Some(admin),
            impersonated_by: None,
        });
    }

    if let Some(session) = state.repo.find_session_by_hash(&digest).await? {
        if session.expires_at <= Utc::now() {
            record_auth_failure(state, ip, "expired session").await;
            return Err(unauthorized("invalid or expired credentials"));
        }
        if session.is_admin {
            // Impersonation only ever mints mailbox sessions; an admin
            // session carrying an impersonator is not a shape we issue.
            if session.impersonated_by.is_some() {
                record_auth_failure(state, ip, "admin session with impersonator").await;
                return Err(unauthorized("invalid or expired credentials"));
            }
            let Some(owner) = state.repo.get_admin(&session.username).await? else {
                tracing::warn!(
                    owner = %session.username,
                    "admin session owner row missing; rejecting (no SuperAdmin fallback)"
                );
                record_auth_failure(state, ip, "session owner missing").await;
                return Err(unauthorized("invalid or expired credentials"));
            };
            if !owner.active {
                record_auth_failure(state, ip, "session owner inactive").await;
                return Err(unauthorized("invalid or expired credentials"));
            }
            record_auth_success(state, ip).await;
            let admin = AuthenticatedAdmin {
                username: session.username,
                role: owner.role,
                allowed_domains: owner.allowed_domains,
                acl_permissions: owner.acl_permissions,
                read_only: false,
            };
            return Ok(AuthenticatedIdentity {
                username: admin.username.clone(),
                admin: Some(admin),
                impersonated_by: None,
            });
        }
        // Mailbox-user session: the mailbox must still exist and be active.
        // An impersonated session additionally dies with its impersonator:
        // the super-admin must still exist, be active, and still hold the
        // super_admin role.
        if let Some(impersonator) = &session.impersonated_by {
            let impersonator_ok = state
                .repo
                .get_admin(impersonator)
                .await?
                .is_some_and(|a| a.active && a.role == AdminRole::SuperAdmin);
            if !impersonator_ok {
                record_auth_failure(state, ip, "impersonator missing, inactive, or demoted").await;
                return Err(unauthorized("invalid or expired credentials"));
            }
        }
        match state.repo.get_mailbox(&session.username).await? {
            Some(mailbox) if mailbox.active => {
                record_auth_success(state, ip).await;
                return Ok(AuthenticatedIdentity {
                    username: session.username,
                    admin: None,
                    impersonated_by: session.impersonated_by,
                });
            }
            _ => {
                record_auth_failure(state, ip, "mailbox session owner missing or inactive").await;
                return Err(unauthorized("invalid or expired credentials"));
            }
        }
    }

    record_auth_failure(state, ip, "invalid API key or session").await;
    Err(unauthorized("invalid or expired credentials"))
}

impl FromRequestParts<AppState> for AuthenticatedAdmin {
    type Rejection = ApiError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        let identity = resolve_identity(parts, state).await?;
        // A valid mailbox-user session is not an admin credential. It is a
        // genuine credential, so this is not recorded as a guard failure.
        identity
            .admin
            .ok_or_else(|| unauthorized("admin credentials required"))
    }
}

impl FromRequestParts<AppState> for AuthenticatedIdentity {
    type Rejection = ApiError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        resolve_identity(parts, state).await
    }
}

pub(crate) fn extract_token(parts: &Parts) -> Option<String> {
    if let Some(val) = parts.headers.get("x-api-key") {
        if let Ok(s) = val.to_str() {
            let trimmed = s.trim();
            if !trimmed.is_empty() {
                return Some(trimmed.to_string());
            }
        }
    }
    if let Some(val) = parts.headers.get(http::header::AUTHORIZATION) {
        if let Ok(s) = val.to_str() {
            if let Some(bearer) = s
                .strip_prefix("Bearer ")
                .or_else(|| s.strip_prefix("bearer "))
            {
                let trimmed = bearer.trim();
                if !trimmed.is_empty() {
                    return Some(trimmed.to_string());
                }
            }
        }
    }
    extract_cookie(&parts.headers, SESSION_COOKIE_NAME)
}

/// The browser session named by the `mailox_session` cookie, if it exists
/// and has not expired. Deliberately ignores `X-API-Key` / Bearer: the
/// panel sends a stored API key alongside the cookie, and browser-session
/// endpoints (impersonation, `me`, password change) must act on the
/// browser identity, not the stored key.
pub(crate) async fn cookie_session(
    state: &AppState,
    headers: &http::HeaderMap,
) -> Result<Option<crate::core::models::Session>, ApiError> {
    let Some(token) = extract_cookie(headers, SESSION_COOKIE_NAME) else {
        return Ok(None);
    };
    let session = state.repo.find_session_by_hash(&hash_token(&token)).await?;
    Ok(session.filter(|s| s.expires_at > Utc::now()))
}

/// Block credential/admin operations while the browser is impersonating a
/// mailbox, even when a stored API key would otherwise authorize them.
/// The admin must return to their own identity first.
pub(crate) async fn reject_if_impersonated(
    state: &AppState,
    headers: &http::HeaderMap,
    action: &str,
) -> Result<(), ApiError> {
    if let Some(session) = cookie_session(state, headers).await? {
        if let Some(impersonator) = &session.impersonated_by {
            append_audit_log_logged(
                state,
                impersonator,
                "auth.impersonate.blocked",
                &session.username,
                format!("blocked {action} while impersonating"),
            )
            .await;
            return Err(MailoxError::Forbidden(format!(
                "{action} is not allowed while viewing as {}; return to admin first",
                session.username
            ))
            .into());
        }
    }
    Ok(())
}

#[cfg(test)]
mod client_ip_tests {
    use super::client_ip;
    use std::net::IpAddr;

    fn ip(s: &str) -> IpAddr {
        s.parse().expect("ip")
    }

    #[test]
    fn forwarded_for_only_from_trusted_proxy() {
        let trusted = vec!["172.16.0.0/12".to_string(), "127.0.0.1/32".to_string()];
        // Traefik peer + XFF: real client wins, spoofed left entries ignored.
        assert_eq!(
            client_ip(
                Some(ip("172.19.0.5")),
                Some("1.2.3.4, 203.0.113.9"),
                &trusted
            ),
            Some(ip("203.0.113.9"))
        );
        // Direct internet peer cannot spoof via XFF.
        assert_eq!(
            client_ip(Some(ip("198.51.100.7")), Some("203.0.113.9"), &trusted),
            Some(ip("198.51.100.7"))
        );
        // Trusted peer without XFF falls back to peer.
        assert_eq!(
            client_ip(Some(ip("127.0.0.1")), None, &trusted),
            Some(ip("127.0.0.1"))
        );
        assert_eq!(client_ip(None, Some("203.0.113.9"), &trusted), None);
    }
}
