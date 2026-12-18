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
  { key: "mxwire", label: "mxwire", role: "SMTP :25 · :587", version: "v0.1.0", latency: "1.4ms" },
  { key: "mxshield", label: "mxshield", role: "Milter v6 Filter", version: "v0.1.0", latency: "4.2ms" },
  { key: "dovecrate", label: "dovecrate", role: "IMAP · JMAP", version: "v0.1.0", latency: "2.1ms" },
  { key: "davbay", label: "davbay", role: "CalDAV · CardDAV", version: "v0.1.0", latency: "3.0ms" },
  { key: "mailox", label: "mailox", role: "Admin API · ACME", version: "v0.1.0", latency: "0.8ms" },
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
      {/* 1. Compact 5-Engine Live Status Strip */}
      <section className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
        {CORE_ENGINES.map((eng) => {
          const svc = store.services.find((s) => s.name.toLowerCase().includes(eng.key));
          const healthy = !svc || svc.status === "healthy";
          return (
            <div
              key={eng.key}
              className="flex items-center justify-between rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 py-2.5"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span
                    className={`h-2 w-2 shrink-0 rounded-full ${
                      healthy ? "bg-emerald-500" : "bg-amber-500"
                    }`}
                  />
                  <span className="font-mono text-xs font-semibold text-[var(--text-primary)]">
                    {eng.label}
                  </span>
                </div>
                <div className="mt-0.5 truncate text-[11px] text-[var(--text-muted)]">
                  {eng.role}
                </div>
              </div>
              <div className="text-right font-mono text-[11px]">
                <div className="text-emerald-600 dark:text-emerald-400">{eng.latency}</div>
                <div className="text-[10px] text-[var(--text-muted)]">{eng.version}</div>
              </div>
            </div>
          );
        })}
      </section>

      {/* 2. Needs Attention Actionable Strip */}
      <section className="grid grid-cols-1 gap-2.5 md:grid-cols-3">
        <button
          type="button"
          onClick={() => onNavigate("/admin/domains")}
          className="flex items-center justify-between rounded-xl border border-amber-500/25 bg-amber-500/[0.06] px-4 py-3 text-left transition hover:bg-amber-500/[0.1]"
        >
          <div className="flex items-center gap-3 min-w-0">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <div className="min-w-0">
              <div className="text-xs font-semibold text-[var(--text-primary)]">
                {missingDnsCount} DNS records pending verification
              </div>
              <div className="truncate text-[11px] text-[var(--text-secondary)]">
                mailox.dev (MTA-STS) · acme-relay.io (DKIM, DMARC)
              </div>
            </div>
          </div>
          <ArrowRight className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
        </button>

        <button
          type="button"
          onClick={() => onNavigate("/admin/queue")}
          className="flex items-center justify-between rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-3 text-left transition hover:border-[var(--border-strong)]"
        >
          <div className="flex items-center gap-3 min-w-0">
            <Clock className="h-4 w-4 shrink-0 text-amber-500" />
            <div className="min-w-0">
              <div className="text-xs font-semibold text-[var(--text-primary)]">
                {store.mailq.filter((q) => q.queue_state === "deferred").length} deferred messages in mxwire queue
              </div>
              <div className="truncate text-[11px] text-[var(--text-secondary)]">
                Remote greylist & DANE TLSA retry scheduled
              </div>
            </div>
          </div>
          <ArrowRight className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
        </button>

        <button
          type="button"
          onClick={() => onNavigate("/admin/quarantine")}
          className="flex items-center justify-between rounded-xl border border-rose-500/20 bg-rose-500/[0.05] px-4 py-3 text-left transition hover:bg-rose-500/[0.09]"
        >
          <div className="flex items-center gap-3 min-w-0">
            <ShieldAlert className="h-4 w-4 shrink-0 text-rose-500" />
            <div className="min-w-0">
              <div className="text-xs font-semibold text-[var(--text-primary)]">
                {store.quarantine.filter((q) => !q.released).length} messages held in quarantine
              </div>
              <div className="truncate text-[11px] text-[var(--text-secondary)]">
                Review MxShield scores to release or learn spam
              </div>
            </div>
          </div>
          <ArrowRight className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
        </button>
      </section>

      {/* 3. 24h Mail Flow SVG Chart + Summary Metrics */}
      <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">
              24-Hour Mail Flow
            </h2>
            <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
              Hourly SMTP & LMTP disposition across {store.domains.length} active domains
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-5 text-xs">
            <div>
              <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                <span className="h-2 w-2 rounded-full bg-emerald-500" />
                Delivered
              </div>
              <div className="mt-0.5 font-mono text-base font-semibold text-[var(--text-primary)] tabular-nums">
                {totals.delivered.toLocaleString()}{" "}
                <span className="text-xs font-medium text-emerald-600 dark:text-emerald-400">
                  {totals.rate}%
                </span>
              </div>
            </div>
            <div>
              <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                <span className="h-2 w-2 rounded-full bg-amber-500" />
                Deferred
              </div>
              <div className="mt-0.5 font-mono text-base font-semibold text-[var(--text-primary)] tabular-nums">
                {totals.deferred}
              </div>
            </div>
            <div>
              <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                <span className="h-2 w-2 rounded-full bg-orange-500" />
                Quarantined
              </div>
              <div className="mt-0.5 font-mono text-base font-semibold text-[var(--text-primary)] tabular-nums">
                {totals.quarantined}
              </div>
            </div>
            <div>
              <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                <span className="h-2 w-2 rounded-full bg-rose-500" />
                Rejected
              </div>
              <div className="mt-0.5 font-mono text-base font-semibold text-[var(--text-primary)] tabular-nums">
                {totals.rejected}
              </div>
            </div>
          </div>
        </div>

        {/* Interactive Hover Readout */}
        <div className="mt-3 flex h-5 items-center justify-between font-mono text-[11px] text-[var(--text-muted)]">
          {hoveredPoint ? (
            <div className="flex items-center gap-3 text-[var(--text-primary)]">
              <span className="font-semibold">{hoveredPoint.hour} UTC+6</span>
              <span className="text-emerald-600 dark:text-emerald-400">
                Delivered: {hoveredPoint.delivered}
              </span>
              <span className="text-amber-600 dark:text-amber-400">
                Deferred: {hoveredPoint.deferred}
              </span>
              <span className="text-orange-600 dark:text-orange-400">
                Quarantined: {hoveredPoint.quarantined}
              </span>
              <span className="text-rose-600 dark:text-rose-400">
                Rejected: {hoveredPoint.rejected}
              </span>
            </div>
          ) : (
            <span>Hover any hour bar to inspect exact disposition counts</span>
          )}
          <span>Peak: 1,086 msg/hr</span>
        </div>

        {/* Custom Crisp SVG Chart */}
        <div className="mt-2 w-full">
          <svg
            viewBox="0 0 960 175"
            className="h-[175px] w-full overflow-visible"
            role="img"
            aria-label="24 hour mail flow chart"
          >
            {/* Horizontal grid lines */}
            {[0, 0.33, 0.66, 1].map((frac, idx) => {
              const y = 148 - frac * 134;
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
              const hDel = Math.max(3, (pt.delivered / maxBar) * 130);
              const hDef = pt.deferred > 0 ? Math.max(3, ((pt.deferred * 12) / maxBar) * 130) : 0;
              const hRej = pt.rejected > 0 ? Math.max(3, ((pt.rejected * 4) / maxBar) * 130) : 0;
              const baseY = 148;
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
                  <rect
                    x={i * slotW}
                    y={8}
                    width={slotW}
                    height={145}
                    fill="transparent"
                  />
                  {isHover && (
                    <rect
                      x={x - 4}
                      y={10}
                      width={barW + 8}
                      height={138}
                      rx={6}
                      fill="currentColor"
                      className="text-[var(--accent)] opacity-[0.08]"
                    />
                  )}
                  <rect
                    x={x}
                    y={yDel}
                    width={barW}
                    height={hDel}
                    rx={3}
                    fill="#10B981"
                    opacity={isHover ? 1 : 0.85}
                  />
                  {hDef > 0 && (
                    <rect
                      x={x}
                      y={yDef}
                      width={barW}
                      height={hDef}
                      rx={2}
                      fill="#F59E0B"
                    />
                  )}
                  {hRej > 0 && (
                    <rect
                      x={x}
                      y={yRej}
                      width={barW}
                      height={hRej}
                      rx={2}
                      fill="#EF4444"
                    />
                  )}
                  {i % 3 === 0 && (
                    <text
                      x={x + barW / 2}
                      y={168}
                      textAnchor="middle"
                      className="fill-[var(--text-muted)] font-mono text-[10px]"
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

      {/* 4. Live Mail Activity Stream */}
      <section className="overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
        <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-5 py-3.5">
          <div>
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">
              Live Mail Activity Stream
            </h2>
            <p className="text-xs text-[var(--text-secondary)]">
              Recent inbound & outbound SMTP / JMAP / LMTP transactions
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate("/admin/logs")}
            className="text-xs font-medium text-[var(--accent-text)] hover:underline"
          >
            View full logs →
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[11px] font-semibold text-[var(--text-muted)]">
                <th className="px-5 py-2.5">Time</th>
                <th className="px-3 py-2.5">Dir</th>
                <th className="px-3 py-2.5">Envelope (From → To)</th>
                <th className="px-3 py-2.5">Status</th>
                <th className="px-3 py-2.5">Detail</th>
                <th className="px-5 py-2.5 text-right">Latency</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)]">
              {SEED_ACTIVITY_STREAM.map((ev) => (
                <tr key={ev.id} className="hover:bg-[var(--bg-hover)]/50">
                  <td className="whitespace-nowrap px-5 py-2.5 font-mono text-[11px] text-[var(--text-muted)]">
                    {ev.time}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5">
                    <span
                      className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                        ev.direction === "IN"
                          ? "bg-sky-500/10 text-sky-700 dark:text-sky-300"
                          : "bg-indigo-500/10 text-indigo-700 dark:text-indigo-300"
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
                  <td className="px-3 py-2.5 font-mono text-[11.5px] text-[var(--text-primary)]">
                    <span className="text-[var(--text-secondary)]">{ev.from}</span>
                    <span className="mx-1.5 text-[var(--text-muted)]">→</span>
                    <span className="font-medium">{ev.to}</span>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5">
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium capitalize ${
                        ev.status === "delivered"
                          ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
                          : ev.status === "deferred"
                          ? "bg-amber-500/12 text-amber-700 dark:text-amber-300"
                          : "bg-rose-500/12 text-rose-700 dark:text-rose-300"
                      }`}
                    >
                      {ev.status === "delivered" && <CheckCircle2 className="h-3 w-3" />}
                      {ev.status}
                    </span>
                  </td>
                  <td className="max-w-[300px] truncate px-3 py-2.5 text-[11.5px] text-[var(--text-secondary)]">
                    {ev.detail}
                  </td>
                  <td className="whitespace-nowrap px-5 py-2.5 text-right font-mono text-[11px] text-[var(--text-muted)]">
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
