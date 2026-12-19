use crate::core::{
    models::{AdminRole, AuditLogEntry, CreateDomain, Domain},
    MailoxError,
};
use axum::{
    extract::{Path, State},
    http::StatusCode,
    Json,
};
use chrono::Utc;
use uuid::Uuid;

use crate::api::{auth::AuthenticatedAdmin, error::ApiResult, state::AppState};

pub async fn list_domains(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
) -> ApiResult<Json<Vec<Domain>>> {
    let mut domains = state.repo.list_domains().await?;
    if admin.role == AdminRole::DomainAdmin {
        domains.retain(|d| {
            admin
                .allowed_domains
                .iter()
                .any(|allowed| allowed.eq_ignore_ascii_case(&d.domain))
        });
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

pub async fn create_domain(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Json(payload): Json<CreateDomain>,
) -> ApiResult<(StatusCode, Json<Domain>)> {
    admin.require_super_admin()?;
    let created = state.repo.create_domain(payload).await?;
    let all_domains: Vec<String> = state
        .repo
        .list_domains()
        .await?
        .into_iter()
        .map(|d| d.domain)
        .collect();
    let _ = state.engines.smtp.reload_domains(&all_domains).await;
    let _ = state
        .repo
        .append_audit_log(AuditLogEntry {
            id: Uuid::new_v4(),
            actor: admin.username,
            action: "domain.create".into(),
            target: created.domain.clone(),
            details: "created hosted domain".into(),
            created_at: Utc::now(),
        })
        .await;
    Ok((StatusCode::CREATED, Json(created)))
}

pub async fn delete_domain(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Path(domain): Path<String>,
) -> ApiResult<StatusCode> {
    admin.require_write()?;
    admin.require_domain_access(&domain)?;
    let deleted = state.repo.delete_domain(&domain).await?;
    if !deleted {
        return Err(MailoxError::NotFound(format!("domain '{domain}' not found")).into());
    }
    let _ = state
        .repo
        .append_audit_log(AuditLogEntry {
            id: Uuid::new_v4(),
            actor: admin.username,
            action: "domain.delete".into(),
            target: domain,
            details: "deleted hosted domain".into(),
            created_at: Utc::now(),
        })
        .await;
    Ok(StatusCode::NO_CONTENT)
}
