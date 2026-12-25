//! User mail features: Sieve filters, vacation/auto-reply, mailbox
//! forwarding, domain aliases, and temporary (expiring) aliases.
//!
//! Engine wiring, honestly:
//! - Filters + vacation render into one Sieve script per mailbox, stored
//!   in the DB and pushed to dovecrate over ManageSieve
//!   (`AppState::sync_sieve`). A live push failure fails the request
//!   (the DB row is kept so the admin can retry); dev/disabled mode
//!   reports `sieve_sync.pushed = false` instead of faking success.
//! - Forwarding renders as Sieve `redirect` (+`keep` for keep-copy)
//!   in the same script and dovecrate executes it at LMTP delivery,
//!   submitting via mxwire's trusted relay; domain aliases take
//!   effect through the regenerated `mxwire.toml` routing
//!   (`AppState::sync_mxwire`). Sync failures fail loudly.
//! - Temporary aliases are aliases with `expires_at`; routing sync
//!   purges and stops routing them once expired.

use axum::{
    extract::{Path, State},
    http::StatusCode,
    Json,
};
use chrono::{Duration, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::api::{
    auth::{append_audit_log_logged, AuthenticatedAdmin},
    error::ApiResult,
    state::{AppState, SieveSyncOutcome},
};
use crate::core::{
    models::{
        validate_email_address, Alias, CreateAlias, CreateDomainAlias, CreateSieveFilter,
        DomainAlias, MailboxForwarding, SieveFilter, UpdateDomainAlias, UpdateSieveFilter,
        UpsertForwarding, UpsertVacation, VacationSettings,
    },
    sieve, MailoxError,
};

#[derive(Debug, Serialize)]
pub struct SieveSyncView {
    pub pushed: bool,
    pub detail: String,
}

impl From<&SieveSyncOutcome> for SieveSyncView {
    fn from(outcome: &SieveSyncOutcome) -> Self {
        Self {
            pushed: outcome.pushed,
            detail: outcome.detail.clone(),
        }
    }
}

#[derive(Debug, Serialize)]
pub struct FilterResponse {
    pub filter: SieveFilter,
    pub sieve_sync: SieveSyncView,
}

#[derive(Debug, Serialize)]
pub struct VacationResponse {
    pub vacation: Option<VacationSettings>,
    pub sieve_sync: SieveSyncView,
}

#[derive(Debug, Serialize)]
pub struct ForwardingResponse {
    pub forwarding: Option<MailboxForwarding>,
    pub sieve_sync: SieveSyncView,
}

async fn require_mailbox(
    admin: &AuthenticatedAdmin,
    state: &AppState,
    email: &str,
) -> ApiResult<crate::core::models::Mailbox> {
    admin.require_address_access(email)?;
    state
        .repo
        .get_mailbox(email)
        .await?
        .ok_or_else(|| MailoxError::NotFound(format!("mailbox '{email}' not found")).into())
}

/// Push the rendered script; on failure audit + propagate the error.
async fn push_sieve(
    admin: &AuthenticatedAdmin,
    state: &AppState,
    email: &str,
    action: &str,
) -> ApiResult<SieveSyncOutcome> {
    match state.sync_sieve(email).await {
        Ok(outcome) => {
            append_audit_log_logged(
                state,
                &admin.username,
                action,
                email,
                format!("sieve sync pushed={}: {}", outcome.pushed, outcome.detail),
            )
            .await;
            Ok(outcome)
        }
        Err(err) => {
            tracing::error!(mailbox = %email, %err, "sieve push to dovecrate failed; DB state kept");
            append_audit_log_logged(
                state,
                &admin.username,
                &format!("{action}.sieve_push_failed"),
                email,
                format!("stored in DB but ManageSieve push failed: {err}"),
            )
            .await;
            Err(err.into())
        }
    }
}

async fn sync_routing(
    admin: &AuthenticatedAdmin,
    state: &AppState,
    action: &str,
    target: &str,
) -> ApiResult<()> {
    match state.sync_mxwire().await {
        Ok(()) => {
            append_audit_log_logged(
                state,
                &admin.username,
                action,
                target,
                "routing synced".into(),
            )
            .await;
            Ok(())
        }
        Err(err) => {
            tracing::error!(%err, action, target, "mxwire routing sync failed; DB state kept");
            append_audit_log_logged(
                state,
                &admin.username,
                &format!("{action}.routing_sync_failed"),
                target,
                format!("stored in DB but mxwire routing sync failed: {err}"),
            )
            .await;
            Err(err.into())
        }
    }
}

// ---------------------------------------------------------------- sieve

pub async fn list_sieve_filters(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Path(email): Path<String>,
) -> ApiResult<Json<Vec<SieveFilter>>> {
    require_mailbox(&admin, &state, &email).await?;
    Ok(Json(state.repo.list_sieve_filters(&email).await?))
}

#[derive(Debug, Serialize)]
pub struct SieveScriptResponse {
    pub mailbox: String,
    pub script: String,
    pub pushed: bool,
    pub detail: String,
}

/// Render (and push) the current script; useful as a retry after a
/// failed push and to show the admin exactly what dovecrate runs.
pub async fn get_sieve_script(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Path(email): Path<String>,
) -> ApiResult<Json<SieveScriptResponse>> {
    admin.require_write()?;
    require_mailbox(&admin, &state, &email).await?;
    let outcome = push_sieve(&admin, &state, &email, "sieve.script.sync").await?;
    Ok(Json(SieveScriptResponse {
        mailbox: email,
        script: outcome.script.clone(),
        pushed: outcome.pushed,
        detail: outcome.detail.clone(),
    }))
}

pub async fn create_sieve_filter(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Path(email): Path<String>,
    Json(payload): Json<CreateSieveFilter>,
) -> ApiResult<(StatusCode, Json<FilterResponse>)> {
    admin.require_write()?;
    let mailbox = require_mailbox(&admin, &state, &email).await?;
    if !mailbox.sieve_access {
        return Err(MailoxError::Forbidden(format!(
            "sieve access is disabled for mailbox '{email}'"
        ))
        .into());
    }
    let validated = sieve::validate_filter(&payload)?;
    let created = state.repo.create_sieve_filter(&email, validated).await?;
    let outcome = push_sieve(&admin, &state, &email, "sieve.filter.create").await?;
    Ok((
        StatusCode::CREATED,
        Json(FilterResponse {
            filter: created,
            sieve_sync: SieveSyncView::from(&outcome),
        }),
    ))
}

pub async fn update_sieve_filter(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Path((email, id)): Path<(String, Uuid)>,
    Json(payload): Json<UpdateSieveFilter>,
) -> ApiResult<Json<FilterResponse>> {
    admin.require_write()?;
    require_mailbox(&admin, &state, &email).await?;
    // Validate the merged rule, not just the patch.
    let existing = state
        .repo
        .list_sieve_filters(&email)
        .await?
        .into_iter()
        .find(|f| f.id == id)
        .ok_or_else(|| MailoxError::NotFound(format!("sieve filter '{id}' not found")))?;
    let merged = CreateSieveFilter {
        name: payload.name.clone().unwrap_or(existing.name),
        priority: payload.priority.unwrap_or(existing.priority),
        active: payload.active.unwrap_or(existing.active),
        match_field: payload.match_field.clone().unwrap_or(existing.match_field),
        match_header: payload
            .match_header
            .clone()
            .unwrap_or(existing.match_header),
        match_type: payload.match_type.clone().unwrap_or(existing.match_type),
        match_value: payload.match_value.clone().unwrap_or(existing.match_value),
        action_type: payload.action_type.clone().unwrap_or(existing.action_type),
        action_value: payload
            .action_value
            .clone()
            .unwrap_or(existing.action_value),
        stop: payload.stop.unwrap_or(existing.stop),
    };
    let validated = sieve::validate_filter(&merged)?;
    let update = UpdateSieveFilter {
        name: Some(validated.name),
        priority: Some(validated.priority),
        active: Some(validated.active),
        match_field: Some(validated.match_field),
        match_header: Some(validated.match_header),
        match_type: Some(validated.match_type),
        match_value: Some(validated.match_value),
        action_type: Some(validated.action_type),
        action_value: Some(validated.action_value),
        stop: Some(validated.stop),
    };
    let updated = state
        .repo
        .update_sieve_filter(&email, id, update)
        .await?
        .ok_or_else(|| MailoxError::NotFound(format!("sieve filter '{id}' not found")))?;
    let outcome = push_sieve(&admin, &state, &email, "sieve.filter.update").await?;
    Ok(Json(FilterResponse {
        filter: updated,
        sieve_sync: SieveSyncView::from(&outcome),
    }))
}

pub async fn delete_sieve_filter(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Path((email, id)): Path<(String, Uuid)>,
) -> ApiResult<Json<SieveSyncView>> {
    admin.require_write()?;
    require_mailbox(&admin, &state, &email).await?;
    let deleted = state.repo.delete_sieve_filter(&email, id).await?;
    if !deleted {
        return Err(MailoxError::NotFound(format!("sieve filter '{id}' not found")).into());
    }
    let outcome = push_sieve(&admin, &state, &email, "sieve.filter.delete").await?;
    Ok(Json(SieveSyncView::from(&outcome)))
}

// -------------------------------------------------------------- vacation

pub async fn get_vacation(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Path(email): Path<String>,
) -> ApiResult<Json<Option<VacationSettings>>> {
    require_mailbox(&admin, &state, &email).await?;
    Ok(Json(state.repo.get_vacation(&email).await?))
}

pub async fn upsert_vacation(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Path(email): Path<String>,
    Json(payload): Json<UpsertVacation>,
) -> ApiResult<Json<VacationResponse>> {
    admin.require_write()?;
    let mailbox = require_mailbox(&admin, &state, &email).await?;
    if !mailbox.sieve_access {
        return Err(MailoxError::Forbidden(format!(
            "sieve access is disabled for mailbox '{email}' (vacation runs via Sieve)"
        ))
        .into());
    }
    sieve::validate_vacation(&payload)?;
    let saved = state.repo.upsert_vacation(&email, payload).await?;
    let outcome = push_sieve(&admin, &state, &email, "vacation.upsert").await?;
    Ok(Json(VacationResponse {
        vacation: Some(saved),
        sieve_sync: SieveSyncView::from(&outcome),
    }))
}

pub async fn delete_vacation(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Path(email): Path<String>,
) -> ApiResult<Json<VacationResponse>> {
    admin.require_write()?;
    require_mailbox(&admin, &state, &email).await?;
    let deleted = state.repo.delete_vacation(&email).await?;
    if !deleted {
        return Err(MailoxError::NotFound(format!("no vacation settings for '{email}'")).into());
    }
    let outcome = push_sieve(&admin, &state, &email, "vacation.delete").await?;
    Ok(Json(VacationResponse {
        vacation: None,
        sieve_sync: SieveSyncView::from(&outcome),
    }))
}

// ------------------------------------------------------------ forwarding

pub async fn get_forwarding(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Path(email): Path<String>,
) -> ApiResult<Json<Option<MailboxForwarding>>> {
    require_mailbox(&admin, &state, &email).await?;
    Ok(Json(state.repo.get_forwarding(&email).await?))
}

pub async fn upsert_forwarding(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Path(email): Path<String>,
    Json(payload): Json<UpsertForwarding>,
) -> ApiResult<Json<ForwardingResponse>> {
    admin.require_write()?;
    require_mailbox(&admin, &state, &email).await?;
    let mut destinations = Vec::new();
    for dest in &payload.destinations {
        let normalized = validate_email_address(dest)?;
        if normalized == email.trim().to_ascii_lowercase() {
            return Err(MailoxError::Validation(
                "forwarding destination must not be the mailbox itself (use keep_copy)".into(),
            )
            .into());
        }
        if !destinations.contains(&normalized) {
            destinations.push(normalized);
        }
    }
    if payload.active && destinations.is_empty() {
        return Err(MailoxError::Validation(
            "active forwarding needs at least one destination".into(),
        )
        .into());
    }
    let saved = state
        .repo
        .upsert_forwarding(
            &email,
            UpsertForwarding {
                destinations,
                keep_copy: payload.keep_copy,
                active: payload.active,
            },
        )
        .await?;
    // Sieve redirect is the live mechanism; routing sync also runs
    // so any legacy mxwire forwarding alias is removed.
    let outcome = push_sieve(&admin, &state, &email, "forwarding.upsert").await?;
    sync_routing(&admin, &state, "forwarding.upsert", &email).await?;
    Ok(Json(ForwardingResponse {
        forwarding: Some(saved),
        sieve_sync: SieveSyncView::from(&outcome),
    }))
}

pub async fn delete_forwarding(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Path(email): Path<String>,
) -> ApiResult<Json<ForwardingResponse>> {
    admin.require_write()?;
    require_mailbox(&admin, &state, &email).await?;
    let deleted = state.repo.delete_forwarding(&email).await?;
    if !deleted {
        return Err(MailoxError::NotFound(format!("no forwarding for '{email}'")).into());
    }
    let outcome = push_sieve(&admin, &state, &email, "forwarding.delete").await?;
    sync_routing(&admin, &state, "forwarding.delete", &email).await?;
    Ok(Json(ForwardingResponse {
        forwarding: None,
        sieve_sync: SieveSyncView::from(&outcome),
    }))
}

// ---------------------------------------------------------- domain alias

pub async fn list_domain_aliases(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
) -> ApiResult<Json<Vec<DomainAlias>>> {
    let mut items = state.repo.list_domain_aliases().await?;
    if !admin.is_super_admin() {
        items.retain(|a| admin.can_access_domain(&a.target_domain));
    }
    Ok(Json(items))
}

pub async fn create_domain_alias(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Json(payload): Json<CreateDomainAlias>,
) -> ApiResult<(StatusCode, Json<DomainAlias>)> {
    // A new alias domain claims a whole domain name: SuperAdmin only.
    admin.require_super_admin()?;
    let created = state.repo.create_domain_alias(payload).await?;
    sync_routing(&admin, &state, "domain_alias.create", &created.alias_domain).await?;
    Ok((StatusCode::CREATED, Json(created)))
}

pub async fn update_domain_alias(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Path(alias_domain): Path<String>,
    Json(payload): Json<UpdateDomainAlias>,
) -> ApiResult<Json<DomainAlias>> {
    admin.require_write()?;
    let existing = state
        .repo
        .list_domain_aliases()
        .await?
        .into_iter()
        .find(|a| a.alias_domain == alias_domain.trim().to_ascii_lowercase())
        .ok_or_else(|| MailoxError::NotFound(format!("domain alias '{alias_domain}' not found")))?;
    admin.require_domain_access(&existing.target_domain)?;
    if let Some(target) = &payload.target_domain {
        admin.require_domain_access(target)?;
    }
    let updated = state
        .repo
        .update_domain_alias(&alias_domain, payload)
        .await?
        .ok_or_else(|| MailoxError::NotFound(format!("domain alias '{alias_domain}' not found")))?;
    sync_routing(&admin, &state, "domain_alias.update", &updated.alias_domain).await?;
    Ok(Json(updated))
}

pub async fn delete_domain_alias(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Path(alias_domain): Path<String>,
) -> ApiResult<StatusCode> {
    admin.require_super_admin()?;
    let deleted = state.repo.delete_domain_alias(&alias_domain).await?;
    if !deleted {
        return Err(
            MailoxError::NotFound(format!("domain alias '{alias_domain}' not found")).into(),
        );
    }
    sync_routing(&admin, &state, "domain_alias.delete", &alias_domain).await?;
    Ok(StatusCode::NO_CONTENT)
}

// -------------------------------------------------------- temporary alias

#[derive(Debug, Deserialize)]
pub struct CreateTempAlias {
    /// Mailbox the temporary address delivers to (also sets the domain).
    pub mailbox: String,
    /// Lifetime in hours (1..=8760). Default 24.
    #[serde(default = "default_ttl_hours")]
    pub ttl_hours: i64,
    /// Optional extra destinations; defaults to just the mailbox.
    #[serde(default)]
    pub goto: Vec<String>,
    /// Optional local-part prefix (default `temp`).
    #[serde(default)]
    pub prefix: Option<String>,
}

fn default_ttl_hours() -> i64 {
    24
}

pub async fn create_temp_alias(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Json(payload): Json<CreateTempAlias>,
) -> ApiResult<(StatusCode, Json<Alias>)> {
    admin.require_write()?;
    let mailbox = require_mailbox(&admin, &state, &payload.mailbox).await?;
    if !(1..=8760).contains(&payload.ttl_hours) {
        return Err(MailoxError::Validation("ttl_hours must be between 1 and 8760".into()).into());
    }
    let prefix = payload
        .prefix
        .as_deref()
        .unwrap_or("temp")
        .trim()
        .to_ascii_lowercase();
    if prefix.is_empty()
        || prefix.len() > 24
        || !prefix
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
    {
        return Err(MailoxError::Validation(
            "prefix must be lowercase letters, digits or '-' (max 24)".into(),
        )
        .into());
    }
    let mut goto = vec![mailbox.username.clone()];
    for dest in &payload.goto {
        let normalized = validate_email_address(dest)?;
        if !goto.contains(&normalized) {
            goto.push(normalized);
        }
    }
    // Enforce the domain alias limit (0 = unlimited).
    if let Some(domain) = state.repo.get_domain(&mailbox.domain).await? {
        if domain.max_aliases > 0 {
            let count = state.repo.list_aliases(Some(&mailbox.domain)).await?.len();
            if count >= domain.max_aliases as usize {
                return Err(MailoxError::Conflict(format!(
                    "domain '{}' alias limit reached ({}/{})",
                    mailbox.domain, count, domain.max_aliases
                ))
                .into());
            }
        }
    }
    let expires_at = Utc::now() + Duration::hours(payload.ttl_hours);
    // Random suffix; retry a few times on the (unlikely) collision.
    let mut last_err = None;
    for _ in 0..5 {
        let suffix = Uuid::new_v4().simple().to_string();
        let address = format!("{}-{}@{}", prefix, &suffix[..10], mailbox.domain);
        match state
            .repo
            .create_alias(CreateAlias {
                address,
                goto: goto.clone(),
                domain: mailbox.domain.clone(),
                active: true,
                expires_at: Some(expires_at),
            })
            .await
        {
            Ok(created) => {
                sync_routing(&admin, &state, "alias.temp.create", &created.address).await?;
                return Ok((StatusCode::CREATED, Json(created)));
            }
            Err(err @ MailoxError::Conflict(_)) => last_err = Some(err),
            Err(err) => return Err(err.into()),
        }
    }
    Err(last_err
        .unwrap_or_else(|| MailoxError::Internal("temp alias allocation failed".into()))
        .into())
}
