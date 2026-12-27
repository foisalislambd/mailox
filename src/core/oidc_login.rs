//! OIDC relying-party login (external IdP: Keycloak, Authentik, …).
//!
//! Authorization Code flow with PKCE (S256) against the issuer's
//! discovery document. ID tokens are verified against the issuer JWKS
//! for RS256, ES256, and EdDSA; `iss`, `aud`, `exp`, and `nonce` are
//! all checked. Anything else is rejected — there is no "skip
//! verification" mode.

use base64::{engine::general_purpose::URL_SAFE_NO_PAD as B64URL, Engine as _};
use serde::Deserialize;
use sha2::{Digest, Sha256};

use crate::core::{
    config::OidcLoginConfig,
    error::{MailoxError, Result},
    ldap::ExternalIdentity,
};

#[derive(Debug, Clone, Deserialize)]
pub struct DiscoveryDocument {
    pub issuer: String,
    pub authorization_endpoint: String,
    pub token_endpoint: String,
    pub jwks_uri: String,
    #[serde(default)]
    pub userinfo_endpoint: Option<String>,
}

#[derive(Debug, Deserialize)]
struct TokenResponse {
    id_token: String,
    #[serde(default)]
    #[allow(dead_code)]
    access_token: Option<String>,
}

fn http_client() -> Result<reqwest::Client> {
    reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(15))
        .build()
        .map_err(|e| MailoxError::Internal(format!("OIDC HTTP client: {e}")))
}

/// Fetch and sanity-check the issuer discovery document. The returned
/// `issuer` must match the configured issuer (trailing slash aside) —
/// a discovery document pointing elsewhere is a misconfiguration or
/// an attack, never silently followed.
pub async fn fetch_discovery(cfg: &OidcLoginConfig) -> Result<DiscoveryDocument> {
    let issuer = cfg.issuer.trim().trim_end_matches('/');
    let url = format!("{issuer}/.well-known/openid-configuration");
    let doc: DiscoveryDocument = http_client()?
        .get(&url)
        .send()
        .await
        .map_err(|e| MailoxError::Internal(format!("OIDC discovery fetch failed: {e}")))?
        .error_for_status()
        .map_err(|e| MailoxError::Internal(format!("OIDC discovery fetch failed: {e}")))?
        .json()
        .await
        .map_err(|e| MailoxError::Internal(format!("OIDC discovery parse failed: {e}")))?;
    if doc.issuer.trim_end_matches('/') != issuer {
        return Err(MailoxError::Internal(format!(
            "OIDC discovery issuer '{}' does not match configured issuer '{issuer}'",
            doc.issuer
        )));
    }
    Ok(doc)
}

/// Generate a PKCE verifier + S256 challenge pair.
pub fn pkce_pair() -> (String, String) {
    use rand::RngCore;
    let mut bytes = [0u8; 32];
    rand::rngs::OsRng.fill_bytes(&mut bytes);
    let verifier = B64URL.encode(bytes);
    let challenge = B64URL.encode(Sha256::digest(verifier.as_bytes()));
    (verifier, challenge)
}

/// Random URL-safe token (state / nonce).
pub fn random_token() -> String {
    use rand::RngCore;
    let mut bytes = [0u8; 24];
    rand::rngs::OsRng.fill_bytes(&mut bytes);
    B64URL.encode(bytes)
}

/// Build the authorization redirect URL for the browser.
pub fn authorization_url(
    cfg: &OidcLoginConfig,
    discovery: &DiscoveryDocument,
    redirect_uri: &str,
    state: &str,
    nonce: &str,
    code_challenge: &str,
) -> String {
    let params = [
        ("response_type", "code"),
        ("client_id", cfg.client_id.as_str()),
        ("redirect_uri", redirect_uri),
        ("scope", cfg.scopes.as_str()),
        ("state", state),
        ("nonce", nonce),
        ("code_challenge", code_challenge),
        ("code_challenge_method", "S256"),
    ];
    let query: Vec<String> = params
        .iter()
        .map(|(k, v)| format!("{k}={}", percent_encode(v)))
        .collect();
    let sep = if discovery.authorization_endpoint.contains('?') {
        "&"
    } else {
        "?"
    };
    format!(
        "{}{sep}{}",
        discovery.authorization_endpoint,
        query.join("&")
    )
}

