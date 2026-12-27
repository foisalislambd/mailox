//! RFC 6749 OAuth2 Authorization Code + PKCE (RFC 7636) + OIDC Discovery/JWKS/UserInfo endpoints.
//!
//! `POST /oauth2/authorize` (JSON, for the panel) and
//! `GET /oauth2/authorize` (browser redirect flow for external apps)
//! both require an authenticated identity (admin credential or
//! mailbox-user session); the authorized username is taken from that
//! credential, never trusted from the request. The GET flow redirects
//! unauthenticated browsers to `/login?next=<authorize-url>` and, once
//! signed in, back to the client's registered `redirect_uri` with
//! `code` + `state` (or an RFC 6749 §4.1.2.1 error). Requested scopes
//! must be a subset of the client's `allowed_scopes`. At the token
//! endpoint (form-encoded per RFC 6749 §4.1.3, JSON also accepted),
//! confidential clients must authenticate with `client_secret`
//! (`client_secret_post` or `client_secret_basic`); only public
//! clients may rely on PKCE alone, and for them PKCE is mandatory.
//! Refresh tokens rotate: each use revokes the presented token.

use crate::core::{
    models::{OAuth2AuthCode, OAuth2Client, OAuth2Token},
    oauth2::{build_openid_configuration, make_id_token_claims, parse_form_body, verify_pkce},
    password::hash_token,
    MailoxError,
};
use axum::{
    body::Bytes,
    extract::{Path, Query, State},
    http::{header, HeaderMap, StatusCode},
    response::{IntoResponse, Redirect, Response},
    Json,
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD as B64URL, Engine as _};
use chrono::{Duration, Utc};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::api::{
    auth::{resolve_identity_for_token, AuthenticatedAdmin, AuthenticatedIdentity},
    error::ApiResult,
    middleware::{extract_cookie, SESSION_COOKIE_NAME},
    state::AppState,
};

fn random_token() -> String {
    let mut bytes = [0u8; 24];
    rand::rngs::OsRng.fill_bytes(&mut bytes);
    B64URL.encode(bytes)
}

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

#[derive(Debug, Deserialize)]
pub struct CreateOAuth2ClientRequest {
    pub name: String,
    pub redirect_uris: Vec<String>,
    #[serde(default = "default_scopes")]
    pub allowed_scopes: Vec<String>,
}

fn default_scopes() -> Vec<String> {
    vec!["openid".into(), "profile".into(), "email".into()]
}

#[derive(Debug, Serialize)]
pub struct CreateOAuth2ClientResponse {
    pub client: OAuth2Client,
    pub client_secret: String,
}

#[derive(Debug, Deserialize)]
pub struct AuthorizeRequest {
    #[serde(default)]
    pub response_type: Option<String>,
    pub client_id: String,
    pub redirect_uri: String,
    /// Optional and never trusted: if present it must match the
    /// authenticated identity, otherwise the request is rejected.
    #[serde(default)]
    pub username: Option<String>,
    #[serde(default = "default_scope_str")]
    pub scope: String,
    pub code_challenge: Option<String>,
    pub code_challenge_method: Option<String>,
    pub nonce: Option<String>,
    pub state: Option<String>,
}

fn default_scope_str() -> String {
    "openid profile email".into()
}

