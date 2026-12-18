# Mailox Production Deployment Guide

This runbook covers deploying the full 5-engine **Mailox** Rust mail suite (`mailox`, `mxwire`, `dovecrate`, `mxshield`, `davbay`) alongside **PostgreSQL 17**, **Valkey 8**, and optional **ClamAV** on a Linux production host.

---

## 1. Server Prerequisites

- **OS:** Ubuntu 24.04 LTS / Debian 12+ (x86_64 or arm64)
- **Resources:**
  - Minimum: 2 vCPU, 4 GB RAM, 40 GB SSD (without ClamAV)
  - Recommended: 4 vCPU, 8 GB RAM, 100 GB+ NVMe SSD (with ClamAV enabled)
- **Network:** Static public IPv4 (and optional IPv6) with outbound **TCP port 25** unblocked and configurable **PTR (reverse DNS)**.
- **Software:** Docker Engine 26+ with Docker Compose v2 plugin, `openssl`, `ufw` or `nftables`.

---

## 2. Firewall & Port Matrix

| Port | Protocol | Service | Exposure | Purpose |
|------|----------|---------|----------|---------|
| 25 | TCP | `mxwire` | Public | Inbound/outbound SMTP (STARTTLS + DANE) |
| 465 | TCP | `mxwire` | Public | Implicit TLS Submission (SMTPS, RFC 8314) |
| 587 | TCP | `mxwire` | Public | STARTTLS Mail Submission (MSA) |
| 143 | TCP | `dovecrate` | Public | IMAP4rev2 (STARTTLS required) |
| 993 | TCP | `dovecrate` | Public | IMAPS (Implicit TLS) |
| 995 | TCP | `dovecrate` | Public | POP3S (Implicit TLS) |
| 4190 | TCP | `dovecrate` | Public | ManageSieve (RFC 5804, STARTTLS) |
| 80 | TCP | `mailox` | Public | ACME HTTP-01 challenges & HTTPS redirect |
| 443 | TCP | `mailox` | Public | Admin UI, Webmail, JMAP, CalDAV/CardDAV, OIDC, MTA-STS, Autodiscover |
| 5432, 6379, 2424, 2525, 8081, 8082, 11332, 11333, 3310 | TCP | Internal | `mailox_internal` only | Never expose directly to the internet |

Example `ufw` firewall setup:

```bash
sudo ufw default deny incoming
sudo ufw default allow outgoing
sudo ufw allow 22/tcp
sudo ufw allow 25,80,143,443,465,587,993,995,4190/tcp
sudo ufw enable
```

---

## 3. Complete DNS Checklist

Replace `example.com`, `mail.example.com`, and `203.0.113.10` / `2001:db8::10` with your domain and server IPs.

### 3.1 A, AAAA & PTR (rDNS)
```dns
mail.example.com.          IN A     203.0.113.10
mail.example.com.          IN AAAA  2001:db8::10
mta-sts.example.com.       IN A     203.0.113.10
autoconfig.example.com.    IN CNAME mail.example.com.
autodiscover.example.com.  IN CNAME mail.example.com.
```
Configure **PTR (rDNS)** with your hosting provider so `203.0.113.10` and `2001:db8::10` both resolve back to `mail.example.com.` (exact FCrDNS match).

### 3.2 MX & SPF
```dns
example.com.               IN MX 10 mail.example.com.
example.com.               IN TXT   "v=spf1 mx -all"
```

### 3.3 DKIM (Ed25519 + RSA-2048)
Generate keys via Mailox Admin API (or CLI):
```bash
curl -fsS -X POST "https://mail.example.com/api/v1/dkim/example.com/generate" \
  -H "X-API-Key: $MAILOX_BOOTSTRAP_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"selector":"mailox","algorithm":"rsa2048"}'
```
Publish the returned `dns_txt_record` at:
```dns
mailox._domainkey.example.com. IN TXT "v=DKIM1; k=rsa; p=MIIBIjANBgkqh..."
```
Rotate keys without downtime using `POST /api/v1/dkim/example.com/rotate`.

### 3.4 DMARC
```dns
_dmarc.example.com.        IN TXT   "v=DMARC1; p=quarantine; sp=quarantine; adkim=s; aspf=s; rua=mailto:dmarc@example.com; ruf=mailto:dmarc@example.com; pct=100"
```
After 2–4 weeks of clean RUA reports, tighten to `p=reject`.

### 3.5 MTA-STS (RFC 8461) & SMTP TLS Reporting (RFC 8460)
Mailox automatically serves `https://mta-sts.example.com/.well-known/mta-sts.txt`. Publish:
```dns
_mta-sts.example.com.      IN TXT   "v=STSv1; id=2026121801"
_smtp._tls.example.com.    IN TXT   "v=TLSRPTv1; rua=mailto:tlsrpt@example.com"
```

### 3.6 DANE TLSA (RFC 6698 / RFC 7672 — requires DNSSEC)
Compute the SPKI SHA-256 hash of your TLS certificate (DANE-EE `3 1 1`):
```bash
openssl x509 -in /opt/mailox/certs/mail.example.com/fullchain.pem -pubkey -noout \
  | openssl pkey -pubin -outform der \
  | openssl dgst -sha256 -hex
```
Publish:
```dns
_25._tcp.mail.example.com. IN TLSA 3 1 1 <SHA256_HEX>
```

