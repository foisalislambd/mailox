//! `POST /api/v1/admin/test-mail` — queue one plain test message through
//! the same SMTP engine path as the quarantine digest
//! (`engines.smtp.enqueue_message`), so an admin can verify outbound mail
//! after setup without opening a mailbox.
//!
//! RBAC: write-capable admins only; domain admins are scoped to their
//! domains for both recipient and optional sender mailbox. Blocked while
//! impersonating a mailbox, like other admin/credential operations.

use axum::{extract::State, http::HeaderMap, Json};
use chrono::Utc;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::api::{
    auth::{append_audit_log_logged, reject_if_impersonated, AuthenticatedAdmin},
    error::ApiResult,
    state::AppState,
};
use crate::core::{engines::MailEnvelope, MailoxError};

#[derive(Debug, Deserialize)]
pub struct TestMailRequest {
    pub to: String,
    /// Optional sender mailbox; defaults to `postmaster@<hostname>`.
    #[serde(default)]
    pub from: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct TestMailResponse {
    pub queued: bool,
    pub queue_id: String,
    pub from: String,
    pub to: String,
    /// False when engines run in local (in-memory queue) mode: the
    /// message is queued locally only and will not leave the server.
    pub live_engines: bool,
}

fn valid_address(value: &str) -> bool {
    let value = value.trim();
    if value.is_empty()
        || value.len() > 254
        || value.chars().any(|c| c.is_whitespace() || c.is_control())
    {
        return false;
    }
    let Some((local, domain)) = value.rsplit_once('@') else {
        return false;
    };
    !local.is_empty()
        && !domain.is_empty()
        && domain.contains('.')
        && !domain.starts_with('.')
        && !domain.ends_with('.')
}

pub async fn send_test_mail(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<TestMailRequest>,
) -> ApiResult<Json<TestMailResponse>> {
    reject_if_impersonated(&state, &headers, "sending test mail").await?;
    admin.require_write()?;

    let to = payload.to.trim().to_ascii_lowercase();
    if !valid_address(&to) {
        return Err(MailoxError::Validation(format!("'{to}' is not a valid email address")).into());
    }
    admin.require_address_access(&to)?;

    let from = match payload
        .from
        .as_deref()
        .map(str::trim)
        .filter(|f| !f.is_empty())
    {
        Some(raw) => {
            let from = raw.to_ascii_lowercase();
            if !valid_address(&from) {
                return Err(MailoxError::Validation(format!(
                    "'{from}' is not a valid email address"
                ))
                .into());
            }
            admin.require_address_access(&from)?;
            let mailbox = state.repo.get_mailbox(&from).await?.ok_or_else(|| {
                MailoxError::NotFound(format!("sender mailbox '{from}' not found"))
            })?;
            if !mailbox.active {
                return Err(MailoxError::Validation(format!(
                    "sender mailbox '{from}' is inactive"
                ))
                .into());
            }
            from
        }
        None => format!("postmaster@{}", state.config.server.hostname),
    };

    let now = Utc::now();
    let raw = format!(
        "From: {from}\r\n\
         To: {to}\r\n\
         Subject: Mailox test mail\r\n\
         Date: {}\r\n\
         Message-ID: <{}@{}>\r\n\
         X-Mailox-Test-Mail: 1\r\n\
         Content-Type: text/plain; charset=utf-8\r\n\
         \r\n\
         This is a test message from your Mailox server ({}).\r\n\
         If you received it, outbound mail queueing works.\r\n\
         Sent by admin {} at {}.\r\n",
        now.format("%a, %d %b %Y %H:%M:%S +0000"),
        Uuid::new_v4().simple(),
        state.config.server.hostname,
        state.config.server.hostname,
        admin.username,
        now.to_rfc3339(),
    );
    let queue_id = state
        .engines
        .smtp
        .enqueue_message(MailEnvelope {
            sender: from.clone(),
            recipients: vec![to.clone()],
            raw_rfc5322: raw.into_bytes(),
        })
        .await?;

    append_audit_log_logged(
        &state,
        &admin.username,
        "admin.test_mail",
        &to,
        format!("from={from} queue_id={queue_id}"),
    )
    .await;

    Ok(Json(TestMailResponse {
        queued: true,
        queue_id,
        from,
        to,
        live_engines: state.config.engines.live_mode,
    }))
}
