//! Domain-Admin RBAC management, scoped API key issuance, and immutable audit log queries.

use crate::core::{
    models::{AdminRole, AdminUser, ApiKey, AuditLogEntry},
    password::{hash_password, hash_token},
    MailoxError,
};
use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    Json,
};
use chrono::Utc;
use rand::RngCore;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::api::{auth::AuthenticatedAdmin, error::ApiResult, state::AppState};

#[derive(Debug, Deserialize)]
pub struct UpsertDomainAdminRequest {
    pub username: String,
    pub password: String,
    #[serde(default = "default_domain_admin_role")]
    pub role: AdminRole,
    #[serde(default)]
    pub allowed_domains: Vec<String>,
    #[serde(default)]
    pub acl_permissions: Vec<String>,
    #[serde(default = "default_true")]
    pub active: bool,
}

fn default_domain_admin_role() -> AdminRole {
    AdminRole::DomainAdmin
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Deserialize)]
pub struct CreateApiKeyRequest {
    pub label: String,
    pub owner_username: String,
    #[serde(default)]
    pub read_only: bool,
    /// Days until the key expires; omit/null = never expires.
    #[serde(default)]
    pub expires_in_days: Option<i64>,
}

#[derive(Debug, Serialize)]
pub struct CreateApiKeyResponse {
    pub id: Uuid,
    pub label: String,
    pub owner_username: String,
    pub read_only: bool,
    pub plaintext_key: String,
}

#[derive(Debug, Deserialize)]
pub struct AuditLogQuery {
    #[serde(default = "default_audit_limit")]
    pub limit: usize,
}

fn default_audit_limit() -> usize {
    100
}

pub async fn list_domain_admins(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
) -> ApiResult<Json<Vec<AdminUser>>> {
    admin.require_super_admin()?;
    let admins = state.repo.list_admins().await?;
    Ok(Json(admins))
}

pub async fn upsert_domain_admin(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Json(payload): Json<UpsertDomainAdminRequest>,
) -> ApiResult<(StatusCode, Json<AdminUser>)> {
    admin.require_super_admin()?;
    let username = payload.username.trim().to_ascii_lowercase();
    if username.is_empty() {
        return Err(MailoxError::Validation("username must not be empty".into()).into());
    }
    let password_hash = hash_password(&payload.password)?;
    let user = AdminUser {
        username: username.clone(),
        password_hash,
        role: payload.role,
        allowed_domains: payload
            .allowed_domains
            .into_iter()
            .map(|d| d.trim().to_ascii_lowercase())
            .collect(),
        acl_permissions: payload.acl_permissions,
        active: payload.active,
        created_at: Utc::now(),
    };
    let saved = state.repo.upsert_admin(user).await?;
    let _ = state
        .repo
        .append_audit_log(AuditLogEntry {
            id: Uuid::new_v4(),
            actor: admin.username,
            action: "admin.upsert".into(),
            target: saved.username.clone(),
            details: format!("role={:?}, domains={:?}", saved.role, saved.allowed_domains),
            created_at: Utc::now(),
        })
        .await;
    Ok((StatusCode::CREATED, Json(saved)))
}

pub async fn delete_domain_admin(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Path(username): Path<String>,
) -> ApiResult<StatusCode> {
    admin.require_super_admin()?;
    let deleted = state.repo.delete_admin(&username).await?;
    if !deleted {
        return Err(MailoxError::NotFound(format!("admin '{username}' not found")).into());
    }
    let _ = state
        .repo
        .append_audit_log(AuditLogEntry {
            id: Uuid::new_v4(),
            actor: admin.username,
            action: "admin.delete".into(),
            target: username,
            details: "deleted admin user".into(),
            created_at: Utc::now(),
        })
        .await;
    Ok(StatusCode::NO_CONTENT)
}

pub async fn create_api_key(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Json(payload): Json<CreateApiKeyRequest>,
) -> ApiResult<(StatusCode, Json<CreateApiKeyResponse>)> {
    admin.require_super_admin()?;
    if payload.label.trim().is_empty() {
        return Err(MailoxError::Validation("label must not be empty".into()).into());
    }
    let owner_username = payload.owner_username.trim().to_ascii_lowercase();
    match state.repo.get_admin(&owner_username).await? {
        Some(owner) if owner.active => {}
        _ => {
            return Err(MailoxError::Validation(format!(
                "owner admin '{owner_username}' does not exist or is inactive"
            ))
            .into())
        }
    }
    let expires_at = match payload.expires_in_days {
        Some(days) if days > 0 => Some(Utc::now() + chrono::Duration::days(days)),
        Some(_) => {
            return Err(MailoxError::Validation("expires_in_days must be positive".into()).into())
        }
        None => None,
    };
    let mut raw = [0u8; 24];
    rand::rngs::OsRng.fill_bytes(&mut raw);
    let plaintext_key = format!(
        "mlx_{}",
        base64::Engine::encode(&base64::engine::general_purpose::URL_SAFE_NO_PAD, raw)
    );
    let key = ApiKey {
        id: Uuid::new_v4(),
        label: payload.label,
        key_hash: hash_token(&plaintext_key),
        owner_username,
        read_only: payload.read_only,
        active: true,
        created_at: Utc::now(),
        expires_at,
        last_used_at: None,
    };
    let saved = state.repo.save_api_key(key).await?;
    Ok((
        StatusCode::CREATED,
        Json(CreateApiKeyResponse {
            id: saved.id,
            label: saved.label,
            owner_username: saved.owner_username,
            read_only: saved.read_only,
            plaintext_key,
        }),
    ))
}

pub async fn list_audit_logs(
    _admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Query(q): Query<AuditLogQuery>,
) -> ApiResult<Json<Vec<AuditLogEntry>>> {
    let logs = state.repo.list_audit_logs(q.limit.clamp(1, 1000)).await?;
    Ok(Json(logs))
}
