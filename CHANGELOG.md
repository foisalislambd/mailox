# Changelog

## 0.2.28 — full-width pages, header cleanup, DNS pending fix

- Page name removed from the admin header (sidebar already shows it);
  search, status dot and theme controls stay.
- All admin pages use the full content width (1320px centered column
  removed) with the existing padding — no wasted side margins on
  wide screens, mobile unchanged.
- Dashboard DNS pending/setup now counts required records only;
  optional records (AAAA, autoconfig, MTA-STS…) no longer make a
  working setup look unfinished. Domain row shows required OK count
  plus optional count.

## 0.2.27 — mailbox create 502 fix (idempotent INBOX provisioning)

- Creating a mailbox failed live with 502: dovecrate auto-creates
  INBOX at account provisioning, then mailox re-created it over JMAP
  and treated the duplicate as fatal. Duplicate-folder responses
  (`alreadyExists`, and legacy `invalidArguments` + "already exists")
  are now idempotent success. dovecrate 0.2.8 reports the correct
  JMAP SetError type.

## 0.2.26 — UI cleanup: duplicates removed, only the new design

- Dashboard: duplicate "Dashboard" heading, DNS-attention pill and
  queue/quarantine attention banners removed (header title, setup
  checklist and stat cards already show them; DNS banner returns
  once setup is complete).
- Header sidebar toggle no longer duplicates the sidebar's own
  close button (shows only when the sidebar is collapsed).
- Webmail/Calendar/Contacts for an admin without a mailbox now
  offer "Open mailboxes" instead of a dead-end "No mailbox".
- Log viewer strips the duplicated level/timestamp prefix from
  displayed lines (copy still copies the raw line).
- Login: useless hostname line removed; email + password first,
  separate 2FA screen only after the password verifies (unchanged
  flow, re-verified live).
- Stale JetBrains Mono notice removed (system mono stack); web
  package version synced. No old-design remnants remain:
  `grep -rniE 'zenpanel|outfit|jetbrains|window.confirm' web/ src/`
  is empty.

## 0.2.25 — scheduled backup permission fix, README refresh

- **Scheduled backups no longer die on one unreadable file**: the
  backup tree walker skips unreadable files/directories with a
  `WARN` naming the path instead of failing the whole archive
  (live cause: root-owned `.bak` leftovers in `/opt/mailox/config`
  made every 5-minute tick fail with `Permission denied`).
  `init-perms` now also chowns the config directory to uid 10001.
- README + feature comparison refreshed to current state: ARC/SRS
  wired into the live mail path, ActiveSync mail + Search +
  ItemOperations attachment fetch, ClamAV default-on, spam-settings
  auto-sync to mxshield, real quota usage, System → Logs live-tail
  viewer UI, login-as-user and setup wizard; honest remaining gaps
  (EAS calendar/contacts/tasks + GAL, replication, directory sync)
  stated plainly.
- Docker image license label corrected to `Apache-2.0` only.

## 0.2.24 — log viewer polish

- Log level detection now takes the earliest level word in the line,
  so a `WARN … error=…` line is no longer shown as ERROR.
- Mobile log rows put the message on its own full-width line under
  the service/level badges instead of squeezing it into a column.

## 0.2.23 — ActiveSync public route

- **Exchange ActiveSync reachable**: Traefik now routes the exact
  `/Microsoft-Server-ActiveSync` path on the mail hostname to
  dovecrate's EAS listener (`deploy/install.sh` dynamic config;
  `deploy/update.sh` backfills the route idempotently on existing
  installs, Traefik reloads it live). Internal JMAP service headers
  (`X-Dovecrate-Account`, `X-Service-Token`, `X-Davbay-Principal`)
  are stripped at the edge; only that one path is exposed from the
  dovecrate HTTP listener, JMAP/metrics stay internal.
- dovecrate compose service gets `DOVECRATE_ACTIVESYNC_PUBLIC_URL`
  and `deploy/dovecrate.example.toml` documents `[activesync]`.
- Honest scope: EAS is basic **mail** sync (FolderSync, Sync, Ping,
  Provision, SendMail, MoveItems, folder CRUD, GetItemEstimate,
  Search, ItemOperations attachment fetch). No EAS
  calendar/contacts/tasks sync — davbay CalDAV/CardDAV serves those.

