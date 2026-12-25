# Mailox

[![Crates.io](https://img.shields.io/crates/v/mailox.svg)](https://crates.io/crates/mailox)
[![Docs.rs](https://docs.rs/mailox/badge.svg)](https://docs.rs/mailox)
[![CI](https://github.com/foisalislambd/mailox/actions/workflows/ci.yml/badge.svg)](https://github.com/foisalislambd/mailox/actions/workflows/ci.yml)
[![License: MIT OR Apache-2.0](https://img.shields.io/badge/license-MIT%20OR%20Apache--2.0-blue.svg)](LICENSE)

**Mailox** is a modern, lightweight, memory-safe Rust mail suite control plane and orchestrator. Built with `#![forbid(unsafe_code)]`, it brings together domain and mailbox management, a clean Admin Console and JMAP/DAV Webmail UI, automated ACME TLS with dynamic SNI, client Autodiscover/Autoconfig, MTA-STS, brute-force protection, a health watchdog, and SHA-256-verified backups in a single fast binary.

## Highlights

- **Single binary control plane** — REST Admin API, Admin Console, and Webmail UI served over HTTP/HTTPS.
- **Zero `unsafe` Rust** — memory-safe by default with low CPU and RAM footprint.
- **Built-in TLS & client setup** — ACME HTTP-01/DNS-01 certificate lifecycle, dynamic SNI, Apple `mobileconfig`, Thunderbird Autoconfig, and Outlook Autodiscover.
- **Security & reliability** — Argon2id password hashing, TOTP/WebAuthn MFA, OIDC/OAuth2, DKIM key generation (Ed25519 / RSA), brute-force guard, Prometheus metrics, and verified `tar.gz` backup/restore.

## Screenshots

The panel is served at your mail hostname (for example `https://mail.example.com`), responsive on desktop and mobile, with light and dark themes.

| Overview (light) | Overview (dark) |
| --- | --- |
| ![Overview, desktop light](docs/screenshots/overview-desktop-light.png) | ![Overview, desktop dark](docs/screenshots/overview-desktop-dark.png) |

| DNS records | Mailboxes |
| --- | --- |
| ![DNS records with live check](docs/screenshots/dns-desktop-light.png) | ![Mailbox management](docs/screenshots/mailboxes-desktop-light.png) |

| Webmail (desktop) | Settings |
| --- | --- |
| ![Webmail, desktop](docs/screenshots/webmail-desktop-light.png) | ![Settings](docs/screenshots/settings-desktop-light.png) |

| Login | Overview (mobile) | Webmail (mobile) |
| --- | --- | --- |
| ![Login](docs/screenshots/login-desktop-light.png) | ![Overview, mobile](docs/screenshots/overview-mobile-light.png) | ![Webmail, mobile](docs/screenshots/webmail-mobile-light.png) |

## Quick Start

### 1. Run the Full Mailox Stack with Docker Compose (Recommended)

Launch Mailox together with **mxwire**, **dovecrate**, **mxshield**, **davbay**, PostgreSQL, and Valkey:

```bash
git clone https://github.com/foisalislambd/mailox.git
cd mailox
cp .env.example .env
# Edit .env with your hostname, database password, and admin credentials
docker compose up -d
```

Open the Admin Console & Webmail UI at `http://localhost:8080` and verify health:

```bash
curl http://localhost:8080/healthz
```

### 2. Install via Cargo

Available on [crates.io/crates/mailox](https://crates.io/crates/mailox):

```bash
cargo install mailox
```

Try it locally in seconds with no external database required:

```bash
mailox serve --in-memory
```

### 3. Run Standalone with Docker

```bash
docker pull ghcr.io/foisalislambd/mailox:latest
docker run -d --name mailox \
  -p 8080:8080 -p 8443:8443 \
  -v $(pwd)/mailox.example.toml:/etc/mailox/mailox.toml:ro \
  ghcr.io/foisalislambd/mailox:latest
```

### 4. Build from Source

```bash
git clone https://github.com/foisalislambd/mailox.git
cd mailox
cargo build --release
./target/release/mailox --help
```

## Easy Usage & Configuration Guide

Start by copying the example configuration:

```bash
cp mailox.example.toml mailox.toml
```

Minimal `mailox.toml`:

```toml
[server]
http_bind = "0.0.0.0:8080"
hostname = "mail.example.com"
static_web_dir = "web/dist"

[database]
url = "postgres://mailox:change-me@localhost:5432/mailox"
max_connections = 16

[cache]
valkey_url = "redis://localhost:6379/0"
```

### Common CLI Commands

```bash
# Start the control plane (use --in-memory for quick local testing)
mailox --config mailox.toml serve
mailox serve --in-memory

# Add a hosted mail domain
mailox --config mailox.toml domain add example.com --description "Primary domain"

# Create a user mailbox (default quota: 3072 MB)
mailox --config mailox.toml mailbox add alice@example.com --password "strong-passphrase" --name "Alice" --quota-mb 5120

# Generate a DKIM keypair (ed25519, rsa2048, or rsa4096) and print its DNS TXT record
mailox --config mailox.toml dkim generate example.com --selector mailox --algorithm ed25519 --save

# Run configuration, database, cache, and TLS diagnostics
mailox --config mailox.toml doctor

# Create and restore a complete backup (state, certs, mail, DAV, config;
# SHA-256 verified, optionally passphrase-encrypted via MAILOX_BACKUP_PASSPHRASE)
mailox --config mailox.toml backup --output ./mailox-backup.tar.gz
mailox --config mailox.toml restore --input ./mailox-backup.tar.gz

# Check for a newer release; upgrade with deploy/update.sh
mailox update-check

# Generate an Argon2id password hash
mailox hash-password "strong-passphrase"
```

### Ports & Endpoints

| Port / Path | Purpose |
| :--- | :--- |
| `8080` | HTTP Admin API, Admin Console, Webmail UI, Autodiscover, ACME HTTP-01 |
| `8443` | HTTPS (when TLS is enabled) |
| `GET /healthz` | Liveness and readiness health check |
| `GET /metrics` | Prometheus metrics |

## The Mailox Suite

Mailox is built as five focused, standalone Rust engines that work seamlessly together or independently:

| Engine | Crate | Role |
| :--- | :--- | :--- |
| **[mailox](https://github.com/foisalislambd/mailox)** | [`mailox`](https://crates.io/crates/mailox) | Control plane, Admin API & Web UI, Webmail, ACME TLS, Autodiscover, Watchdog, and Backup CLI |
| **[mxwire](https://github.com/foisalislambd/mxwire)** | [`mxwire`](https://crates.io/crates/mxwire) | Async SMTP / MTA server, submission, outbound queue, DKIM signing, and MTA-STS / DANE |
| **[mxshield](https://github.com/foisalislambd/mxshield)** | [`mxshield`](https://crates.io/crates/mxshield) | Anti-spam, SPF/DKIM/DMARC/ARC authentication, Bayes classifier, and MIME/macro security |
| **[dovecrate](https://github.com/foisalislambd/dovecrate)** | [`dovecrate`](https://crates.io/crates/dovecrate) | Mail store, IMAP4rev2/IMAPS, POP3/POP3S, LMTP, ManageSieve, JMAP, and Tantivy full-text search |
| **[davbay](https://github.com/foisalislambd/davbay)** | [`davbay`](https://crates.io/crates/davbay) | CalDAV, CardDAV, and WebDAV server for calendars, contacts, tasks, and iMIP scheduling |

## Release 0.2.0 (wave 2)

User features (Sieve filters, vacation, forwarding, domain aliases,
temporary aliases, mailbox/domain edit, queue hold/retry), platform
(complete encrypted backups + restore, settings API, API-key lifecycle,
update mechanism, autoconfig/MTA-STS/TLS-RPT, real WebAuthn, fail2ban +
real client IP), and wave-2 engine contracts: dovecrate Argon2 PHC sync
+ protocol toggles + JMAP service auth, davbay admin provisioning on its
own database, mxshield token/ClamAV env wiring. Engine service secrets
are generated by `deploy/install.sh` into `.env`. See
[CHANGELOG.md](CHANGELOG.md) for the full notes and honest known limits
(this is not 1.0.0; audit rows remain).

## License

Dual-licensed under either of:

- **MIT License** ([LICENSE-MIT](LICENSE-MIT) or <https://opensource.org/licenses/MIT>)
- **Apache License, Version 2.0** ([LICENSE-APACHE](LICENSE-APACHE) or <https://www.apache.org/licenses/LICENSE-2.0>)

at your option.
