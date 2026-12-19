# Mailox Production Deployment Guide

This runbook covers deploying and operating the 5-engine **Mailox** Rust mail suite (`mailox`, `mxwire`, `dovecrate`, `mxshield`, `davbay`) with **PostgreSQL 17**, **Valkey 8**, and optional **ClamAV** on a Linux VPS.

---

## 1. Server Prerequisites

- **OS:** Ubuntu 24.04 LTS or Debian 12+ (`x86_64` or `arm64`)
- **Sizing:**
  - Minimum (no ClamAV): 2 vCPU, 2–4 GB RAM, 40 GB SSD
  - Recommended (with ClamAV): 4 vCPU, 8 GB RAM, 100 GB+ NVMe SSD
- **Network:** Static public IPv4 (and optional IPv6) with **outbound TCP port 25 unblocked** and provider-configurable **PTR (reverse DNS)**.
- **Software:** Docker Engine 26+ with Docker Compose v2, `openssl`, and `ufw` (or `nftables`).

---

## 2. Firewall & Port Matrix

| Port | Protocol | Service | Exposure | Purpose |
| --- | --- | --- | --- | --- |
| `25` | TCP | `mxwire` | Public | Inbound/outbound SMTP (STARTTLS + DANE) |
| `465` | TCP | `mxwire` | Public | Implicit TLS Submission (SMTPS, RFC 8314) |
| `587` | TCP | `mxwire` | Public | STARTTLS Mail Submission (MSA) |
| `143` | TCP | `dovecrate` | Public | IMAP4rev2 (STARTTLS) |
| `993` | TCP | `dovecrate` | Public | IMAPS (Implicit TLS) |
| `995` | TCP | `dovecrate` | Public | POP3S (Implicit TLS) |
| `4190` | TCP | `dovecrate` | Public | ManageSieve (RFC 5804, STARTTLS) |
| `80` | TCP | `mailox` | Public | ACME HTTP-01 challenges & HTTPS redirect |
| `443` | TCP | `mailox` | Public | Admin Console, Webmail, JMAP, CalDAV/CardDAV, OIDC, MTA-STS, Autodiscover |
| `5432, 6379, 2424, 2525, 8081, 8082, 11332, 11333, 3310` | TCP | Internal | `mailox_internal` only | Never expose to the public internet |

Configure `ufw`:
```bash
sudo ufw default deny incoming
sudo ufw default allow outgoing
sudo ufw allow 22/tcp
sudo ufw allow 25,80,143,443,465,587,993,995,4190/tcp
sudo ufw enable
```

---

## 3. One-Command Bootstrap (`deploy/install.sh`)

```bash
git clone https://github.com/foisalislambd/mailox.git /opt/mailox
cd /opt/mailox

# Idempotently generate /opt/mailox/.env (mode 0600) and runtime directories
MAILOX_HOSTNAME=mail.example.com \
MAILOX_ADMIN_EMAIL=postmaster@example.com \
MAILOX_VERSION=v0.1.0 \
  ./deploy/install.sh
```

`deploy/install.sh` generates cryptographically random `POSTGRES_PASSWORD`, `VALKEY_PASSWORD`, and `MAILOX_BOOTSTRAP_API_KEY`, preserves existing secrets on re-runs, and pins `ghcr.io/foisalislambd/{mailox,mxwire,dovecrate,mxshield,davbay}:${MAILOX_VERSION}`.

> **Private GHCR packages:** If your GHCR packages are private, authenticate once before pulling:
> ```bash
> echo "$GHCR_READ_TOKEN" | docker login ghcr.io -u foisalislambd --password-stdin
> ```

---

## 4. Launch with `docker-compose.prod.yml`

```bash
cd /opt/mailox

# Pull pre-built GHCR images and start the 5-engine stack
docker compose --env-file /opt/mailox/.env \
  -f docker-compose.yml -f docker-compose.prod.yml pull
docker compose --env-file /opt/mailox/.env \
  -f docker-compose.yml -f docker-compose.prod.yml up -d

# Optional: enable ClamAV antivirus scanning
docker compose --env-file /opt/mailox/.env \
  -f docker-compose.yml -f docker-compose.prod.yml --profile clamav up -d
```

Verify health:
```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml ps
curl -fsS https://mail.example.com/api/v1/health | jq .
```

### Systemd Auto-Start
```bash
sudo cp /opt/mailox/deploy/systemd/mailox.service /etc/systemd/system/mailox.service
sudo systemctl daemon-reload
sudo systemctl enable --now mailox.service
```

---

## 5. DNS, TLS & Reverse Proxy

1. **DNS & Deliverability:** Follow [`docs/DNS-AND-DELIVERABILITY.md`](DNS-AND-DELIVERABILITY.md) to publish `A`/`AAAA`, `PTR`, `MX`, `SPF`, `DKIM`, `DMARC`, `MTA-STS`, `TLS-RPT`, `DANE TLSA`, and `SRV` records.
2. **Built-in ACME TLS (Recommended):** With `MAILOX_TLS_ENABLED=true` and `MAILOX_ACME_ENABLED=true`, `mailox` binds ports `80` and `443` directly, obtains Let's Encrypt certificates via HTTP-01, writes them to `mailox_certs` (shared read-only with `mxwire` and `dovecrate`), and supports zero-downtime hot reload:
   ```bash
   curl -fsS -X POST "https://mail.example.com/api/v1/tls/reload" \
     -H "X-API-Key: $MAILOX_BOOTSTRAP_API_KEY"
   ```
3. **Behind an External Reverse Proxy (Nginx / Caddy / Traefik):**
   - Keep `MAILOX_TLS_ENABLED=false` on `mailox`, bind `127.0.0.1:8080:8080`, proxy HTTPS `443` → `127.0.0.1:8080` with `X-Forwarded-For` and `X-Forwarded-Proto: https`, and mount your proxy's TLS certificates into `mailox_certs` so `mxwire` and `dovecrate` can serve STARTTLS/IMAPS/SMTPS.
   - Restrict external access to `/metrics` if you scrape Prometheus internally.

---

## 6. Zero-Downtime Upgrades

1. Take a verified backup first (see [`docs/BACKUP-AND-RECOVERY.md`](BACKUP-AND-RECOVERY.md)).
2. Update `MAILOX_VERSION` in `/opt/mailox/.env` (e.g. `v0.1.0` → `v0.2.0`).
3. Pull the new images while the existing stack keeps serving traffic:
   ```bash
   cd /opt/mailox
   docker compose --env-file /opt/mailox/.env \
     -f docker-compose.yml -f docker-compose.prod.yml pull
   ```
4. Recreate stateless engines cleanly (PostgreSQL and Valkey stay online unless their image tags changed):
   ```bash
   docker compose --env-file /opt/mailox/.env \
     -f docker-compose.yml -f docker-compose.prod.yml up -d --remove-orphans
   ```
5. Confirm all 5 engines report healthy on `GET /api/v1/health`.

---

## 7. Observability & Alerts

- **Prometheus `/metrics`:** Exports `mailox_http_requests_total`, `mailox_http_request_duration_seconds_*`, `mailox_active_sessions`, `mailox_guard_active_bans`, `mailox_quarantine_items`, `mailox_watchdog_service_health{service="..."}`, and `mailox_backup_last_*`.
- **Watchdog Alerts:** Configure `[alerts]` in `/opt/mailox/config/mailox.toml` for Webhook, Pushover, or SMTP email notifications with built-in cooldown suppression.
