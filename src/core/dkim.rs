//! DKIM (RFC 6376 / RFC 8463) key generation for Ed25519, RSA-2048, and RSA-4096.

use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use chrono::Utc;
use ed25519_dalek::SigningKey;
use pkcs8::{EncodePrivateKey, EncodePublicKey, LineEnding};
use rsa::PrivateKey;
use uuid::Uuid;

use crate::core::{
    error::{MailoxError, Result},
    models::{validate_domain_name, DkimAlgorithm, DkimKey},
};

fn normalize_selector(selector: &str) -> Result<String> {
    let normalized_selector = selector.trim().to_ascii_lowercase();
    if normalized_selector.is_empty()
        || !normalized_selector
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-' || b == b'_')
    {
        return Err(MailoxError::Validation(format!(
            "invalid DKIM selector: '{selector}'"
        )));
    }
    Ok(normalized_selector)
}

/// Generate a DKIM signing key for the requested algorithm (Ed25519, RSA-2048, or RSA-4096).
pub fn generate_dkim_key(
    domain: &str,
    selector: &str,
    algorithm: DkimAlgorithm,
) -> Result<DkimKey> {
    match algorithm {
        DkimAlgorithm::Ed25519 => generate_ed25519_dkim_key(domain, selector),
        DkimAlgorithm::Rsa2048 => generate_rsa_dkim_key(domain, selector, 2048),
        DkimAlgorithm::Rsa4096 => generate_rsa_dkim_key(domain, selector, 4096),
    }
}

/// Generate a new Ed25519 DKIM signing key and ready-to-publish DNS TXT record (RFC 8463).
pub fn generate_ed25519_dkim_key(domain: &str, selector: &str) -> Result<DkimKey> {
    let normalized_domain = validate_domain_name(domain)?;
    let normalized_selector = normalize_selector(selector)?;

    let signing_key = SigningKey::generate(&mut rsa::rand_core::UnwrapErr(getrandom::SysRng));
    let verifying_key = signing_key.verifying_key();

    let priv_b64 = B64.encode(signing_key.to_bytes());
    let private_key_pem = format!(
        "-----BEGIN MAILOX ED25519 PRIVATE KEY-----\n{priv_b64}\n-----END MAILOX ED25519 PRIVATE KEY-----"
    );
    let public_key_b64 = B64.encode(verifying_key.to_bytes());
    let dns_txt_record = format!("v=DKIM1; k=ed25519; p={public_key_b64}");

    Ok(DkimKey {
        id: Uuid::new_v4(),
        domain: normalized_domain,
        selector: normalized_selector,
        algorithm: DkimAlgorithm::Ed25519,
        private_key_pem,
        public_key_b64,
        dns_txt_record,
        active: true,
        created_at: Utc::now(),
    })
}

/// Generate a new RSA DKIM signing key (2048 or 4096 bits) in PKCS#8 PEM + SPKI DNS TXT (RFC 6376).
pub fn generate_rsa_dkim_key(domain: &str, selector: &str, bits: usize) -> Result<DkimKey> {
    let algorithm = match bits {
        2048 => DkimAlgorithm::Rsa2048,
        4096 => DkimAlgorithm::Rsa4096,
        _ => {
            return Err(MailoxError::Validation(format!(
                "unsupported RSA key size {bits}; supported sizes are 2048 and 4096"
            )));
        }
    };
    let normalized_domain = validate_domain_name(domain)?;
    let normalized_selector = normalize_selector(selector)?;

    let private_key = PrivateKey::new(&mut getrandom::SysRng, bits)
        .map_err(|e| MailoxError::Internal(format!("RSA-{bits} keygen failed: {e}")))?;
    let public_key = private_key.to_public_key();

    let private_key_pem = private_key
        .to_pkcs8_pem(LineEnding::LF)
        .map_err(|e| MailoxError::Internal(format!("PKCS#8 PEM encoding failed: {e}")))?
        .to_string();
    let public_der = public_key
        .to_public_key_der()
        .map_err(|e| MailoxError::Internal(format!("SPKI DER encoding failed: {e}")))?;
    let public_key_b64 = B64.encode(public_der.as_bytes());
    let dns_txt_record = format!("v=DKIM1; k=rsa; p={public_key_b64}");

    Ok(DkimKey {
        id: Uuid::new_v4(),
        domain: normalized_domain,
        selector: normalized_selector,
        algorithm,
        private_key_pem,
        public_key_b64,
        dns_txt_record,
        active: true,
        created_at: Utc::now(),
    })
}

/// Generate a rotation selector name such as `mailox-20261218-a1b2`.
pub fn next_rotation_selector(prefix: &str) -> String {
    let clean: String = prefix
        .trim()
        .to_ascii_lowercase()
        .chars()
        .filter(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == '-' || *c == '_')
        .collect();
    let base = if clean.is_empty() { "mailox" } else { &clean };
    let stamp = Utc::now().format("%Y%m%d");
    let short_id = &Uuid::new_v4().simple().to_string()[..4];
    format!("{base}-{stamp}-{short_id}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn generates_valid_ed25519_dkim_key() {
        let key = generate_ed25519_dkim_key("Example.COM", "mailox").expect("dkim key");
        assert_eq!(key.domain, "example.com");
        assert_eq!(key.selector, "mailox");
        assert_eq!(key.algorithm, DkimAlgorithm::Ed25519);
        assert!(key.dns_txt_record.starts_with("v=DKIM1; k=ed25519; p="));
        assert_ne!(key.public_key_b64.len(), 0);
        assert!(key.private_key_pem.contains("PRIVATE KEY"));
    }

    #[test]
    fn generates_valid_rsa2048_dkim_key() {
        let key = generate_dkim_key("Example.COM", "rsa2026", DkimAlgorithm::Rsa2048)
            .expect("rsa2048 key");
        assert_eq!(key.domain, "example.com");
        assert_eq!(key.selector, "rsa2026");
        assert_eq!(key.algorithm, DkimAlgorithm::Rsa2048);
        assert!(key.dns_txt_record.starts_with("v=DKIM1; k=rsa; p="));
        assert!(key.private_key_pem.contains("BEGIN PRIVATE KEY"));
        assert!(key.public_key_b64.len() > 300);
    }

    #[test]
    fn rejects_unsupported_rsa_bits() {
        assert!(generate_rsa_dkim_key("example.com", "bad", 1024).is_err());
    }
}
