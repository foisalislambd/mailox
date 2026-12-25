# Platform operations: backup, restore, update, settings

## Backup

A backup archive (`mailox-backup-<timestamp>.tar.gz`, mode 0600) contains:

- `state.json` — full logical snapshot: domains, mailboxes (with password
  hashes), aliases, DKIM keys (with private keys), admins, app passwords,
  OAuth2 clients, API keys, transports/relayhosts/fwdhosts (with
  passwords), TLS/spam policies, ratelimits, MTA-STS policies, BCC and
  recipient maps, operator settings.
- `certs/` — TLS certificates, `mail/` — dovecrate maildir volume,
  `dav/` — davbay data volume, `config/` — engine/proxy config directory
  (when the corresponding `MAILOX_BACKUP_*_DIR` paths are configured;
  the shipped compose file mounts and sets all of them).
- `manifest.json` — SHA-256 checksum of every file; restore verifies all
  checksums before writing anything.

Because the archive contains secrets, set `MAILOX_BACKUP_PASSPHRASE` to
encrypt it (Argon2id KDF + XChaCha20-Poly1305). Scheduled backups run
daily by default (`MAILOX_BACKUP_ENABLED=true` in compose,
`backup_interval_hours` setting) and keep the newest
`backup_retention_count` archives (default 7).

Create/list/download/restore from the panel (System → Backups), the API
(`POST/GET /api/v1/backups`, `GET /api/v1/backups/{name}`,
`POST /api/v1/backups/restore`), or the CLI:

```
mailox backup  --output ./mailox-backup.tar.gz
mailox restore --input  ./mailox-backup.tar.gz   # passphrase via MAILOX_BACKUP_PASSPHRASE
```

Restore is additive (existing domains/mailboxes are not overwritten).
Note: archive entries are collected in memory; very large maildirs need
RAM proportional to uncompressed size (streaming is a known follow-up).
Postgres itself is covered logically by `state.json`; for point-in-time
physical recovery also snapshot the `postgres_data` volume.

## Update

```
mailox update-check                 # current vs latest GitHub release
MAILOX_VERSION=vX.Y.Z ./deploy/update.sh
```

`deploy/update.sh` takes a pre-upgrade backup, pins `MAILOX_VERSION` in
`/opt/mailox/.env`, pulls images, restarts the stack (DB migrations run
on start), and health-checks. On failure it prints rollback steps.
The panel shows the current version and update availability
(System → Version & updates); it never self-replaces from inside the
container.

## Settings

Panel-editable operator settings live in the `settings` table and are
managed via `GET/PUT /api/v1/settings` (super-admin) and System →
Settings in the panel: display name, admin email, default MTA-STS
mode/max-age, TLS-RPT mailbox, backup enable/retention/interval, guard
thresholds. The API response lists which settings need a restart.
Secrets are never settings — they stay in env/config files.

## Client discovery & mail policy endpoints

- Thunderbird: `https://autoconfig.<domain>/mail/config-v1.1.xml`
  (also `/.well-known/autoconfig/mail/config-v1.1.xml`)
- Outlook: `https://autodiscover.<domain>/autodiscover/autodiscover.xml`
  and `/autodiscover/autodiscover.json`
- Apple: `/mobileconfig?emailaddress=…` (Mail + CalDAV + CardDAV)
- DAV: `/.well-known/caldav`, `/.well-known/carddav` (RFC 6764 redirect)
- MTA-STS: `https://mta-sts.<domain>/.well-known/mta-sts.txt` (RFC 8461;
  per-domain policy from the panel, else operator settings default)
- TLS-RPT: DNS `_smtp._tls.<domain>` TXT (DNS page) + report ingestion
  `POST /tls-rpt/report` (RFC 8460 JSON)

Traefik routes the `mta-sts`/`autoconfig`/`autodiscover` service hosts for
any hosted domain and issues per-host certificates; DNS CNAMEs for those
names must point at the mail hostname (see the DNS records page).
