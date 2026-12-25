# Security

## Accounts and MFA

- Passwords are hashed with Argon2id everywhere, including the mail store.
- Admin and mailbox accounts can enable **TOTP** and **WebAuthn** (passkeys/security keys). When MFA is on, mail clients use **app passwords** (revocable per device).
- Roles: super-admin (everything) and domain admin (scoped to assigned domains). Domain deletion is super-admin only.
- Change the installer-generated admin password after first login.

## Brute-force protection

Repeated failed logins (panel, IMAP, SMTP submission) feed a guard that bans offending IPs; bans are visible and removable in the panel. Behind the Traefik proxy, real client IPs are forwarded so bans hit the attacker, not the proxy.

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
