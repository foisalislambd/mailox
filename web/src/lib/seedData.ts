import type {
  AdminUser,
  Alias,
  AppPassword,
  AuditLogEntry,
  BanEntry,
  BccMap,
  CalendarEvent,
  ContactItem,
  DkimKey,
  Domain,
  ForwardingHost,
  Mailbox,
  OAuth2Client,
  QuarantineItem,
  QueuedMessage,
  RateLimitRule,
  RecipientMap,
  RelayHost,
  ServiceHealth,
  TlsPolicy,
  TransportMap,
  WebmailMessage,
} from "../types/api";

const now = new Date().toISOString();

export const SEED_SERVICES: ServiceHealth[] = [
  { name: "mailox-api", status: "healthy", detail: "HTTP/2 + Admin API + ACME TLS + CSRF active (v0.1.0)", checked_at: now },
  { name: "mxwire-smtp", status: "healthy", detail: "SMTP :25 / Submission :587 / SMTPS :465 · DANE TLSA + BDAT + Milter v6", checked_at: now },
  { name: "dovecrate-store", status: "healthy", detail: "IMAP4rev2 :993 / LMTP :24 / JMAP / Sieve :4190 · Tantivy FTS ready", checked_at: now },
  { name: "mxshield-spam", status: "healthy", detail: "Milter v6 + 60+ Spam Rules + BIMI/DMARC/DKIM + Bayes + ClamAV", checked_at: now },
  { name: "davbay-dav", status: "healthy", detail: "CalDAV + CardDAV + RFC 6638 Auto-Scheduling + WebDAV ACL", checked_at: now },
  { name: "postgresql-17", status: "healthy", detail: "PostgreSQL 17 · Pool 6/20 connections · 1.2ms avg query", checked_at: now },
  { name: "valkey-8", status: "healthy", detail: "Valkey 8 · Fail2Ban Guard + Greylisting + Ratelimit cache", checked_at: now },
];

export const SEED_DOMAINS: Domain[] = [
  {
    domain: "foisal.org",
    description: "Primary production corporate & personal mail domain",
    max_aliases: 400,
    max_mailboxes: 50,
    default_mailbox_quota_bytes: 5 * 1024 ** 3,
    max_domain_quota_bytes: 100 * 1024 ** 3,
    backup_mx: false,
    relay_all_recipients: false,
    active: true,
    created_at: "2026-10-12T08:15:00Z",
    updated_at: now,
  },
  {
    domain: "mailox.dev",
    description: "Mailox Rust suite engineering & automated alerts",
    max_aliases: 200,
    max_mailboxes: 25,
    default_mailbox_quota_bytes: 3 * 1024 ** 3,
    max_domain_quota_bytes: 50 * 1024 ** 3,
    backup_mx: false,
    relay_all_recipients: false,
    active: true,
    created_at: "2026-11-04T14:20:00Z",
    updated_at: now,
  },
  {
    domain: "acme-relay.io",
    description: "Transactional outbound relay & backup MX domain",
    max_aliases: 100,
    max_mailboxes: 10,
    default_mailbox_quota_bytes: 2 * 1024 ** 3,
    max_domain_quota_bytes: 20 * 1024 ** 3,
    backup_mx: true,
    relay_all_recipients: false,
    active: true,
    created_at: "2026-12-01T10:00:00Z",
    updated_at: now,
  },
];