### 3.7 Autodiscover & CalDAV/CardDAV SRV Records (RFC 6186 / RFC 6764)
```dns
_submission._tcp.example.com.  IN SRV 0 1 587  mail.example.com.
_submissions._tcp.example.com. IN SRV 0 1 465  mail.example.com.
_imaps._tcp.example.com.       IN SRV 0 1 993  mail.example.com.
_pop3s._tcp.example.com.       IN SRV 0 1 995  mail.example.com.
_sieve._tcp.example.com.       IN SRV 0 1 4190 mail.example.com.
_caldavs._tcp.example.com.     IN SRV 0 1 443  mail.example.com.
_carddavs._tcp.example.com.    IN SRV 0 1 443  mail.example.com.
_jmap._tcp.example.com.        IN SRV 0 1 443  mail.example.com.
```

---

## 4. One-Command Bootstrap & Startup

```bash
git clone https://github.com/foisalislambd/mailox.git /opt/mailox
cd /opt/mailox

# Idempotently generate .env secrets, directories, and DNS checklist
MAILOX_HOSTNAME=mail.example.com \
MAILOX_ADMIN_EMAIL=postmaster@example.com \
  ./deploy/install.sh

# Launch the full 5-engine production stack
docker compose --env-file /opt/mailox/.env \
  -f docker-compose.yml -f docker-compose.prod.yml up -d

# Optional: enable ClamAV antivirus scanning
docker compose --env-file /opt/mailox/.env \
  -f docker-compose.yml -f docker-compose.prod.yml --profile clamav up -d
```

### Systemd Auto-Start
```bash
sudo cp deploy/systemd/mailox.service /etc/systemd/system/mailox.service
sudo systemctl daemon-reload
sudo systemctl enable --now mailox.service
```

---

## 5. TLS / ACME & Hot Reload

- Mailox includes a built-in **RFC 8555 ACME v2 HTTP-01** client (`mailox-tls`) serving challenges at `/.well-known/acme-challenge/{token}` on port 80 and storing certs in `mailox_certs`.
- Certificates are shared read-only with `mxwire` and `dovecrate`.
- Trigger an immediate zero-downtime SNI certificate reload via:
  ```bash
  curl -fsS -X POST "https://mail.example.com/api/v1/tls/reload" \
    -H "X-API-Key: $MAILOX_BOOTSTRAP_API_KEY"
  ```

---

## 6. HTTP Security & Observability

- **Security Headers:** Every response from `mailox-api` enforces `Strict-Transport-Security`, `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, and `Referrer-Policy: strict-origin-when-cross-origin`.
- **CSRF Protection:** Cookie-authenticated Admin/Webmail state-changing requests require a matching double-submit `mailox_csrf` cookie + `X-CSRF-Token` header (obtainable from `GET /api/v1/csrf-token`), while stateless `X-API-Key` and `Authorization: Bearer` API clients work without CSRF friction.
- **Request Body Limits:** API and Admin routes enforce a strict 1 MiB body limit (`413 Payload Too Large` on oversized payloads).
- **Prometheus Metrics:** Scrape `GET /metrics` (restrict external access at your reverse proxy or firewall if desired):
  - `mailox_http_requests_total` & `mailox_http_request_duration_seconds_{bucket,sum,count}`
  - `mailox_active_sessions`, `mailox_guard_active_bans`, `mailox_quarantine_items`
  - `mailox_watchdog_service_health{service="..."}` (`1`=healthy, `0.5`=degraded, `0`=unhealthy)
  - `mailox_backup_last_status` & `mailox_backup_last_success_timestamp_seconds`
- **Watchdog Health:** Poll `GET /api/v1/health` and configure `[alerts]` (Webhook, Pushover, or SMTP Email) in `mailox.toml`.

---

## 7. Backup & Disaster Recovery Runbook

### 7.1 Creating a Verified Backup
Mailox produces **SHA-256-verified** `.tar.gz` archives containing logical state (`domains`, `mailboxes`, `aliases`, `dkim_keys`, routing/policies) plus TLS certificates:

```bash
# Logical state + DKIM + TLS backup
docker compose exec mailox mailox backup \
  --config /etc/mailox/mailox.toml \
  --output /var/lib/mailox/backups/mailox-$(date -u +%Y%m%d-%H%M%S).tar.gz

# PostgreSQL physical dump (recommended alongside logical archive)
docker compose exec -T postgres pg_dump -U mailox -Fc mailox \
  > /opt/mailox/backups/pg-mailox-$(date -u +%Y%m%d-%H%M%S).dump
```

### 7.2 Restoring from Backup
```bash
# Restore logical state + certs (verifies SHA-256 manifest automatically)
docker compose exec mailox mailox restore \
  --config /etc/mailox/mailox.toml \
  --archive /var/lib/mailox/backups/mailox-YYYYMMDD-HHMMSS.tar.gz

# Restore PostgreSQL dump if rebuilding database from scratch
docker compose exec -T postgres pg_restore -U mailox -d mailox --clean --if-exists \
  < /opt/mailox/backups/pg-mailox-YYYYMMDD-HHMMSS.dump
```

Always copy `/opt/mailox/backups/` and `/opt/mailox/.env` to encrypted off-site object storage (e.g., S3/R2/B2 with `restic` or `borg`) and test restores quarterly.
