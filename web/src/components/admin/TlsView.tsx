import { useState } from "react";
import { Lock, Plus, RefreshCw, Trash2,
  Info,
} from "lucide-react";
import { mailoxApi } from "../../lib/api";
import type { MailoxStore } from "../../lib/useMailoxData";
import type { TlsPolicyMode } from "../../types/api";
import { SectionSkeleton, useConfirm } from "../shared";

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

function InfoTip({ text, label = "More info", end = false }: { text: string; label?: string; end?: boolean }) {
  return (
    <span className="mx-tip shrink-0 align-middle">
      <button
        type="button"
        aria-label={label}
        className="-my-2 -mx-1 inline-flex h-10 w-10 items-center justify-center rounded-full text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--accent-text)]"
      >
        <Info className="h-3.5 w-3.5" />
      </button>
      <span role="tooltip" className={`mx-tip-bubble${end ? " mx-tip-bubble-end" : ""}`}>
        {text}
      </span>
    </span>
  );
}

export function TlsView({ store }: { store: MailoxStore }) {
  const confirm = useConfirm();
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
    if (policy === "fingerprint" && !params.trim()) {
      store.notify("Fingerprint policy needs the certificate fingerprint in Params", "error");
      return;
    }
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
    if (!(await confirm({ title: `Delete TLS policy for ${dest}?`, confirmLabel: "Delete", danger: true }))) return;
    try {
      await mailoxApi.deleteTlsPolicy(id);
      store.setTlsPolicies((prev) => prev.filter((p) => p.id !== id));
      store.notify(`Deleted TLS policy for ${dest}`, "info");
    } catch (err) {
      store.notify(`Failed to delete TLS policy: ${errMsg(err)}`, "error");
    }
  };

  return (
    <div className="w-full min-w-0 space-y-3 sm:space-y-4">
      <section className="mx-card p-3.5 sm:p-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent-text)]">
              <Lock className="h-5 w-5" />
            </div>
            <div>
              <h2 className="flex items-center text-sm font-semibold text-[var(--text-primary)]">
                Certificates (SNI)
                <InfoTip label="About certificates" text="Reload certificates from the server store. A list with issuers/expiry isn’t available yet, so domains appear here only after a reload reports them." />
              </h2>
            </div>
          </div>
          <button type="button" onClick={() => void handleReload()} disabled={busy} className="mx-btn mx-btn-primary w-full sm:w-auto">
            <RefreshCw className={`h-3.5 w-3.5 ${busy ? "animate-spin" : ""}`} />
            Reload certificates
          </button>
        </div>
        {loadedDomains !== null && (
          <div className="mt-3 border-t border-[var(--border-hairline)] pt-3 text-xs">
            {loadedDomains.length === 0 ? (
              <span className="text-amber-700 dark:text-amber-400">
                Last reload loaded no domains. Check the cert directory.
              </span>
            ) : (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[var(--text-secondary)]">Loaded:</span>
                {loadedDomains.map((d) => (
                  <span key={d} className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--text-primary)]">{d}</span>
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      <section className="mx-card overflow-hidden">
        <div className="border-b border-[var(--border-hairline)] px-3.5 py-3">
          <h3 className="flex items-center text-sm font-semibold text-[var(--text-primary)]">
            Outbound policies ({store.tlsPolicies.length})
            <InfoTip label="About TLS policies" text="Per-destination policy for outbound SMTP (encrypt, DANE, verify, …). Editing isn’t available yet — delete and recreate to change one." />
          </h3>
        </div>
        <form onSubmit={handleCreatePolicy} className="flex flex-col gap-2 border-b border-[var(--border-hairline)] p-3.5 text-xs sm:flex-row sm:flex-wrap sm:items-center">
          <input required value={destination} onChange={(e) => setDestination(e.target.value)} placeholder="Destination domain" aria-label="Destination domain" className="mx-input min-h-10 min-w-0 flex-1 font-mono text-xs sm:w-auto sm:min-w-[200px]" />
          <select aria-label="TLS policy mode" value={policy} onChange={(e) => setPolicy(e.target.value as TlsPolicyMode)} className="mx-input min-h-10 font-mono text-xs sm:w-auto">
            {POLICY_MODES.map((m) => <option key={m} value={m}>{m}</option>)}
          </select>
          <input value={params} onChange={(e) => setParams(e.target.value)} required={policy === "fingerprint"} placeholder={policy === "fingerprint" ? "Fingerprint (required)" : "Params (optional)"} aria-label="TLS policy params" className="mx-input min-h-10 min-w-0 flex-1 font-mono text-xs sm:w-auto sm:min-w-[180px]" />
          <label className="flex min-h-10 items-center gap-1.5 text-[var(--text-secondary)]">
            <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} className="h-4 w-4 shrink-0 accent-[var(--accent)]" />
            Active
          </label>
          <button type="submit" disabled={busy} className="mx-btn mx-btn-primary w-full sm:w-auto">
            <Plus className="h-3.5 w-3.5" /> Add policy
          </button>
        </form>
        <div className="overflow-x-auto">
            <table className="mx-table w-full text-xs">
          <thead>
            <tr className="bg-[var(--bg-canvas)]">
              <th>Destination</th>
              <th>Mode</th>
              <th scope="col" className="hidden md:table-cell">Params</th>
              <th>Status</th>
              <th className="text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {store.loading && store.tlsPolicies.length === 0 ? (
              <tr><td colSpan={5} className="px-4 py-4"><SectionSkeleton rows={3} label="Loading TLS policies" /></td></tr>
            ) : store.tlsPolicies.length === 0 ? (
              <tr><td colSpan={5} className="py-6 text-center text-xs text-[var(--text-muted)]">No TLS policies yet.</td></tr>
            ) : (
              store.tlsPolicies.map((p) => (
                <tr key={p.id}>
                  <td className="font-mono font-semibold break-all">{p.destination}</td>
                  <td className="font-mono text-[var(--accent-text)]">{p.policy}</td>
                  <td className="hidden font-mono break-all text-[var(--text-secondary)] md:table-cell">{p.params || "—"}</td>
                  <td>
                    <span className={`mx-badge ${p.active ? "bg-success-500/10 text-emerald-700 dark:text-emerald-300" : "bg-[var(--bg-subtle)] text-[var(--text-muted)]"}`}>
                      {p.active ? "Active" : "Inactive"}
                    </span>
                  </td>
                  <td className="text-right">
                    <button type="button" onClick={() => void handleDeletePolicy(p.id, p.destination)} className="mx-icon-btn text-[var(--text-muted)] hover:bg-error-500/10 hover:text-error-500" title="Delete TLS policy" aria-label={`Delete TLS policy for ${p.destination}`}>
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
