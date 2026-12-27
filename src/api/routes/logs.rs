//! Live-tail log viewer API (super-admin only).
//!
//! - `GET /api/v1/logs` — configured sources with availability/size.
//! - `GET /api/v1/logs/{source}?lines=N` — last N lines, redacted.
//! - `GET /api/v1/logs/{source}/stream?lines=N` — Server-Sent Events:
//!   the last N lines, then new lines as they are appended, with
//!   heartbeats. Streams close after `logs.stream_max_secs`.
//!
//! Only files configured in `logs.sources` can be read; every line is
//! secret-redacted in `core::logs` before it leaves the process.

use std::convert::Infallible;
use std::time::Duration;

use axum::{
    extract::{Path, Query, State},
    http::{header, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use serde::{Deserialize, Serialize};

use crate::api::{auth::AuthenticatedAdmin, error::ApiResult, state::AppState};
use crate::core::{logs, MailoxError};

#[derive(Debug, Serialize)]
pub struct LogSourceInfo {
    pub name: String,
    pub path: String,
    pub available: bool,
    pub size_bytes: u64,
}

#[derive(Debug, Deserialize)]
pub struct TailQuery {
    pub lines: Option<usize>,
}

fn source_path(state: &AppState, source: &str) -> ApiResult<std::path::PathBuf> {
    state
        .config
        .logs
        .sources
        .get(source)
        .cloned()
        .ok_or_else(|| {
            MailoxError::NotFound(format!(
                "unknown log source '{source}' (configured: {})",
                state
                    .config
                    .logs
                    .sources
                    .keys()
                    .cloned()
                    .collect::<Vec<_>>()
                    .join(", ")
            ))
            .into()
        })
}

fn tail_count(state: &AppState, requested: Option<usize>) -> usize {
    requested
        .unwrap_or(200)
        .clamp(1, state.config.logs.max_tail_lines.max(1))
}

pub async fn list_log_sources(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
) -> ApiResult<Json<Vec<LogSourceInfo>>> {
    admin.require_super_admin_role()?;
    let mut out = Vec::new();
    for (name, path) in &state.config.logs.sources {
        let meta = std::fs::metadata(path).ok();
        out.push(LogSourceInfo {
            name: name.clone(),
            path: path.display().to_string(),
            available: meta.is_some(),
            size_bytes: meta.map_or(0, |m| m.len()),
        });
    }
    Ok(Json(out))
}

#[derive(Debug, Serialize)]
pub struct TailResponse {
    pub source: String,
    pub lines: Vec<String>,
}

pub async fn tail_log(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Path(source): Path<String>,
    Query(query): Query<TailQuery>,
) -> ApiResult<Json<TailResponse>> {
    admin.require_super_admin_role()?;
    let path = source_path(&state, &source)?;
    let count = tail_count(&state, query.lines);
    let (lines, _size) = tokio::task::spawn_blocking(move || logs::tail_lines(&path, count))
        .await
        .map_err(|e| MailoxError::Internal(format!("log tail task: {e}")))??;
    Ok(Json(TailResponse { source, lines }))
}

/// SSE live tail. Events: `line` (one redacted log line as JSON
/// string), `heartbeat`, `error`, `end`.
pub async fn stream_log(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Path(source): Path<String>,
    Query(query): Query<TailQuery>,
) -> ApiResult<Response> {
    admin.require_super_admin_role()?;
    let path = source_path(&state, &source)?;
    let count = tail_count(&state, query.lines);
    let max_secs = state.config.logs.stream_max_secs.max(10);
    let max_burst = state.config.logs.max_tail_lines.max(1);

    let (initial, mut offset) =
        tokio::task::spawn_blocking(move || logs::tail_lines(&path, count))
            .await
            .map_err(|e| MailoxError::Internal(format!("log tail task: {e}")))??;
    let path = source_path(&state, &source)?;

    let (tx, rx) = tokio::sync::mpsc::channel::<Result<String, Infallible>>(256);
    tokio::spawn(async move {
        for line in initial {
            if tx.send(Ok(sse_event("line", &line))).await.is_err() {
                return;
            }
        }
        let deadline = tokio::time::Instant::now() + Duration::from_secs(max_secs);
        let mut last_heartbeat = tokio::time::Instant::now();
        loop {
            if tokio::time::Instant::now() >= deadline {
                let _ = tx
                    .send(Ok(sse_event(
                        "end",
                        "stream time limit reached; reconnect to continue",
                    )))
                    .await;
                return;
            }
            if last_heartbeat.elapsed() >= Duration::from_secs(15) {
                last_heartbeat = tokio::time::Instant::now();
                if tx.send(Ok(sse_event("heartbeat", ""))).await.is_err() {
                    return;
                }
            }
            tokio::time::sleep(Duration::from_millis(500)).await;
            let path_clone = path.clone();
            let read =
                tokio::task::spawn_blocking(move || logs::read_appended(&path_clone, offset))
                    .await;
            match read {
                Ok(Ok((lines, new_offset))) => {
                    offset = new_offset;
                    for line in lines.into_iter().take(max_burst) {
                        if tx.send(Ok(sse_event("line", &line))).await.is_err() {
                            return;
                        }
                    }
                }
                Ok(Err(err)) => {
                    let _ = tx.send(Ok(sse_event("error", &err.to_string()))).await;
                    return;
                }
                Err(err) => {
                    let _ = tx
                        .send(Ok(sse_event("error", &format!("log stream task: {err}"))))
                        .await;
                    return;
                }
            }
        }
    });
    let stream = ChannelStream { rx };

    let body = axum::body::Body::from_stream(stream);
    Ok((
        StatusCode::OK,
        [
            (header::CONTENT_TYPE, "text/event-stream"),
            (header::CACHE_CONTROL, "no-cache"),
            (header::HeaderName::from_static("x-accel-buffering"), "no"),
        ],
        body,
    )
        .into_response())
}

fn sse_event(event: &str, data: &str) -> String {
    // JSON-encode the payload so embedded newlines can never break
    // SSE framing or inject extra events.
    let encoded = serde_json::to_string(data).unwrap_or_else(|_| "\"\"".into());
    format!("event: {event}\ndata: {encoded}\n\n")
}

/// Minimal `Stream` over an mpsc receiver (avoids a futures dep).
struct ChannelStream {
    rx: tokio::sync::mpsc::Receiver<Result<String, Infallible>>,
}

impl futures_core::Stream for ChannelStream {
    type Item = Result<String, Infallible>;

    fn poll_next(
        mut self: std::pin::Pin<&mut Self>,
        cx: &mut std::task::Context<'_>,
    ) -> std::task::Poll<Option<Self::Item>> {
        self.rx.poll_recv(cx)
    }
}
