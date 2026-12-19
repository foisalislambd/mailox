# AGENTS.md — Mailox Engineering & Operations Guide

**Mailox** (`foisalislambd/mailox`) is the flagship control plane, Admin API/UI, JMAP/CalDAV/CardDAV Webmail, ACME TLS manager, brute-force guard, and health/scheduler orchestrator for the 5-engine **Mailox** Rust mail suite—a lightweight, memory-safe Mailcow alternative backed by **PostgreSQL 17** and **Valkey 8**.

---

## 1. Five-Engine Mailox Suite Architecture

| Engine Repo | Role | Public Ports | Internal Ports | Integration in `mailox` |
| --- | --- | --- | --- | --- |
| [`foisalislambd/mailox`](https://github.com/foisalislambd/mailox) | Control plane, REST Admin API (`/api/v1/*`), Admin Console (`/admin`), Webmail/Calendar/Contacts (`/webmail`, `/calendar`, `/contacts`), OAuth2/OIDC, Autodiscover, ACME HTTP-01, Watchdog & Scheduler | `80`, `443` (`8080`, `8443` in container) | — | Flagship workspace |
| [`foisalislambd/mxwire`](https://github.com/foisalislambd/mxwire) | SMTP MTA, Submission (MSA), SMTPS, outbound MTA-STS & DANE, DKIM signing, Milter client | `25`, `465`, `587` | `2525` | `SmtpEngine` trait (`crates/mailox-core/src/clients/mxwire.rs`) |
| [`foisalislambd/mxshield`](https://github.com/foisalislambd/mxshield) | Anti-spam, SPF/DKIM/DMARC/ARC/BIMI, Bayes, RBL, MIME/macro inspector, optional ClamAV hook | — | `11332` (Milter), `11333` (HTTP) | `SpamEngine` trait (`crates/mailox-core/src/clients/mxshield.rs`) |
| [`foisalislambd/dovecrate`](https://github.com/foisalislambd/dovecrate) | IMAP4rev2, IMAPS, POP3S, LMTP, ManageSieve, Tantivy FTS, JMAP mail store | `143`, `993`, `995`, `4190` | `2424` (LMTP), `8081` (JMAP) | `MailStoreEngine` trait (`crates/mailox-core/src/clients/dovecrate.rs`) |
| [`foisalislambd/davbay`](https://github.com/foisalislambd/davbay) | CalDAV (RFC 4791) & CardDAV (RFC 6352) groupware server | — (proxied on `443`) | `8082` (HTTP) | `DavEngine` trait (`crates/mailox-core/src/clients/davbay.rs`) |

Shared backing services on `mailox_internal` (never exposed publicly):
- **PostgreSQL 17** (`5432`): primary relational store (`mailox-db` `sqlx` migrations).
- **Valkey 8** (`6379`): brute-force IP bans, sliding-window rate limits, Bayes & session cache.
- **ClamAV** (`3310`, optional `--profile clamav`): antivirus attachment scanning.

---

## 2. Repository Layout

### Rust Workspace (`crates/`)
- `crates/mailox-core` — Domain models, TOML + env config, Argon2id password hashing, Ed25519/RSA DKIM generation & rotation, RFC 6238 TOTP & WebAuthn helpers, OAuth2/OIDC PKCE/JWT, address rewriting/BCC, SHA-256-verified backup/restore, and the 4 async engine traits + live clients (`clients/{mxwire,dovecrate,mxshield,davbay}.rs`).
- `crates/mailox-db` — PostgreSQL 17 `sqlx` migrations, `MailoxRepository` trait, `PgRepository`, and `InMemoryRepository` (dev/test mode).
- `crates/mailox-guard` — Valkey/Redis-backed brute-force protection, IPv4/IPv6 CIDR allowlist matching, IP banlist, and sliding-window rate limiter.
- `crates/mailox-tls` — `rustls` TLS config loader, per-domain exact/wildcard SNI hot-reload store, and RFC 8555 ACME v2 HTTP-01 challenge manager.
- `crates/mailox-autodiscover` — Outlook Autodiscover XML, Thunderbird Autoconfig XML, Apple `.mobileconfig`, and RFC 8461 `/.well-known/mta-sts.txt`.
- `crates/mailox-api` — Axum REST API (`/api/v1/*`), API-key/Bearer/session auth, RBAC domain-admin scoping, CSRF double-submit protection, HSTS/CSP security headers, 1 MiB body limit, and static serving of `web/dist` (`/admin`, `/webmail`, `/calendar`, `/contacts`).
- `crates/mailox-scheduler` — Tokio maintenance scheduler (session cleanup, quota warnings, quarantine expiry/digest, scheduled backups), `HealthWatchdog`, alert dispatcher (Webhook/Pushover/SMTP), and Prometheus `/metrics`.
- `crates/mailox-cli` — `mailox` binary (`serve`, `domain`, `mailbox`, `dkim`, `backup`, `restore`, `doctor`, `hash-password`).

### Web Frontend (`web/`)
Built with **React 19 + TypeScript 5 + Vite 6 + Tailwind CSS 4 + Lucide**:
- **App Rail (`AppRail.tsx`) & Command Palette (`CommandPalette.tsx`, `Ctrl+K`):** 56px left rail switching between two distinct workspaces.
- **Productivity Suite:**
  - `components/webmail/WebmailWorkspace.tsx` — 3-pane mail-native JMAP inbox (folders/labels, searchable thread list, reading pane with clickable SPF/DKIM/DMARC/MxShield trust popover & inline quick reply).
  - `components/calendar/CalendarWorkspace.tsx` — Interactive Month/Week/Day CalDAV calendar grid.
  - `components/contacts/ContactsWorkspace.tsx` — 2-pane CardDAV contact directory.
- **Mail Server Admin Console (`components/admin/`):**
  - `AdminLayout.tsx`, `OverviewView.tsx`, `DomainsView.tsx`, `MailboxesView.tsx`, `AliasesView.tsx`, `QueueView.tsx`, `QuarantineView.tsx`, `RoutingView.tsx`, `AntiSpamView.tsx`, `TlsView.tsx`, `AccessView.tsx`, `LogsView.tsx`, `SystemView.tsx`.

---

## 3. Strict Engineering Invariants

### Rust Rules (Non-Negotiable)
1. **`#![forbid(unsafe_code)]`** is enforced workspace-wide in `Cargo.toml`. Never introduce `unsafe`.
2. **Zero `unwrap()`, `expect()`, or `panic!()` in non-test production code.** Return typed `Result` errors via `thiserror` / `anyhow` and handle every failure path cleanly.
3. **Zero compiler or Clippy warnings:** `RUSTFLAGS=-Dwarnings` and `cargo clippy --workspace --all-targets -- -D warnings` (including `clippy::pedantic`) must pass cleanly.
4. **Never commit secrets** (tokens, private keys, `.env`) or `reference/`.

### UI/UX Rules (`web/`)
1. **Mail-native, ops-first design:** Never use generic SaaS welcome banners or bloated marketing copy in the Admin Console or Webmail.
2. **WCAG AA/AAA readability:** Use crisp high-contrast ink (`#0F172A`, `#334155`, `#64748B`), sharp borders, and legible status pills.
3. **Concise copy & scan-friendly density:** Keep labels short, avoid repetitive version strings/jargon, and ensure DNS records (`MX`, `SPF`, `DKIM`, `DMARC`, `MTA-STS`, `SRV`), queues, and quarantine inspectors are immediately scannable without unnecessary scrolling or truncation.
4. **Type-safe builds:** `cd web && npx tsc --noEmit && npm run build` must succeed with zero errors.

### Capability & Progress Tracker Rules
`FEATURES.tsv`, `tools/progress.py`, and `tools/check.py` track real Mailcow parity:
- Never inflate `FEATURES.tsv` (`todo` = 0%, `partial` = 40%, `done` / `via_crate` = 100%, `na` = excluded with rationale).
- Every `done` feature must have real implementation + passing tests + zero stub/placeholder admissions.

---

## 4. Development, Testing & Quality Gate Commands

Run all of the following before committing any change:

```bash
# 1. Rust formatting, Clippy, unit & E2E tests, and capability gate
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
python3 tools/check.py --all

# 2. Frontend TypeScript type-check & production Vite bundle
cd web && npx tsc --noEmit && npm run build && cd ..

# 3. Live PostgreSQL 17 & Valkey 8 integration tests (when Postgres/Valkey are running)
DATABASE_URL=postgres://mailox:mailox@127.0.0.1:5432/mailox \
VALKEY_URL=redis://127.0.0.1:6379/0 \
  cargo test --workspace -- --ignored --nocapture

# 4. Full 5-binary cross-engine live E2E stack test
./scripts/e2e-stack-test.sh
```

Local dev server (in-memory, no Postgres/Valkey needed):
```bash
MAILOX_BOOTSTRAP_API_KEY=dev-secret cargo run --bin mailox -- serve --in-memory
```

---

## 5. `VERSION.md` Strict-Semver Release System

All 5 Mailox repositories (`mailox`, `mxwire`, `mxshield`, `dovecrate`, `davbay`) share the same root `VERSION.md` release mechanism (`.github/workflows/release.yml`):

1. Root `VERSION.md` holds a single strict semver line: `X.Y.Z` (e.g. `0.1.0`), which **must** match `Cargo.toml` (`[workspace.package].version`).
2. On every push to `main` (or manual `workflow_dispatch`), `check-version` compares `VERSION.md` against the highest existing `vX.Y.Z` git tag:
   - **`VERSION.md <= latest_tag`**: release is **cleanly skipped** (exit 0, no tag, no image push, no GitHub Release).
   - **`VERSION.md > latest_tag`**: runs the full quality gate, builds & publishes `mailox-vX.Y.Z-linux-x86_64.tar.gz` + `SHA256SUMS.txt`, pushes `ghcr.io/foisalislambd/mailox:{vX.Y.Z,X.Y,latest}`, publishes all 8 workspace crates to `crates.io` via GitHub Trusted Publishing OIDC (`rust-lang/crates-io-auth-action@v1`), tags `vX.Y.Z`, and creates the GitHub Release.
3. Never create release tags manually unless recovering from an incident—bump `VERSION.md`, `[workspace.package].version`, and internal `[workspace.dependencies]` versions in `Cargo.toml` together in a PR/commit to `main`. See [`docs/RELEASING.md`](docs/RELEASING.md) for the full runbook.
