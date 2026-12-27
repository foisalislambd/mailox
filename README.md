# Mailox

[![Crates.io](https://img.shields.io/crates/v/mailox.svg)](https://crates.io/crates/mailox)
[![Docs.rs](https://docs.rs/mailox/badge.svg)](https://docs.rs/mailox)
[![CI](https://github.com/foisalislambd/mailox/actions/workflows/ci.yml/badge.svg)](https://github.com/foisalislambd/mailox/actions/workflows/ci.yml)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)

Current release: **0.2.25** (engines: mxwire 0.2.6 · dovecrate 0.2.7 · mxshield 0.2.2 · davbay 0.2.3). Apache-2.0 only.

**Mailox** is a modern, lightweight, memory-safe Rust mail suite — a Mailcow-style mail server built from focused engines: SMTP, IMAP/POP3, anti-spam, and calendar/contacts, with an admin panel and webmail served at your mail hostname (`https://mail.example.com`). Built with `#![forbid(unsafe_code)]`, it covers domain/mailbox management, DKIM, DNS record guidance with live checks, automatic Let's Encrypt certificates, client autoconfig/autodiscover, MTA-STS, brute-force protection, and SHA-256-verified backups.

📚 **Full documentation: [docs/](docs/README.md)** — installation, DNS, first setup, mail clients, administration, security, backup, API, architecture, and an [AI agent guide](docs/ai-agent-guide.md).

## Highlights

- **Panel at your mail hostname** — Traefik edge proxy on 80/443, automatic Let's Encrypt, HTTP→HTTPS redirect, responsive light/dark UI, real admin + mailbox login with TOTP/WebAuthn.
- **Complete mail flow** — inbound SMTP with anti-spam scoring and quarantine, authenticated submission with dual DKIM signing, ARC sealing/verification and SRS forwarding rewrites wired into the live mail path, IMAP4rev2/POP3/JMAP mail store with full-text search, Sieve filters and vacation replies, Exchange ActiveSync basic mail sync (incl. Search and attachment fetch).
- **Calendar & contacts** — CalDAV/CardDAV for every mailbox, in the panel and in external clients.
- **DNS done right** — the panel lists every required record (A, MX, SPF, DKIM, DMARC, autoconfig, SRV, MTA-STS, TLS-RPT) with copy buttons and a live ok/missing/mismatch check.
- **Easy to use** — setup wizard (domain -> DNS -> mailbox -> test mail), admin "Login as user" with banner + audit log, generated mailbox passwords with copy-all summary, command palette, keyboard shortcuts (`?`), webmail autocomplete, draft autosave and undo-send.
- **Zero `unsafe` Rust** — Argon2id password hashing, app passwords, fail2ban guard with optional nftables firewall bans, Prometheus metrics, verified encrypted backups.
- **Identity both ways** — OAuth2/OIDC provider for your other apps (discovery, JWKS, PKCE, refresh rotation), plus external LDAP/AD and OIDC (Keycloak) login.
- **Migration & operations** — imapsync-style sync jobs, mailbox templates, per-user/domain spam settings auto-synced to mxshield (effective on the next scan, no restart), real quota usage in the panel, System → Logs live-tail log viewer UI (service/level filter, search, pause, download; secrets redacted), SNI multi-certificate support. ClamAV antivirus is **on by default** in the shipped compose stack (~1–1.5 GB RAM for signatures).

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

## Testing & Results (2026-12-25, v0.2.10)

Live-tested on 2026-12-25 against a real deployment (`mail.tufily.com`,
mailox v0.2.10) with external checks: [mail-tester.com](https://mail-tester.com),
a real Gmail mailbox, authenticated submission (587 STARTTLS), IMAP
verification, and SHA-256 comparison of every attachment. Results are
reported as measured, including the failures — see
[Known issues](#known-issues-found-in-testing-2026-12-25) below.

### Deliverability

| Test | Result |
| --- | --- |
| mail-tester, plain text | **10/10** — SPF, dual DKIM (Ed25519 + RSA), DMARC `p=quarantine`, PTR/HELO aligned, not on any of 20 IPv4 blocklists checked |
| mail-tester, invoice HTML + inline image + PDF | **8.4/10** — the deduction was `HTML_IMAGE_ONLY` (too much image, too little text in the message itself), a content issue, not authentication; a leaner invoice scored 8.6/10 |
| Gmail, plain mail | **Inbox** |
| Gmail, invoice HTML + PDF | **Spam folder**, despite `spf=pass`, `dkim=pass` (RSA) and `dmarc=pass` — this is new-domain/new-IP reputation plus invoice-style content, and we state it plainly: do not expect inbox placement for invoice-style mail from a brand-new domain until it builds sending history |

Dual DKIM earned its keep in this test: mail-tester passed the Ed25519
signature, Gmail passed the RSA signature (Google does not verify Ed25519).
Either signature alone would have failed somewhere.

### Why did the invoice mail land in spam?

Because **authentication passing is necessary, not sufficient.** SPF, DKIM
and DMARC prove the mail really came from your domain; they do not prove
recipients want it. Gmail also weighs sender reputation, message content
and recipient engagement — and on those, a brand-new domain starts at zero.

The evidence from this test points at reputation + content, not a server
bug: earlier the same day a plain mail from the same domain landed in the
Gmail **inbox**, while the invoice mail went to **spam** with
`spf=pass`, `dkim=pass` and `dmarc=pass`. What was different:

- **New domain, new IP, no sending history.** `tufily.com` had essentially
  never sent mail before this test, so Gmail had no positive reputation to
  go on. This is the classic cold-sender pattern.
- **Invoice-style content.** "Invoice/payment" wording, a money amount, a
  PDF attachment and a large inline image with little text — the same
  image-heavy shape mail-tester deducted for (`HTML_IMAGE_ONLY`). Phishing
  mail imitates invoices constantly, so filters treat the pattern harshly
  from unknown senders.
- **No prior engagement.** The recipient had never received, opened,
  replied to or saved mail from this sender before.
- **Small mismatches that add up.** A "Billing" display name sending from a
  `test@` address, the inline logo also marked as an attachment, and links
  pointing at the same-day mail hostname rather than the main domain.

How to avoid it on your own server (general guidance; inbox placement is
never guaranteed by any mail server):

- **Warm up gradually.** Start with small volumes to real recipients who
  expect your mail. Ask early recipients to mark "Not spam", reply, and add
  you to their contacts — that engagement is what builds reputation.
- **Keep authentication perfect** — SPF, DKIM, DMARC and matching PTR/HELO,
  which mailox sets up and checks on the DNS page. It will not rescue a
  cold domain by itself, but failing it makes everything worse.
- **Write lean invoice mail.** More real text than image, a small or no
  inline logo (with alt text), a plain-text alternative part, links only
  to your own domain, no URL shorteners, no ALL-CAPS or hype subject lines.
- **Send consistently** from the same domain/addresses, keep bounce and
  complaint rates low, never send to bought or scraped lists, and use a
  separate subdomain for bulk/marketing mail so it cannot poison your
  transactional reputation.
- **Send invoices from a real billing address** (e.g. `billing@`) with a
  matching display name, link to your main domain, and mark inline images
  `inline`, not `attachment`.
- **Do not** add `List-Unsubscribe` to transactional invoices, soften your
  DMARC policy, or rotate IP/domain to escape spam placement — none of
  those fix a cold reputation, and the last one resets it to zero.
- **Watch the signals.** Publish DMARC and actually read the aggregate
  reports (create the `dmarc@` mailbox the record points at — see Known
  issues), and check Google Postmaster Tools once you send real volume.

Expect placement to improve as the domain builds history. Until then,
invoice-style mail from a fresh domain landing in spam is normal behaviour
for Gmail, not a sign your server is misconfigured — the 10/10 plain-mail
score and all-pass authentication above are the parts mailox controls.

### Attachments

Webmail compose uploads attachments to the mail store and sends them
with the message (drag/drop/paste or file picker, per-file upload
progress; 25 MiB total per message, 25 MiB max per file). Received
attachments download from the reader, with inline preview for images.
Drafts saved from compose keep their attachments too.

Self-sent and fetched back over IMAP; every received file was
SHA-256-identical to what was sent. The effective size limit is a 25 MiB
raw message (`SIZE 26214400`), i.e. about 18.7 MB of binary attachment
after base64 encoding.

| Attachment | Size | Result |
| --- | --- | --- |
| PDF invoice | 646 B | ✅ received, hash identical |
| PNG image | 63,551 B | ✅ received, hash identical |
| ZIP (PDF + PNG + text) | 59,420 B | ✅ received, hash identical, members intact |
| Binary file | 5 MiB | ✅ received, hash identical |
| Binary file | 10 MiB | ✅ received, hash identical |
| Binary file, near limit | 18.8 MB (25.4 MB raw, 96.9% of limit) | ✅ received, hash identical |
| Oversize, `SIZE` declared | 20,000,000 B | ✅ cleanly rejected `552 5.3.4 Message size … exceeds fixed maximum 26214400` |
| Oversize, no `SIZE` declared (raw `DATA`) | 20,000,000 B | ✅ `552 5.3.4` after the terminating dot, connection stays usable (fixed in mxwire 0.2.5; v0.2.10 dropped the connection when the message used bare-LF lines) |
| External inbound PDF (port 25, unauthenticated) | — | ✅ greylisted `451` first, accepted on retry ~65 s later, hash identical, delivered to INBOX |

### Speed

Medians measured on the live server (4 CPU / 8 GB VPS) and from an external
host; small samples, not a benchmark suite.

| Measurement | Median |
| --- | --- |
| SMTP submission (587 STARTTLS + auth + send) | **0.13 s** |
| Delivery to mailbox / Gmail MX accepted | **~5 s** (dominated by a ~5 s queue-scheduler tick) |
| External inbound SMTP accept (post-greylist) | **0.23 s**, in INBOX effectively immediately |
| IMAP login (993) | **0.11–0.14 s** |
| Panel page time-to-first-byte (external, direct HTTPS) | **0.06 s** |
| TLS 1.3 handshake incl. TCP connect (443/993/995/465/587) | **~0.02 s** |
| Whole stack RAM (9 containers) | **~450 MiB fresh, ~700 MiB after use** |

### Functional checks that passed

- Health/version endpoints; all engines healthy; mailbox create/get/delete.
- SMTP submission on 587 and 465, IMAP (login/list/fetch/search), POP3S.
- Sieve filter create + `fileinto "Junk"` delivery; ManageSieve banner/capabilities.
- Greylisting (`451` then accept on retry), GTUBE spam-pattern rejection
  (`550 5.7.1`), open-relay rejection, unknown-recipient `550`.
- Backup create/download/restore with state intact; missing-backup restore rejected.
- App-password create/verify/delete and SMTP login; TOTP enrol/verify/reject/delete.
- Webmail login, JMAP `Mailbox/get` + `Email/query`; autoconfig/autodiscover
  and Apple mobileconfig endpoints respond with real domain/hostname/settings (placeholder content fixed in 0.2.14).

## Known issues (found in testing, 2026-12-25)

Found in the same live v0.2.10 testing above. All of the major issues
from that pass are fixed as of v0.2.14 (recipient reload, CalDAV/CardDAV
path, vacation/forwarding, app-password IMAP, queue shrink,
autodiscovery placeholders, DMARC mailbox, oversize-without-SIZE 552).

Smaller findings from that pass and their status: backup-restore
applied-counts report applied/skipped/failed honestly (v0.2.20);
forged spam-header stripping on submission (mxwire), fresh-mailbox
special-use folders and real quota usage (dovecrate 0.2.5+, panel sync
v0.2.21) are fixed. Scheduled backups failing every tick on
root-owned `.bak` leftovers in the config tree are fixed in v0.2.25
(unreadable files are skipped with a warning, init-perms chowns the
config directory).

## Feature comparison: mailox vs Mailcow + SOGo

Condensed from the full 66-row comparison in
[docs/feature-comparison.md](docs/feature-comparison.md). The mailox column
is current main (v0.2.25) plus the live testing above; the Mailcow + SOGo column is a
**reference** column (what Mailcow/SOGo are known to ship), not
live-measured against a Mailcow install in this pass.

Legend: ✅ Works · 🟡 Partial · ❌ Missing · ➕ mailox ahead here.

| Feature | mailox v0.2.25 | Mailcow + SOGo (reference) |
| --- | --- | --- |
| SMTP inbound + submission (25/587/465) | ✅ mxwire, AUTH over TLS only, sender-login enforcement, open-relay denied | ✅ Postfix |
| IMAP / POP3 | ✅ dovecrate IMAP4rev1/rev2 (IDLE, CONDSTORE/QRESYNC, SORT/THREAD, ACL, QUOTA), POP3S | ✅ Dovecot, very mature |
| JMAP | ➕ ✅ native (session, Mailbox/Email/Thread, blob up/download, push); webmail is built on it | ❌ no native JMAP |
| Webmail / calendar / contacts UI | 🟡 real JMAP webmail + panel calendar/contacts; shallower than SOGo | ✅ SOGo, mature groupware UI |
| CalDAV / CardDAV | ✅ davbay engine, public `/dav` path + well-known redirect fixed in v0.2.13 | ✅ SOGo |
| ActiveSync / EAS | 🟡 dovecrate mail sync (FolderSync/Sync/Ping/Provision/SendMail/MoveItems/Search/ItemOperations attachment fetch) at public `/Microsoft-Server-ActiveSync`; **no calendar/contacts/tasks sync, no GAL search, no Settings/ResolveRecipients, FilterType windows ignored** (CalDAV/CardDAV instead) | 🟡 available in Mailcow (off/limited by default) |
| Antispam scoring | ✅ mxshield heuristic symbols + thresholds + quarantine; per-mailbox/domain thresholds, greylist/Bayes opt-outs and allow/block policies auto-synced to mxshield on change/startup/every 5 min | ✅ Rspamd, far larger ecosystem |
| Bayes / greylisting / DNSBL / fuzzy | ✅ Bayes + greylisting; 🟡 DNSBL and fuzzy are basic | ✅ Rspamd modules |
| Antivirus | ✅ ClamAV **on by default** in shipped compose (fail-open while signatures load, opt out with `MAILOX_DISABLE_CLAMAV=1`); attachment/macro inspection built in | ✅ ClamAV on by default + Olefy |
| Quarantine | ✅ store + panel list/release; release trains Bayes ham, learn-spam trains spam | ✅ Rspamd + Mailcow UI, release trains Bayes |
| DKIM signing | ➕ ✅ dual Ed25519 + RSA auto-reconciled per domain, both records on the DNS page | ✅ RSA (Ed25519 possible) |
| SPF/DKIM/DMARC verification | ✅ in mxshield, DMARC `p=reject` hard-rejects | ✅ Rspamd |
| ARC / SRS | ✅ wired: mxwire verifies inbound ARC chains and ARC-seals forwards; SRS0/SRS1 envelope rewrite on external forwarding, bounces reversed at RCPT | ✅ wired in |
| BIMI | ➕ 🟡 record/selector/SVG validation | ❌ not in Mailcow core |
| Sieve filters | ✅ panel CRUD + ManageSieve, core extension set | ✅ Pigeonhole, full extension set |
| Vacation / forwarding | ✅ Sieve vacation (once per sender per interval) + redirect forwarding with optional keep-copy, relayed via mxwire | ✅ works |
| Aliases, catch-all, domain aliases, temp aliases | 🟡 all supported, temp aliases first-class; new alias/mailbox inbound works immediately (SIGHUP routing reload) | ✅ aliases/catch-all/domain aliases, temporary aliases |
| Fail2ban / rate limiting | ✅ panel/API bans + SMTP rate limits + optional nftables firewall bans (host agent, off by default) | ✅ netfilter fail2ban |
| 2FA TOTP / WebAuthn | ✅ both real, recovery codes included | ✅ TOTP + WebAuthn/YubiKey OTP |
| App passwords | ✅ work for SMTP, IMAP and POP3 (per-protocol scoping) | ✅ work for mail protocols |
| OAuth2/OIDC provider | ✅ discovery/JWKS, browser + JSON authorize, PKCE, form token endpoint, refresh rotation, persistent Ed25519 signing key (EdDSA ID tokens); external OIDC login verifies RS256/ES256/EdDSA | 🟡 OAuth2 for app access |
| External IdP (LDAP/AD/Keycloak) | ✅ LDAP/AD login + OIDC relying-party login (Keycloak/Authentik), admin-group mapping, optional auto-create mailbox; no directory sync | ✅ supported |
| Backup / restore | ✅ verified snapshots incl. mail/DAV/certs, optional encryption, scheduled | ✅ backup script, documented restore |
| Autoconfig / autodiscover / mobileconfig | ✅ real domain/hostname/settings (placeholder values fixed in v0.2.14); EAS POX Autodiscover included | ✅ works |
| MTA-STS / TLS-RPT | ✅ policy serving + outbound fetch, TLS-RPT report ingestion | 🟡 policy + DNS record |
| TLS certificates | ✅ Traefik Let's Encrypt shared with mail ports via cert-sync; SNI multi-cert selection (exact/wildcard/default) with hot reload and optional direct HTTPS | ✅ ACME for all services, SNI multi-cert |
| DNS records page | ✅ live checks incl. PTR, IPv6, HELO SPF, dual DKIM | ✅ incl. PTR/IPv6 |
| Admin + user panel | ✅ aligned UI, command palette, mobile nav; settings depth smaller | ✅ very complete |
| REST API + metrics | ✅ admin API + keys, Prometheus metrics, health/alerts | ✅ key-based API |
| Multi-domain + domain admins | ✅ with per-domain limits | ✅ |
| Mail queue manager | ✅ list/flush/delete/retry/hold/release API+UI; delivered mail is removed from the queue | ✅ |
| Routing maps (transports/relay/BCC/TLS policies) | ✅ panel CRUD rendered into mxwire config and enforced per recipient (SIGHUP reload) | ✅ all wired into Postfix |
| Sync jobs (imapsync) / templates | ✅ IMAP sync jobs (folder mapping, flags/dates, Message-ID dedup, encrypted stored passwords) + mailbox templates | ✅ |
| Quota / full-text search | ✅ quota enforcement + real usage (IMAP GETQUOTA / JMAP Quota/get, panel synced); ➕ Tantivy FTS on by default | ✅ quota; 🟡 FTS available, often off |
| Mail storage | 🟡 Postgres metadata + content-addressed blobs, dedup/compression; single-node, no replication | ✅ Maildir/dbox, dsync |
| Logs / audit | ✅ audit log + metrics + System → Logs live-tail viewer UI (SSE, service/level filter, search, pause/download, redacted) | ✅ per-service log viewer |
| Resource footprint | ➕ ✅ ~450–700 MiB RAM for the whole stack (measured) | 🟡 typically multi-GB |
| License / architecture | ➕ Apache-2.0, five memory-safe Rust engines | GPL-3.0 / GPL-LGPL, PHP + C daemons |

**Where mailox is ahead:** footprint (small-VPS friendly), native JMAP,
dual DKIM by default, DNS-page detail (PTR/IPv6/HELO SPF), modern panel,
TLS-RPT ingestion, full-text search on by default, permissive licensing.

**Where Mailcow is ahead:** decades of upstream maturity, SOGo groupware
depth and full ActiveSync groupware sync (calendar/contacts/tasks, GAL),
LDAP directory sync, mailbox replication (dsync), and a fuller Sieve
extension set.

**Bottom line:** for a single or small multi-domain server on a small VPS,
mailox covers the core Mailcow job end-to-end and scored 10/10
(plain) on mail-tester live. It is not yet a drop-in Mailcow replacement
for groupware-heavy, enterprise-IdP, or large multi-tenant use — and the
bugs in [Known issues](#known-issues-found-in-testing-2026-12-25) are real
and being fixed.

## Status and honest limits

Current release: **0.2.25**. The core flow — panel, login, setup wizard, login-as-user, DNS guidance, provisioning, dual DKIM + ARC/SRS, anti-spam with ClamAV default-on and spam-settings auto-sync, webmail, calendar/contacts, ActiveSync mail sync, log viewer, backup/restore — is implemented and live-tested. This is not 1.0.0 yet. Honest remaining gaps: EAS calendar/contacts/tasks sync, GAL search and Settings/ResolveRecipients; single-node storage without replication/dsync; no LDAP/AD directory sync (login-time identity mapping only); SOGo-depth groupware UI; fuller Sieve extension set upstream. Tracked in the audit reports under `audit/`, [docs/feature-comparison.md](docs/feature-comparison.md), and `CHANGELOG.md`. Real external mail also needs your DNS + PTR published; no mail server can skip that.

## License

Apache License, Version 2.0 ([LICENSE](LICENSE) or
<https://www.apache.org/licenses/LICENSE-2.0>). Third-party components
(Rust crates, web dependencies, fonts loaded from Google Fonts) remain
under their own licenses; see [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
