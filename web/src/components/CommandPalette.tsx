import { useEffect, useMemo, useRef, useState } from "react";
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
  SearchX,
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
  const listRef = useRef<HTMLDivElement>(null);

  const items = useMemo<PaletteItem[]>(() => {
    const navItems: PaletteItem[] = [
      { id: "compose", group: "Actions", label: "Compose email", hint: "C", icon: PenSquare, action: () => { onNavigate("/webmail"); onCompose(); } },
      { id: "theme", group: "Actions", label: dark ? "Light mode" : "Dark mode", icon: dark ? Sun : Moon, action: onToggleDark },
      { id: "webmail", group: "Apps", label: "Webmail", hint: "/webmail", icon: Mail, action: () => onNavigate("/webmail") },
      { id: "calendar", group: "Apps", label: "Calendar", hint: "/calendar", icon: Calendar, action: () => onNavigate("/calendar") },
      { id: "contacts", group: "Apps", label: "Contacts", hint: "/contacts", icon: Users, action: () => onNavigate("/contacts") },
      { id: "admin-overview", group: "Admin", label: "Overview", hint: "/admin/overview", icon: Activity, action: () => onNavigate("/admin/overview") },
      { id: "admin-queue", group: "Admin", label: "Queue", hint: `${store.mailq.length} queued`, icon: Inbox, action: () => onNavigate("/admin/queue") },
      { id: "admin-quarantine", group: "Admin", label: "Quarantine", hint: `${store.quarantine.length} held`, icon: ShieldAlert, action: () => onNavigate("/admin/quarantine") },
      { id: "admin-logs", group: "Admin", label: "Logs", hint: "/admin/logs", icon: FileText, action: () => onNavigate("/admin/logs") },
      { id: "admin-domains", group: "Admin", label: "Domains", hint: `${store.domains.length} domains`, icon: Globe, action: () => onNavigate("/admin/domains") },
      { id: "admin-dns", group: "Admin", label: "DNS Records", hint: "/admin/dns", icon: Network, action: () => onNavigate("/admin/dns") },
      { id: "admin-mailboxes", group: "Admin", label: "Mailboxes", hint: `${store.mailboxes.length} accounts`, icon: Users, action: () => onNavigate("/admin/mailboxes") },
      { id: "admin-aliases", group: "Admin", label: "Aliases", hint: `${store.aliases.length} rules`, icon: Route, action: () => onNavigate("/admin/aliases") },
      { id: "admin-routing", group: "Admin", label: "Routing", hint: "/admin/routing", icon: Sliders, action: () => onNavigate("/admin/routing") },
      { id: "admin-antispam", group: "Admin", label: "Anti-Spam", hint: "/admin/antispam", icon: ShieldCheck, action: () => onNavigate("/admin/antispam") },
      { id: "admin-tls", group: "Admin", label: "TLS", hint: "/admin/tls", icon: Lock, action: () => onNavigate("/admin/tls") },
      { id: "admin-access", group: "Admin", label: "Access", hint: "/admin/access", icon: KeyRound, action: () => onNavigate("/admin/access") },
      { id: "admin-system", group: "Admin", label: "System", hint: "/admin/system", icon: Server, action: () => onNavigate("/admin/system") },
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
      hint: d.backup_mx ? "Backup MX" : "Primary",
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
    if (!open) setQuery("");
  }, [open]);

  useEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>(`[data-idx="${selectedIdx}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [selectedIdx]);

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
    <div
      className="mx-fade fixed inset-0 z-50 flex items-start justify-center bg-black/40 px-3 pt-[8vh] backdrop-blur-[2px] sm:pt-[12vh]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        className="mx-pop w-full max-w-lg overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex min-h-12 items-center gap-2.5 border-b border-[var(--border-hairline)] px-4">
          <Search className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search pages, domains, actions…"
            aria-label="Search commands"
            className="min-w-0 flex-1 bg-transparent text-base text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)] sm:text-sm"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close command palette"
            className="shrink-0 rounded border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          >
            ESC
          </button>
        </div>

        <div ref={listRef} role="listbox" aria-label="Commands" className="max-h-[55dvh] overflow-y-auto p-1.5 sm:max-h-80">
          {items.length === 0 ? (
            <div className="px-4 py-10 text-center text-[13px] text-[var(--text-muted)]">
              <SearchX className="mx-auto mb-2 h-5 w-5 opacity-50" />
              No results for “{query.trim()}”.
            </div>
          ) : (
            items.map((item, idx) => {
              const Icon = item.icon;
              const active = idx === selectedIdx;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="option"
                  aria-selected={active}
                  data-idx={idx}
                  onMouseEnter={() => setSelectedIdx(idx)}
                  onClick={() => {
                    item.action();
                    onClose();
                  }}
                  className={`flex min-h-11 w-full items-center justify-between gap-2 rounded-lg px-3 text-left text-sm ${
                    active
                      ? "bg-[var(--accent-soft)] text-[var(--accent-text)]"
                      : "text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <Icon className="h-4 w-4 shrink-0 opacity-75" />
                    <span className="truncate font-medium">{item.label}</span>
                    <span className="hidden shrink-0 text-[11px] text-[var(--text-muted)] sm:inline">
                      {item.group}
                    </span>
                  </span>
                  {item.hint && (
                    <span className="max-w-[40%] shrink-0 truncate font-mono text-[11px] text-[var(--text-muted)]">
                      {item.hint}
                    </span>
                  )}
                </button>
              );
            })
          )}
        </div>

        <div className="hidden items-center gap-4 border-t border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-4 py-2 text-[11px] text-[var(--text-muted)] sm:flex">
          <span>↑↓ Navigate</span>
          <span>Enter Open</span>
          <span>Esc Close</span>
        </div>
      </div>
    </div>
  );
}
