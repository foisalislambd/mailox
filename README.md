# Mailox

[![Crates.io](https://img.shields.io/crates/v/mailox.svg)](https://crates.io/crates/mailox)
[![Docs.rs](https://docs.rs/mailox/badge.svg)](https://docs.rs/mailox)
[![CI](https://github.com/foisalislambd/mailox/actions/workflows/ci.yml/badge.svg)](https://github.com/foisalislambd/mailox/actions/workflows/ci.yml)
[![License: MIT OR Apache-2.0](https://img.shields.io/badge/license-MIT%20OR%20Apache--2.0-blue.svg)](LICENSE)

**Mailox** is a modern, lightweight, memory-safe Rust mail suite — a Mailcow-style mail server built from focused engines: SMTP, IMAP/POP3, anti-spam, and calendar/contacts, with an admin panel and webmail served at your mail hostname (`https://mail.example.com`). Built with `#![forbid(unsafe_code)]`, it covers domain/mailbox management, DKIM, DNS record guidance with live checks, automatic Let's Encrypt certificates, client autoconfig/autodiscover, MTA-STS, brute-force protection, and SHA-256-verified backups.

📚 **Full documentation: [docs/](docs/README.md)** — installation, DNS, first setup, mail clients, administration, security, backup, API, architecture, and an [AI agent guide](docs/ai-agent-guide.md).

## Highlights

- **Panel at your mail hostname** — Traefik edge proxy on 80/443, automatic Let's Encrypt, HTTP→HTTPS redirect, responsive light/dark UI, real admin + mailbox login with TOTP/WebAuthn.
- **Complete mail flow** — inbound SMTP with anti-spam scoring and quarantine, authenticated submission with DKIM signing, IMAP4rev2/POP3/JMAP mail store with full-text search, sieve filters and vacation replies.
- **Calendar & contacts** — CalDAV/CardDAV for every mailbox, in the panel and in external clients.
- **DNS done right** — the panel lists every required record (A, MX, SPF, DKIM, DMARC, autoconfig, SRV, MTA-STS, TLS-RPT) with copy buttons and a live ok/missing/mismatch check.
- **Zero `unsafe` Rust** — Argon2id password hashing, app passwords, fail2ban-style guard, Prometheus metrics, verified encrypted backups.

## Screenshots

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

You need a Linux server with Docker, a domain, and ports 25/80/143/443/465/587/993/995/4190 open. First point the mail hostname at the server (A record `mail` → server IP, **DNS-only, not proxied**), then:

```bash
git clone https://github.com/foisalislambd/mailox.git
cd mailox
MAILOX_HOSTNAME=mail.example.com \
MAILOX_DOMAIN=example.com \
MAILOX_PUBLIC_URL=https://mail.example.com \
MAILOX_ADMIN_EMAIL=postmaster@example.com \
./deploy/install.sh
docker compose --env-file /opt/mailox/.env -f docker-compose.yml up -d
curl https://mail.example.com/healthz
```

`install.sh` generates all secrets and engine/proxy configs under `/opt/mailox/` (`.env` is mode 600 — never commit or share it). Then log in at `https://mail.example.com` as `postmaster@example.com` with the generated `MAILOX_ADMIN_PASSWORD` from `/opt/mailox/.env`, add your domain, and publish the DNS records shown on the panel's DNS page.

Step by step: [Installation](docs/installation.md) → [DNS and certificates](docs/dns-and-certificates.md) → [First setup](docs/first-setup.md).

### Try it without a server

```bash
cargo install mailox
mailox serve --in-memory   # local control-plane try-out, not production mail
```

## DNS records

The panel DNS page is the source of truth; in short, per domain:

| Type | Name | Value |
| --- | --- | --- |
| A | `mail` | your server IP (DNS-only, never proxied) |
| MX | `@` | `10 mail.example.com` |
| TXT | `@` | `v=spf1 mx -all` |
| TXT | `mailox._domainkey` | DKIM value shown by the panel |
| TXT | `_dmarc` | `v=DMARC1; p=quarantine; rua=mailto:dmarc@example.com; adkim=s; aspf=s` |
| CNAME | `autoconfig`, `autodiscover` | `mail.example.com` |
| PTR | reverse of server IP | `mail.example.com` — set at your VPS/hosting provider panel (server > reverse DNS / rDNS), **not** in domain DNS; the panel DNS page checks it live |

Plus SRV, MTA-STS and TLS-RPT records — see [DNS and certificates](docs/dns-and-certificates.md).

## Mail client settings

| Setting | Value |
| --- | --- |
| Username | full email address |
| IMAP | `mail.example.com:993` SSL/TLS (or 143 STARTTLS) |
| POP3 | `mail.example.com:995` SSL/TLS |
| SMTP | `mail.example.com:587` STARTTLS (or 465 SSL), authentication required |
| CalDAV/CardDAV | `https://mail.example.com/` with discovery |

Autoconfig/autodiscover can fill these in automatically. Details: [Mail clients](docs/mail-clients.md).

## Architecture

Five focused Rust engines plus PostgreSQL, Valkey, and a Traefik edge proxy:

| Engine | Role | Ports |
| --- | --- | --- |
| **[mailox](https://github.com/foisalislambd/mailox)** | Control plane, admin panel, webmail, REST API, provisioning, DKIM, DNS checks, backups | 8080 behind proxy |
| **[mxwire](https://github.com/foisalislambd/mxwire)** | SMTP/MTA, submission, outbound queue, DKIM signing | 25, 465, 587 |
| **[dovecrate](https://github.com/foisalislambd/dovecrate)** | Mail store, IMAP4rev2, POP3, LMTP, ManageSieve, JMAP, full-text search | 143, 993, 995, 4190 |
| **[mxshield](https://github.com/foisalislambd/mxshield)** | Anti-spam: SPF/DKIM/DMARC/ARC, DNSBL, greylisting, Bayes, quarantine | internal |
| **[davbay](https://github.com/foisalislambd/davbay)** | CalDAV, CardDAV, WebDAV | internal |

Mailbox creation provisions the mail store and SMTP routing automatically. Full picture: [Architecture](docs/architecture.md).

## Configuration

Secrets and deployment settings live in `/opt/mailox/.env`; generated engine/proxy configs in `/opt/mailox/config/`. Key variables: `MAILOX_HOSTNAME`, `MAILOX_DOMAIN`, `MAILOX_PUBLIC_URL`, `MAILOX_ADMIN_EMAIL`, `MAILOX_VERSION` (image pin). Reference: [Configuration reference](docs/configuration-reference.md). API: [API reference](docs/api-reference.md).

## Backup, upgrade, troubleshooting

```bash
mailox --config mailox.toml backup --output ./mailox-backup.tar.gz   # SHA-256 verified, optional encryption
mailox update-check
./deploy/update.sh
```

Guides: [Backup and restore](docs/backup-restore.md) · [Upgrading](docs/upgrading.md) · [Troubleshooting](docs/troubleshooting.md) · [Security](docs/security.md) · [Anti-spam](docs/antispam.md) · [Administration](docs/administration.md)

## Status and honest limits

Current release: **0.2.3**. The core flow — panel, login, DNS guidance, provisioning, DKIM signing, anti-spam, webmail, calendar/contacts, backup/restore — is implemented and live-tested. This is not 1.0.0 yet: some Mailcow-parity rows remain partial (for example ARC/SRS call-sites, greylist daemon wiring, per-user spam settings), tracked in the audit reports under `audit/` and `CHANGELOG.md`. Real external mail also needs your DNS + PTR published; no mail server can skip that.

## License

Dual-licensed under either of:

- **MIT License** ([LICENSE-MIT](LICENSE-MIT) or <https://opensource.org/licenses/MIT>)
- **Apache License, Version 2.0** ([LICENSE-APACHE](LICENSE-APACHE) or <https://www.apache.org/licenses/LICENSE-2.0>)

at your option.
