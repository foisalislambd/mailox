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
| Oversize, no `SIZE` declared (raw `DATA`) | 20,000,000 B | ⚠️ connection dropped mid-`DATA` with no SMTP error — a sender cannot tell this from a network failure (bug, see Known issues) |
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
  and Apple mobileconfig endpoints respond (content issues below).

## Known issues (found in testing, 2026-12-25)

Found in the same live v0.2.10 testing above. We list them here instead of
hiding them; fixes are planned and this section will shrink as they land.

| Issue | Detail |
| --- | --- |
| **New mailbox/alias not deliverable until mxwire restarts** | Creating a mailbox or alias works in the panel/API and IMAP/POP3/SMTP-auth work immediately, but inbound mail to it returns `550 5.1.1 User unknown` until mxwire fully restarts — the SIGHUP config reload does not reload the virtual mailbox/alias table |
| **CalDAV/CardDAV public path broken** | `https://mail.example.com/dav/...` returns 404 and the webmail DAV proxy returns 401, so external calendar/contacts clients cannot sync yet; `/.well-known/caldav\|carddav` also redirect to a placeholder hostname |
| **Vacation auto-reply not firing** | The setting saves and dovecrate logs the reply as scheduled, but no auto-reply is actually sent |
| **Forwarding not firing** | The keep-copy arrives, but no forwarded copy is sent |
| **App password rejected by IMAP** | App passwords work for SMTP submission but IMAP login with one is rejected |
| **Mail queue list does not shrink** | Delivered messages stay listed as `active` in the queue view, so it keeps growing and cannot be trusted as-is |
| **Autodiscovery placeholders** | Autoconfig/autodiscover still contain placeholder domain/display-name values, and the `autoconfig`/`autodiscover`/`mta-sts` service hostnames need their DNS records published |
| **DMARC report mailbox missing** | The published DMARC record points `rua=` at a `dmarc@` mailbox that is not created automatically, so aggregate reports would bounce until you create it (or an alias) |
| **Oversize mail without `SIZE`** | See Attachments above: dropped connection instead of a clean `552` |

Smaller findings from the same pass: outbound mail still carries inbound
`X-MxShield-*` headers and a self `Authentication-Results: … none` header
that should be stripped on submission; a fresh mailbox starts with only
INBOX (no Junk/Sent/Drafts/Trash auto-created), quota usage shows 0 in
webmail, and backup-restore applied-counts look misleading.

## Feature comparison: mailox vs Mailcow + SOGo

Condensed from the full 66-row comparison in
[docs/feature-comparison.md](docs/feature-comparison.md). The mailox column
is v0.2.10 plus the live testing above; the Mailcow + SOGo column is a
**reference** column (what Mailcow/SOGo are known to ship), not
live-measured against a Mailcow install in this pass.

Legend: ✅ Works · 🟡 Partial · ❌ Missing · ➕ mailox ahead here.

