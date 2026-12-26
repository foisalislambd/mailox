import { useEffect, useRef } from "react";
import {
  ChevronRight,
  Keyboard,
  Loader2,
  LogOut,
  Menu,
  Moon,
  PanelLeft,
  Search,
  Sun,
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
  /** Shell state owned by App: desktop sidebar visibility (design ".mini"). */
  sidebarCollapsed?: boolean;
  onToggleSidebar?: () => void;
  /** Opens the AppRail mobile drawer (full sidebar) from the header. */
  onOpenMobileNav?: () => void;
  dark?: boolean;
  onToggleDark?: () => void;
}

/** Breadcrumb titles use the supplied design's labels. */
const SECTION_TITLES: Record<AdminSection, string> = {
  overview: "Dashboard",
  queue: "Mail queue",
  quarantine: "Quarantine",
  logs: "Logs",
  domains: "Domains",
  dns: "DNS records",
  mailboxes: "Mailboxes",
  aliases: "Aliases",
  routing: "Routing",
  antispam: "Spam filter",
  tls: "TLS",
  access: "Settings",
  system: "Backups & system",
};

/**
 * Admin chrome: header (breadcrumb, search, theme, shortcuts, API status,
 * sign out) + content. Navigation lives in the unified AppRail sidebar —
 * this layout no longer renders its own sidebar or drawer.
 */
export function AdminLayout({
  section,
  onOpenPalette,
  onOpenShortcuts,
  onSignOut,
  store,
  children,
  sidebarCollapsed = false,
  onToggleSidebar,
  onOpenMobileNav,
  dark,
  onToggleDark,
}: AdminLayoutProps) {
  const mainRef = useRef<HTMLElement>(null);

  // New section starts at the top, like a fresh page (layout).
  useEffect(() => {
    mainRef.current?.scrollTo({ top: 0 });
  }, [section]);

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

  return (
    <div className="flex h-full w-full overflow-hidden bg-[var(--bg-canvas)]">
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <header className="mx-no-print flex h-14 shrink-0 items-center gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 sm:px-5 md:h-[66px] lg:px-6">
          <div className="flex min-w-0 items-center gap-1.5">
            {/* Mobile: open the AppRail drawer. Desktop: hide/show sidebar. */}
            {onOpenMobileNav && (
              <button
                type="button"
                onClick={onOpenMobileNav}
                aria-label="Open navigation"
                aria-haspopup="dialog"
                className="mx-icon-btn -ml-1 shrink-0 md:hidden"
              >
                <Menu className="h-5 w-5" aria-hidden="true" />
              </button>
            )}
            {onToggleSidebar && (
              <button
                type="button"
                onClick={onToggleSidebar}
                title={sidebarCollapsed ? "Show sidebar" : "Hide sidebar"}
                aria-label={sidebarCollapsed ? "Show sidebar" : "Hide sidebar"}
                aria-expanded={!sidebarCollapsed}
                className="mx-icon-btn -ml-1 hidden shrink-0 md:inline-flex"
              >
                <PanelLeft className="h-[18px] w-[18px]" aria-hidden="true" />
              </button>
            )}
            <span
              aria-hidden="true"
              className="hidden text-sm text-[var(--text-muted)] sm:inline"
            >
              Administration
            </span>
            <ChevronRight
              className="hidden h-4 w-4 shrink-0 text-[var(--text-muted)] sm:block"
              aria-hidden="true"
            />
            <h1 className="truncate text-sm font-semibold text-[var(--text-primary)]">
              {SECTION_TITLES[section]}
            </h1>
            <span className="ml-1 flex shrink-0 items-center xl:hidden" title={statusText}>
              {statusDot}
              <span className="sr-only" role="status">
                {statusText}
              </span>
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
            <span aria-hidden="true" className="min-w-0 flex-1 truncate text-left">
              Search…
            </span>
            <kbd
              aria-hidden="true"
              className="shrink-0 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[11px] font-medium text-[var(--text-muted)]"
            >
              {isMac ? "⌘ K" : "Ctrl K"}
            </kbd>
          </button>

          <div className="ml-auto flex shrink-0 items-center gap-1.5 sm:gap-2.5">
            <div
              role="status"
              className="hidden items-center gap-2 rounded-lg bg-[var(--bg-canvas)] px-2.5 py-2 text-xs font-medium text-[var(--text-secondary)] xl:flex"
            >
              {statusDot}
              <span className="truncate">{statusText}</span>
            </div>

            <button
              type="button"
              onClick={onOpenPalette}
              aria-label="Search pages and actions"
              aria-keyshortcuts="Control+K Meta+K"
              className="mx-icon-btn border border-[var(--border-hairline)] lg:hidden"
            >
              <Search className="h-4 w-4" aria-hidden="true" />
            </button>

            {onToggleDark && (
              <button
                type="button"
                onClick={onToggleDark}
                title={dark ? "Light mode" : "Dark mode"}
                aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}
                aria-pressed={dark}
                className="mx-icon-btn border border-[var(--border-hairline)]"
              >
                {dark ? (
                  <Sun className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Moon className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
            )}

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

        <main
          ref={mainRef}
          id="admin-main"
          tabIndex={-1}
          className="mx-scroll min-h-0 flex-1 overflow-x-hidden p-4 outline-none sm:p-5 lg:p-6"
        >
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
