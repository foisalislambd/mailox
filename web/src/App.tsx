import { useEffect, useState } from "react";
import { AdminConsole, type AdminTab } from "./components/AdminConsole";
import { WebmailSuite } from "./components/WebmailSuite";
import { ZenToastProvider } from "./zenpanel/components";
import { ZenThemeProvider } from "./zenpanel/theme";

type Mode = "admin" | "webmail";

function resolveRoute(): { mode: Mode; tab: AdminTab } {
  const path = window.location.pathname.toLowerCase();
  if (path.startsWith("/webmail")) {
    return { mode: "webmail", tab: "overview" };
  }
  const seg = path.replace(/^\/admin\/?/, "").split("/")[0] as AdminTab;
  const validTabs: AdminTab[] = [
    "overview",
    "domains",
    "mailboxes",
    "aliases",
    "dkim",
    "quarantine",
    "queue",
    "routing",
    "security",
  ];
  return {
    mode: "admin",
    tab: validTabs.includes(seg) ? seg : "overview",
  };
}

export function App() {
  const [route, setRoute] = useState(resolveRoute);

  useEffect(() => {
    const onPop = () => setRoute(resolveRoute());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const navigate = (path: string) => {
    window.history.pushState({}, "", path);
    setRoute(resolveRoute());
  };

  return (
    <ZenThemeProvider>
      <ZenToastProvider>
        {route.mode === "webmail" ? (
          <WebmailSuite onOpenAdmin={() => navigate("/admin")} />
        ) : (
          <AdminConsole
            key={route.tab}
            initialTab={route.tab}
            onOpenWebmail={() => navigate("/webmail")}
          />
        )}
      </ZenToastProvider>
    </ZenThemeProvider>
  );
}

export default App;
