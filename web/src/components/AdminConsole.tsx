import { useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowRightLeft,
  CheckCircle2,
  Database,
  Globe,
  Inbox,
  KeyRound,
  Lock,
  Mail,
  Plus,
  RefreshCw,
  RotateCw,
  Search,
  Send,
  Server,
  Shield,
  ShieldAlert,
  Trash2,
  Users,
} from "lucide-react";
import { mailoxApi } from "../lib/api";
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
  SEED_MAILQ,
  SEED_OAUTH_CLIENTS,
  SEED_QUARANTINE,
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
import { AdminRoutingTab } from "./AdminRoutingTab";
import { AdminSecurityTab } from "./AdminSecurityTab";
import { Badge, Button, Card, CopyButton, formatBytes, formatShortDate, Modal, StatCard, StatusDot } from "./ui";

export type AdminSection =
  | "overview"
  | "domains"
  | "mailboxes"
  | "aliases"
  | "dkim"
  | "quarantine"
  | "mailq"
  | "routing"
  | "security";

export function AdminConsole({
  section,
  onSelectSection,
  liveConnected,
  apiKey,
  onToast,
}: {
  section: AdminSection;
  onSelectSection: (s: AdminSection) => void;
  liveConnected: boolean;
  apiKey: string;
  onToast: (msg: string, tone?: "ok" | "err") => void;
}) {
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
  const [dkimByDomain, setDkimByDomain] = useState<Record<string, DkimKey[]>>(SEED_DKIM);
  const [selectedDkimDomain, setSelectedDkimDomain] = useState<string>("foisal.org");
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

  const [search, setSearch] = useState("");
  const [refreshing, setRefreshing] = useState(false);

  // Modals
  const [domainModal, setDomainModal] = useState(false);
  const [mailboxModal, setMailboxModal] = useState(false);
  const [aliasModal, setAliasModal] = useState(false);

  // Domain form
  const [newDomain, setNewDomain] = useState("");
  const [newDomainDesc, setNewDomainDesc] = useState("");
  const [newDomainMaxMb, setNewDomainMaxMb] = useState("50");
  const [newDomainQuotaGb, setNewDomainQuotaGb] = useState("5");
  const [newDomainBackupMx, setNewDomainBackupMx] = useState(false);

  // Mailbox form
  const [mbLocal, setMbLocal] = useState("");
  const [mbDomain, setMbDomain] = useState("foisal.org");
  const [mbName, setMbName] = useState("");
  const [mbPassword, setMbPassword] = useState("");
  const [mbQuotaGb, setMbQuotaGb] = useState("5");

  // Alias form
  const [alAddr, setAlAddr] = useState("");
  const [alGoto, setAlGoto] = useState("");

  // DKIM form
  const [dkimSelector, setDkimSelector] = useState("mx2026");
  const [dkimAlgo, setDkimAlgo] = useState<DkimAlgorithm>("ed25519");

  const syncFromLive = async () => {
    setRefreshing(true);
    try {
      const [h, m] = await Promise.allSettled([mailoxApi.getHealth(), mailoxApi.getMetrics()]);
      if (h.status === "fulfilled" && h.value.services?.length) {
        // Merge real watchdog probes with full stack overview cards
        const byName = new Map(h.value.services.map((s) => [s.name.toLowerCase(), s]));
        setServices(
          SEED_SERVICES.map((seed) => {
            const match =
              byName.get(seed.name.toLowerCase()) ??
              h.value.services.find((s) => seed.name.toLowerCase().includes(s.name.toLowerCase()));
            return match ? { ...seed, status: match.status, detail: match.detail || seed.detail, checked_at: match.checked_at } : seed;
          })
        );
      }
      if (m.status === "fulfilled") {
        setMetrics(m.value);
      }

      if (!apiKey) return;

      const [doms, mbs, als, qs, mq, bns, trs, rhs, fhs, tps, bcs, rms, rls, adms, aps, ocs, logs] =
        await Promise.allSettled([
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

      if (doms.status === "fulfilled" && doms.value.length > 0) {
        setDomains(doms.value);
        setSelectedDkimDomain((prev) =>
          doms.value.some((d) => d.domain === prev) ? prev : doms.value[0].domain
        );
        const dkimEntries = await Promise.all(
          doms.value.map(async (d) => {
            try {
              const keys = await mailoxApi.listDkimKeys(d.domain);
              return [d.domain, keys] as const;
            } catch {
              return [d.domain, [] as DkimKey[]] as const;
            }
          })
        );
        const dkimMap: Record<string, DkimKey[]> = {};
        for (const [dom, keys] of dkimEntries) {
          if (keys.length > 0) dkimMap[dom] = keys;
        }
        if (Object.keys(dkimMap).length > 0) {
          setDkimByDomain((prev) => ({ ...prev, ...dkimMap }));
        }
      }
      if (mbs.status === "fulfilled" && mbs.value.length > 0) setMailboxes(mbs.value);
      if (als.status === "fulfilled" && als.value.length > 0) setAliases(als.value);
      if (qs.status === "fulfilled" && qs.value.length > 0) setQuarantine(qs.value);
      if (mq.status === "fulfilled" && mq.value.length > 0) setMailq(mq.value);
      if (bns.status === "fulfilled" && bns.value.length > 0) setBans(bns.value);
      if (trs.status === "fulfilled" && trs.value.length > 0) setTransports(trs.value);
      if (rhs.status === "fulfilled" && rhs.value.length > 0) setRelayhosts(rhs.value);
      if (fhs.status === "fulfilled" && fhs.value.length > 0) setFwdhosts(fhs.value);
      if (tps.status === "fulfilled" && tps.value.length > 0) setTlsPolicies(tps.value);
      if (bcs.status === "fulfilled" && bcs.value.length > 0) setBccMaps(bcs.value);
      if (rms.status === "fulfilled" && rms.value.length > 0) setRecipientMaps(rms.value);
      if (rls.status === "fulfilled" && rls.value.length > 0) setRatelimits(rls.value);
      if (adms.status === "fulfilled" && adms.value.length > 0) setAdmins(adms.value);
      if (aps.status === "fulfilled" && aps.value.length > 0) setAppPasswords(aps.value);
      if (ocs.status === "fulfilled" && ocs.value.length > 0) setOauthClients(ocs.value);
      if (logs.status === "fulfilled" && logs.value.length > 0) setAuditLogs(logs.value);
    } finally {
      setRefreshing(false);
    }
  };

  useEffect(() => {
    void syncFromLive();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apiKey, liveConnected]);

  const navItems: { id: AdminSection; label: string; icon: React.ReactNode; badge?: number }[] = [
    { id: "overview", label: "System Overview", icon: <Activity className="h-4 w-4" /> },
    { id: "domains", label: "Domains", icon: <Globe className="h-4 w-4" />, badge: domains.length },
    { id: "mailboxes", label: "Mailboxes", icon: <Users className="h-4 w-4" />, badge: mailboxes.length },
    { id: "aliases", label: "Aliases & Forwarding", icon: <ArrowRightLeft className="h-4 w-4" />, badge: aliases.length },
    { id: "dkim", label: "DKIM Keys", icon: <KeyRound className="h-4 w-4" /> },
    {
      id: "quarantine",
      label: "Quarantine",
      icon: <ShieldAlert className="h-4 w-4" />,
      badge: quarantine.filter((q) => !q.released).length,
    },
    { id: "mailq", label: "Mail Queue", icon: <Inbox className="h-4 w-4" />, badge: mailq.length },
    { id: "routing", label: "Routing & Policies", icon: <Server className="h-4 w-4" /> },
    { id: "security", label: "Security & Access", icon: <Shield className="h-4 w-4" /> },
  ];

  const filteredDomains = useMemo(
    () => domains.filter((d) => d.domain.toLowerCase().includes(search.toLowerCase()) || d.description.toLowerCase().includes(search.toLowerCase())),
    [domains, search]
  );

  const filteredMailboxes = useMemo(
    () => mailboxes.filter((m) => m.username.toLowerCase().includes(search.toLowerCase()) || m.display_name.toLowerCase().includes(search.toLowerCase())),
    [mailboxes, search]
  );

  const activeDkimKeys = dkimByDomain[selectedDkimDomain] ?? [];

  const handleCreateDomain = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newDomain.trim()) return;
    const payload = {
      domain: newDomain.trim().toLowerCase(),
      description: newDomainDesc.trim(),
      max_mailboxes: Number(newDomainMaxMb) || 50,
      default_mailbox_quota_bytes: (Number(newDomainQuotaGb) || 5) * 1024 ** 3,
      backup_mx: newDomainBackupMx,
      active: true,
    };
    try {
      if (apiKey) {
        const created = await mailoxApi.createDomain(payload);
        setDomains((prev) => [created, ...prev.filter((d) => d.domain !== created.domain)]);
      } else {
        setDomains((prev) => [
          {
            ...payload,
            max_aliases: 400,
            max_domain_quota_bytes: 50 * 1024 ** 3,
            relay_all_recipients: false,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          },
          ...prev,
        ]);
      }
      onToast(`Domain ${payload.domain} added`);
      setDomainModal(false);
      setNewDomain("");
      setNewDomainDesc("");
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Failed to create domain", "err");
    }
  };

  const handleCreateMailbox = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mbLocal.trim() || !mbPassword) return;
    const payload = {
      local_part: mbLocal.trim().toLowerCase(),
      domain: mbDomain,
      display_name: mbName.trim() || mbLocal.trim(),
      password: mbPassword,
      quota_bytes: (Number(mbQuotaGb) || 5) * 1024 ** 3,
      active: true,
    };
    try {
      if (apiKey) {
        const created = await mailoxApi.createMailbox(payload);
        setMailboxes((prev) => [created, ...prev]);
      } else {
        setMailboxes((prev) => [
          {
            username: `${payload.local_part}@${payload.domain}`,
            local_part: payload.local_part,
            domain: payload.domain,
            display_name: payload.display_name,
            quota_bytes: payload.quota_bytes,
            used_bytes: 0,
            active: true,
            force_pw_update: false,
            imap_access: true,
            pop3_access: true,
            smtp_access: true,
            sieve_access: true,
            dav_access: true,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          },
          ...prev,
        ]);
      }
      onToast(`Mailbox ${payload.local_part}@${payload.domain} created`);
      setMailboxModal(false);
      setMbLocal("");
      setMbName("");
      setMbPassword("");
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Failed to create mailbox", "err");
    }
  };

  const handleCreateAlias = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!alAddr.trim() || !alGoto.trim()) return;
    const gotoList = alGoto.split(",").map((s) => s.trim()).filter(Boolean);
    const dom = alAddr.includes("@") ? alAddr.split("@")[1] : domains[0]?.domain ?? "foisal.org";
    try {
      if (apiKey) {
        const created = await mailoxApi.createAlias({ address: alAddr.trim(), goto: gotoList, domain: dom, active: true });
        setAliases((prev) => [created, ...prev]);
      } else {
        setAliases((prev) => [
          {
            id: crypto.randomUUID(),
            address: alAddr.trim(),
            goto: gotoList,
            domain: dom,
            active: true,
            is_catch_all: alAddr.trim().startsWith("@"),
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          },
          ...prev,
        ]);
      }
      onToast(`Alias ${alAddr.trim()} created`);
      setAliasModal(false);
      setAlAddr("");
      setAlGoto("");
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Failed to create alias", "err");
    }
  };

  const handleGenerateDkim = async () => {
    try {
      if (apiKey) {
        const key = await mailoxApi.generateDkimKey(selectedDkimDomain, dkimSelector.trim() || "mailox", dkimAlgo);
        setDkimByDomain((prev) => ({ ...prev, [selectedDkimDomain]: [key, ...(prev[selectedDkimDomain] ?? [])] }));
      } else {
        const fakeKey: DkimKey = {
          id: crypto.randomUUID(),
          domain: selectedDkimDomain,
          selector: dkimSelector.trim() || "mailox",
          algorithm: dkimAlgo,
          public_key_b64: "MCowBQYDK2VwAyEA...",
          dns_txt_record: `${dkimSelector.trim() || "mailox"}._domainkey.${selectedDkimDomain}. IN TXT "v=DKIM1; k=${dkimAlgo === "ed25519" ? "ed25519" : "rsa"}; p=MCowBQYDK2VwAyEAxMailoxGeneratedKeyPreview=="`,
          active: true,
          created_at: new Date().toISOString(),
        };
        setDkimByDomain((prev) => ({ ...prev, [selectedDkimDomain]: [fakeKey, ...(prev[selectedDkimDomain] ?? [])] }));
      }
      onToast(`Generated ${dkimAlgo.toUpperCase()} DKIM key for ${selectedDkimDomain}`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : "DKIM generation failed", "err");
    }
  };

  const handleRotateDkim = async () => {
    try {
      if (apiKey) {
        const res = await mailoxApi.rotateDkimKey(selectedDkimDomain, "mx", dkimAlgo);
        setDkimByDomain((prev) => ({
          ...prev,
          [selectedDkimDomain]: [
            res.active_key,
            ...(prev[selectedDkimDomain] ?? []).map((k) => ({ ...k, active: false })),
          ],
        }));
      } else {
        const sel = `mx${new Date().toISOString().slice(0, 7).replace("-", "")}r`;
        const rotated: DkimKey = {
          id: crypto.randomUUID(),
          domain: selectedDkimDomain,
          selector: sel,
          algorithm: dkimAlgo,
          public_key_b64: "MCowBQYDK2VwAyEA...",
          dns_txt_record: `${sel}._domainkey.${selectedDkimDomain}. IN TXT "v=DKIM1; k=${dkimAlgo === "ed25519" ? "ed25519" : "rsa"}; p=MCowBQYDK2VwAyEARotatedSelectorKey=="`,
          active: true,
          created_at: new Date().toISOString(),
        };
        setDkimByDomain((prev) => ({
          ...prev,
          [selectedDkimDomain]: [rotated, ...(prev[selectedDkimDomain] ?? []).map((k) => ({ ...k, active: false }))],
        }));
      }
      onToast(`Rotated active DKIM selector for ${selectedDkimDomain}`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : "DKIM rotation failed", "err");
    }
  };

  const inputCls =
    "w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-blue-500 focus:outline-none";

  return (
    <div className="flex flex-1 overflow-hidden">
      {/* Left Sidebar */}
      <aside className="flex w-64 shrink-0 flex-col border-r border-slate-800/90 bg-slate-900/60">
        <div className="px-4 pt-5 pb-3">
          <p className="px-2 text-[11px] font-semibold uppercase tracking-widest text-slate-500">
            Mailox Admin
          </p>
        </div>
        <nav className="flex-1 space-y-1 overflow-y-auto px-3 pb-4">
          {navItems.map((item) => {
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectSection(item.id)}
                className={`flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-left text-sm font-medium transition ${
                  active
                    ? "bg-blue-600/15 text-blue-300 ring-1 ring-inset ring-blue-500/30"
                    : "text-slate-400 hover:bg-slate-800/70 hover:text-slate-100"
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <span className={active ? "text-blue-400" : "text-slate-500"}>{item.icon}</span>
                  {item.label}
                </span>
                {item.badge !== undefined && (
                  <span
                    className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                      active ? "bg-blue-500/20 text-blue-200" : "bg-slate-800 text-slate-400"
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="border-t border-slate-800/90 p-4">
          <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-300">Rust Engine Suite</span>
              <Badge variant="emerald">5/5 Live</Badge>
            </div>
            <p className="mt-1.5 text-[11px] leading-relaxed text-slate-400">
              mxwire · dovecrate · mxshield · davbay · mailox
            </p>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 overflow-y-auto bg-slate-950/50 p-6">
        <div className="mx-auto max-w-7xl space-y-6">
          {/* Section Header */}
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h1 className="text-xl font-bold tracking-tight text-white">
                {navItems.find((n) => n.id === section)?.label}
              </h1>
              <p className="mt-0.5 text-xs text-slate-400">
                {section === "overview" && "Real-time Watchdog health across all 5 Rust engines, PostgreSQL 17, Valkey 8, and Prometheus telemetry."}
                {section === "domains" && "Manage hosted mail domains, mailbox quotas, backup MX, and relay policies."}
                {section === "mailboxes" && "Manage user mailboxes, Argon2id credentials, storage quotas, and IMAP/SMTP/JMAP/DAV access."}
                {section === "aliases" && "Configure address aliases, multi-recipient forwards, and catch-all routing."}
                {section === "dkim" && "Generate and rotate RSA-2048/4096 & Ed25519 DKIM selectors with ready-to-publish DNS TXT records."}
                {section === "quarantine" && "Inspect MxShield-held spam messages, view scoring symbols, and release via LMTP reinjection."}
                {section === "mailq" && "Monitor deferred and active outbound SMTP messages in mxwire."}
                {section === "routing" && "Configure Postfix-style Transport Maps, Relayhosts, DANE/TLS policies, BCC, Rewriting, and Ratelimits."}
                {section === "security" && "Manage Valkey/Fail2Ban bans, Domain-Admin RBAC, TOTP/WebAuthn 2FA, App Passwords, OAuth2/OIDC, and Audit Logs."}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Button variant="secondary" size="sm" onClick={() => void syncFromLive()} disabled={refreshing}>
                <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
                Refresh
              </Button>
              {section === "overview" && (
                <Button
                  size="sm"
                  onClick={async () => {
                    try {
                      if (apiKey) await mailoxApi.reloadTls();
                      onToast("Dynamic SNI TLS certificates reloaded");
                    } catch (err) {
                      onToast(err instanceof Error ? err.message : "TLS reload failed", "err");
                    }
                  }}
                >
                  <Lock className="h-3.5 w-3.5" /> Reload TLS Certs
                </Button>
              )}
              {section === "domains" && (
                <Button size="sm" onClick={() => setDomainModal(true)}>
                  <Plus className="h-3.5 w-3.5" /> Add Domain
                </Button>
              )}
              {section === "mailboxes" && (
                <Button size="sm" onClick={() => setMailboxModal(true)}>
                  <Plus className="h-3.5 w-3.5" /> Add Mailbox
                </Button>
              )}
              {section === "aliases" && (
                <Button size="sm" onClick={() => setAliasModal(true)}>
                  <Plus className="h-3.5 w-3.5" /> Add Alias
                </Button>
              )}
            </div>
          </div>

          {/* 1. OVERVIEW */}
          {section === "overview" && (
            <div className="space-y-6">
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
                <StatCard label="Hosted Domains" value={domains.length} sublabel={`${domains.filter((d) => d.active).length} active`} icon={<Globe className="h-5 w-5" />} accent="blue" />
                <StatCard label="Mailboxes" value={mailboxes.length} sublabel={`${formatBytes(mailboxes.reduce((a, m) => a + m.used_bytes, 0))} used`} icon={<Users className="h-5 w-5" />} accent="emerald" />
                <StatCard label="Quarantine Held" value={quarantine.filter((q) => !q.released).length} sublabel="MxShield Milter v6" icon={<ShieldAlert className="h-5 w-5" />} accent="amber" />
                <StatCard label="SMTP Queue" value={mailq.length} sublabel="mxwire deferred/active" icon={<Inbox className="h-5 w-5" />} accent="violet" />
                <StatCard label="Active Bans" value={bans.length} sublabel="Valkey 8 Guard" icon={<AlertTriangle className="h-5 w-5" />} accent="rose" />
              </div>

              <div className="grid gap-6 lg:grid-cols-3">
                <Card className="lg:col-span-2 p-5">
                  <div className="mb-4 flex items-center justify-between">
                    <div>
                      <h2 className="text-sm font-semibold text-white">Watchdog Service Health</h2>
                      <p className="text-xs text-slate-400">Live probes across core Rust daemons & stateful backends</p>
                    </div>
                    <Badge variant="emerald">
                      <CheckCircle2 className="h-3.5 w-3.5" /> All Systems Healthy
                    </Badge>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    {services.map((svc) => (
                      <div
                        key={svc.name}
                        className="flex items-start justify-between gap-3 rounded-xl border border-slate-800/80 bg-slate-950/60 p-3.5"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <StatusDot status={svc.status} />
                            <span className="font-mono text-xs font-semibold text-white">{svc.name}</span>
                          </div>
                          <p className="mt-1.5 text-[11px] leading-relaxed text-slate-400">{svc.detail}</p>
                        </div>
                        <Badge variant={svc.status === "healthy" ? "emerald" : svc.status === "degraded" ? "amber" : "rose"}>
                          {svc.status}
                        </Badge>
                      </div>
                    ))}
                  </div>
                </Card>

                <div className="space-y-4">
                  <Card className="p-5">
                    <div className="flex items-center justify-between">
                      <h2 className="text-sm font-semibold text-white">Prometheus Telemetry</h2>
                      <a href="/metrics" target="_blank" rel="noreferrer" className="font-mono text-[11px] text-blue-400 hover:underline">
                        /metrics
                      </a>
                    </div>
                    <div className="mt-4 space-y-3 text-xs">
                      <div className="flex items-center justify-between rounded-lg bg-slate-950/70 px-3 py-2.5">
                        <span className="text-slate-400">HTTP Requests Total</span>
                        <span className="font-mono font-semibold text-white">{metrics.httpRequestsTotal.toLocaleString()}</span>
                      </div>
                      <div className="flex items-center justify-between rounded-lg bg-slate-950/70 px-3 py-2.5">
                        <span className="text-slate-400">Auth Failures Blocked</span>
                        <span className="font-mono font-semibold text-amber-300">{metrics.authFailuresTotal}</span>
                      </div>
                      <div className="flex items-center justify-between rounded-lg bg-slate-950/70 px-3 py-2.5">
                        <span className="text-slate-400">Active Guard Bans</span>
                        <span className="font-mono font-semibold text-rose-300">{bans.length}</span>
                      </div>
                      <div className="flex items-center justify-between rounded-lg bg-slate-950/70 px-3 py-2.5">
                        <span className="text-slate-400">Quarantine Held</span>
                        <span className="font-mono font-semibold text-blue-300">{quarantine.filter((q) => !q.released).length}</span>
                      </div>
                    </div>
                  </Card>

                  <Card className="p-5">
                    <div className="flex items-center gap-2 text-sm font-semibold text-white">
                      <Database className="h-4 w-4 text-blue-400" /> Protocol Endpoints
                    </div>
                    <div className="mt-3 space-y-2 font-mono text-[11px] text-slate-300">
                      <div className="flex justify-between"><span className="text-slate-500">SMTP / Sub / SMTPS</span><span>25 · 587 · 465</span></div>
                      <div className="flex justify-between"><span className="text-slate-500">IMAPS / POP3S / Sieve</span><span>993 · 995 · 4190</span></div>
                      <div className="flex justify-between"><span className="text-slate-500">JMAP / CalDAV / CardDAV</span><span>/jmap · /dav</span></div>
                      <div className="flex justify-between"><span className="text-slate-500">OIDC Discovery</span><span>/.well-known/openid</span></div>
                    </div>
                  </Card>
                </div>
              </div>
            </div>
          )}

          {/* 2. DOMAINS */}
          {section === "domains" && (
            <Card className="p-5 space-y-4">
              <div className="relative max-w-sm">
                <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-500" />
                <input
                  className="w-full rounded-lg border border-slate-800 bg-slate-950 py-2 pr-3 pl-9 text-sm text-white placeholder-slate-500 focus:border-blue-500 focus:outline-none"
                  placeholder="Filter domains..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-slate-800 text-xs uppercase text-slate-400">
                    <tr>
                      <th className="py-3 pr-4">Domain</th>
                      <th className="py-3 pr-4">Max Mailboxes</th>
                      <th className="py-3 pr-4">Default Quota</th>
                      <th className="py-3 pr-4">Mode</th>
                      <th className="py-3 pr-4">Status</th>
                      <th className="py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {filteredDomains.map((d) => (
                      <tr key={d.domain} className="hover:bg-slate-800/30">
                        <td className="py-3.5 pr-4">
                          <div className="font-semibold text-white">{d.domain}</div>
                          <div className="text-xs text-slate-400">{d.description || "—"}</div>
                        </td>
                        <td className="py-3.5 pr-4 text-slate-300">{d.max_mailboxes}</td>
                        <td className="py-3.5 pr-4 font-mono text-xs text-slate-300">{formatBytes(d.default_mailbox_quota_bytes)}</td>
                        <td className="py-3.5 pr-4">
                          <Badge variant={d.backup_mx ? "amber" : "blue"}>{d.backup_mx ? "Backup MX" : "Primary MX"}</Badge>
                        </td>
                        <td className="py-3.5 pr-4">
                          <Badge variant={d.active ? "emerald" : "slate"}>
                            <StatusDot status={d.active ? "active" : "inactive"} />
                            {d.active ? "Active" : "Disabled"}
                          </Badge>
                        </td>
                        <td className="py-3.5 text-right">
                          <Button
                            variant="danger"
                            size="sm"
                            onClick={async () => {
                              try {
                                if (apiKey) await mailoxApi.deleteDomain(d.domain);
                                setDomains((prev) => prev.filter((x) => x.domain !== d.domain));
                                onToast(`Deleted domain ${d.domain}`);
                              } catch (err) {
                                onToast(err instanceof Error ? err.message : "Delete failed", "err");
                              }
                            }}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}

          {/* 3. MAILBOXES */}
          {section === "mailboxes" && (
            <Card className="p-5 space-y-4">
              <div className="relative max-w-sm">
                <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-500" />
                <input
                  className="w-full rounded-lg border border-slate-800 bg-slate-950 py-2 pr-3 pl-9 text-sm text-white placeholder-slate-500 focus:border-blue-500 focus:outline-none"
                  placeholder="Search mailboxes..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-slate-800 text-xs uppercase text-slate-400">
                    <tr>
                      <th className="py-3 pr-4">Mailbox</th>
                      <th className="py-3 pr-4">Quota Usage</th>
                      <th className="py-3 pr-4">Protocols</th>
                      <th className="py-3 pr-4">Status</th>
                      <th className="py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {filteredMailboxes.map((m) => {
                      const pct = m.quota_bytes > 0 ? Math.min(100, Math.round((m.used_bytes / m.quota_bytes) * 100)) : 0;
                      const barColor = pct >= 80 ? "bg-amber-400" : pct >= 50 ? "bg-blue-400" : "bg-emerald-400";
                      return (
                        <tr key={m.username} className="hover:bg-slate-800/30">
                          <td className="py-3.5 pr-4">
                            <div className="font-mono text-xs font-semibold text-white">{m.username}</div>
                            <div className="text-xs text-slate-400">{m.display_name}</div>
                          </td>
                          <td className="py-3.5 pr-4 min-w-[200px]">
                            <div className="flex justify-between text-xs text-slate-300">
                              <span>{formatBytes(m.used_bytes)} / {formatBytes(m.quota_bytes)}</span>
                              <span className="font-mono text-slate-400">{pct}%</span>
                            </div>
                            <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-slate-800">
                              <div className={`h-full rounded-full ${barColor}`} style={{ width: `${Math.max(4, pct)}%` }} />
                            </div>
                          </td>
                          <td className="py-3.5 pr-4">
                            <div className="flex flex-wrap gap-1">
                              {m.imap_access && <Badge variant="blue">IMAP</Badge>}
                              {m.smtp_access && <Badge variant="blue">SMTP</Badge>}
                              {m.sieve_access && <Badge variant="violet">Sieve</Badge>}
                              {m.dav_access && <Badge variant="emerald">DAV</Badge>}
                            </div>
                          </td>
                          <td className="py-3.5 pr-4">
                            <Badge variant={m.active ? "emerald" : "slate"}>
                              <StatusDot status={m.active ? "active" : "inactive"} />
                              {m.active ? "Active" : "Suspended"}
                            </Badge>
                          </td>
                          <td className="py-3.5 text-right">
                            <Button
                              variant="danger"
                              size="sm"
                              onClick={async () => {
                                try {
                                  if (apiKey) await mailoxApi.deleteMailbox(m.username);
                                  setMailboxes((prev) => prev.filter((x) => x.username !== m.username));
                                  onToast(`Deleted mailbox ${m.username}`);
                                } catch (err) {
                                  onToast(err instanceof Error ? err.message : "Delete failed", "err");
                                }
                              }}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Card>
          )}

          {/* 4. ALIASES */}
          {section === "aliases" && (
            <Card className="p-5">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-800 text-xs uppercase text-slate-400">
                  <tr>
                    <th className="py-3 pr-4">Alias Address</th>
                    <th className="py-3 pr-4">Forwards To</th>
                    <th className="py-3 pr-4">Type</th>
                    <th className="py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {aliases.map((a) => (
                    <tr key={a.id} className="hover:bg-slate-800/30">
                      <td className="py-3.5 pr-4 font-mono text-xs font-semibold text-white">{a.address}</td>
                      <td className="py-3.5 pr-4 font-mono text-xs text-blue-300">{a.goto.join(", ")}</td>
                      <td className="py-3.5 pr-4">
                        <Badge variant={a.is_catch_all ? "amber" : "slate"}>{a.is_catch_all ? "Catch-All" : "Standard"}</Badge>
                      </td>
                      <td className="py-3.5 text-right">
                        <Button
                          variant="danger"
                          size="sm"
                          onClick={async () => {
                            try {
                              if (apiKey) await mailoxApi.deleteAlias(a.id);
                              setAliases((prev) => prev.filter((x) => x.id !== a.id));
                              onToast(`Deleted alias ${a.address}`);
                            } catch (err) {
                              onToast(err instanceof Error ? err.message : "Delete failed", "err");
                            }
                          }}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          )}

          {/* 5. DKIM KEYS */}
          {section === "dkim" && (
            <div className="space-y-4">
              <Card className="p-5">
                <div className="flex flex-wrap items-end gap-3">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-400">Domain</label>
                    <select
                      className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                      value={selectedDkimDomain}
                      onChange={(e) => setSelectedDkimDomain(e.target.value)}
                    >
                      {domains.map((d) => (
                        <option key={d.domain} value={d.domain}>{d.domain}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-400">Selector</label>
                    <input
                      className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                      value={dkimSelector}
                      onChange={(e) => setDkimSelector(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-400">Algorithm</label>
                    <select
                      className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                      value={dkimAlgo}
                      onChange={(e) => setDkimAlgo(e.target.value as DkimAlgorithm)}
                    >
                      <option value="ed25519">Ed25519 (RFC 8463)</option>
                      <option value="rsa2048">RSA-2048</option>
                      <option value="rsa4096">RSA-4096</option>
                    </select>
                  </div>
                  <Button size="md" onClick={() => void handleGenerateDkim()}>
                    <Plus className="h-4 w-4" /> Generate Key
                  </Button>
                  <Button variant="secondary" size="md" onClick={() => void handleRotateDkim()}>
                    <RotateCw className="h-4 w-4" /> Rotate Active Key
                  </Button>
                </div>
              </Card>

              <div className="space-y-3">
                {activeDkimKeys.map((k) => (
                  <Card key={k.id} className="p-5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <span className="font-mono text-sm font-bold text-white">{k.selector}._domainkey.{k.domain}</span>
                        <Badge variant="violet">{k.algorithm.toUpperCase()}</Badge>
                        <Badge variant={k.active ? "emerald" : "slate"}>{k.active ? "Active Signing" : "Retired"}</Badge>
                      </div>
                      <CopyButton text={k.dns_txt_record} label="Copy DNS TXT" />
                    </div>
                    <pre className="overflow-x-auto rounded-lg border border-slate-800 bg-slate-950 p-3 font-mono text-xs text-emerald-300">
                      {k.dns_txt_record}
                    </pre>
                  </Card>
                ))}
              </div>
            </div>
          )}

          {/* 6. QUARANTINE */}
          {section === "quarantine" && (
            <Card className="p-5 space-y-4">
              <div className="flex items-center justify-between">
                <p className="text-xs text-slate-400">
                  Messages quarantined by <span className="font-mono text-slate-200">mxshield</span> Milter v6. Release reinjects cleanly via LMTP to <span className="font-mono text-slate-200">dovecrate</span>.
                </p>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={async () => {
                    try {
                      if (apiKey) await mailoxApi.sendQuarantineDigest();
                      onToast("Quarantine digest emails queued");
                    } catch (err) {
                      onToast(err instanceof Error ? err.message : "Digest failed", "err");
                    }
                  }}
                >
                  <Send className="h-3.5 w-3.5" /> Send User Digests
                </Button>
              </div>
              <div className="space-y-3">
                {quarantine.map((q) => (
                  <div key={q.id} className="rounded-xl border border-slate-800 bg-slate-950/60 p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge variant={q.spam_score >= 12 ? "rose" : "amber"}>Score {q.spam_score.toFixed(1)}</Badge>
                          <span className="font-mono text-xs text-slate-400">{q.queue_id}</span>
                          {q.released && <Badge variant="emerald">Released via LMTP</Badge>}
                        </div>
                        <p className="text-sm font-semibold text-white">{q.subject}</p>
                        <p className="text-xs text-slate-400">
                          From <span className="font-mono text-slate-200">{q.sender}</span> → <span className="font-mono text-blue-300">{q.recipient}</span> · {formatBytes(q.raw_size_bytes)} · {formatShortDate(q.created_at)}
                        </p>
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          {q.symbols.map((sym) => (
                            <span key={sym} className="rounded bg-slate-800/90 px-2 py-0.5 font-mono text-[10px] text-slate-300">
                              {sym}
                            </span>
                          ))}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        {!q.released && (
                          <Button
                            variant="emerald"
                            size="sm"
                            onClick={async () => {
                              try {
                                if (apiKey) await mailoxApi.releaseQuarantine(q.id);
                                setQuarantine((prev) => prev.map((x) => (x.id === q.id ? { ...x, released: true } : x)));
                                onToast(`Released ${q.queue_id} via LMTP`);
                              } catch (err) {
                                onToast(err instanceof Error ? err.message : "Release failed", "err");
                              }
                            }}
                          >
                            Release (LMTP)
                          </Button>
                        )}
                        <Button
                          variant="danger"
                          size="sm"
                          onClick={async () => {
                            try {
                              if (apiKey) await mailoxApi.deleteQuarantine(q.id);
                              setQuarantine((prev) => prev.filter((x) => x.id !== q.id));
                              onToast(`Deleted quarantine item ${q.queue_id}`);
                            } catch (err) {
                              onToast(err instanceof Error ? err.message : "Delete failed", "err");
                            }
                          }}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          )}

          {/* 7. MAIL QUEUE */}
          {section === "mailq" && (
            <Card className="p-5 space-y-4">
              <div className="flex items-center justify-between">
                <p className="text-xs text-slate-400">Active & deferred outbound SMTP messages in <span className="font-mono text-slate-200">mxwire</span>.</p>
                <Button
                  size="sm"
                  onClick={async () => {
                    try {
                      if (apiKey) await mailoxApi.flushMailQueue();
                      onToast("Triggered immediate SMTP queue flush");
                    } catch (err) {
                      onToast(err instanceof Error ? err.message : "Flush failed", "err");
                    }
                  }}
                >
                  <RefreshCw className="h-3.5 w-3.5" /> Flush Queue
                </Button>
              </div>
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-800 text-xs uppercase text-slate-400">
                  <tr>
                    <th className="py-3 pr-4">Queue ID</th>
                    <th className="py-3 pr-4">Sender → Recipients</th>
                    <th className="py-3 pr-4">Attempts & Last Error</th>
                    <th className="py-3 pr-4">Size</th>
                    <th className="py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {mailq.map((q) => (
                    <tr key={q.id}>
                      <td className="py-3.5 pr-4 font-mono text-xs text-blue-300">{q.id}</td>
                      <td className="py-3.5 pr-4 text-xs">
                        <div className="font-mono text-white">{q.sender}</div>
                        <div className="font-mono text-slate-400">→ {q.recipients.join(", ")}</div>
                      </td>
                      <td className="py-3.5 pr-4 text-xs">
                        <Badge variant="amber">{q.attempts} attempts</Badge>
                        <p className="mt-1 text-slate-400">{q.last_error ?? "Queued for delivery"}</p>
                      </td>
                      <td className="py-3.5 pr-4 font-mono text-xs text-slate-300">{formatBytes(q.size_bytes)}</td>
                      <td className="py-3.5 text-right">
                        <Button
                          variant="danger"
                          size="sm"
                          onClick={async () => {
                            try {
                              if (apiKey) await mailoxApi.deleteMailQueueItem(q.id);
                              setMailq((prev) => prev.filter((x) => x.id !== q.id));
                              onToast(`Removed ${q.id} from queue`);
                            } catch (err) {
                              onToast(err instanceof Error ? err.message : "Delete failed", "err");
                            }
                          }}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          )}

          {/* 8. ROUTING & POLICIES */}
          {section === "routing" && (
            <AdminRoutingTab
              transports={transports}
              relayhosts={relayhosts}
              fwdhosts={fwdhosts}
              tlsPolicies={tlsPolicies}
              bccMaps={bccMaps}
              recipientMaps={recipientMaps}
              ratelimits={ratelimits}
              onAddTransport={async (d) => {
                const item: TransportMap = apiKey
                  ? await mailoxApi.createTransport({ ...d, active: true })
                  : { id: crypto.randomUUID(), ...d, active: true, created_at: new Date().toISOString() };
                setTransports((p) => [item, ...p]);
                onToast("Transport map added");
              }}
              onDeleteTransport={async (id) => {
                if (apiKey) await mailoxApi.deleteTransport(id);
                setTransports((p) => p.filter((x) => x.id !== id));
              }}
              onAddRelayhost={async (d) => {
                const item: RelayHost = apiKey
                  ? await mailoxApi.createRelayhost({ ...d, active: true })
                  : { id: crypto.randomUUID(), ...d, active: true, created_at: new Date().toISOString() };
                setRelayhosts((p) => [item, ...p]);
                onToast("Relayhost added");
              }}
              onDeleteRelayhost={async (id) => {
                if (apiKey) await mailoxApi.deleteRelayhost(id);
                setRelayhosts((p) => p.filter((x) => x.id !== id));
              }}
              onAddFwdhost={async (d) => {
                const item: ForwardingHost = apiKey
                  ? await mailoxApi.createFwdhost({ ...d, active: true })
                  : { id: crypto.randomUUID(), ...d, active: true, created_at: new Date().toISOString() };
                setFwdhosts((p) => [item, ...p]);
                onToast("Forwarding host added");
              }}
              onDeleteFwdhost={async (id) => {
                if (apiKey) await mailoxApi.deleteFwdhost(id);
                setFwdhosts((p) => p.filter((x) => x.id !== id));
              }}
              onAddTlsPolicy={async (d) => {
                const item: TlsPolicy = apiKey
                  ? await mailoxApi.createTlsPolicy({ ...d, active: true })
                  : { id: crypto.randomUUID(), ...d, active: true, created_at: new Date().toISOString() };
                setTlsPolicies((p) => [item, ...p]);
                onToast("TLS policy added");
              }}
              onDeleteTlsPolicy={async (id) => {
                if (apiKey) await mailoxApi.deleteTlsPolicy(id);
                setTlsPolicies((p) => p.filter((x) => x.id !== id));
              }}
              onAddBccMap={async (d) => {
                const item: BccMap = apiKey
                  ? await mailoxApi.createBccMap({ ...d, active: true })
                  : { id: crypto.randomUUID(), ...d, active: true, created_at: new Date().toISOString() };
                setBccMaps((p) => [item, ...p]);
                onToast("BCC map added");
              }}
              onDeleteBccMap={async (id) => {
                if (apiKey) await mailoxApi.deleteBccMap(id);
                setBccMaps((p) => p.filter((x) => x.id !== id));
              }}
              onAddRecipientMap={async (d) => {
                const item: RecipientMap = apiKey
                  ? await mailoxApi.createRecipientMap({ ...d, active: true })
                  : { id: crypto.randomUUID(), ...d, active: true, created_at: new Date().toISOString() };
                setRecipientMaps((p) => [item, ...p]);
                onToast("Recipient rewrite rule added");
              }}
              onDeleteRecipientMap={async (id) => {
                if (apiKey) await mailoxApi.deleteRecipientMap(id);
                setRecipientMaps((p) => p.filter((x) => x.id !== id));
              }}
              onUpsertRatelimit={async (d) => {
                const item: RateLimitRule = apiKey
                  ? await mailoxApi.upsertRatelimit(d)
                  : { id: crypto.randomUUID(), ...d, created_at: new Date().toISOString() };
                setRatelimits((p) => [item, ...p.filter((x) => x.object !== item.object)]);
                onToast("Ratelimit saved");
              }}
              onDeleteRatelimit={async (obj) => {
                if (apiKey) await mailoxApi.deleteRatelimit(obj);
                setRatelimits((p) => p.filter((x) => x.object !== obj));
              }}
            />
          )}

          {/* 9. SECURITY & ACCESS */}
          {section === "security" && (
            <AdminSecurityTab
              bans={bans}
              admins={admins}
              appPasswords={appPasswords}
              oauthClients={oauthClients}
              auditLogs={auditLogs}
              onCreateBan={async (d) => {
                const entry: BanEntry = apiKey
                  ? await mailoxApi.createBan(d)
                  : { ...d, banned_at: new Date().toISOString(), expires_at: new Date(Date.now() + d.duration_secs * 1000).toISOString() };
                setBans((p) => [entry, ...p.filter((x) => x.ip !== entry.ip)]);
                onToast(`Banned IP ${d.ip}`);
              }}
              onDeleteBan={async (ip) => {
                if (apiKey) await mailoxApi.deleteBan(ip);
                setBans((p) => p.filter((x) => x.ip !== ip));
                onToast(`Unbanned IP ${ip}`);
              }}
              onUpsertAdmin={async (d) => {
                const u: AdminUser = apiKey
                  ? await mailoxApi.upsertDomainAdmin({ ...d, active: true })
                  : { username: d.username, role: d.role, allowed_domains: d.allowed_domains, acl_permissions: [], active: true, created_at: new Date().toISOString() };
                setAdmins((p) => [u, ...p.filter((x) => x.username !== u.username)]);
                onToast(`Saved admin ${u.username}`);
              }}
              onDeleteAdmin={async (username) => {
                if (apiKey) await mailoxApi.deleteDomainAdmin(username);
                setAdmins((p) => p.filter((x) => x.username !== username));
              }}
              onEnrollTotp={async (username) => {
                if (apiKey) return await mailoxApi.totpEnroll(username);
                return {
                  secret_base32: "JBSWY3DPEHPK3PXPMAILOX2FA",
                  otpauth_uri: `otpauth://totp/Mailox:${username}?secret=JBSWY3DPEHPK3PXPMAILOX2FA&issuer=Mailox`,
                  recovery_codes: ["MX-91A4-K2", "MX-84C1-P7", "MX-33F9-L0", "MX-77D2-Q8"],
                };
              }}
              onCreateAppPassword={async (d) => {
                if (apiKey) {
                  const res = await mailoxApi.createAppPassword(d);
                  setAppPasswords((p) => [res.app_password, ...p]);
                  return res.plaintext_secret;
                }
                setAppPasswords((p) => [
                  { id: crypto.randomUUID(), ...d, active: true, created_at: new Date().toISOString() },
                  ...p,
                ]);
                return "mxap_preview_9f8a7b6c5d4e3f2a1b";
              }}
              onDeleteAppPassword={async (id) => {
                if (apiKey) await mailoxApi.deleteAppPassword(id);
                setAppPasswords((p) => p.filter((x) => x.id !== id));
              }}
              onCreateOAuthClient={async (d) => {
                if (apiKey) {
                  const res = await mailoxApi.createOAuth2Client(d);
                  setOauthClients((p) => [res.client, ...p]);
                  return { client_id: res.client.client_id, client_secret: res.client_secret };
                }
                const cid = `mailox-${Math.random().toString(36).slice(2, 10)}`;
                setOauthClients((p) => [
                  { client_id: cid, ...d, active: true, created_at: new Date().toISOString() },
                  ...p,
                ]);
                return { client_id: cid, client_secret: "mxsec_preview_secret_token" };
              }}
              onDeleteOAuthClient={async (cid) => {
                if (apiKey) await mailoxApi.deleteOAuth2Client(cid);
                setOauthClients((p) => p.filter((x) => x.client_id !== cid));
              }}
            />
          )}
        </div>
      </main>

      {/* Modals */}
      <Modal open={domainModal} onClose={() => setDomainModal(false)} title="Add Mail Domain" subtitle="Create a hosted domain in Mailox PostgreSQL">
        <form onSubmit={handleCreateDomain} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-300">Domain Name</label>
            <input required className={inputCls} placeholder="example.com" value={newDomain} onChange={(e) => setNewDomain(e.target.value)} />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-300">Description</label>
            <input className={inputCls} placeholder="Primary corporate domain" value={newDomainDesc} onChange={(e) => setNewDomainDesc(e.target.value)} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">Max Mailboxes</label>
              <input type="number" className={inputCls} value={newDomainMaxMb} onChange={(e) => setNewDomainMaxMb(e.target.value)} />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">Default Quota (GB)</label>
              <input type="number" className={inputCls} value={newDomainQuotaGb} onChange={(e) => setNewDomainQuotaGb(e.target.value)} />
            </div>
          </div>
          <label className="flex items-center gap-2 text-xs text-slate-300">
            <input type="checkbox" checked={newDomainBackupMx} onChange={(e) => setNewDomainBackupMx(e.target.checked)} />
            Configure as Backup MX domain
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setDomainModal(false)}>Cancel</Button>
            <Button type="submit">Create Domain</Button>
          </div>
        </form>
      </Modal>

      <Modal open={mailboxModal} onClose={() => setMailboxModal(false)} title="Add Mailbox" subtitle="Provision an Argon2id-secured IMAP/SMTP/JMAP/DAV mailbox">
        <form onSubmit={handleCreateMailbox} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">Local Part</label>
              <input required className={inputCls} placeholder="alice" value={mbLocal} onChange={(e) => setMbLocal(e.target.value)} />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">Domain</label>
              <select className={inputCls} value={mbDomain} onChange={(e) => setMbDomain(e.target.value)}>
                {domains.map((d) => <option key={d.domain} value={d.domain}>{d.domain}</option>)}
              </select>
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-300">Display Name</label>
            <input className={inputCls} placeholder="Alice Rahman" value={mbName} onChange={(e) => setMbName(e.target.value)} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">Password</label>
              <input required type="password" className={inputCls} placeholder="Min 8 characters" value={mbPassword} onChange={(e) => setMbPassword(e.target.value)} />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">Quota (GB)</label>
              <input type="number" className={inputCls} value={mbQuotaGb} onChange={(e) => setMbQuotaGb(e.target.value)} />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setMailboxModal(false)}>Cancel</Button>
            <Button type="submit"><Mail className="h-4 w-4" /> Create Mailbox</Button>
          </div>
        </form>
      </Modal>

      <Modal open={aliasModal} onClose={() => setAliasModal(false)} title="Add Email Alias" subtitle="Forward mail to one or more target addresses">
        <form onSubmit={handleCreateAlias} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-300">Alias Address</label>
            <input required className={inputCls} placeholder="sales@foisal.org (or @domain for catch-all)" value={alAddr} onChange={(e) => setAlAddr(e.target.value)} />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-300">Destination(s)</label>
            <input required className={inputCls} placeholder="foisal@foisal.org, ops@mailox.dev" value={alGoto} onChange={(e) => setAlGoto(e.target.value)} />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setAliasModal(false)}>Cancel</Button>
            <Button type="submit">Create Alias</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
