//! Alias CRUD with domain-admin RBAC scoping.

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

use crate::api::{
    auth::{domain_of_address, AuthenticatedAdmin},
    error::ApiResult,
    state::AppState,
};

#[derive(Debug, Deserialize)]
pub struct AliasQuery {
    pub domain: Option<String>,
}

pub async fn list_aliases(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Query(query): Query<AliasQuery>,
) -> ApiResult<Json<Vec<Alias>>> {
    if let Some(domain) = query.domain.as_deref() {
        admin.require_domain_access(domain)?;
    }
    let mut items = state.repo.list_aliases(query.domain.as_deref()).await?;
    if !admin.is_super_admin() {
        items.retain(|a| admin.can_access_domain(&a.domain));
    }
    Ok(Json(items))
}

pub async fn create_alias(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Json(payload): Json<CreateAlias>,
) -> ApiResult<(StatusCode, Json<Alias>)> {
    admin.require_write()?;
    admin.require_domain_access(&payload.domain)?;
    // The alias address itself (incl. catch-all `@domain`) must also be in
    // scope, so a domain admin cannot claim addresses in another domain by
    // pairing them with an in-scope `domain` field.
    if let Some(address_domain) = domain_of_address(&payload.address) {
        admin.require_domain_access(&address_domain)?;
    } else if !admin.is_super_admin() {
        return Err(MailoxError::Forbidden(format!(
            "domain_admin '{}' cannot create alias '{}' without a domain",
            admin.username, payload.address
        ))
        .into());
    }
    let created = state.repo.create_alias(payload).await?;
    if let Err(err) = state.sync_mxwire().await {
        tracing::error!(alias = %created.address, %err, "mxwire routing sync after alias create failed");
    }
    Ok((StatusCode::CREATED, Json(created)))
}

pub async fn delete_alias(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
) -> ApiResult<StatusCode> {
    admin.require_write()?;
    // No get-by-id in the repository; resolve the alias domain first so a
    // domain admin cannot delete aliases outside their scope.
    let existing = state
        .repo
        .list_aliases(None)
        .await?
        .into_iter()
        .find(|a| a.id == id)
        .ok_or_else(|| MailoxError::NotFound(format!("alias '{id}' not found")))?;
    admin.require_domain_access(&existing.domain)?;
    let deleted = state.repo.delete_alias(id).await?;
    if !deleted {
        return Err(MailoxError::NotFound(format!("alias '{id}' not found")).into());
    }
    if let Err(err) = state.sync_mxwire().await {
        tracing::error!(%err, "mxwire routing sync after alias delete failed");
    }
    Ok(StatusCode::NO_CONTENT)
}
