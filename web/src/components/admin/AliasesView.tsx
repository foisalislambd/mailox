import { useEffect, useMemo, useState } from "react";
import { Check, Copy, Pencil, Plus, Search, Trash2, X,
  Info,
} from "lucide-react";
import type { Alias } from "../../types/api";
import { mailoxApi } from "../../lib/api";
import type { MailoxStore } from "../../lib/useMailoxData";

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

  const visibleAliases = useMemo(() => {
    const q = search.trim().toLowerCase();
    const sorted = [...store.aliases].sort((a, b) => a.address.localeCompare(b.address));
    if (!q) return sorted;
    return sorted.filter((a) =>
      `${a.address} ${a.goto.join(" ")} ${a.domain}`.toLowerCase().includes(q)
    );
  }, [store.aliases, search]);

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
    const gotos = gotoRaw.split(",").map((s) => s.trim()).filter(Boolean);
    const addr = address.trim().toLowerCase();
    if (!addr || gotos.length === 0 || !domain || busy) return;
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
    if (!window.confirm(`Delete alias ${addr}?`)) return;
    try {
      await mailoxApi.deleteAlias(id);
      store.setAliases((prev) => prev.filter((a) => a.id !== id));
      store.notify(`Deleted alias ${addr}`, "info");
    } catch (err) {
      store.notify(`Failed to delete alias: ${errMsg(err)}`, "error");
    }
  };

  const openEdit = (al: Alias) => {
    setEditing(al);
    setEditGoto(al.goto.join(", "));
    setEditActive(al.active);
    setEditExpires(al.expires_at ? al.expires_at.slice(0, 16) : "");
  };

  const handleUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing || busy) return;
    const gotos = editGoto.split(",").map((x) => x.trim()).filter(Boolean);
    if (gotos.length === 0) return;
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
        <button
          type="button"
          onClick={() => setOpen(true)}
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
          <div className="px-4 py-8 text-center text-xs text-[var(--text-muted)]">{store.aliases.length === 0 ? "No aliases yet." : "No aliases match your search."}</div>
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
                <td colSpan={6} className="py-8 text-center text-xs text-[var(--text-muted)]">
                  {store.aliases.length === 0 ? "No aliases yet." : "No aliases match your search."}
                </td>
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
              <label className="block"><span className="mx-label">Address</span><input required autoFocus autoCapitalize="none" spellCheck={false} placeholder={exampleDomain ? `sales@${exampleDomain} or @${exampleDomain}` : "sales@example.com"} value={address} onChange={(e) => setAddress(e.target.value)} className="mx-input font-mono" autoComplete="off" /></label>
              <label className="block"><span className="mx-label">Destination(s), comma-separated</span><input required autoCapitalize="none" spellCheck={false} placeholder="user@example.com" value={gotoRaw} onChange={(e) => setGotoRaw(e.target.value)} className="mx-input font-mono" autoComplete="off" /></label>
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
              <label className="block"><span className="mx-label">Destination(s), comma-separated</span><input required autoFocus autoCapitalize="none" spellCheck={false} placeholder="user@example.com" value={editGoto} onChange={(e) => setEditGoto(e.target.value)} className="mx-input font-mono" autoComplete="off" /></label>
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
