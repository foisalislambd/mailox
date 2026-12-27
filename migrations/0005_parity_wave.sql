-- Parity wave: per-mailbox/domain spam settings, mailbox templates,
-- IMAP sync jobs. Payloads are JSONB documents owned by the Rust
-- models; key columns exist for lookup/uniqueness only.
CREATE TABLE IF NOT EXISTS spam_settings (
    scope      TEXT PRIMARY KEY,
    payload    JSONB NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS mailbox_templates (
    id         UUID PRIMARY KEY,
    name       TEXT NOT NULL,
    payload    JSONB NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS sync_jobs (
    id         UUID PRIMARY KEY,
    mailbox    TEXT NOT NULL,
    status     TEXT NOT NULL DEFAULT 'idle',
    payload    JSONB NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS sync_jobs_mailbox_idx ON sync_jobs (mailbox);