#[derive(Debug, Serialize)]
pub struct AuthorizeResponse {
    pub code: String,
    pub redirect_uri: String,
    pub state: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct TokenRequest {
    pub grant_type: String,
    #[serde(default)]
    pub client_id: String,
    pub client_secret: Option<String>,
    pub code: Option<String>,
    pub redirect_uri: Option<String>,
    pub code_verifier: Option<String>,
    pub refresh_token: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct TokenResponse {
    pub access_token: String,
    pub token_type: String,
    pub expires_in: i64,
    pub refresh_token: String,
    pub scope: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub id_token: Option<String>,
}

#[derive(Debug, Deserialize, Default)]
pub struct RevokeRequest {
    #[serde(default)]
    pub token: String,
    #[serde(default)]
    pub client_id: Option<String>,
    #[serde(default)]
    pub client_secret: Option<String>,
}

pub async fn openid_configuration(State(state): State<AppState>) -> Json<serde_json::Value> {
    Json(build_openid_configuration(&state.config.server.public_url))
}

pub async fn jwks(State(state): State<AppState>) -> Json<serde_json::Value> {
    Json(state.oidc_keys.jwks())
}

pub async fn list_clients(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
) -> ApiResult<Json<Vec<OAuth2Client>>> {
    admin.require_super_admin()?;
    Ok(Json(state.repo.list_oauth2_clients().await?))
}

pub async fn create_client(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Json(payload): Json<CreateOAuth2ClientRequest>,
) -> ApiResult<(StatusCode, Json<CreateOAuth2ClientResponse>)> {
    admin.require_super_admin()?;
    if payload.redirect_uris.is_empty() {
        return Err(MailoxError::Validation("redirect_uris must not be empty".into()).into());
    }
    let client_id = format!("mlx_{}", &Uuid::new_v4().simple().to_string()[..12]);
    let client_secret = random_token();
    let client = OAuth2Client {
        client_id,
        client_secret_hash: hash_token(&client_secret),
        name: payload.name,
        redirect_uris: payload.redirect_uris,
        allowed_scopes: payload.allowed_scopes,
        active: true,
        created_at: Utc::now(),
    };
    let saved = state.repo.save_oauth2_client(client).await?;
    Ok((
        StatusCode::CREATED,
        Json(CreateOAuth2ClientResponse {
            client: saved,
            client_secret,
        }),
    ))
}

pub async fn delete_client(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Path(client_id): Path<String>,
) -> ApiResult<StatusCode> {
    admin.require_super_admin()?;
    let deleted = state.repo.delete_oauth2_client(&client_id).await?;
    if !deleted {
        return Err(MailoxError::NotFound("OAuth2 client not found".into()).into());
    }
    Ok(StatusCode::NO_CONTENT)
}

pub async fn authorize(
    identity: AuthenticatedIdentity,
    State(state): State<AppState>,
    Json(payload): Json<AuthorizeRequest>,
) -> ApiResult<Json<AuthorizeResponse>> {
    let issued = issue_auth_code(&identity, &state, payload).await?;
    Ok(Json(issued))
}

/// Browser authorization flow: `GET /oauth2/authorize?...`.
/// Unauthenticated browsers are sent to the panel login with a `next`
/// return path; authenticated ones are redirected to the client's
/// registered redirect URI with `code`/`state` or an error.
pub async fn authorize_get(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(payload): Query<AuthorizeRequest>,
) -> Response {
    let identity = match extract_cookie(&headers, SESSION_COOKIE_NAME) {
        Some(token) => resolve_identity_for_token(&state, Some(token), None)
            .await
            .ok(),
        None => None,
    };
    let Some(identity) = identity else {
        // Rebuild the authorize URL as the post-login return path.
        let mut query = vec![
            format!(
                "response_type={}",
                payload.response_type.as_deref().unwrap_or("code")
            ),
            format!("client_id={}", percent_encode(&payload.client_id)),
            format!("redirect_uri={}", percent_encode(&payload.redirect_uri)),
            format!("scope={}", percent_encode(&payload.scope)),
        ];
        if let Some(challenge) = &payload.code_challenge {
            query.push(format!("code_challenge={}", percent_encode(challenge)));
        }
        if let Some(method) = &payload.code_challenge_method {
            query.push(format!("code_challenge_method={}", percent_encode(method)));
        }
        if let Some(nonce) = &payload.nonce {
            query.push(format!("nonce={}", percent_encode(nonce)));
        }
        if let Some(state_param) = &payload.state {
            query.push(format!("state={}", percent_encode(state_param)));
        }
        let next = format!("/oauth2/authorize?{}", query.join("&"));
        return Redirect::to(&format!("/login?next={}", percent_encode(&next))).into_response();
    };
    let redirect_uri = payload.redirect_uri.clone();
    let state_param = payload.state.clone();
    // Only redirect errors to a redirect_uri registered for the client;
    // anything else gets a plain error page (open-redirect guard).
    let registered = state
        .repo
        .get_oauth2_client(&payload.client_id)
        .await
        .ok()
        .flatten()
        .filter(|c| c.active)
        .is_some_and(|c| c.redirect_uris.contains(&redirect_uri));
    match issue_auth_code(&identity, &state, payload).await {
        Ok(issued) => {
            let sep = if redirect_uri.contains('?') { "&" } else { "?" };
            let mut target = format!("{redirect_uri}{sep}code={}", percent_encode(&issued.code));
            if let Some(state_param) = state_param {
                target.push_str(&format!("&state={}", percent_encode(&state_param)));
            }
            Redirect::to(&target).into_response()
        }
        Err(err) => {
            if registered {
                let sep = if redirect_uri.contains('?') { "&" } else { "?" };
                let mut target = format!(
                    "{redirect_uri}{sep}error=access_denied&error_description={}",
                    percent_encode(&err.0.to_string())
                );
                if let Some(state_param) = state_param {
                    target.push_str(&format!("&state={}", percent_encode(&state_param)));
                }
                Redirect::to(&target).into_response()
            } else {
                err.into_response()
            }
        }
    }
}

fn percent_encode(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for byte in value.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(byte as char);
            }
            _ => out.push_str(&format!("%{byte:02X}")),
        }
    }
    out
}

