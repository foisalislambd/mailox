//! RFC 6749 OAuth2 Authorization Code + PKCE (RFC 7636) + OIDC Discovery/JWKS/UserInfo endpoints.
//!
//! `POST /oauth2/authorize` requires an authenticated identity (admin
//! credential or mailbox-user session); the authorized username is taken
//! from that credential, never trusted from the request body. Requested
//! scopes must be a subset of the client's `allowed_scopes`. At the token
//! endpoint, confidential clients (with a stored secret hash) must present
//! a valid `client_secret`; only public clients (no secret hash) may rely
//! on PKCE alone, and for them PKCE is mandatory.

use crate::core::{
    models::{OAuth2AuthCode, OAuth2Client, OAuth2Token},
    oauth2::{build_openid_configuration, make_id_token_claims, verify_pkce},
    password::hash_token,
    MailoxError,
};
use axum::{
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    Json,
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD as B64URL, Engine as _};
use chrono::{Duration, Utc};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::api::{
    auth::{AuthenticatedAdmin, AuthenticatedIdentity},
    error::ApiResult,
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

#[derive(Debug, Deserialize)]
pub struct RevokeRequest {
    pub token: String,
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
            username: identity.username,
            redirect_uri: payload.redirect_uri.clone(),
            scope: scopes.join(" "),
            code_challenge: payload.code_challenge,
            code_challenge_method: payload.code_challenge_method,
            nonce: payload.nonce,
            expires_at: Utc::now() + Duration::minutes(5),
        })
        .await?;
    Ok(Json(AuthorizeResponse {
        code,
        redirect_uri: payload.redirect_uri,
        state: payload.state,
    }))
}

pub async fn token(
    State(state): State<AppState>,
    Json(payload): Json<TokenRequest>,
) -> ApiResult<Json<TokenResponse>> {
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
    let ttl = 3600i64;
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

    Ok(Json(serde_json::json!({
        "sub": token.username,
        "email": token.username,
        "scope": token.scope,
    })))
}

pub async fn revoke(
    State(state): State<AppState>,
    Json(payload): Json<RevokeRequest>,
) -> ApiResult<StatusCode> {
    let _ = state
        .repo
        .revoke_oauth2_token_by_hash(&hash_token(&payload.token))
        .await?;
    Ok(StatusCode::OK)
}
