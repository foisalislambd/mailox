# First setup

## 1. First admin login

Open `https://mail.example.com` and log in with the admin account created by the installer:

- Email: the `MAILOX_ADMIN_EMAIL` you installed with (for example `postmaster@example.com`)
- Password: generated into `/opt/mailox/.env` as `MAILOX_ADMIN_PASSWORD` on the server:

```bash
ssh root@your-server "grep MAILOX_ADMIN_PASSWORD /opt/mailox/.env"
```

Change the password after first login (panel settings), and enable TOTP or WebAuthn — see [Security](security.md). The bootstrap API key (`MAILOX_BOOTSTRAP_API_KEY` in the same file) is for API automation; treat it like a root password.

## 2. Add your domain

Panel → Domains → Add domain, for example `example.com`. Then open the domain's **DNS page**: it lists every record to publish, with copy buttons and a live check. Publish them at your DNS provider (see [DNS and certificates](dns-and-certificates.md)), then re-check until all rows are ok.

## 3. DKIM

Panel → domain → DKIM → Generate (Ed25519 recommended). Publish the shown TXT record at `mailox._domainkey`. Outbound mail is DKIM-signed by mxwire once the key exists; verify by sending a mail to an external account and checking its `DKIM-Signature` header / authentication results.

## 4. Create mailboxes and aliases

Panel → Mailboxes → Add mailbox: local part, domain, display name, password, quota. Provisioning is automatic — the account is created in the mail store and SMTP routing immediately, no restart or manual config.

Aliases (Panel → Aliases) forward one address to one or more mailboxes, including catch-all and domain aliases. See [Administration](administration.md).

## 5. Send and receive a test mail

1. Log in to webmail as the new mailbox, send a mail to an external address (Gmail etc.). It should arrive, ideally not in spam.
2. Reply from outside; it should land in the inbox.
3. Check authentication on the received copy: SPF, DKIM, DMARC should all pass.

If mail does not flow, see [Troubleshooting](troubleshooting.md) — most first-day problems are DNS, blocked port 25, or a proxied (orange-cloud) mail record.

## 6. Connect mail clients

Use the settings in [Mail clients](mail-clients.md), or let autoconfig/autodiscover fill them in from the email address alone.
