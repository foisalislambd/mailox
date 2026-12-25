import { useMemo, useState } from "react";
import { CheckCircle2, Mail, RefreshCw, Search, ShieldAlert, Trash2,
  Info,
} from "lucide-react";
import { mailoxApi } from "../../lib/api";
import { formatBytes, formatShortTime } from "../../lib/format";
import type { MailoxStore } from "../../lib/useMailoxData";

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

export function QuarantineView({ store }: { store: MailoxStore }) {
  const [selectedId, setSelectedId] = useState<string>("");
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return store.quarantine;
    return store.quarantine.filter((item) =>
      `${item.sender} ${item.recipient} ${item.subject}`.toLowerCase().includes(q)
    );
  }, [store.quarantine, search]);

  const selected = filtered.find((q) => q.id === selectedId) ?? filtered[0] ?? null;

  const handleRelease = async (id: string) => {
    if (busy) return;
    setBusy(true);
    try {
      await mailoxApi.releaseQuarantine(id);
      store.setQuarantine((prev) => prev.filter((q) => q.id !== id));
      store.notify("Message released from quarantine", "success");
    } catch (err) {
      store.notify(`Failed to release message: ${errMsg(err)}`, "error");
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (busy) return;
    if (!window.confirm("Permanently delete this quarantined message?")) return;
    setBusy(true);
    try {
      await mailoxApi.deleteQuarantine(id);
      store.setQuarantine((prev) => prev.filter((q) => q.id !== id));
      store.notify("Quarantined message deleted", "info");
    } catch (err) {
      store.notify(`Failed to delete message: ${errMsg(err)}`, "error");
    } finally {
      setBusy(false);
    }
  };

  const handleDigest = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await mailoxApi.sendQuarantineDigest();
      store.notify(
        `Digest sent: ${res.recipients_notified} recipient(s), ${res.items_included} item(s) included`,
        "success"
      );
    } catch (err) {
      store.notify(`Failed to send quarantine digest: ${errMsg(err)}`, "error");
    } finally {
      setBusy(false);
    }
  };

  const handleRefresh = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const items = await mailoxApi.listQuarantine();
      store.setQuarantine(items);
      store.notify(`Quarantine refreshed: ${items.length} held message(s)`, "info");
    } catch (err) {
      store.notify(`Failed to load quarantine: ${errMsg(err)}`, "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto flex w-full min-w-0 max-w-[1320px] flex-col gap-4 lg:h-full lg:flex-row">
      <aside className="flex w-full shrink-0 flex-col overflow-hidden rounded-xl lg:w-[360px] border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
        <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-4 py-3">
          <span className="text-xs font-semibold text-[var(--text-primary)]">
            Held ({store.quarantine.length})
          </span>
          <div className="flex items-center gap-1.5">
            <button type="button" onClick={() => void handleRefresh()} disabled={busy} className="inline-flex items-center gap-1 rounded-md border border-[var(--border-hairline)] min-h-10 px-2 py-2 text-[11px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-50 transition-colors">
              <RefreshCw className={`h-3 w-3 ${busy ? "animate-spin" : ""}`} />
              Refresh
            </button>
            <button type="button" onClick={() => void handleDigest()} disabled={busy} className="inline-flex items-center gap-1 rounded-md border border-[var(--border-hairline)] min-h-10 px-2 py-2 text-[11px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-50 transition-colors">
              <Mail className="h-3 w-3" />
              Digest
            </button>
          </div>
        </div>
        <div className="relative border-b border-[var(--border-hairline)] min-h-10 px-3 py-2">
          <Search className="pointer-events-none absolute top-1/2 left-5 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search…" aria-label="Search quarantine" className="min-h-10 w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] py-2 pr-3 pl-8 text-xs text-[var(--text-primary)] outline-none transition focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/25" />
        </div>

        <div className="max-h-80 divide-y divide-[var(--border-hairline)] overflow-y-auto lg:max-h-none lg:flex-1">
          {filtered.length === 0 ? (
            <div className="py-16 text-center text-xs text-[var(--text-muted)]">
              {store.quarantine.length === 0 ? "Quarantine is empty." : "No held messages match your search."}
            </div>
          ) : (
            filtered.map((item) => {
              const active = selected?.id === item.id;
              return (
                <button key={item.id} type="button" onClick={() => setSelectedId(item.id)} className={`relative flex w-full flex-col gap-1 px-4 py-3.5 text-left transition ${active ? "bg-[var(--accent-soft)]/70" : "hover:bg-[var(--bg-hover)]/50"}`}>
                  {active && <span className="absolute top-0 bottom-0 left-0 w-[2.5px] bg-rose-500" />}
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-mono text-[11.5px] font-semibold text-[var(--text-primary)]">{item.sender}</span>
                    <span className={`shrink-0 rounded-full px-1.5 py-0.5 font-mono text-[10px] font-semibold ${item.spam_score >= 12 ? "bg-rose-500/15 text-rose-700 dark:text-rose-300" : "bg-amber-500/15 text-amber-700 dark:text-amber-300"}`}>
                      {item.spam_score.toFixed(1)}
                    </span>
                  </div>
                  <div className="truncate text-xs font-medium text-[var(--text-primary)]">{item.subject || "(no subject)"}</div>
                  <div className="flex items-center justify-between font-mono text-[10.5px] text-[var(--text-muted)]">
                    <span>→ {item.recipient}</span>
                    <span>{formatShortTime(item.created_at)}</span>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </aside>

      <section className="flex min-w-0 flex-1 flex-col rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-6 lg:overflow-y-auto">
        {!selected ? (
          <div className="flex flex-1 flex-col items-center justify-center text-[var(--text-muted)]">
            <ShieldAlert className="mb-2 h-7 w-7" />
            <span className="text-sm">Select a message</span>
          </div>
        ) : (
          <div className="space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--border-hairline)] pb-4">
              <div>
                <div className="flex flex-wrap items-center gap-2 font-mono text-xs text-[var(--text-muted)]">
                  <span>{selected.queue_id}</span>
                  <span>·</span>
                  <span>{formatBytes(selected.raw_size_bytes)}</span>
                  {selected.sender_ip && (<><span>·</span><span>IP {selected.sender_ip}</span></>)}
                  {selected.action && (<><span>·</span><span>action: {selected.action}</span></>)}
                  {selected.released && <span className="rounded-full bg-emerald-500/12 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">Released</span>}
                </div>
                <h2 className="mt-1 text-base font-semibold break-words text-[var(--text-primary)]">{selected.subject || "(no subject)"}</h2>
                <div className="mt-1 font-mono text-xs break-all text-[var(--text-secondary)]">
                  From: {selected.sender} → To: {selected.recipient}
                </div>
              </div>
              <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
                <button type="button" onClick={() => void handleRelease(selected.id)} disabled={busy || selected.released} className="inline-flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-emerald-700 disabled:opacity-50 sm:flex-none">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Release
                </button>
                <button type="button" onClick={() => void handleDelete(selected.id)} disabled={busy} className="inline-flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-lg bg-rose-600 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-rose-700 disabled:opacity-50 sm:flex-none">
                  <Trash2 className="h-3.5 w-3.5" />
                  Delete
                </button>
              </div>
            </div>

            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-4">
              <div className="flex items-center justify-between text-xs">
                <span className="flex items-center font-semibold text-[var(--text-primary)]">Spam Score<InfoTip label="About spam score" text="Higher means more likely spam. Triggered rules below show what raised the score. Release delivers the message; Delete removes it permanently." /></span>
                <span className="font-mono text-sm font-semibold text-rose-700 dark:text-rose-400">{selected.spam_score.toFixed(1)}</span>
              </div>
              <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                <div className="h-full rounded-full bg-rose-500" style={{ width: `${Math.min(100, Math.max(0, (selected.spam_score / 20) * 100))}%` }} />
              </div>
              <div className="mt-4">
                <div className="mb-2 text-[11px] font-semibold tracking-wider text-[var(--text-secondary)] uppercase">Triggered Rules</div>
                {selected.symbols.length === 0 ? (
                  <div className="text-xs text-[var(--text-muted)]">No rules reported.</div>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {selected.symbols.map((sym) => (
                      <span key={sym} className="rounded-md border border-rose-500/20 bg-rose-500/10 min-h-10 px-2 py-2 font-mono text-[11px] font-medium text-rose-700 dark:text-rose-300">{sym}</span>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div>
              <div className="mb-2 text-[11px] font-semibold tracking-wider text-[var(--text-secondary)] uppercase">Raw Message</div>
              {selected.raw_message ? (
                <pre className="max-h-[480px] overflow-auto rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-4 font-mono text-[11px] whitespace-pre-wrap break-all text-[var(--text-primary)]">{selected.raw_message}</pre>
              ) : (
                <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-4 text-xs text-[var(--text-muted)]">
                  No raw message from server.
                </div>
              )}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