async fn issue_auth_code(
    identity: &AuthenticatedIdentity,
    state: &AppState,
    payload: AuthorizeRequest,
) -> ApiResult<AuthorizeResponse> {
    if let Some(response_type) = payload.response_type.as_deref() {
        if response_type != "code" {
            return Err(MailoxError::Validation(format!(
                "unsupported response_type '{response_type}' (only 'code')"
            ))
            .into());
        }
    }
    if identity.is_impersonated() {
        return Err(MailoxError::Forbidden(
            "OAuth2 grants cannot be authorized while viewing as a mailbox; return to admin first"
                .into(),
        )
        .into());
    }
    if identity.is_read_only() {
        return Err(MailoxError::Forbidden(
            "read-only API key cannot authorize OAuth2 grants".into(),
        )
        .into());
    }
    // The authorizing user is the authenticated identity. A body username
    // naming somebody else is an impersonation attempt: reject it.
    if let Some(requested) = payload
        .username
        .as_deref()
        .map(str::trim)
        .filter(|u| !u.is_empty())
    {
        if !requested.eq_ignore_ascii_case(&identity.username) {
            return Err(MailoxError::Forbidden(
                "username does not match the authenticated identity".into(),
            )
            .into());
        }
    }
    let client = state
        .repo
        .get_oauth2_client(&payload.client_id)
        .await?
        .filter(|c| c.active)
        .ok_or_else(|| MailoxError::Unauthorized("unknown or inactive client_id".into()))?;
    if !client.redirect_uris.contains(&payload.redirect_uri) {
        return Err(
            MailoxError::Validation("redirect_uri not registered for client".into()).into(),
        );
    }
    // Requested scopes must be a subset of the client's allowed scopes.
    let mut scopes: Vec<&str> = Vec::new();
    for scope in payload.scope.split_whitespace() {
        if !client.allowed_scopes.iter().any(|allowed| allowed == scope) {
            return Err(MailoxError::Validation(format!(
                "scope '{scope}' is not allowed for this client"
            ))
            .into());
        }
        if !scopes.contains(&scope) {
            scopes.push(scope);
        }
    }
    if scopes.is_empty() {
        return Err(MailoxError::Validation("scope must not be empty".into()).into());
    }
    let code = random_token();
    state
        .repo
        .save_oauth2_auth_code(OAuth2AuthCode {
            code_hash: hash_token(&code),
            client_id: payload.client_id,
            username: identity.username.clone(),
            redirect_uri: payload.redirect_uri.clone(),
            scope: scopes.join(" "),
            code_challenge: payload.code_challenge,
            code_challenge_method: payload.code_challenge_method,
            nonce: payload.nonce,
            expires_at: Utc::now() + Duration::minutes(5),
        })
        .await?;
    Ok(AuthorizeResponse {
        code,
        redirect_uri: payload.redirect_uri,
        state: payload.state,
    })
}

