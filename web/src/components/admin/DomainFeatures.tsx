import { useCallback, useEffect, useState } from "react";
import { Globe, Pencil, Plus, Trash2, X,
  Info,
} from "lucide-react";
import { mailoxApi } from "../../lib/api";
import type { MailoxStore } from "../../lib/useMailoxData";
import type { Domain, DomainAlias } from "../../types/api";
import { useConfirm } from "../shared";

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function InfoTip({ text, label = "More info" }: { text: string; label?: string }) {
  return (
    <span className="mx-tip shrink-0 align-middle">
      <button
        type="button"
        aria-label={label}
        className="-my-2 -mx-1 inline-flex h-10 w-10 items-center justify-center rounded-full text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--accent-text)]"
      >
        <Info className="h-4 w-4" />
      </button>
      <span role="tooltip" className="mx-tip-bubble">
        {text}
      </span>
    </span>
  );
}

const inputCls = "mx-input font-mono";
const labelCls = "mx-label";

/** Domain edit form + domain-alias (alias domain) management for the
 *  selected domain. All wired to the real API. */
export function DomainFeatures({ domain, store }: { domain: Domain; store: MailoxStore }) {
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [description, setDescription] = useState(domain.description);
  const [maxMailboxes, setMaxMailboxes] = useState(domain.max_mailboxes);
  const [maxAliases, setMaxAliases] = useState(domain.max_aliases);
  const [mailboxQuotaGb, setMailboxQuotaGb] = useState(
    Math.max(1, Math.round(domain.default_mailbox_quota_bytes / 1024 ** 3))
  );
  const [domainQuotaGb, setDomainQuotaGb] = useState(
    Math.max(1, Math.round(domain.max_domain_quota_bytes / 1024 ** 3))
  );
  const [backupMx, setBackupMx] = useState(domain.backup_mx);
  const [relayAll, setRelayAll] = useState(domain.relay_all_recipients);
  const [active, setActive] = useState(domain.active);

  const [aliases, setAliases] = useState<DomainAlias[]>([]);
  const [aliasesLoading, setAliasesLoading] = useState(true);
  const [rowBusy, setRowBusy] = useState<string | null>(null);
  const [aliasesError, setAliasesError] = useState<string | null>(null);
  const [newAliasDomain, setNewAliasDomain] = useState("");

  const loadAliases = useCallback(async () => {
    setAliasesLoading(true);
    try {
      const all = await mailoxApi.listDomainAliases();
      setAliases(all.filter((a) => a.target_domain === domain.domain));
      setAliasesError(null);
    } catch (err) {
      setAliasesError(errMsg(err));
    } finally {
      setAliasesLoading(false);
    }
  }, [domain.domain]);

  useEffect(() => {
    void loadAliases();
  }, [loadAliases]);

  useEffect(() => {
    if (!editOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setEditOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editOpen]);

  const openEdit = () => {
    setDescription(domain.description);
    setMaxMailboxes(domain.max_mailboxes);
    setMaxAliases(domain.max_aliases);
    setMailboxQuotaGb(Math.max(1, Math.round(domain.default_mailbox_quota_bytes / 1024 ** 3)));
    setDomainQuotaGb(Math.max(1, Math.round(domain.max_domain_quota_bytes / 1024 ** 3)));
    setBackupMx(domain.backup_mx);
    setRelayAll(domain.relay_all_recipients);
    setActive(domain.active);
    setEditOpen(true);
  };

  const saveDomain = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      const updated = await mailoxApi.updateDomain(domain.domain, {
        description: description.trim(),
        max_mailboxes: Math.max(0, maxMailboxes),
        max_aliases: Math.max(0, maxAliases),
        default_mailbox_quota_bytes: Math.max(1, mailboxQuotaGb) * 1024 ** 3,
        max_domain_quota_bytes: Math.max(1, domainQuotaGb) * 1024 ** 3,
        backup_mx: backupMx,
        relay_all_recipients: relayAll,
        active,
      });
      store.setDomains((prev) =>
        prev.map((d) => (d.domain === updated.domain ? updated : d))
      );
      setEditOpen(false);
      store.notify(`Updated domain ${updated.domain} (0 limit = unlimited)`, "success");
    } catch (err) {
      store.notify(`Failed to update domain: ${errMsg(err)}`, "error");
    } finally {
      setBusy(false);
    }
  };

  const aliasDomainValid = /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/i.test(newAliasDomain.trim());
  const addAlias = async () => {
    const aliasDomain = newAliasDomain.trim().toLowerCase();
    if (!aliasDomain || busy) return;
    if (!aliasDomainValid) {
      store.notify("Enter a valid alias domain, e.g. alias.example.com", "error");
      return;
    }
    if (aliasDomain === domain.domain) {
      store.notify("Alias domain must differ from the target domain", "error");
      return;
    }
    setBusy(true);
    try {
      const created = await mailoxApi.createDomainAlias({
        alias_domain: aliasDomain,
        target_domain: domain.domain,
        active: true,
      });
      setAliases((prev) => [...prev, created]);
      setNewAliasDomain("");
      store.notify(
        `Domain alias ${created.alias_domain} → ${created.target_domain} created (routing re-synced; publish MX for ${created.alias_domain})`,
        "success"
      );
    } catch (err) {
      store.notify(`Failed to create domain alias: ${errMsg(err)}`, "error");
    } finally {
      setBusy(false);
    }
  };

  const toggleAlias = async (a: DomainAlias) => {
    if (rowBusy) return;
    setRowBusy(a.alias_domain);
    try {
      const updated = await mailoxApi.updateDomainAlias(a.alias_domain, { active: !a.active });
      setAliases((prev) => prev.map((x) => (x.alias_domain === a.alias_domain ? updated : x)));
      store.notify(`Domain alias ${a.alias_domain} ${updated.active ? "enabled" : "disabled"}`, "info");
    } catch (err) {
      store.notify(`Failed to update domain alias: ${errMsg(err)}`, "error");
    } finally {
      setRowBusy(null);
    }
  };

  const removeAlias = async (a: DomainAlias) => {
    if (rowBusy) return;
    if (!(await confirm({ title: `Delete domain alias ${a.alias_domain}?`, message: "Mail to it will stop routing.", confirmLabel: "Delete", danger: true }))) return;
    setRowBusy(a.alias_domain);
    try {
      await mailoxApi.deleteDomainAlias(a.alias_domain);
      setAliases((prev) => prev.filter((x) => x.alias_domain !== a.alias_domain));
      store.notify(`Deleted domain alias ${a.alias_domain}`, "info");
    } catch (err) {
      store.notify(`Failed to delete domain alias: ${errMsg(err)}`, "error");
    } finally {
      setRowBusy(null);
    }
  };

  return (
    <>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={openEdit}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] min-h-10 px-3 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
        >
          <Pencil className="h-3.5 w-3.5" /> Edit
        </button>
        <InfoTip label="About domain limits" text="Limits are enforced on mailbox/alias creation. 0 = unlimited." />
      </div>

      <div className="mt-3.5 border-t border-[var(--border-hairline)] pt-3">
        <div className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-[var(--text-primary)]">
          <Globe className="h-4 w-4 text-[var(--accent)]" /> Domain Aliases
          <InfoTip label="About domain aliases" text={`Every mailbox and alias of ${domain.domain} also receives mail at the alias domain (same local part). Publish MX for the alias domain pointing at this server.`} />
        </div>
        {aliasesError ? (
          <div role="alert" className="flex flex-wrap items-center gap-2 text-xs text-rose-700 dark:text-rose-400">
            <span>Failed to load domain aliases: {aliasesError}</span>
            <button type="button" onClick={() => void loadAliases()} className="inline-flex min-h-10 items-center font-semibold underline">Retry</button>
          </div>
        ) : aliasesLoading && aliases.length === 0 ? (
          <span role="status" aria-label="Loading domain aliases" className="mx-skeleton block h-10 w-full" />
        ) : aliases.length === 0 ? (
          <div className="text-xs text-[var(--text-muted)]">No domain aliases.</div>
        ) : (
          <div className="space-y-1.5">
            {aliases.map((a) => (
              <div
                key={a.alias_domain}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs"
              >
                <span className="min-w-0 font-mono break-all text-[var(--text-primary)]">
                  {a.alias_domain} <span className="text-[var(--text-muted)]">→ {a.target_domain}</span>
                </span>
                <span className="flex items-center gap-1.5">
                  <span
                    className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${a.active ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300" : "bg-[var(--bg-subtle)] text-[var(--text-muted)]"}`}
                  >
                    {a.active ? "Active" : "Inactive"}
                  </span>
                  <button
                    type="button"
                    disabled={rowBusy === a.alias_domain}
                    aria-label={`${a.active ? "Disable" : "Enable"} domain alias ${a.alias_domain}`}
                    onClick={() => void toggleAlias(a)}
                    className="rounded border border-[var(--border-strong)] min-h-10 px-2 py-2 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] disabled:opacity-50"
                  >
                    {a.active ? "Disable" : "Enable"}
                  </button>
                  <button
                    type="button"
                    disabled={rowBusy === a.alias_domain}
                    aria-label={`Delete domain alias ${a.alias_domain}`}
                    onClick={() => void removeAlias(a)}
                    className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg p-2 transition-colors text-[var(--text-muted)] hover:bg-rose-500/10 hover:text-rose-600"
                    title="Delete domain alias"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </span>
              </div>
            ))}
          </div>
        )}
        <div className="mt-2.5 flex flex-col gap-2 sm:flex-row">
          <input
            value={newAliasDomain}
            onChange={(e) => setNewAliasDomain(e.target.value)}
            placeholder="alias-domain.example" aria-label="Alias domain" autoComplete="off"
            className={inputCls}
          />
          <button
            type="button"
            onClick={() => void addAlias()}
            disabled={busy || !aliasDomainValid}
            className="inline-flex min-h-10 shrink-0 items-center justify-center gap-1 rounded-lg bg-[var(--accent)] px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" /> Add
          </button>
        </div>
      </div>

      {editOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 backdrop-blur-[1px] sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label={`Edit domain ${domain.domain}`} onClick={() => setEditOpen(false)}>
          <form
            onSubmit={saveDomain}
            onClick={(e) => e.stopPropagation()}
            className="mx-pop max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-t-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-sm sm:max-h-[90vh] sm:rounded-xl sm:pb-4"
          >
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                Edit <span className="font-mono break-all">{domain.domain}</span>
              </h2>
              <button type="button" onClick={() => setEditOpen(false)} aria-label="Close" className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg p-2 transition-colors text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-3 text-xs">
              <div>
                <label className={labelCls} htmlFor="domain-desc">Description</label>
                <input id="domain-desc" autoFocus value={description} onChange={(e) => setDescription(e.target.value)} className={`${inputCls} font-sans`} />
              </div>
              <div className="grid grid-cols-1 gap-2.5 min-[420px]:grid-cols-2">
                <div>
                  <label className={labelCls}>Max mailboxes</label>
                  <input type="number" min={0} max={10000} value={maxMailboxes} onChange={(e) => setMaxMailboxes(Math.max(0, Number(e.target.value) || 0))} className={inputCls} />
                </div>
                <div>
                  <label className={labelCls}>Max aliases</label>
                  <input type="number" min={0} max={10000} value={maxAliases} onChange={(e) => setMaxAliases(Math.max(0, Number(e.target.value) || 0))} className={inputCls} />
                </div>
                <div>
                  <label className={labelCls}>Mailbox quota (GB)</label>
                  <input type="number" min={1} max={1000} value={mailboxQuotaGb} onChange={(e) => setMailboxQuotaGb(Math.max(0, Number(e.target.value) || 0))} className={inputCls} />
                </div>
                <div>
                  <label className={labelCls}>Domain cap (GB)</label>
                  <input type="number" min={1} max={10000} value={domainQuotaGb} onChange={(e) => setDomainQuotaGb(Math.max(0, Number(e.target.value) || 0))} className={inputCls} />
                </div>
              </div>
              <div className="space-y-1.5 text-[var(--text-secondary)]">
                <label className="flex min-h-10 items-center gap-2">
                  <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} className="h-4 w-4 shrink-0 accent-[var(--accent)]" /> Active
                </label>
                <label className="flex min-h-10 items-center gap-2">
                  <input type="checkbox" checked={backupMx} onChange={(e) => setBackupMx(e.target.checked)} className="h-4 w-4 shrink-0 accent-[var(--accent)]" /> Backup MX
                </label>
                <label className="flex min-h-10 items-center gap-2">
                  <input type="checkbox" checked={relayAll} onChange={(e) => setRelayAll(e.target.checked)} className="h-4 w-4 shrink-0 accent-[var(--accent)]" /> Relay all recipients
                </label>
              </div>
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setEditOpen(false)} className="rounded-lg border border-[var(--border-hairline)] min-h-10 px-3.5 py-2 text-xs font-medium text-[var(--text-secondary)]">
                Cancel
              </button>
              <button type="submit" disabled={busy} className="rounded-lg bg-[var(--accent)] min-h-10 px-4 py-2 text-xs font-medium text-white disabled:opacity-50">
                {busy ? "Saving…" : "Save"}
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
