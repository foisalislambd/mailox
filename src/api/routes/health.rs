use crate::core::models::HealthStatus;
use axum::{
    extract::State,
    http::{header, StatusCode},
    response::IntoResponse,
    Json,
};
use serde_json::json;

use crate::api::state::AppState;

pub async fn healthz() -> impl IntoResponse {
    (
        StatusCode::OK,
        Json(json!({ "status": "ok", "service": "mailox" })),
    )
}

pub async fn api_health(State(state): State<AppState>) -> impl IntoResponse {
    let report = state.watchdog.probe_all().await;
    let status = match report.overall {
        HealthStatus::Healthy | HealthStatus::Degraded => StatusCode::OK,
        HealthStatus::Unhealthy => StatusCode::SERVICE_UNAVAILABLE,
    };
    (status, Json(report))
}

pub async fn metrics(State(state): State<AppState>) -> impl IntoResponse {
    if let Ok(bans) = state.guard.list_bans().await {
        state.metrics.set_active_bans(bans.len() as u64);
    }
    if let Ok(q) = state.repo.list_quarantine().await {
        state.metrics.set_quarantine_items(q.len() as u64);
    }
    if let Some(report) = state.watchdog.cached_report() {
        for svc in &report.services {
            state.metrics.set_service_health(&svc.name, svc.status);
        }
    }
    let body = state.metrics.render_prometheus();
    (
        StatusCode::OK,
        [(
            header::CONTENT_TYPE,
            "text/plain; version=0.0.4; charset=utf-8",
        )],
        body,
    )
}
