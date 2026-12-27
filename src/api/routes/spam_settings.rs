//! Per-mailbox / per-domain spam settings API + the engine contract
//! endpoint mxshield/mxwire consume. See
//! `docs/ENGINE-CONTRACT-SPAM-ROUTING.md`.

use axum::{
    extract::{Path, State},
    http::StatusCode,
    Json,
};
use chrono::Utc;
use serde::{Deserialize, Serialize};

use crate::api::{
    auth::{append_audit_log_logged, AuthenticatedAdmin},
    error::ApiResult,
    state::AppState,
};
use crate::core::{
    models::SpamSettings,
    spam_contract::{build_contract, effective_for, EffectiveSpamSettings},
    MailoxError,
};

#[derive(Debug, Deserialize, Default)]
pub struct UpsertSpamSettingsRequest {
    #[serde(default)]
    pub reject_threshold: Option<f32>,
    #[serde(default)]
    pub quarantine_threshold: Option<f32>,
    #[serde(default)]
    pub add_header_threshold: Option<f32>,
    #[serde(default)]
    pub greylist_enabled: Option<bool>,
    #[serde(default)]
    pub bayes_autolearn: Option<bool>,
}

#[derive(Debug, Serialize)]
pub struct SpamSettingsView {
    pub scope: String,
    /// Stored override for this scope, if any.
    pub settings: Option<SpamSettings>,
    /// Fully resolved values (defaults -> domain -> mailbox).
    pub effective: EffectiveSpamSettings,
}

fn normalize_scope(scope: &str) -> String {
    scope.trim().to_ascii_lowercase()
}

/// Export the contract file for the engines; failures are logged and
/// reported in the response detail, never silently swallowed.
async fn export_now(state: &AppState) {
    state.export_spam_routing_contract().await;
}

pub async fn get_spam_settings(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Path(scope): Path<String>,
) -> ApiResult<Json<SpamSettingsView>> {
    let scope = normalize_scope(&scope);
    if scope.contains('@') {
        admin.require_address_access(&scope)?;
    } else {
        admin.require_domain_access(&scope)?;
    }
    let all = state.repo.list_spam_settings().await?;
    let settings = all.iter().find(|s| s.scope == scope).cloned();
    let effective = if scope.contains('@') {
        effective_for(&state.config, &all, &scope)
    } else {
        effective_for(&state.config, &all, &format!("postmaster@{scope}"))
    };
    Ok(Json(SpamSettingsView {
        scope,
        settings,
        effective,
    }))
}

pub async fn upsert_spam_settings(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Path(scope): Path<String>,
    Json(payload): Json<UpsertSpamSettingsRequest>,
) -> ApiResult<Json<SpamSettingsView>> {
    admin.require_write()?;
    let scope = normalize_scope(&scope);
    if scope.contains('@') {
        admin.require_address_access(&scope)?;
        if state.repo.get_mailbox(&scope).await?.is_none() {
            return Err(MailoxError::NotFound(format!("mailbox '{scope}' not found")).into());
        }
    } else {
        admin.require_domain_access(&scope)?;
        if state.repo.get_domain(&scope).await?.is_none() {
            return Err(MailoxError::NotFound(format!("domain '{scope}' not found")).into());
        }
    }
    let settings = SpamSettings {
        scope: scope.clone(),
        reject_threshold: payload.reject_threshold,
        quarantine_threshold: payload.quarantine_threshold,
        add_header_threshold: payload.add_header_threshold,
        greylist_enabled: payload.greylist_enabled,
        bayes_autolearn: payload.bayes_autolearn,
        updated_at: Utc::now(),
    };
    settings.validate()?;
    state.repo.upsert_spam_settings(settings).await?;
    export_now(&state).await;
    append_audit_log_logged(
        &state,
        &admin.username,
        "spam_settings.upsert",
        &scope,
        String::new(),
    )
    .await;
    get_spam_settings(admin, State(state), Path(scope)).await
}

pub async fn delete_spam_settings(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Path(scope): Path<String>,
) -> ApiResult<StatusCode> {
    admin.require_write()?;
    let scope = normalize_scope(&scope);
    if scope.contains('@') {
        admin.require_address_access(&scope)?;
    } else {
        admin.require_domain_access(&scope)?;
    }
    if !state.repo.delete_spam_settings(&scope).await? {
        return Err(
            MailoxError::NotFound(format!("no spam settings override for '{scope}'")).into(),
        );
    }
    export_now(&state).await;
    append_audit_log_logged(
        &state,
        &admin.username,
        "spam_settings.delete",
        &scope,
        String::new(),
    )
    .await;
    Ok(StatusCode::NO_CONTENT)
}

/// The versioned contract document for mxshield/mxwire (polling
/// alternative to the exported file). SuperAdmin role; read-only keys
/// allowed so engines can poll with a dedicated key.
pub async fn engine_contract(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
) -> ApiResult<Json<crate::core::spam_contract::SpamRoutingContract>> {
    admin.require_super_admin_role()?;
    Ok(Json(
        build_contract(&state.config, state.repo.as_ref()).await?,
    ))
}