fn percent_encode(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for byte in value.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(byte as char)
            }
            _ => out.push_str(&format!("%{byte:02X}")),
        }
    }
    out
}

/// Exchange an authorization code and verify the ID token, returning
/// the external identity. `expected_nonce` must match the token.
pub async fn exchange_code(
    cfg: &OidcLoginConfig,
    discovery: &DiscoveryDocument,
    code: &str,
    redirect_uri: &str,
    code_verifier: &str,
    expected_nonce: &str,
) -> Result<ExternalIdentity> {
    let mut form: Vec<(&str, &str)> = vec![
        ("grant_type", "authorization_code"),
        ("code", code),
        ("redirect_uri", redirect_uri),
        ("client_id", cfg.client_id.as_str()),
        ("code_verifier", code_verifier),
    ];
    if let Some(secret) = cfg.client_secret.as_deref().filter(|s| !s.is_empty()) {
        form.push(("client_secret", secret));
    }
    let tokens: TokenResponse = http_client()?
        .post(&discovery.token_endpoint)
        .form(&form)
        .send()
        .await
        .map_err(|e| MailoxError::Internal(format!("OIDC token exchange failed: {e}")))?
        .error_for_status()
        .map_err(|e| MailoxError::Unauthorized(format!("OIDC token exchange rejected: {e}")))?
        .json()
        .await
        .map_err(|e| MailoxError::Internal(format!("OIDC token response parse failed: {e}")))?;

    let jwks: serde_json::Value = http_client()?
        .get(&discovery.jwks_uri)
        .send()
        .await
        .map_err(|e| MailoxError::Internal(format!("OIDC JWKS fetch failed: {e}")))?
        .error_for_status()
        .map_err(|e| MailoxError::Internal(format!("OIDC JWKS fetch failed: {e}")))?
        .json()
        .await
        .map_err(|e| MailoxError::Internal(format!("OIDC JWKS parse failed: {e}")))?;

    let claims = verify_id_token(
        &tokens.id_token,
        &jwks,
        cfg.issuer.trim().trim_end_matches('/'),
        &cfg.client_id,
        expected_nonce,
        chrono::Utc::now().timestamp(),
    )?;
    identity_from_claims(cfg, &claims)
}

fn boxed_uint_from_be_bytes(bytes: &[u8]) -> rsa::BoxedUint {
    let mut words = Vec::with_capacity(bytes.len().div_ceil(8));
    for chunk in bytes.rchunks(8) {
        let mut word = 0u64;
        for &byte in chunk {
            word = (word << 8) | u64::from(byte);
        }
        words.push(word);
    }
    if words.is_empty() {
        words.push(0);
    }
    rsa::BoxedUint::from_words(words)
}

fn identity_from_claims(
    cfg: &OidcLoginConfig,
    claims: &serde_json::Value,
) -> Result<ExternalIdentity> {
    let email = claims
        .get(&cfg.email_claim)
        .and_then(serde_json::Value::as_str)
        .map(|e| e.trim().to_ascii_lowercase())
        .filter(|e| e.contains('@'))
        .ok_or_else(|| {
            MailoxError::Unauthorized(format!(
                "OIDC ID token has no usable '{}' claim",
                cfg.email_claim
            ))
        })?;
    // An explicitly unverified email must not claim a mailbox.
    if claims
        .get("email_verified")
        .and_then(serde_json::Value::as_bool)
        == Some(false)
        && cfg.email_claim == "email"
    {
        return Err(MailoxError::Unauthorized(
            "OIDC email is not verified at the identity provider".into(),
        ));
    }
    let groups = cfg
        .groups_claim
        .as_ref()
        .and_then(|claim| claims.get(claim))
        .map(|value| match value {
            serde_json::Value::Array(items) => items
                .iter()
                .filter_map(|v| v.as_str().map(str::to_string))
                .collect(),
            serde_json::Value::String(single) => vec![single.clone()],
            _ => Vec::new(),
        })
        .unwrap_or_default();
    Ok(ExternalIdentity {
        email,
        display_name: claims
            .get(&cfg.name_claim)
            .and_then(serde_json::Value::as_str)
            .unwrap_or_default()
            .to_string(),
        groups,
        subject: claims
            .get("sub")
            .and_then(serde_json::Value::as_str)
            .unwrap_or_default()
            .to_string(),
    })
}

