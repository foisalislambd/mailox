//! Mailbox templates API (Mailcow template parity) and template-based
//! mailbox creation: quota, spam settings, sieve filters, forwarding,
//! and vacation defaults are applied to the new mailbox.

use axum::{
    extract::{Path, State},
    http::StatusCode,
    Json,
};
use chrono::Utc;
use serde::Deserialize;
use uuid::Uuid;

use crate::api::{
    auth::{append_audit_log_logged, AuthenticatedAdmin},
    error::ApiResult,
    state::AppState,
};
use crate::core::{
    models::{
        CreateMailbox, Mailbox, MailboxTemplate, SpamSettings, TemplateSpamSettings,
        UpsertForwarding,
    },
    password::hash_password,
    provisioning::AccountAccess,
    sieve,
    MailoxError,
};

#[derive(Debug, Deserialize)]
pub struct UpsertTemplateRequest {
    pub name: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub quota_bytes: i64,
    #[serde(default)]
    pub spam: Option<TemplateSpamSettings>,
    #[serde(default)]
    pub sieve_filters: Vec<crate::core::models::CreateSieveFilter>,
    #[serde(default)]
    pub forwarding_goto: Vec<String>,
    #[serde(default)]
    pub forwarding_keep_copy: bool,
    #[serde(default)]
    pub vacation: Option<crate::core::models::UpsertVacation>,
}

fn validate_template(payload: &UpsertTemplateRequest) -> ApiResult<()> {
    if payload.name.trim().is_empty() || payload.name.len() > 120 {
        return Err(MailoxError::Validation(
            "template name must be 1-120 characters".into(),
        )
        .into());
    }
    if payload.quota_bytes < 0 {
        return Err(MailoxError::Validation("quota_bytes must be >= 0".into()).into());
    }
    for filter in &payload.sieve_filters {
        sieve::validate_filter(filter)?;
    }
    if let Some(spam) = &payload.spam {
        SpamSettings {
            scope: "template".into(),
            reject_threshold: spam.reject_threshold,
            quarantine_threshold: spam.quarantine_threshold,
            add_header_threshold: spam.add_header_threshold,
            greylist_enabled: spam.greylist_enabled,
            bayes_autolearn: spam.bayes_autolearn,
            updated_at: Utc::now(),
        }
        .validate()?;
    }
    Ok(())
}

pub async fn list_templates(
    _admin: AuthenticatedAdmin,
    State(state): State<AppState>,
) -> ApiResult<Json<Vec<MailboxTemplate>>> {
    Ok(Json(state.repo.list_mailbox_templates().await?))
}

pub async fn create_template(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Json(payload): Json<UpsertTemplateRequest>,
) -> ApiResult<(StatusCode, Json<MailboxTemplate>)> {
    admin.require_super_admin()?;
    validate_template(&payload)?;
    let now = Utc::now();
    let template = MailboxTemplate {
        id: Uuid::new_v4(),
        name: payload.name.trim().to_string(),
        description: payload.description,
        quota_bytes: payload.quota_bytes,
        spam: payload.spam,
        sieve_filters: payload.sieve_filters,
        forwarding_goto: payload.forwarding_goto,
        forwarding_keep_copy: payload.forwarding_keep_copy,
        vacation: payload.vacation,
        created_at: now,
        updated_at: now,
    };
    let saved = state.repo.save_mailbox_template(template).await?;
    append_audit_log_logged(
        &state,
        &admin.username,
        "mailbox_template.create",
        &saved.name,
        String::new(),
    )
    .await;
    Ok((StatusCode::CREATED, Json(saved)))
}

pub async fn update_template(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    Json(payload): Json<UpsertTemplateRequest>,
) -> ApiResult<Json<MailboxTemplate>> {
    admin.require_super_admin()?;
    validate_template(&payload)?;
    let existing = state
        .repo
        .get_mailbox_template(id)
        .await?
        .ok_or_else(|| MailoxError::NotFound("mailbox template not found".into()))?;
    let template = MailboxTemplate {
        id,
        name: payload.name.trim().to_string(),
        description: payload.description,
        quota_bytes: payload.quota_bytes,
        spam: payload.spam,
        sieve_filters: payload.sieve_filters,
        forwarding_goto: payload.forwarding_goto,
        forwarding_keep_copy: payload.forwarding_keep_copy,
        vacation: payload.vacation,
        created_at: existing.created_at,
        updated_at: Utc::now(),
    };
    Ok(Json(state.repo.save_mailbox_template(template).await?))
}

