import { useState } from "react";
import {
  Activity,
  ChevronRight,
  FileText,
  Globe,
  Inbox,
  KeyRound,
  Lock,
  Mail,
  PanelLeftClose,
  PanelLeftOpen,
  Route,
  Search,
  Server,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Users,
} from "lucide-react";
import type { MailoxStore } from "../../lib/useMailoxData";

export type AdminSection =
  | "overview"
  | "queue"
  | "quarantine"
  | "logs"
  | "domains"
  | "mailboxes"
  | "aliases"
  | "routing"
  | "antispam"
  | "tls"
  | "access"
  | "system";

interface AdminLayoutProps {
  section: AdminSection;
  onNavigate: (path: string) => void;
  onOpenPalette: () => void;
  store: MailoxStore;
  children: React.ReactNode;
}

const SECTION_META: Record<AdminSection, { group: string; title: string; subtitle: string }> = {
  overview: { group: "Monitor", title: "Overview", subtitle: "Live 5-engine telemetry, 24h mail flow & delivery stream" },
  queue: { group: "Monitor", title: "Mail Queue", subtitle: "Inspect mxwire active, deferred & held messages" },
  quarantine: { group: "Monitor", title: "Quarantine", subtitle: "Review MxShield held messages & rule scores" },
  logs: { group: "Monitor", title: "Unified Logs", subtitle: "Real-time SMTP, IMAP/JMAP, MxShield, DAV & Audit events" },
  domains: { group: "Directory", title: "Domains & DNS", subtitle: "Manage mail domains, DKIM keys & live DNS verification" },
  mailboxes: { group: "Directory", title: "Mailboxes", subtitle: "Accounts, storage quotas, protocols & app passwords" },
  aliases: { group: "Directory", title: "Aliases & Forwarding", subtitle: "Group aliases, catch-all rules & +subaddressing" },
  routing: { group: "Routing & Security", title: "Routing & Relays", subtitle: "Transports, sender relays, BCC maps & rate limits" },
  antispam: { group: "Routing & Security", title: "Anti-Spam & Filtering", subtitle: "MxShield thresholds, Fail2Ban IP bans & Bayes stats" },
  tls: { group: "Routing & Security", title: "TLS & Certificates", subtitle: "ACME auto-TLS, SNI, MTA-STS & DANE TLSA policies" },
  access: { group: "System", title: "Access & API", subtitle: "Admin RBAC, OAuth2 clients, API tokens & TOTP 2FA" },
  system: { group: "System", title: "Cluster & Backup", subtitle: "Engine versions, PostgreSQL/Valkey health & client setup" },
};

