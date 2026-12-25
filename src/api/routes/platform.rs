//! Platform operations API: operator settings, version/update check,
//! backup create/list/download/restore, API-key management completion,
//! engine-facing guard checks (fail2ban + ratelimit enforcement for the
//! SMTP/IMAP auth paths), and TLS-RPT report ingestion.

use std::collections::BTreeMap;
use std::path::PathBuf;

use axum::{
    extract::{Path, State},
    http::{header, StatusCode},
    response::IntoResponse,
    Json,
};
use chrono::Utc;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::api::{auth::AuthenticatedAdmin, error::ApiResult, state::AppState};
use crate::core::{
    backup::{
        create_backup_archive_with_options, prune_old_backups, restore_backup_archive_with_targets,
    },
    models::{ApiKey, AuditLogEntry},
    settings::{effective_settings, validate_setting, OperatorSettings},
    update::{check_for_update, UpdateStatus, CURRENT_VERSION},
    MailoxError,
};
use crate::guard::GuardDecision;
use crate::platform::{
    apply_snapshot, backup_options_from_config, build_snapshot, restore_targets_from_config,
    ApplySummary,
};

// --- Settings ---

pub async fn get_settings(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
) -> ApiResult<Json<OperatorSettings>> {
    admin.require_super_admin_role()?;
    let stored = state.repo.list_settings().await?;
    Ok(Json(effective_settings(&state.config, &stored)))
}

#[derive(Debug, Deserialize)]
pub struct UpdateSettingsRequest {
    pub settings: BTreeMap<String, String>,
}

pub async fn update_settings(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Json(payload): Json<UpdateSettingsRequest>,
) -> ApiResult<Json<OperatorSettings>> {
    admin.require_super_admin()?;
    // Validate everything before writing anything.
    let mut normalized = Vec::new();
    for (key, value) in &payload.settings {
        normalized.push((key.clone(), validate_setting(key, value)?));
    }
    for (key, value) in &normalized {
        state.repo.set_setting(key, value).await?;
    }
    let _ = state
        .repo
        .append_audit_log(AuditLogEntry {
            id: Uuid::new_v4(),
            actor: admin.username.clone(),
            action: "settings.update".into(),
            target: "settings".into(),
            details: format!(
                "keys={:?}",
                normalized
                    .iter()
                    .map(|(k, _)| k.clone())
                    .collect::<Vec<_>>()
            ),
            created_at: Utc::now(),
        })
        .await;
    let stored = state.repo.list_settings().await?;
    Ok(Json(effective_settings(&state.config, &stored)))
}

// --- Version / update ---

#[derive(Debug, Serialize)]
pub struct VersionResponse {
    pub version: String,
    pub hostname: String,
}

pub async fn get_version(
    _admin: AuthenticatedAdmin,
    State(state): State<AppState>,
) -> ApiResult<Json<VersionResponse>> {
    Ok(Json(VersionResponse {
        version: CURRENT_VERSION.to_string(),
        hostname: state.config.server.hostname.clone(),
    }))
}

pub async fn post_update_check(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
) -> ApiResult<Json<UpdateStatus>> {
    admin.require_super_admin_role()?;
    let status = check_for_update(&state.config.maintenance.update_check_url).await?;
    Ok(Json(status))
}

// --- Backups ---

#[derive(Debug, Serialize)]
pub struct BackupListItem {
    pub name: String,
    pub size_bytes: u64,
    pub modified_at: Option<String>,
    pub encrypted: bool,
}

fn backup_dir(state: &AppState) -> PathBuf {
    state.config.maintenance.backup_dir.clone()
}

fn safe_backup_name(name: &str) -> Result<String, MailoxError> {
    let name = name.trim();
    if name.is_empty()
        || name.contains('/')
        || name.contains('\\')
        || name.contains("..")
        || !name.starts_with("mailox-backup-")
        || !name.contains(".tar.gz")
    {
        return Err(MailoxError::Validation(format!(
            "invalid backup name '{name}'"
        )));
    }
    Ok(name.to_string())
}

