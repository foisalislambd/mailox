import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  Archive,
  ArrowLeft,
  Download,
  FileText,
  Info,
  Inbox,
  Keyboard,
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
  Undo2,
  X,
} from "lucide-react";
import { avatarColorClass, formatBytes, getInitials } from "../../lib/format";
import { ListSkeleton, Skeleton, useConfirm } from "../shared";
import {
  attachmentDownloadUrl,
  davListCollections,
  davQueryObjects,
  fetchWhoAmI,
  jmapDestroyEmail,
  jmapIdentityId,
  jmapListEmails,
  jmapListMailboxes,
  jmapMoveEmail,
  jmapSaveDraft,
  jmapSendEmail,
  jmapSetKeywords,
  parseVCard,
  uploadAttachment,
  type JmapEmail,
  type JmapMailbox,
  type UploadedAttachment,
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

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const DRAFT_KEY = "mailox.composeDraft.v1";
const RECENT_KEY = "mailox.recentRecipients.v1";
const MAX_ATTACH_TOTAL = 25 * 1024 * 1024;
const MAX_ATTACH_FILES = 10;

interface Suggestion {
  name: string;
  email: string;
  source: "Contact" | "Recent";
}

interface StagedFile {
  id: string;
  file: File;
  progress: number; // 0-100, real upload progress once sending starts
  status: "staged" | "uploading" | "uploaded" | "error";
  uploaded?: UploadedAttachment; // set after a successful upload; reused on retry
}

interface StoredDraft {
  compose: ComposeState;
  savedAt: number;
  username: string;
}

function composeHasContent(c: ComposeState): boolean {
  return Boolean(c.to.trim() || c.cc.trim() || c.bcc.trim() || c.subject.trim() || c.body.trim());
}

function readStoredDraft(): StoredDraft | null {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredDraft;
    if (!parsed?.compose || !composeHasContent({ ...EMPTY_COMPOSE, ...parsed.compose })) return null;
    return { ...parsed, compose: { ...EMPTY_COMPOSE, ...parsed.compose } };
  } catch {
    return null;
  }
}

/** Search operators: from:x subject:y has:attachment is:unread is:starred.
 *  Remaining words go to the server text search; operators filter locally. */
function parseSearch(raw: string) {
  const out = { text: "", from: "", subject: "", hasAttachment: false, unread: false, starred: false };
  const words: string[] = [];
  for (const word of raw.split(/\s+/).filter(Boolean)) {
    const m = word.match(/^(from|subject):(.+)$/i);
    if (m) {
      if (m[1].toLowerCase() === "from") out.from = m[2].toLowerCase();
      else out.subject = m[2].toLowerCase();
    } else if (/^has:attachment$/i.test(word)) out.hasAttachment = true;
    else if (/^is:unread$/i.test(word)) out.unread = true;
    else if (/^is:starred$/i.test(word)) out.starred = true;
    else words.push(word);
  }
  out.text = words.join(" ");
  return out;
}

