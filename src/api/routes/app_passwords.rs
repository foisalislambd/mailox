//! Per-protocol application passwords (IMAP, SMTP, DAV, EAS, JMAP, Sieve) backed by Argon2id.

use crate::core::{
    models::{AppPassword, AuditLogEntry},
    password::{hash_password, verify_password},
    MailoxError,
};
use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    Json,
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD as B64URL, Engine as _};
use chrono::Utc;
use rand::RngCore;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::api::{auth::AuthenticatedAdmin, error::ApiResult, state::AppState};

const ALLOWED_PROTOCOLS: &[&str] = &["imap", "smtp", "dav", "eas", "jmap", "sieve"];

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
    vec!["imap".into(), "smtp".into(), "dav".into()]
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
    _admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Query(q): Query<ListAppPasswordsQuery>,
) -> ApiResult<Json<Vec<AppPassword>>> {
    let items = state.repo.list_app_passwords(q.mailbox.as_deref()).await?;
    Ok(Json(items))
}

pub async fn create_app_password(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Json(payload): Json<CreateAppPasswordRequest>,
) -> ApiResult<(StatusCode, Json<CreateAppPasswordResponse>)> {
    admin.require_write()?;
    let mailbox = payload.mailbox_username.trim().to_ascii_lowercase();
    if let Some((_, domain)) = mailbox.split_once('@') {
        admin.require_domain_access(domain)?;
    }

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
    let _ = state
        .repo
        .append_audit_log(AuditLogEntry {
            id: Uuid::new_v4(),
            actor: admin.username,
            action: "app_password.create".into(),
            target: mailbox,
            details: format!("label={}", saved.label),
            created_at: Utc::now(),
        })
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
    _admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Json(payload): Json<VerifyAppPasswordRequest>,
) -> ApiResult<Json<VerifyAppPasswordResponse>> {
    let mailbox = payload.mailbox_username.trim().to_ascii_lowercase();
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
    Path(id): Path<Uuid>,
) -> ApiResult<StatusCode> {
    admin.require_write()?;
    let deleted = state.repo.delete_app_password(id).await?;
    if !deleted {
        return Err(MailoxError::NotFound(format!("app password '{id}' not found")).into());
    }
    Ok(StatusCode::NO_CONTENT)
}
