//! Mailbox CRUD with domain-admin RBAC scoping and loud provisioning.
//!
//! Provisioning policy (Mailcow-like, fail loudly): if engine provisioning
//! (mail store / DAV principal) fails during create, the database row is
//! rolled back, the failure is error-logged and audit-logged, and the API
//! returns 502 — a mailbox that exists only in the panel database is worse
//! than no mailbox. On delete the database row is the source of truth, so
//! engine delete failures are error-logged and audit-logged but the delete
//! still succeeds (retrying would only 404).

use crate::core::{
    models::{CreateMailbox, Mailbox, UpdateMailbox},
    password::hash_password,
    provisioning::AccountAccess,
    MailoxError,
};
use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    Json,
};
use serde::Deserialize;

use crate::api::{
    auth::{append_audit_log_logged, AuthenticatedAdmin},
    error::{ApiError, ApiResult},
    state::AppState,
};

#[derive(Debug, Deserialize)]
pub struct MailboxQuery {
    pub domain: Option<String>,
}

pub async fn list_mailboxes(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Query(query): Query<MailboxQuery>,
) -> ApiResult<Json<Vec<Mailbox>>> {
    if let Some(domain) = query.domain.as_deref() {
        admin.require_domain_access(domain)?;
    }
    // used_bytes is dovecrate's real stored size, synced on read so
    // the panel never shows a stale zero (best-effort, logged inside).
    state.sync_mailbox_usage().await;
    let mut items = state.repo.list_mailboxes(query.domain.as_deref()).await?;
    if !admin.is_super_admin() {
        items.retain(|m| admin.can_access_domain(&m.domain));
    }
    Ok(Json(items))
}

pub async fn get_mailbox(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Path(email): Path<String>,
) -> ApiResult<Json<Mailbox>> {
    admin.require_address_access(&email)?;
    state.sync_mailbox_usage().await;
    let item = state
        .repo
        .get_mailbox(&email)
        .await?
        .ok_or_else(|| MailoxError::NotFound(format!("mailbox '{email}' not found")))?;
    Ok(Json(item))
}

