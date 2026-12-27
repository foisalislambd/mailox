//! Outbound mail queue control API (inspect, flush, delete via `SmtpEngine`)
//! and dynamic SNI TLS certificate hot-reload endpoint.
//!
//! RBAC: domain admins only see queue items addressed to their domains and
//! may delete an item only when every recipient is in their scope. Flushing
//! the whole queue is a global action and stays SuperAdmin-only.

use crate::core::{models::QueuedMessage, MailoxError};
use axum::{
    extract::{Path, State},
    http::StatusCode,
    Json,
};
use serde::Serialize;

use chrono::Utc;

use crate::api::{
    auth::{append_audit_log_logged, AuthenticatedAdmin},
    error::ApiResult,
    state::AppState,
};

#[derive(Debug, Serialize)]
pub struct FlushQueueResponse {
    pub flushed_count: u64,
}

#[derive(Debug, Serialize)]
pub struct TlsReloadResponse {
    pub loaded_domains: Vec<String>,
}

#[derive(Debug, Serialize)]
pub struct QueuedMessageView {
    #[serde(flatten)]
    pub message: QueuedMessage,
    /// active | deferred | hold (derived from held + next_attempt_at)
    pub queue_state: &'static str,
}

pub async fn list_queue(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
) -> ApiResult<Json<Vec<QueuedMessageView>>> {
    let mut items = state.engines.smtp.list_queue().await?;
    if !admin.is_super_admin() {
        items.retain(|item| {
            item.recipients
                .iter()
                .any(|rcpt| admin.can_access_address(rcpt))
        });
    }
    let now = Utc::now();
    Ok(Json(
        items
            .into_iter()
            .map(|message| QueuedMessageView {
                queue_state: message.queue_state(now),
                message,
            })
            .collect(),
    ))
}

pub async fn flush_queue(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
) -> ApiResult<Json<FlushQueueResponse>> {
    admin.require_super_admin()?;
    let flushed_count = state.engines.smtp.flush_queue().await?;
    append_audit_log_logged(
        &state,
        &admin.username,
        "mailq.flush",
        "queue",
        format!("flushed {flushed_count} non-held message(s)"),
    )
    .await;
    Ok(Json(FlushQueueResponse { flushed_count }))
}

pub async fn delete_queue_item(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> ApiResult<StatusCode> {
    admin.require_write()?;
    require_queue_item_access(&admin, &state, &id).await?;
    let removed = state.engines.smtp.delete_queue_item(&id).await?;
    if !removed {
        return Err(MailoxError::NotFound(format!("queue item '{id}' not found")).into());
    }
    append_audit_log_logged(
        &state,
        &admin.username,
        "mailq.delete",
        &id,
        "deleted queued message".into(),
    )
    .await;
    Ok(StatusCode::NO_CONTENT)
}

/// Domain admins may act on an item only when every recipient is in
/// their scope (the action affects all recipients).
async fn require_queue_item_access(
    admin: &AuthenticatedAdmin,
    state: &AppState,
    id: &str,
) -> ApiResult<()> {
    if admin.is_super_admin() {
        return Ok(());
    }
    let item = state
        .engines
        .smtp
        .list_queue()
        .await?
        .into_iter()
        .find(|item| item.id == id)
        .ok_or_else(|| MailoxError::NotFound(format!("queue item '{id}' not found")))?;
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
    Ok(())
}

#[derive(Debug, Serialize)]
pub struct QueueActionResponse {
    pub id: String,
    pub action: &'static str,
    pub queue_state: &'static str,
}

async fn queue_action(
    admin: AuthenticatedAdmin,
    state: AppState,
    id: String,
    action: &'static str,
) -> ApiResult<Json<QueueActionResponse>> {
    admin.require_write()?;
    require_queue_item_access(&admin, &state, &id).await?;
    let done = match action {
        "retry" => state.engines.smtp.retry_queue_item(&id).await?,
        "hold" => state.engines.smtp.hold_queue_item(&id).await?,
        "release" => state.engines.smtp.release_queue_item(&id).await?,
        _ => unreachable!(),
    };
    if !done {
        return Err(MailoxError::NotFound(format!("queue item '{id}' not found")).into());
    }
    append_audit_log_logged(
        &state,
        &admin.username,
        &format!("mailq.{action}"),
        &id,
        format!("queue item {action}"),
    )
    .await;
    let queue_state = if action == "hold" { "hold" } else { "active" };
    Ok(Json(QueueActionResponse {
        id,
        action,
        queue_state,
    }))
}

pub async fn retry_queue_item(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> ApiResult<Json<QueueActionResponse>> {
    queue_action(admin, state, id, "retry").await
}

pub async fn hold_queue_item(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> ApiResult<Json<QueueActionResponse>> {
    queue_action(admin, state, id, "hold").await
}

pub async fn release_queue_item(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> ApiResult<Json<QueueActionResponse>> {
    queue_action(admin, state, id, "release").await
}

pub async fn reload_tls_certs(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
) -> ApiResult<Json<TlsReloadResponse>> {
    admin.require_super_admin()?;
    // Reload both the cert-dir store layout and explicit
    // `tls.sni_certs` config entries.
    let loaded_domains = state
        .sni_resolver
        .load_configured(&state.config.tls, &state.config.server.hostname)?;
    Ok(Json(TlsReloadResponse { loaded_domains }))
}

#[derive(Debug, Serialize)]
pub struct SniStatusResponse {
    /// SNI names with a loaded certificate (exact + wildcard).
    pub loaded_domains: Vec<String>,
    /// Fallback certificate name for unknown/absent SNI.
    pub default_domain: Option<String>,
    /// Whether mailox itself serves HTTPS with SNI selection
    /// (`tls.https_enabled`); otherwise the edge proxy terminates TLS
    /// and this resolver feeds reload notifications.
    pub https_enabled: bool,
    pub cert_dir: String,
    pub configured_sni_certs: Vec<String>,
}

/// SNI multi-certificate status (super-admin role, read-only ok).
pub async fn sni_status(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
) -> ApiResult<Json<SniStatusResponse>> {
    admin.require_super_admin_role()?;
    Ok(Json(SniStatusResponse {
        loaded_domains: state.sni_resolver.loaded_domains(),
        default_domain: state.sni_resolver.default_domain(),
        https_enabled: state.config.tls.https_enabled,
        cert_dir: state.config.tls.cert_dir.clone(),
        configured_sni_certs: state
            .config
            .tls
            .sni_certs
            .iter()
            .map(|entry| entry.domain.clone())
            .collect(),
    }))
}
