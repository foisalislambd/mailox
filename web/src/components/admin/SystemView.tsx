import { useEffect, useState } from "react";
import { AlertCircle, Check, CheckCircle2, Copy, Database, Download, RefreshCw, Server, XCircle,
  Info,
} from "lucide-react";
import { mailoxApi } from "../../lib/api";
import { formatBytes } from "../../lib/format";
import type { MailoxStore } from "../../lib/useMailoxData";
import type { BackupListItem, OperatorSettings, PrometheusSummary, UpdateStatus } from "../../types/api";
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

export function SystemView({ store }: { store: MailoxStore }) {
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);
  const [metrics, setMetrics] = useState<PrometheusSummary | null>(null);
  const [metricsError, setMetricsError] = useState<string | null>(null);
  const host = window.location.hostname;
  const [settings, setSettings] = useState<OperatorSettings | null>(null);
  const [settingsDraft, setSettingsDraft] = useState<Record<string, string>>({});
  const [backups, setBackups] = useState<BackupListItem[]>([]);
  const [version, setVersion] = useState<string | null>(null);
  const [update, setUpdate] = useState<UpdateStatus | null>(null);
  const [copiedClient, setCopiedClient] = useState(false);
  const [platformLoaded, setPlatformLoaded] = useState(false);
  const [settingsDirty, setSettingsDirty] = useState(false);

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
      setSettingsDirty(false);
    } catch {
      // Non-super-admin or API unreachable: platform sections stay hidden.
    } finally {
      setPlatformLoaded(true);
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
      setSettingsDirty(false);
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
    if (!(await confirm({ title: `Restore backup ${name}?`, message: "Existing domains/mailboxes are kept.", confirmLabel: "Restore" }))) return;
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
    <div className="w-full min-w-0 space-y-3 sm:space-y-4">
      <section className="mx-card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] px-3.5 py-3">
          <div className="flex items-center gap-2">
            <Server className="h-4 w-4 text-[var(--accent)]" />
            <h2 className="flex items-center text-sm font-semibold text-[var(--text-primary)]">Services<InfoTip label="About services" text="Health of the mail services as reported by the server. Re-check refreshes it." /></h2>
          </div>
          <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
            <button type="button" onClick={() => void handleRefresh()} disabled={busy} className="mx-btn mx-btn-outline flex-1 sm:flex-none">
              <RefreshCw className={`h-3.5 w-3.5 ${busy ? "animate-spin" : ""}`} />
              Re-check
            </button>
          </div>
        </div>

        {store.services.length === 0 ? (
          store.loading ? (
            <div className="p-4"><SectionSkeleton rows={3} label="Loading service health" /></div>
          ) : (
            <div className="px-4 py-6 text-center text-xs text-[var(--text-muted)]">
              <span className="block">No health data yet.</span>
              <button type="button" onClick={() => void handleRefresh()} disabled={busy} className="mx-btn mx-btn-outline mt-3">
                <RefreshCw className={`h-3.5 w-3.5 ${busy ? "animate-spin" : ""}`} /> Re-check
              </button>
            </div>
          )
        ) : (
          <div className="divide-y divide-[var(--border-hairline)] text-xs">
            {store.services.map((svc) => (
              <div key={svc.name} className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                <div className="flex min-w-0 items-center gap-3">
                  {svc.status === "healthy" ? (
                    <CheckCircle2 className="h-4 w-4 text-success-500" />
                  ) : svc.status === "degraded" ? (
                    <AlertCircle className="h-4 w-4 text-amber-500" />
                  ) : (
                    <XCircle className="h-4 w-4 text-error-500" />
                  )}
                  <div>
                    <div className="font-mono font-semibold text-[var(--text-primary)]">{svc.name}</div>
                    <div className="text-[11px] break-words text-[var(--text-secondary)]">{svc.detail}</div>
                  </div>
                </div>
                <span className={`mx-badge capitalize ${svc.status === "healthy" ? "bg-success-500/10 text-emerald-700 dark:text-emerald-300" : svc.status === "degraded" ? "bg-amber-500/10 text-amber-700 dark:text-amber-300" : "bg-error-500/10 text-rose-700 dark:text-rose-300"}`}>
                  {svc.status}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="mx-card p-3.5 sm:p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="flex items-center text-sm font-semibold text-[var(--text-primary)]">Metrics<InfoTip label="About metrics" text="Counters loaded on demand from the server metrics endpoint." /></h3>
          <button type="button" onClick={() => void handleMetrics()} disabled={busy} className="mx-btn mx-btn-outline flex-1 sm:flex-none">
            <RefreshCw className={`h-3.5 w-3.5 ${busy ? "animate-spin" : ""}`} />
            {metrics ? "Reload metrics" : "Load metrics"}
          </button>
        </div>
        {metricsError && <p className="mt-3 text-xs text-rose-700 dark:text-rose-400">Could not load metrics: {metricsError}</p>}
        {busy && !metrics && !metricsError && (
          <div className="mt-3 grid grid-cols-2 gap-2.5 lg:grid-cols-4" role="status" aria-label="Loading metrics">
            {[0, 1, 2, 3].map((i) => (
              <span key={i} className="mx-skeleton block h-[68px] w-full" />
            ))}
          </div>
        )}
        {metrics && (
          <div className="mt-3 grid grid-cols-2 gap-2.5 text-xs lg:grid-cols-4">
            {[
              { label: "HTTP requests", value: metrics.httpRequestsTotal },
              { label: "Auth failures", value: metrics.authFailuresTotal },
              { label: "Active bans", value: metrics.activeBans },
              { label: "Quarantine items", value: metrics.quarantineItems },
            ].map((m) => (
              <div key={m.label} className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3">
                <div className="text-[11px] font-medium tracking-wide text-[var(--text-muted)] uppercase">{m.label}</div>
                <div className="mt-1 font-mono text-lg font-semibold text-[var(--text-primary)] tabular-nums">{m.value}</div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="mx-card p-3.5 sm:p-4">
        <div className="mb-3 flex items-center gap-2">
          <Database className="h-4 w-4 text-[var(--accent)]" />
          <h3 className="text-sm font-semibold text-[var(--text-primary)]">
            Client settings
            <InfoTip label="About client settings" text={`Hosts use this panel’s hostname (${host}). If your mail hostname differs, use the one from the DNS page.`} />
          </h3>
          <button type="button" onClick={() => { void navigator.clipboard?.writeText(`IMAP: ${host}:993 (SSL/TLS)\nPOP3: ${host}:995 (SSL/TLS)\nSMTP: ${host}:587 (STARTTLS)\nManageSieve: ${host}:4190 (STARTTLS)`).then(() => { setCopiedClient(true); window.setTimeout(() => setCopiedClient(false), 1500); }).catch(() => store.notify("Copy failed", "error")); }} className="-my-2 ml-auto inline-flex min-h-10 items-center gap-1 rounded-lg px-2 text-[11px] font-medium text-[var(--accent-text)] hover:bg-[var(--bg-hover)]">
            {copiedClient ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}{copiedClient ? "Copied" : "Copy all"}
          </button>
        </div>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4 text-xs">
          {[
            { name: "IMAP", host, port: "993 · SSL/TLS" },
            { name: "POP3", host, port: "995 · SSL/TLS" },
            { name: "SMTP", host, port: "587 · STARTTLS (465 SSL/TLS)" },
            { name: "ManageSieve", host, port: "4190 · STARTTLS" },
          ].map((c) => (
            <div key={c.name} className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3">
              <div className="font-semibold text-[var(--text-primary)]">{c.name}</div>
              <div className="mt-1.5 font-mono text-[11.5px] break-all text-[var(--accent-text)]">{c.host}</div>
              <div className="font-mono text-[11px] text-[var(--text-secondary)]">{c.port}</div>
            </div>
          ))}
        </div>
      </section>

      {!settings && !platformLoaded && (
        <section className="mx-card p-3.5 sm:p-4" aria-label="Loading settings">
          <SectionSkeleton rows={3} label="Loading settings" />
        </section>
      )}

      {settings && (
        <section className="mx-card p-3.5 sm:p-4">
          <h3 className="mb-3 flex items-center text-sm font-semibold text-[var(--text-primary)]">Settings<InfoTip label="About settings" text="Guard and backup schedule changes apply after restart. Unencrypted backups: set MAILOX_BACKUP_PASSPHRASE on the server." /></h3>
          <div className="grid grid-cols-1 gap-2.5 text-xs sm:grid-cols-2 lg:grid-cols-3">
            {(
              [
                ["display_name", "Display name", "text"],
                ["admin_email", "Admin email", "email"],
                ["mta_sts_mode", "MTA-STS mode", "mta-sts"],
                ["mta_sts_max_age", "MTA-STS max age (s)", "number"],
                ["tls_rpt_local_part", "TLS-RPT mailbox", "text"],
                ["backup_enabled", "Scheduled backups", "boolean"],
                ["backup_retention_count", "Backups to keep", "number"],
                ["backup_interval_hours", "Backup interval (hours)", "number"],
                ["guard_max_failures", "Guard max failures", "number"],
                ["guard_ban_duration_secs", "Guard ban (seconds)", "number"],
              ] as [string, string, string][]
            ).map(([key, label, kind]) => (
              <label key={key} className="block">
                <span className="mx-label">{label}</span>
                {kind === "mta-sts" || kind === "boolean" ? (
                  <select
                    value={settingsDraft[key] ?? ""}
                    onChange={(e) => { setSettingsDraft({ ...settingsDraft, [key]: e.target.value }); setSettingsDirty(true); }}
                    className="mx-input min-h-10 text-xs"
                  >
                    {(kind === "mta-sts" ? ["enforce", "testing", "none"] : ["true", "false"]).map((v) => (
                      <option key={v} value={v}>{kind === "boolean" ? (v === "true" ? "On" : "Off") : v}</option>
                    ))}
                  </select>
                ) : (
                  <input
                    type={kind}
                    min={kind === "number" ? 0 : undefined}
                    inputMode={kind === "number" ? "numeric" : undefined}
                    autoComplete={kind === "email" ? "email" : "off"}
                    value={settingsDraft[key] ?? ""}
                    onChange={(e) => { setSettingsDraft({ ...settingsDraft, [key]: e.target.value }); setSettingsDirty(true); }}
                    className="mx-input min-h-10 text-xs"
                  />
                )}
              </label>
            ))}
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <button type="button" onClick={() => void handleSaveSettings()} disabled={busy || !settingsDirty} className="mx-btn mx-btn-primary">
              {busy ? "Saving…" : "Save settings"}
            </button>
            {settingsDirty && <span className="text-[11px] font-medium text-amber-700 dark:text-amber-400">Unsaved changes</span>}
            <span className="text-[11px] text-[var(--text-muted)]">
              Hostname {settings.hostname} · Backups {settings.backup_encrypted ? "encrypted" : "not encrypted"}
            </span>
          </div>
        </section>
      )}

      <section className="mx-card p-3.5 sm:p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <h3 className="flex items-center text-sm font-semibold text-[var(--text-primary)]">
            Backups
            <InfoTip label="About backups" text="Backups include state, certificates, mail, DAV data and config. Restoring keeps existing domains and mailboxes." />
          </h3>
          <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
            {version && <span className="text-xs text-[var(--text-muted)]">Mailox v{version}</span>}
            <button type="button" onClick={() => void handleCheckUpdate()} disabled={busy} className="mx-btn mx-btn-outline flex-1 sm:flex-none">
              Check updates
            </button>
            <button type="button" onClick={() => void handleCreateBackup()} disabled={busy} className="mx-btn mx-btn-primary flex-1 sm:flex-none">
              <Download className="h-3.5 w-3.5" />
              Create backup
            </button>
          </div>
        </div>
        {update && (
          <p aria-live="polite" className="mb-3 text-xs text-[var(--text-secondary)]">
            {update.update_available
              ? `Update available: v${update.latest_version} — run deploy/update.sh on the server.`
              : `Up to date (latest v${update.latest_version ?? update.current_version}).`}
          </p>
        )}
        {!platformLoaded && backups.length === 0 ? (
          <SectionSkeleton rows={2} label="Loading backups" />
        ) : backups.length === 0 ? (
          <p className="text-xs text-[var(--text-muted)]">No backups yet.</p>
        ) : (
          <div className="divide-y divide-[var(--border-hairline)] text-xs">
            {backups.map((b) => (
              <div key={b.name} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="min-w-0 font-mono break-all text-[var(--text-primary)]">
                  {b.name} <span className="text-[var(--text-muted)]">({formatBytes(b.size_bytes)}{b.encrypted ? ", encrypted" : ""})</span>
                </span>
                <span className="flex gap-2">
                  <button type="button" disabled={busy} aria-label={`Download backup ${b.name}`} onClick={() => { void mailoxApi.downloadBackup(b.name).catch((err: unknown) => store.notify(`Download failed: ${errMsg(err)}`, "error")); }} className="mx-btn mx-btn-outline min-h-10 px-2.5 py-1.5 text-xs">Download</button>
                  <button type="button" disabled={busy} aria-label={`Restore backup ${b.name}`} onClick={() => void handleRestore(b.name)} className="mx-btn mx-btn-outline min-h-10 px-2.5 py-1.5 text-xs">Restore</button>
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