pub async fn list_backups(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
) -> ApiResult<Json<Vec<BackupListItem>>> {
    admin.require_super_admin_role()?;
    let dir = backup_dir(&state);
    let mut items = Vec::new();
    if dir.is_dir() {
        let entries = std::fs::read_dir(&dir)
            .map_err(|e| MailoxError::Internal(format!("list backups: {e}")))?;
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if safe_backup_name(&name).is_err() {
                continue;
            }
            let meta = entry.metadata().ok();
            let encrypted = std::fs::read(entry.path()).is_ok_and(|b| b.starts_with(b"MLXBKP1\0"));
            items.push(BackupListItem {
                name,
                size_bytes: meta.as_ref().map_or(0, std::fs::Metadata::len),
                modified_at: meta
                    .and_then(|m| m.modified().ok())
                    .map(|t| chrono::DateTime::<Utc>::from(t).to_rfc3339()),
                encrypted,
            });
        }
    }
    items.sort_by(|a, b| b.name.cmp(&a.name));
    Ok(Json(items))
}

#[derive(Debug, Serialize)]
pub struct CreateBackupResponse {
    pub name: String,
    pub file_count: usize,
    pub total_bytes: u64,
    pub encrypted: bool,
    pub included_trees: Vec<String>,
    pub pruned_old: usize,
}

pub async fn create_backup(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
) -> ApiResult<(StatusCode, Json<CreateBackupResponse>)> {
    admin.require_super_admin()?;
    let snapshot = build_snapshot(state.repo.as_ref(), &state.config.server.hostname).await?;
    let name = format!(
        "mailox-backup-{}.tar.gz",
        Utc::now().format("%Y%m%d-%H%M%S")
    );
    let path = backup_dir(&state).join(&name);
    let options = backup_options_from_config(&state.config);
    let report = tokio::task::spawn_blocking(move || {
        create_backup_archive_with_options(&path, &snapshot, &options)
    })
    .await
    .map_err(|e| MailoxError::Internal(format!("backup task: {e}")))??;
    let stored = state.repo.list_settings().await.unwrap_or_default();
    let retention = effective_settings(&state.config, &stored).backup_retention_count;
    let pruned_old = prune_old_backups(&backup_dir(&state), retention).unwrap_or(0);
    state
        .metrics
        .record_backup_status(true, Utc::now().timestamp().max(0) as u64);
    let _ = state
        .repo
        .append_audit_log(AuditLogEntry {
            id: Uuid::new_v4(),
            actor: admin.username.clone(),
            action: "backup.create".into(),
            target: name.clone(),
            details: format!("{} files, {} bytes", report.file_count, report.total_bytes),
            created_at: Utc::now(),
        })
        .await;
    Ok((
        StatusCode::CREATED,
        Json(CreateBackupResponse {
            name,
            file_count: report.file_count,
            total_bytes: report.total_bytes,
            encrypted: report.encrypted,
            included_trees: report.manifest.included_trees,
            pruned_old,
        }),
    ))
}

pub async fn download_backup(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Path(name): Path<String>,
) -> ApiResult<impl IntoResponse> {
    admin.require_super_admin_role()?;
    let name = safe_backup_name(&name)?;
    let path = backup_dir(&state).join(&name);
    let bytes = std::fs::read(&path)
        .map_err(|_| MailoxError::NotFound(format!("backup '{name}' not found")))?;
    Ok((
        StatusCode::OK,
        [
            (header::CONTENT_TYPE, "application/gzip".to_string()),
            (
                header::CONTENT_DISPOSITION,
                format!("attachment; filename=\"{name}\""),
            ),
        ],
        bytes,
    ))
}

