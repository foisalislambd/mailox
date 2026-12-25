-- Mailox wave2 (M1): sieve filters, vacation/auto-reply, mailbox
-- forwarding, domain aliases, temporary (expiring) aliases.

ALTER TABLE aliases ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS idx_aliases_expires_at ON aliases(expires_at)
    WHERE expires_at IS NOT NULL;

ALTER TABLE domain_aliases ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE TABLE IF NOT EXISTS sieve_filters (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    mailbox_username TEXT NOT NULL REFERENCES mailboxes(username) ON DELETE CASCADE,
    name             TEXT NOT NULL,
    priority         INTEGER NOT NULL DEFAULT 100,
    active           BOOLEAN NOT NULL DEFAULT TRUE,
    match_field      TEXT NOT NULL CHECK (match_field IN ('from','to','cc','subject','header','body')),
    match_header     TEXT,
    match_type       TEXT NOT NULL DEFAULT 'contains'
                     CHECK (match_type IN ('contains','is','matches','not_contains')),
    match_value      TEXT NOT NULL,
    action_type      TEXT NOT NULL
                     CHECK (action_type IN ('fileinto','redirect','discard','reject','keep')),
    action_value     TEXT,
    stop             BOOLEAN NOT NULL DEFAULT TRUE,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_sieve_filters_mailbox
    ON sieve_filters(mailbox_username, priority);

CREATE TABLE IF NOT EXISTS vacation_settings (
    mailbox_username TEXT PRIMARY KEY REFERENCES mailboxes(username) ON DELETE CASCADE,
    active           BOOLEAN NOT NULL DEFAULT TRUE,
    subject          TEXT NOT NULL DEFAULT '',
    body             TEXT NOT NULL,
    start_at         TIMESTAMPTZ,
    end_at           TIMESTAMPTZ,
    interval_days    INTEGER NOT NULL DEFAULT 1 CHECK (interval_days BETWEEN 1 AND 365),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS mailbox_forwarding (
    mailbox_username TEXT PRIMARY KEY REFERENCES mailboxes(username) ON DELETE CASCADE,
    destinations     TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    keep_copy        BOOLEAN NOT NULL DEFAULT TRUE,
    active           BOOLEAN NOT NULL DEFAULT TRUE,
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
