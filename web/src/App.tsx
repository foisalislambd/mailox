import { useCallback, useEffect, useState } from "react";
import { AppRail } from "./components/AppRail";
import { CommandPalette } from "./components/CommandPalette";
import { LoginScreen } from "./components/LoginScreen";
import { AccessView } from "./components/admin/AccessView";
import { AdminLayout, type AdminSection } from "./components/admin/AdminLayout";
import { AliasesView } from "./components/admin/AliasesView";
import { AntiSpamView } from "./components/admin/AntiSpamView";
import { DomainsView } from "./components/admin/DomainsView";
import DnsView from "./components/admin/DnsView";
import { LogsView } from "./components/admin/LogsView";
import { MailboxesView } from "./components/admin/MailboxesView";
import { OverviewView } from "./components/admin/OverviewView";
import { QuarantineView } from "./components/admin/QuarantineView";
import { QueueView } from "./components/admin/QueueView";
import { RoutingView } from "./components/admin/RoutingView";
import { SystemView } from "./components/admin/SystemView";
import { TlsView } from "./components/admin/TlsView";
import { CalendarWorkspace } from "./components/calendar/CalendarWorkspace";
import { ContactsWorkspace } from "./components/contacts/ContactsWorkspace";
import { WebmailWorkspace } from "./components/webmail/WebmailWorkspace";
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
      return localStorage.getItem("mailox_theme") === "dark";
    } catch {
      return false;
    }
  });
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [composeDraftTo, setComposeDraftTo] = useState<string | null>(null);
  const [composeTrigger, setComposeTrigger] = useState(0);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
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
        e.preventDefault();
        setPaletteOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);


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

  const toastStack = (
    <>
      {/* Crisp Toast Stack */}
      {store.toasts.length > 0 && (
        <div className="fixed right-5 bottom-5 z-50 flex flex-col gap-2">
          {store.toasts.map((t) => (
            <div
              key={t.id}
              className={`rounded-lg border px-3.5 py-2 text-xs font-medium shadow-lg ${
                t.tone === "success"
                  ? "border-emerald-500/30 bg-[var(--bg-surface)] text-emerald-700 dark:text-emerald-300"
                  : t.tone === "error"
                  ? "border-rose-500/30 bg-[var(--bg-surface)] text-rose-700 dark:text-rose-300"
                  : "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)]"
              }`}
            >
              {t.text}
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
      <div className="flex min-h-screen items-center justify-center bg-[var(--bg-canvas)] text-sm text-[var(--text-secondary)]">
        Checking session…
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
      <div className="flex min-h-screen items-center justify-center bg-[var(--bg-canvas)] text-sm text-[var(--text-secondary)]">
        Signed in as {store.currentUser.username}…
      </div>
    );
  }

  const unreadCount = store.messages.filter((m) => m.folder === "inbox" && m.unread).length;
  const quarantineCount = store.quarantine.filter((q) => !q.released).length;

  const renderWorkspace = () => {
    if (path.startsWith("/webmail")) {
      return (
        <WebmailWorkspace
          store={store}
          composeDraftTo={composeDraftTo}
          onClearComposeDraftTo={() => setComposeDraftTo(null)}
          composeTrigger={composeTrigger}
        />
      );
    }
    if (path === "/calendar") {
      return <CalendarWorkspace store={store} />;
    }
    if (path === "/contacts") {
      return (
        <ContactsWorkspace
          store={store}
          onSendEmail={(email) => {
            setComposeDraftTo(email);
            navigate("/webmail");
          }}
        />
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
      </AdminLayout>
    );
  };

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)]">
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

      <div className="min-w-0 flex-1 overflow-hidden">{renderWorkspace()}</div>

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
