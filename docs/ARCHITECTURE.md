# Mailox Architecture

**Mailox** is a modular, memory-safe Rust mail suite engineered to replace the 18-container legacy Mailcow stack with **5 focused Rust engines** backed by **PostgreSQL 17** and **Valkey 8**.

---

## 1. Design Principles

1. **Zero `unsafe` Code:** `#![forbid(unsafe_code)]` is enforced across all 5 repositories (`mailox`, `mxwire`, `mxshield`, `dovecrate`, `davbay`).
2. **Trait-Decoupled Protocol Engines:** `crates/mailox-core/src/engines.rs` defines four async traits—`SmtpEngine`, `MailStoreEngine`, `SpamEngine`, and `DavEngine`—with live network clients in `crates/mailox-core/src/clients/` and in-memory stubs for fast local testing.
3. **Network Segmentation:** Only public-facing protocol ports live on `mailox_edge`. Databases, caches, Milter, LMTP, internal HTTP APIs, and ClamAV are isolated on `mailox_internal` (`internal: true`).
4. **Single Control Plane:** Admin API, Admin UI, Webmail/Calendar/Contacts UI, OAuth2/OIDC, Autodiscover, ACME HTTP-01, brute-force guard, watchdog, and scheduled maintenance run inside one Rust binary (`mailox`).

---

## 2. Network Topology & Port Matrix

| Service | Network(s) | Public Ports | Internal Ports | Protocol / Role |
| --- | --- | --- | --- | --- |
| `mailox` | `mailox_edge`, `mailox_internal` | `80` (`8080`), `443` (`8443`) | — | Admin API/UI, Webmail, JMAP/DAV proxy, OIDC, Autodiscover, ACME HTTP-01, `/metrics` |
| `mxwire` | `mailox_edge`, `mailox_internal` | `25`, `465`, `587` | `2525` | Inbound/outbound SMTP, SMTPS, Submission (MSA), internal enqueue |
| `dovecrate` | `mailox_edge`, `mailox_internal` | `143`, `993`, `995`, `4190` | `2424`, `8081` | IMAP4rev2, IMAPS, POP3S, ManageSieve, LMTP (`2424`), JMAP (`8081`) |
| `mxshield` | `mailox_internal` | — | `11332`, `11333` | Milter v6 (`11332`), HTTP CheckV2/Bayes API (`11333`) |
| `davbay` | `mailox_internal` | — *(proxied via `mailox:443`)* | `8082` | CalDAV (RFC 4791) & CardDAV (RFC 6352) |
| `postgres` | `mailox_internal` | — | `5432` | PostgreSQL 17 relational state (SCRAM-SHA-256) |
| `valkey` | `mailox_internal` | — | `6379` | Valkey 8 AOF cache (bans, rate limits, Bayes, sessions) |
| `clamav` *(optional)* | `mailox_internal` | — | `3310` | ClamAV `clamd` TCP attachment scanning (`--profile clamav`) |

---

## 3. End-to-End Data Flows

### 3.1 Inbound SMTP Delivery
1. Remote MTA connects to **`mxwire`** on TCP `25` and negotiates STARTTLS using certificates from the shared read-only `mailox_certs` volume.
2. **`mxwire`** enforces strict CRLF framing (mitigating CVE-2023-51764 SMTP smuggling) and checks recipient domains, mailboxes, aliases, and recipient maps against **PostgreSQL 17**.
3. **`mxwire`** streams the message over **Milter v6** (`mxshield:11332`) to **`mxshield`**:
   - Evaluates SPF, DKIM, DMARC, ARC, BIMI, RBL/DNSBL, Valkey Bayes, and bounded MIME/archive/macro rules (plus optional ClamAV on `clamav:3310`).
   - Returns action: `ACCEPT`, `ADD_HEADER`, `QUARANTINE`, or `REJECT`.
4. Quarantined messages are persisted for admin review in `/admin` (`QuarantineView`) and can be released back via `mxwire`.
5. Accepted messages are delivered over **LMTP** (`dovecrate:2424`) into **`dovecrate`**, where ManageSieve filters run, Maildir files are written, and **Tantivy FTS** indexes the message.

