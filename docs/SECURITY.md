# Security Architecture & Hardening

Security is a first-class design invariant across all five **Mailox** repositories (`mailox`, `mxwire`, `mxshield`, `dovecrate`, `davbay`).

---

## 1. Memory Safety & Compile-Time Guarantees

- **`#![forbid(unsafe_code)]`** is enforced across every crate in the Mailox suite (`Cargo.toml` workspace lints). Eliminates buffer overflows, use-after-free, and memory corruption vulnerabilities common in legacy C/C++ mail daemons.
- **Zero `unwrap()` / `expect()` / `panic!()` in production code:** Malformed network inputs (SMTP, IMAP, JMAP, CalDAV, CardDAV, MIME, HTTP) return typed errors and never crash worker tasks.
- **Pure-Rust TLS (`rustls` + `ring`):** Modern TLS 1.2/1.3 with zero OpenSSL C memory-safety exposure.

---

## 2. Protocol & Parser Hardening

- **SMTP Smuggling Defense (CVE-2023-51764):** `mxwire` enforces strict `<CR><LF>.<CR><LF>` DATA termination and rejects bare `<LF>`/`<CR>` line endings that bypass downstream MTA boundaries.
- **Bounded Archive, MIME & XML Inspection:**
  - `mxshield` enforces strict nesting depth, uncompressed byte limits (zip-bomb defense), and timeouts on MIME/archive/macro inspection.
  - `davbay` and `mailox-autodiscover` disable external XML entities (XXE defense) and bound request payload sizes.
- **API Body Limits:** `mailox-api` enforces a 1 MiB request body limit on Admin/API endpoints (`413 Payload Too Large`).

---

## 3. Authentication, Access Control & Web Security

- **Passwords:** Hashed with **Argon2id** (RFC 9106) via `mailox-core::password`.
- **Secrets at Rest:** API keys and session tokens are stored exclusively as **SHA-256 hex digests** in PostgreSQL (`api_keys`, `sessions`)—plaintext tokens are never persisted.
- **Two-Factor Authentication:** Native **RFC 6238 TOTP** (with drift window) and **WebAuthn** (Ed25519 assertion verification + replay counter protection).
- **Scoped App Passwords:** Per-protocol (`imap`, `smtp`, `dav`, `sieve`) credentials allow native clients to connect without bypassing 2FA on the main account.
- **OAuth2 / OIDC:** Supports PKCE (`S256`), discovery (`/.well-known/openid-configuration`), JWKS, and `/userinfo`.
- **Domain Admin RBAC & Audit Logs:** Domain admins are strictly scoped to their assigned domains; privileged actions are recorded in the PostgreSQL `audit_logs` table.
- **HTTP Hardening (`mailox-api`):**
  - `Strict-Transport-Security`, `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`.
  - Double-submit **CSRF protection** (`mailox_csrf` cookie + `X-CSRF-Token` header via `GET /api/v1/csrf-token`) on cookie-authenticated mutations.
- **Brute-Force Guard (`mailox-guard`):** Valkey sorted-set sliding-window failure tracking, IPv4/IPv6 CIDR allowlists, automatic IP banning with TTL expiration, and per-mailbox outbound rate limits.

---

## 4. Container & Network Isolation

- **Non-Root Runtime:** All 5 engine Dockerfiles run as unprivileged UID/GID `10001` (`mailox` / engine user) with `tini` as PID 1.
- **Read-Only Root Filesystem:** `docker-compose.prod.yml` runs `mailox` with `read_only: true`, `no-new-privileges:true`, and a `noexec,nosuid` `/tmp` tmpfs.
- **Internal Network Isolation:** PostgreSQL 17 (SCRAM-SHA-256), Valkey 8 (`--requirepass`), `mxshield`, `davbay`, and optional ClamAV are attached only to `mailox_internal` (`internal: true`) with zero host port bindings.
- **Secrets Permissions:** `deploy/install.sh` creates `/opt/mailox/.env` with `umask 077` (`chmod 600`).

---

## 5. Reporting a Vulnerability

Please **do not** open a public GitHub issue for security vulnerabilities. Report privately via GitHub Security Advisories on [`foisalislambd/mailox`](https://github.com/foisalislambd/mailox/security/advisories) with:
- Affected engine(s) and version (`VERSION.md` / container digest)
- Minimal reproduction steps or proof-of-concept
- Estimated impact and suggested mitigation (if known)

We aim to acknowledge reports within 48 hours and publish coordinated fixes with updated `VERSION.md` releases across affected engines.
