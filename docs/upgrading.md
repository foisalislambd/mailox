# Upgrading

## Check for updates

```bash
mailox update-check
```

## Upgrade the stack

```bash
cd mailox
git pull
./deploy/update.sh
docker compose --env-file /opt/mailox/.env -f docker-compose.yml up -d
docker compose --env-file /opt/mailox/.env -f docker-compose.yml ps
curl https://mail.example.com/healthz
```

`deploy/update.sh` pulls the new images and applies the deployment changes for the release. Pin a version with `MAILOX_VERSION` in `/opt/mailox/.env` (for example `MAILOX_VERSION=0.2.2`) instead of tracking `latest` if you want controlled upgrades.

## Before upgrading

1. Take a backup ([Backup and restore](backup-restore.md)).
2. Read the release notes / `CHANGELOG.md` for breaking changes.
3. Note your current version (`mailox --version`, image tags) so you can roll back.

## Rollback

Set `MAILOX_VERSION` back to the previous version in `/opt/mailox/.env`, pull, and `up -d` again. If a migration changed data formats, restore the pre-upgrade backup instead.

## After upgrading

- All containers healthy, panel login works.
- Send and receive a test mail; check DKIM still signs.
- Panel DNS page still all-ok.