## 0.2.22 — live-tail log viewer UI

- **Logs page (System → Logs)**: live tail over the SSE log API with
  service filter (including all services), level filter, search,
  pause/resume with held-line count, clear, download of the filtered
  view, follow-tail toggle, auto-reconnect, and copy per line. Audit
  entries moved to their own tab on the same page. Compact layout in
  light/dark and on mobile. The compose deployment now mounts a
  `mailox_logs` volume at `/var/log/mailox` and mailox writes its own
  `mailox.log` there (self-truncating past 20 MiB) so the viewer has
  real lines; other sources appear as engines write their files.

## 0.2.21 — backend gaps: SRS, spam sync, ClamAV, quota usage

- **SRS forwarding actually configured**: mailox provisioning renders
  mxwire `[srs]` on every sync (domain = mail hostname or
  `MAILOX_SRS_DOMAIN`). The HMAC secret is generated once and
  persisted mode 0600 at `config/srs.secret` (an operator template
  secret is adopted; `previous_secrets` carry over), so forwarded
  external mail gets a stable `SRS0=` envelope sender and bounces
  reverse to the original sender.
- **Spam settings auto-sync to mxshield**: per-mailbox/domain
  thresholds (fully resolved), greylist/Bayes opt-outs and
  allow/block policies are pushed to mxshield `/v1/settings` on every
  change, at startup, and every 5 minutes; removed scopes are
  deleted there. Changes take effect on the next scan, no restart.
  mxshield persists them at `/var/lib/mxshield/settings.json`
  (`MXSHIELD_SETTINGS_PATH` in compose).
- **ClamAV default-on**: the shipped compose always runs `clamav`
  (no profile) and `MXSHIELD_CLAMAV_ENABLED` defaults to `true`;
  `deploy/update.sh` flips the old opt-in `false` on upgrade
  (`MAILOX_DISABLE_CLAMAV=1` opts out). Virus/EICAR hits hard-reject;
  scans fail open while clamd loads signatures. Budget ~1-1.5 GB RAM.
- **Real quota usage**: `mailboxes.used_bytes` syncs from
  dovecrate's stored message sizes (the same SUM behind IMAP
  GETQUOTA / JMAP Quota/get) at startup, every 5 minutes, and on
  mailbox list/read — no more permanent zero in the panel.

## 0.2.20 — backend parity wave

- **Fail2ban firewall bans**: optional nftables enforcement via host
  agent (`deploy/mailox-fail2ban-agent.py` + systemd timer/service,
  dry-run by default, own table only, whitelist/loopback never
  firewalled, timeouts match ban expiry). Desired state at
  `GET /api/v1/bans/firewall` (`?format=nft` previews the ruleset);
  off by default (`guard.firewall_enabled`).
- **OAuth2/OIDC provider completed**: browser authorize redirect flow,
  form-encoded token/revocation endpoints, `client_secret_basic`,
  refresh-token rotation with expiry, scope-gated userinfo,
  persistent signing key (`oauth2.signing_key_path`), richer discovery.
- **External IdP login**: LDAP/AD (service search + user bind or
  DN-template, `ldaps://` with CA bundle) and OIDC relying-party login
  (Keycloak/Authentik; discovery + PKCE + JWKS-verified ID tokens),
  admin-group mapping, optional auto-create mailbox. See
  `docs/identity.md`.
- **SNI multi-cert**: per-domain certificate selection (exact,
  wildcard, configured default) from `tls.sni_certs` + cert-dir
  layout, hot reload, `GET /api/v1/tls/sni`, optional direct HTTPS
  serving (`tls.https_enabled`, off by default).
- **Live-tail log viewer API**: configured sources only, tail + SSE
  stream, super-admin only, secrets redacted on every line.
- **Sync jobs + mailbox templates**: imapsync-style IMAP import
  (folder mapping, flags/dates, Message-ID dedup, encrypted stored
  passwords via `MAILOX_SYNC_SECRET`, run/cancel/status) and mailbox
  templates (quota/spam/sieve/forwarding/vacation) with apply API.
