import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  Activity,
  Calendar,
  CornerDownLeft,
  FileText,
  Globe,
  Inbox,
  KeyRound,
  Eye,
  Keyboard,
  Lock,
  LogOut,
  Mail,
  Moon,
  Network,
  PenSquare,
  Plus,
  PlusCircle,
  Route,
  Search,
  SearchX,
  Server,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Sun,
  Users,
  Wand2,
} from "lucide-react";
import type { MailoxStore } from "../lib/useMailoxData";
import { isAdminUser } from "../types/api";
import { isImpersonating, useConfirm, useToast } from "./shared";

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  onNavigate: (path: string) => void;
  onCompose: () => void;
  dark: boolean;
  onToggleDark: () => void;
  onSignOut?: () => void;
  /** Start admin login-as for a mailbox email (App owns the API call). */
  onImpersonate?: (email: string) => void;
  onOpenShortcuts?: () => void;
  store: MailoxStore;
}

interface PaletteItem {
  id: string;
  group: string;
  label: string;
  hint?: string;
  /** Extra search terms (synonyms) that should match this item. */
  keywords?: string;
  icon: typeof Mail;
  action: () => void;
}

const MAX_RESULTS = 50;

/** Lower is better; -1 means no match. Every query token must match. */
function score(item: PaletteItem, tokens: string[]): number {
  const label = item.label.toLowerCase();
  const haystack = `${label} ${item.group.toLowerCase()} ${item.hint?.toLowerCase() ?? ""} ${item.keywords ?? ""}`;
  let total = 0;
  for (const token of tokens) {
    if (label === token) total += 0;
    else if (label.startsWith(token)) total += 1;
    else if (label.split(/[\s@._-]+/).some((word) => word.startsWith(token))) total += 2;
    else if (label.includes(token)) total += 3;
    else if (haystack.includes(token)) total += 4;
    else return -1;
  }
  return total;
}

function Highlight({ label, query }: { label: string; query: string }) {
  const q = query.trim().toLowerCase();
  const idx = q ? label.toLowerCase().indexOf(q) : -1;
  if (idx < 0) return <>{label}</>;
  return (
    <>
      {label.slice(0, idx)}
      <mark className="bg-transparent font-bold text-[var(--accent-text)] underline decoration-2 underline-offset-2">
        {label.slice(idx, idx + q.length)}
      </mark>
      {label.slice(idx + q.length)}
    </>
  );
}

