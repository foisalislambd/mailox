# DNS and certificates

Mail only works when DNS is right. The panel has a **DNS page** per domain that lists every required record with copy buttons and a live check (ok / missing / mismatch) — use it as the source of truth, this guide explains what each record does.

Replace `example.com` with your domain and `203.0.113.10` with your server IP.

## Records

| Type | Name | Value | Purpose |
| --- | --- | --- | --- |
| A | `mail` | `203.0.113.10` | Mail hostname + panel. **DNS-only, never proxied** (orange cloud breaks SMTP/IMAP and certificates) |
| MX | `@` | `10 mail.example.com` | Where inbound mail is delivered |
| TXT | `@` | `v=spf1 mx -all` | SPF: only your MX may send for the domain |
| TXT | `mailox._domainkey` | `v=DKIM1; k=ed25519; p=…` | DKIM public key — exact value from the panel/API after generating a key |
| TXT | `_dmarc` | `v=DMARC1; p=quarantine; rua=mailto:dmarc@example.com; adkim=s; aspf=s` | DMARC policy + reports |
| CNAME | `autoconfig` | `mail.example.com` | Thunderbird autoconfig |
| CNAME | `autodiscover` | `mail.example.com` | Outlook autodiscover |
| SRV | `_imaps._tcp` | `0 1 993 mail.example.com` | IMAP discovery |
| SRV | `_submission._tcp` | `0 1 587 mail.example.com` | SMTP submission discovery |
| TXT | `_mta-sts` | `v=STSv1; id=…` | MTA-STS policy id (panel shows the value) |
| TXT | `_smtp._tls` | `v=TLSRPTv1; rua=mailto:tlsrpt@example.com` | TLS reporting |
| PTR | (reverse) | `mail.example.com` | Set at your VPS provider, not in DNS panel |

Notes:

- Records are added **once per domain**, not per mailbox. A second domain needs its own MX/SPF/DKIM/DMARC; the `mail` A record and PTR are shared.
- If the domain already has an SPF record, merge into one TXT record — two SPF records break SPF.
- DKIM: generate the key in the panel (or `POST /api/v1/dkim/{domain}/generate`), then publish the exact TXT value it shows. Selector is `mailox` by default.
- Start DMARC with `p=none` if you want reports first, then move to `quarantine`/`reject`.

## Certificates

- **Panel (HTTPS):** Traefik obtains and renews a Let's Encrypt certificate for the mail hostname automatically via HTTP-01. Requirements: A record points at the server, ports 80/443 open, record not proxied. Until then a self-signed fallback is served.
- **Mail ports (IMAPS/POP3S/SMTPS):** use the certificate in the shared certs volume. `install.sh` generates a self-signed one so the stack boots; replace it with a real certificate for your hostname to avoid client warnings, then restart the engines (`deploy/restart-engines.sh`).
- Check what is served: `openssl s_client -connect mail.example.com:443 -servername mail.example.com`.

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
