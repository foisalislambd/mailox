//! Outbound mail queue control API (inspect, flush, delete via `SmtpEngine`)
//! and dynamic SNI TLS certificate hot-reload endpoint.
//!
//! RBAC: domain admins only see queue items addressed to their domains and
//! may delete an item only when every recipient is in their scope. Flushing
//! the whole queue is a global action and stays SuperAdmin-only.

use crate::core::{models::QueuedMessage, MailoxError};
use crate::tls::CertificateStore;
use axum::{
    extract::{Path, State},
    http::StatusCode,
    Json,
};
use serde::Serialize;

use crate::api::{auth::AuthenticatedAdmin, error::ApiResult, state::AppState};

#[derive(Debug, Serialize)]
pub struct FlushQueueResponse {
    pub flushed_count: u64,
}

#[derive(Debug, Serialize)]
pub struct TlsReloadResponse {
    pub loaded_domains: Vec<String>,
}

pub async fn list_queue(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
) -> ApiResult<Json<Vec<QueuedMessage>>> {
    let mut items = state.engines.smtp.list_queue().await?;
    if !admin.is_super_admin() {
        items.retain(|item| {
            item.recipients
                .iter()
                .any(|rcpt| admin.can_access_address(rcpt))
        });
    }
    Ok(Json(items))
}

pub async fn flush_queue(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
) -> ApiResult<Json<FlushQueueResponse>> {
    admin.require_super_admin()?;
    let flushed_count = state.engines.smtp.flush_queue().await?;
    Ok(Json(FlushQueueResponse { flushed_count }))
}

pub async fn delete_queue_item(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> ApiResult<StatusCode> {
    admin.require_write()?;
    if !admin.is_super_admin() {
        let item = state
            .engines
            .smtp
            .list_queue()
            .await?
            .into_iter()
            .find(|item| item.id == id)
            .ok_or_else(|| MailoxError::NotFound(format!("queue item '{id}' not found")))?;
        // Deleting affects every recipient, so all must be in scope.
        if item.recipients.is_empty()
            || !item
                .recipients
                .iter()
                .all(|rcpt| admin.can_access_address(rcpt))
        {
            return Err(MailoxError::Forbidden(format!(
                "domain_admin '{}' does not have access to queue item '{id}'",
                admin.username
            ))
            .into());
        }
    }
    let removed = state.engines.smtp.delete_queue_item(&id).await?;
    if !removed {
        return Err(MailoxError::NotFound(format!("queue item '{id}' not found")).into());
    }
    Ok(StatusCode::NO_CONTENT)
}

pub async fn reload_tls_certs(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
) -> ApiResult<Json<TlsReloadResponse>> {
    admin.require_super_admin()?;
    let store = CertificateStore::new(&state.config.tls.cert_dir);
    let loaded_domains = state.sni_resolver.reload_from_store(&store)?;
    Ok(Json(TlsReloadResponse { loaded_domains }))
}
