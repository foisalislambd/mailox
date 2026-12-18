use axum::{
    extract::{Path, Query, State},
    http::{header, StatusCode},
    response::IntoResponse,
};
use serde::Deserialize;

use crate::state::AppState;

#[derive(Debug, Deserialize)]
pub struct AutoconfigQuery {
    pub emailaddress: Option<String>,
    pub domain: Option<String>,
    pub name: Option<String>,
}

pub async fn outlook_autodiscover(
    State(state): State<AppState>,
    body: String,
) -> impl IntoResponse {
    let email = mailox_autodiscover::extract_outlook_email(&body)
        .unwrap_or_else(|| format!("user@{}", state.config.server.hostname));
    let xml = mailox_autodiscover::outlook_autodiscover_xml(&email, &state.autodiscover);
    (
        StatusCode::OK,
        [(header::CONTENT_TYPE, "application/xml; charset=utf-8")],
        xml,
    )
}

pub async fn outlook_autodiscover_get(
    State(state): State<AppState>,
    Query(q): Query<AutoconfigQuery>,
) -> impl IntoResponse {
    let email = q
        .emailaddress
        .unwrap_or_else(|| format!("user@{}", state.config.server.hostname));
    let xml = mailox_autodiscover::outlook_autodiscover_xml(&email, &state.autodiscover);
    (
        StatusCode::OK,
        [(header::CONTENT_TYPE, "application/xml; charset=utf-8")],
        xml,
    )
}

pub async fn thunderbird_autoconfig(
    State(state): State<AppState>,
    Query(q): Query<AutoconfigQuery>,
) -> impl IntoResponse {
    let domain = q
        .domain
        .or_else(|| {
            q.emailaddress
                .as_deref()
                .and_then(|e| e.split_once('@').map(|(_, d)| d.to_string()))
        })
        .unwrap_or_else(|| state.config.server.hostname.clone());
    let xml = mailox_autodiscover::thunderbird_autoconfig_xml(&domain, &state.autodiscover);
    (
        StatusCode::OK,
        [(header::CONTENT_TYPE, "application/xml; charset=utf-8")],
        xml,
    )
}

pub async fn apple_mobileconfig(
    State(state): State<AppState>,
    Query(q): Query<AutoconfigQuery>,
) -> impl IntoResponse {
    let email = q
        .emailaddress
        .unwrap_or_else(|| format!("user@{}", state.config.server.hostname));
    let name = q.name.unwrap_or_else(|| email.clone());
    let plist = mailox_autodiscover::apple_mobileconfig(&email, &name, &state.autodiscover);
    (
        StatusCode::OK,
        [
            (header::CONTENT_TYPE, "application/x-apple-aspen-config"),
            (
                header::CONTENT_DISPOSITION,
                r#"attachment; filename="mailox.mobileconfig""#,
            ),
        ],
        plist,
    )
}

pub async fn acme_http01_challenge(
    State(state): State<AppState>,
    Path(token): Path<String>,
) -> impl IntoResponse {
    if let Some(key_auth) = state.acme_challenges.get(&token) {
        (
            StatusCode::OK,
            [(header::CONTENT_TYPE, "text/plain")],
            key_auth,
        )
            .into_response()
    } else {
        (StatusCode::NOT_FOUND, "challenge token not found").into_response()
    }
}
