#!/usr/bin/env python3
"""Sync Traefik's Let's Encrypt certificate into the mail certs volume.

Traefik terminates panel HTTPS (443) and stores ACME certificates in
``acme.json`` (the ``mailox_letsencrypt`` volume). The mail engines
(mxwire: 25/465/587, dovecrate: 143/993/995/4190) instead read
``fullchain.pem`` / ``privkey.pem`` from the shared ``mailox_certs``
volume, which install.sh seeds with a self-signed certificate so the
stack can boot before DNS/ACME work.

This script closes that gap: it extracts the certificate issued for
the mail hostname from Traefik's ACME store and installs it into the
certs volume, so mail ports present the same Let's Encrypt
certificate as the panel. It runs as the ``cert-sync`` compose
sidecar (loop mode) and can also be run once by hand on the host.

Behaviour:
  * No matching certificate yet (DNS not ready, ACME pending): the
    existing files are left untouched -- the self-signed fallback
    keeps serving until first issuance.
  * Certificate unchanged: nothing is written (permissions/ownership
    are still normalised), engines are not disturbed.
  * Certificate changed (first issuance or renewal): both files are
    replaced atomically (temp file + fsync + rename in the same
    directory), ``fullchain.pem`` 0644 / ``privkey.pem`` 0600, owned
    by uid/gid 10001, and the restart flag file is touched so the
    host watcher (mailox-cert-restart.path) gracefully restarts
    mxwire + dovecrate. Engines load TLS material at startup, so a
    restart is what makes a renewed certificate take effect; this
    happens at first issuance and roughly every 60 days after.
  * Certificate/key contents are never logged.

Stdlib only; no network, no docker socket.
"""

from __future__ import annotations

import argparse
import base64
import binascii
import hashlib
import json
import os
import sys
import tempfile
import time

CERT_NAME = "fullchain.pem"
KEY_NAME = "privkey.pem"


_last_log: str | None = None


def log(msg: str) -> None:
    # Suppress identical repeats: in loop mode "no certificate yet"
    # would otherwise print every interval until DNS/ACME succeed.
    global _last_log
    if msg == _last_log:
        return
    _last_log = msg
    print(f"[mailox-cert-sync] {msg}", flush=True)


def decode_pem(value: str, markers: tuple[str, ...]) -> bytes | None:
    """Return PEM bytes from a Traefik acme.json field.

    Traefik stores base64-encoded PEM; accept raw PEM too so a
    hand-written store still works. Returns None if the result does
    not look like the expected PEM block.
    """
    if not isinstance(value, str) or not value.strip():
        return None
    text = value.strip()
    if "-----BEGIN " in text:
        data = text.encode()
    else:
        try:
            data = base64.b64decode("".join(text.split()), validate=True)
        except (binascii.Error, ValueError):
            return None
    if not any(marker.encode() in data for marker in markers):
        return None
    if not data.endswith(b"\n"):
        data += b"\n"
    return data


def find_certificate(acme: dict, hostname: str) -> tuple[bytes, bytes] | None:
    """Pick the (fullchain, privkey) PEM pair for hostname, if issued.

    The store also holds certificates for service hosts
    (mta-sts./autoconfig./autodiscover.), so match on the mail
    hostname: exact ``domain.main`` first, then ``domain.sans``.
    """
    host = hostname.strip().lower().rstrip(".")
    san_match: tuple[bytes, bytes] | None = None
    for resolver in acme.values():
        if not isinstance(resolver, dict):
            continue
        for entry in resolver.get("Certificates") or []:
            if not isinstance(entry, dict):
                continue
            domain = entry.get("domain") or {}
            main = str(domain.get("main") or "").lower().rstrip(".")
            sans = [str(s).lower().rstrip(".") for s in domain.get("sans") or []]
            if main != host and host not in sans:
                continue
            cert = decode_pem(entry.get("certificate") or "", ("BEGIN CERTIFICATE",))
            key = decode_pem(entry.get("key") or "", ("PRIVATE KEY-----",))
            if cert is None or key is None:
                log(f"certificate for {host} present but unparsable; skipping")
                continue
            if main == host:
                return cert, key
            san_match = san_match or (cert, key)
    return san_match


def read_existing(path: str) -> bytes | None:
    try:
        with open(path, "rb") as fh:
            return fh.read()
    except OSError:
        return None


def normalise(path: str, mode: int, uid: int, gid: int) -> None:
    """Best-effort chmod/chown; a non-root manual run may skip chown."""
    try:
        os.chmod(path, mode)
    except OSError as exc:
        log(f"warning: chmod {path}: {exc}")
    try:
        os.chown(path, uid, gid)
    except OSError:
        pass  # not root (manual run); ownership left as-is


