# Mailox Web UI Audit vs Mailcow Panel + SOGo Webmail

Date: 2026-12-25. Scope: read-only audit of `web/src` (React SPA) in local clone
`~/workspace/mailox-work`, cross-checked against backend routes in `src/api/mod.rs`
only to verify whether endpoints the UI calls exist. No VPS touched, nothing run
against a live server. Line numbers are from the working tree at audit time
(HEAD `f8bc217`, plus uncommitted parallel work noted where relevant).

## Rating scale

- **Works** — does the real thing end-to-end (for purely local UI: genuinely works).
- **Partial** — wired to a real API endpoint / real behaviour, but incomplete,
  or subject to the global fake-success defect (§2) so success is never proven to the user.
- **Stub** — UI exists and looks complete, but runs on seed/demo data or local
  state only; nothing reaches the server, or the displayed values are invented.
- **Missing** — no UI at all (Mailcow/SOGo has it).

## Counts (49 features audited)

| Rating | Count |
|---|---|
| Works | 1 |
| Partial | 15 |
| Stub | 21 |
| Missing | 12 |

The single "Works" is local-only UI (command palette + dark theme). **No
server-backed feature fully Works**, because every mutation swallows API errors
and reports success anyway (§2.2), and every list silently falls back to demo
data (§2.1). The panel is best described as a polished interactive mockup with
real API calls sprinkled in, not a working Mailcow replacement yet.

---

## 1. Auth flow — API key only; email/password login is fake

- `LoginScreen.tsx:12-21` — email, password and TOTP fields are collected and
  **never sent anywhere**. `handleSubmit` only stores the optional API key
  (if typed) and calls `onSuccess`. Any email/password/TOTP combination "logs in".
  Fields are pre-filled with a hardcoded identity and a dummy password
  (`LoginScreen.tsx:12-13`), and the success toast is hardcoded
  "Signed in as foisal@foisal.org" (`App.tsx:101`).
- There is **no email/password login endpoint** in the backend router
  (`src/api/mod.rs`): auth is `X-API-Key` / `Authorization: Bearer` only
  (`src/api/auth.rs:14`). The UI's only real credential is the admin API key,
  pasted in LoginScreen ("Use API Key", `LoginScreen.tsx:79-92,119-127`) or in
  the AppRail account popover (`AppRail.tsx:142-175`), stored in
  `localStorage["mailox_api_key"]` (`lib/api.ts:29-52`) and sent as
  `X-API-Key` on every request (`lib/api.ts:76-79`). localStorage storage means
  any XSS exfiltrates a full admin key; there is no session cookie flow in the UI.
- **No route guard**: `/`, `/admin/*`, `/webmail`, `/calendar`, `/contacts` render
  immediately with no key and no login (`App.tsx:96-110` only special-cases
  `/login`). Sign-out just navigates to `/login` and **does not clear the API
  key** (`App.tsx:177`, `AppRail.tsx:177-189`).
- 2FA: login TOTP field is ignored. Enrolment exists in Access view but is
  hardcoded to user `bootstrap-admin` and falls back to a well-known demo secret
  on error (`AccessView.tsx:9-19` — the fallback value is the canonical
  RFC-example base32 secret; not reproduced here). No verify step, no QR/otpauth
  display despite the API returning `otpauth_uri` + recovery codes
  (`lib/api.ts:266-271`), no WebAuthn UI despite backend routes
  (`src/api/mod.rs` webauthn register/auth).
- Identity is hardcoded throughout: AppRail account popover, webmail sender
  list, calendar attendee, compose `fromName` all assume one specific person/
  domain (125 `foisal` mentions across `web/src`, 84 in `seedData.ts` alone).
  A different operator/domain (e.g. the actual deployment domain) sees wrong
  identity, wrong mail host, wrong client-settings everywhere.
- Backend SPA routing gap: `src/api/mod.rs:202-208` serves the SPA only at
  `/`, `/admin`, `/admin/{*rest}`, `/webmail`, `/webmail/{*rest}`. Direct
  navigation/refresh on `/login`, `/calendar`, `/contacts` (all real UI routes,
  `App.tsx:96,127,132`) has no backend route. If `web/dist` is absent the server
  falls back to a completely different embedded HTML admin/webmail
  (`src/api/routes/ui.rs:119-130,180-364`), so "the panel" silently becomes a
  different, much smaller UI.

