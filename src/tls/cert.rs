use std::io::BufReader;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use crate::core::{MailoxError, Result};
use rustls::pki_types::{CertificateDer, PrivateKeyDer};
use rustls::ServerConfig;
use serde::{Deserialize, Serialize};

/// Metadata about a domain certificate stored on disk.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CertInfo {
    pub domain: String,
    pub cert_path: PathBuf,
    pub key_path: PathBuf,
    pub exists: bool,
}

/// Manages per-domain PEM certificates under `cert_dir/<domain>/{fullchain.pem,privkey.pem}`.
#[derive(Debug, Clone)]
pub struct CertificateStore {
    root_dir: PathBuf,
}

impl CertificateStore {
    pub fn new(root_dir: impl Into<PathBuf>) -> Self {
        Self {
            root_dir: root_dir.into(),
        }
    }

    pub fn root_dir(&self) -> &Path {
        &self.root_dir
    }

    /// Resolve the certificate and private key paths for an SNI domain name.
    pub fn resolve_domain(&self, domain: &str) -> CertInfo {
        let clean = domain.trim().to_ascii_lowercase();
        let dir = self.root_dir.join(&clean);
        let cert_path = dir.join("fullchain.pem");
        let key_path = dir.join("privkey.pem");
        let exists = cert_path.is_file() && key_path.is_file();
        CertInfo {
            domain: clean,
            cert_path,
            key_path,
            exists,
        }
    }
}

/// Build a `rustls::ServerConfig` from PEM-encoded certificate chain and private key bytes.
pub fn build_tls_config_from_pem(cert_pem: &[u8], key_pem: &[u8]) -> Result<Arc<ServerConfig>> {
    let mut cert_reader = BufReader::new(cert_pem);
    let certs: Vec<CertificateDer<'static>> = rustls_pemfile::certs(&mut cert_reader)
        .collect::<std::result::Result<Vec<_>, _>>()
        .map_err(|e| MailoxError::Tls(format!("invalid certificate PEM: {e}")))?;
    if certs.is_empty() {
        return Err(MailoxError::Tls("no certificates found in PEM".into()));
    }

    let mut key_reader = BufReader::new(key_pem);
    let key: PrivateKeyDer<'static> = rustls_pemfile::private_key(&mut key_reader)
        .map_err(|e| MailoxError::Tls(format!("invalid private key PEM: {e}")))?
        .ok_or_else(|| MailoxError::Tls("no private key found in PEM".into()))?;

    #[allow(deprecated)]
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let config = ServerConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .map_err(|e| MailoxError::Tls(format!("TLS protocol setup failed: {e}")))?
        .with_no_client_auth()
        .with_single_cert(certs, key)
        .map_err(|e| MailoxError::Tls(format!("failed to load TLS cert/key: {e}")))?;

    Ok(Arc::new(config))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolve_domain_normalizes_case() {
        let store = CertificateStore::new("/tmp/nonexistent-mailox-certs");
        let info = store.resolve_domain("Mail.Example.COM");
        assert_eq!(info.domain, "mail.example.com");
        assert!(info.cert_path.ends_with("mail.example.com/fullchain.pem"));
        assert!(!info.exists);
    }

    #[test]
    fn empty_pem_is_rejected() {
        assert!(build_tls_config_from_pem(b"", b"").is_err());
    }
}
