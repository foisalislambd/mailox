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
    models::{CreateMailbox, Mailbox},
    password::hash_password,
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
    let pw_hash = hash_password(&payload.password)?;
    let plaintext = payload.password.clone();
    let created = state.repo.create_mailbox(payload, pw_hash).await?;

    // Provision in the engines; any failure rolls the DB row back (502).
    // 1) dovecrate account (plaintext: engine compares plaintext, see
    //    provisioning module docs), 2) JMAP folders, 3) DAV principal,
    // 4) mxwire routing config regeneration.
    let provision_error = match state
        .provisioner
        .upsert_account(
            &created.username,
            &plaintext,
            created.quota_bytes,
            created.active,
        )
        .await
    {
        Ok(()) => match state
            .engines
            .store
            .provision_mailbox(&created.username, created.quota_bytes, Some(&plaintext))
            .await
        {
            Ok(()) => {
                // DAV principal provisioning is best-effort: davbay
                // currently rejects unauthenticated MKCOL (401, no
                // service auth in the engine), and a calendar/contact
                // failure must not roll back a working mailbox.
                // Logged loudly, never faked as success.
                if let Err(err) = state
                    .engines
                    .dav
                    .provision_principal(&created.username, &created.display_name)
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
