//! Automatic TLS certificate store, dynamic multi-domain SNI resolver with hot reload,
//! and RFC 8555 ACME v2 HTTP-01 client for Mailox.

pub mod acme;
pub mod cert;
pub mod sni;

pub use acme::{AcmeChallengeStore, AcmeClient, AcmeIssuedCert};
pub use cert::{build_tls_config_from_pem, CertInfo, CertificateStore};
pub use sni::DynamicSniResolver;
