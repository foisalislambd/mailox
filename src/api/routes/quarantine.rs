//! Anti-spam quarantine review, LMTP/SMTP reinjection on release, deletion, and user digest API.
//!
//! RBAC: domain admins only see/act on items whose recipient domain is in
//! their `allowed_domains` scope (list and digest are filtered, release and
//! delete are checked per item).

use std::collections::BTreeMap;

use crate::core::{engines::MailEnvelope, models::QuarantineItem, MailoxError};
use axum::{
    extract::{Path, State},
    http::StatusCode,
    Json,
};
use serde::Serialize;
use uuid::Uuid;

use crate::api::{
    auth::{append_audit_log_logged, AuthenticatedAdmin},
    error::ApiResult,
    state::AppState,
};

#[derive(Debug, Serialize)]
pub struct DigestSendResponse {
    pub recipients_notified: usize,
    pub items_included: usize,
}

pub async fn list_quarantine(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
) -> ApiResult<Json<Vec<QuarantineItem>>> {
    let mut items = state.repo.list_quarantine().await?;
    if !admin.is_super_admin() {
        items.retain(|item| admin.can_access_address(&item.recipient));
    }
    Ok(Json(items))
}

/// Load a quarantine item and enforce the admin's recipient-domain scope.
async fn scoped_quarantine_item(
    admin: &AuthenticatedAdmin,
    state: &AppState,
    id: Uuid,
) -> ApiResult<QuarantineItem> {
    let item = state
        .repo
        .get_quarantine_item(id)
        .await?
        .ok_or_else(|| MailoxError::NotFound(format!("quarantine item '{id}' not found")))?;
    admin.require_address_access(&item.recipient)?;
    Ok(item)
}

pub async fn release_quarantine(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<QuarantineItem>> {
    admin.require_write()?;
    scoped_quarantine_item(&admin, &state, id).await?;
    let released = state
        .repo
        .mark_quarantine_released(id)
        .await?
        .ok_or_else(|| MailoxError::NotFound(format!("quarantine item '{id}' not found")))?;

    // Reinject released message into dovecrate LMTP (with SMTP fallback).
    let raw_bytes = released
        .raw_message
        .as_deref()
        .map_or_else(
            || {
                format!(
                    "From: {}\r\nTo: {}\r\nSubject: {}\r\nX-Mailox-Quarantine-Released: {}\r\n\r\n[Released from Mailox quarantine]\r\n",
                    released.sender, released.recipient, released.subject, released.id
                )
                .into_bytes()
            },
            |s| s.as_bytes().to_vec(),
        );

    let mut reinjection_note = "reinjected via LMTP".to_string();
    if let Err(lmtp_err) = state
        .engines
        .store
        .deliver_lmtp(&released.recipient, &raw_bytes)
        .await
    {
        tracing::warn!(
            quarantine_id = %released.id,
            recipient = %released.recipient,
            %lmtp_err,
            "LMTP reinjection failed; falling back to SMTP enqueue"
        );
        match state
            .engines
            .smtp
            .enqueue_message(MailEnvelope {
                sender: released.sender.clone(),
                recipients: vec![released.recipient.clone()],
                raw_rfc5322: raw_bytes,
            })
            .await
        {
            Ok(_) => {
                reinjection_note = format!("LMTP failed ({lmtp_err}); reinjected via SMTP queue");
            }
            Err(smtp_err) => {
                tracing::error!(
                    quarantine_id = %released.id,
                    recipient = %released.recipient,
                    %smtp_err,
                    "quarantine release reinjection failed on both LMTP and SMTP"
                );
                reinjection_note =
                    format!("REINJECTION FAILED: LMTP ({lmtp_err}); SMTP ({smtp_err})");
            }
        }
    }

    append_audit_log_logged(
        &state,
        &admin.username,
        "quarantine.release",
        &released.id.to_string(),
        format!("released to {}; {reinjection_note}", released.recipient),
    )
    .await;

    Ok(Json(released))
}

pub async fn send_quarantine_digest(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
) -> ApiResult<Json<DigestSendResponse>> {
    admin.require_write()?;
    let mut items = state.repo.list_quarantine().await?;
    if !admin.is_super_admin() {
        items.retain(|item| admin.can_access_address(&item.recipient));
    }
    let mut grouped: BTreeMap<String, Vec<QuarantineItem>> = BTreeMap::new();
    let mut total_items = 0usize;
    for item in items.into_iter().filter(|q| !q.released) {
        total_items += 1;
        grouped
            .entry(item.recipient.clone())
            .or_default()
            .push(item);
    }

    let mut notified = 0usize;
    for (recipient, held) in grouped {
        let lines: Vec<String> = held
            .iter()
            .map(|q| {
                format!(
                    "- [{}] From: {} | Subject: {} | Score: {:.1}",
                    q.id, q.sender, q.subject, q.spam_score
                )
            })
            .collect();
        let raw = format!(
            "From: postmaster@{}\r\nTo: {recipient}\r\nSubject: Mailox Quarantine Digest ({} held messages)\r\n\r\nHeld messages:\r\n{}\r\n",
            state.config.server.hostname,
            held.len(),
            lines.join("\r\n")
        );
        match state
            .engines
            .smtp
            .enqueue_message(MailEnvelope {
                sender: format!("postmaster@{}", state.config.server.hostname),
                recipients: vec![recipient.clone()],
                raw_rfc5322: raw.into_bytes(),
            })
            .await
        {
            Ok(_) => notified += 1,
            Err(err) => {
                tracing::error!(%recipient, %err, "quarantine digest enqueue failed");
            }
        }
    }

    Ok(Json(DigestSendResponse {
        recipients_notified: notified,
        items_included: total_items,
    }))
}

pub async fn delete_quarantine(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
) -> ApiResult<StatusCode> {
    admin.require_write()?;
    scoped_quarantine_item(&admin, &state, id).await?;
    let deleted = state.repo.delete_quarantine_item(id).await?;
    if !deleted {
        return Err(MailoxError::NotFound(format!("quarantine item '{id}' not found")).into());
    }
    Ok(StatusCode::NO_CONTENT)
}
