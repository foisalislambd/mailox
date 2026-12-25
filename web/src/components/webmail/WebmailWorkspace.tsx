import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Archive,
  ArrowLeft,
  FileText,
  Info,
  Inbox,
  Loader2,
  Mail,
  MailOpen,
  Paperclip,
  PenSquare,
  RefreshCw,
  Reply,
  ReplyAll,
  Search,
  Send,
  Star,
  Trash2,
  TriangleAlert,
  X,
} from "lucide-react";
import { avatarColorClass, formatBytes, getInitials } from "../../lib/format";
import {
  fetchWhoAmI,
  jmapDestroyEmail,
  jmapIdentityId,
  jmapListEmails,
  jmapListMailboxes,
  jmapMoveEmail,
  jmapSaveDraft,
  jmapSendEmail,
  jmapSetKeywords,
  type JmapEmail,
  type JmapMailbox,
  type WhoAmI,
} from "../../lib/jmapDav";
import type { MailoxStore } from "../../lib/useMailoxData";

interface WebmailWorkspaceProps {
  store: MailoxStore;
  composeDraftTo?: string | null;
  onClearComposeDraftTo?: () => void;
  composeTrigger?: number;
}

type FilterPill = "all" | "unread" | "attachments" | "starred";

const ROLE_ORDER: Record<string, number> = {
  inbox: 0,
  drafts: 1,
  sent: 2,
  archive: 3,
  junk: 4,
  trash: 5,
};

interface ComposeState {
  to: string;
  cc: string;
  bcc: string;
  subject: string;
  body: string;
  inReplyTo: string | null;
  references: string[];
}

const EMPTY_COMPOSE: ComposeState = {
  to: "",
  cc: "",
  bcc: "",
  subject: "",
  body: "",
  inReplyTo: null,
  references: [],
};

function splitAddresses(value: string): string[] {
  return value
    .split(/[,;]/)
    .map((v) => v.trim())
    .filter(Boolean);
}

function formatWhen(iso: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const now = new Date();
  if (d.toDateString() === now.toDateString()) {
    return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  }
  if (d.getFullYear() === now.getFullYear()) {
    return d.toLocaleDateString([], { month: "short", day: "numeric" });
  }
  return d.toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" });
}

function senderLabel(email: JmapEmail): string {
  const from = email.from[0];
  if (!from) return "(unknown sender)";
  return from.name || from.email;
}

function InfoTip({
  label,
  align = "left",
  side = "bottom",
}: {
  label: string;
  align?: "left" | "right";
  side?: "top" | "bottom";
}) {
  return (
    <span className="group relative inline-flex shrink-0">
      <button
        type="button"
        aria-label={label}
        title={label}
        className="flex h-10 w-10 items-center justify-center rounded-full text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none"
      >
        <Info className="h-4 w-4" />
      </button>
      <span
        role="tooltip"
        className={`pointer-events-none absolute z-40 hidden w-56 ${side === "top" ? "bottom-full mb-0.5" : "top-full mt-0.5"} rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-2 text-left text-[11px] leading-snug font-normal whitespace-normal text-[var(--text-secondary)] shadow-md group-hover:block group-focus-within:block ${align === "right" ? "right-0" : "left-0"}`}
      >
        {label}
      </span>
    </span>
  );
}