pub async fn create_mailbox(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Json(payload): Json<CreateMailbox>,
) -> Result<Response, ApiError> {
    admin.require_write()?;
    admin.require_domain_access(&payload.domain)?;
    // Enforce domain limits (0 = unlimited).
    if let Some(domain) = state.repo.get_domain(&payload.domain).await? {
        if !domain.active {
            return Err(
                MailoxError::Conflict(format!("domain '{}' is inactive", payload.domain)).into(),
            );
        }
        if domain.max_mailboxes > 0 {
            let count = state
                .repo
                .list_mailboxes(Some(&payload.domain))
                .await?
                .len();
            if count >= domain.max_mailboxes as usize {
                return Err(MailoxError::Conflict(format!(
                    "domain '{}' mailbox limit reached ({}/{})",
                    payload.domain, count, domain.max_mailboxes
                ))
                .into());
            }
        }
        if domain.max_domain_quota_bytes > 0 && payload.quota_bytes > domain.max_domain_quota_bytes
        {
            return Err(MailoxError::Validation(format!(
                "quota_bytes {} exceeds domain cap {}",
                payload.quota_bytes, domain.max_domain_quota_bytes
            ))
            .into());
        }
    }
    let pw_hash = hash_password(&payload.password)?;
    let created = state.repo.create_mailbox(payload, pw_hash.clone()).await?;

    // Provision in the engines; any failure rolls the DB row back (502).
    // 1) dovecrate account (Argon2 PHC copy + protocol toggles),
    // 2) JMAP folders (service auth), 3) DAV principal (davbay admin API,
    // PHC copy), 4) mxwire routing config regeneration.
    let provision_error = match state
        .provisioner
        .upsert_account(
            &created.username,
            &pw_hash,
            created.quota_bytes,
            created.active,
            AccountAccess::from_mailbox(&created),
        )
        .await
    {
        Ok(()) => match state
            .engines
            .store
            .provision_mailbox(&created.username, created.quota_bytes, None)
            .await
        {
            Ok(()) => {
                // DAV principal provisioning is best-effort: a
                // calendar/contact failure must not roll back a working
                // mailbox. Logged loudly, never faked as success.
                if let Err(err) = state
                    .engines
                    .dav
                    .provision_principal(&created.username, &created.display_name, Some(&pw_hash))
                    .await
                {
                    tracing::error!(
                        mailbox = %created.username,
                        %err,
                        "DAV principal provisioning failed (mailbox still created; calendar/contacts unavailable for this user)"
                    );
                }
                state
                    .sync_mxwire()
                    .await
                    .err()
                    .map(|err| ("mxwire routing sync", err))
            }
            Err(err) => Some(("mail store provision_mailbox", err)),
        },
        Err(err) => Some(("dovecrate account upsert", err)),
    };

    if let Some((step, err)) = provision_error {
        tracing::error!(
            mailbox = %created.username,
            step,
            %err,
            "mailbox provisioning failed; rolling back database row"
        );
        // Best-effort engine cleanup for whichever step may have succeeded.
        if let Err(cleanup_err) = state.provisioner.delete_account(&created.username).await {
            tracing::error!(
                mailbox = %created.username,
                %cleanup_err,
                "mail store cleanup after failed mailbox provisioning also failed"
            );
        }
        if let Err(cleanup_err) = state.engines.dav.delete_principal(&created.username).await {
            tracing::error!(
                mailbox = %created.username,
                %cleanup_err,
                "DAV cleanup after failed mailbox provisioning also failed"
            );
        }
        let rollback = state.repo.delete_mailbox(&created.username).await;
        let rollback_note = match &rollback {
            Ok(true) => "database row rolled back".to_string(),
            Ok(false) => "database row already absent during rollback".to_string(),
            Err(rollback_err) => {
                tracing::error!(
                    mailbox = %created.username,
                    %rollback_err,
                    "mailbox rollback failed; manual cleanup required"
                );
                format!("database rollback FAILED ({rollback_err}); manual cleanup required")
            }
        };
        append_audit_log_logged(
            &state,
            &admin.username,
            "mailbox.create.provision_failed",
            &created.username,
            format!("{step} failed: {err}; {rollback_note}"),
        )
        .await;
        return Ok((
            StatusCode::BAD_GATEWAY,
            Json(serde_json::json!({
                "error": format!(
                    "mailbox provisioning failed at {step}: {err}; {rollback_note}"
                ),
                "status": StatusCode::BAD_GATEWAY.as_u16(),
            })),
        )
            .into_response());
    }

    append_audit_log_logged(
        &state,
        &admin.username,
        "mailbox.create",
        &created.username,
        format!("quota={}B", created.quota_bytes),
    )
    .await;
    Ok((StatusCode::CREATED, Json(created)).into_response())
}

pub async fn delete_mailbox(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Path(email): Path<String>,
) -> ApiResult<StatusCode> {
    admin.require_write()?;
    admin.require_address_access(&email)?;
    let deleted = state.repo.delete_mailbox(&email).await?;
    if !deleted {
        return Err(MailoxError::NotFound(format!("mailbox '{email}' not found")).into());
    }
    // DB row is gone; engine failures are logged + audited, not swallowed,
    // but do not resurrect the mailbox or fail the delete.
    let mut engine_errors: Vec<String> = Vec::new();
    if let Err(err) = state.provisioner.delete_account(&email).await {
        tracing::error!(mailbox = %email, %err, "dovecrate account delete failed");
        engine_errors.push(format!("dovecrate account delete: {err}"));
    }
    if let Err(err) = state.sync_mxwire().await {
        tracing::error!(mailbox = %email, %err, "mxwire routing sync after delete failed");
        engine_errors.push(format!("mxwire routing sync: {err}"));
    }
    if let Err(err) = state.engines.dav.delete_principal(&email).await {
        tracing::error!(mailbox = %email, %err, "DAV delete_principal failed");
        engine_errors.push(format!("dav delete_principal: {err}"));
    }
    let details = if engine_errors.is_empty() {
        "deleted mailbox".to_string()
    } else {
        format!(
            "deleted mailbox; engine cleanup failed: {}",
            engine_errors.join("; ")
        )
    };
    append_audit_log_logged(&state, &admin.username, "mailbox.delete", &email, details).await;
    Ok(StatusCode::NO_CONTENT)
}

