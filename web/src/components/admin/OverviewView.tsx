import { useMemo } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Ban,
  CheckCircle2,
  Clock,
  Globe,
  Inbox,
  Mail,
  Route,
  ShieldAlert,
  Users,
} from "lucide-react";
import type { MailoxStore } from "../../lib/useMailoxData";

interface OverviewViewProps {
  store: MailoxStore;
  onNavigate: (path: string) => void;
}

export function OverviewView({ store, onNavigate }: OverviewViewProps) {
  const quarantineCount = store.quarantine.filter((q) => !q.released).length;
  const deferredCount = store.mailq.filter((q) => q.queue_state === "deferred").length;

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
      hint: "held, not released",
      icon: ShieldAlert,
      path: "/admin/quarantine",
    },
    {
      label: "Mail Queue",
      value: store.mailq.length,
      hint: `${deferredCount} deferred`,
      icon: Inbox,
      path: "/admin/queue",
    },
    {
      label: "IP Bans",
      value: store.bans.length,
      hint: "currently banned",
      icon: Ban,
      path: "/admin/antispam",
    },
  ];

  const isEmptyInstall =
    !store.loading &&
    store.liveConnected &&
    store.domains.length === 0 &&
    store.mailboxes.length === 0;

  return (
    <div className="mx-auto max-w-[1320px] space-y-5">
      {/* Real counts from the API-backed store */}
      <section className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {counts.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.label}
              type="button"
              onClick={() => onNavigate(item.path)}
              className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-3.5 text-left transition hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)]/40"
            >
              <span className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)]">
                <Icon className="h-3.5 w-3.5" />
                {item.label}
              </span>
              <span className="mt-1 block font-mono text-2xl font-semibold text-[var(--text-primary)] tabular-nums">
                {item.value}
              </span>
              <span className="mt-0.5 block text-[11px] text-[var(--text-muted)]">{item.hint}</span>
            </button>
          );
        })}
      </section>

      {isEmptyInstall && (
        <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
          <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">
            No domains or mailboxes yet
          </h2>
          <p className="mt-1 text-[13px] text-[var(--text-secondary)]">
            This server has no mail domains configured. Add your first domain, then publish its
            DNS records so mail can flow.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => onNavigate("/admin/domains")}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[var(--accent-hover)]"
            >
              <Globe className="h-3.5 w-3.5" />
              Add a domain
            </button>
            <button
              type="button"
              onClick={() => onNavigate("/admin/dns")}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] px-3.5 py-2 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              View DNS records
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </section>
      )}

      {/* Needs attention — only real, currently-known problems */}
      {(quarantineCount > 0 || deferredCount > 0 || (dnsLoaded && missingDnsCount > 0)) && (
        <section className="grid grid-cols-1 gap-3 md:grid-cols-3">
          {dnsLoaded && missingDnsCount > 0 && (
            <button
              type="button"
              onClick={() => onNavigate("/admin/dns")}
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
          )}

          {deferredCount > 0 && (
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
          )}

          {quarantineCount > 0 && (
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
          )}
        </section>
      )}

      {/* Service health — exactly what the health endpoint reports */}
      <section className="overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
        <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-5 py-3.5">
          <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">Service Health</h2>
          <span className="text-xs font-medium text-[var(--text-muted)]">
            {store.liveConnected
              ? "API connected"
              : store.loading
                ? "Connecting…"
                : "API not connected"}
          </span>
        </div>
        {store.services.length === 0 ? (
          <div className="px-5 py-8 text-center text-[13px] text-[var(--text-muted)]">
            {store.loading
              ? "Loading service health…"
              : "No service health reported by the server."}
          </div>
        ) : (
          <ul className="divide-y divide-[var(--border-hairline)]">
            {store.services.map((svc) => (
              <li
                key={svc.name}
                className="flex flex-wrap items-center justify-between gap-2 px-5 py-3"
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <span
                    className={`h-2 w-2 shrink-0 rounded-full ${
                      svc.status === "healthy"
                        ? "bg-emerald-500"
                        : svc.status === "degraded"
                          ? "bg-amber-500"
                          : "bg-rose-500"
                    }`}
                  />
                  <span className="truncate text-[13px] font-semibold text-[var(--text-primary)]">
                    {svc.name}
                  </span>
                  {svc.detail && (
                    <span className="truncate text-xs text-[var(--text-secondary)]">
                      {svc.detail}
                    </span>
                  )}
                </span>
                <span className="flex shrink-0 items-center gap-3">
                  {svc.checked_at && (
                    <span className="font-mono text-[11px] text-[var(--text-muted)]">
                      {svc.checked_at}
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

        {store.auditLogs.length === 0 ? (
          <div className="px-5 py-8 text-center text-[13px] text-[var(--text-muted)]">
            <Mail className="mx-auto mb-2 h-5 w-5 opacity-50" />
            {store.loading ? "Loading activity…" : "No audit activity recorded yet."}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[13px]">
              <thead>
                <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[11px] font-semibold tracking-wider text-[var(--text-secondary)] uppercase">
                  <th className="px-5 py-2.5">Time</th>
                  <th className="px-3 py-2.5">Actor</th>
                  <th className="px-3 py-2.5">Action</th>
                  <th className="px-3 py-2.5">Target</th>
                  <th className="px-5 py-2.5">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {store.auditLogs.slice(0, 8).map((entry) => (
                  <tr key={entry.id} className="transition-colors hover:bg-[var(--bg-hover)]/50">
                    <td className="whitespace-nowrap px-5 py-2.5 font-mono text-xs text-[var(--text-secondary)]">
                      {entry.created_at}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 font-mono text-xs text-[var(--text-primary)]">
                      {entry.actor}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-xs font-medium text-[var(--text-primary)]">
                      {entry.action}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 font-mono text-xs text-[var(--text-secondary)]">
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
        )}
      </section>
    </div>
  );
}
