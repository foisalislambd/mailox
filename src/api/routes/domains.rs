//! Domain CRUD with domain-admin RBAC scoping.
//!
//! Create/delete are SuperAdmin-only. Engine domain-reload failures do not
//! roll back the (database-valid) domain, but they are never swallowed:
//! they are error-logged and recorded in the audit log details.

use crate::core::{
    models::{AdminRole, CreateDomain, CreateMailbox, Domain, UpdateDomain},
    password::{generate_token, hash_password},
    provisioning::AccountAccess,
    MailoxError,
};
use axum::{
    extract::{Path, State},
    http::StatusCode,
    Json,
};

use crate::api::{
    auth::{append_audit_log_logged, AuthenticatedAdmin},
    error::ApiResult,
    state::AppState,
};

pub async fn list_domains(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
) -> ApiResult<Json<Vec<Domain>>> {
    let mut domains = state.repo.list_domains().await?;
    if admin.role == AdminRole::DomainAdmin {
        domains.retain(|d| admin.can_access_domain(&d.domain));
    }
    Ok(Json(domains))
}

pub async fn get_domain(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Path(domain): Path<String>,
) -> ApiResult<Json<Domain>> {
    admin.require_domain_access(&domain)?;
    let item = state
        .repo
        .get_domain(&domain)
        .await?
        .ok_or_else(|| MailoxError::NotFound(format!("domain '{domain}' not found")))?;
    Ok(Json(item))
}

/// Regenerate mxwire routing from DB state. Returns a warning string on
/// failure (already error-logged) for the audit record.
async fn reload_engine_domains(state: &AppState, context: &str) -> Option<String> {
    match state.sync_mxwire().await {
        Ok(()) => None,
        Err(err) => {
            tracing::error!(%err, context, "mxwire routing sync failed");
            Some(format!("mxwire routing sync failed: {err}"))
        }
    }
}

/// Ensure the DMARC aggregate-report mailbox (`dmarc@<domain>`, the
/// `rua=` address the DNS page publishes) actually exists and can
/// receive reports. Idempotent: an existing mailbox or alias is left
/// untouched. The generated password is never stored or logged — an
/// admin resets it in the panel to read reports. Returns a warning
/// string on provisioning failure (domain itself stays valid).
pub async fn ensure_dmarc_mailbox(state: &AppState, domain: &str) -> Option<String> {
    let address = format!("dmarc@{domain}");
    match state.repo.get_mailbox(&address).await {
        Ok(Some(_)) => return None,
        Ok(None) => {}
        Err(err) => return Some(format!("dmarc mailbox lookup failed: {err}")),
    }
    if let Ok(aliases) = state.repo.list_aliases(Some(domain)).await {
        if aliases
            .iter()
            .any(|a| a.address.eq_ignore_ascii_case(&address))
        {
            return None;
        }
    }
    let pw_hash = match hash_password(&generate_token("dmarc")) {
        Ok(h) => h,
        Err(err) => return Some(format!("dmarc mailbox password hashing failed: {err}")),
    };
    let created = match state
        .repo
        .create_mailbox(
            CreateMailbox {
                local_part: "dmarc".to_string(),
                domain: domain.to_string(),
                display_name: "DMARC Reports".to_string(),
                password: String::new(),
                quota_bytes: 1_073_741_824,
                active: true,
            },
            pw_hash.clone(),
        )
        .await
    {
        Ok(mb) => mb,
        Err(err) => return Some(format!("dmarc mailbox creation failed: {err}")),
    };
    tracing::info!(mailbox = %created.username, "auto-created DMARC report mailbox");
    // Provision engines like a normal mailbox; failures are warnings,
    // not domain-creation failures, but never swallowed silently.
    if let Err(err) = state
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
        tracing::error!(mailbox = %created.username, %err, "dmarc mailbox dovecrate provisioning failed");
        return Some(format!("dmarc mailbox provisioning failed: {err}"));
    }
    if let Err(err) = state
        .engines
        .store
        .provision_mailbox(&created.username, created.quota_bytes, None)
        .await
    {
        tracing::error!(mailbox = %created.username, %err, "dmarc mailbox store provisioning failed");
        return Some(format!("dmarc mailbox store provisioning failed: {err}"));
    }
    if let Err(err) = state
        .engines
        .dav
        .provision_principal(&created.username, &created.display_name, Some(&pw_hash))
        .await
    {
        tracing::error!(mailbox = %created.username, %err, "dmarc mailbox DAV provisioning failed (mail still works)");
    }
    None
}

pub async fn create_domain(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Json(payload): Json<CreateDomain>,
) -> ApiResult<(StatusCode, Json<Domain>)> {
    admin.require_super_admin()?;
    let created = state.repo.create_domain(payload).await?;
    // DMARC rua mailbox first, so the routing sync below includes it and
    // aggregate reports never bounce for a fresh domain.
    let dmarc_warning = ensure_dmarc_mailbox(&state, &created.domain).await;
    // The domain row is valid even if the engine reload fails; surface the
    // failure loudly (error log + audit) instead of swallowing it.
    let warning = match (
        dmarc_warning,
        reload_engine_domains(&state, "domain.create").await,
    ) {
        (Some(a), Some(b)) => Some(format!("{a}; {b}")),
        (Some(a), None) => Some(a),
        (None, b) => b,
    };
    let details = match &warning {
        Some(warning) => format!("created hosted domain; WARNING: {warning}"),
        None => "created hosted domain".to_string(),
    };
    append_audit_log_logged(
        &state,
        &admin.username,
        "domain.create",
        &created.domain,
        details,
    )
    .await;
    Ok((StatusCode::CREATED, Json(created)))
}

pub async fn delete_domain(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Path(domain): Path<String>,
) -> ApiResult<StatusCode> {
    // Deleting a domain is destructive and global: SuperAdmin only, even
    // for a domain admin who manages this domain.
    admin.require_super_admin()?;
    let deleted = state.repo.delete_domain(&domain).await?;
    if !deleted {
        return Err(MailoxError::NotFound(format!("domain '{domain}' not found")).into());
    }
    let warning = reload_engine_domains(&state, "domain.delete").await;
    let details = match &warning {
        Some(warning) => format!("deleted hosted domain; WARNING: {warning}"),
        None => "deleted hosted domain".to_string(),
    };
    append_audit_log_logged(&state, &admin.username, "domain.delete", &domain, details).await;
    Ok(StatusCode::NO_CONTENT)
}

pub async fn update_domain(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Path(domain): Path<String>,
    Json(payload): Json<UpdateDomain>,
) -> ApiResult<Json<Domain>> {
    // Limits/flags are global policy: SuperAdmin only (like create/delete).
    admin.require_super_admin()?;
    let updated = state
        .repo
        .update_domain(&domain, payload)
        .await?
        .ok_or_else(|| MailoxError::NotFound(format!("domain '{domain}' not found")))?;
    // Active/backup/relay changes affect routing; surface sync failures
    // in the audit log (the DB edit itself is valid).
    let warning = reload_engine_domains(&state, "domain.update").await;
    let details = match &warning {
        Some(warning) => format!("updated domain; WARNING: {warning}"),
        None => "updated domain".to_string(),
    };
    append_audit_log_logged(
        &state,
        &admin.username,
        "domain.update",
        &updated.domain,
        details,
    )
    .await;
    Ok(Json(updated))
}
