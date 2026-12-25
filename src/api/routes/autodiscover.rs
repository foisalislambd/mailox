//! Outlook Autodiscover, Thunderbird Autoconfig, Apple mobileconfig,
//! ACME HTTP-01 challenge, and RFC 8461 MTA-STS well-known policy endpoints.

use axum::{
    extract::{Path, Query, State},
    http::{header, HeaderMap, StatusCode},
    response::IntoResponse,
};
use serde::Deserialize;

use crate::api::state::AppState;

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
    let email = crate::autodiscover::extract_outlook_email(&body)
        .unwrap_or_else(|| format!("user@{}", state.config.server.hostname));
    let xml = crate::autodiscover::outlook_autodiscover_xml(&email, &state.autodiscover);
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
    let xml = crate::autodiscover::outlook_autodiscover_xml(&email, &state.autodiscover);
    (
        StatusCode::OK,
        [(header::CONTENT_TYPE, "application/xml; charset=utf-8")],
        xml,
    )
}

pub async fn thunderbird_autoconfig(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<AutoconfigQuery>,
) -> impl IntoResponse {
    let host_domain = headers
        .get(header::HOST)
        .and_then(|v| v.to_str().ok())
        .and_then(|h| crate::autodiscover::extract_service_domain(h, "autoconfig"));
    let domain = host_domain
        .or(q.domain)
        .or_else(|| {
            q.emailaddress
                .as_deref()
                .and_then(|e| e.split_once('@').map(|(_, d)| d.to_string()))
        })
        .unwrap_or_else(|| state.config.server.hostname.clone());
    let xml = crate::autodiscover::thunderbird_autoconfig_xml(&domain, &state.autodiscover);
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
    let plist = crate::autodiscover::apple_mobileconfig(&email, &name, &state.autodiscover);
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

/// Serve RFC 8461 `GET /.well-known/mta-sts.txt` based on `Host: mta-sts.<domain>`
/// or `?domain=<domain>`.
pub async fn mta_sts_policy(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<AutoconfigQuery>,
) -> impl IntoResponse {
    let host_domain = headers
        .get(header::HOST)
        .and_then(|v| v.to_str().ok())
        .and_then(crate::autodiscover::extract_mta_sts_domain);

    let Some(domain) = host_domain.or_else(|| q.domain.map(|d| d.trim().to_ascii_lowercase()))
    else {
        return (
            StatusCode::NOT_FOUND,
            [(header::CONTENT_TYPE, "text/plain; charset=utf-8")],
            "MTA-STS domain not specified".to_string(),
        );
    };

    if let Ok(Some(policy)) = state.repo.get_mta_sts_policy(&domain).await {
        let body = crate::autodiscover::mta_sts_policy_txt(
            policy.mode.as_str(),
            &policy.mx_hosts,
            policy.max_age,
        );
        return (
            StatusCode::OK,
            [(header::CONTENT_TYPE, "text/plain; charset=utf-8")],
            body,
        );
    }

    if let Ok(Some(_)) = state.repo.get_domain(&domain).await {
        let stored = state.repo.list_settings().await.unwrap_or_default();
        let settings = crate::core::settings::effective_settings(&state.config, &stored);
        let body = crate::autodiscover::mta_sts_policy_txt(
            &settings.mta_sts_mode,
            std::slice::from_ref(&state.config.server.hostname),
            settings.mta_sts_max_age,
        );
        return (
            StatusCode::OK,
            [(header::CONTENT_TYPE, "text/plain; charset=utf-8")],
            body,
        );
    }

    (
        StatusCode::NOT_FOUND,
        [(header::CONTENT_TYPE, "text/plain; charset=utf-8")],
        format!("no MTA-STS policy found for '{domain}'"),
    )
}

/// Outlook modern autodiscover JSON endpoint.
pub async fn outlook_autodiscover_json(
    State(state): State<AppState>,
    Query(q): Query<AutoconfigQuery>,
) -> impl IntoResponse {
    let email = q
        .emailaddress
        .unwrap_or_else(|| format!("user@{}", state.config.server.hostname));
    (
        StatusCode::OK,
        [(header::CONTENT_TYPE, "application/json; charset=utf-8")],
        crate::autodiscover::outlook_autodiscover_json(&email, &state.autodiscover),
    )
}

/// RFC 6764 CalDAV/CardDAV discovery: redirect to the DAV service root
/// on this server's own mail hostname. (Previously this returned the
/// `AutodiscoverConfig::default()` placeholder
/// `https://mail.example.com/dav`, because only `hostname` was ever
/// overridden from config — every real deployment redirected clients
/// to a domain it does not own.)
pub async fn dav_well_known(State(state): State<AppState>) -> impl IntoResponse {
    let host = state.config.server.hostname.trim().trim_end_matches('.');
    let location = if host.is_empty() {
        "/dav/".to_string()
    } else {
        format!("https://{host}/dav/")
    };
    (
        StatusCode::MOVED_PERMANENTLY,
        [(header::LOCATION, location)],
        "",
    )
}
