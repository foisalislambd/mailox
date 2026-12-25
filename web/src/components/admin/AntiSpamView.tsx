import { useCallback, useEffect, useState } from "react";
import { Plus, RefreshCw, ShieldCheck, Trash2 } from "lucide-react";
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

  const inputCls = "rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1.5 font-mono outline-none focus:border-[var(--accent)]";

  return (
    <div className="mx-auto max-w-[1320px] space-y-5">
      <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-5 py-3.5 text-xs text-[var(--text-secondary)]">
        <span className="font-semibold text-[var(--text-primary)]">Score thresholds:</span> greylist /
        header / quarantine / reject thresholds are configured on the server and are not editable
        from the panel yet (no settings API endpoint). What you can manage here is real: sender
        whitelist/blacklist policies and IP bans.
      </div>

      {/* Spam policies (whitelist / blacklist) */}
      <section className="overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] px-5 py-3.5">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-emerald-500" />
            <div>
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                Sender Policies ({policies.length})
              </h2>
              <p className="text-xs text-[var(--text-secondary)]">
                Whitelist/blacklist a sender address or domain for a domain or mailbox scope.
              </p>
            </div>
          </div>
          <button type="button" onClick={() => void loadPolicies()} className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]">
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </button>
        </div>
        <form onSubmit={handleCreatePolicy} className="flex flex-wrap items-center gap-2 border-b border-[var(--border-hairline)] p-4 text-xs">
          <input required value={policyScope} onChange={(e) => setPolicyScope(e.target.value)} placeholder="Scope (domain or mailbox)" className={`${inputCls} min-w-[200px] flex-1`} />
          <select value={policyKind} onChange={(e) => setPolicyKind(e.target.value as "whitelist" | "blacklist")} className={inputCls}>
            <option value="whitelist">whitelist</option>
            <option value="blacklist">blacklist</option>
          </select>
          <input required value={policyValue} onChange={(e) => setPolicyValue(e.target.value)} placeholder="Sender address or domain" className={`${inputCls} min-w-[220px] flex-1`} />
          <button type="submit" disabled={busy} className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent)] px-3 py-1.5 font-medium text-white disabled:opacity-50">
            <Plus className="h-3.5 w-3.5" /> Add Policy
          </button>
        </form>
        {policiesError ? (
          <div className="px-5 py-4 text-xs text-rose-700 dark:text-rose-400">
            Failed to load spam policies: {policiesError}
          </div>
        ) : (
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[11px] font-semibold text-[var(--text-muted)]">
                <th className="px-5 py-2.5">Scope</th>
                <th className="px-3 py-2.5">Kind</th>
                <th className="px-3 py-2.5">Sender</th>
                <th className="px-3 py-2.5">Status</th>
                <th className="px-5 py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)]">
              {policies.length === 0 ? (
                <tr><td colSpan={5} className="py-12 text-center text-xs text-[var(--text-muted)]">No sender policies yet.</td></tr>
              ) : (
                policies.map((p) => (
                  <tr key={p.id} className="hover:bg-[var(--bg-hover)]/45">
                    <td className="px-5 py-3 font-mono text-[var(--text-secondary)]">{p.scope}</td>
                    <td className="px-3 py-3">
                      <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${p.kind === "whitelist" ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300" : "bg-rose-500/12 text-rose-700 dark:text-rose-300"}`}>{p.kind}</span>
                    </td>
                    <td className="px-3 py-3 font-mono font-semibold text-[var(--text-primary)]">{p.value}</td>
                    <td className="px-3 py-3 text-[var(--text-secondary)]">{p.active ? "Active" : "Inactive"}</td>
                    <td className="px-5 py-3 text-right">
                      <button type="button" onClick={() => void handleDeletePolicy(p.id, p.value)} className="rounded p-1 text-[var(--text-muted)] hover:bg-rose-500/10 hover:text-rose-600" title="Delete policy">
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        )}
      </section>

      {/* IP bans */}
      <section className="overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
        <div className="border-b border-[var(--border-hairline)] px-5 py-3.5">
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">
            IP Blocklist & Fail2Ban Bans ({store.bans.length})
          </h2>
          <p className="text-xs text-[var(--text-secondary)]">Active IP blocks reported by the server.</p>
        </div>
        <form onSubmit={handleBan} className="flex flex-wrap items-center gap-2 border-b border-[var(--border-hairline)] p-4 text-xs">
          <input required value={banIp} onChange={(e) => setBanIp(e.target.value)} placeholder="IPv4 / IPv6" className={`${inputCls} w-40`} />
          <input value={banService} onChange={(e) => setBanService(e.target.value)} placeholder="Service" className={`${inputCls} w-32`} />
          <input value={banReason} onChange={(e) => setBanReason(e.target.value)} placeholder="Reason" className="w-48 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1.5 outline-none focus:border-[var(--accent)]" />
          <label className="flex items-center gap-1.5 text-[var(--text-secondary)]">
            <input type="number" min={1} max={8760} value={banHours} onChange={(e) => setBanHours(Number(e.target.value))} className={`${inputCls} w-20`} />
            hours
          </label>
          <button type="submit" disabled={busy} className="inline-flex items-center gap-1 rounded-lg bg-rose-600 px-3 py-1.5 font-medium text-white hover:bg-rose-700 disabled:opacity-50">
            <Plus className="h-3.5 w-3.5" /> Ban IP
          </button>
        </form>
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[11px] font-semibold text-[var(--text-muted)]">
              <th className="px-5 py-2.5">IP Address</th>
              <th className="px-3 py-2.5">Service</th>
              <th className="px-3 py-2.5">Reason</th>
              <th className="px-3 py-2.5">Banned</th>
              <th className="px-3 py-2.5">Expires</th>
              <th className="px-5 py-2.5 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-hairline)]">
            {store.bans.length === 0 ? (
              <tr><td colSpan={6} className="py-12 text-center text-xs text-[var(--text-muted)]">No active IP bans.</td></tr>
            ) : (
              store.bans.map((b) => (
                <tr key={`${b.ip}-${b.service}`} className="hover:bg-[var(--bg-hover)]/45">
                  <td className="px-5 py-3 font-mono font-semibold text-rose-700 dark:text-rose-400">{b.ip}</td>
                  <td className="px-3 py-3 font-mono text-[var(--text-secondary)]">{b.service}</td>
                  <td className="px-3 py-3 text-[var(--text-primary)]">{b.reason}</td>
                  <td className="px-3 py-3 font-mono text-[var(--text-muted)]">{formatShortTime(b.banned_at)}</td>
                  <td className="px-3 py-3 font-mono text-[var(--text-muted)]">{formatShortTime(b.expires_at)}</td>
                  <td className="px-5 py-3 text-right">
                    <button type="button" onClick={() => void handleUnban(b.ip)} className="rounded p-1 text-[var(--text-muted)] hover:bg-emerald-500/10 hover:text-emerald-600" title="Unban IP">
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
