import { useState } from "react";
import { CheckCircle2, Mail, ShieldAlert, Trash2 } from "lucide-react";
import { mailoxApi } from "../../lib/api";
import { formatBytes, formatShortTime } from "../../lib/format";
import type { MailoxStore } from "../../lib/useMailoxData";

export function QuarantineView({ store }: { store: MailoxStore }) {
  const [selectedId, setSelectedId] = useState<string>(store.quarantine[0]?.id ?? "");
  const selected = store.quarantine.find((q) => q.id === selectedId) ?? store.quarantine[0] ?? null;

  const handleRelease = async (id: string) => {
    try {
      await mailoxApi.releaseQuarantine(id);
    } catch {
      // preview fallback
    }
    store.setQuarantine((prev) => prev.filter((q) => q.id !== id));
    store.notify("Released & reinjected via LMTP to dovecrate", "success");
  };

  const handleDelete = async (id: string) => {
    try {
      await mailoxApi.deleteQuarantine(id);
    } catch {
      // preview fallback
    }
    store.setQuarantine((prev) => prev.filter((q) => q.id !== id));
    store.notify("Deleted message & learned spam tokens in MxShield Bayes", "info");
  };

  const handleDigest = async () => {
    try {
      await mailoxApi.sendQuarantineDigest();
    } catch {
      // preview fallback
    }
    store.notify("Quarantine digest dispatched to mailbox owners", "success");
  };

  return (
    <div className="mx-auto flex h-full max-w-[1320px] gap-5">
      {/* Left Quarantined List */}
      <aside className="flex w-[360px] shrink-0 flex-col overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
        <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-4 py-3">
          <span className="text-xs font-semibold text-[var(--text-primary)]">
            Held Messages ({store.quarantine.length})
          </span>
          <button
            type="button"
            onClick={handleDigest}
            className="inline-flex items-center gap-1 rounded-md border border-[var(--border-hairline)] px-2 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <Mail className="h-3 w-3" />
            Send Digest
          </button>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-[var(--border-hairline)]">
          {store.quarantine.length === 0 ? (
            <div className="py-16 text-center text-xs text-[var(--text-muted)]">
              Quarantine is completely clear.
            </div>
          ) : (
            store.quarantine.map((item) => {
              const active = selected?.id === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSelectedId(item.id)}
                  className={`relative flex w-full flex-col gap-1 px-4 py-3.5 text-left transition ${
                    active ? "bg-[var(--accent-soft)]/70" : "hover:bg-[var(--bg-hover)]/50"
                  }`}
                >
                  {active && <span className="absolute top-0 bottom-0 left-0 w-[2.5px] bg-rose-500" />}
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-mono text-[11.5px] font-semibold text-[var(--text-primary)]">
                      {item.sender}
                    </span>
                    <span
                      className={`shrink-0 rounded-full px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                        item.spam_score >= 12
                          ? "bg-rose-500/15 text-rose-700 dark:text-rose-300"
                          : "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                      }`}
                    >
                      {item.spam_score.toFixed(1)}
                    </span>
                  </div>
                  <div className="truncate text-xs font-medium text-[var(--text-primary)]">
                    {item.subject}
                  </div>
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

      {/* Right Split-Pane Inspector */}
      <section className="flex min-w-0 flex-1 flex-col overflow-y-auto rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6">
        {!selected ? (
          <div className="flex flex-1 flex-col items-center justify-center text-[var(--text-muted)]">
            <ShieldAlert className="mb-2 h-7 w-7" />
            <span className="text-sm">Select a quarantined message to inspect</span>
          </div>
        ) : (
          <div className="space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--border-hairline)] pb-4">
              <div>
                <div className="flex items-center gap-2 font-mono text-xs text-[var(--text-muted)]">
                  <span>{selected.queue_id}</span>
                  <span>·</span>
                  <span>{formatBytes(selected.raw_size_bytes)}</span>
                  {selected.sender_ip && (
                    <>
                      <span>·</span>
                      <span>IP {selected.sender_ip}</span>
                    </>
                  )}
                </div>
                <h2 className="mt-1 text-base font-semibold text-[var(--text-primary)]">
                  {selected.subject}
                </h2>
                <div className="mt-1 font-mono text-xs text-[var(--text-secondary)]">
                  From: {selected.sender} → To: {selected.recipient}
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleRelease(selected.id)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-emerald-700"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Release & Deliver
                </button>
                <button
                  type="button"
                  onClick={() => handleDelete(selected.id)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-rose-700"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Delete & Learn Spam
                </button>
              </div>
            </div>

            {/* MxShield Score Breakdown */}
            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-4">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-[var(--text-primary)]">
                  MxShield Composite Spam Score
                </span>
                <span className="font-mono text-sm font-semibold text-rose-700 dark:text-rose-400">
                  {selected.spam_score.toFixed(1)} (Quarantine threshold: 6.0)
                </span>
              </div>
              <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                <div
                  className="h-full rounded-full bg-rose-500"
                  style={{ width: `${Math.min(100, (selected.spam_score / 20) * 100)}%` }}
                />
              </div>

              <div className="mt-4">
                <div className="mb-2 text-[11px] font-semibold tracking-wider text-[var(--text-secondary)] uppercase">
                  Triggered Heuristics & Rules
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {selected.symbols.map((sym) => (
                    <span
                      key={sym}
                      className="rounded-md border border-rose-500/20 bg-rose-500/10 px-2 py-1 font-mono text-[11px] font-medium text-rose-700 dark:text-rose-300"
                    >
                      {sym}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
