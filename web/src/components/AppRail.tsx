import { useEffect, useRef, useState } from "react";
import {
  CalendarDays,
  ChevronsUpDown,
  Command,
  ContactRound,
  Database,
  Eye,
  Forward,
  Globe2,
  KeyRound,
  Keyboard,
  Layers,
  LayoutDashboard,
  ListChecks,
  Lock,
  LogOut,
  Mail,
  Mailbox,
  Menu,
  Moon,
  Network,
  PanelLeftClose,
  PanelLeftOpen,
  ScrollText,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Sun,
  X,
} from "lucide-react";
import { MailoxLogo } from "./MailoxLogo";
import { getStoredApiKey, setStoredApiKey } from "../lib/api";
import { isAdminUser, type CurrentUser } from "../types/api";
import { isImpersonating, useConfirm } from "./shared";

interface AppRailProps {
  currentPath: string;
  onNavigate: (path: string) => void;
  unreadCount: number;
  quarantineCount: number;
  /** Messages waiting in the mail queue (admin badge). */
  queueCount?: number;
  /** Admin setup checklist progress; null/complete hides the setup card. */
  setupProgress?: { done: number; total: number } | null;
  dark: boolean;
  onToggleDark: () => void;
  onOpenPalette: () => void;
  onOpenShortcuts?: () => void;
  currentUser: CurrentUser | null;
  onSignOut: () => void;
  onApiKeySaved: () => void;
  /** Desktop sidebar hidden (design ".mini"); controlled by App when given. */
  collapsed?: boolean;
  onToggleCollapsed?: () => void;
  /** Mobile drawer; controlled by App so the admin header can open it too. */
  mobileNavOpen?: boolean;
  onMobileNavOpenChange?: (open: boolean) => void;
}

interface NavItem {
  label: string;
  path: string;
  icon: typeof Mail;
  badge?: number;
  badgeNoun?: string;
  badgeTone?: "neutral" | "amber" | "rose" | "accent";
}

/**
 * Unified app shell navigation (supplied aligned design): one 234px sidebar
 * on md+ (logo, grouped nav, setup card, profile footer), a bottom nav plus
 * a drawer with the full sidebar on mobile. Admins see the mail-server and
 * system groups; mailbox users — including an admin impersonating one — see
 * only the Workspace group.
 */
