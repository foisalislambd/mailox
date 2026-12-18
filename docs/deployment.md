# Mailox Deployment Guide

## Prerequisites

- A Linux VPS with a public IPv4 (and optional IPv6) address and reverse DNS (PTR) matching your `MAILOX_HOSTNAME`.
- Open ports: `25` (SMTP), `465`/`587` (Submission), `993` (IMAPS), `80`/`443` (HTTP/HTTPS + ACME).
- Docker & Docker Compose v2 (or build the single static-friendly Rust binary directly).

## Deploying with Docker Compose

1. Clone the repository and create a `.env` file:
   ```bash
   MAILOX_HOSTNAME=mail.example.com
   MAILOX_PUBLIC_URL=https://mail.example.com
   POSTGRES_PASSWORD=replace_with_strong_secret
   MAILOX_BOOTSTRAP_API_KEY=replace_with_random_api_key
   ```
2. Start the core stack (Mailox + PostgreSQL 17 + Valkey 8):
   ```bash
   docker compose up -d
   ```
3. (Optional) Enable ClamAV antivirus scanning:
   ```bash
   docker compose --profile clamav up -d
   ```
4. Verify health:
   ```bash
   curl -fsS http://127.0.0.1:8080/api/v1/health
   ```

## Required DNS Records

| Host | Type | Value |
|---|---|---|
| `mail.example.com` | `A` | `<your-server-ip>` |
| `example.com` | `MX` | `10 mail.example.com.` |
| `example.com` | `TXT` | `v=spf1 mx -all` |
| `mailox._domainkey.example.com` | `TXT` | Output of `mailox dkim generate example.com` |
| `_dmarc.example.com` | `TXT` | `v=DMARC1; p=quarantine; rua=mailto:postmaster@example.com` |
| `autoconfig.example.com` | `CNAME` | `mail.example.com.` |
| `autodiscover.example.com` | `CNAME` | `mail.example.com.` |
