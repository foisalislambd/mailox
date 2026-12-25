import { useCallback, useEffect, useMemo, useState } from "react";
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

interface ContactsWorkspaceProps {
  store: MailoxStore;
  onSendEmail: (toEmail: string) => void;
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

export function ContactsWorkspace({ store, onSendEmail }: ContactsWorkspaceProps) {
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

  const load = useCallback(async () => {
    setLoading(true);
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
      setContacts([]);
      setError(e instanceof Error ? e.message : "Could not load contacts.");
    } finally {
      setLoading(false);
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
    const uid = newUid("contact");
    const href = `${bookHref.replace(/\/?$/, "/")}${uid.split("@")[0]}.vcf`;
    setSaving(true);
    try {
      await davRequest("PUT", href, {
        body: buildVCard({
          uid,
          name: name.trim(),
          email,
          phone,
          organization,
          role,
          notes,
          category,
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
      await load();
      setSelectedHref(href);
      setMobileDetail(true);
    } catch (e) {
      notify(e instanceof Error ? e.message : "Could not add contact.", "error");
    } finally {
      setSaving(false);
    }
  };

  const deleteContact = async (contact: DavContact) => {
    if (!window.confirm(`Delete contact “${contact.name}”?`)) return;
    try {
      await davRequest("DELETE", contact.href);
      setMobileDetail(false);
      notify(`Deleted ${contact.name}`, "success");
      await load();
    } catch (e) {
      notify(e instanceof Error ? e.message : "Could not delete contact.", "error");
    }
  };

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
    "min-h-11 w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 py-2 text-base text-[var(--text-primary)] transition-colors outline-none placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-soft)] sm:min-h-10 sm:text-sm";
  const iconBtn =
    "flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none";

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center gap-2 text-sm text-[var(--text-secondary)]">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading contacts…
      </div>
    );
  }

  if (who && !who.mailbox) {
    return (
      <div className="flex h-full items-center justify-center p-8">
        <div className="max-w-md space-y-2 text-center">
          <Users className="mx-auto h-8 w-8 text-[var(--text-muted)]" />
          <p className="flex items-center justify-center gap-1 text-sm font-semibold text-[var(--text-primary)]">
            No mailbox
            <InfoTip label="This account has no mailbox or address book. Sign in with a mailbox account to use contacts." />
          </p>
          <p className="font-mono text-xs break-all text-[var(--text-secondary)]">
            {who.username}
            {who.isAdmin ? " (admin)" : ""}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full w-full overflow-hidden bg-[var(--bg-canvas)]">
      <section
        className={`${mobileDetail ? "hidden md:flex" : "flex"} w-full min-w-0 shrink-0 flex-col border-r border-[var(--border-hairline)] bg-[var(--bg-surface)] md:w-80`}
        aria-label="Contacts"
      >
        <div className="space-y-2 border-b border-[var(--border-hairline)] p-3">
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search contacts…"
                aria-label="Search contacts"
                className="h-11 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] pr-3 pl-8 text-base text-[var(--text-primary)] transition-colors outline-none placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-soft)] md:h-10 md:text-sm"
              />
            </div>
            <button
              onClick={() => void load()}
              title="Refresh"
              aria-label="Refresh"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none md:h-10 md:w-10"
            >
              <RefreshCw className="h-4 w-4" />
            </button>
            <button
              onClick={() => setAddOpen(true)}
              disabled={books.length === 0}
              title={books.length === 0 ? "Create an address book first" : "Add contact"}
              className="flex min-h-11 shrink-0 items-center gap-1 rounded-lg bg-[var(--accent)] px-3 text-sm font-semibold text-white transition-colors hover:bg-[var(--accent-hover)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none disabled:opacity-50 md:min-h-10 md:text-xs"
            >
              <Plus className="h-3.5 w-3.5" /> Add
            </button>
          </div>
          {groups.length > 1 && (
            <div className="-mx-3 flex gap-1 overflow-x-auto px-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {groups.map((g) => (
                <button
                  key={g}
                  onClick={() => setGroup(g)}
                  aria-pressed={group === g}
                  className={`min-h-10 shrink-0 rounded-full px-3.5 text-xs font-medium whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none ${
                    group === g
                      ? "bg-[var(--accent)] text-white"
                      : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {g}
                </button>
              ))}
            </div>
          )}
        </div>

        {error ? (
          <div className="space-y-3 p-4">
            <p className="flex gap-2 text-sm text-rose-600">
              <TriangleAlert className="h-4 w-4 shrink-0" /> {error}
            </p>
            <button
              onClick={() => void load()}
              className="min-h-10 rounded-lg border border-[var(--border-hairline)] px-4 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none"
            >
              Retry
            </button>
          </div>
        ) : filtered.length === 0 ? (
          <div className="space-y-3 p-4">
            <div className="flex flex-col items-center gap-2 py-6 text-center">
              <Users className="h-8 w-8 text-[var(--text-muted)]" />
              <p className="text-sm text-[var(--text-muted)]">
                {search || group !== "All"
                  ? "No matches."
                  : books.length === 0
                    ? "No address book yet."
                    : "No contacts yet."}
              </p>
            </div>
            {needsDefaultBook && (
              <button
                onClick={() => void createDefault()}
                disabled={creatingDefault}
                className="flex min-h-11 w-full items-center justify-center gap-2 rounded-lg border border-[var(--border-hairline)] px-3 text-sm font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none disabled:opacity-50"
              >
                {creatingDefault && <Loader2 className="h-4 w-4 animate-spin" />}
                Create my address book
              </button>
            )}
          </div>
        ) : (
          <ul className="min-h-0 flex-1 divide-y divide-[var(--border-hairline)] overflow-y-auto">
            {filtered.map((c) => (
              <li key={c.href}>
                <button
                  onClick={() => {
                    setSelectedHref(c.href);
                    setMobileDetail(true);
                  }}
                  aria-current={selected?.href === c.href ? "true" : undefined}
                  className={`flex min-h-10 w-full items-center gap-3 px-3.5 py-3 text-left transition-colors hover:bg-[var(--bg-hover)] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--accent)] focus-visible:outline-none ${
                    selected?.href === c.href
                      ? "bg-[var(--accent-soft)] shadow-[inset_3px_0_0_var(--accent)]"
                      : ""
                  }`}
                >
                  <span
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${avatarColorClass(c.name)}`}
                  >
                    {getInitials(c.name)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-[var(--text-primary)]">
                      {c.name}
                    </span>
                    <span className="block truncate font-mono text-xs text-[var(--text-muted)]">
                      {c.email || c.phone || c.organization}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}

        <div className="space-y-1 border-t border-[var(--border-hairline)] p-3">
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
          {copied && <p className="text-[11px] text-emerald-600">Copied</p>}
          <p className="text-[11px] text-[var(--text-muted)]">
            {contacts.length} contact{contacts.length === 1 ? "" : "s"}
          </p>
        </div>
      </section>

      <section
        className={`${mobileDetail ? "flex" : "hidden md:flex"} min-w-0 flex-1 flex-col overflow-y-auto`}
        aria-label="Contact details"
      >
        {!selected ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 p-8 text-center">
            <User className="h-8 w-8 text-[var(--text-muted)]" />
            <p className="text-sm text-[var(--text-muted)]">
              {error ? "Contacts could not be loaded." : "Select a contact."}
            </p>
          </div>
        ) : (
          <div className="mx-auto w-full max-w-xl p-4 sm:p-6">
            <button
              onClick={() => setMobileDetail(false)}
              className="-ml-2 mb-2 flex min-h-10 items-center gap-1 rounded-lg px-2 text-sm font-medium text-[var(--accent-text)] transition-colors hover:bg-[var(--bg-hover)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none md:hidden"
            >
              <ArrowLeft className="h-4 w-4" /> Contacts
            </button>
            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-6">
            <div className="flex flex-col items-start gap-3 min-[420px]:flex-row min-[420px]:items-center min-[420px]:gap-4">
              <span
                className={`flex h-16 w-16 shrink-0 items-center justify-center rounded-full text-lg font-semibold ${avatarColorClass(selected.name)}`}
              >
                {getInitials(selected.name)}
              </span>
              <div className="min-w-0">
                <h2 className="text-lg font-semibold break-words text-[var(--text-primary)]">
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

            <dl className="mt-6 space-y-3 text-sm">
              {selected.email && (
                <div className="flex min-h-10 flex-wrap items-center gap-3">
                  <Mail className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
                  <span className="min-w-0 flex-1 font-mono text-xs break-all text-[var(--text-primary)]">
                    {selected.email}
                  </span>
                  <button
                    onClick={() => onSendEmail(selected.email)}
                    className="min-h-10 shrink-0 rounded-lg bg-[var(--accent)] px-4 text-xs font-semibold text-white transition-colors hover:bg-[var(--accent-hover)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none"
                  >
                    Send email
                  </button>
                </div>
              )}
              {selected.phone && (
                <div className="flex items-center gap-3">
                  <Phone className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
                  <a href={`tel:${selected.phone}`} className="flex min-h-10 items-center font-mono text-xs break-all text-[var(--text-primary)] hover:underline focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none">
                    {selected.phone}
                  </a>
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

            <div className="mt-6 border-t border-[var(--border-hairline)] pt-4">
              <button
                onClick={() => void deleteContact(selected)}
                className="flex min-h-11 w-full items-center justify-center gap-1.5 rounded-lg border border-rose-300 px-3 text-sm font-medium text-rose-600 transition-colors hover:bg-rose-500/10 focus-visible:ring-2 focus-visible:ring-rose-500 focus-visible:outline-none sm:w-auto"
              >
                <Trash2 className="h-4 w-4" /> Delete contact
              </button>
            </div>
            </div>
          </div>
        )}
      </section>

      {addOpen && (
        <div className="fixed inset-0 z-30 flex items-end justify-center bg-black/40 sm:items-center sm:p-4">
          <form
            onSubmit={(e) => void addContact(e)}
            className="max-h-[92dvh] w-full max-w-md space-y-3 overflow-y-auto rounded-t-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-5 shadow-lg sm:rounded-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-[var(--text-primary)]">Add contact</h3>
              <button type="button" onClick={() => setAddOpen(false)} className={iconBtn} aria-label="Close">
                <X className="h-4 w-4" />
              </button>
            </div>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name" required className={inputCls} />
            <input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email" type="email" className={inputCls} />
            <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Phone" className={inputCls} />
            <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2">
              <input value={organization} onChange={(e) => setOrganization(e.target.value)} placeholder="Organization" className={inputCls} />
              <input value={role} onChange={(e) => setRole(e.target.value)} placeholder="Role / title" className={inputCls} />
            </div>
            <input value={category} onChange={(e) => setCategory(e.target.value)} placeholder="Group (e.g. Personal)" className={inputCls} />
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
            <textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Notes" rows={3} className={inputCls} />
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => setAddOpen(false)} className="min-h-11 rounded-lg px-3 text-sm font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none">
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving || !name.trim() || !bookHref}
                className="flex min-h-11 items-center gap-2 rounded-lg bg-[var(--accent)] px-4 text-sm font-semibold text-white transition-colors hover:bg-[var(--accent-hover)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none disabled:opacity-50"
              >
                {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                Add contact
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
