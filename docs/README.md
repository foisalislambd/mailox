# Mailox Documentation

Mailox is a Rust mail suite: a control plane with an admin panel and webmail, plus focused engines for SMTP, IMAP/POP3, anti-spam, and calendar/contacts. The panel is served at your mail hostname, for example `https://mail.example.com`.

## Guides

| Guide | What it covers |
| --- | --- |
| [Installation](installation.md) | Server requirements, DNS first, `deploy/install.sh`, Docker Compose, first boot checks |
| [DNS and certificates](dns-and-certificates.md) | Every DNS record (A, MX, SPF, DKIM, DMARC, autoconfig, SRV, MTA-STS, TLS-RPT, PTR), Let's Encrypt |
| [First setup](first-setup.md) | First admin login, add a domain, DKIM, create mailboxes and aliases, send a test mail |
| [Mail clients](mail-clients.md) | IMAP/SMTP settings, Thunderbird, Apple Mail, Outlook, autoconfig/autodiscover |
| [Webmail, calendar, contacts](webmail-calendar-contacts.md) | Webmail, CalDAV/CardDAV, app passwords |
| [Administration](administration.md) | Domains, mailboxes, aliases, sieve, vacation, forwarding, quarantine, queue, logs |
| [Anti-spam](antispam.md) | mxshield scoring, Bayes learning, greylisting, ClamAV, quarantine |
| [Security](security.md) | Admin accounts, TOTP, WebAuthn, app passwords, fail2ban + nftables firewall bans, log viewer, TLS, secrets |
| [Identity](identity.md) | OAuth2/OIDC provider, external LDAP/AD + OIDC (Keycloak) login |
| [Engine contract: spam + routing](ENGINE-CONTRACT-SPAM-ROUTING.md) | Per-user spam settings and routing maps contract for mxshield/mxwire |
| [Backup and restore](backup-restore.md) | Verified backups, encryption, restore, retention |
| [Upgrading](upgrading.md) | Update script, version pinning, rollback |
| [Troubleshooting](troubleshooting.md) | Common errors and how to diagnose them |
| [API reference](api-reference.md) | Authentication and the main REST endpoints |
| [Architecture](architecture.md) | Engines, data flow, ports, storage |
| [Configuration reference](configuration-reference.md) | Environment variables and config files |
| [AI agent guide](ai-agent-guide.md) | Exact commands and API calls for AI agents installing/operating Mailox |
| [Feature comparison](feature-comparison.md) | Full mailox vs Mailcow + SOGo comparison (66 rows), where each is ahead |

## Quick path

1. Point `mail.example.com` (A record, DNS-only / grey cloud) at your server.
2. Clone the repo and run `deploy/install.sh` with your hostname and domain.
3. Start the stack with Docker Compose.
4. Log in at `https://mail.example.com`, add your domain, publish the DNS records shown on the panel's DNS page.
5. Create a mailbox and send a test mail.

Details: [Installation](installation.md) → [First setup](first-setup.md).
