import { useMemo, useState } from "react";
import { Building2, Mail, Phone, Plus, Search, Trash2, User, X } from "lucide-react";
import { avatarColorClass, getInitials } from "../../lib/format";
import type { MailoxStore } from "../../lib/useMailoxData";
import type { ContactItem } from "../../types/api";

interface ContactsWorkspaceProps {
  store: MailoxStore;
  onSendEmail: (toEmail: string) => void;
}

type GroupFilter = "All" | ContactItem["group"];

export function ContactsWorkspace({ store, onSendEmail }: ContactsWorkspaceProps) {
  const [search, setSearch] = useState("");
  const [group, setGroup] = useState<GroupFilter>("All");
  const [selectedId, setSelectedId] = useState<string>(store.contacts[0]?.id ?? "");
  const [addOpen, setAddOpen] = useState(false);

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [organization, setOrganization] = useState("");
  const [role, setRole] = useState("");
  const [newGroup, setNewGroup] = useState<ContactItem["group"]>("Engineering");
  const [notes, setNotes] = useState("");

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...store.contacts]
      .sort((a, b) => a.name.localeCompare(b.name))
      .filter((c) => {
        if (group !== "All" && c.group !== group) return false;
        if (!q) return true;
        return `${c.name} ${c.email} ${c.organization} ${c.role}`.toLowerCase().includes(q);
      });
  }, [store.contacts, group, search]);

  const selected = filtered.find((c) => c.id === selectedId) ?? filtered[0] ?? null;

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !email.trim()) return;
    const item: ContactItem = {
      id: `ct-${Date.now()}`,
      name: name.trim(),
      email: email.trim(),
      phone: phone.trim(),
      organization: organization.trim(),
      role: role.trim(),
      group: newGroup,
      notes: notes.trim(),
    };
    store.setContacts((prev) => [...prev, item]);
    setSelectedId(item.id);
    setAddOpen(false);
    setName(""); setEmail(""); setPhone(""); setOrganization(""); setRole(""); setNotes("");
    store.notify(`Added ${item.name} to CardDAV address book`, "success");
  };

  return (
    <div className="flex h-full w-full overflow-hidden bg-[var(--bg-canvas)]">
      {/* Left List Pane */}
      <aside className="flex w-[340px] shrink-0 flex-col border-r border-[var(--border-hairline)] bg-[var(--bg-surface)]">
        <div className="border-b border-[var(--border-hairline)] p-3.5">
          <div className="flex items-center justify-between">
            <h1 className="text-sm font-semibold text-[var(--text-primary)]">
              Contacts <span className="font-mono text-xs text-[var(--text-muted)]">({store.contacts.length})</span>
            </h1>
            <button
              type="button"
              onClick={() => setAddOpen(true)}
              className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent)] px-2.5 py-1.5 text-xs font-medium text-white hover:bg-[var(--accent-hover)]"
            >
              <Plus className="h-3.5 w-3.5" />
              New
            </button>
          </div>

          <div className="relative mt-3">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search contacts..."
              className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] py-1.5 pr-3 pl-8 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
            />
          </div>

          <div className="mt-2.5 flex items-center gap-1">
            {(["All", "Engineering", "Partners", "Personal"] as GroupFilter[]).map((g) => (
              <button
                key={g}
                type="button"
                onClick={() => setGroup(g)}
                className={`rounded-md px-2 py-1 text-[11px] font-medium transition ${
                  group === g
                    ? "bg-[var(--accent-soft)] text-[var(--accent-text)]"
                    : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                }`}
              >
                {g}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-[var(--border-hairline)]">
          {filtered.map((c) => {
            const active = selected?.id === c.id;
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => setSelectedId(c.id)}
                className={`flex w-full items-center gap-3 px-4 py-3 text-left transition ${
                  active ? "bg-[var(--accent-soft)]/70" : "hover:bg-[var(--bg-hover)]/70"
                }`}
              >
                <div
                  className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${avatarColorClass(
                    c.name
                  )}`}
                >
                  {getInitials(c.name)}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13px] font-semibold text-[var(--text-primary)]">
                    {c.name}
                  </div>
                  <div className="truncate font-mono text-[11px] text-[var(--text-muted)]">
                    {c.email}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </aside>

      {/* Right Contact Detail Pane */}
      <main className="flex flex-1 flex-col overflow-y-auto bg-[var(--bg-canvas)] p-8">
        {!selected ? (
          <div className="flex flex-1 flex-col items-center justify-center text-[var(--text-muted)]">
            <User className="mb-2 h-7 w-7" />
            <span className="text-sm">Select a contact</span>
          </div>
        ) : (
          <div className="mx-auto w-full max-w-2xl rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6">
            <div className="flex items-start justify-between gap-4 border-b border-[var(--border-hairline)] pb-5">
              <div className="flex items-center gap-4">
                <div
                  className={`flex h-14 w-14 items-center justify-center rounded-full text-lg font-semibold ${avatarColorClass(
                    selected.name
                  )}`}
                >
                  {getInitials(selected.name)}
                </div>
                <div>
                  <h2 className="text-lg font-semibold text-[var(--text-primary)]">
                    {selected.name}
                  </h2>
                  <p className="text-xs text-[var(--text-secondary)]">
                    {selected.role} · {selected.organization}
                  </p>
                  <span className="mt-1.5 inline-block rounded-full bg-[var(--bg-subtle)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]">
                    {selected.group}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onSendEmail(selected.email)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3.5 py-2 text-xs font-medium text-white hover:bg-[var(--accent-hover)]"
                >
                  <Mail className="h-3.5 w-3.5" />
                  Send Email
                </button>
                <button
                  type="button"
                  onClick={() => {
                    store.setContacts((prev) => prev.filter((x) => x.id !== selected.id));
                    store.notify(`Removed ${selected.name}`, "info");
                  }}
                  className="rounded-lg border border-[var(--border-hairline)] p-2 text-[var(--text-muted)] hover:bg-rose-500/10 hover:text-rose-600"
                  title="Delete contact"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3.5">
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--text-muted)]">
                  <Mail className="h-3.5 w-3.5" />
                  Email
                </div>
                <div className="mt-1 font-mono text-xs text-[var(--text-primary)]">
                  {selected.email}
                </div>
              </div>
              <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3.5">
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--text-muted)]">
                  <Phone className="h-3.5 w-3.5" />
                  Phone
                </div>
                <div className="mt-1 font-mono text-xs text-[var(--text-primary)]">
                  {selected.phone || "—"}
                </div>
              </div>
              <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3.5 sm:col-span-2">
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--text-muted)]">
                  <Building2 className="h-3.5 w-3.5" />
                  Organization & Notes
                </div>
                <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
                  {selected.notes || "No notes added."}
                </p>
              </div>
            </div>
          </div>
        )}
      </main>

      {/* Add Contact Modal */}
      {addOpen && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/30 p-4 backdrop-blur-[1px]" onClick={() => setAddOpen(false)}>
          <form
            onSubmit={handleAdd}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 shadow-2xl"
          >
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">New CardDAV Contact</h2>
              <button type="button" onClick={() => setAddOpen(false)} className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)]">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-3 text-xs">
              <input required placeholder="Full name" value={name} onChange={(e) => setName(e.target.value)} className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 text-sm outline-none focus:border-[var(--accent)]" />
              <input required type="email" placeholder="Email address" value={email} onChange={(e) => setEmail(e.target.value)} className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 font-mono text-xs outline-none focus:border-[var(--accent)]" />
              <div className="grid grid-cols-2 gap-2">
                <input placeholder="Phone" value={phone} onChange={(e) => setPhone(e.target.value)} className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 font-mono text-xs outline-none focus:border-[var(--accent)]" />
                <select value={newGroup} onChange={(e) => setNewGroup(e.target.value as ContactItem["group"])} className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 text-xs outline-none focus:border-[var(--accent)]">
                  <option value="Engineering">Engineering</option>
                  <option value="Partners">Partners</option>
                  <option value="Personal">Personal</option>
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input placeholder="Organization" value={organization} onChange={(e) => setOrganization(e.target.value)} className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 text-xs outline-none focus:border-[var(--accent)]" />
                <input placeholder="Role" value={role} onChange={(e) => setRole(e.target.value)} className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 text-xs outline-none focus:border-[var(--accent)]" />
              </div>
              <textarea rows={2} placeholder="Notes" value={notes} onChange={(e) => setNotes(e.target.value)} className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 text-xs outline-none focus:border-[var(--accent)]" />
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setAddOpen(false)} className="rounded-lg border border-[var(--border-hairline)] px-3.5 py-1.5 text-xs font-medium text-[var(--text-secondary)]">Cancel</button>
              <button type="submit" className="rounded-lg bg-[var(--accent)] px-4 py-1.5 text-xs font-medium text-white hover:bg-[var(--accent-hover)]">Save Contact</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