export function AppRail({
  currentPath,
  onNavigate,
  unreadCount,
  quarantineCount,
  queueCount = 0,
  setupProgress = null,
  dark,
  onToggleDark,
  onOpenPalette,
  onOpenShortcuts,
  currentUser,
  onSignOut,
  onApiKeySaved,
  collapsed: collapsedProp,
  onToggleCollapsed,
  mobileNavOpen: mobileNavOpenProp,
  onMobileNavOpenChange,
}: AppRailProps) {
  const confirm = useConfirm();
  const [accountOpen, setAccountOpen] = useState(false);
  const [apiKeyInput, setApiKeyInput] = useState(getStoredApiKey());
  const [collapsedState, setCollapsedState] = useState(false);
  const [drawerState, setDrawerState] = useState(false);
  const accountTriggerRef = useRef<HTMLElement | null>(null);
  const accountPanelRef = useRef<HTMLDivElement>(null);
  const drawerRef = useRef<HTMLElement>(null);
  const drawerTriggerRef = useRef<HTMLElement | null>(null);

  const collapsed = collapsedProp ?? collapsedState;
  const drawerOpen = mobileNavOpenProp ?? drawerState;
  const toggleCollapsed = () => {
    if (onToggleCollapsed) onToggleCollapsed();
    else setCollapsedState((v) => !v);
  };
  const setDrawerOpen = (open: boolean) => {
    if (onMobileNavOpenChange) onMobileNavOpenChange(open);
    else setDrawerState(open);
  };
  const closeDrawer = (restoreFocus: boolean) => {
    setDrawerOpen(false);
    if (restoreFocus) drawerTriggerRef.current?.focus();
  };

  // Account popover: focus the panel on open, Escape closes and returns
  // focus to the profile button that opened it.
  useEffect(() => {
    if (!accountOpen) return;
    accountPanelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setAccountOpen(false);
        accountTriggerRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [accountOpen]);

  // Mobile drawer: focus inside on open, trap Tab, Escape closes and focus
  // returns to the button that opened it (bottom-nav More or admin header).
  // While the account popover is open it owns Escape/focus instead.
  useEffect(() => {
    if (!drawerOpen) return;
    const active = document.activeElement;
    if (active instanceof HTMLElement && active !== document.body) {
      drawerTriggerRef.current = active;
    }
    drawerRef.current?.querySelector<HTMLElement>("button")?.focus();
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [drawerOpen]);

  useEffect(() => {
    if (!drawerOpen) return;
    const panel = drawerRef.current;
    const onKey = (e: KeyboardEvent) => {
      if (accountOpen) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        closeDrawer(true);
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
      const current = document.activeElement;
      if (!current || !panel.contains(current)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      } else if (e.shiftKey && current === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && current === last) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
    // closeDrawer/setDrawerOpen are stable enough for this listener's life.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drawerOpen, accountOpen]);

  const impersonating = isImpersonating(currentUser);
  const showAdmin = isAdminUser(currentUser) && !impersonating;
  const username = currentUser?.username ?? "";
  const initials =
    username
      .split(/[@._\-\s]+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() ?? "")
      .join("") || "?";
  const roleLabel = currentUser
    ? showAdmin
      ? (currentUser.role ?? "admin").replace(/_/g, " ")
      : "mailbox user"
    : "";
  const showSetup =
    showAdmin && setupProgress !== null && setupProgress.done < setupProgress.total;

  const isActive = (path: string) =>
    currentPath === path || currentPath.startsWith(`${path}/`);

  const groups: { label: string | null; items: NavItem[] }[] = [
    ...(showAdmin
      ? [
          {
            label: null,
            items: [
              { label: "Dashboard", path: "/admin/overview", icon: LayoutDashboard },
            ],
          },
          {
            label: "Mail server",
            items: [
              { label: "Domains", path: "/admin/domains", icon: Globe2 },
              { label: "DNS records", path: "/admin/dns", icon: Network },
              { label: "Mailboxes", path: "/admin/mailboxes", icon: Mailbox },
              { label: "Aliases", path: "/admin/aliases", icon: Forward },
              { label: "Spam filter", path: "/admin/antispam", icon: ShieldCheck },
              {
                label: "Quarantine",
                path: "/admin/quarantine",
                icon: ShieldAlert,
                badge: quarantineCount,
                badgeNoun: "held",
                badgeTone: "rose" as const,
              },
              {
                label: "Mail queue",
                path: "/admin/queue",
                icon: Layers,
                badge: queueCount,
                badgeNoun: "queued",
                badgeTone: "amber" as const,
              },
              { label: "Routing", path: "/admin/routing", icon: Sliders },
            ],
          },
          {
            label: "System",
            items: [
              { label: "Logs", path: "/admin/logs", icon: ScrollText },
              { label: "Backups & system", path: "/admin/system", icon: Database },
              { label: "Settings", path: "/admin/access", icon: Settings },
              { label: "TLS", path: "/admin/tls", icon: Lock },
            ],
          },
        ]
      : []),
    {
      label: "Workspace",
      items: [
        {
          label: "Webmail",
          path: "/webmail",
          icon: Mail,
          badge: unreadCount,
          badgeNoun: "unread",
          badgeTone: "accent",
        },
        { label: "Calendar", path: "/calendar", icon: CalendarDays },
        { label: "Contacts", path: "/contacts", icon: ContactRound },
      ],
    },
  ];

  const badgeClass = (tone: NavItem["badgeTone"]) =>
    tone === "rose"
      ? "bg-rose-500/15 text-rose-700 dark:text-rose-300"
      : tone === "amber"
        ? "bg-amber-500/15 text-amber-800 dark:text-amber-300"
        : tone === "accent"
          ? "bg-[var(--accent)] text-white"
          : "bg-[var(--bg-hover)] text-[var(--text-secondary)]";

  const go = (path: string, inDrawer: boolean) => {
    if (inDrawer) closeDrawer(false);
    onNavigate(path);
  };

  const renderSidebar = (inDrawer: boolean) => (
    <>
      {/* Brand */}
      <div className="flex h-14 shrink-0 items-center gap-1 border-b border-[var(--border-hairline)] pr-2 pl-5 md:h-[66px]">
        <button
          type="button"
          onClick={() => go(showAdmin ? "/admin/overview" : "/webmail", inDrawer)}
          aria-label="Mailox home"
          className="flex min-w-0 items-center gap-2.5 rounded-lg py-1 pr-2 text-[26px] font-bold tracking-[-0.055em] text-[var(--text-primary)]"
        >
          <MailoxLogo size={30} decorative />
          <span aria-hidden="true">mailox</span>
        </button>
        {inDrawer ? (
          <button
            type="button"
            onClick={() => closeDrawer(true)}
            aria-label="Close navigation"
            className="mx-icon-btn ml-auto shrink-0"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        ) : (
          <button
            type="button"
            onClick={toggleCollapsed}
            title="Hide sidebar"
            aria-label="Hide sidebar"
            aria-expanded={!collapsed}
            className="mx-icon-btn ml-auto shrink-0"
          >
            <PanelLeftClose className="h-[18px] w-[18px]" aria-hidden="true" />
          </button>
        )}
      </div>

      {/* Grouped navigation */}
      <nav aria-label="Primary" className="mx-scroll min-h-0 flex-1 px-3.5 py-3">
        {groups.map((grp, grpIdx) => (
          <div key={grp.label ?? "top"} className={grpIdx > 0 ? "mt-3" : ""}>
            {grp.label && (
              <div className="mx-3 mb-2.5 text-[11px] font-semibold tracking-[0.08em] text-[var(--text-muted)] uppercase">
                {grp.label}
              </div>
            )}
            <div className="space-y-[3px]">
              {grp.items.map((item) => {
                const Icon = item.icon;
                const active = isActive(item.path);
                return (
                  <button
                    key={item.path}
                    type="button"
                    onClick={() => go(item.path, inDrawer)}
                    aria-label={
                      item.badge
                        ? `${item.label}, ${item.badge} ${item.badgeNoun ?? ""}`.trim()
                        : item.label
                    }
                    aria-current={active ? "page" : undefined}
                    className={`flex h-[34px] w-full items-center gap-3 rounded-lg px-3 text-sm ${
                      active
                        ? "bg-[var(--accent-soft)] font-semibold text-[var(--accent-text)]"
                        : "font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] active:bg-[var(--bg-hover)]"
                    }`}
                  >
                    <Icon className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
                    <span aria-hidden="true" className="min-w-0 truncate">
                      {item.label}
                    </span>
                    {item.badge !== undefined && item.badge > 0 && (
                      <span
                        aria-hidden="true"
                        className={`ml-auto shrink-0 rounded-md px-[7px] py-0.5 text-xs font-medium tabular-nums ${badgeClass(item.badgeTone)}`}
                      >
                        {item.badge > 99 ? "99+" : item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      {/* Setup card (admin, until the checklist is complete) */}
      {showSetup && setupProgress && (
        <button
          type="button"
          onClick={() => go("/admin/overview?setup=1", inDrawer)}
          aria-label={`Finish setup, ${setupProgress.done} of ${setupProgress.total} done`}
          className="mx-4 mb-[18px] shrink-0 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3.5 text-left text-[13px] font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-canvas)]"
        >
          <span className="flex items-center gap-2">
            <ListChecks className="h-[18px] w-[18px] shrink-0 text-[var(--accent-text)]" aria-hidden="true" />
            <span aria-hidden="true">Finish setup</span>
            <span aria-hidden="true" className="ml-auto text-xs text-[var(--text-muted)] tabular-nums">
              {setupProgress.done}/{setupProgress.total}
            </span>
          </span>
          <span
            role="progressbar"
            aria-label="Setup progress"
            aria-valuemin={0}
            aria-valuemax={setupProgress.total}
            aria-valuenow={setupProgress.done}
            className="mt-3 block h-[5px] overflow-hidden rounded-full bg-[var(--bg-hover)]"
          >
            <span
              aria-hidden="true"
              className="block h-full rounded-full bg-[var(--accent)]"
              style={{
                width: `${Math.round((setupProgress.done / setupProgress.total) * 100)}%`,
              }}
            />
          </span>
        </button>
      )}

      {/* Profile footer */}
      <button
        type="button"
        onClick={(e) => {
          accountTriggerRef.current = e.currentTarget;
          setAccountOpen((v) => !v);
        }}
        title={
          impersonating ? `Viewing as ${username} — account` : username || "Account"
        }
        aria-label={
          impersonating
            ? `Account, viewing as ${username}`
            : username
              ? `Account, ${username}${roleLabel ? `, ${roleLabel}` : ""}`
              : "Account"
        }
        aria-haspopup="dialog"
        aria-expanded={accountOpen}
        aria-controls="rail-account-panel"
        className="flex shrink-0 items-center gap-2.5 border-t border-[var(--border-hairline)] px-[18px] py-3 text-left hover:bg-[var(--bg-hover)]"
      >
        <span
          aria-hidden="true"
          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[13px] font-semibold text-[var(--accent-text)] ring-2 ${
            impersonating ? "ring-amber-400" : "ring-transparent"
          }`}
        >
          {initials}
        </span>
        <span aria-hidden="true" className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-[var(--text-primary)]">
            {username || "Not signed in"}
          </span>
          <span className="block truncate text-xs text-[var(--text-secondary)]">
            {roleLabel}
          </span>
        </span>
        <ChevronsUpDown className="h-4 w-4 shrink-0 text-[var(--text-muted)]" aria-hidden="true" />
      </button>
    </>
  );

  const bottomItems: NavItem[] = showAdmin
    ? [
        { label: "Dashboard", path: "/admin/overview", icon: LayoutDashboard },
        { label: "Mailboxes", path: "/admin/mailboxes", icon: Mailbox },
        {
          label: "Webmail",
          path: "/webmail",
          icon: Mail,
          badge: unreadCount,
          badgeNoun: "unread",
          badgeTone: "accent",
        },
        { label: "Calendar", path: "/calendar", icon: CalendarDays },
      ]
    : [
        {
          label: "Webmail",
          path: "/webmail",
          icon: Mail,
          badge: unreadCount,
          badgeNoun: "unread",
          badgeTone: "accent",
        },
        { label: "Calendar", path: "/calendar", icon: CalendarDays },
        { label: "Contacts", path: "/contacts", icon: ContactRound },
      ];

  const popoverRow =
    "mt-1 flex min-h-10 w-full items-center gap-2 rounded-lg px-2.5 text-[13px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]";

  return (
    <>
      {/* Desktop sidebar (hidden entirely when collapsed, design ".mini") */}
      <aside
        aria-label="Main navigation"
        className={`mx-no-print w-[208px] shrink-0 flex-col border-r border-[var(--border-hairline)] bg-[var(--bg-surface)] select-none min-[1220px]:w-[234px] ${
          collapsed ? "hidden" : "hidden md:flex"
        }`}
      >
        {renderSidebar(false)}
      </aside>

      {/* Collapsed reopen affordance. On admin routes the AdminLayout header
          carries the toggle, so the floating button only covers workspaces. */}
      {collapsed && !currentPath.startsWith("/admin") && (
        <button
          type="button"
          onClick={toggleCollapsed}
          title="Show sidebar"
          aria-label="Show sidebar"
          aria-expanded={false}
          className="mx-icon-btn mx-no-print fixed top-2.5 left-3 z-40 hidden border border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-sm md:inline-flex"
        >
          <PanelLeftOpen className="h-[18px] w-[18px]" aria-hidden="true" />
        </button>
      )}

      {/* Mobile bottom navigation */}
      <nav
        aria-label="Mobile"
        className="mx-no-print fixed inset-x-0 bottom-0 z-40 flex items-stretch gap-1 border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] pt-1.5 pr-[max(0.375rem,env(safe-area-inset-right))] pb-[max(0.375rem,env(safe-area-inset-bottom))] pl-[max(0.375rem,env(safe-area-inset-left))] select-none md:hidden"
      >
        {bottomItems.map((item) => {
          const Icon = item.icon;
          const active = isActive(item.path);
          return (
            <button
              key={item.path}
              type="button"
              onClick={() => onNavigate(item.path)}
              aria-label={
                item.badge
                  ? `${item.label}, ${item.badge} ${item.badgeNoun ?? ""}`.trim()
                  : item.label
              }
              aria-current={active ? "page" : undefined}
              className={`relative flex h-12 min-w-0 flex-1 flex-col items-center justify-center gap-[3px] rounded-lg px-0.5 text-xs ${
                active
                  ? "font-semibold text-[var(--accent-text)]"
                  : "font-medium text-[var(--text-secondary)] active:bg-[var(--bg-hover)]"
              }`}
            >
              <Icon className="h-5 w-5" aria-hidden="true" />
              <span aria-hidden="true" className="max-w-full truncate">
                {item.label}
              </span>
              {item.badge !== undefined && item.badge > 0 && (
                <span
                  aria-hidden="true"
                  className="absolute top-0.5 right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--accent)] px-1 text-[10px] font-semibold text-white tabular-nums"
                >
                  {item.badge > 99 ? "99+" : item.badge}
                </span>
              )}
            </button>
          );
        })}
        <button
          type="button"
          onClick={(e) => {
            drawerTriggerRef.current = e.currentTarget;
            setDrawerOpen(true);
          }}
          aria-label={
            showAdmin && quarantineCount > 0
              ? `More, ${quarantineCount} quarantined`
              : "More"
          }
          aria-haspopup="dialog"
          aria-expanded={drawerOpen}
          className={`relative flex h-12 min-w-0 flex-1 flex-col items-center justify-center gap-[3px] rounded-lg px-0.5 text-xs ${
            drawerOpen
              ? "font-semibold text-[var(--accent-text)]"
              : "font-medium text-[var(--text-secondary)] active:bg-[var(--bg-hover)]"
          }`}
        >
          <Menu className="h-5 w-5" aria-hidden="true" />
          <span aria-hidden="true" className="max-w-full truncate">
            More
          </span>
          {showAdmin && quarantineCount > 0 && (
            <span
              aria-hidden="true"
              className="absolute top-1.5 right-2 h-2 w-2 rounded-full bg-rose-500 ring-2 ring-[var(--bg-surface)]"
            />
          )}
        </button>
      </nav>

      {/* Mobile drawer: the full sidebar */}
      {drawerOpen && (
        <div
          className="mx-no-print fixed inset-0 z-50 md:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Main navigation"
        >
          <div
            aria-hidden="true"
            className="mx-fade absolute inset-0 bg-gray-900/60 backdrop-blur-[2px]"
            onClick={() => closeDrawer(true)}
          />
          <aside
            ref={drawerRef}
            className="mx-drawer absolute inset-y-0 left-0 flex w-[245px] max-w-[85vw] flex-col bg-[var(--bg-surface)] pl-[env(safe-area-inset-left)] shadow-xl select-none"
          >
            {renderSidebar(true)}
          </aside>
        </div>
      )}

      {/* Account & API key popover */}
      {accountOpen && (
        <>
          <div className="fixed inset-0 z-[60]" onClick={() => setAccountOpen(false)} />
          <div
            ref={accountPanelRef}
            id="rail-account-panel"
            role="dialog"
            aria-label="Account"
            tabIndex={-1}
            className="mx-pop mx-popover fixed right-3 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] left-3 z-[61] max-h-[calc(100dvh-6rem)] overflow-y-auto p-3 outline-none md:right-auto md:bottom-[84px] md:left-3 md:w-72"
          >
            <div className="flex items-center gap-2.5 border-b border-[var(--border-hairline)] pb-2.5">
              <div
                aria-hidden="true"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-xs font-semibold text-white"
              >
                {initials}
              </div>
              <div className="min-w-0">
                <div className="truncate text-sm font-semibold text-[var(--text-primary)]">
                  {username || "Not signed in"}
                </div>
                <div className="truncate font-mono text-xs text-[var(--text-secondary)]">
                  {roleLabel ? `${roleLabel} · ` : ""}
                  {window.location.hostname}
                </div>
              </div>
            </div>

            {impersonating && (
              <p className="mt-2.5 flex items-center gap-1.5 rounded-lg bg-amber-400/20 px-2.5 py-2 text-xs font-medium text-amber-800 dark:text-amber-200">
                <Eye className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                Viewing as this user — use “Back to admin” in the amber banner to return.
              </p>
            )}

            <div className="border-b border-[var(--border-hairline)] py-2.5">
              <label
                htmlFor="rail-api-key"
                className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium text-[var(--text-secondary)]"
              >
                <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                Admin API key (optional)
              </label>
              <form
                className="flex gap-1.5"
                onSubmit={(e) => {
                  e.preventDefault();
                  void (async () => {
                    if (!apiKeyInput.trim() && getStoredApiKey()) {
                      const ok = await confirm({
                        title: "Clear the saved API key?",
                        message:
                          "This browser will forget the key. You can paste it again later from Access settings.",
                        confirmLabel: "Clear key",
                        danger: true,
                      });
                      if (!ok) return;
                    }
                    setStoredApiKey(apiKeyInput);
                    onApiKeySaved();
                    setAccountOpen(false);
                    accountTriggerRef.current?.focus();
                  })();
                }}
              >
                <input
                  id="rail-api-key"
                  type="password"
                  autoComplete="off"
                  value={apiKeyInput}
                  onChange={(e) => setApiKeyInput(e.target.value)}
                  placeholder="Paste API key"
                  aria-describedby="rail-api-key-hint"
                  spellCheck={false}
                  autoCapitalize="off"
                  autoCorrect="off"
                  className="mx-input min-h-10 min-w-0 flex-1 font-mono text-xs"
                />
                <button type="submit" className="mx-btn mx-btn-primary shrink-0">
                  Save
                </button>
              </form>
              <p id="rail-api-key-hint" className="mt-1.5 text-[11px] text-[var(--text-muted)]">
                Stored only in this browser. Leave empty and save to clear.
              </p>
            </div>

            <button
              type="button"
              onClick={() => {
                setAccountOpen(false);
                onOpenPalette();
              }}
              aria-keyshortcuts="Control+K Meta+K"
              className={popoverRow}
            >
              <Command className="h-4 w-4" aria-hidden="true" />
              Search
              <kbd className="ml-auto rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-1.5 py-0.5 font-mono text-[11px]">
                Ctrl K
              </kbd>
            </button>

            <button
              type="button"
              onClick={onToggleDark}
              aria-pressed={dark}
              className={popoverRow}
            >
              {dark ? (
                <Sun className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Moon className="h-4 w-4" aria-hidden="true" />
              )}
              {dark ? "Light mode" : "Dark mode"}
            </button>

            {onOpenShortcuts && (
              <button
                type="button"
                onClick={() => {
                  setAccountOpen(false);
                  onOpenShortcuts();
                }}
                className={popoverRow}
              >
                <Keyboard className="h-4 w-4" aria-hidden="true" />
                Keyboard shortcuts
                <kbd className="ml-auto rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-1.5 py-0.5 font-mono text-[11px]">
                  ?
                </kbd>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setAccountOpen(false);
                if (drawerOpen) setDrawerOpen(false);
                onSignOut();
              }}
              className="mt-1 flex min-h-10 w-full items-center gap-2 rounded-lg px-2.5 text-[13px] font-medium text-rose-600 hover:bg-rose-500/10 dark:text-rose-400"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
              Sign out
            </button>
          </div>
        </>
      )}
    </>
  );
}
