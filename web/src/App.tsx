import {
  Component,
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Loader2 } from "lucide-react";
import { MailoxLogo } from "./components/MailoxLogo";
import { AppRail } from "./components/AppRail";
import { CommandPalette } from "./components/CommandPalette";
import { LoginScreen } from "./components/LoginScreen";
import { AdminLayout, type AdminSection } from "./components/admin/AdminLayout";
import {
  ConfirmProvider,
  ImpersonationBanner,
  PageSkeleton,
  ShortcutsHelp,
  ToastProvider,
  impersonationError,
  isImpersonating,
  startImpersonation,
} from "./components/shared";

// Route-level code splitting: the shell (rail, palette, login) stays in the
// entry chunk; each workspace/admin section loads on first visit instead of
// shipping every view in one ~585 kB bundle.
const WebmailWorkspace = lazy(() =>
  import("./components/webmail/WebmailWorkspace").then((m) => ({ default: m.WebmailWorkspace }))
);
const CalendarWorkspace = lazy(() =>
  import("./components/calendar/CalendarWorkspace").then((m) => ({ default: m.CalendarWorkspace }))
);
const ContactsWorkspace = lazy(() =>
  import("./components/contacts/ContactsWorkspace").then((m) => ({ default: m.ContactsWorkspace }))
);
const OverviewView = lazy(() =>
  import("./components/admin/OverviewView").then((m) => ({ default: m.OverviewView }))
);
const QueueView = lazy(() =>
  import("./components/admin/QueueView").then((m) => ({ default: m.QueueView }))
);
const QuarantineView = lazy(() =>
  import("./components/admin/QuarantineView").then((m) => ({ default: m.QuarantineView }))
);
const LogsView = lazy(() =>
  import("./components/admin/LogsView").then((m) => ({ default: m.LogsView }))
);
const DomainsView = lazy(() =>
  import("./components/admin/DomainsView").then((m) => ({ default: m.DomainsView }))
);
const DnsView = lazy(() => import("./components/admin/DnsView"));
const MailboxesView = lazy(() =>
  import("./components/admin/MailboxesView").then((m) => ({ default: m.MailboxesView }))
);
const AliasesView = lazy(() =>
  import("./components/admin/AliasesView").then((m) => ({ default: m.AliasesView }))
);
const RoutingView = lazy(() =>
  import("./components/admin/RoutingView").then((m) => ({ default: m.RoutingView }))
);
const AntiSpamView = lazy(() =>
  import("./components/admin/AntiSpamView").then((m) => ({ default: m.AntiSpamView }))
);
const TlsView = lazy(() =>
  import("./components/admin/TlsView").then((m) => ({ default: m.TlsView }))
);
const AccessView = lazy(() =>
  import("./components/admin/AccessView").then((m) => ({ default: m.AccessView }))
);
const SystemView = lazy(() =>
  import("./components/admin/SystemView").then((m) => ({ default: m.SystemView }))
);

/** Skeleton shown while a route chunk loads; keeps the shell layout stable. */
function RouteFallback() {
  return <PageSkeleton />;
}

/** A stale chunk after a redeploy must not white-screen the panel. */
class RouteErrorBoundary extends Component<
  { children: ReactNode; resetKey: string },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidUpdate(prev: { resetKey: string }) {
    if (this.state.failed && prev.resetKey !== this.props.resetKey) {
      this.setState({ failed: false });
    }
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div role="alert" className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
        <p className="text-sm font-medium text-[var(--text-primary)]">
          This page failed to load. A new version may have been deployed.
        </p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="mx-btn mx-btn-primary"
        >
          Reload
        </button>
      </div>
    );
  }
}
import { useMailoxData } from "./lib/useMailoxData";
import { mailoxApi, setStoredApiKey } from "./lib/api";
import { isAdminUser, type CurrentUser } from "./types/api";

