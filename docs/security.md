# Security

## Accounts and MFA

- Passwords are hashed with Argon2id everywhere, including the mail store.
- Admin and mailbox accounts can enable **TOTP** and **WebAuthn** (passkeys/security keys). When MFA is on, mail clients use **app passwords** (revocable per device).
- Roles: super-admin (everything) and domain admin (scoped to assigned domains). Domain deletion is super-admin only.
- Change the installer-generated admin password after first login.
- External identity providers (LDAP/AD, Keycloak/OIDC) and mailox's own OAuth2/OIDC provider are documented in [Identity](identity.md). External login never creates admins.

## Brute-force protection

Repeated failed logins (panel, IMAP, SMTP submission) feed a guard that bans offending IPs; bans are visible and removable in the panel. Behind the Traefik proxy, real client IPs are forwarded so bans hit the attacker, not the proxy.

### Firewall bans (nftables, optional)

Panel/API bans can also be enforced at the host firewall, Mailcow
netfilter-style. Mailox itself never touches nftables (it runs
unprivileged); a small host agent applies the desired state:

1. Set `guard.firewall_enabled = true` (env `MAILOX_FIREWALL_ENABLED=1`).
   Make sure your own IP is in `guard.whitelist_cidrs` first —
   whitelisted and loopback addresses are never firewalled.
2. Create a **read-only** admin API key for the agent.
3. On the host: install `deploy/mailox-fail2ban-agent.py` to
   `/opt/mailox/`, write `/etc/mailox/fail2ban-agent.env` (mode 600)
   with `MAILOX_API_URL=https://mail.example.com` and
   `MAILOX_API_KEY=…`, then enable
   `deploy/systemd/mailox-fail2ban-agent.timer` (syncs every 30 s).

The agent is dry-run by default (`--apply` to enforce), validates
every value before calling `nft`, checks with `nft -c` first, and only
ever creates/replaces/deletes its **own** table (`inet mailox`,
configurable via `guard.firewall_table`). Banned elements carry
timeouts matching ban expiry, so a stopped agent cannot leave
permanent bans. Default dropped ports are the mail ports
(25/465/587/143/993/995/4190); add 80/443 in `guard.firewall_ports`
only if you also want panel lockout. Preview the exact ruleset with
`GET /api/v1/bans/firewall?format=nft`. Disabling
`guard.firewall_enabled` makes the agent remove its table.

### Log viewer

Super-admins can tail configured log files from the panel
(System → Logs, live tail with pause/filter/download) or the API
(`GET /api/v1/logs`, `GET /api/v1/logs/{source}`,
`GET /api/v1/logs/{source}/stream` as Server-Sent Events). Only files
listed in `logs.sources` are readable, and every line is
secret-redacted (passwords, tokens, API keys, Argon2 hashes, private
keys) before it leaves the process.

## TLS

- Panel: Let's Encrypt via Traefik, HTTP redirects to HTTPS, HSTS-friendly headers.
- Mail: STARTTLS on 587/143, implicit TLS on 465/993/995, presenting the same Let's Encrypt certificate as the panel — the `cert-sync` sidecar copies it from Traefik's ACME store into the certs volume on issuance/renewal and the engines restart to load it. The installer's self-signed certificate is only a fallback until first issuance.
- Outbound: TLS policy, MTA-STS and TLS-RPT supported; DANE where DNSSEC is available.

## Secrets

- All generated secrets live in `/opt/mailox/.env` (mode 600) and generated config files (mode 600). Never commit them, paste them in chat/issues, or bake them into images.
- The bootstrap API key is root-equivalent. Rotate it if it may have leaked; prefer scoped API keys for automation.
- DKIM private keys are stored mode 600 and rendered into engine config only.

## Hardening checklist

- [ ] Admin password changed, MFA on
- [ ] DNS complete: SPF, DKIM, DMARC (move to `p=reject` when confident), PTR matches hostname
- [ ] Real certificates on panel and mail ports, no client warnings
- [ ] Port 25 outbound open, no open relay (test: unauthenticated relay attempt must be rejected)
- [ ] Backups scheduled and a restore tested ([Backup and restore](backup-restore.md))
- [ ] Updates applied regularly ([Upgrading](upgrading.md))
- [ ] Server SSH key-only, firewall limited to the mail/panel ports