export const SEED_MAILBOXES: Mailbox[] = [
  {
    username: "foisal@foisal.org",
    local_part: "foisal",
    domain: "foisal.org",
    display_name: "Foisal Islam",
    quota_bytes: 10 * 1024 ** 3,
    used_bytes: 3.42 * 1024 ** 3,
    active: true,
    force_pw_update: false,
    imap_access: true,
    pop3_access: true,
    smtp_access: true,
    sieve_access: true,
    dav_access: true,
    created_at: "2026-10-12T08:20:00Z",
    updated_at: now,
  },
  {
    username: "postmaster@foisal.org",
    local_part: "postmaster",
    domain: "foisal.org",
    display_name: "Postmaster & DMARC Reports",
    quota_bytes: 5 * 1024 ** 3,
    used_bytes: 1.18 * 1024 ** 3,
    active: true,
    force_pw_update: false,
    imap_access: true,
    pop3_access: false,
    smtp_access: true,
    sieve_access: true,
    dav_access: false,
    created_at: "2026-10-12T08:22:00Z",
    updated_at: now,
  },
  {
    username: "ops@mailox.dev",
    local_part: "ops",
    domain: "mailox.dev",
    display_name: "Mailox Operations",
    quota_bytes: 5 * 1024 ** 3,
    used_bytes: 4.12 * 1024 ** 3,
    active: true,
    force_pw_update: false,
    imap_access: true,
    pop3_access: true,
    smtp_access: true,
    sieve_access: true,
    dav_access: true,
    created_at: "2026-11-04T14:30:00Z",
    updated_at: now,
  },
  {
    username: "security@mailox.dev",
    local_part: "security",
    domain: "mailox.dev",
    display_name: "Security & Abuse Desk",
    quota_bytes: 3 * 1024 ** 3,
    used_bytes: 0.64 * 1024 ** 3,
    active: true,
    force_pw_update: false,
    imap_access: true,
    pop3_access: false,
    smtp_access: true,
    sieve_access: true,
    dav_access: true,
    created_at: "2026-11-10T09:00:00Z",
    updated_at: now,
  },
  {
    username: "billing@acme-relay.io",
    local_part: "billing",
    domain: "acme-relay.io",
    display_name: "ACME Billing Desk",
    quota_bytes: 2 * 1024 ** 3,
    used_bytes: 0.29 * 1024 ** 3,
    active: false,
    force_pw_update: true,
    imap_access: true,
    pop3_access: false,
    smtp_access: true,
    sieve_access: false,
    dav_access: false,
    created_at: "2026-12-01T10:15:00Z",
    updated_at: now,
  },
];

export const SEED_ALIASES: Alias[] = [
  {
    id: "11111111-1111-4111-8111-111111111101",
    address: "hello@foisal.org",
    goto: ["foisal@foisal.org"],
    domain: "foisal.org",
    active: true,
    is_catch_all: false,
    created_at: "2026-10-12T09:00:00Z",
    updated_at: now,
  },
  {
    id: "11111111-1111-4111-8111-111111111102",
    address: "alerts@mailox.dev",
    goto: ["ops@mailox.dev", "foisal@foisal.org"],
    domain: "mailox.dev",
    active: true,
    is_catch_all: false,
    created_at: "2026-11-05T11:30:00Z",
    updated_at: now,
  },
  {
    id: "11111111-1111-4111-8111-111111111103",
    address: "@acme-relay.io",
    goto: ["ops@mailox.dev"],
    domain: "acme-relay.io",
    active: true,
    is_catch_all: true,
    created_at: "2026-12-02T07:10:00Z",
    updated_at: now,
  },
];