function normalizePath(raw: string): string {
  // Query/hash are deep-link hints (e.g. /admin/mailboxes?new=1), not routes.
  const pathname = raw.split(/[?#]/)[0];
  const clean = pathname.replace(/\/+$/, "") || "/";
  if (clean === "/" || clean === "/admin") return "/admin/overview";
  return clean;
}

function parseAdminSection(path: string): AdminSection {
  const seg = path.replace(/^\/admin\/?/, "").split("/")[0] as AdminSection;
  const valid: AdminSection[] = [
    "overview",
    "queue",
    "quarantine",
    "logs",
    "domains",
    "dns",
    "mailboxes",
    "aliases",
    "routing",
    "antispam",
    "tls",
    "access",
    "system",
  ];
  return valid.includes(seg) ? seg : "overview";
}

export default function App() {
  const store = useMailoxData();
  const [path, setPath] = useState<string>(() => normalizePath(window.location.pathname));
  const [dark, setDark] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem("mailox_theme");
      if (saved) return saved === "dark";
    } catch {
      // fall through to the system preference
    }
    return window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false;
  });
  const [dismissedToasts, setDismissedToasts] = useState<ReadonlySet<string>>(new Set());
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  // Unified shell (AppRail sidebar): desktop collapse + mobile drawer are
  // owned here so the AdminLayout header toggles the same sidebar.
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem("mailox_sidebar") === "collapsed";
    } catch {
      return false;
    }
  });
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  useEffect(() => {
    try {
      localStorage.setItem("mailox_sidebar", sidebarCollapsed ? "collapsed" : "expanded");
    } catch {
      // ignore
    }
  }, [sidebarCollapsed]);
  const [composeDraftTo, setComposeDraftTo] = useState<string | null>(null);
  const [composeTrigger, setComposeTrigger] = useState(0);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    document.documentElement.style.colorScheme = dark ? "dark" : "light";
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute("content", dark ? "#0c1320" : "#f7f9fc");
    try {
      localStorage.setItem("mailox_theme", dark ? "dark" : "light");
    } catch {
      // ignore
    }
  }, [dark]);

  const navigate = useCallback((next: string) => {
    const target = normalizePath(next);
    setPath(target);
    // Preserve query/hash deep-link hints in the URL (routing uses pathname).
    const url = target + next.slice(next.split(/[?#]/)[0].length);
    if (window.location.pathname + window.location.search + window.location.hash !== url) {
      window.history.pushState({}, "", url);
    }
  }, []);

  useEffect(() => {
    const onPop = () => setPath(normalizePath(window.location.pathname));
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        if (e.repeat) return;
        e.preventDefault();
        setPaletteOpen((v) => !v);
        return;
      }
      // "?" opens shortcuts help, unless typing or a dialog is open.
      if (
        e.key === "?" &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        !paletteOpen &&
        !shortcutsOpen &&
        store.currentUser
      ) {
        const el = document.activeElement as HTMLElement | null;
        const typing =
          el instanceof HTMLInputElement ||
          el instanceof HTMLTextAreaElement ||
          el instanceof HTMLSelectElement ||
          el?.isContentEditable;
        if (typing || el?.closest('[role="dialog"],[role="alertdialog"]')) return;
        e.preventDefault();
        setShortcutsOpen(true);
        return;
      }
      // "C" composes (the hint shown in the command palette), unless the
      // user is typing or a dialog/palette is open.
      if (
        e.key.toLowerCase() === "c" &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        !paletteOpen &&
        !shortcutsOpen &&
        store.currentUser
      ) {
        const el = document.activeElement as HTMLElement | null;
        const typing =
          el instanceof HTMLInputElement ||
          el instanceof HTMLTextAreaElement ||
          el instanceof HTMLSelectElement ||
          el?.isContentEditable;
        if (typing || el?.closest('[role="dialog"],[role="alertdialog"]')) return;
        e.preventDefault();
        navigate("/webmail");
        setComposeTrigger((n) => n + 1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paletteOpen, shortcutsOpen, store.currentUser, navigate]);


  // Keep the tab title in sync with the route .
  useEffect(() => {
    const titles: Record<string, string> = {
      "/webmail": "Webmail",
      "/calendar": "Calendar",
      "/contacts": "Contacts",
      "/login": "Sign in",
    };
    const section = path.startsWith("/admin/")
      ? path.replace("/admin/", "").split("/")[0]
      : null;
    const sectionTitles: Record<string, string> = {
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
    const label = titles[path] ?? (section ? sectionTitles[section] ?? section : null);
    const viewingAs =
      store.currentUser && isImpersonating(store.currentUser)
        ? `Viewing as ${store.currentUser.username} · `
        : "";
    document.title = label
      ? `${viewingAs}${label} · Mailox`
      : `${viewingAs}Mailox — Mail & Server Operations`;
  }, [path, store.currentUser]);

  // Mailbox users never see the admin console, even by typing the URL.
  useEffect(() => {
    if (
      store.authChecked &&
      store.currentUser &&
      !isAdminUser(store.currentUser) &&
      path.startsWith("/admin")
    ) {
      navigate("/webmail");
    }
  }, [store.authChecked, store.currentUser, path, navigate]);

  // On route change move focus to the content region so keyboard/screen
  // reader users start at the new page, not the nav button they pressed.
  // Skipped when a field/dialog already claimed focus (e.g. compose).
  const prevPathRef = useRef(path);
  useEffect(() => {
    if (prevPathRef.current === path) return;
    prevPathRef.current = path;
    const el = document.activeElement as HTMLElement | null;
    const claimed =
      el instanceof HTMLInputElement ||
      el instanceof HTMLTextAreaElement ||
      el instanceof HTMLSelectElement ||
      el?.isContentEditable ||
      el?.closest('[role="dialog"]');
    if (claimed) return;
    document
      .getElementById(path.startsWith("/admin") ? "admin-main" : "app-main")
      ?.focus({ preventScroll: true });
  }, [path]);

  // Already signed in but on /login: go to the role's home.
  useEffect(() => {
    if (store.authChecked && store.currentUser && path === "/login") {
      navigate(isAdminUser(store.currentUser) ? "/admin/overview" : "/webmail");
    }
  }, [store.authChecked, store.currentUser, path, navigate]);

  const handleSignOut = useCallback(async () => {
    let logoutError: string | null = null;
    try {
      await mailoxApi.logout();
    } catch (err) {
      logoutError = err instanceof Error ? err.message : "logout request failed";
    }
    setStoredApiKey("");
    store.setCurrentUser(null);
    store.resetData();
    navigate("/login");
    if (logoutError) {
      store.notify(`Signed out locally; server logout failed: ${logoutError}`, "error");
    } else {
      store.notify("Signed out", "success");
    }
    // store setters/notify are stable callbacks from useMailoxData.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [navigate, store.setCurrentUser, store.resetData, store.notify]);

  const handleLoginSuccess = useCallback(
    (target: "/webmail" | "/admin/overview", user: CurrentUser) => {
      store.setCurrentUser(user);
      store.setAuthChecked(true);
      // Return to the page the user originally asked for when it fits their role.
      const wanted = path !== "/login" ? path : null;
      const wantedOk =
        wanted !== null &&
        (isAdminUser(user) ||
          wanted.startsWith("/webmail") ||
          wanted === "/calendar" ||
          wanted === "/contacts");
      navigate(wantedOk && wanted ? wanted : target);
      store.notify(`Signed in as ${user.username}`, "success");
      void store.refreshLive();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [navigate, path, store.setCurrentUser, store.setAuthChecked, store.notify, store.refreshLive]
  );

  const handleImpersonate = useCallback(
    async (email: string) => {
      try {
        await startImpersonation(email);
        const user = await mailoxApi.me();
        store.setCurrentUser(user);
        navigate("/webmail");
        store.notify(`Viewing as ${user.username} — use “Back to admin” to return`, "info");
        void store.refreshLive();
      } catch (err) {
        store.notify(impersonationError(err, "start"), "error");
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [navigate, store.setCurrentUser, store.notify, store.refreshLive]
  );

  const handleImpersonationStopped = useCallback(async () => {
    try {
      const user = await mailoxApi.me();
      store.setCurrentUser(user);
      store.notify(`Back to admin (${user.username})`, "success");
    } catch {
      store.notify("Back to admin", "success");
    }
    navigate("/admin/overview");
    void store.refreshLive();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [navigate, store.setCurrentUser, store.notify, store.refreshLive]);

  const visibleToasts = store.toasts.filter((t) => !dismissedToasts.has(t.id));

  // Confirm/Toast providers wrap every branch (same tree shape each render,
  // so their state survives login/logout transitions). Legacy store.notify
  // toasts merge into the shared stack; new code uses useToast()/useConfirm().
  const shell = (node: ReactNode) => (
    <ConfirmProvider>
      <ToastProvider
        externalItems={visibleToasts}
        onDismissExternal={(id) =>
          setDismissedToasts((prev) => new Set(prev).add(id))
        }
      >
        {node}
      </ToastProvider>
    </ConfirmProvider>
  );

  // Route guard: nothing renders until the session check finishes, and
  // unauthenticated visitors always get the login screen.
  if (!store.authChecked) {
    return shell(
      <div
        role="status"
        className="flex min-h-dvh flex-col items-center justify-center gap-3 bg-[var(--bg-canvas)] text-sm text-[var(--text-secondary)]"
      >
        <MailoxLogo size={36} decorative />
        <span className="flex items-center gap-2">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          Checking session…
        </span>
        <div aria-hidden="true" className="w-64 max-w-[80vw] space-y-2">
          <div className="mx-skeleton h-3 w-full" />
          <div className="mx-skeleton h-3 w-2/3" />
        </div>
      </div>
    );
  }

  if (!store.currentUser) {
    return shell(<LoginScreen onSuccess={handleLoginSuccess} />);
  }

  if (path === "/login") {
    return shell(
      <div
        role="status"
        className="flex min-h-dvh items-center justify-center gap-2 bg-[var(--bg-canvas)] px-4 text-center text-sm break-words text-[var(--text-secondary)]"
      >
        <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
        Signed in as {store.currentUser.username}…
      </div>
    );
  }

  const unreadCount = store.messages.filter((m) => m.folder === "inbox" && m.unread).length;
  const quarantineCount = store.quarantine.filter((q) => !q.released).length;
  // Sidebar setup card mirrors the Overview checklist (domain, DNS, mailbox);
  // hidden while loading, for mailbox/impersonated users, and once complete.
  const dnsLoaded = Object.keys(store.dnsChecks).length > 0;
  const missingDnsCount = Object.values(store.dnsChecks).reduce(
    (sum, checks) => sum + checks.filter((c) => c.status !== "verified").length,
    0
  );
  const setupProgress =
    !store.loading && isAdminUser(store.currentUser) && !isImpersonating(store.currentUser)
      ? {
          done: [
            store.domains.length > 0,
            dnsLoaded && store.domains.length > 0 && missingDnsCount === 0,
            store.mailboxes.length > 0,
          ].filter(Boolean).length,
          total: 3,
        }
      : null;

  const renderWorkspace = () => {
    if (path.startsWith("/webmail")) {
      return (
        <Suspense fallback={<RouteFallback />}>
        <WebmailWorkspace
          store={store}
          composeDraftTo={composeDraftTo}
          onClearComposeDraftTo={() => setComposeDraftTo(null)}
          composeTrigger={composeTrigger}
        />
        </Suspense>
      );
    }
    if (path === "/calendar") {
      return (
        <Suspense fallback={<RouteFallback />}>
          <CalendarWorkspace store={store} />
        </Suspense>
      );
    }
    if (path === "/contacts") {
      return (
        <Suspense fallback={<RouteFallback />}>
        <ContactsWorkspace
          store={store}
          onSendEmail={(email) => {
            setComposeDraftTo(email);
            navigate("/webmail");
          }}
        />
        </Suspense>
      );
    }

    const section = parseAdminSection(path);
    return (
      <AdminLayout
        section={section}
        onNavigate={navigate}
        onOpenPalette={() => setPaletteOpen(true)}
        onOpenShortcuts={() => setShortcutsOpen(true)}
        onSignOut={() => void handleSignOut()}
        store={store}
        sidebarCollapsed={sidebarCollapsed}
        onToggleSidebar={() => setSidebarCollapsed((v) => !v)}
        onOpenMobileNav={() => setMobileNavOpen(true)}
        dark={dark}
        onToggleDark={() => setDark((d) => !d)}
      >
        <Suspense fallback={<RouteFallback />}>
        {section === "overview" && <OverviewView store={store} onNavigate={navigate} />}
        {section === "queue" && <QueueView store={store} />}
        {section === "quarantine" && <QuarantineView store={store} />}
        {section === "logs" && <LogsView store={store} />}
        {section === "domains" && <DomainsView store={store} />}
        {section === "dns" && <DnsView store={store} />}
        {section === "mailboxes" && <MailboxesView store={store} />}
        {section === "aliases" && <AliasesView store={store} />}
        {section === "routing" && <RoutingView store={store} />}
        {section === "antispam" && <AntiSpamView store={store} />}
        {section === "tls" && <TlsView store={store} />}
        {section === "access" && <AccessView store={store} />}
        {section === "system" && <SystemView store={store} />}
        </Suspense>
      </AdminLayout>
    );
  };

  return shell(
    <div className="flex h-dvh w-full overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <a
        href={path.startsWith("/admin") ? "#admin-main" : "#app-main"}
        className="mx-skip-link"
      >
        Skip to content
      </a>
      <AppRail
        currentPath={path}
        onNavigate={navigate}
        unreadCount={unreadCount}
        quarantineCount={quarantineCount}
        queueCount={store.mailq.length}
        setupProgress={setupProgress}
        collapsed={sidebarCollapsed}
        onToggleCollapsed={() => setSidebarCollapsed((v) => !v)}
        mobileNavOpen={mobileNavOpen}
        onMobileNavOpenChange={setMobileNavOpen}
        dark={dark}
        onToggleDark={() => setDark((d) => !d)}
        onOpenPalette={() => setPaletteOpen(true)}
        onOpenShortcuts={() => setShortcutsOpen(true)}
        currentUser={store.currentUser}
        onSignOut={() => void handleSignOut()}
        onApiKeySaved={() => {
          void store.refreshLive().then((ok) => {
            store.notify(
              ok ? "API key saved & reconnected" : "API key saved, but the API did not accept it",
              ok ? "success" : "error"
            );
          });
        }}
      />

      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <ImpersonationBanner
          currentUser={store.currentUser}
          onStopped={handleImpersonationStopped}
          onError={(msg) => store.notify(msg, "error")}
        />
        <div
          id="app-main"
          tabIndex={-1}
          className="min-h-0 min-w-0 flex-1 overflow-hidden pb-[calc(3.75rem+env(safe-area-inset-bottom))] outline-none md:pb-0"
        >
          <RouteErrorBoundary resetKey={path}>{renderWorkspace()}</RouteErrorBoundary>
        </div>
      </div>

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onNavigate={navigate}
        onCompose={() => setComposeTrigger((n) => n + 1)}
        dark={dark}
        onToggleDark={() => setDark((d) => !d)}
        onSignOut={() => void handleSignOut()}
        onImpersonate={(email) => void handleImpersonate(email)}
        onOpenShortcuts={() => setShortcutsOpen(true)}
        store={store}
      />

      <ShortcutsHelp open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
    </div>
  );
}