## 2. Seed-data / fake-UI mechanics (critical)

### 2.1 Silent seed fallback — demo data indistinguishable from real

- Every collection is initialised from `lib/seedData.ts` (1,081 lines, 25 seed
  exports: 3 domains, 5 mailboxes, 3 aliases, 8 webmail messages, 8 calendar
  events, 6 contacts, fake DNS checks, fake mail-flow chart, fake activity
  stream, fake logs, …) in `lib/useMailoxData.ts:63-88`.
- `refreshLive()` (`useMailoxData.ts:100-156`) replaces a collection **only if
  the API returns a non-empty array** (`pick()`, lines 127-133: `r.value.length > 0`).
  Consequences:
  - Fresh install / empty database → panel shows the demo domains, mailboxes,
    quarantine, queue, bans, admins etc. as if real. There is no "demo" banner.
  - Deleting the last real item → seed items reappear on next refresh.
  - Mixed state: real domains + seed mailboxes/aliases (any empty list keeps seed).
  - Wrong/missing API key → all lists 401 → full seed UI, no error shown.
- `liveConnected` is set from the **unauthenticated** health endpoint
  (`useMailoxData.ts:102-106`; `src/api/routes/health.rs:19` has no auth
  extractor), so with no/invalid API key the footer still says "API Live"
  (`AdminLayout.tsx:206`) while every list is seed. When not connected the
  footer says **"Cluster Healthy"** with a green dot (`AdminLayout.tsx:205-211`)
  — false reassurance in both directions.
- If the health call itself throws, the whole `try` aborts and **no list calls
  are attempted at all** (`useMailoxData.ts:100-108,153-155`).
- Never refreshed from any API (always seed, forever): `dnsChecks`, `dkimKeys`,
  `unifiedLogs`, webmail `messages`, calendar `events`, `contacts`
  (`useMailoxData.ts:66,69,84,86-88` — no corresponding fetch in `refreshLive`).
- No polling, no refresh after mutations: `refreshLive` runs on mount and on
  API-key save only (`useMailoxData.ts:158-160`, `App.tsx:178-181`). Local
  optimistic state is the only update; other operators' changes never appear.

### 2.2 Fake success on every mutation

19 call sites across 10 files use the pattern
`try { await mailoxApi.… } catch { /* preview fallback */ }` followed by
unconditional local-state update + success toast (e.g. `DomainsView.tsx:108-167`,
`MailboxesView.tsx:66-123`, `QuarantineView.tsx:11-38`, `QueueView.tsx:17-43`,
`AliasesView.tsx:17-49`, `AntiSpamView.tsx:20-52`, `RoutingView.tsx:16-28`,
`TlsView.tsx:7-13`, `AccessView.tsx:11-19`, `WebmailWorkspace.tsx:196-204`).
Server rejection, 401, validation error, network down — user is told it worked.
Created objects are fabricated client-side (ids like `al-${Date.now()}`,
quota/active flags invented) and the server's response body is discarded
everywhere, so server-assigned values never reach the UI.

### 2.3 Buttons/forms that do nothing (or only toast)

- Anti-spam "Save" thresholds: toast only, no API (`AntiSpamView.tsx:68`);
  sliders are local state, never loaded from server either.
- Queue "Retry now": toast only (`QueueView.tsx:134`). Hold/release: local
  state only, no endpoint exists in `lib/api.ts` (`QueueView.tsx:26-33`).
- System "Run Backup Now": toast only (`SystemView.tsx:18`); no backup API in UI.
- Webmail attachment click: toast "Downloaded …", no download
  (`WebmailWorkspace.tsx:721`).
- Domains "Re-check DNS": 500 ms timer + success toast, no lookup
  (`DomainsView.tsx:98-106`).
