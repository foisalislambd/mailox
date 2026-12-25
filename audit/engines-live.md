# Mailox engines — live audit (mxwire / dovecrate / mxshield / davbay)

- **Date:** 2026-12-25 ~04:02–04:07 UTC (10:02–10:07 Asia/Dhaka)
- **Target:** VPS `178.18.243.148`, hostname `mail.tufily.com`, domain `tufily.com`, mailbox `test@tufily.com`
- **Method:** read-only probes + safe live tests only (unauthenticated protocol probes, one authenticated
  submission to self, two unauthenticated inbound tests to self incl. a local-From spoof test, one spammy
  inbound test, ManageSieve upload→activate→deactivate→delete, JMAP/DAV/mxshield internal API probes,
  TLS version probes). No code edited, nothing restarted/reconfigured. No secrets printed or quoted;
  passwords/API key were read only inside remote scripts. Audit messages remain in `test@tufily.com` INBOX
  (subjects `audit-87edc6338233`, `audit-in-7b750d83edad`, `audit-spoof-921f38a7d825`,
  `audit-spam-796d863d2a`, plus one BDAT `hello` chunk) — delete them if unwanted.
- **Stack age at audit:** all 8 containers up ~5–9 min (fresh reinstall today 03:56 UTC), 0 restarts,
  all healthchecks `healthy` except Traefik (no healthcheck). Images `ghcr.io/foisalislambd/{mailox,mxwire,
  dovecrate,mxshield,davbay}:latest` (built ~5 days ago, 147–164 MB each), Traefik v3.6.25,
  Postgres 17.12, Valkey 8.1.13.

## Executive verdict

| Engine | Mailcow equivalent | Verdict | One-line reason |
|---|---|---|---|
| **mxwire** | Postfix (+ OpenDKIM) | **Partial — strong SMTP core, not yet a safe MTA** | EHLO/STARTTLS/AUTH/queue/LMTP/relay-rejection all work; **no DKIM signing, no inbound SPF/DKIM/DMARC, mxshield not in the mail path, local-From spoof accepted, authenticated sender not enforced, real client IP lost behind docker-proxy** |
| **dovecrate** | Dovecot (+ Pigeonhole, JMAP) | **Works / Partial — strongest engine** | Rich IMAP4rev2 + POP3 + ManageSieve + JMAP all function with real mailbox data; gaps are plain-text AUTH allowed on 143/4190, small Sieve capability set, JMAP not reachable publicly |
| **mxshield** | Rspamd (+ ClamAV) | **Partial/Weak — running but effectively unused** | `/checkv2` answers with header-heuristic symbols only; GTUBE/content/Bayes/learn not detected; **no evidence it is consulted for live mail** (no spam headers, no greylisting, empty logs) |
| **davbay** | SOGo (CalDAV/CardDAV) | **Missing in practice** | Process healthy and advertises full DAV, but backend is **`memory`**, the real mailbox user gets **401**, and there is **no public route** (`/.well-known/caldav|carddav`, `/dav/` all 404 via Traefik) |

**DKIM signing result: NOT signing.** Authenticated submission to self arrived with **no
`DKIM-Signature:` header**. A DKIM key exists in the panel DB (domain `tufily.com`, selector `mailox`,
ed25519, active, created 03:57 UTC), but `/opt/mailox/config/mxwire.toml` has **no active `[dkim]`
section** (only the commented example) and no DKIM key file is mounted into mxwire — the panel-generated
key is never handed to the signer. No DKIM TXT is published in DNS either (checked selectors
`mailox`/`mail`/`default`).

**DNS reality check:** `tufily.com` MX still points to Cloudflare (`route{1,2,3}.mx.cloudflare.net`),
SPF is `include:_spf.mx.cloudflare.net ~all`, `mail.tufily.com` has **no A record (NXDOMAIN)**,
no DMARC, no DKIM TXT, PTR is the Contabo default. So no external mail can reach or trust this server
yet; Traefik ACME failed with NXDOMAIN and mail ports present a **self-signed** cert
(CN/SAN `mail.tufily.com`, valid 2026-12-25 → 2027-12-25).

## Topology / resources (evidence)

