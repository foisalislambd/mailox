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

echo "[mailox-engine-restart] restarting mxwire dovecrate (compose dir: ${COMPOSE_DIR})"
exec docker compose "${args[@]}" restart mxwire dovecrate
