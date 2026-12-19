use argon2::{
    password_hash::{rand_core::OsRng, PasswordHash, PasswordHasher, PasswordVerifier, SaltString},
    Algorithm, Argon2, Params, Version,
};
use rand::RngCore;
use sha2::{Digest, Sha256};

use crate::core::error::{MailoxError, Result};

/// Hash a plaintext password using Argon2id (RFC 9106 recommended parameters).
pub fn hash_password(password: &str) -> Result<String> {
    if password.len() < 8 {
        return Err(MailoxError::Validation(
            "password must be at least 8 characters long".into(),
        ));
    }
    let salt = SaltString::generate(&mut OsRng);
    let argon2 = Argon2::new(Algorithm::Argon2id, Version::V0x13, Params::default());
    argon2
        .hash_password(password.as_bytes(), &salt)
        .map(|h| h.to_string())
        .map_err(|e| MailoxError::Internal(format!("password hashing failed: {e}")))
}

/// Verify a plaintext password against a stored Argon2id PHC hash string.
pub fn verify_password(password: &str, phc_hash: &str) -> Result<bool> {
    let parsed = PasswordHash::new(phc_hash)
        .map_err(|e| MailoxError::Internal(format!("invalid password hash format: {e}")))?;
    let argon2 = Argon2::default();
    Ok(argon2.verify_password(password.as_bytes(), &parsed).is_ok())
}

/// Compute a hex-encoded SHA-256 digest (used for storing API keys and session tokens).
pub fn hash_token(token: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(token.as_bytes());
    hex::encode(hasher.finalize())
}

/// Generate a cryptographically secure random bearer token with a prefix.
pub fn generate_token(prefix: &str) -> String {
    let mut bytes = [0u8; 32];
    rand::rngs::OsRng.fill_bytes(&mut bytes);
    format!("{prefix}_{}", hex::encode(bytes))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn argon2id_hash_and_verify_roundtrip() {
        let hash = hash_password("SuperSecretPass!2026").expect("hash succeeds");
        assert!(hash.starts_with("$argon2id$"));
        assert!(verify_password("SuperSecretPass!2026", &hash).expect("verify"));
        assert!(!verify_password("WrongPassword123", &hash).expect("verify"));
    }

    #[test]
    fn short_password_is_rejected() {
        assert!(hash_password("short").is_err());
    }

    #[test]
    fn token_hashing_is_deterministic() {
        let tok = generate_token("mx");
        assert!(tok.starts_with("mx_"));
        assert_eq!(hash_token(&tok), hash_token(&tok));
        assert_ne!(hash_token(&tok), hash_token("mx_other"));
    }
}
