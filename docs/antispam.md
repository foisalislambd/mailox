# Anti-spam

mxshield scores inbound mail in the SMTP path; mxwire enforces the verdict (accept, reject, quarantine, junk-folder filing).

## What is checked

- SPF, DKIM, DMARC (including `p=reject` enforcement) and ARC verification
- DNS blocklists (fail-open: a DNS error never blocks mail by itself)
- Greylisting for unknown senders
- Bayes classifier with persistent training data
- MIME/macro and attachment checks; GTUBE test pattern detection
- ClamAV antivirus, default-on in the shipped Compose (virus/EICAR hits hard-reject; set `MXSHIELD_CLAMAV_ENABLED=false` in `.env` only to opt out on very small hosts, ~1-1.5 GB RAM)

## Quarantine

Mail over the quarantine threshold is held instead of delivered. In the panel you can inspect score/reason, release it to the inbox, delete it, or train the classifier (learn spam / learn ham). Users marking mail as junk in webmail/IMAP also trains Bayes.

## Per-user / per-domain settings

Spam thresholds (add-header / quarantine / reject), greylist and Bayes opt-outs, and allow/block policies can be set per mailbox or per domain in the panel/API. Mailox pushes them to mxshield's `/v1/settings` API on every change (and re-pushes at startup and every 5 minutes), so they apply to the next scanned message without a restart. Removed overrides are deleted from mxshield too.

## Tuning

- Start with the shipped thresholds; watch the quarantine for a week before tightening.
- Allowlist/blocklist per domain or globally in the panel spam policy.
- If legitimate mail is quarantined, check its authentication first (SPF/DKIM alignment) — that is the most common cause, on both sides.
- Keep your own outbound clean: correct SPF/DKIM/DMARC/PTR, no open relay (submission always requires auth), rate limits on.

## Test it

Send the GTUBE string in a mail body from outside — it must be rejected/quarantined. Send the EICAR test file as an attachment — ClamAV must hard-reject it. Send from a Gmail/Outlook account and confirm normal delivery with passing authentication.
