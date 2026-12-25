//! DKIM key management REST API (Ed25519, RSA-2048, RSA-4096 generation and rotation).

use crate::core::{
    dkim::{generate_dkim_key as core_generate_dkim_key, next_rotation_selector},
    models::{AuditLogEntry, DkimAlgorithm, DkimKey},
};
use axum::{
    extract::{Path, State},
    http::StatusCode,
    Json,
};
use chrono::Utc;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::api::{auth::AuthenticatedAdmin, error::ApiResult, state::AppState};

#[derive(Debug, Deserialize)]
pub struct GenerateDkimRequest {
    #[serde(default = "default_selector")]
    pub selector: String,
    #[serde(default = "default_algorithm")]
    pub algorithm: DkimAlgorithm,
}

#[derive(Debug, Deserialize)]
pub struct RotateDkimRequest {
    #[serde(default = "default_selector")]
    pub selector_prefix: String,
    #[serde(default = "default_algorithm")]
    pub algorithm: DkimAlgorithm,
}

#[derive(Debug, Serialize)]
pub struct RotateDkimResponse {
    pub deactivated_count: u64,
    pub active_key: DkimKey,
}

fn default_selector() -> String {
    "mailox".to_string()
}

fn default_algorithm() -> DkimAlgorithm {
    DkimAlgorithm::Ed25519
}

pub async fn list_dkim_keys(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Path(domain): Path<String>,
) -> ApiResult<Json<Vec<DkimKey>>> {
    admin.require_domain_access(&domain)?;
    let keys = state.repo.list_dkim_keys(&domain).await?;
    Ok(Json(keys))
}

pub async fn generate_dkim_key(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Path(domain): Path<String>,
    Json(payload): Json<GenerateDkimRequest>,
) -> ApiResult<(StatusCode, Json<DkimKey>)> {
    admin.require_write()?;
    admin.require_domain_access(&domain)?;
    let key = core_generate_dkim_key(&domain, &payload.selector, payload.algorithm)?;
    let saved = state.repo.save_dkim_key(key).await?;
    if let Err(err) = state.sync_mxwire().await {
        tracing::error!(domain = %saved.domain, %err, "mxwire DKIM sync after generate failed");
    }
    let _ = state
        .repo
        .append_audit_log(AuditLogEntry {
            id: Uuid::new_v4(),
            actor: admin.username,
            action: "dkim.generate".into(),
            target: format!("{}:{}", saved.domain, saved.selector),
            details: format!("algorithm={:?}", saved.algorithm),
            created_at: Utc::now(),
        })
        .await;
    Ok((StatusCode::CREATED, Json(saved)))
}

pub async fn rotate_dkim_key(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Path(domain): Path<String>,
    Json(payload): Json<RotateDkimRequest>,
) -> ApiResult<(StatusCode, Json<RotateDkimResponse>)> {
    admin.require_write()?;
    admin.require_domain_access(&domain)?;
    // Rotate only the same algorithm family: deactivating every key
    // would kill dual signing's other key (Ed25519 vs RSA).
    let deactivated_count = state
        .repo
        .deactivate_dkim_keys(&domain, Some(payload.algorithm))
        .await?;
    let selector = next_rotation_selector(&payload.selector_prefix);
    let key = core_generate_dkim_key(&domain, &selector, payload.algorithm)?;
    let active_key = state.repo.save_dkim_key(key).await?;
    if let Err(err) = state.sync_mxwire().await {
        tracing::error!(domain = %active_key.domain, %err, "mxwire DKIM sync after rotate failed");
    }
    let _ = state
        .repo
        .append_audit_log(AuditLogEntry {
            id: Uuid::new_v4(),
            actor: admin.username,
            action: "dkim.rotate".into(),
            target: format!("{}:{}", active_key.domain, active_key.selector),
            details: format!(
                "deactivated={deactivated_count}, algorithm={:?}",
                active_key.algorithm
            ),
            created_at: Utc::now(),
        })
        .await;
    Ok((
        StatusCode::CREATED,
        Json(RotateDkimResponse {
            deactivated_count,
            active_key,
        }),
    ))
}