| Feature | mailox v0.2.10 | Mailcow + SOGo (reference) |
| --- | --- | --- |
| SMTP inbound + submission (25/587/465) | ✅ mxwire, AUTH over TLS only, sender-login enforcement, open-relay denied | ✅ Postfix |
| IMAP / POP3 | ✅ dovecrate IMAP4rev1/rev2 (IDLE, CONDSTORE/QRESYNC, SORT/THREAD, ACL, QUOTA), POP3S | ✅ Dovecot, very mature |
| JMAP | ➕ ✅ native (session, Mailbox/Email/Thread, blob up/download, push); webmail is built on it | ❌ no native JMAP |
| Webmail / calendar / contacts UI | 🟡 real JMAP webmail + panel calendar/contacts; shallower than SOGo | ✅ SOGo, mature groupware UI |
| CalDAV / CardDAV | 🟡 davbay engine works, public DAV path broken in v0.2.10 (see Known issues) | ✅ SOGo |
| ActiveSync / EAS | ❌ missing | 🟡 available in Mailcow (off/limited by default) |
| Antispam scoring | ✅ mxshield heuristic symbols + thresholds + quarantine; no Lua/custom rules, no per-user/domain settings | ✅ Rspamd, far larger ecosystem |
| Bayes / greylisting / DNSBL / fuzzy | ✅ Bayes + greylisting; 🟡 DNSBL and fuzzy are basic | ✅ Rspamd modules |
| Antivirus | 🟡 ClamAV supported but **off by default**; attachment/macro inspection built in | ✅ ClamAV on by default + Olefy |
| Quarantine | 🟡 store + panel list/release; release does not train Bayes | ✅ Rspamd + Mailcow UI, release trains Bayes |
| DKIM signing | ➕ ✅ dual Ed25519 + RSA auto-reconciled per domain, both records on the DNS page | ✅ RSA (Ed25519 possible) |
| SPF/DKIM/DMARC verification | ✅ in mxshield, DMARC `p=reject` hard-rejects | ✅ Rspamd |
| ARC / SRS | 🟡 implemented and tested as libraries, **not yet wired** into the live mail path | ✅ wired in |
| BIMI | ➕ 🟡 record/selector/SVG validation | ❌ not in Mailcow core |
| Sieve filters | ✅ panel CRUD + ManageSieve, core extension set | ✅ Pigeonhole, full extension set |
| Vacation / forwarding | 🟡 configurable, but neither fired in live v0.2.10 testing (fix planned) | ✅ works |
| Aliases, catch-all, domain aliases, temp aliases | 🟡 all supported, temp aliases first-class; new alias/mailbox inbound needs an mxwire restart (fix planned) | ✅ aliases/catch-all/domain aliases, temporary aliases |
| Fail2ban / rate limiting | 🟡 panel/API bans + SMTP rate limits; no firewall (netfilter) bans yet | ✅ netfilter fail2ban |
| 2FA TOTP / WebAuthn | ✅ both real, recovery codes included | ✅ TOTP + WebAuthn/YubiKey OTP |
| App passwords | 🟡 work for SMTP, rejected by IMAP in v0.2.10 (fix planned) | ✅ work for mail protocols |
| OAuth2/OIDC provider | 🟡 endpoints + PKCE exist, treat as partial | 🟡 OAuth2 for app access |
| External IdP (LDAP/AD/Keycloak) | ❌ missing | ✅ supported |
| Backup / restore | ✅ verified snapshots incl. mail/DAV/certs, optional encryption, scheduled | ✅ backup script, documented restore |
| Autoconfig / autodiscover / mobileconfig | 🟡 endpoints respond, placeholder values found in testing | ✅ works |
| MTA-STS / TLS-RPT | ✅ policy serving + outbound fetch, TLS-RPT report ingestion | 🟡 policy + DNS record |
| TLS certificates | ✅ Traefik Let's Encrypt shared with mail ports via cert-sync; single cert, no SNI multi-cert | ✅ ACME for all services, SNI multi-cert |
| DNS records page | ✅ live checks incl. PTR, IPv6, HELO SPF, dual DKIM | ✅ incl. PTR/IPv6 |
| Admin + user panel | ✅ ZenPanel UI, command palette, mobile nav; settings depth smaller | ✅ very complete |
| REST API + metrics | ✅ admin API + keys, Prometheus metrics, health/alerts | ✅ key-based API |
| Multi-domain + domain admins | ✅ with per-domain limits | ✅ |
| Mail queue manager | 🟡 API/UI exists, delivered mail not cleared from the list (fix planned) | ✅ |
| Routing maps (transports/relay/BCC/TLS policies) | 🟡 panel CRUD, engine propagation partly unwired | ✅ all wired into Postfix |
| Sync jobs (imapsync) / templates | ❌ missing | ✅ |
| Quota / full-text search | ✅ quota enforcement; ➕ Tantivy FTS on by default | ✅ quota; 🟡 FTS available, often off |
| Mail storage | 🟡 Postgres metadata + content-addressed blobs, dedup/compression; single-node, no replication | ✅ Maildir/dbox, dsync |
| Logs / audit | 🟡 audit log + metrics; no live-tail log viewer | ✅ per-service log viewer |
| Resource footprint | ➕ ✅ ~450–700 MiB RAM for the whole stack (measured) | 🟡 typically multi-GB |
| License / architecture | ➕ MIT OR Apache-2.0, five memory-safe Rust engines | GPL-3.0 / GPL-LGPL, PHP + C daemons |

**Where mailox is ahead:** footprint (small-VPS friendly), native JMAP,
dual DKIM by default, DNS-page detail (PTR/IPv6/HELO SPF), modern panel,
TLS-RPT ingestion, full-text search on by default, permissive licensing.

**Where Mailcow is ahead:** decades of upstream maturity, SOGo groupware
depth and ActiveSync, enterprise identity (LDAP/AD/Keycloak), firewall
fail2ban, per-user/domain spam settings, transports/ARC/SRS wired into the
live path, antivirus on by default, imapsync/templates/log viewer, and a
fuller Sieve extension set.

**Bottom line:** for a single or small multi-domain server on a small VPS,
mailox v0.2.10 covers the core Mailcow job end-to-end and scored 10/10
(plain) on mail-tester live. It is not yet a drop-in Mailcow replacement
for groupware-heavy, enterprise-IdP, or large multi-tenant use — and the
bugs in [Known issues](#known-issues-found-in-testing-2026-12-25) are real
and being fixed.

## Status and honest limits

Current release: **0.2.10**. The core flow — panel, login, DNS guidance, provisioning, DKIM signing, anti-spam, webmail, calendar/contacts, backup/restore — is implemented and live-tested. This is not 1.0.0 yet: some Mailcow-parity rows remain partial (for example ARC/SRS call-sites, greylist daemon wiring, per-user spam settings), tracked in the audit reports under `audit/` and `CHANGELOG.md`. Real external mail also needs your DNS + PTR published; no mail server can skip that.

## License

Dual-licensed under either of:

- **MIT License** ([LICENSE-MIT](LICENSE-MIT) or <https://opensource.org/licenses/MIT>)
- **Apache License, Version 2.0** ([LICENSE-APACHE](LICENSE-APACHE) or <https://www.apache.org/licenses/LICENSE-2.0>)

at your option.
