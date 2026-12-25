# Webmail, calendar, contacts

## Webmail

Webmail is part of the panel at `https://mail.example.com` — log in with a mailbox address and password (admins log in with the admin account and get the admin console).

Features: folder list, read/search, compose with Cc/Bcc, drafts, threading, attachments, sieve filter and vacation settings, app passwords, TOTP/WebAuthn enrollment. It talks to the mail store over JMAP, so what you see is the real mailbox — no separate copy.

Attachments: attach files in compose by picker, drag-and-drop, or paste (up to 10 files, 25 MiB total per message; the server rejects any single file over 25 MiB). Files upload with per-file progress when you send or save a draft, and are stored as blobs in the mail store. Received attachments can be downloaded from the message reader; image attachments also get an inline preview. The effective message-size limit still applies (25 MiB raw message, about 18.7 MB of binary attachment after base64 encoding).

## Calendar and contacts (CalDAV/CardDAV)

davbay serves CalDAV and CardDAV for every mailbox:

- Discovery: `https://mail.example.com/.well-known/caldav` and `/.well-known/carddav`
- Username: full email address; password: mailbox or app password
- Panel calendar/contacts views use the same DAV data as external clients, so events and contacts stay in sync.

Client setup:

- **Apple:** Settings → Calendar/Contacts → Add account → Other → CalDAV/CardDAV, server `mail.example.com`.
- **Thunderbird:** New calendar → On the network → CalDAV, location `https://mail.example.com/`; address book → CardDAV similarly.
- **Android:** use a DAV sync app (e.g. DAVx5) with base URL `https://mail.example.com/`.

## Troubleshooting

- `401` from DAV usually means the account was not provisioned yet or the password is wrong — create the mailbox in the panel first (provisioning is automatic), and use an app password if MFA is on.
- Calendar/contacts empty in the panel but present in a client (or the reverse) usually means the client connected to a different server/account — check the username is the full address.