- Routing transport delete: local filter only, `deleteTransport` API never
  called (`RoutingView.tsx:86`); relay/BCC/recipient/ratelimit tabs are
  read-only tables with no create/edit/delete UI at all
  (`RoutingView.tsx:100-201`), and forwarding hosts (`fwdhosts`) are fetched
  into the store but **never displayed anywhere**.
- Mailbox quota slider: local only (`MailboxesView.tsx:126-134`).
- Access view: admins, OAuth clients, app passwords are read-only lists;
  `upsertDomainAdmin`/`deleteDomainAdmin`/`createOAuth2Client`/
  `deleteOAuth2Client`/`deleteAppPassword` exist in `lib/api.ts:239-283` but
  are never called. Same for `getMetrics`, `listDkimKeys`, `generateDkimKey`,
  all routing create/delete except transport-create, `webmailDavSummary` —
  ~20 of the 56 `mailoxApi` methods are dead code from the UI's perspective.
- Domain create wizard: description state exists but no input renders it
  (always `""`), DKIM algorithm choice is collected and never sent (no
  `generateDkimKey` call), quotas/backup-MX/relay flags hardcoded
  (`DomainsView.tsx:30-35,129-167,466-571`).

### 2.4 Invented values presented as live

- Overview mail-flow chart, totals, delivery rate and activity stream are
  always `SEED_MAIL_FLOW_24H` / `SEED_ACTIVITY_STREAM`, even when live
  (`OverviewView.tsx:11,30-61,233,323`). Engine latencies hardcoded
  (`OverviewView.tsx:19-25`); an engine missing from health is shown healthy
  (`OverviewView.tsx:69`: `!svc || svc.status === "healthy"`).
- TLS view: certificate list, issuers, expiry dates, "DANE TLSA matched",
  dual-cert claim — all hardcoded literals (`TlsView.tsx:22-58`).
- Anti-spam corpus stats (rule count, Bayes token counts, "ClamAV up to date")
  hardcoded (`AntiSpamView.tsx:104-128`).
- System view service rows always render a green check icon regardless of
  status (`SystemView.tsx:27-44`); client-config hosts hardcoded to the demo
  domain (`SystemView.tsx:56-61`). Same in mailbox drawer client settings
  (`MailboxesView.tsx:374-395`), calendar CalDAV URL
  (`CalendarWorkspace.tsx:277-290`), webmail storage quota "3.4 / 10 GB"
  (`WebmailWorkspace.tsx:339-346`), sent-message date/auth results fabricated
  (`WebmailWorkspace.tsx:180-193`).
- Logs view merges seed `unifiedLogs` with (possibly real) audit logs, so fake
  SMTP/IMAP/MxShield/DAV lines appear even on a live system, unsorted
  (`LogsView.tsx:12-27`). No tailing, download, or per-service log source
  (Mailcow: postfix/dovecot/rspamd/netfilter logs with live tail).

## 3. Feature-by-feature vs Mailcow + SOGo

### Admin (Mailcow panel equivalent)

