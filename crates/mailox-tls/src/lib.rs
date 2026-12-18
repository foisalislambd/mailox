//! SSL/TLS certificate management, SNI domain resolution, and ACME HTTP-01
//! challenge handling (replaces `acme-mailcow` + `nginx-mailcow` TLS termination).

pub mod acme;
pub mod cert;

pub use acme::{AcmeChallengeStore, AcmeManager};
pub use cert::{build_tls_config_from_pem, CertInfo, CertificateStore};
