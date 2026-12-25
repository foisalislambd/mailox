import { useEffect, useState } from "react";
import { AlertCircle, CheckCircle2, Database, Download, RefreshCw, Server, XCircle,
  Info,
} from "lucide-react";
import { mailoxApi } from "../../lib/api";
import type { MailoxStore } from "../../lib/useMailoxData";
import type { BackupListItem, OperatorSettings, PrometheusSummary, UpdateStatus } from "../../types/api";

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

export function SystemView({ store }: { store: MailoxStore }) {
  const [busy, setBusy] = useState(false);
  const [metrics, setMetrics] = useState<PrometheusSummary | null>(null);
  const [metricsError, setMetricsError] = useState<string | null>(null);
  const host = window.location.hostname;
  const [settings, setSettings] = useState<OperatorSettings | null>(null);
  const [settingsDraft, setSettingsDraft] = useState<Record<string, string>>({});
  const [backups, setBackups] = useState<BackupListItem[]>([]);
  const [version, setVersion] = useState<string | null>(null);
  const [update, setUpdate] = useState<UpdateStatus | null>(null);

  const loadPlatform = async () => {
    try {
      const [s, b, v] = await Promise.all([
        mailoxApi.getSettings(),
        mailoxApi.listBackups(),
        mailoxApi.getVersion(),
      ]);
      setSettings(s);
      setSettingsDraft({
        display_name: s.display_name,
        admin_email: s.admin_email,
        mta_sts_mode: s.mta_sts_mode,
        mta_sts_max_age: String(s.mta_sts_max_age),
        tls_rpt_local_part: s.tls_rpt_local_part,
        backup_enabled: String(s.backup_enabled),
        backup_retention_count: String(s.backup_retention_count),
        backup_interval_hours: String(s.backup_interval_hours),
        guard_max_failures: String(s.guard_max_failures),
        guard_ban_duration_secs: String(s.guard_ban_duration_secs),
      });
      setBackups(b);
      setVersion(v.version);
    } catch {
      // Non-super-admin or API unreachable: platform sections stay hidden.
    }
  };

  useEffect(() => {
    void loadPlatform();
  }, []);

  const handleCreateBackup = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await mailoxApi.createBackup();
      store.notify(`Backup created: ${res.name} (${res.file_count} files)`, "success");
      await loadPlatform();
    } catch (err) {
      store.notify(`Backup failed: ${errMsg(err)}`, "error");
    } finally {
      setBusy(false);
    }
  };

  const handleSaveSettings = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const saved = await mailoxApi.updateSettings(settingsDraft);
      setSettings(saved);
      store.notify("Settings saved (guard/backup schedule apply after restart)", "success");
    } catch (err) {
      store.notify(`Settings failed: ${errMsg(err)}`, "error");
    } finally {
      setBusy(false);
    }
  };

  const handleCheckUpdate = async () => {
    if (busy) return;
    setBusy(true);
    try {
      setUpdate(await mailoxApi.checkUpdate());
    } catch (err) {
      store.notify(`Update check failed: ${errMsg(err)}`, "error");
    } finally {
      setBusy(false);
    }
  };

  const handleRestore = async (name: string) => {
    if (busy) return;
    if (!window.confirm(`Restore backup ${name}? Existing domains/mailboxes are kept.`)) return;
    setBusy(true);
    try {
      await mailoxApi.restoreBackup(name);
      store.notify(`Backup restored: ${name}`, "success");
      await store.refreshLive();
    } catch (err) {
      store.notify(`Restore failed: ${errMsg(err)}`, "error");
    } finally {
      setBusy(false);
    }
  };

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
    <div className="mx-auto w-full min-w-0 max-w-[1320px] space-y-4">
      <section className="overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] px-4 py-3.5 sm:px-5">
          <div className="flex items-center gap-2">
            <Server className="h-4 w-4 text-[var(--accent)]" />
            <h2 className="flex items-center text-sm font-semibold text-[var(--text-primary)]">Services<InfoTip label="About backups" text="Backups include state, certificates, mail, DAV data and config. See Backups below." /></h2>
          </div>
          <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
            <button type="button" onClick={() => void handleRefresh()} disabled={busy} className="inline-flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-50 sm:flex-none">
              <RefreshCw className={`h-3.5 w-3.5 ${busy ? "animate-spin" : ""}`} />
              Re-check
            </button>
            <button type="button" onClick={() => void handleCreateBackup()} disabled={busy} className="inline-flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-50 sm:flex-none">
              <Download className="h-3.5 w-3.5" />
              Create backup
            </button>
          </div>
        </div>

        {store.services.length === 0 ? (
          <div className="py-12 text-center text-xs text-[var(--text-muted)]">
No health data yet. Try Re-check.
          </div>
        ) : (
          <div className="divide-y divide-[var(--border-hairline)] text-xs">
            {store.services.map((svc) => (
              <div key={svc.name} className="flex items-center justify-between gap-3 px-4 py-3 sm:px-5">
                <div className="flex min-w-0 items-center gap-3">
                  {svc.status === "healthy" ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                  ) : svc.status === "degraded" ? (
                    <AlertCircle className="h-4 w-4 text-amber-500" />
                  ) : (
                    <XCircle className="h-4 w-4 text-rose-500" />
                  )}
                  <div>
                    <div className="font-mono font-semibold text-[var(--text-primary)]">{svc.name}</div>
                    <div className="text-[11px] break-words text-[var(--text-secondary)]">{svc.detail}</div>
                  </div>
                </div>
                <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium capitalize ${svc.status === "healthy" ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300" : svc.status === "degraded" ? "bg-amber-500/12 text-amber-700 dark:text-amber-300" : "bg-rose-500/12 text-rose-700 dark:text-rose-300"}`}>
                  {svc.status}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-semibold text-[var(--text-primary)]">Metrics</h3>
          <button type="button" onClick={() => void handleMetrics()} disabled={busy} className="inline-flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-50 sm:flex-none">
            <RefreshCw className={`h-3.5 w-3.5 ${busy ? "animate-spin" : ""}`} />
            Load metrics
          </button>
        </div>
        {metricsError && <p className="mt-3 text-xs text-rose-700 dark:text-rose-400">Could not load metrics: {metricsError}</p>}
        {!metrics && !metricsError && (
          <p className="mt-3 text-xs text-[var(--text-muted)]">Not loaded yet.</p>
        )}
        {metrics && (
          <div className="mt-4 grid grid-cols-2 gap-3 text-xs lg:grid-cols-4">
            {[
              { label: "HTTP requests", value: metrics.httpRequestsTotal },
              { label: "Auth failures", value: metrics.authFailuresTotal },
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

      <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5">
        <div className="mb-3 flex items-center gap-2">
          <Database className="h-4 w-4 text-[var(--accent)]" />
          <h3 className="text-sm font-semibold text-[var(--text-primary)]">
            Client Settings
            <InfoTip label="About client settings" text={`Hosts use this panel’s hostname (${host}). If your mail hostname differs, use the one from the DNS page.`} />
          </h3>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 text-xs">
          {[
            { name: "IMAP", host, port: "993 · SSL/TLS" },
            { name: "POP3", host, port: "995 · SSL/TLS" },
            { name: "SMTP", host, port: "587 · STARTTLS (465 SSL/TLS)" },
            { name: "ManageSieve", host, port: "4190 · STARTTLS" },
          ].map((c) => (
            <div key={c.name} className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] p-3.5">
              <div className="font-semibold text-[var(--text-primary)]">{c.name}</div>
              <div className="mt-1.5 font-mono text-[11.5px] break-all text-[var(--accent-text)]">{c.host}</div>
              <div className="font-mono text-[11px] text-[var(--text-secondary)]">{c.port}</div>
            </div>
          ))}
        </div>
      </section>

      {settings && (
        <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5">
          <h3 className="mb-3 flex items-center text-sm font-semibold text-[var(--text-primary)]">Settings<InfoTip label="About settings" text="MTA-STS mode: enforce, testing or none. Scheduled backups: true or false. Guard/backup schedule changes apply after restart." /></h3>
          <div className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-2 lg:grid-cols-3">
            {[
              ["display_name", "Display name"],
              ["admin_email", "Admin email"],
              ["mta_sts_mode", "MTA-STS mode"],
              ["mta_sts_max_age", "MTA-STS max age (s)"],
              ["tls_rpt_local_part", "TLS-RPT mailbox"],
              ["backup_enabled", "Scheduled backups"],
              ["backup_retention_count", "Backups to keep"],
              ["backup_interval_hours", "Backup interval (hours)"],
              ["guard_max_failures", "Guard max failures"],
              ["guard_ban_duration_secs", "Guard ban (seconds)"],
            ].map(([key, label]) => (
              <label key={key} className="block">
                <span className="mb-1 block text-[var(--text-secondary)]">{label}</span>
                <input
                  value={settingsDraft[key] ?? ""}
                  onChange={(e) => setSettingsDraft({ ...settingsDraft, [key]: e.target.value })}
                  className="min-h-10 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-2 text-[var(--text-primary)] outline-none transition focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/25"
                />
              </label>
            ))}
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <button type="button" onClick={() => void handleSaveSettings()} disabled={busy} className="min-h-10 rounded-lg border border-[var(--border-strong)] px-3 py-2 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-50">
              Save
            </button>
            <span className="text-[11px] text-[var(--text-muted)]">
              Hostname {settings.hostname} · backups {settings.backup_encrypted ? "encrypted" : "not encrypted (set MAILOX_BACKUP_PASSPHRASE)"}
            </span>
          </div>
        </section>
      )}

      <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-semibold text-[var(--text-primary)]">
            Backups{version ? ` · Mailox v${version}` : ""}
          </h3>
          <button type="button" onClick={() => void handleCheckUpdate()} disabled={busy} className="min-h-10 w-full rounded-lg border border-[var(--border-strong)] px-3 py-2 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-50 sm:w-auto">
            Check updates
          </button>
        </div>
        {update && (
          <p className="mb-3 text-xs text-[var(--text-secondary)]">
            {update.update_available
              ? `Update available: v${update.latest_version} — run deploy/update.sh on the server.`
              : `Up to date (latest v${update.latest_version ?? update.current_version}).`}
          </p>
        )}
        {backups.length === 0 ? (
          <p className="text-xs text-[var(--text-muted)]">No backups yet.</p>
        ) : (
          <div className="divide-y divide-[var(--border-hairline)] text-xs">
            {backups.map((b) => (
              <div key={b.name} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="min-w-0 font-mono break-all text-[var(--text-primary)]">
                  {b.name} <span className="text-[var(--text-muted)]">({Math.round(b.size_bytes / 1024)} KiB{b.encrypted ? ", encrypted" : ""})</span>
                </span>
                <span className="flex gap-2">
                  <button type="button" disabled={busy} onClick={() => void mailoxApi.downloadBackup(b.name)} className="rounded-lg border border-[var(--border-strong)] min-h-10 px-2.5 py-2 font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-50 transition-colors">Download</button>
                  <button type="button" disabled={busy} onClick={() => void handleRestore(b.name)} className="rounded-lg border border-[var(--border-strong)] min-h-10 px-2.5 py-2 font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-50 transition-colors">Restore</button>
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
