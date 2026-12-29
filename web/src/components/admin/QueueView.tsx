import { useMemo, useState } from "react";
import { Pause, Play, RefreshCw, RotateCcw, Search, Trash2, X,
  Info,
} from "lucide-react";
import { mailoxApi } from "../../lib/api";
import { formatBytes, formatShortTime } from "../../lib/format";
import type { MailoxStore } from "../../lib/useMailoxData";
import { SectionSkeleton, useConfirm } from "../shared";

type QueueTab = "all" | "active" | "deferred" | "hold";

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

export function QueueView({ store }: { store: MailoxStore }) {
  const confirm = useConfirm();
  const [tab, setTab] = useState<QueueTab>("all");
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState("");
  const [rowBusy, setRowBusy] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return store.mailq.filter((item) => {
      if (tab !== "all" && (item.queue_state ?? "deferred") !== tab) return false;
      if (!q) return true;
      return `${item.id} ${item.sender} ${item.recipients.join(" ")} ${item.last_error ?? ""}`
        .toLowerCase()
        .includes(q);
    });
  }, [store.mailq, tab, search]);
  const visible = showAll ? filtered : filtered.slice(0, 50);

  const handleFlush = async () => {
    if (busy) return;
    if (!(await confirm({ title: "Flush the queue?", message: "Every non-held message is retried now.", confirmLabel: "Flush" }))) return;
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
    if (rowBusy) return;
    setRowBusy(id);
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
    } finally {
      setRowBusy(null);
    }
  };

  const handleDelete = async (id: string) => {
    if (rowBusy) return;
    if (!(await confirm({ title: `Delete queued message ${id}?`, message: "It will not be delivered.", confirmLabel: "Delete", danger: true }))) return;
    setRowBusy(id);
    try {
      await mailoxApi.deleteMailQueueItem(id);
      store.setMailq((prev) => prev.filter((q) => q.id !== id));
      store.notify(`Removed ${id} from the queue`, "info");
    } catch (err) {
      store.notify(`Failed to delete queued message: ${errMsg(err)}`, "error");
    } finally {
      setRowBusy(null);
    }
  };

  const stateBadge = (st: string) => (
    <span className={`mx-badge capitalize ${st === "active" ? "bg-success-500/10 text-emerald-700 dark:text-emerald-300" : st === "hold" ? "bg-error-500/10 text-rose-700 dark:text-rose-300" : "bg-amber-500/10 text-amber-700 dark:text-amber-300"}`}>{st}</span>
  );

  const rowActions = (q: (typeof store.mailq)[number], st: string) => (
    <>
      {st === "hold" ? (
        <button type="button" disabled={rowBusy === q.id} onClick={() => void handleAction(q.id, "release")} className="mx-icon-btn text-[var(--text-secondary)] hover:bg-success-500/10 hover:text-success-600 disabled:opacity-50" title="Release held message" aria-label={`Release held message ${q.id}`}>
          <Play className="h-4 w-4" />
        </button>
      ) : (
        <>
          <button type="button" disabled={rowBusy === q.id} onClick={() => void handleAction(q.id, "retry")} className="mx-icon-btn text-[var(--text-secondary)] hover:bg-[var(--accent-soft)] hover:text-[var(--accent-text)] disabled:opacity-50" title="Retry now" aria-label={`Retry message ${q.id} now`}>
            <RotateCcw className={`h-4 w-4 ${rowBusy === q.id ? "animate-spin" : ""}`} />
          </button>
          <button type="button" disabled={rowBusy === q.id} onClick={() => void handleAction(q.id, "hold")} className="mx-icon-btn text-[var(--text-secondary)] hover:bg-amber-500/10 hover:text-amber-600 disabled:opacity-50" title="Hold message" aria-label={`Hold message ${q.id}`}>
            <Pause className="h-4 w-4" />
          </button>
        </>
      )}
      <button type="button" disabled={rowBusy === q.id} onClick={() => void handleDelete(q.id)} className="mx-icon-btn text-[var(--text-secondary)] hover:bg-error-500/10 hover:text-error-500 disabled:opacity-50" title="Delete from queue" aria-label={`Delete message ${q.id} from queue`}>
        <Trash2 className="h-4 w-4" />
      </button>
    </>
  );

  return (
    <div className="w-full min-w-0 space-y-3 sm:space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex w-full items-center gap-1 sm:w-auto">
        <div className="flex flex-1 items-center overflow-x-auto rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-1 text-xs font-medium sm:flex-none">
          {(["all", "active", "deferred", "hold"] as QueueTab[]).map((t) => (
            <button key={t} type="button" aria-pressed={tab === t} onClick={() => setTab(t)} className={`min-h-10 flex-1 rounded-md px-3 py-1.5 capitalize transition-colors sm:flex-none ${tab === t ? "bg-[var(--accent-soft)] font-semibold text-[var(--accent-text)]" : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"}`}>
              {t}
              <span className="ml-1.5 tabular-nums text-[var(--text-muted)]">{t === "all" ? store.mailq.length : store.mailq.filter((q) => (q.queue_state ?? "deferred") === t).length}</span>
            </button>
          ))}
        </div>
        <InfoTip end label="About queue actions" text="Retry makes one message due now. Hold stops attempts until Release. Flush retries every non-held message." />
        </div>
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          <div className="relative min-w-0 flex-1 sm:flex-none">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search…" aria-label="Search queue" className="min-h-10 w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] py-2 pr-10 pl-8 text-xs text-[var(--text-primary)] outline-none transition focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/25 sm:w-52" />
            {search && (
              <button type="button" onClick={() => setSearch("")} aria-label="Clear search" className="absolute top-1/2 right-0 inline-flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)]"><X className="h-3.5 w-3.5" /></button>
            )}
          </div>
          <button type="button" onClick={() => void handleRefresh()} disabled={busy} className="mx-btn mx-btn-outline flex-1 sm:flex-none">
            <RefreshCw className={`h-3.5 w-3.5 ${busy ? "animate-spin" : ""}`} />
            Refresh
          </button>
          <button type="button" onClick={() => void handleFlush()} disabled={busy || store.mailq.length === 0} className="mx-btn mx-btn-primary flex-1 sm:flex-none">
            <RotateCcw className="h-3.5 w-3.5" />
            Flush
          </button>
        </div>
      </div>

      <div className="mx-card overflow-hidden">
        {store.loading && store.mailq.length === 0 ? (
          <div className="p-4"><SectionSkeleton rows={4} label="Loading queue" /></div>
        ) : filtered.length === 0 ? (
          <div className="px-4 py-6 text-center text-xs text-[var(--text-muted)]">
            {store.mailq.length === 0 ? (
              "Queue is empty."
            ) : (
              <>
                <span className="block">{search ? "No queued messages match." : `No ${tab} messages.`}</span>
                <button
                  type="button"
                  onClick={() => { setSearch(""); setTab("all"); }}
                  className="mx-btn mx-btn-outline mt-3"
                >
                  {search ? "Clear search" : "Show all"}
                </button>
              </>
            )}
          </div>
        ) : (
          <>
            {/* Mobile: stacked cards, no horizontal scroll */}
            <ul className="divide-y divide-[var(--border-hairline)] lg:hidden">
              {visible.map((q) => {
                const st = q.queue_state ?? "deferred";
                return (
                  <li key={q.id} className="px-3.5 py-3">
                    <div className="flex items-start justify-between gap-2">
                      <span className="min-w-0">
                        <span className="block truncate font-mono text-[11px] font-semibold text-[var(--text-primary)]" title={q.id}>{q.id}</span>
                        <span className="mt-1 block">{stateBadge(st)}</span>
                      </span>
                      <span className="-my-1 flex shrink-0">{rowActions(q, st)}</span>
                    </div>
                    <div className="mt-1.5 font-mono text-[11.5px] break-all">
                      <span className="text-[var(--text-secondary)]">{q.sender}</span>
                      <span className="text-[var(--text-primary)]"> → {q.recipients.join(", ")}</span>
                    </div>
                    <div className="mt-1 font-mono text-[11px] text-[var(--text-muted)]">
                      {q.attempts} attempts · {formatBytes(q.size_bytes)}
                      {q.next_attempt_at && <> · Next {formatShortTime(q.next_attempt_at)}</>}
                    </div>
                    {q.last_error && (
                      <div className="mt-1 font-mono text-[11px] break-all text-rose-700 dark:text-rose-400">{q.last_error}</div>
                    )}
                  </li>
                );
              })}
            </ul>

            <div className="hidden overflow-x-auto lg:block">
              <table className="mx-table w-full min-w-[680px] text-xs">
                <thead>
                  <tr className="bg-[var(--bg-canvas)]">
                    <th scope="col">ID</th>
                    <th scope="col">State</th>
                    <th scope="col">Sender → Recipient</th>
                    <th scope="col">Attempts</th>
                    <th scope="col">Last error</th>
                    <th scope="col" className="text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((q) => {
                    const st = q.queue_state ?? "deferred";
                    return (
                      <tr key={q.id}>
                        <td className="max-w-[180px] truncate font-mono text-xs font-semibold text-[var(--text-primary)]" title={q.id}>{q.id}</td>
                        <td className="whitespace-nowrap">{stateBadge(st)}</td>
                        <td className="font-mono text-[11.5px] break-all">
                          <div className="text-[var(--text-secondary)]">{q.sender}</div>
                          <div className="text-[var(--text-primary)]">→ {q.recipients.join(", ")}</div>
                        </td>
                        <td className="whitespace-nowrap font-mono text-[11px] text-[var(--text-secondary)]">
                          <div>{q.attempts} attempts · {formatBytes(q.size_bytes)}</div>
                          {q.next_attempt_at && <div className="text-[11px] text-[var(--text-muted)]">Next: {formatShortTime(q.next_attempt_at)}</div>}
                        </td>
                        <td className="max-w-[340px] font-mono text-[11px] break-all text-[var(--text-secondary)]">{q.last_error ?? "—"}</td>
                        <td className="whitespace-nowrap text-right">{rowActions(q, st)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
        {filtered.length > visible.length && (
          <div className="border-t border-[var(--border-hairline)] px-3.5 py-2 text-center">
            <button type="button" onClick={() => setShowAll(true)} className="inline-flex min-h-10 items-center rounded-lg px-3 text-xs font-semibold text-[var(--accent-text)] hover:bg-[var(--bg-hover)]">
              Show all {filtered.length} (showing {visible.length})
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