### 3.2 Outbound Mail Submission
1. Mail client or Webmail authenticates to **`mxwire`** on TCP `465` (Implicit TLS) or `587` (STARTTLS) using Argon2id mailbox credentials or a scoped App Password.
2. **`mailox-guard`** enforces per-IP brute-force bans and per-mailbox sliding-window rate limits in **Valkey 8**.
3. **`mxwire`** applies sender/recipient rewriting & BCC rules, signs with the domain's active **Ed25519 / RSA-2048** DKIM key, enforces outbound **MTA-STS** and **DANE TLSA** policies, and delivers to the remote MX (or configured relayhost).

### 3.3 Webmail, JMAP, IMAP & Groupware
- **Webmail (`/webmail`):** Served by `mailox-api` (`web/dist`), communicating with **`dovecrate`** JMAP (`http://dovecrate:8081`) and submitting outbound mail via `mxwire:2525`.
- **IMAP/POP3/ManageSieve:** Clients connect directly to **`dovecrate`** (`993`, `143`, `995`, `4190`) with TLS certificates from `mailox_certs`.
- **CalDAV/CardDAV (`/calendar`, `/contacts` & native clients):** Proxied through `mailox` on `443` to **`davbay`** (`http://davbay:8082`), backed by PostgreSQL 17.

### 3.4 ACME TLS & Hot Reload
1. **`mailox-tls`** runs an RFC 8555 ACME v2 client and serves HTTP-01 tokens at `http://<domain>/.well-known/acme-challenge/{token}` on port `80`.
2. Renewed certificates are written atomically to the `mailox_certs` volume (mounted read-only into `mxwire` and `dovecrate`).
3. `POST /api/v1/tls/reload` (and scheduled renewal tasks) hot-reload the SNI resolver without dropping active connections.

---

## 4. Data Store Responsibilities

### PostgreSQL 17 (`mailox-db`, `dovecrate`, `davbay`, `mxwire`)
- Hosted domains, mailboxes (Argon2id hashes, quotas), aliases, domain-admin RBAC & ACLs.
- DKIM keys (Ed25519 / RSA-2048 / RSA-4096), transports, relayhosts, forwarding hosts, TLS policy maps, address rewriting/BCC rules.
- Quarantined items, OAuth2/OIDC clients & tokens, TOTP/WebAuthn 2FA credentials, App Passwords, sessions (SHA-256 digests), API keys (SHA-256 digests), and audit logs.
- Mail metadata/quotas (`dovecrate`) and CalDAV/CardDAV collections (`davbay`).

### Valkey 8 (`mailox-guard`, `mxshield`, `dovecrate`)
- DB `0` (`mailox-guard`): Sliding-window auth failure counters, active IP banlists with TTL expiration, per-mailbox rate limits, and session cache.
- DB `1` (`dovecrate`): Ephemeral JMAP/IMAP state & quota cache.
- DB `2` (`mxshield`): Bayes token statistics, greylisting state, and RBL/DNS response cache.

---

## 5. Mailox Control-Plane Workspace Crates

| Crate | Responsibility |
| --- | --- |
| `mailox-core` | Domain models, config, Argon2id, DKIM, TOTP/WebAuthn, OAuth2/OIDC, rewriting, backup/restore, engine traits & live clients |
| `mailox-db` | PostgreSQL 17 `sqlx` migrations, `PgRepository`, `InMemoryRepository` |
| `mailox-guard` | Valkey brute-force banning, IPv4/IPv6 CIDR allowlists, sliding-window rate limits |
| `mailox-tls` | `rustls` TLS loader, exact/wildcard SNI hot-reload, ACME v2 HTTP-01 |
| `mailox-autodiscover` | Outlook XML, Thunderbird XML, Apple `.mobileconfig`, RFC 8461 MTA-STS |
| `mailox-api` | Axum REST API (`/api/v1/*`), auth/RBAC, CSRF/HSTS/CSP middleware, static `web/dist` |
| `mailox-scheduler` | Maintenance jobs, Watchdog probes, Webhook/Pushover/SMTP alerts, Prometheus `/metrics` |
| `mailox-cli` | `mailox` CLI binary (`serve`, `domain`, `mailbox`, `dkim`, `backup`, `restore`, `doctor`, `hash-password`) |