/// Admin mailbox edit: display name, quota, active/suspend, protocol
/// toggles, force-password-change, and password reset. Quota/active/
/// password (Argon2 PHC copy) and IMAP/POP3/Sieve/DAV toggles are pushed
/// to dovecrate `accounts.*_access` (JMAP follows IMAP; SMTP toggle is
/// enforced by mxwire routing/auth against the mailox DB); routing is
/// re-synced (suspended mailboxes stop being routable).
pub async fn update_mailbox(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Path(email): Path<String>,
    Json(payload): Json<UpdateMailbox>,
) -> ApiResult<Json<Mailbox>> {
    admin.require_write()?;
    admin.require_address_access(&email)?;
    let existing = state
        .repo
        .get_mailbox(&email)
        .await?
        .ok_or_else(|| MailoxError::NotFound(format!("mailbox '{email}' not found")))?;
    if let Some(quota) = payload.quota_bytes {
        if quota < 0 {
            return Err(MailoxError::Validation("quota_bytes must be >= 0".into()).into());
        }
        if let Some(domain) = state.repo.get_domain(&existing.domain).await? {
            if domain.max_domain_quota_bytes > 0 && quota > domain.max_domain_quota_bytes {
                return Err(MailoxError::Validation(format!(
                    "quota_bytes {quota} exceeds domain cap {}",
                    domain.max_domain_quota_bytes
                ))
                .into());
            }
        }
    }
    let new_password = payload.password.clone().filter(|p| !p.is_empty());
    let mut patch = payload;
    patch.password = None;
    let updated = state
        .repo
        .update_mailbox(&email, patch)
        .await?
        .ok_or_else(|| MailoxError::NotFound(format!("mailbox '{email}' not found")))?;

    // Engine sync; failures are loud (502-style Engine error) because a
    // panel-only edit that the mail store ignores is a silent lie. The
    // DB edit is kept so the admin can retry the same PATCH.
    let mut engine_errors: Vec<String> = Vec::new();
    if updated.quota_bytes != existing.quota_bytes {
        if let Err(err) = state
            .provisioner
            .set_quota(&email, updated.quota_bytes)
            .await
        {
            tracing::error!(mailbox = %email, %err, "dovecrate quota sync failed");
            engine_errors.push(format!("dovecrate quota sync: {err}"));
        }
    }
    if updated.active != existing.active {
        if let Err(err) = state.provisioner.set_active(&email, updated.active).await {
            tracing::error!(mailbox = %email, %err, "dovecrate active sync failed");
            engine_errors.push(format!("dovecrate active sync: {err}"));
        }
    }
    if AccountAccess::from_mailbox(&updated) != AccountAccess::from_mailbox(&existing) {
        if let Err(err) = state
            .provisioner
            .set_access(&email, AccountAccess::from_mailbox(&updated))
            .await
        {
            tracing::error!(mailbox = %email, %err, "dovecrate access sync failed");
            engine_errors.push(format!("dovecrate access sync: {err}"));
        }
    }
    if let Some(password) = &new_password {
        let pw_hash = hash_password(password)?;
        state.repo.update_mailbox_password(&email, &pw_hash).await?;
        if let Err(err) = state.provisioner.set_password_hash(&email, &pw_hash).await {
            tracing::error!(mailbox = %email, %err, "dovecrate password sync failed");
            engine_errors.push(format!("dovecrate password sync: {err}"));
        }
        // Keep the DAV principal credential in sync too (best-effort, loud).
        if let Err(err) = state
            .engines
            .dav
            .provision_principal(&email, &updated.display_name, Some(&pw_hash))
            .await
        {
            tracing::error!(mailbox = %email, %err, "davbay principal password sync failed");
            engine_errors.push(format!("davbay principal sync: {err}"));
        }
    }
    if let Err(err) = state.sync_mxwire().await {
        tracing::error!(mailbox = %email, %err, "mxwire routing sync after mailbox update failed");
        engine_errors.push(format!("mxwire routing sync: {err}"));
    }
    // Re-read: password reset clears force_pw_update in the DB.
    let updated = state.repo.get_mailbox(&email).await?.unwrap_or(updated);
    if !engine_errors.is_empty() {
        append_audit_log_logged(
            &state,
            &admin.username,
            "mailbox.update.engine_sync_failed",
            &email,
            format!(
                "DB updated; engine sync failed: {}",
                engine_errors.join("; ")
            ),
        )
        .await;
        return Err(MailoxError::Engine {
            engine: "provisioning".into(),
            message: format!(
                "mailbox updated in DB but engine sync failed: {}",
                engine_errors.join("; ")
            ),
        }
        .into());
    }
    append_audit_log_logged(
        &state,
        &admin.username,
        "mailbox.update",
        &email,
        format!(
            "quota={}B active={} password_reset={}",
            updated.quota_bytes,
            updated.active,
            new_password.is_some()
        ),
    )
    .await;
    Ok(Json(updated))
}
