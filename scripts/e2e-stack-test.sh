#!/usr/bin/env bash
# ==============================================================================
# Mailox 5-Binary Live Cross-Engine E2E Stack Test
# ==============================================================================
# Launches all 5 real compiled Rust binaries simultaneously on ephemeral local
# ports with isolated temporary configs and verifies real live network protocol
# behavior across the entire Mailox stack:
#   1. mxwire    (SMTP/ESMTP, STARTTLS/CHUNKING/PIPELINING/SMTPUTF8, bare-LF
#                 smuggling rejection, /healthz, /metrics)
#   2. mxshield  (/v1/health, /checkv2 ham vs phishing/BEC spam, /metrics)
#   3. dovecrate (IMAP CAPABILITY w/ CONDSTORE/QRESYNC/ACL/IDLE/MOVE, POP3 CAPA,
#                 JMAP /.well-known/jmap, /healthz, /metrics)
#   4. davbay    (/health, .well-known/caldav & carddav, OPTIONS DAV:,
#                 XXE <!DOCTYPE 400 rejection, /metrics)
#   5. mailox    (/api/v1/health, Vite /admin & /webmail + security headers,
#                 /api/v1/csrf-token, Admin API Domain/Mailbox/DKIM CRUD,
#                 /metrics)
#
# Usage:
#   ./scripts/e2e-stack-test.sh [--skip-build] [--release]
#
# Environment variables:
#   STACK_ROOT   Parent directory containing mxwire, mxshield, dovecrate,
#                davbay, and mailox repos (default: parent of this repo).
# ==============================================================================

set -euo pipefail

# Prefer rustup toolchain in $HOME/.cargo/bin over older system rustc
if [[ -d "${HOME:-}/.cargo/bin" ]]; then
  export PATH="${HOME}/.cargo/bin:${PATH}"
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MAILOX_REPO="$(cd "${SCRIPT_DIR}/.." && pwd)"
STACK_ROOT="${STACK_ROOT:-$(cd "${MAILOX_REPO}/.." && pwd)}"

SKIP_BUILD=0
BUILD_PROFILE="debug"
CARGO_BUILD_FLAGS=()

for arg in "$@"; do
  case "$arg" in
    --skip-build)
      SKIP_BUILD=1
      ;;
    --release)
      BUILD_PROFILE="release"
      CARGO_BUILD_FLAGS=(--release)
      ;;
    -h|--help)
      sed -n '2,25p' "${BASH_SOURCE[0]}"
      exit 0
      ;;
    *)
      echo "Unknown option: $arg" >&2
      exit 2
      ;;
  esac
done

for cmd in python3 curl openssl; do
  if ! command -v "$cmd" >/dev/null 2>&1; then
    echo "ERROR: required command '$cmd' not found in PATH" >&2
    exit 1
  fi
done

if [[ "$SKIP_BUILD" -eq 0 ]] && ! command -v cargo >/dev/null 2>&1; then
  echo "ERROR: 'cargo' not found in PATH (pass --skip-build to use prebuilt binaries)" >&2
  exit 1
fi

# ------------------------------------------------------------------------------
# Process tracking & guaranteed cleanup
# ------------------------------------------------------------------------------
TMP_DIR="$(mktemp -d -t mailox-e2e-XXXXXX)"
PIDS=()

cleanup() {
  local exit_code=$?
  set +e
  if [[ "${#PIDS[@]}" -gt 0 ]]; then
    for pid in "${PIDS[@]}"; do
      if kill -0 "$pid" 2>/dev/null; then
        kill -TERM "$pid" 2>/dev/null || true
      fi
    done
    sleep 0.5
    for pid in "${PIDS[@]}"; do
      if kill -0 "$pid" 2>/dev/null; then
        kill -KILL "$pid" 2>/dev/null || true
      fi
      wait "$pid" 2>/dev/null || true
    done
  fi
  if [[ -d "$TMP_DIR" ]]; then
    rm -rf "$TMP_DIR"
  fi
  exit "$exit_code"
}
trap cleanup EXIT INT TERM

# ------------------------------------------------------------------------------
# Result tracking
# ------------------------------------------------------------------------------
RESULTS_ENGINES=()
RESULTS_CHECKS=()
RESULTS_STATUS=()
RESULTS_DETAILS=()
PASS_COUNT=0
FAIL_COUNT=0

record_result() {
  local engine="$1"
  local check="$2"
  local status="$3"
  local detail="$4"
  RESULTS_ENGINES+=("$engine")
  RESULTS_CHECKS+=("$check")
  RESULTS_STATUS+=("$status")
  RESULTS_DETAILS+=("$detail")
  if [[ "$status" == "PASS" ]]; then
    PASS_COUNT=$((PASS_COUNT + 1))
    printf "  [PASS] %-10s | %-38s | %s\n" "$engine" "$check" "$detail"
  else
    FAIL_COUNT=$((FAIL_COUNT + 1))
    printf "  [FAIL] %-10s | %-38s | %s\n" "$engine" "$check" "$detail"
  fi
}

