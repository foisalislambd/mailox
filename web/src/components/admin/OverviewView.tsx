import { useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Ban,
  CheckCircle2,
  Clock,
  Globe,
  Inbox,
  Info,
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

export function OverviewView({ store, onNavigate }: OverviewViewProps) {
  const [wizardStep, setWizardStep] = useState<number | null>(null);
  const quarantineCount = store.quarantine.filter((q) => !q.released).length;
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

  const counts: {
    label: string;
    value: number;
    hint: string;
    icon: typeof Globe;
    path: string;
  }[] = [
    {
      label: "Domains",
      value: store.domains.length,
      hint: `${store.domains.filter((d) => d.active).length} active`,
      icon: Globe,
      path: "/admin/domains",
    },
    {
      label: "Mailboxes",
      value: store.mailboxes.length,
      hint: `${store.mailboxes.filter((m) => m.active).length} active`,
      icon: Users,
      path: "/admin/mailboxes",
    },
    {
      label: "Aliases",
      value: store.aliases.length,
      hint: `${store.aliases.filter((a) => a.active).length} active`,
      icon: Route,
      path: "/admin/aliases",
    },
    {
      label: "Quarantine",
      value: quarantineCount,
      hint: "held messages",
      icon: ShieldAlert,
      path: "/admin/quarantine",
    },
    {
      label: "Queue",
      value: store.mailq.length,
      hint: `${deferredCount} deferred`,
      icon: Inbox,
      path: "/admin/queue",
    },
    {
      label: "IP Bans",
      value: store.bans.length,
      hint: "banned now",
      icon: Ban,
      path: "/admin/antispam",
    },
  ];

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
    "flex min-h-[52px] flex-1 items-center justify-between gap-2 rounded-xl border px-4 py-3 text-left transition hover:border-[var(--border-strong)] sm:min-w-[240px]";

  return (
    <div className="mx-auto max-w-[1320px] space-y-3 sm:space-y-4">
      {/* Real counts from the API-backed store */}
      <section aria-label="Counts" className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-3 lg:grid-cols-6">
        {counts.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.label}
              type="button"
              onClick={() => onNavigate(item.path)}
              aria-label={`${item.label}: ${item.value}. Open ${item.label}`}
              className="group min-w-0 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3.5 text-left transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-canvas)] sm:p-4"
            >
              <span className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)]">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent-text)]">
                  <Icon className="h-4 w-4" />
                </span>
                <span className="truncate">{item.label}</span>
                <ArrowRight className="ml-auto h-3.5 w-3.5 shrink-0 text-[var(--text-muted)] opacity-0 transition group-hover:opacity-100" />
              </span>
              {initialLoading ? (
                <span className="mx-skeleton mt-2 block h-7 w-12" aria-hidden="true" />
              ) : (
                <span className="mt-2 block text-[22px] leading-none font-semibold tracking-tight text-[var(--text-primary)] tabular-nums">
                  {item.value}
                </span>
              )}
              <span className="mt-1 block truncate text-[11px] text-[var(--text-muted)]">
                {initialLoading ? "Loading…" : item.hint}
              </span>
            </button>
          );
        })}
      </section>

      {/* Quick actions */}
      <section aria-label="Quick actions" className="flex flex-wrap gap-2">
        <button type="button" onClick={() => setWizardStep(0)} className="mx-btn mx-btn-primary">
          <Wand2 className="h-4 w-4" /> Set up mail
        </button>
        <button type="button" onClick={() => onNavigate("/admin/domains")} className="mx-btn mx-btn-outline">
          <Plus className="h-4 w-4" /> Add domain
        </button>
        <button
          type="button"
          onClick={() => onNavigate("/admin/mailboxes")}
          disabled={store.domains.length === 0}
          title={store.domains.length === 0 ? "Add a domain first" : undefined}
          className="mx-btn mx-btn-outline"
        >
          <Plus className="h-4 w-4" /> Add mailbox
        </button>
        <button
          type="button"
          onClick={() => setWizardStep(3)}
          disabled={store.mailboxes.length === 0}
          title={store.mailboxes.length === 0 ? "Create a mailbox first" : undefined}
          className="mx-btn mx-btn-outline"
        >
          <Send className="h-4 w-4" /> Test mail
        </button>
      </section>

      {/* Setup progress — until domain + DNS + mailbox are all in place */}
      {!store.loading && !setupComplete && (
        <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-1 text-sm font-semibold text-[var(--text-primary)]">
              {isEmptyInstall ? "Get started" : "Finish setup"}
              <InfoTip
                label="Setup help"
                text="Mail flows once a domain exists, its DNS records (MX, SPF, DKIM, DMARC) are published, and a mailbox is created."
              />
            </h2>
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

      {/* DNS status per domain, with a direct fix link */}
      {store.domains.length > 0 && (
        <section aria-label="DNS status" className="overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
          <div className="flex items-center justify-between gap-2 border-b border-[var(--border-hairline)] px-4 py-2 sm:px-5">
            <h2 className="flex items-center gap-1 text-sm font-semibold text-[var(--text-primary)]">
              <Network className="h-4 w-4 text-[var(--accent)]" /> DNS Status
              <InfoTip
                label="About DNS status"
                text="Records found in public DNS vs. what this server expects. Fix opens the records to publish."
              />
            </h2>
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
                <li key={d.domain} className="flex flex-wrap items-center gap-2 px-4 py-2.5 sm:px-5">
                  <span
                    className={`h-2 w-2 shrink-0 rounded-full ${
                      !checks ? "bg-[var(--text-muted)]" : pending === 0 ? "bg-emerald-500" : "bg-amber-500"
                    }`}
                  />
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
                  <button
                    type="button"
                    onClick={() => onNavigate(`/admin/dns/${encodeURIComponent(d.domain)}`)}
                    className="inline-flex min-h-10 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-[var(--accent-text)] transition-colors hover:bg-[var(--bg-hover)]"
                  >
                    {checks && pending > 0 ? "Fix" : "View"} <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}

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
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" />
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

      {/* Service health — exactly what the health endpoint reports */}
      <section className="overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
        <div className="flex items-center justify-between gap-2 border-b border-[var(--border-hairline)] px-4 py-2 sm:px-5">
          <h2 className="flex items-center gap-1 text-sm font-semibold text-[var(--text-primary)]">
            Service Health
            <InfoTip
              label="About service health"
              text="Live status reported by the server health check."
            />
          </h2>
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

      {/* Recent activity — real audit log entries only */}
      <section className="overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
        <div className="flex items-center justify-between gap-2 border-b border-[var(--border-hairline)] px-4 py-2 sm:px-5">
          <h2 className="flex items-center gap-1 text-sm font-semibold text-[var(--text-primary)]">
            Recent Activity
            <InfoTip
              label="About recent activity"
              text="Latest admin actions from the audit log."
            />
          </h2>
          <button
            type="button"
            onClick={() => onNavigate("/admin/logs")}
            className="-mr-2 flex min-h-10 shrink-0 items-center gap-1 rounded-md px-2 text-xs font-semibold text-[var(--accent-text)] hover:bg-[var(--bg-hover)]"
          >
            View all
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
            <div className="px-4 py-6 text-center text-[13px] text-[var(--text-muted)]">
              <Mail className="mx-auto mb-2 h-5 w-5 opacity-50" />
              No activity yet.
            </div>
          )
        ) : (
          <>
            {/* Mobile: stacked rows, no horizontal scroll */}
            <ul className="divide-y divide-[var(--border-hairline)] md:hidden">
              {store.auditLogs.slice(0, 8).map((entry) => (
                <li key={entry.id} className="px-4 py-2.5">
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="min-w-0 truncate text-[13px] font-semibold text-[var(--text-primary)]">
                      {entry.action}
                    </span>
                    <span className="shrink-0 font-mono text-[11px] text-[var(--text-muted)]" title={entry.created_at}>
                      {fmtTime(entry.created_at)}
                    </span>
                  </div>
                  <div className="mt-0.5 truncate font-mono text-xs text-[var(--text-secondary)]">
                    {entry.actor}
                    {entry.target ? ` → ${entry.target}` : ""}
                  </div>
                  {entry.details && (
                    <div className="mt-0.5 text-xs break-words text-[var(--text-secondary)]">
                      {entry.details}
                    </div>
                  )}
                </li>
              ))}
            </ul>

            {/* Desktop table */}
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full text-left text-[13px]">
                <thead>
                  <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[11px] font-semibold tracking-wide text-[var(--text-secondary)] uppercase">
                    <th scope="col" className="px-5 py-2.5">Time</th>
                    <th className="px-3 py-2.5">Actor</th>
                    <th className="px-3 py-2.5">Action</th>
                    <th className="px-3 py-2.5">Target</th>
                    <th className="px-5 py-2.5">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)]">
                  {store.auditLogs.slice(0, 8).map((entry) => (
                    <tr key={entry.id} className="transition-colors hover:bg-[var(--bg-hover)]/50">
                      <td className="px-5 py-2.5 font-mono text-xs whitespace-nowrap text-[var(--text-secondary)]" title={entry.created_at}>
                        {fmtTime(entry.created_at)}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-xs whitespace-nowrap text-[var(--text-primary)]">
                        {entry.actor}
                      </td>
                      <td className="px-3 py-2.5 text-xs font-medium whitespace-nowrap text-[var(--text-primary)]">
                        {entry.action}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-xs whitespace-nowrap text-[var(--text-secondary)]">
                        {entry.target}
                      </td>
                      <td className="px-5 py-2.5 text-xs text-[var(--text-secondary)]">
                        {entry.details}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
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
