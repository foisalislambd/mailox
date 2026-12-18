# Mailox Configuration Reference

Mailox reads configuration from a TOML file (`--config mailox.toml` or `MAILOX_CONFIG`) and applies environment variable overrides on top. See [`mailox.example.toml`](../mailox.example.toml) for a complete template.

## Environment Variable Overrides

| Variable | Config Field | Description |
|---|---|---|
| `MAILOX_CONFIG` | — | Path to TOML configuration file |
| `MAILOX_HOSTNAME` | `server.hostname` | Primary FQDN (e.g. `mail.example.com`) |
| `MAILOX_BIND_HTTP` | `server.bind_http` | HTTP listen address (default `0.0.0.0:8080`) |
| `MAILOX_PUBLIC_URL` | `server.public_url` | Public HTTPS URL |
| `MAILOX_DATABASE_URL` | `database.url` | PostgreSQL connection URI |
| `MAILOX_CACHE_URL` | `cache.url` | Valkey / Redis connection URI |
| `MAILOX_BOOTSTRAP_API_KEY` | `server.bootstrap_api_key` | Initial admin API key for provisioning |
| `RUST_LOG` | — | Tracing log filter (e.g. `info`, `mailox_api=debug`) |

## Sections

- **`[server]`**: Hostname, display name, HTTP/HTTPS bind addresses, public URL, admin email.
- **`[database]`**: PostgreSQL URL, pool min/max connections, connect timeout.
- **`[cache]`**: Valkey/Redis URL and key prefix.
- **`[tls]`**: TLS toggle, ACME directory URL, email, certificate directory, managed domains, renewal window (`renew_before_days`).
- **`[guard]`**: Brute-force max failures, sliding window seconds, ban duration seconds, CIDR whitelist.
- **`[engines.smtp]` / `[engines.store]` / `[engines.spam]` / `[engines.dav]`**: Bind ports, quotas, spam thresholds, optional `clamd_address`.
- **`[scheduler]`**: Health probe interval, quarantine retention days, session cleanup interval.
