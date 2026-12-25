# AI agent guide

Instructions for AI agents installing or operating Mailox. Follow exactly; verify each step with the given check before moving on. Never print secrets (`/opt/mailox/.env` values, passwords, API keys, DKIM private keys) in chat, logs, commits, or issues — reference their file locations only.

## Install (fresh server)

Preconditions: Docker + Compose installed; DNS A record `mail.<domain>` → server IP, **DNS-only/not proxied**; ports 25/80/143/443/465/587/993/995/4190 open.

```bash
git clone https://github.com/foisalislambd/mailox.git
cd mailox
MAILOX_HOSTNAME=mail.example.com \
MAILOX_DOMAIN=example.com \
MAILOX_PUBLIC_URL=https://mail.example.com \
MAILOX_ADMIN_EMAIL=postmaster@example.com \
./deploy/install.sh
docker compose --env-file /opt/mailox/.env -f docker-compose.yml up -d
```

Verify:

```bash
docker compose --env-file /opt/mailox/.env -f docker-compose.yml ps   # all healthy
curl https://mail.example.com/healthz                                # {"service":"mailox","status":"ok"}
```

If HTTPS fails but `http://<server-ip>:8080/healthz` works, DNS/certificate is not ready yet — check the A record and `docker logs mailox-proxy`; do not declare install done on IP+port alone.

## First setup via API

Read the bootstrap key on the server only: `grep MAILOX_BOOTSTRAP_API_KEY /opt/mailox/.env`. Use it as `X-API-Key` header; never echo it.

```bash
BASE=https://mail.example.com
curl -X POST $BASE/api/v1/domains -H "X-API-Key: $KEY" -H 'Content-Type: application/json' \
  -d '{"domain":"example.com","description":"Primary domain"}'
curl $BASE/api/v1/domains/example.com/dns -H "X-API-Key: $KEY"   # records to publish + live status
curl -X POST $BASE/api/v1/dkim/example.com/generate -H "X-API-Key: $KEY" \
  -H 'Content-Type: application/json' -d '{"selector":"mailox","algorithm":"ed25519"}'
curl -X POST $BASE/api/v1/mailboxes -H "X-API-Key: $KEY" -H 'Content-Type: application/json' \
  -d '{"local_part":"alice","domain":"example.com","display_name":"Alice","password":"<generated>","quota_bytes":3221225472,"active":true}'
```

Give the human the exact DNS records from the DNS endpoint (A/MX/SPF/DKIM/DMARC/autoconfig/SRV/MTA-STS/TLS-RPT) plus PTR at the VPS provider. Mail is not production-ready until the DNS check is all-ok and an external send/receive test passes.

## Verify mail flow

```bash
# IMAP login + inbox
python3 -c "import imaplib; m=imaplib.IMAP4_SSL('mail.example.com',993); print(m.login('alice@example.com','<pw>')); print(m.select('INBOX'))"
# SMTP submission auth + send to self, then check inbox count grows
# Inbound: send from an external account; confirm delivery + SPF/DKIM/DMARC pass
```

A `201` on mailbox creation means provisioning to IMAP/SMTP already happened; if IMAP login fails right after, read `docker logs mailox mailox-dovecrate mailox-mxwire` before retrying.

## Operate

- Logs: `docker compose --env-file /opt/mailox/.env logs -f <service>`
- Doctor: `mailox --config mailox.toml doctor`
- Backup: `mailox --config mailox.toml backup --output ./mailox-backup.tar.gz` (test restore; see backup-restore.md)
- Upgrade: backup first, then `git pull && ./deploy/update.sh && docker compose --env-file /opt/mailox/.env up -d`, re-verify health + mail flow.
- Queue/quarantine/bans: panel or `/api/v1/mailq`, `/api/v1/quarantine`, `/api/v1/bans`.

## Common errors

| Symptom | Likely cause |
| --- | --- |
| Panel unreachable, IP:8080 works | DNS A missing/proxied, or certificate pending |
| `User unknown` for a new mailbox | Mailbox not created via panel/API, or domain inactive |
| Outbound stuck in queue | Provider blocks port 25 outbound |
| Inbound never arrives | MX wrong/proxied A record, port 25 inbound closed |
| Client login fails, webmail works | Username not full address, or MFA on → app password needed |
| DAV 401 | Account not provisioned / wrong password |

## Rules

- Do not hand-edit generated engine config routing/DKIM sections; use panel/API.
- Do not weaken TLS, disable anti-spam, or open relay to "fix" a problem.
- Report real verified numbers only; label estimates; state what waits on the human (DNS/PTR) plainly.