def atomic_write(path: str, data: bytes, mode: int, uid: int, gid: int) -> None:
    directory = os.path.dirname(path) or "."
    fd, tmp = tempfile.mkstemp(dir=directory, prefix=".cert-sync-")
    try:
        with os.fdopen(fd, "wb") as fh:
            fh.write(data)
            fh.flush()
            os.fsync(fh.fileno())
        normalise(tmp, mode, uid, gid)
        os.replace(tmp, path)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def touch_flag(flag_file: str | None) -> None:
    if not flag_file:
        return
    try:
        os.makedirs(os.path.dirname(flag_file) or ".", exist_ok=True)
        with open(flag_file, "a"):
            pass
        os.utime(flag_file, None)
        os.chmod(flag_file, 0o644)
    except OSError as exc:
        # The certificate is already installed; it takes effect at the
        # next engine restart even if the watcher flag cannot be set.
        log(f"warning: could not touch restart flag {flag_file}: {exc}")


def sync_once(args: argparse.Namespace) -> int:
    """One sync pass. 0 = ok (incl. no LE cert yet), 1 = store error."""
    cert_path = os.path.join(args.out_dir, CERT_NAME)
    key_path = os.path.join(args.out_dir, KEY_NAME)

    try:
        with open(args.acme, "rb") as fh:
            acme = json.loads(fh.read().decode("utf-8"))
    except FileNotFoundError:
        log(f"{args.acme} not present yet; keeping existing mail certificate")
        return 0
    except (OSError, UnicodeDecodeError, json.JSONDecodeError) as exc:
        # Traefik may be mid-write; keep serving the current cert and
        # retry on the next pass rather than clobbering anything.
        log(f"cannot read ACME store ({exc}); keeping existing mail certificate")
        return 1

    found = find_certificate(acme, args.hostname)
    if found is None:
        log(
            f"no Let's Encrypt certificate for {args.hostname} in ACME store yet; "
            "keeping existing mail certificate (self-signed fallback)"
        )
        return 0
    cert, key = found

    if read_existing(cert_path) == cert and read_existing(key_path) == key:
        normalise(cert_path, 0o644, args.uid, args.gid)
        normalise(key_path, 0o600, args.uid, args.gid)
        return 0

    os.makedirs(args.out_dir, exist_ok=True)
    # Key first, then chain: the restart flag is only touched after
    # both are in place, so engines never restart onto a half pair.
    atomic_write(key_path, key, 0o600, args.uid, args.gid)
    atomic_write(cert_path, cert, 0o644, args.uid, args.gid)
    fingerprint = hashlib.sha256(cert).hexdigest()[:16]
    log(
        f"installed Let's Encrypt certificate for {args.hostname} into "
        f"{args.out_dir} (fullchain sha256:{fingerprint}...); "
        "requesting engine restart"
    )
    touch_flag(args.flag_file)
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument(
        "--acme",
        default=os.environ.get("MAILOX_ACME_JSON", "/letsencrypt/acme.json"),
        help="Traefik ACME store path (default /letsencrypt/acme.json)",
    )
    parser.add_argument(
        "--hostname",
        default=os.environ.get("MAILOX_HOSTNAME", ""),
        help="mail hostname to sync (default $MAILOX_HOSTNAME)",
    )
    parser.add_argument(
        "--out-dir",
        default=os.environ.get("MAILOX_CERTS_DIR", "/certs"),
        help="mail certs volume mount (default /certs)",
    )
    parser.add_argument(
        "--flag-file",
        default=os.environ.get(
            "MAILOX_CERT_RESTART_FLAG", "/flag/.restart-engines-tls"
        ),
        help="file touched on change for the host restart watcher",
    )
    parser.add_argument("--uid", type=int, default=10001)
    parser.add_argument("--gid", type=int, default=10001)
    parser.add_argument(
        "--interval",
        type=int,
        default=int(os.environ.get("MAILOX_CERT_SYNC_INTERVAL", "60")),
        help="loop interval seconds (default 60)",
    )
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--once", action="store_true", help="single pass, then exit")
    group.add_argument("--loop", action="store_true", help="run forever (sidecar)")
    args = parser.parse_args(argv)

    if not args.hostname:
        parser.error("--hostname or MAILOX_HOSTNAME is required")
    if args.flag_file in ("", "-"):
        args.flag_file = None

    if not args.loop:
        return sync_once(args)

    log(
        f"watching {args.acme} for {args.hostname} every {args.interval}s "
        f"-> {args.out_dir}"
    )
    while True:
        try:
            sync_once(args)
        except Exception as exc:  # keep the sidecar alive on any surprise
            log(f"sync failed ({exc!r}); will retry")
        time.sleep(max(args.interval, 5))


if __name__ == "__main__":
    sys.exit(main())
