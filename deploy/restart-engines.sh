#!/usr/bin/env bash
# Restart mxwire + dovecrate after mailox provisioning regenerates
# mxwire.toml / DKIM keys. Triggered by the systemd path unit
# mailox-engine-restart.path watching /opt/mailox/config/.restart-engines
# (mailox touches that file; it has no docker socket access by design).
#
# Environment:
#   MAILOX_COMPOSE_DIR  directory holding docker-compose.yml
#                       (default: /opt/mailox-src)
#   MAILOX_ENV_FILE     compose env file (default: /opt/mailox/.env)
set -euo pipefail

COMPOSE_DIR="${MAILOX_COMPOSE_DIR:-/opt/mailox-src}"
ENV_FILE="${MAILOX_ENV_FILE:-/opt/mailox/.env}"

# Debounce: coalesce a burst of provisioning writes into one restart.
sleep 2

cd "${COMPOSE_DIR}"
args=(--env-file "${ENV_FILE}" -f docker-compose.yml)
if [[ -f docker-compose.prod.yml ]]; then
  args+=(-f docker-compose.prod.yml)
fi

# mxwire reloads routing/sender-alias/DKIM on SIGHUP and dovecrate reads
# accounts live from its DB, so a full restart (seconds of IMAP/SMTP
# refusal on every provisioning change) is unnecessary. Fall back to a
# restart only if the signal cannot be delivered.
echo "[mailox-engine-restart] SIGHUP mxwire config reload (compose dir: ${COMPOSE_DIR})"
if docker kill --signal=HUP mailox-mxwire >/dev/null 2>&1; then
  exit 0
fi
echo "[mailox-engine-restart] SIGHUP failed; restarting mxwire"
exec docker compose "${args[@]}" restart mxwire
