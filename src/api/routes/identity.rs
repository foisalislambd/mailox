//! External identity provider login: LDAP/AD password login and OIDC
//! (Keycloak/Authentik/…) browser flow.
//!
//! Mapping rules (both providers, see `docs/identity.md`):
//! - The external email must match an existing active mailbox, or an
//!   existing active admin when the identity is admin-eligible
//!   (configured admin group / admin email list). External login never
//!   creates admins and never grants admin rights by itself.
//! - With `auto_create_mailbox`, a first login creates the mailbox on
//!   a hosted, allowlisted domain with a random local password (the
//!   user keeps signing in through the IdP; mail protocols need an app
//!   password created in the panel).
//! - Local password login and TOTP keep working unchanged; TOTP is
//!   also enforced on LDAP login when enrolled. OIDC login relies on
//!   the IdP's MFA.

use std::net::SocketAddr;

use axum::{
    extract::{ConnectInfo, Extension, Query, State},
    http::{header, HeaderMap, StatusCode},
    response::{IntoResponse, Redirect, Response},
    Json,
};
use chrono::{Duration, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::api::{
    auth::{append_audit_log_logged, client_ip},
    error::ApiResult,
    middleware::SESSION_COOKIE_NAME,
    state::{AppState, PendingOidcFlow},
};
use crate::core::{
    ldap::{self, ExternalIdentity},
    models::{AdminRole, AuditLogEntry, CreateMailbox, Session},
    oidc_login,
    password::{generate_token, hash_password, hash_token},
    provisioning::AccountAccess,
    totp::verify_totp,
    MailoxError,
};

#[derive(Debug, Serialize)]
pub struct ExternalAuthInfo {
    pub ldap_enabled: bool,
    pub oidc_enabled: bool,
    pub oidc_start_url: Option<String>,
}

pub async fn external_auth_info(State(state): State<AppState>) -> Json<ExternalAuthInfo> {
    let oidc_enabled = state.config.identity.oidc.enabled;
    Json(ExternalAuthInfo {
        ldap_enabled: state.config.identity.ldap.enabled,
        oidc_enabled,
        oidc_start_url: oidc_enabled.then(|| "/api/v1/auth/oidc/start".to_string()),
    })
}

#[derive(Debug, Deserialize)]
pub struct LdapLoginRequest {
    pub username: String,
    pub password: String,
    #[serde(default)]
    pub totp_code: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct ExternalLoginResponse {
    pub username: String,
    pub is_admin: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub role: Option<AdminRole>,
    pub expires_at: chrono::DateTime<Utc>,
    pub provider: String,
}

fn unauthorized(msg: &str) -> crate::api::error::ApiError {
    MailoxError::Unauthorized(msg.into()).into()
}

pub async fn ldap_login(
    State(state): State<AppState>,
    connect_info: Option<Extension<ConnectInfo<SocketAddr>>>,
    headers: HeaderMap,
    Json(payload): Json<LdapLoginRequest>,
) -> ApiResult<(StatusCode, HeaderMap, Json<ExternalLoginResponse>)> {
    let cfg = &state.config.identity.ldap;
    if !cfg.enabled {
        return Err(MailoxError::NotFound("LDAP login is not enabled".into()).into());
    }
    let ip = client_ip(
        connect_info.map(|info| info.0 .0.ip()),
        headers.get("x-forwarded-for").and_then(|v| v.to_str().ok()),
        &state.config.server.trusted_proxy_cidrs,
    );
    if let Some(ip) = ip {
        if let Ok(crate::guard::GuardDecision::Banned { entry }) = state.guard.check_ip(ip).await
        {
            return Err(MailoxError::RateLimited(format!(
                "IP {ip} is temporarily banned until {}",
                entry.expires_at.to_rfc3339()
            ))
            .into());
        }
    }
    let identity = match ldap::authenticate(cfg, &payload.username, &payload.password).await {
        Ok(identity) => identity,
        Err(err) => {
            state.metrics.inc_auth_failures();
            if let Some(ip) = ip {
                let _ = state
                    .guard
                    .record_failure(ip, "ldap-login", "invalid username or password")
                    .await;
            }
            // Directory outages are 500s; bad credentials are 401s.
            return Err(match err {
                MailoxError::Unauthorized(_) => unauthorized("invalid username or password"),
                other => other.into(),
            });
        }
    };
    let admin_eligible = cfg
        .admin_group_dn
        .as_ref()
        .is_some_and(|group| identity.groups.iter().any(|g| g.eq_ignore_ascii_case(group)));
    let (username, is_admin, role) = resolve_external_login(
        &state,
        &identity,
        admin_eligible,
        cfg.auto_create_mailbox,
        &cfg.allowed_domains,
    )
    .await?;
    // Local TOTP still applies on the password path.
    if let Some(enrollment) = state.repo.get_totp(&username).await? {
        if enrollment.verified {
            let now = Utc::now().timestamp().max(0) as u64;
            let ok = payload
                .totp_code
                .as_deref()
                .is_some_and(|c| verify_totp(&enrollment.secret_base32, c, now, 1).unwrap_or(false));
            if !ok {
                return Err(unauthorized("valid TOTP code required"));
            }
        }
    }
    if let Some(ip) = ip {
        let _ = state.guard.record_success(ip).await;
    }
    issue_session(&state, &username, is_admin, role, "ldap").await
}

fn oidc_redirect_uri(state: &AppState) -> String {
    state
        .config
        .identity
        .oidc
        .redirect_uri
        .clone()
        .unwrap_or_else(|| {
            format!(
                "{}/api/v1/auth/oidc/callback",
                state.config.server.public_url.trim_end_matches('/')
            )
        })
}

pub async fn oidc_start(State(state): State<AppState>) -> ApiResult<Redirect> {
    let cfg = &state.config.identity.oidc;
    if !cfg.enabled {
        return Err(MailoxError::NotFound("OIDC login is not enabled".into()).into());
    }
    let discovery = oidc_login::fetch_discovery(cfg).await?;
    let (verifier, challenge) = oidc_login::pkce_pair();
    let flow_state = oidc_login::random_token();
    let nonce = oidc_login::random_token();
    {
        let mut pending = state
            .pending_oidc
            .write()
            .map_err(|_| MailoxError::Internal("OIDC state lock poisoned".into()))?;
        pending.retain(|_, flow| flow.expires_at > Utc::now());
        pending.insert(
            flow_state.clone(),
            PendingOidcFlow {
                nonce: nonce.clone(),
                code_verifier: verifier,
                expires_at: Utc::now() + Duration::minutes(10),
            },
        );
    }
    let url = oidc_login::authorization_url(
        cfg,
        &discovery,
        &oidc_redirect_uri(&state),
        &flow_state,
        &nonce,
        &challenge,
    );
    Ok(Redirect::to(&url))
}

#[derive(Debug, Deserialize)]
pub struct OidcCallbackQuery {
    pub code: Option<String>,
    pub state: Option<String>,
    pub error: Option<String>,
}

pub async fn oidc_callback(
    State(state): State<AppState>,
    Query(query): Query<OidcCallbackQuery>,
) -> Response {
    match oidc_callback_inner(&state, query).await {
        Ok(headers) => {
            let mut response = Redirect::to("/").into_response();
            response.headers_mut().extend(headers);
            response
        }
        Err(err) => {
            tracing::warn!(error = %err.0, "OIDC login callback failed");
            Redirect::to("/login?external_error=oidc").into_response()
        }
    }
}

async fn oidc_callback_inner(
    state: &AppState,
    query: OidcCallbackQuery,
) -> ApiResult<HeaderMap> {
    let cfg = &state.config.identity.oidc;
    if !cfg.enabled {
        return Err(MailoxError::NotFound("OIDC login is not enabled".into()).into());
    }
    if let Some(error) = query.error {
        return Err(unauthorized(&format!("identity provider returned error: {error}")));
    }
    let code = query
        .code
        .ok_or_else(|| unauthorized("missing authorization code"))?;
    let flow_state = query.state.ok_or_else(|| unauthorized("missing state"))?;
    let flow = {
        let mut pending = state
            .pending_oidc
            .write()
            .map_err(|_| MailoxError::Internal("OIDC state lock poisoned".into()))?;
        pending.remove(&flow_state)
    }
    .filter(|flow| flow.expires_at > Utc::now())
    .ok_or_else(|| unauthorized("unknown or expired OIDC state"))?;
    let discovery = oidc_login::fetch_discovery(cfg).await?;
    let identity = oidc_login::exchange_code(
        cfg,
        &discovery,
        &code,
        &oidc_redirect_uri(state),
        &flow.code_verifier,
        &flow.nonce,
    )
    .await?;
    let admin_eligible = cfg
        .admin_group
        .as_ref()
        .is_some_and(|group| identity.groups.iter().any(|g| g == group))
        || cfg
            .admin_emails
            .iter()
            .any(|email| email.eq_ignore_ascii_case(&identity.email));
    let (username, is_admin, role) = resolve_external_login(
        state,
        &identity,
        admin_eligible,
        cfg.auto_create_mailbox,
        &cfg.allowed_domains,
    )
    .await?;
    let (_status, headers, _body) = issue_session(state, &username, is_admin, role, "oidc").await?;
    Ok(headers)
}

/// Map a verified external identity to a local account.
async fn resolve_external_login(
    state: &AppState,
    identity: &ExternalIdentity,
    admin_eligible: bool,
    auto_create_mailbox: bool,
    allowed_domains: &[String],
) -> ApiResult<(String, bool, Option<AdminRole>)> {
    let email = identity.email.trim().to_ascii_lowercase();
    let domain = email
        .rsplit_once('@')
        .map(|(_, d)| d.to_string())
        .ok_or_else(|| unauthorized("external identity has no email domain"))?;
    if !allowed_domains.is_empty()
        && !allowed_domains
            .iter()
            .any(|allowed| allowed.eq_ignore_ascii_case(&domain))
    {
        return Err(MailoxError::Forbidden(format!(
            "domain '{domain}' is not allowed for external login"
        ))
        .into());
    }
    if admin_eligible {
        if let Some(admin) = state.repo.get_admin(&email).await? {
            if admin.active {
                return Ok((email, true, Some(admin.role)));
            }
        }
    }
    if let Some(mailbox) = state.repo.get_mailbox(&email).await? {
        if mailbox.active {
            return Ok((email, false, None));
        }
        return Err(unauthorized("mailbox is inactive"));
    }
    if auto_create_mailbox {
        create_external_mailbox(state, identity, &email, &domain).await?;
        return Ok((email, false, None));
    }
    Err(unauthorized(
        "no local account for this external identity",
    ))
}

async fn create_external_mailbox(
    state: &AppState,
    identity: &ExternalIdentity,
    email: &str,
    domain: &str,
) -> ApiResult<()> {
    let hosted = state
        .repo
        .get_domain(domain)
        .await?
        .filter(|d| d.active)
        .ok_or_else(|| {
            MailoxError::Forbidden(format!(
                "domain '{domain}' is not hosted here; cannot auto-create mailbox"
            ))
        })?;
    let local_part = email
        .split_once('@')
        .map(|(local, _)| local.to_string())
        .unwrap_or_default();
    // Random local password: nobody knows it; the user signs in via
    // the IdP and creates app passwords for mail protocols.
    let random_password = generate_token("mlx_ext_");
    let pw_hash = hash_password(&random_password)?;
    let created = state
        .repo
        .create_mailbox(
            CreateMailbox {
                local_part,
                domain: domain.to_string(),
                display_name: identity.display_name.clone(),
                password: String::new(),
                quota_bytes: hosted.default_mailbox_quota_bytes,
                active: true,
            },
            pw_hash.clone(),
        )
        .await?;
    let provision_error = match state
        .provisioner
        .upsert_account(
            &created.username,
            &pw_hash,
            created.quota_bytes,
            created.active,
            AccountAccess::from_mailbox(&created),
        )
        .await
    {
        Ok(()) => state
            .engines
            .store
            .provision_mailbox(&created.username, created.quota_bytes, None)
            .await
            .err()
            .map(|err| ("mail store provision_mailbox", err)),
        Err(err) => Some(("dovecrate account upsert", err)),
    };
    if let Some((step, err)) = provision_error {
        tracing::error!(
            mailbox = %created.username,
            step,
            %err,
            "external-login mailbox provisioning failed; rolling back"
        );
        let _ = state.repo.delete_mailbox(&created.username).await;
        return Err(MailoxError::Internal(format!(
            "mailbox provisioning failed at {step}: {err}"
        ))
        .into());
    }
    if let Err(err) = state.sync_mxwire().await {
        tracing::error!(%err, "mxwire sync after external mailbox create failed");
    }
    append_audit_log_logged(
        state,
        &created.username,
        "auth.external.auto_create_mailbox",
        &created.username,
        format!("subject={}", identity.subject),
    )
    .await;
    Ok(())
}

async fn issue_session(
    state: &AppState,
    username: &str,
    is_admin: bool,
    role: Option<AdminRole>,
    provider: &str,
) -> ApiResult<(StatusCode, HeaderMap, Json<ExternalLoginResponse>)> {
    let token = generate_token("mlx_sess_");
    let expires_at = Utc::now() + Duration::days(7);
    state
        .repo
        .save_session(Session {
            id: Uuid::new_v4(),
            token_hash: hash_token(&token),
            username: username.to_string(),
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
            actor: username.to_string(),
            action: "auth.external.login".into(),
            target: username.to_string(),
            details: format!("provider={provider} admin={is_admin}"),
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
        Json(ExternalLoginResponse {
            username: username.to_string(),
            is_admin,
            role,
            expires_at,
            provider: provider.to_string(),
        }),
    ))
}
