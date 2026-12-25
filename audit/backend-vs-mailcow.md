# mailox backend vs Mailcow — feature audit

Date: 2026-12-25. Scope: mailox control-plane backend in this repo only
(`src/`, `migrations/`, `docker-compose.yml`, `deploy/`, `tests/`), HEAD
`f8bc217` plus uncommitted working-tree changes present at audit time.
The four engines (mxwire, dovecrate, mxshield, davbay) are separate repos;
anything they might do internally is marked **unverified** here — only what
mailox itself calls/wires is credited. Live VPS was not touched.
README claims were not trusted; every status below is from reading handlers.

**Concurrent-change note:** during this audit another worker added
`src/api/routes/dns.rs` (+ routes in `src/api/mod.rs`, `public_ip` in
`src/core/config.rs`), still uncommitted. It is audited as present and
flagged "(uncommitted)" below. Everything else is at HEAD.

Status meanings:

- **Works** — complete backend code path in mailox, does the real thing.
- **Partial** — real code, but missing pieces, not enforced, or engine wiring incomplete/unproven.
- **Stub** — surface exists (table/CRUD/config/client) but is not wired into any live path, is a no-op, or returns canned/fake data.
- **Missing** — no meaningful code.

## Headline findings (read first)

1. **Live engines are probably never enabled in the shipped compose.**
   `docker-compose.yml:33` sets `MAILOX_ENGINES_LIVE_MODE=true`, but
   `src/core/config.rs:432` reads `MAILOX_LIVE_ENGINES`, and
   `EnginesConfig.live_mode` defaults to `false`. With no TOML setting it,
   `EngineRegistry::from_config` (`src/core/engines.rs`) picks the local
   no-op adapters: provisioning, spam scan, DAV and queue actions silently
   do nothing while reporting healthy. This alone explains "mailbox
   creation doesn't provision dovecrate/mxwire".
2. **No DKIM signing code anywhere in mailox.** `src/core/dkim.rs` only
   generates keys. Grep for signing over message data finds only OIDC JWT
   signing (`src/core/oauth2.rs`) and the fake WebAuthn verify. No key is
   ever pushed to mxwire/mxshield (no client method, no shared file, no
   API call in `src/api/routes/dkim.rs`). If outbound mail is signed at
   all, an engine must be reading `dkim_keys` from Postgres itself —
   unverified, and the Ed25519 private key is stored in a non-standard
   PEM wrapper (`BEGIN MAILOX ED25519 PRIVATE KEY`, raw seed base64)
   that a generic signer would not parse.
3. **There is no login.** No login/logout endpoint, admin/mailbox
   passwords are never verified (`verify_password` is only called for app
   passwords), `save_session` is never called outside tests. The only
   working auth is the bootstrap API key / issued API keys
   (`src/api/auth.rs`). Consequently TOTP/WebAuthn gate nothing.
4. **OAuth2 authorize is unauthenticated identity assertion.**
   `POST /oauth2/authorize` (`src/api/routes/oauth2.rs`) takes `username`
   from the request body with no password/session/consent check and issues
   a code; scope is not checked against the client's allowed scopes;
   `client_secret` is optional at the token endpoint. Anyone who knows a
   client_id + redirect_uri can mint tokens (incl. OIDC id_token) as any
   user. This is a security hole, not just a gap.
5. **WebAuthn is not WebAuthn.** Registration accepts any caller-supplied
   Ed25519 public key after a challenge was issued (challenge never
   verified at registration); authentication verifies a raw Ed25519
   signature over the challenge string (`src/core/totp.rs`
   `verify_webauthn_ed25519_assertion`). No attestation, clientDataJSON,
   authenticatorData, COSE, origin or RP-ID hash. No browser/authenticator
   can use it.
