import { useMemo, useState } from "react";
import { Pause, Play, RefreshCw, RotateCcw, Trash2 } from "lucide-react";
import { mailoxApi } from "../../lib/api";
import { formatBytes, formatShortTime } from "../../lib/format";
import type { MailoxStore } from "../../lib/useMailoxData";

type QueueTab = "all" | "active" | "deferred" | "hold";

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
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
    <div className="mx-auto max-w-[1320px] space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-0.5 text-xs font-medium">
          {(["all", "active", "deferred", "hold"] as QueueTab[]).map((t) => (
            <button key={t} type="button" onClick={() => setTab(t)} className={`rounded-md px-3 py-1 capitalize transition ${tab === t ? "bg-[var(--accent-soft)] text-[var(--accent-text)]" : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"}`}>
              {t}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => void handleRefresh()} disabled={busy} className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-50">
            <RefreshCw className={`h-3.5 w-3.5 ${busy ? "animate-spin" : ""}`} />
            Refresh
          </button>
          <button type="button" onClick={() => void handleFlush()} disabled={busy} className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-50">
            <RefreshCw className="h-3.5 w-3.5" />
            Flush Queue
          </button>
        </div>
      </div>

      <p className="text-xs text-[var(--text-muted)]">
        Retry makes one message due now, Hold stops delivery attempts until Release, and Flush
        Queue retries every non-held message.
      </p>

      <div className="overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[11px] font-semibold text-[var(--text-muted)]">
              <th className="px-5 py-2.5">Queue ID</th>
              <th className="px-3 py-2.5">State</th>
              <th className="px-3 py-2.5">Sender → Recipient</th>
              <th className="px-3 py-2.5">Attempts / Size</th>
              <th className="px-3 py-2.5">SMTP Diagnostic</th>
              <th className="px-5 py-2.5 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-hairline)]">
            {filtered.length === 0 ? (
              <tr><td colSpan={6} className="py-12 text-center text-xs text-[var(--text-muted)]">Queue is empty for this state.</td></tr>
            ) : (
              filtered.map((q) => {
                const st = q.queue_state ?? "deferred";
                return (
                  <tr key={q.id} className="hover:bg-[var(--bg-hover)]/45">
                    <td className="whitespace-nowrap px-5 py-3 font-mono text-xs font-semibold text-[var(--text-primary)]">{q.id}</td>
                    <td className="whitespace-nowrap px-3 py-3">
                      <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium capitalize ${st === "active" ? "bg-emerald-100 text-emerald-800 dark:text-emerald-300" : st === "hold" ? "bg-rose-100 text-rose-800 dark:text-rose-300" : "bg-amber-100 text-amber-800 dark:text-amber-300"}`}>{st}</span>
                    </td>
                    <td className="px-3 py-3 font-mono text-[11.5px]">
                      <div className="text-[var(--text-secondary)]">{q.sender}</div>
                      <div className="text-[var(--text-primary)]">→ {q.recipients.join(", ")}</div>
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 font-mono text-[11px] text-[var(--text-secondary)]">
                      <div>{q.attempts} tries · {formatBytes(q.size_bytes)}</div>
                      {q.next_attempt_at && <div className="text-[10px] text-[var(--text-muted)]">Next: {formatShortTime(q.next_attempt_at)}</div>}
                    </td>
                    <td className="max-w-[340px] px-3 py-3 font-mono text-[11px] text-[var(--text-secondary)]">{q.last_error ?? "—"}</td>
                    <td className="whitespace-nowrap px-5 py-3 text-right">
                      {st === "hold" ? (
                        <button type="button" onClick={() => void handleAction(q.id, "release")} className="rounded p-1.5 text-[var(--text-secondary)] hover:bg-emerald-500/10 hover:text-emerald-600" title="Release held message">
                          <Play className="h-3.5 w-3.5" />
                        </button>
                      ) : (
                        <>
                          <button type="button" onClick={() => void handleAction(q.id, "retry")} className="rounded p-1.5 text-[var(--text-secondary)] hover:bg-[var(--accent-soft)] hover:text-[var(--accent-text)]" title="Retry now">
                            <RotateCcw className="h-3.5 w-3.5" />
                          </button>
                          <button type="button" onClick={() => void handleAction(q.id, "hold")} className="rounded p-1.5 text-[var(--text-secondary)] hover:bg-amber-500/10 hover:text-amber-600" title="Hold message">
                            <Pause className="h-3.5 w-3.5" />
                          </button>
                        </>
                      )}
                      <button type="button" onClick={() => void handleDelete(q.id)} className="rounded p-1.5 text-[var(--text-secondary)] hover:bg-rose-500/10 hover:text-rose-600" title="Delete from queue">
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
  );
}
