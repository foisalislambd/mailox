# Mail clients

## Settings

| Setting | Value |
| --- | --- |
| Username | full email address, e.g. `alice@example.com` |
| Password | mailbox password (or an app password) |
| IMAP server | `mail.example.com`, port **993**, SSL/TLS |
| IMAP (STARTTLS) | `mail.example.com`, port **143** |
| POP3 server | `mail.example.com`, port **995**, SSL/TLS |
| SMTP server | `mail.example.com`, port **587**, STARTTLS, authentication required |
| SMTP (implicit TLS) | `mail.example.com`, port **465**, SSL/TLS, authentication required |
| ManageSieve | `mail.example.com`, port **4190** |
| CalDAV/CardDAV | `https://mail.example.com/` (discovery via `/.well-known/caldav` and `/.well-known/carddav`) |

Use your real mail hostname instead of `mail.example.com`.

## Autoconfig / autodiscover

With the `autoconfig` and `autodiscover` DNS records published (see [DNS and certificates](dns-and-certificates.md)), Thunderbird and Outlook can set up an account from just the email address and password. Apple devices can use the `mobileconfig` profile offered by the panel.

## Per client

- **Thunderbird:** New account → enter name, email, password → it should find IMAP 993 + SMTP 587 automatically. If not, enter the table above manually.
- **Apple Mail (macOS/iOS):** Add account → Other → enter the table above. For calendar/contacts add a CalDAV/CardDAV account with server `mail.example.com`.
- **Outlook:** Add account → IMAP → incoming `mail.example.com:993` SSL, outgoing `mail.example.com:587` STARTTLS, outgoing server requires authentication, same credentials.
- **Android (K-9 / Thunderbird):** IMAP 993 SSL/TLS, SMTP 587 STARTTLS, username is the full address.

## App passwords

If the mailbox has TOTP/WebAuthn enabled, create an **app password** in the panel for each mail client instead of using the main password. App passwords can be revoked individually. See [Security](security.md).

## Certificate warnings

A warning means the mail-port certificate is still the installer's self-signed one, or the hostname in the client does not match the certificate. Fix the certificate (see [DNS and certificates](dns-and-certificates.md)) rather than telling users to accept warnings.
