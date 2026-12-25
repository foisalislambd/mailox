import { useState } from "react";
import { Lock, Plus, RefreshCw, Trash2 } from "lucide-react";
import { mailoxApi } from "../../lib/api";
import type { MailoxStore } from "../../lib/useMailoxData";
import type { TlsPolicyMode } from "../../types/api";

const POLICY_MODES: TlsPolicyMode[] = [
  "none",
  "opportunistic",
  "encrypt",
  "dane",
  "dane_only",
  "fingerprint",
  "verify",
  "secure",
];

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export function TlsView({ store }: { store: MailoxStore }) {
  const [busy, setBusy] = useState(false);
  const [loadedDomains, setLoadedDomains] = useState<string[] | null>(null);
  const [destination, setDestination] = useState("");
  const [policy, setPolicy] = useState<TlsPolicyMode>("encrypt");
  const [params, setParams] = useState("");
  const [active, setActive] = useState(true);

  const handleReload = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await mailoxApi.reloadTls();
      setLoadedDomains(res.loaded_domains);
      store.notify(
        res.loaded_domains.length
          ? `TLS certificates reloaded for: ${res.loaded_domains.join(", ")}`
          : "TLS reload done; the server reported no loaded certificate domains",
        "success"
      );
    } catch (err) {
      store.notify(`Failed to reload TLS certificates: ${errMsg(err)}`, "error");
    } finally {
      setBusy(false);
    }
  };

  const handleCreatePolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!destination.trim() || busy) return;
    setBusy(true);
    try {
      const created = await mailoxApi.createTlsPolicy({
        destination: destination.trim(),
        policy,
        params: params.trim(),
        active,
      });
      store.setTlsPolicies((prev) => [...prev.filter((p) => p.id !== created.id), created]);
      setDestination("");
      setParams("");
      store.notify(`Created TLS policy for ${created.destination}`, "success");
    } catch (err) {
      store.notify(`Failed to create TLS policy: ${errMsg(err)}`, "error");
    } finally {
      setBusy(false);
    }
  };

  const handleDeletePolicy = async (id: string, dest: string) => {
    if (!window.confirm(`Delete TLS policy for ${dest}?`)) return;
    try {
      await mailoxApi.deleteTlsPolicy(id);
      store.setTlsPolicies((prev) => prev.filter((p) => p.id !== id));
      store.notify(`Deleted TLS policy for ${dest}`, "info");
    } catch (err) {
      store.notify(`Failed to delete TLS policy: ${errMsg(err)}`, "error");
    }
  };

  return (
    <div className="mx-auto max-w-[1320px] space-y-5">
      <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-emerald-500/12 text-emerald-700 dark:text-emerald-400">
              <Lock className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">TLS Certificates (SNI)</h2>
              <p className="text-xs text-[var(--text-secondary)]">
                Reload certificates from the server certificate store. A certificate list with
                issuers/expiry is not available yet (no API endpoint), so nothing is shown here
                until a reload reports which domains were loaded.
              </p>
            </div>
          </div>
          <button type="button" onClick={() => void handleReload()} disabled={busy} className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3.5 py-2 text-xs font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-50">
            <RefreshCw className={`h-3.5 w-3.5 ${busy ? "animate-spin" : ""}`} />
            Reload SNI Certificates
          </button>
        </div>
        {loadedDomains !== null && (
          <div className="mt-4 border-t border-[var(--border-hairline)] pt-4 text-xs">
            {loadedDomains.length === 0 ? (
              <span className="text-amber-700 dark:text-amber-400">
                Last reload: the server loaded no certificate domains. Check that certificates exist
                in the configured cert directory.
              </span>
            ) : (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[var(--text-secondary)]">Loaded at last reload:</span>
                {loadedDomains.map((d) => (
                  <span key={d} className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--text-primary)]">{d}</span>
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      <section className="overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
        <div className="border-b border-[var(--border-hairline)] px-5 py-3.5">
          <h3 className="text-sm font-semibold text-[var(--text-primary)]">Outbound TLS Policies</h3>
          <p className="text-xs text-[var(--text-secondary)]">
            Per-destination policy for outbound SMTP (encrypt, DANE, verify, …). Editing is not
            available yet — delete and recreate to change a policy.
          </p>
        </div>
        <form onSubmit={handleCreatePolicy} className="flex flex-wrap gap-2 border-b border-[var(--border-hairline)] p-4 text-xs">
          <input required value={destination} onChange={(e) => setDestination(e.target.value)} placeholder="Destination domain" className="min-w-[200px] flex-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5 font-mono outline-none focus:border-[var(--accent)]" />
          <select value={policy} onChange={(e) => setPolicy(e.target.value as TlsPolicyMode)} className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5 font-mono outline-none focus:border-[var(--accent)]">
            {POLICY_MODES.map((m) => <option key={m} value={m}>{m}</option>)}
          </select>
          <input value={params} onChange={(e) => setParams(e.target.value)} placeholder="Params (optional)" className="min-w-[180px] flex-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5 font-mono outline-none focus:border-[var(--accent)]" />
          <label className="flex items-center gap-1.5 text-[var(--text-secondary)]">
            <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} className="accent-[var(--accent)]" />
            Active
          </label>
          <button type="submit" disabled={busy} className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent)] px-3.5 py-1.5 font-medium text-white disabled:opacity-50">
            <Plus className="h-3.5 w-3.5" /> Add Policy
          </button>
        </form>
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[11px] font-semibold text-[var(--text-muted)]">
              <th className="px-5 py-2.5">Destination</th>
              <th className="px-3 py-2.5">Policy Mode</th>
              <th className="px-3 py-2.5">Parameters</th>
              <th className="px-3 py-2.5">Status</th>
              <th className="px-5 py-2.5 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-hairline)]">
            {store.tlsPolicies.length === 0 ? (
              <tr><td colSpan={5} className="py-12 text-center text-xs text-[var(--text-muted)]">No TLS policies yet.</td></tr>
            ) : (
              store.tlsPolicies.map((p) => (
                <tr key={p.id}>
                  <td className="px-5 py-3 font-mono font-semibold">{p.destination}</td>
                  <td className="px-3 py-3 font-mono text-[var(--accent-text)]">{p.policy}</td>
                  <td className="px-3 py-3 font-mono text-[var(--text-secondary)]">{p.params || "—"}</td>
                  <td className="px-3 py-3">
                    <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${p.active ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300" : "bg-[var(--bg-subtle)] text-[var(--text-muted)]"}`}>
                      {p.active ? "Active" : "Inactive"}
                    </span>
                  </td>
                  <td className="px-5 py-3 text-right">
                    <button type="button" onClick={() => void handleDeletePolicy(p.id, p.destination)} className="rounded p-1 text-[var(--text-muted)] hover:bg-rose-500/10 hover:text-rose-600" title="Delete TLS policy">
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </section>
    </div>
  );
}
