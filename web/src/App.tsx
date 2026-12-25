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
import { AlertCircle, CheckCircle2, Info, Loader2, X } from "lucide-react";
import { MailoxLogo } from "./components/MailoxLogo";
import { AppRail } from "./components/AppRail";
import { CommandPalette } from "./components/CommandPalette";
import { LoginScreen } from "./components/LoginScreen";
import { AdminLayout, type AdminSection } from "./components/admin/AdminLayout";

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
  return (
    <div role="status" aria-label="Loading" className="mx-auto w-full max-w-[1320px] space-y-3 p-4 sm:p-5 lg:p-6">
      <div className="mx-skeleton h-7 w-48" />
      <div className="mx-skeleton h-24 w-full" />
      <div className="mx-skeleton h-24 w-full" />
    </div>
  );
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
  const clean = raw.replace(/\/+$/, "") || "/";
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
  const [composeDraftTo, setComposeDraftTo] = useState<string | null>(null);
  const [composeTrigger, setComposeTrigger] = useState(0);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    document.documentElement.style.colorScheme = dark ? "dark" : "light";
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute("content", dark ? "#0c111d" : "#f9fafb");
    try {
      localStorage.setItem("mailox_theme", dark ? "dark" : "light");
    } catch {
      // ignore
    }
  }, [dark]);

  const navigate = useCallback((next: string) => {
    const target = normalizePath(next);
    setPath(target);
    if (window.location.pathname !== target) {
      window.history.pushState({}, "", target);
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
      // "C" composes (the hint shown in the command palette), unless the
      // user is typing or a dialog/palette is open.
      if (
        e.key.toLowerCase() === "c" &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        !paletteOpen &&
        store.currentUser
      ) {
        const el = document.activeElement as HTMLElement | null;
        const typing =
          el instanceof HTMLInputElement ||
          el instanceof HTMLTextAreaElement ||
          el instanceof HTMLSelectElement ||
          el?.isContentEditable;
        if (typing || el?.closest('[role="dialog"]')) return;
        e.preventDefault();
        navigate("/webmail");
        setComposeTrigger((n) => n + 1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paletteOpen, store.currentUser, navigate]);


  // Keep the tab title in sync with the route (ZenPanel useDocumentTitle).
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
    const label =
      titles[path] ??
      (section
        ? section === "dns"
          ? "DNS Records"
          : section === "antispam"
            ? "Anti-Spam"
            : section === "tls"
              ? "TLS"
              : section.charAt(0).toUpperCase() + section.slice(1)
        : null);
    document.title = label ? `${label} · Mailox` : "Mailox — Mail & Server Operations";
  }, [path]);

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

  const visibleToasts = store.toasts.filter((t) => !dismissedToasts.has(t.id));
  const toastStack = (
    <>
      {/* Toasts: full-width above the mobile bottom nav, bottom-right on md+
          (the bottom nav itself runs until md, so sm overlapped it). */}
      {visibleToasts.length > 0 && (
        <div className="mx-no-print pointer-events-none fixed inset-x-3 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-[70] flex flex-col gap-2 md:inset-x-auto md:right-5 md:bottom-5 md:w-[22.5rem] md:max-w-[calc(100vw-2.5rem)]">
          {visibleToasts.map((t) => (
            <div
              key={t.id}
              role={t.tone === "error" ? "alert" : "status"}
              className={`mx-toast pointer-events-auto flex items-start gap-2 rounded-xl border bg-[var(--bg-surface)] px-3.5 py-2.5 text-[13px] font-medium break-words shadow-lg ${
                t.tone === "success"
                  ? "border-emerald-500/30 text-emerald-700 dark:text-emerald-300"
                  : t.tone === "error"
                  ? "border-rose-500/30 text-rose-700 dark:text-rose-300"
                  : "border-[var(--border-hairline)] text-[var(--text-primary)]"
              }`}
            >
              {t.tone === "success" ? (
                <CheckCircle2 className="mt-px h-4 w-4 shrink-0" aria-hidden="true" />
              ) : t.tone === "error" ? (
                <AlertCircle className="mt-px h-4 w-4 shrink-0" aria-hidden="true" />
              ) : (
                <Info className="mt-px h-4 w-4 shrink-0" aria-hidden="true" />
              )}
              <span className="min-w-0 flex-1">{t.text}</span>
              <button
                type="button"
                aria-label="Dismiss notification"
                onClick={() =>
                  setDismissedToasts((prev) => new Set(prev).add(t.id))
                }
                className="-my-1 -mr-1.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg opacity-70 hover:bg-[var(--bg-hover)] hover:opacity-100"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          ))}
        </div>
      )}
    </>
  );

  // Route guard: nothing renders until the session check finishes, and
  // unauthenticated visitors always get the login screen.
  if (!store.authChecked) {
    return (
      <div
        role="status"
        className="flex min-h-dvh flex-col items-center justify-center gap-3 bg-[var(--bg-canvas)] text-sm text-[var(--text-secondary)]"
      >
        <MailoxLogo size={36} decorative />
        <span className="flex items-center gap-2">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          Checking session…
        </span>
      </div>
    );
  }

  if (!store.currentUser) {
    return (
      <>
        <LoginScreen onSuccess={handleLoginSuccess} />
        {toastStack}
      </>
    );
  }

  if (path === "/login") {
    return (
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
        onSignOut={() => void handleSignOut()}
        store={store}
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

  return (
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
        dark={dark}
        onToggleDark={() => setDark((d) => !d)}
        onOpenPalette={() => setPaletteOpen(true)}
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

      <div
        id="app-main"
        tabIndex={-1}
        className="min-w-0 flex-1 overflow-hidden pb-[calc(3.75rem+env(safe-area-inset-bottom))] outline-none md:pb-0"
      >
        <RouteErrorBoundary resetKey={path}>{renderWorkspace()}</RouteErrorBoundary>
      </div>

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onNavigate={navigate}
        onCompose={() => setComposeTrigger((n) => n + 1)}
        dark={dark}
        onToggleDark={() => setDark((d) => !d)}
        onSignOut={() => void handleSignOut()}
        store={store}
      />

      {toastStack}
    </div>
  );
}
