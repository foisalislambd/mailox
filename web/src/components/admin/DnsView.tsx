import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Copy, Globe, RefreshCw } from "lucide-react";
import { mailoxApi } from "../../lib/api";
import type { MailoxStore } from "../../lib/useMailoxData";
import type { DnsRecordsResponse } from "../../types/api";

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function domainFromUrl(): string {
  const parts = window.location.pathname.split("/").filter(Boolean);
  // /admin/dns/<domain>
  if (parts[0] === "admin" && parts[1] === "dns" && parts[2]) {
    try {
      return decodeURIComponent(parts[2]).toLowerCase();
    } catch {
      return parts[2].toLowerCase();
    }
  }
  return "";
}

const STATUS_STYLES: Record<string, string> = {
  ok: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300",
  missing: "bg-rose-500/12 text-rose-700 dark:text-rose-300",
  mismatch: "bg-amber-500/12 text-amber-700 dark:text-amber-300",
  unknown: "bg-[var(--bg-subtle)] text-[var(--text-muted)]",
};

export default function DnsView({ store }: { store: MailoxStore }) {
  const [domain, setDomain] = useState<string>(() => domainFromUrl());
  const [data, setData] = useState<DnsRecordsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const requestSeq = useRef(0);

  // Default to the first real domain once the list loads (unless URL named one).
  useEffect(() => {
    if (!domain && store.domains[0]) setDomain(store.domains[0].domain);
  }, [domain, store.domains]);

  const fetchDns = useCallback(async (target: string) => {
    if (!target) return;
    const seq = ++requestSeq.current;
    setLoading(true);
    setError(null);
    try {
      const res = await mailoxApi.getDomainDns(target);
      if (requestSeq.current !== seq) return;
      setData(res);
    } catch (err) {
      if (requestSeq.current !== seq) return;
      setData(null);
      setError(errMsg(err));
    } finally {
      if (requestSeq.current === seq) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (domain) void fetchDns(domain);
  }, [domain, fetchDns]);

  const copyValue = async (id: string, val: string) => {
    try {
      await navigator.clipboard.writeText(val);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1500);
    } catch {
      store.notify("Copy failed — select the value and copy it manually", "error");
    }
  };

  const okCount = data?.records.filter((r) => r.status === "ok").length ?? 0;

  return (
    <div className="mx-auto max-w-[1320px] space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Globe className="h-4 w-4 text-[var(--accent)]" />
          <select
            value={domain}
            onChange={(e) => setDomain(e.target.value)}
            disabled={store.domains.length === 0}
            className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--accent)] disabled:opacity-50"
          >
            {domain && !store.domains.some((d) => d.domain === domain) && (
              <option value={domain}>{domain}</option>
            )}
            {store.domains.map((d) => (
              <option key={d.domain} value={d.domain}>{d.domain}</option>
            ))}
          </select>
          {data && (
            <span className="text-xs text-[var(--text-secondary)]">
              Mail host <span className="font-mono font-semibold text-[var(--text-primary)]">{data.hostname}</span>
              {data.public_ip && (
                <> · Public IP <span className="font-mono font-semibold text-[var(--text-primary)]">{data.public_ip}</span></>
              )}
              {" "}· {okCount}/{data.records.length} records OK
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={() => void fetchDns(domain)}
          disabled={loading || !domain}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          {loading ? "Checking…" : "Re-check DNS"}
        </button>
      </div>

      <p className="text-xs text-[var(--text-secondary)]">
        Publish these records at your domain&apos;s DNS provider, then re-check. Status is verified
        against live public DNS by the server — “missing” means not found, “mismatch” means a
        different value was found, “unknown” means the check could not be completed.
      </p>

      {store.domains.length === 0 && !domain ? (
        <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] py-16 text-center text-xs text-[var(--text-muted)]">
          No domains yet. Create a domain first, then its DNS records will appear here.
        </div>
      ) : error ? (
        <div className="rounded-xl border border-rose-500/25 bg-rose-500/10 px-5 py-4 text-xs text-rose-800 dark:text-rose-200">
          Failed to load DNS records{domain ? ` for ${domain}` : ""}: {error}
          <button type="button" onClick={() => void fetchDns(domain)} className="ml-3 font-semibold underline">
            Retry
          </button>
        </div>
      ) : loading && !data ? (
        <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] py-16 text-center text-xs text-[var(--text-muted)]">
          Checking DNS records for {domain}…
        </div>
      ) : data && data.records.length === 0 ? (
        <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] py-16 text-center text-xs text-[var(--text-muted)]">
          The server returned no DNS records for {data.domain}.
        </div>
      ) : data ? (
        <>
          <div className="overflow-x-auto rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
            <table className="w-full min-w-[900px] text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[11px] font-semibold text-[var(--text-muted)]">
                  <th className="px-5 py-2.5">Type</th>
                  <th className="px-3 py-2.5">Name</th>
                  <th className="px-3 py-2.5">Value</th>
                  <th className="px-3 py-2.5">Priority</th>
                  <th className="px-3 py-2.5">Required</th>
                  <th className="px-3 py-2.5">Purpose</th>
                  <th className="px-3 py-2.5">Status</th>
                  <th className="px-5 py-2.5">Found in DNS</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {data.records.map((rec, i) => {
                  const id = `${rec.record_type}-${rec.name}-${i}`;
                  return (
                    <tr key={id} className="align-top hover:bg-[var(--bg-hover)]/45">
                      <td className="px-5 py-3">
                        <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-[11px] font-bold text-[var(--text-primary)]">{rec.record_type}</span>
                      </td>
                      <td className="px-3 py-3">
                        <div className="flex items-start gap-1.5">
                          <span className="font-mono break-all text-[var(--text-primary)]">{rec.name}</span>
                          <button type="button" onClick={() => void copyValue(`${id}-name`, rec.name)} className="shrink-0 rounded p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)]" title="Copy name">
                            {copiedId === `${id}-name` ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                          </button>
                        </div>
                      </td>
                      <td className="max-w-[380px] px-3 py-3">
                        <div className="flex items-start gap-1.5">
                          <code className="min-w-0 flex-1 font-mono text-[11.5px] break-all text-[var(--text-primary)]">{rec.value}</code>
                          <button type="button" onClick={() => void copyValue(`${id}-value`, rec.value)} className="shrink-0 rounded p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)]" title="Copy value">
                            {copiedId === `${id}-value` ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                          </button>
                        </div>
                      </td>
                      <td className="px-3 py-3 font-mono text-[var(--text-secondary)]">{rec.priority ?? "—"}</td>
                      <td className="px-3 py-3">
                        <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${rec.required ? "bg-indigo-500/12 text-indigo-700 dark:text-indigo-300" : "bg-[var(--bg-subtle)] text-[var(--text-muted)]"}`}>
                          {rec.required ? "Required" : "Optional"}
                        </span>
                      </td>
                      <td className="max-w-[220px] px-3 py-3 text-[var(--text-secondary)]">{rec.purpose}</td>
                      <td className="px-3 py-3">
                        <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold capitalize ${STATUS_STYLES[rec.status] ?? STATUS_STYLES.unknown}`}>
                          {rec.status}
                        </span>
                      </td>
                      <td className="max-w-[260px] px-5 py-3 font-mono text-[11px] break-all text-[var(--text-secondary)]">
                        {rec.found.length ? rec.found.join(" · ") : "—"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {data.ptr_note && (
            <div className="rounded-xl border border-amber-500/25 bg-amber-500/10 px-5 py-3.5 text-xs text-amber-800 dark:text-amber-200">
              <span className="font-semibold">PTR / reverse DNS:</span> {data.ptr_note}
            </div>
          )}
        </>
      ) : null}
    </div>
  );
}
