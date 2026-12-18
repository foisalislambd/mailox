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
  DnsRecordCheck,
  Domain,
  ForwardingHost,
  MailActivityEvent,
  Mailbox,
  MailFlowPoint,
  OAuth2Client,
  QuarantineItem,
  QueuedMessage,
  RateLimitRule,
  RecipientMap,
  RelayHost,
  ServiceHealth,
  TlsPolicy,
  TransportMap,
  UnifiedLogEntry,
  WebmailMessage,
} from "../types/api";

const now = "2026-12-18T17:20:00Z";

export const SEED_SERVICES: ServiceHealth[] = [
  { name: "mxwire", status: "healthy", detail: "SMTP :25 · :587 · :465 · 1.4ms", checked_at: now },
  { name: "mxshield", status: "healthy", detail: "Milter v6 · 64 rules · Bayes + ClamAV", checked_at: now },
  { name: "dovecrate", status: "healthy", detail: "IMAP :993 · JMAP · LMTP :24 · 2.1ms", checked_at: now },
  { name: "davbay", status: "healthy", detail: "CalDAV + CardDAV · RFC 6638 · 3.0ms", checked_at: now },
  { name: "mailox", status: "healthy", detail: "Admin API :8080 · ACME TLS · v0.1.0", checked_at: now },
  { name: "postgresql-17", status: "healthy", detail: "PG 17 · Pool 6/20 · 1.1ms avg", checked_at: now },
  { name: "valkey-8", status: "healthy", detail: "Valkey 8 · Fail2Ban + Greylist cache", checked_at: now },
];

export const SEED_MAIL_FLOW_24H: MailFlowPoint[] = [
  { hour: "00:00", delivered: 310, deferred: 1, quarantined: 0, rejected: 8 },
  { hour: "01:00", delivered: 264, deferred: 0, quarantined: 0, rejected: 6 },
  { hour: "02:00", delivered: 228, deferred: 0, quarantined: 0, rejected: 5 },
  { hour: "03:00", delivered: 196, deferred: 1, quarantined: 0, rejected: 9 },
  { hour: "04:00", delivered: 242, deferred: 0, quarantined: 0, rejected: 7 },
  { hour: "05:00", delivered: 338, deferred: 1, quarantined: 0, rejected: 11 },
  { hour: "06:00", delivered: 486, deferred: 2, quarantined: 0, rejected: 14 },
  { hour: "07:00", delivered: 642, deferred: 1, quarantined: 0, rejected: 10 },
  { hour: "08:00", delivered: 814, deferred: 2, quarantined: 0, rejected: 12 },
  { hour: "09:00", delivered: 960, deferred: 1, quarantined: 0, rejected: 15 },
  { hour: "10:00", delivered: 1048, deferred: 3, quarantined: 0, rejected: 11 },
  { hour: "11:00", delivered: 984, deferred: 1, quarantined: 1, rejected: 9 },
  { hour: "12:00", delivered: 872, deferred: 2, quarantined: 0, rejected: 13 },
  { hour: "13:00", delivered: 916, deferred: 1, quarantined: 1, rejected: 14 },
  { hour: "14:00", delivered: 1020, deferred: 2, quarantined: 0, rejected: 11 },
  { hour: "15:00", delivered: 1086, deferred: 1, quarantined: 1, rejected: 16 },
  { hour: "16:00", delivered: 940, deferred: 2, quarantined: 0, rejected: 10 },
  { hour: "17:00", delivered: 824, deferred: 1, quarantined: 0, rejected: 8 },
  { hour: "18:00", delivered: 690, deferred: 0, quarantined: 0, rejected: 7 },
  { hour: "19:00", delivered: 584, deferred: 1, quarantined: 0, rejected: 6 },
  { hour: "20:00", delivered: 492, deferred: 0, quarantined: 0, rejected: 5 },
  { hour: "21:00", delivered: 412, deferred: 1, quarantined: 0, rejected: 4 },
  { hour: "22:00", delivered: 344, deferred: 0, quarantined: 0, rejected: 4 },
  { hour: "23:00", delivered: 328, deferred: 0, quarantined: 0, rejected: 3 },
];