- Published: 80/443 Traefik, 8080+8443 mailox panel, 25/465/587 mxwire, 143/993/995/4190 dovecrate.
  Internal only: mxwire observability 8081, dovecrate POP3 110 / LMTP 2424 / JMAP 8081,
  mxshield milter 11332 + HTTP 11333 (11334 exposed in image metadata, nothing answering),
  davbay 8082, Postgres 5432, Valkey 6379. POP3 plain 110 is **not** published (Mailcow publishes it
  with STLS; here only implicit-TLS 995 — acceptable, arguably safer).
- Two docker networks: `mailox_edge` (panel, mxwire, dovecrate, proxy) and `mailox_internal`
  (all engines + Postgres/Valkey). mxshield/davbay are internal-only — correct.
- Resource use at idle: mailox 2.8→4.6 MiB, mxwire 1.9→59.5 MiB, dovecrate 7.8→27.3 MiB,
  mxshield 1.2 MiB, davbay 2.2 MiB, proxy 15 MiB, Postgres ~50 MiB, Valkey 3.2 MiB; CPU ~0%.
  Extremely light vs a Mailcow stack (which is typically >2 GiB). Host: 7.9 GiB RAM, 867 MiB used,
  disk 41% (59/145 GiB). Docker images total 41.7 GiB on host (92% reclaimable) — housekeeping item,
  not an engine issue.
- Logs: clean startup for all engines; no panics. Notable log lines:
  - Postgres: `ERROR: column "cram_md5_secret" does not exist` (03:57:33 UTC) — mxwire/dovecrate auth
    schema expects a CRAM-MD5 secret column the mailox DB does not have (see mxwire auth below).
  - dovecrate WARNs only for failed TLS handshakes (old-protocol probes, one external scanner
    `SignatureAlgorithmsExtensionRequired`).
  - mxshield log contains **only** its two startup lines — no per-message activity during any test mail.
  - davbay log: `backend="memory"` at startup + `/health` hits every 30 s.
  - Traefik: ACME NXDOMAIN error for `mail.tufily.com` (expected until DNS exists); HTTPS still serves
    the panel via fallback/default cert — verified `https://mail.tufily.com/` → 200 through the proxy
    with `--resolve`, HTTP → 301 to HTTPS.

## 1. mxwire vs Postfix

### Works (verified live)

- Banner `220 mail.tufily.com ESMTP mxwire` on 25/587/465.
- EHLO capabilities (pre-TLS): `PIPELINING, 8BITMIME, SIZE 26214400, CHUNKING, SMTPUTF8, DSN,
  ENHANCEDSTATUSCODES, STARTTLS`; post-TLS STARTTLS is replaced by `AUTH PLAIN LOGIN CRAM-MD5 XOAUTH2`.
  This is a superset of a stock Mailcow Postfix EHLO (which typically lacks CHUNKING/SMTPUTF8/DSN
  advertisement depending on config). Missing vs Postfix: `VRFY` is answered `252` (good, non-committal),
  `EXPN`/`HELP` → `500 5.5.2` (acceptable; Postfix usually disables EXPN too).
- STARTTLS on 25 and 587; implicit TLS on 465; TLS 1.3 (`TLS_AES_256_GCM_SHA384`) and TLS 1.2
  (`ECDHE-RSA-AES256-GCM-SHA384`) both negotiate; **TLS 1.0/1.1 rejected** on 465/587/993/995.
- AUTH refused pre-TLS (`538 5.7.11 Encryption required`), submission ports require AUTH
  (`530 5.7.0` on 587 unauthenticated MAIL FROM), wrong password → `535 5.7.8`, PLAIN login over
  STARTTLS works, bogus XOAUTH2 gets a proper `334` JSON error challenge.
- **Open-relay check passed:** unauthenticated `RCPT TO:<victim@external.example>` on port 25 →
  `550 5.1.1 Relay access denied`. Unknown local user → `550 5.1.1 User unknown in virtual mailbox table`
  (recipient validation at RCPT time, like Postfix `smtpd_recipient_restrictions` — note this also
  enables user enumeration, same trade-off as Mailcow default).
- SIZE enforcement: `MAIL FROM … SIZE=99999999` → `552 5.3.4 … exceeds fixed maximum 26214400`.
  `BODY=8BITMIME`, DSN `NOTIFY=… ORCPT=…` accepted. **BDAT/CHUNKING works** (`BDAT 5 LAST` →
  `250 Queued as <uuid>`). Bare-LF smuggling rejected: `550 5.5.0 Bare LF/CR not allowed`.
