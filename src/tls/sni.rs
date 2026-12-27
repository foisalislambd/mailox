//! Dynamic multi-domain SNI certificate resolver (RFC 6066) with atomic hot reload
//! and reload notification broadcast for orchestrated engines.

use std::collections::HashMap;
use std::fs;
use std::io::BufReader;
use std::sync::{Arc, RwLock};

use crate::core::{MailoxError, Result};
use rustls::pki_types::{CertificateDer, PrivateKeyDer};
use rustls::server::{ClientHello, ResolvesServerCert};
use rustls::sign::CertifiedKey;
use rustls::ServerConfig;
use tokio::sync::broadcast;

use crate::tls::cert::CertificateStore;

/// Thread-safe, hot-reloadable multi-domain SNI resolver supporting exact hostnames,
/// wildcard certificates (`*.example.com`), and an optional default fallback certificate.
#[derive(Debug)]
pub struct DynamicSniResolver {
    certs: RwLock<HashMap<String, Arc<CertifiedKey>>>,
    default_cert: RwLock<Option<Arc<CertifiedKey>>>,
    default_domain: RwLock<Option<String>>,
    reload_tx: broadcast::Sender<Vec<String>>,
}

impl Default for DynamicSniResolver {
    fn default() -> Self {
        Self::new()
    }
}

impl DynamicSniResolver {
    pub fn new() -> Self {
        let (reload_tx, _) = broadcast::channel(32);
        Self {
            certs: RwLock::new(HashMap::new()),
            default_cert: RwLock::new(None),
            default_domain: RwLock::new(None),
            reload_tx,
        }
    }

    /// Subscribe to hot-reload events carrying the active list of loaded SNI domains.
    pub fn subscribe_reloads(&self) -> broadcast::Receiver<Vec<String>> {
        self.reload_tx.subscribe()
    }

    /// Parse PEM certificate chain + private key into a `rustls::sign::CertifiedKey`.
    pub fn parse_certified_key(cert_pem: &[u8], key_pem: &[u8]) -> Result<Arc<CertifiedKey>> {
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

        let signing_key = rustls::crypto::ring::sign::any_supported_type(&key)
            .map_err(|e| MailoxError::Tls(format!("unsupported private key type: {e}")))?;

        Ok(Arc::new(CertifiedKey::new(certs, signing_key)))
    }

    /// Hot-insert or replace a domain's certificate in memory and notify listeners.
    pub fn upsert_pem(
        &self,
        domain: &str,
        cert_pem: &[u8],
        key_pem: &[u8],
        set_as_default: bool,
    ) -> Result<()> {
        let key = Self::parse_certified_key(cert_pem, key_pem)?;
        let normalized = domain.trim().to_ascii_lowercase();
        let domains = {
            let mut guard = self
                .certs
                .write()
                .map_err(|_| MailoxError::Internal("SNI lock poisoned".into()))?;
            guard.insert(normalized, Arc::clone(&key));
            let mut list: Vec<String> = guard.keys().cloned().collect();
            list.sort();
            list
        };
        if set_as_default {
            if let Ok(mut def) = self.default_cert.write() {
                *def = Some(key);
            }
        }
        let _ = self.reload_tx.send(domains);
        Ok(())
    }

    /// Scan `store.root_dir()` for `<domain>/{fullchain.pem,privkey.pem}` directories
    /// and atomically hot-reload all valid domain certificates.
    pub fn reload_from_store(&self, store: &CertificateStore) -> Result<Vec<String>> {
        let root = store.root_dir();
        if !root.is_dir() {
            return Ok(Vec::new());
        }

        let mut loaded = HashMap::new();
        let entries = fs::read_dir(root)
            .map_err(|e| MailoxError::Tls(format!("failed to scan cert dir: {e}")))?;
        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_dir() {
                continue;
            }
            let Some(domain) = path.file_name().and_then(|s| s.to_str()) else {
                continue;
            };
            let cert_path = path.join("fullchain.pem");
            let key_path = path.join("privkey.pem");
            if cert_path.is_file() && key_path.is_file() {
                let cert_pem = fs::read(&cert_path)
                    .map_err(|e| MailoxError::Tls(format!("read cert failed: {e}")))?;
                let key_pem = fs::read(&key_path)
                    .map_err(|e| MailoxError::Tls(format!("read key failed: {e}")))?;
                let certified = Self::parse_certified_key(&cert_pem, &key_pem)?;
                loaded.insert(domain.to_ascii_lowercase(), certified);
            }
        }

        let mut domains: Vec<String> = loaded.keys().cloned().collect();
        domains.sort();

        {
            let mut guard = self
                .certs
                .write()
                .map_err(|_| MailoxError::Internal("SNI lock poisoned".into()))?;
            *guard = loaded;
        }
        self.refresh_default(&domains);