export const SEED_DKIM: Record<string, DkimKey[]> = {
  "foisal.org": [
    {
      id: "22222222-2222-4222-8222-222222222201",
      domain: "foisal.org",
      selector: "mx202612",
      algorithm: "rsa2048",
      public_key_b64: "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAu7V9x...",
      dns_txt_record: 'mx202612._domainkey.foisal.org. IN TXT "v=DKIM1; k=rsa; p=MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAu7V9xP2mQ9LkR4vW0fT8sY3nB6cD1eF5gH7jK2mN8pQ4rS6tU9vW2xY5zA8bC1dE4fG7hJ0kL3mN6pQ9rS2tU5vW8xY1zA4bC7dE0fG3hJ6kL9mN2pQ5rS8tU1vW4xY7zA0bC3dE6fG9hJ2kL5mN8pQ1rS4tU7vW0xY3zA6bC9dE2fG5hJ8kL1mN4pQIDAQAB"',
      active: true,
      created_at: "2026-12-01T00:00:00Z",
    },
    {
      id: "22222222-2222-4222-8222-222222222202",
      domain: "foisal.org",
      selector: "ed202612",
      algorithm: "ed25519",
      public_key_b64: "MCowBQYDK2VwAyEAxK9mN2pQ5rS8tU1vW4xY7zA0bC3dE6fG9hJ2kL5mN8o=",
      dns_txt_record: 'ed202612._domainkey.foisal.org. IN TXT "v=DKIM1; k=ed25519; p=MCowBQYDK2VwAyEAxK9mN2pQ5rS8tU1vW4xY7zA0bC3dE6fG9hJ2kL5mN8o="',
      active: true,
      created_at: "2026-12-10T06:30:00Z",
    },
  ],
  "mailox.dev": [
    {
      id: "22222222-2222-4222-8222-222222222203",
      domain: "mailox.dev",
      selector: "mailox",
      algorithm: "rsa2048",
      public_key_b64: "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAv8K2y...",
      dns_txt_record: 'mailox._domainkey.mailox.dev. IN TXT "v=DKIM1; k=rsa; p=MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAv8K2yR4nL9mP3vW7xZ1bC5dE8fG2hJ6kL0mN4pQ8rS2tU6vW0xY4zA8bC2dE6fG0hJ4kL8mN2pQ6rS0tU4vW8xY2zA6bC0dE4fG8hJ2kL6mN0pQ4rS8tU2vW6xY0zA4bC8dE2fG6hJ0kL4mN8pQ2rS6tU0vW4xY8zA2bC6dE0fG4hJ8kL2mN6pQIDAQAB"',
      active: true,
      created_at: "2026-11-04T14:25:00Z",
    },
  ],
};

export const SEED_QUARANTINE: QuarantineItem[] = [
  {
    id: "33333333-3333-4333-8333-333333333301",
    queue_id: "MXQ-9A84C1",
    sender: "invoice-dept@paypa1-billing-verify.ru",
    recipient: "foisal@foisal.org",
    subject: "URGENT: Your Wire Transfer #99412 Requires Immediate Verification",
    spam_score: 18.4,
    symbols: ["SPF_FAIL", "DMARC_POLICY_QUARANTINE", "BEC_WIRE_URGENCY", "LOOKALIKE_DOMAIN", "BAYES_SPAM"],
    action: "quarantine",
    raw_size_bytes: 28410,
    released: false,
    created_at: "2026-12-18T15:12:00Z",
  },
  {
    id: "33333333-3333-4333-8333-333333333302",
    queue_id: "MXQ-7F20B4",
    sender: "newsletter@promo-blast-44.xyz",
    recipient: "ops@mailox.dev",
    subject: "100% Free Crypto Yield — Claim Before Midnight!",
    spam_score: 12.1,
    symbols: ["RBL_SPAMHAUS_ZEN", "HTML_IMAGE_ONLY", "CRYPTO_SCAM_PHRASE", "MISSING_MID"],
    action: "quarantine",
    raw_size_bytes: 64200,
    released: false,
    created_at: "2026-12-18T13:45:00Z",
  },
  {
    id: "33333333-3333-4333-8333-333333333303",
    queue_id: "MXQ-4D19E8",
    sender: "reports@legacy-erp.partner.net",
    recipient: "billing@acme-relay.io",
    subject: "Q4 Reconciliation Export (Invoice_2026_Q4.zip)",
    spam_score: 7.2,
    symbols: ["ARCHIVE_PASSWORD_PROTECTED", "SPF_SOFTFAIL", "BAYES_HAM"],
    action: "quarantine",
    raw_size_bytes: 192400,
    released: false,
    created_at: "2026-12-18T11:08:00Z",
  },
];

