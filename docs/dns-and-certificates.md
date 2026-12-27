# DNS and certificates

Mail only works when DNS is right. The panel has a **DNS page** per domain that lists every required record with copy buttons and a live check (ok / missing / mismatch) — use it as the source of truth, this guide explains what each record does.

Replace `example.com` with your domain and `203.0.113.10` with your server IP.

## Records

| Type | Name | Value | Purpose |
| --- | --- | --- | --- |
| A | `mail` | `203.0.113.10` | Mail hostname + panel. **DNS-only, never proxied** (orange cloud breaks SMTP/IMAP and certificates) |
| MX | `@` | `10 mail.example.com` | Where inbound mail is delivered |
| TXT | `@` | `v=spf1 mx -all` | SPF: only your MX may send for the domain |
| TXT | `mailox._domainkey` | `v=DKIM1; k=ed25519; p=…` | DKIM Ed25519 public key — exact value from the panel/API |
| TXT | `mailox-rsa._domainkey` | `v=DKIM1; k=rsa; p=…` | DKIM RSA-2048 public key for dual signing — exact value from the panel/API |
| TXT | `mail` | `v=spf1 a -all` | SPF for the mail hostname (HELO/EHLO) — without it spam checks report SPF_HELO_NONE |
| TXT | `_dmarc` | `v=DMARC1; p=quarantine; rua=mailto:dmarc@example.com; adkim=s; aspf=s` | DMARC policy + reports |
| CNAME | `autoconfig` | `mail.example.com` | Thunderbird autoconfig |
| CNAME | `autodiscover` | `mail.example.com` | Outlook autodiscover |
| SRV | `_imaps._tcp` | `0 1 993 mail.example.com` | IMAP discovery |
| SRV | `_submission._tcp` | `0 1 587 mail.example.com` | SMTP submission discovery |
| TXT | `_mta-sts` | `v=STSv1; id=…` | MTA-STS policy id (panel shows the value) |
| TXT | `_smtp._tls` | `v=TLSRPTv1; rua=mailto:tlsrpt@example.com` | TLS reporting |
| PTR | `10.113.0.203.in-addr.arpa` (reverse of server IP) | `mail.example.com` | Reverse DNS — set at your VPS provider, not in domain DNS |

Notes:

- Records are added **once per domain**, not per mailbox. A second domain needs its own MX/SPF/DKIM/DMARC; the `mail` A record and PTR are shared.
- If the domain already has an SPF record, merge into one TXT record — two SPF records break SPF.
- DKIM: outbound mail is dual-signed (Ed25519 selector `mailox` + RSA-2048 selector `mailox-rsa`) because many receivers only verify RSA. Generate a key in the panel (or `POST /api/v1/dkim/{domain}/generate`); the missing counterpart is generated automatically, then publish both exact TXT values the DNS page shows.
- Start DMARC with `p=none` if you want reports first, then move to `quarantine`/`reject`.

## PTR / reverse DNS

PTR is the one record you **cannot** add in your domain DNS panel
(Cloudflare etc.). It belongs to the IP address, so only the VPS/hosting
provider can set it:

1. Open your provider panel (e.g. Contabo, Hetzner, DigitalOcean).
2. Select the server / IP address.
3. Find **Reverse DNS** (also called rDNS or PTR record).
4. Set it to your mail hostname, e.g. `mail.example.com`, and save.

The panel DNS page shows the PTR row with a live check: expected value,
current value found, and ok / missing / mismatch status. Receiving servers
check that PTR matches the hostname your server greets with — a provider
default like `vmi1234567.contaboserver.net` hurts deliverability and can
get mail rejected as spam. Propagation can take a few hours after saving.

### IPv6 (optional, Mailcow-style)

When a server IPv6 is known (`MAILOX_SERVER_IPV6`, or auto-detected), the
DNS page also shows two **optional** rows: **AAAA** for the mail hostname
and the **IPv6 PTR** (set at the provider panel like the IPv4 PTR). Mail
works fine without IPv6. Publish AAAA + IPv6 PTR + SPF together or none —
a half-configured IPv6 setup (AAAA published but PTR/SPF missing) hurts
deliverability more than no IPv6 at all. Without a server IPv6 the rows
are hidden.

## Certificates

- **Panel (HTTPS):** Traefik obtains and renews a Let's Encrypt certificate for the mail hostname automatically via HTTP-01. Requirements: A record points at the server, ports 80/443 open, record not proxied. Until then a self-signed fallback is served.
- **Mail ports (SMTP/IMAP/POP3):** present the **same** Let's Encrypt certificate. The `cert-sync` sidecar watches Traefik's ACME store, installs the mail hostname's certificate into the shared certs volume (`fullchain.pem` 0644 / `privkey.pem` 0600, uid 10001) on first issuance and every renewal, and the host watcher (`mailox-cert-restart.path`, installed by `install.sh`) gracefully restarts mxwire + dovecrate so they load it — a few seconds of refused connections roughly every 60 days. `install.sh` seeds a self-signed certificate so the stack boots before DNS/ACME work; it is only a fallback until the first real certificate is issued. Without systemd, renewed certificates are still installed into the volume and take effect at the next engine restart (`docker compose restart mxwire dovecrate`).
- Check what is served: `openssl s_client -connect mail.example.com:443 -servername mail.example.com`, and for mail ports `openssl s_client -connect mail.example.com:993 -servername mail.example.com` or `openssl s_client -connect mail.example.com:587 -servername mail.example.com -starttls smtp` — issuer should be Let's Encrypt on all of them.

### SNI multi-certificate (per-domain certificates)

When several domains need their own certificates (e.g. a separate
panel hostname per tenant domain), mailox selects certificates by SNI
server name: exact host, then wildcard (`*.example.com`), then the
configured default. Two sources, explicit entries win:

```toml
[tls]
cert_dir = "/opt/mailox/certs"   # <cert_dir>/<domain>/{fullchain,privkey}.pem
default_domain = "mail.example.com"
https_enabled = false            # see below

[[tls.sni_certs]]
domain = "mail.other.example"
cert_path = "/opt/mailox/certs/mail.other.example/fullchain.pem"
key_path = "/opt/mailox/certs/mail.other.example/privkey.pem"

[[tls.sni_certs]]
domain = "*.tenant.example"
cert_path = "/opt/mailox/certs/wildcard-tenant/fullchain.pem"
key_path = "/opt/mailox/certs/wildcard-tenant/privkey.pem"
```

- `GET /api/v1/tls/sni` shows loaded names, the default, and whether
  direct HTTPS serving is on. `POST /api/v1/tls/reload` hot-reloads
  from disk/config without a restart. A configured certificate that
  cannot be read or parsed is an error, never silently skipped.
- `tls.https_enabled = true` makes mailox itself serve HTTPS on
  `server.bind_https` with SNI selection. The default compose
  deployment leaves this **off** and terminates TLS at the Traefik
  edge proxy; enable it only when mailox is the TLS endpoint.
- Mail ports (mxwire/dovecrate) present the mail hostname's
  certificate via cert-sync as described above; per-domain SNI on
  mail ports is an engine-side concern.

## Verify

```bash
dig +short mail.example.com A
dig +short example.com MX
dig +short example.com TXT
dig +short mailox._domainkey.example.com TXT
dig +short _dmarc.example.com TXT
dig +short -x 203.0.113.10
```

Then re-run the check on the panel DNS page; every row should turn ok.
