use crate::core::{
    models::{Alias, CreateAlias},
    MailoxError,
};
use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    Json,
};
use serde::Deserialize;
use uuid::Uuid;

use crate::api::{auth::AuthenticatedAdmin, error::ApiResult, state::AppState};

#[derive(Debug, Deserialize)]
pub struct AliasQuery {
    pub domain: Option<String>,
}

pub async fn list_aliases(
    _admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Query(query): Query<AliasQuery>,
) -> ApiResult<Json<Vec<Alias>>> {
    let items = state.repo.list_aliases(query.domain.as_deref()).await?;
    Ok(Json(items))
}

pub async fn create_alias(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Json(payload): Json<CreateAlias>,
) -> ApiResult<(StatusCode, Json<Alias>)> {
    if admin.read_only {
        return Err(MailoxError::Forbidden("read-only API key".into()).into());
    }
    let created = state.repo.create_alias(payload).await?;
    Ok((StatusCode::CREATED, Json(created)))
}

pub async fn delete_alias(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
) -> ApiResult<StatusCode> {
    if admin.read_only {
        return Err(MailoxError::Forbidden("read-only API key".into()).into());
    }
    let deleted = state.repo.delete_alias(id).await?;
    if !deleted {
        return Err(MailoxError::NotFound(format!("alias '{id}' not found")).into());
    }
    Ok(StatusCode::NO_CONTENT)
}