export const SEED_MAILQ: QueuedMessage[] = [
  {
    id: "Q-20261218-88A1",
    sender: "ops@mailox.dev",
    recipients: ["admin@slow-mx.partner-corp.de"],
    size_bytes: 14820,
    attempts: 2,
    last_error: "450 4.2.0 Greylisted, please retry in 300s (mx1.partner-corp.de:25)",
    next_attempt_at: "2026-12-18T17:05:00Z",
    created_at: "2026-12-18T16:40:00Z",
  },
  {
    id: "Q-20261218-91C4",
    sender: "postmaster@foisal.org",
    recipients: ["dmarc-rua@external-collector.org"],
    size_bytes: 8420,
    attempts: 1,
    last_error: "421 4.7.0 Temporary TLS handshake timeout (DANE TLSA retry)",
    next_attempt_at: "2026-12-18T17:02:00Z",
    created_at: "2026-12-18T16:52:00Z",
  },
];

export const SEED_BANS: BanEntry[] = [
  {
    ip: "185.220.101.47",
    reason: "12 failed SASL AUTH attempts in 90s (Postscreen + Valkey Guard)",
    service: "mxwire-submission",
    banned_at: "2026-12-18T15:50:00Z",
    expires_at: "2026-12-18T16:50:00Z",
  },
  {
    ip: "91.240.118.172",
    reason: "SMTP smuggling bare LF/CR sequence rejected",
    service: "mxwire-smtp",
    banned_at: "2026-12-18T14:22:00Z",
    expires_at: "2026-12-18T18:22:00Z",
  },
  {
    ip: "45.148.10.94",
    reason: "IMAP credential stuffing threshold exceeded (10/600s)",
    service: "dovecrate-imap",
    banned_at: "2026-12-18T16:10:00Z",
    expires_at: "2026-12-18T17:10:00Z",
  },
];

export const SEED_TRANSPORTS: TransportMap[] = [
  { id: "tr-1", destination: "internal.foisal.org", nexthop: "lmtp:[127.0.0.1]:24", username: null, active: true, created_at: now },
  { id: "tr-2", destination: "partner-vpn.local", nexthop: "smtp:[10.24.0.15]:2525", username: "relay-svc", active: true, created_at: now },
];

export const SEED_RELAYHOSTS: RelayHost[] = [
  { id: "rh-1", hostname: "email-smtp.us-east-1.amazonaws.com", port: 587, username: "AKIA***RELAY", sender_domain: "acme-relay.io", active: true, created_at: now },
];

export const SEED_FWDHOSTS: ForwardingHost[] = [
  { id: "fh-1", host: "198.51.100.24/32", keep_spam_filter: false, description: "Trusted upstream inbound MX gateway", active: true, created_at: now },
];

export const SEED_TLS_POLICIES: TlsPolicy[] = [
  { id: "tp-1", destination: "foisal.org", policy: "dane_only", params: "", active: true, created_at: now },
  { id: "tp-2", destination: "bank-partner.com", policy: "secure", params: "match=.bank-partner.com", active: true, created_at: now },
];

export const SEED_BCC_MAPS: BccMap[] = [
  { id: "bc-1", local_dest: "billing@acme-relay.io", bcc_dest: "audit@foisal.org", domain: "acme-relay.io", bcc_type: "recipient", active: true, created_at: now },
];

export const SEED_RECIPIENT_MAPS: RecipientMap[] = [
  { id: "rm-1", source_pattern: "support+*@foisal.org", target_address: "ops@mailox.dev", active: true, created_at: now },
];

export const SEED_RATELIMITS: RateLimitRule[] = [
  { id: "rl-1", object: "foisal.org", max_messages: 500, timeframe_secs: 3600, created_at: now },
  { id: "rl-2", object: "billing@acme-relay.io", max_messages: 60, timeframe_secs: 600, created_at: now },
];

