import { useMemo, useState } from "react";
import { CheckCircle2, Copy, Check, Mail, RefreshCw, Search, ShieldAlert, Trash2, X,
  Info,
} from "lucide-react";
import { mailoxApi } from "../../lib/api";
import { formatBytes, formatShortTime } from "../../lib/format";
import type { MailoxStore } from "../../lib/useMailoxData";
import { SectionSkeleton, useConfirm } from "../shared";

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

export function QuarantineView({ store }: { store: MailoxStore }) {
  const confirm = useConfirm();
  const [selectedId, setSelectedId] = useState<string>("");
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [sortBy, setSortBy] = useState<"newest" | "score">("newest");
  const [copiedRaw, setCopiedRaw] = useState(false);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const sorted = [...store.quarantine].sort((a, b) =>
      sortBy === "score"
        ? b.spam_score - a.spam_score
        : b.created_at.localeCompare(a.created_at)
    );
    if (!q) return sorted;
    return sorted.filter((item) =>
      `${item.sender} ${item.recipient} ${item.subject}`.toLowerCase().includes(q)
    );
  }, [store.quarantine, search, sortBy]);

  const selected = filtered.find((q) => q.id === selectedId) ?? filtered[0] ?? null;

  const handleRelease = async (id: string) => {
    if (busy) return;
    if (!(await confirm({ title: "Release this message?", message: "It will be delivered to the recipient.", confirmLabel: "Release" }))) return;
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
    if (!(await confirm({ title: "Permanently delete this quarantined message?", confirmLabel: "Delete", danger: true }))) return;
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
    <div className="flex w-full min-w-0 flex-col gap-3 sm:gap-4 lg:h-full lg:flex-row">
      <aside className="mx-card flex w-full shrink-0 flex-col overflow-hidden lg:w-[360px]">
        <div className="flex items-center justify-between gap-2 border-b border-[var(--border-hairline)] px-3.5 py-2.5">
          <span className="flex items-center text-xs font-semibold text-[var(--text-primary)]">
            Held ({store.quarantine.length})
            <InfoTip label="About quarantine" text="Release delivers a held message; Delete removes it permanently. Digest emails recipients a summary of their held messages." />
          </span>
          <div className="flex items-center gap-1.5">
            <button type="button" onClick={() => void handleRefresh()} disabled={busy} className="mx-btn mx-btn-outline min-h-10 px-2.5 py-1.5 text-[11px]">
              <RefreshCw className={`h-3 w-3 ${busy ? "animate-spin" : ""}`} />
              Refresh
            </button>
            <button type="button" onClick={() => void handleDigest()} disabled={busy || store.quarantine.length === 0} title={store.quarantine.length === 0 ? "Nothing held" : undefined} className="mx-btn mx-btn-outline min-h-10 px-2.5 py-1.5 text-[11px]">
              <Mail className="h-3 w-3" />
              Digest
            </button>
          </div>
        </div>
        <div className="relative border-b border-[var(--border-hairline)] p-2.5">
          <Search className="pointer-events-none absolute top-1/2 left-5 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search…" aria-label="Search quarantine" className="mx-input min-h-10 pr-10 pl-8 text-xs" />
          {search && (
            <button type="button" onClick={() => setSearch("")} aria-label="Clear search" className="absolute top-1/2 right-2.5 inline-flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)]"><X className="h-3.5 w-3.5" /></button>
          )}
          <select aria-label="Sort quarantine" value={sortBy} onChange={(e) => setSortBy(e.target.value as "newest" | "score")} className="mx-input mt-2 min-h-10 text-xs">
            <option value="newest">Sort: newest first</option>
            <option value="score">Sort: highest spam score</option>
          </select>
        </div>

        <div className="max-h-80 divide-y divide-[var(--border-hairline)] overflow-y-auto lg:max-h-none lg:flex-1">
          {store.loading && store.quarantine.length === 0 ? (
            <div className="p-3"><SectionSkeleton rows={4} label="Loading quarantine" /></div>
          ) : filtered.length === 0 ? (
            <div className="px-3 py-6 text-center text-xs text-[var(--text-muted)]">
              {store.quarantine.length === 0 ? (
                "Quarantine is empty."
              ) : (
                <>
                  <span className="block">No held messages match.</span>
                  <button type="button" onClick={() => setSearch("")} className="mx-btn mx-btn-outline mt-3">
                    Clear search
                  </button>
                </>
              )}
            </div>
          ) : (
            filtered.map((item) => {
              const active = selected?.id === item.id;
              return (
                <button key={item.id} type="button" aria-current={active ? "true" : undefined} aria-label={`${item.subject || "(no subject)"} from ${item.sender}, spam score ${item.spam_score.toFixed(1)}`} onClick={() => setSelectedId(item.id)} className={`relative flex w-full flex-col gap-1 px-3.5 py-3 text-left transition ${active ? "bg-[var(--accent-soft)]" : "hover:bg-[var(--bg-hover)]"}`}>
                  {active && <span className="absolute top-0 bottom-0 left-0 w-[2.5px] bg-[var(--accent)]" />}
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-mono text-[11.5px] font-semibold text-[var(--text-primary)]">{item.sender}</span>
                    <span className={`shrink-0 rounded-full px-1.5 py-0.5 font-mono text-[10px] font-semibold ${item.spam_score >= 12 ? "bg-error-500/10 text-rose-700 dark:text-rose-300" : "bg-amber-500/10 text-amber-700 dark:text-amber-300"}`}>
                      {item.spam_score.toFixed(1)}
                    </span>
                  </div>
                  <div className="truncate text-xs font-medium text-[var(--text-primary)]">{item.subject || "(no subject)"}</div>
                  <div className="flex items-center justify-between font-mono text-[10.5px] text-[var(--text-muted)]">
                    <span className="min-w-0 truncate">→ {item.recipient}</span>
                    <span>{formatShortTime(item.created_at)}</span>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </aside>

      <section className="flex min-w-0 flex-1 flex-col mx-card p-3.5 sm:p-4 lg:overflow-y-auto">
        {store.loading && store.quarantine.length === 0 ? (
          <SectionSkeleton rows={5} label="Loading message" />
        ) : !selected ? (
          <div className="flex flex-1 flex-col items-center justify-center text-[var(--text-muted)]">
            <ShieldAlert className="mb-2 h-7 w-7" />
            <span className="text-sm">{store.quarantine.length === 0 ? "Quarantine is empty" : "Select a message"}</span>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border-hairline)] pb-3">
              <div>
                <div className="flex flex-wrap items-center gap-2 font-mono text-xs text-[var(--text-muted)]">
                  <span>{selected.queue_id}</span>
                  <span>·</span>
                  <span>{formatBytes(selected.raw_size_bytes)}</span>
                  {selected.sender_ip && (<><span>·</span><span>IP {selected.sender_ip}</span></>)}
                  {selected.action && (<><span>·</span><span>action: {selected.action}</span></>)}
                  {selected.released && <span className="rounded-full bg-success-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">Released</span>}
                </div>
                <h2 className="mt-1 text-base font-semibold break-words text-[var(--text-primary)]">{selected.subject || "(no subject)"}</h2>
                <div className="mt-1 font-mono text-xs break-all text-[var(--text-secondary)]">
                  From: {selected.sender} → To: {selected.recipient}
                </div>
              </div>
              <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
                <button type="button" onClick={() => void handleRelease(selected.id)} disabled={busy || selected.released} className="mx-btn flex-1 bg-success-500 text-white hover:bg-success-600 sm:flex-none">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Release
                </button>
                <button type="button" onClick={() => void handleDelete(selected.id)} disabled={busy} className="mx-btn flex-1 bg-error-500 text-white hover:opacity-90 sm:flex-none">
                  <Trash2 className="h-3.5 w-3.5" />
                  Delete
                </button>
              </div>
            </div>

            <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3.5">
              <div className="flex items-center justify-between text-xs">
                <span className="flex items-center font-semibold text-[var(--text-primary)]">Spam score<InfoTip label="About spam score" text="Higher means more likely spam. Triggered rules below show what raised the score. Release delivers the message; Delete removes it permanently." /></span>
                <span className="font-mono text-sm font-semibold text-rose-700 dark:text-rose-400">{selected.spam_score.toFixed(1)}</span>
              </div>
              <div role="progressbar" aria-label={`Spam score ${selected.spam_score.toFixed(1)} of 20`} aria-valuenow={Math.round(selected.spam_score)} aria-valuemin={0} aria-valuemax={20} className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                <div className="h-full rounded-full bg-error-500" style={{ width: `${Math.min(100, Math.max(0, (selected.spam_score / 20) * 100))}%` }} />
              </div>
              <div className="mt-3">
                <div className="mb-2 text-[11px] font-semibold tracking-wider text-[var(--text-secondary)] uppercase">Triggered rules</div>
                {selected.symbols.length === 0 ? (
                  <div className="text-xs text-[var(--text-muted)]">No rules reported.</div>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {selected.symbols.map((sym) => (
                      <span key={sym} className="rounded-md border border-error-500/20 bg-error-500/10 px-2 py-1 font-mono text-[11px] font-medium text-rose-700 dark:text-rose-300">{sym}</span>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div>
              <div className="mb-2 flex items-center justify-between">
                <span className="text-[11px] font-semibold tracking-wider text-[var(--text-secondary)] uppercase">Raw message</span>
                {selected.raw_message && (
                  <button type="button" onClick={() => { void navigator.clipboard?.writeText(selected.raw_message ?? "").then(() => { setCopiedRaw(true); window.setTimeout(() => setCopiedRaw(false), 1500); }).catch(() => store.notify("Copy failed", "error")); }} className="-my-2 inline-flex min-h-10 items-center gap-1 rounded-lg px-2 text-[11px] font-medium text-[var(--accent-text)] hover:bg-[var(--bg-hover)]">
                    {copiedRaw ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}{copiedRaw ? "Copied" : "Copy raw"}
                  </button>
                )}
              </div>
              {selected.raw_message ? (
                <pre tabIndex={0} aria-label="Raw message source" className="max-h-[480px] overflow-auto rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3.5 font-mono text-[11px] whitespace-pre-wrap break-all text-[var(--text-primary)]">{selected.raw_message}</pre>
              ) : (
                <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3.5 text-xs text-[var(--text-muted)]">
                  No raw message.
                </div>
              )}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
