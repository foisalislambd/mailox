#!/usr/bin/env bash
# Mailox upgrade: backup first, pull pinned release images, restart,
# health-check, and print rollback instructions on failure.
# Usage:
#   MAILOX_VERSION=v0.2.0 ./deploy/update.sh
#   ./deploy/update.sh            # uses MAILOX_VERSION from /opt/mailox/.env
set -euo pipefail

INSTALL_DIR="${MAILOX_INSTALL_DIR:-/opt/mailox}"
ENV_FILE="${MAILOX_ENV_FILE:-${INSTALL_DIR}/.env}"
COMPOSE_DIR="${MAILOX_COMPOSE_DIR:-$(pwd)}"

log() { printf '[mailox-update] %s\n' "$*"; }
err() { printf '[mailox-update] ERROR: %s\n' "$*" >&2; exit 1; }

command -v docker >/dev/null 2>&1 || err "docker is required"
[[ -f "${ENV_FILE}" ]] || err "env file not found: ${ENV_FILE} (run deploy/install.sh first)"
[[ -f "${COMPOSE_DIR}/docker-compose.yml" ]] || err "docker-compose.yml not found in ${COMPOSE_DIR}"

# shellcheck disable=SC1090
set -a; . "${ENV_FILE}"; set +a
TARGET_VERSION="${MAILOX_VERSION:-latest}"
log "Upgrading Mailox to ${TARGET_VERSION} (install dir: ${INSTALL_DIR})"

compose() {
  docker compose --env-file "${ENV_FILE}" \
    -f "${COMPOSE_DIR}/docker-compose.yml" \
    -f "${COMPOSE_DIR}/docker-compose.prod.yml" "$@"
}

# 1. Pre-upgrade backup through the running mailox container (complete:
#    state + certs + mail + DAV + config). Abort the upgrade if it fails.
log "Creating pre-upgrade backup..."
if compose ps --status running --services 2>/dev/null | grep -qx mailox; then
  compose exec -T mailox /usr/local/bin/mailox backup \
    --output "/var/lib/mailox/backups/mailox-backup-pre-upgrade-$(date -u +%Y%m%d-%H%M%S).tar.gz" \
    || err "pre-upgrade backup failed; upgrade aborted"
else
  log "WARNING: mailox container not running; skipping pre-upgrade backup"
fi

# 2. Pin the target version in .env (idempotent) and pull images.
if grep -q '^MAILOX_VERSION=' "${ENV_FILE}"; then
  sed -i.bak "s|^MAILOX_VERSION=.*|MAILOX_VERSION=${TARGET_VERSION}|" "${ENV_FILE}"
  rm -f "${ENV_FILE}.bak"
else
  echo "MAILOX_VERSION=${TARGET_VERSION}" >> "${ENV_FILE}"
fi
chmod 600 "${ENV_FILE}"

# ClamAV is default-on since 0.2.21: flip the old opt-in default so
# upgraded installs actually scan. Explicit opt-out stays possible
# with MAILOX_DISABLE_CLAMAV=1 in the environment for this run, then
# MXSHIELD_CLAMAV_ENABLED=false in .env afterwards.
if grep -q '^MXSHIELD_CLAMAV_ENABLED=false' "${ENV_FILE}" && [[ "${MAILOX_DISABLE_CLAMAV:-}" != "1" ]]; then
  log "Enabling ClamAV antivirus (default-on; set MAILOX_DISABLE_CLAMAV=1 to opt out)."
  sed -i.bak "s|^MXSHIELD_CLAMAV_ENABLED=false|MXSHIELD_CLAMAV_ENABLED=true|" "${ENV_FILE}"
  rm -f "${ENV_FILE}.bak"
  chmod 600 "${ENV_FILE}"
fi

log "Pulling images for ${TARGET_VERSION}..."
compose pull

# cert-sync flag dir (older installs predate it): create before compose
# up so the bind mount does not create a root-owned directory. The
# mailox-cert-restart systemd units come from deploy/install.sh --
# re-run it once after upgrading if they are missing, otherwise renewed
# certificates apply at the next engine restart.
mkdir -p "${INSTALL_DIR}/config/cert-sync"
touch "${INSTALL_DIR}/config/cert-sync/.restart-engines-tls"
chmod 755 "${INSTALL_DIR}/config/cert-sync" 2>/dev/null || true
chmod 644 "${INSTALL_DIR}/config/cert-sync/.restart-engines-tls" 2>/dev/null || true
chown -R 10001:10001 "${INSTALL_DIR}/config/cert-sync" 2>/dev/null || true

# ActiveSync route backfill: installs created before the EAS router
# existed have a proxy/dynamic.yml without it (install.sh regenerates
# the whole file; update.sh must not clobber operator edits, so patch
# idempotently). Traefik watches the file and reloads without restart.
DYNAMIC_YML="${INSTALL_DIR}/config/proxy/dynamic.yml"
if [[ -f "${DYNAMIC_YML}" ]] && ! grep -q 'dovecrate-eas-https' "${DYNAMIC_YML}"; then
  log "Backfilling ActiveSync (/Microsoft-Server-ActiveSync) Traefik route..."
  MAILOX_HOSTNAME="${MAILOX_HOSTNAME:-mail.example.com}" python3 - "${DYNAMIC_YML}" <<'PYEOF'
import os, pathlib, sys
path = pathlib.Path(sys.argv[1])
host = os.environ["MAILOX_HOSTNAME"]
text = path.read_text()
router = f"""    dovecrate-eas-https:
      rule: "Host(`{host}`) && (Path(`/Microsoft-Server-ActiveSync`) || Path(`/Microsoft-Server-ActiveSync/`))"
      entryPoints: ["websecure"]
      service: dovecrate
      middlewares: ["strip-eas-service-headers"]
      priority: 100
      tls:
        certResolver: letsencrypt
"""
middleware = """    strip-eas-service-headers:
      headers:
        customRequestHeaders:
          X-Dovecrate-Account: ""
          X-Service-Token: ""
          X-Davbay-Principal: ""
"""
service = """    dovecrate:
      loadBalancer:
        servers:
          - url: "http://dovecrate:8081"
"""
if "    mailox-https:" in text:
    text = text.replace("    mailox-https:", router + "    mailox-https:", 1)
if "\n  services:" in text:
    text = text.replace("\n  services:", "\n" + middleware + "  services:", 1)
if "    dovecrate:" not in text:
    text = text.rstrip("\n") + "\n" + service
path.write_text(text)
PYEOF
fi

# 3. Restart the stack (migrations run automatically on mailox start).
log "Restarting stack..."
compose up -d --remove-orphans

# 4. Health check: panel healthz through the container.
log "Waiting for mailox health..."
for attempt in $(seq 1 30); do
  if compose exec -T mailox curl -fsS http://127.0.0.1:8080/healthz >/dev/null 2>&1; then
    log "Mailox ${TARGET_VERSION} is healthy."
    compose ps
    exit 0
  fi
  sleep 2
done

err "mailox did not become healthy after upgrade. Rollback: set MAILOX_VERSION to the previous release in ${ENV_FILE}, then re-run this script; restore the pre-upgrade backup from the panel (System > Backups) or 'mailox restore --input <archive>' if data was damaged."
