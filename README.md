# Mailox

**Mailox** is a lightweight, modular, memory-safe **Mailcow alternative written in Rust**, backed by **PostgreSQL 17** and **Valkey 8 (Redis-compatible)**.

Where `mailcow-dockerized` orchestrates 18 separate containers across C, PHP, Python, Lua, and Objective-C (typically requiring 4–6 GB RAM), **Mailox** compiles into a single modular Rust binary backed by PostgreSQL and Valkey—targeting **~100–200 MB RAM** while keeping each core protocol engine cleanly decoupled in its own reusable Rust repository.

---

## 18-Container Mailcow → Mailox Rust Mapping

| # | Mailcow Container | Mailcow Role | Mailox Replacement | Location |
|---|---|---|---|---|
| 1 | `postfix-mailcow` | SMTP server & client (MTA) | **`mxwire`** (via `SmtpEngine` trait) | Standalone repo: [`foisalislambd/mxwire`](https://github.com/foisalislambd/mxwire) |
| 2 | `postfix-tlspol-mailcow` | Outbound MTA-STS & DANE TLS policy | **`mxwire`** + `tls_policies` table | `mxwire` + `mailox-db` |
| 3 | `dovecot-mailcow` | IMAP, POP3, LMTP, ManageSieve, FTS | **`dovecrate`** (via `MailStoreEngine` trait) | Standalone repo: [`foisalislambd/dovecrate`](https://github.com/foisalislambd/dovecrate) |
| 4 | `sogo-mailcow` (groupware) | CalDAV / CardDAV backend | **`davbay`** (via `DavEngine` trait) | Standalone repo: [`foisalislambd/davbay`](https://github.com/foisalislambd/davbay) |
| 5 | `sogo-mailcow` (webmail) | Browser webmail UI | **`mailox-api`** (`/webmail` + JMAP) | `crates/mailox-api` |
| 6 | `rspamd-mailcow` | Anti-spam, DKIM/SPF/DMARC, Bayes, RBL | **`mxshield`** (via `SpamEngine` trait) | Standalone repo: [`foisalislambd/mxshield`](https://github.com/foisalislambd/mxshield) |
| 7 | `olefy-mailcow` | Office macro / MIME inspection | **`mxshield`** MIME inspector | `foisalislambd/mxshield` |
| 8 | `clamd-mailcow` | Antivirus attachment scanner | Optional external `clamd` TCP hook | `docker-compose.yml` (`--profile clamav`) |
| 9 | `netfilter-mailcow` | Brute-force protection & IP banlist | **`mailox-guard`** (Valkey sliding window) | `crates/mailox-guard` |
| 10 | `nginx-mailcow` | Reverse proxy, TLS, Autodiscover | **`mailox-api`** + **`mailox-tls`** + **`mailox-autodiscover`** | Workspace crates |
| 11 | `php-fpm-mailcow` | Admin UI & REST API | **`mailox-api`** (Axum `/api/v1/...`, `/admin`) | `crates/mailox-api` |
| 12 | `acme-mailcow` | Automatic Let's Encrypt SSL/TLS | **`mailox-tls`** (ACME HTTP-01 + `rustls`) | `crates/mailox-tls` |
| 13 | `mysql-mailcow` | MariaDB relational database | **PostgreSQL 17** (`sqlx` migrations) | `crates/mailox-db` |
| 14 | `redis-mailcow` | In-memory cache, bans, rate limits | **Valkey 8 / Redis** | `crates/mailox-guard` |
| 15 | `memcached-mailcow` | SOGo session cache | **Valkey 8** (unified cache) | `crates/mailox-guard` |
| 16 | `unbound-mailcow` | Local DNSSEC recursive resolver | `hickory-dns` (in `mxwire` / `mxshield`) | Engine crates |
| 17 | `watchdog-mailcow` | Health monitoring & alerts | **`mailox-scheduler`** (`HealthWatchdog` + `/metrics`) | `crates/mailox-scheduler` |
| 18 | `ofelia-mailcow` + `dockerapi-mailcow` | Cron jobs & container control | **`mailox-scheduler`** (Tokio native tasks) | `crates/mailox-scheduler` |

---

## Architecture Overview

```text
                        ┌──────────────────────────────────────────────┐
                        │                 mailox (CLI)                 │
                        │     Single Rust Orchestrator & Control Plane │
                        ├──────────────────────────────────────────────┤
  HTTPS / Admin / API ──▶ mailox-api (Axum) ──▶ mailox-autodiscover    │
  ACME HTTP-01 / SNI  ──▶ mailox-tls (rustls)                          │
  Brute-Force / Bans  ──▶ mailox-guard (Valkey sliding-window)         │
  Cron / Watchdog     ──▶ mailox-scheduler (Tokio + Prometheus)        │
                        ├───────────────────────┬──────────────────────┤
                        │   Engine Traits       │   Data & State       │
                        │  ┌─────────────────┐  │  ┌────────────────┐  │
                        │  │ mxwire (SMTP)   │  │  │ PostgreSQL 17  │  │
                        │  │ dovecrate (IMAP)│  │  │ (mailox-db)    │  │
                        │  │ mxshield (Spam) │  │  ├────────────────┤  │
                        │  │ davbay (DAV)    │  │  │ Valkey 8       │  │
                        │  └─────────────────┘  │  │ (mailox-guard) │  │
                        └───────────────────────┴──────────────────────┘
```

---

## Workspace Crates

| Crate | Purpose |
|---|---|
| `crates/mailox-core` | Domain models, TOML+env config, Argon2id password hashing, Ed25519 DKIM generation, and engine traits (`SmtpEngine`, `MailStoreEngine`, `SpamEngine`, `DavEngine`) |
| `crates/mailox-db` | PostgreSQL 17 `sqlx` migrations (14 tables with Mailcow parity), `MailoxRepository` trait, `PgRepository`, and `InMemoryRepository` |
| `crates/mailox-guard` | Valkey/Redis-backed brute-force protection, CIDR whitelist, IP banlist, and sliding-window rate limiter |
| `crates/mailox-tls` | `rustls` TLS config loader, per-domain SNI certificate store, and ACME HTTP-01 challenge manager |
| `crates/mailox-autodiscover` | Outlook Autodiscover XML, Thunderbird Autoconfig XML, and Apple `.mobileconfig` profile generator |
| `crates/mailox-api` | Axum REST API (`/api/v1/...`), API-key/session auth, embedded Admin Dashboard (`/admin`), Webmail starter (`/webmail`) |
| `crates/mailox-scheduler` | Tokio background job scheduler, service health watchdog, and Prometheus `/metrics` exporter |
| `crates/mailox-cli` | Main `mailox` binary (`serve`, `domain add`, `mailbox add`, `dkim generate`, `doctor`, `hash-password`) |

---

## Quickstart

### 1. Run Locally (In-Memory Dev Mode — No Postgres/Valkey Required)

```bash
MAILOX_BOOTSTRAP_API_KEY=dev-secret cargo run --bin mailox -- serve --in-memory
```

Then visit:
- Landing page: `http://127.0.0.1:8080/`
- Admin Dashboard: `http://127.0.0.1:8080/admin`
- Webmail: `http://127.0.0.1:8080/webmail`
- Health report: `http://127.0.0.1:8080/api/v1/health`
- Prometheus metrics: `http://127.0.0.1:8080/metrics`

### 2. Run with Docker Compose (PostgreSQL 17 + Valkey 8)

```bash
docker compose up -d
# Optional ClamAV antivirus scanner:
docker compose --profile clamav up -d
```

### 3. CLI Examples

```bash
# Generate an Ed25519 DKIM key and print its DNS TXT record
mailox dkim generate example.com --selector mailox

# Create a domain & mailbox in PostgreSQL
mailox domain add example.com --description "Primary domain"
mailox mailbox add alice@example.com --password "StrongPassword!2026" --name "Alice"

# Run diagnostics
mailox doctor --config mailox.toml
```

---

## Documentation

- [Architecture Guide](docs/architecture.md)
- [Mailcow Feature Parity & Migration Guide](docs/mailcow-migration.md)
- [REST API Reference](docs/api.md)
- [Configuration Reference](docs/configuration.md)
- [Deployment Guide](docs/deployment.md)

## License

Dual-licensed under **MIT** OR **Apache-2.0**. See [LICENSE](LICENSE).