pub async fn token(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Bytes,
) -> ApiResult<Json<TokenResponse>> {
    let mut payload = parse_token_request(&headers, &body)?;
    // client_secret_basic: Authorization: Basic base64(client_id:secret)
    if let Some((basic_id, basic_secret)) = basic_client_auth(&headers) {
        if payload.client_id.is_empty() {
            payload.client_id = basic_id;
        } else if payload.client_id != basic_id {
            return Err(
                MailoxError::Unauthorized("client_id does not match Basic auth".into()).into(),
            );
        }
        if payload.client_secret.is_none() {
            payload.client_secret = Some(basic_secret);
        }
    }
    if payload.client_id.is_empty() {
        return Err(MailoxError::Validation("client_id required".into()).into());
    }
    let client = state
        .repo
        .get_oauth2_client(&payload.client_id)
        .await?
        .filter(|c| c.active)
        .ok_or_else(|| MailoxError::Unauthorized("unknown client_id".into()))?;

    // Confidential clients (secret hash on file) must authenticate with a
    // valid client_secret. Only public clients (no secret hash) may use
    // PKCE alone, and for them PKCE is enforced below.
    let is_confidential = !client.client_secret_hash.trim().is_empty();
    if is_confidential {
        let secret = payload.client_secret.as_deref().ok_or_else(|| {
            MailoxError::Unauthorized("client_secret required for this client".into())
        })?;
        if !constant_time_eq(
            hash_token(secret).as_bytes(),
            client.client_secret_hash.as_bytes(),
        ) {
            return Err(MailoxError::Unauthorized("invalid client_secret".into()).into());
        }
    } else if let Some(ref secret) = payload.client_secret {
        // A public client presenting a secret is misconfigured; reject
        // rather than silently ignoring it.
        if !secret.is_empty() {
            return Err(MailoxError::Unauthorized(
                "client_secret not expected for public client".into(),
            )
            .into());
        }
    }

    let (username, scope, nonce) = match payload.grant_type.as_str() {
        "authorization_code" => {
            let raw_code = payload
                .code
                .as_deref()
                .ok_or_else(|| MailoxError::Validation("missing authorization code".into()))?;
            let auth_code = state
                .repo
                .consume_oauth2_auth_code(&hash_token(raw_code))
                .await?
                .ok_or_else(|| MailoxError::Unauthorized("invalid or consumed code".into()))?;
            if auth_code.client_id != payload.client_id || auth_code.expires_at < Utc::now() {
                return Err(MailoxError::Unauthorized("expired or mismatched code".into()).into());
            }
            if let Some(ref uri) = payload.redirect_uri {
                if uri != &auth_code.redirect_uri {
                    return Err(MailoxError::Validation("redirect_uri mismatch".into()).into());
                }
            }
            if !is_confidential && auth_code.code_challenge.is_none() {
                return Err(MailoxError::Unauthorized(
                    "PKCE code_challenge required for public clients".into(),
                )
                .into());
            }
            if let Some(ref challenge) = auth_code.code_challenge {
                let verifier = payload.code_verifier.as_deref().ok_or_else(|| {
                    MailoxError::Unauthorized("missing PKCE code_verifier".into())
                })?;
                if !verify_pkce(
                    verifier,
                    challenge,
                    auth_code.code_challenge_method.as_deref(),
                )? {
                    return Err(MailoxError::Unauthorized("PKCE verification failed".into()).into());
                }
            }
            (auth_code.username, auth_code.scope, auth_code.nonce)
        }
        "refresh_token" => {
            let raw_rt = payload
                .refresh_token
                .as_deref()
                .ok_or_else(|| MailoxError::Validation("missing refresh_token".into()))?;
            let existing = state
                .repo
                .find_oauth2_token_by_refresh_hash(&hash_token(raw_rt))
                .await?
                .ok_or_else(|| MailoxError::Unauthorized("invalid refresh_token".into()))?;
            if existing.revoked || existing.client_id != payload.client_id {
                return Err(MailoxError::Unauthorized(
                    "refresh_token revoked or mismatched".into(),
                )
                .into());
            }
            if existing.created_at
                + Duration::days(state.config.oauth2.refresh_token_ttl_days.max(1))
                < Utc::now()
            {
                return Err(MailoxError::Unauthorized("refresh_token expired".into()).into());
            }
            // Rotation: the presented refresh token dies here; the
            // response carries its replacement. Reuse of a rotated
            // token therefore fails like a revoked one.
            let _ = state
                .repo
                .revoke_oauth2_token_by_hash(&hash_token(raw_rt))
                .await;
            (existing.username, existing.scope, None)
        }
        other => {
            return Err(
                MailoxError::Validation(format!("unsupported grant_type '{other}'")).into(),
            );
        }
    };

    let access_token = random_token();
    let refresh_token = random_token();
    let ttl = state.config.oauth2.access_token_ttl_secs.max(60);
    state
        .repo
        .save_oauth2_token(OAuth2Token {
            id: Uuid::new_v4(),
            access_token_hash: hash_token(&access_token),
            refresh_token_hash: Some(hash_token(&refresh_token)),
            client_id: payload.client_id.clone(),
            username: username.clone(),
            scope: scope.clone(),
            expires_at: Utc::now() + Duration::seconds(ttl),
            revoked: false,
            created_at: Utc::now(),
        })
        .await?;

    let id_token = if scope.split_whitespace().any(|s| s == "openid") {
        let claims = make_id_token_claims(
            &state.config.server.public_url,
            &username,
            &payload.client_id,
            nonce,
            ttl,
        );
        Some(state.oidc_keys.sign_id_token(&claims)?)
    } else {
        None
    };

    Ok(Json(TokenResponse {
        access_token,
        token_type: "Bearer".into(),
        expires_in: ttl,
        refresh_token,
        scope,
        id_token,
    }))
}

