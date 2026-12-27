//! RFC 6749 OAuth2 Authorization Code + PKCE (RFC 7636) + OIDC EdDSA JWT provider.

use base64::{engine::general_purpose::URL_SAFE_NO_PAD as B64URL, Engine as _};
use chrono::Utc;
use ed25519_dalek::{Signer, SigningKey};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::core::error::{MailoxError, Result};

/// OIDC / OAuth2 JWT signer holding an Ed25519 signing key and key ID (`kid`).
#[derive(Clone)]
pub struct OidcKeyMaterial {
    pub kid: String,
    signing_key: SigningKey,
}

impl OidcKeyMaterial {
    /// Generate a fresh Ed25519 OIDC signing keypair.
    pub fn generate() -> Self {
        let signing_key = SigningKey::generate(&mut rsa::rand_core::UnwrapErr(getrandom::SysRng));
        Self::from_signing_key(signing_key)
    }

    fn from_signing_key(signing_key: SigningKey) -> Self {
        let digest = Sha256::digest(signing_key.verifying_key().as_bytes());
        let kid = hex::encode(&digest[..8]);
        Self { kid, signing_key }
    }

    /// Load the signing key from `path` (base64 32-byte seed), creating
    /// it mode 0600 on first use, so the published JWKS and previously
    /// issued ID tokens survive restarts. Without a configured path
    /// the caller falls back to [`Self::generate`] and must warn that
    /// tokens will not verify across restarts.
    pub fn load_or_create(path: &std::path::Path) -> Result<Self> {
        use base64::{engine::general_purpose::STANDARD, Engine as _};
        if let Ok(raw) = std::fs::read_to_string(path) {
            let seed = STANDARD.decode(raw.trim()).map_err(|_| {
                MailoxError::Config(format!(
                    "OIDC signing key file '{}' is not base64",
                    path.display()
                ))
            })?;
            let seed_arr: [u8; 32] = seed.try_into().map_err(|_| {
                MailoxError::Config(format!(
                    "OIDC signing key file '{}' must hold a 32-byte seed",
                    path.display()
                ))
            })?;
            return Ok(Self::from_signing_key(SigningKey::from_bytes(&seed_arr)));
        }
        let key = Self::generate();
        if let Some(parent) = path.parent() {
            if !parent.as_os_str().is_empty() {
                std::fs::create_dir_all(parent).map_err(|e| {
                    MailoxError::Config(format!("cannot create OIDC key dir: {e}"))
                })?;
            }
        }
        std::fs::write(path, STANDARD.encode(key.signing_key.to_bytes())).map_err(|e| {
            MailoxError::Config(format!(
                "cannot write OIDC signing key '{}': {e}",
                path.display()
            ))
        })?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600));
        }
        Ok(key)
    }

    /// Return the RFC 7517 JWKS JSON document advertising the Ed25519 public key.
    pub fn jwks(&self) -> serde_json::Value {
        let x = B64URL.encode(self.signing_key.verifying_key().as_bytes());
        serde_json::json!({
            "keys": [{
                "kty": "OKP",
                "crv": "Ed25519",
                "alg": "EdDSA",
                "use": "sig",
                "kid": self.kid,
                "x": x,
            }]
        })
    }

    /// Sign an OIDC ID token as a compact JWS (`header.payload.signature`) with `alg: EdDSA`.
    pub fn sign_id_token(&self, claims: &OidcIdTokenClaims) -> Result<String> {
        let header = serde_json::json!({
            "alg": "EdDSA",
            "typ": "JWT",
            "kid": self.kid,
        });
        let header_json = serde_json::to_vec(&header)
            .map_err(|e| MailoxError::Internal(format!("JWT header serialize failed: {e}")))?;
        let claims_json = serde_json::to_vec(claims)
            .map_err(|e| MailoxError::Internal(format!("JWT claims serialize failed: {e}")))?;

        let signing_input = format!(
            "{}.{}",
            B64URL.encode(header_json),
            B64URL.encode(claims_json)
        );
        let sig = self.signing_key.sign(signing_input.as_bytes());
        Ok(format!("{signing_input}.{}", B64URL.encode(sig.to_bytes())))
    }
}

/// Standard OpenID Connect ID Token claims.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OidcIdTokenClaims {
    pub iss: String,
    pub sub: String,
    pub aud: String,
    pub exp: i64,
    pub iat: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub nonce: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub email: Option<String>,
}

