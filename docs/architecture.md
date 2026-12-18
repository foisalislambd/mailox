# Mailox Architecture

Mailox is designed as a **modular Rust workspace** that acts as the control plane, web gateway, security guard, and orchestrator for 4 standalone Rust protocol engines.

## Core Design Principles

1. **Zero Unsafe Code**: `unsafe_code = "forbid"` across the entire workspace.
2. **Engine Decoupling via Traits**: `mailox-core::engines` defines four async traits—`SmtpEngine`, `MailStoreEngine`, `SpamEngine`, and `DavEngine`—so Mailox compiles and runs standalone with stub adapters during development and wires in `mxwire`, `dovecrate`, `mxshield`, and `davbay` cleanly as crate dependencies.
3. **Modern Data Layer**: PostgreSQL 17 (`sqlx`) replaces MariaDB, and Valkey 8 replaces both Redis and Memcached.
4. **Single-Binary Operations**: Background cron jobs (`ofelia`), health probes (`watchdog`), and container control (`dockerapi`) collapse into native Tokio tasks inside `mailox-scheduler`.

## Mail Flow

### Inbound Mail
1. External MTA connects to **`mxwire`** (port 25, STARTTLS via `mailox-tls`).
2. **`mailox-guard`** checks the peer IP against Valkey banlist and CIDR whitelist.
3. **`mxwire`** verifies recipient domain/mailbox/alias via **`mailox-db`** (PostgreSQL).
4. **`mxshield`** scans the message (SPF, DKIM, DMARC, ARC, Bayes, RBL, MIME/macro inspection, optional ClamAV).
   - High score → rejected or saved into PostgreSQL `quarantine` table.
   - Clean → delivered via LMTP to **`dovecrate`**.
5. User reads mail via IMAP/JMAP (**`dovecrate`**) or the **`mailox-api`** Webmail UI.

### Outbound Mail
1. User authenticates via Submission (port 587/465) against Argon2id hash in `mailboxes` or `app_passwords`.
2. **`mailox-guard`** enforces per-mailbox sliding-window rate limits.
3. **`mxwire`** signs the message with the domain's Ed25519 DKIM key (`dkim_keys` table), enforces MTA-STS/DANE (`tls_policies`), and delivers to remote MX servers.

## Security Model

- **Passwords**: Argon2id (RFC 9106 defaults) via `mailox_core::password`.
- **API Keys & Sessions**: Only SHA-256 hex digests are stored in PostgreSQL (`api_keys`, `sessions`). Plaintext secrets are never persisted.
- **Brute-Force Guard**: `mailox-guard` tracks auth failures in Valkey sorted sets (sliding window) and auto-bans offending IPs with TTL expiration.
