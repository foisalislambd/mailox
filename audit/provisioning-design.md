# Mailox provisioning sync — audit + design (dovecrate / mxwire / DKIM)

Status: design only, read-only audit of this clone (HEAD `f8bc217` + uncommitted
deploy changes already in the working tree). No code changed, no VPS touched.
All file:line references are to this clone. Facts about the live deployment
(manual `[[accounts]]` + restart fixes IMAP; `routing.mailboxes` + restart fixes
`User unknown in virtual mailbox table`; mxwire SMTP AUTH works against the
mailox DB) come from the task context, not from this repo — where the repo
cannot prove an engine behaviour, this doc says so and lists the exact check
to run before coding (§7 blockers).

## 0. TL;DR — chosen approach

**Hybrid, mailox-only, mailox DB as single source of truth:**

1. **dovecrate accounts: direct DB upsert** into the `dovecrate` database
   (second sqlx pool in mailox), copying mailox's Argon2id PHC hash — *iff*
   blocker checks B1–B3 (§7) confirm the `accounts` schema, that dovecrate
   verifies `$argon2id$…` PHC strings, and that it reads accounts live (or
   caches with a short TTL). If it only loads accounts at startup, fall back
   to the same config-regeneration + restart path as mxwire (§5.3 decision
   tree). Never store plaintext to feed a config file.
2. **mxwire routing + DKIM: mailox regenerates `mxwire.toml`** (whole file,
   from a template + DB state: `[routing]`, `[lmtp] local_domains`, `[dkim]`)
   into a shared config directory, atomic rename, then **restart via a host
   watcher** (systemd `.path` unit installed by `install.sh`) — **not** a raw
   `/var/run/docker.sock` mount in the internet-facing mailox container.
   Debounce/coalesce restarts. This is the only mechanism that works with
   what mxwire demonstrably reads today (static TOML).
3. **Outbox + reconcile:** every mutating API call writes a
   `provisioning_jobs` row; a scheduler worker applies jobs with retry/backoff;
   a full idempotent reconcile runs at startup, periodically, and on demand
   (`POST /api/v1/provisioning/reconcile`). Errors are surfaced (API response
   field, audit log, health), never swallowed with `let _ =`.