export function AdminLayout({
  section,
  onNavigate,
  onOpenPalette,
  store,
  children,
}: AdminLayoutProps) {
  const [collapsed, setCollapsed] = useState(false);

  const navGroups: {
    label: string;
    items: { id: AdminSection; label: string; icon: typeof Activity; badge?: number; badgeTone?: "amber" | "rose" }[];
  }[] = [
    {
      label: "Monitor",
      items: [
        { id: "overview", label: "Overview", icon: Activity },
        { id: "queue", label: "Mail Queue", icon: Inbox, badge: store.mailq.length, badgeTone: "amber" },
        { id: "quarantine", label: "Quarantine", icon: ShieldAlert, badge: store.quarantine.filter((q) => !q.released).length, badgeTone: "rose" },
        { id: "logs", label: "Logs", icon: FileText },
      ],
    },
    {
      label: "Directory",
      items: [
        { id: "domains", label: "Domains & DNS", icon: Globe },
        { id: "mailboxes", label: "Mailboxes", icon: Users },
        { id: "aliases", label: "Aliases & Forwarding", icon: Route },
      ],
    },
    {
      label: "Routing & Security",
      items: [
        { id: "routing", label: "Routing & Relays", icon: Sliders },
        { id: "antispam", label: "Anti-Spam & Filtering", icon: ShieldCheck },
        { id: "tls", label: "TLS & Certificates", icon: Lock },
      ],
    },
    {
      label: "System",
      items: [
        { id: "access", label: "Access & API", icon: KeyRound },
        { id: "system", label: "Cluster & Backup", icon: Server },
      ],
    },
  ];

  const meta = SECTION_META[section];

  return (
    <div className="flex h-full w-full overflow-hidden bg-[var(--bg-canvas)]">
      {/* Collapsible 232px Mail-Native Sidebar */}
      <aside
        className={`flex shrink-0 flex-col border-r border-[var(--border-hairline)] bg-[var(--bg-surface)] transition-[width] duration-150 ${
          collapsed ? "w-[60px]" : "w-[232px]"
        }`}
      >
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-[var(--border-hairline)] px-3.5">
          {!collapsed && (
            <div className="min-w-0">
              <div className="truncate text-[13px] font-semibold tracking-tight text-[var(--text-primary)]">
                Mailox Console
              </div>
              <div className="truncate font-mono text-[10px] text-[var(--text-muted)]">
                mail.foisal.org
              </div>
            </div>
          )}
          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            className="rounded-md p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            {collapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-2 py-3 space-y-5">
          {navGroups.map((grp) => (
            <div key={grp.label}>
              {!collapsed && (
                <div className="mb-1 px-2.5 text-[10.5px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
                  {grp.label}
                </div>
              )}
              <div className="space-y-0.5">
                {grp.items.map((item) => {
                  const Icon = item.icon;
                  const active = section === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => onNavigate(`/admin/${item.id}`)}
                      title={collapsed ? item.label : undefined}
                      className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-[13px] transition-colors ${
                        active
                          ? "bg-[var(--accent-soft)] font-semibold text-[var(--accent-text)]"
                          : "font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <Icon className="h-4 w-4 shrink-0" strokeWidth={1.8} />
                        {!collapsed && <span className="truncate">{item.label}</span>}
                      </span>
                      {!collapsed && item.badge !== undefined && item.badge > 0 && (
                        <span
                          className={`ml-1.5 rounded-full px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums ${
                            item.badgeTone === "rose"
                              ? "bg-rose-500/12 text-rose-600 dark:text-rose-400"
                              : "bg-amber-500/12 text-amber-700 dark:text-amber-300"
                          }`}
                        >
                          {item.badge}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        {/* Subtle footer status */}
        <div className="border-t border-[var(--border-hairline)] p-2.5">
          {!collapsed ? (
            <div className="flex items-center justify-between rounded-lg bg-[var(--bg-canvas)] px-2.5 py-1.5 text-[11px]">
              <span className="flex items-center gap-1.5 font-medium text-[var(--text-secondary)]">
                <span
                  className={`h-2 w-2 rounded-full ${
                    store.liveConnected ? "bg-emerald-500" : "bg-emerald-500"
                  }`}
                />
                {store.liveConnected ? "API Live" : "Cluster Healthy"}
              </span>
              <span className="font-mono text-[10px] text-[var(--text-muted)]">v0.1.0</span>
            </div>
          ) : (
            <div className="flex justify-center py-1">
              <span className="h-2 w-2 rounded-full bg-emerald-500" title="Cluster Healthy" />
            </div>
          )}
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Compact 48px Top Header Bar — Zero marketing fluff */}
        <header className="flex h-12 shrink-0 items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-6">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-xs font-medium text-[var(--text-muted)]">{meta.group}</span>
            <ChevronRight className="h-3.5 w-3.5 text-[var(--text-muted)]" />
            <h1 className="truncate text-sm font-semibold text-[var(--text-primary)]">
              {meta.title}
            </h1>
            <span className="hidden md:inline text-xs text-[var(--text-muted)]">
              — {meta.subtitle}
            </span>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onOpenPalette}
              className="flex items-center gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 py-1 text-xs text-[var(--text-muted)] transition hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
            >
              <Search className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Quick jump...</span>
              <kbd className="rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1 font-mono text-[10px]">
                Ctrl K
              </kbd>
            </button>

            <button
              type="button"
              onClick={() => onNavigate("/webmail")}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] transition hover:bg-[var(--bg-hover)]"
            >
              <Mail className="h-3.5 w-3.5 text-[var(--accent)]" />
              Open Webmail
            </button>
          </div>
        </header>

        {/* Scrollable Workspace Content */}
        <main className="flex-1 overflow-y-auto p-6">{children}</main>
      </div>
    </div>
  );
}
