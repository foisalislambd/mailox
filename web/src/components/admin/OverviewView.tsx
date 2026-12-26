import { useMemo, useState } from "react";
import {
  AlertCircle,
  ArrowRight,
  Ban,
  CheckCircle2,
  ChevronRight,
  Clock,
  Globe,
  HardDrive,
  Inbox,
  Info,
  Layers,
  Mail,
  Network,
  Plus,
  Route,
  Send,
  ShieldAlert,
  Users,
  Wand2,
} from "lucide-react";
import type { MailoxStore } from "../../lib/useMailoxData";
import { avatarColorClass, formatBytes, getInitials } from "../../lib/format";
import { SetupWizard } from "./SetupWizard";

interface OverviewViewProps {
  store: MailoxStore;
  onNavigate: (path: string) => void;
}

function fmtTime(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

function InfoTip({ label, text }: { label: string; text: string }) {
  return (
    <span className="mx-tip">
      <button
        type="button"
        aria-label={label}
        className="-my-2 -mx-1 flex h-10 w-10 items-center justify-center rounded-full text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
      >
        <Info className="h-3.5 w-3.5" />
      </button>
      <span role="tooltip" className="mx-tip-bubble">
        {text}
      </span>
    </span>
  );
}

/**
 * Real per-day counts for the last `days` days (oldest first), bucketed from
 * actual record timestamps. Records outside the window or with unparseable
 * timestamps are not counted.
 */
function bucketByDay(timestamps: (string | null | undefined)[], days = 14): { label: string; count: number }[] {
  const buckets: { label: string; count: number; key: string }[] = [];
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(d.getDate() - i);
    buckets.push({
      key: d.toDateString(),
      label: d.toLocaleDateString([], { month: "short", day: "numeric" }),
      count: 0,
    });
  }
  const byKey = new Map(buckets.map((b) => [b.key, b]));
  for (const ts of timestamps) {
    if (!ts) continue;
    const d = new Date(ts);
    if (Number.isNaN(d.getTime())) continue;
    d.setHours(0, 0, 0, 0);
    const bucket = byKey.get(d.toDateString());
    if (bucket) bucket.count += 1;
  }
  return buckets.map(({ label, count }) => ({ label, count }));
}

