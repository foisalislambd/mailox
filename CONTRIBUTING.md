# Contributing to Mailox

Thank you for your interest in contributing to **Mailox**, the lightweight, modular Rust alternative to Mailcow!

## Development Prerequisites

- Rust 1.80+ (MSRV) with `rustfmt` and `clippy`
- Optional: Docker + Docker Compose for PostgreSQL 17 and Valkey 8

## Local Quickstart (No External Services Needed)

```bash
cargo test --workspace
MAILOX_BOOTSTRAP_API_KEY=dev-key cargo run --bin mailox -- serve --in-memory
```

## Code Quality Standards

Every pull request must pass:

1. `cargo fmt --all -- --check`
2. `cargo clippy --workspace --all-targets -- -D warnings`
3. `cargo test --workspace`
4. `unsafe_code = "forbid"` across the workspace

## Ecosystem Repositories

Mailox orchestrates 4 standalone Rust engines (each a library crate + standalone binary):

- [mxwire](https://github.com/foisalislambd/mxwire) — SMTP / MTA engine
- [dovecrate](https://github.com/foisalislambd/dovecrate) — IMAP / LMTP / POP3 / JMAP / ManageSieve mail store
- [mxshield](https://github.com/foisalislambd/mxshield) — Anti-spam & email security engine
- [davbay](https://github.com/foisalislambd/davbay) — CalDAV & CardDAV groupware engine
