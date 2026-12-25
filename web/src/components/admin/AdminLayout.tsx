import { useEffect, useState } from "react";
import {
  Activity,
  ChevronRight,
  FileText,
  Globe,
  Inbox,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  Mail,
  Menu,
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
  X,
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
  const [drawerOpen, setDrawerOpen] = useState(false);

  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDrawerOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drawerOpen]);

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
  const statusText = store.liveConnected
    ? "API connected"
    : store.loading
      ? "Connecting…"
      : "API not connected";
  const statusDot = (
    <span
      className={`h-2 w-2 shrink-0 rounded-full ${
        store.liveConnected
          ? "bg-emerald-500"
          : store.loading
            ? "animate-pulse bg-amber-500"
            : "bg-rose-500"
      }`}
    />
  );

  const renderNav = (iconsOnly: boolean, afterNavigate?: () => void) => (
    <>
      <nav aria-label="Admin sections" className="flex-1 space-y-5 overflow-y-auto px-2 py-3">
        {navGroups.map((grp) => (
          <div key={grp.label}>
            {!iconsOnly && (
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
                    onClick={() => {
                      onNavigate(`/admin/${item.id}`);
                      afterNavigate?.();
                    }}
                    title={iconsOnly ? item.label : undefined}
                    aria-label={item.label}
                    aria-current={active ? "page" : undefined}
                    className={`flex min-h-10 w-full items-center justify-between rounded-lg px-2.5 text-[13.5px] ${
                      iconsOnly ? "justify-center px-0" : ""
                    } ${
                      active
                        ? "bg-[var(--accent-soft)] font-semibold text-[var(--accent-text)]"
                        : "font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] active:bg-[var(--bg-hover)]"
                    }`}
                  >
                    <span className="relative flex min-w-0 items-center gap-2.5">
                      <Icon className="h-4 w-4 shrink-0" strokeWidth={1.85} />
                      {!iconsOnly && <span className="truncate">{item.label}</span>}
                      {iconsOnly && item.badge !== undefined && item.badge > 0 && (
                        <span
                          className={`absolute -top-1.5 -right-1.5 h-2 w-2 rounded-full ring-2 ring-[var(--bg-surface)] ${
                            item.badgeTone === "rose" ? "bg-rose-500" : "bg-amber-500"
                          }`}
                        />
                      )}
                    </span>
                    {!iconsOnly && item.badge !== undefined && item.badge > 0 && (
                      <span
                        className={`ml-1.5 shrink-0 rounded-full px-1.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums ${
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

      <div className="border-t border-[var(--border-hairline)] p-2.5">
        {!iconsOnly ? (
          <div className="space-y-1">
            {store.currentUser && (
              <div className="truncate px-2.5 text-xs font-medium text-[var(--text-primary)]">
                {store.currentUser.username}
              </div>
            )}
            <div className="flex items-center gap-2 rounded-lg bg-[var(--bg-canvas)] px-2.5 py-2 text-xs font-medium text-[var(--text-secondary)]">
              {statusDot}
              <span className="truncate">{statusText}</span>
            </div>
          </div>
        ) : (
          <div className="flex justify-center py-1" title={statusText}>
            {statusDot}
          </div>
        )}
      </div>
    </>
  );

  const sidebarHead = (iconsOnly: boolean, toggle: React.ReactNode) => (
    <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-[var(--border-hairline)] px-3.5">
      {!iconsOnly && (
        <div className="min-w-0">
          <div className="truncate text-[13.5px] font-semibold tracking-tight text-[var(--text-primary)]">
            Mailox Console
          </div>
          <div className="truncate font-mono text-[11px] text-[var(--text-muted)]">
            {window.location.hostname}
          </div>
        </div>
      )}
      {toggle}
    </div>
  );

  return (
    <div className="flex h-full w-full overflow-hidden bg-[var(--bg-canvas)]">
      {/* Desktop sidebar (collapsible); mobile uses the drawer below */}
      <aside
        className={`hidden shrink-0 flex-col border-r border-[var(--border-hairline)] bg-[var(--bg-surface)] transition-[width] duration-200 md:flex ${
          collapsed ? "w-[60px]" : "w-[220px]"
        }`}
      >
        {sidebarHead(
          collapsed,
          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            aria-expanded={!collapsed}
            className={`mx-icon-btn ${collapsed ? "mx-auto" : ""}`}
          >
            {collapsed ? (
              <PanelLeftOpen className="h-4 w-4" />
            ) : (
              <PanelLeftClose className="h-4 w-4" />
            )}
          </button>
        )}
        {renderNav(collapsed)}
      </aside>

      {/* Mobile drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 md:hidden" role="dialog" aria-modal="true" aria-label="Admin menu">
          <div className="mx-fade absolute inset-0 bg-black/40" onClick={() => setDrawerOpen(false)} />
          <aside className="mx-drawer absolute inset-y-0 left-0 flex w-[260px] max-w-[85vw] flex-col bg-[var(--bg-surface)] shadow-xl">
            {sidebarHead(
              false,
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                aria-label="Close menu"
                className="mx-icon-btn shrink-0"
              >
                <X className="h-4 w-4" />
              </button>
            )}
            {renderNav(false, () => setDrawerOpen(false))}
          </aside>
        </div>
      )}

      {/* Main content */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 sm:px-5 lg:px-6">
          <div className="flex min-w-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="Open admin menu"
              aria-expanded={drawerOpen}
              className="mx-icon-btn -ml-1 shrink-0 md:hidden"
            >
              <Menu className="h-5 w-5" />
            </button>
            <span className="hidden text-xs font-medium text-[var(--text-muted)] sm:inline">
              {meta.group}
            </span>
            <ChevronRight className="hidden h-3.5 w-3.5 shrink-0 text-[var(--text-muted)] sm:block" />
            <h1 className="truncate text-sm font-semibold text-[var(--text-primary)]">
              {meta.title}
            </h1>
            <span className="ml-1 flex shrink-0 items-center md:hidden" title={statusText}>
              {statusDot}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2.5">
            <button
              type="button"
              onClick={onOpenPalette}
              aria-label="Search (Ctrl+K)"
              className="flex min-h-10 items-center gap-2 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 text-xs font-medium text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--text-primary)]"
            >
              <Search className="h-4 w-4" />
              <span className="hidden lg:inline">Search…</span>
              <kbd className="hidden rounded border border-[var(--border-strong)] bg-[var(--bg-surface)] px-1 font-mono text-[10.5px] text-[var(--text-secondary)] lg:inline">
                Ctrl K
              </kbd>
            </button>

            <button
              type="button"
              onClick={() => onNavigate("/webmail")}
              aria-label="Open webmail"
              className="mx-btn mx-btn-outline px-2.5 sm:px-3.5"
            >
              <Mail className="h-4 w-4 text-[var(--accent)]" />
              <span className="hidden sm:inline">Webmail</span>
            </button>

            {onSignOut && (
              <button
                type="button"
                onClick={onSignOut}
                title={store.currentUser ? `Sign out (${store.currentUser.username})` : "Sign out"}
                aria-label="Sign out"
                className="mx-btn mx-btn-outline px-2.5 sm:px-3.5"
              >
                <LogOut className="h-4 w-4 text-[var(--text-secondary)]" />
                <span className="hidden sm:inline">Sign out</span>
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 overflow-x-hidden overflow-y-auto p-3 sm:p-5 lg:p-6">
          {store.loadError && (
            <div
              role="alert"
              className="mx-fade mx-auto mb-4 flex max-w-[1320px] flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-[13px] font-medium text-rose-700 dark:text-rose-300"
            >
              <span className="min-w-0 break-words">{store.loadError}</span>
              <button
                type="button"
                onClick={() => void store.refreshLive()}
                disabled={store.loading}
                className="flex min-h-10 shrink-0 items-center gap-1.5 rounded-lg border border-rose-500/40 px-3 text-xs font-semibold hover:bg-rose-500/10 disabled:opacity-60"
              >
                {store.loading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {store.loading ? "Retrying…" : "Retry"}
              </button>
            </div>
          )}
          {store.loading && !store.loadError && (
            <div
              role="status"
              className="mx-auto mb-4 flex max-w-[1320px] items-center gap-2 text-xs font-medium text-[var(--text-muted)]"
            >
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Loading…
            </div>
          )}
          <div key={section} className="mx-page">
            {children}
          </div>
        </main>
      </div>
    </div>
  );
}
