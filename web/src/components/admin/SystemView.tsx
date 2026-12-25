import { useState } from "react";
import { AlertCircle, CheckCircle2, Database, Download, RefreshCw, Server, XCircle } from "lucide-react";
import { mailoxApi } from "../../lib/api";
import type { MailoxStore } from "../../lib/useMailoxData";
import type { PrometheusSummary } from "../../types/api";

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export function SystemView({ store }: { store: MailoxStore }) {
  const [busy, setBusy] = useState(false);
  const [metrics, setMetrics] = useState<PrometheusSummary | null>(null);
  const [metricsError, setMetricsError] = useState<string | null>(null);
  const host = window.location.hostname;

  const handleRefresh = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const health = await mailoxApi.getHealth();
      await store.refreshLive();
      store.notify(`Health check: overall status ${health.overall}`, health.overall === "healthy" ? "success" : "info");
    } catch (err) {
      store.notify(`Health check failed: ${errMsg(err)}`, "error");
    } finally {
      setBusy(false);
    }
  };

  const handleMetrics = async () => {
    if (busy) return;
    setBusy(true);
    setMetricsError(null);
    try {
      setMetrics(await mailoxApi.getMetrics());
    } catch (err) {
      setMetrics(null);
      setMetricsError(errMsg(err));
      store.notify(`Failed to load metrics: ${errMsg(err)}`, "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-[1320px] space-y-5">
      <section className="overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Server className="h-4 w-4 text-[var(--accent)]" />
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">Services & Data Stores</h2>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => void handleRefresh()} disabled={busy} className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-50">
              <RefreshCw className={`h-3.5 w-3.5 ${busy ? "animate-spin" : ""}`} />
              Re-check health
            </button>
            <button type="button" disabled title="Backup is not available yet (no API endpoint)" className="inline-flex cursor-not-allowed items-center gap-1.5 rounded-lg bg-[var(--bg-subtle)] px-3 py-1.5 text-xs font-medium text-[var(--text-muted)]">
              <Download className="h-3.5 w-3.5" />
              Backup not available
            </button>
          </div>
        </div>

        {store.services.length === 0 ? (
          <div className="py-12 text-center text-xs text-[var(--text-muted)]">
            No service health data yet. Use “Re-check health” — if it stays empty, the API is
            unreachable or you are not signed in.
          </div>
        ) : (
          <div className="divide-y divide-[var(--border-hairline)] text-xs">
            {store.services.map((svc) => (
              <div key={svc.name} className="flex items-center justify-between px-5 py-3">
                <div className="flex items-center gap-3">
                  {svc.status === "healthy" ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                  ) : svc.status === "degraded" ? (
                    <AlertCircle className="h-4 w-4 text-amber-500" />
                  ) : (
                    <XCircle className="h-4 w-4 text-rose-500" />
                  )}
                  <div>
                    <div className="font-mono font-semibold text-[var(--text-primary)]">{svc.name}</div>
                    <div className="text-[11px] text-[var(--text-secondary)]">{svc.detail}</div>
                  </div>
                </div>
                <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium capitalize ${svc.status === "healthy" ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300" : svc.status === "degraded" ? "bg-amber-500/12 text-amber-700 dark:text-amber-300" : "bg-rose-500/12 text-rose-700 dark:text-rose-300"}`}>
                  {svc.status}
                </span>
              </div>
            ))}
          </div>
        )}
        <p className="border-t border-[var(--border-hairline)] px-5 py-2.5 text-[11px] text-[var(--text-muted)]">
          Backup/restore from the panel is not available yet (no API endpoint) — back up the
          database and mail storage on the server.
        </p>
      </section>

      <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-semibold text-[var(--text-primary)]">Server Metrics</h3>
          <button type="button" onClick={() => void handleMetrics()} disabled={busy} className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-50">
            <RefreshCw className={`h-3.5 w-3.5 ${busy ? "animate-spin" : ""}`} />
            Load metrics
          </button>
        </div>
        {metricsError && <p className="mt-3 text-xs text-rose-700 dark:text-rose-400">Could not load metrics: {metricsError}</p>}
        {!metrics && !metricsError && (
          <p className="mt-3 text-xs text-[var(--text-muted)]">Not loaded yet. Metrics are fetched from the server on demand.</p>
        )}
        {metrics && (
          <div className="mt-4 grid grid-cols-2 gap-3 text-xs lg:grid-cols-4">
            {[
              { label: "HTTP requests (total)", value: metrics.httpRequestsTotal },
              { label: "Auth failures (total)", value: metrics.authFailuresTotal },
              { label: "Active bans", value: metrics.activeBans },
              { label: "Quarantine items", value: metrics.quarantineItems },
            ].map((m) => (
              <div key={m.label} className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] p-3.5">
                <div className="text-[var(--text-secondary)]">{m.label}</div>
                <div className="mt-1 font-mono text-base font-semibold text-[var(--text-primary)]">{m.value}</div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
        <div className="mb-3 flex items-center gap-2">
          <Database className="h-4 w-4 text-[var(--accent)]" />
          <h3 className="text-sm font-semibold text-[var(--text-primary)]">
            Mail & DAV Client Configuration
          </h3>
        </div>
        <p className="mb-3 text-xs text-[var(--text-secondary)]">
          Hosts below use this panel&apos;s hostname (<span className="font-mono">{host}</span>). If
          your mail hostname differs, use the hostname from the DNS Records page instead.
        </p>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 text-xs">
          {[
            { name: "IMAP (Inbound)", host, port: "993 · SSL/TLS" },
            { name: "POP3 (Inbound)", host, port: "995 · SSL/TLS" },
            { name: "SMTP Submission", host, port: "587 · STARTTLS (465 SSL/TLS)" },
            { name: "ManageSieve", host, port: "4190 · STARTTLS" },
          ].map((c) => (
            <div key={c.name} className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] p-3.5">
              <div className="font-semibold text-[var(--text-primary)]">{c.name}</div>
              <div className="mt-1.5 font-mono text-[11.5px] text-[var(--accent-text)]">{c.host}</div>
              <div className="font-mono text-[11px] text-[var(--text-secondary)]">{c.port}</div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