export const SEED_ADMINS: AdminUser[] = [
  { username: "bootstrap-admin", role: "super_admin", allowed_domains: [], acl_permissions: ["*"], active: true, created_at: "2026-10-12T08:00:00Z" },
  { username: "acme-ops", role: "domain_admin", allowed_domains: ["acme-relay.io"], acl_permissions: ["mailboxes", "aliases", "quarantine"], active: true, created_at: "2026-12-01T10:05:00Z" },
];

export const SEED_APP_PASSWORDS: AppPassword[] = [
  { id: "ap-1", mailbox_username: "foisal@foisal.org", label: "Apple Mail (MacBook Pro)", protocols: ["imap", "smtp", "dav"], active: true, created_at: "2026-11-18T09:00:00Z" },
  { id: "ap-2", mailbox_username: "foisal@foisal.org", label: "DAVx5 Android Calendar", protocols: ["dav"], active: true, created_at: "2026-12-05T18:30:00Z" },
];

export const SEED_OAUTH_CLIENTS: OAuth2Client[] = [
  { client_id: "mailox-webmail-pkce", name: "Mailox Webmail & DAV SPA", redirect_uris: ["https://mail.foisal.org/webmail/callback"], allowed_scopes: ["openid", "profile", "email", "mail.read", "dav"], active: true, created_at: "2026-11-20T12:00:00Z" },
];

export const SEED_AUDIT_LOGS: AuditLogEntry[] = [
  { id: "al-1", actor: "bootstrap-admin", action: "dkim.rotate", target: "foisal.org:ed202612", details: "algorithm=Ed25519, deactivated=0", created_at: "2026-12-18T16:15:00Z" },
  { id: "al-2", actor: "bootstrap-admin", action: "quarantine.release", target: "MXQ-2A10F7", details: "LMTP reinjected to ops@mailox.dev", created_at: "2026-12-18T15:40:00Z" },
  { id: "al-3", actor: "bootstrap-admin", action: "ban.create", target: "185.220.101.47", details: "service=mxwire-submission duration=3600s", created_at: "2026-12-18T15:50:00Z" },
  { id: "al-4", actor: "acme-ops", action: "mailbox.create", target: "billing@acme-relay.io", details: "quota=2GiB active=true", created_at: "2026-12-18T12:05:00Z" },
];

