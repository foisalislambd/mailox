//! RFC 6238 TOTP and WebAuthn/FIDO2 2FA enrollment and verification endpoints.

use crate::core::{
    models::{TotpEnrollment, WebAuthnCredential},
    totp::{
        build_otpauth_uri, generate_recovery_codes, generate_totp_secret,
        generate_webauthn_challenge, verify_totp, verify_webauthn_ed25519_assertion,
    },
    MailoxError,
};
use axum::{extract::State, http::StatusCode, Json};
use chrono::Utc;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::api::{auth::AuthenticatedAdmin, error::ApiResult, state::AppState};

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

#[derive(Debug, Serialize)]
pub struct WebAuthnChallengeResponse {
    pub username: String,
    pub rp_id: String,
    pub challenge: String,
}

#[derive(Debug, Deserialize)]
pub struct WebAuthnRegisterFinishRequest {
    pub username: String,
    pub credential_id: String,
    pub public_key_b64: String,
    #[serde(default)]
    pub label: String,
}

#[derive(Debug, Deserialize)]
pub struct WebAuthnAuthFinishRequest {
    pub username: String,
    pub credential_id: String,
    pub signature_b64: String,
    pub sign_count: u32,
}

#[derive(Debug, Serialize)]
pub struct WebAuthnAuthFinishResponse {
    pub verified: bool,
    pub sign_count: u32,
}

pub async fn totp_enroll(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Json(payload): Json<TotpEnrollRequest>,
) -> ApiResult<(StatusCode, Json<TotpEnrollResponse>)> {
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
    Json(payload): Json<TotpVerifyRequest>,
) -> ApiResult<Json<TotpVerifyResponse>> {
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
    Json(payload): Json<TotpDeleteRequest>,
) -> ApiResult<StatusCode> {
    admin.require_write()?;
    let deleted = state.repo.delete_totp(&payload.username).await?;
    if !deleted {
        return Err(MailoxError::NotFound("TOTP enrollment not found".into()).into());
    }
    Ok(StatusCode::NO_CONTENT)
}

pub async fn webauthn_register_start(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Json(payload): Json<WebAuthnStartRequest>,
) -> ApiResult<Json<WebAuthnChallengeResponse>> {
    admin.require_write()?;
    let challenge = generate_webauthn_challenge();
    if let Ok(mut guard) = state.webauthn_challenges.write() {
        guard.insert(payload.username.clone(), challenge.clone());
    }
    Ok(Json(WebAuthnChallengeResponse {
        username: payload.username,
        rp_id: state.config.server.hostname.clone(),
        challenge,
    }))
}

pub async fn webauthn_register_finish(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Json(payload): Json<WebAuthnRegisterFinishRequest>,
) -> ApiResult<(StatusCode, Json<WebAuthnCredential>)> {
    admin.require_write()?;
    let had_challenge = state
        .webauthn_challenges
        .write()
        .ok()
        .and_then(|mut g| g.remove(&payload.username))
        .is_some();
    if !had_challenge {
        return Err(
            MailoxError::Validation("no pending WebAuthn registration challenge".into()).into(),
        );
    }
    let cred = WebAuthnCredential {
        id: Uuid::new_v4(),
        username: payload.username,
        credential_id: payload.credential_id,
        public_key_b64: payload.public_key_b64,
        label: payload.label,
        sign_count: 0,
        created_at: Utc::now(),
    };
    let saved = state.repo.save_webauthn_credential(cred).await?;
    Ok((StatusCode::CREATED, Json(saved)))
}

pub async fn webauthn_auth_start(
    _admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Json(payload): Json<WebAuthnStartRequest>,
) -> ApiResult<Json<WebAuthnChallengeResponse>> {
    let challenge = generate_webauthn_challenge();
    if let Ok(mut guard) = state.webauthn_challenges.write() {
        guard.insert(payload.username.clone(), challenge.clone());
    }
    Ok(Json(WebAuthnChallengeResponse {
        username: payload.username,
        rp_id: state.config.server.hostname.clone(),
        challenge,
    }))
}

pub async fn webauthn_auth_finish(
    _admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Json(payload): Json<WebAuthnAuthFinishRequest>,
) -> ApiResult<Json<WebAuthnAuthFinishResponse>> {
    let challenge = state
        .webauthn_challenges
        .write()
        .ok()
        .and_then(|mut g| g.remove(&payload.username))
        .ok_or_else(|| MailoxError::Validation("no pending WebAuthn auth challenge".into()))?;
    let creds = state
        .repo
        .list_webauthn_credentials(&payload.username)
        .await?;
    let cred = creds
        .into_iter()
        .find(|c| c.credential_id == payload.credential_id)
        .ok_or_else(|| MailoxError::NotFound("WebAuthn credential not found".into()))?;

    let valid = verify_webauthn_ed25519_assertion(
        &cred.public_key_b64,
        &challenge,
        &payload.signature_b64,
        cred.sign_count,
        payload.sign_count,
    )?;
    if valid {
        let _ = state
            .repo
            .update_webauthn_sign_count(&cred.credential_id, payload.sign_count)
            .await;
    }
    Ok(Json(WebAuthnAuthFinishResponse {
        verified: valid,
        sign_count: payload.sign_count,
    }))
}
