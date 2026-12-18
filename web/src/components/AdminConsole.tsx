import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  Ban,
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  Database,
  ExternalLink,
  Forward,
  Globe,
  Key,
  KeyRound,
  LayoutDashboard,
  ListChecks,
  LogOut,
  Mail,
  Menu,
  Plus,
  RefreshCw,
  RotateCw,
  Search,
  Send,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Users,
  Waypoints,
  X,
} from "lucide-react";
import { getStoredApiKey, mailoxApi, setStoredApiKey } from "../lib/api";
import {
  SEED_ADMINS,
  SEED_ALIASES,
  SEED_APP_PASSWORDS,
  SEED_AUDIT_LOGS,
  SEED_BANS,
  SEED_BCC_MAPS,
  SEED_DKIM,
  SEED_DOMAINS,
  SEED_FWDHOSTS,
  SEED_MAILBOXES,
  SEED_OAUTH_CLIENTS,
  SEED_QUARANTINE,
  SEED_MAILQ,
  SEED_RATELIMITS,
  SEED_RECIPIENT_MAPS,
  SEED_RELAYHOSTS,
  SEED_SERVICES,
  SEED_TLS_POLICIES,
  SEED_TRANSPORTS,
} from "../lib/seedData";
import type {
  AdminUser,
  Alias,
  AppPassword,
  AuditLogEntry,
  BanEntry,
  BccMap,
  DkimAlgorithm,
  DkimKey,
  Domain,
  ForwardingHost,
  Mailbox,
  OAuth2Client,
  PrometheusSummary,
  QuarantineItem,
  QueuedMessage,
  RateLimitRule,
  RecipientMap,
  RelayHost,
  ServiceHealth,
  TlsPolicy,
  TransportMap,
} from "../types/api";
import {
  ZenBadge,
  ZenCommandPalette,
  ZenDialog,
  ZenPageHeader,
  ZenQuotaBar,
  ZenStatCard,
  adminInputClass,
  cn,
  formatBytes,
  formatRelativeTime,
  useZenToast,
  type CommandItem,
} from "../zenpanel/components";
import { ZenThemeToggle } from "../zenpanel/theme";
import { AdminRoutingTab } from "./AdminRoutingTab";
import { AdminSecurityTab } from "./AdminSecurityTab";

export type AdminTab =
  | "overview"
  | "domains"
  | "mailboxes"
  | "aliases"
  | "dkim"
  | "quarantine"
  | "queue"
  | "routing"
  | "security";

interface AdminConsoleProps {
  initialTab?: AdminTab;
  onOpenWebmail: () => void;
}

const SERVICE_META: Record<string, { label: string; role: string }> = {
  "mailox-api": { label: "Mailox Control Plane", role: "Admin API · ACME TLS · Webmail" },
  "mxwire-smtp": { label: "MxWire SMTP", role: "Port 25 / 587 / 465 · DANE · BDAT" },
  "dovecrate-store": { label: "Dovecrate Mail Store", role: "IMAP · POP3 · LMTP · JMAP · Sieve" },
  "mxshield-spam": { label: "MxShield Antispam", role: "Milter v6 · 60+ Rules · BIMI · ClamAV" },
  "davbay-dav": { label: "DavBay CalDAV/CardDAV", role: "Calendar · Contacts · Auto-Schedule" },
  "postgresql-17": { label: "PostgreSQL 17", role: "Primary Relational Store" },
  "valkey-8": { label: "Valkey 8", role: "Fail2Ban Guard · Ratelimits · Cache" },
};

function getGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