        let _ = self.reload_tx.send(domains.clone());
        Ok(domains)
    }


    /// Pick the fallback certificate: the configured default domain
    /// when loaded, else the first loaded domain (sorted).
    fn refresh_default(&self, domains: &[String]) {
        let preferred = self
            .default_domain
            .read()
            .ok()
            .and_then(|d| d.clone())
            .filter(|d| domains.contains(d));
        let chosen = preferred.or_else(|| domains.first().cloned());
        if let Some(chosen) = chosen {
            if let Ok(guard) = self.certs.read() {
                if let Some(key) = guard.get(&chosen) {
                    if let Ok(mut def) = self.default_cert.write() {
                        *def = Some(Arc::clone(key));
                    }
                }
            }
        }
    }

    /// The configured default SNI domain, if any.
    pub fn default_domain(&self) -> Option<String> {
        self.default_domain.read().ok().and_then(|d| d.clone())
    }

    /// Load per-domain certificates from configuration: the
    /// `<cert_dir>/<domain>/` store layout plus explicit
    /// `tls.sni_certs` entries (which win on conflict), and set the
    /// default domain (`tls.default_domain`, else the mail hostname).
    /// Returns the sorted list of loaded SNI names. A configured cert
    /// that cannot be read/parsed is an error, never silently skipped.
    pub fn load_configured(
        &self,
        tls: &crate::core::config::TlsConfig,
        hostname: &str,
    ) -> Result<Vec<String>> {
        let default = tls
            .default_domain
            .clone()
            .unwrap_or_else(|| hostname.trim().to_ascii_lowercase());
        if let Ok(mut slot) = self.default_domain.write() {
            *slot = Some(default);
        }
        let store = CertificateStore::new(&tls.cert_dir);
        let mut domains = self.reload_from_store(&store)?;
        for entry in &tls.sni_certs {
            let cert_pem = fs::read(&entry.cert_path).map_err(|e| {
                MailoxError::Tls(format!(
                    "SNI cert for '{}' unreadable at {}: {e}",
                    entry.domain,
                    entry.cert_path.display()
                ))
            })?;
            let key_pem = fs::read(&entry.key_path).map_err(|e| {
                MailoxError::Tls(format!(
                    "SNI key for '{}' unreadable at {}: {e}",
                    entry.domain,
                    entry.key_path.display()
                ))
            })?;
            let is_default = self
                .default_domain
                .read()
                .ok()
                .and_then(|d| d.clone())
                .is_some_and(|d| d.eq_ignore_ascii_case(&entry.domain));
            self.upsert_pem(&entry.domain, &cert_pem, &key_pem, is_default)?;
            domains = self.loaded_domains();
        }
        self.refresh_default(&domains);
        Ok(domains)
    }

    /// Resolve a hostname by exact match, wildcard (`*.parent.tld`), or default fallback.
    pub fn resolve_name(&self, server_name: Option<&str>) -> Option<Arc<CertifiedKey>> {
        let guard = self.certs.read().ok()?;
        if let Some(raw) = server_name {
            let name = raw.trim().to_ascii_lowercase();
            if let Some(exact) = guard.get(&name) {
                return Some(Arc::clone(exact));
            }
            if let Some((_, parent)) = name.split_once('.') {
                let wildcard = format!("*.{parent}");
                if let Some(wild) = guard.get(&wildcard) {
                    return Some(Arc::clone(wild));
                }
            }
        }
        self.default_cert.read().ok().and_then(|d| d.clone())
    }

    /// Return the sorted list of currently loaded SNI domains.
    pub fn loaded_domains(&self) -> Vec<String> {
        let mut out: Vec<String> = self
            .certs
            .read()
            .map(|g| g.keys().cloned().collect())
            .unwrap_or_default();
        out.sort();
        out
    }

    /// Build a `rustls::ServerConfig` backed by this dynamic SNI resolver.
    pub fn build_server_config(self: Arc<Self>) -> Result<Arc<ServerConfig>> {
        #[allow(deprecated)]
        let provider = Arc::new(rustls::crypto::ring::default_provider());
        let cfg = ServerConfig::builder_with_provider(provider)
            .with_safe_default_protocol_versions()
            .map_err(|e| MailoxError::Tls(format!("TLS protocol setup failed: {e}")))?
            .with_no_client_auth()
            .with_cert_resolver(self);
        Ok(Arc::new(cfg))
    }
}

impl ResolvesServerCert for DynamicSniResolver {
    fn resolve(&self, client_hello: ClientHello<'_>) -> Option<Arc<CertifiedKey>> {
        self.resolve_name(client_hello.server_name())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_self_signed(domain: &str) -> (String, String) {
        let ck = rcgen::generate_simple_self_signed(vec![domain.to_string()]).expect("cert");
        (ck.cert.pem(), ck.key_pair.serialize_pem())
    }

    #[test]
    fn sni_resolver_matches_exact_wildcard_and_hot_reloads() {
        let tmp = tempfile::tempdir().expect("tempdir");
        let store = CertificateStore::new(tmp.path());

        let (c1, k1) = make_self_signed("alpha.example.com");
        let (c2, k2) = make_self_signed("*.beta.test");

        fs::create_dir_all(tmp.path().join("alpha.example.com")).expect("mkdir");
        fs::write(tmp.path().join("alpha.example.com/fullchain.pem"), &c1).expect("write");
        fs::write(tmp.path().join("alpha.example.com/privkey.pem"), &k1).expect("write");

        fs::create_dir_all(tmp.path().join("*.beta.test")).expect("mkdir");
        fs::write(tmp.path().join("*.beta.test/fullchain.pem"), &c2).expect("write");
        fs::write(tmp.path().join("*.beta.test/privkey.pem"), &k2).expect("write");

        let resolver = Arc::new(DynamicSniResolver::new());
        let mut rx = resolver.subscribe_reloads();
        let loaded = resolver.reload_from_store(&store).expect("reload");
        assert_eq!(loaded, vec!["*.beta.test", "alpha.example.com"]);
        assert_eq!(rx.try_recv().expect("event"), loaded);

        assert!(resolver.resolve_name(Some("alpha.example.com")).is_some());
        assert!(resolver.resolve_name(Some("mail.beta.test")).is_some());

        // Hot-reload a 3rd domain without restarting
        let (c3, k3) = make_self_signed("gamma.org");
        resolver
            .upsert_pem("gamma.org", c3.as_bytes(), k3.as_bytes(), false)
            .expect("upsert");
        assert!(resolver.resolve_name(Some("gamma.org")).is_some());
        assert_eq!(resolver.loaded_domains().len(), 3);

        // Verify ServerConfig construction succeeds
        let _server_cfg = resolver.build_server_config().expect("server cfg");
    }
}