export const SEED_WEBMAIL: WebmailMessage[] = [
  {
    id: "msg-1",
    folder: "inbox",
    from: "ci-bot@github.com",
    fromName: "GitHub Actions",
    to: ["foisal@foisal.org"],
    subject: "[foisalislambd/mailox] Phase 5 CI passed — 56/56 tests & PostgreSQL 17 integration green",
    preview: "All jobs succeeded: Format, Clippy, Workspace Tests, Live PostgreSQL 17 & Valkey 8 Integration, and Production Docker Build.",
    body: `Hello Foisal,

The CI pipeline for foisalislambd/mailox (commit c9f023c on main) completed with zero warnings:

  ✓ Format, Clippy, Tests & Gate ............ 56/56 passed (GATE-OK)
  ✓ Live PostgreSQL 17 & Valkey 8 ........... All integration tests passed
  ✓ Production Docker Image ................. Multi-stage build succeeded

Artifacts and Prometheus /metrics benchmarks have been archived for release v0.1.0.

— GitHub Actions`,
    receivedAt: "10:42 PM",
    unread: true,
    starred: true,
    hasAttachment: false,
    spamScore: -1.8,
    dkimPass: true,
    spfPass: true,
    dmarcPass: true,
  },
  {
    id: "msg-2",
    folder: "inbox",
    from: "postmaster@foisal.org",
    fromName: "Mailox Watchdog",
    to: ["foisal@foisal.org"],
    subject: "Daily DMARC Aggregate Report (RUA) & TLS-RPT Summary — foisal.org",
    preview: "100% DMARC alignment across 1,428 outbound messages (RSA-2048 + Ed25519 dual DKIM). Zero DANE TLSA failures.",
    body: `Mailox Daily Deliverability Report — foisal.org

1. DMARC RUA Alignment: 1,428 / 1,428 passed (100.0%)
   - DKIM Dual-Sign: mx202612 (RSA-2048) + ed202612 (Ed25519)
   - SPF Strict (-all): 100.0% pass
   - BIMI SVG Tiny PS + VMC: Verified

2. RFC 8460 TLS-RPT & DANE:
   - Outbound TLS 1.3 encrypted sessions: 99.4%
   - DNSSEC-validated DANE TLSA matches: 142/142

3. MxShield Anti-Spam:
   - Total scanned via Milter v6: 2,190
   - Clean delivered via LMTP: 1,984
   - Quarantined: 3 · Rejected: 203`,
    receivedAt: "9:15 PM",
    unread: true,
    starred: false,
    hasAttachment: true,
    attachmentName: "dmarc-rua-2026-12-18.xml.gz",
    spamScore: -2.4,
    dkimPass: true,
    spfPass: true,
    dmarcPass: true,
  },
  {
    id: "msg-3",
    folder: "inbox",
    from: "sarah.chen@cloudflare-partner.io",
    fromName: "Sarah Chen",
    to: ["foisal@foisal.org"],
    subject: "Re: Mailox Rust Stack Migration — DNS & PTR Verification Complete",
    preview: "Hi Foisal, reverse DNS (PTR) and TLSA 3 1 1 records for mail.foisal.org have propagated globally across all edge resolvers.",
    body: `Hi Foisal,

Quick confirmation that your PTR record for mail.foisal.org and the DANE TLSA 3 1 1 record on _25._tcp.mail.foisal.org have fully propagated.

We ran a test delivery from Gmail, Outlook, and Fastmail into your mxwire + dovecrate stack—SUBMISSION (587), IMAPS (993), JMAP, and CalDAV autodiscovery all worked cleanly on the first try.

Best regards,
Sarah Chen`,
    receivedAt: "6:30 PM",
    unread: false,
    starred: true,
    hasAttachment: false,
    spamScore: -0.9,
    dkimPass: true,
    spfPass: true,
    dmarcPass: true,
  },
  {
    id: "msg-4",
    folder: "sent",
    from: "foisal@foisal.org",
    fromName: "Foisal Islam",
    to: ["sarah.chen@cloudflare-partner.io"],
    subject: "Mailox Rust Stack Migration — DNS & PTR Verification",
    preview: "Hey Sarah, we just switched mail.foisal.org over to our pure-Rust Mailox suite (mxwire + dovecrate + mxshield + davbay).",
    body: `Hey Sarah,

We just switched mail.foisal.org over to our pure-Rust Mailox suite (mxwire + dovecrate + mxshield + davbay). Could you confirm PTR and TLSA 3 1 1 propagation from your side?

Thanks,
Foisal`,
    receivedAt: "5:45 PM",
    unread: false,
    starred: false,
    hasAttachment: false,
    spamScore: 0.0,
    dkimPass: true,
    spfPass: true,
    dmarcPass: true,
  },
  {
    id: "msg-5",
    folder: "drafts",
    from: "foisal@foisal.org",
    fromName: "Foisal Islam",
    to: ["team@mailox.dev"],
    subject: "Mailox v0.1.0 Public Launch Notes",
    preview: "Drafting release announcement covering mxwire, dovecrate, mxshield, davbay, and the new Vite Admin + Webmail console...",
    body: `Team,

Here is the draft changelog for Mailox v0.1.0:
- Pure-Rust modular alternative to Mailcow
- Unified Vite + React + Tailwind Admin Console & JMAP/DAV Webmail
- Zero Node.js runtime in production Docker image`,
    receivedAt: "4:10 PM",
    unread: false,
    starred: false,
    hasAttachment: false,
    spamScore: 0.0,
    dkimPass: true,
    spfPass: true,
    dmarcPass: true,
  },
  {
    id: "msg-6",
    folder: "junk",
    from: "promo@discount-vps-deals.biz",
    fromName: "Cheap VPS Deals",
    to: ["foisal@foisal.org"],
    subject: "Unmetered SMTP Relay $1.99/mo — No Verification!",
    preview: "Flagged by MxShield (score 9.6): BULK_MAILER, URIBL_BLACK, BAYES_SPAM.",
    body: `This message was automatically filed to Junk by MxShield (X-Spam-Score: 9.6).`,
    receivedAt: "Yesterday",
    unread: false,
    starred: false,
    hasAttachment: false,
    spamScore: 9.6,
    dkimPass: false,
    spfPass: false,
    dmarcPass: false,
  },
];