- **Per-user spam/routing settings**: per-mailbox/domain spam
  thresholds with inheritance, exported to mxshield/mxwire via the
  versioned contract (`docs/ENGINE-CONTRACT-SPAM-ROUTING.md`,
  `spam-routing.json` file + contract endpoint).
- **Backup/restore honesty**: applied counts now also report
  `skipped_existing` and `failed`; snapshots include spam settings,
  templates, and sync jobs.
- **License**: Apache-2.0 only (`LICENSE`); MIT dual-license removed.
  Third-party notices in `THIRD-PARTY-NOTICES.md`.
- README/feature-comparison refreshed to proven state; new docs:
  identity, engine contract, firewall/SNI/log-viewer sections.

## 0.2.19 — clean UI, two-step login

- Old design structure removed completely: only the new aligned design
  remains (no ZenPanel/Outfit/JetBrains Mono remnants, dead CSS tokens
  and classes removed, duplicate sidebar setup card / header sign-out /
  breadcrumb removed, `window.confirm` replaced everywhere by the shared
  confirm dialog, useless text and spacing trimmed on every page).
- Two-step sign-in: the login page asks only email + password. After
  clicking Sign in, accounts with 2FA enabled get a separate 2FA code
  screen; accounts without 2FA go straight in. The server signals
  `totp_required` only after the password verifies and does not count
  that step as a failed attempt.
- All features kept: role separation (mailbox users see only Webmail,
  Calendar, Contacts), login-as-user, setup wizard, DNS records,
  webmail attachments, command palette.

## 0.2.18 — aligned panel design

- New panel design (supplied design, implemented on the real app):
  one sidebar for admin + workspace (Dashboard, Mail server, System,
  Workspace), Inter type, aligned blue palette in light and dark,
  split-screen login, envelope-M logo, dashboard stat cards with
  real-data sparklines, activity chart and mailbox storage donut.
- Role separation unchanged: mailbox users see only Webmail, Calendar
  and Contacts; admins see the full sidebar. All features kept:
  login-as-user with banner/audit, setup wizard, DNS records,
  mailbox bulk actions and generated passwords, webmail attachments,
  autocomplete, draft autosave, undo-send, command palette.
- Dashboard numbers are real counts (domains, mailboxes, queue,
  quarantine, DNS status, audit activity, mailbox quota usage);
  no invented traffic or trend figures.

## 0.2.17 — compose attachments fix (live-found)

- Fixed webmail compose dropping attachments on send: `composeCreate()`
  in `web/src/lib/jmapDav.ts` called itself recursively and
  `jmapSendEmail` built its own payload without `attachments`, so a
  live send with PDF/PNG attachments arrived with none (draft size
  360, `hasAttachment: false`) and `jmapSaveDraft` would stack-overflow.
  `composeCreate` now builds the full Email/set create payload
  (mailboxIds, `$draft`, to/cc/bcc, subject, bodyStructure/bodyValues,
  inReplyTo/references, attachments by blobId) and both send and
  draft-save use it, so attachments are included on both paths.

## 0.2.16 — webmail attachments

- Webmail attachment sending works end to end: compose uploads staged
  files (picker / drag-drop / paste, per-file progress, 25 MiB total)
  via `POST /api/v1/webmail/upload` to the mail store's JMAP blob
  upload, then references them by blobId in the sent message and in
  saved drafts. Upload failures keep the compose open with files
  intact; nothing is silently dropped.
- Received attachments download from the reader via
  `GET /api/v1/webmail/download/{blobId}/{name}` (streamed, sanitized
  filename, `nosniff`); image attachments get an inline preview.
  Inline rendering is restricted to `image/*` so an HTML attachment
  can never run on the panel origin.
- Server limits: 25 MiB per uploaded file (413 JSON over the limit);
  the upload route is the only API route allowed a body over 1 MiB.
  Upload/download require a signed-in mailbox and live engines, and
  are pinned to that mailbox's account in the mail store.

## 0.2.15 — easy-to-use panel wave