- Queue + LMTP delivery works end-to-end: submission/inbound/spoof/spam test mails all delivered to
  dovecrate INBOX via LMTP `dovecrate:2424`; mxwire logs `message delivered queue_id=…`.
  Local delivery latency ≈ **5 s** (queue poll interval) even for local LMTP — Postfix delivers local
  mail near-instantly; noticeable but not broken.
- Server adds missing `Date:`/`Message-ID:` headers on inbound mail (Postfix does not add Message-ID;
  this also erases the `MISSING_DATE/MISSING_MID` spam signals before mxshield could see them, if it
  were in path). `Received:` header is well-formed with queue id, but see gaps below.
- Observability: `GET /healthz` and Prometheus `/metrics` on internal 8081 work with real counters
  (connections, accepted/rejected/deferred, smuggling rejections, auth success/failure, TLS handshakes,
  queue depth). Better than stock Postfix (which needs an exporter).
- Config sanity (`/opt/mailox/config/mxwire.toml`, secrets redacted): hostname correct, 25 MiB message
  cap, 100 recipients, 512 conns / 32 per IP, timeouts, `bare_newline_policy="reject"`, queue retry
  60 s→3600 s backoff, max age 5 days / 20 attempts, outbound `tls_level="mta_sts"`, per-IP/user rate
  limits (120/60 per min), DB-backed auth, LMTP target + local domain set.

### Partial / Missing (evidence)

| Feature (Postfix/Mailcow) | State | Evidence |
|---|---|---|
| DKIM signing (OpenDKIM/Rspamd) | **Missing (not wired)** | No `DKIM-Signature` on authenticated submission; no `[dkim]` in live config; panel key (selector `mailox`) never reaches mxwire; no DNS TXT |
| Inbound SPF/DKIM/DMARC verification + `Authentication-Results` | **Missing** | Inbound + spoof + spam mails have **no** `Authentication-Results`, no `Received-SPF`, nothing |
| Anti-spam milter in path (Rspamd) | **Missing (not wired)** | `MXWIRE_MILTER_ADDR=mxshield:11332` env is set but `[mxshield]` config section is commented out; spammy mail delivered to INBOX with **no `X-MxShield-*`/`X-Spam-*` headers**, no greylist deferral, mxshield logs empty |
| Reject/quarantine unauthenticated local-From spoof | **Missing — security** | Unauth port-25 mail with `MAIL FROM/From: test@tufily.com` → accepted, delivered to INBOX, indistinguishable from real mail (no auth-results to warn the user) |
| Authenticated sender enforcement (`smtpd_sender_login_maps`) | **Missing — security** | Authenticated as `test@tufily.com`, `MAIL FROM` accepted for `other@tufily.com`, `postmaster@tufily.com`, and `ceo@external.example` |
| Real client IP (for SPF, greylist, rate limit, Received) | **Broken by deployment** | Every `Received:` shows peer `172.19.0.1` (docker-proxy gateway), even EHLO name is the only client hint; per-IP limits/reputation therefore treat all senders as one IP. Needs host networking / PROXY protocol / `userland-proxy=false` style fix in mailox deploy, or PROXY support in mxwire |
| TLS info in `Received:` (`with ESMTPS … cipher`) | Partial | Submission shows `with ESMTPSA` but no TLS version/cipher, no authenticated-user annotation |
| CRAM-MD5 | Partial | Advertised; login via smtplib succeeded (mechanism fallback unclear) but Postgres logged `column "cram_md5_secret" does not exist` — schema mismatch between engine auth query and mailox DB |
| Virtual alias / catch-all / sender-dependent relay | Partial (config-only, untested) | Present as commented examples in config; live `[routing]` is a **hardcoded** `mailboxes=["test@tufily.com"]` list — new panel mailboxes will not receive mail until config is regenerated/reloaded (no evidence of live DB routing for recipients; auth *is* DB-backed) |
| Panel→mxwire submission | **Broken wiring** | Panel env `MAILOX_MXWIRE_SMTP_ADDR=mxwire:2525`, but mxwire listens only on 25/587/465 — `2525` connection refused. Anything in the panel that submits via that address fails |
| Greylisting / postscreen / DNSBL / rate-limit enforcement | Unproven | Rate-limit config exists; no greylist/DNSBL behaviour observed (first-time sender accepted instantly) |
| Bounce/DSN generation, outbound relay to real MX | Untested | No external recipient test performed (would send real mail; DNS/PTR/SPF not in place). Outbound `mta_sts` policy is configured |
| `Return-Path:` header | Missing | Delivered headers have no `Return-Path` (Dovecot LMTP normally adds it) |

