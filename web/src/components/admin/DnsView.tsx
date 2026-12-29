import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Copy, Globe, Info, RefreshCw, Search, X } from "lucide-react";
import { mailoxApi } from "../../lib/api";
import type { MailoxStore } from "../../lib/useMailoxData";
import type { DnsRecordsResponse } from "../../types/api";
import { CopyButton, EmptyState } from "./AdminEasy";
import { SectionSkeleton } from "../shared";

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

/** Plain-language status labels (raw API status stays in title/aria). */
const STATUS_LABELS: Record<string, string> = {
  ok: "Found",
  missing: "Missing",
  mismatch: "Different value",
  unknown: "Could not check",
};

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
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [sortBy, setSortBy] = useState<"problems" | "type" | "name">("problems");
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
  const q = search.trim().toLowerCase();
  const statusRank = (st: string) => (st === "missing" ? 0 : st === "mismatch" ? 1 : st === "unknown" ? 2 : 3);
  const visibleRecords = [...(data?.records ?? [])]
    .filter((r) => statusFilter === "all" || r.status === statusFilter)
    .filter(
      (r) =>
        !q ||
        `${r.record_type} ${r.name} ${r.value} ${r.purpose} ${STATUS_LABELS[r.status] ?? r.status}`
          .toLowerCase()
          .includes(q)
    )
    .sort((a, b) =>
      sortBy === "type"
        ? a.record_type.localeCompare(b.record_type) || a.name.localeCompare(b.name)
        : sortBy === "name"
          ? a.name.localeCompare(b.name)
          : statusRank(a.status) - statusRank(b.status) ||
            Number(b.required) - Number(a.required) ||
            a.record_type.localeCompare(b.record_type)
    );
  const allRecordsText = (data?.records ?? [])
    .map(
      (r) =>
        `${r.record_type} ${r.name}${r.priority != null ? ` (priority ${r.priority})` : ""} -> ${r.value}`
    )
    .join("\n");
  const statusCounts = (data?.records ?? []).reduce<Record<string, number>>((acc, r) => {
    acc[r.status] = (acc[r.status] ?? 0) + 1;
    return acc;
  }, {});

  return (
    <div className="w-full min-w-0 space-y-3 sm:space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Globe className="h-4 w-4 text-[var(--accent)]" />
          <select
            value={domain}
            onChange={(e) => setDomain(e.target.value)}
            disabled={store.domains.length === 0}
            aria-label="Domain" className="min-h-10 max-w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 font-mono text-xs text-[var(--text-primary)] outline-none transition focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/25 disabled:opacity-50"
          >
            {domain && !store.domains.some((d) => d.domain === domain) && (
              <option value={domain}>{domain}</option>
            )}
            {store.domains.map((d) => (
              <option key={d.domain} value={d.domain}>{d.domain}</option>
            ))}
          </select>
          <InfoTip label="About DNS records" text="Publish these records at your DNS provider, then re-check. Missing = not found, mismatch = different value found, unknown = check could not complete." />
          {data && (
            <span aria-live="polite" className="min-w-0 text-xs break-all text-[var(--text-secondary)]">
              Host <span className="font-mono font-semibold text-[var(--text-primary)]">{data.hostname}</span>
              {data.public_ip && (
                <> · IP <span className="font-mono font-semibold text-[var(--text-primary)]">{data.public_ip}</span></>
              )}
              {data.public_ipv6 && (
                <> · IPv6 <span className="font-mono font-semibold text-[var(--text-primary)]">{data.public_ipv6}</span></>
              )}
              {" "}· {okCount}/{data.records.length} records OK
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={() => void fetchDns(domain)}
          disabled={loading || !domain}
          className="mx-btn mx-btn-primary w-full sm:w-auto"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          {loading ? "Checking…" : "Re-check"}
        </button>
      </div>

      {store.loading && store.domains.length === 0 && !domain ? (
        <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
          <SectionSkeleton rows={4} label="Loading DNS records" />
        </div>
      ) : store.domains.length === 0 && !domain ? (
        <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
          <EmptyState
            icon={<Globe className="h-7 w-7" />}
            title="No domains yet"
            actionLabel="Add a domain"
            onAction={() => window.location.assign("/admin/domains")}
          />
        </div>
      ) : error ? (
        <div role="alert" className="rounded-xl border border-rose-500/25 bg-rose-500/10 px-4 py-4 sm:px-5 text-xs text-rose-800 dark:text-rose-200">
          Failed to load DNS records{domain ? ` for ${domain}` : ""}: {error}
          <button type="button" onClick={() => void fetchDns(domain)} className="ml-3 inline-flex min-h-10 items-center font-semibold underline">
            Retry
          </button>
        </div>
      ) : loading && !data ? (
        <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
          <SectionSkeleton rows={4} label={`Checking DNS records for ${domain}`} />
        </div>
      ) : data && data.records.length === 0 ? (
        <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
          <EmptyState
            title={`No DNS records for ${data.domain}`}
            actionLabel="Re-check"
            onAction={() => void fetchDns(domain)}
          />
        </div>
      ) : data ? (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-0 flex-1 sm:max-w-64">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
              <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search records…" aria-label="Search DNS records" className="min-h-10 w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] py-2 pr-10 pl-8 text-xs text-[var(--text-primary)] outline-none transition focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/25" />
              {search && (
                <button type="button" onClick={() => setSearch("")} aria-label="Clear search" className="absolute top-1/2 right-0 inline-flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)]"><X className="h-3.5 w-3.5" /></button>
              )}
            </div>
            <select aria-label="Sort DNS records" value={sortBy} onChange={(e) => setSortBy(e.target.value as typeof sortBy)} className="min-h-10 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-xs text-[var(--text-primary)] outline-none transition focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/25">
              <option value="problems">Sort: problems first</option>
              <option value="type">Sort: type</option>
              <option value="name">Sort: name</option>
            </select>
            <CopyButton
              text={allRecordsText}
              label="Copy all records"
              onFail={() => store.notify("Copy failed — select the values and copy them manually", "error")}
              className="border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3"
            />
          </div>
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter by status">
            {["all", ...Object.keys(statusCounts)].map((st) => (
              <button key={st} type="button" aria-pressed={statusFilter === st} onClick={() => setStatusFilter(st)}
                className={`min-h-10 rounded-full border px-3 text-xs font-medium transition-colors ${statusFilter === st ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-text)]" : "border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"}`}>
                {st === "all" ? "All" : (STATUS_LABELS[st] ?? st)} <span className="tabular-nums text-[var(--text-muted)]">{st === "all" ? data.records.length : statusCounts[st]}</span>
              </button>
            ))}
          </div>
          {visibleRecords.length === 0 ? (
            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
              <EmptyState
                title="No records match"
                actionLabel="Clear search & filters"
                onAction={() => { setSearch(""); setStatusFilter("all"); }}
              />
            </div>
          ) : (
          <>
          {/* Stacked record cards below lg, no horizontal scroll */}
          <div className="overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] lg:hidden">
            <ul className="divide-y divide-[var(--border-hairline)]">
              {visibleRecords.map((rec, i) => {
                const id = `${rec.record_type}-${rec.name}-${i}`;
                return (
                  <li key={id} className="px-3.5 py-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-[11px] font-bold text-[var(--text-primary)]">{rec.record_type}</span>
                      <span title={rec.status} className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${STATUS_STYLES[rec.status] ?? STATUS_STYLES.unknown}`}>{STATUS_LABELS[rec.status] ?? rec.status}</span>
                      <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${rec.required ? "bg-[var(--accent-soft)] text-[var(--accent-text)]" : "bg-[var(--bg-subtle)] text-[var(--text-muted)]"}`}>
                        {rec.required ? "Required" : "Optional"}
                      </span>
                      {rec.priority != null && (
                        <span className="font-mono text-[11px] text-[var(--text-secondary)]">Priority {rec.priority}</span>
                      )}
                    </div>
                    <div className="mt-1.5 flex items-start gap-1">
                      <span className="min-w-0 flex-1 font-mono text-xs break-all text-[var(--text-primary)]">{rec.name}</span>
                      <button type="button" onClick={() => void copyValue(`${id}-name`, rec.name)} aria-label={`Copy name ${rec.name}`} className="-my-2 inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]">
                        {copiedId === `${id}-name` ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                      </button>
                    </div>
                    <div className="flex items-start gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 py-2">
                      <code className="min-w-0 flex-1 font-mono text-[11.5px] break-all text-[var(--text-primary)]">{rec.value}</code>
                      <button type="button" onClick={() => void copyValue(`${id}-value`, rec.value)} aria-label={`Copy ${rec.record_type} value`} className="-my-1.5 inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]">
                        {copiedId === `${id}-value` ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                      </button>
                    </div>
                    <div className="mt-1.5 text-[11px] text-[var(--text-secondary)]">
                      {rec.purpose}
                      {rec.note && <InfoTip label={`About ${rec.record_type} record`} text={rec.note} />}
                    </div>
                    <div className="mt-1 font-mono text-[11px] break-all text-[var(--text-muted)]">
                      Found: {rec.found.length ? rec.found.join(" · ") : "—"}
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
          <div className="hidden overflow-x-auto rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] lg:block">
            <table className="w-full min-w-[720px] text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[11px] font-semibold tracking-wide text-[var(--text-secondary)] uppercase">
                  <th className="px-4 py-2.5 sm:px-5">Type</th>
                  <th className="px-3 py-2.5">Name</th>
                  <th className="px-3 py-2.5">Value</th>
                  <th className="px-3 py-2.5">Priority</th>
                  <th className="px-3 py-2.5">Required</th>
                  <th className="px-3 py-2.5">Purpose</th>
                  <th className="px-3 py-2.5">Status</th>
                  <th className="px-4 py-2.5 sm:px-5">Found</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {visibleRecords.map((rec, i) => {
                  const id = `${rec.record_type}-${rec.name}-${i}`;
                  return (
                    <tr key={id} className="align-top hover:bg-[var(--bg-hover)]/45 transition-colors">
                      <td className="px-4 py-3 sm:px-5">
                        <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-[11px] font-bold text-[var(--text-primary)]">{rec.record_type}</span>
                      </td>
                      <td className="px-3 py-3">
                        <div className="flex items-start gap-1.5">
                          <span className="font-mono break-all text-[var(--text-primary)]">{rec.name}</span>
                          <button type="button" onClick={() => void copyValue(`${id}-name`, rec.name)} className="-my-2 inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg transition-colors text-[var(--text-muted)] hover:text-[var(--text-primary)]" title="Copy name" aria-label={`Copy name ${rec.name}`}>
                            {copiedId === `${id}-name` ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                          </button>
                        </div>
                      </td>
                      <td className="max-w-[380px] px-3 py-3">
                        <div className="flex items-start gap-1.5">
                          <code className="min-w-0 flex-1 font-mono text-[11.5px] break-all text-[var(--text-primary)]">{rec.value}</code>
                          <button type="button" onClick={() => void copyValue(`${id}-value`, rec.value)} className="-my-2 inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg transition-colors text-[var(--text-muted)] hover:text-[var(--text-primary)]" title="Copy value" aria-label={`Copy ${rec.record_type} value`}>
                            {copiedId === `${id}-value` ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                          </button>
                        </div>
                      </td>
                      <td className="px-3 py-3 font-mono text-[var(--text-secondary)]">{rec.priority ?? "—"}</td>
                      <td className="px-3 py-3">
                        <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${rec.required ? "bg-[var(--accent-soft)] text-[var(--accent-text)]" : "bg-[var(--bg-subtle)] text-[var(--text-muted)]"}`}>
                          {rec.required ? "Required" : "Optional"}
                        </span>
                      </td>
                      <td className="max-w-[220px] px-3 py-3 text-[var(--text-secondary)]">
                        {rec.purpose}
                        {rec.note && <InfoTip label={`About ${rec.record_type} record`} text={rec.note} />}
                      </td>
                      <td className="px-3 py-3">
                        <span title={rec.status} className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${STATUS_STYLES[rec.status] ?? STATUS_STYLES.unknown}`}>
                          {STATUS_LABELS[rec.status] ?? rec.status}
                        </span>
                      </td>
                      <td className="max-w-[260px] px-4 py-3 sm:px-5 font-mono text-[11px] break-all text-[var(--text-secondary)]">
                        {rec.found.length ? rec.found.join(" · ") : "—"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {(() => {
            const ptr = data.records.find((r) => r.record_type === "PTR" && r.required);
            if (!ptr || ptr.status === "ok") return null;
            return (
              <div className="rounded-xl border border-amber-500/25 bg-amber-500/10 px-4 py-3.5 sm:px-5 text-xs text-amber-800 dark:text-amber-200">
                <span className="font-semibold">PTR / reverse DNS:</span>{" "}
                current <span className="font-mono break-all">{ptr.found[0] ?? "not set"}</span>
                {" "}→ should be <span className="font-mono break-all">{ptr.value}</span>.{" "}
                {ptr.note ?? data.ptr_note}
                <button type="button" onClick={() => void copyValue("ptr-value", ptr.value)} className="ml-2 inline-flex min-h-10 items-center gap-1 font-semibold underline">
                  {copiedId === "ptr-value" ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  {copiedId === "ptr-value" ? "Copied" : "Copy expected PTR"}
                </button>
              </div>
            );
          })()}
          </>
          )}
        </>
      ) : null}
    </div>
  );
}
