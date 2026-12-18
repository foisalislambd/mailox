# Mailox REST API Reference

Base URL: `/api/v1`

## Authentication

All `/api/v1/*` endpoints (except `GET /api/v1/health`) require an admin credential via either:
- `X-API-Key: <token>`
- `Authorization: Bearer <token>`

For initial bootstrapping, set `MAILOX_BOOTSTRAP_API_KEY` in the environment.

## Endpoints

### System & Observability
| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/healthz` | None | Lightweight liveness probe |
| `GET` | `/api/v1/health` | None | Full health report (PostgreSQL, Valkey, 4 engines) |
| `GET` | `/metrics` | None | Prometheus 0.0.4 text metrics |

### Domains
| Method | Path | Description |
|---|---|---|
| `GET` | `/api/v1/domains` | List all hosted domains |
| `POST` | `/api/v1/domains` | Create a domain (`{ "domain": "example.com", "description": "..." }`) |
| `GET` | `/api/v1/domains/{domain}` | Fetch a single domain |
| `DELETE` | `/api/v1/domains/{domain}` | Delete a domain and cascade its mailboxes/aliases |

### Mailboxes
| Method | Path | Description |
|---|---|---|
| `GET` | `/api/v1/mailboxes?domain=...` | List mailboxes (optional domain filter) |
| `POST` | `/api/v1/mailboxes` | Create mailbox (`local_part`, `domain`, `display_name`, `password`, `quota_bytes`) |
| `GET` | `/api/v1/mailboxes/{email}` | Fetch mailbox details (never exposes `password_hash`) |
| `DELETE` | `/api/v1/mailboxes/{email}` | Delete mailbox |

### Aliases
| Method | Path | Description |
|---|---|---|
| `GET` | `/api/v1/aliases?domain=...` | List aliases |
| `POST` | `/api/v1/aliases` | Create alias (`address`, `goto: [...]`, `domain`) |
| `DELETE` | `/api/v1/aliases/{id}` | Delete alias by UUID |

### DKIM Keys
| Method | Path | Description |
|---|---|---|
| `GET` | `/api/v1/dkim/{domain}` | List DKIM keys for a domain |
| `POST` | `/api/v1/dkim/{domain}/generate` | Generate & save Ed25519 DKIM key (`{ "selector": "mailox" }`) |

### Quarantine & Brute-Force Bans
| Method | Path | Description |
|---|---|---|
| `GET` | `/api/v1/quarantine` | List quarantined messages |
| `POST` | `/api/v1/quarantine/{id}/release` | Mark quarantined message as released |
| `DELETE` | `/api/v1/quarantine/{id}` | Permanently delete quarantined message |
| `GET` | `/api/v1/bans` | List active IP bans |
| `POST` | `/api/v1/bans` | Manually ban an IP (`ip`, `service`, `reason`, `duration_secs`) |
| `DELETE` | `/api/v1/bans/{ip}` | Unban an IP |

### Autodiscovery & ACME
| Method | Path | Description |
|---|---|---|
| `POST / GET` | `/autodiscover/autodiscover.xml` | Microsoft Outlook Autodiscover XML |
| `GET` | `/.well-known/autoconfig/mail/config-v1.1.xml` | Mozilla Thunderbird Autoconfig XML |
| `GET` | `/mobileconfig?emailaddress=...` | Apple iOS/macOS `.mobileconfig` profile |
| `GET` | `/.well-known/acme-challenge/{token}` | Let's Encrypt HTTP-01 challenge responder |