## 2. dovecrate vs Dovecot

### Works (verified live)

- IMAP 143 (STARTTLS) + 993 (implicit TLS), banner `* OK [CAPABILITY …] mail.tufily.com dovecrate
  IMAP4rev2 ready`. Capability set is genuinely rich, comparable to Dovecot+Pigeonhole:
  `IMAP4rev1 IMAP4rev2 AUTH=PLAIN AUTH=XOAUTH2 IDLE UIDPLUS MOVE NAMESPACE CONDSTORE QRESYNC ACL
  QUOTA ESEARCH SORT THREAD=REFERENCES THREAD=ORDEREDSUBJECT ENABLE ID UNSELECT LITERAL+
  SPECIAL-USE LIST-EXTENDED LIST-STATUS` (+`STARTTLS` pre-TLS). Missing vs Dovecot: `COMPRESS=DEFLATE`,
  `BINARY`, `CATENATE`, `URLAUTH`, `METADATA`, `NOTIFY`, `WITHIN`, `SEARCH=FUZZY`, `SAVEDATE`,
  `AUTH=CRAM-MD5/SCRAM` — none are blockers for mainstream clients.
- Authenticated IMAP verified: LOGIN, LIST shows Archive/Drafts/INBOX/Junk/Sent/Trash with SPECIAL-USE
  flags, NAMESPACE `((\"\" \"/\")) ((\"Shared/\" \"/\")) NIL`, `GETQUOTAROOT` →
  `STORAGE 1 3145728 MESSAGE 2 1000000` (3 GiB quota matches panel/config), SELECT, SEARCH by subject,
  `SEARCH TEXT` (FTS/tantivy index works — found the spoof mail by body/header text), `SORT (DATE)`,
  `THREAD REFERENCES`, `MYRIGHTS INBOX → lrswipkxtea`, IDLE (`+ idling` → `DONE` → OK),
  `ID` → `dovecrate 0.2.0 / Mailox`. Delivered mail is immediately visible to IMAP/JMAP/POP3 consistently.
- POP3S 995 works: banner, `CAPA` (`USER TOP UIDL RESP-CODES SASL PLAIN IMPLEMENTATION`),
  USER/PASS login, STAT/UIDL consistent with IMAP counts. Plain POP3 110 exists internally only.
- ManageSieve 4190 works end-to-end: banner/capabilities, STARTTLS upgrade, PLAIN auth,
  `PUTSCRIPT`/`LISTSCRIPTS`/`SETACTIVE`/`GETSCRIPT`/`DELETESCRIPT` all OK (test script removed after).
- LMTP 2424 banner OK; delivery from mxwire lands in INBOX with FTS indexing (tantivy commit in logs).
- **JMAP works internally:** `GET http://dovecrate:8081/.well-known/jmap` with mailbox Basic auth →
  full session object (core/mail/submission capabilities, `apiUrl https://mail.tufily.com/jmap`,
  upload/download/eventSource URLs); `POST /jmap` `Mailbox/get` + `Email/query` returned the real
  5–6 messages with roles/counts. Unauthenticated → `401` + `WWW-Authenticate: Basic`.
  This is beyond Dovecot (which has no JMAP) — closer to Stalwart/Cyrus territory.
- Storage: Postgres-backed mail store (separate dovecrate DB, own schema: accounts/blobs/mailboxes/
  messages/flags/quota/sieve_scripts/ACLs/vanished) + maildir volume + FTS volume, zstd compression
  configured. Bootstrap account ensured from config at startup.

### Partial / Missing (evidence)

