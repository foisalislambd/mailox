use crate::core::{
    models::{AuditLogEntry, CreateMailbox, Mailbox},
    password::hash_password,
    MailoxError,
};
use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    Json,
};
use chrono::Utc;
use serde::Deserialize;
use uuid::Uuid;

use crate::api::{auth::AuthenticatedAdmin, error::ApiResult, state::AppState};

#[derive(Debug, Deserialize)]
pub struct MailboxQuery {
    pub domain: Option<String>,
}

pub async fn list_mailboxes(
    _admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Query(query): Query<MailboxQuery>,
) -> ApiResult<Json<Vec<Mailbox>>> {
    let items = state.repo.list_mailboxes(query.domain.as_deref()).await?;
    Ok(Json(items))
}

pub async fn get_mailbox(
    _admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Path(email): Path<String>,
) -> ApiResult<Json<Mailbox>> {
    let item = state
        .repo
        .get_mailbox(&email)
        .await?
        .ok_or_else(|| MailoxError::NotFound(format!("mailbox '{email}' not found")))?;
    Ok(Json(item))
}

pub async fn create_mailbox(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Json(payload): Json<CreateMailbox>,
) -> ApiResult<(StatusCode, Json<Mailbox>)> {
    if admin.read_only {
        return Err(MailoxError::Forbidden("read-only API key".into()).into());
    }
    let pw_hash = hash_password(&payload.password)?;
    let created = state.repo.create_mailbox(payload, pw_hash).await?;
    let _ = state
        .engines
        .store
        .provision_mailbox(&created.username, created.quota_bytes)
        .await;
    let _ = state
        .engines
        .dav
        .provision_principal(&created.username, &created.display_name)
        .await;
    let _ = state
        .repo
        .append_audit_log(AuditLogEntry {
            id: Uuid::new_v4(),
            actor: admin.username,
            action: "mailbox.create".into(),
            target: created.username.clone(),
            details: format!("quota={}B", created.quota_bytes),
            created_at: Utc::now(),
        })
        .await;
    Ok((StatusCode::CREATED, Json(created)))
}

pub async fn delete_mailbox(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Path(email): Path<String>,
) -> ApiResult<StatusCode> {
    if admin.read_only {
        return Err(MailoxError::Forbidden("read-only API key".into()).into());
    }
    let deleted = state.repo.delete_mailbox(&email).await?;
    if !deleted {
        return Err(MailoxError::NotFound(format!("mailbox '{email}' not found")).into());
    }
    let _ = state.engines.store.delete_mailbox(&email).await;
    let _ = state.engines.dav.delete_principal(&email).await;
    Ok(StatusCode::NO_CONTENT)
}
