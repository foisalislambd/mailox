-- Mailox Phase 4 suite migration: RBAC scopes, 2FA/WebAuthn, OAuth2/OIDC,
-- routing/transports/forwarding hosts, BCC/rewriting, spam policies, and MTA-STS.

ALTER TABLE admins ADD COLUMN IF NOT EXISTS allowed_domains TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE admins ADD COLUMN IF NOT EXISTS acl_permissions TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

ALTER TABLE dkim_keys DROP CONSTRAINT IF EXISTS dkim_keys_algorithm_check;
ALTER TABLE dkim_keys ADD CONSTRAINT dkim_keys_algorithm_check CHECK (algorithm IN ('ed25519', 'rsa2048', 'rsa4096'));

ALTER TABLE relayhosts ADD COLUMN IF NOT EXISTS sender_domain TEXT;

ALTER TABLE tls_policies ADD COLUMN IF NOT EXISTS params TEXT NOT NULL DEFAULT '';
ALTER TABLE tls_policies DROP CONSTRAINT IF EXISTS tls_policies_policy_check;
ALTER TABLE tls_policies ADD CONSTRAINT tls_policies_policy_check CHECK (policy IN ('none', 'opportunistic', 'encrypt', 'dane', 'dane_only', 'fingerprint', 'verify', 'secure'));

CREATE TABLE IF NOT EXISTS transport_maps (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    destination TEXT NOT NULL UNIQUE,
    nexthop     TEXT NOT NULL,
    username    TEXT,
    password    TEXT,
    active      BOOLEAN NOT NULL DEFAULT TRUE,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS forwarding_hosts (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    host             TEXT NOT NULL UNIQUE,
    keep_spam_filter BOOLEAN NOT NULL DEFAULT FALSE,
    description      TEXT NOT NULL DEFAULT '',
    active           BOOLEAN NOT NULL DEFAULT TRUE,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS bcc_maps (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    local_dest TEXT NOT NULL,
    bcc_dest   TEXT NOT NULL,
    domain     TEXT NOT NULL,
    bcc_type   TEXT NOT NULL CHECK (bcc_type IN ('sender', 'recipient')),
    active     BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS recipient_maps (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    source_pattern TEXT NOT NULL UNIQUE,
    target_address TEXT NOT NULL,
    active         BOOLEAN NOT NULL DEFAULT TRUE,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS spam_policies (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    scope      TEXT NOT NULL,
    kind       TEXT NOT NULL CHECK (kind IN ('whitelist', 'blacklist')),
    value      TEXT NOT NULL,
    active     BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS mta_sts_policies (
    domain     TEXT PRIMARY KEY,
    mode       TEXT NOT NULL CHECK (mode IN ('enforce', 'testing', 'none')),
    mx_hosts   TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    max_age    BIGINT NOT NULL DEFAULT 86400,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS totp_enrollments (
    username             TEXT PRIMARY KEY,
    secret_base32        TEXT NOT NULL,
    verified             BOOLEAN NOT NULL DEFAULT FALSE,
    recovery_code_hashes TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS webauthn_credentials (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    username       TEXT NOT NULL,
    credential_id  TEXT NOT NULL UNIQUE,
    public_key_b64 TEXT NOT NULL,
    label          TEXT NOT NULL DEFAULT '',
    sign_count     INTEGER NOT NULL DEFAULT 0,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS oauth2_clients (
    client_id          TEXT PRIMARY KEY,
    client_secret_hash TEXT NOT NULL,
    name               TEXT NOT NULL,
    redirect_uris      TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    allowed_scopes     TEXT[] NOT NULL DEFAULT ARRAY['openid', 'profile', 'email']::TEXT[],
    active             BOOLEAN NOT NULL DEFAULT TRUE,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS oauth2_auth_codes (
    code_hash             TEXT PRIMARY KEY,
    client_id             TEXT NOT NULL REFERENCES oauth2_clients(client_id) ON DELETE CASCADE,
    username              TEXT NOT NULL,
    redirect_uri          TEXT NOT NULL,
    scope                 TEXT NOT NULL,
    code_challenge        TEXT,
    code_challenge_method TEXT,
    nonce                 TEXT,
    expires_at            TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS oauth2_tokens (
    id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    access_token_hash  TEXT NOT NULL UNIQUE,
    refresh_token_hash TEXT UNIQUE,
    client_id          TEXT NOT NULL REFERENCES oauth2_clients(client_id) ON DELETE CASCADE,
    username           TEXT NOT NULL,
    scope              TEXT NOT NULL,
    expires_at         TIMESTAMPTZ NOT NULL,
    revoked            BOOLEAN NOT NULL DEFAULT FALSE,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
