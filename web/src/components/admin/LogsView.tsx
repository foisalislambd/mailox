import { useMemo, useState } from "react";
import { Check, Copy, RefreshCw, Search, X,
  Info,
} from "lucide-react";
import { mailoxApi } from "../../lib/api";
import type { MailoxStore } from "../../lib/useMailoxData";
import type { UnifiedLogEntry } from "../../types/api";

type SourceFilter = "All" | UnifiedLogEntry["source"];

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

export function LogsView({ store }: { store: MailoxStore }) {
  const [source, setSource] = useState<SourceFilter>("All");
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [level, setLevel] = useState<string>("All");
  const [showAll, setShowAll] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const combined = useMemo(() => {
    const auditMapped: UnifiedLogEntry[] = store.auditLogs.map((a) => ({
      id: `audit-${a.id}`,
      timestamp: a.created_at.replace("T", " ").replace("Z", ""),
      source: "Audit",
      level: "INFO",
      message: `actor=${a.actor} action=${a.action} target=${a.target} ${a.details}`.trim(),
    }));
    const all = [...store.unifiedLogs, ...auditMapped].sort((x, y) => y.timestamp.localeCompare(x.timestamp));
    const q = search.trim().toLowerCase();
    return all.filter((l) => {
      if (source !== "All" && l.source !== source) return false;
      if (level !== "All" && l.level !== level) return false;
      if (!q) return true;
      return `${l.source} ${l.queueId ?? ""} ${l.message}`.toLowerCase().includes(q);
    });
  }, [store.unifiedLogs, store.auditLogs, source, search, level]);
  const visible = showAll ? combined : combined.slice(0, 200);

  const handleRefresh = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const logs = await mailoxApi.listAuditLogs(200);
      store.setAuditLogs(logs);
      store.notify(`Loaded ${logs.length} audit log entr${logs.length === 1 ? "y" : "ies"}`, "info");
    } catch (err) {
      store.notify(`Failed to load audit logs: ${errMsg(err)}`, "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto w-full min-w-0 max-w-[1320px] space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex w-full items-center gap-1 sm:w-auto">
        <div className="flex flex-1 flex-wrap items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-1 text-xs font-medium sm:flex-none">
          {(["All", "SMTP", "IMAP/JMAP", "MxShield", "DAV", "Audit"] as SourceFilter[]).map((s) => (
            <button key={s} type="button" aria-pressed={source === s} onClick={() => setSource(s)} className={`min-h-10 flex-1 rounded-md px-2.5 py-1.5 transition-colors sm:flex-none ${source === s ? "bg-[var(--accent-soft)] text-[var(--accent-text)]" : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"}`}>
              {s}
            </button>
          ))}
        </div>
        <InfoTip end label="About logs" text="Audit entries come from the API. Service lines (SMTP/IMAP/MxShield/DAV) appear only when the server provides them; there is no live tail yet." />
        </div>
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          <div className="relative min-w-0 flex-1 sm:flex-none">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Filter…" aria-label="Filter logs" className="mx-input min-h-10 pr-10 pl-8 font-mono text-xs sm:w-64" />
            {search && (
              <button type="button" onClick={() => setSearch("")} aria-label="Clear filter" className="absolute top-1/2 right-0 inline-flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)]"><X className="h-3.5 w-3.5" /></button>
            )}
          </div>
          <select aria-label="Filter by level" value={level} onChange={(e) => setLevel(e.target.value)} className="mx-input min-h-10 w-auto text-xs">
            {["All", "INFO", "WARN", "ERROR"].map((l) => <option key={l} value={l}>{l === "All" ? "All levels" : l}</option>)}
          </select>
          <button type="button" onClick={() => void handleRefresh()} disabled={busy} className="mx-btn mx-btn-outline">
            <RefreshCw className={`h-3.5 w-3.5 ${busy ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>
      </div>

      <p aria-live="polite" className="text-xs text-[var(--text-muted)]">
        {combined.length} {combined.length === 1 ? "entry" : "entries"}
        {combined.length > visible.length ? ` · showing first ${visible.length}` : ""}
      </p>

      <div className="mx-card overflow-hidden font-mono text-[11.5px]">
        {combined.length === 0 ? (
          <div className="py-10 text-center font-sans text-xs text-[var(--text-muted)]">
            {store.auditLogs.length === 0 && store.unifiedLogs.length === 0 ? "No log entries yet." : "No log entries match your filter."}
          </div>
        ) : (
          <div className="divide-y divide-[var(--border-hairline)]">
            {visible.map((log) => (
              <div key={log.id} className="flex flex-wrap items-start gap-x-3 gap-y-1 px-3.5 py-2 transition-colors hover:bg-[var(--bg-hover)]">
                <span className="shrink-0 text-[var(--text-muted)]">{log.timestamp}</span>
                <span className="w-20 shrink-0 rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-center text-[10px] font-semibold text-[var(--text-secondary)]">{log.source}</span>
                <span className={`w-12 shrink-0 text-center text-[10px] font-semibold ${log.level === "ERROR" ? "text-rose-700 dark:text-rose-400" : log.level === "WARN" ? "text-amber-700 dark:text-amber-400" : "text-emerald-700 dark:text-emerald-400"}`}>{log.level}</span>
                <span className="min-w-0 basis-full break-all text-[var(--text-primary)] sm:flex-1 sm:basis-auto">
                  {log.queueId && <span className="mr-2 text-[var(--accent-text)]">[{log.queueId}]</span>}
                  {log.message}
                </span>
                <button type="button" aria-label="Copy log line" title="Copy log line" onClick={() => { void navigator.clipboard?.writeText(`${log.timestamp} ${log.source} ${log.level} ${log.message}`).then(() => { setCopiedId(log.id); window.setTimeout(() => setCopiedId((c) => (c === log.id ? null : c)), 1500); }).catch(() => store.notify("Copy failed", "error")); }} className="-my-2 ml-auto inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] sm:ml-0">
                  {copiedId === log.id ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                </button>
              </div>
            ))}
          </div>
        )}
        {combined.length > visible.length && (
          <div className="border-t border-[var(--border-hairline)] px-3.5 py-2 text-center font-sans">
            <button type="button" onClick={() => setShowAll(true)} className="inline-flex min-h-10 items-center rounded-lg px-3 text-xs font-semibold text-[var(--accent-text)] hover:bg-[var(--bg-hover)]">
              Show all {combined.length} entries
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