6. **Most routing/policy features are database-only CRUD.** Transports,
   relayhosts, fwdhosts, TLS policies, BCC/recipient maps, spam policies
   and ratelimits are written to Postgres by `src/api/routes/routing.rs`
   and never pushed to mxwire/mxshield (no client methods exist for
   them). They only take effect if an engine independently reads those
   tables — unverified. Relay/transport passwords are stored in plaintext
   (column is even named `password_enc` for relayhosts;
   `src/db/postgres.rs` `save_relayhost`/`save_transport` bind the raw
   value).
7. **Fail2ban/ratelimit/spam-scan code exists but is never invoked.**
   `BruteForceGuard::check_ip/record_failure/check_rate_limit`
   (`src/guard/guard.rs`) and `SpamEngine::scan_message/learn_*` have no
   production callers (only tests). API auth failures don't feed the
   guard; bans are a Redis list nothing enforces (no netfilter/firewall,
   engines not notified). Nothing in mailox ever inserts into
   `quarantine` (`add_quarantine_item` called only in tests), so the
   quarantine UI can only show rows some other component wrote.
8. **ACME/TLS in mailox is dead code.** A real ACME v2 HTTP-01 client
   exists (`src/tls/acme.rs`, mock-tested) but `AcmeClient` is never
   instantiated, renewal is never scheduled, `bind_https` is never bound
   (`src/main.rs` `run_server` serves HTTP only), and the SNI resolver is
   loaded/reloadable but attached to no TLS listener. Panel HTTPS in the
   deployment comes from the Traefik proxy service in compose, not mailox.
9. **RBAC is porous.** `acl_permissions` are stored and returned but never
   checked anywhere. Domain-admin scoping (`require_domain_access`) is
   applied to domains/DKIM/DNS/app-password-create/BCC/MTA-STS only;
   mailbox list/get/create/delete, aliases, quarantine, bans, mailq,
   spam policies, ratelimits, audit logs and app-password list/verify are
   unscoped — a domain admin can create/delete mailboxes in any domain
   and even delete a domain (`delete_domain` only requires write +
   domain access, not super-admin). In `src/api/auth.rs`, an API key or
   session whose owner admin row is missing falls back to **SuperAdmin**,
   and owner `active=false` is never checked.
10. **Errors from engine provisioning are swallowed.** Mailbox
    create/delete and domain create use `let _ =` on
    provision/delete/reload calls (`src/api/routes/mailboxes.rs`,
    `domains.rs`), so the API returns 201/204 even when dovecrate/davbay/
    mxwire never heard about it. Dovecrate "provision" is only a JMAP
    `Mailbox/set` INBOX create with no account/password/quota
    (`src/core/clients/dovecrate.rs:201`, quota param ignored);
    dovecrate "delete_mailbox" is a fake — it sends `Mailbox/get` and
    deletes nothing (`dovecrate.rs:217`).

## Feature table