export const SEED_EVENTS: CalendarEvent[] = [
  {
    id: "ev-1",
    title: "Mailox v0.1.0 Release Cut & Docker Push",
    date: "2026-12-18",
    startTime: "11:00",
    endTime: "12:00",
    location: "mail.foisal.org / GitHub",
    calendar: "Engineering",
    color: "blue",
    attendees: ["foisal@foisal.org", "ops@mailox.dev"],
    notes: "Tag v0.1.0 across mxwire, dovecrate, mxshield, davbay, and mailox.",
  },
  {
    id: "ev-2",
    title: "DKIM Ed25519 Key Rotation Audit",
    date: "2026-12-19",
    startTime: "15:00",
    endTime: "15:45",
    location: "Admin Console",
    calendar: "Security",
    color: "emerald",
    attendees: ["security@mailox.dev"],
    notes: "Verify DNS propagation for selector ed202612 on foisal.org.",
  },
  {
    id: "ev-3",
    title: "Thunderbird & Apple Mail CalDAV Sync Review",
    date: "2026-12-21",
    startTime: "10:00",
    endTime: "11:00",
    location: "Jitsi / Remote",
    calendar: "Engineering",
    color: "violet",
    attendees: ["foisal@foisal.org", "sarah.chen@cloudflare-partner.io"],
    notes: "Test RFC 6638 scheduling invites and iMIP replies.",
  },
  {
    id: "ev-4",
    title: "Quarterly Backup Restore Drill (SHA-256 tar.gz)",
    date: "2026-12-24",
    startTime: "09:30",
    endTime: "10:30",
    location: "Staging Box",
    calendar: "Operations",
    color: "amber",
    attendees: ["ops@mailox.dev"],
    notes: "Run mailox restore --input backup.tar.gz on clean PostgreSQL 17 instance.",
  },
];

export const SEED_CONTACTS: ContactItem[] = [
  {
    id: "ct-1",
    name: "Foisal Islam",
    email: "foisal@foisal.org",
    phone: "+880 1700-000001",
    organization: "Mailox / Foisal.org",
    role: "Founder & Principal Systems Engineer",
    addressBook: "Personal",
    notes: "Primary super-admin mailbox and PGP/DKIM key owner.",
  },
  {
    id: "ct-2",
    name: "Sarah Chen",
    email: "sarah.chen@cloudflare-partner.io",
    phone: "+1 (415) 555-0192",
    organization: "Cloudflare Partner Network",
    role: "DNS & Deliverability Architect",
    addressBook: "Work",
    notes: "Handles PTR, DNSSEC, and DANE TLSA peering checks.",
  },
  {
    id: "ct-3",
    name: "Mailox Operations Desk",
    email: "ops@mailox.dev",
    phone: "+1 (650) 555-0148",
    organization: "Mailox Engineering",
    role: "SRE & Watchdog Alerts",
    addressBook: "Work",
    notes: "Receives Watchdog alerts, TLS expiry warnings, and quarantine digests.",
  },
  {
    id: "ct-4",
    name: "Security & Abuse Response",
    email: "security@mailox.dev",
    phone: "+1 (650) 555-0199",
    organization: "Mailox Engineering",
    role: "Incident Response",
    addressBook: "Work",
    notes: "RFC 9116 security.txt contact and DMARC RUF/RUA escalation.",
  },
];
