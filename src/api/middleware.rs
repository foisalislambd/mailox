//! HTTP security headers, CSRF protection for cookie-authenticated Admin/Webmail
//! routes, and Prometheus HTTP request count/latency instrumentation.

use std::time::Instant;

use axum::{
    extract::{Request, State},
    http::{header, HeaderMap, HeaderValue, Method, StatusCode},
    middleware::Next,
    response::{IntoResponse, Response},
    Json,
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use rand::{rngs::OsRng, RngCore};
use serde_json::json;

use crate::api::state::AppState;

/// Cookie carrying the double-submit CSRF token for browser Admin/Webmail sessions.
pub const CSRF_COOKIE_NAME: &str = "mailox_csrf";
/// Cookie carrying a browser Admin/Webmail session token.
pub const SESSION_COOKIE_NAME: &str = "mailox_session";
/// Request header carrying the CSRF token on cookie-authenticated mutations.
pub const CSRF_HEADER_NAME: &str = "x-csrf-token";

/// Strict default request body size limit (1 MiB) for Admin API, Auth, and Webmail routes.
pub const API_BODY_LIMIT_BYTES: usize = 1024 * 1024;
/// Tighter request body size limit (256 KiB) for OAuth2 and Autodiscover endpoints.
pub const SMALL_BODY_LIMIT_BYTES: usize = 256 * 1024;

/// Generate a cryptographically random 256-bit URL-safe CSRF token.
pub fn generate_csrf_token() -> String {
    let mut bytes = [0u8; 32];
    OsRng.fill_bytes(&mut bytes);
    URL_SAFE_NO_PAD.encode(bytes)
}

/// Format a `Set-Cookie` header value for the CSRF double-submit cookie.
pub fn csrf_cookie_header_value(token: &str) -> String {
    format!("{CSRF_COOKIE_NAME}={token}; Path=/; SameSite=Strict")
}

/// Extract a named cookie value from the `Cookie` request header.
pub fn extract_cookie(headers: &HeaderMap, name: &str) -> Option<String> {
    let raw = headers.get(header::COOKIE)?.to_str().ok()?;
    for part in raw.split(';') {
        let trimmed = part.trim();
        if let Some((k, v)) = trimmed.split_once('=') {
            if k.trim() == name {
                let val = v.trim();
                if !val.is_empty() {
                    return Some(val.to_string());
                }
            }
        }
    }
    None
}

/// Constant-time byte-slice equality comparison.
fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (&x, &y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

fn has_non_cookie_api_auth(headers: &HeaderMap) -> bool {
    if let Some(val) = headers.get("x-api-key") {
        if val.to_str().is_ok_and(|s| !s.trim().is_empty()) {
            return true;
        }
    }
    if let Some(val) = headers.get(header::AUTHORIZATION) {
        if let Ok(s) = val.to_str() {
            let trimmed = s.trim();
            if trimmed.starts_with("Bearer ") || trimmed.starts_with("bearer ") {
                return trimmed.len() > 7;
            }
        }
    }
    false
}

/// `GET /api/v1/csrf-token` — issue a fresh CSRF token and set the `mailox_csrf` cookie.
pub async fn csrf_token_handler() -> impl IntoResponse {
    let token = generate_csrf_token();
    let cookie = csrf_cookie_header_value(&token);
    let mut resp = (StatusCode::OK, Json(json!({ "csrf_token": token }))).into_response();
    if let Ok(val) = HeaderValue::from_str(&cookie) {
        resp.headers_mut().append(header::SET_COOKIE, val);
    }
    resp
}

/// Enforce double-submit CSRF protection on cookie-authenticated state-changing requests
/// (`POST`, `PUT`, `PATCH`, `DELETE`), while allowing Bearer and `X-API-Key` API clients cleanly.
pub async fn csrf_middleware(req: Request, next: Next) -> Response {
    let is_mutation = matches!(
        *req.method(),
        Method::POST | Method::PUT | Method::PATCH | Method::DELETE
    );
    if !is_mutation {
        return next.run(req).await;
    }

    // Preserve Bearer / X-API-Key stateless API auth cleanly without CSRF friction.
    if has_non_cookie_api_auth(req.headers()) {
        return next.run(req).await;
    }

    // If the request authenticates via browser session cookie, require a matching CSRF token.
    if extract_cookie(req.headers(), SESSION_COOKIE_NAME).is_some() {
        let cookie_tok = extract_cookie(req.headers(), CSRF_COOKIE_NAME);
        let header_tok = req
            .headers()
            .get(CSRF_HEADER_NAME)
            .and_then(|v| v.to_str().ok())
            .map(str::trim)
            .filter(|s| !s.is_empty());

        let valid = match (cookie_tok.as_deref(), header_tok) {
            (Some(c), Some(h)) => constant_time_eq(c.as_bytes(), h.as_bytes()),
            _ => false,
        };

        if !valid {
            return (
                StatusCode::FORBIDDEN,
                Json(json!({
                    "error": "csrf_token_invalid",
                    "message": "missing or invalid CSRF token"
                })),
            )
                .into_response();
        }
    }

    next.run(req).await
}

/// Attach hardened HTTP security headers to every response.
pub async fn security_headers_middleware(req: Request, next: Next) -> Response {
    let mut resp = next.run(req).await;
    let headers = resp.headers_mut();

    headers.insert(
        header::STRICT_TRANSPORT_SECURITY,
        HeaderValue::from_static("max-age=63072000; includeSubDomains; preload"),
    );
    headers.insert(
        header::CONTENT_SECURITY_POLICY,
        HeaderValue::from_static(
            "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
        ),
    );
    headers.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    headers.insert(header::X_FRAME_OPTIONS, HeaderValue::from_static("DENY"));
    headers.insert(
        header::REFERRER_POLICY,
        HeaderValue::from_static("strict-origin-when-cross-origin"),
    );

    resp
}

/// Record HTTP request count and latency histogram into the Prometheus registry.
pub async fn metrics_middleware(
    State(state): State<AppState>,
    req: Request,
    next: Next,
) -> Response {
    let start = Instant::now();
    let resp = next.run(req).await;
    state
        .metrics
        .observe_http_request(start.elapsed().as_secs_f64());
    resp
}
