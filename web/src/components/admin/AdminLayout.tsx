import { useEffect, useRef, useState } from "react";
import {
  Activity,
  ChevronRight,
  FileText,
  Globe,
  Inbox,
  Keyboard,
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
import { SectionSkeleton } from "../shared";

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
  onOpenShortcuts?: () => void;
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
  onOpenShortcuts,
  onSignOut,
  store,
  children,
}: AdminLayoutProps) {
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem("mailox_admin_sidebar") === "collapsed";
    } catch {
      return false;
    }
  });
  const [drawerOpen, setDrawerOpen] = useState(false);
  const drawerRef = useRef<HTMLElement>(null);
  const menuBtnRef = useRef<HTMLButtonElement>(null);
  const mainRef = useRef<HTMLElement>(null);

  useEffect(() => {
    try {
      localStorage.setItem("mailox_admin_sidebar", collapsed ? "collapsed" : "expanded");
    } catch {
      // ignore
    }
  }, [collapsed]);

  // New section starts at the top, like a fresh page (ZenPanel layout).
  useEffect(() => {
    mainRef.current?.scrollTo({ top: 0 });
  }, [section]);

  // Mobile drawer: focus the close button on open, trap Tab inside,
  // Escape closes, focus returns to the menu button.
  useEffect(() => {
    if (!drawerOpen) return;
    const panel = drawerRef.current;
    panel?.querySelector<HTMLElement>("button")?.focus();
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setDrawerOpen(false);
        menuBtnRef.current?.focus();
        return;
      }
      if (e.key !== "Tab" || !panel) return;
      const nodes = [
        ...panel.querySelectorAll<HTMLElement>(
          'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])'
        ),
      ].filter((n) => n.offsetParent !== null);
      if (nodes.length === 0) return;
      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      const active = document.activeElement;
      if (!active || !panel.contains(active)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      } else if (e.shiftKey && active === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      document.body.style.overflow = prevOverflow;
    };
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
  const isMac =
    typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
  const statusText = store.liveConnected
    ? "API connected"
    : store.loading
      ? "Connecting…"
      : "API not connected";
  const statusDot = (
    <span
      aria-hidden="true"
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
      <nav aria-label="Admin sections" className="mx-scroll min-h-0 flex-1 space-y-5 px-2 py-3">
        {navGroups.map((grp, grpIdx) => (
          <div key={grp.label}>
            {iconsOnly ? (
              <>
                <span className="sr-only">{grp.label}</span>
                {grpIdx > 0 && <div aria-hidden="true" className="mx-auto mb-1.5 h-px w-6 bg-[var(--border-hairline)]" />}
              </>
            ) : (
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
                    aria-label={item.badge ? `${item.label}, ${item.badge} ${item.id === "queue" ? "queued" : "held"}` : item.label}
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
                      <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                      {!iconsOnly && <span aria-hidden="true" className="truncate">{item.label}</span>}
                      {iconsOnly && item.badge !== undefined && item.badge > 0 && (
                        <span
                          aria-hidden="true"
                          className={`absolute -top-1.5 -right-1.5 h-2 w-2 rounded-full ring-2 ring-[var(--bg-surface)] ${
                            item.badgeTone === "rose" ? "bg-rose-500" : "bg-amber-500"
                          }`}
                        />
                      )}
                    </span>
                    {!iconsOnly && item.badge !== undefined && item.badge > 0 && (
                      <span
                        aria-hidden="true"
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
            <div role="status" className="flex items-center gap-2 rounded-lg bg-[var(--bg-canvas)] px-2.5 py-2 text-xs font-medium text-[var(--text-secondary)]">
              {statusDot}
              <span className="truncate">{statusText}</span>
            </div>
          </div>
        ) : (
          <div className="flex justify-center py-1" title={statusText}>
            {statusDot}
            <span className="sr-only" role="status">{statusText}</span>
          </div>
        )}
      </div>
    </>
  );

  const sidebarHead = (iconsOnly: boolean, toggle: React.ReactNode) => (
    <div className={`flex h-[52px] shrink-0 items-center gap-2 border-b border-[var(--border-hairline)] ${iconsOnly ? "justify-center px-2" : "justify-between px-4"}`}>
      {!iconsOnly && (
        <div className="min-w-0">
          <div className="truncate text-[13.5px] font-semibold tracking-tight text-[var(--text-primary)]">
            Mailox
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
        aria-label="Admin sidebar"
        className={`mx-no-print hidden shrink-0 flex-col border-r border-[var(--border-hairline)] bg-[var(--bg-surface)] transition-[width] duration-200 ease-out lg:flex ${
          collapsed ? "w-20" : "w-[260px]"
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
              <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
            ) : (
              <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        )}
        {renderNav(collapsed)}
      </aside>

      {/* Mobile drawer */}
      {drawerOpen && (
        <div className="mx-no-print fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="Admin menu">
          <div aria-hidden="true" className="mx-fade absolute inset-0 bg-gray-900/60 backdrop-blur-[2px]" onClick={() => setDrawerOpen(false)} />
          <aside ref={drawerRef} className="mx-drawer absolute inset-y-0 left-0 flex w-[260px] max-w-[85vw] flex-col bg-[var(--bg-surface)] pl-[env(safe-area-inset-left)] shadow-xl">
            {sidebarHead(
              false,
              <button
                type="button"
                onClick={() => {
                  setDrawerOpen(false);
                  menuBtnRef.current?.focus();
                }}
                aria-label="Close menu"
                className="mx-icon-btn shrink-0"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
            {renderNav(false, () => setDrawerOpen(false))}
          </aside>
        </div>
      )}

      {/* Main content */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <header className="mx-no-print flex h-[52px] shrink-0 items-center gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 sm:px-5 lg:px-6">
          <div className="flex min-w-0 items-center gap-1.5">
            <button
              ref={menuBtnRef}
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="Open admin menu"
              aria-expanded={drawerOpen}
              className="mx-icon-btn -ml-1 shrink-0 lg:hidden"
            >
              <Menu className="h-5 w-5" aria-hidden="true" />
            </button>
            <span className="hidden text-xs font-medium text-[var(--text-muted)] sm:inline">
              {meta.group}
            </span>
            <ChevronRight className="hidden h-3.5 w-3.5 shrink-0 text-[var(--text-muted)] sm:block" aria-hidden="true" />
            <h1 className="truncate text-sm font-semibold text-[var(--text-primary)]">
              {meta.title}
            </h1>
            <span className="ml-1 flex shrink-0 items-center lg:hidden" title={statusText}>
              {statusDot}
            </span>
          </div>

          <button
            type="button"
            onClick={onOpenPalette}
            aria-label="Search pages and actions"
            aria-keyshortcuts="Control+K Meta+K"
            className="ml-2 hidden h-10 min-w-0 flex-1 items-center gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] pr-2 pl-3 text-sm text-[var(--text-muted)] transition hover:border-[var(--border-strong)] hover:bg-[var(--bg-surface)] lg:flex lg:max-w-md"
          >
            <Search className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate text-left">Search pages and actions…</span>
            <kbd className="shrink-0 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[11px] font-medium text-[var(--text-muted)]">
              {isMac ? "⌘ K" : "Ctrl K"}
            </kbd>
          </button>

          <div className="ml-auto flex shrink-0 items-center gap-1.5 sm:gap-2.5">
            <button
              type="button"
              onClick={onOpenPalette}
              aria-label="Search pages and actions"
              aria-keyshortcuts="Control+K Meta+K"
              className="mx-icon-btn border border-[var(--border-hairline)] lg:hidden"
            >
              <Search className="h-4 w-4" aria-hidden="true" />
            </button>

            {onOpenShortcuts && (
              <button
                type="button"
                onClick={onOpenShortcuts}
                title="Keyboard shortcuts (?)"
                aria-label="Keyboard shortcuts"
                aria-keyshortcuts="?"
                className="mx-icon-btn hidden border border-[var(--border-hairline)] sm:inline-flex"
              >
                <Keyboard className="h-4 w-4" aria-hidden="true" />
              </button>
            )}

            <button
              type="button"
              onClick={() => onNavigate("/webmail")}
              aria-label="Open webmail"
              className="mx-btn mx-btn-outline px-2.5 sm:px-3.5"
            >
              <Mail className="h-4 w-4 text-[var(--accent)]" aria-hidden="true" />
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
                <LogOut className="h-4 w-4 text-[var(--text-secondary)]" aria-hidden="true" />
                <span className="hidden sm:inline">Sign out</span>
              </button>
            )}
          </div>
        </header>

        <main ref={mainRef} id="admin-main" tabIndex={-1} className="mx-scroll min-h-0 flex-1 overflow-x-hidden p-4 outline-none sm:p-5 lg:p-6">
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
                {store.loading && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                {store.loading ? "Retrying…" : "Retry"}
              </button>
            </div>
          )}
          {store.loading && !store.loadError && (
            <div className="mx-auto mb-4 max-w-[1320px]">
              <SectionSkeleton rows={2} label="Loading admin data" />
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