4. **DKIM signing belongs in mxwire** (only outbound path). Mailox exports the
   active key per domain to a shared `dkim/` dir (0600, standard PKCS#8) and
   renders `[dkim]` into `mxwire.toml`. Today the private key never leaves the
   mailox DB, so nothing signs. Multi-domain signing is a probable engine
   limitation (example config shows a single `[dkim]` table) — blocker B6.

Prerequisite bug fixes (§2) come first: in the shipped compose stack the
engines are not even in live mode, and the mxwire queue/config dirs mailox
writes to are not the shared volume.

---

## 1. What client calls exist today

### 1.1 dovecrate client — `src/core/clients/dovecrate.rs`

`DovecrateClient { lmtp_addr, imap_addr, jmap_url, lhlo_domain, io_timeout, http }`,
built from `EnginesConfig` (`from_config`, l.31). Trait: `MailStoreEngine`
(`src/core/engines.rs:65`).

| Method | Wire behaviour | Auth | Provisioning value |
|---|---|---|---|
| `health()` l.145 | `GET {jmap_url}/.well-known/jmap`, fallback LMTP banner probe | none | — |
| `jmap_call(body)` l.111 | `POST {jmap_url}/jmap`, JSON body, error only on non-2xx HTTP or bad JSON | **none — no `Authorization` header anywhere in the client** | transport only |
| `provision_mailbox(email, quota)` l.201 | JMAP `Mailbox/set` with `accountId = email`, `create: {inbox: {name: INBOX, role: inbox}}`; quota param ignored (`_quota_bytes`); **response body discarded** (`let _ =`), so a JMAP-level `error`/`notCreated` inside a 200 response is invisible | none | **Does not create an account or credential.** JMAP `Mailbox/set` operates inside an already-authenticated account; it cannot mint an identity/password. At best it creates an INBOX folder for an account that already exists. |
| `delete_mailbox(email)` l.217 | JMAP `Mailbox/get` only, response discarded | none | **No-op.** Deletes nothing. |
| `mailbox_usage_bytes(email)` l.230 | JMAP `Mailbox/get`, reads `/methodResponses/0/1/totalBytes` (non-standard field; defaults 0) | none | cosmetic |
| `deliver_lmtp(rcpt, raw)` l.242 | Real LMTP client: greeting/LHLO/`MAIL FROM:<>`/`RCPT TO`/DATA with dot-stuffing | none (expected for LMTP) | delivery; will fail `RCPT` for unprovisioned users |

Also `webmail_jmap_proxy` (`src/api/routes/ui.rs:362`) forwards the browser's
JMAP payload to `POST {dovecrate_jmap_url}/jmap` — again with **no credential
forwarding** (the mailox admin API key authenticates to mailox, nothing is
sent to dovecrate). So either dovecrate's JMAP is unauthenticated on the
internal network (then `accountId` is self-asserted — a security problem in
its own right, worth a separate audit), or these calls fail against a real
dovecrate and nobody noticed because errors are swallowed (§1.4).

**Conclusion: dovecrate exposes no provisioning API that mailox knows of.**
No admin endpoint, no account-create call, no shared-secret/token config in
`EnginesConfig` (`src/core/config.rs:134`), compose env, or
`deploy/dovecrate.example.toml` (sections: storage/imap/pop3/lmtp/managesieve/
jmap/tls — no `[auth]`, no `[[accounts]]` example at all).

### 1.2 mxwire client — `src/core/clients/mxwire.rs`

`MxWireClient { smtp_addr, queue_dir, config_dir, helo_domain, io_timeout }`.
Trait: `SmtpEngine` (`src/core/engines.rs:51`). **No HTTP client at all.**

| Method | Behaviour |
|---|---|
| `health()` l.133 | SMTP banner probe on `smtp_addr` |
| `enqueue_message(env)` l.168 | SMTP submission dialogue (EHLO/MAIL/RCPT/DATA), no AUTH |
| `queue_depth/list_queue/flush_queue/delete_queue_item` l.287–358 | Direct filesystem access to `queue_dir/*.json|*.eml` |
| `reload_domains(domains)` l.360 | Writes `{config_dir}/virtual_domains.txt`, one domain per line. **No signal, no HTTP call, no evidence mxwire reads this file.** `deploy/mxwire.example.toml` shows routing only as static `[routing] virtual_domains/mailboxes/aliases/catch_alls` in `mxwire.toml`; nothing references `virtual_domains.txt`. Treat this method as dead code writing a file nobody consumes. |

Known mxwire HTTP surface from this repo: `[observability] bind = "0.0.0.0:8081"`
(example toml), compose healthcheck `curl http://127.0.0.1:8081/healthz`,
e2e script also probes `/metrics` (`scripts/e2e-stack-test.sh:605`). No admin/
reload/provisioning endpoint is referenced anywhere. Whether one exists is
blocker B5 — do not assume.

### 1.3 Who calls provisioning, and what is *not* synced

- `create_mailbox` (`src/api/routes/mailboxes.rs:44`): hash password → insert
  mailox DB row → `store.provision_mailbox(username, quota)` → `dav.provision_principal`.
  **mxwire is never told.** No routing sync on mailbox create at all.
- `delete_mailbox` (l.76): deletes mailox row **first**, then
  `store.delete_mailbox` (the no-op above) + dav delete. If engine cleanup
  failed, the record needed to retry is already gone.
- `create_domain` (`src/api/routes/domains.rs:46`): insert → `smtp.reload_domains(all)`
  (the dead file write). Inactive domains are included; mailboxes/aliases are not.
- `delete_domain` (l.72): **no engine call at all.** Mailox DB cascades
  mailboxes/aliases/dkim_keys (`migrations/0001_initial.sql` FKs), engines keep
  everything: mxwire still routes the domain, dovecrate accounts still log in.
- Aliases (`src/api/routes/aliases.rs`): create/delete touch only the mailox
  DB. mxwire `[routing.aliases]`/`catch_alls` never updated, so aliases don't
  receive mail unless hand-edited into `mxwire.toml`.
- App passwords (`src/api/routes/app_passwords.rs`): DB only. Works for mxwire
  SMTP AUTH (it reads mailox `app_passwords`, per example-toml comment
  "PostgreSQL Mailcow-parity mailboxes + app_passwords auth"); cannot work for
  dovecrate IMAP unless dovecrate reads the same table (unknown, B4).
- CLI (`src/main.rs` `MailboxAction::Add`, `DomainAction::Add`, backup
  restore): writes DB rows directly, no provisioning calls. Restore likewise
  recreates mailboxes/domains/DKIM keys with zero engine sync.
- **There is no update path at all**: no `PATCH/PUT /mailboxes/{email}`, no
  password-change, disable, quota-change, or protocol-toggle endpoint, and no
  `update_mailbox` in `MailoxRepository` (`src/db/repository.rs:28` — only
  create/get/list/delete/`update_mailbox_usage`). `active`, `imap_access`,
  `smtp_access` etc. exist in schema/model but are write-once at create
  (protocol flags aren't even settable at create — `CreateMailbox` has no
  such fields, `src/core/models.rs:96`). §5.6 adds the missing endpoint; sync
  design must cover it from day one.

### 1.4 Errors are swallowed everywhere

Every engine call in the routes is `let _ = … .await;`
(mailboxes.rs:54–63, 86–87; domains.rs:59). Combined with §2, provisioning
failure is currently *undetectable* from the API, UI, audit log, and health
endpoint. Any design that keeps this pattern will silently re-break. Removing
the swallows is part of the change list, not optional polish.

---

## 2. Prerequisite wiring bugs (fix before/independent of provisioning)

These mean the shipped stack doesn't run the live clients at all:

1. **Live mode never enables in compose.** Code reads `MAILOX_LIVE_ENGINES`
   (`src/core/config.rs:424`); compose sets `MAILOX_ENGINES_LIVE_MODE: "true"`
   (`docker-compose.yml:33`). The image's baked `/etc/mailox/mailox.toml`
   (Dockerfile `COPY mailox.example.toml`, `CMD serve --config …`) has no
   `live_mode` key, default `false`. Result: `EngineRegistry::from_config`
   returns the in-memory `noop()` adapters (`src/core/engines.rs:123`) —
   `provision_mailbox` is a local no-op returning `Ok`. Fix: rename compose
   var to `MAILOX_LIVE_ENGINES` (and accept both names in `apply_env_overrides`
   for one release), add a startup log line + `/health` field showing
   live vs local per engine, and fail `doctor` if live mode is off while
   engine addrs are non-loopback.
2. **mxwire queue/config dirs point nowhere shared.** Defaults
   `./data/mxwire/queue|config` (config.rs:161), **no env overrides exist**
   for them, and compose mounts `mxwire_shared` at `/var/lib/mailox/mxwire`
   (mailox) vs `/var/lib/mxwire` (mxwire) without telling mailox. So queue
   inspection reads an empty local dir and `virtual_domains.txt` lands inside
   the mailox container. Fix: env overrides `MAILOX_MXWIRE_QUEUE_DIR`,
   `MAILOX_MXWIRE_CONFIG_DIR`; compose sets them to the shared mount paths.
   Note mxwire's own `[queue] data_dir = "./var/queue"` in the example toml
   also doesn't obviously match `/var/lib/mxwire` — verify against the real
   generated config (B5) and align template + mount + env in one change.
3. **Mailox has no access to the engine config dir.** Compose bind-mounts
   `${MAILOX_CONFIG_DIR:-/opt/mailox/config}/mxwire.toml` and `dovecrate.toml`
   **read-only into the engine containers only**; mailox gets neither mount.
   Config regeneration (§5) requires mounting that dir (or a dedicated
   `generated/` subdir) read-write into mailox. See §5.2 for layout that
   avoids giving mailox write access to TLS private keys sitting in the same
   tree (`config/tls/privkey.pem` from install.sh).
4. **Engine DB env vars in compose are misleading.** `DOVECRATE_DATABASE_URL`
   points at the *mailox* DB (`docker-compose.yml` dovecrate service,
   `${POSTGRES_DB:-mailox}`) while generated `dovecrate.toml`
   `[storage] database_url` points at the separate `dovecrate` DB
   (`deploy/dovecrate.example.toml:6`, `deploy/postgres-init/01-dovecrate-db.sql`).
   install.sh comments that engines don't read compose env for these. Either
   fix the env to match the toml or drop it — a future maintainer *will*
   trust the env var. Same for `MXWIRE_DATABASE_URL`/`MXWIRE_LMTP_ADDR`
   vs `[auth] database_url`/`[lmtp] target_addr` in `mxwire.toml`.
5. **Single shared Postgres superuser-ish account.** Everything connects as
   `mailox` (owner of both DBs). Direct-DB provisioning (§5.3) inherits this;
   §5.8 recommends a least-privilege role for the dovecrate pool.

---

## 3. Password storage — can dovecrate verify mailox's hash?

- `hash_password` (`src/core/password.rs:11`): **Argon2id, PHC string**
  (`$argon2id$v=19$m=19456,t=2,p=1$<salt>$<hash>` with `Params::default()` of
  argon2 crate 0.5), random `SaltString`, min length 8. Stored in
  `mailboxes.password_hash TEXT` (migration 0001), `skip_serializing` in the
  API model. App passwords and admin passwords use the same function.
- **Proof the format is portable across these engines:** mxwire SMTP AUTH
  already verifies these exact hashes by reading the mailox DB
  (`[auth] database_url` → mailox DB; works in production per task context).
  So at least one sibling engine parses Argon2id PHC from `password_hash`.
- **What mailox knows about dovecrate's account store: nothing.** No schema,
  no column names, no hash-format note anywhere in src/migrations/deploy/docs.
  The only dovecrate-DB fact in-repo is the postgres-init comment: its
  `mailboxes` table holds *folders*, which is why it needs its own database.
  The task context adds: an `accounts` table exists, and `[[accounts]]` in
  `dovecrate.toml` + restart also works. Whether `[[accounts]]` takes a
  plaintext password, an Argon2 PHC hash, or some other scheme (bcrypt?
  SHA512-crypt, Dovecot-style `{ARGON2ID}` prefix?) is **unknown from this
  repo** — and it decides the design:
  - If `accounts.password_hash` (or equivalent) accepts the PHC string as-is →
    DB upsert is trivial and password-change sync is one `UPDATE`.
  - If it wants a prefixed/different scheme that is still a *hash* →
    mailox may need to store a second hash at create/change time (it has the
    plaintext then, and only then). That means a new column
    (`mailboxes.dovecrate_password_hash`) populated in `create_mailbox`/
    password-change, plus a forced password reset for existing mailboxes.
  - If `[[accounts]]` wants **plaintext** → config regeneration from DB state
    is impossible (mailox deliberately cannot recover plaintext). That route
    must be rejected outright; DB insert with a hash, or an engine change,
    are the only options. **Never** add plaintext storage to mailox to feed
    a config file.

Blocker checks B1–B3 (§7) resolve this with three read-only queries on the
live DB + one test account. Do not write the provisioning code before them;
the SQL in §5.3 is written against placeholder column names for exactly this
reason.

---

## 4. Options ranked (mailox-only, no engine repo changes)

### Option A — Direct DB upsert into dovecrate DB + config regen for mxwire ★ chosen

- dovecrate: mailox opens a second pool to the `dovecrate` DB and
  `INSERT … ON CONFLICT (username) DO UPDATE`s the account row (hash, quota,
  active). Delete = `DELETE` (or disable-then-purge, §5.5). No restart, no
  dropped IMAP connections, idempotent, transactional per account, works for
  password change/disable/quota with the same statement.
- mxwire: no DB routing table is known to exist (its DB *is* the mailox DB,
  which already has the mailbox row — yet routing still rejects unknown
  recipients, proving recipient validation does **not** consult that DB).
  So mxwire sync = regenerate `mxwire.toml` + restart (§5.4).
- Risks: coupling to an undocumented schema (mitigate: startup schema probe,
  fail loud, pin expected columns in one module); dovecrate may cache
  accounts at startup (B3 — if so, DB writes need a restart anyway and this
  option degrades to Option B for dovecrate too); folder rows
  (`mailboxes` table in dovecrate DB) may need creating alongside the account
  (B2); app passwords still unsynced (B4).

### Option B — Regenerate both engine configs + restart both engines

- Mailox renders `dovecrate.toml` (incl. `[[accounts]]` for every mailbox) and
  `mxwire.toml` from DB state; host watcher restarts containers.
- Pros: uses only mechanisms proven to work today (that's literally the
  manual workaround, automated); single code path; full-state render is
  self-healing (drift impossible after a render).
- Cons: **every mailbox create/delete/password change restarts IMAP+POP3+
  Sieve+JMAP for all users** (dropped connections, clients reconnect-storm);
  config file then contains every mailbox's credential material (hash at
  best) — a high-value file that must be 0600 and never logged/backed up
  carelessly; if `[[accounts]]` needs plaintext it's a non-starter (§3);
  render must reproduce *all* operator settings (binds, TLS paths, hostname)
  or it will clobber hand-tuning — needs a strict "mailox owns these sections,
  template owns the rest" split; restart storms need debouncing, which adds
  provisioning latency (mailbox usable after up to debounce+restart, ~10–30 s).