#[derive(Debug, Deserialize)]
pub struct RestoreBackupRequest {
    pub name: String,
    #[serde(default)]
    pub passphrase: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct RestoreBackupResponse {
    pub applied: ApplySummary,
    pub certs_restored: usize,
    pub mail_files_restored: usize,
    pub dav_files_restored: usize,
    pub config_files_restored: usize,
}

pub async fn restore_backup(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Json(payload): Json<RestoreBackupRequest>,
) -> ApiResult<Json<RestoreBackupResponse>> {
    admin.require_super_admin()?;
    let name = safe_backup_name(&payload.name)?;
    let path = backup_dir(&state).join(&name);
    if !path.is_file() {
        return Err(MailoxError::NotFound(format!("backup '{name}' not found")).into());
    }
    let targets = restore_targets_from_config(&state.config, payload.passphrase);
    let (snapshot, files) =
        tokio::task::spawn_blocking(move || restore_backup_archive_with_targets(&path, &targets))
            .await
            .map_err(|e| MailoxError::Internal(format!("restore task: {e}")))??;
    let applied = apply_snapshot(state.repo.as_ref(), snapshot).await;
    // Restored vacation/forwarding/app-passwords must reach dovecrate.
    let sieve = state.sync_sieve_all().await;
    let app_pw = state.sync_app_passwords_all().await;
    tracing::info!(sieve, app_pw, "restore dovecrate reconcile");
    let _ = state
        .repo
        .append_audit_log(AuditLogEntry {
            id: Uuid::new_v4(),
            actor: admin.username.clone(),
            action: "backup.restore".into(),
            target: name,
            details: format!("applied={applied:?}"),
            created_at: Utc::now(),
        })
        .await;
    Ok(Json(RestoreBackupResponse {
        applied,
        certs_restored: files.certs,
        mail_files_restored: files.mail_files,
        dav_files_restored: files.dav_files,
        config_files_restored: files.config_files,
    }))
}

// --- API keys (list / revoke / delete; creation lives in rbac) ---

pub async fn list_api_keys(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
) -> ApiResult<Json<Vec<ApiKey>>> {
    admin.require_super_admin_role()?;
    Ok(Json(state.repo.list_api_keys().await?))
}

pub async fn delete_api_key(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
) -> ApiResult<StatusCode> {
    admin.require_super_admin()?;
    if !state.repo.delete_api_key(id).await? {
        return Err(MailoxError::NotFound(format!("api key '{id}' not found")).into());
    }
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Debug, Deserialize)]
pub struct SetApiKeyActiveRequest {
    pub active: bool,
}

pub async fn set_api_key_active(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    Json(payload): Json<SetApiKeyActiveRequest>,
) -> ApiResult<StatusCode> {
    admin.require_super_admin()?;
    if !state.repo.set_api_key_active(id, payload.active).await? {
        return Err(MailoxError::NotFound(format!("api key '{id}' not found")).into());
    }
    Ok(StatusCode::NO_CONTENT)
}

// --- Engine-facing guard enforcement ---
//
// mxwire (SMTP AUTH), dovecrate (IMAP/POP3/Sieve login) and davbay call
// these before/after credential checks so a ban actually blocks the mail
// auth paths, not only the panel. Authenticated with an admin API key
// (bootstrap or issued); see docs/ENGINE-CONTRACT-ARC-SRS-GUARD.md.

#[derive(Debug, Deserialize)]
pub struct GuardCheckRequest {
    pub ip: String,
    #[serde(default)]
    pub service: String,
}

#[derive(Debug, Serialize)]
pub struct GuardCheckResponse {
    pub allowed: bool,
    pub decision: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub banned_until: Option<String>,
}

fn parse_ip(raw: &str) -> Result<std::net::IpAddr, MailoxError> {
    raw.trim()
        .parse()
        .map_err(|_| MailoxError::Validation(format!("invalid IP address '{raw}'")))
}

fn decision_response(decision: &GuardDecision) -> GuardCheckResponse {
    match decision {
        GuardDecision::Allowed => GuardCheckResponse {
            allowed: true,
            decision: "allowed".into(),
            banned_until: None,
        },
        GuardDecision::Whitelisted => GuardCheckResponse {
            allowed: true,
            decision: "whitelisted".into(),
            banned_until: None,
        },
        GuardDecision::Banned { entry } => GuardCheckResponse {
            allowed: false,
            decision: "banned".into(),
            banned_until: Some(entry.expires_at.to_rfc3339()),
        },
    }
}

pub async fn guard_check(
    _admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Json(payload): Json<GuardCheckRequest>,
) -> ApiResult<Json<GuardCheckResponse>> {
    let ip = parse_ip(&payload.ip)?;
    let decision = state.guard.check_ip(ip).await?;
    Ok(Json(decision_response(&decision)))
}

#[derive(Debug, Deserialize)]
pub struct GuardReportFailureRequest {
    pub ip: String,
    #[serde(default = "default_service")]
    pub service: String,
    #[serde(default)]
    pub reason: String,
}

fn default_service() -> String {
    "smtp".into()
}

