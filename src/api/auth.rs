//! API Key, Session, and Scoped Domain-Admin RBAC authentication extractor.

use crate::core::{models::AdminRole, password::hash_token, MailoxError};
use axum::extract::FromRequestParts;
use chrono::Utc;
use http::request::Parts;

use crate::api::{
    error::ApiError,
    middleware::{extract_cookie, SESSION_COOKIE_NAME},
    state::AppState,
};

/// Authenticated administrator extracted from `X-API-Key` or `Authorization: Bearer <token>`.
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

    /// Reject requests from non-SuperAdmin accounts.
    pub fn require_super_admin(&self) -> Result<(), ApiError> {
        self.require_write()?;
        if self.role != AdminRole::SuperAdmin {
            return Err(MailoxError::Forbidden("super_admin role required".into()).into());
        }
        Ok(())
    }

    /// Enforce per-domain RBAC scope: SuperAdmins may access all domains, while
    /// DomainAdmins may only manage domains explicitly listed in `allowed_domains`.
    pub fn require_domain_access(&self, domain: &str) -> Result<(), ApiError> {
        if self.role == AdminRole::SuperAdmin {
            return Ok(());
        }
        let target = domain.trim().to_ascii_lowercase();
        if self
            .allowed_domains
            .iter()
            .any(|d| d.trim().eq_ignore_ascii_case(&target))
        {
            Ok(())
        } else {
            Err(MailoxError::Forbidden(format!(
                "domain_admin '{}' does not have access to domain '{target}'",
                self.username
            ))
            .into())
        }
    }
}

impl FromRequestParts<AppState> for AuthenticatedAdmin {
    type Rejection = ApiError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        let token = extract_token(parts).ok_or_else(|| {
            state.metrics.inc_auth_failures();
            ApiError(MailoxError::Unauthorized(
                "missing X-API-Key or Authorization Bearer token".into(),
            ))
        })?;

        if let Some(ref bootstrap) = state.config.server.bootstrap_api_key {
            if !bootstrap.is_empty() && token == bootstrap.as_str() {
                return Ok(Self {
                    username: "bootstrap-admin".into(),
                    role: AdminRole::SuperAdmin,
                    allowed_domains: Vec::new(),
                    acl_permissions: Vec::new(),
                    read_only: false,
                });
            }
        }

        let digest = hash_token(&token);

        if let Some(api_key) = state.repo.find_api_key_by_hash(&digest).await? {
            if api_key.active && api_key.expires_at.map_or(true, |exp| exp > Utc::now()) {
                let (role, allowed_domains, acl_permissions) =
                    if let Some(user) = state.repo.get_admin(&api_key.owner_username).await? {
                        (user.role, user.allowed_domains, user.acl_permissions)
                    } else {
                        (AdminRole::SuperAdmin, Vec::new(), Vec::new())
                    };
                return Ok(Self {
                    username: api_key.owner_username,
                    role,
                    allowed_domains,
                    acl_permissions,
                    read_only: api_key.read_only,
                });
            }
        }

        if let Some(session) = state.repo.find_session_by_hash(&digest).await? {
            if session.is_admin && session.expires_at > Utc::now() {
                let (role, allowed_domains, acl_permissions) =
                    if let Some(user) = state.repo.get_admin(&session.username).await? {
                        (user.role, user.allowed_domains, user.acl_permissions)
                    } else {
                        (AdminRole::SuperAdmin, Vec::new(), Vec::new())
                    };
                return Ok(Self {
                    username: session.username,
                    role,
                    allowed_domains,
                    acl_permissions,
                    read_only: false,
                });
            }
        }

        state.metrics.inc_auth_failures();
        Err(ApiError(MailoxError::Unauthorized(
            "invalid or expired credentials".into(),
        )))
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