- Admin **Login as user**: super-admin opens a mailbox's webmail in one
  click (mailboxes list, drawer, command palette) with a visible
  "Viewing as" banner, Back to admin, audit log, 4-hour cap, and
  password/2FA/app-password changes blocked while impersonating.
- **Setup wizard**: Domain -> DNS check -> Mailbox -> Test mail with
  progress, copy buttons and plain language; overview quick actions,
  setup progress and DNS status summary with fix links.
- Easy admin flows: generated strong mailbox passwords with strength
  meter and copy-all share summary, bulk enable/disable/delete,
  search/filter/sort on lists, per-mailbox client-setup copy, shared
  confirm dialog, undo toasts, command-palette actions, `?` shortcuts
  help.
- Webmail: recipient autocomplete, draft autosave/resume, 5-second
  undo-send, search filter chips, swipe actions; calendar quick-add
  ("Dentist tomorrow 3pm"), contacts quick-add and vCard import.

## 0.2.14 — queue shrink, autodiscovery, DMARC mailbox (live-test bugfix)

- Mail queue view no longer lists delivered/bounced mail forever:
  terminal queue files are filtered from `GET /api/v1/mailq` (mxwire
  0.2.5 also deletes them after delivery/bounce and purges legacy
  leftovers on startup), so the queue shrinks after delivery.
- Autoconfig/autodiscover/mobileconfig now return real settings:
  mail domain derived from the service Host / email / server hostname
  (`mail.tufily.com` -> `tufily.com`, not the mail hostname itself),
  panel display name with example-config placeholders replaced by a
  domain-derived name, and `/.well-known/caldav|carddav` redirects to
  `https://<hostname>/dav` instead of the `mail.example.com`
  placeholder. Installer generates `mailox.toml` with real
  hostname/domain/admin/display values; `MAILOX_DISPLAY_NAME` env
  override added.
- DMARC report mailbox: `dmarc@<domain>` (the published `rua=`
  address) is auto-created and provisioned when a domain is created,
  and backfilled for existing domains on startup, so aggregate
  reports stop bouncing. Generated password is never stored/logged;
  reset it in the panel to read reports.
## 0.2.13 — CalDAV/CardDAV public path fixed

