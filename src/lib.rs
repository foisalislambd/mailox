//! mailox — Unified Rust mail control plane, Admin API/UI, ACME TLS, Autodiscover, Watchdog, and Backup CLI.

#![forbid(unsafe_code)]

pub mod api;
pub mod autodiscover;
pub mod core;
pub mod db;
pub mod guard;
pub mod platform;
pub mod scheduler;
pub mod tls;
