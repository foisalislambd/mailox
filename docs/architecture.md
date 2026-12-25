# Architecture

Mailox is five focused Rust engines plus infrastructure, orchestrated by Docker Compose. The panel hostname is the single public entry point, like Mailcow.

```text
                         ┌─────────────┐
   Browser / API ───────▶│   Traefik   │ 80/443, Let's Encrypt, HTTP→HTTPS
                         └──────┬──────┘
                                ▼
                         ┌─────────────┐      ┌────────────┐
                         │   mailox    │◀────▶│ PostgreSQL │
                         │ panel + API │      │  + Valkey  │
                         └──────┬──────┘      └────────────┘
        provisioning / config   │
   ┌────────────┬───────────────┼───────────────┬────────────┐
   ▼            ▼               ▼               ▼            ▼
┌────────┐ ┌──────────┐  ┌──────────┐   ┌──────────┐  ┌────────┐
│ mxwire │ │dovecrate │  │ mxshield │   │  davbay  │  │ ClamAV │
│  SMTP  │ │IMAP/POP3 │  │ anti-spam│   │Cal/CardDAV│ │(option)│
└────────┘ └──────────┘  └──────────┘   └──────────┘  └────────┘
```

## Components

| Component | Role | Ports |
| --- | --- | --- |
| **mailox** | Control plane: admin panel, webmail UI, REST API, provisioning, DKIM, DNS checks, backup CLI | 8080 (behind proxy), 8443 |
| **proxy (Traefik)** | Edge proxy: Host routing for the panel hostname, Let's Encrypt HTTP-01, HTTP→HTTPS redirect, self-signed fallback | 80, 443 |
| **mxwire** | SMTP/MTA: inbound, submission (auth), outbound queue, DKIM signing, sender enforcement | 25, 465, 587 |
| **dovecrate** | Mail store: IMAP4rev2, POP3, LMTP delivery, ManageSieve, JMAP, full-text search | 143, 993, 995, 4190 |
| **mxshield** | Anti-spam: SPF/DKIM/DMARC/ARC, DNSBL, greylisting, Bayes, quarantine | internal |
| **davbay** | CalDAV/CardDAV/WebDAV for calendars, contacts, tasks | internal (via panel hostname) |
| **PostgreSQL** | Control-plane DB (`mailox`) + separate mail-store DB (`dovecrate`) + DAV DB | internal |
| **Valkey** | Cache / rate-limit state | internal |
| **ClamAV** | Optional antivirus profile | internal |

## Data flow

- **Inbound:** Internet → mxwire:25 → mxshield scoring → LMTP → dovecrate store → IMAP/JMAP/webmail.
- **Outbound:** Client/webmail → mxwire:587/465 (auth) → DKIM sign → queue → Internet.
- **Provisioning:** Panel/API mailbox create → mailox writes the account to dovecrate's DB, renders mxwire routing/DKIM config, engines reload — no manual config, no restart dance.
- **Panel:** Browser → Traefik (TLS) → mailox; webmail talks JMAP to dovecrate, calendar/contacts talk DAV to davbay.

## Storage

Docker volumes for Postgres data, mail store + search index, certs, Let's Encrypt state, and anti-spam data. Host config and secrets live in `/opt/mailox/` (`.env`, `config/`, `backups/`). See [Configuration reference](configuration-reference.md) and [Backup and restore](backup-restore.md).
