use std::net::IpAddr;

use crate::core::{models::BanEntry, MailoxError};
use axum::{
    extract::{Path, State},
    http::StatusCode,
    Json,
};
use serde::Deserialize;

use crate::api::{auth::AuthenticatedAdmin, error::ApiResult, state::AppState};

#[derive(Debug, Deserialize)]
pub struct CreateBanRequest {
    pub ip: IpAddr,
    #[serde(default = "default_service")]
    pub service: String,
    #[serde(default = "default_reason")]
    pub reason: String,
    #[serde(default = "default_duration")]
    pub duration_secs: u64,
}

fn default_service() -> String {
    "manual".into()
}
fn default_reason() -> String {
    "admin ban".into()
}
fn default_duration() -> u64 {
    3600
}

pub async fn list_bans(
    _admin: AuthenticatedAdmin,
    State(state): State<AppState>,
) -> ApiResult<Json<Vec<BanEntry>>> {
    let bans = state.guard.list_bans().await?;
    Ok(Json(bans))
}

pub async fn create_ban(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Json(payload): Json<CreateBanRequest>,
) -> ApiResult<(StatusCode, Json<BanEntry>)> {
    if admin.read_only {
        return Err(MailoxError::Forbidden("read-only API key".into()).into());
    }
    let entry = state
        .guard
        .ban_ip(
            payload.ip,
            &payload.service,
            &payload.reason,
            payload.duration_secs,
        )
        .await?;
    Ok((StatusCode::CREATED, Json(entry)))
}

pub async fn delete_ban(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Path(ip): Path<IpAddr>,
) -> ApiResult<StatusCode> {
    if admin.read_only {
        return Err(MailoxError::Forbidden("read-only API key".into()).into());
    }
    let removed = state.guard.unban_ip(ip).await?;
    if !removed {
        return Err(MailoxError::NotFound(format!("no active ban for '{ip}'")).into());
    }
    Ok(StatusCode::NO_CONTENT)
}