| Feature | State | Evidence |
|---|---|---|
| Plain-text AUTH forbidden pre-TLS (`LOGINDISABLED` / `disable_plaintext_auth`) | **Missing — security** | IMAP 143 advertises `AUTH=PLAIN` pre-TLS (no `LOGINDISABLED`) and **PLAIN LOGIN over cleartext 143 succeeded**; ManageSieve 4190 likewise **authenticated over cleartext** (SASL PLAIN advertised alongside STARTTLS). Mailcow/Dovecot default refuses both. Anyone on-path can harvest mailbox passwords from clients that try plain first |
| JMAP public reachability | **Missing (integration)** | Session advertises `https://mail.tufily.com/jmap`, but via Traefik `/.well-known/jmap` and `/jmap` both **404** (only panel is routed). External JMAP clients cannot connect; only the panel's internal proxy can |
| Sieve capability breadth (Pigeonhole) | Partial | Advertised: `fileinto reject vacation imap4flags` only. Missing common extensions clients/scripts expect: `envelope, body, relational, comparator-i;ascii-numeric, subaddress, copy, include, variables, date, index, spamtest, virustest, editheader, extlists, ihave, duplicate, mailbox, mime`. Roundcube/SOGo-style filter UIs will generate scripts this engine may reject |
| Sieve execution on delivery | Unproven | Upload/activate works; whether LMTP actually *runs* the active script (fileinto Junk etc.) was not tested (script removed before a delivery test to avoid side effects) — needs one controlled test |
| POP3 capability breadth | Partial | No `STLS` (110 unpublished), no `EXPIRE`, `LOGIN-DELAY`, `AUTH-RESP-CODE`, APOP. Fine for basic clients |
| Shared mailboxes / ACL enforcement | Partial | NAMESPACE advertises `Shared/`, `MYRIGHTS` works, `GETACL` returned OK with no ACL entries; actual sharing untested (single user) |
| Quota enforcement / warnings | Partial | Quota reported correctly; `used_bytes` in panel API still `0` despite 6 messages — panel and dovecrate quota accounting are not synced |
| Account provisioning sync | Partial | Live `dovecrate.toml` contains a hardcoded `[[accounts]] test@tufily.com` with a plaintext password (file mode 600, owned by uid 10001) and 3 GiB quota. Panel-created mailboxes presumably rely on the shared Postgres auth — unproven for IMAP login of a *new* mailbox; the config-account pattern does not scale and duplicates the credential |
| `Return-Path`, `Delivered-To` on LMTP delivery | Missing | See mxwire table |
| IMAP `ENABLE` after SELECT | Minor | `ENABLE CONDSTORE` in SELECTED state → error (correct per RFC — ENABLE is auth-state only; imaplib test artefact, not a bug) |

## 3. mxshield vs Rspamd

### Works

- Process healthy; milter port 11332 accepts connections (waits for milter optneg, no banner — correct),
  HTTP 11333 answers rspamd-style `POST /checkv2` with JSON `{score, required_score, action, symbols,
  milter.add_headers}` including `X-MxShield-Score/Status/Symbols` and an `Authentication-Results`
  header template. Header heuristics fire: `MISSING_FROM 3.0, MISSING_MID 2.0, MISSING_DATE 1.5,
  MISSING_SUBJECT 1.5, MISSING_TO 1.0, SUBJ_ALL_CAPS 2.0`; actions observed: `add header` at 5.5,
  `greylist` at 9.0, `required_score 15.0` (matches panel config `reject_threshold 15 / add_header 6`,
  though 5.5 already produced "add header" — threshold semantics differ slightly).

### Partial / Missing (evidence)

| Feature (Rspamd/Mailcow) | State | Evidence |
|---|---|---|
| In the live mail path at all | **No evidence — treat as unwired** | No spam headers on any delivered mail, no greylist deferral for first-time/spammy sender, mxshield logs contain zero message activity, `[mxshield]` section commented out in mxwire config |
| Content/Bayes/fuzzy/URL/DNSBL scoring | **Missing/weak** | Spammy body (`viagra casino lottery winner free money`, all-caps subject) scored only header symbols (5.5); **GTUBE test string not detected** (scored 9.0 purely from missing headers) |
| SPF/DKIM/DMARC/ARC verification | Missing | `Authentication-Results: mxshield.local; none` even in its own checkv2 output; no auth symbols observed |
| Learn endpoints (`/learnspam`, `/learnham`), `/check`, `/ping`, `/stat`, `/fuzzyadd` | Missing | All 404. Only `/checkv2` found. No rspamd-controller equivalent, no web UI route (`/rspamd/` via proxy → 404; Mailcow exposes Rspamd UI) |
| Antivirus (ClamAV in Mailcow) | Missing | No clamd container; panel config has it as optional/commented |
| Quarantine / Junk filing integration | Missing | Spammy mail → INBOX; Junk folder exists but nothing files to it |
| Greylisting | Partial | Action exists in checkv2 output; never applied live; also impossible to do correctly while client IP is always `172.19.0.1` |

