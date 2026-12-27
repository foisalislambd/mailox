//! IMAP sync jobs (imapsync-style migration) API.
//!
//! Jobs copy mail from a source IMAP account into a local mailbox.
//! Source/destination passwords are stored only encrypted with
//! `MAILOX_SYNC_SECRET`; without that secret they must be supplied on
//! each run and live only in memory. Runs execute in the background;
//! poll the job for status/counts, or cancel it.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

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
    imap_sync::{decrypt_secret, encrypt_secret, run_sync, ImapEndpoint},
    models::{SyncJob, SyncJobStatus},
    MailoxError,
};

#[derive(Debug, Deserialize)]
pub struct CreateSyncJobRequest {
    pub mailbox: String,
    pub source_host: String,
    #[serde(default = "default_imaps_port")]
    pub source_port: u16,
    #[serde(default = "default_true")]
    pub source_tls: bool,
    pub source_username: String,
    #[serde(default)]
    pub source_password: Option<String>,
    #[serde(default)]
    pub dest_password: Option<String>,
    #[serde(default)]
    pub exclude_folders: Vec<String>,
    #[serde(default)]
    pub dest_folder_prefix: String,
}

fn default_imaps_port() -> u16 {
    993
}
fn default_true() -> bool {
    true
}

#[derive(Debug, Deserialize, Default)]
pub struct RunSyncJobRequest {
    #[serde(default)]
    pub source_password: Option<String>,
    #[serde(default)]
    pub dest_password: Option<String>,
}

fn encrypt_if_present(
    state: &AppState,
    password: Option<&str>,
    label: &str,
) -> ApiResult<Option<String>> {
    match password.filter(|p| !p.is_empty()) {
        None => Ok(None),
        Some(password) => {
            let secret = state.config.sync.secret.as_deref().ok_or_else(|| {
                MailoxError::Validation(format!(
                    "cannot store the {label} password: MAILOX_SYNC_SECRET is not configured; \
                     supply it on each run instead"
                ))
            })?;
            Ok(Some(encrypt_secret(secret, password)?))
        }
    }
}

pub async fn list_sync_jobs(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
) -> ApiResult<Json<Vec<SyncJob>>> {
    let mut jobs = state.repo.list_sync_jobs().await?;
    if !admin.is_super_admin() {
        jobs.retain(|job| admin.can_access_address(&job.mailbox));
    }
    Ok(Json(jobs))
}

pub async fn create_sync_job(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Json(payload): Json<CreateSyncJobRequest>,
) -> ApiResult<(StatusCode, Json<SyncJob>)> {
    admin.require_write()?;
    let mailbox = payload.mailbox.trim().to_ascii_lowercase();
    admin.require_address_access(&mailbox)?;
    if state.repo.get_mailbox(&mailbox).await?.is_none() {
        return Err(MailoxError::NotFound(format!("mailbox '{mailbox}' not found")).into());
    }
    if payload.source_host.trim().is_empty() || payload.source_username.trim().is_empty() {
        return Err(
            MailoxError::Validation("source_host and source_username are required".into()).into(),
        );
    }
    let source_password_encrypted =
        encrypt_if_present(&state, payload.source_password.as_deref(), "source")?;
    let dest_password_encrypted =
        encrypt_if_present(&state, payload.dest_password.as_deref(), "destination")?;
    let now = Utc::now();
    let job = SyncJob {
        id: Uuid::new_v4(),
        mailbox: mailbox.clone(),
        source_host: payload.source_host.trim().to_string(),
        source_port: payload.source_port,
        source_tls: payload.source_tls,
        source_username: payload.source_username.trim().to_string(),
        has_stored_password: source_password_encrypted.is_some(),
        source_password_encrypted,
        has_stored_dest_password: dest_password_encrypted.is_some(),
        dest_password_encrypted,
        exclude_folders: payload.exclude_folders,
        dest_folder_prefix: payload
            .dest_folder_prefix
            .trim()
            .trim_matches('/')
            .to_string(),
        status: SyncJobStatus::Idle,
        last_run_at: None,
        last_error: None,
        folders_synced: 0,
        messages_copied: 0,
        messages_skipped: 0,
        created_at: now,
        updated_at: now,
    };
    let saved = state.repo.save_sync_job(job).await?;
    append_audit_log_logged(
        &state,
        &admin.username,
        "sync_job.create",
        &mailbox,
        format!("source={}:{}", saved.source_host, saved.source_port),
    )
    .await;
    Ok((StatusCode::CREATED, Json(saved)))
}

pub async fn delete_sync_job(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
) -> ApiResult<StatusCode> {
    admin.require_write()?;
    let job = state
        .repo
        .get_sync_job(id)
        .await?
        .ok_or_else(|| MailoxError::NotFound("sync job not found".into()))?;
    admin.require_address_access(&job.mailbox)?;
    if job.status == SyncJobStatus::Running {
        return Err(
            MailoxError::Conflict("sync job is running; cancel it before deleting".into()).into(),
        );
    }
    state.repo.delete_sync_job(id).await?;
    append_audit_log_logged(
        &state,
        &admin.username,
        "sync_job.delete",
        &job.mailbox,
        String::new(),
    )
    .await;
    Ok(StatusCode::NO_CONTENT)
}

