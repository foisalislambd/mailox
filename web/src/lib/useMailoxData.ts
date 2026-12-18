import { useCallback, useEffect, useState } from "react";
import { mailoxApi } from "./api";
import {
  SEED_ADMINS,
  SEED_ALIASES,
  SEED_APP_PASSWORDS,
  SEED_AUDIT_LOGS,
  SEED_BANS,
  SEED_BCC_MAPS,
  SEED_CONTACTS,
  SEED_DKIM,
  SEED_DNS_CHECKS,
  SEED_DOMAINS,
  SEED_EVENTS,
  SEED_FWDHOSTS,
  SEED_MAILBOXES,
  SEED_MAILQ,
  SEED_OAUTH_CLIENTS,
  SEED_QUARANTINE,
  SEED_RATELIMITS,
  SEED_RECIPIENT_MAPS,
  SEED_RELAYHOSTS,
  SEED_SERVICES,
  SEED_TLS_POLICIES,
  SEED_TRANSPORTS,
  SEED_UNIFIED_LOGS,
  SEED_WEBMAIL,
} from "./seedData";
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

export interface ToastMessage {
  id: string;
  tone: "success" | "error" | "info";
  text: string;
}

export function useMailoxData() {
  const [liveConnected, setLiveConnected] = useState(false);
  const [services, setServices] = useState<ServiceHealth[]>(SEED_SERVICES);
  const [domains, setDomains] = useState<Domain[]>(SEED_DOMAINS);
  const [dnsChecks, setDnsChecks] = useState<Record<string, DnsRecordCheck[]>>(SEED_DNS_CHECKS);
  const [mailboxes, setMailboxes] = useState<Mailbox[]>(SEED_MAILBOXES);
  const [aliases, setAliases] = useState<Alias[]>(SEED_ALIASES);
  const [dkimKeys, setDkimKeys] = useState<Record<string, DkimKey[]>>(SEED_DKIM);
  const [quarantine, setQuarantine] = useState<QuarantineItem[]>(SEED_QUARANTINE);
  const [mailq, setMailq] = useState<QueuedMessage[]>(SEED_MAILQ);
  const [bans, setBans] = useState<BanEntry[]>(SEED_BANS);
  const [transports, setTransports] = useState<TransportMap[]>(SEED_TRANSPORTS);
  const [relayhosts, setRelayhosts] = useState<RelayHost[]>(SEED_RELAYHOSTS);
  const [fwdhosts, setFwdhosts] = useState<ForwardingHost[]>(SEED_FWDHOSTS);
  const [tlsPolicies, setTlsPolicies] = useState<TlsPolicy[]>(SEED_TLS_POLICIES);
  const [bccMaps, setBccMaps] = useState<BccMap[]>(SEED_BCC_MAPS);
  const [recipientMaps, setRecipientMaps] = useState<RecipientMap[]>(SEED_RECIPIENT_MAPS);
  const [ratelimits, setRatelimits] = useState<RateLimitRule[]>(SEED_RATELIMITS);
  const [admins, setAdmins] = useState<AdminUser[]>(SEED_ADMINS);
  const [appPasswords, setAppPasswords] = useState<AppPassword[]>(SEED_APP_PASSWORDS);
  const [oauthClients, setOauthClients] = useState<OAuth2Client[]>(SEED_OAUTH_CLIENTS);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>(SEED_AUDIT_LOGS);
  const [unifiedLogs, setUnifiedLogs] = useState<UnifiedLogEntry[]>(SEED_UNIFIED_LOGS);

  const [messages, setMessages] = useState<WebmailMessage[]>(SEED_WEBMAIL);
  const [events, setEvents] = useState<CalendarEvent[]>(SEED_EVENTS);
  const [contacts, setContacts] = useState<ContactItem[]>(SEED_CONTACTS);

  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const notify = useCallback((text: string, tone: ToastMessage["tone"] = "info") => {
    const id = `t-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-3), { id, tone, text }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 3600);
  }, []);

  const refreshLive = useCallback(async () => {
    try {
      const health = await mailoxApi.getHealth();
      if (health?.services?.length) {
        setServices(health.services);
        setLiveConnected(true);
      }
      const results = await Promise.allSettled([
        mailoxApi.listDomains(),
        mailoxApi.listMailboxes(),
        mailoxApi.listAliases(),
        mailoxApi.listQuarantine(),
        mailoxApi.listMailQueue(),
        mailoxApi.listBans(),
        mailoxApi.listTransports(),
        mailoxApi.listRelayhosts(),
        mailoxApi.listFwdhosts(),
        mailoxApi.listTlsPolicies(),
        mailoxApi.listBccMaps(),
        mailoxApi.listRecipientMaps(),
        mailoxApi.listRatelimits(),
        mailoxApi.listDomainAdmins(),
        mailoxApi.listAppPasswords(),
        mailoxApi.listOAuth2Clients(),
        mailoxApi.listAuditLogs(50),
      ]);
      const pick = <T,>(idx: number): T[] | null => {
        const r = results[idx];
        if (r && r.status === "fulfilled" && Array.isArray(r.value) && r.value.length > 0) {
          return r.value as T[];
        }
        return null;
      };
      const d = pick<Domain>(0); if (d) setDomains(d);
      const mb = pick<Mailbox>(1); if (mb) setMailboxes(mb);
      const al = pick<Alias>(2); if (al) setAliases(al);
      const q = pick<QuarantineItem>(3); if (q) setQuarantine(q);
      const mq = pick<QueuedMessage>(4); if (mq) setMailq(mq);
      const bn = pick<BanEntry>(5); if (bn) setBans(bn);
      const tr = pick<TransportMap>(6); if (tr) setTransports(tr);
      const rh = pick<RelayHost>(7); if (rh) setRelayhosts(rh);
      const fw = pick<ForwardingHost>(8); if (fw) setFwdhosts(fw);
      const tp = pick<TlsPolicy>(9); if (tp) setTlsPolicies(tp);
      const bc = pick<BccMap>(10); if (bc) setBccMaps(bc);
      const rm = pick<RecipientMap>(11); if (rm) setRecipientMaps(rm);
      const rl = pick<RateLimitRule>(12); if (rl) setRatelimits(rl);
      const ad = pick<AdminUser>(13); if (ad) setAdmins(ad);
      const ap = pick<AppPassword>(14); if (ap) setAppPasswords(ap);
      const oa = pick<OAuth2Client>(15); if (oa) setOauthClients(oa);
      const au = pick<AuditLogEntry>(16); if (au) setAuditLogs(au);
    } catch {
      setLiveConnected(false);
    }
  }, []);

  useEffect(() => {
    void refreshLive();
  }, [refreshLive]);

  return {
    liveConnected,
    refreshLive,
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