- Verdict: correct fallback for dovecrate if B3 fails; correct primary for
  mxwire (no alternative); too disruptive as first choice for dovecrate.

### Option C — Engine HTTP/JMAP provisioning API

- Doesn't exist in any evidence available to mailox (§1). JMAP `Mailbox/set`
  is not account provisioning. Building this means engine-repo changes
  (authenticated admin API in dovecrate + mxwire, or dovecrate gaining an
  `[auth] database_url` mode like mxwire's — which would be the cleanest
  long-term fix of all: both engines read mailox `mailboxes`/`app_passwords`
  live, zero sync code). Out of scope per task, but §8 recommends it as the
  follow-up so Option A/B can be deleted later. One sub-check first (B4):
  if dovecrate *already* supports an auth-DB config that mailox simply never
  set, Option C collapses to a config change and beats everything above.

### Option D — Shared files engines watch / SIGHUP reload

- No evidence either engine watches config files or handles SIGHUP
  (Traefik in this stack does watch; the engines, per install.sh comments,
  read config at startup). `virtual_domains.txt` (§1.2) is presumably this
  idea half-implemented on the mailox side only. Rejected until B5 proves a
  reload mechanism exists; if mxwire *does* support SIGHUP/config-watch,
  §5.4 keeps the same renderer and swaps restart→signal, strictly better.

