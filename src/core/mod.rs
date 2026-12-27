//! Core types, configuration, password hashing, DKIM generation, TOTP/WebAuthn,
//! OAuth2/OIDC, address rewriting, backup archives, and live engine clients for
//! the **Mailox** mail suite.

pub mod arc_srs;
pub mod backup;
pub mod clients;
pub mod config;
pub mod dkim;
pub mod engines;
pub mod error;
pub mod firewall;
pub mod imap_sync;
pub mod ldap;
pub mod logs;
pub mod models;
pub mod oauth2;
pub mod oidc_login;
pub mod password;
pub mod provisioning;
pub mod rewriting;
pub mod settings;
pub mod sieve;
pub mod spam_contract;
pub mod totp;
pub mod update;
pub mod webauthn;

pub use config::MailoxConfig;
pub use error::{MailoxError, Result};