# ------------------------------------------------------------------------------
# Locate or build all 5 Rust binaries
# ------------------------------------------------------------------------------
resolve_binary() {
  local name="$1"
  local repo="${STACK_ROOT}/${name}"
  if [[ ! -d "$repo" ]]; then
    echo "ERROR: repo directory not found: $repo" >&2
    exit 1
  fi

  if [[ "$SKIP_BUILD" -eq 0 ]]; then
    echo "==> Building ${name} (${BUILD_PROFILE}) in ${repo}..." >&2
    (cd "$repo" && cargo build "${CARGO_BUILD_FLAGS[@]}" --bin "$name" >&2) || return 1
  fi

  local bin_path="${repo}/target/${BUILD_PROFILE}/${name}"
  if [[ ! -x "$bin_path" ]]; then
    if [[ "$SKIP_BUILD" -eq 1 && -x "${repo}/target/release/${name}" ]]; then
      bin_path="${repo}/target/release/${name}"
    elif [[ "$SKIP_BUILD" -eq 1 && -x "${repo}/target/debug/${name}" ]]; then
      bin_path="${repo}/target/debug/${name}"
    else
      echo "ERROR: compiled binary not found at $bin_path" >&2
      exit 1
    fi
  fi
  echo "$bin_path"
}

echo "=============================================================================="
echo " Mailox 5-Binary Live Cross-Engine E2E Stack Test"
echo " STACK_ROOT : ${STACK_ROOT}"
echo " TMP_DIR    : ${TMP_DIR}"
echo "=============================================================================="

MXWIRE_BIN="$(resolve_binary mxwire)"
MXSHIELD_BIN="$(resolve_binary mxshield)"
DOVECRATE_BIN="$(resolve_binary dovecrate)"
DAVBAY_BIN="$(resolve_binary davbay)"
MAILOX_BIN="$(resolve_binary mailox)"