/// Build the OpenID Connect Discovery document (`/.well-known/openid-configuration`).
pub fn build_openid_configuration(issuer: &str) -> serde_json::Value {
    let base = issuer.trim_end_matches('/');
    serde_json::json!({
        "issuer": base,
        "authorization_endpoint": format!("{base}/oauth2/authorize"),
        "token_endpoint": format!("{base}/oauth2/token"),
        "userinfo_endpoint": format!("{base}/oauth2/userinfo"),
        "revocation_endpoint": format!("{base}/oauth2/revoke"),
        "jwks_uri": format!("{base}/.well-known/jwks.json"),
        "response_types_supported": ["code"],
        "grant_types_supported": ["authorization_code", "refresh_token"],
        "id_token_signing_alg_values_supported": ["EdDSA"],
        "code_challenge_methods_supported": ["S256", "plain"],
        "scopes_supported": ["openid", "profile", "email", "mailox.read", "mailox.write"],
        "token_endpoint_auth_methods_supported": ["client_secret_post", "client_secret_basic", "none"],
        "claims_supported": ["iss", "sub", "aud", "exp", "iat", "nonce", "email", "email_verified", "name", "preferred_username"],
        "response_modes_supported": ["query"],
        "subject_types_supported": ["public"],
    })
}

/// Verify an RFC 7636 PKCE `code_verifier` against the stored `code_challenge` and method.
pub fn verify_pkce(
    code_verifier: &str,
    code_challenge: &str,
    method: Option<&str>,
) -> Result<bool> {
    if code_verifier.len() < 43 || code_verifier.len() > 128 {
        return Err(MailoxError::Validation(
            "PKCE code_verifier length must be between 43 and 128 characters".into(),
        ));
    }
    match method.unwrap_or("plain") {
        "S256" => {
            let digest = Sha256::digest(code_verifier.as_bytes());
            let computed = B64URL.encode(digest);
            Ok(computed == code_challenge)
        }
        "plain" => Ok(code_verifier == code_challenge),
        other => Err(MailoxError::Validation(format!(
            "unsupported PKCE code_challenge_method: '{other}'"
        ))),
    }
}

/// Build standard ID token claims valid for `ttl_secs`.
pub fn make_id_token_claims(
    issuer: &str,
    username: &str,
    client_id: &str,
    nonce: Option<String>,
    ttl_secs: i64,
) -> OidcIdTokenClaims {
    let now = Utc::now().timestamp();
    OidcIdTokenClaims {
        iss: issuer.trim_end_matches('/').to_string(),
        sub: username.to_string(),
        aud: client_id.to_string(),
        exp: now + ttl_secs,
        iat: now,
        nonce,
        email: username.contains('@').then(|| username.to_string()),
    }
}


/// Parse an `application/x-www-form-urlencoded` body into pairs.
/// OAuth2 token/revocation endpoints must accept this encoding
/// (RFC 6749 §4.1.3); JSON is also accepted for panel convenience.
pub fn parse_form_body(body: &[u8]) -> Vec<(String, String)> {
    let text = String::from_utf8_lossy(body);
    text.split('&')
        .filter(|pair| !pair.is_empty())
        .map(|pair| {
            let (key, value) = pair.split_once('=').unwrap_or((pair, ""));
            (percent_decode(key), percent_decode(value))
        })
        .collect()
}

fn percent_decode(value: &str) -> String {
    let bytes = value.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'+' => {
                out.push(b' ');
                i += 1;
            }
            b'%' if i + 2 < bytes.len() => {
                if let Ok(byte) = u8::from_str_radix(&value[i + 1..i + 3], 16) {
                    out.push(byte);
                    i += 3;
                } else {
                    out.push(bytes[i]);
                    i += 1;
                }
            }
            byte => {
                out.push(byte);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pkce_s256_and_oidc_jwt_sign_work() {
        let verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk-extra-entropy-12345";
        let challenge = B64URL.encode(Sha256::digest(verifier.as_bytes()));
        assert!(verify_pkce(verifier, &challenge, Some("S256")).expect("pkce s256"));
        assert!(!verify_pkce(verifier, "wrong-challenge", Some("S256")).expect("pkce mismatch"));

        let keys = OidcKeyMaterial::generate();
        let claims = make_id_token_claims(
            "https://mail.example.com",
            "alice@example.com",
            "webmail-client",
            Some("n-123".into()),
            3600,
        );
        let jwt = keys.sign_id_token(&claims).expect("jwt");
        assert_eq!(jwt.split('.').count(), 3);
        let jwks = keys.jwks();
        assert_eq!(jwks["keys"][0]["alg"], "EdDSA");
    }

    #[test]
    fn signing_key_persists_across_loads() {
        let tmp = tempfile::tempdir().expect("tempdir");
        let path = tmp.path().join("oidc-key.b64");
        let first = OidcKeyMaterial::load_or_create(&path).expect("create");
        let second = OidcKeyMaterial::load_or_create(&path).expect("load");
        assert_eq!(first.kid, second.kid);
        assert_eq!(first.jwks(), second.jwks());
    }

    #[test]
    fn form_body_parsing() {
        let pairs = parse_form_body(b"grant_type=authorization_code&code=a%2Bb+c&empty=");
        assert_eq!(pairs[0], ("grant_type".into(), "authorization_code".into()));
        assert_eq!(pairs[1], ("code".into(), "a+b c".into()));
        assert_eq!(pairs[2], ("empty".into(), String::new()));
    }
}