### Restart mechanisms compared (needed by A-for-mxwire and B)

| Mechanism | Security | Ops cost | Verdict |
|---|---|---|---|
| Mount `/var/run/docker.sock` into mailox | **Root-equivalent on host.** Mailox is internet-facing (admin UI/API, webmail, autodiscover); any RCE/SSRF-to-socket bug = host takeover, all mail, all keys. Also conflicts with `no-new-privileges` + prod `read_only` posture. | trivial | **Reject.** |
| Docker socket proxy (e.g. tecnativa/docker-socket-proxy) allowing only `POST /containers/{id}/restart` | Much smaller surface, but name-based allowlisting is fiddly (proxy filters by path pattern, container names in path are OK); still a privileged sidecar to patch; a mailox compromise can restart-loop the MTA (DoS) but not escape. | extra image + config | Acceptable fallback if host watcher is impossible (e.g. pure-compose users without systemd). |
| **Host watcher: systemd `.path` unit on the generated-config dir → oneshot service running `docker compose restart mxwire`** (installed by `install.sh`, §5.4) | No socket in any container; watcher runs a fixed command, takes no input from mailox beyond "file changed"; mailox compromise can at worst trigger restarts by writing config it already owns. | install.sh adds 2 unit files; non-systemd hosts need the fallback | **Chosen.** |
| Mailox shells out to `docker compose` itself | Requires docker CLI + socket or SSH in container = same as socket mount. | — | Reject. |

---

## 5. Chosen design in detail

### 5.1 New module: `src/core/provisioning.rs`

Single owner of all engine sync. Public surface (names indicative):

```rust
pub struct Provisioner { repo, dovecrate_pool: Option<PgPool>, cfg: ProvisioningConfig, render_lock: Mutex<()> }
impl Provisioner {
    pub async fn sync_mailbox(&self, username: &str) -> Result<SyncOutcome>   // upsert or delete per DB state
    pub async fn sync_domain(&self, domain: &str) -> Result<SyncOutcome>      // mxwire render trigger
    pub async fn render_mxwire(&self) -> Result<RenderOutcome>                // full-state, idempotent
    pub async fn render_dovecrate(&self) -> Result<RenderOutcome>             // only if Option B fallback active
    pub async fn reconcile_all(&self) -> Result<ReconcileReport>              // startup/periodic/manual
    pub async fn process_outbox_once(&self) -> Result<usize>                  // scheduler tick
}
```

Rules:
- **Full-state renders, not deltas**, for mxwire (and dovecrate-config if
  used): render from `list_domains/list_mailboxes/list_aliases/list_dkim_keys`
  every time. Idempotent, self-healing, no ordering bugs. Skip the write
  (and restart) if rendered bytes hash-equal the current file.
- **Atomic write**: write `mxwire.toml.tmp.<pid>` in same dir, fsync,
  `rename()` over target, mode 0600, keep previous as `mxwire.toml.bak`
  (one generation). Parse rendered TOML with the `toml` crate before rename;
  on parse failure keep old file, mark job failed, alert. (Parse-check only
  proves TOML validity, not mxwire semantic validity — the template must be
  golden-tested, §6.)
- **Debounce**: renders requested within `provisioning.debounce_secs`
  (default 5) coalesce; the outbox worker is the only renderer, so this is
  just "process all pending jobs, then render once".
- **Never log** hashes, DKIM private keys, or rendered config contents.
  Log counts + target names + outcome only.

### 5.2 Config / env / compose additions

`EnginesConfig` (`src/core/config.rs`) gains (all with env overrides in
`apply_env_overrides`, following existing pattern):

| Field | Env | Default | Meaning |
|---|---|---|---|
| `dovecrate_database_url: Option<String>` | `MAILOX_DOVECRATE_DATABASE_URL` | `None` (sync disabled, health degraded if live_mode) | pool for Option A |
| `engine_config_dir: PathBuf` | `MAILOX_ENGINE_CONFIG_DIR` | `./data/engine-config` | dir mailox renders into; bind-mounted to engines |
| `provisioning_enabled: bool` | `MAILOX_PROVISIONING` | `true` when live_mode | kill switch |
| `provisioning_debounce_secs: u64` | — | 5 | render coalescing |
| (fix) `mxwire_queue_dir`, `mxwire_config_dir` env | `MAILOX_MXWIRE_QUEUE_DIR`, `MAILOX_MXWIRE_CONFIG_DIR` | existing | §2.2 |

Compose changes (`docker-compose.yml` + prod override):
- mailox: `MAILOX_LIVE_ENGINES: "true"` (renamed, §2.1),
  `MAILOX_DOVECRATE_DATABASE_URL: postgres://…@postgres:5432/dovecrate`,
  `MAILOX_ENGINE_CONFIG_DIR: /var/lib/mailox/engine-config`,
  `MAILOX_MXWIRE_QUEUE_DIR: /var/lib/mailox/mxwire/queue` (align with real
  mxwire `[queue] data_dir` after B5), volume
  `${MAILOX_CONFIG_DIR:-/opt/mailox/config}/generated:/var/lib/mailox/engine-config`
  (rw). **Dedicated `generated/` subdir**, not the whole config dir, so mailox
  never gets write access to `config/tls/privkey.pem` or `.env`-adjacent files.
