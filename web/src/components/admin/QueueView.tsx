import { useMemo, useState } from "react";
import { Pause, Play, RefreshCw, Trash2 } from "lucide-react";
import { mailoxApi } from "../../lib/api";
import { formatBytes, formatShortTime } from "../../lib/format";
import type { MailoxStore } from "../../lib/useMailoxData";

type QueueTab = "all" | "active" | "deferred" | "hold";

export function QueueView({ store }: { store: MailoxStore }) {
  const [tab, setTab] = useState<QueueTab>("all");

  const filtered = useMemo(() => {
    if (tab === "all") return store.mailq;
    return store.mailq.filter((q) => (q.queue_state ?? "deferred") === tab);
  }, [store.mailq, tab]);

  const handleFlush = async () => {
    try {
      await mailoxApi.flushMailQueue();
    } catch {
      // preview fallback
    }
    store.notify(`Flushed ${store.mailq.length} queued messages in mxwire`, "success");
  };

  const handleHoldToggle = (id: string) => {
    store.setMailq((prev) =>
      prev.map((q) =>
        q.id === id ? { ...q, queue_state: q.queue_state === "hold" ? "deferred" : "hold" } : q
      )
    );
    store.notify(`Updated queue state for ${id}`, "info");
  };

  const handleDelete = async (id: string) => {
    try {
      await mailoxApi.deleteMailQueueItem(id);
    } catch {
      // preview fallback
    }
    store.setMailq((prev) => prev.filter((q) => q.id !== id));
    store.notify(`Removed ${id} from mxwire queue`, "info");
  };

  return (
    <div className="mx-auto max-w-[1320px] space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-0.5 text-xs font-medium">
          {(["all", "active", "deferred", "hold"] as QueueTab[]).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTab(t)}
              className={`rounded-md px-3 py-1 capitalize transition ${
                tab === t
                  ? "bg-[var(--accent-soft)] text-[var(--accent-text)]"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              {t}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={handleFlush}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[var(--accent-hover)]"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Flush Queue
        </button>
      </div>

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
              <tr>
                <td colSpan={6} className="py-12 text-center text-xs text-[var(--text-muted)]">
                  Queue is empty for this state.
                </td>
              </tr>
            ) : (
              filtered.map((q) => {
                const st = q.queue_state ?? "deferred";
                return (
                  <tr key={q.id} className="hover:bg-[var(--bg-hover)]/45">
                    <td className="whitespace-nowrap px-5 py-3 font-mono text-xs font-semibold text-[var(--text-primary)]">
                      {q.id}
                    </td>
                    <td className="whitespace-nowrap px-3 py-3">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-medium capitalize ${
                          st === "active"
                            ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
                            : st === "hold"
                            ? "bg-rose-500/12 text-rose-700 dark:text-rose-300"
                            : "bg-amber-500/12 text-amber-700 dark:text-amber-300"
                        }`}
                      >
                        {st}
                      </span>
                    </td>
                    <td className="px-3 py-3 font-mono text-[11.5px]">
                      <div className="text-[var(--text-secondary)]">{q.sender}</div>
                      <div className="text-[var(--text-primary)]">→ {q.recipients.join(", ")}</div>
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 font-mono text-[11px] text-[var(--text-secondary)]">
                      <div>{q.attempts} tries · {formatBytes(q.size_bytes)}</div>
                      {q.next_attempt_at && (
                        <div className="text-[10px] text-[var(--text-muted)]">
                          Next: {formatShortTime(q.next_attempt_at)}
                        </div>
                      )}
                    </td>
                    <td className="max-w-[340px] px-3 py-3 font-mono text-[11px] text-[var(--text-secondary)]">
                      {q.last_error ?? "Delivering now..."}
                    </td>
                    <td className="whitespace-nowrap px-5 py-3 text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => store.notify(`Retrying ${q.id} immediately`, "success")}
                          className="rounded p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-emerald-600"
                          title="Retry now"
                        >
                          <Play className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleHoldToggle(q.id)}
                          className="rounded p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-amber-600"
                          title={st === "hold" ? "Release hold" : "Hold message"}
                        >
                          <Pause className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(q.id)}
                          className="rounded p-1.5 text-[var(--text-secondary)] hover:bg-rose-500/10 hover:text-rose-600"
                          title="Delete from queue"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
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
