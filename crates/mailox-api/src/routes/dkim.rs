use axum::{
    extract::{Path, State},
    http::StatusCode,
    Json,
};
use mailox_core::{dkim::generate_ed25519_dkim_key, models::DkimKey, MailoxError};
use serde::Deserialize;

use crate::{auth::AuthenticatedAdmin, error::ApiResult, state::AppState};

#[derive(Debug, Deserialize)]
pub struct GenerateDkimRequest {
    #[serde(default = "default_selector")]
    pub selector: String,
}

fn default_selector() -> String {
    "mailox".to_string()
}

pub async fn list_dkim_keys(
    _admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Path(domain): Path<String>,
) -> ApiResult<Json<Vec<DkimKey>>> {
    let keys = state.repo.list_dkim_keys(&domain).await?;
    Ok(Json(keys))
}

pub async fn generate_dkim_key(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Path(domain): Path<String>,
    Json(payload): Json<GenerateDkimRequest>,
) -> ApiResult<(StatusCode, Json<DkimKey>)> {
    if admin.read_only {
        return Err(MailoxError::Forbidden("read-only API key".into()).into());
    }
    let key = generate_ed25519_dkim_key(&domain, &payload.selector)?;
    let saved = state.repo.save_dkim_key(key).await?;
    Ok((StatusCode::CREATED, Json(saved)))
}