- mxwire: mount `…/generated/mxwire.toml:/etc/mxwire/mxwire.toml:ro` and
  `…/generated/dkim:/etc/mxwire/dkim:ro` (replacing the hand-generated file
  mount; install.sh seeds `generated/` once from the example template so
  first boot works before mailox renders).
- dovecrate: unchanged under Option A. Under Option B fallback, same pattern
  for `generated/dovecrate.toml`.
- **No docker.sock anywhere.** Host watcher (§5.4) does restarts.
- File ownership: mailox runs as uid 10001 (Dockerfile); rendered files must
  be readable by the engine containers' uids. 0600 + same-uid is unlikely to
  hold across images — verify engine uids (B7); likely outcome is 0640 with a
  shared gid, or 0600 with engines running as root (check, don't assume).
  DKIM key files same treatment. This is a real deployment blocker if
  ignored: mxwire fails to start on unreadable config/key.

`install.sh` additions: create `config/generated/{,dkim}` (0750), seed
`generated/mxwire.toml` from template with hostname/domain/password
substitution as today, install + enable the watcher units (§5.4), print the
provisioning status in the summary. Keep idempotent (don't overwrite an
existing generated config on re-run).

### 5.3 dovecrate account sync (Option A)

Startup (in `run_server`, `src/main.rs`, after repo connect): if
`dovecrate_database_url` set, connect pool (max 4 conns), run **schema probe**:
query `information_schema.columns` for the accounts table and compare against
the expected column set compiled into `provisioning.rs`; on mismatch, log
error, mark provisioning degraded in health, **do not** attempt writes
(fail loud, not corrupt). This guards against dovecrate upgrades changing
schema under mailox.

Sync statement (column names are placeholders pending B1 — worker fills from
probe results, then the probe pins them):

```sql
INSERT INTO accounts (username, password_hash, quota_bytes, active, …)
VALUES ($1, $2, $3, $4, …)
ON CONFLICT (username) DO UPDATE
  SET password_hash = EXCLUDED.password_hash,
      quota_bytes   = EXCLUDED.quota_bytes,
      active        = EXCLUDED.active, …;
```

- Source row: mailox `mailboxes` (username, password_hash, quota_bytes,
  active, display_name if column exists). Only sync when domain is active
  and `imap_access/pop3_access/sieve_access` — if dovecrate has per-protocol
  flags map them, else `active = mailbox.active AND domain.active AND
  (imap OR pop3 OR sieve)`.
- Folders: if B2 shows INBOX etc. are auto-created on first LMTP/login, do
  nothing (and drop the JMAP `Mailbox/set` call, or keep it *after* account
  upsert with response-error checking as belt-and-braces). If folder rows
  must pre-exist, insert the standard set (INBOX, Sent, Drafts, Junk, Trash,
  Archive) `ON CONFLICT DO NOTHING` in the same transaction.
- Delete: §5.5. Disable: `active=false` upsert (login fails, mail retained).
  Password change: same upsert with new hash. Quota: same upsert.
- After upsert, optionally verify: LMTP `RCPT TO` probe is *not* side-effect
  free enough to run per-create; instead rely on reconcile drift check
  (compare username sets + hash equality) and e2e tests (§6).

**Decision tree if blockers fail:**
- B3 (accounts cached at startup, no live read) → dovecrate joins Option B:
  render `[[accounts]]` into `generated/dovecrate.toml` + watcher restart,
  debounced. Accept IMAP reconnect blips; document in UI ("mailbox active
  within ~30 s"). Only viable if B1 shows hash (not plaintext) in config.
- B1 shows different hash scheme → add `dovecrate_password_hash` column
  (migration 0003), populate at create/password-change from plaintext,
  existing mailboxes get it on next password change (flag them in reconcile
  report as `needs_password_reset`). Still Option A.
- B1 shows plaintext-only → stop; escalate to engine change (Option C).
  Do not ship plaintext storage.

### 5.4 mxwire render + restart

Renderer input = full DB state. Sections mailox owns (everything else from
the static template, which becomes `deploy/mxwire.template.toml` derived
from today's `deploy/mxwire.example.toml`, with hostname/TLS/queue/listener
settings parameterised from mailox config, not hand-edited):

```toml
[lmtp]
target_addr = "dovecrate:2424"
local_domains = [ …active domains… ]          # + alias domains if supported (B5)

[auth]
database_url = "postgres://…@postgres:5432/mailox"   # unchanged, already works

[routing]
virtual_domains = [ …active domains… ]
mailboxes = [ …usernames where mailbox.active AND domain.active… ]
allow_authenticated_relay = true
[routing.aliases]
"team@example.com" = ["alice@example.com", …]        # active aliases, goto list
[routing.catch_alls]
"example.com" = ["alice@example.com"]                # aliases with is_catch_all
```

Caveats to resolve in B5 before rendering blindly: exact key names/shapes for
aliases & catch-alls (example toml shows them commented — presumably real);
whether alias `goto` may contain external addresses (mailox allows any
strings); whether `mailboxes` entries for inactive users should be omitted
(recommended: omit → `User unknown` at RCPT, correct for disabled) vs kept
with delivery refusal; alias-domain (`domain_aliases` table) support in
mxwire routing — if unsupported, expand alias-domain addresses into explicit
`[routing.aliases]` entries for each mailbox in target domain (mailox-side
expansion, no engine change).

Restart path: renderer writes `generated/mxwire.toml`; host watcher:

```ini
# /etc/systemd/system/mailox-engine-watch.path
[Path]
PathChanged=/opt/mailox/config/generated/mxwire.toml
# + dovecrate.toml line only under Option B fallback
[Install]
WantedBy=multi-user.target

# /etc/systemd/system/mailox-engine-watch.service
[Service]
Type=oneshot
ExecStart=/usr/bin/docker compose --env-file /opt/mailox/.env \
  -f /opt/mailox/docker-compose.yml -f /opt/mailox/docker-compose.prod.yml \
  restart mxwire
```

(Exact compose file paths = wherever install.sh puts them; worker aligns with
install.sh's existing layout. `PathChanged` + oneshot naturally debounces to
one restart per write burst; renderer-side debounce §5.1 further coalesces.)
Fallback for non-systemd: document socket-proxy variant in deploy docs with
restart-only allowlist; do not implement raw socket.

Health gate after restart: mailox health already probes mxwire SMTP banner;
reconcile report records render hash + timestamp; if mxwire stays unhealthy
>60 s after a render, surface in `/health` + audit log (config may be bad —
operator restores `.bak` and watcher restarts again; automatic rollback =
renderer keeps last-known-good hash and, on explicit admin action
`POST /api/v1/provisioning/rollback`, restores `.bak`. Automatic rollback on
health failure is tempting but racy during normal restart; do manual +
alerting first.)

### 5.5 Outbox, failure handling, rollback

Migration `0003_provisioning.sql`:

```sql
CREATE TABLE provisioning_jobs (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    kind        TEXT NOT NULL,        -- mailbox_sync | mailbox_purge | mxwire_render | dkim_sync | reconcile
    target      TEXT NOT NULL,        -- username / domain / 'mxwire'
    status      TEXT NOT NULL DEFAULT 'pending',  -- pending|done|failed
    attempts    INTEGER NOT NULL DEFAULT 0,
    last_error  TEXT,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_prov_jobs_status ON provisioning_jobs(status, created_at);
-- only if B1 requires second hash:
-- ALTER TABLE mailboxes ADD COLUMN dovecrate_password_hash TEXT;
```

Flow changes per route (all in `src/api/routes/{mailboxes,domains,aliases,dkim}.rs`
+ new `provisioning.rs` route):

- **Create mailbox:** insert row + `mailbox_sync` + `mxwire_render` jobs.
  Ideally one DB transaction — `PgRepository` currently does single queries;
  add `create_mailbox_with_jobs` (or generic tx helper) in `src/db/postgres.rs`
  and mirror in `memory.rs`. Then attempt immediate sync inline (fast path:
  dovecrate upsert + render) with a short timeout; response `201` includes
  `provisioning: {dovecrate: "ok|pending|failed", mxwire: "…"}`. **Do not**
  roll back the mailbox row if engine sync fails — mailox DB is source of
  truth, job retries, admin sees status. Rolling back would lose the
  password hash the admin just set and make retries impossible.
- **Delete mailbox:** enqueue `mailbox_purge` (target=username) **before**
  deleting the row (tombstone), delete row, enqueue render, attempt inline:
  dovecrate `DELETE FROM accounts WHERE username=$1` (+ folder/message purge
  policy: default delete account only, leave maildir; document that full
  purge is operator action — matching Mailcow's retain-on-delete options is
  future work), render mxwire without the address. Purge job is idempotent
  (deleting absent account = ok), so retry after partial failure is safe.
- **Delete domain:** capture mailbox usernames first (cascade will erase
  them), enqueue purge per mailbox + render + dkim file removal, then delete.
- **Create/delete alias, create domain:** enqueue render (+inline attempt).
  Domain delete also renders (today: nothing).
- **DKIM generate/rotate:** enqueue `dkim_sync` + render (§5.7).
- **Worker:** scheduler tick (extend `JobScheduler::run_maintenance_once` or
  separate 10 s loop in `src/scheduler/scheduler.rs`): claim pending jobs
  (`FOR UPDATE SKIP LOCKED`), apply, mark done/failed with exponential
  backoff (attempts, next try via `updated_at` + backoff check), cap attempts
  at e.g. 20 then leave `failed` for admin + health degradation. Renders
  coalesce: any number of `mxwire_render` jobs → one render.
- **Reconcile** (`reconcile_all`): upsert every active mailbox into
  dovecrate, render mxwire, compare sets: accounts in dovecrate but not in
  mailox → report as drift, **do not auto-delete** in v1 (could be
  hand-created accounts; add `provisioning.prune_unknown` flag later,
  default off). Runs at startup (after schema probe), every
  `scheduler.health_check_interval_secs × 10` or hourly, and via
  `POST /api/v1/provisioning/reconcile` (super-admin). `GET
  /api/v1/provisioning/status` returns last reconcile report + pending/failed
  job counts; fold a summary into existing `/health`.
- **CLI/restore paths** (`src/main.rs`): after mailbox/domain add and after
  restore, enqueue the same jobs (restore = enqueue reconcile). CLI may run
  without engines reachable — jobs persist and the server applies them.
- Audit log every sync outcome (`provisioning.mailbox_sync` etc., target +
  ok/failed, no secrets), replacing today's silent `let _ =`.

### 5.6 Missing mailbox update endpoint (password change / disable / quota)

Add `PATCH /api/v1/mailboxes/{email}` (`src/api/mod.rs` route,
`mailboxes.rs::update_mailbox`, repo `update_mailbox` in trait + postgres +
memory): optional `password` (rehash via `hash_password`), `active`,
`quota_bytes`, `display_name`, `force_pw_update`, protocol flags
(`imap_access` etc.). Auth: same as create (write, domain access — note
create currently only checks `read_only`; add `require_domain_access` on the
mailbox's domain for create/delete/update alike, that's a pre-existing RBAC
gap worth fixing in the same PR). On success enqueue `mailbox_sync` +
render-if-active-changed. mxwire SMTP AUTH picks up password/active changes
live via DB *if* mxwire checks `active`/`smtp_access` (B5); dovecrate via
upsert. Also `PATCH /domains/{domain}` for `active` toggle → render +
sync all its mailboxes; without it domain disable remains delete-only.

App passwords: no dovecrate sync possible under Option A unless B4 shows a
table for them. Document in UI/API docs: app passwords work for SMTP
(mxwire DB auth) and mailox verify endpoint; IMAP app passwords pending
engine support. Do not fake it by overwriting the main account hash.

### 5.7 DKIM

Current state: `src/core/dkim.rs` **only generates** keys (Ed25519, RSA-2048,
RSA-4096) + DNS TXT. `private_key_pem` stored plaintext in `dkim_keys`,
`skip_serializing` so API never returns it; backup archives include it
(`src/core/backup.rs`). **Nothing signs**: no client call, no file export, no
volume shared with mxwire/mxshield for keys. Generate/rotate
(`src/api/routes/dkim.rs`) touch DB only; generate doesn't deactivate prior
keys (multiple `active` rows per domain possible; rotate deactivates all
then saves one). Migration 0001 check constraint lacked `rsa4096`, fixed in
0002. Ed25519 private key format is **non-standard**: PEM label
`MAILOX ED25519 PRIVATE KEY` wrapping base64 of the raw 32-byte seed
(dkim.rs:52) — no other software will parse that. RSA keys are standard
PKCS#8 PEM. Default algorithm in API + CLI is Ed25519, which many receivers
still don't verify for DKIM; RSA-2048 is the interoperable default.

Where signing must happen: **mxwire**, on outbound submission/relay — it's
the only egress path (mailox enqueues via SMTP to mxwire; scheduler alerts/
quota mail likewise). Example config already sketches it:
`[dkim] domain/selector/algorithm/key_path` (mxwire.example.toml, commented).
mxshield is the inbound verify/milter side per README; signing there would
require mxwire→mxshield milter on submission, unverified — don't design on it.

Design (mailox-only):
1. Fix Ed25519 export format: store/emit standard PKCS#8 PEM
   (`ed25519_dalek::SigningKey::to_pkcs8_pem` via pkcs8 crate, already a
   dependency). Migrate existing rows lazily: on export, if label is the
   legacy mailox label, decode seed → re-encode PKCS#8 (seed is sufficient).
   Change API/CLI default algorithm to `rsa2048`; keep Ed25519 selectable.
2. `dkim_sync` job: for each domain with exactly one active key (if multiple
   active, pick newest, warn in reconcile report; also fix generate to
   deactivate previous keys for the domain like rotate does, or reject),
   write `generated/dkim/{domain}.{selector}.key` (0600/0640 per B7, atomic
   rename), remove key files for domains/selectors no longer active.
3. Render `[dkim]` into `mxwire.toml` pointing at the key path **as mxwire
   sees it** (`/etc/mxwire/dkim/…` mount, §5.2). If B6 shows mxwire supports
   multiple `[[dkim]]` entries / per-domain keys, render all domains; if
   single-table only, render the primary domain (first active domain /
   `MAILOX_DOMAIN`) and surface "DKIM signing active for X only" in status —
   multi-domain then needs the engine change (§8). Do not silently sign
   other domains' mail with the wrong domain's key.
4. Rotate flow ordering: generate new key → sync file + render + restart →
   admin publishes new DNS TXT → old selector's DNS can be removed after
   propagation. Current rotate deactivates old key immediately in DB; with
   signing live that breaks in-flight mail verification until DNS+restart
   settle — acceptable for v1 if documented, better: keep previous key
   exportable until next rotate (future work, note in code).
5. Private keys never in API responses (already `skip_serializing` — keep),
   never in logs/audit/render-hash inputs beyond file content hash.

### 5.8 Security notes

- No docker.sock (§4). Watcher unit runs a fixed command; the only
  mailox-controlled input is file contents of a config mxwire parses —
  renderer must escape/validate every interpolated value (domains/usernames
  already validated by `validate_domain_name`/`validate_local_part`;
  alias `goto` strings are **not** validated — validate as addresses before
  render, reject quotes/newlines; use `toml` serializer for the owned
  sections instead of string formatting where possible).
- Least-privilege DB role for dovecrate pool: create role
  `mailox_provisioner` in postgres-init with only
  `SELECT/INSERT/UPDATE/DELETE` on `accounts` (+ folder table if B2 needs
  it) in DB `dovecrate`; its password via `.env` → `MAILOX_DOVECRATE_DATABASE_URL`.
  Existing installs: install.sh/migration note with the SQL to run manually
  (postgres-init only runs on fresh volume).
- Rendered `mxwire.toml` contains DB password in `[auth] database_url`
  (already true of hand-generated file) → 0600/0640, `generated/` dir 0750,
  excluded from backups that leave the host unless encrypted (check
  `backup.rs` scope — it archives DB state + certs, not generated config;
  keep it that way, render is reproducible from DB).
- JMAP unauthenticated-accountId concern (§1.1): out of scope here, file as
  separate audit item; provisioning must not *depend* on unauthenticated
  JMAP in the final design (Option A doesn't).

---

## 6. Exact change list for the implementing worker

Order matters: 1–2 are shippable alone and de-risk the rest.

1. **Wiring fixes** (§2): `src/core/config.rs` (env names + queue/config dir
   overrides + new fields §5.2), `docker-compose.yml` (+prod), `deploy/install.sh`
   (generated/ dir, seed, watcher units), `mailox.example.toml` + `.env.example`
   (document new vars), startup/health live-mode reporting
   (`src/main.rs`, `src/api/routes/health.rs`).
2. **Stop swallowing errors**: `src/api/routes/mailboxes.rs`, `domains.rs` —
   log + audit engine-call outcomes (interim, before outbox lands).
3. **Migration** `migrations/0003_provisioning.sql` (§5.5; second-hash column
   only if B1 requires).
4. **Provisioning core**: new `src/core/provisioning.rs` (schema probe,
   dovecrate upsert/purge, mxwire renderer + atomic write, reconcile,
   outbox processor), register in `src/core/mod.rs`; template
   `deploy/mxwire.template.toml` from example; golden tests for renderer
   (domains/mailboxes/aliases/catch-all/dkim/inactive filtering/escaping).
5. **Repository**: `src/db/repository.rs` + `postgres.rs` + `memory.rs` —
   job CRUD (`enqueue_job`, `claim_pending_jobs`, `complete_job`, `fail_job`),
   `update_mailbox`, transactional create-with-jobs; `src/db/mod.rs` if needed.
6. **Routes**: `mailboxes.rs` (create/delete rework + new `update_mailbox`),
   `domains.rs` (render on create/delete + `PATCH` active), `aliases.rs`
   (render on create/delete), `dkim.rs` (enqueue sync; generate deactivates
   prior), new `src/api/routes/provisioning.rs` (status/reconcile/rollback),
   `src/api/mod.rs` + `routes/mod.rs` wiring, RBAC `require_domain_access`
   on mailbox mutations.
7. **Engine traits/clients**: `src/core/engines.rs` — deprecate
   `reload_domains`/`provision_mailbox`/`delete_mailbox` in favour of
   Provisioner (keep trait methods as thin wrappers or remove + update
   `Local*` adapters and tests); `src/core/clients/dovecrate.rs` — check
   JMAP `methodResponses` errors if `Mailbox/set` retained, add auth header
   support if B4 reveals a token; `src/core/clients/mxwire.rs` — delete
   `virtual_domains.txt` writer.
8. **Scheduler**: `src/scheduler/scheduler.rs` — outbox tick + periodic
   reconcile + status recording; `src/main.rs` — build Provisioner, startup
   probe + reconcile, CLI/restore enqueue jobs, `doctor` provisioning checks.
9. **DKIM**: `src/core/dkim.rs` (PKCS#8 Ed25519 + legacy re-encode helper,
   default algorithm), export in provisioning.rs, compose dkim mount.
10. **State**: `src/api/state.rs` — add `provisioner: Arc<Provisioner>` to
    `AppState` (+ all constructors in main/tests).
11. **Tests**: renderer golden tests; outbox retry/backoff unit tests;
    provisioning against a throwaway Postgres with a fake `accounts` table
    matching B1 schema (extend `tests/postgres_live.rs` pattern);
    `scripts/e2e-stack-test.sh` — add the missing end-to-end assertions:
    create domain+mailbox via API → IMAP LOGIN succeeds → SMTP RCPT to the
    mailbox accepted (not `User unknown`) → send outbound → `DKIM-Signature`
    header present → delete mailbox → IMAP login fails + RCPT rejected.
    This e2e is the acceptance test for the whole feature.
12. **Docs**: README provisioning section, deploy docs (watcher units,
    socket-proxy fallback, least-privilege role SQL, manual rollback).

No new crates needed: sqlx, toml, serde, tokio already present. (If renderer
uses `toml::Value` merging with the template, still no new deps.)

---

## 7. Blockers — verify before coding (read-only checks)

None of these can be answered from the mailox repo. B1–B3 gate Option A;
B5–B7 gate the mxwire/DKIM render. Run against engine repos/docs or the live
stack (parent/operator; this audit touched neither).

- **B1. dovecrate `accounts` schema + hash format.**
  `\d accounts` in DB `dovecrate`; column names/types/defaults/unique keys;
  for the manually-provisioned test mailbox, check only the *prefix/format*
  of the stored credential (e.g. `left(password_hash, 12)`) — is it
  `$argon2id$…` identical in form to mailox's? Also inspect the working
  `[[accounts]]` block field names (redact values) — hash or plaintext?
- **B2. Folder creation.** Does a fresh account get INBOX/Sent/… automatically
  on first LMTP delivery or IMAP login, or must rows exist in dovecrate's
  `mailboxes` (folders) table first? Test: insert account row only → LMTP
  deliver → IMAP LOGIN/LIST.
- **B3. Account caching.** Insert/update an account row while dovecrate runs:
  does IMAP LOGIN with the new password work without restart? (Decides
  Option A vs B for dovecrate.)
- **B4. dovecrate auth-DB / admin API.** Does dovecrate support `[auth]
  database_url` (read mailox `mailboxes`/`app_passwords` like mxwire), a
  provisioning HTTP API, or JMAP auth tokens? Check its example config/docs.
  A "yes" simplifies everything (§4 Option C). Also: is JMAP really
  unauthenticated, or is mailox's client just broken?
- **B5. mxwire config semantics.** Confirm `[routing]` key shapes
  (aliases/catch_alls), alias-domain support, whether recipient validation
  has any DB fallback when `[routing]` is absent, SIGHUP/file-watch reload
  support, observability endpoints beyond `/healthz`+`/metrics`, real
  `[queue] data_dir` vs the `mxwire_shared` mount, and whether SMTP AUTH
  checks `active`/`smtp_access` + app-password `protocols`.
- **B6. mxwire DKIM.** Single `[dkim]` or multiple `[[dkim]]`? Accepted key
  formats (PKCS#8 PEM for RSA + Ed25519? raw seed?) and `algorithm` values;
  does it sign submission only or also relayed/local mail; header
  canonicalisation defaults.
- **B7. Container uids/gids** for mxwire/dovecrate images vs mailox uid 10001,
  to pick rendered-file modes (§5.2) that engines can actually read.

## 8. Recommended engine-side follow-up (out of scope, file as issues)

1. dovecrate: `[auth] database_url` mode reading mailox
   `mailboxes`/`app_passwords` (parity with mxwire) — deletes Option A/B
   account sync entirely, fixes IMAP app passwords, password change/disable
   become instant. Alternatively an authenticated admin provisioning API.
2. mxwire: recipient/alias validation from the auth DB (it already connects
   to it) or a reload endpoint/SIGHUP — deletes config render + restarts.
3. mxwire: multi-domain `[[dkim]]`.
4. Both: authenticated JMAP/admin surfaces; document config schemas in-repo
   so mailox's schema probe has a contract to pin against.

Until then, the design above is implementable entirely inside mailox +
deploy files, with the host watcher as the only new moving part.
