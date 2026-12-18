//! Core types, configuration, password hashing, DKIM generation, and engine
//! integration traits for the **Mailox** mail suite.

pub mod config;
pub mod dkim;
pub mod engines;
pub mod error;
pub mod models;
pub mod password;

pub use config::MailoxConfig;
pub use error::{MailoxError, Result};
