# Installation

Mailox runs as a Docker Compose stack. The panel is served at your mail hostname through a Traefik edge proxy with automatic Let's Encrypt certificates, the same shape as Mailcow/Coolify.

## Requirements

- A Linux server (Ubuntu 22.04/24.04 or similar) with Docker and the Compose plugin.
- A public IPv4 address. Ports **25, 80, 143, 443, 465, 587, 993, 995, 4190** open inbound; port 25 also open outbound (many providers block it — ask them to unblock, mail cannot leave otherwise).
- A domain you control, with DNS you can edit.
- About 2 GB RAM minimum for the full stack (more with ClamAV enabled).

## Step 1: DNS first

Create the mail hostname record before installing, so the certificate can be issued on first boot:

| Type | Name | Value | Notes |
| --- | --- | --- | --- |
| A | `mail` | your server IP | DNS-only (grey cloud on Cloudflare — **not** proxied) |

The rest of the records (MX, SPF, DKIM, DMARC, …) are added after first login; the panel's DNS page shows them with a live check. See [DNS and certificates](dns-and-certificates.md).

## Step 2: Install

```bash
git clone https://github.com/foisalislambd/mailox.git
cd mailox
MAILOX_HOSTNAME=mail.example.com \
MAILOX_DOMAIN=example.com \
MAILOX_PUBLIC_URL=https://mail.example.com \
MAILOX_ADMIN_EMAIL=postmaster@example.com \
./deploy/install.sh
```

`install.sh` creates `/opt/mailox/` with:

- `.env` (mode 600) — generated secrets: database/cache passwords, bootstrap API key, admin password, engine service secrets. **Never commit or share this file.**
- `config/` — generated engine configs (`dovecrate.toml`, `mxwire.toml`), proxy configs (`proxy/traefik.yml`, `proxy/dynamic.yml`), and a self-signed mail TLS certificate as a fallback until Let's Encrypt issuance (the `cert-sync` sidecar then shares the real certificate with the mail ports automatically).
- `data/`, `certs/`, `backups/` directories.

Useful installer variables: `MAILOX_HOSTNAME`, `MAILOX_DOMAIN`, `MAILOX_PUBLIC_URL`, `MAILOX_ADMIN_EMAIL`, `MAILOX_INSTALL_DIR` (default `/opt/mailox`).

## Step 3: Start the stack

```bash
docker compose --env-file /opt/mailox/.env -f docker-compose.yml up -d
docker compose --env-file /opt/mailox/.env -f docker-compose.yml ps
```

All containers should become `healthy`: `mailox`, `mailox-proxy` (Traefik), `mailox-mxwire`, `mailox-dovecrate`, `mailox-mxshield`, `mailox-davbay`, `mailox-postgres`, `mailox-valkey`, `mailox-clamav` (antivirus is default-on; first start downloads signatures and can take a few minutes, mail scans fail open until clamd is ready), `mailox-cert-sync`.

## Step 4: Verify

```bash
curl https://mail.example.com/healthz
# {"service":"mailox","status":"ok"}
```

Then open `https://mail.example.com` in a browser. The first certificate request can take a minute; until DNS resolves, a self-signed fallback is served. Continue with [First setup](first-setup.md).

## Alternatives

- **Cargo:** `cargo install mailox`, then `mailox serve --in-memory` for a quick local try (no database, not for production mail).
- **Standalone Docker:** `docker run -p 8080:8080 ghcr.io/foisalislambd/mailox:latest` runs only the control plane.
- **From source:** `cargo build --release && ./target/release/mailox --help`.

For real mail (SMTP/IMAP/anti-spam/DAV), always use the full Compose stack.
