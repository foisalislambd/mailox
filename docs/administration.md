# Administration

Everything below is in the admin panel and the REST API (see [API reference](api-reference.md)). Changes provision to the engines automatically.

## Domains

Add/remove hosted domains, per-domain limits (max mailboxes/aliases, quotas), active flag, backup-MX and relay options, and the DNS page with required records + live check. Deleting a domain is super-admin only.

## Mailboxes

Create/edit/delete mailboxes: display name, password, quota, active flag, per-protocol access (IMAP/POP3/SMTP/Sieve/DAV), force password change. Password changes and deletions sync to the mail store and SMTP routing immediately.

## Aliases

- **Alias:** one address → one or more target mailboxes (internal or external).
- **Catch-all:** `@example.com` → a mailbox, for any local part not otherwise defined.
- **Domain alias:** `example.net` mailboxes mirror `example.com`.
- **Temporary aliases:** short-lived addresses that expire automatically — handy for sign-ups.
- **Forwarding:** mailbox-level forward with optional keep-copy.

## Filters, vacation, sieve

Per-mailbox sieve scripts (panel editor + ManageSieve on port 4190), vacation auto-reply with date range, and spam-folder filing. Test a filter by sending a matching mail and checking where it lands.

## Queue

Panel → Queue shows the outbound queue: sender, recipient, age, last error. Actions: hold, release, retry, delete. A growing queue usually means DNS, port 25, or a receiving-side block — check the last error first.

## Quarantine

Spam/virus-quarantined mail is listed with score and reason; release (deliver), delete, or learn as spam/ham from the panel. See [Anti-spam](antispam.md).

## Routing and policies

Transport maps, recipient maps, BCC maps, relay hosts, TLS policies, MTA-STS policies, rate limits, and spam policies are managed in the panel/API and rendered into engine configuration.

## Logs and health

Panel overview shows service health, real counts, and recent audit activity. Container logs: `docker compose --env-file /opt/mailox/.env logs -f mailox mxwire dovecrate mxshield`. Metrics: `GET /metrics` (Prometheus), health: `GET /healthz`.

## Admin accounts and roles

Super-admins manage everything; domain admins are scoped to their domains (mailboxes, aliases, quarantine, bans, queue). See [Security](security.md).


## Login as user (super-admin)

From **Mailboxes** (list, drawer, or command palette) a super-admin can
open any mailbox's webmail in one click. A banner shows
"Viewing as user@… (admin: …)" with **Back to admin**. Start/stop and
blocked attempts are written to the audit log, sessions are capped at
4 hours, and password, 2FA and app-password changes are blocked while
impersonating.

## Setup wizard

**Set up mail** walks through Domain -> DNS check -> Mailbox -> Test
mail with progress and copy buttons. The overview also shows setup
progress, quick actions and a DNS status summary with fix links.

## Keyboard shortcuts

Press `?` anywhere in the panel for the shortcut list, and
Ctrl/Cmd+K for the command palette (create mailbox/domain, setup
wizard, login as user, jump to pages).
