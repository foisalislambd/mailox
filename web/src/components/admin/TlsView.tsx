import { useState } from "react";
import { Lock, Plus, RefreshCw, Trash2,
  Info,
} from "lucide-react";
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

function InfoTip({ text, label = "More info" }: { text: string; label?: string }) {
  return (
    <span className="group relative inline-flex shrink-0 align-middle">
      <button
        type="button"
        aria-label={label}
        className="-my-2 inline-flex h-10 w-10 items-center justify-center rounded-full text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--accent-text)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
      >
        <Info className="h-4 w-4" />
      </button>
      <span
        role="tooltip"
        className="pointer-events-none absolute top-full left-0 z-30 mt-1 w-60 max-w-[75vw] rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-left text-[11px] leading-relaxed font-normal whitespace-normal text-[var(--text-secondary)] opacity-0 shadow-lg transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100"
      >
        {text}
      </span>
    </span>
  );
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
    <div className="mx-auto w-full min-w-0 max-w-[1320px] space-y-4">
      <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5">
        <div className="flex flex-col gap-4 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-emerald-500/12 text-emerald-700 dark:text-emerald-400">
              <Lock className="h-5 w-5" />
            </div>
            <div>
              <h2 className="flex items-center text-sm font-semibold text-[var(--text-primary)]">
                Certificates (SNI)
                <InfoTip label="About certificates" text="Reload certificates from the server store. A list with issuers/expiry isn’t available yet, so domains appear here only after a reload reports them." />
              </h2>
            </div>
          </div>
          <button type="button" onClick={() => void handleReload()} disabled={busy} className="inline-flex min-h-10 w-full items-center justify-center gap-1.5 rounded-lg bg-[var(--accent)] px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50 sm:w-auto">
            <RefreshCw className={`h-3.5 w-3.5 ${busy ? "animate-spin" : ""}`} />
            Reload Certificates
          </button>
        </div>
        {loadedDomains !== null && (
          <div className="mt-4 border-t border-[var(--border-hairline)] pt-4 text-xs">
            {loadedDomains.length === 0 ? (
              <span className="text-amber-700 dark:text-amber-400">
                Last reload loaded no domains. Check the cert directory.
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
        <div className="border-b border-[var(--border-hairline)] px-4 py-3.5 sm:px-5">
          <h3 className="flex items-center text-sm font-semibold text-[var(--text-primary)]">
            Outbound Policies
            <InfoTip label="About TLS policies" text="Per-destination policy for outbound SMTP (encrypt, DANE, verify, …). Editing isn’t available yet — delete and recreate to change one." />
          </h3>
        </div>
        <form onSubmit={handleCreatePolicy} className="flex flex-col gap-2 border-b border-[var(--border-hairline)] p-4 text-xs sm:flex-row sm:flex-wrap sm:items-center">
          <input required value={destination} onChange={(e) => setDestination(e.target.value)} placeholder="Destination domain" className="w-full min-w-0 flex-1 sm:w-auto sm:min-w-[200px] rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] min-h-10 px-3 py-2 font-mono outline-none transition focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/25" />
          <select aria-label="TLS policy mode" value={policy} onChange={(e) => setPolicy(e.target.value as TlsPolicyMode)} className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] min-h-10 px-3 py-2 font-mono outline-none transition focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/25">
            {POLICY_MODES.map((m) => <option key={m} value={m}>{m}</option>)}
          </select>
          <input value={params} onChange={(e) => setParams(e.target.value)} placeholder="Params (optional)" className="w-full min-w-0 flex-1 sm:w-auto sm:min-w-[180px] rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] min-h-10 px-3 py-2 font-mono outline-none transition focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/25" />
          <label className="flex min-h-10 items-center gap-1.5 text-[var(--text-secondary)]">
            <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} className="h-4 w-4 shrink-0 accent-[var(--accent)]" />
            Active
          </label>
          <button type="submit" disabled={busy} className="inline-flex min-h-10 w-full items-center justify-center gap-1 rounded-lg bg-[var(--accent)] px-3.5 py-2 font-medium text-white transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50 sm:w-auto">
            <Plus className="h-3.5 w-3.5" /> Add Policy
          </button>
        </form>
        <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-left text-xs">
          <thead>
            <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[11px] font-semibold text-[var(--text-muted)]">
              <th className="px-4 py-2.5 sm:px-5">Destination</th>
              <th className="px-3 py-2.5">Mode</th>
              <th className="px-3 py-2.5">Params</th>
              <th className="px-3 py-2.5">Status</th>
              <th className="px-4 py-2.5 sm:px-5 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-hairline)]">
            {store.tlsPolicies.length === 0 ? (
              <tr><td colSpan={5} className="py-12 text-center text-xs text-[var(--text-muted)]">No TLS policies yet.</td></tr>
            ) : (
              store.tlsPolicies.map((p) => (
                <tr key={p.id}>
                  <td className="px-4 py-3 sm:px-5 font-mono font-semibold">{p.destination}</td>
                  <td className="px-3 py-3 font-mono text-[var(--accent-text)]">{p.policy}</td>
                  <td className="px-3 py-3 font-mono text-[var(--text-secondary)]">{p.params || "—"}</td>
                  <td className="px-3 py-3">
                    <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${p.active ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300" : "bg-[var(--bg-subtle)] text-[var(--text-muted)]"}`}>
                      {p.active ? "Active" : "Inactive"}
                    </span>
                  </td>
                  <td className="px-4 py-3 sm:px-5 text-right">
                    <button type="button" onClick={() => void handleDeletePolicy(p.id, p.destination)} className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg p-2 transition-colors text-[var(--text-muted)] hover:bg-rose-500/10 hover:text-rose-600" title="Delete TLS policy">
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
            </div>
      </section>
    </div>
  );
}
