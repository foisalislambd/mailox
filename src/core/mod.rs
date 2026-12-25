//! Core types, configuration, password hashing, DKIM generation, TOTP/WebAuthn,
//! OAuth2/OIDC, address rewriting, backup archives, and live engine clients for
//! the **Mailox** mail suite.

pub mod backup;
pub mod clients;
pub mod config;
pub mod dkim;
pub mod engines;
pub mod error;
pub mod models;
pub mod oauth2;
pub mod password;
pub mod provisioning;
pub mod rewriting;
pub mod totp;

pub use config::MailoxConfig;
pub use error::{MailoxError, Result};