/// Verify an ID token (compact JWS) against a JWKS document and the
/// expected issuer/audience/nonce/expiry. Returns the claims.
pub fn verify_id_token(
    token: &str,
    jwks: &serde_json::Value,
    expected_issuer: &str,
    expected_audience: &str,
    expected_nonce: &str,
    now: i64,
) -> Result<serde_json::Value> {
    let unauthorized = |msg: &str| MailoxError::Unauthorized(format!("OIDC ID token: {msg}"));
    let parts: Vec<&str> = token.split('.').collect();
    if parts.len() != 3 {
        return Err(unauthorized("not a compact JWS"));
    }
    let header: serde_json::Value = serde_json::from_slice(
        &B64URL
            .decode(parts[0])
            .map_err(|_| unauthorized("bad header encoding"))?,
    )
    .map_err(|_| unauthorized("bad header JSON"))?;
    let alg = header
        .get("alg")
        .and_then(serde_json::Value::as_str)
        .ok_or_else(|| unauthorized("missing alg"))?;
    let kid = header.get("kid").and_then(serde_json::Value::as_str);
    let keys = jwks
        .get("keys")
        .and_then(serde_json::Value::as_array)
        .ok_or_else(|| unauthorized("JWKS has no keys"))?;
    let key = keys
        .iter()
        .find(|k| kid.is_none() || k.get("kid").and_then(serde_json::Value::as_str) == kid)
        .ok_or_else(|| unauthorized("no JWKS key matches kid"))?;

    let signing_input = format!("{}.{}", parts[0], parts[1]);
    let signature = B64URL
        .decode(parts[2])
        .map_err(|_| unauthorized("bad signature encoding"))?;
    let jwk_b64 = |field: &str| -> Result<Vec<u8>> {
        let raw = key
            .get(field)
            .and_then(serde_json::Value::as_str)
            .ok_or_else(|| unauthorized("JWKS key missing field"))?;
        B64URL
            .decode(raw)
            .map_err(|_| unauthorized("JWKS key field not base64url"))
    };
    let verified = match alg {
        "EdDSA" => {
            use ed25519_dalek::{Signature, Verifier, VerifyingKey};
            let x = jwk_b64("x")?;
            let key_arr: [u8; 32] = x
                .try_into()
                .map_err(|_| unauthorized("Ed25519 key must be 32 bytes"))?;
            let verifying = VerifyingKey::from_bytes(&key_arr)
                .map_err(|_| unauthorized("invalid Ed25519 key"))?;
            let sig_arr: [u8; 64] = signature
                .try_into()
                .map_err(|_| unauthorized("Ed25519 signature must be 64 bytes"))?;
            verifying
                .verify(signing_input.as_bytes(), &Signature::from_bytes(&sig_arr))
                .is_ok()
        }
        "ES256" => {
            use p256::ecdsa::{signature::Verifier, Signature, VerifyingKey};
            let x = jwk_b64("x")?;
            let y = jwk_b64("y")?;
            if x.len() != 32 || y.len() != 32 {
                return Err(unauthorized("ES256 key coordinates must be 32 bytes"));
            }
            let mut point = vec![0x04];
            point.extend_from_slice(&x);
            point.extend_from_slice(&y);
            let verifying = VerifyingKey::from_sec1_bytes(&point)
                .map_err(|_| unauthorized("invalid ES256 key"))?;
            let sig = Signature::from_slice(&signature)
                .map_err(|_| unauthorized("invalid ES256 signature"))?;
            verifying.verify(signing_input.as_bytes(), &sig).is_ok()
        }
        "RS256" => {
            use rsa::{pkcs1v15::Pkcs1v15Sign, PublicKey};
            let n = jwk_b64("n")?;
            let e = jwk_b64("e")?;
            let public = PublicKey::new(boxed_uint_from_be_bytes(&n), boxed_uint_from_be_bytes(&e))
                .map_err(|_| unauthorized("invalid RSA public key"))?;
            let hashed = Sha256::digest(signing_input.as_bytes());
            public
                .verify(
                    Pkcs1v15Sign::new::<rsa::sha2::Sha256>(),
                    &hashed,
                    &signature,
                )
                .is_ok()
        }
        other => return Err(unauthorized(&format!("unsupported alg '{other}'"))),
    };
    if !verified {
        return Err(unauthorized("signature verification failed"));
    }

    let claims: serde_json::Value = serde_json::from_slice(
        &B64URL
            .decode(parts[1])
            .map_err(|_| unauthorized("bad claims encoding"))?,
    )
    .map_err(|_| unauthorized("bad claims JSON"))?;
    let iss = claims
        .get("iss")
        .and_then(serde_json::Value::as_str)
        .unwrap_or_default();
    if iss.trim_end_matches('/') != expected_issuer {
        return Err(unauthorized("issuer mismatch"));
    }
    let aud_ok = match claims.get("aud") {
        Some(serde_json::Value::String(aud)) => aud == expected_audience,
        Some(serde_json::Value::Array(auds)) => {
            auds.iter().any(|a| a.as_str() == Some(expected_audience))
        }
        _ => false,
    };
    if !aud_ok {
        return Err(unauthorized("audience mismatch"));
    }
    let exp = claims
        .get("exp")
        .and_then(serde_json::Value::as_i64)
        .ok_or_else(|| unauthorized("missing exp"))?;
    if exp <= now {
        return Err(unauthorized("token expired"));
    }
    if !expected_nonce.is_empty()
        && claims.get("nonce").and_then(serde_json::Value::as_str) != Some(expected_nonce)
    {
        return Err(unauthorized("nonce mismatch"));
    }
    Ok(claims)
}