| # | Mailcow feature | Status | Evidence in mailox backend |
|---|---|---|---|
| 1 | Domains (CRUD, limits, quotas, backup MX, relay-all) | Partial | Create/list/get/delete real (`src/api/routes/domains.rs`, `src/db/postgres.rs`); no edit endpoint (no PUT/PATCH anywhere in `src/api/`); `max_mailboxes`/`max_aliases`/quota fields stored but never enforced on create; `backup_mx`/`relay_all_recipients` never read; create writes `virtual_domains.txt` via mxwire client (path mismatch, see queue) with errors swallowed; delete cascades DB only, engines not notified |
| 2 | Domain aliases (alias domains) | Stub | Table `domain_aliases` (`migrations/0001_initial.sql`) + `DomainAlias` struct (`src/core/models.rs:62`) only; no repository methods, no API route, nothing resolves them |
| 3 | Mailboxes (create/edit, quota, protocol access, force PW update) | Partial | Create/list/get/delete with Argon2id hash (`src/api/routes/mailboxes.rs`, `src/core/password.rs`); no edit/password-change endpoint; create payload can't set protocol toggles or force_pw_update (DB defaults only); provisioning = JMAP INBOX create + DAV MKCOL, errors swallowed, no password/account pushed to dovecrate/mxwire; domain existence only via FK; limits not enforced |
| 4 | Aliases + catch-all | Partial | CRUD in `src/api/routes/aliases.rs`; catch-all detected by `@domain` prefix (`src/db/postgres.rs` `create_alias`); no edit; goto targets barely validated (non-empty list, address contains `@`); never propagated to mxwire; domain-alias/limit checks absent; unscoped for domain admins |
| 5 | Temporary (expiring) aliases | Missing | No expiry field, route or job |
| 6 | DKIM key generation/rotation (ARC/DKIM page) | Works | Ed25519 + RSA-2048/4096 keygen, DNS TXT, list/generate/rotate with deactivation (`src/core/dkim.rs`, `src/api/routes/dkim.rs`); private key `skip_serializing`; no delete endpoint; Ed25519 private format is custom/non-standard |
| 7 | DKIM outbound signing | Missing | No signing code, no key distribution to engines (see headline 2) |
| 8 | DNS records page + live DNS check | Partial (uncommitted) | New `src/api/routes/dns.rs`: computes A/MX/SPF/DKIM/DMARC/autoconfig/autodiscover/SRV/MTA-STS/TLS-RPT + PTR note, real DNS-over-UDP checker (1.1.1.1/8.8.8.8) with ok/missing/mismatch; routes `GET /api/v1/domains/{domain}/dns` and `/api/v1/dns/{domain}`. Gaps: `MAILOX_PUBLIC_IP` not set by compose/install so A record shows placeholder — and `evaluate()` returns "ok" for any placeholder value if anything is found; no AAAA; SPF/DMARC check accepts any record with the right prefix; `_mta-sts` id hardcoded `id=1`; no UI page yet in this repo state |
| 9 | SPF/DMARC/DKIM inbound verification | Missing | Only DNS-record suggestions; no verification code or result handling in mailox (mxshield may, unverified); spam-policy/score plumbing absent |
| 10 | Antispam (Rspamd: scoring, Bayes learn, greylist) | Stub | Real HTTP client for mxshield `/checkv2`, `/learnspam`, `/learnham` (`src/core/clients/mxshield.rs`) but zero production callers; local adapter always returns score 0/Accept (`src/core/engines.rs` `LocalSpamEngine`); thresholds/greylist config fields (`src/core/config.rs` `SpamEngineConfig`) never read |
| 11 | Spam allow/block policies (per domain/user) | Stub | CRUD only (`src/api/routes/routing.rs` `/policies`); never sent to mxshield; scope/value unvalidated |
| 12 | Antivirus (ClamAV + macro scan) | Stub | Optional `clamav` compose profile + unused `clamd_address` config field; no clamd client, no scan call, mxshield not told about it in compose env |
| 13 | Fail2ban (netfilter bans, whitelist, ban time) | Partial | Real guard: sliding window, whitelist CIDRs, Redis/Valkey + in-memory stores, manual ban/unban/list API (`src/guard/*`, `src/api/routes/bans.rs`). But `check_ip/record_failure` never called in prod, auth failures don't feed it, no firewall/netfilter enforcement, engines don't consult it — a ban blocks nothing |
| 14 | Outbound rate limits (per domain/mailbox) | Stub | Rule CRUD (`/ratelimits`) + generic `check_rate_limit` in guard; never enforced, rules never read outside list/backup |
| 15 | Quarantine (list/release/delete/digest, train) | Partial | List/release/delete/digest real (`src/api/routes/quarantine.rs`); release reinjects via LMTP with SMTP fallback; digest grouped per recipient and sent via mxwire client. But nothing populates quarantine in mailox; release marks released *before* delivery and synthesizes a placeholder message if `raw_message` is empty; no spam/ham training on release/delete; no per-user/domain scoping; scheduler digest runs every maintenance tick (default 300 s) when enabled |
| 16 | Mailbox forwarding (keep copy / redirect) | Missing | No forwarding field/route; alias goto to external address is the only workaround, no keep-copy semantics |
| 17 | Sieve filters (user + global, ManageSieve) | Missing | Only `sieve_access` column + `sieve` app-password protocol string + port 4190 in compose for dovecrate; no filter CRUD, no ManageSieve client |
| 18 | Vacation / autoresponder | Missing | No code at all |
| 19 | App passwords (per protocol) | Partial | Create/list/delete/verify real, Argon2id, protocol allowlist imap/smtp/dav/eas/jmap/sieve (`src/api/routes/app_passwords.rs`); but verify endpoint is admin-API-only — no engine calls it, so mail protocols can't actually authenticate with them via mailox; no self-service (mailbox user) creation; list/verify unscoped for domain admins |
| 20 | 2FA TOTP (+ recovery codes) | Partial | Real RFC 6238 (`src/core/totp.rs`: HMAC-SHA1, ±1 step, constant-time compare), enroll/verify/delete + otpauth URI + hashed recovery codes. But no login exists to gate, recovery codes can never be redeemed, any write admin can enroll/delete TOTP for any username |
| 21 | 2FA WebAuthn / YubiKey | Stub | Fake protocol (headline 5); YubiKey OTP absent |
| 22 | OAuth2/OIDC provider (clients, PKCE, JWKS, userinfo) | Stub | Endpoints + token/code storage + PKCE verify + EdDSA id_token/JWKS exist (`src/api/routes/oauth2.rs`, `src/core/oauth2.rs`) but authorize is unauthenticated (headline 4); OIDC signing key regenerated every restart (`src/main.rs` `OidcKeyMaterial::generate()`), invalidating JWKS/id_tokens; refresh tokens not rotated/revoked on use; no discovery beyond basic doc |
| 23 | External IdP login (OIDC/Keycloak/LDAP/AD + sync) | Missing | No LDAP/OIDC-client code |
| 24 | Admin/user login + sessions | Stub | `sessions` table + cookie extractor + CSRF middleware exist; no login/logout, `save_session` uncalled in prod, passwords never verified; panel auth is API-key-in-localStorage (`src/api/routes/ui.rs`) |
| 25 | Backup / restore | Partial | CLI + scheduled tar.gz with SHA-256 manifest (`src/core/backup.rs`, `src/main.rs`, scheduler): domains/mailboxes/aliases/DKIM/routing/policies + certs (CLI only). No mail data, DAV data, spam data, or DB dump; restore only re-creates domains/mailboxes/aliases/DKIM/certs (transports/relayhosts/policies backed up but never restored), skips existing rows, counts items as restored even when inserts fail (`let _ =` + unconditional counter); scheduled snapshot omits mailbox password hashes and DKIM private-key map relies on `skip_serializing` fields, so scheduled backups restore mailboxes with empty password hash; no encryption, no retention/pruning, no restore API/UI |
| 26 | Logs viewer + audit log | Partial | Audit table + `GET /audit-logs` real, but only 9 append call sites (domain/mailbox/DKIM/quarantine-release/admin/app-password create); routing/bans/queue/alias/API-key/OAuth changes unaudited; `audit_retention_days` config unused; no service/mail log viewer (tracing to stdout only) |
| 27 | Mail queue manager | Partial | List/flush/delete (`src/api/routes/mailq.rs`) implemented as reading `*.json`/`*.eml` files from a shared queue dir (`src/core/clients/mxwire.rs`); flush only rewrites `next_attempt_at` in the JSON file (mxwire must notice — unverified); no hold/release/view-message; default queue/config dirs (`./data/mxwire/...`) don't match compose volume (`/var/lib/mailox/mxwire`) and have no env override, so in compose the queue will appear empty and `virtual_domains.txt` lands in the wrong place |
| 28 | TLS / ACME (Let's Encrypt, SNI, reload) | Stub | ACME client + challenge endpoint + SNI resolver + `/tls/reload` exist but never wired (headline 8); HTTPS comes from Traefik in compose; mail-protocol TLS is engines' job (unverified) |
| 29 | Autoconfig / autodiscover / mobileconfig | Works | Outlook XML, Thunderbird autoconfig, Apple mobileconfig generated with XML escaping (`src/autodiscover/mod.rs`, `src/api/routes/autodiscover.rs`). Caveats: DAV URL in mobileconfig stays at default `mail.example.com` (not derived from hostname), any email/domain accepted without checking it's hosted, SMTP advertised as 465 only |
| 30 | MTA-STS | Partial | Policy CRUD + `/.well-known/mta-sts.txt` serving by Host/`?domain=` with config default (mode `testing`) for hosted domains (`src/api/routes/routing.rs`, `autodiscover.rs`); DNS records included in new DNS page; no outbound MTA-STS fetching/enforcement, policy id in DNS hardcoded |
| 31 | TLS-RPT | Missing | Only a suggested `_smtp._tls` TXT in the new DNS page; no report ingestion, no rua mailbox handling |
| 32 | ARC signing/verification | Missing | No code (Mailcow generates ARC keys alongside DKIM) |
| 33 | SRS (sender rewriting for forwarding) | Missing | No code |
| 34 | Relay hosts (sender-dependent) | Stub | CRUD only, plaintext password in `password_enc`, never pushed to mxwire |
| 35 | Transport maps | Stub | CRUD only, plaintext password, never pushed to mxwire |
| 36 | BCC maps | Stub | CRUD + pure `evaluate_rewrites` + `/rewriting/evaluate` test endpoint (`src/core/rewriting.rs`); not in any mail path |
| 37 | Recipient/canonical maps | Stub | Same as BCC |
| 38 | Forwarding hosts (trusted inbound) | Stub | CRUD only; mxwire/mxshield never informed |
| 39 | Outbound TLS policy maps (DANE etc.) | Stub | CRUD only; never enforced/pushed |
| 40 | Admin roles / domain-admin RBAC + ACLs | Partial | Super/domain admin + allowed_domains enforced on some routes; `acl_permissions` never checked; many routes unscoped; missing-owner fallback to SuperAdmin (headline 9) |
| 41 | API keys (read/write, IP restriction) | Partial | Create with SHA-256 storage + read_only flag enforced via `require_write` on most mutations (`src/api/routes/rbac.rs`, `src/api/auth.rs`); no list/revoke/rotate, expiry never settable, no IP allowlist, owner existence/active not validated at create or auth |
| 42 | Monitoring / metrics / health / watchdog / alerts | Partial | `/healthz` is canned `{"status":"ok"}`; `/api/v1/health` really probes DB/guard/4 engines (`src/scheduler/watchdog.rs`); Prometheus `/metrics` with HTTP/auth/bans/quarantine/queue/backup/watchdog gauges (`src/scheduler/metrics.rs`); alerts via webhook/Pushover/email with cooldown (`src/scheduler/alerts.rs`). But local no-op engines report Healthy, `active_sessions` gauge never set, metrics endpoint unauthenticated |
| 43 | Scheduler / background jobs | Partial | Tokio loop: health+alerts, session purge, quarantine expiry, quota warnings, quarantine digest, optional backup (`src/scheduler/scheduler.rs`). Maintenance period = `session_cleanup_interval_secs` (default 300 s) for *all* jobs — digest/quota mails repeat every 5 min, backup (if enabled) every 5 min with no pruning; quota warnings read `used_bytes` which nothing updates; no job status API (`job_statuses` unexposed); no ACME renewal, audit purge, or usage sync jobs |
| 44 | Update mechanism | Missing | No update script/check/rollback/pre-update backup; `deploy/install.sh` only installs + `docker compose up`; image tags float on `latest` by default |
| 45 | Settings persistence | Partial | TOML file + env overrides + DB entities (`src/core/config.rs`); no settings API/UI (Mailcow has full settings pages); many config sections are decorative (engine bind addrs, spam thresholds, TLS/ACME flags, audit retention never read); env name mismatches: compose `MAILOX_ENGINES_LIVE_MODE` vs code `MAILOX_LIVE_ENGINES`, `MAILOX_TLS_ENABLED`/`MAILOX_ACME_ENABLED`/`MAILOX_ADMIN_EMAIL`/`MAILOX_DOMAIN` set by install/compose but never read; `MAILOX_PUBLIC_IP` read by code but set nowhere |
| 46 | Webmail backend (SOGo equivalent) | Stub | JMAP proxy forwards to dovecrate in live mode, but on any failure (or non-live) returns **canned** mailbox list with hardcoded inbox/sent/drafts/junk/trash (`src/api/routes/ui.rs` `webmail_jmap_proxy`); DAV summary returns internal engine URLs; no per-mailbox user auth (admin API key only) |
| 47 | CalDAV/CardDAV backend | Partial | Principal provision/delete via MKCOL/DELETE to davbay (`src/core/clients/davbay.rs`), errors swallowed at mailbox create/delete; no calendar/addressbook/resource management in mailox |
| 48 | ActiveSync (EAS) | Missing | Only the string `eas` in app-password protocols |
| 49 | Sync jobs (imapsync migration) | Missing | No code |
| 50 | Resources / groups / shared mailboxes & calendars | Missing | No code |
| 51 | Domain/mailbox templates | Missing | No code |
| 52 | Sender ACL / send-as / external sender addresses | Missing | No code |
| 53 | Per-mailbox protocol access toggles | Stub | Columns exist (`imap/pop3/smtp/sieve/dav_access`), always default true, not settable via API, never sent to engines |
| 54 | Quota usage tracking/enforcement | Stub | `quota_bytes`/`used_bytes` fields + warning job; `mailbox_usage_bytes` client exists but `update_mailbox_usage` has no production caller, so `used_bytes` stays 0 and warnings never fire; dovecrate provision ignores quota |
| 55 | Password change/reset + policy | Missing | Only minimum length 8 in `hash_password`; no change/reset/self-service endpoint, no complexity/history policy |
| 56 | Greylisting / DNSBL / per-user spam scores & tagging | Missing | `greylist_enabled` config flag unread; no score/tag settings |
| 57 | Mail encryption at rest / full-text search | Missing | Nothing in mailox (dovecrate may, unverified); Mailcow encrypts+compresses stored mail and has FTS |
| 58 | Pushover per-mailbox notifications | Missing | Pushover exists only for watchdog alerts, not mailbox events |

## Counts

- **Works: 2** (DKIM key management, autoconfig/autodiscover)
- **Partial: 18**
- **Stub: 18**
- **Missing: 20**
- Total inventoried: 58

## Fake / canned / no-op handlers found

1. `src/api/routes/ui.rs` `webmail_jmap_proxy` — canned JMAP response
   (hardcoded folders, `sessionState: "mailox-local-1"`) returned with
   HTTP 200 whenever live proxying fails or live mode is off.
2. `src/core/clients/dovecrate.rs` `delete_mailbox` — sends `Mailbox/get`,
   deletes nothing, returns Ok.
3. `src/core/engines.rs` local adapters — `LocalSpamEngine` always
   Accept/score 0; local store/DAV provision/delete are `Ok(())` no-ops;
   all report Healthy. These are the default unless live mode is
   correctly enabled (see headline 1).
4. `src/api/routes/oauth2.rs` `authorize` — issues codes for any
   body-supplied username without authentication.
5. `src/core/totp.rs` WebAuthn verify — raw Ed25519-over-challenge, not
   the WebAuthn protocol; registration doesn't verify the challenge.
6. `src/api/routes/health.rs` `healthz` — static ok (fine as liveness,
   but compose healthcheck uses it, so a broken DB/engines still pass).
7. Quarantine release synthesizes a placeholder message when the stored
   raw message is missing, and reports success regardless of reinjection
   outcome (fallback errors also swallowed).
8. Restore counts domains/mailboxes/aliases as restored even when the
   insert failed; backup snapshot types claim transports/policies are
   included but restore ignores them.
9. New DNS checker: placeholder expected values evaluate to "ok" if any
   record exists at that name.
10. `webmail_dav_summary` returns fabricated-from-config URLs (internal
    engine addresses) without checking davbay.

No `TODO`/`unimplemented!`/seed/demo data found in `src/` — the stubs
above are structural (unwired), not marked as such in code. Several
module doc-comments claim more than the code does (e.g. "immutable audit
log", "per-protocol app passwords", WebAuthn/FIDO2, ACME).

## Tests coverage (brief)

- 41 unit tests in `src/` + 20 integration tests in `tests/`
  (2,062 lines): `api_integration.rs` (13, in-memory repo + noop engines,
  happy-path CRUD for most routes), `security_hardening.rs` (4: headers,
  CSRF, body limit, metrics), `orchestration_e2e.rs` (1, mock SMTP/LMTP/
  HTTP engines), `postgres_live.rs` and `valkey_live.rs` (1 each,
  `#[ignore]`d, need live services).
- Tests exercise handlers against in-memory/noop backends and mock
  engines, so they pass while live wiring (engine provisioning, DKIM
  signing, quarantine population, guard enforcement, ACME issuance
  against a real CA) is absent. The OAuth test itself uses the
  unauthenticated authorize flow as the happy path. No tests for: login
  (doesn't exist), domain aliases, sieve/vacation/forwarding (don't
  exist), RBAC scoping holes, backup restore completeness, or the
  compose env contract (`MAILOX_ENGINES_LIVE_MODE` mismatch would not be
  caught).

## Top 10 gaps, ranked

1. **Engine wiring contract** — fix live-mode env mismatch, queue/config
   dir paths, and stop swallowing provisioning errors; make mailbox
   create actually create the account (password/quota) in
   dovecrate+mxwire and delete actually delete. Without this the panel
   is a database editor.
2. **DKIM signing** — distribute keys to the signing engine (standard
   key format), verify signed outbound mail end-to-end; add ARC.
3. **Real login + session + 2FA gating** — admin and mailbox-user auth,
   password change/reset; make TOTP meaningful, replace fake WebAuthn
   with real WebAuthn or drop the claim.
4. **Fix OAuth2 authorize** — require authenticated session + consent,
   enforce scopes, require client_secret (or PKCE-only public clients),
   persist OIDC signing key. Currently an impersonation hole.
5. **Mail-path enforcement of stored policy** — transports, relayhosts,
   BCC/recipient maps, fwdhosts, TLS policies, spam policies, ratelimits
   must reach mxwire/mxshield (or be removed from the UI/API until they
   do); encrypt relay/transport passwords at rest.
6. **Antispam/antivirus/quarantine pipeline** — actually scan (mxshield
   client exists), populate quarantine, wire ClamAV, train on
   release/delete, per-domain/user policies and scores.
7. **Fail2ban/ratelimit enforcement** — feed auth failures (API + engines)
   into the guard and enforce bans somewhere real (engine check or
   firewall), enforce outbound ratelimits in mxwire.
8. **User-facing mail features** — sieve filters, vacation, mailbox
   forwarding, domain aliases, temporary aliases, protocol toggles,
   quota usage sync. All absent or schema-only.
9. **TLS/ACME + settings** — either wire mailox ACME/HTTPS or document
   Traefik as the mechanism and delete dead config; add settings
   persistence/API and remove decorative config/env vars.
10. **Backup/restore completeness + update path** — include mail/DAV
    data (or volume-level backup), restore everything backed up,
    scheduled backups must include password hashes/DKIM keys, add
    retention + encryption; add an update script with pre-backup and
    pinned versions.

Also worth fixing soon: RBAC scoping + `acl_permissions` enforcement +
SuperAdmin fallback on missing owner; API-key list/revoke/IP allowlist;
audit coverage; scheduler job intervals (digest/backup every 5 min);
DNS page placeholder-"ok" and missing `MAILOX_PUBLIC_IP` in
compose/install (uncommitted code).
