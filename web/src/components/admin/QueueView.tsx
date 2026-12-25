import { useMemo, useState } from "react";
import { Pause, Play, RefreshCw, RotateCcw, Trash2,
  Info,
} from "lucide-react";
import { mailoxApi } from "../../lib/api";
import { formatBytes, formatShortTime } from "../../lib/format";
import type { MailoxStore } from "../../lib/useMailoxData";

type QueueTab = "all" | "active" | "deferred" | "hold";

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

export function QueueView({ store }: { store: MailoxStore }) {
  const [tab, setTab] = useState<QueueTab>("all");
  const [busy, setBusy] = useState(false);

  const filtered = useMemo(() => {
    if (tab === "all") return store.mailq;
    return store.mailq.filter((q) => (q.queue_state ?? "deferred") === tab);
  }, [store.mailq, tab]);

  const handleFlush = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await mailoxApi.flushMailQueue();
      store.notify(`Queue flush requested: ${res.flushed_count} message(s) flushed`, "success");
      await store.refreshLive();
    } catch (err) {
      store.notify(`Failed to flush queue: ${errMsg(err)}`, "error");
    } finally {
      setBusy(false);
    }
  };

  const handleRefresh = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const items = await mailoxApi.listMailQueue();
      store.setMailq(items);
      store.notify(`Queue refreshed: ${items.length} message(s)`, "info");
    } catch (err) {
      store.notify(`Failed to load queue: ${errMsg(err)}`, "error");
    } finally {
      setBusy(false);
    }
  };

  const handleAction = async (id: string, action: "retry" | "hold" | "release") => {
    try {
      const res =
        action === "retry"
          ? await mailoxApi.retryMailQueueItem(id)
          : action === "hold"
            ? await mailoxApi.holdMailQueueItem(id)
            : await mailoxApi.releaseMailQueueItem(id);
      store.setMailq((prev) =>
        prev.map((q) =>
          q.id === id
            ? {
                ...q,
                held: res.queue_state === "hold",
                queue_state: res.queue_state as "active" | "deferred" | "hold",
                next_attempt_at:
                  res.queue_state === "hold" ? q.next_attempt_at : new Date().toISOString(),
              }
            : q
        )
      );
      store.notify(`Queue item ${id}: ${action} done (now ${res.queue_state})`, "success");
    } catch (err) {
      store.notify(`Failed to ${action} queued message: ${errMsg(err)}`, "error");
    }
  };

  const handleDelete = async (id: string) => {
    if (!window.confirm(`Delete queued message ${id}? It will not be delivered.`)) return;
    try {
      await mailoxApi.deleteMailQueueItem(id);
      store.setMailq((prev) => prev.filter((q) => q.id !== id));
      store.notify(`Removed ${id} from the queue`, "info");
    } catch (err) {
      store.notify(`Failed to delete queued message: ${errMsg(err)}`, "error");
    }
  };

  return (
    <div className="mx-auto w-full min-w-0 max-w-[1320px] space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex w-full items-center gap-1 sm:w-auto">
        <div className="flex flex-1 items-center overflow-x-auto rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-0.5 text-xs font-medium sm:flex-none">
          {(["all", "active", "deferred", "hold"] as QueueTab[]).map((t) => (
            <button key={t} type="button" onClick={() => setTab(t)} className={`min-h-10 flex-1 rounded-md px-3 py-2 capitalize transition-colors sm:flex-none ${tab === t ? "bg-[var(--accent-soft)] text-[var(--accent-text)]" : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"}`}>
              {t}
            </button>
          ))}
        </div>
        <InfoTip label="About queue actions" text="Retry makes one message due now. Hold stops attempts until Release. Flush retries every non-held message." />
        </div>
        <div className="flex w-full items-center gap-2 sm:w-auto">
          <button type="button" onClick={() => void handleRefresh()} disabled={busy} className="inline-flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 py-2 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-50 sm:flex-none">
            <RefreshCw className={`h-3.5 w-3.5 ${busy ? "animate-spin" : ""}`} />
            Refresh
          </button>
          <button type="button" onClick={() => void handleFlush()} disabled={busy} className="inline-flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-lg bg-[var(--accent)] px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50 sm:flex-none">
            <RefreshCw className="h-3.5 w-3.5" />
            Flush
          </button>
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
        <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-left text-xs">
          <thead>
            <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[11px] font-semibold text-[var(--text-muted)]">
              <th className="px-4 py-2.5 sm:px-5">ID</th>
              <th className="px-3 py-2.5">State</th>
              <th className="px-3 py-2.5">Sender → Recipient</th>
              <th className="px-3 py-2.5">Attempts</th>
              <th className="px-3 py-2.5">Last error</th>
              <th className="px-4 py-2.5 sm:px-5 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-hairline)]">
            {filtered.length === 0 ? (
              <tr><td colSpan={6} className="py-12 text-center text-xs text-[var(--text-muted)]">Queue is empty.</td></tr>
            ) : (
              filtered.map((q) => {
                const st = q.queue_state ?? "deferred";
                return (
                  <tr key={q.id} className="hover:bg-[var(--bg-hover)]/45 transition-colors">
                    <td className="whitespace-nowrap px-4 py-3 sm:px-5 font-mono text-xs font-semibold text-[var(--text-primary)]">{q.id}</td>
                    <td className="whitespace-nowrap px-3 py-3">
                      <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium capitalize ${st === "active" ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300" : st === "hold" ? "bg-rose-100 text-rose-800 dark:bg-rose-500/15 dark:text-rose-300" : "bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300"}`}>{st}</span>
                    </td>
                    <td className="px-3 py-3 font-mono text-[11.5px]">
                      <div className="text-[var(--text-secondary)]">{q.sender}</div>
                      <div className="text-[var(--text-primary)]">→ {q.recipients.join(", ")}</div>
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 font-mono text-[11px] text-[var(--text-secondary)]">
                      <div>{q.attempts} tries · {formatBytes(q.size_bytes)}</div>
                      {q.next_attempt_at && <div className="text-[10px] text-[var(--text-muted)]">Next: {formatShortTime(q.next_attempt_at)}</div>}
                    </td>
                    <td className="max-w-[340px] px-3 py-3 font-mono text-[11px] break-all text-[var(--text-secondary)]">{q.last_error ?? "—"}</td>
                    <td className="whitespace-nowrap px-4 py-3 sm:px-5 text-right">
                      {st === "hold" ? (
                        <button type="button" onClick={() => void handleAction(q.id, "release")} className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg p-2 transition-colors text-[var(--text-secondary)] hover:bg-emerald-500/10 hover:text-emerald-600" title="Release held message">
                          <Play className="h-3.5 w-3.5" />
                        </button>
                      ) : (
                        <>
                          <button type="button" onClick={() => void handleAction(q.id, "retry")} className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg p-2 transition-colors text-[var(--text-secondary)] hover:bg-[var(--accent-soft)] hover:text-[var(--accent-text)]" title="Retry now">
                            <RotateCcw className="h-3.5 w-3.5" />
                          </button>
                          <button type="button" onClick={() => void handleAction(q.id, "hold")} className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg p-2 transition-colors text-[var(--text-secondary)] hover:bg-amber-500/10 hover:text-amber-600" title="Hold message">
                            <Pause className="h-3.5 w-3.5" />
                          </button>
                        </>
                      )}
                      <button type="button" onClick={() => void handleDelete(q.id)} className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg p-2 transition-colors text-[var(--text-secondary)] hover:bg-rose-500/10 hover:text-rose-600" title="Delete from queue">
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
            </div>
      </div>
    </div>
  );
}
