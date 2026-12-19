//! RFC 6238 TOTP (HMAC-SHA1, 6-digit, 30s step) and WebAuthn/FIDO2 challenge helpers.

use base64::{engine::general_purpose::URL_SAFE_NO_PAD as B64URL, Engine as _};
use ed25519_dalek::{Signature, Verifier, VerifyingKey};
use hmac::{Hmac, Mac};
use rand::RngCore;
use sha1::Sha1;

use crate::core::{
    error::{MailoxError, Result},
    password::hash_token,
};

type HmacSha1 = Hmac<Sha1>;

const BASE32_ALPHABET: &[u8; 32] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
/// Default TOTP time step in seconds (RFC 6238).
pub const TOTP_PERIOD_SECS: u64 = 30;
/// Default TOTP code length.
pub const TOTP_DIGITS: u32 = 6;

/// Encode bytes as RFC 4648 unpadded Base32.
pub fn base32_encode(data: &[u8]) -> String {
    let mut out = String::with_capacity((data.len() * 8).div_ceil(5));
    let mut buffer: u32 = 0;
    let mut bits_left: u32 = 0;
    for &byte in data {
        buffer = (buffer << 8) | u32::from(byte);
        bits_left += 8;
        while bits_left >= 5 {
            bits_left -= 5;
            let idx = ((buffer >> bits_left) & 0x1f) as usize;
            out.push(char::from(BASE32_ALPHABET[idx]));
        }
    }
    if bits_left > 0 {
        let idx = ((buffer << (5 - bits_left)) & 0x1f) as usize;
        out.push(char::from(BASE32_ALPHABET[idx]));
    }
    out
}

/// Decode RFC 4648 Base32 (case-insensitive, ignores spaces/hyphens/padding).
pub fn base32_decode(encoded: &str) -> Result<Vec<u8>> {
    let mut out = Vec::with_capacity(encoded.len() * 5 / 8);
    let mut buffer: u32 = 0;
    let mut bits_left: u32 = 0;
    for ch in encoded.bytes() {
        if matches!(ch, b'=' | b' ' | b'-' | b'\n' | b'\r') {
            continue;
        }
        let upper = ch.to_ascii_uppercase();
        let val = match upper {
            b'A'..=b'Z' => upper - b'A',
            b'2'..=b'7' => upper - b'2' + 26,
            _ => {
                return Err(MailoxError::Validation(format!(
                    "invalid base32 character: '{}'",
                    char::from(ch)
                )));
            }
        };
        buffer = (buffer << 5) | u32::from(val);
        bits_left += 5;
        if bits_left >= 8 {
            bits_left -= 8;
            out.push(((buffer >> bits_left) & 0xff) as u8);
        }
    }
    Ok(out)
}

/// Generate a fresh 160-bit Base32 TOTP secret.
pub fn generate_totp_secret() -> String {
    let mut bytes = [0u8; 20];
    rand::rngs::OsRng.fill_bytes(&mut bytes);
    base32_encode(&bytes)
}

/// Generate single-use recovery codes and their SHA-256 hashes.
pub fn generate_recovery_codes(count: usize) -> (Vec<String>, Vec<String>) {
    let mut plaintext = Vec::with_capacity(count);
    let mut hashes = Vec::with_capacity(count);
    for _ in 0..count {
        let mut raw = [0u8; 6];
        rand::rngs::OsRng.fill_bytes(&mut raw);
        let hex_code = hex::encode(raw).to_ascii_uppercase();
        let formatted = format!(
            "{}-{}-{}",
            &hex_code[0..4],
            &hex_code[4..8],
            &hex_code[8..12]
        );
        hashes.push(hash_token(&formatted));
        plaintext.push(formatted);
    }
    (plaintext, hashes)
}

/// Build an `otpauth://totp/...` provisioning URI for authenticator apps.
pub fn build_otpauth_uri(issuer: &str, account: &str, secret_base32: &str) -> String {
    format!(
        "otpauth://totp/{issuer}:{account}?secret={secret_base32}&issuer={issuer}&algorithm=SHA1&digits={TOTP_DIGITS}&period={TOTP_PERIOD_SECS}"
    )
}

/// Compute an RFC 6238 TOTP code for a given Base32 secret and Unix timestamp.
pub fn compute_totp(secret_base32: &str, unix_secs: u64) -> Result<String> {
    let key = base32_decode(secret_base32)?;
    let counter = unix_secs / TOTP_PERIOD_SECS;
    let mut mac = HmacSha1::new_from_slice(&key)
        .map_err(|e| MailoxError::Internal(format!("HMAC-SHA1 init failed: {e}")))?;
    mac.update(&counter.to_be_bytes());
    let digest = mac.finalize().into_bytes();

    let offset = usize::from(digest[19] & 0x0f);
    let binary = (u32::from(digest[offset] & 0x7f) << 24)
        | (u32::from(digest[offset + 1]) << 16)
        | (u32::from(digest[offset + 2]) << 8)
        | u32::from(digest[offset + 3]);
    let modulo = 10_u32.pow(TOTP_DIGITS);
    Ok(format!("{:06}", binary % modulo))
}

