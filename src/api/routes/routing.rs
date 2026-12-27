//! Routing & policy APIs: Transports, Relayhosts, Forwarding Hosts, TLS Policy Maps,
//! BCC & Recipient Rewriting Maps, Spam Policies, Outbound Ratelimits, and MTA-STS Policies.

use crate::core::{
    models::{
        BccMap, BccType, ForwardingHost, MtaStsMode, MtaStsPolicy, RateLimitRule, RecipientMap,
        RelayHost, SpamPolicy, SpamPolicyKind, TlsPolicy, TlsPolicyMode, TransportMap,
    },
    rewriting::{evaluate_rewrites, RewriteEvaluation},
    MailoxError,
};
use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    Json,
};
use chrono::Utc;
use serde::Deserialize;
use uuid::Uuid;

use crate::api::{auth::AuthenticatedAdmin, error::ApiResult, state::AppState};

fn default_true() -> bool {
    true
}

#[derive(Debug, Deserialize)]
pub struct CreateTransportRequest {
    pub destination: String,
    pub nexthop: String,
    pub username: Option<String>,
    pub password: Option<String>,
    #[serde(default = "default_true")]
    pub active: bool,
}

#[derive(Debug, Deserialize)]
pub struct CreateRelayHostRequest {
    pub hostname: String,
    #[serde(default = "default_relay_port")]
    pub port: u16,
    pub username: Option<String>,
    pub password: Option<String>,
    pub sender_domain: Option<String>,
    #[serde(default = "default_true")]
    pub active: bool,
}

fn default_relay_port() -> u16 {
    587
}

#[derive(Debug, Deserialize)]
pub struct CreateForwardingHostRequest {
    pub host: String,
    #[serde(default)]
    pub keep_spam_filter: bool,
    #[serde(default)]
    pub description: String,
    #[serde(default = "default_true")]
    pub active: bool,
}

#[derive(Debug, Deserialize)]
pub struct CreateTlsPolicyRequest {
    pub destination: String,
    pub policy: TlsPolicyMode,
    #[serde(default)]
    pub params: String,
    #[serde(default = "default_true")]
    pub active: bool,
}

#[derive(Debug, Deserialize)]
pub struct CreateBccMapRequest {
    pub local_dest: String,
    pub bcc_dest: String,
    pub domain: String,
    pub bcc_type: BccType,
    #[serde(default = "default_true")]
    pub active: bool,
}

#[derive(Debug, Deserialize)]
pub struct CreateRecipientMapRequest {
    pub source_pattern: String,
    pub target_address: String,
    #[serde(default = "default_true")]
    pub active: bool,
}

#[derive(Debug, Deserialize)]
pub struct EvaluateRewriteRequest {
    pub sender: String,
    pub recipients: Vec<String>,
}