- Traefik now routes `https://<mail-host>/dav/*` and
  `/.well-known/caldav|carddav` to davbay (previously every `/dav`
  request hit mailox and 404'd). Internal service headers are stripped
  at the edge so public clients cannot impersonate a principal.
- `/.well-known/caldav|carddav` on mailox redirect to
  `https://<configured-hostname>/dav/` instead of the placeholder
  `mail.example.com`, and answer any method (clients PROPFIND them).
- Webmail calendar/contacts proxy authenticates to davbay with the
  service token + pinned principal (previously sent no credential and
  every call 401'd).
- davbay (0.2.2) accepts mailbox passwords and `dav` app passwords via
  read-only mailox DB access (`DAVBAY_MAILOX_DATABASE_URL`, wired in
  compose), honours inactive/DAV-disabled mailboxes, supports the
  webmail impersonation headers, and implements principal DELETE for
  mailbox deletion. Existing installs: re-run `deploy/install.sh` to
  regenerate the Traefik dynamic config, then `docker compose up -d`.

## 0.2.12 — vacation/forwarding actually send; app passwords work on IMAP/POP3

- Vacation auto-reply and mailbox forwarding now deliver. Root
  causes: dovecrate's LMTP only *logged* Sieve `vacation`/`redirect`
  actions, and forwarding was an mxwire alias that never took
  effect until a full MTA restart. Forwarding now renders as Sieve
  `redirect` (+`keep` for keep-copy) in the mailbox script;
  dovecrate submits vacation replies and redirects to mxwire over
  the internal network (`DOVECRATE_OUTBOUND_SMTP_ADDR=mxwire:25`,
  mxwire `trusted_relay_networks = ["172.16.0.0/12"]`, backfilled
  by `deploy/install.sh`), which queues, DKIM-signs local senders
  and delivers. Vacation replies are once per sender per interval
  and suppressed for auto-submitted/list/bulk mail.
- App passwords now work on IMAP/POP3, not just SMTP: mailox syncs
  the Argon2id hash into dovecrate's new `app_passwords` table on
  create/delete, with a startup/restore reconcile for existing
  ones. `pop3` is a selectable/default app-password protocol.
- Requires dovecrate 0.2.2 and mxwire 0.2.4. Existing installs:
  re-run `deploy/install.sh` once (trusted-relay backfill), then
  `docker compose up -d`.

## 0.2.9 — dual DKIM signing (Ed25519 + RSA) + mail-port Let's Encrypt cert

- Provisioning now dual-signs outbound mail: the active Ed25519 key
  (`mailox`) is primary and the active RSA key (`mailox-rsa`) is
  rendered as mxwire `second_selector` / `second_algorithm` /
  `second_key_path`, so receivers that only verify RSA still get a
  valid DKIM signature.
- Existing domains reconcile automatically: a domain with only an
  Ed25519 key gains a generated RSA-2048 key at selector
  `mailox-rsa` (and vice versa) on the next provisioning sync or DNS
  page load. Publish the new `mailox-rsa._domainkey` TXT record from
  the DNS page.
- DNS API/page lists both DKIM TXT records.
- DKIM rotation deactivates only the same algorithm family, so
  rotating one key never disables the other half of dual signing.
- Mail ports now present the panel's Let's Encrypt certificate: new
  `cert-sync` compose sidecar (`deploy/sync-mail-cert.py`) copies the
  mail hostname's certificate from Traefik's ACME store into the
  shared certs volume on first issuance and every renewal
  (`fullchain.pem` 0644 / `privkey.pem` 0600, uid 10001), and the new
  `mailox-cert-restart.path` host watcher gracefully restarts
  mxwire + dovecrate to load it. The installer's self-signed
  certificate is now only a fallback until first issuance. Re-run
  `deploy/install.sh` once on existing installs to add the watcher
  units, then `docker compose up -d`.

## 0.2.8 — admin popups truly above mobile bottom nav

- The page-entry animation used fill-mode `both`, keeping a stacking
  context on the page wrapper forever; fixed admin drawers/modals
  (z-50) therefore still rendered under the mobile bottom nav (z-40).
  Fill is now `backwards`, so the stacking context ends with the
  animation and popups cover the nav on phones.

## 0.2.6 — admin popups above mobile bottom nav

- Admin drawer/modals now stack above the mobile bottom navigation
  (z-50), so their bottom fields/buttons are no longer covered on
  phones. Follow-up to the 0.2.4 popup fix.

## 0.2.4 — admin drawer/modal popup fix

- Fixed admin edit popups (mailbox drawer, add/edit mailbox, domain and
  alias modals) being trapped inside the page content box, clipped to
  the table height with the backdrop covering only part of the screen.
  Cause: the page-entry animation kept a `transform` on the page
  wrapper, which becomes the containing block for `position: fixed`
  descendants. The animation is now opacity-only, so drawers/modals
  cover the full viewport again on desktop and mobile.
- Mailbox drawer: full dynamic viewport height, no horizontal
  overflow, dialog semantics; info tooltips stay inside small screens.

## 0.2.3 — PTR / reverse DNS in panel

- DNS API + panel DNS page now include the PTR record as a first-class
  row: reverse name (`x.x.x.x.in-addr.arpa`), expected mail hostname,
  live reverse-lookup check (ok / missing / mismatch), copy button, and
  an info note that PTR is set at the VPS/hosting provider panel
  (server > reverse DNS / rDNS), not in domain DNS. A banner shows
  current → expected while PTR is not ok.
- Docs/README DNS tables explain where to set PTR.
- HELO SPF row: TXT `v=spf1 a -all` on the mail hostname (fixes SPF_HELO_NONE).
- Mailcow-style IPv6: when a server IPv6 is known (`MAILOX_SERVER_IPV6`
  or auto-detected), the DNS page also shows optional AAAA + IPv6 PTR
  rows with live checks; hidden when no IPv6. Mail works without them.

## 0.2.0 — wave 2 (user features + platform + engine contracts)

Not 1.0.0: audit rows remain open (see "Known limits"). This release
integrates the wave-2 user-features and platform work and wires the
wave-2 engine contracts (dovecrate, davbay, mxshield, mxwire).

### User features
- Sieve filters + vacation (structured CRUD, rendered to one script per
  mailbox, pushed into dovecrate's `sieve_scripts` table; ManageSieve
  client retained for external servers).
- Per-mailbox forwarding (destinations + keep-copy), domain aliases with
  routing expansion, temporary (expiring) aliases with purge.
- Mailbox edit + domain edit endpoints and UI; domain limits and quota
  caps enforced; alias edit with goto validation.
- Mail queue retry / hold / release / delete API + UI.

### Platform
- Complete backups (state incl. secrets side-maps, certs, mail, DAV,
  config trees), optional passphrase encryption, retention, create /
  list / download / restore API + UI, CLI restore parity.
- Update mechanism: version endpoint, update check, `deploy/update.sh`.
- Settings API + UI (allowlisted, validated; restart-required keys
  declared), API-key lifecycle (list/revoke/delete/expiry/last-used).
- Autoconfig/autodiscover completed (Thunderbird, Outlook JSON/XML,
  Apple mobileconfig with CalDAV/CardDAV, service-subdomain routing),
  MTA-STS + TLS-RPT evaluation and report ingestion.
- Real client IP behind Traefik (trusted-proxy XFF), fail2ban enforced
  on panel login, guard/ratelimit endpoints for engines.
- Real WebAuthn verification (attestation + assertion); old fake-scheme
  credentials must be re-registered. Packed x5c attestation is rejected.
- ARC sealing + SRS rewrite implemented and tested in mailox; engine
  call sites follow `docs/ENGINE-CONTRACT-ARC-SRS-GUARD.md`.

### Engine contracts (wave 2)
- dovecrate: Argon2id PHC hash copied verbatim (plaintext passwords are
  never synced; non-PHC values are rejected), `*_access` protocol
  toggles synced (`jmap_access` follows IMAP — mailox has no separate
  JMAP toggle), JMAP via service auth (`DOVECRATE_JMAP_SERVICE_SECRET`,
  Bearer + `X-Dovecrate-Account`) instead of mailbox passwords.
- davbay: own Postgres database (`DATABASE_URL`/`DAVBAY_DATABASE_URL`),
  provisioning via service-token-guarded `POST /admin/principals` with
  the Argon2 PHC copy. Existing installs that shared the mailox database
  must migrate `dav_*` tables to the new `davbay` database or DAV data
  starts empty.
- mxshield: real env names in compose (`MXSHIELD_BIND`,
  `MXSHIELD_MILTER_BIND`, `MXSHIELD_REDIS_URL`, ClamAV/quarantine/
  greylist settings); `MXSHIELD_API_TOKEN` sent as Bearer on scan/learn.
  ClamAV stays off unless `MXSHIELD_CLAMAV_ENABLED=true` and the
  `clamav` compose profile is running.
- mxwire: DKIM export + routing regeneration contract unchanged.
- `deploy/install.sh` generates the three engine service secrets into
  `.env` (mode 0600, never printed) and backfills them on upgrades.

### Migrations
- `0003_user_features.sql` (sieve/vacation/forwarding/domain aliases,
  alias expiry), `0004_platform.sql` (settings, API-key lifecycle).
  Both are additive.

### Known limits (honest)
- Engine-side call sites for guard/ratelimit/SRS/ARC still need adoption
  in the engine repos; mailox endpoints and contracts are done.
- Vacation window and queue hold are evaluated at render/push time, not
  continuously; queue hold relies on mxwire honouring `next_attempt_at`.
- Backup archives are assembled in memory; very large maildirs need
  RAM ≈ uncompressed size. No Postgres PITR (logical backup only).
- `backup_mx` / `relay_all_recipients` are stored/editable but not yet
  consumed by mxwire.
- Live end-to-end verification against the full engine stack is part of
  the release verification step, not claimed here.

## 0.1.0 — wave 1
- Initial control plane: domains/mailboxes/aliases, panel + webmail,
  provisioning sync to dovecrate/mxwire, DNS page, ACME, DKIM, guard,
  backups v1, Traefik edge proxy with automatic Let's Encrypt.
