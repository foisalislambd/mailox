import { useCallback, useEffect, useState } from "react";
import { AppRail } from "./components/AppRail";
import { CommandPalette } from "./components/CommandPalette";
import { LoginScreen } from "./components/LoginScreen";
import { AccessView } from "./components/admin/AccessView";
import { AdminLayout, type AdminSection } from "./components/admin/AdminLayout";
import { AliasesView } from "./components/admin/AliasesView";
import { AntiSpamView } from "./components/admin/AntiSpamView";
import { DomainsView } from "./components/admin/DomainsView";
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

  if (path === "/login") {
    return (
      <LoginScreen
        onSuccess={(target) => {
          navigate(target);
          store.notify("Signed in as foisal@foisal.org", "success");
        }}
      />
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
        store={store}
      >
        {section === "overview" && <OverviewView store={store} onNavigate={navigate} />}
        {section === "queue" && <QueueView store={store} />}
        {section === "quarantine" && <QuarantineView store={store} />}
        {section === "logs" && <LogsView store={store} />}
        {section === "domains" && <DomainsView store={store} />}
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
        onSignOut={() => navigate("/login")}
        onApiKeySaved={() => {
          void store.refreshLive();
          store.notify("API key saved & reconnected", "success");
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
        store={store}
      />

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
    </div>
  );
}
