import { useEffect, useMemo, useState } from "react";
import { Check, Copy, Info, Pencil, Plus, Route, Search, Trash2, X } from "lucide-react";
import type { Alias } from "../../types/api";
import { mailoxApi } from "../../lib/api";
import type { MailoxStore } from "../../lib/useMailoxData";
import { destinationsError, emailError } from "../../lib/adminEasy";
import { EmptyState, FieldError } from "./AdminEasy";
import { useConfirm } from "../shared";

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function InfoTip({ text, label = "More info" }: { text: string; label?: string }) {
  return (
    <span className="mx-tip shrink-0 align-middle">
      <button
        type="button"
        aria-label={label}
        className="-my-2 -mx-1 inline-flex h-10 w-10 items-center justify-center rounded-full text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--accent-text)]"
      >
        <Info className="h-4 w-4" />
      </button>
      <span role="tooltip" className="mx-tip-bubble">
        {text}
      </span>
    </span>
  );
}

export function AliasesView({ store }: { store: MailoxStore }) {
  const confirm = useConfirm();
  const [open, setOpen] = useState(false);
  const [address, setAddress] = useState("");
  const [gotoRaw, setGotoRaw] = useState("");
  const [domain, setDomain] = useState("");
  const [active, setActive] = useState(true);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<Alias | null>(null);
  const [editGoto, setEditGoto] = useState("");
  const [editActive, setEditActive] = useState(true);
  const [editExpires, setEditExpires] = useState("");
  const [createExpires, setCreateExpires] = useState("");
  const [search, setSearch] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [sortBy, setSortBy] = useState<"address" | "domain" | "newest">("address");
  const [typeFilter, setTypeFilter] = useState<"all" | "forward" | "group" | "catch-all" | "inactive">("all");
  const [touched, setTouched] = useState(false);

  const visibleAliases = useMemo(() => {
    const q = search.trim().toLowerCase();
    const sorted = [...store.aliases].sort((a, b) =>
      sortBy === "domain"
        ? a.domain.localeCompare(b.domain) || a.address.localeCompare(b.address)
        : sortBy === "newest"
          ? b.created_at.localeCompare(a.created_at)
          : a.address.localeCompare(b.address)
    );
    return sorted.filter((a) => {
      if (typeFilter === "catch-all" && !a.is_catch_all) return false;
      if (typeFilter === "group" && (a.is_catch_all || a.goto.length <= 1)) return false;
      if (typeFilter === "forward" && (a.is_catch_all || a.goto.length > 1)) return false;
      if (typeFilter === "inactive" && a.active) return false;
      if (!q) return true;
      return `${a.address} ${a.goto.join(" ")} ${a.domain}`.toLowerCase().includes(q);
    });
  }, [store.aliases, search, sortBy, typeFilter]);

  useEffect(() => {
    if (!open && !editing) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (editing) setEditing(null);
      else setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, editing]);

  const copyAddress = async (al: Alias) => {
    try {
      await navigator.clipboard.writeText(al.address);
      setCopiedId(al.id);
      window.setTimeout(() => setCopiedId((c) => (c === al.id ? null : c)), 1500);
    } catch {
      store.notify("Copy failed", "error");
    }
  };

  useEffect(() => {
    if (!domain && store.domains[0]) setDomain(store.domains[0].domain);
  }, [domain, store.domains]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setTouched(true);
    const gotos = gotoRaw.split(",").map((s) => s.trim()).filter(Boolean);
    const addr = address.trim().toLowerCase();
    if (addressError(addr) || destinationsError(gotoRaw) || !domain || busy) return;
    setBusy(true);
    try {
      const created = await mailoxApi.createAlias({
        address: addr,
        goto: gotos,
        domain,
        active,
        expires_at: createExpires ? new Date(createExpires).toISOString() : null,
      });
      store.setAliases((prev) => [created, ...prev.filter((a) => a.id !== created.id)]);
      setAddress("");
      setGotoRaw("");
      setOpen(false);
      store.notify(`Created alias ${created.address}`, "success");
    } catch (err) {
      store.notify(`Failed to create alias: ${errMsg(err)}`, "error");
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (id: string, addr: string) => {
    if (!(await confirm({ title: `Delete alias ${addr}?`, confirmLabel: "Delete", danger: true }))) return;
    try {
      await mailoxApi.deleteAlias(id);
      store.setAliases((prev) => prev.filter((a) => a.id !== id));
      store.notify(`Deleted alias ${addr}`, "info");
    } catch (err) {
      store.notify(`Failed to delete alias: ${errMsg(err)}`, "error");
    }
  };

  const openEdit = (al: Alias) => {
    setTouched(false);
    setEditing(al);
    setEditGoto(al.goto.join(", "));
    setEditActive(al.active);
    setEditExpires(al.expires_at ? al.expires_at.slice(0, 16) : "");
  };

  const handleUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing || busy) return;
    setTouched(true);
    const gotos = editGoto.split(",").map((x) => x.trim()).filter(Boolean);
    if (destinationsError(editGoto)) return;
    setBusy(true);
    try {
      const updated = await mailoxApi.updateAlias(editing.id, {
        goto: gotos,
        active: editActive,
        expires_at: editExpires ? new Date(editExpires).toISOString() : null,
      });
      store.setAliases((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
      setEditing(null);
      store.notify(`Updated alias ${updated.address}`, "success");
    } catch (err) {
      store.notify(`Failed to update alias: ${errMsg(err)}`, "error");
    } finally {
      setBusy(false);
    }
  };

  const exampleDomain = store.domains[0]?.domain;

  // "@domain" is a valid catch-all address; anything else must be an email.
  const addressError = (value: string) => {
    const v = value.trim().toLowerCase();
    if (v.startsWith("@")) {
      return store.domains.some((d) => d.domain === v.slice(1))
        ? ""
        : "Catch-all must be @ plus one of your domains.";
    }
    return emailError(v, "alias address");
  };

  const emptyState =
    store.aliases.length === 0 ? (
      store.domains.length === 0 ? (
        <EmptyState
          icon={<Route className="h-7 w-7" />}
          title="No aliases yet"
          hint="Add a domain first, then aliases can forward its mail."
          actionLabel="Add a domain"
          onAction={() => window.location.assign("/admin/domains")}
        />
      ) : (
        <EmptyState
          icon={<Route className="h-7 w-7" />}
          title="No aliases yet"
          hint="An alias forwards mail from one address to one or more mailboxes — no extra login needed."
          actionLabel="Add alias"
          onAction={() => { setTouched(false); setOpen(true); }}
        />
      )
    ) : (
      <EmptyState
        title="No aliases match"
        hint="Try a different search or filter."
        actionLabel="Clear search & filters"
        onAction={() => { setSearch(""); setTypeFilter("all"); }}
      />
    );

  return (
    <div className="mx-auto w-full min-w-0 max-w-[1320px] space-y-3 sm:space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center text-sm font-semibold text-[var(--text-primary)]">
          Aliases ({store.aliases.length})
          <InfoTip label="About aliases" text={`Aliases forward to one or more destinations. Use @${exampleDomain ?? "your-domain"} as the address for a catch-all. Expired temporary addresses stop routing and are deleted automatically.`} />
        </div>
        <div className="relative min-w-0 flex-1 sm:max-w-64">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search…" aria-label="Search aliases" className="min-h-10 w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] py-2 pr-10 pl-8 text-xs text-[var(--text-primary)] outline-none transition focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/25" />
          {search && (
            <button type="button" onClick={() => setSearch("")} aria-label="Clear search" className="absolute top-1/2 right-0 inline-flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)]"><X className="h-3.5 w-3.5" /></button>
          )}
        </div>
        <select aria-label="Filter aliases by type" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value as typeof typeFilter)} className="min-h-10 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-xs text-[var(--text-primary)] outline-none transition focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/25">
          <option value="all">All types</option>
          <option value="forward">Forward (one mailbox)</option>
          <option value="group">Group (several)</option>
          <option value="catch-all">Catch-all</option>
          <option value="inactive">Inactive</option>
        </select>
        <select aria-label="Sort aliases" value={sortBy} onChange={(e) => setSortBy(e.target.value as typeof sortBy)} className="min-h-10 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-xs text-[var(--text-primary)] outline-none transition focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/25">
          <option value="address">Sort: address</option>
          <option value="domain">Sort: domain</option>
          <option value="newest">Sort: newest first</option>
        </select>
        <button
          type="button"
          onClick={() => { setTouched(false); setOpen(true); }}
          disabled={store.domains.length === 0}
          title={store.domains.length === 0 ? "Create a domain first" : undefined}
          className="mx-btn mx-btn-primary w-full sm:w-auto"
        >
          <Plus className="h-3.5 w-3.5" />
          Add Alias
        </button>
      </div>

      {/* Mobile: stacked cards, no horizontal scroll */}
      <div className="overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] md:hidden">
        {visibleAliases.length === 0 ? (
          emptyState
        ) : (
          <ul className="divide-y divide-[var(--border-hairline)]">
            {visibleAliases.map((al) => (
              <li key={al.id} className="px-3.5 py-3">
                <div className="flex items-start justify-between gap-2">
                  <span className="min-w-0 font-mono text-xs font-semibold break-all text-[var(--text-primary)]">{al.address}</span>
                  <span className="flex shrink-0">
                    <button type="button" onClick={() => void copyAddress(al)} aria-label={`Copy alias ${al.address}`} className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]">
                      {copiedId === al.id ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                    </button>
                    <button type="button" onClick={() => openEdit(al)} aria-label={`Edit alias ${al.address}`} className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg text-[var(--text-muted)] transition-colors hover:bg-[var(--accent-soft)] hover:text-[var(--accent-text)]">
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button type="button" onClick={() => void handleDelete(al.id, al.address)} aria-label={`Delete alias ${al.address}`} className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg text-[var(--text-muted)] transition-colors hover:bg-rose-500/10 hover:text-rose-600">
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </span>
                </div>
                <div className="mt-0.5 font-mono text-[11px] break-all text-[var(--text-secondary)]">→ {al.goto.join(", ")}</div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${al.is_catch_all ? "bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300" : al.goto.length > 1 ? "bg-[var(--accent-soft)] text-[var(--accent-text)]" : "bg-[var(--bg-subtle)] text-[var(--text-secondary)]"}`}>
                    {al.is_catch_all ? "Catch-all" : al.goto.length > 1 ? "Group" : "Forward"}
                  </span>
                  <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${al.active ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300" : "bg-[var(--bg-subtle)] text-[var(--text-muted)]"}`}>
                    {al.active ? "Active" : "Inactive"}
                  </span>
                  {al.expires_at && (
                    <span className="rounded-full bg-rose-500/12 px-2 py-0.5 text-[11px] font-medium text-rose-700 dark:text-rose-300">
                      Expires {new Date(al.expires_at).toLocaleString()}
                    </span>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="hidden overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] md:block">
        <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-left text-xs">
          <thead>
            <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[11px] font-semibold tracking-wide text-[var(--text-secondary)] uppercase">
              <th className="px-4 py-2.5 sm:px-5">Alias</th>
              <th className="px-3 py-2.5">Destination</th>
              <th className="px-3 py-2.5">Type</th>
              <th className="px-3 py-2.5">Domain</th>
              <th className="px-3 py-2.5">Status</th>
              <th className="px-4 py-2.5 sm:px-5 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-hairline)]">
            {visibleAliases.length === 0 ? (
              <tr>
                <td colSpan={6}>{emptyState}</td>
              </tr>
            ) : (
              visibleAliases.map((al) => (
                <tr key={al.id} className="hover:bg-[var(--bg-hover)]/45 transition-colors">
                  <td className="px-4 py-3 font-mono font-semibold break-all text-[var(--text-primary)] sm:px-5">{al.address}</td>
                  <td className="px-3 py-3 font-mono break-all text-[var(--text-secondary)]">{al.goto.join(", ")}</td>
                  <td className="px-3 py-3">
                    <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${al.is_catch_all ? "bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300" : al.goto.length > 1 ? "bg-[var(--accent-soft)] text-[var(--accent-text)]" : "bg-[var(--bg-subtle)] text-[var(--text-secondary)]"}`}>
                      {al.is_catch_all ? "Catch-all" : al.goto.length > 1 ? "Group" : "Forward"}
                    </span>
                    {al.expires_at && (
                      <span className="ml-1.5 rounded-full bg-rose-500/12 px-2 py-0.5 text-[11px] font-medium text-rose-700 dark:text-rose-300" title={al.expires_at}>
                        Expires {new Date(al.expires_at).toLocaleString()}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-3 font-mono text-[var(--text-muted)]">{al.domain}</td>
                  <td className="px-3 py-3">
                    <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${al.active ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300" : "bg-[var(--bg-subtle)] text-[var(--text-muted)]"}`}>
                      {al.active ? "Active" : "Inactive"}
                    </span>
                  </td>
                  <td className="px-4 py-3 sm:px-5 text-right">
                    <button type="button" onClick={() => void copyAddress(al)} aria-label={`Copy alias ${al.address}`} title="Copy alias" className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg p-2 transition-colors text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]">
                      {copiedId === al.id ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                    </button>
                    <button type="button" onClick={() => openEdit(al)} aria-label={`Edit alias ${al.address}`} className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg p-2 transition-colors text-[var(--text-muted)] hover:bg-[var(--accent-soft)] hover:text-[var(--accent-text)]" title="Edit alias">
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button type="button" onClick={() => void handleDelete(al.id, al.address)} className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg p-2 transition-colors text-[var(--text-muted)] hover:bg-rose-500/10 hover:text-rose-600" title="Delete alias" aria-label={`Delete alias ${al.address}`}>
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
            </div>
      </div>

      {open && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/35 backdrop-blur-[1px] sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label="New alias" onClick={() => setOpen(false)}>
          <form onSubmit={handleCreate} onClick={(e) => e.stopPropagation()} className="mx-pop max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-t-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-sm sm:max-h-[90vh] sm:rounded-xl sm:pb-4">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">New Alias</h2>
              <button type="button" onClick={() => setOpen(false)} className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg p-2 transition-colors text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]" aria-label="Close"><X className="h-4 w-4" /></button>
            </div>
            <div className="space-y-3 text-xs">
              <div><label className="mx-label" htmlFor="alias-address">Address people write to</label><input id="alias-address" required autoFocus autoCapitalize="none" spellCheck={false} placeholder={exampleDomain ? `sales@${exampleDomain} or @${exampleDomain} (catch-all)` : "sales@example.com"} value={address} onChange={(e) => setAddress(e.target.value)} onBlur={() => setTouched(true)} aria-invalid={touched && !!addressError(address)} aria-describedby="alias-address-error" className="mx-input font-mono" autoComplete="off" />{touched && <FieldError id="alias-address-error" message={addressError(address)} />}</div>
              <div><label className="mx-label" htmlFor="alias-goto">Forward mail to (comma-separated)</label><input id="alias-goto" required autoCapitalize="none" spellCheck={false} placeholder={store.mailboxes[0]?.username ?? "user@example.com"} value={gotoRaw} onChange={(e) => setGotoRaw(e.target.value)} onBlur={() => setTouched(true)} aria-invalid={touched && !!destinationsError(gotoRaw)} aria-describedby="alias-goto-error" className="mx-input font-mono" autoComplete="off" list="alias-mailboxes" /><datalist id="alias-mailboxes">{store.mailboxes.map((m) => <option key={m.username} value={m.username} />)}</datalist>{touched && <FieldError id="alias-goto-error" message={destinationsError(gotoRaw)} />}</div>
              <label className="block"><span className="mx-label">Domain</span><select value={domain} onChange={(e) => setDomain(e.target.value)} className="mx-input font-mono">
                {store.domains.map((d) => <option key={d.domain} value={d.domain}>{d.domain}</option>)}
              </select></label>
              <label className="flex min-h-10 items-center gap-2 text-[var(--text-secondary)]">
                <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} className="h-4 w-4 shrink-0 accent-[var(--accent)]" />
                Active
              </label>
              <label className="block text-[var(--text-secondary)]">
                <span className="mx-label">Expires (optional)</span>
                <input type="datetime-local" min={new Date().toISOString().slice(0, 16)} value={createExpires} onChange={(e) => setCreateExpires(e.target.value)} className="mx-input mt-1 font-mono" />
              </label>
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setOpen(false)} className="mx-btn mx-btn-outline">Cancel</button>
              <button type="submit" disabled={busy} className="mx-btn mx-btn-primary">{busy ? "Saving…" : "Save"}</button>
            </div>
          </form>
        </div>
      )}

      {editing && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/35 backdrop-blur-[1px] sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label={`Edit alias ${editing.address}`} onClick={() => setEditing(null)}>
          <form onSubmit={handleUpdate} onClick={(e) => e.stopPropagation()} className="mx-pop max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-t-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-sm sm:max-h-[90vh] sm:rounded-xl sm:pb-4">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 className="min-w-0 text-sm font-semibold break-all text-[var(--text-primary)]">Edit <span className="font-mono">{editing.address}</span></h2>
              <button type="button" onClick={() => setEditing(null)} className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg p-2 transition-colors text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]" aria-label="Close"><X className="h-4 w-4" /></button>
            </div>
            <div className="space-y-3 text-xs">
              <div><label className="mx-label" htmlFor="alias-edit-goto">Forward mail to (comma-separated)</label><input id="alias-edit-goto" required autoFocus autoCapitalize="none" spellCheck={false} placeholder="user@example.com" value={editGoto} onChange={(e) => setEditGoto(e.target.value)} onBlur={() => setTouched(true)} aria-invalid={touched && !!destinationsError(editGoto)} aria-describedby="alias-edit-goto-error" className="mx-input font-mono" autoComplete="off" list="alias-mailboxes" />{touched && <FieldError id="alias-edit-goto-error" message={destinationsError(editGoto)} />}</div>
              <label className="flex min-h-10 items-center gap-2 text-[var(--text-secondary)]">
                <input type="checkbox" checked={editActive} onChange={(e) => setEditActive(e.target.checked)} className="h-4 w-4 shrink-0 accent-[var(--accent)]" />
                Active
              </label>
              <label className="block text-[var(--text-secondary)]">
                <span className="mx-label">Expires (blank = permanent)</span>
                <input type="datetime-local" min={new Date().toISOString().slice(0, 16)} value={editExpires} onChange={(e) => setEditExpires(e.target.value)} className="mx-input mt-1 font-mono" />
              </label>
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setEditing(null)} className="mx-btn mx-btn-outline">Cancel</button>
              <button type="submit" disabled={busy} className="mx-btn mx-btn-primary">{busy ? "Saving…" : "Save"}</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
