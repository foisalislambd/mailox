//! RFC 6238 TOTP and WebAuthn/FIDO2 2FA enrollment and verification endpoints.

use crate::core::{
    models::{TotpEnrollment, WebAuthnCredential},
    totp::{
        build_otpauth_uri, generate_recovery_codes, generate_totp_secret,
        generate_webauthn_challenge, verify_totp,
    },
    webauthn::{b64url_decode, verify_assertion, verify_registration},
    MailoxError,
};
use axum::{
    extract::State,
    http::{HeaderMap, StatusCode},
    Json,
};
use chrono::Utc;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::api::{
    auth::{reject_if_impersonated, AuthenticatedAdmin},
    error::ApiResult,
    state::AppState,
};

#[derive(Debug, Deserialize)]
pub struct TotpEnrollRequest {
    pub username: String,
}

#[derive(Debug, Serialize)]
pub struct TotpEnrollResponse {
    pub username: String,
    pub secret_base32: String,
    pub otpauth_uri: String,
    pub recovery_codes: Vec<String>,
}

#[derive(Debug, Deserialize)]
pub struct TotpVerifyRequest {
    pub username: String,
    pub code: String,
}

#[derive(Debug, Serialize)]
pub struct TotpVerifyResponse {
    pub verified: bool,
}

#[derive(Debug, Deserialize)]
pub struct TotpDeleteRequest {
    pub username: String,
}

#[derive(Debug, Deserialize)]
pub struct WebAuthnStartRequest {
    pub username: String,
}

/// Standard `PublicKeyCredentialCreationOptions` / `...RequestOptions`
/// payload for `navigator.credentials.create/get` (challenge and IDs are
/// base64url; the browser converts them to ArrayBuffers).
#[derive(Debug, Serialize)]
pub struct WebAuthnOptionsResponse {
    pub username: String,
    pub rp_id: String,
    pub rp_name: String,
    pub challenge: String,
    pub user_id: String,
    pub user_name: String,
    pub pub_key_cred_params: Vec<PubKeyCredParam>,
    pub exclude_credentials: Vec<CredentialDescriptor>,
    pub allow_credentials: Vec<CredentialDescriptor>,
    pub user_verification: String,
    pub attestation: String,
    pub timeout_ms: u64,
}

