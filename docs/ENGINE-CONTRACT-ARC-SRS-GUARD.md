# Engine contract: ARC, SRS, fail2ban, ratelimits

Mailox is the control plane; mxwire (SMTP), dovecrate (IMAP/POP3/Sieve/
JMAP), mxshield (spam/auth results) and davbay (DAV) are the data path.
This contract is how the engines enforce the platform policies mailox
owns. All calls use an admin API key (`X-API-Key`, bootstrap or issued)
against the internal mailox address (`http://mailox:8080`).

## Fail2ban (bans must block mail auth, not only the panel)

Before verifying credentials on SMTP AUTH, IMAP/POP3/Sieve LOGIN and DAV
auth, the engine MUST call:

```
POST /api/v1/guard/check        {"ip": "<client ip>", "service": "smtp"}
→ 200 {"allowed": false, "decision": "banned", "banned_until": "…"}
```

If `allowed` is false, reject authentication immediately (SMTP `454`,
IMAP `NO [UNAVAILABLE]`) without checking the password.

After a failed credential check the engine MUST call:

```
POST /api/v1/guard/report-failure
{"ip": "<client ip>", "service": "smtp", "reason": "AUTH PLAIN failed"}
→ 200 {"allowed": …, "decision": "allowed|banned", …}
```

Mailox counts failures in Valkey (sliding window) and bans at the
configured threshold; the same ban then blocks panel login, API auth and
every engine that follows this contract. Client IP is the real TCP peer
of the engine — engines must not trust forwarded headers from clients.

## Outbound ratelimits

Before accepting an authenticated submission for sending, mxwire MUST
call:

```
POST /api/v1/guard/ratelimit    {"object": "alice@example.com"}
→ 200 {"allowed": true, "current": 3, "limit": 100, "window_secs": 3600, "rule_found": true}
```

`allowed: false` → SMTP `452` (temporary). Objects fall back from mailbox
to domain rule. Objects without a rule are allowed (`rule_found: false`).

## SRS (forwarding)

When mxwire forwards mail from an external sender to an external
recipient (alias/forwarding-host), it MUST rewrite the envelope sender
with the SRS scheme implemented in `src/core/arc_srs.rs`
(`SRS0=<hash>=<ts>=<orig-domain>=<orig-local>@<mail hostname>`, HMAC-SHA256
with the deployment SRS secret) so SPF passes at the next hop. Inbound
bounces addressed to an SRS address MUST be validated with `srs_reverse`
(forged/expired > 21 days → reject) and delivered to the recovered
original sender. Engines either link the same algorithm or call mailox;
the address format above is the interoperability contract.

## ARC sealing (RFC 8617)

When mxshield/mxwire re-injects a message that passed authentication
(SPF/DKIM/DMARC) toward a forwarder/list, it MUST prepend an ARC set
produced by `arc_seal` in `src/core/arc_srs.rs` (AAR + AMS + AS,
relaxed/relaxed, Ed25519 or RSA key of the sealing domain, selector
published as `<selector>._domainkey.<domain>`). `cv` is `none` for the
first instance, otherwise the validation result of the existing chain
(`pass`/`fail`). Maximum 50 instances.

Provisioning (0.2.21): mailox renders mxwire `[srs]` on every routing
sync — `enabled = true`, `domain` = mail hostname (or
`MAILOX_SRS_DOMAIN`), `secret` from the stable persisted
`config/srs.secret` (generated once, mode 0600; an operator template
secret is adopted, `previous_secrets` carry over). No manual mxwire
config is needed; forwarded external mail is SRS-rewritten live.

Status: mailox implements and unit-tests SRS rewrite/reverse and ARC
sealing (including independent signature verification in tests) and
serves the guard/ratelimit endpoints. Engine-side call sites live in the
mxwire/dovecrate/mxshield/davbay repos and are **not** in this repo —
until those land, bans block panel/API login immediately and mail-auth
enforcement depends on the engines adopting this contract.
