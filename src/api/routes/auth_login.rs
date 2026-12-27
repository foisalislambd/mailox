//! Real panel login: admin and mailbox-user email/password (+ optional TOTP),
//! server-side sessions in the `sessions` table, logout, identity, and
//! password change. API keys remain available for automation.

use std::net::SocketAddr;

use axum::{
    extract::{ConnectInfo, Extension, State},
    http::{header, HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use chrono::{Duration, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::api::{
    auth::{
        append_audit_log_logged, client_ip, cookie_session, extract_token,
        resolve_identity_for_token,
    },
    error::{ApiError, ApiResult},
    middleware::{extract_cookie, SESSION_COOKIE_NAME},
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

/// Outcome of the second login step, checked only after the password
/// has already verified.
///
/// Two-step contract for `POST /api/v1/auth/login`:
/// - No 2FA enrolled (or a valid code): login proceeds as before.
/// - 2FA enrolled but no code sent (step 1 of the two-step UI):
///   `401 {"error":"totp_required","status":401}`. This is NOT an auth
///   failure — the password was correct — so it must not record a
///   guard failure or count toward a ban.
/// - 2FA enrolled and a wrong code sent: `401` with
///   `"invalid TOTP code"`, and the caller records a guard failure.
enum TotpOutcome {
    /// No verified enrollment, or the supplied code is valid.
    Ok,
    /// Verified enrollment, but no (or an empty) code was supplied.
    Required,
    /// Verified enrollment and a non-empty code that did not verify.
    Invalid,
}

async fn check_totp(
    state: &AppState,
    username: &str,
    code: Option<&str>,
) -> Result<TotpOutcome, crate::api::error::ApiError> {
    if let Some(enrollment) = state.repo.get_totp(username).await? {
        if enrollment.verified {
            let Some(code) = code.map(str::trim).filter(|c| !c.is_empty()) else {
                return Ok(TotpOutcome::Required);
            };
            let now = Utc::now().timestamp().max(0) as u64;
            let ok = verify_totp(&enrollment.secret_base32, code, now, 1).unwrap_or(false);
            return Ok(if ok {
                TotpOutcome::Ok
            } else {
                TotpOutcome::Invalid
            });
        }
    }
    Ok(TotpOutcome::Ok)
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

    match check_totp(&state, &username, payload.totp_code.as_deref()).await? {
        TotpOutcome::Ok => {}
        // Step 1 of two-step login: password verified, code not yet
        // asked for. Signal the client to show the 2FA screen; never
        // record a guard/auth failure for this.
        TotpOutcome::Required => return Err(unauthorized("totp_required")),
        TotpOutcome::Invalid => {
            record_failure(state.clone(), ip).await;
            return Err(unauthorized("invalid TOTP code"));
        }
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
            impersonated_by: None,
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
    // Browser session first: logging out must kill the cookie session
    // (incl. an impersonated one), not no-op on a stored API key.
    let mut parts_headers = headers.clone();
    let token = extract_cookie(&headers, SESSION_COOKIE_NAME)
        .or_else(|| extract_token_from_headers(&mut parts_headers));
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
    pub is_admin: bool,
    /// Admin role; `null` for mailbox users (incl. impersonated sessions).
    pub role: Option<AdminRole>,
    pub allowed_domains: Vec<String>,
    pub read_only: bool,
    /// Super-admin behind an impersonated mailbox session; `null` otherwise.
    pub impersonated_by: Option<String>,
}

/// `GET /api/v1/auth/me` — current identity for admins AND mailbox users.
///
/// The browser session cookie wins over a stored API key the panel also
/// sends, so an impersonated (or plain mailbox) browser session reports
/// the mailbox identity instead of the admin key owner. With no valid
/// cookie session, API key / Bearer / bootstrap credentials work as
/// before (admin identity).
pub async fn me(
    State(state): State<AppState>,
    connect_info: Option<Extension<ConnectInfo<SocketAddr>>>,
    headers: HeaderMap,
) -> ApiResult<Json<MeResponse>> {
    let ip = client_ip(
        connect_info.map(|info| info.0 .0.ip()),
        headers.get("x-forwarded-for").and_then(|v| v.to_str().ok()),
        &state.config.server.trusted_proxy_cidrs,
    );
    let cookie_token = extract_cookie(&headers, SESSION_COOKIE_NAME);
    let identity = if let Some(token) = cookie_token {
        match resolve_identity_for_token(&state, Some(token), ip).await {
            Ok(identity) => identity,
            Err(cookie_err) => {
                // Stale cookie but a usable API credential: fall back so
                // stored-key panel users are not locked out by an expired
                // cookie. A *valid* cookie (incl. impersonation) always
                // wins above.
                let mut headers = headers.clone();
                if let Some(fallback) = extract_token_from_headers(&mut headers) {
                    resolve_identity_for_token(&state, Some(fallback), ip).await?
                } else {
                    return Err(cookie_err);
                }
            }
        }
    } else {
        let mut headers = headers.clone();
        let token = extract_token_from_headers(&mut headers);
        resolve_identity_for_token(&state, token, ip).await?
    };
    Ok(Json(match identity.admin {
        Some(admin) => MeResponse {
            username: admin.username,
            is_admin: true,
            role: Some(admin.role),
            allowed_domains: admin.allowed_domains,
            read_only: admin.read_only,
            impersonated_by: identity.impersonated_by,
        },
        None => MeResponse {
            username: identity.username,
            is_admin: false,
            role: None,
            allowed_domains: Vec::new(),
            read_only: false,
            impersonated_by: identity.impersonated_by,
        },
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
    // Browser session first: a stored API key must not shadow the cookie
    // (it is not a session token, so the lookup below would just fail).
    let session = if let Some(session) = cookie_session(&state, &headers).await? {
        session
    } else {
        let mut headers = headers.clone();
        let token = extract_token_from_headers(&mut headers)
            .ok_or_else(|| unauthorized("login required"))?;
        state
            .repo
            .find_session_by_hash(&hash_token(&token))
            .await?
            .filter(|s| s.expires_at > Utc::now())
            .ok_or_else(|| unauthorized("session expired"))?
    };
    if let Some(impersonator) = &session.impersonated_by {
        append_audit_log_logged(
            &state,
            impersonator,
            "auth.impersonate.blocked",
            &session.username,
            "blocked password change while impersonating".into(),
        )
        .await;
        return Err(MailoxError::Forbidden(format!(
            "password change is not allowed while viewing as {}; return to admin first",
            session.username
        ))
        .into());
    }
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

// ---------------------------------------------------------------------------
// Admin impersonation ("login as user")
// ---------------------------------------------------------------------------

/// Impersonated sessions are short-lived: at most this long, and never
/// past the admin session they were minted from.
const IMPERSONATION_MAX_HOURS: i64 = 4;

#[derive(Debug, Deserialize)]
pub struct ImpersonateRequest {
    pub email: String,
}

#[derive(Debug, Serialize)]
pub struct ImpersonateResponse {
    pub username: String,
    pub is_admin: bool,
    pub impersonated_by: Option<String>,
    pub expires_at: chrono::DateTime<Utc>,
}

fn session_cookie_header(token: &str, max_age_secs: i64) -> Result<header::HeaderValue, ApiError> {
    format!("{SESSION_COOKIE_NAME}={token}; Path=/; HttpOnly; SameSite=Lax; Max-Age={max_age_secs}")
        .parse()
        .map_err(|_| unauthorized("session cookie error"))
}

fn forbidden(msg: String) -> ApiError {
    MailoxError::Forbidden(msg).into()
}

/// `POST /api/v1/auth/impersonate { email }` — super-admin browser
/// session only. API keys (incl. bootstrap), domain admins, mailbox
/// sessions, and already-impersonated sessions are rejected; a stored API
/// key sent alongside the cookie is ignored, the cookie decides. The
/// admin session is replaced by a short-lived mailbox session recording
/// the impersonator; `POST /auth/impersonate/stop` mints a fresh admin
/// session back.
pub async fn impersonate(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<ImpersonateRequest>,
) -> ApiResult<(StatusCode, HeaderMap, Json<ImpersonateResponse>)> {
    let session = cookie_session(&state, &headers)
        .await?
        .ok_or_else(|| unauthorized("browser session required to log in as a mailbox"))?;
    if session.impersonated_by.is_some() {
        return Err(forbidden(
            "already viewing as a mailbox; return to admin before logging in as another user"
                .into(),
        ));
    }
    if !session.is_admin {
        return Err(forbidden(
            "only a super admin can log in as a mailbox".into(),
        ));
    }
    let admin = state
        .repo
        .get_admin(&session.username)
        .await?
        .filter(|a| a.active)
        .ok_or_else(|| unauthorized("admin session owner missing or inactive"))?;
    if admin.role != AdminRole::SuperAdmin {
        return Err(forbidden(
            "only a super admin can log in as a mailbox".into(),
        ));
    }

    let target = payload.email.trim().to_ascii_lowercase();
    if target.is_empty() {
        return Err(MailoxError::Validation("email is required".into()).into());
    }
    if target == admin.username.to_ascii_lowercase() {
        return Err(
            MailoxError::Validation("that mailbox is your own admin account".into()).into(),
        );
    }
    let mailbox = state
        .repo
        .get_mailbox(&target)
        .await?
        .ok_or_else(|| MailoxError::NotFound(format!("mailbox '{target}' not found")))?;
    if !mailbox.active {
        return Err(MailoxError::Validation(format!(
            "mailbox '{target}' is inactive and cannot be opened"
        ))
        .into());
    }

    let token = generate_token("mlx_sess_");
    let expires_at = session
        .expires_at
        .min(Utc::now() + Duration::hours(IMPERSONATION_MAX_HOURS));
    state
        .repo
        .save_session(Session {
            id: Uuid::new_v4(),
            token_hash: hash_token(&token),
            username: mailbox.username.clone(),
            is_admin: false,
            impersonated_by: Some(admin.username.clone()),
            created_at: Utc::now(),
            expires_at,
        })
        .await?;
    // One live browser credential at a time: retire the admin session.
    // (Stop mints a fresh one; the old token is never resurrected.)
    if let Some(old) = extract_cookie(&headers, SESSION_COOKIE_NAME) {
        if let Err(err) = state.repo.delete_session_by_hash(&hash_token(&old)).await {
            tracing::error!(%err, "failed to retire admin session on impersonate");
        }
    }
    append_audit_log_logged(
        &state,
        &admin.username,
        "auth.impersonate.start",
        &mailbox.username,
        format!("super admin opened webmail as {}", mailbox.username),
    )
    .await;

    let max_age = (expires_at - Utc::now()).num_seconds().max(0);
    let mut out = HeaderMap::new();
    out.insert(header::SET_COOKIE, session_cookie_header(&token, max_age)?);
    Ok((
        StatusCode::OK,
        out,
        Json(ImpersonateResponse {
            username: mailbox.username,
            is_admin: false,
            impersonated_by: Some(admin.username),
            expires_at,
        }),
    ))
}

/// `POST /api/v1/auth/impersonate/stop` — end impersonation and restore
/// a fresh super-admin browser session. If the impersonator no longer
/// exists / is inactive / was demoted, the impersonated session is
/// destroyed and the cookie cleared instead of restoring anything.
pub async fn impersonate_stop(State(state): State<AppState>, headers: HeaderMap) -> Response {
    let session = match cookie_session(&state, &headers).await {
        Ok(Some(session)) => session,
        Ok(None) => {
            return unauthorized("browser session required").into_response();
        }
        Err(err) => return err.into_response(),
    };
    let Some(impersonator) = session.impersonated_by.clone() else {
        return ApiError(MailoxError::Conflict(
            "not viewing as a mailbox; nothing to stop".into(),
        ))
        .into_response();
    };

    // The impersonated credential dies either way.
    if let Some(token) = extract_cookie(&headers, SESSION_COOKIE_NAME) {
        if let Err(err) = state.repo.delete_session_by_hash(&hash_token(&token)).await {
            tracing::error!(%err, "failed to delete impersonated session on stop");
        }
    }

    let admin = match state.repo.get_admin(&impersonator).await {
        Ok(Some(admin)) if admin.active && admin.role == AdminRole::SuperAdmin => admin,
        Ok(_) => {
            append_audit_log_logged(
                &state,
                &impersonator,
                "auth.impersonate.stop",
                &session.username,
                "impersonation ended without restoring admin (missing, inactive, or demoted)"
                    .into(),
            )
            .await;
            let mut resp =
                forbidden("your admin account is no longer active; sign in again".into())
                    .into_response();
            if let Ok(clear) = session_cookie_header("", 0) {
                resp.headers_mut().insert(header::SET_COOKIE, clear);
            }
            return resp;
        }
        Err(err) => return ApiError(err).into_response(),
    };

    let token = generate_token("mlx_sess_");
    let expires_at = Utc::now() + Duration::days(7);
    if let Err(err) = state
        .repo
        .save_session(Session {
            id: Uuid::new_v4(),
            token_hash: hash_token(&token),
            username: admin.username.clone(),
            is_admin: true,
            impersonated_by: None,
            created_at: Utc::now(),
            expires_at,
        })
        .await
    {
        return ApiError(err).into_response();
    }
    append_audit_log_logged(
        &state,
        &admin.username,
        "auth.impersonate.stop",
        &session.username,
        format!("returned to admin from {}", session.username),
    )
    .await;

    let mut out = HeaderMap::new();
    match session_cookie_header(&token, 7 * 24 * 3600) {
        Ok(value) => {
            out.insert(header::SET_COOKIE, value);
        }
        Err(err) => return err.into_response(),
    }
    (
        StatusCode::OK,
        out,
        Json(ImpersonateResponse {
            username: admin.username,
            is_admin: true,
            impersonated_by: None,
            expires_at,
        }),
    )
        .into_response()
}

// Keep extract_token referenced for parity with the extractor precedence.
#[allow(dead_code)]
fn _precedence(parts: &http::request::Parts) -> Option<String> {
    extract_token(parts)
}