# ------------------------------------------------------------------------------
# Allocate 10 ephemeral non-privileged local TCP ports
# ------------------------------------------------------------------------------
read -r \
  MXWIRE_SMTP_PORT \
  MXWIRE_OBS_PORT \
  MXSHIELD_HTTP_PORT \
  DOVECRATE_IMAP_PORT \
  DOVECRATE_POP3_PORT \
  DOVECRATE_LMTP_PORT \
  DOVECRATE_SIEVE_PORT \
  DOVECRATE_JMAP_PORT \
  DAVBAY_HTTP_PORT \
  MAILOX_HTTP_PORT \
  < <(python3 -c '
import socket
socks = []
ports = []
for _ in range(10):
    s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    s.bind(("127.0.0.1", 0))
    ports.append(str(s.getsockname()[1]))
    socks.append(s)
for s in socks:
    s.close()
print(" ".join(ports))
')

echo "==> Allocated ephemeral ports:"
echo "    mxwire    SMTP=${MXWIRE_SMTP_PORT}  OBS=${MXWIRE_OBS_PORT}"
echo "    mxshield  HTTP=${MXSHIELD_HTTP_PORT}"
echo "    dovecrate IMAP=${DOVECRATE_IMAP_PORT}  POP3=${DOVECRATE_POP3_PORT}  LMTP=${DOVECRATE_LMTP_PORT}  SIEVE=${DOVECRATE_SIEVE_PORT}  JMAP=${DOVECRATE_JMAP_PORT}"
echo "    davbay    HTTP=${DAVBAY_HTTP_PORT}"
echo "    mailox    HTTP=${MAILOX_HTTP_PORT}"

# ------------------------------------------------------------------------------
# Generate self-signed TLS cert for mxwire STARTTLS
# ------------------------------------------------------------------------------
mkdir -p "${TMP_DIR}/tls" "${TMP_DIR}/mxwire-queue" "${TMP_DIR}/dovecrate-data" "${TMP_DIR}/logs"
openssl req -x509 -newkey rsa:2048 -nodes \
  -keyout "${TMP_DIR}/tls/privkey.pem" \
  -out "${TMP_DIR}/tls/fullchain.pem" \
  -days 1 -subj "/CN=mail.e2e.local" >/dev/null 2>&1

# ------------------------------------------------------------------------------
# Write isolated temporary configs for all 5 engines
# ------------------------------------------------------------------------------
cat > "${TMP_DIR}/mxshield.toml" <<EOF
[server]
bind = "127.0.0.1:${MXSHIELD_HTTP_PORT}"
hostname = "mail.e2e.local"
max_message_bytes = 26214400

[thresholds]
add_header = 4.0
greylist = 6.0
soft_reject = 10.0
reject = 15.0

[bayes]
enabled = true
min_learns = 10
spam_weight = 5.0
ham_weight = -3.0
key_prefix = "mxshield:e2e"

[auth]
enabled = false
check_spf = false
check_dkim = false
check_dmarc = false
check_arc = false
dnsbl_zones = []
surbl_zones = []

[inspect]
enabled = true
check_magic_mismatch = true
check_ooxml_macros = true
check_ole2_macros = true
check_phishing_urls = true
max_archive_entries = 1000
max_compression_ratio = 100.0

[clamav]
enabled = false
address = "127.0.0.1:3310"
timeout_ms = 2000

[guard]
enabled = true
greylist_delay_secs = 300
greylist_expiry_secs = 86400
rate_limit_capacity = 100.0
rate_limit_refill_per_sec = 10.0
allow_ips = []
allow_domains = []
block_ips = []
block_domains = []
EOF

cat > "${TMP_DIR}/dovecrate.toml" <<EOF
[storage]
data_dir = "${TMP_DIR}/dovecrate-data"
compression = "zstd"

[imap]
enabled = true
bind = "127.0.0.1:${DOVECRATE_IMAP_PORT}"
hostname = "mail.e2e.local"

[pop3]
enabled = true
bind = "127.0.0.1:${DOVECRATE_POP3_PORT}"
hostname = "mail.e2e.local"

[lmtp]
enabled = true
bind = "127.0.0.1:${DOVECRATE_LMTP_PORT}"
hostname = "mail.e2e.local"
max_message_size = 52428800

[managesieve]
enabled = true
bind = "127.0.0.1:${DOVECRATE_SIEVE_PORT}"

[jmap]
enabled = true
bind = "127.0.0.1:${DOVECRATE_JMAP_PORT}"
base_url = "http://127.0.0.1:${DOVECRATE_JMAP_PORT}"

[[accounts]]
email = "alice@e2e.local"
password = "alice-e2e-password"
quota_bytes = 1073741824
EOF

cat > "${TMP_DIR}/mxwire.toml" <<EOF
[server]
hostname = "mail.e2e.local"
max_message_size = 26214400
max_recipients = 100
max_connections = 128
max_connections_per_ip = 64
session_timeout_secs = 60
command_timeout_secs = 30
max_line_len = 16384
bare_newline_policy = "reject"

[tls]
cert_path = "${TMP_DIR}/tls/fullchain.pem"
key_path = "${TMP_DIR}/tls/privkey.pem"

[[listeners]]
bind = "127.0.0.1:${MXWIRE_SMTP_PORT}"
mode = "start_tls"
require_auth = false
require_tls_for_auth = true

[queue]
data_dir = "${TMP_DIR}/mxwire-queue"
poll_interval_secs = 5
max_concurrency = 4
initial_retry_secs = 60
max_retry_secs = 3600
backoff_multiplier = 2.0
max_age_secs = 86400
max_attempts = 5

[outbound]
ehlo_domain = "mail.e2e.local"
connect_timeout_secs = 10
command_timeout_secs = 15
tls_level = "may"

[lmtp]
target_addr = "127.0.0.1:${DOVECRATE_LMTP_PORT}"
local_domains = ["e2e.local"]

[mxshield]
base_url = "http://127.0.0.1:${MXSHIELD_HTTP_PORT}"
timeout_secs = 5
fail_open = true

[rate_limit]
window_secs = 60
max_messages_per_ip = 200
max_messages_per_user = 200

[observability]
bind = "127.0.0.1:${MXWIRE_OBS_PORT}"

[logging]
level = "info"
EOF

cat > "${TMP_DIR}/davbay.toml" <<EOF
[server]
bind = "127.0.0.1:${DAVBAY_HTTP_PORT}"
base_path = "/dav"
max_body_bytes = 10485760
request_timeout_secs = 30

[logging]
filter = "info"
format = "pretty"

[storage]
backend = "memory"
max_connections = 4

[auth]
realm = "davbay"

[[principals]]
username = "alice"
display_name = "Alice E2E"
email = "alice@e2e.local"
password = "alice-e2e-password"
create_defaults = true
EOF

MAILOX_API_KEY="mx_e2e_bootstrap_key_2026"
cat > "${TMP_DIR}/mailox.toml" <<EOF
[server]
hostname = "mail.e2e.local"
display_name = "Mailox E2E Stack"
bind_http = "127.0.0.1:${MAILOX_HTTP_PORT}"
bind_https = "127.0.0.1:0"
public_url = "http://127.0.0.1:${MAILOX_HTTP_PORT}"
admin_email = "postmaster@e2e.local"
bootstrap_api_key = "${MAILOX_API_KEY}"

[database]
url = "postgres://mailox:mailox@127.0.0.1:5432/mailox"
max_connections = 5
min_connections = 1
connect_timeout_secs = 5

[cache]
url = "redis://127.0.0.1:6379/0"
key_prefix = "mailox:e2e"

[tls]
enabled = false
acme_enabled = false
acme_directory_url = "https://acme-v02.api.letsencrypt.org/directory"
acme_email = "postmaster@e2e.local"
cert_dir = "${TMP_DIR}/tls"
domains = ["mail.e2e.local"]
renew_before_days = 30

[guard]
enabled = true
max_failures = 10
window_secs = 600
ban_duration_secs = 3600
whitelist_cidrs = ["127.0.0.1/32", "::1/128"]

[engines.smtp]
enabled = true
bind_smtp = "127.0.0.1:${MXWIRE_SMTP_PORT}"
bind_submission = "127.0.0.1:${MXWIRE_SMTP_PORT}"
bind_submissions = "127.0.0.1:${MXWIRE_SMTP_PORT}"
max_message_size_bytes = 52428800

[engines.store]
enabled = true
bind_imap = "127.0.0.1:${DOVECRATE_IMAP_PORT}"
bind_imaps = "127.0.0.1:${DOVECRATE_IMAP_PORT}"
bind_lmtp = "127.0.0.1:${DOVECRATE_LMTP_PORT}"
bind_pop3s = "127.0.0.1:${DOVECRATE_POP3_PORT}"
bind_sieve = "127.0.0.1:${DOVECRATE_SIEVE_PORT}"
data_dir = "${TMP_DIR}/dovecrate-data"
jmap_enabled = true

[engines.spam]
enabled = true
reject_threshold = 15.0
add_header_threshold = 6.0
greylist_enabled = true

[engines.dav]
enabled = true
bind_addr = "127.0.0.1:${DAVBAY_HTTP_PORT}"

[scheduler]
health_check_interval_secs = 30
quarantine_retention_days = 14
session_cleanup_interval_secs = 300
audit_retention_days = 90
EOF

# ------------------------------------------------------------------------------
# Launch all 5 real binaries simultaneously
# ------------------------------------------------------------------------------
echo "==> Starting all 5 compiled Rust binaries..."

"$MXSHIELD_BIN" --config "${TMP_DIR}/mxshield.toml" serve \
  > "${TMP_DIR}/logs/mxshield.log" 2>&1 &
PIDS+=($!)

"$DOVECRATE_BIN" --config "${TMP_DIR}/dovecrate.toml" serve \
  > "${TMP_DIR}/logs/dovecrate.log" 2>&1 &
PIDS+=($!)

"$DAVBAY_BIN" --config "${TMP_DIR}/davbay.toml" serve \
  > "${TMP_DIR}/logs/davbay.log" 2>&1 &
PIDS+=($!)

"$MXWIRE_BIN" serve --config "${TMP_DIR}/mxwire.toml" \
  > "${TMP_DIR}/logs/mxwire.log" 2>&1 &
PIDS+=($!)

MAILOX_WEB_DIST="${MAILOX_REPO}/web/dist" \
MAILOX_BOOTSTRAP_API_KEY="${MAILOX_API_KEY}" \
  "$MAILOX_BIN" --config "${TMP_DIR}/mailox.toml" serve --in-memory \
  > "${TMP_DIR}/logs/mailox.log" 2>&1 &
PIDS+=($!)

# ------------------------------------------------------------------------------
# Wait for all 5 engines to become ready
# ------------------------------------------------------------------------------
wait_for_http() {
  local name="$1"
  local url="$2"
  local log_file="${TMP_DIR}/logs/${name}.log"
  local attempts=0
  while [[ $attempts -lt 60 ]]; do
    if curl -fsS --max-time 2 "$url" >/dev/null 2>&1; then
      return 0
    fi
    sleep 0.25
    attempts=$((attempts + 1))
  done
  echo "ERROR: ${name} failed to become ready at ${url}" >&2
  echo "--- ${name} log ---" >&2
  tail -n 40 "$log_file" >&2 || true
  exit 1
}

wait_for_tcp() {
  local name="$1"
  local port="$2"
  local log_file="${TMP_DIR}/logs/${name}.log"
  local attempts=0
  while [[ $attempts -lt 60 ]]; do
    if python3 -c "import socket; s=socket.create_connection(('127.0.0.1', ${port}), 1); s.close()" 2>/dev/null; then
      return 0
    fi
    sleep 0.25
    attempts=$((attempts + 1))
  done
  echo "ERROR: ${name} TCP port ${port} failed to open" >&2
  echo "--- ${name} log ---" >&2
  tail -n 40 "$log_file" >&2 || true
  exit 1
}

wait_for_http mxshield  "http://127.0.0.1:${MXSHIELD_HTTP_PORT}/v1/health"
wait_for_http dovecrate "http://127.0.0.1:${DOVECRATE_JMAP_PORT}/healthz"
wait_for_tcp  dovecrate "${DOVECRATE_IMAP_PORT}"
wait_for_tcp  dovecrate "${DOVECRATE_POP3_PORT}"
wait_for_http davbay    "http://127.0.0.1:${DAVBAY_HTTP_PORT}/health"
wait_for_http mxwire    "http://127.0.0.1:${MXWIRE_OBS_PORT}/healthz"
wait_for_tcp  mxwire    "${MXWIRE_SMTP_PORT}"
wait_for_http mailox    "http://127.0.0.1:${MAILOX_HTTP_PORT}/api/v1/health"

echo "==> All 5 binaries are UP and accepting live connections!"
echo ""
echo "==> Running Live Cross-Engine E2E Protocol Assertions..."

# ==============================================================================
# 1. mxwire (SMTP/ESMTP, Bare-LF Smuggling, /healthz, /metrics)
# ==============================================================================
if out=$(python3 - "${MXWIRE_SMTP_PORT}" <<'PY'
import socket, sys
port = int(sys.argv[1])
s = socket.create_connection(("127.0.0.1", port), timeout=5)
f = s.makefile("rwb", buffering=0)
banner = f.readline().decode("utf-8", errors="replace").strip()
assert banner.startswith("220 "), f"unexpected banner: {banner}"
f.write(b"EHLO e2e.local\r\n")
caps = []
while True:
    line = f.readline().decode("utf-8", errors="replace").strip()
    caps.append(line)
    if line.startswith("250 "):
        break
    assert line.startswith("250-"), f"unexpected EHLO line: {line}"
joined = " ".join(caps).upper()
required = ["STARTTLS", "CHUNKING", "PIPELINING", "8BITMIME", "SMTPUTF8"]
missing = [k for k in required if k not in joined]
assert not missing, f"missing EHLO caps {missing} in: {joined}"
f.write(b"QUIT\r\n")
f.readline()
s.close()
print("220 + EHLO caps: " + ",".join(required))
PY
); then
  record_result "mxwire" "SMTP 220 + EHLO capabilities" "PASS" "$out"
else
  record_result "mxwire" "SMTP 220 + EHLO capabilities" "FAIL" "${out:-assertion failed}"
fi

if out=$(python3 - "${MXWIRE_SMTP_PORT}" <<'PY'
import socket, sys
port = int(sys.argv[1])
s = socket.create_connection(("127.0.0.1", port), timeout=5)
f = s.makefile("rwb", buffering=0)
banner = f.readline().decode("utf-8", errors="replace").strip()
assert banner.startswith("220 "), f"banner: {banner}"
# Send bare-LF smuggling command (no CR before LF)
f.write(b"EHLO smuggle.test\n")
resp = f.readline().decode("utf-8", errors="replace").strip()
s.close()
assert resp.startswith("550"), f"expected 550 bare-LF rejection, got: {resp}"
print(resp)
PY
); then
  record_result "mxwire" "SMTP smuggling bare-LF rejection" "PASS" "$out"
else
  record_result "mxwire" "SMTP smuggling bare-LF rejection" "FAIL" "${out:-assertion failed}"
fi

if body=$(curl -fsS --max-time 5 "http://127.0.0.1:${MXWIRE_OBS_PORT}/healthz"); then
  record_result "mxwire" "HTTP /healthz" "PASS" "200 OK (${body:0:60})"
else
  record_result "mxwire" "HTTP /healthz" "FAIL" "non-200 response"
fi

if metrics=$(curl -fsS --max-time 5 "http://127.0.0.1:${MXWIRE_OBS_PORT}/metrics") && grep -q "mxwire_" <<<"$metrics"; then
  lines=$(wc -l <<<"$metrics" | tr -d ' ')
  record_result "mxwire" "Prometheus /metrics" "PASS" "200 OK (${lines} lines, mxwire_* present)"
else
  record_result "mxwire" "Prometheus /metrics" "FAIL" "missing mxwire_* metrics"
fi

# ==============================================================================
# 2. mxshield (/v1/health, /checkv2 ham & phishing/BEC spam, /metrics)
# ==============================================================================
if body=$(curl -fsS --max-time 5 "http://127.0.0.1:${MXSHIELD_HTTP_PORT}/v1/health"); then
  record_result "mxshield" "HTTP /v1/health" "PASS" "200 OK (${body:0:60})"
else
  record_result "mxshield" "HTTP /v1/health" "FAIL" "non-200 response"
fi

HAM_EML=$(printf 'From: Alice <alice@example.org>\r\nTo: Bob <bob@e2e.local>\r\nSubject: Weekly project sync notes\r\nDate: Fri, 18 Dec 2026 10:00:00 +0000\r\nMessage-ID: <ham-e2e-1@example.org>\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nHi Bob,\r\n\r\nHere are the notes from our weekly engineering sync. Let me know if you have any questions.\r\n\r\nBest,\r\nAlice\r\n')
if out=$(curl -fsS --max-time 5 -X POST \
  -H "Content-Type: message/rfc822" \
  -H "IP: 203.0.113.10" \
  -H "From: alice@example.org" \
  -H "Rcpt: bob@e2e.local" \
  --data-binary "$HAM_EML" \
  "http://127.0.0.1:${MXSHIELD_HTTP_PORT}/checkv2" | python3 -c '
import json, sys
d = json.load(sys.stdin)
action = str(d.get("action", "")).lower()
score = float(d.get("score", 999))
assert action != "reject", f"clean ham was rejected: {d}"
assert score < 6.0, f"clean ham score too high: {score} ({d})"
print(f"action={action} score={score:.2f}")
'); then
  record_result "mxshield" "/checkv2 clean ham email" "PASS" "$out"
else
  record_result "mxshield" "/checkv2 clean ham email" "FAIL" "${out:-assertion failed}"
fi

SPAM_EML=$(printf 'From: "CEO Urgent" <ceo@evil-spoof.xyz>\r\nReply-To: wire-transfer@fraud-drop.ru\r\nTo: finance@e2e.local\r\nSubject: URGENT WIRE TRANSFER REQUIRED IMMEDIATELY - VERIFY ACCOUNT NOW!!!\r\nDate: Fri, 18 Dec 2026 10:05:00 +0000\r\nMIME-Version: 1.0\r\nContent-Type: text/html; charset=utf-8\r\n\r\n<html><body><h1>URGENT ACCOUNT SUSPENDED</h1><p>Click <a href="http://198.51.100.77/login-verify-paypal.php">https://paypal.com/verify</a> immediately to send a confidential wire transfer and buy gift cards for the CEO. Enter your password now!</p><form action="http://evil-spoof.xyz/steal"><input type="password" name="pw"></form></body></html>\r\n')
if out=$(curl -fsS --max-time 5 -X POST \
  -H "Content-Type: message/rfc822" \
  -H "IP: 198.51.100.77" \
  -H "From: ceo@evil-spoof.xyz" \
  -H "Rcpt: finance@e2e.local" \
  --data-binary "$SPAM_EML" \
  "http://127.0.0.1:${MXSHIELD_HTTP_PORT}/checkv2" | python3 -c '
import json, sys
d = json.load(sys.stdin)
action = str(d.get("action", "")).lower()
score = float(d.get("score", 0))
syms = d.get("symbols", {})
sym_names = list(syms.keys()) if isinstance(syms, dict) else [str(s) for s in syms]
assert score >= 6.0, f"phishing/BEC spam score too low: {score} symbols={sym_names}"
assert len(sym_names) >= 2, f"expected >=2 spam symbols, got: {sym_names}"
print(f"action={action} score={score:.2f} symbols={len(sym_names)} ({",".join(sym_names[:4])})")
'); then
  record_result "mxshield" "/checkv2 phishing/BEC spam" "PASS" "$out"
else
  record_result "mxshield" "/checkv2 phishing/BEC spam" "FAIL" "${out:-assertion failed}"
fi

if metrics=$(curl -fsS --max-time 5 "http://127.0.0.1:${MXSHIELD_HTTP_PORT}/metrics") && grep -q "mxshield_" <<<"$metrics"; then
  lines=$(wc -l <<<"$metrics" | tr -d ' ')
  record_result "mxshield" "Prometheus /metrics" "PASS" "200 OK (${lines} lines, mxshield_* present)"
else
  record_result "mxshield" "Prometheus /metrics" "FAIL" "missing mxshield_* metrics"
fi

# ==============================================================================
# 3. dovecrate (IMAP CAPABILITY, POP3 CAPA, JMAP /.well-known/jmap, /healthz, /metrics)
# ==============================================================================
if out=$(python3 - "${DOVECRATE_IMAP_PORT}" <<'PY'
import socket, sys
port = int(sys.argv[1])
s = socket.create_connection(("127.0.0.1", port), timeout=5)
f = s.makefile("rwb", buffering=0)
banner = f.readline().decode("utf-8", errors="replace").strip()
assert banner.startswith("* OK"), f"unexpected IMAP banner: {banner}"
f.write(b"a1 CAPABILITY\r\n")
lines = []
while True:
    line = f.readline().decode("utf-8", errors="replace").strip()
    lines.append(line)
    if line.startswith("a1 "):
        break
joined = " ".join(lines).upper()
required = ["CONDSTORE", "QRESYNC", "ACL", "IDLE", "MOVE"]
missing = [k for k in required if k not in joined]
assert not missing, f"missing IMAP caps {missing} in: {joined}"
f.write(b"a2 LOGOUT\r\n")
s.close()
print("* OK + CAPABILITY: " + ",".join(required))
PY
); then
  record_result "dovecrate" "IMAP * OK + CAPABILITY" "PASS" "$out"
else
  record_result "dovecrate" "IMAP * OK + CAPABILITY" "FAIL" "${out:-assertion failed}"
fi

if out=$(python3 - "${DOVECRATE_POP3_PORT}" <<'PY'
import socket, sys
port = int(sys.argv[1])
s = socket.create_connection(("127.0.0.1", port), timeout=5)
f = s.makefile("rwb", buffering=0)
banner = f.readline().decode("utf-8", errors="replace").strip()
assert banner.startswith("+OK"), f"unexpected POP3 banner: {banner}"
f.write(b"CAPA\r\n")
first = f.readline().decode("utf-8", errors="replace").strip()
assert first.startswith("+OK"), f"unexpected CAPA response: {first}"
caps = []
while True:
    line = f.readline().decode("utf-8", errors="replace").strip()
    if line == ".":
        break
    caps.append(line)
f.write(b"QUIT\r\n")
s.close()
assert len(caps) >= 1, "empty POP3 CAPA list"
print("+OK + CAPA: " + ",".join(caps[:5]))
PY
); then
  record_result "dovecrate" "POP3 +OK + CAPA" "PASS" "$out"
else
  record_result "dovecrate" "POP3 +OK + CAPA" "FAIL" "${out:-assertion failed}"
fi

if out=$(curl -fsS --max-time 5 -u "alice@e2e.local:alice-e2e-password" \
  "http://127.0.0.1:${DOVECRATE_JMAP_PORT}/.well-known/jmap" | python3 -c '
import json, sys
d = json.load(sys.stdin)
assert "capabilities" in d and "apiUrl" in d, f"invalid JMAP session: {d}"
print("apiUrl=" + str(d["apiUrl"]) + " caps=" + str(len(d["capabilities"])))
'); then
  record_result "dovecrate" "JMAP /.well-known/jmap" "PASS" "$out"
else
  record_result "dovecrate" "JMAP /.well-known/jmap" "FAIL" "${out:-assertion failed}"
fi

if body=$(curl -fsS --max-time 5 "http://127.0.0.1:${DOVECRATE_JMAP_PORT}/healthz"); then
  record_result "dovecrate" "HTTP /healthz" "PASS" "200 OK (${body:0:60})"
else
  record_result "dovecrate" "HTTP /healthz" "FAIL" "non-200 response"
fi

if metrics=$(curl -fsS --max-time 5 "http://127.0.0.1:${DOVECRATE_JMAP_PORT}/metrics") && grep -q "dovecrate_" <<<"$metrics"; then
  lines=$(wc -l <<<"$metrics" | tr -d ' ')
  record_result "dovecrate" "Prometheus /metrics" "PASS" "200 OK (${lines} lines, dovecrate_* present)"
else
  record_result "dovecrate" "Prometheus /metrics" "FAIL" "missing dovecrate_* metrics"
fi

# ==============================================================================
# 4. davbay (/health, .well-known, OPTIONS DAV:, XXE 400, /metrics)
# ==============================================================================
if body=$(curl -fsS --max-time 5 "http://127.0.0.1:${DAVBAY_HTTP_PORT}/health") && grep -q "davbay" <<<"$body"; then
  record_result "davbay" "HTTP /health" "PASS" "200 OK (${body:0:60})"
else
  record_result "davbay" "HTTP /health" "FAIL" "unexpected /health response"
fi

cal_code=$(curl -sS -o /dev/null -w "%{http_code}" --max-time 5 "http://127.0.0.1:${DAVBAY_HTTP_PORT}/.well-known/caldav")
card_code=$(curl -sS -o /dev/null -w "%{http_code}" --max-time 5 "http://127.0.0.1:${DAVBAY_HTTP_PORT}/.well-known/carddav")
if [[ "$cal_code" =~ ^30[1278]$ && "$card_code" =~ ^30[1278]$ ]]; then
  record_result "davbay" ".well-known caldav & carddav" "PASS" "caldav=${cal_code}, carddav=${card_code}"
else
  record_result "davbay" ".well-known caldav & carddav" "FAIL" "caldav=${cal_code}, carddav=${card_code}"
fi

opts_hdrs=$(curl -sS -D - -o /dev/null --max-time 5 -X OPTIONS \
  -u "alice:alice-e2e-password" \
  "http://127.0.0.1:${DAVBAY_HTTP_PORT}/dav/" | tr -d '\r')
dav_hdr=$(grep -i '^dav:' <<<"$opts_hdrs" | head -n 1 || true)
if grep -qi "calendar-access" <<<"$dav_hdr" && grep -qi "addressbook" <<<"$dav_hdr"; then
  record_result "davbay" "OPTIONS DAV: CalDAV+CardDAV" "PASS" "$dav_hdr"
else
  record_result "davbay" "OPTIONS DAV: CalDAV+CardDAV" "FAIL" "got: ${dav_hdr:-<missing>}"
fi

XXE_BODY='<?xml version="1.0"?><!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><D:propfind xmlns:D="DAV:"><D:prop><D:displayname>&xxe;</D:displayname></D:prop></D:propfind>'
xxe_code=$(curl -sS -o /dev/null -w "%{http_code}" --max-time 5 -X PROPFIND \
  -u "alice:alice-e2e-password" \
  -H "Depth: 0" \
  -H "Content-Type: application/xml" \
  --data-binary "$XXE_BODY" \
  "http://127.0.0.1:${DAVBAY_HTTP_PORT}/dav/")
if [[ "$xxe_code" == "400" ]]; then
  record_result "davbay" "XXE <!DOCTYPE rejection" "PASS" "HTTP 400 Bad Request"
else
  record_result "davbay" "XXE <!DOCTYPE rejection" "FAIL" "expected 400, got HTTP ${xxe_code}"
fi

if metrics=$(curl -fsS --max-time 5 "http://127.0.0.1:${DAVBAY_HTTP_PORT}/metrics") && grep -q "davbay_" <<<"$metrics"; then
  lines=$(wc -l <<<"$metrics" | tr -d ' ')
  record_result "davbay" "Prometheus /metrics" "PASS" "200 OK (${lines} lines, davbay_* present)"
else
  record_result "davbay" "Prometheus /metrics" "FAIL" "missing davbay_* metrics"
fi

# ==============================================================================
# 5. mailox (/api/v1/health, Vite /admin & /webmail + sec headers, CSRF, CRUD, /metrics)
# ==============================================================================
if body=$(curl -fsS --max-time 5 "http://127.0.0.1:${MAILOX_HTTP_PORT}/api/v1/health"); then
  record_result "mailox" "HTTP /api/v1/health" "PASS" "200 OK (${body:0:60})"
else
  record_result "mailox" "HTTP /api/v1/health" "FAIL" "non-200 response"
fi

check_ui_route() {
  local route="$1"
  local label="$2"
  local hdr_file="${TMP_DIR}/ui_hdrs.txt"
  local body_file="${TMP_DIR}/ui_body.html"
  local code
  code=$(curl -sS -D "$hdr_file" -o "$body_file" -w "%{http_code}" --max-time 5 \
    "http://127.0.0.1:${MAILOX_HTTP_PORT}${route}")
  local missing=()
  grep -qi '^x-frame-options:' "$hdr_file" || missing+=("X-Frame-Options")
  grep -qi '^content-security-policy:' "$hdr_file" || missing+=("Content-Security-Policy")
  grep -qi '^x-content-type-options:' "$hdr_file" || missing+=("X-Content-Type-Options")
  if [[ "$code" == "200" && "${#missing[@]}" -eq 0 ]] && grep -qi "<html" "$body_file"; then
    record_result "mailox" "$label" "PASS" "200 OK + HTML + XFO/CSP/XCTO"
  else
    record_result "mailox" "$label" "FAIL" "code=${code} missing_hdrs=${missing[*]:-none}"
  fi
}

check_ui_route "/admin"   "Vite Admin UI (/admin) + headers"
check_ui_route "/webmail" "Vite Webmail UI (/webmail) + headers"

if out=$(curl -fsS --max-time 5 "http://127.0.0.1:${MAILOX_HTTP_PORT}/api/v1/csrf-token" | python3 -c '
import json, sys
d = json.load(sys.stdin)
tok = d.get("csrf_token") or d.get("token") or ""
assert len(tok) >= 16, f"unexpected csrf response: {d}"
print(f"token_len={len(tok)}")
'); then
  record_result "mailox" "CSRF token (/api/v1/csrf-token)" "PASS" "$out"
else
  record_result "mailox" "CSRF token (/api/v1/csrf-token)" "FAIL" "${out:-assertion failed}"
fi

# Admin API: Domain create + readback
if out=$(curl -fsS --max-time 5 -X POST \
  -H "X-API-Key: ${MAILOX_API_KEY}" \
  -H "Content-Type: application/json" \
  -d '{"domain":"e2e.example.com","description":"E2E Test Domain"}' \
  "http://127.0.0.1:${MAILOX_HTTP_PORT}/api/v1/domains" >/dev/null && \
  curl -fsS --max-time 5 -H "X-API-Key: ${MAILOX_API_KEY}" \
  "http://127.0.0.1:${MAILOX_HTTP_PORT}/api/v1/domains/e2e.example.com" | python3 -c '
import json, sys
d = json.load(sys.stdin)
assert d.get("domain") == "e2e.example.com", f"bad domain: {d}"
print("created & read back: " + d["domain"])
'); then
  record_result "mailox" "Admin API Domain create + readback" "PASS" "$out"
else
  record_result "mailox" "Admin API Domain create + readback" "FAIL" "${out:-assertion failed}"
fi

# Admin API: Mailbox create + readback
if out=$(curl -fsS --max-time 5 -X POST \
  -H "X-API-Key: ${MAILOX_API_KEY}" \
  -H "Content-Type: application/json" \
  -d '{"local_part":"alice","domain":"e2e.example.com","display_name":"Alice E2E","password":"SuperSecureE2EPassword!"}' \
  "http://127.0.0.1:${MAILOX_HTTP_PORT}/api/v1/mailboxes" >/dev/null && \
  curl -fsS --max-time 5 -H "X-API-Key: ${MAILOX_API_KEY}" \
  "http://127.0.0.1:${MAILOX_HTTP_PORT}/api/v1/mailboxes/alice@e2e.example.com" | python3 -c '
import json, sys
d = json.load(sys.stdin)
assert d.get("username") == "alice@e2e.example.com" or d.get("local_part") == "alice", f"bad mailbox: {d}"
print("created & read back: " + str(d.get("username", "alice@e2e.example.com")))
'); then
  record_result "mailox" "Admin API Mailbox create + readback" "PASS" "$out"
else
  record_result "mailox" "Admin API Mailbox create + readback" "FAIL" "${out:-assertion failed}"
fi

# Admin API: DKIM key generate + readback
if out=$(curl -fsS --max-time 5 -X POST \
  -H "X-API-Key: ${MAILOX_API_KEY}" \
  -H "Content-Type: application/json" \
  -d '{"selector":"e2e","algorithm":"ed25519"}' \
  "http://127.0.0.1:${MAILOX_HTTP_PORT}/api/v1/dkim/e2e.example.com/generate" >/dev/null && \
  curl -fsS --max-time 5 -H "X-API-Key: ${MAILOX_API_KEY}" \
  "http://127.0.0.1:${MAILOX_HTTP_PORT}/api/v1/dkim/e2e.example.com" | python3 -c '
import json, sys
keys = json.load(sys.stdin)
assert isinstance(keys, list) and len(keys) >= 1, f"expected dkim keys: {keys}"
k = keys[0]
assert k.get("selector") == "e2e" and "v=DKIM1" in str(k.get("dns_txt_record", "")), f"bad dkim key: {k}"
print("generated & read back: selector=" + k["selector"] + " alg=" + str(k.get("algorithm")))
'); then
  record_result "mailox" "Admin API DKIM generate + readback" "PASS" "$out"
else
  record_result "mailox" "Admin API DKIM generate + readback" "FAIL" "${out:-assertion failed}"
fi

if metrics=$(curl -fsS --max-time 5 "http://127.0.0.1:${MAILOX_HTTP_PORT}/metrics") && grep -q "mailox_" <<<"$metrics"; then
  lines=$(wc -l <<<"$metrics" | tr -d ' ')
  record_result "mailox" "Prometheus /metrics" "PASS" "200 OK (${lines} lines, mailox_* present)"
else
  record_result "mailox" "Prometheus /metrics" "FAIL" "missing mailox_* metrics"
fi

# ==============================================================================
# Summary Table
# ==============================================================================
echo ""
echo "=============================================================================="
printf " %-10s | %-38s | %-6s | %s\n" "ENGINE" "CHECK" "STATUS" "DETAIL"
echo "------------------------------------------------------------------------------"
for i in "${!RESULTS_CHECKS[@]}"; do
  printf " %-10s | %-38s | %-6s | %s\n" \
    "${RESULTS_ENGINES[$i]}" \
    "${RESULTS_CHECKS[$i]}" \
    "${RESULTS_STATUS[$i]}" \
    "${RESULTS_DETAILS[$i]}"
done
echo "=============================================================================="
TOTAL=$((PASS_COUNT + FAIL_COUNT))
echo " SUMMARY: ${PASS_COUNT}/${TOTAL} checks passed (${FAIL_COUNT} failed)"
echo "=============================================================================="

if [[ "$FAIL_COUNT" -ne 0 ]]; then
  exit 1
fi
exit 0