export function CommandPalette({
  open,
  onClose,
  onNavigate,
  onCompose,
  dark,
  onToggleDark,
  onSignOut,
  onImpersonate,
  onOpenShortcuts,
  store,
}: CommandPaletteProps) {
  const confirm = useConfirm();
  const toast = useToast();
  const [query, setQuery] = useState("");
  const [selectedIdx, setSelectedIdx] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const listId = useId().replace(/[^a-zA-Z0-9]/g, "");
  const isAdmin = isAdminUser(store.currentUser);

  // Create-form deep link: navigate, publish the intent for views that
  // listen (event + sessionStorage), and bridge-click the view's existing
  // Add button until they do. See components/shared/README.md.
  const openCreate = (kind: "mailbox" | "domain" | "setup") => {
    const path =
      kind === "mailbox"
        ? "/admin/mailboxes?new=1"
        : kind === "domain"
          ? "/admin/domains?new=1"
          : "/admin/overview?setup=1";
    const buttonLabel =
      kind === "mailbox" ? "Add Mailbox" : kind === "domain" ? "Add" : "Set up mail";
    try {
      sessionStorage.setItem("mailox_create_intent", kind);
    } catch {
      // storage unavailable; the event + bridge click still work
    }
    onNavigate(path);
    window.setTimeout(() => {
      window.dispatchEvent(new CustomEvent("mailox:create", { detail: { kind } }));
    }, 50);
    let tries = 0;
    const timer = window.setInterval(() => {
      tries += 1;
      const btn = [...document.querySelectorAll<HTMLButtonElement>("#admin-main button")].find(
        (b) => b.textContent?.trim() === buttonLabel
      );
      if (btn) {
        window.clearInterval(timer);
        if (btn.disabled) {
          toast.push(
            kind === "mailbox"
              ? "Create a domain first, then add a mailbox."
              : "That form isn't available right now.",
            { tone: "error" }
          );
        } else {
          btn.click();
        }
      } else if (tries >= 30) {
        window.clearInterval(timer);
      }
    }, 100);
  };

  const loginAs = (email: string) => {
    // Close first so the confirm dialog isn't stacked on the palette.
    onClose();
    void (async () => {
      const ok = await confirm({
        title: `Log in as ${email}?`,
        message:
          "You'll see their webmail, calendar and contacts exactly as they do. " +
          "An amber banner stays on screen; use “Back to admin” to return.",
        confirmLabel: "Log in as user",
      });
      if (ok) onImpersonate?.(email);
    })();
  };

  const { items, totalMatches } = useMemo<{ items: PaletteItem[]; totalMatches: number }>(() => {
    const navItems: PaletteItem[] = [
      { id: "compose", group: "Actions", label: "Compose email", hint: "C", keywords: "write new message send", icon: PenSquare, action: () => { onNavigate("/webmail"); onCompose(); } },
      { id: "theme", group: "Actions", label: dark ? "Light mode" : "Dark mode", keywords: "theme appearance night day", icon: dark ? Sun : Moon, action: onToggleDark },
      ...(onOpenShortcuts
        ? [{ id: "shortcuts", group: "Actions", label: "Keyboard shortcuts", hint: "?", keywords: "help keys hotkeys shortcut", icon: Keyboard, action: onOpenShortcuts }]
        : []),
      { id: "webmail", group: "Apps", label: "Webmail", keywords: "inbox mail messages", icon: Mail, action: () => onNavigate("/webmail") },
      { id: "calendar", group: "Apps", label: "Calendar", keywords: "events schedule caldav", icon: Calendar, action: () => onNavigate("/calendar") },
      { id: "contacts", group: "Apps", label: "Contacts", keywords: "address book people carddav", icon: Users, action: () => onNavigate("/contacts") },
    ];

    // Admin destinations (and domain/mailbox records) are only offered to
    // admins; mailbox users previously saw them and landed on a dead console.
    const adminItems: PaletteItem[] = isAdmin
      ? [
          { id: "create-mailbox", group: "Create", label: "Create mailbox", keywords: "new add user account email address", icon: PlusCircle, action: () => openCreate("mailbox") },
          { id: "create-domain", group: "Create", label: "Create domain", keywords: "new add domain setup wizard", icon: Plus, action: () => openCreate("domain") },
          { id: "setup-wizard", group: "Create", label: "Setup wizard — set up mail", keywords: "setup wizard onboarding get started dns records mx spf dkim dmarc", icon: Wand2, action: () => openCreate("setup") },
          { id: "dns-setup", group: "Create", label: "Check DNS setup", keywords: "dns setup wizard records mx spf dkim dmarc ptr verify", icon: Network, action: () => onNavigate("/admin/dns") },
          { id: "admin-overview", group: "Admin", label: "Overview", keywords: "dashboard home stats", icon: Activity, action: () => onNavigate("/admin/overview") },
          { id: "admin-queue", group: "Admin", label: "Queue", hint: `${store.mailq.length} queued`, keywords: "mailq deferred pending delivery", icon: Inbox, action: () => onNavigate("/admin/queue") },
          { id: "admin-quarantine", group: "Admin", label: "Quarantine", hint: `${store.quarantine.length} held`, keywords: "spam virus held release", icon: ShieldAlert, action: () => onNavigate("/admin/quarantine") },
          { id: "admin-logs", group: "Admin", label: "Logs", keywords: "audit history events", icon: FileText, action: () => onNavigate("/admin/logs") },
          { id: "admin-domains", group: "Admin", label: "Domains", hint: `${store.domains.length} domains`, keywords: "dkim domain add", icon: Globe, action: () => onNavigate("/admin/domains") },
          { id: "admin-dns", group: "Admin", label: "DNS Records", keywords: "spf dkim dmarc mx txt ptr records", icon: Network, action: () => onNavigate("/admin/dns") },
          { id: "admin-mailboxes", group: "Admin", label: "Mailboxes", hint: `${store.mailboxes.length} accounts`, keywords: "users accounts password quota", icon: Users, action: () => onNavigate("/admin/mailboxes") },
          { id: "admin-aliases", group: "Admin", label: "Aliases", hint: `${store.aliases.length} rules`, keywords: "forward redirect catch-all", icon: Route, action: () => onNavigate("/admin/aliases") },
          { id: "admin-routing", group: "Admin", label: "Routing", keywords: "relay transport forwarding rules", icon: Sliders, action: () => onNavigate("/admin/routing") },
          { id: "admin-antispam", group: "Admin", label: "Anti-Spam", keywords: "rspamd spam filter greylist", icon: ShieldCheck, action: () => onNavigate("/admin/antispam") },
          { id: "admin-tls", group: "Admin", label: "TLS", keywords: "certificate ssl https letsencrypt cert", icon: Lock, action: () => onNavigate("/admin/tls") },
          { id: "admin-access", group: "Admin", label: "Access", keywords: "api key password login security 2fa", icon: KeyRound, action: () => onNavigate("/admin/access") },
          { id: "admin-system", group: "Admin", label: "System", keywords: "server health storage backup version", icon: Server, action: () => onNavigate("/admin/system") },
        ]
      : [];

    const accountItems: PaletteItem[] = onSignOut
      ? [
          {
            id: "sign-out",
            group: "Account",
            label: store.currentUser
              ? `Sign out (${store.currentUser.username})`
              : "Sign out",
            keywords: "logout exit",
            icon: LogOut,
            action: onSignOut,
          },
        ]
      : [];

    const domainItems: PaletteItem[] = isAdmin
      ? store.domains.map((d) => ({
          id: `dom-${d.domain}`,
          group: "Domains",
          label: d.domain,
          hint: d.backup_mx ? "Backup MX" : "Primary",
          icon: Globe,
          action: () => onNavigate("/admin/domains"),
        }))
      : [];

    const mbItems: PaletteItem[] = isAdmin
      ? store.mailboxes.map((m) => ({
          id: `mb-${m.username}`,
          group: "Mailboxes",
          label: m.username,
          hint: m.display_name,
          icon: Mail,
          action: () => onNavigate("/admin/mailboxes"),
        }))
      : [];

    // Login-as search: type a mailbox address, pick "Login as …".
    const loginAsItems: PaletteItem[] =
      isAdmin && onImpersonate && !isImpersonating(store.currentUser)
        ? store.mailboxes
            .filter((m) => m.active)
            .map((m) => ({
              id: `login-as-${m.username}`,
              group: "Login as",
              label: `Login as ${m.username}`,
              hint: m.display_name || "view as user",
              keywords: `impersonate view as login ${m.username} ${m.display_name}`,
              icon: Eye,
              action: () => loginAs(m.username),
            }))
        : [];

    const all = [...navItems, ...adminItems, ...accountItems, ...domainItems, ...mbItems, ...loginAsItems];
    const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (tokens.length === 0) {
      const initial = [...navItems, ...adminItems].slice(0, 14);
      return { items: initial, totalMatches: initial.length };
    }
    const ranked = all
      .map((item, order) => ({ item, order, s: score(item, tokens) }))
      .filter((r) => r.s >= 0)
      .sort((a, b) => a.s - b.s || a.order - b.order);
    return {
      items: ranked.slice(0, MAX_RESULTS).map((r) => r.item),
      totalMatches: ranked.length,
    };
    // openCreate/loginAs close over onNavigate/confirm/toast/onClose, all
    // stable or listed here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, dark, isAdmin, onCompose, onNavigate, onToggleDark, onSignOut, onImpersonate, onOpenShortcuts, onClose, confirm, toast, store.currentUser, store.domains, store.mailboxes, store.aliases.length, store.mailq.length, store.quarantine.length]);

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

  // Focus the input on open and restore focus to the trigger on close
  // (ZenPanel dialog behavior). Open-only effect: keyed on `open` alone so
  // arrow-key re-renders don't re-capture the trigger.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    if (!open) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    inputRef.current?.focus();
    inputRef.current?.select();
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
      if (previouslyFocused?.isConnected) previouslyFocused.focus?.();
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
      } else if (e.key === "Tab") {
        // Options are tabIndex=-1 (combobox pattern); Tab cycles between the
        // search input and the ESC button only.
        const panel = panelRef.current;
        if (!panel) return;
        const nodes = [
          ...panel.querySelectorAll<HTMLElement>(
            'button:not([disabled]):not([tabindex="-1"]), input:not([disabled])'
          ),
        ];
        if (nodes.length === 0) return;
        const first = nodes[0];
        const last = nodes[nodes.length - 1];
        const active = document.activeElement;
        if (!active || !panel.contains(active)) {
          e.preventDefault();
          (e.shiftKey ? last : first).focus();
        } else if (e.shiftKey && active === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && active === last) {
          e.preventDefault();
          first.focus();
        }
      } else if (e.key === "ArrowDown" || (e.ctrlKey && e.key.toLowerCase() === "n")) {
        e.preventDefault();
        setSelectedIdx((i) => (items.length ? (i + 1) % items.length : 0));
      } else if (e.key === "ArrowUp" || (e.ctrlKey && e.key.toLowerCase() === "p")) {
        e.preventDefault();
        setSelectedIdx((i) => (items.length ? (i - 1 + items.length) % items.length : 0));
      } else if (e.key === "Home") {
        e.preventDefault();
        setSelectedIdx(0);
      } else if (e.key === "End") {
        e.preventDefault();
        setSelectedIdx(Math.max(0, items.length - 1));
      } else if (e.key === "PageDown") {
        e.preventDefault();
        setSelectedIdx((i) => Math.min(items.length - 1, i + 8));
      } else if (e.key === "PageUp") {
        e.preventDefault();
        setSelectedIdx((i) => Math.max(0, i - 8));
      } else if (e.key === "Enter" && items[selectedIdx]) {
        e.preventDefault();
        items[selectedIdx].action();
        onCloseRef.current();
      }
    };
    // Capture phase so Escape closes the palette, not a drawer beneath it.
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, items, selectedIdx]);

  if (!open) return null;

  const activeId = items[selectedIdx] ? `${listId}-opt-${selectedIdx}` : undefined;
  let lastGroup = "";

  return (
    <div
      className="mx-fade mx-overlay mx-no-print fixed inset-0 z-[60] flex items-start justify-center px-3 pt-[8vh] sm:pt-[12vh]"
      onClick={onClose}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        className="mx-pop mx-dialog w-full max-w-xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex min-h-14 items-center gap-2.5 border-b border-[var(--border-hairline)] px-3.5">
          <Search className="h-5 w-5 shrink-0 text-[var(--text-muted)]" aria-hidden="true" />
          <input
            ref={inputRef}
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={isAdmin ? "Search pages, actions, or “login as …”" : "Search pages and actions…"}
            role="combobox"
            aria-expanded="true"
            aria-controls={`${listId}-listbox`}
            aria-activedescendant={activeId}
            aria-autocomplete="list"
            aria-label="Search commands"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            className="min-w-0 flex-1 bg-transparent text-base text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)] sm:text-sm"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close command palette"
            className="flex min-h-7 shrink-0 items-center rounded-md border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2 font-mono text-[10px] font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          >
            ESC
          </button>
        </div>

        <p className="sr-only" aria-live="polite">
          {items.length === 0
            ? "No results"
            : `${totalMatches} result${totalMatches === 1 ? "" : "s"}`}
        </p>

        <div
          ref={listRef}
          id={`${listId}-listbox`}
          role="listbox"
          aria-label="Commands"
          className="mx-scroll max-h-[55dvh] p-1.5 sm:max-h-[min(60dvh,420px)]"
        >
          {items.length === 0 ? (
            <div className="px-4 py-8 text-center text-[13px] text-[var(--text-muted)]">
              <SearchX className="mx-auto mb-2 h-5 w-5 opacity-50" aria-hidden="true" />
              <p>
                No results for “{query.trim()}”.
              </p>
              <p className="mt-1 text-xs">
                Try “domains”, “queue” or “dns”.
              </p>
              <button
                type="button"
                onClick={() => {
                  setQuery("");
                  inputRef.current?.focus();
                }}
                className="mx-btn mx-btn-outline mt-3"
              >
                Clear search
              </button>
            </div>
          ) : (
            items.map((item, idx) => {
              const Icon = item.icon;
              const active = idx === selectedIdx;
              const showGroup = item.group !== lastGroup;
              lastGroup = item.group;
              return (
                <div key={item.id}>
                  {showGroup && (
                    <div
                      aria-hidden="true"
                      className={`px-2.5 pb-1 text-[11px] font-semibold tracking-wider text-[var(--text-muted)] uppercase ${idx === 0 ? "pt-1" : "pt-2.5"}`}
                    >
                      {item.group}
                    </div>
                  )}
                  <button
                    type="button"
                    role="option"
                    id={`${listId}-opt-${idx}`}
                    aria-selected={active}
                    tabIndex={-1}
                    data-idx={idx}
                    onMouseMove={() => setSelectedIdx(idx)}
                    onClick={() => {
                      item.action();
                      onClose();
                    }}
                    className={`flex min-h-10 w-full items-center justify-between gap-2 rounded-lg px-2.5 text-left text-[13px] ${
                      active
                        ? "bg-[var(--accent-soft)] text-[var(--accent-text)]"
                        : "text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <Icon className="h-4 w-4 shrink-0 opacity-75" aria-hidden="true" />
                      <span className="truncate font-medium">
                        <Highlight label={item.label} query={query} />
                      </span>
                    </span>
                    <span className="flex shrink-0 items-center gap-2">
                      {item.hint && (
                        <span className="max-w-32 truncate font-mono text-[11px] text-[var(--text-muted)]">
                          {item.hint}
                        </span>
                      )}
                      {active && (
                        <CornerDownLeft className="h-3.5 w-3.5 opacity-70" aria-hidden="true" />
                      )}
                    </span>
                  </button>
                </div>
              );
            })
          )}
          {totalMatches > items.length && (
            <p className="px-2.5 py-2 text-center text-[11px] text-[var(--text-muted)]">
              Showing {items.length} of {totalMatches} — keep typing to narrow down.
            </p>
          )}
        </div>

        <div className="hidden items-center gap-4 border-t border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3.5 py-1.5 text-[11px] text-[var(--text-muted)] sm:flex">
          <span>↑↓ Navigate</span>
          <span>Enter Open</span>
          <span>Esc Close</span>
          <span>? Shortcuts</span>
        </div>
      </div>
    </div>
  );
}