| # | Feature | Rating | Evidence / gap |
|---|---|---|---|
| 1 | Overview: service health | Partial | Real `GET /api/v1/health` replaces seed services if non-empty (`useMailoxData.ts:102-106`); latency invented, missing engine = healthy (`OverviewView.tsx:19-25,69`) |
| 2 | Overview: mail-flow stats + activity | Stub | Always seed chart/stream (`OverviewView.tsx:11,30-61,323`); Mailcow shows real rspamd/postfix stats |
| 3 | Domains: list/search/create/delete | Partial | Real endpoints (`lib/api.ts:140-145`, `DomainsView.tsx:111-167`) but fake-success + seed fallback; delete has no confirmation |
| 4 | Domains: edit (limits, quotas, backup MX, relay-all, active) | Missing | No edit UI; create sends only name/description/max-mailboxes; "Active" badge hardcoded (`DomainsView.tsx:282-285`) |
| 5 | **DNS records page (Mailcow-style)** | **Missing** | No route/nav/view; see §4 for insertion plan. Backend endpoint appeared during audit (uncommitted, §4.1) but UI does not call it |
| 6 | Embedded DNS checklist in Domains | Stub | Seed `SEED_DNS_CHECKS` or fabricated fallback with hardcoded mail host + fake DKIM key (`DomainsView.tsx:47-85,154-166`); re-check is a timer (`:98-106`); copy buttons do work |
| 7 | DKIM: list/generate/rotate | Partial | Rotate calls real API but discards result, fixed selector/algorithm, fake success (`DomainsView.tsx:108-116`); list/generate never called; seed DKIM keys in store never displayed |
| 8 | Mailboxes: list/search/filter/create/delete | Partial | Real endpoints (`MailboxesView.tsx:66-93`); fake-success; no confirmation on delete |
| 9 | Mailbox edit: quota/password/active/protocols/force-pw | Stub | Quota slider local-only (`MailboxesView.tsx:126-134,305-320`); no password reset, suspend, protocol toggles (Mailcow has all); "2FA" badge actually keyed on `!force_pw_update` (`:249`) |
| 10 | App passwords: create/list/revoke | Partial | Create calls API but invents a random secret on failure and shows it as real (`MailboxesView.tsx:96-123`); list read-only in Access; no revoke UI |
| 11 | Aliases incl. catch-all/group | Partial | Create/delete real endpoints (`AliasesView.tsx:17-49`); no edit, no active toggle; fake-success |
| 12 | Anti-spam: score thresholds / spam policy | Stub | Sliders + toast-only Save (`AntiSpamView.tsx:8-11,68`); backend `/policies` not in `lib/api.ts`; Mailcow rspamd settings/policy + maps absent |
| 13 | Fail2ban / IP bans | Partial | Create/delete real endpoints (`AntiSpamView.tsx:20-52`); fixed 24 h duration, no whitelist/netfilter config |
| 14 | Quarantine: list/inspect/release/delete/digest | Partial | Real endpoints (`QuarantineView.tsx:11-38`); inspector shows score/symbols but no message body/headers (`raw_message` never rendered); no search/bulk; fake-success toasts claim LMTP reinjection/Bayes learning |
| 15 | Queue: list/flush/delete/hold/retry | Partial | Flush/delete real (`QueueView.tsx:17-43`) but flush doesn't clear/refresh list and reports seed length; hold/retry local/toast only |
| 16 | Routing: transport maps | Partial | Create real (`RoutingView.tsx:16-28`); delete local-only (`:86`); no edit/active toggle/auth fields |
| 17 | Routing: relay hosts, fwd hosts, BCC, recipient maps, rate limits | Stub | Read-only tables (`RoutingView.tsx:100-201`); fwd hosts not even shown; full CRUD exists in `lib/api.ts:196-236` + backend, unused |
| 18 | TLS: certificates/ACME status | Stub | Hardcoded certs/expiry (`TlsView.tsx:43-58`); reload button real endpoint but fake-success (`:7-13`) |
| 19 | TLS policies (DANE etc.) | Stub | Read-only list (`TlsView.tsx:63-92`); create/delete in API, unused |
| 20 | Logs | Partial | Audit logs real-if-non-empty, merged with permanent seed unified logs (`LogsView.tsx:12-27`); filter/search work locally; no live tail/download |
| 21 | Access: domain admins / RBAC | Stub | Read-only list (`AccessView.tsx:24-74`); create/edit/delete API unused; Mailcow domain-admin management absent |
| 22 | OAuth2/OIDC clients | Stub | Read-only list (`AccessView.tsx:76-94`); create/delete API unused |
| 23 | System: services, backup, client setup | Stub | Seed-or-health services, green icon always, backup toast-only, hardcoded hosts (`SystemView.tsx:12-71`); no version/update/disk/backup restore (Mailcow system info + backup) |
| 24 | API key management | Missing | Only paste-a-key fields; backend `POST /api-keys` has no UI (no create/list/revoke, no read-only scoping UI) |

### Webmail (SOGo equivalent)

