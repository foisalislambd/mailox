# Identity: OAuth2/OIDC provider and external IdP login

Mailox works on both sides of federation:

1. **As an OAuth2/OIDC provider** — other apps sign users in with
   their mailox account.
2. **As a relying party** — users sign in to mailox with an external
   LDAP/AD directory or OIDC provider (Keycloak, Authentik, Entra ID…).

Both are off/inert until configured; local admin/mailbox passwords,
TOTP, WebAuthn, and app passwords keep working either way.

## Mailox as OAuth2/OIDC provider

Endpoints (issuer = `server.public_url`):

| Endpoint | Purpose |
| --- | --- |
| `GET /.well-known/openid-configuration` | OIDC discovery |
| `GET /.well-known/jwks.json` | ID-token signing keys (EdDSA) |
| `GET /oauth2/authorize` | Browser flow: redirects to panel login if needed, then back to the client's registered `redirect_uri` with `code` + `state` |
| `POST /oauth2/authorize` | JSON variant used by the panel |
| `POST /oauth2/token` | `authorization_code` + `refresh_token` grants; form-encoded (RFC 6749) or JSON; `client_secret_post`, `client_secret_basic`, or public client + PKCE |
| `GET/POST /oauth2/userinfo` | Scope-gated claims (`sub`; `email` with the email scope; `name`/`preferred_username` with profile) |
| `POST /oauth2/revoke` | RFC 7009 revocation (form or JSON) |

Rules enforced server-side:

- Authorization codes live 5 minutes, are single-use, and are bound to
  client, redirect URI, scope subset, and PKCE challenge.
- Public clients (no secret) **must** use PKCE (S256 or plain);
  confidential clients must present their secret.
- Refresh tokens **rotate**: each use revokes the presented token and
  issues a replacement; reuse of a rotated token fails.
- Scopes: `openid`, `profile`, `email`. Requested scopes must be a
  subset of the client's allowed scopes.
- Grants cannot be authorized while impersonating a mailbox
  ("login as user") or with a read-only API key.

Clients are managed by super-admins: `GET/POST /api/v1/oauth2/clients`,
`DELETE /api/v1/oauth2/clients/{client_id}`. The client secret is shown
once at creation and stored only as a hash.

### Signing key persistence

Set `oauth2.signing_key_path` (env `MAILOX_OIDC_SIGNING_KEY_PATH`) to a
file on persistent storage. The Ed25519 seed is created mode 0600 on
first boot and reused afterwards, so the JWKS and issued ID tokens
survive restarts. Without it, an ephemeral key is generated per boot
(with a startup warning) and ID tokens stop verifying after a restart.

Token lifetimes: `oauth2.access_token_ttl_secs` (default 3600),
`oauth2.refresh_token_ttl_days` (default 30, per rotated token).

## External IdP login

`GET /api/v1/auth/external` reports which providers are enabled (the
login page uses it to show the right buttons).

### LDAP / Active Directory

```toml
[identity.ldap]
enabled = true
url = "ldaps://ldap.example.com:636"   # or ldap:// on a trusted network
ca_cert_path = "/opt/mailox/config/ldap-ca.pem"  # required for ldaps://
bind_dn = "cn=mailox,ou=service,dc=example,dc=com"
# password via MAILOX_LDAP_BIND_PASSWORD env
base_dn = "ou=people,dc=example,dc=com"
user_filter = "(|(mail={username})(uid={username})(sAMAccountName={username}))"
admin_group_dn = "cn=mail-admins,ou=groups,dc=example,dc=com"
auto_create_mailbox = false
allowed_domains = ["example.com"]
```

Login: `POST /api/v1/auth/ldap/login` with
`{"username": "...", "password": "...", "totp_code": "..."}`.
Flow: service-account search (filter value RFC 4515-escaped), then a
user bind with the supplied password. Empty passwords are rejected
before any bind. Alternatively set `user_dn_template =
"uid={username},ou=people,dc=example,dc=com"` for direct-bind mode
(no service account; attributes are read from the user's own entry).

Limits: simple bind only — no StartTLS (use `ldaps://`), no SASL, no
referral chasing, no paging. `ldap://` sends bind passwords
unencrypted; use it only on a trusted network segment.

### OIDC (Keycloak, Authentik, …)

```toml
[identity.oidc]
enabled = true
issuer = "https://idp.example.com/realms/mail"
client_id = "mailox"
# secret via MAILOX_OIDC_LOGIN_CLIENT_SECRET env
# redirect_uri defaults to <public_url>/api/v1/auth/oidc/callback
scopes = "openid profile email"
groups_claim = "groups"
admin_group = "mail-admins"
auto_create_mailbox = false
allowed_domains = ["example.com"]
```

Register the redirect URI above in the IdP. Browsers start at
`GET /api/v1/auth/oidc/start` (Authorization Code + PKCE S256, state
and nonce checked). ID tokens are verified against the issuer JWKS
(RS256, ES256, EdDSA) with issuer/audience/expiry/nonce checks; an
explicitly unverified `email` claim is rejected. On success the
browser is redirected to `/` with a normal mailox session cookie.

### Account mapping (both providers)

- The external email must match an existing active **mailbox**, or an
  existing active **admin** when the identity is admin-eligible
  (LDAP `admin_group_dn` membership, OIDC `admin_group` membership or
  `admin_emails` list). External login never creates admins and never
  grants admin rights by itself.
- `allowed_domains` (when non-empty) restricts which email domains may
  sign in externally at all.
- `auto_create_mailbox = true` creates the mailbox on first login for
  hosted, allowlisted domains, with a random local password nobody
  knows. The user signs in through the IdP and creates **app
  passwords** in the panel for IMAP/SMTP clients.
- Local TOTP is still enforced on LDAP login when enrolled. OIDC login
  relies on the IdP's MFA.
- Fail2ban applies to LDAP login like local login. Every external
  login and auto-created mailbox is audit-logged.
