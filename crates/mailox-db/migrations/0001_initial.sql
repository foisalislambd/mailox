-- Mailox initial PostgreSQL schema (Mailcow parity)
-- Targets PostgreSQL 16/17+

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Hosted mail domains
CREATE TABLE IF NOT EXISTS domains (
    domain                      TEXT PRIMARY KEY,
    description                 TEXT NOT NULL DEFAULT '',
    max_aliases                 INTEGER NOT NULL DEFAULT 400 CHECK (max_aliases >= 0),
    max_mailboxes               INTEGER NOT NULL DEFAULT 50 CHECK (max_mailboxes >= 0),
    default_mailbox_quota_bytes BIGINT NOT NULL DEFAULT 3221225472 CHECK (default_mailbox_quota_bytes >= 0),
    max_domain_quota_bytes      BIGINT NOT NULL DEFAULT 53687091200 CHECK (max_domain_quota_bytes >= 0),
    backup_mx                   BOOLEAN NOT NULL DEFAULT FALSE,
    relay_all_recipients        BOOLEAN NOT NULL DEFAULT FALSE,
    active                      BOOLEAN NOT NULL DEFAULT TRUE,
    created_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Alias domains
CREATE TABLE IF NOT EXISTS domain_aliases (
    alias_domain  TEXT PRIMARY KEY,
    target_domain TEXT NOT NULL REFERENCES domains(domain) ON DELETE CASCADE,
    active        BOOLEAN NOT NULL DEFAULT TRUE,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Mailboxes
CREATE TABLE IF NOT EXISTS mailboxes (
    username        TEXT PRIMARY KEY,
    local_part      TEXT NOT NULL,
    domain          TEXT NOT NULL REFERENCES domains(domain) ON DELETE CASCADE,
    display_name    TEXT NOT NULL DEFAULT '',
    password_hash   TEXT NOT NULL,
    quota_bytes     BIGINT NOT NULL DEFAULT 3221225472 CHECK (quota_bytes >= 0),
    used_bytes      BIGINT NOT NULL DEFAULT 0 CHECK (used_bytes >= 0),
    active          BOOLEAN NOT NULL DEFAULT TRUE,
    force_pw_update BOOLEAN NOT NULL DEFAULT FALSE,
    imap_access     BOOLEAN NOT NULL DEFAULT TRUE,
    pop3_access     BOOLEAN NOT NULL DEFAULT TRUE,
    smtp_access     BOOLEAN NOT NULL DEFAULT TRUE,
    sieve_access    BOOLEAN NOT NULL DEFAULT TRUE,
    dav_access      BOOLEAN NOT NULL DEFAULT TRUE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (local_part, domain)
);
CREATE INDEX IF NOT EXISTS idx_mailboxes_domain ON mailboxes(domain);

-- 4. Aliases & forwarders
CREATE TABLE IF NOT EXISTS aliases (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    address      TEXT NOT NULL UNIQUE,
    goto         TEXT[] NOT NULL,
    domain       TEXT NOT NULL REFERENCES domains(domain) ON DELETE CASCADE,
    active       BOOLEAN NOT NULL DEFAULT TRUE,
    is_catch_all BOOLEAN NOT NULL DEFAULT FALSE,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_aliases_domain ON aliases(domain);

-- 5. App-specific passwords
CREATE TABLE IF NOT EXISTS app_passwords (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    mailbox_username TEXT NOT NULL REFERENCES mailboxes(username) ON DELETE CASCADE,
    label            TEXT NOT NULL,
    password_hash    TEXT NOT NULL,
    protocols        TEXT[] NOT NULL DEFAULT ARRAY['imap', 'smtp', 'dav'],
    active           BOOLEAN NOT NULL DEFAULT TRUE,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_app_passwords_mailbox ON app_passwords(mailbox_username);

-- 6. DKIM signing keys
CREATE TABLE IF NOT EXISTS dkim_keys (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    domain          TEXT NOT NULL REFERENCES domains(domain) ON DELETE CASCADE,
    selector        TEXT NOT NULL,
    algorithm       TEXT NOT NULL CHECK (algorithm IN ('ed25519', 'rsa2048')),
    private_key_pem TEXT NOT NULL,
    public_key_b64  TEXT NOT NULL,
    dns_txt_record  TEXT NOT NULL,
    active          BOOLEAN NOT NULL DEFAULT TRUE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (domain, selector)
);
CREATE INDEX IF NOT EXISTS idx_dkim_keys_domain ON dkim_keys(domain);

-- 7. Outbound SMTP relay hosts
CREATE TABLE IF NOT EXISTS relayhosts (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    hostname      TEXT NOT NULL,
    port          INTEGER NOT NULL DEFAULT 587 CHECK (port BETWEEN 1 AND 65535),
    username      TEXT,
    password_enc  TEXT,
    active        BOOLEAN NOT NULL DEFAULT TRUE,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 8. Outbound TLS / MTA-STS / DANE policies
CREATE TABLE IF NOT EXISTS tls_policies (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    destination TEXT NOT NULL UNIQUE,
    policy      TEXT NOT NULL CHECK (policy IN ('opportunistic', 'encrypt', 'dane', 'dane_only', 'verify', 'secure')),
    active      BOOLEAN NOT NULL DEFAULT TRUE,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 9. Anti-spam quarantine queue
CREATE TABLE IF NOT EXISTS quarantine (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    queue_id       TEXT NOT NULL,
    sender         TEXT NOT NULL,
    recipient      TEXT NOT NULL,
    subject        TEXT NOT NULL DEFAULT '',
    spam_score     REAL NOT NULL DEFAULT 0.0,
    symbols        TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    action         TEXT NOT NULL DEFAULT 'quarantine',
    raw_size_bytes BIGINT NOT NULL DEFAULT 0,
    raw_message    BYTEA,
    released       BOOLEAN NOT NULL DEFAULT FALSE,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_quarantine_recipient ON quarantine(recipient);
CREATE INDEX IF NOT EXISTS idx_quarantine_created_at ON quarantine(created_at);

-- 10. Per-domain / per-mailbox outbound rate limits
CREATE TABLE IF NOT EXISTS ratelimits (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    object         TEXT NOT NULL UNIQUE,
    max_messages   INTEGER NOT NULL CHECK (max_messages > 0),
    timeframe_secs INTEGER NOT NULL CHECK (timeframe_secs > 0),
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 11. Admin & security audit logs
CREATE TABLE IF NOT EXISTS audit_logs (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    actor      TEXT NOT NULL,
    action     TEXT NOT NULL,
    target     TEXT NOT NULL,
    details    TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs(created_at DESC);

-- 12. Administrative users
CREATE TABLE IF NOT EXISTS admins (
    username      TEXT PRIMARY KEY,
    password_hash TEXT NOT NULL,
    role          TEXT NOT NULL CHECK (role IN ('super_admin', 'domain_admin')),
    active        BOOLEAN NOT NULL DEFAULT TRUE,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 13. API keys (stored as SHA-256 hex digest)
CREATE TABLE IF NOT EXISTS api_keys (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    label          TEXT NOT NULL,
    key_hash       TEXT NOT NULL UNIQUE,
    owner_username TEXT NOT NULL REFERENCES admins(username) ON DELETE CASCADE,
    read_only      BOOLEAN NOT NULL DEFAULT FALSE,
    active         BOOLEAN NOT NULL DEFAULT TRUE,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at     TIMESTAMPTZ
);

-- 14. Web / Admin sessions (stored as SHA-256 hex digest)
CREATE TABLE IF NOT EXISTS sessions (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    token_hash TEXT NOT NULL UNIQUE,
    username   TEXT NOT NULL,
    is_admin   BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);
