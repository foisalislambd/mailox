import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  Building2,
  Copy,
  Info,
  Loader2,
  Mail,
  Phone,
  Plus,
  RefreshCw,
  Search,
  Upload,
  Trash2,
  TriangleAlert,
  User,
  Users,
  X,
} from "lucide-react";
import { avatarColorClass, getInitials } from "../../lib/format";
import {
  buildVCard,
  davCreateDefaultCollection,
  davListCollections,
  davQueryObjects,
  davRequest,
  fetchWhoAmI,
  newUid,
  parseVCard,
  type DavCollection,
  type DavContact,
  type WhoAmI,
} from "../../lib/jmapDav";
import type { MailoxStore } from "../../lib/useMailoxData";
import { useConfirm } from "../shared";

interface ContactsWorkspaceProps {
  store: MailoxStore;
  onSendEmail: (toEmail: string) => void;
}

/** One-line quick add: "Rahim Uddin rahim@example.com +8801…" — email and
 *  phone tokens are pulled out, the rest is the name. */
export function parseQuickContact(raw: string): { name: string; email: string; phone: string } | null {
  const tokens = raw.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return null;
  let email = "";
  let phone = "";
  const nameParts: string[] = [];
  for (const token of tokens) {
    if (!email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(token)) email = token;
    else if (!phone && /^[+()\-.\d]+$/.test(token) && token.replace(/\D/g, "").length >= 7) phone = token;
    else nameParts.push(token);
  }
  const name =
    nameParts.join(" ").trim() ||
    (email ? email.split("@")[0].replace(/[._-]+/g, " ").trim() : "");
  if (!name) return null;
  return { name, email, phone };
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

/** Escape to close, Tab trapped inside, initial focus, focus restored. */
function useDialog(open: boolean, onClose: () => void) {
  const ref = useRef<HTMLFormElement | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    const node = ref.current;
    const focusables = () =>
      Array.from(
        node?.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
        ) ?? [],
      ).filter((el) => el.offsetParent !== null || el === document.activeElement);
    (node?.querySelector<HTMLElement>("[data-autofocus]") ?? focusables()[0])?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        closeRef.current();
      } else if (e.key === "Tab") {
        const items = focusables();
        if (items.length === 0) return;
        const first = items[0];
        const last = items[items.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      prev?.focus?.();
    };
  }, [open ]);
  return ref;
}

