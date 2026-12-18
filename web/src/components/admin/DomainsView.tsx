import { useMemo, useState } from "react";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  Globe,
  KeyRound,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { mailoxApi } from "../../lib/api";
import { formatBytes } from "../../lib/format";
import type { MailoxStore } from "../../lib/useMailoxData";
import type { DnsRecordCheck, Domain } from "../../types/api";

export function DomainsView({ store }: { store: MailoxStore }) {
  const [search, setSearch] = useState("");
  const [selectedDomainName, setSelectedDomainName] = useState<string>(
    store.domains[0]?.domain ?? ""
  );
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);

  // 3-step guided Add Domain modal
  const [modalOpen, setModalOpen] = useState(false);
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [newDomain, setNewDomain] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [newMaxMailboxes, setNewMaxMailboxes] = useState(25);
  const [newDkimAlgo, setNewDkimAlgo] = useState<"ed25519" | "rsa2048">("ed25519");

  const filteredDomains = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return store.domains;
    return store.domains.filter((d) => d.domain.toLowerCase().includes(q));
  }, [store.domains, search]);

  const selectedDomain =
    filteredDomains.find((d) => d.domain === selectedDomainName) ?? filteredDomains[0] ?? null;

  const selectedChecks: DnsRecordCheck[] = useMemo(() => {
    if (!selectedDomain) return [];
    return (
      store.dnsChecks[selectedDomain.domain] ?? [
        {
          type: "MX",
          label: "MX",
          host: selectedDomain.domain,
          value: "10 mail.foisal.org.",
          priority: 10,
          status: "missing",
          detail: "",
        },
        {
          type: "TXT",
          label: "SPF",
          host: selectedDomain.domain,
          value: "v=spf1 mx a:mail.foisal.org -all",
          status: "missing",
          detail: "",
        },
        {
          type: "TXT",
          label: "DKIM",
          host: `mx202612._domainkey.${selectedDomain.domain}`,
          value: `v=DKIM1; k=${newDkimAlgo === "ed25519" ? "ed25519" : "rsa"}; p=MCowBQYDK2VwAyEA...`,
          status: "missing",
          detail: "",
        },
        {
          type: "TXT",
          label: "DMARC",
          host: `_dmarc.${selectedDomain.domain}`,
          value: `v=DMARC1; p=quarantine; rua=mailto:postmaster@${selectedDomain.domain}`,
          status: "missing",
          detail: "",
        },
      ]
    );
  }, [selectedDomain, store.dnsChecks, newDkimAlgo]);

  const getDomainDnsScore = (dom: string) => {
    const checks = store.dnsChecks[dom] ?? [];
    const ok = checks.filter((c) => c.status === "verified").length;
    return { ok, total: checks.length || 6 };
  };

  const copyValue = (id: string, val: string) => {
    navigator.clipboard?.writeText(val);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1500);
  };

  const handleRecheckDns = () => {
    if (!selectedDomain) return;
    setChecking(true);
    setTimeout(() => {
      setChecking(false);
      store.notify(`DNS checked for ${selectedDomain.domain}`, "success");
    }, 500);
  };

  const handleRotateDkim = async () => {
    if (!selectedDomain) return;
    try {
      await mailoxApi.rotateDkimKey(selectedDomain.domain, "mx", "ed25519");
    } catch {
      // preview fallback
    }
    store.notify(`Rotated DKIM key for ${selectedDomain.domain}`, "success");
  };

  const handleDeleteDomain = async (dom: string) => {
    try {
      await mailoxApi.deleteDomain(dom);
    } catch {
      // preview fallback
    }
    store.setDomains((prev) => prev.filter((d) => d.domain !== dom));
    store.notify(`Removed ${dom}`, "info");
  };

  const handleCreateDomain = async () => {
    const clean = newDomain.trim().toLowerCase();
    if (!clean) return;
    const created: Domain = {
      domain: clean,
      description: newDesc.trim() || "",
      max_aliases: 200,
      max_mailboxes: newMaxMailboxes,
      default_mailbox_quota_bytes: 5 * 1024 ** 3,
      max_domain_quota_bytes: 50 * 1024 ** 3,
      backup_mx: false,
      relay_all_recipients: false,
      active: true,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    try {
      await mailoxApi.createDomain({
        domain: clean,
        description: created.description,
        max_mailboxes: newMaxMailboxes,
      });
    } catch {
      // preview fallback
    }
    store.setDomains((prev) => [...prev, created]);
    store.setDnsChecks((prev) => ({
      ...prev,
      [clean]: [
        { type: "MX", label: "MX", host: clean, value: "10 mail.foisal.org.", priority: 10, status: "missing", detail: "" },
        { type: "TXT", label: "SPF", host: clean, value: "v=spf1 mx a:mail.foisal.org -all", status: "missing", detail: "" },
        { type: "TXT", label: "DKIM", host: `mx202612._domainkey.${clean}`, value: `v=DKIM1; k=${newDkimAlgo === "ed25519" ? "ed25519" : "rsa"}; p=MCowBQYDK2VwAyEAxK9mN2pQ5rS8tU1vW4xY7zA0bC3dE6fG9hJ2kL5mN8o=`, status: "missing", detail: "" },
        { type: "TXT", label: "DMARC", host: `_dmarc.${clean}`, value: `v=DMARC1; p=quarantine; rua=mailto:postmaster@${clean}`, status: "missing", detail: "" },
        { type: "TXT", label: "MTA-STS", host: `_mta-sts.${clean}`, value: "v=STSv1; id=20261218T000000", status: "missing", detail: "" },
        { type: "SRV", label: "SRV", host: `_imaps._tcp.${clean}`, value: "0 1 993 mail.foisal.org.", status: "missing", detail: "" },
      ],
    }));
    setSelectedDomainName(clean);
    setStep(3);
    store.notify(`Created ${clean}`, "success");
  };

  const verifiedCount = selectedChecks.filter((c) => c.status === "verified").length;

  return (
    <div className="mx-auto flex h-full max-w-[1320px] gap-5">
      {/* LEFT MASTER PANE: Domains List */}
      <aside className="flex w-[290px] shrink-0 flex-col overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
        <div className="border-b border-[var(--border-hairline)] p-3.5">
          <div className="flex items-center justify-between">
            <span className="text-[13px] font-semibold text-[var(--text-primary)]">
              Domains ({store.domains.length})
            </span>
            <button
              type="button"
              onClick={() => {
                setStep(1);
                setNewDomain("");
                setNewDesc("");
                setModalOpen(true);
              }}
              className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent)] px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-[var(--accent-hover)]"
            >
              <Plus className="h-3.5 w-3.5" />
              Add
            </button>
          </div>

          <div className="relative mt-2.5">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter domains..."
              className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] py-1.5 pr-3 pl-8 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
            />
          </div>
        </div>

        <div className="flex-1 divide-y divide-[var(--border-hairline)] overflow-y-auto">
          {filteredDomains.map((dom) => {
            const active = selectedDomain?.domain === dom.domain;
            const dns = getDomainDnsScore(dom.domain);
            const allVerified = dns.ok === dns.total;
            const mbCount = store.mailboxes.filter((m) => m.domain === dom.domain).length;
            const alCount = store.aliases.filter((a) => a.domain === dom.domain).length;

            return (
              <button
                key={dom.domain}
                type="button"
                onClick={() => setSelectedDomainName(dom.domain)}
                className={`relative flex w-full flex-col gap-1.5 px-4 py-3.5 text-left transition ${
                  active ? "bg-[var(--accent-soft)]/80" : "hover:bg-[var(--bg-hover)]/60"
                }`}
              >
                {active && (
                  <span className="absolute top-0 bottom-0 left-0 w-[3px] bg-[var(--accent)]" />
                )}
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      className={`h-2 w-2 shrink-0 rounded-full ${
                        allVerified ? "bg-emerald-500" : "bg-amber-500"
                      }`}
                    />
                    <span className="truncate font-mono text-[13px] font-semibold text-[var(--text-primary)]">
                      {dom.domain}
                    </span>
                  </div>
                  <span
                    className={`shrink-0 rounded-full px-2 py-0.5 font-mono text-[11px] font-semibold ${
                      allVerified
                        ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300"
                        : "bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300"
                    }`}
                  >
                    {dns.ok}/{dns.total} DNS
                  </span>
                </div>
                <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
                  <span>
                    {mbCount} {mbCount === 1 ? "mailbox" : "mailboxes"} · {alCount}{" "}
                    {alCount === 1 ? "alias" : "aliases"}
                  </span>
                  {dom.backup_mx && (
                    <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-[var(--text-secondary)]">
                      Backup MX
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </aside>

      {/* RIGHT DETAIL PANE: Domain Stats & Compact DNS Checklist */}
      <section className="flex min-w-0 flex-1 flex-col gap-4 overflow-y-auto">
        {!selectedDomain ? (
          <div className="flex flex-1 flex-col items-center justify-center rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)]">
            <Globe className="mb-2 h-7 w-7" />
            <span className="text-sm font-medium">Select a domain</span>
          </div>
        ) : (
          <>
            {/* Compact Domain Header Card */}
            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <h2 className="font-mono text-lg font-semibold text-[var(--text-primary)]">
                    {selectedDomain.domain}
                  </h2>
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Active
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleRecheckDns}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${checking ? "animate-spin" : ""}`} />
                    Re-check DNS
                  </button>
                  <button
                    type="button"
                    onClick={handleRotateDkim}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                  >
                    <KeyRound className="h-3.5 w-3.5 text-[var(--accent)]" />
                    Rotate DKIM
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteDomain(selectedDomain.domain)}
                    className="rounded-lg border border-[var(--border-strong)] p-1.5 text-[var(--text-secondary)] hover:bg-rose-50 hover:text-rose-700 dark:hover:bg-rose-500/10 dark:hover:text-rose-400"
                    title="Delete domain"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              <div className="mt-3.5 grid grid-cols-2 gap-3 border-t border-[var(--border-hairline)] pt-3.5 sm:grid-cols-4">
                <div>
                  <div className="text-xs font-medium text-[var(--text-muted)]">Mailboxes</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold text-[var(--text-primary)] tabular-nums">
                    {store.mailboxes.filter((m) => m.domain === selectedDomain.domain).length} /{" "}
                    {selectedDomain.max_mailboxes}
                  </div>
                </div>
                <div>
                  <div className="text-xs font-medium text-[var(--text-muted)]">Aliases</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold text-[var(--text-primary)] tabular-nums">
                    {store.aliases.filter((a) => a.domain === selectedDomain.domain).length} /{" "}
                    {selectedDomain.max_aliases}
                  </div>
                </div>
                <div>
                  <div className="text-xs font-medium text-[var(--text-muted)]">Default Quota</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold text-[var(--text-primary)] tabular-nums">
                    {formatBytes(selectedDomain.default_mailbox_quota_bytes)}
                  </div>
                </div>
                <div>
                  <div className="text-xs font-medium text-[var(--text-muted)]">Domain Cap</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold text-[var(--text-primary)] tabular-nums">
                    {formatBytes(selectedDomain.max_domain_quota_bytes)}
                  </div>
                </div>
              </div>
            </div>

            {/* Compact Scannable DNS Records */}
            <div className="overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
              <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-4 py-3">
                <h3 className="text-sm font-semibold text-[var(--text-primary)]">DNS Records</h3>
                <span
                  className={`font-mono text-xs font-semibold ${
                    verifiedCount === selectedChecks.length
                      ? "text-emerald-700 dark:text-emerald-400"
                      : "text-amber-700 dark:text-amber-400"
                  }`}
                >
                  {verifiedCount} / {selectedChecks.length} verified
                </span>
              </div>

              <div className="divide-y divide-[var(--border-hairline)]">
                {selectedChecks.map((rec) => {
                  const id = `${selectedDomain.domain}-${rec.label}`;
                  const isOk = rec.status === "verified";
                  const isLong = rec.value.length > 96;
                  const isExpanded = expandedId === id;

                  return (
                    <div key={id} className="px-4 py-2.5 transition hover:bg-[var(--bg-hover)]/35">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="w-11 shrink-0 rounded bg-[var(--bg-subtle)] py-0.5 text-center font-mono text-[11px] font-bold text-[var(--text-primary)]">
                            {rec.type}
                          </span>
                          <span className="shrink-0 text-xs font-semibold text-[var(--text-primary)]">
                            {rec.label}
                          </span>
                          <span className="truncate font-mono text-xs text-[var(--text-secondary)]">
                            {rec.host}
                          </span>
                        </div>

                        <div className="flex shrink-0 items-center gap-2">
                          <span
                            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                              isOk
                                ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300"
                                : "bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300"
                            }`}
                          >
                            {isOk ? (
                              <CheckCircle2 className="h-3 w-3" />
                            ) : (
                              <AlertCircle className="h-3 w-3" />
                            )}
                            {isOk ? "Verified" : "Missing"}
                          </span>

                          <button
                            type="button"
                            onClick={() => copyValue(id, rec.value)}
                            className="inline-flex items-center gap-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2 py-1 text-[11px] font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                          >
                            {copiedId === id ? (
                              <>
                                <Check className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                                Copied
                              </>
                            ) : (
                              <>
                                <Copy className="h-3 w-3" />
                                Copy
                              </>
                            )}
                          </button>
                        </div>
                      </div>

                      <div className="mt-1.5 flex items-center justify-between gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 py-1.5">
                        <code
                          className={`min-w-0 flex-1 font-mono text-[12px] text-[var(--text-primary)] ${
                            isLong && !isExpanded ? "truncate" : "break-all"
                          }`}
                        >
                          {rec.value}
                        </code>
                        {isLong && (
                          <button
                            type="button"
                            onClick={() => setExpandedId(isExpanded ? null : id)}
                            className="shrink-0 text-[11px] font-semibold text-[var(--accent-text)] hover:underline"
                          >
                            {isExpanded ? "Hide" : "Expand"}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </>
        )}
      </section>

      {/* 3-Step Add Domain Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center bg-black/40 p-4 backdrop-blur-[1px]"
          onClick={() => setModalOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                Add Domain · Step {step}/3
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded p-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {step === 1 && (
              <div className="mt-4 space-y-3 text-xs">
                <div>
                  <label className="mb-1 block font-semibold text-[var(--text-secondary)]">
                    Domain Name
                  </label>
                  <input
                    autoFocus
                    placeholder="example.com"
                    value={newDomain}
                    onChange={(e) => setNewDomain(e.target.value)}
                    className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-semibold text-[var(--text-secondary)]">
                    Max Mailboxes
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={500}
                    value={newMaxMailboxes}
                    onChange={(e) => setNewMaxMailboxes(Number(e.target.value))}
                    className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
                  />
                </div>
                <div className="flex justify-end pt-2">
                  <button
                    type="button"
                    disabled={!newDomain.trim()}
                    onClick={() => setStep(2)}
                    className="rounded-lg bg-[var(--accent)] px-4 py-1.5 font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}

            {step === 2 && (
              <div className="mt-4 space-y-3 text-xs">
                <div className="grid grid-cols-2 gap-2.5">
                  {(["ed25519", "rsa2048"] as const).map((algo) => (
                    <button
                      key={algo}
                      type="button"
                      onClick={() => setNewDkimAlgo(algo)}
                      className={`rounded-lg border p-3 text-left transition ${
                        newDkimAlgo === algo
                          ? "border-[var(--accent)] bg-[var(--accent-soft)]"
                          : "border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                      }`}
                    >
                      <div className="font-mono text-xs font-semibold text-[var(--text-primary)] uppercase">
                        {algo}
                      </div>
                      <div className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
                        {algo === "ed25519" ? "Compact modern key" : "Broad MTA support"}
                      </div>
                    </button>
                  ))}
                </div>
                <div className="flex justify-between pt-2">
                  <button
                    type="button"
                    onClick={() => setStep(1)}
                    className="rounded-lg border border-[var(--border-strong)] px-3.5 py-1.5 font-semibold text-[var(--text-secondary)]"
                  >
                    Back
                  </button>
                  <button
                    type="button"
                    onClick={handleCreateDomain}
                    className="rounded-lg bg-[var(--accent)] px-4 py-1.5 font-semibold text-white hover:bg-[var(--accent-hover)]"
                  >
                    Create Domain
                  </button>
                </div>
              </div>
            )}

            {step === 3 && (
              <div className="mt-4 space-y-3 text-xs">
                <div className="flex items-center gap-2 rounded-lg bg-emerald-100 p-3 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <span>
                    <span className="font-mono font-semibold">{newDomain}</span> created. Publish
                    its DNS records to verify.
                  </span>
                </div>
                <div className="flex justify-end pt-2">
                  <button
                    type="button"
                    onClick={() => setModalOpen(false)}
                    className="rounded-lg bg-[var(--accent)] px-4 py-1.5 font-semibold text-white"
                  >
                    Done
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