## 4. davbay vs SOGo

### Works

- Process healthy, `/health` 200, internal `/.well-known/caldav` and `/.well-known/carddav` →
  `301 /dav/` unauthenticated; `OPTIONS /dav/` advertises a rich set:
  `DAV: 1, 2, 3, calendar-access, addressbook, calendar-auto-schedule, calendar-proxy,
  access-control, sync-collection, extended-mkcol` and methods incl. `REPORT, MKCALENDAR, ACL, LOCK`.
  On paper comparable to SOGo's DAV surface (SOGo additionally provides webmail/groupware UI,
  ActiveSync/EAS, free-busy, sharing UI — none claimed here).

### Missing in practice (evidence)

| Feature | State | Evidence |
|---|---|---|
| Persistent backend | **Missing** | Startup log `backend="memory"` despite `DAVBAY_DATABASE_URL` env + `davbay_data` volume — all calendars/contacts would vanish on restart |
| User provisioning / auth | **Broken** | `test@tufily.com` with its real mailbox password → **401** on `/.well-known/caldav`, `PROPFIND /dav/`, and principal URL. Panel says `dav_access=true` for this mailbox, but davbay knows no such principal |
| Public routing | **Missing** | Via Traefik: `/.well-known/caldav`, `/.well-known/carddav`, `/dav/` → **404**. No CalDAV/CardDAV client (Thunderbird, iOS, DAVx5) can discover or reach it |
| Calendar/addressbook CRUD, sync, scheduling | Untestable | Blocked by auth+routing above; OPTIONS advertisement is not proof of implementation |

## 5. Panel / integration observations (mailox side)

- Panel serves on 8080 and via Traefik 80→301→443 (self-signed fallback until DNS+ACME).
  `/.well-known/autoconfig/…` and `/autodiscover/autodiscover.xml` work but still say
  **"Example Mailox Server"** and point clients at 993/995/465 `password-cleartext` — display name
  comes from the un-customised example `mailox.toml` (`mail.example.com` etc.) that is mounted live;
  env vars override hostname/URLs but not display name. `/.well-known/mta-sts.txt` → 404
  "MTA-STS domain not specified"; OpenID discovery works.
