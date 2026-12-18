use axum::extract::FromRequestParts;
use chrono::Utc;
use http::request::Parts;
use mailox_core::{password::hash_token, MailoxError};

use crate::{error::ApiError, state::AppState};

/// Authenticated administrator extracted from `X-API-Key` or `Authorization: Bearer <token>`.
#[derive(Debug, Clone)]
pub struct AuthenticatedAdmin {
    pub username: String,
    pub read_only: bool,
}

impl FromRequestParts<AppState> for AuthenticatedAdmin {
    type Rejection = ApiError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        state.metrics.inc_http_requests();

        let token = extract_token(parts).ok_or_else(|| {
            state.metrics.inc_auth_failures();
            ApiError(MailoxError::Unauthorized(
                "missing X-API-Key or Authorization Bearer token".into(),
            ))
        })?;

        // Check bootstrap API key from config/env first (useful for initial provisioning)
        if let Some(ref bootstrap) = state.config.server.bootstrap_api_key {
            if !bootstrap.is_empty() && token == bootstrap.as_str() {
                return Ok(Self {
                    username: "bootstrap-admin".into(),
                    read_only: false,
                });
            }
        }

        let digest = hash_token(&token);

        if let Some(api_key) = state.repo.find_api_key_by_hash(&digest).await? {
            if api_key.active && api_key.expires_at.map_or(true, |exp| exp > Utc::now()) {
                return Ok(Self {
                    username: api_key.owner_username,
                    read_only: api_key.read_only,
                });
            }
        }

        if let Some(session) = state.repo.find_session_by_hash(&digest).await? {
            if session.is_admin && session.expires_at > Utc::now() {
                return Ok(Self {
                    username: session.username,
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

fn extract_token(parts: &Parts) -> Option<String> {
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
    None
}