export const SEED_ACTIVITY_STREAM: MailActivityEvent[] = [
  {
    id: "act-1",
    time: "23:24:18",
    direction: "IN",
    protocol: "SMTP",
    from: "ci-bot@github.com",
    to: "foisal@foisal.org",
    status: "delivered",
    latencyMs: 38,
    detail: "TLS 1.3 · SPF/DKIM/DMARC pass · LMTP → dovecrate",
  },
  {
    id: "act-2",
    time: "23:22:04",
    direction: "OUT",
    protocol: "JMAP",
    from: "foisal@foisal.org",
    to: "sarah.chen@cloudflare-partner.io",
    status: "delivered",
    latencyMs: 142,
    detail: "Dual-DKIM (rsa2048 + ed25519) · DANE TLSA verified",
  },
  {
    id: "act-3",
    time: "23:19:47",
    direction: "IN",
    protocol: "SMTP",
    from: "invoice-dept@paypa1-billing-verify.ru",
    to: "foisal@foisal.org",
    status: "quarantined",
    latencyMs: 64,
    detail: "MxShield score 18.4 (BEC_WIRE_URGENCY, SPF_FAIL)",
  },
  {
    id: "act-4",
    time: "23:16:11",
    direction: "OUT",
    protocol: "SMTP",
    from: "ops@mailox.dev",
    to: "admin@slow-mx.partner-corp.de",
    status: "deferred",
    latencyMs: 1210,
    detail: "450 4.2.0 Greylisted, retry queued in 300s",
  },
  {
    id: "act-5",
    time: "23:12:55",
    direction: "IN",
    protocol: "SMTP",
    from: "bounce@spamhaus-listed-41.xyz",
    to: "postmaster@foisal.org",
    status: "rejected",
    latencyMs: 19,
    detail: "554 5.7.1 RBL_SPAMHAUS_ZEN · Postscreen drop",
  },
  {
    id: "act-6",
    time: "23:08:30",
    direction: "IN",
    protocol: "LMTP",
    from: "stripe-billing@stripe.com",
    to: "foisal@foisal.org",
    status: "delivered",
    latencyMs: 24,
    detail: "TLS 1.3 · BIMI VMC verified · Score -2.1",
  },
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

export const SEED_DNS_CHECKS: Record<string, DnsRecordCheck[]> = {
  "foisal.org": [
    {
      type: "MX",
      label: "MX",
      host: "foisal.org",
      value: "10 mail.foisal.org.",
      priority: 10,
      status: "verified",
      detail: "Resolves to 198.51.100.24 with valid PTR mail.foisal.org",
    },
    {
      type: "TXT",
      label: "SPF",
      host: "foisal.org",
      value: "v=spf1 mx a:mail.foisal.org -all",
      status: "verified",
      detail: "Strict -all policy · 2/10 DNS lookups used",
    },
    {
      type: "TXT",
      label: "DKIM (RSA-2048)",
      host: "mx202612._domainkey.foisal.org",
      value: "v=DKIM1; k=rsa; p=MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAu7V9xP2mQ9LkR4vW0fT8sY3nB6cD1eF5gH7jK2mN8pQ4rS6tU9vW2xY5zA8bC1dE4fG7hJ0kL3mN6pQ9rS2tU5vW8xY1zA4bC7dE0fG3hJ6kL9mN2pQ5rS8tU1vW4xY7zA0bC3dE6fG9hJ2kL5mN8pQ1rS4tU7vW0xY3zA6bC9dE2fG5hJ8kL1mN4pQIDAQAB",
      status: "verified",
      detail: "Active selector · Dual-signed alongside ed202612",
    },
    {
      type: "TXT",
      label: "DMARC",
      host: "_dmarc.foisal.org",
      value: "v=DMARC1; p=reject; sp=reject; adkim=s; aspf=s; rua=mailto:postmaster@foisal.org; pct=100",
      status: "verified",
      detail: "Strict alignment enforced (p=reject)",
    },
    {
      type: "TXT",
      label: "MTA-STS",
      host: "_mta-sts.foisal.org",
      value: "v=STSv1; id=20261218T000000",
      status: "verified",
      detail: "Policy served over HTTPS at mta-sts.foisal.org (mode=enforce)",
    },
    {
      type: "SRV",
      label: "Autodiscover SRV",
      host: "_imaps._tcp.foisal.org",
      value: "0 1 993 mail.foisal.org.",
      status: "verified",
      detail: "RFC 6186 autoconfig & CalDAV/CardDAV .well-known active",
    },
  ],
  "mailox.dev": [
    {
      type: "MX",
      label: "MX",
      host: "mailox.dev",
      value: "10 mail.foisal.org.",
      priority: 10,
      status: "verified",
      detail: "Points to primary mxwire listener",
    },
    {
      type: "TXT",
      label: "SPF",
      host: "mailox.dev",
      value: "v=spf1 mx include:foisal.org -all",
      status: "verified",
      detail: "Strict -all policy · 3/10 DNS lookups",
    },
    {
      type: "TXT",
      label: "DKIM (RSA-2048)",
      host: "mailox._domainkey.mailox.dev",
      value: "v=DKIM1; k=rsa; p=MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAv8K2yR4nL9mP3vW7xZ1bC5dE8fG2hJ6kL0mN4pQ8rS2tU6vW0xY4zA8bC2dE6fG0hJ4kL8mN2pQ6rS0tU4vW8xY2zA6bC0dE4fG8hJ2kL6mN0pQ4rS8tU2vW6xY0zA4bC8dE2fG6hJ0kL4mN8pQ2rS6tU0vW4xY8zA2bC6dE0fG4hJ8kL2mN6pQIDAQAB",
      status: "verified",
      detail: "Active selector verified via authoritative NS",
    },
    {
      type: "TXT",
      label: "DMARC",
      host: "_dmarc.mailox.dev",
      value: "v=DMARC1; p=quarantine; rua=mailto:ops@mailox.dev",
      status: "verified",
      detail: "Quarantine policy active",
    },
    {
      type: "TXT",
      label: "MTA-STS",
      host: "_mta-sts.mailox.dev",
      value: "v=STSv1; id=20261218T000000",
      status: "missing",
      detail: "Publish TXT record to enforce inbound TLS 1.3 for mailox.dev",
    },
    {
      type: "SRV",
      label: "Autodiscover SRV",
      host: "_imaps._tcp.mailox.dev",
      value: "0 1 993 mail.foisal.org.",
      status: "verified",
      detail: "IMAP/Submission SRV active",
    },
  ],
  "acme-relay.io": [
    {
      type: "MX",
      label: "MX",
      host: "acme-relay.io",
      value: "20 mail.foisal.org.",
      priority: 20,
      status: "verified",
      detail: "Backup MX verified",
    },
    {
      type: "TXT",
      label: "SPF",
      host: "acme-relay.io",
      value: "v=spf1 mx a:mail.foisal.org ~all",
      status: "verified",
      detail: "Softfail policy detected",
    },
    {
      type: "TXT",
      label: "DKIM",
      host: "mx202612._domainkey.acme-relay.io",
      value: "v=DKIM1; k=ed25519; p=MCowBQYDK2VwAyEAxK9mN2pQ5rS8tU1vW4xY7zA0bC3dE6fG9hJ2kL5mN8o=",
      status: "missing",
      detail: "TXT record not yet found in public DNS",
    },
    {
      type: "TXT",
      label: "DMARC",
      host: "_dmarc.acme-relay.io",
      value: "v=DMARC1; p=quarantine; rua=mailto:postmaster@acme-relay.io",
      status: "missing",
      detail: "Recommended to prevent domain spoofing",
    },
    {
      type: "TXT",
      label: "MTA-STS",
      host: "_mta-sts.acme-relay.io",
      value: "v=STSv1; id=20261218T000000",
      status: "missing",
      detail: "Not configured yet",
    },
    {
      type: "SRV",
      label: "Autodiscover SRV",
      host: "_imaps._tcp.acme-relay.io",
      value: "0 1 993 mail.foisal.org.",
      status: "verified",
      detail: "Verified",
    },
  ],
};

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
      dns_txt_record: 'mx202612._domainkey.foisal.org. IN TXT "v=DKIM1; k=rsa; p=MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAu7V9x..."',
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
      dns_txt_record: 'mailox._domainkey.mailox.dev. IN TXT "v=DKIM1; k=rsa; p=MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAv8K2y..."',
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
    sender_ip: "91.214.124.88",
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
    sender_ip: "45.142.212.19",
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
    sender_ip: "194.169.175.40",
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
    queue_state: "deferred",
    last_error: "450 4.2.0 Greylisted, please retry in 300s (mx1.partner-corp.de:25)",
    next_attempt_at: "2026-12-18T17:35:00Z",
    created_at: "2026-12-18T16:40:00Z",
  },
  {
    id: "Q-20261218-91C4",
    sender: "postmaster@foisal.org",
    recipients: ["dmarc-rua@external-collector.org"],
    size_bytes: 8420,
    attempts: 1,
    queue_state: "deferred",
    last_error: "421 4.7.0 Temporary TLS handshake timeout (DANE TLSA retry)",
    next_attempt_at: "2026-12-18T17:32:00Z",
    created_at: "2026-12-18T16:52:00Z",
  },
  {
    id: "Q-20261218-94E2",
    sender: "foisal@foisal.org",
    recipients: ["releases@rust-lang.org"],
    size_bytes: 24110,
    attempts: 0,
    queue_state: "active",
    last_error: null,
    next_attempt_at: "2026-12-18T17:21:00Z",
    created_at: "2026-12-18T17:20:48Z",
  },
];

