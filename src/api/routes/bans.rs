//! Fail2ban ban management. Bans are global (per-IP, not per-domain), so
//! they are SuperAdmin-only; domain admins have no ban scope to enforce.
//!
//! `GET /bans/firewall` publishes the nftables desired state consumed
//! by the host agent (`deploy/mailox-fail2ban-agent.py`); see
//! `core::firewall` for the safety properties. A read-only API key is
//! enough for the agent.

use std::net::IpAddr;

use crate::core::{
    firewall::{desired_state, render_nft_script, FirewallDesiredState},
    models::BanEntry,
    MailoxError,
};
use axum::{
    extract::{Path, Query, State},
    http::{header, StatusCode},
    response::{IntoResponse, Response},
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
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
) -> ApiResult<Json<Vec<BanEntry>>> {
    admin.require_super_admin_role()?;
    let bans = state.guard.list_bans().await?;
    Ok(Json(bans))
}

pub async fn create_ban(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Json(payload): Json<CreateBanRequest>,
) -> ApiResult<(StatusCode, Json<BanEntry>)> {
    admin.require_super_admin()?;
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
    admin.require_super_admin()?;
    let removed = state.guard.unban_ip(ip).await?;
    if !removed {
        return Err(MailoxError::NotFound(format!("no active ban for '{ip}'")).into());
    }
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Debug, serde::Deserialize)]
pub struct FirewallQuery {
    /// `json` (default, agent input) or `nft` (rendered script preview).
    pub format: Option<String>,
}

/// Desired nftables state for the host fail2ban agent. SuperAdmin role
/// required; read-only API keys are allowed (the agent only reads).
pub async fn firewall_desired_state(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Query(query): Query<FirewallQuery>,
) -> ApiResult<Response> {
    admin.require_super_admin_role()?;
    let bans = state.guard.list_bans().await?;
    let desired: FirewallDesiredState =
        desired_state(&state.config.guard, &bans, chrono::Utc::now());
    if query.format.as_deref() == Some("nft") {
        return Ok((
            [(header::CONTENT_TYPE, "text/plain; charset=utf-8")],
            render_nft_script(&desired),
        )
            .into_response());
    }
    Ok(Json(desired).into_response())
}
