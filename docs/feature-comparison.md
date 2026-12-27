# Feature comparison: mailox vs Mailcow + SOGo

Updated: 2026-12-25, for **mailox v0.2.10**.

This is the full comparison table. A condensed version lives in the
[README](../README.md#feature-comparison-mailox-vs-mailcow--sogo).

**How to read it:** the mailox column reflects the v0.2.10 feature set plus
live testing on 2026-12-25 (see
[Testing & Results](../README.md#testing--results-2026-12-25-v0210) and
[Known issues](../README.md#known-issues-found-in-testing-2026-12-25)).
The Mailcow + SOGo column is a **reference** column: it describes what
Mailcow (Postfix + Dovecot/Pigeonhole + Rspamd + ClamAV + SOGo + netfilter
fail2ban, Docker Compose) and SOGo are known to ship. It was **not**
live-measured against a Mailcow installation in this pass, so treat those
cells as reference claims, not fresh test results.

Legend: ✅ Works · 🟡 Partial · ❌ Missing · ➕ mailox ahead of Mailcow here.

| Feature | mailox v0.2.10 | Mailcow + SOGo | Notes |
|---|---|---|---|
| SMTP inbound MX (25) | ✅ mxwire: PIPELINING/8BITMIME/SIZE/CHUNKING-BDAT/SMTPUTF8/DSN, recipient validation, open-relay denied, bare-LF smuggling rejected | ✅ Postfix [ref] | mxwire EHLO is a superset of stock Mailcow Postfix in places (CHUNKING/SMTPUTF8/DSN) |
| SMTP submission (587 STARTTLS / 465 implicit, AUTH required) | ✅ AUTH only over TLS, sender-login enforcement + unauthenticated local-sender spoof rejection default-on | ✅ Postfix submission + sender-login maps [ref] |Sender-login enforcement is on by default |
| SASL mechanisms | 🟡 PLAIN/LOGIN/CRAM-MD5/XOAUTH2 advertised; CRAM-MD5 DB schema mismatch, XOAUTH2 static-token only in dovecrate | ✅ PLAIN/LOGIN etc. via Dovecot SASL [ref] | No SCRAM/GSSAPI/client-cert EXTERNAL in mailox |
| IMAP (143/993) | ✅ dovecrate IMAP4rev1/rev2: IDLE, CONDSTORE/QRESYNC, SORT/THREAD/ESEARCH, MOVE/UIDPLUS, ACL, QUOTA, SPECIAL-USE, LIST-EXTENDED/STATUS | ✅ Dovecot, very mature [ref] | Missing: COMPRESS, BINARY, CATENATE, METADATA, NOTIFY, virtual mailboxes. Plaintext AUTH still allowed pre-TLS on 143 (no LOGINDISABLED) — top remaining security gap in dovecrate audit |
| POP3 (110/995) | ✅ Core + STLS + implicit TLS; 110 not published in default deploy (995 only) | ✅ Dovecot POP3/POP3S [ref] | No APOP/EXPIRE; fine for mainstream clients |
| JMAP | ➕ ✅ dovecrate: session discovery, Mailbox/Email/Thread/Identity, blob up/download, EventSource push; 🟡 EmailSubmission needs transport wiring in daemon; public Traefik route was missing | ❌ No native JMAP (Dovecot/SOGo don't serve it) [ref] | Clear mailox-only protocol; webmail is built on it |
| LMTP delivery | ✅ mxwire→dovecrate, per-recipient replies, quota 552, Sieve at delivery | ✅ Postfix→Dovecot LMTP [ref] | No Return-Path/Delivered-To stamping, no duplicate suppression in mailox |
| Webmail | 🟡 Real JMAP webmail in panel (de-faked in wave 1, aligned UI v0.2.10, mobile compose, keyboard shortcuts); depth vs SOGo unproven — identities/signatures/rich-text were Stub/Missing in UI audit; drafts and attachment send/download are wired since v0.2.15/v0.2.16 but not yet live-verified end to end | ✅ SOGo webmail: mature, identities, signatures, rich text, drafts, attachments, search, settings [ref] | Do not claim SOGo parity |
| Calendar UI | 🟡 Panel calendar over davbay CalDAV (live PUT/GET verified wave 2; multi-day events in v0.2.10); recurrence/attendees/sharing/import-export depth unproven in UI | ✅ SOGo calendar: recurrence, invites, sharing, free-busy, import/export [ref] | |
| Contacts UI | 🟡 Panel contacts over davbay CardDAV; groups/edit/import-export depth unproven | ✅ SOGo contacts + address books, lists, import/export [ref] | |
| CalDAV | 🟡 davbay engine: discovery, principal, calendars/events/tasks CRUD, RRULE expansion, calendar-query/multiget, free-busy, LOCK, ACL; **but live testing on 2026-12-25 (v0.2.10) found the public `https://mail.example.com/dav/...` path returns 404 and the webmail DAV proxy returns 401** — see Known issues in the README | ✅ SOGo CalDAV [ref] | Scheduling iMIP mailer not wired, sharing/delegation partial, no public share links |
| CardDAV | 🟡 davbay engine: address books, vCard 3.0/4.0 CRUD, query/multiget; **public DAV path broken in live v0.2.10 testing (404 / proxy 401, 2026-12-25)** | ✅ SOGo CardDAV [ref] | Group cards round-trip opaque only; no Digest/OAuth2 DAV auth |
| ActiveSync / EAS | 🟡 dovecrate basic mail sync (EAS 12.1/14.0/14.1 FolderSync, Sync, Ping, Provision, SendMail/SmartReply/SmartForward, MoveItems, folder CRUD, GetItemEstimate, Search, ItemOperations attachment fetch) routed publicly at `/Microsoft-Server-ActiveSync` via Traefik; no calendar/contacts/tasks sync, no Settings/ResolveRecipients | 🟡 SOGo EAS available in Mailcow (off/limited by default, resource-heavy) [ref] | Mobile Outlook/Apple Mail EAS mail sync works; calendar/contacts still need CalDAV/CardDAV |
| Antispam scoring | ✅ mxshield: 65 heuristic symbols + auth/Bayes/fuzzy/guard/inspect symbols, thresholds (add-header/greylist/soft-reject/quarantine/reject), force-action expressions, in mail path via mxwire raw-RFC5322 scan, fail-open | ✅ Rspamd: far larger rule/plugin ecosystem, Lua, composites, history UI [ref] | mxshield: no Lua/custom rules, no per-user/domain settings (biggest Rspamd parity gap), no history/graphs UI |
| Bayes learning | ✅ Robinson-Fisher, per-user+global, persistent file/Redis store, `/learnspam`+`/learnham` | ✅ Rspamd Bayes + autolearn [ref] | Autolearn off by default in mxshield |
| Greylisting | ✅ mxshield triplet greylist (IP-prefix, delay/expiry, auto-whitelist) when scan is in path; 🟡 mxwire native greylister/postscreen library-only, not daemon-wired | ✅ Rspamd greylisting [ref] | Depends on `[mxshield]` being enabled in deployment |
| DNSBL / URIBL | 🟡 Parallel zone checks with weights; fail-open silent, return-code semantics ignored | ✅ Rspamd DNSBL/URIBL modules [ref] | Accuracy needs real client IP (PROXY/host networking) |
| Fuzzy / near-duplicate | 🟡 SimHash local store, `FUZZY_DENIED`; no rspamd-fuzzy protocol, no decay | ✅ Rspamd fuzzy [ref] | Single-node only |
| Antivirus | 🟡 ClamAV via mxshield clamd INSTREAM (EICAR-tested, fail-open default / fail-closed option) but `enabled=false` by default; optional compose profile | ✅ ClamAV on by default + Olefy macro scan [ref] | mailox attachment/macro inspection itself is strong (OOXML/OLE2 VBA, DDE, PDF JS, archive bombs) — beyond Rspamd core |
| Quarantine | 🟡 mxshield quarantine store + API (list/get/release/delete), panel list/inspect/release/delete/digest; release reinjects via LMTP; no spam/ham training on release/delete, digest scheduling crude | ✅ Rspamd quarantine + Mailcow quarantine UI, digest, release trains Bayes [ref] |Live quarantine band not fully proven |
| DKIM signing | ✅ Dual Ed25519 + RSA-2048 signing (v0.2.9 mailox PR #10 + mxwire v0.2.2): auto-reconcile creates the missing counterpart, both TXT records on DNS page, sign at submission acceptance exactly once; live DKIM-Signature + mail-tester 9.8/10 verified | ✅ Rspamd DKIM signing, RSA (Ed25519 possible) [ref] | 🟡 Multi-domain key table dual signing is per provisioned domain — many-domain signing still to prove |
| DKIM/SPF/DMARC verification inbound | ✅ mxshield SPF (full mechanisms, 10-lookup cap), DKIM verify RSA+Ed25519, DMARC alignment with p=reject hard-reject / p=quarantine quarantine | ✅ Rspamd SPF/DKIM/DMARC [ref] | 🟡 mxwire's own auth code not in session path (relies on mxshield); DMARC RUA report generation is library-only, no scheduled sending; Authentication-Results stamping depends on mxshield headers |
| ARC | 🟡 Verify + sign library in mxshield, sealing implemented+tested in mailox (RFC 8617); **no engine call site** — not sealed on outbound/re-injection path | ✅ Mailcow generates ARC keys, Rspamd ARC [ref] | Contract documented (`docs/ENGINE-CONTRACT-ARC-SRS-GUARD.md`), not live |
| SRS (forwarding rewrite) | 🟡 SRS0 rewrite/reverse implemented+tested in mailox and mxwire library; **not wired** into alias forwarding | ✅ Postfix SRS in Mailcow [ref] | External forwarding may fail SPF at receivers until wired |
| BIMI | ➕ 🟡 Record/selector/SVG validation in mxshield; no VMC chain, no logo fetch | ❌ Not in Mailcow core [ref] | Extra, partial |
| Sieve filters | ✅ Panel structured filter CRUD rendered to script + ManageSieve push (RFC 5804); dovecrate executes fileinto/reject/vacation/imap4flags/variables/envelope/subaddress/regex at LMTP | ✅ Pigeonhole Sieve + SOGo/Mailcow filter UI [ref] | 🟡 ManageSieve capability string advertises only fileinto/reject/vacation/imap4flags; body/relational/date/index/copy/include/editheader etc. Missing — some SOGo/Roundcube scripts won't parse. Live ManageSieve push was unverified at M1 audit |
| Vacation / autoresponder | 🟡 Panel/API + Sieve vacation config works and dovecrate logs it as scheduled, **but no auto-reply was delivered in live v0.2.10 testing (2026-12-25)** | ✅ SOGo/Mailcow vacation [ref] | Fix planned; see README Known issues |
| Mailbox forwarding | 🟡 Per-mailbox destinations + keep-copy can be set via panel/API and the keep-copy arrives, **but no forwarded copy was sent in live v0.2.10 testing (2026-12-25)** | ✅ Mailcow forwarding [ref] | SRS also not wired into forwarding yet |
| Aliases + catch-all | 🟡 CRUD + edit, validated goto, limits enforced; **a newly created alias (and new mailbox) was not deliverable inbound until mxwire fully restarted in live v0.2.10 testing — SIGHUP does not reload the virtual mailbox/alias table (2026-12-25)** | ✅ Mailcow aliases/catch-all [ref] | IMAP/POP3/SMTP-auth for a new mailbox work immediately; only inbound recipient validation is stale |
| Domain aliases (alias domains) | ✅ Full CRUD + routing expansion incl. catch-all mirroring | ✅ Mailcow domain aliases [ref] | Was Stub pre-wave2 |
| Temporary / expiring aliases | ➕ ✅ Generated temp addresses, TTL 1–8760h, expiry purge + routing stop | 🟡 Mailcow has temporary aliases (time-limited) [ref] | Comparable; mailox implementation is first-class in panel |
| Fail2ban | ✅ Panel/API bans + **nftables firewall bans** via host agent (`deploy/mailox-fail2ban-agent.py` + systemd timer, off by default, own table only, whitelist/loopback never firewalled, per-element timeouts); engine guard API for SMTP/IMAP call sites | ✅ netfilter fail2ban container banning at firewall for SMTP/IMAP/web [ref] | Firewall enforcement needs the host agent installed; panel-only bans otherwise |
| Rate limiting | 🟡 mxwire per-IP/user SMTP rate limits daemon-wired; panel ratelimit rules enforced via guard API (Valkey sliding window) but mxwire submission call site engine-side; mxshield per-IP/sender soft-reject | ✅ Postfix anvil + Rspamd ratelimit + Mailcow per-domain/mailbox limits [ref] | Per-user/domain spam-score settings missing in mxshield |
| 2FA TOTP | ✅ Real RFC 6238, enrol/verify, recovery codes, gates panel login | ✅ Mailcow TOTP [ref] | Recovery-code redemption was impossible pre-fix; login gating fixed wave 1 |
| WebAuthn / security keys | ✅ Real W3C verification (CBOR attestation, clientData/origin/RP-ID, COSE ES256/EdDSA/RS256, sign-count replay protection); 🟡 packed x5c cert-chain attestation rejected, old fake credentials must re-register | ✅ Mailcow WebAuthn + YubiKey OTP [ref] | No YubiKey OTP in mailox |
| App passwords | 🟡 Create/list/delete/verify, per-protocol allowlist, Argon2id; SMTP login with an app password works, **IMAP login was rejected in live v0.2.10 testing (2026-12-25)** | ✅ Mailcow app passwords work for mail protocols [ref] | Engine-side app-password support still needed for IMAP/POP3 |
| Login / sessions | ✅ Real admin + mailbox login, sessions, change-password, TOTP; split-screen login v0.2.10 | ✅ Mailcow panel + SOGo login [ref] | |
| OAuth2/OIDC provider | ✅ Discovery/JWKS, browser + JSON authorize, PKCE, form-encoded token endpoint, client_secret_basic/post, refresh rotation, scope-gated userinfo, revocation, persistent signing key (`oauth2.signing_key_path`) | 🟡 Mailcow OAuth2 for SOGo/app access [ref] | EdDSA ID tokens only; no dynamic client registration |
| External IdP (LDAP/AD/Keycloak/OIDC login + sync) | ✅ LDAP/AD login (service search + user bind, or DN-template; ldaps with CA bundle) and OIDC relying-party login (discovery, PKCE, JWKS-verified ID tokens RS256/ES256/EdDSA), admin-group mapping, optional auto-create mailbox; no directory sync (accounts map by email) | ✅ Mailcow LDAP/AD + Keycloak/OIDC identity provider support [ref] | No LDAP user/group sync or StartTLS/SASL; see docs/identity.md |
| Backup / restore | ✅ v2 snapshot: state (domains/mailboxes/aliases/DKIM/routing/admins/app-passwords/OAuth/API keys/settings + secrets) + certs/mail/DAV/config trees, SHA-256 manifest, optional Argon2id+XChaCha20-Poly1305 encryption, retention pruning, create/list/download/restore API + panel UI, daily scheduled | ✅ Mailcow backup script (volumes/config), restore documented [ref] | 🟡 Archive built in memory (RAM ≈ uncompressed size); no Postgres PITR (volume snapshots still needed). |
| Autoconfig / autodiscover | 🟡 Thunderbird autoconfig, Outlook XML+JSON, Apple mobileconfig and `.well-known/caldav\|carddav` endpoints respond; **live v0.2.10 testing found placeholder values** (wrong domain/display name, `.well-known` redirect to a placeholder hostname) | ✅ Mailcow autoconfig/autodiscover/mobileconfig [ref] | Fix planned; see README Known issues |
| MTA-STS | ✅ Policy serving per domain + operator default, DNS page records, service-host routing; mxwire outbound MTA-STS fetch/cache + DANE/TLSA verify | 🟡 Mailcow serves MTA-STS policy; outbound enforcement via Postfix TLS policy [ref] | Outbound TLS fallback fixed mxwire v0.2.2; TLSA NXDOMAIN = no-DANE fix v0.2.3 |
| TLS-RPT | ✅ DNS TXT generation/evaluation + `POST /tls-rpt/report` RFC 8460 ingestion, audit-logged | 🟡 Mailcow generates TLS-RPT DNS record [ref] | Report ingestion is ahead of typical Mailcow use |
| TLS certificates (ACME) | ✅ Traefik Let's Encrypt for panel + cert-sync sharing with mail ports; **SNI multi-cert** in mailox (exact/wildcard/default selection, `tls.sni_certs` config, hot reload, optional direct HTTPS serving `tls.https_enabled`) | ✅ Mailcow ACME (acme-mailcow) for all services, SNI multi-cert [ref] | 🟡 Mail-port SNI is engine-side; compose deployment terminates panel TLS at Traefik |
| DNS records page | ✅ Mailcow-style page + live DNS checks: A/MX/SPF/dual-DKIM/DMARC/autoconfig/autodiscover/SRV/MTA-STS/TLS-RPT, **first-class IPv4 PTR row + optional AAAA/IPv6 PTR + HELO SPF (v0.2.3)**, copy buttons, ok/missing/mismatch | ✅ Mailcow DNS page incl. PTR/IPv6 handling [ref] | PTR must still be set at VPS provider, not in domain DNS — page says so |
| Admin panel | ✅ aligned design (v0.2.18): one sidebar for admin + workspace, breadcrumb header, light+dark, mobile bottom nav + bottom-sheet modals, command palette, domains/mailboxes/aliases/quarantine/queue/routing/access/system/settings; de-faked (no seed data, no fake success) since wave 1 | ✅ Mailcow admin panel, very complete settings surface [ref] | 🟡 Some routing/access tabs were read-only in UI audit; M1/M2 + later UI waves wired much of it, but Mailcow settings depth (per-service config) is still larger |
| User self-service panel | 🟡 Mailbox user login, webmail/calendar/contacts, sieve/vacation/forwarding/temp-alias in mailbox drawer; app-password/2FA self-service depth limited | ✅ Mailcow user panel + SOGo settings (filters, vacation, app passwords, 2FA) [ref] | — |
| REST API | ✅ Admin REST API + API keys (list/revoke/reactivate/delete, expiry, last-used), Prometheus `/metrics`, health/watchdog/alerts (webhook/Pushover/email) | ✅ Mailcow API (key-based) [ref] | 🟡 Metrics endpoint unauthenticated; bind privately. No IP allowlist on API keys |
| Multi-domain | ✅ Domains CRUD+edit, per-domain limits/quotas enforced, domain admins with allowed-domains scoping, domain aliases | ✅ Mailcow multi-domain + domain admins [ref] | 🟡 per-domain DKIM signing at scale unproven (above) |
| Mail queue manager | 🟡 List/flush/delete + retry/hold/release API+UI, RBAC-scoped, audit-logged; **live v0.2.10 testing found delivered mail is not removed from the queue list, so it keeps growing** | ✅ Mailcow queue manager [ref] | Local delivery latency ≈5 s queue poll |
| Routing: transports / relay hosts / BCC / recipient maps / fwd hosts / TLS policies | 🟡 Panel CRUD exists; mxwire has sender-dependent relayhosts + global relayhost wired in config, transport-map logic library-only not daemon-wired; panel→engine propagation for several map types unproven; relay/transport passwords were plaintext in DB | ✅ All wired into Postfix in Mailcow [ref] | Do not claim parity here |
| Resources / groups / shared mailboxes & calendars | 🟡 IMAP ACL + shared namespace (untested 2-user live), CalDAV ACL + proxy delegation partial; no resources/groups management in panel | ✅ Mailcow resources, SOGo sharing/delegation [ref] | — |
| Sync jobs (imapsync migration) | ✅ Panel/API sync jobs: IMAP import with folder mapping, flags/internal-date preservation, Message-ID dedup, encrypted stored passwords (`MAILOX_SYNC_SECRET`), run/cancel/status counts | ✅ Mailcow sync jobs (imapsync) [ref] | One-way import only; no two-way sync or scheduling yet |
| Domain/mailbox templates | ✅ Mailbox templates (quota, spam settings, sieve filters, forwarding, vacation) with apply-to-create API | ✅ Mailcow templates [ref] | Domain templates not separate; domain defaults cover quota/limits |
| Per-mailbox protocol toggles | ✅ imap/pop3/sieve/jmap enforced in dovecrate, settable via mailbox edit; dav flag stored for davbay | ✅ Mailcow protocol access toggles [ref] | — |
| Quota | ✅ Enforcement on APPEND/COPY/LMTP (552 over quota), domain quota cap on mailbox create/edit; 🟡 no quota-warning mails, message-count limit reported only | ✅ Dovecot quota + warnings [ref] | — |
| Full-text search | ➕ ✅ Tantivy FTS in dovecrate (SEARCH TEXT + JMAP Email/query), live body-search verified | 🟡 Dovecot FTS (flatcurve/Solr) available in Mailcow, often off/heavy [ref] | mailox FTS is on by design |
| Mail storage | 🟡 Postgres metadata + SHA-256 content-addressed blobs, gzip/zstd compression + dedup; no Maildir compat, no dsync/replication, no doveadm-equivalent CLI, no encryption at rest | ✅ Maildir/dbox, compression, optional crypt plugin, dsync [ref] | Single-node only; backup = panel backup + volume/PG copies |
| Logs / audit | ✅ Audit log API, Prometheus metrics, **live-tail log viewer API** (SSE stream + tail, super-admin, secret redaction, configured sources only) | ✅ Mailcow log viewer (postfix/dovecot/rspamd/netfilter) [ref] | Panel UI for the log stream is API-first |
| Update mechanism | ✅ Version endpoint, GitHub-releases update check, `deploy/update.sh` (pre-upgrade backup → pin → pull → health check → rollback instructions), panel update UI | ✅ Mailcow `update.sh` + compose pull [ref] | — |
| Settings persistence | ✅ Settings table + allowlisted API/UI, effective-settings layer; restart-required keys declared | ✅ Mailcow settings pages [ref] | |
| Resource footprint | ➕ ✅ Extremely light: idle containers measured ~1–60 MiB each (mailox ~3–5, mxwire ~2–60, dovecrate ~8–27, mxshield ~1, davbay ~2, proxy ~15, Postgres ~50, Valkey ~3 MiB; host 867 MiB used of 7.9 GiB incl. OS) | 🟡 Mailcow stack typically >2 GiB RAM, SOGo/ClamAV/Rspamd heavy; docs recommend several GB [ref, estimate] | Small-VPS friendly is a real advantage |
| Install method | ✅ `install.sh` + Docker Compose (8–9 containers incl. Traefik/Postgres/Valkey/cert-sync), GHCR images, fresh-install boot verified; also cargo/crates.io for control plane | ✅ git clone + `generate_config.sh` + Docker Compose, `update.sh` [ref] | mailox install is younger/less battle-tested; DNS/PTR still operator's job in both |
| License | ➕ Apache-2.0 (all five Rust repos) | GPL-3.0 (Mailcow), GPL/LGPL (SOGo) [ref] | Permissive licensing is a differentiator for embedding/commercial use |
| Architecture / language | ➕ Five focused Rust engines (`#![forbid(unsafe_code)]` control plane), each usable standalone, Prometheus metrics built in | PHP panel + Postfix/Dovecot/Rspamd/SOGo (C/C++/ObjC) containers [ref] | mailox: memory-safe, single-binary engines; Mailcow: decades of upstream maturity |
| SOGo groupware extras (tasks, free-busy UI, sharing links, EAS, Outlook CalDAV/CardDAV sync) | 🟡 VTODO parsed in davbay, free-busy REPORT works; no tasks UI proven, no public share links, no EAS | ✅ SOGo tasks, free-busy, sharing, EAS [ref] | Groupware depth is Mailcow/SOGo's clearest lead |

## Where mailox is ahead

- **Footprint**: idle stack in the low hundreds of MiB (about 450 MiB fresh,
  about 700 MiB after use, measured 2026-12-25) vs a multi-GB Mailcow
  stack [ref/estimate] — runs comfortably on a small VPS.
- **JMAP**: native JMAP mail (session, Email/Mailbox/Thread, push) — Mailcow
  has no equivalent [ref].
- **Dual DKIM by default**: Ed25519 + RSA auto-reconciled per domain with both
  DNS records shown; Mailcow defaults to a single RSA key [ref]. In live
  testing each verifier passed a different selector (mail-tester passed
  Ed25519, Gmail passed RSA), so dual signing is doing real work.
- **DNS page detail**: first-class PTR row with live reverse check, optional
  IPv6 AAAA/PTR, HELO SPF — at least Mailcow-level, arguably clearer.
- **Modern panel**: aligned UI, command palette, mobile bottom nav,
  light/dark; TLS-RPT report ingestion; real WebAuthn;
  Prometheus metrics on every engine; Tantivy full-text search on by default.
- **License/architecture**: Apache-2.0, memory-safe Rust, five
  standalone engines vs GPL PHP + C daemons [ref].
- **Extras**: BIMI validation, attachment/macro inspection beyond Rspamd core,
  temporary aliases as a first-class panel feature, encrypted backups.

## Where Mailcow is ahead

- **Maturity/trust**: Postfix/Dovecot/Rspamd/SOGo are decades-proven;
  mailox is v0.2.10 with partial rows remaining (hence not 1.0.0).
- **Groupware**: SOGo webmail/calendar/contacts/tasks depth, sharing links,
  ActiveSync/EAS — mailox webmail/DAV UI is functional but shallower, EAS
  absent, and the public CalDAV/CardDAV path was broken in live v0.2.10
  testing (fix planned).
- **Enterprise identity depth**: Mailcow syncs LDAP users/groups; mailox
  maps external identities by email at login (LDAP + OIDC) without
  directory sync.
- **Enforcement wiring**: transports/BCC/recipient/TLS-policy maps, ARC
  sealing and SRS in the live mail path — mailox has several of these as
  library/panel code not yet wired into engines (ARC, SRS, transport maps).
  Per-user/domain spam settings are exported to mxshield via the versioned
  contract in `docs/ENGINE-CONTRACT-SPAM-ROUTING.md`.
- **Antivirus default-on** (ClamAV + Olefy) vs mailox ClamAV off by default.
- **Operations**: resources/groups, dsync/replication, doveadm tooling, app
  passwords that work on all mail protocols. (Sync jobs, templates, and a
  live-tail log viewer API landed in the parity wave.)
- **Sieve breadth**: full Pigeonhole extension set vs mailox core subset.

## Honest bottom line

For a single/small multi-domain server on a small VPS, mailox v0.2.10 covers
the core Mailcow job end-to-end — SMTP/IMAP/POP3/JMAP, antispam with
quarantine/greylist, dual DKIM/SPF/DMARC, sieve, aliases, 2FA/WebAuthn,
backup/restore, autoconfig, MTA-STS/TLS-RPT, admin panel + API — and live
external mail scored 10/10 (plain) on mail-tester on 2026-12-25.
It is **not** yet a drop-in Mailcow replacement for groupware-heavy (SOGo/EAS),
enterprise-IdP, or large multi-tenant use. Several policy features
(ARC/SRS/transports/per-user spam settings/engine fail2ban) are implemented
but not yet enforced in the live mail path, and live testing found real bugs
(new-mailbox/alias inbound until mxwire restart, public CalDAV/CardDAV path,
vacation/forwarding not firing, app-password IMAP) — all listed openly in
[Known issues](../README.md#known-issues-found-in-testing-2026-12-25).