export function ContactsWorkspace({ store, onSendEmail }: ContactsWorkspaceProps) {
  const confirm = useConfirm();
  const notify = store.notify;
  const [who, setWho] = useState<WhoAmI | null>(null);
  const [books, setBooks] = useState<DavCollection[]>([]);
  const [contacts, setContacts] = useState<DavContact[]>([]);
  const [search, setSearch] = useState("");
  const [group, setGroup] = useState<string>("All");
  const [selectedHref, setSelectedHref] = useState<string>("");
  const [mobileDetail, setMobileDetail] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [needsDefaultBook, setNeedsDefaultBook] = useState(false);
  const [creatingDefault, setCreatingDefault] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const hasLoadedRef = useRef(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const emailInputRef = useRef<HTMLInputElement>(null);

  const [addOpen, setAddOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [organization, setOrganization] = useState("");
  const [role, setRole] = useState("");
  const [category, setCategory] = useState("");
  const [notes, setNotes] = useState("");
  const [bookHref, setBookHref] = useState("");
  const [quickText, setQuickText] = useState("");
  const [quickSaving, setQuickSaving] = useState(false);
  const [importing, setImporting] = useState<{ done: number; total: number } | null>(null);
  const [showMore, setShowMore] = useState(false);
  const importInputRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    // Refresh must not unmount the workspace (focus/scroll/modal loss).
    if (!hasLoadedRef.current) setLoading(true);
    else setRefreshing(true);
    try {
      const me = await fetchWhoAmI();
      setWho(me);
      if (!me.mailbox) {
        setBooks([]);
        setContacts([]);
        setError(null);
        return;
      }
      const cols = await davListCollections(me.username, "addressbooks");
      setBooks(cols);
      setNeedsDefaultBook(cols.length === 0);
      setBookHref((prev) => (cols.some((c) => c.href === prev) ? prev : (cols[0]?.href ?? "")));
      const all: DavContact[] = [];
      for (const col of cols) {
        const objects = await davQueryObjects(col.href, "addressbook");
        for (const obj of objects) {
          const contact = parseVCard(obj.data, obj.href, col.href, col.displayName);
          if (contact) all.push(contact);
        }
      }
      all.sort((a, b) => a.name.localeCompare(b.name));
      setContacts(all);
      setSelectedHref((prev) =>
        all.some((c) => c.href === prev) ? prev : (all[0]?.href ?? ""),
      );
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load contacts.");
    } finally {
      hasLoadedRef.current = true;
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const groups = useMemo(() => {
    const set = new Set<string>();
    for (const c of contacts) for (const g of c.categories) set.add(g);
    return ["All", ...[...set].sort()];
  }, [contacts]);

  const groupCount = (g: string) =>
    g === "All" ? contacts.length : contacts.filter((c) => c.categories.includes(g)).length;

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return contacts.filter((c) => {
      if (group !== "All" && !c.categories.includes(group)) return false;
      if (!q) return true;
      return `${c.name} ${c.email} ${c.organization} ${c.role} ${c.phone}`
        .toLowerCase()
        .includes(q);
    });
  }, [contacts, group, search]);

  const selected = filtered.find((c) => c.href === selectedHref) ?? filtered[0] ?? null;

  const createDefault = async () => {
    if (!who) return;
    setCreatingDefault(true);
    try {
      await davCreateDefaultCollection(who.username, "addressbooks");
      notify("Address book created", "success");
      await load();
    } catch (e) {
      notify(e instanceof Error ? e.message : "Could not create address book.", "error");
    } finally {
      setCreatingDefault(false);
    }
  };

  const addContact = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (!name.trim() || !bookHref) return;
    if (email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setFormError("Enter a valid email address, or leave it empty.");
      emailInputRef.current?.focus();
      return;
    }
    if (
      email.trim() &&
      contacts.some((c) => c.email.toLowerCase() === email.trim().toLowerCase()) &&
      !(await confirm({ title: "Already in contacts", message: `${email.trim()} is already in contacts.`, confirmLabel: "Add anyway" }))
    )
      return;
    setFormError(null);
    const uid = newUid("contact");
    const href = `${bookHref.replace(/\/?$/, "/")}${uid.split("@")[0]}.vcf`;
    setSaving(true);
    try {
      await davRequest("PUT", href, {
        body: buildVCard({
          uid,
          name: name.trim(),
          email: email.trim(),
          phone: phone.trim(),
          organization: organization.trim(),
          role: role.trim(),
          notes: notes.trim(),
          category: category.trim(),
        }),
        contentType: "text/vcard; charset=utf-8",
      });
      setAddOpen(false);
      setName("");
      setEmail("");
      setPhone("");
      setOrganization("");
      setRole("");
      setCategory("");
      setNotes("");
      notify(`Added ${name.trim()}`, "success");
      // Clear filters so the new contact is actually the one displayed.
      setSearch("");
      setGroup("All");
      await load();
      setSelectedHref(href);
      setMobileDetail(true);
    } catch (e) {
      notify(e instanceof Error ? e.message : "Could not add contact.", "error");
    } finally {
      setSaving(false);
    }
  };

  const putContact = async (input: {
    name: string;
    email: string;
    phone: string;
    organization?: string;
    role?: string;
    notes?: string;
    category?: string;
  }): Promise<string> => {
    const uid = newUid("contact");
    const href = `${bookHref.replace(/\/?$/, "/")}${uid.split("@")[0]}.vcf`;
    await davRequest("PUT", href, {
      body: buildVCard({
        uid,
        name: input.name,
        email: input.email,
        phone: input.phone,
        organization: input.organization ?? "",
        role: input.role ?? "",
        notes: input.notes ?? "",
        category: input.category ?? "",
      }),
      contentType: "text/vcard; charset=utf-8",
    });
    return href;
  };

  const quickParsed = quickText.trim() ? parseQuickContact(quickText) : null;

  const createQuick = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (!quickParsed || !bookHref || quickSaving) return;
    if (
      quickParsed.email &&
      contacts.some((c) => c.email.toLowerCase() === quickParsed.email.toLowerCase()) &&
      !(await confirm({ title: "Already in contacts", message: `${quickParsed.email} is already in contacts.`, confirmLabel: "Add anyway" }))
    )
      return;
    setQuickSaving(true);
    try {
      const href = await putContact(quickParsed);
      setQuickText("");
      setSearch("");
      setGroup("All");
      notify(`Added ${quickParsed.name}`, "success");
      await load();
      setSelectedHref(href);
    } catch (e) {
      notify(e instanceof Error ? e.message : "Could not add contact.", "error");
    } finally {
      setQuickSaving(false);
    }
  };

  /** Import a .vcf file (Google/Apple export). Duplicates by email or
   *  name+phone are skipped; progress is shown while uploading. */
  const importVcf = async (file: File) => {
    if (!bookHref) return;
    let cards: DavContact[] = [];
    try {
      const text = await file.text();
      cards = (text.match(/BEGIN:VCARD[\s\S]*?END:VCARD/gi) ?? [])
        .map((card) => parseVCard(card, "", bookHref, ""))
        .filter((c): c is DavContact => c !== null);
    } catch {
      notify("Could not read that file.", "error");
      return;
    }
    if (cards.length === 0) {
      notify("No contacts found in that file. Choose a .vcf export.", "error");
      return;
    }
    const existing = new Set(
      contacts.flatMap((c) => [
        c.email ? `e:${c.email.toLowerCase()}` : "",
        `n:${c.name.toLowerCase()}|${c.phone}`,
      ]),
    );
    const fresh = cards.filter(
      (c) =>
        !(c.email && existing.has(`e:${c.email.toLowerCase()}`)) &&
        !existing.has(`n:${c.name.toLowerCase()}|${c.phone}`),
    );
    setImporting({ done: 0, total: fresh.length });
    let added = 0;
    try {
      for (const c of fresh) {
        await putContact({
          name: c.name,
          email: c.email,
          phone: c.phone,
          organization: c.organization,
          role: c.role,
          notes: c.notes,
          category: c.categories[0] ?? "",
        });
        added++;
        setImporting({ done: added, total: fresh.length });
      }
      notify(
        `Imported ${added} contact${added === 1 ? "" : "s"}` +
          (cards.length - fresh.length > 0
            ? `, skipped ${cards.length - fresh.length} duplicate${cards.length - fresh.length === 1 ? "" : "s"}`
            : ""),
        "success",
      );
      await load();
    } catch (e) {
      notify(
        `Imported ${added} of ${fresh.length}. ${e instanceof Error ? e.message : "Import stopped."}`,
        "error",
      );
      await load();
    } finally {
      setImporting(null);
    }
  };

  const deleteContact = async (contact: DavContact) => {
    if (!(await confirm({ title: `Delete contact “${contact.name}”?`, confirmLabel: "Delete", danger: true }))) return;
    try {
      await davRequest("DELETE", contact.href);
      setMobileDetail(false);
      notify(`Deleted ${contact.name}`, "success");
      await load();
    } catch (e) {
      notify(e instanceof Error ? e.message : "Could not delete contact.", "error");
    }
  };

  const closeAdd = async () => {
    if (
      (name.trim() || email.trim() || phone.trim() || organization.trim() || notes.trim()) &&
      !(await confirm({ title: "Discard this contact?", confirmLabel: "Discard", danger: true }))
    )
      return;
    setAddOpen(false);
  };
  const addDialogRef = useDialog(addOpen, closeAdd);

  useEffect(() => {
    if (addOpen)
      setShowMore(Boolean(organization || role || category || notes || books.length > 1));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [addOpen]);

  const copyField = async (field: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(field);
      window.setTimeout(() => setCopiedField(null), 2000);
    } catch {
      notify("Could not copy to clipboard.", "error");
    }
  };

  // Shortcuts: / search, n new contact. Ignored while typing / dialog open.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || addOpen) return;
      const t = e.target as HTMLElement | null;
      if (
        t &&
        (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)
      )
        return;
      if (e.key === "/") {
        e.preventDefault();
        setMobileDetail(false);
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      } else if (e.key === "n" && books.length > 0) {
        setFormError(null);
        setAddOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const carddavPath = who ? `/dav/addressbooks/${encodeURIComponent(who.username)}/` : "";
  const copyCarddav = async () => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}${carddavPath}`);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      notify("Could not copy to clipboard.", "error");
    }
  };

  const inputCls =
    "min-h-10 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-2 text-base text-[var(--text-primary)] transition-colors outline-none placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--ring)] sm:text-[13px]";
  const iconBtn =
    "flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none";

  if (loading) {
    return (
      <div
        role="status"
        className="flex h-full items-center justify-center gap-2 text-sm text-[var(--text-secondary)]"
      >
        <Loader2 aria-hidden className="h-4 w-4 animate-spin motion-reduce:animate-none" />{" "}
        Loading contacts…
      </div>
    );
  }

  if (who && !who.mailbox) {
    return (
      <div className="flex h-full items-center justify-center p-6">
        <div className="max-w-md space-y-2 text-center">
          <Users className="mx-auto h-6 w-6 text-[var(--text-muted)]" />
          <p className="flex items-center justify-center gap-1 text-sm font-semibold text-[var(--text-primary)]">
            No mailbox
            <InfoTip label="This account has no mailbox or address book. Sign in with a mailbox account to use contacts." />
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
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full w-full overflow-hidden bg-[var(--bg-canvas)]">
      <section
        className={`${mobileDetail ? "hidden md:flex" : "flex"} w-full min-w-0 shrink-0 flex-col border-r border-[var(--border-hairline)] bg-[var(--bg-surface)] md:w-[19rem]`}
        aria-label="Contacts"
      >
        <div className="space-y-2 border-b border-[var(--border-hairline)] p-2.5">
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
                placeholder="Search name, email, phone…"
                aria-label="Search contacts"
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
              onClick={() => void load()}
              title="Refresh"
              aria-label="Refresh"
              aria-busy={refreshing}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none"
            >
              <RefreshCw aria-hidden className={`h-4 w-4 ${refreshing ? "animate-spin motion-reduce:animate-none" : ""}`} />
            </button>
            <button
              onClick={() => {
                setFormError(null);
                setAddOpen(true);
              }}
              disabled={books.length === 0}
              title={books.length === 0 ? "Create an address book first" : "Add contact (n)"}
              className="flex min-h-10 shrink-0 items-center gap-1 rounded-lg bg-[var(--accent)] px-3 text-[13px] font-semibold text-white transition-colors hover:bg-[var(--accent-hover)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none disabled:opacity-50 md:text-xs"
            >
              <Plus className="h-3.5 w-3.5" /> Add
            </button>
          </div>
          <form onSubmit={(e) => void createQuick(e)} className="flex items-center gap-2">
            <div className="relative flex-1">
              <Plus
                aria-hidden
                className="pointer-events-none absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]"
              />
              <input
                value={quickText}
                onChange={(e) => setQuickText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape" && quickText) {
                    e.stopPropagation();
                    setQuickText("");
                  }
                }}
                disabled={books.length === 0}
                placeholder={
                  books.length === 0
                    ? "Create an address book first"
                    : 'Quick add — "Name email phone"'
                }
                aria-label="Quick add contact: name, email and phone in one line"
                autoComplete="off"
                enterKeyHint="done"
                className="h-10 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] pr-3 pl-8 text-base text-[var(--text-primary)] transition-colors outline-none placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--ring)] disabled:opacity-50 md:text-[13px]"
              />
            </div>
            <button
              type="submit"
              disabled={!quickParsed || quickSaving}
              className="min-h-10 shrink-0 rounded-lg bg-[var(--accent)] px-3 text-[13px] font-semibold text-white transition-colors hover:bg-[var(--accent-hover)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none disabled:opacity-50"
            >
              {quickSaving ? (
                <Loader2 aria-hidden className="h-4 w-4 animate-spin motion-reduce:animate-none" />
              ) : (
                "Add"
              )}
            </button>
          </form>
          {quickText.trim() && (
            <p role="status" className="-mt-1 pl-1 text-xs text-[var(--text-muted)]">
              {quickParsed ? (
                <>
                  <span className="font-medium text-[var(--text-secondary)]">{quickParsed.name}</span>
                  {quickParsed.email ? ` · ${quickParsed.email}` : ""}
                  {quickParsed.phone ? ` · ${quickParsed.phone}` : ""}
                  {" — Enter to add"}
                </>
              ) : (
                "Type a name, plus email or phone if you have it."
              )}
            </p>
          )}
          {groups.length > 1 && (
            <div className="-mx-2.5 flex gap-1 overflow-x-auto px-2.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {groups.map((g) => (
                <button
                  key={g}
                  onClick={() => setGroup(g)}
                  aria-pressed={group === g}
                  className={`flex min-h-10 shrink-0 items-center gap-1.5 rounded-lg px-3 text-xs font-medium whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none sm:min-h-9 ${
                    group === g
                      ? "bg-[var(--accent)] text-white"
                      : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {g}
                  <span
                    aria-hidden
                    className={`rounded-full px-1.5 text-[11px] font-semibold tabular-nums ${
                      group === g ? "bg-white/25 text-white" : "bg-[var(--bg-hover)] text-[var(--text-muted)]"
                    }`}
                  >
                    {groupCount(g)}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        <span role="status" className="sr-only">
          {filtered.length} contact{filtered.length === 1 ? "" : "s"}
        </span>
        {error && (
          <div
            role="alert"
            className="mx-2.5 mt-2.5 flex items-start gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs font-medium break-words text-rose-700 dark:text-rose-300"
          >
            <TriangleAlert aria-hidden className="mt-px h-3.5 w-3.5 shrink-0" />
            <span className="min-w-0 flex-1">{error}</span>
            <button
              onClick={() => void load()}
              className="-my-1 min-h-9 shrink-0 rounded-md px-2 font-semibold underline-offset-2 transition-colors hover:bg-rose-500/10 hover:underline focus-visible:ring-2 focus-visible:ring-rose-500 focus-visible:outline-none"
            >
              Retry
            </button>
          </div>
        )}
        {filtered.length === 0 ? (
          <div className="space-y-2.5 p-3">
            <div className="flex flex-col items-center gap-1.5 py-4 text-center">
              <Users className="h-6 w-6 text-[var(--text-muted)]" />
              <p className="text-sm text-[var(--text-muted)]">
                {search
                  ? `No matches for “${search}”.`
                  : group !== "All"
                    ? `No contacts in ${group}.`
                    : books.length === 0
                      ? "No address book yet."
                      : "No contacts yet."}
              </p>
              {(search || group !== "All") && (
                <button
                  onClick={() => {
                    setSearch("");
                    setGroup("All");
                  }}
                  className="mt-1 min-h-10 rounded-lg border border-[var(--border-hairline)] px-3 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none"
                >
                  {search ? "Clear search" : "Show all"}
                </button>
              )}
              {!search && group === "All" && books.length > 0 && (
                <button
                  onClick={() => {
                    setFormError(null);
                    setAddOpen(true);
                  }}
                  className="mt-1 flex min-h-10 items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 text-xs font-semibold text-white transition-colors hover:bg-[var(--accent-hover)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none"
                >
                  <Plus aria-hidden className="h-3.5 w-3.5" /> Add contact
                </button>
              )}
              {!search && group === "All" && books.length > 0 && (
                <button
                  onClick={() => importInputRef.current?.click()}
                  disabled={importing !== null}
                  className="flex min-h-10 items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] px-3 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none disabled:opacity-50"
                >
                  <Upload aria-hidden className="h-3.5 w-3.5" /> Import .vcf
                </button>
              )}
            </div>
            {needsDefaultBook && (
              <button
                onClick={() => void createDefault()}
                disabled={creatingDefault}
                className="flex min-h-10 w-full items-center justify-center gap-2 rounded-lg border border-[var(--border-hairline)] px-3 text-[13px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none disabled:opacity-50"
              >
                {creatingDefault && <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" />}
                Create my address book
              </button>
            )}
          </div>
        ) : (
          <ul
            aria-busy={refreshing}
            onKeyDown={(e) => {
              if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
              const items = Array.from(
                e.currentTarget.querySelectorAll<HTMLButtonElement>("[data-contact-row]"),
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
            {filtered.map((c, idx) => {
              const letter = (c.name.trim()[0] ?? "#").toUpperCase();
              const prevLetter =
                idx > 0 ? (filtered[idx - 1].name.trim()[0] ?? "#").toUpperCase() : null;
              return (
              <Fragment key={c.href}>
                {letter !== prevLetter && (
                  <li
                    aria-hidden
                    className="sticky top-0 z-10 bg-[var(--bg-surface)] px-3 py-1 text-[11px] font-semibold tracking-wider text-[var(--text-muted)] uppercase"
                  >
                    {letter}
                  </li>
                )}
              <li className="flex items-stretch">
                <button
                  data-contact-row
                  onClick={() => {
                    setSelectedHref(c.href);
                    setMobileDetail(true);
                  }}
                  aria-current={selected?.href === c.href ? "true" : undefined}
                  className={`flex min-h-10 min-w-0 flex-1 items-center gap-2.5 px-3 py-2.5 text-left transition-colors hover:bg-[var(--bg-hover)] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--accent)] focus-visible:outline-none ${
                    selected?.href === c.href
                      ? "bg-[var(--accent-soft)] shadow-[inset_2px_0_0_var(--accent)]"
                      : ""
                  }`}
                >
                  <span
                    aria-hidden
                    className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${avatarColorClass(c.name)}`}
                  >
                    {getInitials(c.name)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-medium text-[var(--text-primary)]">
                      {c.name}
                    </span>
                    <span className="block truncate font-mono text-xs text-[var(--text-muted)]">
                      {c.email || c.phone || c.organization || c.bookName}
                    </span>
                  </span>
                </button>
                {c.email && (
                  <button
                    type="button"
                    onClick={() => onSendEmail(c.email)}
                    aria-label={`Send email to ${c.name}`}
                    title={`Send email to ${c.name}`}
                    className="flex w-10 shrink-0 items-center justify-center text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--accent-text)] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--accent)] focus-visible:outline-none"
                  >
                    <Mail aria-hidden className="h-4 w-4" />
                  </button>
                )}
              </li>
              </Fragment>
              );
            })}
          </ul>
        )}

        <div className="space-y-0.5 border-t border-[var(--border-hairline)] px-3 py-2">
          <p className="flex items-center text-[10px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
            CardDAV
            <InfoTip side="top" label="Sync phone/desktop contacts apps with this URL and your mailbox login." />
          </p>
          <div className="flex items-center gap-1.5">
            <code className="min-w-0 flex-1 truncate font-mono text-[11px] text-[var(--text-muted)]" title={carddavPath}>
              {carddavPath}
            </code>
            <button
              onClick={() => void copyCarddav()}
              className={iconBtn}
              title="Copy CardDAV URL"
              aria-label="Copy CardDAV URL"
            >
              <Copy className="h-3.5 w-3.5" />
            </button>
          </div>
          {copied && (
            <p role="status" className="text-[11px] text-emerald-600 dark:text-emerald-400">
              Copied
            </p>
          )}
          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => importInputRef.current?.click()}
              disabled={books.length === 0 || importing !== null}
              title={books.length === 0 ? "Create an address book first" : "Import a .vcf file from Google or Apple Contacts"}
              className="flex min-h-10 items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] px-3 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none disabled:opacity-50"
            >
              {importing ? (
                <Loader2 aria-hidden className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" />
              ) : (
                <Upload aria-hidden className="h-3.5 w-3.5" />
              )}
              {importing ? `Importing ${importing.done}/${importing.total}…` : "Import .vcf"}
            </button>
            <input
              ref={importInputRef}
              type="file"
              accept=".vcf,text/vcard,text/x-vcard"
              className="hidden"
              aria-label="Choose a .vcf file to import"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void importVcf(file);
                e.target.value = "";
              }}
            />
            <p className="text-[11px] text-[var(--text-muted)]">
              {contacts.length} contact{contacts.length === 1 ? "" : "s"}
            </p>
          </div>
          <p className="text-[11px] text-[var(--text-muted)]">
            Import a .vcf export from Google or Apple Contacts.
          </p>
        </div>
      </section>

      <section
        className={`${mobileDetail ? "flex" : "hidden md:flex"} min-w-0 flex-1 flex-col overflow-y-auto`}
        aria-label="Contact details"
      >
        {!selected ? (
          <div className="flex h-full flex-col items-center justify-center gap-1.5 p-6 text-center">
            <User className="h-6 w-6 text-[var(--text-muted)]" />
            <p className="text-sm text-[var(--text-muted)]">
              {error ? "Contacts could not be loaded." : "Select a contact."}
            </p>
          </div>
        ) : (
          <div className="mx-auto w-full max-w-xl p-3 sm:p-4">
            <button
              onClick={() => setMobileDetail(false)}
              className="-ml-2 mb-2 flex min-h-10 items-center gap-1 rounded-lg px-2 text-sm font-medium text-[var(--accent-text)] transition-colors hover:bg-[var(--bg-hover)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none md:hidden"
            >
              <ArrowLeft className="h-4 w-4" /> Contacts
            </button>
            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5">
            <div className="flex flex-col items-start gap-3 min-[420px]:flex-row min-[420px]:items-center">
              <span
                aria-hidden
                className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-base font-semibold ${avatarColorClass(selected.name)}`}
              >
                {getInitials(selected.name)}
              </span>
              <div className="min-w-0">
                <h2 className="text-base font-semibold break-words text-[var(--text-primary)]">
                  {selected.name}
                </h2>
                {(selected.role || selected.organization) && (
                  <p className="text-sm break-words text-[var(--text-secondary)]">
                    {[selected.role, selected.organization].filter(Boolean).join(" · ")}
                  </p>
                )}
                <p className="text-xs text-[var(--text-muted)]">{selected.bookName}</p>
              </div>
            </div>

            <dl className="mt-4 space-y-2.5 text-sm">
              {selected.email && (
                <div className="flex min-h-10 flex-wrap items-center gap-2">
                  <Mail aria-hidden className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
                  <a
                    href={`mailto:${selected.email}`}
                    className="flex min-h-10 min-w-0 flex-1 items-center font-mono text-xs break-all text-[var(--text-primary)] hover:underline focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none"
                  >
                    {selected.email}
                  </a>
                  <button
                    type="button"
                    onClick={() => void copyField("email", selected.email)}
                    aria-label="Copy email address"
                    title="Copy email address"
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none"
                  >
                    <Copy aria-hidden className="h-4 w-4" />
                  </button>
                  {copiedField === "email" && (
                    <span role="status" className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                      Copied
                    </span>
                  )}
                  <button
                    onClick={() => onSendEmail(selected.email)}
                    className="min-h-10 shrink-0 rounded-lg bg-[var(--accent)] px-4 text-xs font-semibold text-white transition-colors hover:bg-[var(--accent-hover)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none"
                  >
                    Send email
                  </button>
                </div>
              )}
              {selected.phone && (
                <div className="flex items-center gap-2">
                  <Phone aria-hidden className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
                  <a
                    href={`tel:${selected.phone.replace(/[^+\d]/g, "")}`}
                    className="flex min-h-10 min-w-0 flex-1 items-center font-mono text-xs break-all text-[var(--text-primary)] hover:underline focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none"
                  >
                    {selected.phone}
                  </a>
                  <button
                    type="button"
                    onClick={() => void copyField("phone", selected.phone)}
                    aria-label="Copy phone number"
                    title="Copy phone number"
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none"
                  >
                    <Copy aria-hidden className="h-4 w-4" />
                  </button>
                  {copiedField === "phone" && (
                    <span role="status" className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                      Copied
                    </span>
                  )}
                </div>
              )}
              {selected.organization && (
                <div className="flex items-center gap-3">
                  <Building2 className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
                  <span className="min-w-0 break-words text-[var(--text-primary)]">{selected.organization}</span>
                </div>
              )}
              {selected.categories.length > 0 && (
                <div className="flex items-center gap-3">
                  <User className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
                  <span className="flex flex-wrap gap-1">
                    {selected.categories.map((g) => (
                      <span
                        key={g}
                        className="rounded-full bg-[var(--bg-hover)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]"
                      >
                        {g}
                      </span>
                    ))}
                  </span>
                </div>
              )}
              {selected.notes && (
                <p className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3 break-words whitespace-pre-wrap text-[var(--text-secondary)]">
                  {selected.notes}
                </p>
              )}
            </dl>

            <div className="mt-4 border-t border-[var(--border-hairline)] pt-3">
              <button
                onClick={() => void deleteContact(selected)}
                className="flex min-h-10 w-full items-center justify-center gap-1.5 rounded-lg border border-rose-300 px-3 text-[13px] font-medium text-rose-600 transition-colors hover:bg-rose-500/10 focus-visible:ring-2 focus-visible:ring-rose-500 focus-visible:outline-none dark:border-rose-500/40 dark:text-rose-400 sm:w-auto"
              >
                <Trash2 className="h-4 w-4" /> Delete contact
              </button>
            </div>
            </div>
          </div>
        )}
      </section>

      {addOpen && (
        <div
          className="mx-fade fixed inset-0 z-50 flex items-end justify-center bg-black/30 sm:items-center sm:p-4"
          onClick={closeAdd}
        >
          <form
            ref={addDialogRef}
            role="dialog"
            aria-modal="true"
            aria-label="Add contact"
            onSubmit={(e) => void addContact(e)}
            onClick={(e) => e.stopPropagation()}
            className="mx-pop max-h-[92dvh] w-full max-w-md space-y-2.5 overflow-y-auto overscroll-contain rounded-t-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-md sm:rounded-xl sm:pb-4"
          >
            <div aria-hidden className="mx-auto h-1 w-10 rounded-full bg-[var(--border-strong)] sm:hidden" />
            <div className="flex items-center justify-between">
              <h3 className="text-[15px] font-semibold text-[var(--text-primary)]">Add contact</h3>
              <button type="button" onClick={closeAdd} className={iconBtn} aria-label="Close add contact">
                <X aria-hidden className="h-4 w-4" />
              </button>
            </div>
            {formError && (
              <p
                role="alert"
                className="flex gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs font-medium text-rose-700 dark:text-rose-300"
              >
                <TriangleAlert aria-hidden className="mt-px h-3.5 w-3.5 shrink-0" />
                {formError}
              </p>
            )}
            <label className="block text-xs font-medium text-[var(--text-muted)]">
              Name
              <input
                data-autofocus
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Full name"
                required
                autoComplete="name"
                enterKeyHint="next"
                className={`${inputCls} mt-1`}
              />
            </label>
            <label className="block text-xs font-medium text-[var(--text-muted)]">
              Email
              <input
                ref={emailInputRef}
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  if (formError) setFormError(null);
                }}
                placeholder="name@example.com"
                type="email"
                inputMode="email"
                autoComplete="email"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                aria-invalid={formError ? true : undefined}
                className={`${inputCls} mt-1`}
              />
            </label>
            <label className="block text-xs font-medium text-[var(--text-muted)]">
              Phone
              <input
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+880…"
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                className={`${inputCls} mt-1`}
              />
            </label>
            {!showMore && (
              <button
                type="button"
                onClick={() => setShowMore(true)}
                aria-expanded={showMore}
                className="min-h-10 rounded-lg px-2 text-xs font-medium text-[var(--accent-text)] transition-colors hover:bg-[var(--bg-hover)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none sm:min-h-9"
              >
                More details (organization, group, notes)
              </button>
            )}
            {showMore && (
              <>
            <div className="grid grid-cols-1 gap-2.5 min-[420px]:grid-cols-2">
              <label className="block text-xs font-medium text-[var(--text-muted)]">
                Organization
                <input
                  value={organization}
                  onChange={(e) => setOrganization(e.target.value)}
                  placeholder="Optional"
                  autoComplete="organization"
                  className={`${inputCls} mt-1`}
                />
              </label>
              <label className="block text-xs font-medium text-[var(--text-muted)]">
                Role / title
                <input
                  value={role}
                  onChange={(e) => setRole(e.target.value)}
                  placeholder="Optional"
                  autoComplete="organization-title"
                  className={`${inputCls} mt-1`}
                />
              </label>
            </div>
            <label className="block text-xs font-medium text-[var(--text-muted)]">
              Group
              <input
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                placeholder="e.g. Personal"
                autoComplete="off"
                className={`${inputCls} mt-1`}
              />
            </label>
            {books.length > 1 && (
              <label className="block text-xs font-medium text-[var(--text-muted)]">
                Address book
                <select value={bookHref} onChange={(e) => setBookHref(e.target.value)} className={`${inputCls} mt-1`}>
                  {books.map((b) => (
                    <option key={b.href} value={b.href}>
                      {b.displayName}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="block text-xs font-medium text-[var(--text-muted)]">
              Notes
              <textarea
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Optional"
                rows={3}
                className={`${inputCls} mt-1`}
              />
            </label>
              </>
            )}
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={closeAdd} className="min-h-10 rounded-lg px-3 text-[13px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none">
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving || !name.trim() || !bookHref}
                className="flex min-h-10 items-center gap-2 rounded-lg bg-[var(--accent)] px-4 text-[13px] font-semibold text-white transition-colors hover:bg-[var(--accent-hover)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none disabled:opacity-50"
              >
                {saving && <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" />}
                Add contact
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