| # | Feature | Rating | Evidence / gap |
|---|---|---|---|
| 25 | Folders, labels, star, read/unread, archive/trash | Stub | Polished 3-pane UI, all local state over 8 seed messages (`WebmailWorkspace.tsx:57-165,254-330`); no JMAP fetch of mailbox/email ever — real mail never appears |
| 26 | Search + filters | Stub | Client-side substring over seed (`WebmailWorkspace.tsx:105-124`); no server search, no advanced/from/date/has-attachment query (SOGo has) |
| 27 | Compose + send | Partial | Attempts `EmailSubmission/set` via `/api/v1/webmail/jmap` (`WebmailWorkspace.tsx:196-204`) but payload is non-standard (raw `{from,to,subject,body}`, no Email/set, no identity/mailbox ids), response ignored, fake success; backend proxy returns a canned `Mailbox/get` and ignores submission when not in live mode / on upstream failure (`src/api/routes/ui.rs:364-404`) — send can silently do nothing while UI says "Sent" |
| 28 | Reply / reply-all | Partial | Same send path; reply-all = from+cc only (drops other To recipients, may include self), no threading headers/In-Reply-To, no quoted original (`WebmailWorkspace.tsx:208-226`) |
| 29 | Forward | Stub | Sends to the original sender, body is only the typed text — original content/attachments not included (`WebmailWorkspace.tsx:213-222`) |
| 30 | Drafts: save/autosave/edit/resume | Missing | Drafts folder shows 1 seed message; compose Discard/close loses text; no draft save anywhere |
| 31 | Attachments: upload on compose | Missing | No file input in compose (`WebmailWorkspace.tsx:780-897`) |
| 32 | Attachments: download | Stub | Toast only (`WebmailWorkspace.tsx:721`) |
| 33 | Cc/Bcc | Partial | Cc passed through; **Bcc collected then dropped** — never sent (`WebmailWorkspace.tsx:228-245` vs `:834-852`) |
| 34 | Identities / send-as aliases | Stub | Hardcoded 4-address sender list (`WebmailWorkspace.tsx:43-48,802-812`), unrelated to logged-in user/aliases |
| 35 | Rich text/HTML compose, signatures | Missing | Plain textarea only; no signature settings (SOGo identities/signatures) |
| 36 | Sieve filters, vacation/auto-reply, forwarding | Missing | No UI (grep: no sieve/vacation/filter UI in `web/src`); SOGo + Mailcow user panel both have |
| 37 | Quota + SPF/DKIM/DMARC badges | Stub | Quota hardcoded (`WebmailWorkspace.tsx:339-346`); auth badges from seed fields (`:583-660`) |
| 38 | Webmail settings/preferences | Missing | No settings screen anywhere in the SPA |

### Calendar / contacts (SOGo equivalent)

| # | Feature | Rating | Evidence / gap |
|---|---|---|---|
| 39 | Calendar month/week/day, create, delete, calendar toggles | Stub | Full local UI over 8 seed events; zero CalDAV calls (`CalendarWorkspace.tsx:47-163`); "today" frozen at 2026-12-18 (`:40,49-51`) so it opens on Dec 2026 forever; create/delete toasts claim CalDAV sync |
| 40 | Event edit, recurrence, attendees/invites, reminders, sharing, import/export | Missing | Create form has title/date/time/location/calendar/notes only (`CalendarWorkspace.tsx:608-724`); recurrence/attendees only displayed from seed |
| 41 | Contacts list/search/groups/add/delete/send-mail | Stub | Local UI over 6 seed contacts, zero CardDAV calls (`ContactsWorkspace.tsx:14-62`); send-mail correctly opens compose with address (`App.tsx:134-140`) |
| 42 | Contact edit, custom groups/lists, vCard import/export | Missing | Add/delete only; groups fixed enum (`types/api.ts:286`) |
| 43 | DAV account/sync settings | Stub | Copy-URL buttons with hardcoded demo host (`CalendarWorkspace.tsx:277-290`, `SystemView.tsx:56-61`); `webmailDavSummary` API never called |

### Auth / shell

