import { useEffect, useMemo, useState } from "react";
import {
  Archive,
  Check,
  FileEdit,
  Forward,
  Inbox,
  MailCheck,
  MailOpen,
  Paperclip,
  PenSquare,
  Reply,
  ReplyAll,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Star,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import { mailoxApi } from "../../lib/api";
import { avatarColorClass, getInitials } from "../../lib/format";
import type { MailoxStore } from "../../lib/useMailoxData";
import type { MailLabel, WebmailFolder, WebmailMessage } from "../../types/api";

interface WebmailWorkspaceProps {
  store: MailoxStore;
  composeDraftTo?: string | null;
  onClearComposeDraftTo?: () => void;
  composeTrigger?: number;
}

type FolderView = WebmailFolder | "starred";
type FilterPill = "all" | "unread" | "attachments" | "starred";

const LABEL_COLORS: Record<MailLabel, string> = {
  Work: "bg-indigo-500",
  Billing: "bg-emerald-500",
  Alerts: "bg-amber-500",
  Personal: "bg-sky-500",
};

const ALIAS_SENDERS = [
  "foisal@foisal.org",
  "hello@foisal.org",
  "ops@mailox.dev",
  "postmaster@foisal.org",
];

export function WebmailWorkspace({
  store,
  composeDraftTo,
  onClearComposeDraftTo,
  composeTrigger = 0,
}: WebmailWorkspaceProps) {
  const [activeFolder, setActiveFolder] = useState<FolderView>("inbox");
  const [activeLabel, setActiveLabel] = useState<MailLabel | null>(null);
  const [filterPill, setFilterPill] = useState<FilterPill>("all");
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string>(store.messages[0]?.id ?? "");
  const [authPopoverOpen, setAuthPopoverOpen] = useState(false);

  // Inline quick reply
  const [quickReply, setQuickReply] = useState("");
  const [replyMode, setReplyMode] = useState<"reply" | "replyAll" | "forward">("reply");

  // Slide-over Compose Drawer
  const [composeOpen, setComposeOpen] = useState(false);
  const [composeFrom, setComposeFrom] = useState(ALIAS_SENDERS[0]);
  const [composeTo, setComposeTo] = useState("");
  const [composeCc, setComposeCc] = useState("");
  const [composeBcc, setComposeBcc] = useState("");
  const [showCcBcc, setShowCcBcc] = useState(false);
  const [composeSubject, setComposeSubject] = useState("");
  const [composeBody, setComposeBody] = useState("");

  useEffect(() => {
    if (composeDraftTo) {
      setComposeTo(composeDraftTo);
      setComposeOpen(true);
      onClearComposeDraftTo?.();
    }
  }, [composeDraftTo, onClearComposeDraftTo]);

  useEffect(() => {
    if (composeTrigger > 0) {
      setComposeOpen(true);
    }
  }, [composeTrigger]);

  const folderCounts = useMemo(() => {
    const unreadInbox = store.messages.filter((m) => m.folder === "inbox" && m.unread).length;
    const starred = store.messages.filter((m) => m.starred && m.folder !== "trash").length;
    const drafts = store.messages.filter((m) => m.folder === "drafts").length;
    const spam = store.messages.filter((m) => m.folder === "spam").length;
    return { inbox: unreadInbox, starred, drafts, spam };
  }, [store.messages]);

  const filteredMessages = useMemo(() => {
    const q = search.trim().toLowerCase();
    return store.messages.filter((m) => {
      if (activeLabel) {
        if (!m.labels.includes(activeLabel) || m.folder === "trash") return false;
      } else if (activeFolder === "starred") {
        if (!m.starred || m.folder === "trash") return false;
      } else if (m.folder !== activeFolder) {
        return false;
      }
      if (filterPill === "unread" && !m.unread) return false;
      if (filterPill === "attachments" && !m.hasAttachment) return false;
      if (filterPill === "starred" && !m.starred) return false;
      if (q) {
        const hay = `${m.fromName} ${m.from} ${m.subject} ${m.preview} ${m.body}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [store.messages, activeFolder, activeLabel, filterPill, search]);

  const selectedMessage = useMemo(
    () => filteredMessages.find((m) => m.id === selectedId) ?? filteredMessages[0] ?? null,
    [filteredMessages, selectedId]
  );

  useEffect(() => {
    setAuthPopoverOpen(false);
    setQuickReply("");
  }, [selectedMessage?.id]);

  const selectMessage = (msg: WebmailMessage) => {
    setSelectedId(msg.id);
    if (msg.unread) {
      store.setMessages((prev) =>
        prev.map((m) => (m.id === msg.id ? { ...m, unread: false } : m))
      );
    }
  };

  const toggleStar = (id: string, e?: React.MouseEvent) => {
    e?.stopPropagation();
    store.setMessages((prev) =>
      prev.map((m) => (m.id === id ? { ...m, starred: !m.starred } : m))
    );
  };

  const toggleRead = (id: string, e?: React.MouseEvent) => {
    e?.stopPropagation();
    store.setMessages((prev) =>
      prev.map((m) => (m.id === id ? { ...m, unread: !m.unread } : m))
    );
  };

  const moveFolder = (id: string, folder: WebmailFolder, e?: React.MouseEvent) => {
    e?.stopPropagation();
    store.setMessages((prev) =>
      prev.map((m) => (m.id === id ? { ...m, folder } : m))
    );
    store.notify(
      folder === "archive" ? "Conversation archived" : folder === "trash" ? "Moved to Trash" : `Moved to ${folder}`,
      "info"
    );
  };

  const sendMessage = async (payload: {
    from: string;
    to: string[];
    cc?: string[];
    subject: string;
    body: string;
  }) => {
    const newMsg: WebmailMessage = {
      id: `msg-${Date.now()}`,
      folder: "sent",
      from: payload.from,
      fromName: "Foisal Islam",
      to: payload.to,
      cc: payload.cc,
      subject: payload.subject || "(no subject)",
      preview: payload.body.slice(0, 110),
      body: payload.body,
      receivedAt: "Just now",
      fullDate: "Fri, Dec 18, 2026 · Just now (+06)",
      unread: false,
      starred: false,
      hasAttachment: false,
      labels: [],
      spamScore: -2.0,
      dkimPass: true,
      spfPass: true,
      dmarcPass: true,
    };
    store.setMessages((prev) => [newMsg, ...prev]);
    try {
      await mailoxApi.webmailJmap({
        using: ["urn:ietf:params:jmap:core", "urn:ietf:params:jmap:mail", "urn:ietf:params:jmap:submission"],
        methodCalls: [["EmailSubmission/set", { accountId: "primary", create: { sub1: payload } }, "c0"]],
      });
    } catch {
      // optimistic local delivery in preview mode
    }
    store.notify(`Sent to ${payload.to.join(", ")}`, "success");
  };

  const handleQuickReplySend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedMessage || !quickReply.trim()) return;
    const toList =
      replyMode === "replyAll"
        ? Array.from(new Set([selectedMessage.from, ...(selectedMessage.cc ?? [])]))
        : [selectedMessage.from];
    const prefix = replyMode === "forward" ? "Fwd: " : "Re: ";
    const subj = selectedMessage.subject.startsWith(prefix)
      ? selectedMessage.subject
      : `${prefix}${selectedMessage.subject}`;
    await sendMessage({
      from: "foisal@foisal.org",
      to: toList,
      subject: subj,
      body: quickReply.trim(),
    });
    setQuickReply("");
  };

  const handleComposeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const toList = composeTo.split(",").map((s) => s.trim()).filter(Boolean);
    if (toList.length === 0) return;
    const ccList = composeCc.split(",").map((s) => s.trim()).filter(Boolean);
    await sendMessage({
      from: composeFrom,
      to: toList,
      cc: ccList.length ? ccList : undefined,
      subject: composeSubject.trim(),
      body: composeBody,
    });
    setComposeTo("");
    setComposeCc("");
    setComposeBcc("");
    setComposeSubject("");
    setComposeBody("");
    setComposeOpen(false);
  };

  const folders: { id: FolderView; label: string; icon: typeof Inbox; count?: number }[] = [
    { id: "inbox", label: "Inbox", icon: Inbox, count: folderCounts.inbox },
    { id: "starred", label: "Starred", icon: Star, count: folderCounts.starred },
    { id: "sent", label: "Sent", icon: Send },
    { id: "drafts", label: "Drafts", icon: FileEdit, count: folderCounts.drafts },
    { id: "archive", label: "Archive", icon: Archive },
    { id: "spam", label: "Spam", icon: ShieldAlert, count: folderCounts.spam },
    { id: "trash", label: "Trash", icon: Trash2 },
  ];

  return (
    <div className="relative flex h-full w-full overflow-hidden bg-[var(--bg-canvas)]">
      {/* PANE 1: Folder Sidebar (220px) */}
      <aside className="flex w-[220px] shrink-0 flex-col border-r border-[var(--border-hairline)] bg-[var(--bg-surface)]">
        <div className="p-3">
          <button
            type="button"
            onClick={() => setComposeOpen(true)}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-[var(--accent)] px-3.5 py-2 text-sm font-medium text-white shadow-xs transition hover:bg-[var(--accent-hover)]"
          >
            <PenSquare className="h-4 w-4" />
            Compose
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-2 pb-4">
          <div className="space-y-0.5">
            {folders.map((f) => {
              const Icon = f.icon;
              const active = !activeLabel && activeFolder === f.id;
              return (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => {
                    setActiveLabel(null);
                    setActiveFolder(f.id);
                  }}
                  className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-[13px] transition-colors ${
                    active
                      ? "bg-[var(--accent-soft)] font-semibold text-[var(--accent-text)]"
                      : "font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <Icon className="h-4 w-4 shrink-0" strokeWidth={1.8} />
                    <span>{f.label}</span>
                  </span>
                  {f.count !== undefined && f.count > 0 && (
                    <span
                      className={`rounded-full px-1.5 py-0.5 text-[11px] font-semibold tabular-nums ${
                        active
                          ? "bg-[var(--accent)]/15 text-[var(--accent-text)]"
                          : "text-[var(--text-muted)]"
                      }`}
                    >
                      {f.count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <div className="mt-6 px-2.5">
            <div className="mb-1.5 flex items-center justify-between text-[11px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
              <span>Labels</span>
              <Tag className="h-3 w-3" />
            </div>
            <div className="space-y-0.5">
              {(Object.keys(LABEL_COLORS) as MailLabel[]).map((lbl) => {
                const active = activeLabel === lbl;
                return (
                  <button
                    key={lbl}
                    type="button"
                    onClick={() => setActiveLabel(active ? null : lbl)}
                    className={`flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-[13px] transition-colors ${
                      active
                        ? "bg-[var(--accent-soft)] font-semibold text-[var(--accent-text)]"
                        : "font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    <span className={`h-2 w-2 rounded-full ${LABEL_COLORS[lbl]}`} />
                    <span>{lbl}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </nav>

        {/* Compact Storage Quota */}
        <div className="border-t border-[var(--border-hairline)] p-3.5">
          <div className="mb-1.5 flex items-center justify-between text-[11px]">
            <span className="font-medium text-[var(--text-secondary)]">Mailbox quota</span>
            <span className="font-mono text-[var(--text-muted)]">34%</span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
            <div className="h-full w-[34%] rounded-full bg-[var(--accent)]" />
          </div>
          <div className="mt-1.5 font-mono text-[11px] text-[var(--text-muted)]">
            3.42 GB of 10 GB · JMAP
          </div>
        </div>
      </aside>

      {/* PANE 2: Thread List (360px) */}
      <section className="flex w-[360px] shrink-0 flex-col border-r border-[var(--border-hairline)] bg-[var(--bg-surface)]">
        <div className="border-b border-[var(--border-hairline)] p-3">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search mail (Tantivy FTS)..."
              className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] py-1.5 pr-3 pl-8 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:border-[var(--accent)]"
            />
          </div>

          <div className="mt-2.5 flex items-center gap-1">
            {(
              [
                { id: "all", label: "All" },
                { id: "unread", label: "Unread" },
                { id: "attachments", label: "Attachments" },
                { id: "starred", label: "Starred" },
              ] as { id: FilterPill; label: string }[]
            ).map((pill) => (
              <button
                key={pill.id}
                type="button"
                onClick={() => setFilterPill(pill.id)}
                className={`rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                  filterPill === pill.id
                    ? "bg-[var(--accent-soft)] text-[var(--accent-text)]"
                    : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                }`}
              >
                {pill.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-[var(--border-hairline)]">
          {filteredMessages.length === 0 ? (
            <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
              <MailCheck className="mb-2 h-6 w-6 text-[var(--text-muted)]" />
              <div className="text-sm font-medium text-[var(--text-primary)]">All caught up</div>
              <div className="mt-1 text-xs text-[var(--text-muted)]">
                No conversations match this folder or filter.
              </div>
            </div>
          ) : (
            filteredMessages.map((msg) => {
              const selected = selectedMessage?.id === msg.id;
              return (
                <div
                  key={msg.id}
                  onClick={() => selectMessage(msg)}
                  className={`group relative cursor-pointer px-3.5 py-3 transition-colors ${
                    selected
                      ? "bg-[var(--accent-soft)]/70"
                      : "hover:bg-[var(--bg-hover)]/70"
                  }`}
                >
                  {selected && (
                    <span className="absolute top-0 bottom-0 left-0 w-[2.5px] bg-[var(--accent)]" />
                  )}
                  <div className="flex items-start gap-2.5">
                    <div
                      className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold ${avatarColorClass(
                        msg.fromName
                      )}`}
                    >
                      {getInitials(msg.fromName)}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          {msg.unread && (
                            <span className="h-2 w-2 shrink-0 rounded-full bg-[var(--accent)]" />
                          )}
                          <span
                            className={`truncate text-[13px] ${
                              msg.unread
                                ? "font-semibold text-[var(--text-primary)]"
                                : "font-medium text-[var(--text-secondary)]"
                            }`}
                          >
                            {msg.fromName}
                          </span>
                        </div>
                        <span className="shrink-0 font-mono text-[11px] text-[var(--text-muted)]">
                          {msg.receivedAt}
                        </span>
                      </div>

                      <div
                        className={`mt-0.5 truncate text-[13px] ${
                          msg.unread
                            ? "font-semibold text-[var(--text-primary)]"
                            : "font-medium text-[var(--text-primary)]/90"
                        }`}
                      >
                        {msg.subject}
                      </div>

                      <div className="mt-0.5 flex items-center justify-between gap-2">
                        <p className="truncate text-xs text-[var(--text-muted)]">{msg.preview}</p>
                        <div className="flex shrink-0 items-center gap-1">
                          {msg.hasAttachment && (
                            <Paperclip className="h-3 w-3 text-[var(--text-muted)]" />
                          )}
                          {msg.starred && (
                            <Star className="h-3 w-3 fill-amber-400 text-amber-400" />
                          )}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Hover quick-actions */}
                  <div className="pointer-events-none absolute top-2 right-2 flex items-center gap-0.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-0.5 opacity-0 shadow-xs transition-opacity group-hover:pointer-events-auto group-hover:opacity-100">
                    <button
                      type="button"
                      title="Archive"
                      onClick={(e) => moveFolder(msg.id, "archive", e)}
                      className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                    >
                      <Archive className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      title="Trash"
                      onClick={(e) => moveFolder(msg.id, "trash", e)}
                      className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-rose-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      title={msg.unread ? "Mark read" : "Mark unread"}
                      onClick={(e) => toggleRead(msg.id, e)}
                      className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                    >
                      <MailOpen className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      title={msg.starred ? "Unstar" : "Star"}
                      onClick={(e) => toggleStar(msg.id, e)}
                      className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-amber-500"
                    >
                      <Star className={`h-3.5 w-3.5 ${msg.starred ? "fill-amber-400 text-amber-400" : ""}`} />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </section>

      {/* PANE 3: Reading Pane (flex-1) */}
      <main className="flex min-w-0 flex-1 flex-col bg-[var(--bg-canvas)]">
        {!selectedMessage ? (
          <div className="flex flex-1 flex-col items-center justify-center text-center">
            <Inbox className="mb-2 h-7 w-7 text-[var(--text-muted)]" />
            <p className="text-sm font-medium text-[var(--text-secondary)]">
              Select a conversation to read
            </p>
          </div>
        ) : (
          <>
            {/* Reading Toolbar */}
            <header className="flex h-12 shrink-0 items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-5">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setReplyMode("reply")}
                  className="flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                >
                  <Reply className="h-3.5 w-3.5" />
                  Reply
                </button>
                <button
                  type="button"
                  onClick={() => setReplyMode("replyAll")}
                  className="flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                >
                  <ReplyAll className="h-3.5 w-3.5" />
                  Reply all
                </button>
                <button
                  type="button"
                  onClick={() => setReplyMode("forward")}
                  className="flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                >
                  <Forward className="h-3.5 w-3.5" />
                  Forward
                </button>
                <div className="mx-1 h-4 w-px bg-[var(--border-hairline)]" />
                <button
                  type="button"
                  onClick={() => moveFolder(selectedMessage.id, "archive")}
                  className="rounded-md p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                  title="Archive"
                >
                  <Archive className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => moveFolder(selectedMessage.id, "trash")}
                  className="rounded-md p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-rose-600"
                  title="Delete"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => toggleStar(selectedMessage.id)}
                  className="rounded-md p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-amber-500"
                  title="Star"
                >
                  <Star
                    className={`h-3.5 w-3.5 ${
                      selectedMessage.starred ? "fill-amber-400 text-amber-400" : ""
                    }`}
                  />
                </button>
              </div>

              {/* Subtle Clickable Security & Auth Pill */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setAuthPopoverOpen((v) => !v)}
                  className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-mono text-[11px] font-medium transition ${
                    selectedMessage.dkimPass && selectedMessage.spfPass && selectedMessage.dmarcPass
                      ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/15 dark:text-emerald-300"
                      : "border-rose-500/25 bg-rose-500/10 text-rose-700 hover:bg-rose-500/15 dark:text-rose-300"
                  }`}
                >
                  {selectedMessage.dkimPass ? (
                    <ShieldCheck className="h-3.5 w-3.5" />
                  ) : (
                    <ShieldAlert className="h-3.5 w-3.5" />
                  )}
                  <span>
                    {selectedMessage.dkimPass ? "Verified" : "Unverified"} · SPF · DKIM · DMARC ·{" "}
                    {selectedMessage.spamScore > 0 ? `+${selectedMessage.spamScore.toFixed(1)}` : selectedMessage.spamScore.toFixed(1)}
                  </span>
                </button>

                {authPopoverOpen && (
                  <>
                    <div
                      className="fixed inset-0 z-20"
                      onClick={() => setAuthPopoverOpen(false)}
                    />
                    <div className="absolute right-0 z-30 mt-2 w-80 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 shadow-xl">
                      <div className="mb-2.5 flex items-center justify-between">
                        <span className="text-xs font-semibold text-[var(--text-primary)]">
                          Authentication & MxShield Score
                        </span>
                        <span className="font-mono text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                          {selectedMessage.spamScore.toFixed(1)} / 5.0
                        </span>
                      </div>

                      <div className="mb-3 grid grid-cols-3 gap-1.5 font-mono text-[11px]">
                        {[
                          { k: "SPF", ok: selectedMessage.spfPass },
                          { k: "DKIM", ok: selectedMessage.dkimPass },
                          { k: "DMARC", ok: selectedMessage.dmarcPass },
                        ].map((item) => (
                          <div
                            key={item.k}
                            className={`flex items-center justify-center gap-1 rounded-md py-1 ${
                              item.ok
                                ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                                : "bg-rose-500/10 text-rose-700 dark:text-rose-300"
                            }`}
                          >
                            <Check className="h-3 w-3" />
                            {item.k}
                          </div>
                        ))}
                      </div>

                      {selectedMessage.authRules && selectedMessage.authRules.length > 0 && (
                        <div className="space-y-1.5 border-t border-[var(--border-hairline)] pt-2.5">
                          <div className="text-[10px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
                            Triggered MxShield Rules
                          </div>
                          {selectedMessage.authRules.map((r) => (
                            <div key={r.rule} className="flex items-start justify-between gap-2 text-[11px]">
                              <div className="min-w-0">
                                <div className="font-mono font-medium text-[var(--text-primary)]">
                                  {r.rule}
                                </div>
                                <div className="text-[var(--text-muted)]">{r.description}</div>
                              </div>
                              <span className="shrink-0 font-mono text-[var(--text-secondary)]">
                                {r.score > 0 ? `+${r.score}` : r.score}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </>
                )}
              </div>
            </header>

            {/* Editorial Reading Surface */}
            <div className="flex-1 overflow-y-auto px-8 py-6">
              <div className="mx-auto max-w-3xl">
                <div className="flex flex-wrap items-center gap-2">
                  {selectedMessage.labels.map((lbl) => (
                    <span
                      key={lbl}
                      className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]"
                    >
                      <span className={`h-1.5 w-1.5 rounded-full ${LABEL_COLORS[lbl]}`} />
                      {lbl}
                    </span>
                  ))}
                </div>

                <h1 className="mt-2 text-xl font-semibold tracking-tight text-[var(--text-primary)]">
                  {selectedMessage.subject}
                </h1>

                <div className="mt-4 flex items-center justify-between gap-4 border-b border-[var(--border-hairline)] pb-4">
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${avatarColorClass(
                        selectedMessage.fromName
                      )}`}
                    >
                      {getInitials(selectedMessage.fromName)}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-baseline gap-2">
                        <span className="text-sm font-semibold text-[var(--text-primary)]">
                          {selectedMessage.fromName}
                        </span>
                        <span className="truncate font-mono text-xs text-[var(--text-muted)]">
                          &lt;{selectedMessage.from}&gt;
                        </span>
                      </div>
                      <div className="text-xs text-[var(--text-secondary)]">
                        To: <span className="font-mono">{selectedMessage.to.join(", ")}</span>
                        {selectedMessage.cc?.length ? (
                          <span>
                            {" "}
                            · Cc: <span className="font-mono">{selectedMessage.cc.join(", ")}</span>
                          </span>
                        ) : null}
                      </div>
                    </div>
                  </div>
                  <div className="shrink-0 font-mono text-xs text-[var(--text-muted)]">
                    {selectedMessage.fullDate}
                  </div>
                </div>

                {/* Attachments */}
                {selectedMessage.attachments && selectedMessage.attachments.length > 0 && (
                  <div className="mt-4 flex flex-wrap gap-2">
                    {selectedMessage.attachments.map((att) => (
                      <button
                        key={att.name}
                        type="button"
                        onClick={() => store.notify(`Downloaded ${att.name}`, "info")}
                        className="flex items-center gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs transition hover:border-[var(--accent)]"
                      >
                        <Paperclip className="h-3.5 w-3.5 text-[var(--accent)]" />
                        <span className="font-medium text-[var(--text-primary)]">{att.name}</span>
                        <span className="font-mono text-[11px] text-[var(--text-muted)]">{att.size}</span>
                      </button>
                    ))}
                  </div>
                )}

                {/* Message Body */}
                <article className="mt-6 whitespace-pre-wrap text-[14.5px] leading-[1.75] text-[var(--text-primary)]">
                  {selectedMessage.body}
                </article>
              </div>
            </div>

            {/* Inline Quick Reply Composer */}
            <form
              onSubmit={handleQuickReplySend}
              className="shrink-0 border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] px-8 py-3.5"
            >
              <div className="mx-auto max-w-3xl rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] focus-within:border-[var(--accent)]">
                <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-3.5 py-1.5 text-[11px] text-[var(--text-muted)]">
                  <span>
                    {replyMode === "reply"
                      ? `Reply to ${selectedMessage.from}`
                      : replyMode === "replyAll"
                      ? `Reply all (${selectedMessage.from})`
                      : `Forward conversation`}
                  </span>
                  <span className="font-mono">From: foisal@foisal.org</span>
                </div>
                <textarea
                  rows={2}
                  value={quickReply}
                  onChange={(e) => setQuickReply(e.target.value)}
                  placeholder="Write a quick reply..."
                  className="w-full resize-none bg-transparent px-3.5 py-2.5 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none"
                />
                <div className="flex items-center justify-between px-3 py-2">
                  <span className="text-[11px] text-[var(--text-muted)]">
                    Signed with RSA-2048 + Ed25519 DKIM
                  </span>
                  <button
                    type="submit"
                    disabled={!quickReply.trim()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-[var(--accent-hover)] disabled:opacity-40"
                  >
                    <Send className="h-3.5 w-3.5" />
                    Send Reply
                  </button>
                </div>
              </div>
            </form>
          </>
        )}
      </main>

      {/* Slide-Over Compose Drawer */}
      {composeOpen && (
        <div className="fixed inset-0 z-40 flex justify-end bg-black/30 backdrop-blur-[1px]" onClick={() => setComposeOpen(false)}>
          <form
            onSubmit={handleComposeSubmit}
            onClick={(e) => e.stopPropagation()}
            className="flex h-full w-full max-w-xl flex-col border-l border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-5 py-3.5">
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">New Message</h2>
              <button
                type="button"
                onClick={() => setComposeOpen(false)}
                className="rounded-md p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="divide-y divide-[var(--border-hairline)] border-b border-[var(--border-hairline)] px-5 text-sm">
              <div className="flex items-center gap-3 py-2.5">
                <span className="w-14 text-xs font-medium text-[var(--text-muted)]">From</span>
                <select
                  value={composeFrom}
                  onChange={(e) => setComposeFrom(e.target.value)}
                  className="flex-1 bg-transparent font-mono text-xs text-[var(--text-primary)] outline-none"
                >
                  {ALIAS_SENDERS.map((s) => (
                    <option key={s} value={s} className="bg-[var(--bg-surface)]">
                      {s}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex items-center gap-3 py-2.5">
                <span className="w-14 text-xs font-medium text-[var(--text-muted)]">To</span>
                <input
                  type="text"
                  required
                  value={composeTo}
                  onChange={(e) => setComposeTo(e.target.value)}
                  placeholder="recipient@example.com"
                  className="flex-1 bg-transparent font-mono text-xs text-[var(--text-primary)] outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowCcBcc((v) => !v)}
                  className="text-[11px] font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  Cc/Bcc
                </button>
              </div>
              {showCcBcc && (
                <>
                  <div className="flex items-center gap-3 py-2.5">
                    <span className="w-14 text-xs font-medium text-[var(--text-muted)]">Cc</span>
                    <input
                      type="text"
                      value={composeCc}
                      onChange={(e) => setComposeCc(e.target.value)}
                      className="flex-1 bg-transparent font-mono text-xs text-[var(--text-primary)] outline-none"
                    />
                  </div>
                  <div className="flex items-center gap-3 py-2.5">
                    <span className="w-14 text-xs font-medium text-[var(--text-muted)]">Bcc</span>
                    <input
                      type="text"
                      value={composeBcc}
                      onChange={(e) => setComposeBcc(e.target.value)}
                      className="flex-1 bg-transparent font-mono text-xs text-[var(--text-primary)] outline-none"
                    />
                  </div>
                </>
              )}
              <div className="flex items-center gap-3 py-2.5">
                <span className="w-14 text-xs font-medium text-[var(--text-muted)]">Subject</span>
                <input
                  type="text"
                  value={composeSubject}
                  onChange={(e) => setComposeSubject(e.target.value)}
                  placeholder="Subject"
                  className="flex-1 bg-transparent text-sm font-medium text-[var(--text-primary)] outline-none"
                />
              </div>
            </div>

            <textarea
              value={composeBody}
              onChange={(e) => setComposeBody(e.target.value)}
              placeholder="Write your message..."
              className="flex-1 resize-none bg-transparent p-5 text-sm leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none"
            />

            <div className="flex items-center justify-between border-t border-[var(--border-hairline)] px-5 py-3">
              <span className="font-mono text-[11px] text-[var(--text-muted)]">
                JMAP EmailSubmission · Dual-DKIM
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setComposeOpen(false)}
                  className="rounded-lg border border-[var(--border-hairline)] px-3.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                >
                  Discard
                </button>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 py-1.5 text-xs font-medium text-white hover:bg-[var(--accent-hover)]"
                >
                  <Send className="h-3.5 w-3.5" />
                  Send
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
