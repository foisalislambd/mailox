//! Alias CRUD with domain-admin RBAC scoping.

use chrono::Utc;

use crate::core::{
    models::{validate_email_address, Alias, CreateAlias, UpdateAlias},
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
    auth::{append_audit_log_logged, domain_of_address, AuthenticatedAdmin},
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
    // Expired temporary aliases are purged on read so the panel never
    // shows a dead address as live.
    let purged = state.repo.purge_expired_aliases(Utc::now()).await?;
    if purged > 0 {
        if let Err(err) = state.sync_mxwire().await {
            tracing::error!(%err, purged, "mxwire routing sync after temp-alias purge failed");
        }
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
    let mut payload = payload;
    let mut goto = Vec::new();
    for dest in &payload.goto {
        // Catch-all targets may be a bare domain pattern in some setups;
        // mailox requires real addresses so mxwire can route them.
        goto.push(validate_email_address(dest)?);
    }
    payload.goto = goto;
    if let Some(expires_at) = payload.expires_at {
        if expires_at <= Utc::now() {
            return Err(MailoxError::Validation(
                "expires_at must be in the future".into(),
            )
            .into());
        }
    }
    if let Some(domain) = state.repo.get_domain(&payload.domain).await? {
        if domain.max_aliases > 0 {
            let count = state.repo.list_aliases(Some(&payload.domain)).await?.len();
            if count >= domain.max_aliases as usize {
                return Err(MailoxError::Conflict(format!(
                    "domain '{}' alias limit reached ({}/{})",
                    payload.domain, count, domain.max_aliases
                ))
                .into());
            }
        }
    }
    let created = state.repo.create_alias(payload).await?;
    append_audit_log_logged(
        &state,
        &admin.username,
        "alias.create",
        &created.address,
        format!("goto={:?} expires_at={:?}", created.goto, created.expires_at),
    )
    .await;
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
    append_audit_log_logged(
        &state,
        &admin.username,
        "alias.delete",
        &existing.address,
        "deleted alias".into(),
    )
    .await;
    Ok(StatusCode::NO_CONTENT)
}

pub async fn update_alias(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    Json(payload): Json<UpdateAlias>,
) -> ApiResult<Json<Alias>> {
    admin.require_write()?;
    let existing = state
        .repo
        .list_aliases(None)
        .await?
        .into_iter()
        .find(|a| a.id == id)
        .ok_or_else(|| MailoxError::NotFound(format!("alias '{id}' not found")))?;
    admin.require_domain_access(&existing.domain)?;
    let mut payload = payload;
    if let Some(goto) = &payload.goto {
        let mut validated = Vec::new();
        for dest in goto {
            validated.push(validate_email_address(dest)?);
        }
        payload.goto = Some(validated);
    }
    if let Some(Some(expires_at)) = payload.expires_at {
        if expires_at <= Utc::now() {
            return Err(MailoxError::Validation(
                "expires_at must be in the future".into(),
            )
            .into());
        }
    }
    let updated = state
        .repo
        .update_alias(id, payload)
        .await?
        .ok_or_else(|| MailoxError::NotFound(format!("alias '{id}' not found")))?;
    if let Err(err) = state.sync_mxwire().await {
        tracing::error!(alias = %updated.address, %err, "mxwire routing sync after alias update failed");
        append_audit_log_logged(
            &state,
            &admin.username,
            "alias.update.routing_sync_failed",
            &updated.address,
            format!("stored in DB but mxwire routing sync failed: {err}"),
        )
        .await;
        return Err(err.into());
    }
    append_audit_log_logged(
        &state,
        &admin.username,
        "alias.update",
        &updated.address,
        format!("goto={:?} active={} expires_at={:?}", updated.goto, updated.active, updated.expires_at),
    )
    .await;
    Ok(Json(updated))
}