| # | Feature | Rating | Evidence / gap |
|---|---|---|---|
| 44 | Login email/password | Stub | Fields never verified/sent (`LoginScreen.tsx:17-21`); no backend endpoint |
| 45 | 2FA at login | Stub | TOTP field ignored (`LoginScreen.tsx:66-78`) |
| 46 | TOTP enrolment | Partial | Real endpoint but hardcoded user, demo-secret fallback, no verify/QR/recovery-code UI (`AccessView.tsx:9-19`) |
| 47 | Session, logout, route guard | Missing | All routes open; sign-out keeps API key (`App.tsx:96-110,177`) |
| 48 | Command palette (Ctrl+K) + dark theme | Works | Genuinely functional local UI (`CommandPalette.tsx`, `App.tsx:52-93`); palette counts inherit seed-data caveat |
| 49 | Live refresh / notifications of new mail, queue, quarantine | Missing | Single fetch on mount; no polling/push (`useMailoxData.ts:158-160`) |

## 4. DNS records page — exact insertion points

### 4.1 Backend already landing (parallel work, uncommitted at audit time)

During this audit an uncommitted backend endpoint appeared in the working tree
(`src/api/routes/dns.rs`, routes in `src/api/mod.rs:53-57`):
`GET /api/v1/domains/{domain}/dns` and alias `GET /api/v1/dns/{domain}`
(admin-authenticated). Response (`dns.rs:22-52`):

```json
{ "domain": "...", "hostname": "...", "public_ip": "...|absent",
  "records": [ { "record_type": "A|MX|TXT|CNAME|SRV", "name": "fqdn",
                 "value": "...", "priority": 10, "required": true,
                 "purpose": "...", "status": "ok|missing|mismatch|unknown",
                 "found": ["..."] } ],
  "ptr_note": "..." }
```

Record set: A (mail host), MX, SPF, DKIM per active key (or placeholder if
none), DMARC, autoconfig/autodiscover CNAMEs, SRV `_imaps/_pop3s/_submission/
_sieve`, mta-sts CNAME + `_mta-sts` TXT, `_smtp._tls` TLS-RPT — with live DNS
verification. The UI worker should consume this; do not recompute records
client-side and do not reuse seed checks.

### 4.2 Frontend changes, file by file

1. **`web/src/types/api.ts`** — existing `DnsRecordCheck` (lines ~297-305) is
   inadequate: type union lacks `A`, status is `verified|missing|warning`
   (backend: `ok|missing|mismatch|unknown`), no `required`/`purpose`/`found`.
   Add `DnsRecord` + `DnsRecordsResponse` mirroring §4.1. Keep or delete
   `DnsRecordCheck` depending on step 6.
2. **`web/src/lib/api.ts`** — add after the DKIM block (~line 173):
   `getDomainDns: (domain: string) => apiRequest<DnsRecordsResponse>(\`/api/v1/domains/${encodeURIComponent(domain)}/dns\`)`.
3. **New `web/src/components/admin/DnsView.tsx`** — Mailcow-style page:
   domain selector (from `store.domains`), table Type | Name | Value |
   Priority | Required/Optional | Status, copy buttons for name and value
   separately, `found` values shown on mismatch, `hostname`/`public_ip`
   header, `ptr_note` footer, Re-check button = refetch. Must have real
   loading / error / empty states and surface API errors (do not copy the
   `catch { /* preview fallback */ }` pattern). Accept an initial domain from
   the URL (see 5) so `/admin/dns/<domain>` deep-links.
4. **`web/src/components/admin/AdminLayout.tsx`** —
   - `AdminSection` union (lines 23-35): add `| "dns"`.
   - `SECTION_META` (lines 45-58): add `dns: { group: "Directory", title: "DNS Records" }`.
   - `navGroups` Directory items (lines 95-102): insert after the `domains`
     item (line 98): `{ id: "dns", label: "DNS Records", icon: Network }`
     (import `Network` or similar from `lucide-react` at lines 2-19; `Globe`
     is already used for Domains). Do not add a badge from `store.dnsChecks`
     (seed); badge only if fed by real fetch results.
   - `AppRail.tsx`: **no change needed** — the single Admin rail button covers
     all admin sections.