pub async fn delete_template(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
) -> ApiResult<StatusCode> {
    admin.require_super_admin()?;
    if !state.repo.delete_mailbox_template(id).await? {
        return Err(MailoxError::NotFound("mailbox template not found".into()).into());
    }
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Debug, Deserialize)]
pub struct ApplyTemplateRequest {
    pub local_part: String,
    pub domain: String,
    pub password: String,
    #[serde(default)]
    pub display_name: String,
}

/// Create a mailbox from a template, applying its defaults.
pub async fn apply_template(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    Json(payload): Json<ApplyTemplateRequest>,
) -> ApiResult<(StatusCode, Json<Mailbox>)> {
    admin.require_write()?;
    admin.require_domain_access(&payload.domain)?;
    let template = state
        .repo
        .get_mailbox_template(id)
        .await?
        .ok_or_else(|| MailoxError::NotFound("mailbox template not found".into()))?;
    let domain = state
        .repo
        .get_domain(&payload.domain)
        .await?
        .filter(|d| d.active)
        .ok_or_else(|| {
            MailoxError::Conflict(format!("domain '{}' is not active", payload.domain))
        })?;
    let quota = if template.quota_bytes > 0 {
        template.quota_bytes
    } else {
        domain.default_mailbox_quota_bytes
    };
    let pw_hash = hash_password(&payload.password)?;
    let created = state
        .repo
        .create_mailbox(
            CreateMailbox {
                local_part: payload.local_part.clone(),
                domain: payload.domain.clone(),
                display_name: payload.display_name.clone(),
                password: String::new(),
                quota_bytes: quota,
                active: true,
            },
            pw_hash.clone(),
        )
        .await?;

    // Provision in the engines; failure rolls the DB row back (same
    // policy as plain mailbox creation).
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
                if let Err(err) = state
                    .engines
                    .dav
                    .provision_principal(&created.username, &created.display_name, Some(&pw_hash))
                    .await
                {
                    tracing::error!(
                        mailbox = %created.username,
                        %err,
                        "DAV principal provisioning failed (mailbox still created)"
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
            "template mailbox provisioning failed; rolling back"
        );
        let _ = state.repo.delete_mailbox(&created.username).await;
        return Err(MailoxError::Internal(format!(
            "mailbox provisioning failed at {step}: {err}"
        ))
        .into());
    }

    // Apply template defaults. Failures here are reported, not hidden:
    // the mailbox exists, but the admin must know a default did not land.
    let mut warnings: Vec<String> = Vec::new();
    if let Some(spam) = &template.spam {
        let settings = SpamSettings {
            scope: created.username.clone(),
            reject_threshold: spam.reject_threshold,
            quarantine_threshold: spam.quarantine_threshold,
            add_header_threshold: spam.add_header_threshold,
            greylist_enabled: spam.greylist_enabled,
            bayes_autolearn: spam.bayes_autolearn,
            updated_at: Utc::now(),
        };
        if let Err(err) = state.repo.upsert_spam_settings(settings).await {
            warnings.push(format!("spam settings: {err}"));
        }
    }
    for filter in &template.sieve_filters {
        match sieve::validate_filter(filter) {
            Ok(validated) => {
                if let Err(err) = state
                    .repo
                    .create_sieve_filter(&created.username, validated)
                    .await
                {
                    warnings.push(format!("sieve filter '{}': {err}", filter.name));
                }
            }
            Err(err) => warnings.push(format!("sieve filter '{}': {err}", filter.name)),
        }
    }
    if !template.forwarding_goto.is_empty() {
        if let Err(err) = state
            .repo
            .upsert_forwarding(
                &created.username,
                UpsertForwarding {
                    destinations: template.forwarding_goto.clone(),
                    keep_copy: template.forwarding_keep_copy,
                    active: true,
                },
            )
            .await
        {
            warnings.push(format!("forwarding: {err}"));
        }
    }
    if let Some(vacation) = &template.vacation {
        if let Err(err) = state
            .repo
            .upsert_vacation(&created.username, vacation.clone())
            .await
        {
            warnings.push(format!("vacation: {err}"));
        }
    }
    if let Err(err) = state.sync_sieve(&created.username).await {
        warnings.push(format!("sieve push: {err}"));
    }
    append_audit_log_logged(
        &state,
        &admin.username,
        "mailbox_template.apply",
        &created.username,
        format!("template={} warnings={warnings:?}", template.name),
    )
    .await;
    if !warnings.is_empty() {
        tracing::warn!(mailbox = %created.username, ?warnings, "template defaults partially applied");
    }
    Ok((StatusCode::CREATED, Json(created)))
}