export function WebmailWorkspace({
  store,
  composeDraftTo,
  onClearComposeDraftTo,
  composeTrigger = 0,
}: WebmailWorkspaceProps) {
  const notify = store.notify;
  const [who, setWho] = useState<WhoAmI | null>(null);
  const [mailboxes, setMailboxes] = useState<JmapMailbox[]>([]);
  const [activeMailboxId, setActiveMailboxId] = useState<string>("");
  const [emails, setEmails] = useState<JmapEmail[]>([]);
  const [selectedId, setSelectedId] = useState<string>("");
  const [search, setSearch] = useState("");
  const [filterPill, setFilterPill] = useState<FilterPill>("all");
  const [loading, setLoading] = useState(true);
  const [loadingMail, setLoadingMail] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [compose, setCompose] = useState<ComposeState | null>(null);
  const [sending, setSending] = useState(false);
  const [showHtml, setShowHtml] = useState(false);
  const [mobileReading, setMobileReading] = useState(false);
  const identityIdRef = useRef<string | null>(null);
  const loadSeq = useRef(0);

  const mailboxByRole = useMemo(() => {
    const map: Record<string, string> = {};
    for (const mb of mailboxes) {
      if (mb.role && !map[mb.role]) map[mb.role] = mb.id;
    }
    return map;
  }, [mailboxes]);

  const activeMailbox = mailboxes.find((m) => m.id === activeMailboxId) ?? null;

  const loadEmails = useCallback(async (mailboxId: string, searchText: string) => {
    if (!mailboxId) return;
    const seq = ++loadSeq.current;
    setLoadingMail(true);
    try {
      const list = await jmapListEmails(mailboxId, { search: searchText });
      if (seq !== loadSeq.current) return;
      setEmails(list);
      setSelectedId((prev) => (list.some((e) => e.id === prev) ? prev : (list[0]?.id ?? "")));
      setError(null);
    } catch (e) {
      if (seq !== loadSeq.current) return;
      setEmails([]);
      setSelectedId("");
      setError(e instanceof Error ? e.message : "Could not load mail.");
    } finally {
      if (seq === loadSeq.current) setLoadingMail(false);
    }
  }, []);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const me = await fetchWhoAmI();
      setWho(me);
      if (!me.mailbox) {
        setMailboxes([]);
        setEmails([]);
        setError(null);
        return;
      }
      const [boxes, identityId] = await Promise.all([jmapListMailboxes(), jmapIdentityId()]);
      identityIdRef.current = identityId;
      const sorted = [...boxes].sort(
        (a, b) =>
          (ROLE_ORDER[a.role ?? ""] ?? 10) - (ROLE_ORDER[b.role ?? ""] ?? 10) ||
          a.name.localeCompare(b.name),
      );
      setMailboxes(sorted);
      const initial = sorted.find((m) => m.role === "inbox")?.id ?? sorted[0]?.id ?? "";
      setActiveMailboxId((prev) => (sorted.some((m) => m.id === prev) ? prev : initial));
      setError(null);
      if (initial) await loadEmails(initial, "");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load webmail.");
    } finally {
      setLoading(false);
    }
  }, [loadEmails]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const firstSearch = useRef(true);
  useEffect(() => {
    if (firstSearch.current) {
      firstSearch.current = false;
      return;
    }
    if (!activeMailboxId) return;
    const t = window.setTimeout(() => void loadEmails(activeMailboxId, search), 450);
    return () => window.clearTimeout(t);
  }, [search, activeMailboxId, loadEmails]);

  const openCompose = useCallback((prefill: Partial<ComposeState> = {}) => {
    setCompose({ ...EMPTY_COMPOSE, ...prefill });
  }, []);

  useEffect(() => {
    if (composeDraftTo) {
      openCompose({ to: composeDraftTo });
      onClearComposeDraftTo?.();
    }
  }, [composeDraftTo, onClearComposeDraftTo, openCompose]);

  const lastTrigger = useRef(composeTrigger);
  useEffect(() => {
    if (composeTrigger !== lastTrigger.current) {
      lastTrigger.current = composeTrigger;
      openCompose();
    }
  }, [composeTrigger, openCompose]);

  const visibleEmails = useMemo(
    () =>
      emails.filter((e) => {
        if (filterPill === "unread") return !e.keywords["$seen"];
        if (filterPill === "attachments") return e.hasAttachment;
        if (filterPill === "starred") return !!e.keywords["$flagged"];
        return true;
      }),
    [emails, filterPill],
  );

  const selected =
    visibleEmails.find((e) => e.id === selectedId) ??
    emails.find((e) => e.id === selectedId) ??
    null;

  const patchLocal = (id: string, patch: Partial<JmapEmail>) =>
    setEmails((prev) => prev.map((e) => (e.id === id ? { ...e, ...patch } : e)));

  const selectEmail = (email: JmapEmail) => {
    setSelectedId(email.id);
    setMobileReading(true);
    setShowHtml(false);
    if (!email.keywords["$seen"]) {
      void jmapSetKeywords(email.id, { $seen: true })
        .then(() => patchLocal(email.id, { keywords: { ...email.keywords, $seen: true } }))
        .catch((e) =>
          notify(e instanceof Error ? e.message : "Could not mark as read.", "error"),
        );
    }
  };

  const toggleStar = async (email: JmapEmail) => {
    const next = !email.keywords["$flagged"];
    try {
      await jmapSetKeywords(email.id, { $flagged: next ? true : null });
      patchLocal(email.id, { keywords: { ...email.keywords, $flagged: next } });
    } catch (e) {
      notify(e instanceof Error ? e.message : "Could not update star.", "error");
    }
  };

  const refreshMailboxes = () =>
    void jmapListMailboxes().then(setMailboxes).catch(() => undefined);

  const moveSelected = async (role: string, verb: string) => {
    if (!selected) return;
    const target = mailboxByRole[role];
    if (!target) {
      notify(`No ${role} mailbox exists on the server.`, "error");
      return;
    }
    try {
      await jmapMoveEmail(selected.id, target);
      setEmails((prev) => prev.filter((e) => e.id !== selected.id));
      setSelectedId("");
      setMobileReading(false);
      notify(`${verb} “${selected.subject}”`, "success");
      refreshMailboxes();
    } catch (e) {
      notify(e instanceof Error ? e.message : "Could not move message.", "error");
    }
  };

  const deleteForever = async () => {
    if (!selected) return;
    if (!window.confirm(`Permanently delete “${selected.subject}”? This cannot be undone.`)) return;
    try {
      await jmapDestroyEmail(selected.id);
      setEmails((prev) => prev.filter((e) => e.id !== selected.id));
      setSelectedId("");
      setMobileReading(false);
      notify("Message permanently deleted", "success");
      refreshMailboxes();
    } catch (e) {
      notify(e instanceof Error ? e.message : "Could not delete message.", "error");
    }
  };

  const markUnread = async () => {
    if (!selected) return;
    try {
      await jmapSetKeywords(selected.id, { $seen: null });
      patchLocal(selected.id, { keywords: { ...selected.keywords, $seen: false } });
      notify("Marked as unread", "success");
    } catch (e) {
      notify(e instanceof Error ? e.message : "Could not mark as unread.", "error");
    }
  };

  const quote = (email: JmapEmail) =>
    `\n\nOn ${formatWhen(email.receivedAt)}, ${senderLabel(email)} wrote:\n${(email.textBody || email.preview)
      .split("\n")
      .map((l) => `> ${l}`)
      .join("\n")}`;

  const reply = (all: boolean) => {
    if (!selected || !who) return;
    const self = who.username.toLowerCase();
    const to = selected.from.map((a) => a.email);
    const cc = all
      ? [...selected.to, ...selected.cc]
          .map((a) => a.email)
          .filter((addr) => addr.toLowerCase() !== self && !to.includes(addr))
      : [];
    openCompose({
      to: to.join(", "),
      cc: cc.join(", "),
      subject: selected.subject.startsWith("Re:") ? selected.subject : `Re: ${selected.subject}`,
      body: quote(selected),
      inReplyTo: selected.messageId[0] ?? null,
      references: selected.messageId,
    });
  };

  const forward = () => {
    if (!selected) return;
    openCompose({
      subject: selected.subject.startsWith("Fwd:") ? selected.subject : `Fwd: ${selected.subject}`,
      body: `\n\n---------- Forwarded message ----------\nFrom: ${senderLabel(selected)} <${selected.from[0]?.email ?? ""}>\nDate: ${formatWhen(selected.receivedAt)}\nSubject: ${selected.subject}\nTo: ${selected.to.map((a) => a.email).join(", ")}\n\n${selected.textBody || selected.preview}`,
    });
  };

  const sendCompose = async () => {
    if (!compose) return;
    const to = splitAddresses(compose.to);
    if (to.length === 0) {
      notify("Add at least one recipient.", "error");
      return;
    }
    setSending(true);
    try {
      await jmapSendEmail(
        {
          to,
          cc: splitAddresses(compose.cc),
          bcc: splitAddresses(compose.bcc),
          subject: compose.subject.trim() || "(no subject)",
          body: compose.body,
          inReplyTo: compose.inReplyTo,
          references: compose.references,
        },
        mailboxByRole,
        identityIdRef.current,
      );
      setCompose(null);
      notify("Message sent", "success");
      if (activeMailbox?.role === "sent" || activeMailbox?.role === "drafts") {
        void loadEmails(activeMailboxId, search);
      }
      refreshMailboxes();
    } catch (e) {
      notify(e instanceof Error ? e.message : "Send failed.", "error");
    } finally {
      setSending(false);
    }
  };

  const saveDraft = async () => {
    if (!compose) return;
    const draftsId = mailboxByRole["drafts"];
    if (!draftsId) {
      notify("No Drafts mailbox exists on the server.", "error");
      return;
    }
    setSending(true);
    try {
      await jmapSaveDraft(
        {
          to: splitAddresses(compose.to),
          cc: splitAddresses(compose.cc),
          bcc: splitAddresses(compose.bcc),
          subject: compose.subject.trim() || "(no subject)",
          body: compose.body,
        },
        draftsId,
      );
      setCompose(null);
      notify("Draft saved", "success");
      refreshMailboxes();
    } catch (e) {
      notify(e instanceof Error ? e.message : "Could not save draft.", "error");
    } finally {
      setSending(false);
    }
  };

  const closeCompose = () => {
    if (
      compose &&
      (compose.to || compose.subject || compose.body.trim()) &&
      !window.confirm("Discard this message? Use “Save draft” to keep it.")
    ) {
      return;
    }
    setCompose(null);
  };

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center gap-2 text-sm text-[var(--text-secondary)]">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading webmail…
      </div>
    );
  }

  if (who && !who.mailbox) {
    return (
      <div className="flex h-full items-center justify-center p-8">
        <div className="max-w-md space-y-2 text-center">
          <Mail className="mx-auto h-8 w-8 text-[var(--text-muted)]" />
          <p className="flex items-center justify-center gap-1 text-sm font-semibold text-[var(--text-primary)]">
            No mailbox
            <InfoTip label="This account has no mailbox. Sign in with a mailbox account to read and send mail." />
          </p>
          <p className="font-mono text-xs break-all text-[var(--text-secondary)]">
            {who.username}
            {who.isAdmin ? " (admin)" : ""}
          </p>
          {error && <p className="text-sm text-rose-600">{error}</p>}
        </div>
      </div>
    );
  }

  const quota = who?.mailbox;
  const quotaPct =
    quota && quota.quotaBytes > 0
      ? Math.min(100, Math.round((quota.usedBytes / quota.quotaBytes) * 100))
      : null;

  const actionBtn =
    "flex min-h-10 items-center gap-1.5 rounded-lg px-3 text-xs font-medium whitespace-nowrap text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none";

  return (
    <div className="relative flex h-full w-full overflow-hidden bg-[var(--bg-canvas)]">
      <aside className="hidden w-56 shrink-0 flex-col border-r border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3 lg:flex">
        <button
          onClick={() => openCompose()}
          className="mb-3 flex min-h-11 items-center justify-center gap-2 rounded-lg bg-[var(--accent)] px-3 text-sm font-semibold text-white transition-colors hover:bg-[var(--accent-hover)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-2 focus-visible:outline-none"
        >
          <PenSquare className="h-4 w-4" /> Compose
        </button>
        <nav className="space-y-0.5">
          {mailboxes.map((mb) => (
            <button
              key={mb.id}
              onClick={() => {
                setActiveMailboxId(mb.id);
                setFilterPill("all");
                void loadEmails(mb.id, search);
              }}
              aria-current={mb.id === activeMailboxId ? "page" : undefined}
              className={`flex min-h-10 w-full items-center gap-2 rounded-lg px-2.5 text-left text-sm transition-colors focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none ${
                mb.id === activeMailboxId
                  ? "bg-[var(--accent-soft)] font-semibold text-[var(--accent-text)]"
                  : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              }`}
            >
              {mb.role === "inbox" ? (
                <Inbox className="h-4 w-4 shrink-0" />
              ) : mb.role === "sent" ? (
                <Send className="h-4 w-4 shrink-0" />
              ) : mb.role === "drafts" ? (
                <FileText className="h-4 w-4 shrink-0" />
              ) : mb.role === "trash" ? (
                <Trash2 className="h-4 w-4 shrink-0" />
              ) : mb.role === "archive" ? (
                <Archive className="h-4 w-4 shrink-0" />
              ) : (
                <Mail className="h-4 w-4 shrink-0" />
              )}
              <span className="min-w-0 flex-1 truncate">{mb.name}</span>
              {mb.unreadEmails > 0 && (
                <span className="rounded-full bg-[var(--accent)] px-1.5 text-[11px] font-semibold text-white">
                  {mb.unreadEmails}
                </span>
              )}
            </button>
          ))}
          {mailboxes.length === 0 && !error && (
            <p className="px-2 py-3 text-xs text-[var(--text-muted)]">No folders.</p>
          )}
        </nav>
        <div className="mt-auto space-y-2 pt-3">
          {who?.mailbox && (
            <p className="truncate px-1 font-mono text-[11px] text-[var(--text-muted)]" title={who.username}>
              {who.mailbox.displayName ? `${who.mailbox.displayName} · ` : ""}
              {who.username}
            </p>
          )}
          {quotaPct !== null && quota && (
            <div className="px-1">
              <div className="h-1.5 overflow-hidden rounded bg-[var(--bg-hover)]">
                <div className="h-full bg-[var(--accent)] transition-[width] duration-300" style={{ width: `${quotaPct}%` }} />
              </div>
              <p className="mt-1 text-[11px] text-[var(--text-muted)]">
                {formatBytes(quota.usedBytes)} / {formatBytes(quota.quotaBytes)}
              </p>
            </div>
          )}
        </div>
      </aside>

      <section
        className={`${mobileReading ? "hidden md:flex" : "flex"} w-full min-w-0 shrink-0 flex-col border-r border-[var(--border-hairline)] md:w-80`}
        aria-label="Messages"
      >
        <div className="space-y-2 border-b border-[var(--border-hairline)] p-3">
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search mail…"
                aria-label="Search mail"
                className="h-11 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] pr-3 pl-8 text-base text-[var(--text-primary)] transition-colors outline-none placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-soft)] md:h-10 md:text-sm"
              />
            </div>
            <button
              onClick={() => void loadAll()}
              title="Refresh"
              aria-label="Refresh"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none md:h-10 md:w-10"
            >
              <RefreshCw className={`h-4 w-4 ${loadingMail ? "animate-spin" : ""}`} />
            </button>
            <button
              onClick={() => openCompose()}
              className="flex h-11 shrink-0 items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 text-sm font-semibold text-white transition-colors hover:bg-[var(--accent-hover)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none lg:hidden"
            >
              <PenSquare className="h-4 w-4" /> Compose
            </button>
          </div>
          <nav
            aria-label="Folders"
            className="-mx-3 flex gap-1 overflow-x-auto px-3 pb-0.5 [scrollbar-width:none] lg:hidden [&::-webkit-scrollbar]:hidden"
          >
            {mailboxes.map((mb) => (
              <button
                key={mb.id}
                onClick={() => {
                  setActiveMailboxId(mb.id);
                  setFilterPill("all");
                  setMobileReading(false);
                  void loadEmails(mb.id, search);
                }}
                aria-current={mb.id === activeMailboxId ? "page" : undefined}
                className={`flex min-h-10 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-medium whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none ${
                  mb.id === activeMailboxId
                    ? "border-transparent bg-[var(--accent)] text-white"
                    : "border-[var(--border-hairline)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                }`}
              >
                {mb.name}
                {mb.unreadEmails > 0 && (
                  <span
                    className={`rounded-full px-1.5 text-[11px] font-semibold tabular-nums ${
                      mb.id === activeMailboxId
                        ? "bg-white/25 text-white"
                        : "bg-[var(--accent)] text-white"
                    }`}
                  >
                    {mb.unreadEmails}
                  </span>
                )}
              </button>
            ))}
          </nav>
          <div className="-mx-3 flex gap-1 overflow-x-auto px-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {(["all", "unread", "attachments", "starred"] as FilterPill[]).map((pill) => (
              <button
                key={pill}
                onClick={() => setFilterPill(pill)}
                aria-pressed={filterPill === pill}
                className={`min-h-10 shrink-0 rounded-full px-3.5 text-xs font-medium capitalize transition-colors focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none ${
                  filterPill === pill
                    ? "bg-[var(--accent)] text-white"
                    : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                }`}
              >
                {pill}
              </button>
            ))}
          </div>
        </div>

        {error ? (
          <div className="space-y-3 p-4">
            <p className="flex gap-2 text-sm text-rose-600">
              <TriangleAlert className="h-4 w-4 shrink-0" /> {error}
            </p>
            <button
              onClick={() => void loadAll()}
              className="min-h-10 rounded-lg border border-[var(--border-hairline)] px-4 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none"
            >
              Retry
            </button>
          </div>
        ) : loadingMail && emails.length === 0 ? (
          <p className="flex items-center gap-2 p-4 text-sm text-[var(--text-secondary)]">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading messages…
          </p>
        ) : visibleEmails.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
            <Mail className="h-8 w-8 text-[var(--text-muted)]" />
            <p className="text-sm text-[var(--text-muted)]">
              {search ? "No matches." : "Nothing here."}
            </p>
          </div>
        ) : (
          <ul className="min-h-0 flex-1 divide-y divide-[var(--border-hairline)] overflow-y-auto">
            {visibleEmails.map((email) => {
              const unread = !email.keywords["$seen"];
              return (
                <li key={email.id}>
                  <button
                    onClick={() => selectEmail(email)}
                    aria-current={email.id === selectedId ? "true" : undefined}
                    className={`min-h-10 w-full px-3.5 py-3 text-left transition-colors hover:bg-[var(--bg-hover)] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--accent)] focus-visible:outline-none ${
                      email.id === selectedId
                        ? "bg-[var(--accent-soft)] shadow-[inset_3px_0_0_var(--accent)]"
                        : ""
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <span
                        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold ${avatarColorClass(senderLabel(email))}`}
                      >
                        {getInitials(senderLabel(email))}
                      </span>
                      <span
                        className={`min-w-0 flex-1 truncate text-sm ${
                          unread
                            ? "font-semibold text-[var(--text-primary)]"
                            : "text-[var(--text-secondary)]"
                        }`}
                      >
                        {senderLabel(email)}
                      </span>
                      {email.keywords["$flagged"] && (
                        <Star className="h-3.5 w-3.5 shrink-0 fill-amber-400 text-amber-400" />
                      )}
                      {email.hasAttachment && (
                        <Paperclip className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                      )}
                      {unread && (
                        <span className="h-2 w-2 shrink-0 rounded-full bg-[var(--accent)]" aria-label="Unread" />
                      )}
                      <span className="shrink-0 text-[11px] text-[var(--text-muted)]">
                        {formatWhen(email.receivedAt)}
                      </span>
                    </div>
                    <p
                      className={`mt-1 truncate text-sm ${
                        unread
                          ? "font-medium text-[var(--text-primary)]"
                          : "text-[var(--text-secondary)]"
                      }`}
                    >
                      {email.subject}
                    </p>
                    <p className="truncate text-xs text-[var(--text-muted)]">{email.preview}</p>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section
        className={`${mobileReading ? "flex" : "hidden md:flex"} min-w-0 flex-1 flex-col overflow-y-auto`}
        aria-label="Reading pane"
      >
        {!selected ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 p-8 text-center">
            <MailOpen className="h-8 w-8 text-[var(--text-muted)]" />
            <p className="text-sm text-[var(--text-muted)]">
              {error ? "Mail could not be loaded." : "Select a message."}
            </p>
          </div>
        ) : (
          <article className="mx-auto w-full max-w-3xl p-4 sm:p-6">
            <button
              onClick={() => setMobileReading(false)}
              className="-ml-2 mb-2 flex min-h-10 items-center gap-1 rounded-lg px-2 text-sm font-medium text-[var(--accent-text)] transition-colors hover:bg-[var(--bg-hover)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none md:hidden"
            >
              <ArrowLeft className="h-4 w-4" /> {activeMailbox?.name ?? "Back"}
            </button>
            <h2 className="text-lg font-semibold break-words text-[var(--text-primary)]">{selected.subject}</h2>
            <div className="-mx-4 mt-3 flex items-center gap-1 overflow-x-auto border-b border-[var(--border-hairline)] px-4 pb-2 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:px-0 [&::-webkit-scrollbar]:hidden">
              <button onClick={() => reply(false)} className={actionBtn}>
                <Reply className="h-3.5 w-3.5" /> Reply
              </button>
              <button onClick={() => reply(true)} className={actionBtn}>
                <ReplyAll className="h-3.5 w-3.5" /> Reply all
              </button>
              <button onClick={forward} className={actionBtn}>
                <Send className="h-3.5 w-3.5" /> Forward
              </button>
              <button onClick={() => void toggleStar(selected)} className={actionBtn}>
                <Star
                  className={`h-3.5 w-3.5 ${selected.keywords["$flagged"] ? "fill-amber-400 text-amber-400" : ""}`}
                />
                {selected.keywords["$flagged"] ? "Unstar" : "Star"}
              </button>
              <button onClick={() => void markUnread()} className={actionBtn}>
                <MailOpen className="h-3.5 w-3.5" /> Mark unread
              </button>
              {activeMailbox?.role !== "archive" && mailboxByRole["archive"] && (
                <button onClick={() => void moveSelected("archive", "Archived")} className={actionBtn}>
                  <Archive className="h-3.5 w-3.5" /> Archive
                </button>
              )}
              {activeMailbox?.role === "trash" ? (
                <>
                  {mailboxByRole["inbox"] && (
                    <button onClick={() => void moveSelected("inbox", "Restored")} className={actionBtn}>
                      <Inbox className="h-3.5 w-3.5" /> Restore
                    </button>
                  )}
                  <button
                    onClick={() => void deleteForever()}
                    className="flex min-h-10 items-center gap-1.5 rounded-lg px-3 text-xs font-medium whitespace-nowrap text-rose-600 transition-colors hover:bg-rose-500/10 focus-visible:ring-2 focus-visible:ring-rose-500 focus-visible:outline-none"
                  >
                    <Trash2 className="h-3.5 w-3.5" /> Delete forever
                  </button>
                </>
              ) : (
                mailboxByRole["trash"] && (
                  <button onClick={() => void moveSelected("trash", "Moved to Trash")} className={actionBtn}>
                    <Trash2 className="h-3.5 w-3.5" /> Trash
                  </button>
                )
              )}
            </div>

            <dl className="space-y-1 py-3 text-sm">
              <div className="flex gap-2">
                <dt className="w-14 shrink-0 text-xs font-medium text-[var(--text-muted)]">From</dt>
                <dd className="min-w-0 break-words text-[var(--text-primary)]">
                  {senderLabel(selected)}
                  {selected.from[0] && (
                    <span className="ml-1 font-mono text-xs text-[var(--text-muted)]">
                      &lt;{selected.from[0].email}&gt;
                    </span>
                  )}
                </dd>
              </div>
              <div className="flex gap-2">
                <dt className="w-14 shrink-0 text-xs font-medium text-[var(--text-muted)]">To</dt>
                <dd className="min-w-0 font-mono text-xs break-all text-[var(--text-secondary)]">
                  {selected.to.map((a) => a.email).join(", ") || "—"}
                </dd>
              </div>
              {selected.cc.length > 0 && (
                <div className="flex gap-2">
                  <dt className="w-14 shrink-0 text-xs font-medium text-[var(--text-muted)]">Cc</dt>
                  <dd className="min-w-0 font-mono text-xs break-all text-[var(--text-secondary)]">
                    {selected.cc.map((a) => a.email).join(", ")}
                  </dd>
                </div>
              )}
              <div className="flex gap-2">
                <dt className="w-14 shrink-0 text-xs font-medium text-[var(--text-muted)]">Date</dt>
                <dd className="text-xs text-[var(--text-secondary)]">
                  {selected.receivedAt ? new Date(selected.receivedAt).toLocaleString() : "—"}
                </dd>
              </div>
            </dl>

            {selected.attachments.length > 0 && (
              <div className="mb-4 space-y-1.5">
                {selected.attachments.map((att, i) => (
                  <div
                    key={`${att.blobId ?? att.name ?? i}`}
                    className="flex min-h-10 items-center gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1 text-sm text-[var(--text-secondary)]"
                  >
                    <Paperclip className="h-4 w-4 shrink-0" />
                    <span className="min-w-0 flex-1 truncate">{att.name ?? "attachment"}</span>
                    <span className="text-xs text-[var(--text-muted)]">{formatBytes(att.size)}</span>
                    <InfoTip
                      align="right"
                      label="Download unavailable — the panel has no attachment download endpoint yet."
                    />
                  </div>
                ))}
              </div>
            )}

            {selected.htmlBody && selected.textBody && (
              <div className="mb-3 flex gap-1">
                <button
                  onClick={() => setShowHtml(false)}
                  className={`min-h-10 rounded-full px-4 text-xs font-medium transition-colors focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none ${!showHtml ? "bg-[var(--accent)] text-white" : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"}`}
                >
                  Text
                </button>
                <button
                  onClick={() => setShowHtml(true)}
                  className={`min-h-10 rounded-full px-4 text-xs font-medium transition-colors focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none ${showHtml ? "bg-[var(--accent)] text-white" : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"}`}
                >
                  HTML
                </button>
              </div>
            )}
            {selected.htmlBody && (showHtml || !selected.textBody) ? (
              <iframe
                title="Message body"
                sandbox=""
                srcDoc={selected.htmlBody}
                className="h-[60vh] w-full rounded-lg border border-[var(--border-hairline)] bg-white"
              />
            ) : (
              <pre className="font-sans text-sm leading-relaxed break-words whitespace-pre-wrap text-[var(--text-primary)]">
                {selected.textBody || selected.preview || "(empty message)"}
              </pre>
            )}
          </article>
        )}
      </section>

      {compose && (
        <div className="fixed inset-0 z-30 flex flex-col overflow-hidden bg-[var(--bg-surface)] sm:inset-auto sm:right-4 sm:bottom-4 sm:max-h-[calc(100dvh-2rem)] sm:w-[min(560px,calc(100vw-2rem))] sm:rounded-xl sm:border sm:border-[var(--border-strong)] sm:shadow-lg">
          <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-4 py-2.5">
            <p className="text-sm font-semibold text-[var(--text-primary)]">New message</p>
            <button
              onClick={closeCompose}
              className="flex h-10 w-10 items-center justify-center rounded-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none"
              aria-label="Close compose"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-4 py-3">
            <p className="truncate text-xs text-[var(--text-muted)]">
              From{" "}
              <span className="font-mono text-[var(--text-secondary)]">
                {who?.mailbox?.displayName
                  ? `${who.mailbox.displayName} <${who.username}>`
                  : who?.username}
              </span>
            </p>
            {(
              [
                ["to", "To"],
                ["cc", "Cc"],
                ["bcc", "Bcc"],
              ] as const
            ).map(([field, label]) => (
              <label key={field} className="flex items-center gap-2 text-sm">
                <span className="w-14 shrink-0 text-xs font-medium text-[var(--text-muted)]">
                  {label}
                </span>
                <input
                  value={compose[field]}
                  onChange={(e) => setCompose({ ...compose, [field]: e.target.value })}
                  placeholder={field === "to" ? "recipient@example.com" : ""}
                  className="h-11 min-w-0 flex-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 font-mono text-base text-[var(--text-primary)] transition-colors outline-none placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-soft)] sm:h-10 sm:text-xs"
                />
              </label>
            ))}
            <label className="flex items-center gap-2 text-sm">
              <span className="w-14 shrink-0 text-xs font-medium text-[var(--text-muted)]">
                Subject
              </span>
              <input
                value={compose.subject}
                onChange={(e) => setCompose({ ...compose, subject: e.target.value })}
                className="h-11 min-w-0 flex-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 text-base text-[var(--text-primary)] transition-colors outline-none focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-soft)] sm:h-10 sm:text-sm"
              />
            </label>
            <textarea
              value={compose.body}
              onChange={(e) => setCompose({ ...compose, body: e.target.value })}
              rows={10}
              placeholder="Write your message…"
              aria-label="Message body"
              className="min-h-40 w-full flex-1 resize-none rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 text-base text-[var(--text-primary)] transition-colors outline-none placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-soft)] sm:min-h-48 sm:resize-y sm:text-sm"
            />
            <p className="flex items-center gap-1 text-[11px] text-[var(--text-muted)]">
              <Paperclip className="h-3.5 w-3.5" /> No attachments yet
              <InfoTip side="top" label="Attachments are unavailable — the panel has no upload endpoint yet." />
            </p>
          </div>
          <div className="flex items-center gap-2 border-t border-[var(--border-hairline)] px-4 py-3">
            <button
              onClick={() => void sendCompose()}
              disabled={sending}
              className="flex min-h-11 flex-1 items-center justify-center gap-2 rounded-lg bg-[var(--accent)] px-4 text-sm font-semibold text-white transition-colors hover:bg-[var(--accent-hover)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none disabled:opacity-50 sm:flex-none"
            >
              {sending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Send className="h-4 w-4" />
              )}
              Send
            </button>
            <button
              onClick={() => void saveDraft()}
              disabled={sending}
              className="min-h-11 rounded-lg border border-[var(--border-hairline)] px-3 text-sm font-medium whitespace-nowrap text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none disabled:opacity-50"
            >
              Save draft
            </button>
            <button
              onClick={closeCompose}
              disabled={sending}
              className="min-h-11 rounded-lg px-3 text-sm font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none disabled:opacity-50"
            >
              Discard
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
