#!/usr/bin/env bash
# Gracefully restart mxwire + dovecrate after cert-sync installs a new
# Let's Encrypt certificate into the shared certs volume (first
# issuance or renewal). Triggered by the systemd path unit
# mailox-cert-restart.path watching
# /opt/mailox/config/cert-sync/.restart-engines-tls (the cert-sync
# sidecar touches that file; it has no docker socket access by design).
#
# Engines load TLS material at startup, so unlike provisioning changes
# (deploy/restart-engines.sh, SIGHUP) a certificate change needs a real
# restart. That is a few seconds of refused SMTP/IMAP connections,
# roughly every 60 days at renewal.
#
# Environment:
#   MAILOX_COMPOSE_DIR  directory holding docker-compose.yml
#                       (default: /opt/mailox-src)
#   MAILOX_ENV_FILE     compose env file (default: /opt/mailox/.env)
set -euo pipefail

COMPOSE_DIR="${MAILOX_COMPOSE_DIR:-/opt/mailox-src}"
ENV_FILE="${MAILOX_ENV_FILE:-/opt/mailox/.env}"

# Debounce: cert-sync writes key+chain before touching the flag, but
# coalesce any burst into one restart anyway.
sleep 2

cd "${COMPOSE_DIR}"
args=(--env-file "${ENV_FILE}" -f docker-compose.yml)
if [[ -f docker-compose.prod.yml ]]; then
  args+=(-f docker-compose.prod.yml)
fi

echo "[mailox-cert-restart] restarting mxwire + dovecrate to load new mail TLS certificate (compose dir: ${COMPOSE_DIR})"
docker compose "${args[@]}" restart mxwire dovecrate

# Wait for both engines to report healthy so the journal shows the
# outcome; a slow start is logged, not treated as a failed restart.
for container in mailox-mxwire mailox-dovecrate; do
  for _ in $(seq 1 30); do
    status="$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "${container}" 2>/dev/null || echo unknown)"
    [[ "${status}" == "healthy" || "${status}" == "running" ]] && break
    sleep 2
  done
  echo "[mailox-cert-restart] ${container}: ${status:-unknown}"
done