fn resolve_password(
    state: &AppState,
    supplied: Option<String>,
    stored_encrypted: Option<&str>,
    label: &str,
) -> ApiResult<String> {
    if let Some(password) = supplied.filter(|p| !p.is_empty()) {
        return Ok(password);
    }
    if let Some(encrypted) = stored_encrypted {
        let secret = state.config.sync.secret.as_deref().ok_or_else(|| {
            MailoxError::Validation(
                "job has a stored password but MAILOX_SYNC_SECRET is not configured".into(),
            )
        })?;
        return Ok(decrypt_secret(secret, encrypted)?);
    }
    Err(MailoxError::Validation(format!(
        "{label} password required: supply it in the run request or store it on the job \
         (needs MAILOX_SYNC_SECRET)"
    ))
    .into())
}

pub async fn run_sync_job(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    Json(payload): Json<RunSyncJobRequest>,
) -> ApiResult<(StatusCode, Json<SyncJob>)> {
    admin.require_write()?;
    let mut job = state
        .repo
        .get_sync_job(id)
        .await?
        .ok_or_else(|| MailoxError::NotFound("sync job not found".into()))?;
    admin.require_address_access(&job.mailbox)?;
    if job.status == SyncJobStatus::Running {
        return Err(MailoxError::Conflict("sync job is already running".into()).into());
    }
    let source_password = resolve_password(
        &state,
        payload.source_password,
        job.source_password_encrypted.as_deref(),
        "source",
    )?;
    let dest_password = resolve_password(
        &state,
        payload.dest_password,
        job.dest_password_encrypted.as_deref(),
        "destination",
    )?;

    job.status = SyncJobStatus::Running;
    job.last_run_at = Some(Utc::now());
    job.last_error = None;
    job.updated_at = Utc::now();
    let job = state.repo.save_sync_job(job).await?;

    let cancel = Arc::new(AtomicBool::new(false));
    if let Ok(mut tokens) = state.sync_cancels.write() {
        tokens.insert(id, Arc::clone(&cancel));
    }
    append_audit_log_logged(
        &state,
        &admin.username,
        "sync_job.run",
        &job.mailbox,
        format!("source={}:{}", job.source_host, job.source_port),
    )
    .await;

    let source = ImapEndpoint {
        host: job.source_host.clone(),
        port: job.source_port,
        tls: job.source_tls,
        username: job.source_username.clone(),
        password: source_password,
    };
    // Destination is the local mail store's IMAP listener.
    let (dest_host, dest_port) = parse_host_port(&state.config.engines.dovecrate_imap_addr, 1143);
    let dest = ImapEndpoint {
        host: dest_host,
        port: dest_port,
        tls: state.config.sync.dest_tls,
        username: job.mailbox.clone(),
        password: dest_password,
    };
    let exclude = job.exclude_folders.clone();
    let prefix = job.dest_folder_prefix.clone();
    let max_bytes = state.config.sync.max_message_bytes;
    let run_state = state.clone();
    let job_id = job.id;
    tokio::spawn(async move {
        let result = run_sync(&source, &dest, &exclude, &prefix, max_bytes, &cancel).await;
        if let Ok(mut tokens) = run_state.sync_cancels.write() {
            tokens.remove(&job_id);
        }
        if let Ok(Some(mut stored)) = run_state.repo.get_sync_job(job_id).await {
            match result {
                Ok(outcome) => {
                    stored.status = SyncJobStatus::Succeeded;
                    stored.folders_synced = outcome.folders;
                    stored.messages_copied = outcome.copied;
                    stored.messages_skipped = outcome.skipped;
                    stored.last_error = None;
                }
                Err(err) => {
                    let cancelled = err.to_string().contains("cancelled");
                    stored.status = if cancelled {
                        SyncJobStatus::Cancelled
                    } else {
                        SyncJobStatus::Failed
                    };
                    stored.last_error = Some(err.to_string());
                }
            }
            stored.updated_at = Utc::now();
            let _ = run_state.repo.save_sync_job(stored).await;
        }
    });
    Ok((StatusCode::ACCEPTED, Json(job)))
}

pub async fn cancel_sync_job(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<SyncJob>> {
    admin.require_write()?;
    let job = state
        .repo
        .get_sync_job(id)
        .await?
        .ok_or_else(|| MailoxError::NotFound("sync job not found".into()))?;
    admin.require_address_access(&job.mailbox)?;
    if let Ok(tokens) = state.sync_cancels.read() {
        if let Some(cancel) = tokens.get(&id) {
            cancel.store(true, Ordering::Relaxed);
        }
    }
    Ok(Json(job))
}

fn parse_host_port(addr: &str, default_port: u16) -> (String, u16) {
    match addr.rsplit_once(':') {
        Some((host, port)) if !host.is_empty() => {
            (host.to_string(), port.parse().unwrap_or(default_port))
        }
        _ => (addr.to_string(), default_port),
    }
}
