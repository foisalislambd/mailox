use axum::{
    extract::{Path, State},
    http::StatusCode,
    Json,
};
use mailox_core::{models::QuarantineItem, MailoxError};
use uuid::Uuid;

use crate::{auth::AuthenticatedAdmin, error::ApiResult, state::AppState};

pub async fn list_quarantine(
    _admin: AuthenticatedAdmin,
    State(state): State<AppState>,
) -> ApiResult<Json<Vec<QuarantineItem>>> {
    let items = state.repo.list_quarantine().await?;
    Ok(Json(items))
}

pub async fn release_quarantine(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<QuarantineItem>> {
    if admin.read_only {
        return Err(MailoxError::Forbidden("read-only API key".into()).into());
    }
    let released = state
        .repo
        .mark_quarantine_released(id)
        .await?
        .ok_or_else(|| MailoxError::NotFound(format!("quarantine item '{id}' not found")))?;
    Ok(Json(released))
}

pub async fn delete_quarantine(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
) -> ApiResult<StatusCode> {
    if admin.read_only {
        return Err(MailoxError::Forbidden("read-only API key".into()).into());
    }
    let deleted = state.repo.delete_quarantine_item(id).await?;
    if !deleted {
        return Err(MailoxError::NotFound(format!("quarantine item '{id}' not found")).into());
    }
    Ok(StatusCode::NO_CONTENT)
}
