# Mail, Calendar & Contacts Client Setup Guide

Mailox supports automatic discovery (Outlook Autodiscover, Thunderbird Autoconfig, Apple `.mobileconfig`, and RFC 6186/6764 `SRV` records) as well as manual configuration for every standard mail and groupware client.

---

## 1. Universal Connection Settings

Replace `mail.example.com` and `alice@example.com` with your server hostname and mailbox address.

| Protocol | Hostname | Port | Security | Username |
| --- | --- | --- | --- | --- |
| **IMAP** (recommended) | `mail.example.com` | `993` | SSL/TLS (Implicit) | `alice@example.com` |
| **IMAP** (STARTTLS) | `mail.example.com` | `143` | STARTTLS | `alice@example.com` |
| **SMTP Submission** (recommended) | `mail.example.com` | `465` | SSL/TLS (Implicit) | `alice@example.com` |
| **SMTP Submission** (STARTTLS) | `mail.example.com` | `587` | STARTTLS | `alice@example.com` |
| **POP3S** | `mail.example.com` | `995` | SSL/TLS (Implicit) | `alice@example.com` |
| **ManageSieve** | `mail.example.com` | `4190` | STARTTLS | `alice@example.com` |
| **JMAP** | `https://mail.example.com/.well-known/jmap` | `443` | HTTPS | `alice@example.com` |
| **CalDAV** | `https://mail.example.com/.well-known/caldav` | `443` | HTTPS | `alice@example.com` |
| **CardDAV** | `https://mail.example.com/.well-known/carddav` | `443` | HTTPS | `alice@example.com` |

---

## 2. Two-Factor Authentication (2FA) & App Passwords

When **TOTP** or **WebAuthn** 2FA is enabled on a mailbox:
- **Webmail / Admin Console:** Sign in with your mailbox password + 2FA code/security key.
- **Native IMAP / SMTP / POP3 / CalDAV / CardDAV / JMAP clients:** Create a dedicated **App Password** in Mailox (**Access & Security → App Passwords** or `POST /api/v1/app-passwords`), scoped to the exact protocols needed (`imap`, `smtp`, `dav`, `sieve`), and paste that token as the client password. Revoke per-device App Passwords anytime without changing your main password.

---

## 3. Client-Specific Instructions

### Apple Mail, Calendar & Contacts (macOS / iOS / iPadOS)
- **One-Click Profile (Recommended):** Open Safari on your Apple device and visit:
  ```text
  https://mail.example.com/mobileconfig?emailaddress=alice@example.com
  ```
  Download and install the profile in **Settings → Profile Downloaded** (iOS) or **System Settings → Privacy & Security → Profiles** (macOS). This configures IMAPS, SMTPS, CalDAV, and CardDAV in one step.
- **Manual:** Add **Other Mail Account** (`mail.example.com`, IMAPS `993`, SMTPS `465`), then add **CalDAV** (`https://mail.example.com/.well-known/caldav`) and **CardDAV** (`https://mail.example.com/.well-known/carddav`).

### Mozilla Thunderbird
1. Go to **Account Settings → Account Actions → Add Mail Account**.
2. Enter your name, `alice@example.com`, and password (or App Password).
3. Thunderbird automatically queries `https://mail.example.com/.well-known/autoconfig/mail/config-v1.1.xml` and fills in IMAPS (`993`) and SMTPS (`465`).
4. For Calendar/Contacts: **New Calendar → On the Network** → `https://mail.example.com/.well-known/caldav`; **Address Book → Add CardDAV Address Book** → `https://mail.example.com/.well-known/carddav`.

### Microsoft Outlook (Desktop & Mobile)
1. Add a new account and enter `alice@example.com`.
2. Outlook queries `https://autodiscover.example.com/autodiscover/autodiscover.xml` automatically.
3. If configuring manually, choose **IMAP** and enter `mail.example.com` with IMAP `993` (SSL/TLS) and SMTP `587` (STARTTLS) or `465` (SSL/TLS).

### Android (DAVx⁵ for Calendar & Contacts)
1. Install **DAVx⁵** (F-Droid or Google Play).
2. Tap **+ → Login with URL and user name**.
3. Base URL: `https://mail.example.com`, User name: `alice@example.com`, Password: your mailbox password (or `dav`-scoped App Password).
4. DAVx⁵ discovers both CalDAV and CardDAV collections via `/.well-known/caldav` and `/.well-known/carddav`.

### JMAP Clients & Built-in Webmail
- **Built-in Webmail:** Visit `https://mail.example.com/webmail` for the 3-pane JMAP inbox, Calendar (`/calendar`), and Contacts (`/contacts`).
- **Third-Party JMAP Clients:** Point the client at `https://mail.example.com/.well-known/jmap` and authenticate with your mailbox email and App Password (or OAuth2/OIDC token).
