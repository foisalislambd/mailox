//! Anti-spam quarantine review, LMTP/SMTP reinjection on release, deletion, and user digest API.

use std::collections::BTreeMap;

use crate::core::{
    engines::MailEnvelope,
    models::{AuditLogEntry, QuarantineItem},
    MailoxError,
};
use axum::{
    extract::{Path, State},
    http::StatusCode,
    Json,
};
use chrono::Utc;
use serde::Serialize;
use uuid::Uuid;

use crate::api::{auth::AuthenticatedAdmin, error::ApiResult, state::AppState};

#[derive(Debug, Serialize)]
pub struct DigestSendResponse {
    pub recipients_notified: usize,
    pub items_included: usize,
}

pub async fn list_quarantine(
    _admin: AuthenticatedAdmin,
    State(state): State<AppState>,
) -> ApiResult<Json<Vec<QuarantineItem>>> {
    let items = state.repo.list_quarantine().await?;
    Ok(Json(items))
}

pub async fn release_quarantine(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<QuarantineItem>> {
    admin.require_write()?;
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

    if state
        .engines
        .store
        .deliver_lmtp(&released.recipient, &raw_bytes)
        .await
        .is_err()
    {
        let _ = state
            .engines
            .smtp
            .enqueue_message(MailEnvelope {
                sender: released.sender.clone(),
                recipients: vec![released.recipient.clone()],
                raw_rfc5322: raw_bytes,
            })
            .await;
    }

    let _ = state
        .repo
        .append_audit_log(AuditLogEntry {
            id: Uuid::new_v4(),
            actor: admin.username,
            action: "quarantine.release".into(),
            target: released.id.to_string(),
            details: format!("reinjected to {}", released.recipient),
            created_at: Utc::now(),
        })
        .await;

    Ok(Json(released))
}

pub async fn send_quarantine_digest(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
) -> ApiResult<Json<DigestSendResponse>> {
    admin.require_write()?;
    let items = state.repo.list_quarantine().await?;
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
        state
            .engines
            .smtp
            .enqueue_message(MailEnvelope {
                sender: format!("postmaster@{}", state.config.server.hostname),
                recipients: vec![recipient],
                raw_rfc5322: raw.into_bytes(),
            })
            .await?;
        notified += 1;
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
    let deleted = state.repo.delete_quarantine_item(id).await?;
    if !deleted {
        return Err(MailoxError::NotFound(format!("quarantine item '{id}' not found")).into());
    }
    Ok(StatusCode::NO_CONTENT)
}