function formatToday(): string {
  return new Date().toLocaleDateString(undefined, {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

export const AdminConsole: React.FC<AdminConsoleProps> = ({
  initialTab = "overview",
  onOpenWebmail,
}) => {
  const { toast } = useZenToast();
  const [tab, setTab] = useState<AdminTab>(initialTab);
  const [sidebarExpanded, setSidebarExpanded] = useState(true);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);

  // Connection & auth
  const [apiKey, setApiKey] = useState<string>(() => getStoredApiKey());
  const [loginOpen, setLoginOpen] = useState(false);
  const [loginInput, setLoginInput] = useState("");
  const [liveMode, setLiveMode] = useState(false);
  const [loading, setLoading] = useState(false);

  // Search / filters (easy to use!)
  const [domainSearch, setDomainSearch] = useState("");
  const [mailboxSearch, setMailboxSearch] = useState("");
  const [mailboxDomainFilter, setMailboxDomainFilter] = useState("all");
  const [aliasSearch, setAliasSearch] = useState("");
  const [quarantineSearch, setQuarantineSearch] = useState("");

  // Data state
  const [services, setServices] = useState<ServiceHealth[]>(SEED_SERVICES);
  const [metrics, setMetrics] = useState<PrometheusSummary>({
    httpRequestsTotal: 14820,
    authFailuresTotal: 19,
    activeBans: SEED_BANS.length,
    quarantineItems: SEED_QUARANTINE.length,
    rawText: "",
  });
  const [domains, setDomains] = useState<Domain[]>(SEED_DOMAINS);
  const [mailboxes, setMailboxes] = useState<Mailbox[]>(SEED_MAILBOXES);
  const [aliases, setAliases] = useState<Alias[]>(SEED_ALIASES);
  const [dkimKeys, setDkimKeys] = useState<DkimKey[]>(() => Object.values(SEED_DKIM).flat());
  const [quarantine, setQuarantine] = useState<QuarantineItem[]>(SEED_QUARANTINE);
  const [queue, setQueue] = useState<QueuedMessage[]>(SEED_MAILQ);
  const [bans, setBans] = useState<BanEntry[]>(SEED_BANS);
  const [transports, setTransports] = useState<TransportMap[]>(SEED_TRANSPORTS);
  const [relayhosts, setRelayhosts] = useState<RelayHost[]>(SEED_RELAYHOSTS);
  const [fwdhosts, setFwdhosts] = useState<ForwardingHost[]>(SEED_FWDHOSTS);
  const [tlsPolicies, setTlsPolicies] = useState<TlsPolicy[]>(SEED_TLS_POLICIES);
  const [bccMaps, setBccMaps] = useState<BccMap[]>(SEED_BCC_MAPS);
  const [recipientMaps, setRecipientMaps] = useState<RecipientMap[]>(SEED_RECIPIENT_MAPS);
  const [ratelimits, setRatelimits] = useState<RateLimitRule[]>(SEED_RATELIMITS);
  const [domainAdmins, setDomainAdmins] = useState<AdminUser[]>(SEED_ADMINS);
  const [appPasswords, setAppPasswords] = useState<AppPassword[]>(SEED_APP_PASSWORDS);
  const [oauthClients, setOAuthClients] = useState<OAuth2Client[]>(SEED_OAUTH_CLIENTS);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>(SEED_AUDIT_LOGS);

  // Modals
  const [addDomainOpen, setAddDomainOpen] = useState(false);
  const [addMailboxOpen, setAddMailboxOpen] = useState(false);
  const [addAliasOpen, setAddAliasOpen] = useState(false);
  const [addDkimOpen, setAddDkimOpen] = useState(false);

  // Form states
  const [newDomain, setNewDomain] = useState("");
  const [newDomainDesc, setNewDomainDesc] = useState("");
  const [newDomainQuotaGb, setNewDomainQuotaGb] = useState("50");

  const [mbLocal, setMbLocal] = useState("");
  const [mbDomain, setMbDomain] = useState("foisal.org");
  const [mbName, setMbName] = useState("");
  const [mbPassword, setMbPassword] = useState("");
  const [mbQuotaGb, setMbQuotaGb] = useState("5");

  const [alAddr, setAlAddr] = useState("");
  const [alGoto, setAlGoto] = useState("foisal@foisal.org");
  const [alDomain, setAlDomain] = useState("foisal.org");

  const [dkDomain, setDkDomain] = useState("foisal.org");
  const [dkSelector, setDkSelector] = useState("mailox");
  const [dkAlgo, setDkAlgo] = useState<DkimAlgorithm>("ed25519");

  // Ctrl+K / Cmd+K shortcut
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const refreshData = useCallback(async () => {
    setLoading(true);
    try {
      const [hRes, mRes] = await Promise.allSettled([
        mailoxApi.getHealth(),
        mailoxApi.getMetrics(),
      ]);
      if (hRes.status === "fulfilled" && hRes.value?.services?.length) {
        setServices(hRes.value.services);
      }
      if (mRes.status === "fulfilled") {
        setMetrics(mRes.value);
      }

      const key = getStoredApiKey();
      if (!key) {
        setLiveMode(false);
        return;
      }

      const doms = await mailoxApi.listDomains();
      setLiveMode(true);
      setDomains(doms.length ? doms : SEED_DOMAINS);

      const [
        mbs,
        als,
        qItems,
        mqItems,
        banItems,
        trItems,
        rhItems,
        fhItems,
        tpItems,
        bccItems,
        rmItems,
        rlItems,
        daItems,
        apItems,
        oaItems,
        alLogs,
      ] = await Promise.allSettled([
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

      if (mbs.status === "fulfilled" && mbs.value.length) setMailboxes(mbs.value);
      if (als.status === "fulfilled" && als.value.length) setAliases(als.value);
      if (qItems.status === "fulfilled" && qItems.value.length) setQuarantine(qItems.value);
      if (mqItems.status === "fulfilled") setQueue(mqItems.value);
      if (banItems.status === "fulfilled" && banItems.value.length) setBans(banItems.value);
      if (trItems.status === "fulfilled" && trItems.value.length) setTransports(trItems.value);
      if (rhItems.status === "fulfilled" && rhItems.value.length) setRelayhosts(rhItems.value);
      if (fhItems.status === "fulfilled" && fhItems.value.length) setFwdhosts(fhItems.value);
      if (tpItems.status === "fulfilled" && tpItems.value.length) setTlsPolicies(tpItems.value);
      if (bccItems.status === "fulfilled" && bccItems.value.length) setBccMaps(bccItems.value);
      if (rmItems.status === "fulfilled" && rmItems.value.length) setRecipientMaps(rmItems.value);
      if (rlItems.status === "fulfilled" && rlItems.value.length) setRatelimits(rlItems.value);
      if (daItems.status === "fulfilled" && daItems.value.length) setDomainAdmins(daItems.value);
      if (apItems.status === "fulfilled" && apItems.value.length) setAppPasswords(apItems.value);
      if (oaItems.status === "fulfilled" && oaItems.value.length) setOAuthClients(oaItems.value);
      if (alLogs.status === "fulfilled" && alLogs.value.length) setAuditLogs(alLogs.value);

      if (doms.length) {
        const dkList = await Promise.allSettled(doms.map((d) => mailoxApi.listDkimKeys(d.domain)));
        const merged = dkList
          .filter((r): r is PromiseFulfilledResult<DkimKey[]> => r.status === "fulfilled")
          .flatMap((r) => r.value);
        if (merged.length) setDkimKeys(merged);
      }
    } catch {
      setLiveMode(false);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshData();
  }, [refreshData]);

  const copyText = (text: string, label: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    toast(`${label} copied to clipboard`, "success");
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setStoredApiKey(loginInput);
    setApiKey(loginInput.trim());
    setLoginOpen(false);
    toast("Connecting to Mailox API…", "info");
    await refreshData();
  };

  const handleLogout = () => {
    setStoredApiKey("");
    setApiKey("");
    setLiveMode(false);
    setUserMenuOpen(false);
    toast("Disconnected API key (preview mode active)", "info");
  };

  // CRUD handlers (live API with graceful preview fallback)
  const handleCreateDomain = async (e: React.FormEvent) => {
    e.preventDefault();
    const dName = newDomain.trim().toLowerCase();
    if (!dName) return;
    try {
      if (liveMode) {
        const created = await mailoxApi.createDomain({
          domain: dName,
          description: newDomainDesc,
          max_domain_quota_bytes: Number(newDomainQuotaGb) * 1024 ** 3,
        });
        setDomains((prev) => [created, ...prev]);
      } else {
        const now = new Date().toISOString();
        setDomains((prev) => [
          {
            domain: dName,
            description: newDomainDesc || "Mail domain",
            max_aliases: 400,
            max_mailboxes: 50,
            default_mailbox_quota_bytes: 5 * 1024 ** 3,
            max_domain_quota_bytes: Number(newDomainQuotaGb) * 1024 ** 3,
            backup_mx: false,
            relay_all_recipients: false,
            active: true,
            created_at: now,
            updated_at: now,
          },
          ...prev,
        ]);
      }
      setNewDomain("");
      setNewDomainDesc("");
      setAddDomainOpen(false);
      toast(`Domain ${dName} added`, "success");
    } catch (err) {
      toast((err as Error).message, "error");
    }
  };

  const handleDeleteDomain = async (domain: string) => {
    try {
      if (liveMode) await mailoxApi.deleteDomain(domain);
      setDomains((prev) => prev.filter((d) => d.domain !== domain));
      toast(`Removed domain ${domain}`, "info");
    } catch (err) {
      toast((err as Error).message, "error");
    }
  };

  const handleCreateMailbox = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mbLocal.trim() || !mbDomain) return;
    try {
      if (liveMode) {
        const created = await mailoxApi.createMailbox({
          local_part: mbLocal.trim(),
          domain: mbDomain,
          display_name: mbName.trim() || mbLocal.trim(),
          password: mbPassword || "ChangeMe123!",
          quota_bytes: Number(mbQuotaGb) * 1024 ** 3,
        });
        setMailboxes((prev) => [created, ...prev]);
      } else {
        const now = new Date().toISOString();
        setMailboxes((prev) => [
          {
            username: `${mbLocal.trim()}@${mbDomain}`,
            local_part: mbLocal.trim(),
            domain: mbDomain,
            display_name: mbName.trim() || mbLocal.trim(),
            quota_bytes: Number(mbQuotaGb) * 1024 ** 3,
            used_bytes: 0,
            active: true,
            force_pw_update: false,
            imap_access: true,
            pop3_access: true,
            smtp_access: true,
            sieve_access: true,
            dav_access: true,
            created_at: now,
            updated_at: now,
          },
          ...prev,
        ]);
      }
      setMbLocal("");
      setMbName("");
      setMbPassword("");
      setAddMailboxOpen(false);
      toast(`Mailbox ${mbLocal.trim()}@${mbDomain} created`, "success");
    } catch (err) {
      toast((err as Error).message, "error");
    }
  };

  const handleDeleteMailbox = async (username: string) => {
    try {
      if (liveMode) await mailoxApi.deleteMailbox(username);
      setMailboxes((prev) => prev.filter((m) => m.username !== username));
      toast(`Deleted mailbox ${username}`, "info");
    } catch (err) {
      toast((err as Error).message, "error");
    }
  };

  const handleCreateAlias = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!alAddr.trim()) return;
    const targets = alGoto.split(",").map((s) => s.trim()).filter(Boolean);
    try {
      if (liveMode) {
        const created = await mailoxApi.createAlias({
          address: alAddr.trim(),
          goto: targets,
          domain: alDomain,
          active: true,
        });
        setAliases((prev) => [created, ...prev]);
      } else {
        const now = new Date().toISOString();
        setAliases((prev) => [
          {
            id: `al-${Date.now()}`,
            address: alAddr.trim(),
            goto: targets,
            domain: alDomain,
            active: true,
            is_catch_all: alAddr.trim().startsWith("@"),
            created_at: now,
            updated_at: now,
          },
          ...prev,
        ]);
      }
      setAlAddr("");
      setAddAliasOpen(false);
      toast(`Alias ${alAddr.trim()} created`, "success");
    } catch (err) {
      toast((err as Error).message, "error");
    }
  };

  const handleGenerateDkim = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (liveMode) {
        const created = await mailoxApi.generateDkimKey(dkDomain, dkSelector, dkAlgo);
        setDkimKeys((prev) => [created, ...prev]);
      } else {
        setDkimKeys((prev) => [
          {
            id: `dk-${Date.now()}`,
            domain: dkDomain,
            selector: dkSelector,
            algorithm: dkAlgo,
            public_key_b64: "MCowBQYDK2VwAyEA9xMailoxEd25519KeyPreview==",
            dns_txt_record: `v=DKIM1; k=${dkAlgo === "ed25519" ? "ed25519" : "rsa"}; p=MCowBQYDK2VwAyEA9xMailoxEd25519KeyPreview==`,
            active: true,
            created_at: new Date().toISOString(),
          },
          ...prev,
        ]);
      }
      setAddDkimOpen(false);
      toast(`DKIM key (${dkAlgo}) generated for ${dkDomain}`, "success");
    } catch (err) {
      toast((err as Error).message, "error");
    }
  };

  const handleRotateDkim = async (domain: string, algorithm: DkimAlgorithm) => {
    try {
      if (liveMode) {
        const res = await mailoxApi.rotateDkimKey(domain, "mailox", algorithm);
        setDkimKeys((prev) => [
          res.active_key,
          ...prev.map((k) => (k.domain === domain ? { ...k, active: false } : k)),
        ]);
      } else {
        const sel = `mailox-${new Date().toISOString().slice(0, 7).replace("-", "")}`;
        setDkimKeys((prev) => [
          {
            id: `dk-${Date.now()}`,
            domain,
            selector: sel,
            algorithm,
            public_key_b64: "MCowBQYDK2VwAyEARotatedKeySample==",
            dns_txt_record: `v=DKIM1; k=${algorithm === "ed25519" ? "ed25519" : "rsa"}; p=MCowBQYDK2VwAyEARotatedKeySample==`,
            active: true,
            created_at: new Date().toISOString(),
          },
          ...prev.map((k) => (k.domain === domain ? { ...k, active: false } : k)),
        ]);
      }
      toast(`Rotated DKIM key for ${domain}`, "success");
    } catch (err) {
      toast((err as Error).message, "error");
    }
  };

  const handleReleaseQuarantine = async (id: string) => {
    try {
      if (liveMode) await mailoxApi.releaseQuarantine(id);
      setQuarantine((prev) => prev.map((q) => (q.id === id ? { ...q, released: true } : q)));
      toast("Message released & reinjected via LMTP", "success");
    } catch (err) {
      toast((err as Error).message, "error");
    }
  };

  const handleDeleteQuarantine = async (id: string) => {
    try {
      if (liveMode) await mailoxApi.deleteQuarantine(id);
      setQuarantine((prev) => prev.filter((q) => q.id !== id));
      toast("Quarantine item deleted", "info");
    } catch (err) {
      toast((err as Error).message, "error");
    }
  };

  const handleFlushQueue = async () => {
    try {
      if (liveMode) await mailoxApi.flushMailQueue();
      setQueue([]);
      toast("Flushed all deferred messages in MxWire queue", "success");
    } catch (err) {
      toast((err as Error).message, "error");
    }
  };

  const navGroups: {
    section: string;
    items: { id: AdminTab; label: string; icon: React.ComponentType<{ className?: string }>; badge?: number }[];
  }[] = [
    {
      section: "Overview",
      items: [{ id: "overview", label: "Dashboard", icon: LayoutDashboard }],
    },
    {
      section: "Mail",
      items: [
        { id: "domains", label: "Domains", icon: Globe, badge: domains.length },
        { id: "mailboxes", label: "Mailboxes", icon: Users, badge: mailboxes.length },
        { id: "aliases", label: "Aliases", icon: Forward, badge: aliases.length },
        { id: "dkim", label: "DKIM Keys", icon: Key },
      ],
    },
    {
      section: "Delivery",
      items: [
        { id: "quarantine", label: "Quarantine", icon: ShieldAlert, badge: quarantine.filter((q) => !q.released).length || undefined },
        { id: "queue", label: "Mail Queue", icon: ListChecks, badge: queue.length || undefined },
        { id: "routing", label: "Routing & Policies", icon: Waypoints },
      ],
    },
    {
      section: "Security",
      items: [
        { id: "security", label: "Security & Access", icon: ShieldCheck, badge: bans.length || undefined },
      ],
    },
  ];

  const commandItems: CommandItem[] = useMemo(
    () => [
      { id: "nav-overview", label: "Dashboard Overview", section: "Overview", hint: "Watchdog health & KPIs", icon: LayoutDashboard, onSelect: () => setTab("overview") },
      { id: "nav-domains", label: "Domains", section: "Mail", hint: `${domains.length} active domains`, icon: Globe, onSelect: () => setTab("domains") },
      { id: "nav-mailboxes", label: "Mailboxes", section: "Mail", hint: `${mailboxes.length} mailboxes`, icon: Users, onSelect: () => setTab("mailboxes") },
      { id: "nav-aliases", label: "Aliases & Forwarding", section: "Mail", icon: Forward, onSelect: () => setTab("aliases") },
      { id: "nav-dkim", label: "DKIM Keys", section: "Mail", hint: "RSA-2048/4096 & Ed25519", icon: Key, onSelect: () => setTab("dkim") },
      { id: "nav-quarantine", label: "Quarantine", section: "Delivery", hint: "Release or delete held messages", icon: ShieldAlert, onSelect: () => setTab("quarantine") },
      { id: "nav-queue", label: "Mail Queue", section: "Delivery", hint: "Inspect & flush MxWire queue", icon: ListChecks, onSelect: () => setTab("queue") },
      { id: "nav-routing", label: "Routing & Policies", section: "Delivery", hint: "Transports, Relayhosts, TLS, BCC", icon: Waypoints, onSelect: () => setTab("routing") },
      { id: "nav-security", label: "Security & Access", section: "Security", hint: "Bans, RBAC, 2FA, App Passwords", icon: ShieldCheck, onSelect: () => setTab("security") },
      { id: "act-webmail", label: "Open Webmail & Calendar", section: "Suite", hint: "JMAP Inbox · CalDAV · CardDAV", icon: Mail, onSelect: onOpenWebmail },
      { id: "act-add-domain", label: "Add New Domain", section: "Action", icon: Plus, onSelect: () => { setTab("domains"); setAddDomainOpen(true); } },
      { id: "act-add-mailbox", label: "Create New Mailbox", section: "Action", icon: Plus, onSelect: () => { setTab("mailboxes"); setAddMailboxOpen(true); } },
      { id: "act-gen-dkim", label: "Generate DKIM Key", section: "Action", icon: Key, onSelect: () => { setTab("dkim"); setAddDkimOpen(true); } },
    ],
    [domains.length, mailboxes.length, onOpenWebmail]
  );

  // Filtered views
  const filteredDomains = domains.filter(
    (d) =>
      !domainSearch.trim() ||
      d.domain.toLowerCase().includes(domainSearch.toLowerCase()) ||
      d.description.toLowerCase().includes(domainSearch.toLowerCase())
  );

  const filteredMailboxes = mailboxes.filter((m) => {
    const matchesDomain = mailboxDomainFilter === "all" || m.domain === mailboxDomainFilter;
    const q = mailboxSearch.trim().toLowerCase();
    const matchesQuery =
      !q ||
      m.username.toLowerCase().includes(q) ||
      m.display_name.toLowerCase().includes(q);
    return matchesDomain && matchesQuery;
  });

  const filteredAliases = aliases.filter(
    (a) =>
      !aliasSearch.trim() ||
      a.address.toLowerCase().includes(aliasSearch.toLowerCase()) ||
      a.goto.some((g) => g.toLowerCase().includes(aliasSearch.toLowerCase()))
  );

  const filteredQuarantine = quarantine.filter(
    (q) =>
      !quarantineSearch.trim() ||
      q.subject.toLowerCase().includes(quarantineSearch.toLowerCase()) ||
      q.sender.toLowerCase().includes(quarantineSearch.toLowerCase()) ||
      q.recipient.toLowerCase().includes(quarantineSearch.toLowerCase())
  );

  const healthyCount = services.filter((s) => s.status === "healthy").length;

  return (
    <div className="admin-shell flex h-dvh w-full overflow-hidden">
      {/* Mobile backdrop */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-gray-900/50 backdrop-blur-xs lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* ZenPanel Left Sidebar */}
      <aside
        style={{ width: sidebarExpanded ? 240 : 72 }}
        className={cn(
          "fixed top-0 left-0 z-50 flex h-dvh shrink-0 flex-col border-r border-gray-200 bg-white transition-[width,transform] duration-200 ease-in-out lg:static dark:border-gray-800 dark:bg-gray-900",
          mobileMenuOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0"
        )}
        aria-label="Admin navigation"
      >
        {/* Brand topbar */}
        <div className="admin-topbar flex items-center gap-2 px-3">
          <button
            type="button"
            onClick={() => setTab("overview")}
            className={cn(
              "flex min-w-0 flex-1 items-center gap-2.5 text-left",
              !sidebarExpanded && "justify-center"
            )}
          >
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-brand-500 text-sm font-bold text-white">
              M
            </span>
            {sidebarExpanded && (
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-gray-900 dark:text-white">
                  Mailox
                </p>
              </div>
            )}
          </button>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="flex h-9 w-9 items-center justify-center rounded-lg text-gray-500 hover:bg-gray-100 lg:hidden dark:hover:bg-white/10"
            aria-label="Close menu"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Nav groups */}
        <nav className="no-scrollbar flex flex-1 flex-col gap-3.5 overflow-y-auto px-2.5 py-3.5">
          {navGroups.map((group, idx) => (
            <div key={group.section} className="flex flex-col gap-1">
              {sidebarExpanded ? (
                <p className="px-2.5 pb-1 text-[11px] font-semibold tracking-wider text-gray-400 uppercase dark:text-gray-500">
                  {group.section}
                </p>
              ) : (
                idx > 0 && <div className="mx-2 my-1 h-px bg-gray-200 dark:bg-gray-800" />
              )}
              {group.items.map((item) => {
                const Icon = item.icon;
                const active = tab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setTab(item.id);
                      setMobileMenuOpen(false);
                    }}
                    title={!sidebarExpanded ? item.label : undefined}
                    className={cn(
                      "group relative flex min-h-10 items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors",
                      active
                        ? "bg-brand-500 text-white"
                        : "text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-white/8",
                      !sidebarExpanded && "justify-center px-0"
                    )}
                  >
                    <Icon
                      className={cn(
                        "h-[18px] w-[18px] shrink-0",
                        active
                          ? "text-white"
                          : "text-gray-500 group-hover:text-gray-700 dark:text-gray-400"
                      )}
                    />
                    {sidebarExpanded && (
                      <>
                        <span className="flex-1 truncate text-left">{item.label}</span>
                        {item.badge !== undefined && (
                          <span
                            className={cn(
                              "rounded-full px-1.5 py-0.5 text-[10px] font-semibold",
                              active
                                ? "bg-white/20 text-white"
                                : "bg-gray-100 text-gray-500 dark:bg-gray-800 dark:text-gray-400"
                            )}
                          >
                            {item.badge}
                          </span>
                        )}
                      </>
                    )}
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        {/* Bottom links: 1-click Webmail + Collapse */}
        <div className="shrink-0 space-y-1.5 border-t border-gray-200 p-2.5 dark:border-gray-800">
          <button
            type="button"
            onClick={onOpenWebmail}
            className={cn(
              "flex min-h-10 w-full items-center gap-2 rounded-lg px-2.5 py-2 text-[13px] font-medium text-gray-600 transition hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-white/8",
              !sidebarExpanded && "justify-center px-0"
            )}
            title={!sidebarExpanded ? "Open Webmail & Calendar" : undefined}
          >
            <ExternalLink className="h-4 w-4 shrink-0 text-gray-500 dark:text-gray-400" />
            {sidebarExpanded && <span className="truncate">Open Webmail</span>}
          </button>
          <button
            type="button"
            onClick={() => setSidebarExpanded((v) => !v)}
            className={cn(
              "hidden min-h-9 w-full items-center gap-2 rounded-lg border border-gray-200 px-2.5 py-1.5 text-xs font-medium text-gray-600 transition hover:bg-gray-50 lg:flex dark:border-gray-800 dark:text-gray-400 dark:hover:bg-white/5",
              !sidebarExpanded && "justify-center px-0"
            )}
          >
            {sidebarExpanded ? (
              <>
                <ChevronLeft className="h-4 w-4" />
                <span>Collapse</span>
              </>
            ) : (
              <ChevronRight className="h-4 w-4" />
            )}
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="admin-main flex min-w-0 flex-1 flex-col">
        {/* ZenPanel Sticky Topbar */}
        <header className="admin-topbar sticky top-0 z-30 flex w-full items-center gap-3 bg-white px-3 sm:px-5 dark:bg-gray-900">
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-gray-200 text-gray-600 hover:bg-gray-50 lg:hidden dark:border-gray-800 dark:text-gray-400"
            aria-label="Open menu"
          >
            <Menu className="h-5 w-5" />
          </button>

          {/* ZenPanel Search / Command Palette Trigger */}
          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            className="hidden h-9 w-full max-w-md items-center gap-2 rounded-lg border border-gray-200 bg-gray-50 pr-2 pl-3 text-sm text-gray-500 transition hover:border-gray-300 hover:bg-white sm:flex dark:border-gray-800 dark:bg-white/5 dark:text-gray-400 dark:hover:border-gray-700"
          >
            <Search className="h-4 w-4 shrink-0 text-gray-400" />
            <span className="flex-1 text-left">Search pages and actions…</span>
            <kbd className="rounded-md border border-gray-200 bg-white px-1.5 py-0.5 text-[11px] font-medium text-gray-500 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-400">
              Ctrl K
            </kbd>
          </button>

          <div className="ml-auto flex shrink-0 items-center gap-2">
            {/* Easy 1-click Webmail switch */}
            <button
              type="button"
              onClick={onOpenWebmail}
              className="hidden h-9 items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3 text-xs font-semibold text-gray-700 transition hover:bg-gray-50 md:inline-flex dark:border-gray-800 dark:bg-gray-900 dark:text-gray-200 dark:hover:bg-white/5"
            >
              <Mail className="h-3.5 w-3.5 text-brand-500" />
              Webmail
            </button>

            {/* Live / Preview pill */}
            <button
              type="button"
              onClick={() => setLoginOpen(true)}
              className={cn(
                "inline-flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition",
                liveMode
                  ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300"
                  : "border-gray-200 bg-white text-gray-600 hover:bg-gray-50 dark:border-gray-800 dark:bg-gray-900 dark:text-gray-300"
              )}
              title="Configure API Key"
            >
              <span className={cn("h-2 w-2 rounded-full", liveMode ? "bg-emerald-500" : "bg-brand-500")} />
              <span className="hidden sm:inline">{liveMode ? "Live API" : "Connect Key"}</span>
            </button>

            <button
              type="button"
              onClick={() => void refreshData()}
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-gray-200 bg-white text-gray-600 transition hover:bg-gray-50 dark:border-gray-800 dark:bg-gray-900 dark:text-gray-400 dark:hover:bg-white/5"
              title="Refresh data"
              aria-label="Refresh data"
            >
              <RefreshCw className={cn("h-4 w-4", loading && "animate-spin")} />
            </button>

            <ZenThemeToggle />

            {/* User Menu */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setUserMenuOpen((v) => !v)}
                className="flex h-9 items-center gap-2 rounded-lg border border-gray-200 bg-white px-2 text-sm font-medium text-gray-700 transition hover:bg-gray-50 dark:border-gray-800 dark:bg-gray-900 dark:text-gray-200 dark:hover:bg-white/5"
              >
                <span className="flex h-6 w-6 items-center justify-center rounded-md bg-brand-500 text-xs font-bold text-white">
                  A
                </span>
                <span className="hidden text-xs font-semibold sm:inline">admin</span>
              </button>
              {userMenuOpen && (
                <div className="absolute right-0 mt-1.5 w-48 rounded-xl border border-gray-200 bg-white p-1.5 shadow-lg dark:border-gray-800 dark:bg-gray-900">
                  <button
                    type="button"
                    onClick={() => {
                      setUserMenuOpen(false);
                      setLoginOpen(true);
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-gray-700 hover:bg-gray-100 dark:text-gray-200 dark:hover:bg-white/8"
                  >
                    <KeyRound className="h-3.5 w-3.5" />
                    API Key Settings
                  </button>
                  {apiKey && (
                    <button
                      type="button"
                      onClick={handleLogout}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-500/10"
                    >
                      <LogOut className="h-3.5 w-3.5" />
                      Disconnect Key
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Scrollable Content */}
        <main className="admin-scrollbar flex-1 overflow-y-auto px-4 py-5 sm:px-6 lg:px-8">
          <div className="mx-auto max-w-7xl space-y-6">
            {/* ===================== OVERVIEW (ZenPanel Signature Layout) ===================== */}
            {tab === "overview" && (
              <>
                {/* Signature ZenPanel Royal-Blue Hero Welcome Banner */}
                <div className="relative overflow-hidden rounded-2xl bg-brand-600 p-5 sm:p-6 lg:p-7">
                  <div className="relative flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-brand-100">
                        {getGreeting()}, admin
                      </p>
                      <h1 className="mt-1 text-2xl font-bold tracking-tight text-white sm:text-3xl">
                        Mailox overview
                      </h1>
                      <p className="mt-2 flex items-center gap-2 text-sm text-brand-100/90">
                        <CalendarDays className="h-4 w-4 shrink-0" />
                        {formatToday()} · {healthyCount}/{services.length} engines healthy
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-wrap gap-2.5">
                      <button
                        type="button"
                        onClick={() => {
                          setTab("mailboxes");
                          setAddMailboxOpen(true);
                        }}
                        className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-white px-4 py-2 text-sm font-semibold text-brand-600 transition hover:bg-brand-50"
                      >
                        <Plus className="h-4 w-4" />
                        Add mailbox
                      </button>
                      <button
                        type="button"
                        onClick={onOpenWebmail}
                        className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-white/40 px-4 py-2 text-sm font-semibold text-white transition hover:bg-white/10"
                      >
                        <Mail className="h-4 w-4" />
                        Open webmail
                      </button>
                    </div>
                  </div>
                </div>

                {/* ZenPanel 6-Column Stat Cards Grid */}
                <div className="grid w-full grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
                  <ZenStatCard
                    label="Domains"
                    value={domains.length}
                    icon={<Globe className="h-[18px] w-[18px] text-brand-600 dark:text-brand-400" />}
                    iconBg="bg-brand-50 dark:bg-brand-500/15"
                    onClick={() => setTab("domains")}
                  />
                  <ZenStatCard
                    label="Mailboxes"
                    value={mailboxes.length}
                    icon={<Users className="h-[18px] w-[18px] text-blue-600 dark:text-blue-400" />}
                    iconBg="bg-blue-50 dark:bg-blue-500/15"
                    onClick={() => setTab("mailboxes")}
                  />
                  <ZenStatCard
                    label="Aliases"
                    value={aliases.length}
                    icon={<Forward className="h-[18px] w-[18px] text-violet-600 dark:text-violet-400" />}
                    iconBg="bg-violet-50 dark:bg-violet-500/15"
                    onClick={() => setTab("aliases")}
                  />
                  <ZenStatCard
                    label="Quarantine"
                    value={quarantine.filter((q) => !q.released).length}
                    icon={<ShieldAlert className="h-[18px] w-[18px] text-amber-600 dark:text-amber-400" />}
                    iconBg="bg-amber-50 dark:bg-amber-500/15"
                    onClick={() => setTab("quarantine")}
                  />
                  <ZenStatCard
                    label="Mail Queue"
                    value={queue.length}
                    icon={<ListChecks className="h-[18px] w-[18px] text-emerald-600 dark:text-emerald-400" />}
                    iconBg="bg-emerald-50 dark:bg-emerald-500/15"
                    onClick={() => setTab("queue")}
                  />
                  <ZenStatCard
                    label="Active Bans"
                    value={bans.length}
                    icon={<Ban className="h-[18px] w-[18px] text-rose-600 dark:text-rose-400" />}
                    iconBg="bg-rose-50 dark:bg-rose-500/15"
                    onClick={() => setTab("security")}
                  />
                </div>

                {/* 2-Column Main Dashboard Grid (Watchdog Services + Quick Actions & Telemetry) */}
                <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
                  {/* Watchdog 7-Engine Health */}
                  <div className="admin-card lg:col-span-2">
                    <div className="flex items-center justify-between border-b border-gray-200 px-5 py-4 dark:border-gray-800">
                      <div>
                        <h2 className="text-sm font-semibold text-gray-900 dark:text-white">
                          Watchdog Health ({services.length} Services)
                        </h2>
                        <p className="text-xs text-gray-500 dark:text-gray-400">
                          Real-time status of Mailox Rust engines & backing stores
                        </p>
                      </div>
                      <ZenBadge tone={healthyCount === services.length ? "success" : "warning"}>
                        <CheckCircle2 className="h-3 w-3" />
                        {healthyCount}/{services.length} Healthy
                      </ZenBadge>
                    </div>
                    <div className="divide-y divide-gray-200 dark:divide-gray-800">
                      {services.map((svc) => {
                        const meta = SERVICE_META[svc.name] ?? { label: svc.name, role: svc.detail };
                        return (
                          <div
                            key={svc.name}
                            className="flex items-center justify-between gap-4 px-5 py-3 hover:bg-gray-50/70 dark:hover:bg-white/2"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span
                                  className={cn(
                                    "h-2 w-2 shrink-0 rounded-full",
                                    svc.status === "healthy"
                                      ? "bg-emerald-500"
                                      : svc.status === "degraded"
                                        ? "bg-amber-500"
                                        : "bg-rose-500"
                                  )}
                                />
                                <p className="truncate text-sm font-semibold text-gray-900 dark:text-white">
                                  {meta.label}
                                </p>
                              </div>
                              <p className="mt-0.5 truncate pl-4 text-xs text-gray-500 dark:text-gray-400">
                                {meta.role}
                              </p>
                            </div>
                            <ZenBadge
                              tone={
                                svc.status === "healthy"
                                  ? "success"
                                  : svc.status === "degraded"
                                    ? "warning"
                                    : "danger"
                              }
                            >
                              {svc.status === "healthy" ? "Healthy" : svc.status}
                            </ZenBadge>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Right column: Quick Actions + Telemetry */}
                  <div className="space-y-6">
                    <div className="admin-card">
                      <div className="border-b border-gray-200 px-5 py-4 dark:border-gray-800">
                        <h2 className="text-sm font-semibold text-gray-900 dark:text-white">
                          Quick actions
                        </h2>
                      </div>
                      <div className="divide-y divide-gray-200 dark:divide-gray-800">
                        {[
                          { label: "Add a mail domain", icon: Globe, onClick: () => { setTab("domains"); setAddDomainOpen(true); } },
                          { label: "Create a mailbox", icon: Users, onClick: () => { setTab("mailboxes"); setAddMailboxOpen(true); } },
                          { label: "Generate DKIM key", icon: Key, onClick: () => { setTab("dkim"); setAddDkimOpen(true); } },
                          { label: "Review quarantine", icon: ShieldAlert, onClick: () => setTab("quarantine") },
                          { label: "Open Webmail & Calendar", icon: Mail, onClick: onOpenWebmail },
                        ].map((act) => {
                          const Icon = act.icon;
                          return (
                            <button
                              key={act.label}
                              type="button"
                              onClick={act.onClick}
                              className="flex w-full items-center justify-between px-5 py-3 text-left text-sm font-medium text-gray-700 transition hover:bg-gray-50 dark:text-gray-200 dark:hover:bg-white/4"
                            >
                              <span className="flex items-center gap-3">
                                <Icon className="h-4 w-4 text-gray-400" />
                                {act.label}
                              </span>
                              <ChevronRight className="h-4 w-4 text-gray-400" />
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="admin-card p-5">
                      <div className="flex items-center justify-between">
                        <h2 className="text-sm font-semibold text-gray-900 dark:text-white">
                          Prometheus Telemetry
                        </h2>
                        <Activity className="h-4 w-4 text-brand-500" />
                      </div>
                      <dl className="mt-4 grid grid-cols-2 gap-3 text-xs">
                        <div className="rounded-lg border border-gray-200 bg-gray-50 p-3 dark:border-gray-800 dark:bg-white/3">
                          <dt className="text-gray-500 dark:text-gray-400">HTTP Requests</dt>
                          <dd className="mt-1 text-base font-bold text-gray-900 dark:text-white">
                            {metrics.httpRequestsTotal.toLocaleString()}
                          </dd>
                        </div>
                        <div className="rounded-lg border border-gray-200 bg-gray-50 p-3 dark:border-gray-800 dark:bg-white/3">
                          <dt className="text-gray-500 dark:text-gray-400">Auth Failures</dt>
                          <dd className="mt-1 text-base font-bold text-gray-900 dark:text-white">
                            {metrics.authFailuresTotal.toLocaleString()}
                          </dd>
                        </div>
                      </dl>
                      <div className="mt-4 flex items-center justify-between rounded-lg bg-brand-50 px-3 py-2 text-xs text-brand-700 dark:bg-brand-500/15 dark:text-brand-300">
                        <span className="flex items-center gap-1.5 font-medium">
                          <Database className="h-3.5 w-3.5" />
                          Endpoints: SMTP :25/587 · IMAP :993 · JMAP · DAV
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              </>
            )}

            {/* ===================== DOMAINS ===================== */}
            {tab === "domains" && (
              <div className="space-y-5">
                <ZenPageHeader
                  section="Mail"
                  title="Domains"
                  subtitle="Manage hosted mail domains, storage quotas, and backup MX settings."
                  onHome={() => setTab("overview")}
                  actions={
                    <button
                      type="button"
                      onClick={() => setAddDomainOpen(true)}
                      className="admin-btn admin-btn-primary"
                    >
                      <Plus className="h-4 w-4" />
                      Add Domain
                    </button>
                  }
                />

                <div className="flex flex-wrap items-center gap-3">
                  <div className="relative max-w-sm flex-1">
                    <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-gray-400" />
                    <input
                      value={domainSearch}
                      onChange={(e) => setDomainSearch(e.target.value)}
                      placeholder="Filter domains…"
                      className={cn(adminInputClass, "pl-9")}
                    />
                  </div>
                </div>

                <div className="admin-card overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="border-b border-gray-200 bg-gray-50 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:border-gray-800 dark:bg-white/3 dark:text-gray-400">
                        <tr>
                          <th className="px-4 py-3">Domain</th>
                          <th className="px-4 py-3">Description</th>
                          <th className="px-4 py-3">Limits</th>
                          <th className="px-4 py-3">Max Quota</th>
                          <th className="px-4 py-3">Status</th>
                          <th className="px-4 py-3 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-200 dark:divide-gray-800">
                        {filteredDomains.map((d) => (
                          <tr key={d.domain} className="hover:bg-gray-50/70 dark:hover:bg-white/2">
                            <td className="px-4 py-3.5 font-semibold text-gray-900 dark:text-white">
                              <div className="flex items-center gap-2">
                                <Globe className="h-4 w-4 text-brand-500" />
                                {d.domain}
                                {d.backup_mx && <ZenBadge tone="neutral">Backup MX</ZenBadge>}
                              </div>
                            </td>
                            <td className="px-4 py-3.5 text-xs text-gray-600 dark:text-gray-300">{d.description}</td>
                            <td className="px-4 py-3.5 text-xs text-gray-600 dark:text-gray-300">
                              {d.max_mailboxes} boxes · {d.max_aliases} aliases
                            </td>
                            <td className="px-4 py-3.5 text-xs font-medium text-gray-700 dark:text-gray-200">
                              {formatBytes(d.max_domain_quota_bytes)}
                            </td>
                            <td className="px-4 py-3.5">
                              <ZenBadge tone={d.active ? "success" : "neutral"}>
                                {d.active ? "Active" : "Disabled"}
                              </ZenBadge>
                            </td>
                            <td className="px-4 py-3.5 text-right">
                              <button
                                type="button"
                                onClick={() => void handleDeleteDomain(d.domain)}
                                className="admin-btn admin-btn-danger-ghost h-8 px-2"
                                aria-label={`Delete ${d.domain}`}
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            {/* ===================== MAILBOXES ===================== */}
            {tab === "mailboxes" && (
              <div className="space-y-5">
                <ZenPageHeader
                  section="Mail"
                  title="Mailboxes"
                  subtitle="Create user accounts, monitor storage usage, and control IMAP, SMTP, JMAP & DAV access."
                  onHome={() => setTab("overview")}
                  actions={
                    <button
                      type="button"
                      onClick={() => setAddMailboxOpen(true)}
                      className="admin-btn admin-btn-primary"
                    >
                      <Plus className="h-4 w-4" />
                      Add Mailbox
                    </button>
                  }
                />

                {/* Easy Search + Domain Filter */}
                <div className="flex flex-wrap items-center gap-3">
                  <div className="relative max-w-sm flex-1">
                    <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-gray-400" />
                    <input
                      value={mailboxSearch}
                      onChange={(e) => setMailboxSearch(e.target.value)}
                      placeholder="Search by email or name…"
                      className={cn(adminInputClass, "pl-9")}
                    />
                  </div>
                  <div className="w-52 shrink-0">
                  <select
                    value={mailboxDomainFilter}
                    onChange={(e) => setMailboxDomainFilter(e.target.value)}
                    className={adminInputClass}
                    aria-label="Filter by domain"
                  >
                    <option value="all">All domains ({domains.length})</option>
                    {domains.map((d) => (
                      <option key={d.domain} value={d.domain}>
                        {d.domain}
                      </option>
                    ))}
                  </select>
                  </div>
                </div>

                <div className="admin-card overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="border-b border-gray-200 bg-gray-50 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:border-gray-800 dark:bg-white/3 dark:text-gray-400">
                        <tr>
                          <th className="px-4 py-3">Mailbox</th>
                          <th className="px-4 py-3">Storage Quota</th>
                          <th className="px-4 py-3">Protocols</th>
                          <th className="px-4 py-3">Status</th>
                          <th className="px-4 py-3 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-200 dark:divide-gray-800">
                        {filteredMailboxes.map((m) => (
                          <tr key={m.username} className="hover:bg-gray-50/70 dark:hover:bg-white/2">
                            <td className="px-4 py-3.5">
                              <div className="flex items-center gap-3">
                                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-50 text-xs font-bold text-brand-700 dark:bg-brand-500/15 dark:text-brand-300">
                                  {(m.display_name || m.local_part).slice(0, 2).toUpperCase()}
                                </span>
                                <div className="min-w-0">
                                  <p className="truncate font-semibold text-gray-900 dark:text-white">
                                    {m.username}
                                  </p>
                                  <p className="truncate text-xs text-gray-500 dark:text-gray-400">
                                    {m.display_name}
                                  </p>
                                </div>
                              </div>
                            </td>
                            <td className="px-4 py-3.5">
                              <ZenQuotaBar used={m.used_bytes} total={m.quota_bytes} />
                            </td>
                            <td className="px-4 py-3.5">
                              <div className="flex flex-wrap gap-1">
                                {m.imap_access && <ZenBadge tone="neutral">IMAP</ZenBadge>}
                                {m.smtp_access && <ZenBadge tone="neutral">SMTP</ZenBadge>}
                                {m.sieve_access && <ZenBadge tone="neutral">Sieve</ZenBadge>}
                                {m.dav_access && <ZenBadge tone="brand">DAV</ZenBadge>}
                              </div>
                            </td>
                            <td className="px-4 py-3.5">
                              <ZenBadge tone={m.active ? "success" : "neutral"}>
                                {m.active ? "Active" : "Suspended"}
                              </ZenBadge>
                            </td>
                            <td className="px-4 py-3.5 text-right">
                              <button
                                type="button"
                                onClick={() => void handleDeleteMailbox(m.username)}
                                className="admin-btn admin-btn-danger-ghost h-8 px-2"
                                aria-label={`Delete ${m.username}`}
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            {/* ===================== ALIASES ===================== */}
            {tab === "aliases" && (
              <div className="space-y-5">
                <ZenPageHeader
                  section="Mail"
                  title="Aliases & Forwarding"
                  subtitle="Route group addresses, catch-all rules, and forwarding targets."
                  onHome={() => setTab("overview")}
                  actions={
                    <button type="button" onClick={() => setAddAliasOpen(true)} className="admin-btn admin-btn-primary">
                      <Plus className="h-4 w-4" />
                      Add Alias
                    </button>
                  }
                />

                <div className="relative max-w-sm">
                  <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-gray-400" />
                  <input
                    value={aliasSearch}
                    onChange={(e) => setAliasSearch(e.target.value)}
                    placeholder="Filter aliases…"
                    className={cn(adminInputClass, "pl-9")}
                  />
                </div>

                <div className="admin-card overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="border-b border-gray-200 bg-gray-50 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:border-gray-800 dark:bg-white/3 dark:text-gray-400">
                        <tr>
                          <th className="px-4 py-3">Alias Address</th>
                          <th className="px-4 py-3">Forwards To</th>
                          <th className="px-4 py-3">Status</th>
                          <th className="px-4 py-3 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-200 dark:divide-gray-800">
                        {filteredAliases.map((a) => (
                          <tr key={a.id} className="hover:bg-gray-50/70 dark:hover:bg-white/2">
                            <td className="px-4 py-3.5 font-mono text-xs font-semibold text-gray-900 dark:text-white">
                              {a.address}
                              {a.is_catch_all && <ZenBadge tone="brand" className="ml-2">Catch-all</ZenBadge>}
                            </td>
                            <td className="px-4 py-3.5 font-mono text-xs text-gray-600 dark:text-gray-300">
                              {a.goto.join(", ")}
                            </td>
                            <td className="px-4 py-3.5">
                              <ZenBadge tone={a.active ? "success" : "neutral"}>
                                {a.active ? "Active" : "Disabled"}
                              </ZenBadge>
                            </td>
                            <td className="px-4 py-3.5 text-right">
                              <button
                                type="button"
                                onClick={async () => {
                                  if (liveMode) await mailoxApi.deleteAlias(a.id);
                                  setAliases((prev) => prev.filter((x) => x.id !== a.id));
                                  toast(`Deleted alias ${a.address}`, "info");
                                }}
                                className="admin-btn admin-btn-danger-ghost h-8 px-2"
                                aria-label="Delete alias"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            {/* ===================== DKIM KEYS ===================== */}
            {tab === "dkim" && (
              <div className="space-y-5">
                <ZenPageHeader
                  section="Mail"
                  title="DKIM Signing Keys"
                  subtitle="Generate and rotate RSA-2048/4096 & Ed25519 keys, and copy DNS TXT records in one click."
                  onHome={() => setTab("overview")}
                  actions={
                    <button type="button" onClick={() => setAddDkimOpen(true)} className="admin-btn admin-btn-primary">
                      <Plus className="h-4 w-4" />
                      Generate DKIM Key
                    </button>
                  }
                />

                <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                  {dkimKeys.map((k) => (
                    <div key={k.id} className="admin-card p-5">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <div className="flex items-center gap-2">
                            <h3 className="text-base font-semibold text-gray-900 dark:text-white">
                              {k.selector}._domainkey.{k.domain}
                            </h3>
                            <ZenBadge tone={k.active ? "success" : "neutral"}>
                              {k.active ? "Active" : "Inactive"}
                            </ZenBadge>
                          </div>
                          <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
                            Algorithm: <span className="font-semibold uppercase">{k.algorithm}</span> · Created {formatRelativeTime(k.created_at)}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleRotateDkim(k.domain, k.algorithm)}
                          className="admin-btn admin-btn-secondary h-8 px-2.5 text-xs"
                        >
                          <RotateCw className="h-3.5 w-3.5" />
                          Rotate
                        </button>
                      </div>
                      <div className="mt-3 rounded-lg border border-gray-200 bg-gray-50 p-3 dark:border-gray-800 dark:bg-white/3">
                        <div className="mb-1 flex items-center justify-between">
                          <span className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">
                            DNS TXT Value
                          </span>
                          <button
                            type="button"
                            onClick={() => copyText(k.dns_txt_record, "DKIM TXT record")}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-brand-600 hover:underline dark:text-brand-400"
                          >
                            <Copy className="h-3 w-3" />
                            Copy TXT
                          </button>
                        </div>
                        <code className="block break-all font-mono text-[11px] text-gray-700 dark:text-gray-300">
                          {k.dns_txt_record}
                        </code>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* ===================== QUARANTINE ===================== */}
            {tab === "quarantine" && (
              <div className="space-y-5">
                <ZenPageHeader
                  section="Delivery"
                  title="MxShield Quarantine"
                  subtitle="Inspect spam-scored messages, release false positives via LMTP, or delete permanently."
                  onHome={() => setTab("overview")}
                  actions={
                    <button
                      type="button"
                      onClick={async () => {
                        if (liveMode) await mailoxApi.sendQuarantineDigest();
                        toast("Quarantine digest notifications sent", "success");
                      }}
                      className="admin-btn admin-btn-secondary"
                    >
                      <Send className="h-4 w-4" />
                      Send Digest
                    </button>
                  }
                />

                <div className="relative max-w-sm">
                  <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-gray-400" />
                  <input
                    value={quarantineSearch}
                    onChange={(e) => setQuarantineSearch(e.target.value)}
                    placeholder="Search sender, recipient, or subject…"
                    className={cn(adminInputClass, "pl-9")}
                  />
                </div>

                <div className="admin-card overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="border-b border-gray-200 bg-gray-50 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:border-gray-800 dark:bg-white/3 dark:text-gray-400">
                        <tr>
                          <th className="px-4 py-3">Subject & Sender</th>
                          <th className="px-4 py-3">Recipient</th>
                          <th className="px-4 py-3">Score</th>
                          <th className="px-4 py-3">Matched Rules</th>
                          <th className="px-4 py-3 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-200 dark:divide-gray-800">
                        {filteredQuarantine.map((q) => (
                          <tr key={q.id} className="hover:bg-gray-50/70 dark:hover:bg-white/2">
                            <td className="px-4 py-3.5">
                              <p className="font-semibold text-gray-900 dark:text-white">{q.subject}</p>
                              <p className="font-mono text-xs text-gray-500 dark:text-gray-400">{q.sender}</p>
                            </td>
                            <td className="px-4 py-3.5 font-mono text-xs text-gray-600 dark:text-gray-300">{q.recipient}</td>
                            <td className="px-4 py-3.5">
                              <ZenBadge tone={q.spam_score >= 10 ? "danger" : "warning"}>
                                {q.spam_score.toFixed(1)}
                              </ZenBadge>
                            </td>
                            <td className="px-4 py-3.5">
                              <div className="flex flex-wrap gap-1">
                                {q.symbols.slice(0, 3).map((s) => (
                                  <ZenBadge key={s} tone="neutral">{s}</ZenBadge>
                                ))}
                              </div>
                            </td>
                            <td className="px-4 py-3.5 text-right">
                              <div className="inline-flex items-center gap-1.5">
                                {q.released ? (
                                  <ZenBadge tone="success">Released</ZenBadge>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => void handleReleaseQuarantine(q.id)}
                                    className="admin-btn admin-btn-secondary h-8 px-2.5 text-xs"
                                  >
                                    Release
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => void handleDeleteQuarantine(q.id)}
                                  className="admin-btn admin-btn-danger-ghost h-8 px-2"
                                  aria-label="Delete"
                                >
                                  <Trash2 className="h-4 w-4" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            {/* ===================== MAIL QUEUE ===================== */}
            {tab === "queue" && (
              <div className="space-y-5">
                <ZenPageHeader
                  section="Delivery"
                  title="MxWire Mail Queue"
                  subtitle="Inspect deferred outbound messages and retry delivery immediately."
                  onHome={() => setTab("overview")}
                  actions={
                    <button type="button" onClick={() => void handleFlushQueue()} className="admin-btn admin-btn-primary">
                      <RefreshCw className="h-4 w-4" />
                      Flush Queue
                    </button>
                  }
                />

                <div className="admin-card overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="border-b border-gray-200 bg-gray-50 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:border-gray-800 dark:bg-white/3 dark:text-gray-400">
                        <tr>
                          <th className="px-4 py-3">Queue ID</th>
                          <th className="px-4 py-3">Sender → Recipients</th>
                          <th className="px-4 py-3">Size</th>
                          <th className="px-4 py-3">Attempts / Reason</th>
                          <th className="px-4 py-3 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-200 dark:divide-gray-800">
                        {queue.length === 0 ? (
                          <tr>
                            <td colSpan={5} className="px-4 py-10 text-center text-sm text-gray-500 dark:text-gray-400">
                              Queue is empty — all messages delivered cleanly.
                            </td>
                          </tr>
                        ) : (
                          queue.map((m) => (
                            <tr key={m.id} className="hover:bg-gray-50/70 dark:hover:bg-white/2">
                              <td className="px-4 py-3.5 font-mono text-xs font-semibold text-gray-900 dark:text-white">{m.id}</td>
                              <td className="px-4 py-3.5">
                                <p className="font-mono text-xs text-gray-900 dark:text-white">{m.sender}</p>
                                <p className="font-mono text-xs text-gray-500 dark:text-gray-400">→ {m.recipients.join(", ")}</p>
                              </td>
                              <td className="px-4 py-3.5 text-xs text-gray-600 dark:text-gray-300">{formatBytes(m.size_bytes)}</td>
                              <td className="px-4 py-3.5">
                                <ZenBadge tone="warning">{m.attempts} tries</ZenBadge>
                                {m.last_error && (
                                  <p className="mt-1 max-w-xs truncate text-xs text-gray-500 dark:text-gray-400">
                                    {m.last_error}
                                  </p>
                                )}
                              </td>
                              <td className="px-4 py-3.5 text-right">
                                <button
                                  type="button"
                                  onClick={async () => {
                                    if (liveMode) await mailoxApi.deleteMailQueueItem(m.id);
                                    setQueue((prev) => prev.filter((x) => x.id !== m.id));
                                    toast(`Removed ${m.id} from queue`, "info");
                                  }}
                                  className="admin-btn admin-btn-danger-ghost h-8 px-2"
                                  aria-label="Delete queued message"
                                >
                                  <Trash2 className="h-4 w-4" />
                                </button>
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            {/* ===================== ROUTING & POLICIES ===================== */}
            {tab === "routing" && (
              <AdminRoutingTab
                transports={transports}
                relayhosts={relayhosts}
                fwdhosts={fwdhosts}
                tlsPolicies={tlsPolicies}
                bccMaps={bccMaps}
                recipientMaps={recipientMaps}
                ratelimits={ratelimits}
                onHome={() => setTab("overview")}
                onAddTransport={async (b) => {
                  const item = liveMode
                    ? await mailoxApi.createTransport(b)
                    : { id: `tr-${Date.now()}`, ...b, created_at: new Date().toISOString() };
                  setTransports((p) => [item, ...p]);
                  toast("Transport map saved", "success");
                }}
                onDeleteTransport={async (id) => {
                  if (liveMode) await mailoxApi.deleteTransport(id);
                  setTransports((p) => p.filter((x) => x.id !== id));
                  toast("Transport map removed", "info");
                }}
                onAddRelayhost={async (b) => {
                  const item = liveMode
                    ? await mailoxApi.createRelayhost(b)
                    : { id: `rh-${Date.now()}`, ...b, created_at: new Date().toISOString() };
                  setRelayhosts((p) => [item, ...p]);
                  toast("Relayhost saved", "success");
                }}
                onDeleteRelayhost={async (id) => {
                  if (liveMode) await mailoxApi.deleteRelayhost(id);
                  setRelayhosts((p) => p.filter((x) => x.id !== id));
                  toast("Relayhost removed", "info");
                }}
                onAddFwdhost={async (b) => {
                  const item = liveMode
                    ? await mailoxApi.createFwdhost(b)
                    : { id: `fh-${Date.now()}`, ...b, created_at: new Date().toISOString() };
                  setFwdhosts((p) => [item, ...p]);
                  toast("Forwarding host added", "success");
                }}
                onDeleteFwdhost={async (id) => {
                  if (liveMode) await mailoxApi.deleteFwdhost(id);
                  setFwdhosts((p) => p.filter((x) => x.id !== id));
                  toast("Forwarding host removed", "info");
                }}
                onAddTlsPolicy={async (b) => {
                  const item = liveMode
                    ? await mailoxApi.createTlsPolicy(b)
                    : { id: `tp-${Date.now()}`, ...b, created_at: new Date().toISOString() };
                  setTlsPolicies((p) => [item, ...p]);
                  toast("TLS policy saved", "success");
                }}
                onDeleteTlsPolicy={async (id) => {
                  if (liveMode) await mailoxApi.deleteTlsPolicy(id);
                  setTlsPolicies((p) => p.filter((x) => x.id !== id));
                  toast("TLS policy removed", "info");
                }}
                onAddBccMap={async (b) => {
                  const item = liveMode
                    ? await mailoxApi.createBccMap(b)
                    : { id: `bcc-${Date.now()}`, ...b, created_at: new Date().toISOString() };
                  setBccMaps((p) => [item, ...p]);
                  toast("BCC map saved", "success");
                }}
                onDeleteBccMap={async (id) => {
                  if (liveMode) await mailoxApi.deleteBccMap(id);
                  setBccMaps((p) => p.filter((x) => x.id !== id));
                  toast("BCC map removed", "info");
                }}
                onAddRecipientMap={async (b) => {
                  const item = liveMode
                    ? await mailoxApi.createRecipientMap(b)
                    : { id: `rm-${Date.now()}`, ...b, created_at: new Date().toISOString() };
                  setRecipientMaps((p) => [item, ...p]);
                  toast("Recipient rewrite saved", "success");
                }}
                onDeleteRecipientMap={async (id) => {
                  if (liveMode) await mailoxApi.deleteRecipientMap(id);
                  setRecipientMaps((p) => p.filter((x) => x.id !== id));
                  toast("Recipient rewrite removed", "info");
                }}
                onUpsertRatelimit={async (b) => {
                  const item = liveMode
                    ? await mailoxApi.upsertRatelimit(b)
                    : { id: `rl-${Date.now()}`, ...b, created_at: new Date().toISOString() };
                  setRatelimits((p) => [item, ...p.filter((x) => x.object !== b.object)]);
                  toast("Rate limit updated", "success");
                }}
                onDeleteRatelimit={async (obj) => {
                  if (liveMode) await mailoxApi.deleteRatelimit(obj);
                  setRatelimits((p) => p.filter((x) => x.object !== obj));
                  toast("Rate limit removed", "info");
                }}
              />
            )}

            {/* ===================== SECURITY & ACCESS ===================== */}
            {tab === "security" && (
              <AdminSecurityTab
                bans={bans}
                domainAdmins={domainAdmins}
                appPasswords={appPasswords}
                oauthClients={oauthClients}
                auditLogs={auditLogs}
                onHome={() => setTab("overview")}
                onAddBan={async (b) => {
                  const now = new Date();
                  const item = liveMode
                    ? await mailoxApi.createBan(b)
                    : {
                        ip: b.ip,
                        service: b.service,
                        reason: b.reason,
                        banned_at: now.toISOString(),
                        expires_at: new Date(now.getTime() + b.duration_secs * 1000).toISOString(),
                      };
                  setBans((p) => [item, ...p]);
                  toast(`Banned ${b.ip}`, "success");
                }}
                onDeleteBan={async (ip) => {
                  if (liveMode) await mailoxApi.deleteBan(ip);
                  setBans((p) => p.filter((x) => x.ip !== ip));
                  toast(`Unbanned ${ip}`, "info");
                }}
                onAddAdmin={async (b) => {
                  const item = liveMode
                    ? await mailoxApi.upsertDomainAdmin(b)
                    : {
                        username: b.username,
                        role: b.role,
                        allowed_domains: b.allowed_domains,
                        acl_permissions: ["domains", "mailboxes"],
                        active: b.active,
                        created_at: new Date().toISOString(),
                      };
                  setDomainAdmins((p) => [item, ...p.filter((x) => x.username !== b.username)]);
                  toast(`Saved admin ${b.username}`, "success");
                }}
                onDeleteAdmin={async (username) => {
                  if (liveMode) await mailoxApi.deleteDomainAdmin(username);
                  setDomainAdmins((p) => p.filter((x) => x.username !== username));
                  toast(`Removed admin ${username}`, "info");
                }}
                onCreateAppPassword={async (b) => {
                  if (liveMode) {
                    const res = await mailoxApi.createAppPassword(b);
                    setAppPasswords((p) => [res.app_password, ...p]);
                    return res.plaintext_secret;
                  }
                  const secret = `mxap_${Math.random().toString(36).slice(2, 14)}`;
                  setAppPasswords((p) => [
                    {
                      id: `ap-${Date.now()}`,
                      mailbox_username: b.mailbox_username,
                      label: b.label,
                      protocols: b.protocols,
                      active: true,
                      created_at: new Date().toISOString(),
                    },
                    ...p,
                  ]);
                  return secret;
                }}
                onDeleteAppPassword={async (id) => {
                  if (liveMode) await mailoxApi.deleteAppPassword(id);
                  setAppPasswords((p) => p.filter((x) => x.id !== id));
                  toast("App password revoked", "info");
                }}
                onEnrollTotp={async (username) => {
                  if (liveMode) return mailoxApi.totpEnroll(username);
                  return {
                    secret_base32: "JBSWY3DPEHPK3PXPMAILOX2FA",
                    otpauth_uri: `otpauth://totp/Mailox:${username}?secret=JBSWY3DPEHPK3PXPMAILOX2FA&issuer=Mailox`,
                    recovery_codes: ["MX4F-92K1", "PL8R-44Q9", "ZT2N-71W3", "BK6V-19M8"],
                  };
                }}
                onCreateOAuthClient={async (b) => {
                  if (liveMode) {
                    const res = await mailoxApi.createOAuth2Client(b);
                    setOAuthClients((p) => [res.client, ...p]);
                    return { client_id: res.client.client_id, client_secret: res.client_secret };
                  }
                  const cid = `mx_client_${Math.random().toString(36).slice(2, 10)}`;
                  const sec = `mx_sec_${Math.random().toString(36).slice(2, 16)}`;
                  setOAuthClients((p) => [
                    {
                      client_id: cid,
                      name: b.name,
                      redirect_uris: b.redirect_uris,
                      allowed_scopes: b.allowed_scopes,
                      active: true,
                      created_at: new Date().toISOString(),
                    },
                    ...p,
                  ]);
                  return { client_id: cid, client_secret: sec };
                }}
                onDeleteOAuthClient={async (cid) => {
                  if (liveMode) await mailoxApi.deleteOAuth2Client(cid);
                  setOAuthClients((p) => p.filter((x) => x.client_id !== cid));
                  toast("OAuth2 client removed", "info");
                }}
                onCopy={copyText}
              />
            )}
          </div>
        </main>
      </div>

      {/* Command Palette (Ctrl+K) */}
      <ZenCommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        items={commandItems}
      />

      {/* API Key Connect Dialog */}
      <ZenDialog
        open={loginOpen}
        onClose={() => setLoginOpen(false)}
        title="Connect Mailox API Key"
        description="Enter your X-API-Key to manage the live Mailox server. Leave empty for preview mode."
        size="sm"
        footer={
          <>
            <button type="button" onClick={() => setLoginOpen(false)} className="admin-btn admin-btn-secondary">
              Cancel
            </button>
            <button type="submit" form="api-key-form" className="admin-btn admin-btn-primary">
              Save & Connect
            </button>
          </>
        }
      >
        <form id="api-key-form" onSubmit={handleLogin} className="space-y-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">
              Admin API Key
            </label>
            <input
              type="password"
              value={loginInput}
              onChange={(e) => setLoginInput(e.target.value)}
              placeholder="Paste MAILOX_API_KEY…"
              className={adminInputClass}
            />
          </div>
          <p className="flex items-center gap-1.5 text-xs text-gray-500 dark:text-gray-400">
            <Shield className="h-3.5 w-3.5 text-brand-500" />
            Stored locally in your browser. CSRF token is fetched automatically.
          </p>
        </form>
      </ZenDialog>

      {/* Add Domain Modal */}
      <ZenDialog
        open={addDomainOpen}
        onClose={() => setAddDomainOpen(false)}
        title="Add Mail Domain"
        description="Add a new domain to accept and send email via MxWire & Dovecrate."
        size="sm"
        footer={
          <>
            <button type="button" onClick={() => setAddDomainOpen(false)} className="admin-btn admin-btn-secondary">
              Cancel
            </button>
            <button type="submit" form="add-domain-form" className="admin-btn admin-btn-primary">
              Add Domain
            </button>
          </>
        }
      >
        <form id="add-domain-form" onSubmit={handleCreateDomain} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">Domain Name</label>
            <input required value={newDomain} onChange={(e) => setNewDomain(e.target.value)} placeholder="example.com" className={adminInputClass} />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">Description</label>
            <input value={newDomainDesc} onChange={(e) => setNewDomainDesc(e.target.value)} placeholder="Company mail domain" className={adminInputClass} />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">Max Domain Quota (GB)</label>
            <input type="number" min="1" value={newDomainQuotaGb} onChange={(e) => setNewDomainQuotaGb(e.target.value)} className={adminInputClass} />
          </div>
        </form>
      </ZenDialog>

      {/* Add Mailbox Modal */}
      <ZenDialog
        open={addMailboxOpen}
        onClose={() => setAddMailboxOpen(false)}
        title="Create Mailbox"
        description="Creates an account with IMAP, SMTP, JMAP, Sieve, and CalDAV/CardDAV enabled."
        size="sm"
        footer={
          <>
            <button type="button" onClick={() => setAddMailboxOpen(false)} className="admin-btn admin-btn-secondary">
              Cancel
            </button>
            <button type="submit" form="add-mb-form" className="admin-btn admin-btn-primary">
              Create Mailbox
            </button>
          </>
        }
      >
        <form id="add-mb-form" onSubmit={handleCreateMailbox} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">Username</label>
              <input required value={mbLocal} onChange={(e) => setMbLocal(e.target.value)} placeholder="alice" className={adminInputClass} />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">Domain</label>
              <select value={mbDomain} onChange={(e) => setMbDomain(e.target.value)} className={adminInputClass}>
                {domains.map((d) => (
                  <option key={d.domain} value={d.domain}>{d.domain}</option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">Full Name</label>
            <input value={mbName} onChange={(e) => setMbName(e.target.value)} placeholder="Alice Rahman" className={adminInputClass} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">Password</label>
              <input type="password" required value={mbPassword} onChange={(e) => setMbPassword(e.target.value)} placeholder="Strong password" className={adminInputClass} />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">Quota (GB)</label>
              <input type="number" min="1" value={mbQuotaGb} onChange={(e) => setMbQuotaGb(e.target.value)} className={adminInputClass} />
            </div>
          </div>
        </form>
      </ZenDialog>

      {/* Add Alias Modal */}
      <ZenDialog
        open={addAliasOpen}
        onClose={() => setAddAliasOpen(false)}
        title="Add Alias"
        size="sm"
        footer={
          <>
            <button type="button" onClick={() => setAddAliasOpen(false)} className="admin-btn admin-btn-secondary">
              Cancel
            </button>
            <button type="submit" form="add-alias-form" className="admin-btn admin-btn-primary">
              Save Alias
            </button>
          </>
        }
      >
        <form id="add-alias-form" onSubmit={handleCreateAlias} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">Alias Address</label>
            <input required value={alAddr} onChange={(e) => setAlAddr(e.target.value)} placeholder="hello@foisal.org" className={adminInputClass} />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">Destination(s) (comma-separated)</label>
            <input required value={alGoto} onChange={(e) => setAlGoto(e.target.value)} className={adminInputClass} />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">Domain</label>
            <select value={alDomain} onChange={(e) => setAlDomain(e.target.value)} className={adminInputClass}>
              {domains.map((d) => (
                <option key={d.domain} value={d.domain}>{d.domain}</option>
              ))}
            </select>
          </div>
        </form>
      </ZenDialog>

      {/* Generate DKIM Modal */}
      <ZenDialog
        open={addDkimOpen}
        onClose={() => setAddDkimOpen(false)}
        title="Generate DKIM Key"
        size="sm"
        footer={
          <>
            <button type="button" onClick={() => setAddDkimOpen(false)} className="admin-btn admin-btn-secondary">
              Cancel
            </button>
            <button type="submit" form="add-dkim-form" className="admin-btn admin-btn-primary">
              Generate Key
            </button>
          </>
        }
      >
        <form id="add-dkim-form" onSubmit={handleGenerateDkim} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">Domain</label>
            <select value={dkDomain} onChange={(e) => setDkDomain(e.target.value)} className={adminInputClass}>
              {domains.map((d) => (
                <option key={d.domain} value={d.domain}>{d.domain}</option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">Selector</label>
              <input required value={dkSelector} onChange={(e) => setDkSelector(e.target.value)} className={adminInputClass} />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">Algorithm</label>
              <select value={dkAlgo} onChange={(e) => setDkAlgo(e.target.value as DkimAlgorithm)} className={adminInputClass}>
                <option value="ed25519">Ed25519 (Modern)</option>
                <option value="rsa2048">RSA-2048</option>
                <option value="rsa4096">RSA-4096</option>
              </select>
            </div>
          </div>
        </form>
      </ZenDialog>
    </div>
  );
};