pub async fn guard_report_failure(
    _admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Json(payload): Json<GuardReportFailureRequest>,
) -> ApiResult<Json<GuardCheckResponse>> {
    let ip = parse_ip(&payload.ip)?;
    // A banned IP is also checked first so engines get one call that both
    // reports and enforces.
    if let GuardDecision::Banned { .. } = state.guard.check_ip(ip).await? {
        let decision = state.guard.check_ip(ip).await?;
        return Ok(Json(decision_response(&decision)));
    }
    let reason = if payload.reason.trim().is_empty() {
        "authentication failure".to_string()
    } else {
        payload.reason.clone()
    };
    let decision = state
        .guard
        .record_failure(ip, &payload.service, &reason)
        .await?;
    Ok(Json(decision_response(&decision)))
}

#[derive(Debug, Deserialize)]
pub struct GuardRatelimitRequest {
    /// Ratelimit rule object: mailbox address, domain, or IP as configured
    /// in the panel's ratelimits.
    pub object: String,
}

#[derive(Debug, Serialize)]
pub struct GuardRatelimitResponse {
    pub allowed: bool,
    pub object: String,
    pub current: u64,
    pub limit: u64,
    pub window_secs: u64,
    pub rule_found: bool,
}

/// Enforce a configured outbound ratelimit rule (sliding window in Valkey).
/// Objects without a rule are allowed with `rule_found: false`.
pub async fn guard_ratelimit(
    _admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Json(payload): Json<GuardRatelimitRequest>,
) -> ApiResult<Json<GuardRatelimitResponse>> {
    let object = payload.object.trim().to_ascii_lowercase();
    let rules = state.repo.list_ratelimits().await?;
    let rule = rules
        .iter()
        .find(|r| r.object.eq_ignore_ascii_case(&object))
        .or_else(|| {
            // Fall back to the domain rule for mailbox objects.
            object.rsplit_once('@').and_then(|(_, domain)| {
                rules.iter().find(|r| r.object.eq_ignore_ascii_case(domain))
            })
        });
    let Some(rule) = rule else {
        return Ok(Json(GuardRatelimitResponse {
            allowed: true,
            object,
            current: 0,
            limit: 0,
            window_secs: 0,
            rule_found: false,
        }));
    };
    let window_secs = u64::try_from(rule.timeframe_secs.max(1)).unwrap_or(3600);
    let limit = u64::try_from(rule.max_messages.max(0)).unwrap_or(0);
    let status = state
        .guard
        .check_rate_limit(&format!("ratelimit:{}", rule.object), limit, window_secs)
        .await?;
    Ok(Json(GuardRatelimitResponse {
        allowed: status.allowed,
        object,
        current: status.current,
        limit: status.limit,
        window_secs: status.window_secs,
        rule_found: true,
    }))
}

// --- TLS-RPT report ingestion (RFC 8460) ---
//
// TLS-RPT itself is a DNS TXT record (`_smtp._tls`, generated on the DNS
// page); reports arrive by mail to the rua mailbox or via HTTPS POST to an
// rua=https:// URI. This endpoint accepts the JSON report, validates its
// shape, and records a summary in the audit log for the panel.

#[derive(Debug, Deserialize)]
pub struct TlsRptReport {
    #[serde(rename = "organization-name", default)]
    pub organization_name: String,
    #[serde(rename = "date-range", default)]
    pub date_range: Option<serde_json::Value>,
    #[serde(default)]
    pub policies: Vec<serde_json::Value>,
}

#[derive(Debug, Serialize)]
pub struct TlsRptResponse {
    pub accepted: bool,
    pub policy_count: usize,
    pub failure_count: usize,
}

pub async fn tls_rpt_report(
    State(state): State<AppState>,
    Json(report): Json<TlsRptReport>,
) -> ApiResult<(StatusCode, Json<TlsRptResponse>)> {
    if report.policies.is_empty() {
        return Err(MailoxError::Validation("TLS-RPT report has no policies".into()).into());
    }
    let failure_count: usize = report
        .policies
        .iter()
        .map(|p| {
            p.get("failure-details")
                .and_then(|v| v.as_array())
                .map_or(0, Vec::len)
        })
        .sum();
    let _ = state
        .repo
        .append_audit_log(AuditLogEntry {
            id: Uuid::new_v4(),
            actor: "tls-rpt".into(),
            action: "tls_rpt.report".into(),
            target: report.organization_name.clone(),
            details: format!(
                "policies={} failures={}",
                report.policies.len(),
                failure_count
            ),
            created_at: Utc::now(),
        })
        .await;
    Ok((
        StatusCode::ACCEPTED,
        Json(TlsRptResponse {
            accepted: true,
            policy_count: report.policies.len(),
            failure_count,
        }),
    ))
}
