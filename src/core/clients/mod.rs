//! Live network protocol clients for the 4 standalone Rust engines orchestrated by Mailox:
//! - `mxwire` (SMTP/ESMTP over TCP + persistent queue control)
//! - `dovecrate` (LMTP RFC 2033 over TCP + JMAP HTTP + IMAP probe)
//! - `mxshield` (Rspamd-compatible `/checkv2`, `/learnspam`, `/learnham`, `/v1/health`)
//! - `davbay` (CalDAV/CardDAV WebDAV HTTP `/dav/` & `/health`)

pub mod davbay;
pub mod managesieve;
pub mod dovecrate;
pub mod mxshield;
pub mod mxwire;