5. **`web/src/App.tsx`** —
   - Import `DnsView` next to `DomainsView` import (line 9).
   - `parseAdminSection` valid list (lines 36-49): add `"dns"`. It already
     takes only the first path segment, so `/admin/dns/<domain>` parses as
     section `dns`; `DnsView` can read the second segment from
     `window.location.pathname` (or App can pass it) for the preselected domain.
   - Render switch (~line 143): add
     `{section === "dns" && <DnsView store={store} onNavigate={navigate} />}`
     after the domains line. Also pass `onNavigate={navigate}` to
     `DomainsView` (currently store-only) for step 6.
   - Backend already serves `/admin/{*rest}` (`src/api/mod.rs:204`), so the
     deep link works once `web/dist` is built; no backend route change needed.
6. **`web/src/components/admin/DomainsView.tsx`** — remove/replace the fake
   embedded checklist so there is one source of truth:
   - Delete fabricated fallback records (lines 47-85, hardcoded mail host +
     invented DKIM key) and fabricated checks on domain create (lines 154-166);
     after create, navigate to `/admin/dns/<new-domain>` instead.
   - Delete fake re-check timer (lines 98-106) or wire it to `getDomainDns`.
   - Replace the DNS card (lines 346-445) with a compact summary + "Open DNS
     Records" button → `onNavigate(\`/admin/dns/${selectedDomain.domain}\`)`,
     or render the shared table component from `DnsView` with live data.
   - DKIM rotate (lines 108-116) should refresh DNS data afterwards and show
     the returned `active_key.dns_txt_record`; currently discarded.
   - Left-pane `x/6 DNS` score (lines 87-91, 212-241) must come from real
     fetch results or be removed — today it is seed.
7. **`web/src/lib/useMailoxData.ts`** — stop seeding DNS: remove
   `SEED_DNS_CHECKS` initialisation (line 66) or repurpose `dnsChecks` as a
   cache populated only from `getDomainDns`. `OverviewView.tsx:40-46,100-112`
   "N DNS records pending" card must then use real data or link to
   `/admin/dns` without a fabricated count.
8. **`web/src/components/CommandPalette.tsx`** — add palette item after
   `admin-domains` (line 71): `{ id: "admin-dns", group: "Admin Console",
   label: "Directory · DNS Records", hint: "/admin/dns", icon: Network,
   action: () => onNavigate("/admin/dns") }`; optionally point per-domain
   items (lines 85-92) at `/admin/dns/<domain>`.
9. **`web/src/lib/seedData.ts`** — delete `SEED_DNS_CHECKS` (lines 180-335)
   once nothing imports it, so fake verified/missing statuses cannot return.

## 5. Top gaps (priority order)

1. **Seed fallback + fake success (§2)** — the panel lies in both directions:
   demo data as real, failures as success. Fix `pick()` to accept empty
   arrays, show empty/error states, remove all 19 swallow-and-toast sites,
   surface `apiRequest` errors. Until then no other feature can be trusted.
2. **No real auth** — fake email/password login, no guard, API key in
   localStorage, sign-out keeps key, hardcoded identity/host. Needs a real
   session/login (or honest API-key-only gate) before exposing the panel.
3. **Webmail/calendar/contacts never fetch real data** — SOGo-equivalent
   surfaces are seed-only; send path is non-standard JMAP + canned backend
   response. This is the largest functional gap vs SOGo.
4. **DNS records page missing in UI** (§4) — backend endpoint now exists;
   embedded checklist is fabricated and must not be trusted for publishing
   records (wrong host, invented DKIM key).
5. **Read-only routing/access/TLS-policy tabs** — backend + `lib/api.ts`
   CRUD already exist; UI wiring is the only missing piece (relay, fwd,
   BCC, recipient, ratelimit, TLS policy, domain admins, OAuth clients,
   app-password revoke, DKIM list/generate).
6. **Hardcoded operator identity/domain/host** everywhere — breaks any
   deployment that isn't the demo one; derive from health/config/API.
7. **Missing user self-service** (Mailcow user panel / SOGo settings):
   password change, sieve filters, vacation, identities/signatures,
   app-password management for own account, 2FA enrol/verify.
8. **SPA deep-link routes** `/login`, `/calendar`, `/contacts` not served by
   backend; embedded fallback UI diverges from React UI when dist missing.