export const SEED_BANS: BanEntry[] = [
  {
    ip: "185.220.101.47",
    reason: "12 failed SASL AUTH attempts in 90s (Postscreen + Fail2Ban)",
    service: "mxwire-submission",
    banned_at: "2026-12-18T15:50:00Z",
    expires_at: "2026-12-18T18:50:00Z",
  },
  {
    ip: "91.214.124.88",
    reason: "Repeated BEC phishing attempts (score > 18)",
    service: "mxshield-milter",
    banned_at: "2026-12-18T15:12:00Z",
    expires_at: "2026-12-19T15:12:00Z",
  },
];

export const SEED_TRANSPORTS: TransportMap[] = [
  { id: "tr-1", destination: "partner-corp.de", nexthop: "smtp:[mx1.partner-corp.de]:587", username: "relay-foisal", active: true, created_at: now },
  { id: "tr-2", destination: "archive.internal", nexthop: "lmtp:127.0.0.1:2424", username: null, active: true, created_at: now },
];

export const SEED_RELAYHOSTS: RelayHost[] = [
  { id: "rh-1", hostname: "smtp.eu.mailgun.org", port: 587, username: "postmaster@acme-relay.io", sender_domain: "acme-relay.io", active: true, created_at: now },
];

export const SEED_FWDHOSTS: ForwardingHost[] = [
  { id: "fw-1", host: "10.24.0.14", keep_spam_filter: false, description: "Internal CI runner & Prometheus alertmanager", active: true, created_at: now },
];

