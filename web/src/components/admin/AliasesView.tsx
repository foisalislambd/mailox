import { useEffect, useState } from "react";
import { Pencil, Plus, Trash2, X } from "lucide-react";
import type { Alias } from "../../types/api";
import { mailoxApi } from "../../lib/api";
import type { MailoxStore } from "../../lib/useMailoxData";

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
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
    <div className="mx-auto max-w-[1320px] space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 py-2 text-xs text-[var(--text-secondary)]">
          Aliases forward mail to one or more destinations. Use{" "}
          <span className="font-mono font-semibold text-[var(--text-primary)]">
            @{exampleDomain ?? "your-domain"}
          </span>{" "}
          as the address for a catch-all. Set an expiry to make a temporary address; expired
          addresses stop routing and are deleted automatically.
        </div>
        <button
          type="button"
          onClick={() => setOpen(true)}
          disabled={store.domains.length === 0}
          title={store.domains.length === 0 ? "Create a domain first" : undefined}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
        >
          <Plus className="h-3.5 w-3.5" />
          Add Alias
        </button>
      </div>

      <div className="overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[11px] font-semibold text-[var(--text-muted)]">
              <th className="px-5 py-2.5">Alias / Catch-All</th>
              <th className="px-3 py-2.5">Forwards To</th>
              <th className="px-3 py-2.5">Type</th>
              <th className="px-3 py-2.5">Domain</th>
              <th className="px-3 py-2.5">Status</th>
              <th className="px-5 py-2.5 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-hairline)]">
            {store.aliases.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-12 text-center text-xs text-[var(--text-muted)]">
                  No aliases yet.
                </td>
              </tr>
            ) : (
              store.aliases.map((al) => (
                <tr key={al.id} className="hover:bg-[var(--bg-hover)]/45">
                  <td className="px-5 py-3 font-mono font-semibold text-[var(--text-primary)]">{al.address}</td>
                  <td className="px-3 py-3 font-mono text-[var(--text-secondary)]">{al.goto.join(", ")}</td>
                  <td className="px-3 py-3">
                    <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${al.is_catch_all ? "bg-amber-100 text-amber-800 dark:text-amber-300" : al.goto.length > 1 ? "bg-indigo-500/12 text-indigo-700 dark:text-indigo-300" : "bg-[var(--bg-subtle)] text-[var(--text-secondary)]"}`}>
                      {al.is_catch_all ? "Catch-All" : al.goto.length > 1 ? "Group Alias" : "Forward"}
                    </span>
                    {al.expires_at && (
                      <span className="ml-1.5 rounded-full bg-rose-500/12 px-2 py-0.5 text-[11px] font-medium text-rose-700 dark:text-rose-300" title={al.expires_at}>
                        Temporary · expires {new Date(al.expires_at).toLocaleString()}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-3 font-mono text-[var(--text-muted)]">{al.domain}</td>
                  <td className="px-3 py-3">
                    <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${al.active ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300" : "bg-[var(--bg-subtle)] text-[var(--text-muted)]"}`}>
                      {al.active ? "Active" : "Inactive"}
                    </span>
                  </td>
                  <td className="px-5 py-3 text-right">
                    <button type="button" onClick={() => openEdit(al)} className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--accent-soft)] hover:text-[var(--accent-text)]" title="Edit alias">
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button type="button" onClick={() => void handleDelete(al.id, al.address)} className="rounded p-1 text-[var(--text-muted)] hover:bg-rose-500/10 hover:text-rose-600" title="Delete alias">
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {open && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/35 p-4 backdrop-blur-[1px]" onClick={() => setOpen(false)}>
          <form onSubmit={handleCreate} onClick={(e) => e.stopPropagation()} className="w-full max-w-md rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 shadow-2xl">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">Create Alias / Catch-All</h2>
              <button type="button" onClick={() => setOpen(false)} className="rounded p-1 text-[var(--text-muted)]"><X className="h-4 w-4" /></button>
            </div>
            <div className="space-y-3 text-xs">
              <input required placeholder={exampleDomain ? `sales@${exampleDomain} or @${exampleDomain}` : "sales@example.com"} value={address} onChange={(e) => setAddress(e.target.value)} className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 font-mono outline-none focus:border-[var(--accent)]" />
              <input required placeholder="Destination(s), comma-separated" value={gotoRaw} onChange={(e) => setGotoRaw(e.target.value)} className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 font-mono outline-none focus:border-[var(--accent)]" />
              <select value={domain} onChange={(e) => setDomain(e.target.value)} className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 font-mono outline-none focus:border-[var(--accent)]">
                {store.domains.map((d) => <option key={d.domain} value={d.domain}>{d.domain}</option>)}
              </select>
              <label className="flex items-center gap-2 text-[var(--text-secondary)]">
                <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} className="accent-[var(--accent)]" />
                Active
              </label>
              <label className="block text-[var(--text-secondary)]">
                Expires at (optional — temporary address)
                <input type="datetime-local" value={createExpires} onChange={(e) => setCreateExpires(e.target.value)} className="mt-1 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 font-mono outline-none focus:border-[var(--accent)]" />
              </label>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setOpen(false)} className="rounded-lg border border-[var(--border-hairline)] px-3.5 py-1.5 font-medium text-[var(--text-secondary)]">Cancel</button>
              <button type="submit" disabled={busy} className="rounded-lg bg-[var(--accent)] px-4 py-1.5 font-medium text-white disabled:opacity-50">{busy ? "Saving…" : "Save Alias"}</button>
            </div>
          </form>
        </div>
      )}

      {editing && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/35 p-4 backdrop-blur-[1px]" onClick={() => setEditing(null)}>
          <form onSubmit={handleUpdate} onClick={(e) => e.stopPropagation()} className="w-full max-w-md rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 shadow-2xl">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">Edit Alias <span className="font-mono">{editing.address}</span></h2>
              <button type="button" onClick={() => setEditing(null)} className="rounded p-1 text-[var(--text-muted)]"><X className="h-4 w-4" /></button>
            </div>
            <div className="space-y-3 text-xs">
              <input required placeholder="Destination(s), comma-separated" value={editGoto} onChange={(e) => setEditGoto(e.target.value)} className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 font-mono outline-none focus:border-[var(--accent)]" />
              <label className="flex items-center gap-2 text-[var(--text-secondary)]">
                <input type="checkbox" checked={editActive} onChange={(e) => setEditActive(e.target.checked)} className="accent-[var(--accent)]" />
                Active
              </label>
              <label className="block text-[var(--text-secondary)]">
                Expires at (blank = permanent)
                <input type="datetime-local" value={editExpires} onChange={(e) => setEditExpires(e.target.value)} className="mt-1 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 font-mono outline-none focus:border-[var(--accent)]" />
              </label>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setEditing(null)} className="rounded-lg border border-[var(--border-hairline)] px-3.5 py-1.5 font-medium text-[var(--text-secondary)]">Cancel</button>
              <button type="submit" disabled={busy} className="rounded-lg bg-[var(--accent)] px-4 py-1.5 font-medium text-white disabled:opacity-50">{busy ? "Saving…" : "Save Alias"}</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
