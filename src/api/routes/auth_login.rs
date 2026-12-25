//! Real panel login: admin and mailbox-user email/password (+ optional TOTP),
//! server-side sessions in the `sessions` table, logout, identity, and
//! password change. API keys remain available for automation.

use std::net::SocketAddr;

use axum::{
    extract::{ConnectInfo, Extension, State},
    http::{header, HeaderMap, StatusCode},
    Json,
};
use chrono::{Duration, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::api::{
    auth::{client_ip, extract_token, AuthenticatedAdmin},
    error::ApiResult,
    middleware::SESSION_COOKIE_NAME,
    state::AppState,
};
use crate::core::{
    models::{AdminRole, AuditLogEntry, Session},
    password::{generate_token, hash_password, hash_token, verify_password},
    totp::verify_totp,
    MailoxError,
};

#[derive(Debug, Deserialize)]
pub struct LoginRequest {
    pub username: String,
    pub password: String,
    #[serde(default)]
    pub totp_code: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct LoginResponse {
    pub username: String,
    pub is_admin: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub role: Option<AdminRole>,
    pub expires_at: chrono::DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub struct ChangePasswordRequest {
    pub current_password: String,
    pub new_password: String,
}

fn unauthorized(msg: &str) -> crate::api::error::ApiError {
    MailoxError::Unauthorized(msg.into()).into()
}

async fn check_totp(
    state: &AppState,
    username: &str,
    code: Option<&str>,
) -> Result<(), crate::api::error::ApiError> {
    if let Some(enrollment) = state.repo.get_totp(username).await? {
        if enrollment.verified {
            let now = Utc::now().timestamp().max(0) as u64;
            let ok = code
                .map(|c| verify_totp(&enrollment.secret_base32, c, now, 1).unwrap_or(false))
                .unwrap_or(false);
            if !ok {
                return Err(unauthorized("valid TOTP code required"));
            }
        }
    }
    Ok(())
}

pub async fn login(
    State(state): State<AppState>,
    connect_info: Option<Extension<ConnectInfo<SocketAddr>>>,
    headers: HeaderMap,
    Json(payload): Json<LoginRequest>,
) -> ApiResult<(StatusCode, HeaderMap, Json<LoginResponse>)> {
    let username = payload.username.trim().to_ascii_lowercase();
    if username.is_empty() || payload.password.is_empty() {
        return Err(unauthorized("username and password required"));
    }

    // Fail2ban enforcement on the panel login path (previously bans only
    // gated API-key/session auth, so password guessing was unlimited).
    // Real client IP honors X-Forwarded-For only from trusted proxies.
    let ip = client_ip(
        connect_info.map(|info| info.0 .0.ip()),
        headers.get("x-forwarded-for").and_then(|v| v.to_str().ok()),
        &state.config.server.trusted_proxy_cidrs,
    );
    if let Some(ip) = ip {
        if let Ok(crate::guard::GuardDecision::Banned { entry }) = state.guard.check_ip(ip).await {
            state.metrics.inc_auth_failures();
            return Err(MailoxError::RateLimited(format!(
                "IP {ip} is temporarily banned until {}",
                entry.expires_at.to_rfc3339()
            ))
            .into());
        }
    }
    let record_failure = |state: AppState, ip: Option<std::net::IpAddr>| async move {
        state.metrics.inc_auth_failures();
        if let Some(ip) = ip {
            let _ = state
                .guard
                .record_failure(ip, "panel-login", "invalid username or password")
                .await;
        }
    };

    // Admin account first, then mailbox user.
    let (is_admin, role) = if let Some(admin) = state.repo.get_admin(&username).await? {
        if !admin.active || !verify_password(&payload.password, &admin.password_hash)? {
            record_failure(state.clone(), ip).await;
            return Err(unauthorized("invalid username or password"));
        }
        (true, Some(admin.role))
    } else if let Some(mailbox) = state.repo.get_mailbox(&username).await? {
        if !mailbox.active || !verify_password(&payload.password, &mailbox.password_hash)? {
            record_failure(state.clone(), ip).await;
            return Err(unauthorized("invalid username or password"));
        }
        (false, None)
    } else {
        record_failure(state.clone(), ip).await;
        return Err(unauthorized("invalid username or password"));
    };

    if let Err(err) = check_totp(&state, &username, payload.totp_code.as_deref()).await {
        record_failure(state.clone(), ip).await;
        return Err(err);
    }
    if let Some(ip) = ip {
        let _ = state.guard.record_success(ip).await;
    }

    let token = generate_token("mlx_sess_");
    let expires_at = Utc::now() + Duration::days(7);
    state
        .repo
        .save_session(Session {
            id: Uuid::new_v4(),
            token_hash: hash_token(&token),
            username: username.clone(),
            is_admin,
            created_at: Utc::now(),
            expires_at,
        })
        .await?;
    let _ = state
        .repo
        .append_audit_log(AuditLogEntry {
            id: Uuid::new_v4(),
            actor: username.clone(),
            action: "auth.login".into(),
            target: username.clone(),
            details: if is_admin {
                "admin login"
            } else {
                "mailbox login"
            }
            .into(),
            created_at: Utc::now(),
        })
        .await;

    let mut headers = HeaderMap::new();
    headers.insert(
        header::SET_COOKIE,
        format!(
            "{SESSION_COOKIE_NAME}={token}; Path=/; HttpOnly; SameSite=Lax; Max-Age={}",
            7 * 24 * 3600
        )
        .parse()
        .map_err(|_| unauthorized("session cookie error"))?,
    );
    Ok((
        StatusCode::OK,
        headers,
        Json(LoginResponse {
            username,
            is_admin,
            role,
            expires_at,
        }),
    ))
}

pub async fn logout(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> ApiResult<(StatusCode, HeaderMap)> {
    // Build a minimal Parts-like lookup via the raw headers.
    let mut parts_headers = headers.clone();
    let token = extract_token_from_headers(&mut parts_headers);
    if let Some(token) = token {
        let _ = state.repo.delete_session_by_hash(&hash_token(&token)).await;
    }
    let mut out = HeaderMap::new();
    out.insert(
        header::SET_COOKIE,
        format!("{SESSION_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0")
            .parse()
            .map_err(|_| unauthorized("session cookie error"))?,
    );
    Ok((StatusCode::NO_CONTENT, out))
}

fn extract_token_from_headers(headers: &mut HeaderMap) -> Option<String> {
    // Reuse the same precedence as the auth extractor by faking Parts is not
    // possible; replicate header/cookie lookup here.
    if let Some(v) = headers.get("x-api-key").and_then(|v| v.to_str().ok()) {
        if !v.trim().is_empty() {
            return Some(v.trim().to_string());
        }
    }
    if let Some(v) = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
    {
        if let Some(b) = v
            .strip_prefix("Bearer ")
            .or_else(|| v.strip_prefix("bearer "))
        {
            if !b.trim().is_empty() {
                return Some(b.trim().to_string());
            }
        }
    }
    let cookie = headers.get(header::COOKIE)?.to_str().ok()?;
    for part in cookie.split(';') {
        let part = part.trim();
        if let Some(v) = part.strip_prefix(&format!("{SESSION_COOKIE_NAME}=")) {
            if !v.is_empty() {
                return Some(v.to_string());
            }
        }
    }
    None
}

#[derive(Debug, Serialize)]
pub struct MeResponse {
    pub username: String,
    pub role: AdminRole,
    pub allowed_domains: Vec<String>,
    pub read_only: bool,
}

pub async fn me(admin: AuthenticatedAdmin) -> ApiResult<Json<MeResponse>> {
    Ok(Json(MeResponse {
        username: admin.username,
        role: admin.role,
        allowed_domains: admin.allowed_domains,
        read_only: admin.read_only,
    }))
}

pub async fn change_password(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<ChangePasswordRequest>,
) -> ApiResult<StatusCode> {
    if payload.new_password.len() < 10 {
        return Err(
            MailoxError::Validation("new password must be at least 10 characters".into()).into(),
        );
    }
    let mut headers = headers;
    let token =
        extract_token_from_headers(&mut headers).ok_or_else(|| unauthorized("login required"))?;
    let session = state
        .repo
        .find_session_by_hash(&hash_token(&token))
        .await?
        .filter(|s| s.expires_at > Utc::now())
        .ok_or_else(|| unauthorized("session expired"))?;
    let new_hash = hash_password(&payload.new_password)?;
    if session.is_admin {
        let mut admin = state
            .repo
            .get_admin(&session.username)
            .await?
            .ok_or_else(|| unauthorized("admin not found"))?;
        if !verify_password(&payload.current_password, &admin.password_hash)? {
            return Err(unauthorized("current password is incorrect"));
        }
        admin.password_hash = new_hash;
        state.repo.upsert_admin(admin).await?;
    } else {
        let mailbox = state
            .repo
            .get_mailbox(&session.username)
            .await?
            .ok_or_else(|| unauthorized("mailbox not found"))?;
        if !verify_password(&payload.current_password, &mailbox.password_hash)? {
            return Err(unauthorized("current password is incorrect"));
        }
        state
            .repo
            .update_mailbox_password(&session.username, &new_hash)
            .await?;
        // Copy the new Argon2 PHC to dovecrate (never plaintext).
        if let Err(err) = state
            .provisioner
            .set_password_hash(&session.username, &new_hash)
            .await
        {
            tracing::error!(user = %session.username, %err, "dovecrate password sync failed");
        }
    }
    Ok(StatusCode::NO_CONTENT)
}

// Keep extract_token referenced for parity with the extractor precedence.
#[allow(dead_code)]
fn _precedence(parts: &http::request::Parts) -> Option<String> {
    extract_token(parts)
}
