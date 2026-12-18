import { useEffect, useState } from "react";
import { KeyRound, LayoutDashboard, Mail, ShieldCheck } from "lucide-react";
import { AdminConsole, type AdminSection } from "./components/AdminConsole";
import { WebmailSuite } from "./components/WebmailSuite";
import { Badge, Button, Modal, StatusDot } from "./components/ui";
import { ensureCsrfToken, getStoredApiKey, mailoxApi, setStoredApiKey } from "./lib/api";

type TopMode = "admin" | "webmail";

function parseInitialRoute(): { mode: TopMode; section: AdminSection } {
  const path = window.location.pathname.toLowerCase();
  if (path.startsWith("/webmail")) {
    return { mode: "webmail", section: "overview" };
  }
  const seg = path.replace(/^\/admin\/?/, "").split("/")[0] as AdminSection;
  const valid: AdminSection[] = [
    "overview",
    "domains",
    "mailboxes",
    "aliases",
    "dkim",
    "quarantine",
    "mailq",
    "routing",
    "security",
  ];
  return { mode: "admin", section: valid.includes(seg) ? seg : "overview" };
}

export default function App() {
  const initial = parseInitialRoute();
  const [mode, setMode] = useState<TopMode>(initial.mode);
  const [section, setSection] = useState<AdminSection>(initial.section);
  const [apiKey, setApiKey] = useState<string>(() => getStoredApiKey());
  const [liveConnected, setLiveConnected] = useState<boolean>(false);
  const [authModal, setAuthModal] = useState<boolean>(false);
  const [keyInput, setKeyInput] = useState<string>(apiKey);
  const [toast, setToast] = useState<{ msg: string; tone: "ok" | "err" } | null>(null);

  const showToast = (msg: string, tone: "ok" | "err" = "ok") => {
    setToast({ msg, tone });
    setTimeout(() => setToast(null), 3200);
  };

  useEffect(() => {
    void ensureCsrfToken();
    mailoxApi
      .getHealth()
      .then(() => setLiveConnected(true))
      .catch(() => setLiveConnected(false));
  }, []);

  useEffect(() => {
    const onPop = () => {
      const next = parseInitialRoute();
      setMode(next.mode);
      setSection(next.section);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const navigate = (nextMode: TopMode, nextSection: AdminSection = section) => {
    setMode(nextMode);
    setSection(nextSection);
    const url = nextMode === "webmail" ? "/webmail" : nextSection === "overview" ? "/admin" : `/admin/${nextSection}`;
    if (window.location.pathname !== url) {
      window.history.pushState({}, "", url);
    }
  };

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-slate-950 text-slate-100">
      {/* Top Header */}
      <header className="flex h-14 shrink-0 items-center justify-between border-b border-slate-800/90 bg-slate-900/90 px-5 backdrop-blur-md">
        <div className="flex items-center gap-6">
          <button
            type="button"
            onClick={() => navigate("admin", "overview")}
            className="flex items-center gap-2.5 text-left"
          >
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-blue-500 to-indigo-600 shadow-md shadow-blue-500/20">
              <ShieldCheck className="h-4.5 w-4.5 text-white" />
            </div>
            <div>
              <span className="text-sm font-bold tracking-tight text-white">Mailox</span>
              <span className="ml-2 rounded bg-blue-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-blue-300">
                v0.1.0
              </span>
            </div>
          </button>

          <div className="flex items-center rounded-xl border border-slate-800 bg-slate-950/80 p-1">
            <button
              type="button"
              onClick={() => navigate("admin", section)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                mode === "admin"
                  ? "bg-blue-600 text-white shadow-sm"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              <LayoutDashboard className="h-3.5 w-3.5" /> Admin Console
            </button>
            <button
              type="button"
              onClick={() => navigate("webmail")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                mode === "webmail"
                  ? "bg-blue-600 text-white shadow-sm"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              <Mail className="h-3.5 w-3.5" /> Webmail &amp; DAV
            </button>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <Badge variant={liveConnected ? "emerald" : "amber"}>
            <StatusDot status={liveConnected ? "healthy" : "degraded"} />
            {liveConnected ? (apiKey ? "Live API · Authenticated" : "Live API · Preview") : "Preview Mode"}
          </Badge>

          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              setKeyInput(apiKey);
              setAuthModal(true);
            }}
          >
            <KeyRound className="h-3.5 w-3.5" />
            {apiKey ? "API Key Set" : "Sign In"}
          </Button>
        </div>
      </header>

      {/* Main View */}
      {mode === "admin" ? (
        <AdminConsole
          section={section}
          onSelectSection={(s) => navigate("admin", s)}
          liveConnected={liveConnected}
          apiKey={apiKey}
          onToast={showToast}
        />
      ) : (
        <WebmailSuite onToast={showToast} />
      )}

      {/* Auth Modal */}
      <Modal
        open={authModal}
        onClose={() => setAuthModal(false)}
        title="Connect Mailox Admin API"
        subtitle="Authenticate with your X-API-Key or Bootstrap API Key (sent with CSRF double-submit protection)"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setStoredApiKey(keyInput);
            setApiKey(keyInput.trim());
            setAuthModal(false);
            showToast(keyInput.trim() ? "API key saved — syncing live data" : "Switched to preview mode");
          }}
          className="space-y-4"
        >
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-300">API Key / Bearer Token</label>
            <input
              type="password"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-white placeholder-slate-500 focus:border-blue-500 focus:outline-none"
              placeholder="mx_bootstrap_..."
              value={keyInput}
              onChange={(e) => setKeyInput(e.target.value)}
            />
          </div>
          <div className="flex justify-between pt-2">
            <Button
              variant="danger"
              size="sm"
              onClick={() => {
                setStoredApiKey("");
                setApiKey("");
                setKeyInput("");
                setAuthModal(false);
                showToast("Cleared API key");
              }}
            >
              Clear Key
            </Button>
            <div className="flex gap-2">
              <Button variant="secondary" onClick={() => setAuthModal(false)}>Cancel</Button>
              <Button type="submit">Save &amp; Sync</Button>
            </div>
          </div>
        </form>
      </Modal>

      {/* Toast */}
      {toast && (
        <div
          className={`fixed right-5 bottom-5 z-50 rounded-xl border px-4 py-2.5 text-xs font-medium shadow-xl ${
            toast.tone === "err"
              ? "border-rose-500/40 bg-rose-950/90 text-rose-200"
              : "border-emerald-500/40 bg-slate-900/95 text-emerald-300"
          }`}
        >
          {toast.msg}
        </div>
      )}
    </div>
  );
}
