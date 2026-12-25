import { useEffect, useMemo, useState } from "react";
import { Check, Copy, KeyRound, Plus, Search, Trash2, X,
  Info,
} from "lucide-react";
import { mailoxApi } from "../../lib/api";
import { avatarColorClass, formatBytes, getInitials } from "../../lib/format";
import type { MailoxStore } from "../../lib/useMailoxData";
import type { Mailbox } from "../../types/api";
import { MailboxFeatures } from "./MailboxFeatures";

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
        className="pointer-events-none absolute top-full left-0 z-30 mt-1 w-60 max-w-[calc(100vw-3rem)] rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-left text-[11px] leading-relaxed font-normal whitespace-normal text-[var(--text-secondary)] opacity-0 shadow-lg transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100"
      >
        {text}
      </span>
    </span>
  );
}

export function MailboxesView({ store }: { store: MailoxStore }) {
  const [search, setSearch] = useState("");
  const [domainFilter, setDomainFilter] = useState("all");
  const [inspectedName, setInspectedName] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const [localPart, setLocalPart] = useState("");
  const [domain, setDomain] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [quotaGb, setQuotaGb] = useState(5);
  const [active, setActive] = useState(true);

  const [appPwLabel, setAppPwLabel] = useState("");
  const [generatedSecret, setGeneratedSecret] = useState<string | null>(null);
  const [copiedClient, setCopiedClient] = useState(false);

  const host = window.location.hostname;

  useEffect(() => {
    if (!domain && store.domains[0]) setDomain(store.domains[0].domain);
  }, [domain, store.domains]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return store.mailboxes.filter((m) => {
      if (domainFilter !== "all" && m.domain !== domainFilter) return false;
      if (!q) return true;
      return `${m.username} ${m.display_name} ${m.domain}`.toLowerCase().includes(q);
    });
  }, [store.mailboxes, search, domainFilter]);

  // Always render the drawer from live store data, not a stale snapshot.
  const inspected = inspectedName
    ? store.mailboxes.find((m) => m.username === inspectedName) ?? null
    : null;

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!localPart.trim() || !password || !domain || busy) return;
    setBusy(true);
    try {
      const created = await mailoxApi.createMailbox({
        local_part: localPart.trim().toLowerCase(),
        domain,
        display_name: displayName.trim() || localPart.trim(),
        password,
        quota_bytes: Math.max(1, quotaGb) * 1024 ** 3,
        active,
      });
      store.setMailboxes((prev) => [created, ...prev.filter((m) => m.username !== created.username)]);
      setAddOpen(false);
      setLocalPart("");
      setDisplayName("");
      setPassword("");
      store.notify(`Created mailbox ${created.username}`, "success");
    } catch (err) {
      store.notify(`Failed to create mailbox: ${errMsg(err)}`, "error");
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (username: string) => {
    if (!window.confirm(`Delete mailbox ${username}? Its mail will no longer be accessible.`)) return;
    try {
      await mailoxApi.deleteMailbox(username);
      store.setMailboxes((prev) => prev.filter((m) => m.username !== username));
      if (inspectedName === username) setInspectedName(null);
      store.notify(`Deleted mailbox ${username}`, "info");
    } catch (err) {
      store.notify(`Failed to delete mailbox: ${errMsg(err)}`, "error");
    }
  };

  const handleGenerateAppPassword = async () => {
    if (!inspected || !appPwLabel.trim() || busy) return;
    setBusy(true);
    try {
      const res = await mailoxApi.createAppPassword({
        mailbox_username: inspected.username,
        label: appPwLabel.trim(),
        protocols: ["imap", "smtp", "dav"],
      });
      // Refresh the real list so the new entry carries its server id.
      try {
        store.setAppPasswords(await mailoxApi.listAppPasswords());
      } catch {
        // The secret below is still valid; the list refreshes on next load.
      }
      setGeneratedSecret(res.plaintext_secret);
      setAppPwLabel("");
      store.notify(`Generated app password for ${inspected.username}`, "success");
    } catch (err) {
      store.notify(`Failed to generate app password: ${errMsg(err)}`, "error");
    } finally {
      setBusy(false);
    }
  };

  const handleRevokeAppPassword = async (id: string, label: string) => {
    if (!window.confirm(`Revoke app password “${label}”? Clients using it will stop working.`)) return;
    try {
      await mailoxApi.deleteAppPassword(id);
      store.setAppPasswords((prev) => prev.filter((ap) => ap.id !== id));
      store.notify(`Revoked app password “${label}”`, "info");
    } catch (err) {
      store.notify(`Failed to revoke app password: ${errMsg(err)}`, "error");
    }
  };

  const protocolBadges = (mb: Mailbox) => (
    <div className="flex flex-wrap gap-1 font-mono text-[10px]">
      {mb.imap_access && <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[var(--text-secondary)]">IMAP</span>}
      {mb.pop3_access && <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[var(--text-secondary)]">POP3</span>}
      {mb.smtp_access && <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[var(--text-secondary)]">SMTP</span>}
      {mb.sieve_access && <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[var(--text-secondary)]">SIEVE</span>}
      {mb.dav_access && <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[var(--text-secondary)]">DAV</span>}
    </div>
  );

  return (
    <div className="mx-auto w-full min-w-0 max-w-[1320px] space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          <div className="relative min-w-0 flex-1 sm:flex-none">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search…" aria-label="Search mailboxes" className="min-h-10 w-full rounded-lg sm:w-64 border border-[var(--border-hairline)] bg-[var(--bg-surface)] py-2 pr-3 pl-8 text-xs text-[var(--text-primary)] outline-none transition focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/25" />
          </div>
          <select aria-label="Filter by domain" value={domainFilter} onChange={(e) => setDomainFilter(e.target.value)} className="min-h-10 min-w-0 flex-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 font-mono text-xs sm:flex-none text-[var(--text-primary)] outline-none transition focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/25">
            <option value="all">All domains ({store.domains.length})</option>
            {store.domains.map((d) => (
              <option key={d.domain} value={d.domain}>{d.domain}</option>
            ))}
          </select>
        </div>
        <button
          type="button"
          onClick={() => setAddOpen(true)}
          disabled={store.domains.length === 0}
          title={store.domains.length === 0 ? "Create a domain first" : undefined}
          className="inline-flex min-h-10 w-full items-center justify-center gap-1.5 rounded-lg bg-[var(--accent)] px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50 sm:w-auto"
        >
          <Plus className="h-3.5 w-3.5" /> Add Mailbox
        </button>
      </div>

      <div className="overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
        <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-left text-xs">
          <thead>
            <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[11px] font-semibold text-[var(--text-muted)]">
              <th className="px-4 py-2.5 sm:px-5">Mailbox</th>
              <th className="px-3 py-2.5">Quota</th>
              <th className="px-3 py-2.5">Protocols</th>
              <th className="px-3 py-2.5">Status</th>
              <th className="px-4 py-2.5 sm:px-5 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-hairline)]">
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={5} className="py-12 text-center text-xs text-[var(--text-muted)]">
                  {store.mailboxes.length === 0
                    ? store.domains.length === 0
                      ? "No mailboxes yet. Create a domain first, then add mailboxes."
                      : "No mailboxes yet."
                    : "No mailboxes match your search/filter."}
                </td>
              </tr>
            ) : (
              filtered.map((mb) => {
                const pct = Math.min(100, Math.round((mb.used_bytes / Math.max(1, mb.quota_bytes)) * 100));
                const highUsage = pct >= 80;
                return (
                  <tr key={mb.username} onClick={() => { setInspectedName(mb.username); setGeneratedSecret(null); }} className="cursor-pointer transition hover:bg-[var(--bg-hover)]/55">
                    <td className="px-4 py-3 sm:px-5">
                      <div className="flex items-center gap-3">
                        <div className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold ${avatarColorClass(mb.display_name || mb.username)}`}>
                          {getInitials(mb.display_name || mb.username)}
                        </div>
                        <div>
                          <div className="font-mono text-xs font-semibold break-all text-[var(--text-primary)]">{mb.username}</div>
                          <div className="text-[11px] text-[var(--text-muted)]">{mb.display_name}</div>
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-3">
                      <div className="w-44">
                        <div className="flex items-center justify-between font-mono text-[11px]">
                          <span className="text-[var(--text-primary)]">{formatBytes(mb.used_bytes)}</span>
                          <span className="text-[var(--text-muted)]">/ {formatBytes(mb.quota_bytes)} ({pct}%)</span>
                        </div>
                        <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                          <div className={`h-full rounded-full ${highUsage ? "bg-amber-500" : "bg-[var(--accent)]"}`} style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-3">{protocolBadges(mb)}</td>
                    <td className="px-3 py-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${mb.active ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300" : "bg-[var(--bg-subtle)] text-[var(--text-muted)]"}`}>
                          {mb.active ? "Active" : "Suspended"}
                        </span>
                        {mb.force_pw_update && (
                          <span className="rounded-full bg-amber-500/12 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300" title="User must change password at next login">
                            Password change
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3 sm:px-5 text-right">
                      <button type="button" onClick={(e) => { e.stopPropagation(); void handleDelete(mb.username); }} className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg p-2 transition-colors text-[var(--text-muted)] hover:bg-rose-500/10 hover:text-rose-600" title="Delete mailbox">
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
            </div>
      </div>

      {inspected && (
        <div className="fixed inset-0 z-40 flex justify-end bg-black/30 backdrop-blur-[1px]" role="dialog" aria-modal="true" aria-label={`Mailbox ${inspected.username}`} onClick={() => setInspectedName(null)}>
          <div onClick={(e) => e.stopPropagation()} className="flex h-dvh w-full max-w-md flex-col border-l border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-lg">
            <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-4 py-4 sm:px-5">
              <div className="min-w-0">
                <h2 className="font-mono text-sm font-semibold break-all text-[var(--text-primary)]">{inspected.username}</h2>
                <p className="text-xs text-[var(--text-muted)]">{inspected.display_name}</p>
              </div>
              <button type="button" onClick={() => setInspectedName(null)} className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg p-2 transition-colors text-[var(--text-muted)] hover:bg-[var(--bg-hover)]"><X className="h-4 w-4" /></button>
            </div>

            <div className="min-h-0 flex-1 space-y-5 overflow-x-hidden overflow-y-auto p-4 sm:p-5 text-xs">
              <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-4">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[var(--text-primary)]">Quota</span>
                  <span className="font-mono text-[var(--text-secondary)]">{formatBytes(inspected.used_bytes)} / {formatBytes(inspected.quota_bytes)}</span>
                </div>
                <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                  <div className="h-full rounded-full bg-[var(--accent)]" style={{ width: `${Math.min(100, Math.round((inspected.used_bytes / Math.max(1, inspected.quota_bytes)) * 100))}%` }} />
                </div>
                <div className="mt-3">{protocolBadges(inspected)}</div>
              </div>

              <MailboxFeatures key={inspected.username} mailbox={inspected} store={store} />

              <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-4">
                <div className="mb-2 flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
                  <KeyRound className="h-3.5 w-3.5 text-[var(--accent)]" /> App Passwords
                  <InfoTip label="About app passwords" text="For mail clients (IMAP/SMTP/DAV). The secret is shown once — copy it when created." />
                </div>
                <div className="flex gap-2">
                  <input value={appPwLabel} onChange={(e) => setAppPwLabel(e.target.value)} placeholder="Label, e.g. Thunderbird" className="min-h-10 min-w-0 flex-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-2 text-xs outline-none transition focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/25" />
                  <button type="button" onClick={() => void handleGenerateAppPassword()} disabled={busy || !appPwLabel.trim()} className="rounded-lg bg-[var(--accent)] min-h-10 px-3 py-2 font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-50 transition-colors">Create</button>
                </div>
                {generatedSecret && (
                  <div className="mt-2.5 rounded-lg border border-emerald-500/25 bg-emerald-500/10 p-2.5 font-mono text-[11px] break-all text-emerald-800 dark:text-emerald-200">
                    Copy now, it will not be shown again: <span className="font-semibold">{generatedSecret}</span>
                  </div>
                )}
                <div className="mt-3 space-y-1.5">
                  {store.appPasswords.filter((ap) => ap.mailbox_username === inspected.username).length === 0 ? (
                    <div className="text-[11px] text-[var(--text-muted)]">No app passwords.</div>
                  ) : (
                    store.appPasswords
                      .filter((ap) => ap.mailbox_username === inspected.username)
                      .map((ap) => (
                        <div key={ap.id} className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] min-h-10 px-3 py-2">
                          <div>
                            <div className="font-medium text-[var(--text-primary)]">{ap.label}</div>
                            <div className="font-mono text-[10px] text-[var(--text-muted)]">{ap.protocols.join(" · ")}{ap.active ? "" : " · inactive"}</div>
                          </div>
                          <button type="button" onClick={() => void handleRevokeAppPassword(ap.id, ap.label)} className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg p-2 transition-colors text-[var(--text-muted)] hover:bg-rose-500/10 hover:text-rose-600" title="Revoke app password">
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ))
                  )}
                </div>
              </div>

              <div>
                <div className="mb-2 font-semibold text-[var(--text-primary)]">Linked Aliases</div>
                <div className="space-y-1.5">
                  {store.aliases.filter((a) => a.goto.includes(inspected.username)).length === 0 ? (
                    <div className="text-[11px] text-[var(--text-muted)]">No linked aliases.</div>
                  ) : (
                    store.aliases
                      .filter((a) => a.goto.includes(inspected.username))
                      .map((a) => (
                        <div key={a.id} className="flex items-center justify-between rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] min-h-10 px-3 py-2 font-mono text-[11px]">
                          <span>{a.address}</span>
                          <span className="text-[var(--text-muted)]">→ {inspected.username}</span>
                        </div>
                      ))
                  )}
                </div>
              </div>

              <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-4">
                <div className="mb-2 flex items-center justify-between">
                  <span className="flex items-center font-semibold text-[var(--text-primary)]">Client Settings<InfoTip label="About client settings" text="Host is this panel’s hostname. If your mail hostname differs, use the one from the DNS page." /></span>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard?.writeText(
                        `IMAP: ${host}:993 (SSL/TLS)\nPOP3: ${host}:995 (SSL/TLS)\nSMTP: ${host}:587 (STARTTLS)\nUsername: ${inspected.username}`
                      ).then(() => {
                        setCopiedClient(true);
                        window.setTimeout(() => setCopiedClient(false), 1500);
                      }).catch(() => store.notify("Copy failed", "error"));
                    }}
                    className="-my-2 inline-flex min-h-10 items-center gap-1 rounded-lg px-2 text-[11px] font-medium text-[var(--accent-text)] transition-colors hover:bg-[var(--bg-hover)]"
                  >
                    {copiedClient ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                    {copiedClient ? "Copied" : "Copy all"}
                  </button>
                </div>
                <div className="space-y-1 font-mono text-[11px] text-[var(--text-secondary)]">
                  <div>IMAP: {host}:993 (SSL/TLS)</div>
                  <div>POP3: {host}:995 (SSL/TLS)</div>
                  <div>SMTP: {host}:587 (STARTTLS)</div>
                  <div>Username: {inspected.username}</div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {addOpen && (
        <div className="fixed inset-0 z-40 flex items-stretch justify-center bg-black/35 backdrop-blur-[1px] sm:items-center sm:p-4" onClick={() => setAddOpen(false)}>
          <form onSubmit={handleCreate} onClick={(e) => e.stopPropagation()} className="max-h-full w-full max-w-md overflow-y-auto border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 shadow-lg sm:max-h-[90vh] sm:rounded-xl sm:p-5">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">New Mailbox</h2>
              <button type="button" onClick={() => setAddOpen(false)} className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg p-2 transition-colors text-[var(--text-muted)]"><X className="h-4 w-4" /></button>
            </div>
            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-2">
                <input required placeholder="local-part" value={localPart} onChange={(e) => setLocalPart(e.target.value)} className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] min-h-10 px-3 py-2 font-mono outline-none transition focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/25" />
                <select value={domain} onChange={(e) => setDomain(e.target.value)} className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] min-h-10 px-3 py-2 font-mono outline-none transition focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/25">
                  {store.domains.map((d) => <option key={d.domain} value={d.domain}>@{d.domain}</option>)}
                </select>
              </div>
              <input placeholder="Display name" value={displayName} onChange={(e) => setDisplayName(e.target.value)} className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] min-h-10 px-3 py-2 outline-none transition focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/25" />
              <div className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-2">
                <input required type="password" placeholder="Initial password" value={password} onChange={(e) => setPassword(e.target.value)} className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] min-h-10 px-3 py-2 outline-none transition focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/25" />
                <label className="flex items-center gap-2 text-[var(--text-secondary)]">
                  <input type="number" min={1} max={1000} value={quotaGb} onChange={(e) => setQuotaGb(Number(e.target.value))} className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] min-h-10 px-3 py-2 font-mono outline-none transition focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/25" />
                  GB quota
                </label>
              </div>
              <label className="flex min-h-10 items-center gap-2 text-[var(--text-secondary)]">
                <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} className="h-4 w-4 shrink-0 accent-[var(--accent)]" /> Active
              </label>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setAddOpen(false)} className="rounded-lg border border-[var(--border-hairline)] min-h-10 px-3.5 py-2 font-medium text-[var(--text-secondary)]">Cancel</button>
              <button type="submit" disabled={busy} className="rounded-lg bg-[var(--accent)] min-h-10 px-4 py-2 font-medium text-white disabled:opacity-50">{busy ? "Creating…" : "Create"}</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
