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
  expires_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateAliasRequest {
  address: string;
  goto: string[];
  domain: string;
  active?: boolean;
  expires_at?: string | null;
}

export interface UpdateDomainRequest {
  description?: string;
  max_aliases?: number;
  max_mailboxes?: number;
  default_mailbox_quota_bytes?: number;
  max_domain_quota_bytes?: number;
  backup_mx?: boolean;
  relay_all_recipients?: boolean;
  active?: boolean;
}

export interface UpdateMailboxRequest {
  display_name?: string;
  quota_bytes?: number;
  active?: boolean;
  force_pw_update?: boolean;
  imap_access?: boolean;
  pop3_access?: boolean;
  smtp_access?: boolean;
  sieve_access?: boolean;
  dav_access?: boolean;
  password?: string;
}

export interface DomainAlias {
  alias_domain: string;
  target_domain: string;
  active: boolean;
  created_at: string;
  updated_at?: string | null;
}

export type SieveMatchField = "from" | "to" | "cc" | "subject" | "header" | "body";
export type SieveMatchType = "contains" | "is" | "matches" | "not_contains";
export type SieveActionType = "fileinto" | "redirect" | "discard" | "reject" | "keep";

export interface SieveFilter {
  id: string;
  mailbox_username: string;
  name: string;
  priority: number;
  active: boolean;
  match_field: SieveMatchField;
  match_header?: string | null;
  match_type: SieveMatchType;
  match_value: string;
  action_type: SieveActionType;
  action_value?: string | null;
  stop: boolean;
  created_at: string;
  updated_at: string;
}

export interface SieveSync {
  pushed: boolean;
  detail: string;
}

export interface VacationSettings {
  mailbox_username: string;
  active: boolean;
  subject: string;
  body: string;
  start_at?: string | null;
  end_at?: string | null;
  interval_days: number;
  updated_at: string;
}

export interface MailboxForwarding {
  mailbox_username: string;
  destinations: string[];
  keep_copy: boolean;
  active: boolean;
  updated_at: string;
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
  sender_ip?: string;
  created_at: string;
}

export interface QueuedMessage {
  id: string;
  sender: string;
  recipients: string[];
  size_bytes: number;
  attempts: number;
  queue_state?: "active" | "deferred" | "hold";
  held?: boolean;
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

export type WebmailFolder = "inbox" | "sent" | "drafts" | "archive" | "spam" | "trash";
export type MailLabel = "Work" | "Billing" | "Alerts" | "Personal";

export interface WebmailMessage {
  id: string;
  folder: WebmailFolder;
  from: string;
  fromName: string;
  to: string[];
  cc?: string[];
  subject: string;
  preview: string;
  body: string;
  receivedAt: string;
  fullDate: string;
  unread: boolean;
  starred: boolean;
  hasAttachment: boolean;
  attachments?: { name: string; size: string; type: string }[];
  labels: MailLabel[];
  spamScore: number;
  dkimPass: boolean;
  spfPass: boolean;
  dmarcPass: boolean;
  authRules?: { rule: string; score: number; description: string }[];
  messageId?: string;
}

export interface CalendarEvent {
  id: string;
  title: string;
  date: string; // YYYY-MM-DD
  startTime: string; // HH:MM
  endTime: string; // HH:MM
  location: string;
  calendar: "Personal" | "Work" | "Team";
  color: "indigo" | "emerald" | "amber";
  attendees: string[];
  recurrence?: string;
  notes: string;
}

export interface ContactItem {
  id: string;
  name: string;
  email: string;
  phone: string;
  organization: string;
  role: string;
  group: "Engineering" | "Partners" | "Personal";
  notes: string;
}

export interface DnsRecordCheck {
  type: "MX" | "TXT" | "SRV" | "CNAME";
  label: string;
  host: string;
  value: string;
  priority?: number;
  status: "verified" | "missing" | "warning";
  /** Required for mail vs optional/recommended. */
  required?: boolean;
  detail: string;
}



/** One configured live-tail log source from GET /api/v1/logs. */
export interface LogSourceInfo {
  name: string;
  path: string;
  available: boolean;
  size_bytes: number;
}

export interface UnifiedLogEntry {
  id: string;
  timestamp: string;
  source: "SMTP" | "IMAP/JMAP" | "MxShield" | "DAV" | "Audit";
  level: "INFO" | "WARN" | "ERROR";
  queueId?: string;
  message: string;
}

/** Authenticated identity from GET /api/v1/auth/me (session cookie or API key). */
export interface CurrentUser {
  username: string;
  role?: string | null;
  is_admin?: boolean;
  allowed_domains: string[];
  read_only: boolean;
  expires_at?: string;
  /**
   * Super-admin username while viewing as a mailbox; null/absent
   * otherwise. The server sends a plain string; the wider union keeps
   * the shared impersonation helper's tolerant parsing type-safe.
   */
  impersonated_by?:
    | string
    | { username?: string; email?: string }
    | boolean
    | null;
}

/** Response of POST /api/v1/auth/login (also sets the HttpOnly session cookie). */
export interface LoginResponse {
  username: string;
  is_admin: boolean;
  role?: string;
  expires_at?: string;
}

export function isAdminUser(user: CurrentUser | null | undefined): boolean {
  if (!user) return false;
  if (typeof user.is_admin === "boolean") return user.is_admin;
  const role = (user.role ?? "").toLowerCase();
  return role === "admin" || role === "super_admin" || role === "domain_admin";
}

/** One expected DNS record from GET /api/v1/domains/{domain}/dns. */
export interface DnsRecord {
  record_type: string;
  name: string;
  value: string;
  priority?: number | null;
  required: boolean;
  purpose: string;
  status: "ok" | "missing" | "mismatch" | "unknown";
  found: string[];
  note?: string | null;
}

export interface DnsRecordsResponse {
  domain: string;
  hostname: string;
  public_ip?: string | null;
  public_ipv6?: string | null;
  ptr_note: string;
  records: DnsRecord[];
}

export interface OperatorSettings {
  display_name: string;
  admin_email: string;
  hostname: string;
  public_url: string;
  mta_sts_mode: string;
  mta_sts_max_age: number;
  tls_rpt_local_part: string;
  backup_enabled: boolean;
  backup_retention_count: number;
  backup_interval_hours: number;
  backup_encrypted: boolean;
  guard_enabled: boolean;
  guard_max_failures: number;
  guard_ban_duration_secs: number;
  restart_required_for: string[];
}

export interface BackupListItem {
  name: string;
  size_bytes: number;
  modified_at: string | null;
  encrypted: boolean;
}

export interface UpdateStatus {
  current_version: string;
  latest_version: string | null;
  update_available: boolean;
  release_url: string | null;
  checked_at: string;
}

export interface ApiKeyInfo {
  id: string;
  label: string;
  owner_username: string;
  read_only: boolean;
  active: boolean;
  created_at: string;
  expires_at: string | null;
  last_used_at: string | null;
}
