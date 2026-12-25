import { useState } from "react";
import {
  Activity,
  ChevronRight,
  FileText,
  Globe,
  Inbox,
  KeyRound,
  Lock,
  LogOut,
  Mail,
  Network,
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
  | "dns"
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
  onSignOut?: () => void;
  store: MailoxStore;
  children: React.ReactNode;
}

const SECTION_META: Record<AdminSection, { group: string; title: string }> = {
  overview: { group: "Monitor", title: "Overview" },
  queue: { group: "Monitor", title: "Queue" },
  quarantine: { group: "Monitor", title: "Quarantine" },
  logs: { group: "Monitor", title: "Logs" },
  domains: { group: "Directory", title: "Domains" },
  dns: { group: "Directory", title: "DNS Records" },
  mailboxes: { group: "Directory", title: "Mailboxes" },
  aliases: { group: "Directory", title: "Aliases" },
  routing: { group: "Security", title: "Routing" },
  antispam: { group: "Security", title: "Anti-Spam" },
  tls: { group: "Security", title: "TLS" },
  access: { group: "System", title: "Access" },
  system: { group: "System", title: "System" },
};

export function AdminLayout({
  section,
  onNavigate,
  onOpenPalette,
  onSignOut,
  store,
  children,
}: AdminLayoutProps) {
  const [collapsed, setCollapsed] = useState(false);

  const navGroups: {
    label: string;
    items: {
      id: AdminSection;
      label: string;
      icon: typeof Activity;
      badge?: number;
      badgeTone?: "amber" | "rose";
    }[];
  }[] = [
    {
      label: "Monitor",
      items: [
        { id: "overview", label: "Overview", icon: Activity },
        { id: "queue", label: "Queue", icon: Inbox, badge: store.mailq.length, badgeTone: "amber" },
        {
          id: "quarantine",
          label: "Quarantine",
          icon: ShieldAlert,
          badge: store.quarantine.filter((q) => !q.released).length,
          badgeTone: "rose",
        },
        { id: "logs", label: "Logs", icon: FileText },
      ],
    },
    {
      label: "Directory",
      items: [
        { id: "domains", label: "Domains", icon: Globe },
        { id: "dns", label: "DNS Records", icon: Network },
        { id: "mailboxes", label: "Mailboxes", icon: Users },
        { id: "aliases", label: "Aliases", icon: Route },
      ],
    },
    {
      label: "Security",
      items: [
        { id: "routing", label: "Routing", icon: Sliders },
        { id: "antispam", label: "Anti-Spam", icon: ShieldCheck },
        { id: "tls", label: "TLS", icon: Lock },
      ],
    },
    {
      label: "System",
      items: [
        { id: "access", label: "Access", icon: KeyRound },
        { id: "system", label: "System", icon: Server },
      ],
    },
  ];

  const meta = SECTION_META[section];

  return (
    <div className="flex h-full w-full overflow-hidden bg-[var(--bg-canvas)]">
      {/* Collapsible 220px Mail-Native Sidebar */}
      <aside
        className={`flex shrink-0 flex-col border-r border-[var(--border-hairline)] bg-[var(--bg-surface)] transition-[width] duration-150 ${
          collapsed ? "w-[60px]" : "w-[220px]"
        }`}
      >
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-[var(--border-hairline)] px-3.5">
          {!collapsed && (
            <div className="min-w-0">
              <div className="truncate text-[13.5px] font-semibold tracking-tight text-[var(--text-primary)]">
                Mailox Console
              </div>
              <div className="truncate font-mono text-[11px] text-[var(--text-muted)]">
                {window.location.hostname}
              </div>
            </div>
          )}
          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            className="rounded-md p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            {collapsed ? (
              <PanelLeftOpen className="h-4 w-4" />
            ) : (
              <PanelLeftClose className="h-4 w-4" />
            )}
          </button>
        </div>

        <nav className="flex-1 space-y-5 overflow-y-auto px-2 py-3">
          {navGroups.map((grp) => (
            <div key={grp.label}>
              {!collapsed && (
                <div className="mb-1 px-2.5 text-[11px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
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
                      className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-[13.5px] transition-colors ${
                        active
                          ? "bg-[var(--accent-soft)] font-semibold text-[var(--accent-text)]"
                          : "font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-2.5">
                        <Icon className="h-4 w-4 shrink-0" strokeWidth={1.85} />
                        {!collapsed && <span className="truncate">{item.label}</span>}
                      </span>
                      {!collapsed && item.badge !== undefined && item.badge > 0 && (
                        <span
                          className={`ml-1.5 rounded-full px-1.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums ${
                            item.badgeTone === "rose"
                              ? "bg-rose-500/15 text-rose-700 dark:text-rose-300"
                              : "bg-amber-500/15 text-amber-800 dark:text-amber-300"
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

        {/* Footer status */}
        <div className="border-t border-[var(--border-hairline)] p-2.5">
          {!collapsed ? (
            <div className="space-y-1">
              {store.currentUser && (
                <div className="truncate px-2.5 text-xs font-medium text-[var(--text-primary)]">
                  {store.currentUser.username}
                </div>
              )}
              <div className="flex items-center gap-2 rounded-lg bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)]">
                <span
                  className={`h-2 w-2 shrink-0 rounded-full ${
                    store.liveConnected
                      ? "bg-emerald-500"
                      : store.loading
                        ? "animate-pulse bg-amber-500"
                        : "bg-rose-500"
                  }`}
                />
                <span>
                  {store.liveConnected
                    ? "API connected"
                    : store.loading
                      ? "Connecting…"
                      : "API not connected"}
                </span>
              </div>
            </div>
          ) : (
            <div className="flex justify-center py-1">
              <span
                className={`h-2 w-2 rounded-full ${
                  store.liveConnected
                    ? "bg-emerald-500"
                    : store.loading
                      ? "animate-pulse bg-amber-500"
                      : "bg-rose-500"
                }`}
                title={
                  store.liveConnected
                    ? "API connected"
                    : store.loading
                      ? "Connecting…"
                      : "API not connected"
                }
              />
            </div>
          )}
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Clean 48px Top Bar */}
        <header className="flex h-12 shrink-0 items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-6">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="text-xs font-medium text-[var(--text-muted)]">{meta.group}</span>
            <ChevronRight className="h-3.5 w-3.5 text-[var(--text-muted)]" />
            <h1 className="truncate text-sm font-semibold text-[var(--text-primary)]">
              {meta.title}
            </h1>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onOpenPalette}
              className="flex items-center gap-2 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1 text-xs font-medium text-[var(--text-secondary)] transition hover:border-[var(--accent)] hover:text-[var(--text-primary)]"
            >
              <Search className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Search...</span>
              <kbd className="rounded border border-[var(--border-strong)] bg-[var(--bg-surface)] px-1 font-mono text-[10.5px] text-[var(--text-secondary)]">
                Ctrl K
              </kbd>
            </button>

            <button
              type="button"
              onClick={() => onNavigate("/webmail")}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1 text-xs font-semibold text-[var(--text-primary)] transition hover:bg-[var(--bg-hover)]"
            >
              <Mail className="h-3.5 w-3.5 text-[var(--accent)]" />
              Webmail
            </button>

            {onSignOut && (
              <button
                type="button"
                onClick={onSignOut}
                title={store.currentUser ? `Sign out (${store.currentUser.username})` : "Sign out"}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1 text-xs font-semibold text-[var(--text-primary)] transition hover:bg-[var(--bg-hover)]"
              >
                <LogOut className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                Sign out
              </button>
            )}
          </div>
        </header>

        {/* Scrollable Workspace Content */}
        <main className="flex-1 overflow-y-auto p-6">
          {store.loadError && (
            <div
              role="alert"
              className="mx-auto mb-4 flex max-w-[1320px] items-center justify-between gap-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-[13px] font-medium text-rose-700 dark:text-rose-300"
            >
              <span className="min-w-0">{store.loadError}</span>
              <button
                type="button"
                onClick={() => void store.refreshLive()}
                disabled={store.loading}
                className="shrink-0 rounded-lg border border-rose-500/40 px-2.5 py-1 text-xs font-semibold hover:bg-rose-500/10 disabled:opacity-60"
              >
                {store.loading ? "Retrying…" : "Retry"}
              </button>
            </div>
          )}
          {store.loading && !store.loadError && (
            <div className="mx-auto mb-4 max-w-[1320px] text-xs font-medium text-[var(--text-muted)]">
              Loading live data…
            </div>
          )}
          {children}
        </main>
      </div>
    </div>
  );
}