#[derive(Debug, Serialize)]
pub struct PubKeyCredParam {
    #[serde(rename = "type")]
    pub kind: String,
    pub alg: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct CredentialDescriptor {
    #[serde(rename = "type")]
    pub kind: String,
    pub id: String,
}

#[derive(Debug, Deserialize)]
pub struct WebAuthnRegisterFinishRequest {
    pub username: String,
    /// Credential ID from `credential.id` (base64url).
    pub credential_id: String,
    /// `response.clientDataJSON` (base64url).
    pub client_data_json: String,
    /// `response.attestationObject` (base64url).
    pub attestation_object: String,
    #[serde(default)]
    pub label: String,
}

#[derive(Debug, Deserialize)]
pub struct WebAuthnAuthFinishRequest {
    pub username: String,
    pub credential_id: String,
    pub client_data_json: String,
    /// `response.authenticatorData` (base64url).
    pub authenticator_data: String,
    /// `response.signature` (base64url).
    pub signature: String,
}

#[derive(Debug, Serialize)]
pub struct WebAuthnAuthFinishResponse {
    pub verified: bool,
    pub sign_count: u32,
    pub user_verified: bool,
}

pub async fn totp_enroll(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<TotpEnrollRequest>,
) -> ApiResult<(StatusCode, Json<TotpEnrollResponse>)> {
    reject_if_impersonated(&state, &headers, "two-factor enrollment").await?;
    admin.require_write()?;
    let secret = generate_totp_secret();
    let (recovery_codes, recovery_hashes) = generate_recovery_codes(8);
    let uri = build_otpauth_uri("Mailox", &payload.username, &secret);
    state
        .repo
        .upsert_totp(TotpEnrollment {
            username: payload.username.clone(),
            secret_base32: secret.clone(),
            verified: false,
            recovery_code_hashes: recovery_hashes,
            created_at: Utc::now(),
        })
        .await?;
    Ok((
        StatusCode::CREATED,
        Json(TotpEnrollResponse {
            username: payload.username,
            secret_base32: secret,
            otpauth_uri: uri,
            recovery_codes,
        }),
    ))
}

pub async fn totp_verify(
    _admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<TotpVerifyRequest>,
) -> ApiResult<Json<TotpVerifyResponse>> {
    reject_if_impersonated(&state, &headers, "two-factor changes").await?;
    let mut enrollment = state
        .repo
        .get_totp(&payload.username)
        .await?
        .ok_or_else(|| {
            MailoxError::NotFound(format!("TOTP not enrolled for '{}'", payload.username))
        })?;
    let now = Utc::now().timestamp().max(0) as u64;
    let valid = verify_totp(&enrollment.secret_base32, &payload.code, now, 1)?;
    if valid && !enrollment.verified {
        enrollment.verified = true;
        let _ = state.repo.upsert_totp(enrollment).await;
    }
    Ok(Json(TotpVerifyResponse { verified: valid }))
}

pub async fn totp_delete(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<TotpDeleteRequest>,
) -> ApiResult<StatusCode> {
    reject_if_impersonated(&state, &headers, "two-factor changes").await?;
    admin.require_write()?;
    let deleted = state.repo.delete_totp(&payload.username).await?;
    if !deleted {
        return Err(MailoxError::NotFound("TOTP enrollment not found".into()).into());
    }
    Ok(StatusCode::NO_CONTENT)
}

fn allowed_origins(state: &AppState) -> Vec<String> {
    let mut origins = vec![state
        .config
        .server
        .public_url
        .trim_end_matches('/')
        .to_string()];
    // Local development origins (browsers treat localhost as secure context).
    origins.push("http://localhost:8080".into());
    origins.push("http://127.0.0.1:8080".into());
    origins
}

fn options_response(
    state: &AppState,
    username: &str,
    challenge: String,
    existing: Vec<CredentialDescriptor>,
    for_registration: bool,
) -> WebAuthnOptionsResponse {
    WebAuthnOptionsResponse {
        username: username.to_string(),
        rp_id: state.config.server.hostname.clone(),
        rp_name: state.config.server.display_name.clone(),
        challenge,
        user_id: crate::core::webauthn::b64url_encode(username.as_bytes()),
        user_name: username.to_string(),
        pub_key_cred_params: vec![
            PubKeyCredParam {
                kind: "public-key".into(),
                alg: -7,
            },
            PubKeyCredParam {
                kind: "public-key".into(),
                alg: -8,
            },
            PubKeyCredParam {
                kind: "public-key".into(),
                alg: -257,
            },
        ],
        exclude_credentials: if for_registration {
            existing.clone()
        } else {
            Vec::new()
        },
        allow_credentials: if for_registration {
            Vec::new()
        } else {
            existing
        },
        user_verification: "preferred".into(),
        attestation: "none".into(),
        timeout_ms: 60_000,
    }
}

async fn credential_descriptors(state: &AppState, username: &str) -> Vec<CredentialDescriptor> {
    state
        .repo
        .list_webauthn_credentials(username)
        .await
        .unwrap_or_default()
        .into_iter()
        .map(|c| CredentialDescriptor {
            kind: "public-key".into(),
            id: c.credential_id,
        })
        .collect()
}

fn take_challenge(
    state: &AppState,
    username: &str,
    kind: &str,
) -> Result<String, crate::api::error::ApiError> {
    let key = format!("{kind}:{username}");
    state
        .webauthn_challenges
        .write()
        .ok()
        .and_then(|mut g| g.remove(&key))
        .ok_or_else(|| {
            MailoxError::Validation(format!("no pending WebAuthn {kind} challenge")).into()
        })
}

fn store_challenge(state: &AppState, username: &str, kind: &str, challenge: &str) {
    if let Ok(mut guard) = state.webauthn_challenges.write() {
        guard.insert(format!("{kind}:{username}"), challenge.to_string());
    }
}

pub async fn webauthn_register_start(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<WebAuthnStartRequest>,
) -> ApiResult<Json<WebAuthnOptionsResponse>> {
    reject_if_impersonated(&state, &headers, "two-factor enrollment").await?;
    admin.require_write()?;
    let challenge = generate_webauthn_challenge();
    store_challenge(&state, &payload.username, "register", &challenge);
    let existing = credential_descriptors(&state, &payload.username).await;
    Ok(Json(options_response(
        &state,
        &payload.username,
        challenge,
        existing,
        true,
    )))
}

pub async fn webauthn_register_finish(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<WebAuthnRegisterFinishRequest>,
) -> ApiResult<(StatusCode, Json<WebAuthnCredential>)> {
    reject_if_impersonated(&state, &headers, "two-factor enrollment").await?;
    admin.require_write()?;
    let challenge = take_challenge(&state, &payload.username, "register")?;
    let outcome = verify_registration(
        &b64url_decode(&payload.attestation_object)?,
        &b64url_decode(&payload.client_data_json)?,
        &challenge,
        &state.config.server.hostname,
        &allowed_origins(&state),
        false,
    )?;
    if outcome.credential_id_b64 != payload.credential_id.trim() {
        return Err(MailoxError::Validation(
            "credential_id does not match attested credential".into(),
        )
        .into());
    }
    let cred = WebAuthnCredential {
        id: Uuid::new_v4(),
        username: payload.username,
        credential_id: outcome.credential_id_b64,
        // COSE public key CBOR (base64url) — real WebAuthn key material.
        public_key_b64: outcome.cose_public_key_b64,
        label: payload.label,
        sign_count: outcome.sign_count,
        created_at: Utc::now(),
    };
    let saved = state.repo.save_webauthn_credential(cred).await?;
    Ok((StatusCode::CREATED, Json(saved)))
}

pub async fn webauthn_auth_start(
    _admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<WebAuthnStartRequest>,
) -> ApiResult<Json<WebAuthnOptionsResponse>> {
    reject_if_impersonated(&state, &headers, "two-factor changes").await?;
    let challenge = generate_webauthn_challenge();
    store_challenge(&state, &payload.username, "auth", &challenge);
    let existing = credential_descriptors(&state, &payload.username).await;
    Ok(Json(options_response(
        &state,
        &payload.username,
        challenge,
        existing,
        false,
    )))
}

pub async fn webauthn_auth_finish(
    _admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<WebAuthnAuthFinishRequest>,
) -> ApiResult<Json<WebAuthnAuthFinishResponse>> {
    reject_if_impersonated(&state, &headers, "two-factor changes").await?;
    let challenge = take_challenge(&state, &payload.username, "auth")?;
    let creds = state
        .repo
        .list_webauthn_credentials(&payload.username)
        .await?;
    let cred = creds
        .into_iter()
        .find(|c| c.credential_id == payload.credential_id.trim())
        .ok_or_else(|| MailoxError::NotFound("WebAuthn credential not found".into()))?;
    let outcome = verify_assertion(
        &cred.public_key_b64,
        &b64url_decode(&payload.authenticator_data)?,
        &b64url_decode(&payload.client_data_json)?,
        &b64url_decode(&payload.signature)?,
        &challenge,
        &state.config.server.hostname,
        &allowed_origins(&state),
        cred.sign_count,
        false,
    )?;
    let _ = state
        .repo
        .update_webauthn_sign_count(&cred.credential_id, outcome.sign_count)
        .await;
    Ok(Json(WebAuthnAuthFinishResponse {
        verified: true,
        sign_count: outcome.sign_count,
        user_verified: outcome.user_verified,
    }))
}