pub async fn userinfo(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> ApiResult<Json<serde_json::Value>> {
    let bearer = headers
        .get(http::header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|s| {
            s.strip_prefix("Bearer ")
                .or_else(|| s.strip_prefix("bearer "))
        })
        .ok_or_else(|| MailoxError::Unauthorized("missing Bearer access token".into()))?;
    let token = state
        .repo
        .find_oauth2_token_by_access_hash(&hash_token(bearer))
        .await?
        .filter(|t| !t.revoked && t.expires_at > Utc::now())
        .ok_or_else(|| MailoxError::Unauthorized("invalid or expired access token".into()))?;

    let scopes: Vec<&str> = token.scope.split_whitespace().collect();
    let mut claims = serde_json::json!({
        "sub": token.username,
        "scope": token.scope,
    });
    if scopes.contains(&"email") && token.username.contains('@') {
        claims["email"] = serde_json::json!(token.username);
        claims["email_verified"] = serde_json::json!(true);
    }
    if scopes.contains(&"profile") {
        claims["preferred_username"] = serde_json::json!(token.username);
        if let Ok(Some(mailbox)) = state.repo.get_mailbox(&token.username).await {
            if !mailbox.display_name.is_empty() {
                claims["name"] = serde_json::json!(mailbox.display_name);
            }
        }
    }
    Ok(Json(claims))
}

pub async fn revoke(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Bytes,
) -> ApiResult<StatusCode> {
    let mut payload: RevokeRequest = if is_json(&headers) {
        serde_json::from_slice(&body)
            .map_err(|e| MailoxError::Validation(format!("invalid JSON body: {e}")))?
    } else {
        let mut req = RevokeRequest::default();
        for (key, value) in parse_form_body(&body) {
            match key.as_str() {
                "token" => req.token = value,
                "client_id" => req.client_id = Some(value),
                "client_secret" => req.client_secret = Some(value),
                _ => {}
            }
        }
        req
    };
    if let Some((basic_id, basic_secret)) = basic_client_auth(&headers) {
        payload.client_id.get_or_insert(basic_id);
        payload.client_secret.get_or_insert(basic_secret);
    }
    // RFC 7009: confidential clients authenticate; unknown tokens still
    // return 200 so revocation cannot be used as a token oracle.
    if let Some(client_id) = payload.client_id.as_deref() {
        if let Ok(Some(client)) = state.repo.get_oauth2_client(client_id).await {
            if !client.client_secret_hash.trim().is_empty() {
                let secret = payload.client_secret.as_deref().unwrap_or_default();
                if !constant_time_eq(
                    hash_token(secret).as_bytes(),
                    client.client_secret_hash.as_bytes(),
                ) {
                    return Err(MailoxError::Unauthorized("invalid client_secret".into()).into());
                }
            }
        }
    }
    if !payload.token.is_empty() {
        let _ = state
            .repo
            .revoke_oauth2_token_by_hash(&hash_token(&payload.token))
            .await?;
    }
    Ok(StatusCode::OK)
}

fn is_json(headers: &HeaderMap) -> bool {
    headers
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v.contains("application/json"))
}

fn parse_token_request(headers: &HeaderMap, body: &[u8]) -> ApiResult<TokenRequest> {
    if is_json(headers) {
        return serde_json::from_slice(body)
            .map_err(|e| MailoxError::Validation(format!("invalid JSON body: {e}")).into());
    }
    let mut req = TokenRequest {
        grant_type: String::new(),
        client_id: String::new(),
        client_secret: None,
        code: None,
        redirect_uri: None,
        code_verifier: None,
        refresh_token: None,
    };
    for (key, value) in parse_form_body(body) {
        match key.as_str() {
            "grant_type" => req.grant_type = value,
            "client_id" => req.client_id = value,
            "client_secret" => req.client_secret = Some(value),
            "code" => req.code = Some(value),
            "redirect_uri" => req.redirect_uri = Some(value),
            "code_verifier" => req.code_verifier = Some(value),
            "refresh_token" => req.refresh_token = Some(value),
            _ => {}
        }
    }
    if req.grant_type.is_empty() {
        return Err(MailoxError::Validation("grant_type required".into()).into());
    }
    Ok(req)
}

/// Decode `Authorization: Basic base64(client_id:client_secret)`.
fn basic_client_auth(headers: &HeaderMap) -> Option<(String, String)> {
    use base64::{engine::general_purpose::STANDARD, Engine as _};
    let raw = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())?;
    let encoded = raw
        .strip_prefix("Basic ")
        .or_else(|| raw.strip_prefix("basic "))?;
    let decoded = STANDARD.decode(encoded.trim()).ok()?;
    let text = String::from_utf8(decoded).ok()?;
    let (id, secret) = text.split_once(':')?;
    Some((id.to_string(), secret.to_string()))
}
