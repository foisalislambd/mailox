use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use chrono::Utc;
use ed25519_dalek::SigningKey;
use rand::rngs::OsRng;
use uuid::Uuid;

use crate::{
    error::{MailoxError, Result},
    models::{validate_domain_name, DkimAlgorithm, DkimKey},
};

/// Generate a new Ed25519 DKIM signing key and ready-to-publish DNS TXT record.
pub fn generate_ed25519_dkim_key(domain: &str, selector: &str) -> Result<DkimKey> {
    let normalized_domain = validate_domain_name(domain)?;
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

    let signing_key = SigningKey::generate(&mut OsRng);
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn generates_valid_ed25519_dkim_key() {
        let key = generate_ed25519_dkim_key("Example.COM", "mailox").expect("dkim key");
        assert_eq!(key.domain, "example.com");
        assert_eq!(key.selector, "mailox");
        assert!(key.dns_txt_record.starts_with("v=DKIM1; k=ed25519; p="));
        assert!(!key.public_key_b64.is_empty());
        assert!(key.private_key_pem.contains("PRIVATE KEY"));
    }
}
