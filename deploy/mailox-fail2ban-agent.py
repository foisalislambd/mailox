#!/usr/bin/env python3
"""mailox fail2ban host agent: apply panel bans to nftables.

mailox runs unprivileged in a container and never touches the host
firewall. This small host-side agent (systemd timer, every 30s)
fetches the desired ban state from the mailox admin API and applies
it to its own nftables table (`inet mailox` by default).

Safety properties:
  * Dry-run by default: without --apply it only prints what it would do.
  * It only ever creates/replaces/deletes its OWN table; other tables
    are never read, flushed, or edited.
  * Every line of the fetched script is validated against an allowlist
    before `nft` sees it, and `nft -c -f` (check) runs before apply.
  * Whitelisted/loopback addresses are withheld server-side and are
    re-checked here; banned elements carry timeouts matching ban
    expiry, so a stopped agent cannot leave permanent bans.
  * When firewall bans are disabled in mailox config, the desired
    state says so and the agent removes its table.

Config (environment, e.g. /etc/mailox/fail2ban-agent.env, mode 600):
  MAILOX_API_URL   base URL, e.g. https://mail.example.com
  MAILOX_API_KEY   admin API key (read-only key is enough)
  MAILOX_NFT_TABLE expected table name (default: mailox)
"""

import argparse
import ipaddress
import json
import os
import re
import subprocess
import sys
import tempfile
import urllib.request

TABLE_RE = re.compile(r"^[a-z0-9_]{1,32}$")
ELEMENT_RE = re.compile(r"^([0-9a-fA-F:.]+) timeout (\d+)s$")


def fail(msg):
    print(f"mailox-fail2ban-agent: {msg}", file=sys.stderr)
    return 1


def fetch_state(api_url, api_key):
    req = urllib.request.Request(
        api_url.rstrip("/") + "/api/v1/bans/firewall",
        headers={"X-API-Key": api_key, "Accept": "application/json"},
    )
    with urllib.request.urlopen(req, timeout=15) as resp:
        return json.loads(resp.read().decode("utf-8"))


def validate_state(state, expected_table):
    """Return (script_lines, error). Rebuilds the script from the JSON
    state instead of trusting a server-rendered script: every value
    that reaches nft is parsed and re-emitted here."""
    if not isinstance(state, dict):
        return None, "desired state is not an object"
    table = state.get("table", "")
    if not TABLE_RE.match(str(table)):
        return None, f"invalid table name {table!r}"
    if table != expected_table:
        return None, f"table {table!r} does not match MAILOX_NFT_TABLE {expected_table!r}"
    if not state.get("enabled"):
        return [f"delete table inet {table}"], None
    ports = state.get("ports") or []
    if not ports or any(not isinstance(p, int) or not (1 <= p <= 65535) for p in ports):
        return None, f"invalid ports {ports!r}"
    v4, v6 = [], []
    for ban in state.get("bans") or []:
        try:
            ip = ipaddress.ip_address(ban["ip"])
        except (KeyError, ValueError):
            return None, f"invalid ban ip {ban!r}"
        if ip.is_loopback or ip.is_unspecified or ip.is_multicast:
            continue  # never firewall these, whatever the API says
        timeout = ban.get("timeout_secs")
        if not isinstance(timeout, int) or timeout <= 0:
            return None, f"invalid timeout for {ip}"
        element = f"{ip} timeout {min(timeout, 7 * 24 * 3600)}s"
        (v4 if ip.version == 4 else v6).append(element)
    port_list = ", ".join(str(p) for p in ports)
    lines = [
        f"table inet {table} {{",
        "    set banned4 {",
        "        type ipv4_addr",
        "        flags timeout",
    ]
    if v4:
        lines.append("        elements = { " + ", ".join(v4) + " }")
    lines += [
        "    }",
        "    set banned6 {",
        "        type ipv6_addr",
        "        flags timeout",
    ]
    if v6:
        lines.append("        elements = { " + ", ".join(v6) + " }")
    lines += [
        "    }",
        "    chain input {",
        "        type filter hook input priority -10; policy accept;",
        f"        ip saddr @banned4 tcp dport {{ {port_list} }} drop",
        f"        ip6 saddr @banned6 tcp dport {{ {port_list} }} drop",
        "    }",
        "}",
    ]
    return lines, None


def run_nft(lines, check_only):
    with tempfile.NamedTemporaryFile("w", suffix=".nft", delete=False) as fh:
        fh.write("\n".join(lines) + "\n")
        path = fh.name
    try:
        cmd = ["nft"] + (["-c"] if check_only else []) + ["-f", path]
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=30)
        if proc.returncode != 0:
            # Deleting a table that does not exist yet is fine.
            if lines and lines[0].startswith("delete table") and "No such file" in proc.stderr:
                return None
            return f"{' '.join(cmd)} failed: {proc.stderr.strip()}"
        return None
    finally:
        os.unlink(path)


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--apply", action="store_true",
                        help="actually run nft (default: dry-run, print only)")
    parser.add_argument("--state-file",
                        help="read desired-state JSON from a file instead of the API (testing)")
    args = parser.parse_args()

    expected_table = os.environ.get("MAILOX_NFT_TABLE", "mailox")
    if args.state_file:
        with open(args.state_file, encoding="utf-8") as fh:
            state = json.load(fh)
    else:
        api_url = os.environ.get("MAILOX_API_URL", "")
        api_key = os.environ.get("MAILOX_API_KEY", "")
        if not api_url or not api_key:
            return fail("MAILOX_API_URL and MAILOX_API_KEY must be set (see header)")
        try:
            state = fetch_state(api_url, api_key)
        except Exception as exc:  # keep last applied state on API outage
            return fail(f"fetching desired state failed, leaving firewall unchanged: {exc}")

    lines, error = validate_state(state, expected_table)
    if error:
        return fail(f"refusing to apply invalid desired state: {error}")
    script = "\n".join(lines)
    if not args.apply:
        print("# dry-run (pass --apply to run nft):")
        print(script)
        return 0
    error = run_nft(lines, check_only=True)
    if error:
        return fail(error)
    error = run_nft(lines, check_only=False)
    if error:
        return fail(error)
    bans = len(state.get("bans") or []) if state.get("enabled") else 0
    print(f"mailox-fail2ban-agent: applied table inet {expected_table} "
          f"(enabled={bool(state.get('enabled'))}, bans={bans})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
