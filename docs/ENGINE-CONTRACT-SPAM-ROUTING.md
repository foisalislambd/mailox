# Engine contract: per-user spam + routing settings

Mailox owns operator/user settings; **mxshield** (spam decisions) and
**mxwire** (routing) consume them. This document is the contract
between the three repos. It is versioned; breaking shape changes bump
`version`.

## Transport

Primary channel (0.2.21): mailox **pushes** per-user/domain spam
settings and allow/block policies to mxshield's token-guarded
`/v1/settings/users/{addr}` + `/v1/settings/domains/{domain}` API on
every change, at startup, and every 5 minutes; scopes removed in
mailox are deleted in mxshield. Thresholds are pushed fully resolved
(add-header/greylist/soft-reject/quarantine/reject, monotonic);
`global` policies merge into every scope. mxshield applies edits to
the next scan and persists them (`MXSHIELD_SETTINGS_PATH`).

The versioned contract document below remains for mxwire routing and
polling consumers. Two equivalent channels, same document:

1. **File**: mailox atomically writes
   `<engines.mxwire_config_dir>/spam-routing.json` (temp file +
   rename) whenever spam settings, spam policies, or routing maps
   change through the API. Engines should watch/re-read it (mtime or
   inotify) and keep the last good copy on parse errors.
2. **HTTP poll**: `GET /api/v1/engine-contract/spam-routing` with a
   super-admin (read-only is enough) API key returns the same JSON.

A missing file means "server defaults only" — engines must not fail
to start because it is absent. Unknown fields must be ignored.

## Document shape (version 1)

```json
{
  "version": 1,
  "generated_at": "2026-12-27T03:00:00Z",
  "defaults": {
    "reject_threshold": 15.0,
    "quarantine_threshold": 10.5,
    "add_header_threshold": 6.0,
    "greylist_enabled": true,
    "bayes_autolearn": true
  },
  "scopes": {
    "example.com": { "...": "resolved settings for the domain" },
    "alice@example.com": { "...": "resolved settings for the mailbox" }
  },
  "policies": [
    { "id": "…", "scope": "alice@example.com", "kind": "whitelist",
      "value": "sender@trusted.example", "active": true,
      "created_at": "…" }
  ],
  "routing": {
    "transports": [], "relayhosts": [], "fwdhosts": [],
    "tls_policies": [], "bcc_maps": [], "recipient_maps": [],
    "ratelimits": []
  }
}
```

### Spam settings resolution (mxshield)

`scopes` values are **fully resolved** by mailox: server defaults →
domain override → mailbox override. For a recipient, mxshield looks
up the mailbox scope first, then the domain scope, then `defaults`.
Threshold semantics (score is mxshield's spam score):

- `score >= reject_threshold` → reject at SMTP time.
- `score >= quarantine_threshold` → accept into quarantine.
- `score >= add_header_threshold` → add spam headers, deliver.
- `greylist_enabled` → greylist unknown senders for this recipient.
- `bayes_autolearn` → train Bayes on this recipient's
  quarantine release / junk moves.

`policies` are allow/block entries: `kind` is `whitelist` or
`blacklist`, `scope` is a mailbox, a domain, or `global`, `value` is
a sender address or domain. Whitelist wins over thresholds (never
over malware/AV verdicts); blacklist rejects regardless of score.

Operators edit settings via
`GET/PUT/DELETE /api/v1/spam-settings/{scope}` (scope = mailbox or
domain; domain admins are limited to their domains) and policies via
the existing `/api/v1/policies` endpoints. Every write re-exports
this document.

### Routing (mxwire)

`routing` carries the panel-managed maps verbatim (transports,
relayhosts, forwarding hosts, TLS policies, BCC maps, recipient maps,
outbound ratelimits) in their API shapes. mxwire remains responsible
for rendering them into its live routing; mailox also regenerates
`mxwire.toml` routing/DKIM sections as before. Secrets in relayhost/
transport rows are the operator's own credentials for those relays —
the contract file lives in the shared config directory and must be
treated as sensitive (mode 0600 on the host).

## Change process

- Additive fields: no version bump; consumers ignore unknowns.
- Renames/removals/semantics changes: bump `version`, update this
  document in the same PR, and keep mailox exporting the previous
  version until both engines accept the new one.
