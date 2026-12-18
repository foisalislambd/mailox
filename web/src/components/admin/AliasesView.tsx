import { useState } from "react";
import { Plus, Trash2, X } from "lucide-react";
import { mailoxApi } from "../../lib/api";
import type { MailoxStore } from "../../lib/useMailoxData";

export function AliasesView({ store }: { store: MailoxStore }) {
  const [open, setOpen] = useState(false);
  const [address, setAddress] = useState("");
  const [gotoRaw, setGotoRaw] = useState("");
  const [domain, setDomain] = useState(store.domains[0]?.domain ?? "foisal.org");

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const gotos = gotoRaw.split(",").map((s) => s.trim()).filter(Boolean);
    if (!address.trim() || gotos.length === 0) return;
    const addr = address.trim().toLowerCase();
    try {
      await mailoxApi.createAlias({ address: addr, goto: gotos, domain, active: true });
    } catch {
      // preview fallback
    }
    store.setAliases((prev) => [
      {
        id: `al-${Date.now()}`,
        address: addr,
        goto: gotos,
        domain,
        active: true,
        is_catch_all: addr.startsWith("@"),
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
      ...prev,
    ]);
    setAddress("");
    setGotoRaw("");
    setOpen(false);
    store.notify(`Created alias ${addr}`, "success");
  };

  const handleDelete = async (id: string) => {
    try {
      await mailoxApi.deleteAlias(id);
    } catch {
      // preview fallback
    }
    store.setAliases((prev) => prev.filter((a) => a.id !== id));
    store.notify("Alias deleted", "info");
  };

  return (
    <div className="mx-auto max-w-[1320px] space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 py-2 text-xs text-[var(--text-secondary)]">
          <span className="font-mono font-semibold text-[var(--text-primary)]">+subaddressing</span>{" "}
          (e.g. <span className="font-mono">foisal+billing@foisal.org</span>) is enabled globally in dovecrate LMTP.
        </div>

        <button
          type="button"
          onClick={() => setOpen(true)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[var(--accent-hover)]"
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
              <th className="px-5 py-2.5 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-hairline)]">
            {store.aliases.map((al) => (
              <tr key={al.id} className="hover:bg-[var(--bg-hover)]/45">
                <td className="px-5 py-3 font-mono font-semibold text-[var(--text-primary)]">
                  {al.address}
                </td>
                <td className="px-3 py-3 font-mono text-[var(--text-secondary)]">
                  {al.goto.join(", ")}
                </td>
                <td className="px-3 py-3">
                  <span
                    className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                      al.is_catch_all
                        ? "bg-amber-500/12 text-amber-700 dark:text-amber-300"
                        : al.goto.length > 1
                        ? "bg-indigo-500/12 text-indigo-700 dark:text-indigo-300"
                        : "bg-[var(--bg-subtle)] text-[var(--text-secondary)]"
                    }`}
                  >
                    {al.is_catch_all ? "Catch-All" : al.goto.length > 1 ? "Group Alias" : "Forward"}
                  </span>
                </td>
                <td className="px-3 py-3 font-mono text-[var(--text-muted)]">{al.domain}</td>
                <td className="px-5 py-3 text-right">
                  <button
                    type="button"
                    onClick={() => handleDelete(al.id)}
                    className="rounded p-1 text-[var(--text-muted)] hover:bg-rose-500/10 hover:text-rose-600"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </td>
              </tr>
            ))}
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
              <input required placeholder="sales@foisal.org or @domain.com for catch-all" value={address} onChange={(e) => setAddress(e.target.value)} className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 font-mono outline-none focus:border-[var(--accent)]" />
              <input required placeholder="Destination(s), comma-separated" value={gotoRaw} onChange={(e) => setGotoRaw(e.target.value)} className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 font-mono outline-none focus:border-[var(--accent)]" />
              <select value={domain} onChange={(e) => setDomain(e.target.value)} className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 font-mono outline-none focus:border-[var(--accent)]">
                {store.domains.map((d) => <option key={d.domain} value={d.domain}>{d.domain}</option>)}
              </select>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setOpen(false)} className="rounded-lg border border-[var(--border-hairline)] px-3.5 py-1.5 font-medium text-[var(--text-secondary)]">Cancel</button>
              <button type="submit" className="rounded-lg bg-[var(--accent)] px-4 py-1.5 font-medium text-white">Save Alias</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