/** Tiny sparkline from real daily counts; caller omits it when all zero. */
function Sparkline({ values, label }: { values: number[]; label: string }) {
  const max = Math.max(...values, 1);
  const w = 72;
  const h = 28;
  const step = values.length > 1 ? w / (values.length - 1) : w;
  const points = values
    .map((v, i) => `${(i * step).toFixed(1)},${(h - 2 - (v / max) * (h - 5)).toFixed(1)}`)
    .join(" ");
  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      className="pointer-events-none absolute right-4 bottom-4 h-7 w-[72px] opacity-80"
      role="img"
      aria-label={label}
      preserveAspectRatio="none"
    >
      <title>{label}</title>
      <polygon points={`0,${h} ${points} ${w},${h}`} fill="var(--accent-soft)" />
      <polyline
        points={points}
        fill="none"
        stroke="var(--accent)"
        strokeWidth="1.8"
        strokeLinejoin="round"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

const cardCls = "mx-card rounded-[13px]";
const panelHeadCls =
  "flex items-center justify-between gap-2 border-b border-[var(--border-hairline)] px-4 py-2 sm:px-5";
const panelTitleCls = "flex items-center gap-1.5 text-sm font-semibold text-[var(--text-primary)]";

export function OverviewView({ store, onNavigate }: OverviewViewProps) {
  const [wizardStep, setWizardStep] = useState<number | null>(null);
  const heldQuarantine = useMemo(() => store.quarantine.filter((q) => !q.released), [store.quarantine]);
  const quarantineCount = heldQuarantine.length;
  const deferredCount = store.mailq.filter((q) => q.queue_state === "deferred").length;
  const initialLoading = store.loading && !store.liveConnected;

  // DNS pending count only when real DNS checks have been loaded.
  const dnsLoaded = Object.keys(store.dnsChecks).length > 0;
  const missingDnsCount = useMemo(() => {
    let missing = 0;
    for (const checks of Object.values(store.dnsChecks)) {
      missing += checks.filter((c) => c.status !== "verified").length;
    }
    return missing;
  }, [store.dnsChecks]);
  const firstPendingDomain = useMemo(
    () =>
      store.domains.find((d) =>
        (store.dnsChecks[d.domain] ?? []).some((c) => c.status !== "verified"),
      )?.domain,
    [store.domains, store.dnsChecks],
  );

  const unhealthyCount = store.services.filter((s) => s.status !== "healthy").length;
  const allHealthy = store.services.length > 0 && unhealthyCount === 0;

  // Sparklines: real "created per day, last 14 days" from record timestamps.
  // There is no received/sent-today metric in the store, so the four stat
  // cards show real current counts instead of the design's demo traffic.
  const spark = useMemo(
    () => ({
      domains: bucketByDay(store.domains.map((d) => d.created_at)).map((b) => b.count),
      mailboxes: bucketByDay(store.mailboxes.map((m) => m.created_at)).map((b) => b.count),
      queue: bucketByDay(store.mailq.map((q) => q.created_at)).map((b) => b.count),
      quarantine: bucketByDay(heldQuarantine.map((q) => q.created_at)).map((b) => b.count),
    }),
    [store.domains, store.mailboxes, store.mailq, heldQuarantine],
  );

  const stats: {
    label: string;
    value: number;
    hint: string;
    icon: typeof Globe;
    path: string;
    sparkValues: number[];
    sparkLabel: string;
  }[] = [
    {
      label: "Domains",
      value: store.domains.length,
      hint: `${store.domains.filter((d) => d.active).length} active`,
      icon: Globe,
      path: "/admin/domains",
      sparkValues: spark.domains,
      sparkLabel: "Domains created per day, last 14 days",
    },
    {
      label: "Mailboxes",
      value: store.mailboxes.length,
      hint: `${store.mailboxes.filter((m) => m.active).length} active`,
      icon: Users,
      path: "/admin/mailboxes",
      sparkValues: spark.mailboxes,
      sparkLabel: "Mailboxes created per day, last 14 days",
    },
    {
      label: "Mail queue",
      value: store.mailq.length,
      hint: deferredCount > 0 ? `${deferredCount} deferred` : "none deferred",
      icon: Layers,
      path: "/admin/queue",
      sparkValues: spark.queue,
      sparkLabel: "Queued messages by day queued, last 14 days",
    },
    {
      label: "Quarantine",
      value: quarantineCount,
      hint: "held messages",
      icon: ShieldAlert,
      path: "/admin/quarantine",
      sparkValues: spark.quarantine,
      sparkLabel: "Held messages per day, last 14 days",
    },
  ];

  const secondaryCounts = [
    {
      label: "Aliases",
      value: store.aliases.length,
      hint: `${store.aliases.filter((a) => a.active).length} active`,
      icon: Route,
      path: "/admin/aliases",
    },
    {
      label: "IP bans",
      value: store.bans.length,
      hint: "banned now",
      icon: Ban,
      path: "/admin/antispam",
    },
  ];

  // Activity chart: real audit-log entries per day (latest 50 loaded).
  const activity = useMemo(
    () => bucketByDay(store.auditLogs.map((e) => e.created_at)),
    [store.auditLogs],
  );
  const activityMax = Math.max(...activity.map((b) => b.count), 0);
  const activityTotal = activity.reduce((sum, b) => sum + b.count, 0);

  // Storage donut: real mailbox usage vs assigned quota. There is no
  // system-disk/backup usage in the store, so those design rows are omitted.
  const storageUsed = store.mailboxes.reduce((sum, m) => sum + (m.used_bytes || 0), 0);
  const storageQuota = store.mailboxes.reduce((sum, m) => sum + (m.quota_bytes || 0), 0);
  const storagePct = storageQuota > 0 ? Math.min(100, (storageUsed / storageQuota) * 100) : 0;
  const storagePctLabel =
    storageQuota <= 0 ? "—" : storageUsed > 0 && storagePct < 1 ? "<1%" : `${Math.round(storagePct)}%`;

  const isEmptyInstall =
    !store.loading &&
    store.liveConnected &&
    store.domains.length === 0 &&
    store.mailboxes.length === 0;

  const dnsAllOk = dnsLoaded && store.domains.length > 0 && missingDnsCount === 0;
  const setupSteps = [
    { label: "Add a domain", done: store.domains.length > 0, path: "/admin/domains" },
    { label: "Publish DNS records", done: dnsAllOk, path: "/admin/dns" },
    { label: "Create a mailbox", done: store.mailboxes.length > 0, path: "/admin/mailboxes" },
  ];
  const setupDone = setupSteps.filter((s) => s.done).length;
  const setupComplete = setupDone === setupSteps.length;

  const attentionBtn =
    "flex min-h-[52px] flex-1 items-center justify-between gap-2 rounded-[13px] border px-4 py-3 text-left transition hover:border-[var(--border-strong)] sm:min-w-[240px]";

  return (
    <div className="mx-auto max-w-[1320px] space-y-3 sm:space-y-4">
      {/* Head: health pill / DNS attention alert + quick actions */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2.5">
        <h2 className="text-xl font-semibold tracking-tight text-[var(--text-primary)]">Dashboard</h2>
        {dnsLoaded && missingDnsCount > 0 ? (
          <button
            type="button"
            onClick={() =>
              onNavigate(
                firstPendingDomain
                  ? `/admin/dns/${encodeURIComponent(firstPendingDomain)}`
                  : "/admin/dns",
              )
            }
            className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-amber-300/80 bg-amber-50/80 px-3 text-[13px] font-semibold text-amber-800 transition hover:bg-amber-100/70 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300 dark:hover:bg-amber-500/15"
          >
            <AlertCircle className="h-4 w-4 shrink-0" />
            DNS needs attention
            <span className="font-medium opacity-80">
              · {missingDnsCount} {missingDnsCount === 1 ? "record" : "records"} pending
            </span>
          </button>
        ) : store.loading && !store.liveConnected ? (
          <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[var(--text-muted)]">
            <span className="h-2 w-2 animate-pulse rounded-full bg-amber-500" />
            Connecting…
          </span>
        ) : !store.liveConnected ? (
          <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-rose-700 dark:text-rose-400">
            <span className="h-2 w-2 rounded-full bg-rose-500" />
            API not connected
          </span>
        ) : unhealthyCount > 0 ? (
          <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-amber-700 dark:text-amber-400">
            <span className="h-2 w-2 rounded-full bg-amber-500" />
            {unhealthyCount} {unhealthyCount === 1 ? "service" : "services"} not healthy
          </span>
        ) : (
          <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-emerald-700 dark:text-emerald-400">
            <span className="h-2 w-2 rounded-full bg-emerald-500 shadow-[0_0_0_3px_rgba(16,185,129,0.18)]" />
            {allHealthy ? "All systems operational" : "API connected"}
          </span>
        )}

        <div className="ms-auto flex flex-wrap gap-2">
          <button type="button" onClick={() => setWizardStep(0)} className="mx-btn mx-btn-ghost">
            <Wand2 className="h-4 w-4" /> Set up mail
          </button>
          <button type="button" onClick={() => onNavigate("/admin/domains")} className="mx-btn mx-btn-outline">
            <Globe className="h-4 w-4" /> Add domain
          </button>
          <button
            type="button"
            onClick={() => setWizardStep(3)}
            disabled={store.mailboxes.length === 0}
            title={store.mailboxes.length === 0 ? "Create a mailbox first" : undefined}
            className="mx-btn mx-btn-outline"
          >
            <Send className="h-4 w-4" /> Send test mail
          </button>
          <button
            type="button"
            onClick={() => onNavigate("/admin/mailboxes")}
            disabled={store.domains.length === 0}
            title={store.domains.length === 0 ? "Add a domain first" : undefined}
            className="mx-btn mx-btn-primary"
          >
            <Plus className="h-4 w-4" /> Add mailbox
          </button>
        </div>
      </div>

      {/* Setup progress — until domain + DNS + mailbox are all in place */}
      {!store.loading && !setupComplete && (
        <section className={`${cardCls} p-4 sm:p-5`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="flex items-center gap-1 text-sm font-semibold text-[var(--text-primary)]">
              {isEmptyInstall ? "Get started" : "Finish setup"}
              <InfoTip
                label="Setup help"
                text="Mail flows once a domain exists, its DNS records (MX, SPF, DKIM, DMARC) are published, and a mailbox is created."
              />
            </h3>
            <span className="text-xs font-medium text-[var(--text-muted)]">
              {setupDone} of {setupSteps.length} done
            </span>
          </div>
          <div
            role="progressbar"
            aria-label={`Setup ${setupDone} of ${setupSteps.length} done`}
            aria-valuenow={setupDone}
            aria-valuemin={0}
            aria-valuemax={setupSteps.length}
            className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]"
          >
            <div
              className="h-full rounded-full bg-[var(--accent)] transition-all"
              style={{ width: `${(setupDone / setupSteps.length) * 100}%` }}
            />
          </div>
          <ol className="mt-3 space-y-1.5">
            {setupSteps.map((s, i) => (
              <li key={s.label} className="flex items-center gap-2.5 text-[13px]">
                {s.done ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                ) : (
                  <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-[var(--border-strong)] text-[10px] font-semibold text-[var(--text-muted)]">
                    {i + 1}
                  </span>
                )}
                <span className={s.done ? "text-[var(--text-muted)] line-through" : "font-medium text-[var(--text-primary)]"}>
                  {s.label}
                </span>
                {!s.done && (
                  <button
                    type="button"
                    onClick={() => setWizardStep(i)}
                    className="ml-auto inline-flex min-h-10 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-[var(--accent-text)] transition-colors hover:bg-[var(--bg-hover)]"
                  >
                    Do it <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                )}
              </li>
            ))}
          </ol>
        </section>
      )}

      {/* Stat cards — real current counts from the API-backed store */}
      <section aria-label="Counts" className="grid grid-cols-2 gap-2.5 sm:gap-3 lg:grid-cols-4">
        {stats.map((item) => {
          const Icon = item.icon;
          const showSpark = !initialLoading && item.sparkValues.some((v) => v > 0);
          return (
            <button
              key={item.label}
              type="button"
              onClick={() => onNavigate(item.path)}
              aria-label={`${item.label}: ${item.value}. Open ${item.label}`}
              className={`${cardCls} group relative min-w-0 overflow-hidden p-4 text-left transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-canvas)] sm:p-[18px]`}
            >
              <span className="flex items-center gap-2.5 text-[13px] font-medium text-[var(--text-secondary)]">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent-text)]">
                  <Icon className="h-4 w-4" />
                </span>
                <span className="truncate">{item.label}</span>
                <ArrowRight className="ml-auto h-3.5 w-3.5 shrink-0 text-[var(--text-muted)] opacity-0 transition group-hover:opacity-100" />
              </span>
              {initialLoading ? (
                <span className="mx-skeleton mt-3 block h-8 w-14" aria-hidden="true" />
              ) : (
                <span className="mt-2.5 block text-[28px] leading-none font-semibold tracking-tight text-[var(--text-primary)] tabular-nums">
                  {item.value.toLocaleString()}
                </span>
              )}
              <span className="mt-1.5 block truncate text-xs text-[var(--text-muted)]">
                {initialLoading ? "Loading…" : item.hint}
              </span>
              {showSpark && <Sparkline values={item.sparkValues} label={item.sparkLabel} />}
            </button>
          );
        })}
      </section>

      {/* Secondary real counts kept from the previous overview */}
      <section aria-label="More counts" className="grid grid-cols-2 gap-2.5 sm:gap-3">
        {secondaryCounts.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.label}
              type="button"
              onClick={() => onNavigate(item.path)}
              aria-label={`${item.label}: ${item.value}. Open ${item.label}`}
              className={`${cardCls} group flex min-w-0 items-center gap-2.5 px-4 py-3 text-left transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-canvas)]`}
            >
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent-text)]">
                <Icon className="h-4 w-4" />
              </span>
              <span className="min-w-0">
                <span className="block truncate text-[13px] font-medium text-[var(--text-secondary)]">
                  {item.label}
                </span>
                <span className="block truncate text-xs text-[var(--text-muted)]">
                  {initialLoading ? "Loading…" : item.hint}
                </span>
              </span>
              <span className="ml-auto text-lg font-semibold tracking-tight text-[var(--text-primary)] tabular-nums">
                {initialLoading ? "–" : item.value.toLocaleString()}
              </span>
              <ChevronRight className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
            </button>
          );
        })}
      </section>

      {/* Needs attention — only real, currently-known problems */}
      {(quarantineCount > 0 || deferredCount > 0 || (dnsLoaded && missingDnsCount > 0)) && (
        <section aria-label="Needs attention" className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:gap-3">
          {dnsLoaded && missingDnsCount > 0 && (
            <button
              type="button"
              onClick={() => onNavigate("/admin/dns")}
              className={`${attentionBtn} border-amber-300/80 bg-amber-50/80 hover:bg-amber-100/70 dark:border-amber-500/30 dark:bg-amber-500/10 dark:hover:bg-amber-500/15`}
            >
              <span className="flex min-w-0 items-center gap-2.5">
                <AlertCircle className="h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" />
                <span className="truncate text-[13px] font-semibold text-[var(--text-primary)]">
                  {missingDnsCount} DNS {missingDnsCount === 1 ? "record" : "records"} pending
                </span>
              </span>
              <ArrowRight className="h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" />
            </button>
          )}

          {deferredCount > 0 && (
            <button
              type="button"
              onClick={() => onNavigate("/admin/queue")}
              className={`${attentionBtn} border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)]/40`}
            >
              <span className="flex min-w-0 items-center gap-2.5">
                <Clock className="h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" />
                <span className="truncate text-[13px] font-semibold text-[var(--text-primary)]">
                  {deferredCount} deferred in queue
                </span>
              </span>
              <ArrowRight className="h-4 w-4 shrink-0 text-[var(--text-secondary)]" />
            </button>
          )}

          {quarantineCount > 0 && (
            <button
              type="button"
              onClick={() => onNavigate("/admin/quarantine")}
              className={`${attentionBtn} border-rose-300/80 bg-rose-50/75 hover:bg-rose-100/70 dark:border-rose-500/30 dark:bg-rose-500/10 dark:hover:bg-rose-500/15`}
            >
              <span className="flex min-w-0 items-center gap-2.5">
                <ShieldAlert className="h-4 w-4 shrink-0 text-rose-700 dark:text-rose-400" />
                <span className="truncate text-[13px] font-semibold text-[var(--text-primary)]">
                  {quarantineCount} in quarantine
                </span>
              </span>
              <ArrowRight className="h-4 w-4 shrink-0 text-rose-700 dark:text-rose-400" />
            </button>
          )}
        </section>
      )}

      {/* Activity chart (real audit entries) + storage donut (real mailbox quota) */}
      <div className="grid gap-2.5 sm:gap-3 lg:grid-cols-[minmax(0,2.1fr)_minmax(265px,1fr)]">
        <section aria-label="Admin activity" className={`${cardCls} flex min-w-0 flex-col p-4 sm:p-5`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className={panelTitleCls}>
              Admin activity
              <InfoTip
                label="About admin activity"
                text="Audit-log entries per day for the last 14 days, from the latest 50 entries loaded. Mail traffic totals are not reported by the server yet."
              />
            </h3>
            <span className="text-xs font-medium text-[var(--text-muted)]">
              {initialLoading ? "Loading…" : `${activityTotal} in 14 days`}
            </span>
          </div>
          {initialLoading ? (
            <div className="mt-4 flex h-44 items-end gap-1.5" role="status" aria-label="Loading activity chart">
              {[40, 65, 50, 80, 55, 90, 70].map((pct, i) => (
                <span key={i} className="mx-skeleton flex-1" style={{ height: `${pct}%` }} />
              ))}
            </div>
          ) : activityMax === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center px-4 py-10 text-center text-[13px] text-[var(--text-muted)]">
              <Inbox className="mb-2 h-5 w-5 opacity-50" />
              No admin activity in the last 14 days.
            </div>
          ) : (
            <>
              <div className="relative mt-4">
                <span className="absolute -top-1 left-0 text-[11px] text-[var(--text-muted)] tabular-nums">
                  {activityMax}
                </span>
                <div
                  className="ml-7 flex h-44 items-end gap-1.5 border-b border-dashed border-[var(--border-hairline)] sm:gap-2"
                  role="img"
                  aria-label={`Admin actions per day, last 14 days. ${activity
                    .map((b) => `${b.label}: ${b.count}`)
                    .join(", ")}`}
                >
                  {activity.map((b, i) => (
                    <div
                      key={b.label}
                      title={`${b.label}: ${b.count} ${b.count === 1 ? "action" : "actions"}`}
                      className="min-w-0 flex-1 rounded-t-[4px] bg-[var(--accent)]"
                      style={{
                        height: b.count === 0 ? "2px" : `${Math.max(4, (b.count / activityMax) * 100)}%`,
                        opacity: b.count === 0 ? 0.25 : i === activity.length - 1 ? 1 : 0.55,
                      }}
                    />
                  ))}
                </div>
                <div className="mt-2 ml-7 flex justify-between text-[11px] whitespace-nowrap text-[var(--text-muted)]">
                  <span>{activity[0]?.label}</span>
                  <span>{activity[Math.floor(activity.length / 2)]?.label}</span>
                  <span>Today</span>
                </div>
              </div>
              <p className="mt-3 flex items-center gap-1.5 text-xs text-[var(--text-muted)]">
                <span className="h-2 w-2 rounded-full bg-[var(--accent)]" />
                Admin actions per day · latest 50 audit entries
              </p>
            </>
          )}
        </section>

        <section aria-label="Mailbox storage" className={`${cardCls} min-w-0 p-4 sm:p-5`}>
          <div className="flex items-center justify-between gap-2">
            <h3 className={panelTitleCls}>
              Storage
              <InfoTip
                label="About storage"
                text="Mailbox space used vs. the total quota assigned to mailboxes. Server disk and backup usage are not reported yet."
              />
            </h3>
            <HardDrive className="h-4 w-4 text-[var(--text-muted)]" />
          </div>
          {initialLoading ? (
            <div className="py-6" role="status" aria-label="Loading storage">
              <span className="mx-skeleton mx-auto block h-[130px] w-[130px] rounded-full" />
            </div>
          ) : store.mailboxes.length === 0 ? (
            <div className="px-2 py-10 text-center text-[13px] text-[var(--text-muted)]">
              <Mail className="mx-auto mb-2 h-5 w-5 opacity-50" />
              No mailboxes yet — storage appears once one is created.
            </div>
          ) : (
            <>
              <div
                className="mx-auto mt-4 h-[140px] w-[140px] rounded-full p-[14px]"
                role="img"
                aria-label={`Mailbox storage ${storagePctLabel} used: ${formatBytes(storageUsed)} of ${formatBytes(storageQuota)} assigned quota`}
                style={{
                  background: `conic-gradient(var(--accent) ${storagePct}%, var(--bg-subtle) ${storagePct}%)`,
                }}
              >
                <div className="flex h-full flex-col items-center justify-center rounded-full bg-[var(--bg-surface)] text-center">
                  <span className="text-[26px] leading-none font-semibold tracking-tight text-[var(--text-primary)] tabular-nums">
                    {storagePctLabel}
                  </span>
                  <span className="mt-1 px-3 text-[11px] leading-tight text-[var(--text-muted)]">
                    {storageQuota > 0
                      ? `${formatBytes(storageUsed)} of ${formatBytes(storageQuota)}`
                      : `${formatBytes(storageUsed)} used · no quota set`}
                  </span>
                </div>
              </div>
              <dl className="mt-4 space-y-2 text-[13px]">
                <div className="flex items-center gap-2">
                  <span className="h-2 w-2 shrink-0 rounded-full bg-[var(--accent)]" />
                  <dt className="text-[var(--text-secondary)]">Mailboxes used</dt>
                  <dd className="ml-auto font-medium text-[var(--text-primary)] tabular-nums">
                    {formatBytes(storageUsed)}
                  </dd>
                </div>
                {storageQuota > 0 && (
                  <div className="flex items-center gap-2">
                    <span className="h-2 w-2 shrink-0 rounded-full bg-[var(--bg-subtle)] ring-1 ring-[var(--border-hairline)]" />
                    <dt className="text-[var(--text-secondary)]">Available quota</dt>
                    <dd className="ml-auto font-medium text-[var(--text-primary)] tabular-nums">
                      {formatBytes(Math.max(0, storageQuota - storageUsed))}
                    </dd>
                  </div>
                )}
                <div className="flex items-center gap-2">
                  <span className="h-2 w-2 shrink-0 rounded-full bg-transparent" />
                  <dt className="text-[var(--text-secondary)]">Mailboxes</dt>
                  <dd className="ml-auto font-medium text-[var(--text-primary)] tabular-nums">
                    {store.mailboxes.length}
                  </dd>
                </div>
              </dl>
            </>
          )}
        </section>
      </div>

      {/* Two columns: domain DNS status + recent activity (no last-login
          field exists on mailboxes, so audit activity takes that slot) */}
      <div className="grid items-start gap-2.5 sm:gap-3 lg:grid-cols-2">
        {store.domains.length > 0 ? (
          <section aria-label="DNS status" className={`${cardCls} min-w-0 overflow-hidden`}>
            <div className={panelHeadCls}>
              <h3 className={panelTitleCls}>
                <Network className="h-4 w-4 text-[var(--accent)]" /> Domain DNS status
                <InfoTip
                  label="About DNS status"
                  text="Records found in public DNS vs. what this server expects. Fix opens the records to publish."
                />
              </h3>
              <span className="shrink-0 text-xs font-medium text-[var(--text-muted)]">
                {!dnsLoaded
                  ? "Not checked yet"
                  : missingDnsCount === 0
                    ? "All records OK"
                    : `${missingDnsCount} pending`}
              </span>
            </div>
            <ul className="divide-y divide-[var(--border-hairline)]">
              {store.domains.map((d) => {
                const checks = store.dnsChecks[d.domain];
                const ok = checks?.filter((c) => c.status === "verified").length ?? 0;
                const total = checks?.length ?? 0;
                const pending = total - ok;
                return (
                  <li key={d.domain}>
                    <button
                      type="button"
                      onClick={() => onNavigate(`/admin/dns/${encodeURIComponent(d.domain)}`)}
                      aria-label={`${d.domain} DNS: ${!checks ? "not checked" : pending === 0 ? "all records OK" : `${pending} pending`}. ${checks && pending > 0 ? "Fix" : "View"}`}
                      className="flex min-h-[52px] w-full flex-wrap items-center gap-2.5 px-4 py-2.5 text-left transition-colors hover:bg-[var(--bg-hover)]/40 sm:px-5"
                    >
                      <Globe className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
                      <span className="min-w-0 flex-1 truncate font-mono text-[13px] font-medium text-[var(--text-primary)]">
                        {d.domain}
                      </span>
                      <span className="text-xs text-[var(--text-secondary)]">
                        {!checks
                          ? "Not checked"
                          : pending === 0
                            ? `${ok}/${total} records OK`
                            : `${ok}/${total} OK · ${pending} pending`}
                      </span>
                      <span
                        className={`inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-0.5 text-[11.5px] font-semibold ${
                          !checks
                            ? "bg-[var(--bg-subtle)] text-[var(--text-secondary)]"
                            : pending === 0
                              ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300"
                              : "bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300"
                        }`}
                      >
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            !checks ? "bg-[var(--text-muted)]" : pending === 0 ? "bg-emerald-500" : "bg-amber-500"
                          }`}
                        />
                        {!checks ? "Unchecked" : pending === 0 ? "Passed" : "Fix"}
                      </span>
                      <ChevronRight className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        ) : (
          <section aria-label="DNS status" className={`${cardCls} min-w-0 p-4 sm:p-5`}>
            <h3 className={panelTitleCls}>
              <Network className="h-4 w-4 text-[var(--accent)]" /> Domain DNS status
            </h3>
            <p className="mt-3 text-[13px] text-[var(--text-muted)]">
              {initialLoading
                ? "Loading domains…"
                : "No domains yet. Add a domain and its DNS records will be checked here."}
            </p>
            {!initialLoading && (
              <button
                type="button"
                onClick={() => onNavigate("/admin/domains")}
                className="mx-btn mx-btn-outline mt-3"
              >
                <Plus className="h-4 w-4" /> Add domain
              </button>
            )}
          </section>
        )}

        {/* Recent activity — real audit log entries only */}
        <section aria-label="Recent activity" className={`${cardCls} min-w-0 overflow-hidden`}>
          <div className={panelHeadCls}>
            <h3 className={panelTitleCls}>
              Recent activity
              <InfoTip label="About recent activity" text="Latest admin actions from the audit log." />
            </h3>
            <button
              type="button"
              onClick={() => onNavigate("/admin/logs")}
              className="-mr-2 flex min-h-10 shrink-0 items-center gap-1 rounded-md px-2 text-xs font-semibold text-[var(--accent-text)] hover:bg-[var(--bg-hover)]"
            >
              View logs
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
          {store.auditLogs.length === 0 ? (
            store.loading ? (
              <div className="space-y-2.5 px-4 py-4 sm:px-5" role="status" aria-label="Loading activity">
                {[0, 1, 2, 3].map((i) => (
                  <span key={i} className="mx-skeleton block h-4 w-full" />
                ))}
              </div>
            ) : (
              <div className="px-4 py-8 text-center text-[13px] text-[var(--text-muted)]">
                <Mail className="mx-auto mb-2 h-5 w-5 opacity-50" />
                No activity yet.
              </div>
            )
          ) : (
            <ul className="divide-y divide-[var(--border-hairline)]">
              {store.auditLogs.slice(0, 8).map((entry) => (
                <li key={entry.id} className="flex min-h-[52px] items-center gap-2.5 px-4 py-2.5 sm:px-5">
                  <span
                    aria-hidden="true"
                    className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold ${avatarColorClass(entry.actor)}`}
                  >
                    {getInitials(entry.actor)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-medium text-[var(--text-primary)]">
                      {entry.action}
                      {entry.target ? (
                        <span className="font-mono text-xs font-normal text-[var(--text-secondary)]">
                          {" "}
                          → {entry.target}
                        </span>
                      ) : null}
                    </span>
                    <span className="block truncate text-xs text-[var(--text-muted)]">
                      <span className="font-mono">{entry.actor}</span>
                      {entry.details ? ` · ${entry.details}` : ""}
                    </span>
                  </span>
                  <span
                    className="shrink-0 font-mono text-[11px] whitespace-nowrap text-[var(--text-muted)]"
                    title={entry.created_at}
                  >
                    {fmtTime(entry.created_at)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* Service health — exactly what the health endpoint reports */}
      <section className={`${cardCls} overflow-hidden`}>
        <div className={panelHeadCls}>
          <h3 className={panelTitleCls}>
            Service health
            <InfoTip label="About service health" text="Live status reported by the server health check." />
          </h3>
          <span className="flex shrink-0 items-center gap-1.5 text-xs font-medium text-[var(--text-muted)]">
            <span
              className={`h-2 w-2 rounded-full ${
                store.liveConnected
                  ? "bg-emerald-500"
                  : store.loading
                    ? "animate-pulse bg-amber-500"
                    : "bg-rose-500"
              }`}
            />
            {store.liveConnected
              ? "API connected"
              : store.loading
                ? "Connecting…"
                : "API not connected"}
          </span>
        </div>
        {store.services.length === 0 ? (
          initialLoading || store.loading ? (
            <div className="space-y-2.5 px-4 py-4 sm:px-5" role="status" aria-label="Loading service health">
              {[0, 1, 2].map((i) => (
                <div key={i} className="flex items-center justify-between gap-3">
                  <span className="mx-skeleton h-4 w-40 max-w-[60%]" />
                  <span className="mx-skeleton h-5 w-20 rounded-full" />
                </div>
              ))}
            </div>
          ) : (
            <div className="px-4 py-6 text-center text-[13px] text-[var(--text-muted)]">
              No service health reported.
            </div>
          )
        ) : (
          <ul className="divide-y divide-[var(--border-hairline)]">
            {store.services.map((svc) => (
              <li
                key={svc.name}
                className="flex flex-col gap-1 px-4 py-2.5 transition-colors hover:bg-[var(--bg-hover)]/40 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-2 sm:px-5"
              >
                <span className="flex min-w-0 items-start gap-2.5 sm:items-center">
                  <span
                    className={`mt-1.5 h-2 w-2 shrink-0 rounded-full sm:mt-0 ${
                      svc.status === "healthy"
                        ? "bg-emerald-500"
                        : svc.status === "degraded"
                          ? "bg-amber-500"
                          : "bg-rose-500"
                    }`}
                  />
                  <span className="min-w-0">
                    <span className="block truncate text-[13px] font-semibold text-[var(--text-primary)] sm:inline">
                      {svc.name}
                    </span>
                    {svc.detail && (
                      <span className="block text-xs break-words text-[var(--text-secondary)] sm:ml-2 sm:inline">
                        {svc.detail}
                      </span>
                    )}
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-3 pl-[18px] sm:pl-0">
                  {svc.checked_at && (
                    <span className="font-mono text-[11px] whitespace-nowrap text-[var(--text-muted)]" title={svc.checked_at}>
                      {fmtTime(svc.checked_at)}
                    </span>
                  )}
                  <span
                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11.5px] font-semibold capitalize ${
                      svc.status === "healthy"
                        ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300"
                        : svc.status === "degraded"
                          ? "bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300"
                          : "bg-rose-100 text-rose-800 dark:bg-rose-500/15 dark:text-rose-300"
                    }`}
                  >
                    {svc.status === "healthy" && <CheckCircle2 className="h-3 w-3" />}
                    {svc.status}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <SetupWizard
        store={store}
        open={wizardStep !== null}
        initialStep={wizardStep ?? 0}
        onClose={() => setWizardStep(null)}
      />
    </div>
  );
}
