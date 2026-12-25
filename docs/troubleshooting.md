# Troubleshooting

Start with the basics:

```bash
docker compose --env-file /opt/mailox/.env -f docker-compose.yml ps
curl https://mail.example.com/healthz
docker compose --env-file /opt/mailox/.env logs --tail 50 mailox mxwire dovecrate mxshield davbay
mailox --config mailox.toml doctor
```

## Panel does not open / "site can't be reached"

- DNS: `dig +short mail.example.com A` must return your server IP. A proxied (orange-cloud) record or stale cache is the usual cause; wait for propagation or flush DNS.
- Ports 80/443 open? Proxy container healthy? `docker logs mailox-proxy`.
- Certificate warning: Let's Encrypt needs the A record pointing at the server and port 80 reachable; until then a self-signed fallback is served. If the panel shows a real certificate but mail clients still warn, check `docker logs mailox-cert-sync` (it installs the panel certificate into the certs volume) and that `mailox-cert-restart.path` is enabled (`systemctl status mailox-cert-restart.path`) so engines restart to load it; without systemd, run `docker compose restart mxwire dovecrate` once.

## Mail does not arrive

- MX record points at `mail.example.com`, and that A record is **not** proxied.
- Port 25 inbound open (firewall + provider).
- Recipient mailbox exists and is active; check quarantine and the queue.
- Sender got a bounce? Read it — `User unknown`, `Relay denied`, and policy rejects each point at a different fix.

## Mail does not leave / sits in queue

- Port 25 **outbound** blocked by the provider is the classic cause; ask for it to be unblocked.
- Check the queue's last error in the panel.
- Receiving side rejecting: fix SPF/DKIM/DMARC/PTR alignment; a PTR that does not match the hostname hurts deliverability.

## Login fails in a mail client but works in webmail

- Username must be the full email address.
- MFA on → use an app password.
- Wrong port/security: IMAP 993 SSL or 143 STARTTLS; SMTP 587 STARTTLS or 465 SSL, authentication on.

## Everything lands in spam (inbound or outbound)

- Inbound: check quarantine reasons; train Bayes with learn ham/spam; allowlist trusted senders.
- Outbound: verify SPF/DKIM/DMARC pass on a received copy, PTR matches, hostname in EHLO matches DNS, IP not on blocklists.

## Calendar/contacts 401

Mailbox must exist in the panel first (provisioning is automatic); use full address + mailbox/app password; discovery URLs are `/.well-known/caldav` and `/.well-known/carddav`.

## Still stuck

Collect: `docker compose ps`, last 50 log lines per container, `dig` output for A/MX/SPF/DKIM/DMARC/PTR, and the exact bounce/error text. That set identifies almost every mail problem.
