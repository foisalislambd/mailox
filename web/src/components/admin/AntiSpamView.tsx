import { useCallback, useEffect, useState } from "react";
import { Plus, RefreshCw, ShieldCheck, Trash2,
  Info,
} from "lucide-react";
import { ensureCsrfToken, getStoredApiKey, mailoxApi } from "../../lib/api";
import { formatShortTime } from "../../lib/format";
import type { MailoxStore } from "../../lib/useMailoxData";

interface SpamPolicy {
  id: string;
  scope: string;
  kind: "whitelist" | "blacklist";
  value: string;
  active: boolean;
  created_at: string;
}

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


// Spam policies exist in the backend (/api/v1/policies) but have no mailoxApi
// method yet; call the endpoint directly with the same auth/CSRF headers.
async function policiesRequest<T>(path: string, method: "GET" | "POST" | "DELETE", body?: unknown): Promise<T> {
  const headers: Record<string, string> = { Accept: "application/json" };
  const key = getStoredApiKey();
  if (key) headers["X-API-Key"] = key;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (method !== "GET") {
    const csrf = await ensureCsrfToken();
    if (csrf) headers["X-CSRF-Token"] = csrf;
  }
  const res = await fetch(path, {
    method,
    headers,
    credentials: "same-origin",
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const errJson = (await res.json()) as { error?: string; message?: string };
      msg = errJson.error ?? errJson.message ?? msg;
    } catch {
      // non-JSON error body
    }
    throw new Error(msg);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export function AntiSpamView({ store }: { store: MailoxStore }) {
  const [busy, setBusy] = useState(false);
  const [banIp, setBanIp] = useState("");
  const [banReason, setBanReason] = useState("");
  const [banService, setBanService] = useState("manual");
  const [banHours, setBanHours] = useState(24);

  const [policies, setPolicies] = useState<SpamPolicy[]>([]);
  const [policiesError, setPoliciesError] = useState<string | null>(null);
  const [policyScope, setPolicyScope] = useState("");
  const [policyKind, setPolicyKind] = useState<"whitelist" | "blacklist">("whitelist");
  const [policyValue, setPolicyValue] = useState("");

  const loadPolicies = useCallback(async () => {
    try {
      const items = await policiesRequest<SpamPolicy[]>("/api/v1/policies", "GET");
      setPolicies(items);
      setPoliciesError(null);
    } catch (err) {
      setPoliciesError(errMsg(err));
    }
  }, []);

  useEffect(() => {
    void loadPolicies();
  }, [loadPolicies]);

  useEffect(() => {
    if (!policyScope && store.domains[0]) setPolicyScope(store.domains[0].domain);
  }, [policyScope, store.domains]);

  const handleBan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!banIp.trim() || busy) return;
    setBusy(true);
    try {
      const created = await mailoxApi.createBan({
        ip: banIp.trim(),
        service: banService.trim() || "manual",
        reason: banReason.trim() || "Manual admin block",
        duration_secs: Math.max(1, Math.round(banHours)) * 3600,
      });
      store.setBans((prev) => [created, ...prev.filter((b) => b.ip !== created.ip)]);
      setBanIp("");
      setBanReason("");
      store.notify(`Banned IP ${created.ip}`, "success");
    } catch (err) {
      store.notify(`Failed to ban IP: ${errMsg(err)}`, "error");
    } finally {
      setBusy(false);
    }
  };

  const handleUnban = async (ip: string) => {
    if (!window.confirm(`Unban IP ${ip}?`)) return;
    try {
      await mailoxApi.deleteBan(ip);
      store.setBans((prev) => prev.filter((b) => b.ip !== ip));
      store.notify(`Unbanned IP ${ip}`, "info");
    } catch (err) {
      store.notify(`Failed to unban IP: ${errMsg(err)}`, "error");
    }
  };

  const handleCreatePolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!policyScope.trim() || !policyValue.trim() || busy) return;
    setBusy(true);
    try {
      const created = await policiesRequest<SpamPolicy>("/api/v1/policies", "POST", {
        scope: policyScope.trim().toLowerCase(),
        kind: policyKind,
        value: policyValue.trim().toLowerCase(),
        active: true,
      });
      setPolicies((prev) => [created, ...prev.filter((p) => p.id !== created.id)]);
      setPolicyValue("");
      store.notify(`Added ${created.kind} policy for ${created.value}`, "success");
    } catch (err) {
      store.notify(`Failed to add spam policy: ${errMsg(err)}`, "error");
    } finally {
      setBusy(false);
    }
  };

  const handleDeletePolicy = async (id: string, value: string) => {
    if (!window.confirm(`Delete spam policy for ${value}?`)) return;
    try {
      await policiesRequest<void>(`/api/v1/policies/${encodeURIComponent(id)}`, "DELETE");
      setPolicies((prev) => prev.filter((p) => p.id !== id));
      store.notify(`Deleted spam policy for ${value}`, "info");
    } catch (err) {
      store.notify(`Failed to delete spam policy: ${errMsg(err)}`, "error");
    }
  };

  const inputCls = "min-h-10 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] min-h-10 px-2.5 py-2 font-mono outline-none transition focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/25";

  return (
    <div className="mx-auto w-full min-w-0 max-w-[1320px] space-y-4">
      {/* Spam policies (whitelist / blacklist) */}
      <section className="overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] px-4 py-3.5 sm:px-5">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-emerald-500" />
            <div>
              <h2 className="flex items-center text-sm font-semibold text-[var(--text-primary)]">
                Sender Policies ({policies.length})
                <InfoTip label="About sender policies" text="Whitelist/blacklist a sender address or domain for a domain or mailbox scope. Score thresholds (greylist/header/quarantine/reject) are set on the server and aren’t editable here yet." />
              </h2>
            </div>
          </div>
          <button type="button" onClick={() => void loadPolicies()} className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-[var(--border-strong)] px-3 py-2 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)]">
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </button>
        </div>
        <form onSubmit={handleCreatePolicy} className="flex flex-col gap-2 border-b border-[var(--border-hairline)] p-4 text-xs sm:flex-row sm:flex-wrap sm:items-center">
          <input required value={policyScope} onChange={(e) => setPolicyScope(e.target.value)} placeholder="Scope (domain or mailbox)" className={`${inputCls} w-full min-w-0 flex-1 sm:w-auto sm:min-w-[200px]`} />
          <select aria-label="Policy kind" value={policyKind} onChange={(e) => setPolicyKind(e.target.value as "whitelist" | "blacklist")} className={inputCls}>
            <option value="whitelist">whitelist</option>
            <option value="blacklist">blacklist</option>
          </select>
          <input required value={policyValue} onChange={(e) => setPolicyValue(e.target.value)} placeholder="Sender address or domain" className={`${inputCls} w-full min-w-0 flex-1 sm:w-auto sm:min-w-[220px]`} />
          <button type="submit" disabled={busy} className="inline-flex min-h-10 w-full items-center justify-center gap-1 rounded-lg bg-[var(--accent)] px-3 py-2 font-medium text-white transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50 sm:w-auto">
            <Plus className="h-3.5 w-3.5" /> Add Policy
          </button>
        </form>
        {policiesError ? (
          <div className="px-4 py-4 sm:px-5 text-xs text-rose-700 dark:text-rose-400">
            Failed to load spam policies: {policiesError}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[11px] font-semibold text-[var(--text-muted)]">
                <th className="px-4 py-2.5 sm:px-5">Scope</th>
                <th className="px-3 py-2.5">Kind</th>
                <th className="px-3 py-2.5">Sender</th>
                <th className="px-3 py-2.5">Status</th>
                <th className="px-4 py-2.5 sm:px-5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)]">
              {policies.length === 0 ? (
                <tr><td colSpan={5} className="py-12 text-center text-xs text-[var(--text-muted)]">No sender policies yet.</td></tr>
              ) : (
                policies.map((p) => (
                  <tr key={p.id} className="hover:bg-[var(--bg-hover)]/45 transition-colors">
                    <td className="px-4 py-3 sm:px-5 font-mono text-[var(--text-secondary)]">{p.scope}</td>
                    <td className="px-3 py-3">
                      <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${p.kind === "whitelist" ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300" : "bg-rose-500/12 text-rose-700 dark:text-rose-300"}`}>{p.kind}</span>
                    </td>
                    <td className="px-3 py-3 font-mono font-semibold text-[var(--text-primary)]">{p.value}</td>
                    <td className="px-3 py-3 text-[var(--text-secondary)]">{p.active ? "Active" : "Inactive"}</td>
                    <td className="px-4 py-3 sm:px-5 text-right">
                      <button type="button" onClick={() => void handleDeletePolicy(p.id, p.value)} className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg p-2 transition-colors text-[var(--text-muted)] hover:bg-rose-500/10 hover:text-rose-600" title="Delete policy">
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
            </div>
        )}
      </section>

      {/* IP bans */}
      <section className="overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
        <div className="border-b border-[var(--border-hairline)] px-4 py-3.5 sm:px-5">
          <h2 className="flex items-center text-sm font-semibold text-[var(--text-primary)]">
            IP Bans ({store.bans.length})
            <InfoTip label="About IP bans" text="Active IP blocks reported by the server, including Fail2Ban bans. Add a manual ban with the form below." />
          </h2>
        </div>
        <form onSubmit={handleBan} className="flex flex-col gap-2 border-b border-[var(--border-hairline)] p-4 text-xs sm:flex-row sm:flex-wrap sm:items-center">
          <input required value={banIp} onChange={(e) => setBanIp(e.target.value)} placeholder="IPv4 / IPv6" className={`${inputCls} w-full sm:w-40`} />
          <input value={banService} onChange={(e) => setBanService(e.target.value)} placeholder="Service" className={`${inputCls} w-full sm:w-32`} />
          <input value={banReason} onChange={(e) => setBanReason(e.target.value)} placeholder="Reason" className="min-h-10 w-full rounded-lg sm:w-48 border border-[var(--border-strong)] bg-[var(--bg-canvas)] min-h-10 px-2.5 py-2 outline-none transition focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/25" />
          <label className="flex items-center gap-1.5 text-[var(--text-secondary)]">
            <input type="number" min={1} max={8760} value={banHours} onChange={(e) => setBanHours(Number(e.target.value))} className={`${inputCls} w-20`} />
            hours
          </label>
          <button type="submit" disabled={busy} className="inline-flex min-h-10 w-full items-center justify-center gap-1 rounded-lg bg-rose-600 px-3 py-2 font-medium text-white transition-colors hover:bg-rose-700 disabled:opacity-50 sm:w-auto">
            <Plus className="h-3.5 w-3.5" /> Ban IP
          </button>
        </form>
        <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-left text-xs">
          <thead>
            <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[11px] font-semibold text-[var(--text-muted)]">
              <th className="px-4 py-2.5 sm:px-5">IP</th>
              <th className="px-3 py-2.5">Service</th>
              <th className="px-3 py-2.5">Reason</th>
              <th className="px-3 py-2.5">Banned</th>
              <th className="px-3 py-2.5">Expires</th>
              <th className="px-4 py-2.5 sm:px-5 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-hairline)]">
            {store.bans.length === 0 ? (
              <tr><td colSpan={6} className="py-12 text-center text-xs text-[var(--text-muted)]">No active IP bans.</td></tr>
            ) : (
              store.bans.map((b) => (
                <tr key={`${b.ip}-${b.service}`} className="hover:bg-[var(--bg-hover)]/45 transition-colors">
                  <td className="px-4 py-3 sm:px-5 font-mono font-semibold text-rose-700 dark:text-rose-400">{b.ip}</td>
                  <td className="px-3 py-3 font-mono text-[var(--text-secondary)]">{b.service}</td>
                  <td className="px-3 py-3 text-[var(--text-primary)]">{b.reason}</td>
                  <td className="px-3 py-3 font-mono text-[var(--text-muted)]">{formatShortTime(b.banned_at)}</td>
                  <td className="px-3 py-3 font-mono text-[var(--text-muted)]">{formatShortTime(b.expires_at)}</td>
                  <td className="px-4 py-3 sm:px-5 text-right">
                    <button type="button" onClick={() => void handleUnban(b.ip)} className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg p-2 transition-colors text-[var(--text-muted)] hover:bg-emerald-500/10 hover:text-emerald-600" title="Unban IP">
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
