# Backup and restore

Backups are complete and verified: control-plane state, certificates, mail data, DAV data, and configuration, packed as `tar.gz` with SHA-256 checksums, optionally passphrase-encrypted.

## Create a backup

```bash
mailox --config mailox.toml backup --output ./mailox-backup.tar.gz
# encrypted:
MAILOX_BACKUP_PASSPHRASE='…' mailox --config mailox.toml backup --output ./mailox-backup.tar.gz
```

In the Compose deployment, run it in the mailox container or schedule it on the host and copy archives off-server. A backup that only exists on the mail server is not a backup.

## Restore

```bash
mailox --config mailox.toml restore --input ./mailox-backup.tar.gz
```

Restore verifies checksums before applying. Test restores on a spare host or a second Compose project — an untested backup is a hope, not a plan.

## What to also protect

- `/opt/mailox/.env` — contains every generated secret. Losing it means rotating credentials everywhere.
- DKIM private keys (inside the backup, but keep the archive encrypted).
- DNS records — export your zone occasionally; rebuilding mail DNS from memory is error-prone.

## Retention suggestion

Daily backups, keep 7 daily + 4 weekly + 3 monthly, at least one copy off-server, encryption passphrase stored separately from the archives.