#[derive(Debug, Deserialize)]
pub struct SpamPolicyQuery {
    pub scope: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct CreateSpamPolicyRequest {
    pub scope: String,
    pub kind: SpamPolicyKind,
    pub value: String,
    #[serde(default = "default_true")]
    pub active: bool,
}

#[derive(Debug, Deserialize)]
pub struct UpsertRateLimitRequest {
    pub object: String,
    pub max_messages: i32,
    pub timeframe_secs: i32,
}

#[derive(Debug, Deserialize)]
pub struct UpsertMtaStsRequest {
    pub domain: String,
    pub mode: MtaStsMode,
    pub mx_hosts: Vec<String>,
    #[serde(default = "default_mta_sts_age")]
    pub max_age: u64,
}

fn default_mta_sts_age() -> u64 {
    86_400
}

// --- Transports ---
pub async fn list_transports(
    _admin: AuthenticatedAdmin,
    State(state): State<AppState>,
) -> ApiResult<Json<Vec<TransportMap>>> {
    Ok(Json(state.repo.list_transports().await?))
}

pub async fn create_transport(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Json(p): Json<CreateTransportRequest>,
) -> ApiResult<(StatusCode, Json<TransportMap>)> {
    admin.require_super_admin()?;
    let saved = state
        .repo
        .save_transport(TransportMap {
            id: Uuid::new_v4(),
            destination: p.destination.trim().to_ascii_lowercase(),
            nexthop: p.nexthop.trim().to_string(),
            username: p.username,
            password: p.password,
            active: p.active,
            created_at: Utc::now(),
        })
        .await?;
    state.export_spam_routing_contract().await;
    Ok((StatusCode::CREATED, Json(saved)))
}

pub async fn delete_transport(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
) -> ApiResult<StatusCode> {
    admin.require_super_admin()?;
    if !state.repo.delete_transport(id).await? {
        return Err(MailoxError::NotFound("transport not found".into()).into());
    }
    state.export_spam_routing_contract().await;
    Ok(StatusCode::NO_CONTENT)
}

// --- Relayhosts ---
pub async fn list_relayhosts(
    _admin: AuthenticatedAdmin,
    State(state): State<AppState>,
) -> ApiResult<Json<Vec<RelayHost>>> {
    Ok(Json(state.repo.list_relayhosts().await?))
}

pub async fn create_relayhost(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Json(p): Json<CreateRelayHostRequest>,
) -> ApiResult<(StatusCode, Json<RelayHost>)> {
    admin.require_super_admin()?;
    let saved = state
        .repo
        .save_relayhost(RelayHost {
            id: Uuid::new_v4(),
            hostname: p.hostname.trim().to_ascii_lowercase(),
            port: p.port,
            username: p.username,
            password: p.password,
            sender_domain: p.sender_domain,
            active: p.active,
            created_at: Utc::now(),
        })
        .await?;
    state.export_spam_routing_contract().await;
    Ok((StatusCode::CREATED, Json(saved)))
}

pub async fn delete_relayhost(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
) -> ApiResult<StatusCode> {
    admin.require_super_admin()?;
    if !state.repo.delete_relayhost(id).await? {
        return Err(MailoxError::NotFound("relayhost not found".into()).into());
    }
    state.export_spam_routing_contract().await;
    Ok(StatusCode::NO_CONTENT)
}

// --- Forwarding hosts ---
pub async fn list_fwdhosts(
    _admin: AuthenticatedAdmin,
    State(state): State<AppState>,
) -> ApiResult<Json<Vec<ForwardingHost>>> {
    Ok(Json(state.repo.list_forwarding_hosts().await?))
}

pub async fn create_fwdhost(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Json(p): Json<CreateForwardingHostRequest>,
) -> ApiResult<(StatusCode, Json<ForwardingHost>)> {
    admin.require_super_admin()?;
    let saved = state
        .repo
        .save_forwarding_host(ForwardingHost {
            id: Uuid::new_v4(),
            host: p.host.trim().to_string(),
            keep_spam_filter: p.keep_spam_filter,
            description: p.description,
            active: p.active,
            created_at: Utc::now(),
        })
        .await?;
    state.export_spam_routing_contract().await;
    Ok((StatusCode::CREATED, Json(saved)))
}

pub async fn delete_fwdhost(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
) -> ApiResult<StatusCode> {
    admin.require_super_admin()?;
    if !state.repo.delete_forwarding_host(id).await? {
        return Err(MailoxError::NotFound("forwarding host not found".into()).into());
    }
    state.export_spam_routing_contract().await;
    Ok(StatusCode::NO_CONTENT)
}

// --- TLS policies ---
pub async fn list_tls_policies(
    _admin: AuthenticatedAdmin,
    State(state): State<AppState>,
) -> ApiResult<Json<Vec<TlsPolicy>>> {
    Ok(Json(state.repo.list_tls_policies().await?))
}

pub async fn create_tls_policy(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Json(p): Json<CreateTlsPolicyRequest>,
) -> ApiResult<(StatusCode, Json<TlsPolicy>)> {
    admin.require_super_admin()?;
    let saved = state
        .repo
        .save_tls_policy(TlsPolicy {
            id: Uuid::new_v4(),
            destination: p.destination.trim().to_ascii_lowercase(),
            policy: p.policy,
            params: p.params,
            active: p.active,
            created_at: Utc::now(),
        })
        .await?;
    state.export_spam_routing_contract().await;
    Ok((StatusCode::CREATED, Json(saved)))
}

pub async fn delete_tls_policy(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
) -> ApiResult<StatusCode> {
    admin.require_super_admin()?;
    if !state.repo.delete_tls_policy(id).await? {
        return Err(MailoxError::NotFound("TLS policy not found".into()).into());
    }
    state.export_spam_routing_contract().await;
    Ok(StatusCode::NO_CONTENT)
}

// --- BCC & Recipient rewriting ---
pub async fn list_bcc_maps(
    _admin: AuthenticatedAdmin,
    State(state): State<AppState>,
) -> ApiResult<Json<Vec<BccMap>>> {
    Ok(Json(state.repo.list_bcc_maps().await?))
}

pub async fn create_bcc_map(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Json(p): Json<CreateBccMapRequest>,
) -> ApiResult<(StatusCode, Json<BccMap>)> {
    admin.require_write()?;
    admin.require_domain_access(&p.domain)?;
    let saved = state
        .repo
        .save_bcc_map(BccMap {
            id: Uuid::new_v4(),
            local_dest: p.local_dest.trim().to_ascii_lowercase(),
            bcc_dest: p.bcc_dest.trim().to_ascii_lowercase(),
            domain: p.domain.trim().to_ascii_lowercase(),
            bcc_type: p.bcc_type,
            active: p.active,
            created_at: Utc::now(),
        })
        .await?;
    state.export_spam_routing_contract().await;
    Ok((StatusCode::CREATED, Json(saved)))
}

pub async fn delete_bcc_map(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
) -> ApiResult<StatusCode> {
    admin.require_write()?;
    if !state.repo.delete_bcc_map(id).await? {
        return Err(MailoxError::NotFound("BCC map not found".into()).into());
    }
    state.export_spam_routing_contract().await;
    Ok(StatusCode::NO_CONTENT)
}

pub async fn list_recipient_maps(
    _admin: AuthenticatedAdmin,
    State(state): State<AppState>,
) -> ApiResult<Json<Vec<RecipientMap>>> {
    Ok(Json(state.repo.list_recipient_maps().await?))
}

pub async fn create_recipient_map(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Json(p): Json<CreateRecipientMapRequest>,
) -> ApiResult<(StatusCode, Json<RecipientMap>)> {
    admin.require_super_admin()?;
    let saved = state
        .repo
        .save_recipient_map(RecipientMap {
            id: Uuid::new_v4(),
            source_pattern: p.source_pattern.trim().to_ascii_lowercase(),
            target_address: p.target_address.trim().to_ascii_lowercase(),
            active: p.active,
            created_at: Utc::now(),
        })
        .await?;
    state.export_spam_routing_contract().await;
    Ok((StatusCode::CREATED, Json(saved)))
}

pub async fn delete_recipient_map(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
) -> ApiResult<StatusCode> {
    admin.require_super_admin()?;
    if !state.repo.delete_recipient_map(id).await? {
        return Err(MailoxError::NotFound("recipient map not found".into()).into());
    }
    state.export_spam_routing_contract().await;
    Ok(StatusCode::NO_CONTENT)
}

pub async fn evaluate_rewriting(
    _admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Json(p): Json<EvaluateRewriteRequest>,
) -> ApiResult<Json<RewriteEvaluation>> {
    let bcc = state.repo.list_bcc_maps().await?;
    let rcpt = state.repo.list_recipient_maps().await?;
    Ok(Json(evaluate_rewrites(
        &p.sender,
        &p.recipients,
        &bcc,
        &rcpt,
    )))
}

// --- Spam policies & Ratelimits ---
pub async fn list_spam_policies(
    _admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Query(q): Query<SpamPolicyQuery>,
) -> ApiResult<Json<Vec<SpamPolicy>>> {
    Ok(Json(
        state.repo.list_spam_policies(q.scope.as_deref()).await?,
    ))
}

pub async fn create_spam_policy(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Json(p): Json<CreateSpamPolicyRequest>,
) -> ApiResult<(StatusCode, Json<SpamPolicy>)> {
    admin.require_write()?;
    let saved = state
        .repo
        .save_spam_policy(SpamPolicy {
            id: Uuid::new_v4(),
            scope: p.scope.trim().to_ascii_lowercase(),
            kind: p.kind,
            value: p.value.trim().to_ascii_lowercase(),
            active: p.active,
            created_at: Utc::now(),
        })
        .await?;
    state.export_spam_routing_contract().await;
    Ok((StatusCode::CREATED, Json(saved)))
}

pub async fn delete_spam_policy(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
) -> ApiResult<StatusCode> {
    admin.require_write()?;
    if !state.repo.delete_spam_policy(id).await? {
        return Err(MailoxError::NotFound("spam policy not found".into()).into());
    }
    state.export_spam_routing_contract().await;
    Ok(StatusCode::NO_CONTENT)
}

pub async fn list_ratelimits(
    _admin: AuthenticatedAdmin,
    State(state): State<AppState>,
) -> ApiResult<Json<Vec<RateLimitRule>>> {
    Ok(Json(state.repo.list_ratelimits().await?))
}

pub async fn upsert_ratelimit(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Json(p): Json<UpsertRateLimitRequest>,
) -> ApiResult<(StatusCode, Json<RateLimitRule>)> {
    admin.require_write()?;
    if p.max_messages <= 0 || p.timeframe_secs <= 0 {
        return Err(
            MailoxError::Validation("max_messages and timeframe_secs must be > 0".into()).into(),
        );
    }
    let saved = state
        .repo
        .upsert_ratelimit(RateLimitRule {
            id: Uuid::new_v4(),
            object: p.object.trim().to_ascii_lowercase(),
            max_messages: p.max_messages,
            timeframe_secs: p.timeframe_secs,
            created_at: Utc::now(),
        })
        .await?;
    state.export_spam_routing_contract().await;
    Ok((StatusCode::CREATED, Json(saved)))
}

pub async fn delete_ratelimit(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Path(object): Path<String>,
) -> ApiResult<StatusCode> {
    admin.require_write()?;
    if !state.repo.delete_ratelimit(&object).await? {
        return Err(MailoxError::NotFound("ratelimit rule not found".into()).into());
    }
    state.export_spam_routing_contract().await;
    Ok(StatusCode::NO_CONTENT)
}

// --- MTA-STS policies ---
pub async fn list_mta_sts(
    _admin: AuthenticatedAdmin,
    State(state): State<AppState>,
) -> ApiResult<Json<Vec<MtaStsPolicy>>> {
    Ok(Json(state.repo.list_mta_sts_policies().await?))
}

pub async fn upsert_mta_sts(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Json(p): Json<UpsertMtaStsRequest>,
) -> ApiResult<(StatusCode, Json<MtaStsPolicy>)> {
    admin.require_write()?;
    admin.require_domain_access(&p.domain)?;
    let saved = state
        .repo
        .upsert_mta_sts_policy(MtaStsPolicy {
            domain: p.domain,
            mode: p.mode,
            mx_hosts: p.mx_hosts,
            max_age: p.max_age,
            updated_at: Utc::now(),
        })
        .await?;
    state.export_spam_routing_contract().await;
    Ok((StatusCode::CREATED, Json(saved)))
}
