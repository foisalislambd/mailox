<div align="center">

# Mailox

**A lightweight, memory-safe, modular Rust Mailcow alternative**

[![CI](https://github.com/foisalislambd/mailox/actions/workflows/ci.yml/badge.svg)](https://github.com/foisalislambd/mailox/actions/workflows/ci.yml)
[![Release](https://github.com/foisalislambd/mailox/actions/workflows/release.yml/badge.svg)](https://github.com/foisalislambd/mailox/actions/workflows/release.yml)
[![Rust](https://img.shields.io/badge/Rust-1.80%2B_%7C_%23!%5Bforbid(unsafe__code)%5D-orange?logo=rust)](Cargo.toml)
[![Docker](https://img.shields.io/badge/GHCR-ghcr.io%2Ffoisalislambd%2Fmailox-2496ED?logo=docker&logoColor=white)](https://github.com/foisalislambd/mailox/pkgs/container/mailox)
[![License](https://img.shields.io/badge/License-MIT%20OR%20Apache--2.0-blue)](LICENSE)

*Five focused Rust protocol engines + PostgreSQL 17 + Valkey 8 — replacing 18 legacy containers with ~100–200 MB RAM, zero `unsafe` code, and a modern mail-native Admin Console & Webmail suite.*

</div>

---

## Architecture

```mermaid
flowchart LR
    Internet((Internet / Clients))

    subgraph Edge["Public Edge (mailox_edge)"]
        Mailox["mailox (80 / 443)\nAdmin Console · Webmail · JMAP Proxy\nACME HTTP-01 · OIDC · Autodiscover"]
        MxWire["mxwire (25 / 465 / 587)\nSMTP · Submission · SMTPS\nDKIM · MTA-STS · DANE"]
        DoveCrate["dovecrate (143 / 993 / 995 / 4190)\nIMAP4rev2 · POP3S · ManageSieve\nTantivy FTS · JMAP"]
    end

    subgraph Internal["Private Network (mailox_internal)"]
        MxShield["mxshield (11332 / 11333)\nSPF · DKIM · DMARC · ARC · BIMI\nBayes · RBL · MIME Inspector"]
        DavBay["davbay (8082)\nCalDAV (RFC 4791)\nCardDAV (RFC 6352)"]
        PG[("PostgreSQL 17\n5432")]
        Valkey[("Valkey 8\n6379")]
        ClamAV["ClamAV (Optional)\n3310"]
    end

    Internet --> Mailox
    Internet --> MxWire
    Internet --> DoveCrate

    MxWire -->|Milter v6| MxShield
    MxWire -->|LMTP 2424| DoveCrate
    MxShield -.->|Optional AV| ClamAV
    Mailox -->|HTTP / JMAP| DoveCrate
    Mailox -->|HTTP| DavBay
    Mailox -->|HTTP| MxShield
    Mailox -->|SMTP 2525| MxWire

    Mailox --> PG
    Mailox --> Valkey
    MxWire --> PG
    DoveCrate --> PG
    DoveCrate --> Valkey
    MxShield --> Valkey
    DavBay --> PG
```

---

## The 5-Engine Mailox Suite

Each protocol engine lives in its own standalone, `#![forbid(unsafe_code)]` Rust repository and publishes versioned containers to GitHub Container Registry (`ghcr.io/foisalislambd/*`):

| Engine | Repository | Public Ports | Internal Ports | Protocols & Responsibilities |
| --- | --- | --- | --- | --- |
| **`mailox`** | [`foisalislambd/mailox`](https://github.com/foisalislambd/mailox) | `80`, `443` | — | Control plane, REST Admin API (`/api/v1`), Admin Console, Webmail/Calendar/Contacts UI, OAuth2/OIDC, Autodiscover, ACME v2 HTTP-01, Brute-Force Guard, Watchdog & Scheduler |
| **`mxwire`** | [`foisalislambd/mxwire`](https://github.com/foisalislambd/mxwire) | `25`, `465`, `587` | `2525` | SMTP MTA, Submission (MSA), Implicit TLS SMTPS, outbound MTA-STS & DANE TLSA, Ed25519/RSA DKIM signing, Milter v6 client, CVE-2023-51764 SMTP smuggling defense |
| **`mxshield`** | [`foisalislambd/mxshield`](https://github.com/foisalislambd/mxshield) | — | `11332`, `11333` | Anti-spam engine: SPF, DKIM, DMARC, ARC, BIMI, Valkey Bayes learner, RBL/DNSBL, bounded MIME/macro/archive inspector, optional ClamAV TCP hook |
| **`dovecrate`** | [`foisalislambd/dovecrate`](https://github.com/foisalislambd/dovecrate) | `143`, `993`, `995`, `4190` | `2424`, `8081` | IMAP4rev2, IMAPS, POP3S, LMTP local delivery, ManageSieve (RFC 5804), Tantivy full-text search, and JMAP (RFC 8621) mail store |
| **`davbay`** | [`foisalislambd/davbay`](https://github.com/foisalislambd/davbay) | — *(via `443`)* | `8082` | CalDAV (RFC 4791) calendars & scheduling, CardDAV (RFC 6352) address books, WebDAV sync-collection |

---

## Key Features

- **Mail-Native Ops Admin Console (`/admin`):** Live 5-engine status strip, 24-hour mail flow, Domains & DNS checklist (`MX`, `SPF`, `DKIM` generate/rotate, `DMARC`, `MTA-STS`, `SRV`), Mailbox inspector drawer, Mail Queue control, split-pane Quarantine inspector, Routing/Relayhosts/TLS Policy maps, RBAC Domain Admins, and Audit Logs.
- **Fast, Modern Webmail, Calendar & Contacts (`/webmail`, `/calendar`, `/contacts`):** 3-pane JMAP inbox with clickable `SPF · DKIM · DMARC · MxShield` authentication trust popover, inline quick reply, interactive Month/Week/Day CalDAV calendar grid, and 2-pane CardDAV contacts—switchable in one click via the App Rail or `Ctrl+K`.
- **Automatic TLS & Zero-Downtime SNI Reload:** Built-in RFC 8555 ACME v2 HTTP-01 client (`src/tls/`) with `rustls`, shared read-only certificates across `mailox`, `mxwire`, and `dovecrate`, and `POST /api/v1/tls/reload`.
- **Zero-Trust Security by Default:** `#![forbid(unsafe_code)]`, Argon2id password hashing, SHA-256 hashed API keys & sessions, RFC 6238 TOTP & WebAuthn 2FA, per-protocol App Passwords, OAuth2/OIDC (PKCE S256 + JWKS), Valkey brute-force IP banning + sliding-window rate limits, HSTS/CSP/CSRF headers, and non-root containers.
- **Client Autodiscovery:** Native Microsoft Outlook Autodiscover XML, Mozilla Thunderbird Autoconfig XML, Apple iOS/macOS `.mobileconfig`, and RFC 8461 `/.well-known/mta-sts.txt`.
- **Observability & Verified Backups:** Built-in Watchdog health probes, Prometheus `/metrics`, Webhook/Pushover/SMTP alerts, and SHA-256-verified `mailox backup` / `mailox restore` archives.

---

## Install

```bash
cargo install mailox
```

## Quick Start

### Production Deployment (Docker Compose + `ghcr.io`)

```bash
git clone https://github.com/foisalislambd/mailox.git /opt/mailox
cd /opt/mailox

# 1. Idempotently generate strong secrets in /opt/mailox/.env and runtime dirs
MAILOX_HOSTNAME=mail.example.com \
MAILOX_ADMIN_EMAIL=postmaster@example.com \
  ./deploy/install.sh

# 2. Pull pre-built GHCR images and launch the 5-engine production stack
docker compose --env-file /opt/mailox/.env \
  -f docker-compose.yml -f docker-compose.prod.yml up -d

# Optional: include ClamAV antivirus scanning
docker compose --env-file /opt/mailox/.env \
  -f docker-compose.yml -f docker-compose.prod.yml --profile clamav up -d
```

Pin a specific release across all 5 engines by setting `MAILOX_VERSION=v0.1.0` in `/opt/mailox/.env` (see `.env.example`).

### Local Development (In-Memory — No Postgres or Valkey Required)

```bash
# Build frontend assets once (or run `npm run dev` inside web/)
(cd web && npm ci && npm run build)

# Start Mailox control plane + UI on http://127.0.0.1:8080
MAILOX_BOOTSTRAP_API_KEY=dev-secret cargo run --bin mailox -- serve --in-memory
```

- **Admin Console:** `http://127.0.0.1:8080/admin`
- **Webmail / Calendar / Contacts:** `http://127.0.0.1:8080/webmail`
- **Health JSON:** `http://127.0.0.1:8080/api/v1/health`
- **Prometheus Metrics:** `http://127.0.0.1:8080/metrics`

---

## Documentation

| Guide | Description |
| --- | --- |
| [**Architecture Guide**](docs/ARCHITECTURE.md) | 5-engine topology, port matrix, inbound/outbound/JMAP/DAV/ACME data flows, PostgreSQL & Valkey roles |
| [**Production Deployment**](docs/PRODUCTION-DEPLOY.md) | Ubuntu/Debian VPS setup, UFW firewall, `install.sh`, `docker-compose.prod.yml`, systemd, zero-downtime upgrades |
| [**DNS & Deliverability**](docs/DNS-AND-DELIVERABILITY.md) | Exact `A`/`AAAA`, `PTR`, `MX`, `SPF`, RSA+Ed25519 `DKIM`, `DMARC`, `MTA-STS`, `TLS-RPT`, `DANE TLSA`, and `SRV` records |
| [**Client Setup Guide**](docs/CLIENT-SETUP.md) | Apple Mail, Thunderbird, Outlook, iOS/macOS CalDAV/CardDAV, DAVx⁵, JMAP, 2FA & App Passwords |
| [**Backup & Recovery**](docs/BACKUP-AND-RECOVERY.md) | Automated backups & tested disaster recovery for PostgreSQL, Valkey, Maildir, DKIM keys, and ACME certs |
| [**Security Architecture**](docs/SECURITY.md) | `#![forbid(unsafe_code)]`, SMTP smuggling defense, archive/XXE bounds, HSTS/CSP/CSRF, RBAC, 2FA & disclosure |
| [**Releasing (`VERSION.md`)**](docs/RELEASING.md) | Strict-semver `VERSION.md` release pipeline across all 5 repos & `ghcr.io` image tagging |
| [**REST API Reference**](docs/api.md) | `/api/v1/*` endpoints, authentication, domains, mailboxes, aliases, DKIM, quarantine & bans |
| [**Configuration Reference**](docs/configuration.md) | `mailox.toml` and environment variable reference |
| [**Mailcow Migration**](docs/mailcow-migration.md) | 18-container Mailcow feature mapping and migration checklist |

---

## `VERSION.md` Release Workflow

Releases across all 5 Mailox repositories are driven exclusively by the root [`VERSION.md`](VERSION.md) file:

1. Update `VERSION.md` (e.g. `0.1.0` → `0.2.0`) and keep `Cargo.toml` (`[workspace.package].version`) in sync.
2. Push or merge to `main`.
3. `.github/workflows/release.yml` validates strict semver (`X.Y.Z`) and compares against the highest `vX.Y.Z` tag:
   - If `VERSION.md <= latest_tag`, the workflow exits cleanly and skips publishing.
   - If `VERSION.md > latest_tag`, it runs the full Rust + Web quality gate, publishes `ghcr.io/foisalislambd/mailox:{vX.Y.Z,X.Y,latest}`, tags `vX.Y.Z`, and creates a GitHub Release with `mailox-vX.Y.Z-linux-x86_64.tar.gz` and `SHA256SUMS.txt`.

---

## Contributing & Development

See [`AGENTS.md`](AGENTS.md) and [`CONTRIBUTING.md`](CONTRIBUTING.md) for engineering invariants and contribution guidelines. Before opening a PR, verify the full quality gate:

```bash
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
python3 tools/check.py --all
(cd web && npx tsc --noEmit && npm run build)
```

## License

Dual-licensed under **MIT** OR **Apache-2.0**. See [LICENSE](LICENSE).