#[cfg(test)]
mod tests {
    use super::*;
    use ed25519_dalek::{Signer, SigningKey};

    fn make_token(key: &SigningKey, claims: serde_json::Value) -> String {
        let header = B64URL.encode(br#"{"alg":"EdDSA","typ":"JWT","kid":"test-1"}"#);
        let payload = B64URL.encode(serde_json::to_vec(&claims).expect("claims"));
        let input = format!("{header}.{payload}");
        let sig = key.sign(input.as_bytes());
        format!("{input}.{}", B64URL.encode(sig.to_bytes()))
    }

    #[test]
    fn id_token_verification_checks_signature_iss_aud_exp_nonce() {
        let key = SigningKey::generate(&mut rsa::rand_core::UnwrapErr(getrandom::SysRng));
        let jwks = serde_json::json!({"keys": [{
            "kty": "OKP", "crv": "Ed25519", "kid": "test-1",
            "x": B64URL.encode(key.verifying_key().as_bytes()),
        }]});
        let now = 1_800_000_000;
        let good = serde_json::json!({
            "iss": "https://idp.example.com", "sub": "u1", "aud": "mailox",
            "exp": now + 600, "nonce": "n-1", "email": "alice@example.com",
        });
        let token = make_token(&key, good.clone());
        let claims = verify_id_token(
            &token,
            &jwks,
            "https://idp.example.com",
            "mailox",
            "n-1",
            now,
        )
        .expect("valid token");
        assert_eq!(claims["email"], "alice@example.com");

        // Tampered payload fails signature.
        let mut bad = good.clone();
        bad["email"] = serde_json::json!("mallory@example.com");
        let header = B64URL.encode(br#"{"alg":"EdDSA","typ":"JWT","kid":"test-1"}"#);
        let forged = format!(
            "{header}.{}.{}",
            B64URL.encode(serde_json::to_vec(&bad).expect("bad")),
            token.rsplit('.').next().expect("sig")
        );
        assert!(verify_id_token(
            &forged,
            &jwks,
            "https://idp.example.com",
            "mailox",
            "n-1",
            now
        )
        .is_err());
        // Wrong nonce / audience / expired all fail.
        assert!(verify_id_token(
            &token,
            &jwks,
            "https://idp.example.com",
            "mailox",
            "nope",
            now
        )
        .is_err());
        assert!(verify_id_token(
            &token,
            &jwks,
            "https://idp.example.com",
            "other",
            "n-1",
            now
        )
        .is_err());
        assert!(verify_id_token(
            &token,
            &jwks,
            "https://idp.example.com",
            "mailox",
            "n-1",
            now + 3600
        )
        .is_err());
    }
}