/// Verify a user-supplied TOTP code allowing `window_steps` drift in either direction.
pub fn verify_totp(
    secret_base32: &str,
    code: &str,
    unix_secs: u64,
    window_steps: i64,
) -> Result<bool> {
    let trimmed = code.trim();
    if trimmed.len() != TOTP_DIGITS as usize || !trimmed.bytes().all(|b| b.is_ascii_digit()) {
        return Ok(false);
    }
    let current_step = (unix_secs / TOTP_PERIOD_SECS) as i64;
    for delta in -window_steps..=window_steps {
        let step = current_step + delta;
        if step < 0 {
            continue;
        }
        let expected = compute_totp(secret_base32, (step as u64) * TOTP_PERIOD_SECS)?;
        if constant_time_eq(trimmed.as_bytes(), expected.as_bytes()) {
            return Ok(true);
        }
    }
    Ok(false)
}

/// Generate a random 32-byte WebAuthn challenge encoded as Base64URL (unpadded).
pub fn generate_webauthn_challenge() -> String {
    let mut bytes = [0u8; 32];
    rand::rngs::OsRng.fill_bytes(&mut bytes);
    B64URL.encode(bytes)
}

/// Verify a WebAuthn Ed25519 assertion signature over the challenge payload with
/// monotonic sign-count replay protection.
pub fn verify_webauthn_ed25519_assertion(
    public_key_b64: &str,
    challenge: &str,
    signature_b64: &str,
    stored_sign_count: u32,
    new_sign_count: u32,
) -> Result<bool> {
    if new_sign_count > 0 && new_sign_count <= stored_sign_count {
        return Err(MailoxError::Unauthorized(
            "WebAuthn sign_count replay detected".into(),
        ));
    }
    let pk_bytes = B64URL
        .decode(public_key_b64)
        .map_err(|e| MailoxError::Validation(format!("invalid WebAuthn public key: {e}")))?;
    let pk_arr: [u8; 32] = pk_bytes
        .try_into()
        .map_err(|_| MailoxError::Validation("WebAuthn Ed25519 key must be 32 bytes".into()))?;
    let verifying_key = VerifyingKey::from_bytes(&pk_arr)
        .map_err(|e| MailoxError::Validation(format!("invalid Ed25519 public key: {e}")))?;

    let sig_bytes = B64URL
        .decode(signature_b64)
        .map_err(|e| MailoxError::Validation(format!("invalid WebAuthn signature: {e}")))?;
    let sig_arr: [u8; 64] = sig_bytes.try_into().map_err(|_| {
        MailoxError::Validation("WebAuthn Ed25519 signature must be 64 bytes".into())
    })?;
    let signature = Signature::from_bytes(&sig_arr);

    Ok(verifying_key
        .verify(challenge.as_bytes(), &signature)
        .is_ok())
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

#[cfg(test)]
mod tests {
    use ed25519_dalek::{Signer, SigningKey};
    use rand::rngs::OsRng;

    use super::*;

    #[test]
    fn rfc6238_totp_roundtrip_and_drift_window() {
        let secret = generate_totp_secret();
        let now = 1_766_000_000_u64;
        let code = compute_totp(&secret, now).expect("totp");
        assert_eq!(code.len(), 6);
        assert!(verify_totp(&secret, &code, now, 1).expect("verify exact"));
        assert!(verify_totp(&secret, &code, now + 30, 1).expect("verify +1 step"));
        assert!(!verify_totp(&secret, &code, now + 90, 1).expect("reject +3 step"));
        assert!(!verify_totp(&secret, "000000", now, 0).expect("reject wrong") || code == "000000");
        let uri = build_otpauth_uri("Mailox", "alice@example.com", &secret);
        assert!(uri.starts_with("otpauth://totp/Mailox:alice@example.com?secret="));
    }

    #[test]
    fn webauthn_ed25519_assertion_verifies_and_blocks_replay() {
        let sk = SigningKey::generate(&mut OsRng);
        let pk_b64 = B64URL.encode(sk.verifying_key().to_bytes());
        let challenge = generate_webauthn_challenge();
        let sig = sk.sign(challenge.as_bytes());
        let sig_b64 = B64URL.encode(sig.to_bytes());

        assert!(
            verify_webauthn_ed25519_assertion(&pk_b64, &challenge, &sig_b64, 1, 2)
                .expect("valid assertion")
        );
        assert!(verify_webauthn_ed25519_assertion(&pk_b64, &challenge, &sig_b64, 5, 5).is_err());
    }
}
