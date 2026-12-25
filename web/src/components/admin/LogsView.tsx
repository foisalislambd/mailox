import { useMemo, useState } from "react";
import { RefreshCw, Search,
  Info,
} from "lucide-react";
import { mailoxApi } from "../../lib/api";
import type { MailoxStore } from "../../lib/useMailoxData";
import type { UnifiedLogEntry } from "../../types/api";

type SourceFilter = "All" | UnifiedLogEntry["source"];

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

export function LogsView({ store }: { store: MailoxStore }) {
  const [source, setSource] = useState<SourceFilter>("All");
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);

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
      if (!q) return true;
      return `${l.source} ${l.queueId ?? ""} ${l.message}`.toLowerCase().includes(q);
    });
  }, [store.unifiedLogs, store.auditLogs, source, search]);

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
    <div className="mx-auto w-full min-w-0 max-w-[1320px] space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex w-full items-center gap-1 sm:w-auto">
        <div className="flex flex-1 flex-wrap items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-0.5 text-xs font-medium sm:flex-none">
          {(["All", "SMTP", "IMAP/JMAP", "MxShield", "DAV", "Audit"] as SourceFilter[]).map((s) => (
            <button key={s} type="button" onClick={() => setSource(s)} className={`min-h-10 flex-1 rounded-md px-2.5 py-2 transition-colors sm:flex-none ${source === s ? "bg-[var(--accent-soft)] text-[var(--accent-text)]" : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"}`}>
              {s}
            </button>
          ))}
        </div>
        <InfoTip label="About logs" text="Audit entries come from the API. Service lines (SMTP/IMAP/MxShield/DAV) appear only when the server provides them; there is no live tail yet." />
        </div>
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          <div className="relative min-w-0 flex-1 sm:flex-none">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Filter…" aria-label="Filter logs" className="min-h-10 w-full rounded-lg sm:w-72 border border-[var(--border-hairline)] bg-[var(--bg-surface)] py-2 pr-3 pl-8 font-mono text-xs text-[var(--text-primary)] outline-none transition focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/25" />
          </div>
          <button type="button" onClick={() => void handleRefresh()} disabled={busy} className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] min-h-10 px-3 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-50 transition-colors">
            <RefreshCw className={`h-3.5 w-3.5 ${busy ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] font-mono text-[11.5px]">
        {combined.length === 0 ? (
          <div className="py-12 text-center font-sans text-xs text-[var(--text-muted)]">
            No log entries match.
          </div>
        ) : (
          <div className="divide-y divide-[var(--border-hairline)]">
            {combined.map((log) => (
              <div key={log.id} className="flex flex-wrap items-start gap-x-3 gap-y-1 px-4 py-2.5 transition-colors hover:bg-[var(--bg-hover)]/45">
                <span className="shrink-0 text-[var(--text-muted)]">{log.timestamp}</span>
                <span className="w-20 shrink-0 rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-center text-[10px] font-semibold text-[var(--text-secondary)]">{log.source}</span>
                <span className={`w-12 shrink-0 text-center text-[10px] font-semibold ${log.level === "ERROR" ? "text-rose-700 dark:text-rose-400" : log.level === "WARN" ? "text-amber-700 dark:text-amber-400" : "text-emerald-700 dark:text-emerald-400"}`}>{log.level}</span>
                <span className="min-w-0 basis-full break-all text-[var(--text-primary)] sm:flex-1 sm:basis-auto">
                  {log.queueId && <span className="mr-2 text-[var(--accent-text)]">[{log.queueId}]</span>}
                  {log.message}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
