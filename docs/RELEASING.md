# Releasing Mailox (`VERSION.md` Pipeline)

All five Mailox repositories—**`mailox`**, **`mxwire`**, **`mxshield`**, **`dovecrate`**, and **`davbay`**—use an identical, automated **strict-semver `VERSION.md` release system** in `.github/workflows/release.yml`.

---

## 1. How the `VERSION.md` Gate Works

1. Every repository has a root `VERSION.md` file whose first non-empty line is a strict `X.Y.Z` semantic version (for example `0.1.0`).
2. `VERSION.md` **must** match the Rust version in `Cargo.toml` (`[workspace.package].version` or `[package].version`). CI fails fast if they drift.
3. On every push to `main` (or manual `workflow_dispatch`), `.github/workflows/release.yml` runs the `check-version` job:
   - Fetches all git tags (`fetch-depth: 0`) and finds the highest existing `vX.Y.Z` tag (defaulting to `v0.0.0` before the first release).
   - Compares `(major, minor, patch)` tuples strictly:
     - **`VERSION.md <= latest_tag`:** Prints:
       ```text
       Skipping release: VERSION.md (0.1.0) is <= latest released version (v0.1.0). Bump VERSION.md to trigger a release.
       ```
       and exits `0` cleanly—**no tag, no Docker push, no GitHub Release**. Normal commits to `main` never accidentally re-release or fail!
     - **`VERSION.md > latest_tag`:** Approves the release and triggers the `release` job.

---

## 2. What the `release` Job Publishes

When `VERSION.md > latest_tag`, `.github/workflows/release.yml` automatically:

1. **Runs the Full Quality Gate:**
   - Frontend (`mailox` only): `cd web && npm ci && npx tsc --noEmit && npm run build`
   - Rust: `cargo fmt --all -- --check`, `cargo clippy --workspace --all-targets -- -D warnings`, `cargo test --workspace`, and `python3 tools/check.py --all`
2. **Builds & Packages the Release Binary:**
   - Compiles `--release --locked` and strips the binary.
   - Packages `mailox-vX.Y.Z-linux-x86_64.tar.gz` (including `web/dist`, `mailox.example.toml`, `README.md`, `LICENSE`, `VERSION.md`) and `SHA256SUMS.txt`.
3. **Publishes Container Images to GHCR:**
   - `ghcr.io/foisalislambd/mailox:vX.Y.Z` (immutable exact version)
   - `ghcr.io/foisalislambd/mailox:X.Y` (rolling minor tag)
   - `ghcr.io/foisalislambd/mailox:latest`
4. **Publishes Workspace Crates to crates.io (Trusted Publishing / OIDC):**
   - Authenticates via `rust-lang/crates-io-auth-action@v1` using GitHub Actions OIDC (`permissions: id-token: write`)—no long-lived `CARGO_REGISTRY_TOKEN` secret required.
   - Publishes all 8 workspace crates in topological order (`mailox-core`, `mailox-autodiscover`, `mailox-db`, `mailox-guard`, `mailox-tls`, `mailox-scheduler`, `mailox-api`, `mailox-cli`), skipping any version already live on `crates.io` and waiting for index propagation between dependent crates.
5. **Creates Git Tag & GitHub Release:**
   - Pushes annotated tag `vX.Y.Z` and creates GitHub Release `vX.Y.Z` with auto-generated release notes and attached tarball + `SHA256SUMS.txt`.

---

## 3. Cutting a New Release

```bash
# 1. Bump VERSION.md and Cargo.toml together
printf '0.2.0\n' > VERSION.md
# Update [workspace.package].version AND internal [workspace.dependencies] mailox-* versions to "0.2.0" in Cargo.toml

# 2. Verify locally
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
python3 tools/check.py --all
(cd web && npx tsc --noEmit && npm run build)

# 3. Commit and push (or merge PR) to main
git add VERSION.md Cargo.toml Cargo.lock
git commit -m "chore(release): bump version to 0.2.0"
git push origin main
```

For a synchronized suite release across all 5 engines, bump `VERSION.md` + `Cargo.toml` to the same `X.Y.Z` in `mxwire`, `mxshield`, `dovecrate`, `davbay`, and `mailox`. Operators can then pin `MAILOX_VERSION=vX.Y.Z` in `/opt/mailox/.env` and run `docker compose pull && docker compose up -d`.

---

## 4. crates.io Trusted Publishing (OIDC) Setup

Each crate in the workspace is configured for passwordless GitHub Actions OIDC publishing via `rust-lang/crates-io-auth-action@v1`:

- **Repository owner:** `foisalislambd`
- **Repository name:** `mailox`
- **Workflow filename:** `release.yml`
- **Environment:** _(leave blank)_

Verify or manage the Trusted Publisher binding per crate at `https://crates.io/crates/<crate-name>/settings`.
