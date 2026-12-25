//! Per-protocol application passwords (IMAP, SMTP, DAV, EAS, JMAP, Sieve) backed by Argon2id.
//!
//! RBAC: domain admins only list/create/verify/delete app passwords for
//! mailboxes in their `allowed_domains` scope.

use crate::core::{
    models::AppPassword,
    password::{hash_password, verify_password},
    MailoxError,
};
use axum::{
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    Json,
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD as B64URL, Engine as _};
use chrono::Utc;
use rand::RngCore;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::api::{
    auth::{append_audit_log_logged, reject_if_impersonated, AuthenticatedAdmin},
    error::ApiResult,
    state::AppState,
};

const ALLOWED_PROTOCOLS: &[&str] = &["imap", "pop3", "smtp", "dav", "eas", "jmap", "sieve"];

#[derive(Debug, Deserialize)]
pub struct ListAppPasswordsQuery {
    pub mailbox: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct CreateAppPasswordRequest {
    pub mailbox_username: String,
    pub label: String,
    #[serde(default = "default_protocols")]
    pub protocols: Vec<String>,
}

fn default_protocols() -> Vec<String> {
    vec!["imap".into(), "pop3".into(), "smtp".into(), "dav".into()]
}

#[derive(Debug, Serialize)]
pub struct CreateAppPasswordResponse {
    pub app_password: AppPassword,
    pub plaintext_secret: String,
}

#[derive(Debug, Deserialize)]
pub struct VerifyAppPasswordRequest {
    pub mailbox_username: String,
    pub protocol: String,
    pub secret: String,
}

#[derive(Debug, Serialize)]
pub struct VerifyAppPasswordResponse {
    pub valid: bool,
    pub matched_id: Option<Uuid>,
}

pub async fn list_app_passwords(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<ListAppPasswordsQuery>,
) -> ApiResult<Json<Vec<AppPassword>>> {
    reject_if_impersonated(&state, &headers, "app password access").await?;
    if let Some(mailbox) = q.mailbox.as_deref() {
        admin.require_address_access(mailbox)?;
    }
    let mut items = state.repo.list_app_passwords(q.mailbox.as_deref()).await?;
    if !admin.is_super_admin() {
        items.retain(|item| admin.can_access_address(&item.mailbox_username));
    }
    Ok(Json(items))
}

pub async fn create_app_password(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<CreateAppPasswordRequest>,
) -> ApiResult<(StatusCode, Json<CreateAppPasswordResponse>)> {
    reject_if_impersonated(&state, &headers, "app password access").await?;
    admin.require_write()?;
    let mailbox = payload.mailbox_username.trim().to_ascii_lowercase();
    admin.require_address_access(&mailbox)?;

    let mut protocols = Vec::new();
    for p in payload.protocols {
        let clean = p.trim().to_ascii_lowercase();
        if !ALLOWED_PROTOCOLS.contains(&clean.as_str()) {
            return Err(MailoxError::Validation(format!(
                "unsupported app password protocol '{clean}'"
            ))
            .into());
        }
        if !protocols.contains(&clean) {
            protocols.push(clean);
        }
    }
    if protocols.is_empty() {
        return Err(MailoxError::Validation("at least one protocol is required".into()).into());
    }

    let mut raw = [0u8; 18];
    rand::rngs::OsRng.fill_bytes(&mut raw);
    let plaintext_secret = B64URL.encode(raw);
    let password_hash = hash_password(&plaintext_secret)?;

    let item = AppPassword {
        id: Uuid::new_v4(),
        mailbox_username: mailbox.clone(),
        label: payload.label,
        password_hash,
        protocols,
        active: true,
        created_at: Utc::now(),
    };
    let saved = state.repo.save_app_password(item).await?;
    // dovecrate (IMAP/POP3) has its own DB: sync the hash there or
    // the app password only works on SMTP (mxwire reads this DB).
    // A sync failure fails loudly; the row is kept for retry via the
    // startup reconcile.
    state
        .provisioner
        .sync_app_password(
            saved.id,
            &saved.mailbox_username,
            &saved.password_hash,
            &saved.protocols,
            saved.active,
        )
        .await?;
    append_audit_log_logged(
        &state,
        &admin.username,
        "app_password.create",
        &mailbox,
        format!("label={}", saved.label),
    )
    .await;

    Ok((
        StatusCode::CREATED,
        Json(CreateAppPasswordResponse {
            app_password: saved,
            plaintext_secret,
        }),
    ))
}

pub async fn verify_app_password(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<VerifyAppPasswordRequest>,
) -> ApiResult<Json<VerifyAppPasswordResponse>> {
    reject_if_impersonated(&state, &headers, "app password access").await?;
    let mailbox = payload.mailbox_username.trim().to_ascii_lowercase();
    // Scope check before verification so out-of-scope mailboxes are not a
    // password-guessing oracle for domain admins.
    admin.require_address_access(&mailbox)?;
    let proto = payload.protocol.trim().to_ascii_lowercase();
    let candidates = state.repo.list_app_passwords(Some(&mailbox)).await?;
    for item in candidates {
        if item.active
            && item.protocols.iter().any(|p| p == &proto)
            && verify_password(&payload.secret, &item.password_hash)?
        {
            return Ok(Json(VerifyAppPasswordResponse {
                valid: true,
                matched_id: Some(item.id),
            }));
        }
    }
    Ok(Json(VerifyAppPasswordResponse {
        valid: false,
        matched_id: None,
    }))
}

pub async fn delete_app_password(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
) -> ApiResult<StatusCode> {
    reject_if_impersonated(&state, &headers, "app password access").await?;
    admin.require_write()?;
    // No get-by-id in the repository; resolve the owning mailbox first so a
    // domain admin cannot delete app passwords outside their scope.
    let existing = state
        .repo
        .list_app_passwords(None)
        .await?
        .into_iter()
        .find(|item| item.id == id)
        .ok_or_else(|| MailoxError::NotFound(format!("app password '{id}' not found")))?;
    admin.require_address_access(&existing.mailbox_username)?;
    // Revoke in dovecrate first: if the mailox delete then fails, a
    // retry still finds the row and finishes the job, instead of an
    // orphaned IMAP credential surviving revocation.
    state.provisioner.delete_app_password(id).await?;
    let deleted = state.repo.delete_app_password(id).await?;
    if !deleted {
        return Err(MailoxError::NotFound(format!("app password '{id}' not found")).into());
    }
    Ok(StatusCode::NO_CONTENT)
}
