import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Check,
  CheckCircle2,
  Copy,
  Globe,
  KeyRound,
  Network,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { mailoxApi } from "../../lib/api";
import { formatBytes } from "../../lib/format";
import type { MailoxStore } from "../../lib/useMailoxData";
import type { DkimAlgorithm, DkimKey } from "../../types/api";
import { DomainFeatures } from "./DomainFeatures";

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export function DomainsView({ store }: { store: MailoxStore }) {
  const [search, setSearch] = useState("");
  const [selectedDomainName, setSelectedDomainName] = useState<string>("");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // DKIM keys for the selected domain, fetched from the API.
  const [dkimKeys, setDkimKeys] = useState<DkimKey[]>([]);
  const [dkimLoading, setDkimLoading] = useState(false);
  const [dkimError, setDkimError] = useState<string | null>(null);
  const [dkimSelector, setDkimSelector] = useState("mailox");
  const [dkimAlgo, setDkimAlgo] = useState<DkimAlgorithm>("ed25519");

  // Add-domain modal
  const [modalOpen, setModalOpen] = useState(false);
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [newDomain, setNewDomain] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [newMaxMailboxes, setNewMaxMailboxes] = useState(25);
  const [newMaxAliases, setNewMaxAliases] = useState(200);
  const [newMailboxQuotaGb, setNewMailboxQuotaGb] = useState(5);
  const [newDomainQuotaGb, setNewDomainQuotaGb] = useState(50);
  const [newBackupMx, setNewBackupMx] = useState(false);
  const [newRelayAll, setNewRelayAll] = useState(false);
  const [newActive, setNewActive] = useState(true);
  const [newDkimAlgo, setNewDkimAlgo] = useState<DkimAlgorithm>("ed25519");
  const [createDkim, setCreateDkim] = useState(true);
  const [createdDomain, setCreatedDomain] = useState<string | null>(null);
  const [createNote, setCreateNote] = useState<string | null>(null);

  const filteredDomains = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return store.domains;
    return store.domains.filter((d) => d.domain.toLowerCase().includes(q));
  }, [store.domains, search]);

  const selectedDomain =
    filteredDomains.find((d) => d.domain === selectedDomainName) ?? filteredDomains[0] ?? null;
  const selectedName = selectedDomain?.domain ?? "";

  const loadDkim = useCallback(async (domain: string) => {
    if (!domain) {
      setDkimKeys([]);
      return;
    }
    setDkimLoading(true);
    setDkimError(null);
    try {
      const keys = await mailoxApi.listDkimKeys(domain);
      setDkimKeys(keys);
      store.setDkimKeys((prev) => ({ ...prev, [domain]: keys }));
    } catch (err) {
      setDkimKeys([]);
      setDkimError(errMsg(err));
    } finally {
      setDkimLoading(false);
    }
    // store.setDkimKeys is a stable setter; store identity changes every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    void loadDkim(selectedName);
  }, [selectedName, loadDkim]);

  const copyValue = async (id: string, val: string) => {
    try {
      await navigator.clipboard.writeText(val);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1500);
    } catch {
      store.notify("Copy failed — select the value and copy it manually", "error");
    }
  };

  const handleGenerateDkim = async () => {
    if (!selectedDomain || busy) return;
    setBusy(true);
    try {
      const key = await mailoxApi.generateDkimKey(
        selectedDomain.domain,
        dkimSelector.trim() || "mailox",
        dkimAlgo
      );
      store.notify(`Generated DKIM key ${key.selector} for ${key.domain}`, "success");
      await loadDkim(selectedDomain.domain);
    } catch (err) {
      store.notify(`Failed to generate DKIM key: ${errMsg(err)}`, "error");
    } finally {
      setBusy(false);
    }
  };

  const handleRotateDkim = async () => {
    if (!selectedDomain || busy) return;
    if (!window.confirm(`Rotate DKIM key for ${selectedDomain.domain}? The old key is deactivated; publish the new DNS record afterwards.`)) return;
    setBusy(true);
    try {
      const res = await mailoxApi.rotateDkimKey(
        selectedDomain.domain,
        dkimSelector.trim() || "mailox",
        dkimAlgo
      );
      store.notify(
        `DKIM rotated for ${selectedDomain.domain}: new selector ${res.active_key.selector} (${res.deactivated_count} old key(s) deactivated). Update DNS.`,
        "success"
      );
      await loadDkim(selectedDomain.domain);
    } catch (err) {
      store.notify(`Failed to rotate DKIM key: ${errMsg(err)}`, "error");
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteDomain = async (dom: string) => {
    if (!window.confirm(`Delete domain ${dom}? Its mailboxes and aliases may stop working.`)) return;
    try {
      await mailoxApi.deleteDomain(dom);
      store.setDomains((prev) => prev.filter((d) => d.domain !== dom));
      if (selectedDomainName === dom) setSelectedDomainName("");
      store.notify(`Deleted domain ${dom}`, "info");
    } catch (err) {
      store.notify(`Failed to delete domain: ${errMsg(err)}`, "error");
    }
  };

  const handleCreateDomain = async () => {
    const clean = newDomain.trim().toLowerCase();
    if (!clean || busy) return;
    setBusy(true);
    setCreateNote(null);
    try {
      const created = await mailoxApi.createDomain({
        domain: clean,
        description: newDesc.trim(),
        max_aliases: newMaxAliases,
        max_mailboxes: newMaxMailboxes,
        default_mailbox_quota_bytes: Math.max(1, newMailboxQuotaGb) * 1024 ** 3,
        max_domain_quota_bytes: Math.max(1, newDomainQuotaGb) * 1024 ** 3,
        backup_mx: newBackupMx,
        relay_all_recipients: newRelayAll,
        active: newActive,
      });
      store.setDomains((prev) => [...prev.filter((d) => d.domain !== created.domain), created]);
      setSelectedDomainName(created.domain);
      setCreatedDomain(created.domain);
      store.notify(`Created domain ${created.domain}`, "success");
      if (createDkim) {
        try {
          const key = await mailoxApi.generateDkimKey(created.domain, "mailox", newDkimAlgo);
          setCreateNote(`DKIM key generated (selector ${key.selector}). Publish its TXT record from the DNS Records page.`);
        } catch (err) {
          setCreateNote(`Domain created, but DKIM generation failed: ${errMsg(err)}. Generate a key from the domain page.`);
          store.notify(`DKIM generation failed for ${created.domain}: ${errMsg(err)}`, "error");
        }
      }
      setStep(3);
    } catch (err) {
      store.notify(`Failed to create domain: ${errMsg(err)}`, "error");
    } finally {
      setBusy(false);
    }
  };

  const inputCls = "w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--accent)]";
  const labelCls = "mb-1 block font-semibold text-[var(--text-secondary)]";

  return (
    <div className="mx-auto flex h-full max-w-[1320px] gap-5">
      <aside className="flex w-[290px] shrink-0 flex-col overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
        <div className="border-b border-[var(--border-hairline)] p-3.5">
          <div className="flex items-center justify-between">
            <span className="text-[13px] font-semibold text-[var(--text-primary)]">Domains ({store.domains.length})</span>
            <button
              type="button"
              onClick={() => { setStep(1); setNewDomain(""); setNewDesc(""); setCreatedDomain(null); setCreateNote(null); setModalOpen(true); }}
              className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent)] px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-[var(--accent-hover)]"
            >
              <Plus className="h-3.5 w-3.5" /> Add
            </button>
          </div>
          <div className="relative mt-2.5">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Filter domains..." className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] py-1.5 pr-3 pl-8 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--accent)]" />
          </div>
        </div>

        <div className="flex-1 divide-y divide-[var(--border-hairline)] overflow-y-auto">
          {filteredDomains.length === 0 ? (
            <div className="px-4 py-12 text-center text-xs text-[var(--text-muted)]">
              {store.domains.length === 0 ? "No domains yet. Add your first domain." : "No domains match your filter."}
            </div>
          ) : (
            filteredDomains.map((dom) => {
              const active = selectedDomain?.domain === dom.domain;
              const mbCount = store.mailboxes.filter((m) => m.domain === dom.domain).length;
              const alCount = store.aliases.filter((a) => a.domain === dom.domain).length;
              return (
                <button key={dom.domain} type="button" onClick={() => setSelectedDomainName(dom.domain)} className={`relative flex w-full flex-col gap-1.5 px-4 py-3.5 text-left transition ${active ? "bg-[var(--accent-soft)]/80" : "hover:bg-[var(--bg-hover)]/60"}`}>
                  {active && <span className="absolute top-0 bottom-0 left-0 w-[3px] bg-[var(--accent)]" />}
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className={`h-2 w-2 shrink-0 rounded-full ${dom.active ? "bg-emerald-500" : "bg-[var(--text-muted)]"}`} />
                      <span className="truncate font-mono text-[13px] font-semibold text-[var(--text-primary)]">{dom.domain}</span>
                    </div>
                    <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${dom.active ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300" : "bg-[var(--bg-subtle)] text-[var(--text-muted)]"}`}>
                      {dom.active ? "Active" : "Inactive"}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
                    <span>{mbCount} {mbCount === 1 ? "mailbox" : "mailboxes"} · {alCount} {alCount === 1 ? "alias" : "aliases"}</span>
                    {dom.backup_mx && <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-[var(--text-secondary)]">Backup MX</span>}
                  </div>
                </button>
              );
            })
          )}
        </div>
      </aside>

      <section className="flex min-w-0 flex-1 flex-col gap-4 overflow-y-auto">
        {!selectedDomain ? (
          <div className="flex flex-1 flex-col items-center justify-center rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)]">
            <Globe className="mb-2 h-7 w-7" />
            <span className="text-sm font-medium">No domain selected</span>
            <span className="mt-1 text-xs text-[var(--text-muted)]">Add a domain to get started.</span>
          </div>
        ) : (
          <>
            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <h2 className="font-mono text-lg font-semibold text-[var(--text-primary)]">{selectedDomain.domain}</h2>
                  <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold ${selectedDomain.active ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300" : "bg-[var(--bg-subtle)] text-[var(--text-muted)]"}`}>
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    {selectedDomain.active ? "Active" : "Inactive"}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <a href={`/admin/dns/${encodeURIComponent(selectedDomain.domain)}`} className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[var(--accent-hover)]">
                    <Network className="h-3.5 w-3.5" /> DNS Records
                  </a>
                  <button type="button" onClick={() => void handleDeleteDomain(selectedDomain.domain)} className="rounded-lg border border-[var(--border-strong)] p-1.5 text-[var(--text-secondary)] hover:bg-rose-50 hover:text-rose-700 dark:hover:bg-rose-500/10 dark:hover:text-rose-400" title="Delete domain">
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
              {selectedDomain.description && (
                <p className="mt-2 text-xs text-[var(--text-secondary)]">{selectedDomain.description}</p>
              )}
              <div className="mt-3.5 grid grid-cols-2 gap-3 border-t border-[var(--border-hairline)] pt-3.5 sm:grid-cols-4">
                <div>
                  <div className="text-xs font-medium text-[var(--text-muted)]">Mailboxes</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold text-[var(--text-primary)] tabular-nums">
                    {store.mailboxes.filter((m) => m.domain === selectedDomain.domain).length} / {selectedDomain.max_mailboxes}
                  </div>
                </div>
                <div>
                  <div className="text-xs font-medium text-[var(--text-muted)]">Aliases</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold text-[var(--text-primary)] tabular-nums">
                    {store.aliases.filter((a) => a.domain === selectedDomain.domain).length} / {selectedDomain.max_aliases}
                  </div>
                </div>
                <div>
                  <div className="text-xs font-medium text-[var(--text-muted)]">Default Quota</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold text-[var(--text-primary)] tabular-nums">{formatBytes(selectedDomain.default_mailbox_quota_bytes)}</div>
                </div>
                <div>
                  <div className="text-xs font-medium text-[var(--text-muted)]">Domain Cap</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold text-[var(--text-primary)] tabular-nums">{formatBytes(selectedDomain.max_domain_quota_bytes)}</div>
                </div>
              </div>
              <div className="mt-3 flex flex-wrap gap-1.5 text-[11px]">
                <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-[var(--text-secondary)]">backup_mx: {selectedDomain.backup_mx ? "on" : "off"}</span>
                <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-[var(--text-secondary)]">relay_all_recipients: {selectedDomain.relay_all_recipients ? "on" : "off"}</span>
              </div>
              <DomainFeatures key={selectedDomain.domain} domain={selectedDomain} store={store} />
              <p className="mt-3 text-[11px] text-[var(--text-muted)]">
                DNS records and their live verification status are on the DNS Records page.
              </p>
            </div>

            {/* DKIM */}
            <div className="overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] px-4 py-3">
                <h3 className="flex items-center gap-1.5 text-sm font-semibold text-[var(--text-primary)]">
                  <KeyRound className="h-4 w-4 text-[var(--accent)]" /> DKIM Keys
                </h3>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <input value={dkimSelector} onChange={(e) => setDkimSelector(e.target.value)} placeholder="Selector" className="w-28 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1.5 font-mono outline-none focus:border-[var(--accent)]" />
                  <select value={dkimAlgo} onChange={(e) => setDkimAlgo(e.target.value as DkimAlgorithm)} className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1.5 font-mono outline-none focus:border-[var(--accent)]">
                    <option value="ed25519">ed25519</option>
                    <option value="rsa2048">rsa2048</option>
                    <option value="rsa4096">rsa4096</option>
                  </select>
                  <button type="button" onClick={() => void loadDkim(selectedDomain.domain)} disabled={dkimLoading} className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-strong)] px-2.5 py-1.5 font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-50">
                    <RefreshCw className={`h-3.5 w-3.5 ${dkimLoading ? "animate-spin" : ""}`} /> Refresh
                  </button>
                  <button type="button" onClick={() => void handleGenerateDkim()} disabled={busy} className="rounded-lg bg-[var(--accent)] px-3 py-1.5 font-medium text-white disabled:opacity-50">Generate</button>
                  <button type="button" onClick={() => void handleRotateDkim()} disabled={busy} className="rounded-lg border border-[var(--border-strong)] px-3 py-1.5 font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-50">Rotate</button>
                </div>
              </div>
              {dkimError ? (
                <div className="px-4 py-4 text-xs text-rose-700 dark:text-rose-400">Failed to load DKIM keys: {dkimError}</div>
              ) : dkimLoading ? (
                <div className="px-4 py-8 text-center text-xs text-[var(--text-muted)]">Loading DKIM keys…</div>
              ) : dkimKeys.length === 0 ? (
                <div className="px-4 py-8 text-center text-xs text-[var(--text-muted)]">
                  No DKIM keys for {selectedDomain.domain} yet. Generate one, then publish its TXT record.
                </div>
              ) : (
                <div className="divide-y divide-[var(--border-hairline)]">
                  {dkimKeys.map((key) => (
                    <div key={key.id} className="px-4 py-3">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-mono font-semibold text-[var(--text-primary)]">{key.selector}._domainkey.{key.domain}</span>
                        <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--text-secondary)]">{key.algorithm}</span>
                        <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${key.active ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300" : "bg-[var(--bg-subtle)] text-[var(--text-muted)]"}`}>
                          {key.active ? "Active" : "Inactive"}
                        </span>
                      </div>
                      <div className="mt-2 flex items-start gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 py-1.5">
                        <code className="min-w-0 flex-1 font-mono text-[11.5px] break-all text-[var(--text-primary)]">{key.dns_txt_record}</code>
                        <button type="button" onClick={() => void copyValue(key.id, key.dns_txt_record)} className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-hover)]">
                          {copiedId === key.id ? <><Check className="h-3 w-3 text-emerald-600" /> Copied</> : <><Copy className="h-3 w-3" /> Copy TXT</>}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </section>

      {modalOpen && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/40 p-4 backdrop-blur-[1px]" onClick={() => setModalOpen(false)}>
          <div className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">Add Domain · Step {step}/3</h2>
              <button type="button" onClick={() => setModalOpen(false)} className="rounded p-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"><X className="h-4 w-4" /></button>
            </div>

            {step === 1 && (
              <div className="mt-4 space-y-3 text-xs">
                <div>
                  <label className={labelCls}>Domain Name</label>
                  <input autoFocus placeholder="example.com" value={newDomain} onChange={(e) => setNewDomain(e.target.value)} className={inputCls} />
                </div>
                <div>
                  <label className={labelCls}>Description</label>
                  <input placeholder="Optional description" value={newDesc} onChange={(e) => setNewDesc(e.target.value)} className={`${inputCls} font-sans`} />
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className={labelCls}>Max Mailboxes</label>
                    <input type="number" min={1} max={10000} value={newMaxMailboxes} onChange={(e) => setNewMaxMailboxes(Number(e.target.value))} className={inputCls} />
                  </div>
                  <div>
                    <label className={labelCls}>Max Aliases</label>
                    <input type="number" min={1} max={10000} value={newMaxAliases} onChange={(e) => setNewMaxAliases(Number(e.target.value))} className={inputCls} />
                  </div>
                  <div>
                    <label className={labelCls}>Default Mailbox Quota (GB)</label>
                    <input type="number" min={1} max={1000} value={newMailboxQuotaGb} onChange={(e) => setNewMailboxQuotaGb(Number(e.target.value))} className={inputCls} />
                  </div>
                  <div>
                    <label className={labelCls}>Domain Quota Cap (GB)</label>
                    <input type="number" min={1} max={10000} value={newDomainQuotaGb} onChange={(e) => setNewDomainQuotaGb(Number(e.target.value))} className={inputCls} />
                  </div>
                </div>
                <div className="space-y-1.5 text-[var(--text-secondary)]">
                  <label className="flex items-center gap-2"><input type="checkbox" checked={newActive} onChange={(e) => setNewActive(e.target.checked)} className="accent-[var(--accent)]" /> Active</label>
                  <label className="flex items-center gap-2"><input type="checkbox" checked={newBackupMx} onChange={(e) => setNewBackupMx(e.target.checked)} className="accent-[var(--accent)]" /> Backup MX</label>
                  <label className="flex items-center gap-2"><input type="checkbox" checked={newRelayAll} onChange={(e) => setNewRelayAll(e.target.checked)} className="accent-[var(--accent)]" /> Relay all recipients</label>
                </div>
                <div className="flex justify-end pt-2">
                  <button type="button" disabled={!newDomain.trim()} onClick={() => setStep(2)} className="rounded-lg bg-[var(--accent)] px-4 py-1.5 font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50">Next</button>
                </div>
              </div>
            )}

            {step === 2 && (
              <div className="mt-4 space-y-3 text-xs">
                <label className="flex items-center gap-2 text-[var(--text-secondary)]">
                  <input type="checkbox" checked={createDkim} onChange={(e) => setCreateDkim(e.target.checked)} className="accent-[var(--accent)]" />
                  Generate a DKIM key (selector <span className="font-mono">mailox</span>) right after creating the domain
                </label>
                <div className="grid grid-cols-3 gap-2.5">
                  {(["ed25519", "rsa2048", "rsa4096"] as DkimAlgorithm[]).map((algo) => (
                    <button key={algo} type="button" disabled={!createDkim} onClick={() => setNewDkimAlgo(algo)} className={`rounded-lg border p-3 text-left transition disabled:opacity-50 ${newDkimAlgo === algo ? "border-[var(--accent)] bg-[var(--accent-soft)]" : "border-[var(--border-strong)] bg-[var(--bg-canvas)]"}`}>
                      <div className="font-mono text-xs font-semibold text-[var(--text-primary)] uppercase">{algo}</div>
                      <div className="mt-0.5 text-[11px] text-[var(--text-secondary)]">{algo === "ed25519" ? "Compact modern key" : "Broad MTA support"}</div>
                    </button>
                  ))}
                </div>
                <div className="flex justify-between pt-2">
                  <button type="button" onClick={() => setStep(1)} className="rounded-lg border border-[var(--border-strong)] px-3.5 py-1.5 font-semibold text-[var(--text-secondary)]">Back</button>
                  <button type="button" onClick={() => void handleCreateDomain()} disabled={busy} className="rounded-lg bg-[var(--accent)] px-4 py-1.5 font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50">
                    {busy ? "Creating…" : "Create Domain"}
                  </button>
                </div>
              </div>
            )}

            {step === 3 && createdDomain && (
              <div className="mt-4 space-y-3 text-xs">
                <div className="flex items-start gap-2 rounded-lg bg-emerald-100 p-3 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>
                    <span className="font-mono font-semibold">{createdDomain}</span> created. Next,
                    publish its DNS records at your DNS provider and verify them.
                    {createNote && <span className="mt-1 block">{createNote}</span>}
                  </span>
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button type="button" onClick={() => setModalOpen(false)} className="rounded-lg border border-[var(--border-strong)] px-3.5 py-1.5 font-semibold text-[var(--text-secondary)]">Done</button>
                  <a href={`/admin/dns/${encodeURIComponent(createdDomain)}`} className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 py-1.5 font-semibold text-white hover:bg-[var(--accent-hover)]">
                    <Network className="h-3.5 w-3.5" /> Open DNS Records
                  </a>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