- `GET /api/v1/health` reports all four engines as **"(local)" adapters** ("local in-memory queue
  active" etc.) even though `MAILOX_ENGINES_LIVE_MODE=true` and the real engines are running —
  health output does not reflect the live engines and would not notice an engine dying.
- Panel API (bootstrap key): domain `tufily.com` and mailbox `test@tufily.com` present with sane
  quotas/access flags; DKIM key present (see above); `used_bytes=0` (not synced with dovecrate).
- Traefik dynamic config routes **only** the panel. No routes for davbay, JMAP, mxshield UI.
  Fallback router serves the panel for any Host on port 80.
- Cert lifecycle: one self-signed cert in a shared volume mounted read-only into mxwire/dovecrate;
  Traefik's ACME cert (once DNS exists) will **not** automatically replace the mail-port cert —
  IMAP/SMTP clients will keep seeing self-signed until mailox syncs the LE cert into the volume
  and restarts/reloads the engines.

## 6. Security findings (ranked)

1. **Unauthenticated local-From spoofing accepted and delivered to INBOX** with no
   Authentication-Results/warning (mxwire: reject or quarantine unauthenticated mail claiming a local
   domain, or at minimum stamp auth results + file to Junk).
2. **Plain-text password auth allowed** on IMAP 143 and ManageSieve 4190 (dovecrate: advertise
   `LOGINDISABLED` pre-TLS, refuse LOGIN/AUTHENTICATE PLAIN until STARTTLS; same for Sieve).
3. **Authenticated sender not enforced** — any mailbox can send as `postmaster@`, other users, or
   external domains (mxwire: sender-login maps; also breaks DKIM alignment/DMARC once signing exists).
4. **No DKIM signing + no inbound auth verification** — outbound mail will fail DMARC alignment
   everywhere; inbound spoofing is invisible to users.
5. **mxshield not in path** — zero spam/virus filtering on live mail right now.
6. **Real client IP lost** (`172.19.0.1` for everyone) — defeats SPF checks, greylisting, DNSBL,
   per-IP rate limits, fail2ban-style guard, and forensic logs.
7. **Self-signed cert on all mail ports + no DNS** (no A/MX/SPF/DKIM/DMARC, default PTR) — external
   deliverability/trust is zero until DNS + ACME + cert sync are done; clients will warn.
8. **Hardcoded credentials in engine configs** — dovecrate.toml contains the mailbox plaintext
   password; mxwire.toml routing hardcodes the mailbox list. Config files are 600, but every new
   mailbox/password change needs config regeneration, and the secret is duplicated outside the DB.
9. User enumeration via RCPT `550 User unknown` (same as Mailcow default; note only).
10. Panel health endpoint misleading "(local)" adapters (operational risk, not directly exploitable).
11. Good: open relay denied, AUTH requires TLS on SMTP, TLS 1.0/1.1 off, bare-LF smuggling rejected,
    SIZE/rate/connection limits configured, engines run as non-root users, internal services not
    published, wrong-password rejected, XOAUTH2 bogus token rejected.

## 7. Fix list — integration (mailox repo / deploy) vs engine repos

### Fix in mailox integration first (no engine change needed)

1. Wire DKIM: on panel DKIM generate/rotate, write `[dkim]` (domain/selector/algorithm/key_path) +
   key file into mxwire config/volume and reload mxwire; publish the TXT record. Verify with an
   external recipient once DNS exists.
2. Wire mxshield into mxwire: activate `[mxshield]`/`MXWIRE_MILTER_ADDR` path in generated config
   (whichever the engine actually reads — env alone demonstrably does not engage it), fail-open/closed
   policy explicit, confirm `X-MxShield-*` + `Authentication-Results` appear on inbound mail and
   greylist defers first-time senders.
3. Traefik routes: `/.well-known/caldav|carddav` + `/dav/*` → davbay; `/.well-known/jmap` + `/jmap*`
   → dovecrate (or panel proxy); keep panel catch-all last.
4. Provision davbay principals from panel mailboxes (and set its Postgres backend via env/config —
   if the engine ignores `DAVBAY_DATABASE_URL`, that part is an engine fix); same provisioning-sync
   question for dovecrate accounts and mxwire routing list — replace hardcoded config lists with
   DB-backed lookup or regenerate+reload on every mailbox change.
5. Fix `MAILOX_MXWIRE_SMTP_ADDR` (`mxwire:2525` → a real listener, or add a 2525 listener).
6. Preserve client IP: host networking for mxwire/dovecrate, or PROXY protocol end-to-end, or
   disable docker userland-proxy — then re-verify `Received:`/logs show real IPs.
7. DNS + certs: A `mail`, MX, SPF, DKIM TXT, DMARC, PTR; after ACME succeeds, sync LE cert into the
   shared cert volume and reload mxwire/dovecrate.
8. Customise mounted `mailox.toml` (display name, hostname, public URL) so autoconfig/autodiscover
   stop saying "Example Mailox Server"; make `/api/v1/health` probe the real engines in live mode;
   sync `used_bytes` from dovecrate.

### Fix in engine repos

- **mxwire:** inbound SPF/DKIM/DMARC/ARC verification + `Authentication-Results`; reject/quarantine
  unauthenticated local-domain From; sender-login enforcement on submission; TLS cipher + auth user
  in `Received:`; `Return-Path` handling with dovecrate; fix `cram_md5_secret` schema expectation
  (or drop CRAM-MD5 advertisement); immediate local LMTP delivery instead of 5 s queue poll;
  recipient routing from DB (aliases/catch-alls live, not config list).
- **dovecrate:** `LOGINDISABLED` + refuse plaintext AUTH on 143/4190 (and 110) until STARTTLS;
  broaden Sieve extensions (envelope/body/relational/subaddress/variables/date/index/spamtest…);
  prove Sieve execution at LMTP; add `Return-Path`/`Delivered-To`; POP3 `STLS`/capabilities if 110
  is ever published.
- **mxshield:** content/Bayes/fuzzy/URL/DNSBL scoring, GTUBE/EICAR detection, SPF/DKIM/DMARC symbols
  with real `Authentication-Results`, learn endpoints, stats/ping, quarantine/Junk action; log
  per-message decisions.
- **davbay:** honour `DAVBAY_DATABASE_URL` (persistent Postgres backend, not memory), authenticate
  against mailox mailboxes/app-passwords, auto-create principal + default calendar/addressbook,
  then prove CalDAV/CardDAV CRUD + sync-collection + scheduling with a real client.

## Appendix — key evidence transcripts (trimmed)

SMTP 25 EHLO + relay/spoof-relevant replies:

```
220 mail.tufily.com ESMTP mxwire
250-PIPELINING / 8BITMIME / SIZE 26214400 / CHUNKING / SMTPUTF8 / DSN / ENHANCEDSTATUSCODES / STARTTLS
VRFY test@tufily.com      -> 252 2.5.0 Cannot VRFY user, but will accept message and attempt delivery
EXPN / HELP               -> 500 5.5.2 Command not recognized
RCPT TO:<victim@external.example> (unauth) -> 550 5.1.1 Relay access denied
RCPT TO:<nosuch@tufily.com>                -> 550 5.1.1 User unknown in virtual mailbox table
AUTH PLAIN (pre-TLS)      -> 538 5.7.11 Encryption required for requested authentication mechanism
MAIL FROM SIZE=99999999   -> 552 5.3.4 Message size … exceeds fixed maximum 26214400
BDAT 5 LAST               -> 250 2.0.0 Queued as <uuid>
bare LF                   -> 550 5.5.0 Bare LF/CR not allowed (SMTP smuggling protection)
post-STARTTLS EHLO        -> 250 AUTH PLAIN LOGIN CRAM-MD5 XOAUTH2   (TLSv1.3)
```

Delivered headers — authenticated submission (note: no DKIM, no auth-results, docker IP):

```
Received: from vmi3327645.contaboserver.net ([172.19.0.1])
    by mail.tufily.com (mxwire) with ESMTPSA id a95c6376-…; Fri, 25 Dec 2026 04:03:58 +0000
From: test@tufily.com / To: test@tufily.com / Subject: audit-87edc6338233 submission
```

Delivered headers — unauthenticated spoof (accepted to INBOX):

```
Received: from evil.example ([172.19.0.1])
    by mail.tufily.com (mxwire) with ESMTP id be523ed1-…; Fri, 25 Dec 2026 04:03:58 +0000
From: test@tufily.com / To: test@tufily.com / Subject: audit-spoof-921f38a7d825 spoof
```

IMAP capability (993): `IMAP4rev1 IMAP4rev2 AUTH=PLAIN AUTH=XOAUTH2 IDLE UIDPLUS MOVE NAMESPACE
CONDSTORE QRESYNC ACL QUOTA ESEARCH SORT THREAD=REFERENCES THREAD=ORDEREDSUBJECT ENABLE ID
UNSELECT LITERAL+ SPECIAL-USE LIST-EXTENDED LIST-STATUS`; 143 adds `STARTTLS` but **no
`LOGINDISABLED`**, and cleartext LOGIN succeeded. ManageSieve: `SIEVE "fileinto reject vacation
imap4flags"`, `SASL "PLAIN"`, `STARTTLS` — cleartext AUTHENTICATE also succeeded.

mxshield direct `POST /checkv2` (spammy message): `score 5.5, action "add header"`, symbols only
`MISSING_MID/MISSING_DATE/SUBJ_ALL_CAPS`; GTUBE body not recognised. Same message via SMTP 25:
delivered to INBOX with **no** mxshield headers at all.

davbay: `OPTIONS /dav/` → `DAV: 1, 2, 3, calendar-access, addressbook, calendar-auto-schedule,
calendar-proxy, access-control, sync-collection, extended-mkcol`; authenticated
`PROPFIND /dav/` as `test@tufily.com` → `401 Unauthorized`; startup log `backend="memory"`;
public `/.well-known/caldav` → 404.

JMAP internal session OK (mailbox/submission capabilities, real counts); public
`https://mail.tufily.com/.well-known/jmap` and `/jmap` → 404.
