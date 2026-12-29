import { useCallback, useEffect, useState } from "react";
import { Plus, RefreshCw, ShieldCheck, Trash2,
  Info,
} from "lucide-react";
import { ensureCsrfToken, getStoredApiKey, mailoxApi } from "../../lib/api";
import { formatShortTime } from "../../lib/format";
import type { MailoxStore } from "../../lib/useMailoxData";
import { SectionSkeleton, useConfirm } from "../shared";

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
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);
  const [banIp, setBanIp] = useState("");
  const [banReason, setBanReason] = useState("");
  const [banService, setBanService] = useState("manual");
  const [banHours, setBanHours] = useState(24);

  const [policies, setPolicies] = useState<SpamPolicy[]>([]);
  const [policiesLoading, setPoliciesLoading] = useState(true);
  const [policiesError, setPoliciesError] = useState<string | null>(null);
  const [policyScope, setPolicyScope] = useState("");
  const [policyKind, setPolicyKind] = useState<"whitelist" | "blacklist">("whitelist");
  const [policyValue, setPolicyValue] = useState("");

  const loadPolicies = useCallback(async () => {
    setPoliciesLoading(true);
    try {
      const items = await policiesRequest<SpamPolicy[]>("/api/v1/policies", "GET");
      setPolicies(items);
      setPoliciesError(null);
    } catch (err) {
      setPoliciesError(errMsg(err));
    } finally {
      setPoliciesLoading(false);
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
    if (!(await confirm({ title: `Unban IP ${ip}?`, confirmLabel: "Unban" }))) return;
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
    if (!(await confirm({ title: `Delete spam policy for ${value}?`, confirmLabel: "Delete", danger: true }))) return;
    try {
      await policiesRequest<void>(`/api/v1/policies/${encodeURIComponent(id)}`, "DELETE");
      setPolicies((prev) => prev.filter((p) => p.id !== id));
      store.notify(`Deleted spam policy for ${value}`, "info");
    } catch (err) {
      store.notify(`Failed to delete spam policy: ${errMsg(err)}`, "error");
    }
  };

  const inputCls = "mx-input min-h-10 font-mono text-xs";

  return (
    <div className="w-full min-w-0 space-y-3 sm:space-y-4">
      {/* Spam policies (whitelist / blacklist) */}
      <section className="mx-card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] px-3.5 py-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-success-500" />
            <div>
              <h2 className="flex items-center text-sm font-semibold text-[var(--text-primary)]">
                Sender policies ({policies.length})
                <InfoTip label="About sender policies" text="Whitelist/blacklist a sender address or domain for a domain or mailbox scope. Score thresholds (greylist/header/quarantine/reject) are set on the server and aren’t editable here yet." />
              </h2>
            </div>
          </div>
          <button type="button" onClick={() => void loadPolicies()} disabled={policiesLoading} className="mx-btn mx-btn-outline">
            <RefreshCw className={`h-3.5 w-3.5 ${policiesLoading ? "animate-spin" : ""}`} /> Refresh
          </button>
        </div>
        <form onSubmit={handleCreatePolicy} className="flex flex-col gap-2 border-b border-[var(--border-hairline)] p-3.5 text-xs sm:flex-row sm:flex-wrap sm:items-center">
          <input required value={policyScope} onChange={(e) => setPolicyScope(e.target.value)} placeholder="Scope (domain or mailbox)" aria-label="Scope (domain or mailbox)" className={`${inputCls} w-full min-w-0 flex-1 sm:w-auto sm:min-w-[200px]`} />
          <select aria-label="Policy kind" value={policyKind} onChange={(e) => setPolicyKind(e.target.value as "whitelist" | "blacklist")} className={`${inputCls} sm:w-auto`}>
            <option value="whitelist">Whitelist</option>
            <option value="blacklist">Blacklist</option>
          </select>
          <input required value={policyValue} onChange={(e) => setPolicyValue(e.target.value)} placeholder="Sender address or domain" aria-label="Sender address or domain" className={`${inputCls} w-full min-w-0 flex-1 sm:w-auto sm:min-w-[220px]`} />
          <button type="submit" disabled={busy} className="mx-btn mx-btn-primary w-full sm:w-auto">
            <Plus className="h-3.5 w-3.5" /> Add policy
          </button>
        </form>
        {policiesError ? (
          <div role="alert" className="flex flex-wrap items-center gap-2 px-4 py-4 sm:px-5 text-xs text-rose-700 dark:text-rose-400">
            <span>Failed to load spam policies: {policiesError}</span>
            <button type="button" onClick={() => void loadPolicies()} className="inline-flex min-h-10 items-center font-semibold underline">Retry</button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="mx-table w-full text-xs">
            <thead>
              <tr className="bg-[var(--bg-canvas)]">
                <th>Scope</th>
                <th>Kind</th>
                <th>Sender</th>
                <th>Status</th>
                <th className="text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {policiesLoading && policies.length === 0 ? (
                <tr><td colSpan={5} className="px-4 py-4"><SectionSkeleton rows={3} label="Loading sender policies" /></td></tr>
              ) : policies.length === 0 ? (
                <tr><td colSpan={5} className="py-6 text-center text-xs text-[var(--text-muted)]">No sender policies yet.</td></tr>
              ) : (
                policies.map((p) => (
                  <tr key={p.id}>
                    <td className="font-mono break-all text-[var(--text-secondary)]">{p.scope}</td>
                    <td>
                      <span className={`mx-badge capitalize ${p.kind === "whitelist" ? "bg-success-500/10 text-emerald-700 dark:text-emerald-300" : "bg-error-500/10 text-rose-700 dark:text-rose-300"}`}>{p.kind}</span>
                    </td>
                    <td className="font-mono font-semibold break-all text-[var(--text-primary)]">{p.value}</td>
                    <td className="text-[var(--text-secondary)]">{p.active ? "Active" : "Inactive"}</td>
                    <td className="text-right">
                      <button type="button" onClick={() => void handleDeletePolicy(p.id, p.value)} className="mx-icon-btn text-[var(--text-muted)] hover:bg-error-500/10 hover:text-error-500" title="Delete policy" aria-label={`Delete ${p.kind} policy for ${p.value}`}>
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
      <section className="mx-card overflow-hidden">
        <div className="border-b border-[var(--border-hairline)] px-3.5 py-3">
          <h2 className="flex items-center text-sm font-semibold text-[var(--text-primary)]">
            IP bans ({store.bans.length})
            <InfoTip label="About IP bans" text="Active IP blocks reported by the server, including Fail2Ban bans. Add a manual ban with the form below." />
          </h2>
        </div>
        <form onSubmit={handleBan} className="flex flex-col gap-2 border-b border-[var(--border-hairline)] p-3.5 text-xs sm:flex-row sm:flex-wrap sm:items-center">
          <input required value={banIp} onChange={(e) => setBanIp(e.target.value)} placeholder="IPv4 / IPv6" aria-label="IPv4 / IPv6" className={`${inputCls} w-full sm:w-40`} />
          <input value={banService} onChange={(e) => setBanService(e.target.value)} placeholder="Service" aria-label="Service" className={`${inputCls} w-full sm:w-32`} />
          <input value={banReason} onChange={(e) => setBanReason(e.target.value)} placeholder="Reason" aria-label="Reason" className="mx-input min-h-10 text-xs sm:w-48" />
          <label className="flex items-center gap-1.5 text-[var(--text-secondary)]">
            <input type="number" min={1} max={8760} value={banHours} onChange={(e) => setBanHours(Math.max(0, Number(e.target.value) || 0))} className={`${inputCls} w-20`} />
            hours
          </label>
          <button type="submit" disabled={busy} className="mx-btn w-full bg-error-500 text-white hover:opacity-90 sm:w-auto">
            <Plus className="h-3.5 w-3.5" /> Ban IP
          </button>
        </form>
        <div className="overflow-x-auto">
            <table className="mx-table w-full text-xs">
          <thead>
            <tr className="bg-[var(--bg-canvas)]">
              <th>IP</th>
              <th>Service</th>
              <th>Reason</th>
              <th scope="col" className="hidden md:table-cell">Banned</th>
              <th>Expires</th>
              <th className="text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {store.loading && store.bans.length === 0 ? (
              <tr><td colSpan={6} className="px-4 py-4"><SectionSkeleton rows={3} label="Loading IP bans" /></td></tr>
            ) : store.bans.length === 0 ? (
              <tr><td colSpan={6} className="py-6 text-center text-xs text-[var(--text-muted)]">No active IP bans.</td></tr>
            ) : (
              store.bans.map((b) => (
                <tr key={`${b.ip}-${b.service}`}>
                  <td className="font-mono font-semibold break-all text-rose-700 dark:text-rose-400">{b.ip}</td>
                  <td className="font-mono text-[var(--text-secondary)]">{b.service}</td>
                  <td className="text-[var(--text-primary)]">{b.reason}</td>
                  <td className="hidden font-mono whitespace-nowrap text-[var(--text-muted)] md:table-cell" title={b.banned_at}>{formatShortTime(b.banned_at)}</td>
                  <td className="font-mono whitespace-nowrap text-[var(--text-muted)]" title={b.expires_at}>{formatShortTime(b.expires_at)}</td>
                  <td className="text-right">
                    <button type="button" onClick={() => void handleUnban(b.ip)} className="mx-icon-btn text-[var(--text-muted)] hover:bg-success-500/10 hover:text-success-600" title="Unban IP" aria-label={`Unban IP ${b.ip}`}>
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
