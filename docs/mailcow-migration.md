# Mailcow Feature Parity & Migration Guide

## Feature Parity Matrix

| Feature | Mailcow | Mailox | Status |
|---|---|---|---|
| Multi-domain hosting & quotas | `domain` table | `domains` table + `/api/v1/domains` | Implemented |
| Alias domains | `alias_domain` | `domain_aliases` table | Schema ready |
| Mailboxes & per-protocol flags | `mailbox` | `mailboxes` + Argon2id + `/api/v1/mailboxes` | Implemented |
| Aliases & catch-all forwarding | `alias` | `aliases` + `/api/v1/aliases` | Implemented |
| App-specific passwords | `app_passwd` | `app_passwords` table | Schema ready |
| DKIM key generation & DNS TXT | `dkim` | Ed25519 DKIM generator + `dkim_keys` + API/CLI | Implemented |
| Outbound relayhosts & TLS policies | `relayhosts`, `tls_policy_override` | `relayhosts`, `tls_policies` tables | Schema ready |
| Spam quarantine review & release | `quarantine` | `quarantine` table + `/api/v1/quarantine` | Implemented |
| Brute-force IP bans & whitelist | `netfilter-mailcow` | `mailox-guard` (Valkey) + `/api/v1/bans` | Implemented |
| Outlook / Thunderbird / Apple autoconfig | `nginx` + PHP scripts | `mailox-autodiscover` | Implemented |
| Automatic ACME Let's Encrypt TLS | `acme-mailcow` | `mailox-tls` (HTTP-01 + `rustls`) | Foundational |
| Health watchdog & cron maintenance | `watchdog` + `ofelia` | `mailox-scheduler` + Prometheus `/metrics` | Implemented |
| SMTP / IMAP / Anti-Spam / DAV engines | Postfix, Dovecot, Rspamd, SOGo | `mxwire`, `dovecrate`, `mxshield`, `davbay` | Parallel repos |

## Migrating from Mailcow

1. **Export Mailcow domains, mailboxes, and aliases** from MariaDB (`domain`, `mailbox`, `alias`).
2. **Import into Mailox** using the REST API (`/api/v1/domains`, `/api/v1/mailboxes`, `/api/v1/aliases`) or the `mailox` CLI.
3. **Rotate or generate DKIM keys** with `mailox dkim generate <domain> --selector mailox --save` and publish the printed `TXT` record at `mailox._domainkey.<domain>`.
4. **Sync maildir data** using `imapsync` once `dovecrate` is connected.
5. **Switch DNS MX, SPF, DKIM, DMARC, and Autodiscover records** to your Mailox host.
