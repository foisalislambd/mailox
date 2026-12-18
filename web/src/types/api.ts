export type HealthStatus = "healthy" | "degraded" | "unhealthy";

export interface ServiceHealth {
  name: string;
  status: HealthStatus;
  detail: string;
  checked_at: string;
}

export interface WatchdogReport {
  overall: HealthStatus;
  services: ServiceHealth[];
  checked_at?: string;
}

export interface Domain {
  domain: string;
  description: string;
  max_aliases: number;
  max_mailboxes: number;
  default_mailbox_quota_bytes: number;
  max_domain_quota_bytes: number;
  backup_mx: boolean;
  relay_all_recipients: boolean;
  active: boolean;
  created_at: string;
  updated_at: string;
}

export interface CreateDomainRequest {
  domain: string;
  description?: string;
  max_aliases?: number;
  max_mailboxes?: number;
  default_mailbox_quota_bytes?: number;
  max_domain_quota_bytes?: number;
  backup_mx?: boolean;
  relay_all_recipients?: boolean;
  active?: boolean;
}

export interface Mailbox {
  username: string;
  local_part: string;
  domain: string;
  display_name: string;
  quota_bytes: number;
  used_bytes: number;
  active: boolean;
  force_pw_update: boolean;
  imap_access: boolean;
  pop3_access: boolean;
  smtp_access: boolean;
  sieve_access: boolean;
  dav_access: boolean;
  created_at: string;
  updated_at: string;
}

export interface CreateMailboxRequest {
  local_part: string;
  domain: string;
  display_name?: string;
  password: string;
  quota_bytes?: number;
  active?: boolean;
}

export interface Alias {
  id: string;
  address: string;
  goto: string[];
  domain: string;
  active: boolean;
  is_catch_all: boolean;
  created_at: string;
  updated_at: string;
}

export interface CreateAliasRequest {
  address: string;
  goto: string[];
  domain: string;
  active?: boolean;
}

export type DkimAlgorithm = "ed25519" | "rsa2048" | "rsa4096";

export interface DkimKey {
  id: string;
  domain: string;
  selector: string;
  algorithm: DkimAlgorithm;
  public_key_b64: string;
  dns_txt_record: string;
  active: boolean;
  created_at: string;
}

export interface QuarantineItem {
  id: string;
  queue_id: string;
  sender: string;
  recipient: string;
  subject: string;
  spam_score: number;
  symbols: string[];
  action: string;
  raw_size_bytes: number;
  released: boolean;
  raw_message?: string | null;
  created_at: string;
}

export interface QueuedMessage {
  id: string;
  sender: string;
  recipients: string[];
  size_bytes: number;
  attempts: number;
  last_error?: string | null;
  next_attempt_at?: string | null;
  created_at: string;
}

export interface BanEntry {
  ip: string;
  reason: string;
  service: string;
  banned_at: string;
  expires_at: string;
}

export interface TransportMap {
  id: string;
  destination: string;
  nexthop: string;
  username?: string | null;
  active: boolean;
  created_at: string;
}

export interface RelayHost {
  id: string;
  hostname: string;
  port: number;
  username?: string | null;
  sender_domain?: string | null;
  active: boolean;
  created_at: string;
}

export interface ForwardingHost {
  id: string;
  host: string;
  keep_spam_filter: boolean;
  description: string;
  active: boolean;
  created_at: string;
}

export type TlsPolicyMode =
  | "none"
  | "opportunistic"
  | "encrypt"
  | "dane"
  | "dane_only"
  | "fingerprint"
  | "verify"
  | "secure";

export interface TlsPolicy {
  id: string;
  destination: string;
  policy: TlsPolicyMode;
  params: string;
  active: boolean;
  created_at: string;
}

export type BccType = "sender" | "recipient";

export interface BccMap {
  id: string;
  local_dest: string;
  bcc_dest: string;
  domain: string;
  bcc_type: BccType;
  active: boolean;
  created_at: string;
}

export interface RecipientMap {
  id: string;
  source_pattern: string;
  target_address: string;
  active: boolean;
  created_at: string;
}

export interface RateLimitRule {
  id: string;
  object: string;
  max_messages: number;
  timeframe_secs: number;
  created_at: string;
}

export type AdminRole = "super_admin" | "domain_admin";

export interface AdminUser {
  username: string;
  role: AdminRole;
  allowed_domains: string[];
  acl_permissions: string[];
  active: boolean;
  created_at: string;
}

export interface AppPassword {
  id: string;
  mailbox_username: string;
  label: string;
  protocols: string[];
  active: boolean;
  created_at: string;
}

export interface OAuth2Client {
  client_id: string;
  name: string;
  redirect_uris: string[];
  allowed_scopes: string[];
  active: boolean;
  created_at: string;
}

export interface AuditLogEntry {
  id: string;
  actor: string;
  action: string;
  target: string;
  details: string;
  created_at: string;
}

export interface PrometheusSummary {
  httpRequestsTotal: number;
  authFailuresTotal: number;
  activeBans: number;
  quarantineItems: number;
  rawText: string;
}

export interface WebmailMessage {
  id: string;
  folder: "inbox" | "sent" | "drafts" | "junk" | "trash";
  from: string;
  fromName: string;
  to: string[];
  subject: string;
  preview: string;
  body: string;
  receivedAt: string;
  unread: boolean;
  starred: boolean;
  hasAttachment: boolean;
  attachmentName?: string;
  spamScore: number;
  dkimPass: boolean;
  spfPass: boolean;
  dmarcPass: boolean;
}

export interface CalendarEvent {
  id: string;
  title: string;
  date: string; // YYYY-MM-DD
  startTime: string;
  endTime: string;
  location: string;
  calendar: string;
  color: "blue" | "emerald" | "violet" | "amber";
  attendees: string[];
  notes: string;
}

export interface ContactItem {
  id: string;
  name: string;
  email: string;
  phone: string;
  organization: string;
  role: string;
  addressBook: string;
  notes: string;
}
