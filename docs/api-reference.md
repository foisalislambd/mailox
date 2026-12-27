# API reference

Base URL: `https://mail.example.com`. All API paths are under `/api/v1` unless noted. Responses are JSON.

## Authentication

Three ways in:

1. **Session cookie** — `POST /auth/login` with `{"email": "…", "password": "…"}` (admin or mailbox; TOTP code required when enrolled). Then `GET /auth/me`, `POST /auth/logout`, `POST /auth/change-password`.
2. **API key** — header `X-API-Key: <key>`. The bootstrap key is `MAILOX_BOOTSTRAP_API_KEY` in `/opt/mailox/.env`; create scoped keys in the panel for automation.
3. **OAuth2/OIDC** — for user-facing integrations.

Unauthenticated calls to protected endpoints return `401`. Domain-admin keys/sessions are scoped to their domains.

## Main endpoints

| Area | Endpoints |
| --- | --- |
| Health | `GET /healthz`, `GET /metrics` |
| Domains | `GET/POST /api/v1/domains`, `GET/PATCH/DELETE /api/v1/domains/{domain}` |
| DNS | `GET /api/v1/domains/{domain}/dns` — required records + live check status |
| DKIM | `GET/POST /api/v1/dkim/{domain}`, `POST /api/v1/dkim/{domain}/generate` |
| Mailboxes | `GET/POST /api/v1/mailboxes`, `GET/PATCH/DELETE /api/v1/mailboxes/{username}` |
| Aliases | `GET/POST /api/v1/aliases`, `DELETE /api/v1/aliases/{id}` (incl. catch-all, domain aliases, temporary aliases) |
| Queue | `GET /api/v1/mailq`, hold/release/retry/delete actions |
| Quarantine | `GET /api/v1/quarantine`, release/delete/learn actions |
| Bans | `GET/POST /api/v1/bans`, `DELETE /api/v1/bans/{ip}`, `GET /api/v1/bans/firewall` (nftables desired state for the host agent; `?format=nft` previews the ruleset) |
| Logs | `GET /api/v1/logs`, `GET /api/v1/logs/{source}?lines=N`, `GET /api/v1/logs/{source}/stream` (SSE live tail, super-admin, secrets redacted) |
| Spam settings | `GET/PUT/DELETE /api/v1/spam-settings/{mailbox-or-domain}`, `GET /api/v1/engine-contract/spam-routing` (mxshield/mxwire contract) |
| Mailbox templates | `GET/POST /api/v1/mailbox-templates`, `PUT/DELETE /api/v1/mailbox-templates/{id}`, `POST /api/v1/mailbox-templates/{id}/apply` |
| Sync jobs | `GET/POST /api/v1/sync-jobs`, `DELETE /api/v1/sync-jobs/{id}`, `POST /api/v1/sync-jobs/{id}/run`, `POST /api/v1/sync-jobs/{id}/cancel` (imapsync-style IMAP import) |
| TLS / SNI | `GET /api/v1/tls/sni`, `POST /api/v1/tls/reload` |
| External IdP | `GET /api/v1/auth/external`, `POST /api/v1/auth/ldap/login`, `GET /api/v1/auth/oidc/start`, `GET /api/v1/auth/oidc/callback` |
| OAuth2 provider | `GET /.well-known/openid-configuration`, `GET /.well-known/jwks.json`, `GET/POST /oauth2/authorize`, `POST /oauth2/token`, `GET/POST /oauth2/userinfo`, `POST /oauth2/revoke`, clients via `/api/v1/oauth2/clients` |
| App passwords | `GET/POST/DELETE /api/v1/app-passwords` |
| Settings | `GET/PATCH /api/v1/settings` |
| API keys | `GET/POST/DELETE /api/v1/api-keys` |

## Examples

```bash
KEY=…   # from /opt/mailox/.env on the server, never commit it
BASE=https://mail.example.com

# Create a domain
curl -X POST $BASE/api/v1/domains -H "X-API-Key: $KEY" -H 'Content-Type: application/json' \
  -d '{"domain":"example.com","description":"Primary domain"}'

# Required DNS records + live check
curl $BASE/api/v1/domains/example.com/dns -H "X-API-Key: $KEY"

# Generate DKIM (returns the TXT record to publish)
curl -X POST $BASE/api/v1/dkim/example.com/generate -H "X-API-Key: $KEY" \
  -H 'Content-Type: application/json' -d '{"selector":"mailox","algorithm":"ed25519"}'

# Create a mailbox (provisioned to IMAP/SMTP automatically)
curl -X POST $BASE/api/v1/mailboxes -H "X-API-Key: $KEY" -H 'Content-Type: application/json' \
  -d '{"local_part":"alice","domain":"example.com","display_name":"Alice","password":"…","quota_bytes":3221225472,"active":true}'
```

Errors return a JSON body with a message and a non-2xx status; provisioning failures return `502` and roll back, so a `201` means the mailbox really works.