export const SEED_TLS_POLICIES: TlsPolicy[] = [
  { id: "tp-1", destination: "foisal.org", policy: "dane_only", params: "protocols=>=TLSv1.3", active: true, created_at: now },
  { id: "tp-2", destination: "partner-corp.de", policy: "secure", params: "match=mx1.partner-corp.de", active: true, created_at: now },
];

export const SEED_BCC_MAPS: BccMap[] = [
  { id: "bcc-1", local_dest: "billing@acme-relay.io", bcc_dest: "postmaster@foisal.org", domain: "acme-relay.io", bcc_type: "recipient", active: true, created_at: now },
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

export const SEED_UNIFIED_LOGS: UnifiedLogEntry[] = [
  { id: "lg-1", timestamp: "2026-12-18 23:24:18.412", source: "SMTP", level: "INFO", queueId: "MXQ-1C88A2", message: "mxwire: TLSv1.3 cipher=TLS_AES_256_GCM_SHA384 from=<ci-bot@github.com> to=<foisal@foisal.org> status=250 delivered via LMTP (38ms)" },
  { id: "lg-2", timestamp: "2026-12-18 23:22:04.109", source: "IMAP/JMAP", level: "INFO", queueId: "JMAP-8491", message: "dovecrate: EmailSubmission/set user=foisal@foisal.org -> sarah.chen@cloudflare-partner.io signed=[rsa2048,ed25519]" },
  { id: "lg-3", timestamp: "2026-12-18 23:19:47.904", source: "MxShield", level: "WARN", queueId: "MXQ-9A84C1", message: "mxshield: action=QUARANTINE score=18.40 ip=91.214.124.88 rules=[SPF_FAIL,BEC_WIRE_URGENCY,LOOKALIKE_DOMAIN,BAYES_SPAM]" },
  { id: "lg-4", timestamp: "2026-12-18 23:16:11.028", source: "SMTP", level: "WARN", queueId: "Q-20261218-88A1", message: "mxwire: deferred to=<admin@slow-mx.partner-corp.de> mx=mx1.partner-corp.de:25 reply='450 4.2.0 Greylisted, retry in 300s'" },
  { id: "lg-5", timestamp: "2026-12-18 23:12:55.661", source: "MxShield", level: "ERROR", queueId: "MXQ-0F31B9", message: "mxwire-postscreen: REJECT 554 5.7.1 ip=45.142.212.19 listed in RBL_SPAMHAUS_ZEN" },
  { id: "lg-6", timestamp: "2026-12-18 23:05:12.330", source: "DAV", level: "INFO", message: "davbay: REPORT /dav/calendars/foisal@foisal.org/work/ sync-token=urn:mailox:ctag:892 (207 Multi-Status, 4ms)" },
  { id: "lg-7", timestamp: "2026-12-18 22:15:00.011", source: "Audit", level: "INFO", message: "audit: actor=bootstrap-admin action=dkim.rotate target=foisal.org:ed202612 algorithm=Ed25519" },
];

export const SEED_WEBMAIL: WebmailMessage[] = [
  {
    id: "msg-1",
    folder: "inbox",
    from: "ci-bot@github.com",
    fromName: "GitHub Actions",
    to: ["foisal@foisal.org"],
    subject: "[foisalislambd/mailox] Phase 5 CI passed — 56/56 tests & PostgreSQL 17 integration green",
    preview: "All jobs succeeded: Format, Clippy, Workspace Tests, Live PostgreSQL 17 & Valkey 8 Integration, and Docker Build.",
    body: `Hello Foisal,

The CI pipeline for foisalislambd/mailox (commit e651df1 on main) completed with zero warnings:

  ✓ Format, Clippy, Tests & Gate ............ 56/56 passed (GATE-OK)
  ✓ Live PostgreSQL 17 & Valkey 8 ........... All integration tests passed
  ✓ Production Docker Image ................. Multi-stage build succeeded

Artifacts and Prometheus /metrics benchmarks have been archived for release v0.1.0.

— GitHub Actions`,
    receivedAt: "10:42 PM",
    fullDate: "Fri, Dec 18, 2026 · 10:42 PM (+06)",
    unread: true,
    starred: true,
    hasAttachment: false,
    labels: ["Work", "Alerts"],
    spamScore: -1.8,
    dkimPass: true,
    spfPass: true,
    dmarcPass: true,
    messageId: "<ci-20261218-9941@github.com>",
    authRules: [
      { rule: "DKIM_SIGNED_VALID", score: -1.0, description: "RSA-2048 signature verified for github.com" },
      { rule: "SPF_PASS", score: -0.5, description: "Sender IP authorized by _spf.github.com" },
      { rule: "DMARC_POLICY_ALLOW", score: -0.3, description: "Strict alignment passed (p=reject)" },
    ],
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
    fullDate: "Fri, Dec 18, 2026 · 9:15 PM (+06)",
    unread: true,
    starred: false,
    hasAttachment: true,
    attachments: [
      { name: "dmarc-rua-2026-12-18.xml.gz", size: "42 KB", type: "application/gzip" },
      { name: "tls-rpt-summary.json", size: "14 KB", type: "application/json" },
    ],
    labels: ["Alerts"],
    spamScore: -2.4,
    dkimPass: true,
    spfPass: true,
    dmarcPass: true,
    messageId: "<watchdog-20261218@mail.foisal.org>",
    authRules: [
      { rule: "LOCAL_TRUSTED_RELAY", score: -1.5, description: "Internal LMTP submission from mailox watchdog" },
      { rule: "DKIM_ED25519_VALID", score: -0.9, description: "Dual Ed25519 signature verified" },
    ],
  },
  {
    id: "msg-3",
    folder: "inbox",
    from: "sarah.chen@cloudflare-partner.io",
    fromName: "Sarah Chen",
    to: ["foisal@foisal.org"],
    cc: ["ops@mailox.dev"],
    subject: "Re: Mailox Rust Stack Migration — DNS & PTR Verification Complete",
    preview: "Hi Foisal, reverse DNS (PTR) and TLSA 3 1 1 records for mail.foisal.org have propagated globally across all edge resolvers.",
    body: `Hi Foisal,

Quick confirmation that your PTR record for mail.foisal.org and the DANE TLSA 3 1 1 record on _25._tcp.mail.foisal.org have fully propagated globally.

We ran test deliveries from Gmail, Outlook, and Fastmail into your mxwire + dovecrate stack:
  • Average SMTP + Milter + LMTP delivery latency: 41 ms
  • TLS 1.3 handshake + DANE verification: Passed
  • JMAP push sync to mobile & web clients: Instant

Let me know when you're ready to flip acme-relay.io to strict DMARC p=reject as well.

Best,
Sarah Chen
Partner Solutions Engineering`,
    receivedAt: "6:08 PM",
    fullDate: "Fri, Dec 18, 2026 · 6:08 PM (+06)",
    unread: false,
    starred: true,
    hasAttachment: true,
    attachments: [{ name: "dns-propagation-trace.pdf", size: "184 KB", type: "application/pdf" }],
    labels: ["Work"],
    spamScore: -1.2,
    dkimPass: true,
    spfPass: true,
    dmarcPass: true,
    messageId: "<sc-88219@cloudflare-partner.io>",
    authRules: [
      { rule: "DKIM_SIGNED_VALID", score: -0.8, description: "Valid DKIM signature for cloudflare-partner.io" },
      { rule: "SPF_PASS", score: -0.4, description: "SPF passed" },
    ],
  },
  {
    id: "msg-4",
    folder: "inbox",
    from: "billing@hetzner.com",
    fromName: "Hetzner Cloud Billing",
    to: ["foisal@foisal.org"],
    subject: "Invoice #2026-12-88412 for Dedicated Mail Cluster (AX52-NVMe)",
    preview: "Your December 2026 invoice of €54.00 for mail-eu-01.foisal.org is attached and has been paid automatically.",
    body: `Dear Foisal Islam,

Your monthly invoice #2026-12-88412 for €54.00 (Dedicated AX52-NVMe · Falkenstein DC) has been settled via SEPA/Card.

Server: mail-eu-01.foisal.org (198.51.100.24)
Period: Dec 01, 2026 – Dec 31, 2026
Amount: €54.00 (Paid)

Thank you for using Hetzner Online.`,
    receivedAt: "2:30 PM",
    fullDate: "Fri, Dec 18, 2026 · 2:30 PM (+06)",
    unread: false,
    starred: false,
    hasAttachment: true,
    attachments: [{ name: "Hetzner_Invoice_2026-12-88412.pdf", size: "96 KB", type: "application/pdf" }],
    labels: ["Billing"],
    spamScore: -1.5,
    dkimPass: true,
    spfPass: true,
    dmarcPass: true,
    messageId: "<inv-88412@hetzner.com>",
    authRules: [
      { rule: "DKIM_SIGNED_VALID", score: -1.0, description: "Valid DKIM signature" },
      { rule: "SPF_PASS", score: -0.5, description: "SPF passed" },
    ],
  },
  {
    id: "msg-5",
    folder: "inbox",
    from: "nadia.rahman@studio-dhaka.co",
    fromName: "Nadia Rahman",
    to: ["foisal@foisal.org"],
    subject: "Weekend coffee & catching up on MithuOS + Mailox?",
    preview: "Hey Foisal! Saw your latest commits on Mailox — are you free Saturday afternoon around Dhanmondi or Banani?",
    body: `Hey Foisal,

Hope the week went great! Saw you just shipped the whole Rust mail stack across 5 crates — seriously impressive.

Are you free Saturday afternoon around 4 PM for coffee? Would love to catch up and hear how MithuOS and WowRouter are coming along too.

Cheers,
Nadia`,
    receivedAt: "Yesterday",
    fullDate: "Thu, Dec 17, 2026 · 8:14 PM (+06)",
    unread: false,
    starred: false,
    hasAttachment: false,
    labels: ["Personal"],
    spamScore: -0.9,
    dkimPass: true,
    spfPass: true,
    dmarcPass: true,
    messageId: "<nr-4410@studio-dhaka.co>",
    authRules: [
      { rule: "DKIM_SIGNED_VALID", score: -0.6, description: "Valid DKIM signature" },
      { rule: "BAYES_HAM", score: -0.3, description: "Known personal correspondent" },
    ],
  },
  {
    id: "msg-6",
    folder: "sent",
    from: "foisal@foisal.org",
    fromName: "Foisal Islam",
    to: ["sarah.chen@cloudflare-partner.io"],
    subject: "Re: Mailox Rust Stack Migration — DNS & PTR Verification Complete",
    preview: "Thanks Sarah! Confirming mxwire dual-DKIM signing is live and we'll promote acme-relay.io to p=reject next Monday.",
    body: `Hi Sarah,

Thanks for running the edge verification tests! Confirming mxwire dual-DKIM (RSA-2048 + Ed25519) signing is live on foisal.org and mailox.dev. We'll publish the remaining MTA-STS & DKIM records on acme-relay.io and promote it to p=reject next Monday.

Best,
Foisal`,
    receivedAt: "6:22 PM",
    fullDate: "Fri, Dec 18, 2026 · 6:22 PM (+06)",
    unread: false,
    starred: false,
    hasAttachment: false,
    labels: ["Work"],
    spamScore: -2.0,
    dkimPass: true,
    spfPass: true,
    dmarcPass: true,
  },
  {
    id: "msg-7",
    folder: "drafts",
    from: "foisal@foisal.org",
    fromName: "Foisal Islam",
    to: ["ops@mailox.dev"],
    subject: "v0.1.0 Public Launch Checklist — Mailox Rust Mail Suite",
    preview: "Draft notes for v0.1.0 announcement: 5 independent Rust binaries, JMAP/IMAP4rev2, CalDAV/CardDAV, MxShield Milter...",
    body: `Team,

Before tagging v0.1.0 publicly:
1. Verify ACME TLS renewal dry-run on mail.foisal.org
2. Publish final Docker Compose + install.sh SHA256 checksums
3. Enable MTA-STS enforce on mailox.dev

— Foisal`,
    receivedAt: "4:05 PM",
    fullDate: "Fri, Dec 18, 2026 · 4:05 PM (+06)",
    unread: false,
    starred: false,
    hasAttachment: false,
    labels: ["Work"],
    spamScore: 0,
    dkimPass: true,
    spfPass: true,
    dmarcPass: true,
  },
  {
    id: "msg-8",
    folder: "spam",
    from: "newsletter@promo-blast-44.xyz",
    fromName: "Crypto Yield Desk",
    to: ["foisal@foisal.org"],
    subject: "100% Free Crypto Yield — Claim Before Midnight!",
    preview: "Flagged by MxShield (score 12.1): RBL_SPAMHAUS_ZEN, HTML_IMAGE_ONLY, CRYPTO_SCAM_PHRASE.",
    body: `[Message quarantined by MxShield — remote images blocked for safety]`,
    receivedAt: "1:45 PM",
    fullDate: "Fri, Dec 18, 2026 · 1:45 PM (+06)",
    unread: false,
    starred: false,
    hasAttachment: false,
    labels: [],
    spamScore: 12.1,
    dkimPass: false,
    spfPass: false,
    dmarcPass: false,
    authRules: [
      { rule: "RBL_SPAMHAUS_ZEN", score: 6.5, description: "Sender IP listed on Spamhaus ZEN" },
      { rule: "CRYPTO_SCAM_PHRASE", score: 3.6, description: "High-confidence scam heuristic" },
      { rule: "SPF_FAIL", score: 2.0, description: "Sender IP failed SPF verification" },
    ],
  },
];

export const SEED_EVENTS: CalendarEvent[] = [
  {
    id: "ev-1",
    title: "Mailox v0.1.0 Release Review",
    date: "2026-12-18",
    startTime: "10:00",
    endTime: "11:00",
    location: "Jitsi · mail.foisal.org/meet",
    calendar: "Work",
    color: "indigo",
    attendees: ["foisal@foisal.org", "ops@mailox.dev"],
    recurrence: "Weekly on Friday",
    notes: "Review 5-crate Rust E2E suite, JMAP latency benchmarks, and Docker packaging.",
  },
  {
    id: "ev-2",
    title: "DNSSEC & DANE TLSA Rollover",
    date: "2026-12-18",
    startTime: "15:00",
    endTime: "16:00",
    location: "mail-eu-01.foisal.org",
    calendar: "Team",
    color: "emerald",
    attendees: ["ops@mailox.dev", "sarah.chen@cloudflare-partner.io"],
    notes: "Verify TLSA 3 1 1 selector propagation and ACME auto-reload hook.",
  },
  {
    id: "ev-3",
    title: "Coffee with Nadia",
    date: "2026-12-19",
    startTime: "16:00",
    endTime: "17:30",
    location: "North End Coffee Roasters, Banani",
    calendar: "Personal",
    color: "amber",
    attendees: ["foisal@foisal.org", "nadia.rahman@studio-dhaka.co"],
    notes: "Catch up on MithuOS, WowRouter, and Mailox.",
  },
  {
    id: "ev-4",
    title: "acme-relay.io DMARC p=reject Cutover",
    date: "2026-12-21",
    startTime: "11:00",
    endTime: "11:45",
    location: "Cloudflare DNS + Mailox Admin",
    calendar: "Work",
    color: "indigo",
    attendees: ["foisal@foisal.org", "ops@mailox.dev"],
    notes: "Publish Ed25519 DKIM key and flip DMARC policy to reject.",
  },
  {
    id: "ev-5",
    title: "MxShield Bayes Corpus Retraining",
    date: "2026-12-22",
    startTime: "09:30",
    endTime: "10:15",
    location: "Automated Cron / Review",
    calendar: "Team",
    color: "emerald",
    attendees: ["security@mailox.dev"],
    recurrence: "Bi-weekly on Tuesday",
    notes: "Audit false-positive rate and refresh ham/spam tokens.",
  },
  {
    id: "ev-6",
    title: "PostgreSQL 17 Backup Restore Drill",
    date: "2026-12-24",
    startTime: "14:00",
    endTime: "15:00",
    location: "backup.foisal.org (Harbor)",
    calendar: "Team",
    color: "emerald",
    attendees: ["ops@mailox.dev"],
    notes: "Verify encrypted WAL-G snapshot restore on staging box.",
  },
  {
    id: "ev-7",
    title: "Q4 Infrastructure Cost Review",
    date: "2026-12-15",
    startTime: "13:00",
    endTime: "14:00",
    location: "Office",
    calendar: "Work",
    color: "indigo",
    attendees: ["foisal@foisal.org"],
    notes: "Compare Hetzner dedicated cluster utilization vs projected Q1 mail volume.",
  },
  {
    id: "ev-8",
    title: "Family Dinner",
    date: "2026-12-25",
    startTime: "19:30",
    endTime: "22:00",
    location: "Dhaka",
    calendar: "Personal",
    color: "amber",
    attendees: ["foisal@foisal.org"],
    notes: "Dinner with family.",
  },
];

export const SEED_CONTACTS: ContactItem[] = [
  {
    id: "ct-1",
    name: "Sarah Chen",
    email: "sarah.chen@cloudflare-partner.io",
    phone: "+1 (415) 555-0192",
    organization: "Cloudflare Partner Engineering",
    role: "Solutions Architect",
    group: "Partners",
    notes: "Primary contact for DNSSEC, DANE TLSA, and edge routing verification.",
  },
  {
    id: "ct-2",
    name: "Nadia Rahman",
    email: "nadia.rahman@studio-dhaka.co",
    phone: "+880 1711-000842",
    organization: "Studio Dhaka",
    role: "Product Designer",
    group: "Personal",
    notes: "Met at Rust Dhaka meetup. Great eye for typography and minimal interfaces.",
  },
  {
    id: "ct-3",
    name: "Mailox Operations",
    email: "ops@mailox.dev",
    phone: "+880 1711-000101",
    organization: "Mailox Engineering",
    role: "On-Call & SRE Group",
    group: "Engineering",
    notes: "Receives Watchdog alerts, Prometheus triggers, and backup drill logs.",
  },
  {
    id: "ct-4",
    name: "Security & Abuse Desk",
    email: "security@mailox.dev",
    phone: "+880 1711-000109",
    organization: "Mailox Security",
    role: "Postmaster / Abuse",
    group: "Engineering",
    notes: "Handles RFC 2142 abuse reports, DMARC RUA/RUF, and MxShield rule tuning.",
  },
  {
    id: "ct-5",
    name: "Hetzner Cloud Billing",
    email: "billing@hetzner.com",
    phone: "+49 9831 505-0",
    organization: "Hetzner Online GmbH",
    role: "Account & Infrastructure Billing",
    group: "Partners",
    notes: "Dedicated AX52-NVMe mail cluster in Falkenstein (mail-eu-01.foisal.org).",
  },
  {
    id: "ct-6",
    name: "Tariq Hasan",
    email: "tariq@wowrouter.dev",
    phone: "+880 1819-004221",
    organization: "WowRouter",
    role: "Systems Engineer",
    group: "Engineering",
    notes: "Collaborator on Go/Rust proxy benchmarks and TLS 1.3 tuning.",
  },
];
