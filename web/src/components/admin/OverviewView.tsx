import { useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  ShieldAlert,
} from "lucide-react";
import { SEED_ACTIVITY_STREAM, SEED_MAIL_FLOW_24H } from "../../lib/seedData";
import type { MailoxStore } from "../../lib/useMailoxData";

interface OverviewViewProps {
  store: MailoxStore;
  onNavigate: (path: string) => void;
}

const CORE_ENGINES = [
  { key: "mxwire", role: "SMTP", name: "mxwire", latency: "1.4ms" },
  { key: "mxshield", role: "Filter", name: "mxshield", latency: "4.2ms" },
  { key: "dovecrate", role: "IMAP", name: "dovecrate", latency: "2.1ms" },
  { key: "davbay", role: "DAV", name: "davbay", latency: "3.0ms" },
  { key: "mailox", role: "API", name: "mailox", latency: "0.8ms" },
];

export function OverviewView({ store, onNavigate }: OverviewViewProps) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const totals = useMemo(() => {
    const delivered = SEED_MAIL_FLOW_24H.reduce((s, p) => s + p.delivered, 0);
    const deferred = SEED_MAIL_FLOW_24H.reduce((s, p) => s + p.deferred, 0);
    const quarantined = SEED_MAIL_FLOW_24H.reduce((s, p) => s + p.quarantined, 0);
    const rejected = SEED_MAIL_FLOW_24H.reduce((s, p) => s + p.rejected, 0);
    const total = delivered + deferred + quarantined + rejected;
    const rate = total > 0 ? ((delivered / total) * 100).toFixed(1) : "100.0";
    return { delivered, deferred, quarantined, rejected, rate };
  }, []);

  const missingDnsCount = useMemo(() => {
    let missing = 0;
    for (const checks of Object.values(store.dnsChecks)) {
      missing += checks.filter((c) => c.status !== "verified").length;
    }
    return missing;
  }, [store.dnsChecks]);

  const deferredCount = store.mailq.filter((q) => q.queue_state === "deferred").length;
  const quarantineCount = store.quarantine.filter((q) => !q.released).length;

  const maxBar = useMemo(
    () =>
      Math.max(
        ...SEED_MAIL_FLOW_24H.map(
          (p) => p.delivered + p.deferred * 12 + p.quarantined * 16 + p.rejected * 4
        )
      ),
    []
  );

  const hoveredPoint = hoveredIdx !== null ? SEED_MAIL_FLOW_24H[hoveredIdx] : null;

  return (
    <div className="mx-auto max-w-[1320px] space-y-5">
      {/* 1. Compact 5-Engine Status Strip */}
      <section className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {CORE_ENGINES.map((eng) => {
          const svc = store.services.find((s) => s.name.toLowerCase().includes(eng.key));
          const healthy = !svc || svc.status === "healthy";
          return (
            <div
              key={eng.key}
              className="flex items-center justify-between rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 py-3"
            >
              <div className="flex min-w-0 items-center gap-2">
                <span
                  className={`h-2 w-2 shrink-0 rounded-full ${
                    healthy ? "bg-emerald-500" : "bg-amber-500"
                  }`}
                />
                <span className="truncate text-[13px] font-semibold text-[var(--text-primary)]">
                  {eng.role}
                </span>
                <span className="truncate font-mono text-xs text-[var(--text-muted)]">
                  · {eng.name}
                </span>
              </div>
              <span className="shrink-0 font-mono text-xs font-semibold text-emerald-700 tabular-nums dark:text-emerald-400">
                {eng.latency}
              </span>
            </div>
          );
        })}
      </section>

      {/* 2. Needs Attention — Clean Single-Line Action Strip */}
      <section className="grid grid-cols-1 gap-3 md:grid-cols-3">
        <button
          type="button"
          onClick={() => onNavigate("/admin/domains")}
          className="flex items-center justify-between rounded-xl border border-amber-300/80 bg-amber-50/80 px-4 py-3 text-left transition hover:bg-amber-100/70 dark:border-amber-500/30 dark:bg-amber-500/10 dark:hover:bg-amber-500/15"
        >
          <span className="flex min-w-0 items-center gap-2.5">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" />
            <span className="truncate text-[13px] font-semibold text-[var(--text-primary)]">
              {missingDnsCount} DNS {missingDnsCount === 1 ? "record" : "records"} pending
            </span>
          </span>
          <ArrowRight className="h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" />
        </button>

        <button
          type="button"
          onClick={() => onNavigate("/admin/queue")}
          className="flex items-center justify-between rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-3 text-left transition hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)]/40"
        >
          <span className="flex min-w-0 items-center gap-2.5">
            <Clock className="h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" />
            <span className="truncate text-[13px] font-semibold text-[var(--text-primary)]">
              {deferredCount} deferred in queue
            </span>
          </span>
          <ArrowRight className="h-4 w-4 shrink-0 text-[var(--text-secondary)]" />
        </button>

        <button
          type="button"
          onClick={() => onNavigate("/admin/quarantine")}
          className="flex items-center justify-between rounded-xl border border-rose-300/80 bg-rose-50/75 px-4 py-3 text-left transition hover:bg-rose-100/70 dark:border-rose-500/30 dark:bg-rose-500/10 dark:hover:bg-rose-500/15"
        >
          <span className="flex min-w-0 items-center gap-2.5">
            <ShieldAlert className="h-4 w-4 shrink-0 text-rose-700 dark:text-rose-400" />
            <span className="truncate text-[13px] font-semibold text-[var(--text-primary)]">
              {quarantineCount} in quarantine
            </span>
          </span>
          <ArrowRight className="h-4 w-4 shrink-0 text-rose-700 dark:text-rose-400" />
        </button>
      </section>

      {/* 3. Mail Flow (24h) */}
      <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">Mail Flow</h2>
            <span className="rounded-md bg-[var(--bg-subtle)] px-2 py-0.5 font-mono text-[11px] font-semibold text-[var(--text-secondary)]">
              24h
            </span>
            {hoveredPoint && (
              <div className="ml-2 flex items-center gap-3 font-mono text-xs text-[var(--text-primary)]">
                <span className="font-semibold">{hoveredPoint.hour}</span>
                <span className="text-emerald-700 dark:text-emerald-400">
                  {hoveredPoint.delivered} del
                </span>
                <span className="text-amber-700 dark:text-amber-400">
                  {hoveredPoint.deferred} def
                </span>
                <span className="text-rose-700 dark:text-rose-400">
                  {hoveredPoint.rejected} rej
                </span>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-6">
            <div>
              <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)]">
                <span className="h-2 w-2 rounded-full bg-emerald-500" />
                Delivered
              </div>
              <div className="mt-0.5 font-mono text-base font-semibold text-[var(--text-primary)] tabular-nums">
                {totals.delivered.toLocaleString()}{" "}
                <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                  {totals.rate}%
                </span>
              </div>
            </div>
            <div>
              <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)]">
                <span className="h-2 w-2 rounded-full bg-amber-500" />
                Deferred
              </div>
              <div className="mt-0.5 font-mono text-base font-semibold text-[var(--text-primary)] tabular-nums">
                {totals.deferred}
              </div>
            </div>
            <div>
              <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)]">
                <span className="h-2 w-2 rounded-full bg-orange-500" />
                Quarantined
              </div>
              <div className="mt-0.5 font-mono text-base font-semibold text-[var(--text-primary)] tabular-nums">
                {totals.quarantined}
              </div>
            </div>
            <div>
              <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)]">
                <span className="h-2 w-2 rounded-full bg-rose-500" />
                Rejected
              </div>
              <div className="mt-0.5 font-mono text-base font-semibold text-[var(--text-primary)] tabular-nums">
                {totals.rejected}
              </div>
            </div>
          </div>
        </div>

        {/* Crisp SVG Chart */}
        <div className="mt-5 w-full">
          <svg
            viewBox="0 0 960 172"
            className="h-[172px] w-full overflow-visible"
            role="img"
            aria-label="24 hour mail flow chart"
          >
            {[0, 0.33, 0.66, 1].map((frac, idx) => {
              const y = 144 - frac * 130;
              return (
                <line
                  key={idx}
                  x1="0"
                  y1={y}
                  x2="960"
                  y2={y}
                  stroke="currentColor"
                  className="text-[var(--border-hairline)]"
                  strokeDasharray={idx === 0 ? undefined : "3 3"}
                  strokeWidth="1"
                />
              );
            })}

            {SEED_MAIL_FLOW_24H.map((pt, i) => {
              const slotW = 960 / 24;
              const barW = 24;
              const x = i * slotW + (slotW - barW) / 2;
              const hDel = Math.max(3, (pt.delivered / maxBar) * 126);
              const hDef = pt.deferred > 0 ? Math.max(3, ((pt.deferred * 12) / maxBar) * 126) : 0;
              const hRej = pt.rejected > 0 ? Math.max(3, ((pt.rejected * 4) / maxBar) * 126) : 0;
              const baseY = 144;
              const yDel = baseY - hDel;
              const yDef = yDel - hDef;
              const yRej = yDef - hRej;
              const isHover = hoveredIdx === i;

              return (
                <g
                  key={pt.hour}
                  onMouseEnter={() => setHoveredIdx(i)}
                  onMouseLeave={() => setHoveredIdx(null)}
                  className="cursor-pointer"
                >
                  <rect x={i * slotW} y={6} width={slotW} height={142} fill="transparent" />
                  {isHover && (
                    <rect
                      x={x - 4}
                      y={8}
                      width={barW + 8}
                      height={136}
                      rx={6}
                      fill="currentColor"
                      className="text-[var(--accent)] opacity-[0.1]"
                    />
                  )}
                  <rect
                    x={x}
                    y={yDel}
                    width={barW}
                    height={hDel}
                    rx={3}
                    fill="#10B981"
                    opacity={isHover ? 1 : 0.9}
                  />
                  {hDef > 0 && (
                    <rect x={x} y={yDef} width={barW} height={hDef} rx={2} fill="#F59E0B" />
                  )}
                  {hRej > 0 && (
                    <rect x={x} y={yRej} width={barW} height={hRej} rx={2} fill="#EF4444" />
                  )}
                  {i % 3 === 0 && (
                    <text
                      x={x + barW / 2}
                      y={165}
                      textAnchor="middle"
                      className="fill-[var(--text-secondary)] font-mono text-[11px] font-medium"
                    >
                      {pt.hour}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
        </div>
      </section>

      {/* 4. Recent Activity */}
      <section className="overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
        <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-5 py-3.5">
          <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">Recent Activity</h2>
          <button
            type="button"
            onClick={() => onNavigate("/admin/logs")}
            className="text-xs font-semibold text-[var(--accent-text)] hover:underline"
          >
            View all →
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-[13px]">
            <thead>
              <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[11px] font-semibold tracking-wider text-[var(--text-secondary)] uppercase">
                <th className="px-5 py-2.5">Time</th>
                <th className="px-3 py-2.5">Protocol</th>
                <th className="px-3 py-2.5">From → To</th>
                <th className="px-3 py-2.5">Status</th>
                <th className="px-3 py-2.5">Detail</th>
                <th className="px-5 py-2.5 text-right">Latency</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)]">
              {SEED_ACTIVITY_STREAM.map((ev) => (
                <tr key={ev.id} className="transition-colors hover:bg-[var(--bg-hover)]/50">
                  <td className="whitespace-nowrap px-5 py-2.5 font-mono text-xs text-[var(--text-secondary)]">
                    {ev.time}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5">
                    <span
                      className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-mono text-[11px] font-semibold ${
                        ev.direction === "IN"
                          ? "bg-sky-100 text-sky-800 dark:bg-sky-500/15 dark:text-sky-300"
                          : "bg-indigo-100 text-indigo-800 dark:bg-indigo-500/15 dark:text-indigo-300"
                      }`}
                    >
                      {ev.direction === "IN" ? (
                        <ArrowDownLeft className="h-3 w-3" />
                      ) : (
                        <ArrowUpRight className="h-3 w-3" />
                      )}
                      {ev.protocol}
                    </span>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 font-mono text-xs text-[var(--text-primary)]">
                    <span className="text-[var(--text-secondary)]">{ev.from}</span>
                    <span className="mx-1.5 text-[var(--text-muted)]">→</span>
                    <span className="font-semibold">{ev.to}</span>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5">
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11.5px] font-semibold capitalize ${
                        ev.status === "delivered"
                          ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300"
                          : ev.status === "deferred"
                          ? "bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300"
                          : "bg-rose-100 text-rose-800 dark:bg-rose-500/15 dark:text-rose-300"
                      }`}
                    >
                      {ev.status === "delivered" && <CheckCircle2 className="h-3 w-3" />}
                      {ev.status}
                    </span>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-xs font-medium text-[var(--text-secondary)]">
                    {ev.detail}
                  </td>
                  <td className="whitespace-nowrap px-5 py-2.5 text-right font-mono text-xs font-medium text-[var(--text-secondary)] tabular-nums">
                    {ev.latencyMs}ms
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
