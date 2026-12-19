# DNS & Deliverability Guide

Inbox placement at Gmail, Outlook/Microsoft 365, Yahoo, and enterprise gateways depends on clean DNS authentication and matching forward/reverse DNS. Replace `example.com`, `mail.example.com`, `203.0.113.10`, and `2001:db8::10` with your own values.

---

## 1. Forward & Reverse DNS (`A`, `AAAA`, `PTR`)

Publish forward records at your DNS registrar:
```dns
mail.example.com.          300 IN A     203.0.113.10
mail.example.com.          300 IN AAAA  2001:db8::10
mta-sts.example.com.       300 IN A     203.0.113.10
mta-sts.example.com.       300 IN AAAA  2001:db8::10
autoconfig.example.com.    300 IN CNAME mail.example.com.
autodiscover.example.com.  300 IN CNAME mail.example.com.
```

Configure **PTR (rDNS)** in your VPS provider's network panel so both IPv4 and IPv6 resolve back to `mail.example.com.` (**exact FCrDNS match**). Verify:
```bash
dig +short A mail.example.com
dig +short -x 203.0.113.10
```

---

## 2. Mail Exchanger (`MX`) & Sender Policy Framework (`SPF`)

```dns
example.com.               300 IN MX 10 mail.example.com.
example.com.               300 IN TXT   "v=spf1 mx -all"
```

> Use `-all` (hard fail) once all legitimate senders are listed. Keep SPF DNS lookups strictly ≤ 10 (RFC 7208).

---

## 3. DKIM (RSA-2048 + Ed25519 Dual Signing)

Mailox supports both **RSA-2048** (universal compatibility) and **Ed25519** (RFC 8463, compact modern signatures).

Generate keys via Admin Console (**Domains & DNS → Generate DKIM**) or API/CLI:
```bash
# RSA-2048 (primary compatibility key)
curl -fsS -X POST "https://mail.example.com/api/v1/dkim/example.com/generate" \
  -H "X-API-Key: $MAILOX_BOOTSTRAP_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"selector":"mailox","algorithm":"rsa2048"}'

# Ed25519 (optional secondary key on a separate selector)
curl -fsS -X POST "https://mail.example.com/api/v1/dkim/example.com/generate" \
  -H "X-API-Key: $MAILOX_BOOTSTRAP_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"selector":"mailox-ed","algorithm":"ed25519"}'
```

Publish the returned `dns_txt_record` values:
```dns
mailox._domainkey.example.com.     300 IN TXT "v=DKIM1; k=rsa; p=MIIBIjANBgkqh..."
mailox-ed._domainkey.example.com.  300 IN TXT "v=DKIM1; k=ed25519; p=MCowBQYDK2Vw..."
```

Rotate keys with zero downtime using `POST /api/v1/dkim/example.com/rotate` (publish the new selector first, then switch active signing, then retire the old TXT record after 48 hours).

---

## 4. DMARC (RFC 7489)

Start with `p=quarantine`, inspect aggregate (`rua`) reports for 2–4 weeks, then tighten to `p=reject`:
```dns
_dmarc.example.com.        300 IN TXT   "v=DMARC1; p=quarantine; sp=quarantine; adkim=s; aspf=s; rua=mailto:dmarc@example.com; ruf=mailto:dmarc@example.com; pct=100"
```

---

## 5. MTA-STS (RFC 8461) & SMTP TLS Reporting (RFC 8460)

Mailox automatically serves `https://mta-sts.example.com/.well-known/mta-sts.txt`. Ensure `mta-sts.example.com` is included in your ACME TLS domains, then publish:
```dns
_mta-sts.example.com.      300 IN TXT   "v=STSv1; id=2026121901"
_smtp._tls.example.com.    300 IN TXT   "v=TLSRPTv1; rua=mailto:tlsrpt@example.com"
```
Bump `id=` whenever you change your MTA-STS policy mode (`testing` → `enforce`).

---

## 6. DANE TLSA (RFC 6698 / RFC 7672)

Requires **DNSSEC** enabled on your domain zone. Compute the SPKI SHA-256 digest (`3 1 1` — DANE-EE, survives certificate renewals if you reuse the keypair, or update on key rotation):
```bash
openssl x509 -in /opt/mailox/certs/mail.example.com/fullchain.pem -pubkey -noout \
  | openssl pkey -pubin -outform der \
  | openssl dgst -sha256 -hex
```

Publish:
```dns
_25._tcp.mail.example.com. 300 IN TLSA  3 1 1 <64_HEX_CHAR_SHA256>
```

---

## 7. Autodiscover & Service Discovery (`SRV` — RFC 6186 / RFC 6764)

```dns
_submission._tcp.example.com.   300 IN SRV 0 1 587  mail.example.com.
_submissions._tcp.example.com.  300 IN SRV 0 1 465  mail.example.com.
_imaps._tcp.example.com.        300 IN SRV 0 1 993  mail.example.com.
_pop3s._tcp.example.com.        300 IN SRV 0 1 995  mail.example.com.
_sieve._tcp.example.com.        300 IN SRV 0 1 4190 mail.example.com.
_caldavs._tcp.example.com.      300 IN SRV 0 1 443  mail.example.com.
_carddavs._tcp.example.com.     300 IN SRV 0 1 443  mail.example.com.
_jmap._tcp.example.com.         300 IN SRV 0 1 443  mail.example.com.
```

---

## 8. Verification Checklist

```bash
# Check MX, SPF, DKIM, DMARC, MTA-STS, TLSRPT, and DANE
dig +short MX example.com
dig +short TXT example.com
dig +short TXT mailox._domainkey.example.com
dig +short TXT _dmarc.example.com
dig +short TXT _mta-sts.example.com
dig +short TXT _smtp._tls.example.com
dig +short TLSA _25._tcp.mail.example.com

# Verify MTA-STS policy endpoint and STARTTLS on port 25
curl -fsS https://mta-sts.example.com/.well-known/mta-sts.txt
openssl s_client -starttls smtp -connect mail.example.com:25 -servername mail.example.com </dev/null
```

You can also click **Re-check DNS** inside the Mailox Admin Console (**Domains & DNS**) for an instant per-domain checklist.
