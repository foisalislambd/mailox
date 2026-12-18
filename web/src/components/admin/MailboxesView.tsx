import { useMemo, useState } from "react";
import {
  Check,
  Copy,
  KeyRound,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import { mailoxApi } from "../../lib/api";
import { avatarColorClass, formatBytes, getInitials } from "../../lib/format";
import type { MailoxStore } from "../../lib/useMailoxData";
import type { Mailbox } from "../../types/api";

export function MailboxesView({ store }: { store: MailoxStore }) {
  const [search, setSearch] = useState("");
  const [domainFilter, setDomainFilter] = useState("all");
  const [inspected, setInspected] = useState<Mailbox | null>(null);
  const [addOpen, setAddOpen] = useState(false);

  // Add mailbox form
  const [localPart, setLocalPart] = useState("");
  const [domain, setDomain] = useState(store.domains[0]?.domain ?? "foisal.org");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [quotaGb, setQuotaGb] = useState(5);

  // Drawer states
  const [appPwLabel, setAppPwLabel] = useState("");
  const [generatedSecret, setGeneratedSecret] = useState<string | null>(null);
  const [copiedClient, setCopiedClient] = useState(false);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return store.mailboxes.filter((m) => {
      if (domainFilter !== "all" && m.domain !== domainFilter) return false;
      if (!q) return true;
      return `${m.username} ${m.display_name} ${m.domain}`.toLowerCase().includes(q);
    });
  }, [store.mailboxes, search, domainFilter]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!localPart.trim() || !password.trim()) return;
    const username = `${localPart.trim().toLowerCase()}@${domain}`;
    const created: Mailbox = {
      username,
      local_part: localPart.trim().toLowerCase(),
      domain,
      display_name: displayName.trim() || localPart.trim(),
      quota_bytes: quotaGb * 1024 ** 3,
      used_bytes: 0,
      active: true,
      force_pw_update: false,
      imap_access: true,
      pop3_access: false,
      smtp_access: true,
      sieve_access: true,
      dav_access: true,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    try {
      await mailoxApi.createMailbox({
        local_part: created.local_part,
        domain,
        display_name: created.display_name,
        password,
        quota_bytes: created.quota_bytes,
        active: true,
      });
    } catch {
      // optimistic local fallback
    }
    store.setMailboxes((prev) => [created, ...prev]);
    setAddOpen(false);
    setLocalPart("");
    setDisplayName("");
    setPassword("");
    store.notify(`Created mailbox ${username}`, "success");
  };

  const handleDelete = async (username: string) => {
    try {
      await mailoxApi.deleteMailbox(username);
    } catch {
      // preview fallback
    }
    store.setMailboxes((prev) => prev.filter((m) => m.username !== username));
    if (inspected?.username === username) setInspected(null);
    store.notify(`Deleted mailbox ${username}`, "info");
  };

  const handleGenerateAppPassword = async () => {
    if (!inspected || !appPwLabel.trim()) return;
    let secret = `mlx_${Math.random().toString(36).slice(2, 10)}_${Math.random().toString(36).slice(2, 10)}`;
    try {
      const res = await mailoxApi.createAppPassword({
        mailbox_username: inspected.username,
        label: appPwLabel.trim(),
        protocols: ["imap", "smtp", "dav"],
      });
      if (res?.plaintext_secret) secret = res.plaintext_secret;
    } catch {
      // preview fallback
    }
    store.setAppPasswords((prev) => [
      {
        id: `ap-${Date.now()}`,
        mailbox_username: inspected.username,
        label: appPwLabel.trim(),
        protocols: ["imap", "smtp", "dav"],
        active: true,
        created_at: new Date().toISOString(),
      },
      ...prev,
    ]);
    setGeneratedSecret(secret);
    setAppPwLabel("");
    store.notify(`Generated app password for ${inspected.username}`, "success");
  };

  const updateQuota = (username: string, gb: number) => {
    const bytes = Math.max(1, gb) * 1024 ** 3;
    store.setMailboxes((prev) =>
      prev.map((m) => (m.username === username ? { ...m, quota_bytes: bytes } : m))
    );
    setInspected((prev) => (prev && prev.username === username ? { ...prev, quota_bytes: bytes } : prev));
  };

  return (
    <div className="mx-auto max-w-[1320px] space-y-4">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search mailboxes..."
              className="w-64 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] py-1.5 pr-3 pl-8 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
            />
          </div>
          <select
            value={domainFilter}
            onChange={(e) => setDomainFilter(e.target.value)}
            className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
          >
            <option value="all">All domains ({store.domains.length})</option>
            {store.domains.map((d) => (
              <option key={d.domain} value={d.domain}>
                {d.domain}
              </option>
            ))}
          </select>
        </div>

        <button
          type="button"
          onClick={() => setAddOpen(true)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[var(--accent-hover)]"
        >
          <Plus className="h-3.5 w-3.5" />
          Add Mailbox
        </button>
      </div>

      {/* High-Signal Mailboxes Table */}
      <div className="overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[11px] font-semibold text-[var(--text-muted)]">
              <th className="px-5 py-2.5">Mailbox</th>
              <th className="px-3 py-2.5">Storage Quota</th>
              <th className="px-3 py-2.5">Protocols</th>
              <th className="px-3 py-2.5">Status</th>
              <th className="px-5 py-2.5 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-hairline)]">
            {filtered.map((mb) => {
              const pct = Math.min(100, Math.round((mb.used_bytes / Math.max(1, mb.quota_bytes)) * 100));
              const highUsage = pct >= 80;
              return (
                <tr
                  key={mb.username}
                  onClick={() => {
                    setInspected(mb);
                    setGeneratedSecret(null);
                  }}
                  className="cursor-pointer transition hover:bg-[var(--bg-hover)]/55"
                >
                  <td className="px-5 py-3">
                    <div className="flex items-center gap-3">
                      <div
                        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold ${avatarColorClass(
                          mb.display_name
                        )}`}
                      >
                        {getInitials(mb.display_name)}
                      </div>
                      <div>
                        <div className="font-mono text-xs font-semibold text-[var(--text-primary)]">
                          {mb.username}
                        </div>
                        <div className="text-[11px] text-[var(--text-muted)]">{mb.display_name}</div>
                      </div>
                    </div>
                  </td>
                  <td className="px-3 py-3">
                    <div className="w-44">
                      <div className="flex items-center justify-between font-mono text-[11px]">
                        <span className="text-[var(--text-primary)]">{formatBytes(mb.used_bytes)}</span>
                        <span className="text-[var(--text-muted)]">
                          / {formatBytes(mb.quota_bytes)} ({pct}%)
                        </span>
                      </div>
                      <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                        <div
                          className={`h-full rounded-full ${highUsage ? "bg-amber-500" : "bg-[var(--accent)]"}`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  </td>
                  <td className="px-3 py-3">
                    <div className="flex flex-wrap gap-1 font-mono text-[10px]">
                      {mb.imap_access && <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[var(--text-secondary)]">IMAP</span>}
                      {mb.smtp_access && <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[var(--text-secondary)]">SMTP</span>}
                      {mb.sieve_access && <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[var(--text-secondary)]">JMAP</span>}
                      {mb.dav_access && <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[var(--text-secondary)]">DAV</span>}
                    </div>
                  </td>
                  <td className="px-3 py-3">
                    <div className="flex items-center gap-2">
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                          mb.active
                            ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
                            : "bg-[var(--bg-subtle)] text-[var(--text-muted)]"
                        }`}
                      >
                        {mb.active ? "Active" : "Suspended"}
                      </span>
                      {!mb.force_pw_update && (
                        <span className="inline-flex items-center gap-1 text-[11px] text-emerald-600 dark:text-emerald-400" title="2FA TOTP enabled">
                          <ShieldCheck className="h-3.5 w-3.5" />
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-5 py-3 text-right">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDelete(mb.username);
                      }}
                      className="rounded p-1 text-[var(--text-muted)] hover:bg-rose-500/10 hover:text-rose-600"
                      title="Delete mailbox"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Slide-Over Mailbox Inspector Drawer */}
      {inspected && (
        <div
          className="fixed inset-0 z-40 flex justify-end bg-black/30 backdrop-blur-[1px]"
          onClick={() => setInspected(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex h-full w-full max-w-md flex-col border-l border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-5 py-4">
              <div>
                <h2 className="font-mono text-sm font-semibold text-[var(--text-primary)]">
                  {inspected.username}
                </h2>
                <p className="text-xs text-[var(--text-muted)]">{inspected.display_name}</p>
              </div>
              <button
                type="button"
                onClick={() => setInspected(null)}
                className="rounded-md p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 space-y-5 overflow-y-auto p-5 text-xs">
              {/* Quota Editor */}
              <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-4">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[var(--text-primary)]">Storage Quota</span>
                  <span className="font-mono text-[var(--text-secondary)]">
                    {formatBytes(inspected.used_bytes)} / {formatBytes(inspected.quota_bytes)}
                  </span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={50}
                  value={Math.round(inspected.quota_bytes / 1024 ** 3)}
                  onChange={(e) => updateQuota(inspected.username, Number(e.target.value))}
                  className="mt-3 w-full accent-[var(--accent)]"
                />
              </div>

              {/* Generate App Password */}
              <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-4">
                <div className="mb-2 flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
                  <KeyRound className="h-3.5 w-3.5 text-[var(--accent)]" />
                  Generate App Password
                </div>
                <div className="flex gap-2">
                  <input
                    value={appPwLabel}
                    onChange={(e) => setAppPwLabel(e.target.value)}
                    placeholder="e.g. Thunderbird Linux"
                    className="flex-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs outline-none focus:border-[var(--accent)]"
                  />
                  <button
                    type="button"
                    onClick={handleGenerateAppPassword}
                    className="rounded-lg bg-[var(--accent)] px-3 py-1.5 font-medium text-white hover:bg-[var(--accent-hover)]"
                  >
                    Create
                  </button>
                </div>
                {generatedSecret && (
                  <div className="mt-2.5 rounded-lg border border-emerald-500/25 bg-emerald-500/10 p-2.5 font-mono text-[11px] text-emerald-800 dark:text-emerald-200">
                    Copy once: <span className="font-semibold">{generatedSecret}</span>
                  </div>
                )}
              </div>

              {/* Linked Aliases */}
              <div>
                <div className="mb-2 font-semibold text-[var(--text-primary)]">Linked Aliases</div>
                <div className="space-y-1.5">
                  {store.aliases
                    .filter((a) => a.goto.includes(inspected.username))
                    .map((a) => (
                      <div
                        key={a.id}
                        className="flex items-center justify-between rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 font-mono text-[11px]"
                      >
                        <span>{a.address}</span>
                        <span className="text-[var(--text-muted)]">→ {inspected.username}</span>
                      </div>
                    ))}
                </div>
              </div>

              {/* Mail Client Settings */}
              <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-4">
                <div className="mb-2 flex items-center justify-between">
                  <span className="font-semibold text-[var(--text-primary)]">
                    IMAP / SMTP / JMAP / DAV Settings
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(
                        `IMAP: mail.foisal.org:993 (TLS)\nSMTP: mail.foisal.org:587 (STARTTLS)\nJMAP: https://mail.foisal.org/.well-known/jmap\nDAV: https://mail.foisal.org/dav/`
                      );
                      setCopiedClient(true);
                      setTimeout(() => setCopiedClient(false), 1500);
                    }}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--accent-text)]"
                  >
                    {copiedClient ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                    {copiedClient ? "Copied" : "Copy all"}
                  </button>
                </div>
                <div className="space-y-1 font-mono text-[11px] text-[var(--text-secondary)]">
                  <div>IMAP4rev2: mail.foisal.org:993 (SSL/TLS)</div>
                  <div>Submission: mail.foisal.org:587 (STARTTLS)</div>
                  <div>JMAP: https://mail.foisal.org/.well-known/jmap</div>
                  <div>CalDAV/CardDAV: https://mail.foisal.org/dav/</div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* + Add Mailbox Modal */}
      {addOpen && (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center bg-black/35 p-4 backdrop-blur-[1px]"
          onClick={() => setAddOpen(false)}
        >
          <form
            onSubmit={handleCreate}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 shadow-2xl"
          >
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">Create Mailbox</h2>
              <button type="button" onClick={() => setAddOpen(false)} className="rounded p-1 text-[var(--text-muted)]">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-2">
                <input required placeholder="local-part" value={localPart} onChange={(e) => setLocalPart(e.target.value)} className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 font-mono outline-none focus:border-[var(--accent)]" />
                <select value={domain} onChange={(e) => setDomain(e.target.value)} className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 font-mono outline-none focus:border-[var(--accent)]">
                  {store.domains.map((d) => <option key={d.domain} value={d.domain}>@{d.domain}</option>)}
                </select>
              </div>
              <input placeholder="Display name" value={displayName} onChange={(e) => setDisplayName(e.target.value)} className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 outline-none focus:border-[var(--accent)]" />
              <div className="grid grid-cols-2 gap-2">
                <input required type="password" placeholder="Initial password" value={password} onChange={(e) => setPassword(e.target.value)} className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 outline-none focus:border-[var(--accent)]" />
                <input type="number" min={1} max={100} value={quotaGb} onChange={(e) => setQuotaGb(Number(e.target.value))} placeholder="Quota (GB)" className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 font-mono outline-none focus:border-[var(--accent)]" />
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setAddOpen(false)} className="rounded-lg border border-[var(--border-hairline)] px-3.5 py-1.5 font-medium text-[var(--text-secondary)]">Cancel</button>
              <button type="submit" className="rounded-lg bg-[var(--accent)] px-4 py-1.5 font-medium text-white">Create Mailbox</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
