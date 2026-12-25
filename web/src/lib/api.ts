import type {
  AdminUser,
  Alias,
  AppPassword,
  AuditLogEntry,
  BanEntry,
  BccMap,
  BccType,
  CreateAliasRequest,
  CreateDomainRequest,
  CreateMailboxRequest,
  CurrentUser,
  DkimAlgorithm,
  DkimKey,
  DnsRecordsResponse,
  Domain,
  ForwardingHost,
  LoginResponse,
  Mailbox,
  OAuth2Client,
  PrometheusSummary,
  QuarantineItem,
  QueuedMessage,
  RateLimitRule,
  RecipientMap,
  RelayHost,
  TlsPolicy,
  TlsPolicyMode,
  TransportMap,
  WatchdogReport,
} from "../types/api";

const STORAGE_KEY = "mailox_api_key";

let cachedCsrfToken: string | null = null;

export function getStoredApiKey(): string {
  try {
    return localStorage.getItem(STORAGE_KEY) ?? "";
  } catch {
    return "";
  }
}

export function setStoredApiKey(key: string): void {
  try {
    if (key.trim()) {
      localStorage.setItem(STORAGE_KEY, key.trim());
    } else {
      localStorage.removeItem(STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

export async function ensureCsrfToken(): Promise<string> {
  if (cachedCsrfToken) return cachedCsrfToken;
  try {
    const res = await fetch("/api/v1/csrf-token", { credentials: "include" });
    if (res.ok) {
      const data = (await res.json()) as { csrf_token?: string };
      if (data.csrf_token) {
        cachedCsrfToken = data.csrf_token;
        return data.csrf_token;
      }
    }
  } catch {
    // fallback if offline
  }
  return "";
}

async function apiRequest<T>(
  path: string,
  options: {
    method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
    body?: unknown;
    apiKey?: string;
    /** Do not send the stored API key (fresh credential login/logout). */
    skipApiKey?: boolean;
  } = {}
): Promise<T> {
  const method = options.method ?? "GET";
  const key = options.skipApiKey ? "" : options.apiKey ?? getStoredApiKey();
  const headers: Record<string, string> = {
    Accept: "application/json",
  };
  if (key) {
    headers["X-API-Key"] = key;
  }
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  if (method !== "GET") {
    const csrf = await ensureCsrfToken();
    if (csrf) {
      headers["X-CSRF-Token"] = csrf;
    }
  }

  const res = await fetch(path, {
    method,
    headers,
    credentials: "include",
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const text = await res.text();
  let data: unknown = undefined;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = undefined;
    }
  }
  if (!res.ok) {
    const errJson = (data ?? {}) as { error?: string; message?: string };
    const plain = text.trim();
    const msg = errJson.error ?? errJson.message ?? (plain.length <= 200 ? plain : "");
    const err = new Error(msg || `HTTP ${res.status}`) as Error & { status: number };
    err.status = res.status;
    throw err;
  }
  return data as T;
}

export const mailoxApi = {
  // Health & Metrics
  getHealth: () => apiRequest<WatchdogReport>("/api/v1/health"),
  getMetrics: async (): Promise<PrometheusSummary> => {
    const key = getStoredApiKey();
    const res = await fetch("/metrics", {
      credentials: "include",
      headers: key ? { "X-API-Key": key } : undefined,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    const parseMetric = (prefix: string): number => {
      let sum = 0;
      for (const line of text.split("\n")) {
        if (line.startsWith(prefix) && !line.startsWith("#")) {
          const parts = line.trim().split(/\s+/);
          const val = Number(parts[parts.length - 1]);
          if (!Number.isNaN(val)) sum += val;
        }
      }
      return sum;
    };
    return {
      httpRequestsTotal: parseMetric("mailox_http_requests_total"),
      authFailuresTotal: parseMetric("mailox_auth_failures_total"),
      activeBans: parseMetric("mailox_active_bans"),
      quarantineItems: parseMetric("mailox_quarantine_items"),
      rawText: text,
    };
  },

  // Auth (session cookie; API key still works as secondary credential)
  login: async (body: { username: string; password: string; totp_code?: string }) => {
    const res = await apiRequest<LoginResponse>("/api/v1/auth/login", {
      method: "POST",
      body,
      skipApiKey: true,
    });
    cachedCsrfToken = null;
    return res;
  },
  logout: async () => {
    try {
      await apiRequest<unknown>("/api/v1/auth/logout", { method: "POST", skipApiKey: true });
    } finally {
      cachedCsrfToken = null;
    }
  },
  me: () => apiRequest<CurrentUser>("/api/v1/auth/me"),
  changePassword: (body: { current_password: string; new_password: string }) =>
    apiRequest<unknown>("/api/v1/auth/change-password", { method: "POST", body }),

  // DNS records for a domain (expected records + live verification status)
  getDomainDns: (domain: string) =>
    apiRequest<DnsRecordsResponse>(`/api/v1/domains/${encodeURIComponent(domain)}/dns`),

  // Domains
  listDomains: () => apiRequest<Domain[]>("/api/v1/domains"),
  createDomain: (body: CreateDomainRequest) =>
    apiRequest<Domain>("/api/v1/domains", { method: "POST", body }),
  deleteDomain: (domain: string) =>
    apiRequest<void>(`/api/v1/domains/${encodeURIComponent(domain)}`, { method: "DELETE" }),

  // Mailboxes
  listMailboxes: (domain?: string) =>
    apiRequest<Mailbox[]>(
      domain ? `/api/v1/mailboxes?domain=${encodeURIComponent(domain)}` : "/api/v1/mailboxes"
    ),
  createMailbox: (body: CreateMailboxRequest) =>
    apiRequest<Mailbox>("/api/v1/mailboxes", { method: "POST", body }),
  deleteMailbox: (email: string) =>
    apiRequest<void>(`/api/v1/mailboxes/${encodeURIComponent(email)}`, { method: "DELETE" }),

  // Aliases
  listAliases: () => apiRequest<Alias[]>("/api/v1/aliases"),
  createAlias: (body: CreateAliasRequest) =>
    apiRequest<Alias>("/api/v1/aliases", { method: "POST", body }),
  deleteAlias: (id: string) =>
    apiRequest<void>(`/api/v1/aliases/${encodeURIComponent(id)}`, { method: "DELETE" }),

  // DKIM
  listDkimKeys: (domain: string) =>
    apiRequest<DkimKey[]>(`/api/v1/dkim/${encodeURIComponent(domain)}`),
  generateDkimKey: (domain: string, selector: string, algorithm: DkimAlgorithm) =>
    apiRequest<DkimKey>(`/api/v1/dkim/${encodeURIComponent(domain)}/generate`, {
      method: "POST",
      body: { selector, algorithm },
    }),
  rotateDkimKey: (domain: string, selector_prefix: string, algorithm: DkimAlgorithm) =>
    apiRequest<{ deactivated_count: number; active_key: DkimKey }>(
      `/api/v1/dkim/${encodeURIComponent(domain)}/rotate`,
      { method: "POST", body: { selector_prefix, algorithm } }
    ),

  // Quarantine
  listQuarantine: () => apiRequest<QuarantineItem[]>("/api/v1/quarantine"),
  releaseQuarantine: (id: string) =>
    apiRequest<unknown>(`/api/v1/quarantine/${encodeURIComponent(id)}/release`, { method: "POST" }),
  deleteQuarantine: (id: string) =>
    apiRequest<void>(`/api/v1/quarantine/${encodeURIComponent(id)}`, { method: "DELETE" }),
  sendQuarantineDigest: () =>
    apiRequest<{ recipients_notified: number; items_included: number }>("/api/v1/quarantine/digest", {
      method: "POST",
    }),

  // Mail Queue & TLS
  listMailQueue: () => apiRequest<QueuedMessage[]>("/api/v1/mailq"),
  flushMailQueue: () => apiRequest<{ flushed_count: number }>("/api/v1/mailq/flush", { method: "POST" }),
  deleteMailQueueItem: (id: string) =>
    apiRequest<void>(`/api/v1/mailq/${encodeURIComponent(id)}`, { method: "DELETE" }),
  reloadTls: () => apiRequest<{ loaded_domains: string[] }>("/api/v1/tls/reload", { method: "POST" }),

  // Bans
  listBans: () => apiRequest<BanEntry[]>("/api/v1/bans"),
  createBan: (body: { ip: string; service: string; reason: string; duration_secs: number }) =>
    apiRequest<BanEntry>("/api/v1/bans", { method: "POST", body }),
  deleteBan: (ip: string) =>
    apiRequest<void>(`/api/v1/bans/${encodeURIComponent(ip)}`, { method: "DELETE" }),

  // Routing & Policies
  listTransports: () => apiRequest<TransportMap[]>("/api/v1/transports"),
  createTransport: (body: { destination: string; nexthop: string; username?: string; active: boolean }) =>
    apiRequest<TransportMap>("/api/v1/transports", { method: "POST", body }),
  deleteTransport: (id: string) => apiRequest<void>(`/api/v1/transports/${id}`, { method: "DELETE" }),

  listRelayhosts: () => apiRequest<RelayHost[]>("/api/v1/relayhosts"),
  createRelayhost: (body: { hostname: string; port: number; username?: string; sender_domain?: string; active: boolean }) =>
    apiRequest<RelayHost>("/api/v1/relayhosts", { method: "POST", body }),
  deleteRelayhost: (id: string) => apiRequest<void>(`/api/v1/relayhosts/${id}`, { method: "DELETE" }),

  listFwdhosts: () => apiRequest<ForwardingHost[]>("/api/v1/fwdhosts"),
  createFwdhost: (body: { host: string; keep_spam_filter: boolean; description: string; active: boolean }) =>
    apiRequest<ForwardingHost>("/api/v1/fwdhosts", { method: "POST", body }),
  deleteFwdhost: (id: string) => apiRequest<void>(`/api/v1/fwdhosts/${id}`, { method: "DELETE" }),

  listTlsPolicies: () => apiRequest<TlsPolicy[]>("/api/v1/tls-policies"),
  createTlsPolicy: (body: { destination: string; policy: TlsPolicyMode; params: string; active: boolean }) =>
    apiRequest<TlsPolicy>("/api/v1/tls-policies", { method: "POST", body }),
  deleteTlsPolicy: (id: string) => apiRequest<void>(`/api/v1/tls-policies/${id}`, { method: "DELETE" }),

  listBccMaps: () => apiRequest<BccMap[]>("/api/v1/bcc-maps"),
  createBccMap: (body: { local_dest: string; bcc_dest: string; domain: string; bcc_type: BccType; active: boolean }) =>
    apiRequest<BccMap>("/api/v1/bcc-maps", { method: "POST", body }),
  deleteBccMap: (id: string) => apiRequest<void>(`/api/v1/bcc-maps/${id}`, { method: "DELETE" }),

  listRecipientMaps: () => apiRequest<RecipientMap[]>("/api/v1/recipient-maps"),
  createRecipientMap: (body: { source_pattern: string; target_address: string; active: boolean }) =>
    apiRequest<RecipientMap>("/api/v1/recipient-maps", { method: "POST", body }),
  deleteRecipientMap: (id: string) => apiRequest<void>(`/api/v1/recipient-maps/${id}`, { method: "DELETE" }),

  listRatelimits: () => apiRequest<RateLimitRule[]>("/api/v1/ratelimits"),
  upsertRatelimit: (body: { object: string; max_messages: number; timeframe_secs: number }) =>
    apiRequest<RateLimitRule>("/api/v1/ratelimits", { method: "POST", body }),
  deleteRatelimit: (object: string) =>
    apiRequest<void>(`/api/v1/ratelimits/${encodeURIComponent(object)}`, { method: "DELETE" }),

  // Security & Access
  listDomainAdmins: () => apiRequest<AdminUser[]>("/api/v1/domain-admins"),
  upsertDomainAdmin: (body: {
    username: string;
    password: string;
    role: "super_admin" | "domain_admin";
    allowed_domains: string[];
    active: boolean;
  }) => apiRequest<AdminUser>("/api/v1/domain-admins", { method: "POST", body }),
  deleteDomainAdmin: (username: string) =>
    apiRequest<void>(`/api/v1/domain-admins/${encodeURIComponent(username)}`, { method: "DELETE" }),

  listAppPasswords: () => apiRequest<AppPassword[]>("/api/v1/app-passwords"),
  createAppPassword: (body: { mailbox_username: string; label: string; protocols: string[] }) =>
    apiRequest<{ app_password: AppPassword; plaintext_secret: string }>("/api/v1/app-passwords", {
      method: "POST",
      body,
    }),
  deleteAppPassword: (id: string) => apiRequest<void>(`/api/v1/app-passwords/${id}`, { method: "DELETE" }),

  totpEnroll: (username: string) =>
    apiRequest<{ username: string; secret_base32: string; otpauth_uri: string; recovery_codes: string[] }>(
      "/api/v1/auth/2fa/totp/enroll",
      { method: "POST", body: { username } }
    ),

  listOAuth2Clients: () => apiRequest<OAuth2Client[]>("/api/v1/oauth2/clients"),
  createOAuth2Client: (body: { name: string; redirect_uris: string[]; allowed_scopes: string[] }) =>
    apiRequest<{ client: OAuth2Client; client_secret: string }>("/api/v1/oauth2/clients", {
      method: "POST",
      body,
    }),
  deleteOAuth2Client: (clientId: string) =>
    apiRequest<void>(`/api/v1/oauth2/clients/${encodeURIComponent(clientId)}`, { method: "DELETE" }),

  listAuditLogs: (limit = 50) => apiRequest<AuditLogEntry[]>(`/api/v1/audit-logs?limit=${limit}`),

  // Webmail JMAP & DAV
  webmailJmap: (payload: unknown) =>
    apiRequest<unknown>("/api/v1/webmail/jmap", { method: "POST", body: payload }),
  webmailDavSummary: () =>
    apiRequest<{
      principal: string;
      caldav_url: string;
      carddav_url: string;
      well_known_caldav: string;
      well_known_carddav: string;
    }>("/api/v1/webmail/dav/summary"),
};
