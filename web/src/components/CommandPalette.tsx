import { useEffect, useMemo, useState } from "react";
import {
  Activity,
  Calendar,
  FileText,
  Globe,
  Inbox,
  KeyRound,
  Lock,
  LogOut,
  Mail,
  Network,
  Moon,
  PenSquare,
  Route,
  Search,
  Server,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Sun,
  Users,
} from "lucide-react";
import type { MailoxStore } from "../lib/useMailoxData";

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  onNavigate: (path: string) => void;
  onCompose: () => void;
  dark: boolean;
  onToggleDark: () => void;
  onSignOut?: () => void;
  store: MailoxStore;
}

interface PaletteItem {
  id: string;
  group: string;
  label: string;
  hint?: string;
  icon: typeof Mail;
  action: () => void;
}

export function CommandPalette({
  open,
  onClose,
  onNavigate,
  onCompose,
  dark,
  onToggleDark,
  onSignOut,
  store,
}: CommandPaletteProps) {
  const [query, setQuery] = useState("");
  const [selectedIdx, setSelectedIdx] = useState(0);

  const items = useMemo<PaletteItem[]>(() => {
    const navItems: PaletteItem[] = [
      { id: "compose", group: "Quick Actions", label: "Compose new email", hint: "C", icon: PenSquare, action: () => { onNavigate("/webmail"); onCompose(); } },
      { id: "theme", group: "Quick Actions", label: dark ? "Switch to Light Mode" : "Switch to Dark Mode", icon: dark ? Sun : Moon, action: onToggleDark },
      { id: "webmail", group: "Productivity", label: "Webmail Inbox", hint: "/webmail", icon: Mail, action: () => onNavigate("/webmail") },
      { id: "calendar", group: "Productivity", label: "Calendar (CalDAV)", hint: "/calendar", icon: Calendar, action: () => onNavigate("/calendar") },
      { id: "contacts", group: "Productivity", label: "Contacts (CardDAV)", hint: "/contacts", icon: Users, action: () => onNavigate("/contacts") },
      { id: "admin-overview", group: "Admin Console", label: "Monitor · Overview", hint: "/admin/overview", icon: Activity, action: () => onNavigate("/admin/overview") },
      { id: "admin-queue", group: "Admin Console", label: "Monitor · Mail Queue", hint: `${store.mailq.length} queued`, icon: Inbox, action: () => onNavigate("/admin/queue") },
      { id: "admin-quarantine", group: "Admin Console", label: "Monitor · Quarantine", hint: `${store.quarantine.length} held`, icon: ShieldAlert, action: () => onNavigate("/admin/quarantine") },
      { id: "admin-logs", group: "Admin Console", label: "Monitor · Logs", hint: "/admin/logs", icon: FileText, action: () => onNavigate("/admin/logs") },
      { id: "admin-domains", group: "Admin Console", label: "Directory · Domains", hint: `${store.domains.length} domains`, icon: Globe, action: () => onNavigate("/admin/domains") },
      { id: "admin-dns", group: "Admin Console", label: "Directory · DNS Records", hint: "/admin/dns", icon: Network, action: () => onNavigate("/admin/dns") },
      { id: "admin-mailboxes", group: "Admin Console", label: "Directory · Mailboxes", hint: `${store.mailboxes.length} accounts`, icon: Users, action: () => onNavigate("/admin/mailboxes") },
      { id: "admin-aliases", group: "Admin Console", label: "Directory · Aliases & Forwarding", hint: `${store.aliases.length} rules`, icon: Route, action: () => onNavigate("/admin/aliases") },
      { id: "admin-routing", group: "Admin Console", label: "Routing & Relays", hint: "/admin/routing", icon: Sliders, action: () => onNavigate("/admin/routing") },
      { id: "admin-antispam", group: "Admin Console", label: "Anti-Spam & MxShield", hint: "/admin/antispam", icon: ShieldCheck, action: () => onNavigate("/admin/antispam") },
      { id: "admin-tls", group: "Admin Console", label: "TLS & Certificates", hint: "/admin/tls", icon: Lock, action: () => onNavigate("/admin/tls") },
      { id: "admin-access", group: "Admin Console", label: "Access, RBAC & API", hint: "/admin/access", icon: KeyRound, action: () => onNavigate("/admin/access") },
      { id: "admin-system", group: "Admin Console", label: "System & Client Setup", hint: "/admin/system", icon: Server, action: () => onNavigate("/admin/system") },
      ...(onSignOut
        ? [
            {
              id: "sign-out",
              group: "Account",
              label: store.currentUser
                ? `Sign out (${store.currentUser.username})`
                : "Sign out",
              icon: LogOut,
              action: onSignOut,
            },
          ]
        : []),
    ];

    const domainItems: PaletteItem[] = store.domains.map((d) => ({
      id: `dom-${d.domain}`,
      group: "Domains",
      label: d.domain,
      hint: d.backup_mx ? "Backup MX" : "Primary Domain",
      icon: Globe,
      action: () => onNavigate("/admin/domains"),
    }));

    const mbItems: PaletteItem[] = store.mailboxes.map((m) => ({
      id: `mb-${m.username}`,
      group: "Mailboxes",
      label: m.username,
      hint: m.display_name,
      icon: Mail,
      action: () => onNavigate("/admin/mailboxes"),
    }));

    const all = [...navItems, ...domainItems, ...mbItems];
    const q = query.trim().toLowerCase();
    if (!q) return all.slice(0, 14);
    return all.filter(
      (i) =>
        i.label.toLowerCase().includes(q) ||
        i.group.toLowerCase().includes(q) ||
        (i.hint?.toLowerCase().includes(q) ?? false)
    );
  }, [query, dark, onCompose, onNavigate, onToggleDark, onSignOut, store.currentUser, store.domains, store.mailboxes, store.aliases.length, store.mailq.length, store.quarantine.length]);

  useEffect(() => {
    setSelectedIdx(0);
  }, [query, open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        setSelectedIdx((i) => (items.length ? (i + 1) % items.length : 0));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setSelectedIdx((i) => (items.length ? (i - 1 + items.length) % items.length : 0));
      } else if (e.key === "Enter" && items[selectedIdx]) {
        e.preventDefault();
        items[selectedIdx].action();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, items, selectedIdx, onClose]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 pt-[12vh] backdrop-blur-[2px]" onClick={onClose}>
      <div
        className="w-full max-w-lg overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2.5 border-b border-[var(--border-hairline)] px-4 py-3">
          <Search className="h-4 w-4 text-[var(--text-muted)]" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to page, domain, or action..."
            className="w-full bg-transparent text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none"
          />
          <kbd className="rounded border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)]">
            ESC
          </kbd>
        </div>

        <div className="max-h-80 overflow-y-auto p-1.5">
          {items.length === 0 ? (
            <div className="py-8 text-center text-xs text-[var(--text-muted)]">
              No matching views, domains, or mailboxes.
            </div>
          ) : (
            items.map((item, idx) => {
              const Icon = item.icon;
              const active = idx === selectedIdx;
              return (
                <button
                  key={item.id}
                  type="button"
                  onMouseEnter={() => setSelectedIdx(idx)}
                  onClick={() => {
                    item.action();
                    onClose();
                  }}
                  className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm transition-colors ${
                    active
                      ? "bg-[var(--accent-soft)] text-[var(--accent-text)]"
                      : "text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Icon className="h-4 w-4 shrink-0 opacity-75" />
                    <span className="truncate font-medium">{item.label}</span>
                    <span className="text-[11px] text-[var(--text-muted)]">{item.group}</span>
                  </span>
                  {item.hint && (
                    <span className="ml-2 shrink-0 font-mono text-[11px] text-[var(--text-muted)]">
                      {item.hint}
                    </span>
                  )}
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
