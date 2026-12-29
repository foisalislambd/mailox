import { useCallback, useEffect, useRef, useState } from "react";
import { mailoxApi } from "./api";
import type {
  AdminUser,
  Alias,
  AppPassword,
  AuditLogEntry,
  BanEntry,
  BccMap,
  CalendarEvent,
  ContactItem,
  CurrentUser,
  DkimKey,
  DnsRecordCheck,
  DnsRecordsResponse,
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
  UnifiedLogEntry,
  WebmailMessage,
} from "../types/api";
import { isAdminUser } from "../types/api";

export interface ToastMessage {
  id: string;
  tone: "success" | "error" | "info";
  text: string;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Map the real DNS endpoint response into the checklist shape views consume. */
function toDnsChecks(res: DnsRecordsResponse): DnsRecordCheck[] {
  return (res.records ?? []).map((r) => ({
    type: (["MX", "TXT", "SRV", "CNAME"].includes(r.record_type)
      ? r.record_type
      : "TXT") as DnsRecordCheck["type"],
    label: r.record_type,
    host: r.name,
    value: r.priority != null ? `${r.priority} ${r.value}` : r.value,
    priority: r.priority ?? undefined,
    required: r.required,
    status: r.status === "ok" ? "verified" : r.status === "missing" ? "missing" : "warning",
    detail:
      r.found && r.found.length > 0
        ? `${r.purpose} — found: ${r.found.join(", ")}`
        : r.purpose,
  }));
}

export function useMailoxData() {
  // Everything starts empty. Lists are populated only from the real API;
  // an empty server response stays empty (no demo/seed fallback anywhere).
  const [liveConnected, setLiveConnected] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<CurrentUser | null>(null);
  const [authChecked, setAuthChecked] = useState(false);

  const [services, setServices] = useState<ServiceHealth[]>([]);
  const [domains, setDomains] = useState<Domain[]>([]);
  const [dnsChecks, setDnsChecks] = useState<Record<string, DnsRecordCheck[]>>({});
  const [mailboxes, setMailboxes] = useState<Mailbox[]>([]);
  const [aliases, setAliases] = useState<Alias[]>([]);
  const [dkimKeys, setDkimKeys] = useState<Record<string, DkimKey[]>>({});
  const [quarantine, setQuarantine] = useState<QuarantineItem[]>([]);
  const [mailq, setMailq] = useState<QueuedMessage[]>([]);
  const [bans, setBans] = useState<BanEntry[]>([]);
  const [transports, setTransports] = useState<TransportMap[]>([]);
  const [relayhosts, setRelayhosts] = useState<RelayHost[]>([]);
  const [fwdhosts, setFwdhosts] = useState<ForwardingHost[]>([]);
  const [tlsPolicies, setTlsPolicies] = useState<TlsPolicy[]>([]);
  const [bccMaps, setBccMaps] = useState<BccMap[]>([]);
  const [recipientMaps, setRecipientMaps] = useState<RecipientMap[]>([]);
  const [ratelimits, setRatelimits] = useState<RateLimitRule[]>([]);
  const [admins, setAdmins] = useState<AdminUser[]>([]);
  const [appPasswords, setAppPasswords] = useState<AppPassword[]>([]);
  const [oauthClients, setOauthClients] = useState<OAuth2Client[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  // No unified-log endpoint exists in the API client yet; stays empty until
  // a real source is wired (audit logs above are the real log feed).
  const [unifiedLogs, setUnifiedLogs] = useState<UnifiedLogEntry[]>([]);

  // Webmail/calendar/contacts have no list endpoint in the API client yet;
  // they start empty and are filled only by their workspaces' real fetches.
  const [messages, setMessages] = useState<WebmailMessage[]>([]);
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [contacts, setContacts] = useState<ContactItem[]>([]);

  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const notify = useCallback((text: string, tone: ToastMessage["tone"] = "info") => {
    const id = `t-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-3), { id, tone, text }]);
    window.setTimeout(
      () => {
        setToasts((prev) => prev.filter((item) => item.id !== id));
      },
      tone === "error" ? 9000 : 4000,
    );
  }, []);

  const resetData = useCallback(() => {
    setLiveConnected(false);
    setLoadError(null);
    setServices([]);
    setDomains([]);
    setDnsChecks({});
    setMailboxes([]);
    setAliases([]);
    setDkimKeys({});
    setQuarantine([]);
    setMailq([]);
    setBans([]);
    setTransports([]);
    setRelayhosts([]);
    setFwdhosts([]);
    setTlsPolicies([]);
    setBccMaps([]);
    setRecipientMaps([]);
    setRatelimits([]);
    setAdmins([]);
    setAppPasswords([]);
    setOauthClients([]);
    setAuditLogs([]);
    setUnifiedLogs([]);
    setMessages([]);
    setEvents([]);
    setContacts([]);
  }, []);

  const refreshingRef = useRef(false);

  /**
   * Verify the session (cookie or stored API key), then reload every list
   * from the API. Successful responses replace state even when empty.
   * Per-list failures are collected into loadError (shown in the UI);
   * liveConnected is true only when an authenticated list call succeeds.
   * Returns whether any authenticated list call succeeded.
   */
  const refreshLive = useCallback(async (): Promise<boolean> => {
    if (refreshingRef.current) return false;
    refreshingRef.current = true;
    setLoading(true);
    try {
      let user: CurrentUser;
      try {
        user = await mailoxApi.me();
      } catch {
        // Unauthenticated: no list calls, guard sends the user to login.
        setCurrentUser(null);
        setAuthChecked(true);
        setLiveConnected(false);
        setLoadError(null);
        return false;
      }
      setCurrentUser(user);
      setAuthChecked(true);

      const errors: string[] = [];
      let anyListOk = false;

      if (!isAdminUser(user)) {
        // Mailbox users have no admin lists to load; leave them empty.
        setLoadError(null);
        setLiveConnected(false);
        return false;
      }

      const healthPromise = mailoxApi
        .getHealth()
        .then((health) => setServices(Array.isArray(health?.services) ? health.services : []))
        .catch((err: unknown) => {
          errors.push(`service health: ${errorMessage(err)}`);
        });

      const lists: { label: string; run: () => Promise<unknown>; apply: (v: never[]) => void }[] = [
        { label: "domains", run: () => mailoxApi.listDomains(), apply: (v) => setDomains(v) },
        { label: "mailboxes", run: () => mailoxApi.listMailboxes(), apply: (v) => setMailboxes(v) },
        { label: "aliases", run: () => mailoxApi.listAliases(), apply: (v) => setAliases(v) },
        { label: "quarantine", run: () => mailoxApi.listQuarantine(), apply: (v) => setQuarantine(v) },
        { label: "mail queue", run: () => mailoxApi.listMailQueue(), apply: (v) => setMailq(v) },
        { label: "bans", run: () => mailoxApi.listBans(), apply: (v) => setBans(v) },
        { label: "transports", run: () => mailoxApi.listTransports(), apply: (v) => setTransports(v) },
        { label: "relay hosts", run: () => mailoxApi.listRelayhosts(), apply: (v) => setRelayhosts(v) },
        { label: "forwarding hosts", run: () => mailoxApi.listFwdhosts(), apply: (v) => setFwdhosts(v) },
        { label: "TLS policies", run: () => mailoxApi.listTlsPolicies(), apply: (v) => setTlsPolicies(v) },
        { label: "BCC maps", run: () => mailoxApi.listBccMaps(), apply: (v) => setBccMaps(v) },
        { label: "recipient maps", run: () => mailoxApi.listRecipientMaps(), apply: (v) => setRecipientMaps(v) },
        { label: "rate limits", run: () => mailoxApi.listRatelimits(), apply: (v) => setRatelimits(v) },
        { label: "admins", run: () => mailoxApi.listDomainAdmins(), apply: (v) => setAdmins(v) },
        { label: "app passwords", run: () => mailoxApi.listAppPasswords(), apply: (v) => setAppPasswords(v) },
        { label: "OAuth clients", run: () => mailoxApi.listOAuth2Clients(), apply: (v) => setOauthClients(v) },
        { label: "audit logs", run: () => mailoxApi.listAuditLogs(50), apply: (v) => setAuditLogs(v) },
      ];

      let loadedDomains: Domain[] | null = null;
      const results = await Promise.allSettled(lists.map((l) => l.run()));
      results.forEach((result, idx) => {
        const list = lists[idx];
        if (result.status === "fulfilled") {
          anyListOk = true;
          const value = Array.isArray(result.value) ? result.value : [];
          list.apply(value as never[]);
          if (list.label === "domains") loadedDomains = value as Domain[];
        } else {
          errors.push(`${list.label}: ${errorMessage(result.reason)}`);
        }
      });

      // DKIM keys + DNS checks are per-domain; fetch for every real domain.
      if (loadedDomains !== null) {
        const domainNames = (loadedDomains as Domain[]).map((d) => d.domain);
        const [dkimResults, dnsResults] = await Promise.all([
          Promise.allSettled(domainNames.map((d) => mailoxApi.listDkimKeys(d))),
          Promise.allSettled(domainNames.map((d) => mailoxApi.getDomainDns(d))),
        ]);
        const nextDkim: Record<string, DkimKey[]> = {};
        dkimResults.forEach((result, idx) => {
          if (result.status === "fulfilled") {
            nextDkim[domainNames[idx]] = Array.isArray(result.value) ? result.value : [];
          } else {
            errors.push(`DKIM keys for ${domainNames[idx]}: ${errorMessage(result.reason)}`);
          }
        });
        setDkimKeys(nextDkim);

        const nextDns: Record<string, DnsRecordCheck[]> = {};
        dnsResults.forEach((result, idx) => {
          if (result.status === "fulfilled") {
            nextDns[domainNames[idx]] = toDnsChecks(result.value);
          } else {
            errors.push(`DNS records for ${domainNames[idx]}: ${errorMessage(result.reason)}`);
          }
        });
        setDnsChecks(nextDns);
      }

      await healthPromise;
      setLiveConnected(anyListOk);
      setLoadError(errors.length > 0 ? `Failed to load ${errors.join("; ")}` : null);
      return anyListOk;
    } finally {
      refreshingRef.current = false;
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshLive();
  }, [refreshLive]);

  return {
    liveConnected,
    loading,
    loadError,
    currentUser,
    setCurrentUser,
    authChecked,
    setAuthChecked,
    refreshLive,
    resetData,
    services,
    domains, setDomains,
    dnsChecks, setDnsChecks,
    mailboxes, setMailboxes,
    aliases, setAliases,
    dkimKeys, setDkimKeys,
    quarantine, setQuarantine,
    mailq, setMailq,
    bans, setBans,
    transports, setTransports,
    relayhosts, setRelayhosts,
    fwdhosts, setFwdhosts,
    tlsPolicies, setTlsPolicies,
    bccMaps, setBccMaps,
    recipientMaps, setRecipientMaps,
    ratelimits, setRatelimits,
    admins, setAdmins,
    appPasswords, setAppPasswords,
    oauthClients, setOauthClients,
    auditLogs, setAuditLogs,
    unifiedLogs, setUnifiedLogs,
    messages, setMessages,
    events, setEvents,
    contacts, setContacts,
    toasts,
    notify,
  };
}

export type MailoxStore = ReturnType<typeof useMailoxData>;