function sortMailboxes(boxes: JmapMailbox[]): JmapMailbox[] {
  return [...boxes].sort(
    (a, b) =>
      (ROLE_ORDER[a.role ?? ""] ?? 10) - (ROLE_ORDER[b.role ?? ""] ?? 10) ||
      a.name.localeCompare(b.name),
  );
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
        className="flex h-9 w-9 items-center justify-center rounded-full text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none"
      >
        <Info aria-hidden className="h-3.5 w-3.5" />
      </button>
      <span
        role="tooltip"
        className={`pointer-events-none absolute z-40 hidden w-56 max-w-[80vw] ${side === "top" ? "bottom-full mb-0.5" : "top-full mt-0.5"} rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-2 text-left text-[11px] leading-snug font-normal whitespace-normal text-[var(--text-secondary)] shadow-sm group-hover:block group-focus-within:block ${align === "right" ? "right-0" : "left-0"}`}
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
  const confirm = useConfirm();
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
  const [showCcBcc, setShowCcBcc] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [composeError, setComposeError] = useState<string | null>(null);
  const [contactSuggestions, setContactSuggestions] = useState<Suggestion[]>([]);
  const [acField, setAcField] = useState<"to" | "cc" | "bcc" | null>(null);
  const [acIndex, setAcIndex] = useState(0);
  const [attachments, setAttachments] = useState<StagedFile[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [storedDraft, setStoredDraft] = useState<StoredDraft | null>(null);
  const [autosavedAt, setAutosavedAt] = useState<number | null>(null);
  const [pendingSend, setPendingSend] = useState<{ data: ComposeState; fileCount: number; seconds: number } | null>(null);
  const [swipe, setSwipe] = useState<{ id: string; dx: number } | null>(null);
  const identityIdRef = useRef<string | null>(null);
  const loadSeq = useRef(0);
  const hasLoadedRef = useRef(false);
  const activeMailboxIdRef = useRef("");
  const searchRef = useRef("");
  const displayedKeyRef = useRef("");
  const searchInputRef = useRef<HTMLInputElement>(null);
  const composeToRef = useRef<HTMLInputElement>(null);
  const composeBodyRef = useRef<HTMLTextAreaElement>(null);
  const composeFieldRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const shortcutsCloseRef = useRef<HTMLButtonElement>(null);
  const lastFocusRef = useRef<HTMLElement | null>(null);
  const composeTitleId = useId();
  const contactsLoadedRef = useRef(false);
  const pendingTimerRef = useRef<number | null>(null);
  const pendingTickRef = useRef<number | null>(null);
  const pendingRef = useRef<{ data: ComposeState; uploaded: UploadedAttachment[]; files: StagedFile[] } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const touchRef = useRef<{ id: string; x: number; y: number; dx: number; horizontal: boolean } | null>(null);
  const suppressClickRef = useRef(false);
  searchRef.current = search;

  const mailboxByRole = useMemo(() => {
    const map: Record<string, string> = {};
    for (const mb of mailboxes) {
      if (mb.role && !map[mb.role]) map[mb.role] = mb.id;
    }
    return map;
  }, [mailboxes]);

  const activeMailbox = mailboxes.find((m) => m.id === activeMailboxId) ?? null;

  const loadEmails = useCallback(
    async (mailboxId: string, searchText: string, force = false) => {
      if (!mailboxId) return;
      const key = `${mailboxId}\0${searchText}`;
      // Folder click + search effect used to fetch the same list twice.
      if (!force && displayedKeyRef.current === key) return;
      displayedKeyRef.current = key;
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
        displayedKeyRef.current = "";
        // Keep the previous list visible under an error banner instead of
        // blanking the pane on a transient failure.
        setError(e instanceof Error ? e.message : "Could not load mail.");
      } finally {
        if (seq === loadSeq.current) setLoadingMail(false);
      }
    },
    [],
  );

  const loadAll = useCallback(async () => {
    // Refresh must not unmount the workspace (focus/scroll/compose loss).
    if (!hasLoadedRef.current) setLoading(true);
    else setLoadingMail(true);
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
      const sorted = sortMailboxes(boxes);
      setMailboxes(sorted);
      const fallback = sorted.find((m) => m.role === "inbox")?.id ?? sorted[0]?.id ?? "";
      // Refresh keeps the open folder + search instead of jumping to Inbox.
      const target = sorted.some((m) => m.id === activeMailboxIdRef.current)
        ? activeMailboxIdRef.current
        : fallback;
      activeMailboxIdRef.current = target;
      setActiveMailboxId(target);
      setError(null);
      if (target) await loadEmails(target, parseSearch(searchRef.current).text, true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load webmail.");
    } finally {
      hasLoadedRef.current = true;
      setLoading(false);
      setLoadingMail(false);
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
    const t = window.setTimeout(() => void loadEmails(activeMailboxId, parseSearch(search).text), 300);
    return () => window.clearTimeout(t);
  }, [search, activeMailboxId, loadEmails]);

  const openCompose = useCallback((prefill: Partial<ComposeState> = {}) => {
    const next = { ...EMPTY_COMPOSE, ...prefill };
    setShowCcBcc(Boolean(next.cc || next.bcc));
    setComposeError(null);
    setAttachments([]);
    setAcField(null);
    setCompose(next);
  }, []);

  const composeOpen = compose !== null;

  // ---- local draft autosave + restore ----
  const persistDraft = useCallback(
    (data: ComposeState) => {
      if (!composeHasContent(data)) {
        localStorage.removeItem(DRAFT_KEY);
        setStoredDraft(null);
        setAutosavedAt(null);
        return;
      }
      const stored: StoredDraft = { compose: data, savedAt: Date.now(), username: who?.username ?? "" };
      try {
        localStorage.setItem(DRAFT_KEY, JSON.stringify(stored));
        setStoredDraft(stored);
        setAutosavedAt(stored.savedAt);
      } catch {
        /* storage full/blocked: autosave is best-effort */
      }
    },
    [who?.username],
  );

  const clearStoredDraft = useCallback(() => {
    localStorage.removeItem(DRAFT_KEY);
    setStoredDraft(null);
    setAutosavedAt(null);
  }, []);

  // Offer restore only for the signed-in user's own draft.
  useEffect(() => {
    if (!who) return;
    const stored = readStoredDraft();
    setStoredDraft(stored && (!stored.username || stored.username === who.username) ? stored : null);
  }, [who]);

  useEffect(() => {
    if (!compose) return;
    const t = window.setTimeout(() => persistDraft(compose), 600);
    return () => window.clearTimeout(t);
  }, [compose, persistDraft]);

  // ---- recipient suggestions: contacts (CardDAV) + recent addresses ----
  useEffect(() => {
    if (!composeOpen || !who?.mailbox || contactsLoadedRef.current) return;
    contactsLoadedRef.current = true;
    void (async () => {
      try {
        const cols = await davListCollections(who.username, "addressbooks");
        const found: Suggestion[] = [];
        for (const col of cols) {
          for (const obj of await davQueryObjects(col.href, "addressbook")) {
            const c = parseVCard(obj.data, obj.href, col.href, col.displayName);
            if (c?.email) found.push({ name: c.name, email: c.email, source: "Contact" });
          }
        }
        setContactSuggestions(found);
      } catch {
        /* autocomplete still works from recent addresses */
      }
    })();
  }, [composeOpen, who]);

  const suggestions = useMemo<Suggestion[]>(() => {
    const seen = new Map<string, Suggestion>();
    for (const sgt of contactSuggestions) seen.set(sgt.email.toLowerCase(), sgt);
    try {
      const recent = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]") as Suggestion[];
      for (const r of recent)
        if (r?.email && !seen.has(r.email.toLowerCase()))
          seen.set(r.email.toLowerCase(), { name: r.name || r.email, email: r.email, source: "Recent" });
    } catch {
      /* ignore */
    }
    for (const e of emails)
      for (const a of [...e.from, ...e.to, ...e.cc])
        if (a.email && a.email.toLowerCase() !== who?.username.toLowerCase() && !seen.has(a.email.toLowerCase()))
          seen.set(a.email.toLowerCase(), { name: a.name || a.email, email: a.email, source: "Recent" });
    return [...seen.values()];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contactSuggestions, emails, who?.username, composeOpen]);

  const acMatches = (field: "to" | "cc" | "bcc"): Suggestion[] => {
    if (!compose || acField !== field) return [];
    const value = compose[field];
    const token = value.slice(Math.max(value.lastIndexOf(","), value.lastIndexOf(";")) + 1).trim().toLowerCase();
    if (!token) return [];
    const already = new Set(splitAddresses(value).map((a) => a.toLowerCase()));
    return suggestions
      .filter(
        (sgt) =>
          !already.has(sgt.email.toLowerCase()) &&
          (sgt.name.toLowerCase().includes(token) || sgt.email.toLowerCase().includes(token)),
      )
      .slice(0, 6);
  };

  const pickSuggestion = (field: "to" | "cc" | "bcc", sgt: Suggestion) => {
    if (!compose) return;
    const value = compose[field];
    const cut = Math.max(value.lastIndexOf(","), value.lastIndexOf(";"));
    const head = cut >= 0 ? `${value.slice(0, cut + 1)} ` : "";
    setCompose({ ...compose, [field]: `${head}${sgt.email}, ` });
    setAcField(null);
    composeFieldRefs.current[field]?.focus();
  };

  // ---- attachments: staged + size-checked locally, uploaded to the
  // mail store (POST /api/v1/webmail/upload) when sending / saving a
  // draft, then referenced by blobId in the Email/set create. ----
  const addFiles = (files: FileList | File[]) => {
    const list = [...files];
    if (list.length === 0) return;
    const total = attachments.reduce((sum, a) => sum + a.file.size, 0);
    const incoming = list.reduce((sum, f) => sum + f.size, 0);
    if (attachments.length + list.length > MAX_ATTACH_FILES) {
      setComposeError(`At most ${MAX_ATTACH_FILES} files.`);
      return;
    }
    if (total + incoming > MAX_ATTACH_TOTAL) {
      setComposeError(
        `Files are too large: ${formatBytes(total + incoming)} of ${formatBytes(MAX_ATTACH_TOTAL)} max.`,
      );
      return;
    }
    setComposeError(null);
    for (const file of list) {
      const id = `${file.name}-${file.size}-${Math.random().toString(36).slice(2, 8)}`;
      setAttachments((prev) => [...prev, { id, file, progress: 0, status: "staged" }]);
    }
  };

  /**
   * Upload every staged file that has no blob yet, showing per-file
   * progress in compose. Already-uploaded files are reused, so a retry
   * after a failure only uploads what is missing. Throws on the first
   * failure; compose + files stay intact for the caller to report.
   */
  const uploadStaged = async (files: StagedFile[]): Promise<UploadedAttachment[]> => {
    const done: UploadedAttachment[] = [];
    for (const staged of files) {
      if (staged.uploaded) {
        done.push(staged.uploaded);
        continue;
      }
      setAttachments((prev) =>
        prev.map((a) => (a.id === staged.id ? { ...a, status: "uploading", progress: 0 } : a)),
      );
      try {
        const uploaded = await uploadAttachment(staged.file, (percent) =>
          setAttachments((prev) =>
            prev.map((a) => (a.id === staged.id ? { ...a, progress: percent } : a)),
          ),
        );
        staged.uploaded = uploaded;
        staged.status = "uploaded";
        staged.progress = 100;
        setAttachments((prev) =>
          prev.map((a) =>
            a.id === staged.id ? { ...a, status: "uploaded", progress: 100, uploaded } : a,
          ),
        );
        done.push(uploaded);
      } catch (e) {
        staged.status = "error";
        setAttachments((prev) =>
          prev.map((a) => (a.id === staged.id ? { ...a, status: "error" } : a)),
        );
        throw e;
      }
    }
    return done;
  };

  // Focus the first empty field (To for new mail, body for replies) and
  // restore focus to the opener when compose closes.
  useEffect(() => {
    if (!composeOpen) return;
    lastFocusRef.current = document.activeElement as HTMLElement | null;
    const t = window.setTimeout(() => {
      if (composeToRef.current && !composeToRef.current.value) composeToRef.current.focus();
      else composeBodyRef.current?.focus();
    }, 0);
    return () => {
      window.clearTimeout(t);
      lastFocusRef.current?.focus?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [composeOpen]);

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

  const visibleEmails = useMemo(() => {
    const q = parseSearch(search);
    return emails.filter((e) => {
      if (filterPill === "unread" || q.unread) {
        if (e.keywords["$seen"]) return false;
      }
      if ((filterPill === "attachments" || q.hasAttachment) && !e.hasAttachment) return false;
      if ((filterPill === "starred" || q.starred) && !e.keywords["$flagged"]) return false;
      if (
        q.from &&
        !e.from.some((a) => `${a.name ?? ""} ${a.email}`.toLowerCase().includes(q.from))
      )
        return false;
      if (q.subject && !e.subject.toLowerCase().includes(q.subject)) return false;
      return true;
    });
  }, [emails, filterPill, search]);

  const selected = visibleEmails.find((e) => e.id === selectedId) ?? null;

  const applyFilter = (pill: FilterPill) => {
    setFilterPill(pill);
    const next = emails.filter((e) => {
      if (pill === "unread") return !e.keywords["$seen"];
      if (pill === "attachments") return e.hasAttachment;
      if (pill === "starred") return !!e.keywords["$flagged"];
      return true;
    });
    if (!next.some((e) => e.id === selectedId)) setSelectedId(next[0]?.id ?? "");
  };

  const patchLocal = (id: string, patch: Partial<JmapEmail>) =>
    setEmails((prev) => prev.map((e) => (e.id === id ? { ...e, ...patch } : e)));

  const selectEmail = (email: JmapEmail, openMobile = true) => {
    setSelectedId(email.id);
    if (openMobile) setMobileReading(true);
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
    void jmapListMailboxes()
      .then((boxes) => setMailboxes(sortMailboxes(boxes)))
      .catch(() => undefined);

  // After move/delete, read the next message on desktop instead of a blank
  // pane; on mobile return to the list.
  const afterRemoval = (removedId: string) => {
    const idx = visibleEmails.findIndex((e) => e.id === removedId);
    const remaining = visibleEmails.filter((e) => e.id !== removedId);
    const next = remaining[Math.min(Math.max(idx, 0), remaining.length - 1)];
    setEmails((prev) => prev.filter((e) => e.id !== removedId));
    if (selectedId !== removedId) return; // e.g. swipe on a non-open row
    if (window.matchMedia("(min-width: 768px)").matches && next) {
      setSelectedId(next.id);
      setShowHtml(false);
    } else {
      setSelectedId(next?.id ?? "");
      setMobileReading(false);
    }
  };

  const moveEmail = async (email: JmapEmail, role: string, verb: string) => {
    const target = mailboxByRole[role];
    if (!target) {
      notify(`No ${role} mailbox exists on the server.`, "error");
      return;
    }
    try {
      await jmapMoveEmail(email.id, target);
      afterRemoval(email.id);
      notify(`${verb} “${email.subject}”`, "success");
      refreshMailboxes();
    } catch (e) {
      notify(e instanceof Error ? e.message : "Could not move message.", "error");
    }
  };

  const moveSelected = (role: string, verb: string) =>
    selected ? moveEmail(selected, role, verb) : Promise.resolve();

  const deleteForever = async () => {
    if (!selected) return;
    if (!(await confirm({ title: `Permanently delete “${selected.subject}”?`, message: "This cannot be undone.", confirmLabel: "Delete", danger: true }))) return;
    try {
      await jmapDestroyEmail(selected.id);
      afterRemoval(selected.id);
      notify("Message permanently deleted", "success");
      refreshMailboxes();
    } catch (e) {
      notify(e instanceof Error ? e.message : "Could not delete message.", "error");
    }
  };

  const markReadUnread = async () => {
    if (!selected) return;
    const seen = !!selected.keywords["$seen"];
    try {
      await jmapSetKeywords(selected.id, { $seen: seen ? null : true });
      patchLocal(selected.id, { keywords: { ...selected.keywords, $seen: !seen } });
      notify(seen ? "Marked as unread" : "Marked as read", "success");
    } catch (e) {
      notify(e instanceof Error ? e.message : "Could not update read state.", "error");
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

  const validateAddresses = (): boolean => {
    if (!compose) return false;
    for (const field of ["to", "cc", "bcc"] as const) {
      const bad = splitAddresses(compose[field]).find((a) => !EMAIL_RE.test(a));
      if (bad) {
        setShowCcBcc(true);
        setComposeError(`Invalid email address: ${bad}`);
        composeFieldRefs.current[field]?.focus();
        return false;
      }
    }
    if (splitAddresses(compose.to).length === 0) {
      setComposeError("Add at least one recipient.");
      composeFieldRefs.current.to?.focus();
      return false;
    }
    setComposeError(null);
    return true;
  };

  const rememberRecipients = (data: ComposeState) => {
    try {
      const prev = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]") as Suggestion[];
      const fresh = [...splitAddresses(data.to), ...splitAddresses(data.cc)].map((email) => ({
        name: email,
        email,
        source: "Recent" as const,
      }));
      const merged = [...fresh, ...prev.filter((r) => !fresh.some((f) => f.email === r.email))].slice(0, 30);
      localStorage.setItem(RECENT_KEY, JSON.stringify(merged));
    } catch {
      /* best-effort */
    }
  };

  const doSend = useCallback(
    async (data: ComposeState, uploaded: UploadedAttachment[] = [], files: StagedFile[] = []) => {
      setSending(true);
      try {
        await jmapSendEmail(
          {
            to: splitAddresses(data.to),
            cc: splitAddresses(data.cc),
            bcc: splitAddresses(data.bcc),
            subject: data.subject.trim() || "(no subject)",
            body: data.body,
            inReplyTo: data.inReplyTo,
            references: data.references,
            attachments: uploaded,
          },
          mailboxByRole,
          identityIdRef.current,
        );
        clearStoredDraft();
        rememberRecipients(data);
        notify("Message sent", "success");
        if (activeMailbox?.role === "sent" || activeMailbox?.role === "drafts") {
          void loadEmails(activeMailboxId, parseSearch(search).text, true);
        }
        refreshMailboxes();
      } catch (e) {
        // Never lose the message: reopen compose with everything intact,
        // staged files included (uploaded blobs are reused on retry).
        notify(e instanceof Error ? e.message : "Send failed.", "error");
        openCompose(data);
        setAttachments(files);
      } finally {
        setSending(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mailboxByRole, activeMailbox?.role, activeMailboxId, search, loadEmails, notify, clearStoredDraft, openCompose],
  );
  const doSendRef = useRef(doSend);
  doSendRef.current = doSend;

  const clearPendingTimers = () => {
    if (pendingTimerRef.current) window.clearTimeout(pendingTimerRef.current);
    if (pendingTickRef.current) window.clearInterval(pendingTickRef.current);
    pendingTimerRef.current = null;
    pendingTickRef.current = null;
  };

  const flushPendingSend = () => {
    const pending = pendingRef.current;
    clearPendingTimers();
    pendingRef.current = null;
    setPendingSend(null);
    if (pending) void doSendRef.current(pending.data, pending.uploaded, pending.files);
  };

  const undoPendingSend = () => {
    const pending = pendingRef.current;
    clearPendingTimers();
    pendingRef.current = null;
    setPendingSend(null);
    if (pending) {
      openCompose(pending.data);
      setAttachments(pending.files);
    }
  };

  // If the workspace unmounts during the undo window, send immediately
  // instead of silently dropping the message.
  useEffect(
    () => () => {
      const pending = pendingRef.current;
      if (pending) void doSendRef.current(pending.data, pending.uploaded, pending.files);
    },
    [],
  );

  /**
   * Upload attachments first (per-file progress stays visible in
   * compose; a failure keeps compose + files and sends nothing), then
   * send with a 5-second undo window (client-side delay).
   */
  const sendCompose = async () => {
    if (!compose || sending) return;
    if (!validateAddresses()) return;
    if (!compose.subject.trim() && !(await confirm({ title: "Send without a subject?", confirmLabel: "Send anyway" }))) return;
    const data = compose;
    const files = attachments;
    let uploaded: UploadedAttachment[] = [];
    if (files.length > 0) {
      setSending(true);
      setComposeError(null);
      try {
        uploaded = await uploadStaged(files);
      } catch (e) {
        setComposeError(
          e instanceof Error ? e.message : "Attachment upload failed. Nothing was sent.",
        );
        setSending(false);
        return;
      }
      setSending(false);
    }
    if (pendingRef.current) flushPendingSend(); // never queue two silently
    pendingRef.current = { data, uploaded, files };
    setPendingSend({ data, fileCount: files.length, seconds: 5 });
    setCompose(null);
    setAttachments([]);
    pendingTickRef.current = window.setInterval(
      () => setPendingSend((prev) => (prev ? { ...prev, seconds: Math.max(0, prev.seconds - 1) } : prev)),
      1000,
    );
    pendingTimerRef.current = window.setTimeout(flushPendingSend, 5000);
  };

  const saveDraft = async () => {
    if (!compose || sending) return;
    if ((compose.to || compose.cc || compose.bcc) && !validateAddresses()) return;
    const draftsId = mailboxByRole["drafts"];
    if (!draftsId) {
      notify("No Drafts mailbox exists on the server.", "error");
      return;
    }
    setSending(true);
    setComposeError(null);
    try {
      const uploaded = attachments.length > 0 ? await uploadStaged(attachments) : [];
      await jmapSaveDraft(
        {
          to: splitAddresses(compose.to),
          cc: splitAddresses(compose.cc),
          bcc: splitAddresses(compose.bcc),
          subject: compose.subject.trim() || "(no subject)",
          body: compose.body,
          attachments: uploaded,
        },
        draftsId,
      );
      clearStoredDraft();
      setCompose(null);
      setAttachments([]);
      notify("Draft saved", "success");
      refreshMailboxes();
    } catch (e) {
      // Compose + files stay open so nothing is lost.
      const message = e instanceof Error ? e.message : "Could not save draft.";
      setComposeError(message);
      notify(message, "error");
    } finally {
      setSending(false);
    }
  };

  /** Close keeps the local autosave; Discard deletes it. */
  const closeCompose = () => {
    if (sending) return;
    if (compose && composeHasContent(compose)) {
      persistDraft(compose);
      notify(
        attachments.length > 0
          ? "Draft saved on this device (attachments are not saved with it)"
          : "Draft saved on this device",
        "info",
      );
    }
    setCompose(null);
    setAttachments([]);
  };

  const discardCompose = async () => {
    if (
      compose &&
      composeHasContent(compose) &&
      !(await confirm({ title: "Discard this message?", message: "The saved draft on this device will be deleted.", confirmLabel: "Discard", danger: true }))
    )
      return;
    clearStoredDraft();
    setCompose(null);
    setAttachments([]);
  };

  // Keyboard shortcuts: / search, c compose, j/k move, r reply, s star,
  // u read/unread, e archive, # trash, ? help. Ignored while typing.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (
        t &&
        (t.tagName === "INPUT" ||
          t.tagName === "TEXTAREA" ||
          t.tagName === "SELECT" ||
          t.isContentEditable)
      )
        return;
      if (compose || shortcutsOpen) return;
      const idx = visibleEmails.findIndex((m) => m.id === selectedId);
      switch (e.key) {
        case "/":
          e.preventDefault();
          setMobileReading(false);
          searchInputRef.current?.focus();
          searchInputRef.current?.select();
          break;
        case "c":
          openCompose();
          break;
        case "?":
          setShortcutsOpen(true);
          break;
        case "j":
        case "k": {
          const next = visibleEmails[idx + (e.key === "j" ? 1 : -1)];
          if (next)
            selectEmail(next, window.matchMedia("(min-width: 768px)").matches);
          break;
        }
        case "r":
          if (selected) reply(false);
          break;
        case "a":
          if (selected) reply(true);
          break;
        case "f":
          if (selected) forward();
          break;
        case "Enter":
          if (selected && t?.tagName !== "BUTTON") setMobileReading(true);
          break;
        case "s":
          if (selected) void toggleStar(selected);
          break;
        case "u":
          if (selected) void markReadUnread();
          break;
        case "e":
          if (selected && activeMailbox?.role !== "archive")
            void moveSelected("archive", "Archived");
          break;
        case "#":
          if (selected && activeMailbox?.role !== "trash")
            void moveSelected("trash", "Moved to Trash");
          break;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  useEffect(() => {
    if (!shortcutsOpen) return;
    const prev = document.activeElement as HTMLElement | null;
    shortcutsCloseRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setShortcutsOpen(false);
      if (e.key === "Tab") {
        // Single-button dialog: keep focus inside.
        e.preventDefault();
        shortcutsCloseRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      prev?.focus?.();
    };
  }, [shortcutsOpen]);

  if (loading) {
    return (
      <div role="status" aria-busy="true" aria-label="Loading webmail" className="flex h-full w-full overflow-hidden bg-[var(--bg-canvas)]">
        <span className="sr-only">Loading webmail…</span>
        <div aria-hidden="true" className="hidden w-52 shrink-0 flex-col gap-1.5 border-r border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2.5 lg:flex">
          <Skeleton className="mb-2 h-10 w-full" />
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-9 w-full" />
          ))}
        </div>
        <div className="flex w-full min-w-0 shrink-0 flex-col border-r border-[var(--border-hairline)] md:w-[19rem]">
          <div aria-hidden="true" className="space-y-2 border-b border-[var(--border-hairline)] p-2.5">
            <Skeleton className="h-10 w-full" />
            <div className="flex gap-1">
              <Skeleton className="h-8 w-16" />
              <Skeleton className="h-8 w-20" />
              <Skeleton className="h-8 w-24" />
            </div>
          </div>
          <ListSkeleton rows={8} label="Loading messages" />
        </div>
        <div aria-hidden="true" className="hidden min-w-0 flex-1 p-5 md:block">
          <Skeleton className="h-5 w-2/5" />
          <Skeleton className="mt-4 h-3.5 w-3/5" />
          <div className="mt-6 space-y-2">
            <Skeleton className="h-3.5 w-full" />
            <Skeleton className="h-3.5 w-11/12" />
            <Skeleton className="h-3.5 w-4/5" />
          </div>
        </div>
      </div>
    );
  }

  if (who && !who.mailbox) {
    return (
      <div className="flex h-full items-center justify-center p-6">
        <div className="max-w-md space-y-2 text-center">
          <Mail className="mx-auto h-6 w-6 text-[var(--text-muted)]" />
          <p className="flex items-center justify-center gap-1 text-sm font-semibold text-[var(--text-primary)]">
            No mailbox
            <InfoTip label="This account has no mailbox. Sign in with a mailbox account to read and send mail." />
          </p>
          <p className="font-mono text-xs break-all text-[var(--text-secondary)]">
            {who.username}
            {who.isAdmin ? " (admin)" : ""}
          </p>
          {who.isAdmin && (
            <p className="pt-2">
              <a href="/admin/mailboxes" className="mx-btn mx-btn-primary">
                Open mailboxes
              </a>
            </p>
          )}
          {error && <p className="text-sm text-rose-600 dark:text-rose-400">{error}</p>}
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
    "flex min-h-10 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium whitespace-nowrap text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none sm:min-h-9";
  const filterCounts: Record<FilterPill, number> = {
    all: emails.length,
    unread: emails.filter((e) => !e.keywords["$seen"]).length,
    attachments: emails.filter((e) => e.hasAttachment).length,
    starred: emails.filter((e) => e.keywords["$flagged"]).length,
  };

  return (
    <div className="relative flex h-full w-full overflow-hidden bg-[var(--bg-canvas)]">
      <aside className="hidden w-52 shrink-0 flex-col border-r border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2.5 lg:flex">
        <button
          onClick={() => openCompose()}
          className="mb-2.5 flex min-h-10 items-center justify-center gap-2 rounded-lg bg-[var(--accent)] px-3 text-[13px] font-semibold text-white transition-colors hover:bg-[var(--accent-hover)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-2 focus-visible:outline-none"
        >
          <PenSquare className="h-4 w-4" /> Compose
        </button>
        <nav aria-label="Folders" className="space-y-0.5">
          {mailboxes.map((mb) => (
            <button
              key={mb.id}
              onClick={() => {
                activeMailboxIdRef.current = mb.id;
                setActiveMailboxId(mb.id);
                setFilterPill("all");
              }}
              aria-current={mb.id === activeMailboxId ? "page" : undefined}
              aria-label={mb.unreadEmails > 0 ? `${mb.name}, ${mb.unreadEmails} unread` : mb.name}
              className={`flex min-h-10 w-full items-center gap-2 rounded-lg px-2.5 text-left text-[13px] transition-colors sm:min-h-9 focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none ${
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
                <span aria-hidden className="rounded-full bg-[var(--accent)] px-1.5 text-[11px] font-semibold text-white tabular-nums">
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
              <div
                role="progressbar"
                aria-label="Mailbox storage used"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={quotaPct}
                className="h-1.5 overflow-hidden rounded bg-[var(--bg-hover)]"
              >
                <div
                  className={`h-full transition-[width] duration-300 motion-reduce:transition-none ${
                    quotaPct >= 95 ? "bg-rose-500" : quotaPct >= 80 ? "bg-amber-500" : "bg-[var(--accent)]"
                  }`}
                  style={{ width: `${quotaPct}%` }}
                />
              </div>
              <p className="mt-1 text-[11px] text-[var(--text-muted)]">
                {formatBytes(quota.usedBytes)} / {formatBytes(quota.quotaBytes)}
              </p>
            </div>
          )}
        </div>
      </aside>

      <section
        className={`${mobileReading ? "hidden md:flex" : "flex"} w-full min-w-0 shrink-0 flex-col border-r border-[var(--border-hairline)] md:w-[19rem]`}
        aria-label="Messages"
      >
        <div className="space-y-1.5 border-b border-[var(--border-hairline)] px-2.5 py-2">
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
              <input
                ref={searchInputRef}
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape" && search) {
                    e.stopPropagation();
                    setSearch("");
                  }
                }}
                placeholder="Search mail"
                aria-label="Search mail"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="search"
                className="h-10 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] pr-10 pl-8 text-base text-[var(--text-primary)] transition-colors outline-none placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--ring)] md:text-[13px] [&::-webkit-search-cancel-button]:hidden"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => {
                    setSearch("");
                    searchInputRef.current?.focus();
                  }}
                  aria-label="Clear search"
                  className="absolute top-1/2 right-0.5 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-md text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none"
                >
                  <X aria-hidden className="h-4 w-4" />
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => setShortcutsOpen(true)}
              title="Keyboard shortcuts (?)"
              aria-label="Keyboard shortcuts"
              className="hidden h-10 w-10 shrink-0 items-center justify-center rounded-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none md:flex"
            >
              <Keyboard aria-hidden className="h-4 w-4" />
            </button>
            <button
              onClick={() => void loadAll()}
              title="Refresh"
              aria-label="Refresh"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none md:h-10 md:w-10"
            >
              <RefreshCw className={`h-4 w-4 ${loadingMail ? "animate-spin motion-reduce:animate-none" : ""}`} />
            </button>
            <button
              onClick={() => openCompose()}
              className="flex h-10 shrink-0 items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 text-[13px] font-semibold text-white transition-colors hover:bg-[var(--accent-hover)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none lg:hidden"
            >
              <PenSquare className="h-4 w-4" /> Compose
            </button>
          </div>
          <nav
            aria-label="Folders"
            className="-mx-2.5 flex gap-1 overflow-x-auto px-2.5 pb-0.5 [scrollbar-width:none] lg:hidden [&::-webkit-scrollbar]:hidden"
          >
            {mailboxes.map((mb) => (
              <button
                key={mb.id}
                onClick={() => {
                  activeMailboxIdRef.current = mb.id;
                  setActiveMailboxId(mb.id);
                  setFilterPill("all");
                  setMobileReading(false);
                }}
                aria-current={mb.id === activeMailboxId ? "page" : undefined}
                className={`flex min-h-10 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium whitespace-nowrap sm:min-h-9 transition-colors focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none ${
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
          <div className="-mx-2.5 flex gap-1 overflow-x-auto px-2.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {(
              [
                ["all", "All"],
                ["unread", "Unread"],
                ["attachments", "Has attachment"],
                ["starred", "Starred"],
              ] as [FilterPill, string][]
            ).map(([pill, label]) => (
              <button
                key={pill}
                onClick={() => applyFilter(pill)}
                aria-pressed={filterPill === pill}
                className={`flex min-h-10 shrink-0 items-center gap-1.5 rounded-lg px-3 text-xs font-medium whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none sm:min-h-9 ${
                  filterPill === pill
                    ? "bg-[var(--accent)] text-white"
                    : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                }`}
              >
                {label}
                {pill !== "all" && filterCounts[pill] > 0 && (
                  <span
                    aria-hidden
                    className={`rounded-full px-1.5 text-[11px] font-semibold tabular-nums ${
                      filterPill === pill ? "bg-white/25 text-white" : "bg-[var(--bg-hover)] text-[var(--text-muted)]"
                    }`}
                  >
                    {filterCounts[pill]}
                  </span>
                )}
              </button>
            ))}
            <span role="status" className="sr-only">
              {visibleEmails.length} message{visibleEmails.length === 1 ? "" : "s"}
              {activeMailbox ? ` in ${activeMailbox.name}` : ""}
            </span>
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="mx-2.5 mt-2.5 flex items-start gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs font-medium break-words text-rose-700 dark:text-rose-300"
          >
            <TriangleAlert aria-hidden className="mt-px h-3.5 w-3.5 shrink-0" />
            <span className="min-w-0 flex-1">{error}</span>
            <button
              onClick={() => void loadAll()}
              className="-my-1 min-h-9 shrink-0 rounded-md px-2 font-semibold underline-offset-2 transition-colors hover:bg-rose-500/10 hover:underline focus-visible:ring-2 focus-visible:ring-rose-500 focus-visible:outline-none"
            >
              Retry
            </button>
          </div>
        )}
        {loadingMail && emails.length === 0 ? (
          <ListSkeleton rows={8} label="Loading messages" />
        ) : visibleEmails.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-1.5 p-6 text-center">
            <Mail aria-hidden className="h-6 w-6 text-[var(--text-muted)]" />
            <p className="text-sm font-medium text-[var(--text-secondary)]">
              {search
                ? `No matches for “${search}”.`
                : filterPill !== "all"
                  ? "No messages match this filter."
                  : activeMailbox?.role === "inbox"
                    ? "No messages in Inbox."
                    : activeMailbox
                      ? `${activeMailbox.name} is empty.`
                      : "Nothing here."}
            </p>
            {!search && filterPill === "all" && activeMailbox?.role !== "trash" && (
              <button
                onClick={() => openCompose()}
                className="mt-1 flex min-h-10 items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 text-xs font-semibold text-white transition-colors hover:bg-[var(--accent-hover)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none"
              >
                <PenSquare aria-hidden className="h-3.5 w-3.5" /> Compose
              </button>
            )}
            {(search || filterPill !== "all") && (
              <button
                onClick={() => {
                  setSearch("");
                  applyFilter("all");
                }}
                className="mt-1 min-h-10 rounded-lg border border-[var(--border-hairline)] px-3 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none"
              >
                {search ? "Clear search" : "Show all"}
              </button>
            )}
          </div>
        ) : (
          <ul
            aria-busy={loadingMail}
            onKeyDown={(e) => {
              if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
              const items = Array.from(
                e.currentTarget.querySelectorAll<HTMLButtonElement>("[data-mail-row]"),
              );
              const i = items.indexOf(document.activeElement as HTMLButtonElement);
              const next = items[i + (e.key === "ArrowDown" ? 1 : -1)];
              if (next) {
                e.preventDefault();
                next.focus();
              }
            }}
            className="min-h-0 flex-1 divide-y divide-[var(--border-hairline)] overflow-y-auto"
          >
            {visibleEmails.map((email) => {
              const unread = !email.keywords["$seen"];
              const swipeDx = swipe?.id === email.id ? swipe.dx : 0;
              const rightAction =
                activeMailbox?.role === "trash"
                  ? { role: "inbox", verb: "Restored", label: "Restore" }
                  : activeMailbox?.role !== "archive"
                    ? { role: "archive", verb: "Archived", label: "Archive" }
                    : null;
              const leftAction =
                activeMailbox?.role !== "trash"
                  ? { role: "trash", verb: "Moved to Trash", label: "Trash" }
                  : null;
              return (
                <li
                  key={email.id}
                  className="relative overflow-hidden"
                  onTouchStart={(e) => {
                    const t = e.touches[0];
                    touchRef.current = { id: email.id, x: t.clientX, y: t.clientY, dx: 0, horizontal: false };
                  }}
                  onTouchMove={(e) => {
                    const start = touchRef.current;
                    if (!start || start.id !== email.id) return;
                    const t = e.touches[0];
                    const dx = t.clientX - start.x;
                    const dy = t.clientY - start.y;
                    if (!start.horizontal && Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy) * 1.5)
                      start.horizontal = true;
                    if (start.horizontal) {
                      start.dx = Math.max(-120, Math.min(120, dx));
                      setSwipe({ id: email.id, dx: start.dx });
                    }
                  }}
                  onTouchEnd={() => {
                    const start = touchRef.current;
                    touchRef.current = null;
                    setSwipe(null);
                    if (!start?.horizontal) return;
                    suppressClickRef.current = true;
                    window.setTimeout(() => (suppressClickRef.current = false), 350);
                    if (start.dx > 72 && rightAction)
                      void moveEmail(email, rightAction.role, rightAction.verb);
                    else if (start.dx < -72 && leftAction)
                      void moveEmail(email, leftAction.role, leftAction.verb);
                  }}
                >
                  <div
                    aria-hidden
                    className="absolute inset-0 flex items-center justify-between px-4 text-xs font-semibold"
                  >
                    <span className={swipeDx > 8 && rightAction ? "text-[var(--accent-text)]" : "text-transparent"}>
                      {rightAction?.label ?? ""}
                    </span>
                    <span className={swipeDx < -8 && leftAction ? "text-rose-600 dark:text-rose-400" : "text-transparent"}>
                      {leftAction?.label ?? ""}
                    </span>
                  </div>
                  <div
                    className={`relative flex items-stretch bg-[var(--bg-canvas)] transition-colors hover:bg-[var(--bg-hover)] ${
                      swipeDx === 0 ? "transition-transform duration-150 motion-reduce:transition-none" : ""
                    } ${
                      email.id === selectedId
                        ? "bg-[var(--accent-soft)] shadow-[inset_2px_0_0_var(--accent)]"
                        : ""
                    }`}
                    style={swipeDx ? { transform: `translateX(${swipeDx}px)` } : undefined}
                  >
                  <button
                    data-mail-row
                    onClick={() => {
                      if (!suppressClickRef.current) selectEmail(email);
                    }}
                    aria-current={email.id === selectedId ? "true" : undefined}
                    aria-label={`${unread ? "Unread, " : ""}${senderLabel(email)}, ${email.subject || "(no subject)"}, ${formatWhen(email.receivedAt)}${email.hasAttachment ? ", has attachment" : ""}`}
                    className="min-h-10 min-w-0 flex-1 px-3 py-2.5 text-left focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--accent)] focus-visible:outline-none"
                  >
                    <div className="flex items-center gap-2">
                      <span
                        aria-hidden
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
                      {email.hasAttachment && (
                        <Paperclip aria-hidden className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                      )}
                      {unread && (
                        <span aria-hidden className="h-2 w-2 shrink-0 rounded-full bg-[var(--accent)]" />
                      )}
                      <span
                        title={email.receivedAt ? new Date(email.receivedAt).toLocaleString() : undefined}
                        className="shrink-0 text-[11px] text-[var(--text-muted)] tabular-nums"
                      >
                        {formatWhen(email.receivedAt)}
                      </span>
                    </div>
                    <p
                      className={`mt-0.5 truncate text-[13px] ${
                        unread
                          ? "font-medium text-[var(--text-primary)]"
                          : "text-[var(--text-secondary)]"
                      }`}
                    >
                      {email.subject}
                    </p>
                    <p className="truncate text-xs text-[var(--text-muted)]">{email.preview}</p>
                  </button>
                  <button
                    type="button"
                    onClick={() => void toggleStar(email)}
                    aria-pressed={!!email.keywords["$flagged"]}
                    aria-label={`${email.keywords["$flagged"] ? "Unstar" : "Star"} “${email.subject || "(no subject)"}”`}
                    title={email.keywords["$flagged"] ? "Unstar" : "Star"}
                    className="flex w-10 shrink-0 items-center justify-center text-[var(--text-muted)] transition-colors hover:text-amber-500 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--accent)] focus-visible:outline-none"
                  >
                    <Star
                      aria-hidden
                      className={`h-4 w-4 ${email.keywords["$flagged"] ? "fill-amber-400 text-amber-400" : ""}`}
                    />
                  </button>
                  </div>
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
          <div className="flex h-full flex-col items-center justify-center gap-1.5 p-6 text-center">
            <MailOpen className="h-6 w-6 text-[var(--text-muted)]" />
            <p className="text-sm text-[var(--text-muted)]">
              {error ? "Mail could not be loaded." : "Select a message."}
            </p>
          </div>
        ) : (
          <article className="w-full p-4 sm:p-5">
            <button
              onClick={() => setMobileReading(false)}
              className="-ml-2 mb-2 flex min-h-10 items-center gap-1 rounded-lg px-2 text-sm font-medium text-[var(--accent-text)] transition-colors hover:bg-[var(--bg-hover)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none md:hidden"
            >
              <ArrowLeft className="h-4 w-4" /> {activeMailbox?.name ?? "Back"}
            </button>
            <h2 className="text-base font-semibold break-words text-[var(--text-primary)]">{selected.subject}</h2>
            <div className="mt-3 flex flex-wrap items-center gap-1 border-b border-[var(--border-hairline)] pb-2">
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
              <button onClick={() => void markReadUnread()} className={actionBtn}>
                <MailOpen aria-hidden className="h-3.5 w-3.5" />{" "}
                {selected.keywords["$seen"] ? "Mark unread" : "Mark read"}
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
                    className="flex min-h-10 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium whitespace-nowrap text-rose-600 transition-colors hover:bg-rose-500/10 focus-visible:ring-2 focus-visible:ring-rose-500 focus-visible:outline-none dark:text-rose-400 sm:min-h-9"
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

            <dl className="space-y-1 py-2.5 text-sm">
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
              <div className="mb-3 space-y-1.5">
                {selected.attachments.map((att, i) => {
                  const downloadUrl = attachmentDownloadUrl(att);
                  const isImage = att.type.toLowerCase().startsWith("image/");
                  const previewUrl = isImage ? attachmentDownloadUrl(att, { inline: true }) : null;
                  return (
                    <div
                      key={`${att.blobId ?? att.name ?? i}`}
                      className="flex min-h-10 items-center gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1 text-sm text-[var(--text-secondary)]"
                    >
                      {previewUrl ? (
                        <a
                          href={previewUrl}
                          target="_blank"
                          rel="noreferrer"
                          aria-label={`Preview ${att.name ?? "image attachment"}`}
                          className="shrink-0 rounded-md focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none"
                        >
                          <img
                            src={previewUrl}
                            alt=""
                            loading="lazy"
                            className="h-10 w-10 rounded-md border border-[var(--border-hairline)] object-cover"
                          />
                        </a>
                      ) : (
                        <Paperclip aria-hidden className="h-4 w-4 shrink-0" />
                      )}
                      <span className="min-w-0 flex-1 truncate">{att.name ?? "attachment"}</span>
                      <span className="text-xs text-[var(--text-muted)]">{formatBytes(att.size)}</span>
                      {downloadUrl ? (
                        <a
                          href={downloadUrl}
                          download={att.name ?? "attachment"}
                          aria-label={`Download ${att.name ?? "attachment"}`}
                          className="flex min-h-10 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none sm:min-h-9"
                        >
                          <Download aria-hidden className="h-3.5 w-3.5" />
                          Download
                        </a>
                      ) : (
                        <InfoTip
                          align="right"
                          label="Download unavailable — this attachment has no blob reference from the mail store."
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {selected.htmlBody && selected.textBody && (
              <div className="mb-2.5 flex gap-1">
                <button
                  onClick={() => setShowHtml(false)}
                  aria-pressed={!showHtml} className={`min-h-10 rounded-lg px-3 text-xs font-medium transition-colors sm:min-h-9 focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none ${!showHtml ? "bg-[var(--accent)] text-white" : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"}`}
                >
                  Text
                </button>
                <button
                  onClick={() => setShowHtml(true)}
                  aria-pressed={showHtml}
                  className={`min-h-10 rounded-lg px-3 text-xs font-medium transition-colors sm:min-h-9 focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none ${showHtml ? "bg-[var(--accent)] text-white" : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"}`}
                >
                  HTML
                </button>
              </div>
            )}
            {selected.htmlBody && (showHtml || !selected.textBody) ? (
              <iframe
                title={`Message body: ${selected.subject || "No subject"}`}
                sandbox=""
                srcDoc={selected.htmlBody}
                className="h-[60vh] w-full rounded-lg border border-[var(--border-hairline)] bg-white"
              />
            ) : (
              <pre className="font-sans text-sm leading-relaxed break-words whitespace-pre-wrap text-[var(--text-primary)]">
                {selected.textBody || selected.preview || "No message body."}
              </pre>
            )}
          </article>
        )}
      </section>

      {shortcutsOpen && (
        <div
          className="mx-fade fixed inset-0 z-50 flex items-end justify-center bg-black/30 sm:items-center sm:p-4"
          onClick={() => setShortcutsOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Keyboard shortcuts"
            className="mx-pop max-h-[92dvh] w-full max-w-sm overflow-y-auto overscroll-contain rounded-t-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-md sm:rounded-xl sm:pb-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div aria-hidden className="mx-auto mb-3 h-1 w-10 rounded-full bg-[var(--border-strong)] sm:hidden" />
            <div className="flex items-center justify-between">
              <h3 className="text-[15px] font-semibold text-[var(--text-primary)]">
                Keyboard shortcuts
              </h3>
              <button
                ref={shortcutsCloseRef}
                type="button"
                onClick={() => setShortcutsOpen(false)}
                aria-label="Close shortcuts"
                className="flex h-10 w-10 items-center justify-center rounded-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none"
              >
                <X aria-hidden className="h-4 w-4" />
              </button>
            </div>
            <dl className="mt-2 space-y-1 text-[13px] text-[var(--text-secondary)]">
              {(
                [
                  ["/", "Search"],
                  ["c", "Compose"],
                  ["j / k", "Next / previous message"],
                  ["r / a", "Reply / reply all"],
                  ["f", "Forward"],
                  ["Enter", "Open message"],
                  ["s", "Star / unstar"],
                  ["u", "Mark read / unread"],
                  ["e", "Archive"],
                  ["#", "Move to Trash"],
                  ["Ctrl/⌘ + Enter", "Send (in compose)"],
                  ["Esc", "Close compose / dialog"],
                  ["?", "This help"],
                  ["Swipe → / ←", "Archive / Trash (touch)"],
                ] as const
              ).map(([key, label]) => (
                <div key={key} className="flex items-center justify-between gap-3 py-1">
                  <dt>
                    <kbd className="rounded border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--text-primary)]">
                      {key}
                    </kbd>
                  </dt>
                  <dd>{label}</dd>
                </div>
              ))}
            </dl>
          </div>
        </div>
      )}

      {compose && (
        <div
          role="dialog"
          aria-modal="false"
          aria-labelledby={composeTitleId}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.stopPropagation();
              closeCompose();
            }
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              void sendCompose();
            }
          }}
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes("Files")) {
              e.preventDefault();
              setDragOver(true);
            }
          }}
          onDragLeave={(e) => {
            if (e.currentTarget === e.target) setDragOver(false);
          }}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            addFiles(e.dataTransfer.files);
          }}
          className={`mx-pop fixed inset-0 z-50 flex flex-col overflow-hidden bg-[var(--bg-surface)] pt-[env(safe-area-inset-top)] sm:inset-auto sm:right-4 sm:bottom-4 sm:max-h-[calc(100dvh-2rem)] sm:w-[min(560px,calc(100vw-2rem))] sm:rounded-xl sm:border sm:pt-0 sm:shadow-md ${
            dragOver ? "border-2 border-dashed border-[var(--accent)]" : "sm:border-[var(--border-hairline)]"
          }`}
        >
          {dragOver && (
            <p
              role="status"
              className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-[var(--accent-soft)]/80 text-sm font-semibold text-[var(--accent-text)]"
            >
              Drop files to attach (max {formatBytes(MAX_ATTACH_TOTAL)})
            </p>
          )}
          <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-3.5 py-2">
            <p id={composeTitleId} className="text-sm font-semibold text-[var(--text-primary)]">
              {compose.inReplyTo
                ? "Reply"
                : compose.subject.startsWith("Fwd:")
                  ? "Forward"
                  : "New message"}
            </p>
            <button
              onClick={closeCompose}
              className="flex h-10 w-10 items-center justify-center rounded-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none"
              aria-label="Close compose"
            >
              <X aria-hidden className="h-4 w-4" />
            </button>
          </div>
          <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-3.5 py-2.5">
            <p className="truncate text-xs text-[var(--text-muted)]">
              From{" "}
              <span className="font-mono text-[var(--text-secondary)]">
                {who?.mailbox?.displayName
                  ? `${who.mailbox.displayName} <${who.username}>`
                  : who?.username}
              </span>
            </p>
            {composeError && (
              <p
                role="alert"
                className="flex gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs font-medium break-words text-rose-700 dark:text-rose-300"
              >
                <TriangleAlert aria-hidden className="mt-px h-3.5 w-3.5 shrink-0" />
                {composeError}
              </p>
            )}
            {(
              [
                ["to", "To"],
                ["cc", "Cc"],
                ["bcc", "Bcc"],
              ] as const
            )
              .filter(([field]) => field === "to" || showCcBcc)
              .map(([field, label]) => (
                <div key={field} className="flex items-center gap-2 text-sm">
                  <label
                    htmlFor={`compose-${field}`}
                    className="w-14 shrink-0 text-xs font-medium text-[var(--text-muted)]"
                  >
                    {label}
                  </label>
                  <div className="relative min-w-0 flex-1">
                    <input
                      id={`compose-${field}`}
                      ref={(el) => {
                        composeFieldRefs.current[field] = el;
                        if (field === "to") composeToRef.current = el;
                      }}
                      value={compose[field]}
                      role="combobox"
                      aria-expanded={acMatches(field).length > 0}
                      aria-controls={`compose-${field}-suggestions`}
                      aria-autocomplete="list"
                      onChange={(e) => {
                        setCompose({ ...compose, [field]: e.target.value });
                        setAcField(field);
                        setAcIndex(0);
                        if (composeError) setComposeError(null);
                      }}
                      onFocus={() => setAcField(field)}
                      onBlur={() => window.setTimeout(() => setAcField(null), 150)}
                      onKeyDown={(e) => {
                        const matches = acMatches(field);
                        if (matches.length === 0) return;
                        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                          e.preventDefault();
                          setAcIndex((i) =>
                            e.key === "ArrowDown"
                              ? Math.min(matches.length - 1, i + 1)
                              : Math.max(0, i - 1),
                          );
                        } else if (e.key === "Enter" || e.key === "Tab") {
                          e.preventDefault();
                          pickSuggestion(field, matches[Math.min(acIndex, matches.length - 1)]);
                        } else if (e.key === "Escape") {
                          e.stopPropagation();
                          setAcField(null);
                        }
                      }}
                      placeholder={field === "to" ? "Name or email…" : ""}
                      type="text"
                      inputMode="email"
                      autoComplete="off"
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      aria-invalid={composeError ? true : undefined}
                      className="h-10 w-full min-w-0 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 font-mono text-base text-[var(--text-primary)] transition-colors outline-none placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--ring)] sm:text-xs"
                    />
                    {acMatches(field).length > 0 && (
                      <ul
                        id={`compose-${field}-suggestions`}
                        role="listbox"
                        aria-label="Suggested recipients"
                        className="absolute inset-x-0 top-full z-40 mt-1 max-h-56 overflow-y-auto rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-1 shadow-md"
                      >
                        {acMatches(field).map((sgt, i) => (
                          <li key={sgt.email} role="option" aria-selected={i === acIndex}>
                            <button
                              type="button"
                              onMouseDown={(e) => {
                                e.preventDefault();
                                pickSuggestion(field, sgt);
                              }}
                              onMouseEnter={() => setAcIndex(i)}
                              className={`flex min-h-10 w-full items-center gap-2 rounded-md px-2 text-left transition-colors focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none ${
                                i === acIndex ? "bg-[var(--accent-soft)]" : ""
                              }`}
                            >
                              <span
                                aria-hidden
                                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold ${avatarColorClass(sgt.name)}`}
                              >
                                {getInitials(sgt.name)}
                              </span>
                              <span className="min-w-0 flex-1">
                                <span className="block truncate text-[13px] font-medium text-[var(--text-primary)]">
                                  {sgt.name}
                                </span>
                                <span className="block truncate font-mono text-[11px] text-[var(--text-muted)]">
                                  {sgt.email}
                                </span>
                              </span>
                              <span className="shrink-0 text-[10px] font-medium tracking-wide text-[var(--text-muted)] uppercase">
                                {sgt.source}
                              </span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                  {field === "to" && !showCcBcc && (
                    <button
                      type="button"
                      onClick={() => setShowCcBcc(true)}
                      aria-expanded={showCcBcc}
                      className="min-h-10 shrink-0 rounded-lg px-2 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none"
                    >
                      Cc/Bcc
                    </button>
                  )}
                </div>
              ))}
            <div className="flex items-center gap-2 text-sm">
              <label
                htmlFor="compose-subject"
                className="w-14 shrink-0 text-xs font-medium text-[var(--text-muted)]"
              >
                Subject
              </label>
              <input
                id="compose-subject"
                value={compose.subject}
                onChange={(e) => setCompose({ ...compose, subject: e.target.value })}
                autoComplete="off"
                enterKeyHint="next"
                className="h-10 min-w-0 flex-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 text-base text-[var(--text-primary)] transition-colors outline-none focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--ring)] sm:text-[13px]"
              />
            </div>
            <textarea
              ref={composeBodyRef}
              value={compose.body}
              onChange={(e) => setCompose({ ...compose, body: e.target.value })}
              onPaste={(e) => {
                if (e.clipboardData.files.length > 0) {
                  e.preventDefault();
                  addFiles(e.clipboardData.files);
                }
              }}
              rows={10}
              placeholder="Write your message…"
              aria-label="Message body"
              className="min-h-36 w-full flex-1 resize-none rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-base text-[var(--text-primary)] transition-colors outline-none placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--ring)] sm:min-h-44 sm:resize-y sm:text-[13px]"
            />
            {attachments.length > 0 && (
              <ul className="space-y-1.5" aria-label="Attached files">
                {attachments.map((a) => (
                  <li
                    key={a.id}
                    className="flex min-h-10 items-center gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 py-1 text-[13px] text-[var(--text-secondary)]"
                  >
                    <Paperclip aria-hidden className="h-4 w-4 shrink-0" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{a.file.name}</span>
                      {a.status === "uploading" ? (
                        <>
                          <span
                            role="progressbar"
                            aria-label={`Uploading ${a.file.name}`}
                            aria-valuemin={0}
                            aria-valuemax={100}
                            aria-valuenow={a.progress}
                            className="mt-1 block h-1 overflow-hidden rounded bg-[var(--bg-hover)]"
                          >
                            <span className="block h-full bg-[var(--accent)] transition-[width]" style={{ width: `${a.progress}%` }} />
                          </span>
                          <span role="status" className="mt-0.5 block text-[11px] text-[var(--text-muted)]">
                            Uploading… {a.progress}%
                          </span>
                        </>
                      ) : a.status === "uploaded" ? (
                        <span className="block text-[11px] text-[var(--text-muted)]">
                          {formatBytes(a.file.size)} · uploaded
                        </span>
                      ) : a.status === "error" ? (
                        <span className="block text-[11px] font-medium text-rose-600 dark:text-rose-400">
                          {formatBytes(a.file.size)} · upload failed, will retry on send
                        </span>
                      ) : (
                        <span className="block text-[11px] text-[var(--text-muted)]">{formatBytes(a.file.size)}</span>
                      )}
                    </span>
                    <button
                      type="button"
                      disabled={sending}
                      onClick={() => setAttachments((prev) => prev.filter((x) => x.id !== a.id))}
                      aria-label={`Remove ${a.file.name}`}
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none"
                    >
                      <X aria-hidden className="h-4 w-4" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={sending}
                onClick={() => fileInputRef.current?.click()}
                className="flex min-h-10 items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] px-3 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none disabled:opacity-50"
              >
                <Paperclip aria-hidden className="h-3.5 w-3.5" /> Attach files
              </button>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                className="hidden"
                aria-label="Choose files to attach"
                onChange={(e) => {
                  if (e.target.files) addFiles(e.target.files);
                  e.target.value = "";
                }}
              />
              <span className="text-[11px] text-[var(--text-muted)]">
                or drop / paste files · max {formatBytes(MAX_ATTACH_TOTAL)}
              </span>
              {autosavedAt && composeHasContent(compose) && (
                <span role="status" className="ml-auto text-[11px] text-[var(--text-muted)]">
                  Draft saved{" "}
                  {new Date(autosavedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                </span>
              )}
            </div>
          </div>
          <div className="flex items-center gap-2 border-t border-[var(--border-hairline)] px-3.5 py-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] sm:pb-2.5">
            <button
              onClick={() => void sendCompose()}
              disabled={sending}
              className="flex min-h-10 flex-1 items-center justify-center gap-2 rounded-lg bg-[var(--accent)] px-4 text-[13px] font-semibold text-white transition-colors hover:bg-[var(--accent-hover)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none disabled:opacity-50 sm:flex-none"
            >
              {sending ? (
                <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" />
              ) : (
                <Send className="h-4 w-4" />
              )}
              Send
              <span aria-hidden className="hidden text-[11px] font-normal opacity-80 sm:inline">
                Ctrl+Enter
              </span>
            </button>
            <button
              onClick={() => void saveDraft()}
              disabled={sending}
              className="min-h-10 rounded-lg border border-[var(--border-hairline)] px-3 text-[13px] font-medium whitespace-nowrap text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none disabled:opacity-50"
            >
              Save draft
            </button>
            <button
              onClick={discardCompose}
              disabled={sending}
              className="min-h-10 rounded-lg px-3 text-[13px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none disabled:opacity-50"
            >
              Discard
            </button>
          </div>
        </div>
      )}

      {!compose && storedDraft && !pendingSend && (
        <div className="mx-pop fixed bottom-4 left-4 z-40 flex max-w-[calc(100vw-2rem)] items-center gap-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 shadow-md">
          <FileText aria-hidden className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
          <span className="min-w-0 truncate text-[13px] text-[var(--text-secondary)]">
            Unsent draft
            {storedDraft.compose.subject ? `: “${storedDraft.compose.subject}”` : ""}
          </span>
          <button
            onClick={() => openCompose(storedDraft.compose)}
            className="min-h-10 shrink-0 rounded-lg bg-[var(--accent)] px-3 text-xs font-semibold text-white transition-colors hover:bg-[var(--accent-hover)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none"
          >
            Resume
          </button>
          <button
            onClick={clearStoredDraft}
            className="min-h-10 shrink-0 rounded-lg px-2 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none"
          >
            Discard
          </button>
        </div>
      )}

      {pendingSend && (
        <div
          role="status"
          className="mx-pop fixed right-4 bottom-4 left-4 z-50 flex items-center gap-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 shadow-md sm:left-auto sm:w-96"
        >
          <Loader2 aria-hidden className="h-4 w-4 shrink-0 animate-spin text-[var(--text-muted)] motion-reduce:animate-none" />
          <span className="min-w-0 flex-1 truncate text-[13px] text-[var(--text-secondary)]">
            Sending in {pendingSend.seconds}s…
            {pendingSend.fileCount > 0 &&
              ` (${pendingSend.fileCount} attachment${pendingSend.fileCount === 1 ? "" : "s"})`}
          </span>
          <button
            onClick={undoPendingSend}
            className="flex min-h-10 shrink-0 items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 text-xs font-semibold text-white transition-colors hover:bg-[var(--accent-hover)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none"
          >
            <Undo2 aria-hidden className="h-3.5 w-3.5" /> Undo
          </button>
          <button
            onClick={flushPendingSend}
            className="min-h-10 shrink-0 rounded-lg px-2 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none"
          >
            Send now
          </button>
        </div>
      )}
    </div>
  );
}
