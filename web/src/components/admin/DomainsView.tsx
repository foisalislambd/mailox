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
  Wand2,
  X,
  Info,
} from "lucide-react";
import { mailoxApi } from "../../lib/api";
import { formatBytes } from "../../lib/format";
import type { MailoxStore } from "../../lib/useMailoxData";
import type { DkimAlgorithm, DkimKey } from "../../types/api";
import { domainError } from "../../lib/adminEasy";
import { CopyButton, EmptyState } from "./AdminEasy";
import { DomainFeatures } from "./DomainFeatures";
import { SetupWizard } from "./SetupWizard";
import { SectionSkeleton, useConfirm } from "../shared";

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

export function DomainsView({ store }: { store: MailoxStore }) {
  const confirm = useConfirm();
  const [search, setSearch] = useState("");
  const [sortBy, setSortBy] = useState<"name" | "mailboxes" | "dns">("name");
  const [wizardOpen, setWizardOpen] = useState(false);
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

  const dnsPending = (domain: string) =>
    store.dnsChecks[domain]?.filter((c) => c.required && c.status !== "verified").length ?? 0;

  const filteredDomains = useMemo(() => {
    const q = search.trim().toLowerCase();
    const mbCount = (domain: string) => store.mailboxes.filter((m) => m.domain === domain).length;
    const sorted = [...store.domains].sort((a, b) =>
      sortBy === "mailboxes"
        ? mbCount(b.domain) - mbCount(a.domain) || a.domain.localeCompare(b.domain)
        : sortBy === "dns"
          ? dnsPending(b.domain) - dnsPending(a.domain) || a.domain.localeCompare(b.domain)
          : a.domain.localeCompare(b.domain)
    );
    if (!q) return sorted;
    return sorted.filter((d) => d.domain.toLowerCase().includes(q));
    // dnsPending reads store.dnsChecks (in deps via store identity fields below).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store.domains, store.mailboxes, store.dnsChecks, search, sortBy]);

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
    if (!(await confirm({ title: `Rotate DKIM key for ${selectedDomain.domain}?`, message: "The old key is deactivated; publish the new DNS record afterwards.", confirmLabel: "Rotate", danger: true }))) return;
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
    if (!(await confirm({ title: `Delete domain ${dom}?`, message: "Its mailboxes and aliases may stop working.", confirmLabel: "Delete", danger: true }))) return;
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

  useEffect(() => {
    if (!modalOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setModalOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [modalOpen]);

  const domainValid = domainError(newDomain) === "";
  const inputCls = "mx-input font-mono";
  const labelCls = "mx-label";

  return (
    <div className="flex w-full min-w-0 flex-col gap-4 lg:h-full lg:flex-row">
      <aside className="flex w-full shrink-0 flex-col overflow-hidden rounded-xl lg:w-[300px] border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
        <div className="border-b border-[var(--border-hairline)] p-3">
          <div className="flex items-center justify-between">
            <span className="text-[13px] font-semibold text-[var(--text-primary)]">Domains ({store.domains.length})</span>
            <span className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setWizardOpen(true)}
              className="inline-flex min-h-10 items-center gap-1 rounded-lg border border-[var(--border-strong)] px-2.5 py-2 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)]"
            >
              <Wand2 className="h-3.5 w-3.5" /> Guided setup
            </button>
            <button
              type="button"
              onClick={() => { setStep(1); setNewDomain(""); setNewDesc(""); setCreatedDomain(null); setCreateNote(null); setModalOpen(true); }}
              className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent)] min-h-10 px-2.5 py-2 text-xs font-semibold text-white hover:bg-[var(--accent-hover)] transition-colors"
            >
              <Plus className="h-3.5 w-3.5" /> Add
            </button>
            </span>
          </div>
          <div className="relative mt-2.5">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Filter…" aria-label="Filter domains" className="min-h-10 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] py-2 pr-10 pl-8 text-xs text-[var(--text-primary)] outline-none transition focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/25" />
            {search && (
              <button type="button" onClick={() => setSearch("")} aria-label="Clear filter" className="absolute top-1/2 right-0 inline-flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)]"><X className="h-3.5 w-3.5" /></button>
            )}
          </div>
          <select aria-label="Sort domains" value={sortBy} onChange={(e) => setSortBy(e.target.value as typeof sortBy)} className="mt-2 min-h-10 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-xs text-[var(--text-primary)] outline-none transition focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/25">
            <option value="name">Sort: name</option>
            <option value="mailboxes">Sort: most mailboxes</option>
            <option value="dns">Sort: DNS problems first</option>
          </select>
        </div>

        <div className="max-h-72 divide-y divide-[var(--border-hairline)] overflow-y-auto lg:max-h-none lg:flex-1">
          {filteredDomains.length === 0 ? (
            store.loading && store.domains.length === 0 ? (
              <div className="p-3"><SectionSkeleton rows={4} label="Loading domains" /></div>
            ) : store.domains.length === 0 ? (
              <EmptyState
                icon={<Globe className="h-7 w-7" />}
                title="No domains yet"
                actionLabel="Start guided setup"
                onAction={() => setWizardOpen(true)}
              />
            ) : (
              <EmptyState
                title="No domains match"
                actionLabel="Clear filter"
                onAction={() => setSearch("")}
              />
            )
          ) : (
            filteredDomains.map((dom) => {
              const active = selectedDomain?.domain === dom.domain;
              const mbCount = store.mailboxes.filter((m) => m.domain === dom.domain).length;
              const alCount = store.aliases.filter((a) => a.domain === dom.domain).length;
              return (
                <button key={dom.domain} type="button" aria-current={active ? "true" : undefined} onClick={() => setSelectedDomainName(dom.domain)} className={`relative flex w-full flex-col gap-1 px-3.5 py-3 text-left transition ${active ? "bg-[var(--accent-soft)]/80" : "hover:bg-[var(--bg-hover)]/60"}`}>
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
                    <span className="flex shrink-0 gap-1">
                      {dnsPending(dom.domain) > 0 && (
                        <span className="rounded-full bg-amber-500/12 px-1.5 py-0.5 text-[10.5px] font-semibold text-amber-700 dark:text-amber-300">
                          {dnsPending(dom.domain)} DNS pending
                        </span>
                      )}
                      {dom.backup_mx && <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-[var(--text-secondary)]">Backup MX</span>}
                    </span>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </aside>

      <section className="flex min-w-0 flex-1 flex-col gap-4 lg:overflow-y-auto">
        {!selectedDomain ? (
          store.loading && store.domains.length === 0 ? (
            <div className="flex-1 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
              <SectionSkeleton rows={5} label="Loading domain" />
            </div>
          ) : (
          <div className="flex flex-1 items-center justify-center rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
            <EmptyState
              icon={<Globe className="h-7 w-7" />}
              title={store.domains.length === 0 ? "No domains yet" : "No domains match"}
              actionLabel={store.domains.length === 0 ? "Start guided setup" : "Clear filter"}
              onAction={store.domains.length === 0 ? () => setWizardOpen(true) : () => setSearch("")}
            />
          </div>
          )
        ) : (
          <>
            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <h2 className="min-w-0 font-mono text-base font-semibold tracking-tight break-all text-[var(--text-primary)]">{selectedDomain.domain}</h2>
                  <CopyButton text={selectedDomain.domain} label="" ariaLabel={`Copy domain ${selectedDomain.domain}`} onFail={() => store.notify("Copy failed", "error")} className="-my-2 w-10 justify-center px-0" />
                  <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold ${selectedDomain.active ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300" : "bg-[var(--bg-subtle)] text-[var(--text-muted)]"}`}>
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    {selectedDomain.active ? "Active" : "Inactive"}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <a href={`/admin/dns/${encodeURIComponent(selectedDomain.domain)}`} className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-[var(--accent-hover)]">
                    <Network className="h-3.5 w-3.5" /> DNS
                  </a>
                  <button type="button" onClick={() => void handleDeleteDomain(selectedDomain.domain)} className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg border border-[var(--border-strong)] p-2 text-[var(--text-secondary)] hover:bg-rose-50 hover:text-rose-700 dark:hover:bg-rose-500/10 dark:hover:text-rose-400 transition-colors" title="Delete domain" aria-label={`Delete domain ${selectedDomain.domain}`}>
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
              {selectedDomain.description && (
                <p className="mt-2 text-xs text-[var(--text-secondary)]">{selectedDomain.description}</p>
              )}
              <div className="mt-3 grid grid-cols-2 gap-2.5 border-t border-[var(--border-hairline)] pt-3 sm:grid-cols-4">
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
                  <div className="text-xs font-medium text-[var(--text-muted)]">Mailbox quota</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold text-[var(--text-primary)] tabular-nums">{formatBytes(selectedDomain.default_mailbox_quota_bytes)}</div>
                </div>
                <div>
                  <div className="text-xs font-medium text-[var(--text-muted)]">Domain cap</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold text-[var(--text-primary)] tabular-nums">{formatBytes(selectedDomain.max_domain_quota_bytes)}</div>
                </div>
              </div>
              <div className="mt-3 flex flex-wrap gap-1.5 text-[11px]">
                <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[var(--text-secondary)]">Backup MX: {selectedDomain.backup_mx ? "on" : "off"}</span>
                <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[var(--text-secondary)]">Relay all recipients: {selectedDomain.relay_all_recipients ? "on" : "off"}</span>
              </div>
              <DomainFeatures key={selectedDomain.domain} domain={selectedDomain} store={store} />
            </div>

            {/* DKIM */}
            <div className="overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
              <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[var(--border-hairline)] px-4 py-2.5">
                <h3 className="flex items-center gap-1.5 text-sm font-semibold text-[var(--text-primary)]">
                  <KeyRound className="h-4 w-4 text-[var(--accent)]" /> DKIM keys
                  <InfoTip label="About DKIM keys" text="Generate a key, then publish its TXT record in DNS. Rotating deactivates the old key — update DNS after." />
                </h3>
                <div className="flex w-full flex-wrap items-center gap-2 text-xs sm:w-auto">
                  <input aria-label="DKIM selector" autoComplete="off" value={dkimSelector} onChange={(e) => setDkimSelector(e.target.value)} placeholder="Selector" className="min-w-0 basis-full rounded-lg sm:w-28 sm:basis-auto sm:flex-none border border-[var(--border-strong)] bg-[var(--bg-canvas)] min-h-10 px-2.5 py-2 font-mono outline-none transition focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/25" />
                  <select aria-label="DKIM algorithm" value={dkimAlgo} onChange={(e) => setDkimAlgo(e.target.value as DkimAlgorithm)} className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] min-h-10 px-2.5 py-2 font-mono outline-none transition focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/25">
                    <option value="ed25519">ed25519</option>
                    <option value="rsa2048">rsa2048</option>
                    <option value="rsa4096">rsa4096</option>
                  </select>
                  <button type="button" onClick={() => void loadDkim(selectedDomain.domain)} disabled={dkimLoading} className="inline-flex min-h-10 flex-1 items-center justify-center gap-1 rounded-lg border border-[var(--border-strong)] px-2.5 py-2 font-medium sm:flex-none text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-50 transition-colors">
                    <RefreshCw className={`h-3.5 w-3.5 ${dkimLoading ? "animate-spin" : ""}`} /> Refresh
                  </button>
                  <button type="button" onClick={() => void handleGenerateDkim()} disabled={busy} className="min-h-10 flex-1 rounded-lg bg-[var(--accent)] px-3 py-2 font-medium text-white transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50 sm:flex-none">Generate</button>
                  <button type="button" onClick={() => void handleRotateDkim()} disabled={busy} className="min-h-10 flex-1 rounded-lg border border-[var(--border-strong)] px-3 py-2 font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-50 sm:flex-none">Rotate</button>
                </div>
              </div>
              {dkimError ? (
                <div role="alert" className="flex flex-wrap items-center gap-2 px-4 py-4 text-xs text-rose-700 dark:text-rose-400">
                  <span>Failed to load DKIM keys: {dkimError}</span>
                  <button type="button" onClick={() => void loadDkim(selectedDomain.domain)} className="inline-flex min-h-10 items-center font-semibold underline">Retry</button>
                </div>
              ) : dkimLoading ? (
                <div className="px-4 py-4"><SectionSkeleton rows={2} label="Loading DKIM keys" /></div>
              ) : dkimKeys.length === 0 ? (
                <div className="px-4 py-6 text-center text-xs text-[var(--text-muted)]">
                  No DKIM keys yet.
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
                      <div className="mt-2 flex items-start gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] min-h-10 px-2.5 py-2">
                        <code className="min-w-0 flex-1 font-mono text-[11.5px] break-all text-[var(--text-primary)]">{key.dns_txt_record}</code>
                        <button type="button" onClick={() => void copyValue(key.id, key.dns_txt_record)} className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] min-h-10 px-2 py-2 text-[11px] font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors">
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
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 backdrop-blur-[1px] sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label="Add domain" onClick={() => setModalOpen(false)}>
          <div className="mx-pop max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-t-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-sm sm:max-h-[90vh] sm:rounded-xl sm:pb-4" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">Add domain <span className="font-normal text-[var(--text-muted)]">· Step {step} of 3</span></h2>
              <button type="button" onClick={() => setModalOpen(false)} aria-label="Close" className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg p-2 transition-colors text-[var(--text-secondary)] hover:text-[var(--text-primary)]"><X className="h-4 w-4" /></button>
            </div>

            {step === 1 && (
              <div className="mt-4 space-y-3 text-xs">
                <div>
                  <label className={labelCls} htmlFor="new-domain">Domain</label>
                  <input id="new-domain" autoFocus autoComplete="off" autoCapitalize="none" spellCheck={false} placeholder="example.com" value={newDomain} onChange={(e) => setNewDomain(e.target.value)} aria-invalid={newDomain.trim() !== "" && !domainValid} aria-describedby="new-domain-hint" className={inputCls} />
                  {newDomain.trim() !== "" && !domainValid && (
                    <p id="new-domain-hint" role="alert" className="mt-1 text-[11px] text-rose-700 dark:text-rose-400">{domainError(newDomain)}</p>
                  )}
                </div>
                <div>
                  <label className={labelCls} htmlFor="new-domain-desc">Description</label>
                  <input id="new-domain-desc" placeholder="Description (optional)" value={newDesc} onChange={(e) => setNewDesc(e.target.value)} className={`${inputCls} font-sans`} />
                </div>
                <div className="grid grid-cols-1 gap-2.5 min-[420px]:grid-cols-2">
                  <div>
                    <label className={labelCls}>Max mailboxes</label>
                    <input type="number" min={1} max={10000} value={newMaxMailboxes} onChange={(e) => setNewMaxMailboxes(Math.max(0, Number(e.target.value) || 0))} className={inputCls} />
                  </div>
                  <div>
                    <label className={labelCls}>Max aliases</label>
                    <input type="number" min={1} max={10000} value={newMaxAliases} onChange={(e) => setNewMaxAliases(Math.max(0, Number(e.target.value) || 0))} className={inputCls} />
                  </div>
                  <div>
                    <label className={labelCls}>Mailbox quota (GB)</label>
                    <input type="number" min={1} max={1000} value={newMailboxQuotaGb} onChange={(e) => setNewMailboxQuotaGb(Math.max(0, Number(e.target.value) || 0))} className={inputCls} />
                  </div>
                  <div>
                    <label className={labelCls}>Domain cap (GB)</label>
                    <input type="number" min={1} max={10000} value={newDomainQuotaGb} onChange={(e) => setNewDomainQuotaGb(Math.max(0, Number(e.target.value) || 0))} className={inputCls} />
                  </div>
                </div>
                <div className="space-y-1.5 text-[var(--text-secondary)]">
                  <label className="flex min-h-10 items-center gap-2"><input type="checkbox" checked={newActive} onChange={(e) => setNewActive(e.target.checked)} className="h-4 w-4 shrink-0 accent-[var(--accent)]" /> Active</label>
                  <label className="flex min-h-10 items-center gap-2"><input type="checkbox" checked={newBackupMx} onChange={(e) => setNewBackupMx(e.target.checked)} className="h-4 w-4 shrink-0 accent-[var(--accent)]" /> Backup MX<InfoTip label="About backup MX" text="Accept mail for this domain when the main server is down, and deliver it later." /></label>
                  <label className="flex min-h-10 items-center gap-2"><input type="checkbox" checked={newRelayAll} onChange={(e) => setNewRelayAll(e.target.checked)} className="h-4 w-4 shrink-0 accent-[var(--accent)]" /> Relay all recipients<InfoTip label="About relay all" text="Relay every recipient of this domain to another server instead of local mailboxes." /></label>
                </div>
                <div className="flex justify-end pt-2">
                  <button type="button" disabled={!domainValid} onClick={() => setStep(2)} className="mx-btn mx-btn-primary">Next</button>
                </div>
              </div>
            )}

            {step === 2 && (
              <div className="mt-4 space-y-3 text-xs">
                <label className="flex min-h-10 items-center gap-2 text-[var(--text-secondary)]">
                  <input type="checkbox" checked={createDkim} onChange={(e) => setCreateDkim(e.target.checked)} className="h-4 w-4 shrink-0 accent-[var(--accent)]" />
                  Generate DKIM key (selector <span className="font-mono">mailox</span>)
                </label>
                <div role="radiogroup" aria-label="DKIM algorithm" className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-3">
                  {(["ed25519", "rsa2048", "rsa4096"] as DkimAlgorithm[]).map((algo) => (
                    <button key={algo} type="button" role="radio" aria-checked={newDkimAlgo === algo} disabled={!createDkim} onClick={() => setNewDkimAlgo(algo)} className={`min-h-10 rounded-lg border p-2.5 text-left transition-colors disabled:opacity-50 ${newDkimAlgo === algo ? "border-[var(--accent)] bg-[var(--accent-soft)]" : "border-[var(--border-strong)] bg-[var(--bg-canvas)]"}`}>
                      <div className="font-mono text-xs font-semibold text-[var(--text-primary)] uppercase">{algo}</div>
                      <div className="mt-0.5 text-[11px] text-[var(--text-secondary)]">{algo === "ed25519" ? "Compact modern key" : "Broad MTA support"}</div>
                    </button>
                  ))}
                </div>
                <div className="flex justify-between pt-2">
                  <button type="button" onClick={() => setStep(1)} className="mx-btn mx-btn-outline">Back</button>
                  <button type="button" onClick={() => void handleCreateDomain()} disabled={busy} className="mx-btn mx-btn-primary">
                    {busy ? "Creating…" : "Create domain"}
                  </button>
                </div>
              </div>
            )}

            {step === 3 && createdDomain && (
              <div className="mt-4 space-y-3 text-xs">
                <div className="flex items-start gap-2 rounded-lg bg-emerald-100 p-3 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>
                    <span className="font-mono font-semibold">{createdDomain}</span> created. Publish
                    its DNS records, then verify them.
                    {createNote && <span className="mt-1 block">{createNote}</span>}
                  </span>
                </div>
                <div className="flex flex-wrap justify-end gap-2 pt-2">
                  <button type="button" onClick={() => setModalOpen(false)} className="mx-btn mx-btn-outline">Done</button>
                  <a href={`/admin/dns/${encodeURIComponent(createdDomain)}`} className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] min-h-10 px-4 py-2 font-semibold text-white hover:bg-[var(--accent-hover)] transition-colors">
                    <Network className="h-3.5 w-3.5" /> Open DNS
                  </a>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
      <SetupWizard store={store} open={wizardOpen} onClose={() => setWizardOpen(false)} />
    </div>
  );
}
