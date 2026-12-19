# Backup & Disaster Recovery Guide

Mailox stores durable state across four well-defined surfaces:
1. **PostgreSQL 17 (`postgres_data`):** domains, mailboxes, aliases, DKIM private keys, routing/TLS policies, RBAC, 2FA/OAuth2, quarantine, and DAV collections.
2. **Dovecrate Maildir & FTS (`dovecrate_maildir`, `dovecrate_fts`):** raw RFC 5322 email messages and Tantivy search indices (FTS can be rebuilt from Maildir).
3. **ACME TLS Certificates & Control-Plane Config (`mailox_certs`, `/opt/mailox/.env`, `/opt/mailox/config/mailox.toml`):** Let's Encrypt account & domain certificates plus deployment secrets.
4. **Valkey 8 (`valkey_data`):** Bayes training corpus and active bans/rate-limit windows (AOF persisted).

---

## 1. Automated Daily Backup Script

Mailox ships with a built-in **SHA-256-verified** logical backup command (`mailox backup`) covering domains, mailboxes, aliases, DKIM keys, routing/policies, and TLS certificates. Pair it with `pg_dump` and Maildir/Valkey snapshots for complete disaster recovery:

```bash
#!/usr/bin/env bash
set -euo pipefail

STAMP="$(date -u +%Y%m%d-%H%M%S)"
BACKUP_ROOT="/opt/mailox/backups/${STAMP}"
COMPOSE="docker compose --env-file /opt/mailox/.env -f /opt/mailox/docker-compose.yml -f /opt/mailox/docker-compose.prod.yml"

mkdir -p "${BACKUP_ROOT}"
chmod 700 "${BACKUP_ROOT}"

# 1. Mailox SHA-256-verified logical archive (state + DKIM private keys + ACME certs)
${COMPOSE} exec -T mailox mailox backup \
  --config /etc/mailox/mailox.toml \
  --output "/var/lib/mailox/backups/mailox-${STAMP}.tar.gz"

# 2. PostgreSQL 17 full physical custom-format dump
${COMPOSE} exec -T postgres pg_dump -U mailox -Fc mailox \
  > "${BACKUP_ROOT}/postgres-mailox.dump"

# 3. Valkey 8 snapshot (Bayes corpus)
${COMPOSE} exec -T valkey sh -c 'valkey-cli -a "$VALKEY_PASSWORD" --no-auth-warning BGSAVE >/dev/null'
sleep 2
docker run --rm -v mailox_valkey_data:/src:ro -v "${BACKUP_ROOT}:/dst" alpine:3.21 \
  tar -czf /dst/valkey-data.tar.gz -C /src .

# 4. Dovecrate Maildir archive (all user emails)
docker run --rm -v mailox_dovecrate_maildir:/src:ro -v "${BACKUP_ROOT}:/dst" alpine:3.21 \
  tar -czf /dst/dovecrate-maildir.tar.gz -C /src .

# 5. ACME TLS certificates & Mailox config
docker run --rm -v mailox_mailox_certs:/src:ro -v "${BACKUP_ROOT}:/dst" alpine:3.21 \
  tar -czf /dst/mailox-certs.tar.gz -C /src .
cp /opt/mailox/.env "${BACKUP_ROOT}/dot-env.bak"
chmod 600 "${BACKUP_ROOT}/dot-env.bak"

# 6. Checksums
(cd "${BACKUP_ROOT}" && sha256sum * > SHA256SUMS.txt)
echo "Backup complete: ${BACKUP_ROOT}"
```

Schedule this script via systemd timer or cron, and ship `/opt/mailox/backups/` to encrypted off-site object storage (S3, Cloudflare R2, Backblaze B2) using `restic` or `borgbackup`.

---

## 2. Tested Disaster Recovery Procedure

### 2.1 Verify Archive Integrity First
```bash
cd /opt/mailox/backups/<STAMP>
sha256sum -c SHA256SUMS.txt

# Dry-run verify the Mailox logical backup archive in-memory
docker compose --env-file /opt/mailox/.env \
  -f docker-compose.yml -f docker-compose.prod.yml \
  exec -T mailox mailox restore \
    --in-memory \
    --archive /var/lib/mailox/backups/mailox-<STAMP>.tar.gz
```

### 2.2 Full Host Restore
```bash
cd /opt/mailox

# 1. Stop application engines while keeping PostgreSQL running
docker compose --env-file /opt/mailox/.env \
  -f docker-compose.yml -f docker-compose.prod.yml \
  stop mailox mxwire dovecrate mxshield davbay

# 2. Restore PostgreSQL 17 database
docker compose --env-file /opt/mailox/.env \
  -f docker-compose.yml -f docker-compose.prod.yml \
  exec -T postgres pg_restore -U mailox -d mailox --clean --if-exists \
  < /opt/mailox/backups/<STAMP>/postgres-mailox.dump

# 3. Restore Maildir, ACME certs, and Valkey Bayes data
docker run --rm -v mailox_dovecrate_maildir:/dst -v "/opt/mailox/backups/<STAMP>:/src:ro" alpine:3.21 \
  sh -c 'rm -rf /dst/* && tar -xzf /src/dovecrate-maildir.tar.gz -C /dst'
docker run --rm -v mailox_mailox_certs:/dst -v "/opt/mailox/backups/<STAMP>:/src:ro" alpine:3.21 \
  sh -c 'rm -rf /dst/* && tar -xzf /src/mailox-certs.tar.gz -C /dst'
docker run --rm -v mailox_valkey_data:/dst -v "/opt/mailox/backups/<STAMP>:/src:ro" alpine:3.21 \
  sh -c 'rm -rf /dst/* && tar -xzf /src/valkey-data.tar.gz -C /dst'

# 4. (Alternative) Restore logical state + DKIM + certs via mailox CLI
docker compose --env-file /opt/mailox/.env \
  -f docker-compose.yml -f docker-compose.prod.yml \
  exec -T mailox mailox restore \
    --config /etc/mailox/mailox.toml \
    --archive /var/lib/mailox/backups/mailox-<STAMP>.tar.gz

# 5. Restart the full 5-engine stack and verify health
docker compose --env-file /opt/mailox/.env \
  -f docker-compose.yml -f docker-compose.prod.yml up -d
curl -fsS https://mail.example.com/api/v1/health
```

> **Quarterly Restore Drill:** Test a full restore onto a staging VM at least once per quarter and verify login, DKIM signing, IMAP folder listing, and CalDAV/CardDAV sync.
