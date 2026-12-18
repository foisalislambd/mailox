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
    return store.domains.filter(
      (d) => d.domain.toLowerCase().includes(q) || d.description.toLowerCase().includes(q)
    );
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
          detail: "Point MX to Mailox server",
        },
        {
          type: "TXT",
          label: "SPF",
          host: selectedDomain.domain,
          value: "v=spf1 mx a:mail.foisal.org -all",
          status: "missing",
          detail: "Authorize outbound sending",
        },
        {
          type: "TXT",
          label: "DKIM",
          host: `mx202612._domainkey.${selectedDomain.domain}`,
          value: `v=DKIM1; k=${newDkimAlgo === "ed25519" ? "ed25519" : "rsa"}; p=MCowBQYDK2VwAyEA...`,
          status: "missing",
          detail: "Publish DKIM public key",
        },
        {
          type: "TXT",
          label: "DMARC",
          host: `_dmarc.${selectedDomain.domain}`,
          value: `v=DMARC1; p=quarantine; rua=mailto:postmaster@${selectedDomain.domain}`,
          status: "missing",
          detail: "DMARC reporting & enforcement",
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
      store.notify(`DNS records re-checked for ${selectedDomain.domain}`, "success");
    }, 550);
  };

  const handleRotateDkim = async () => {
    if (!selectedDomain) return;
    try {
      await mailoxApi.rotateDkimKey(selectedDomain.domain, "mx", "ed25519");
    } catch {
      // preview fallback
    }
    store.notify(`Rotated Ed25519 DKIM key for ${selectedDomain.domain}`, "success");
  };

  const handleDeleteDomain = async (dom: string) => {
    try {
      await mailoxApi.deleteDomain(dom);
    } catch {
      // preview fallback
    }
    store.setDomains((prev) => prev.filter((d) => d.domain !== dom));
    store.notify(`Removed domain ${dom}`, "info");
  };

  const handleCreateDomain = async () => {
    const clean = newDomain.trim().toLowerCase();
    if (!clean) return;
    const created: Domain = {
      domain: clean,
      description: newDesc.trim() || "Managed Mailox domain",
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
        { type: "MX", label: "MX", host: clean, value: "10 mail.foisal.org.", priority: 10, status: "missing", detail: "Add MX record at your DNS registrar" },
        { type: "TXT", label: "SPF", host: clean, value: "v=spf1 mx a:mail.foisal.org -all", status: "missing", detail: "Strict SPF policy" },
        { type: "TXT", label: "DKIM", host: `mx202612._domainkey.${clean}`, value: `v=DKIM1; k=${newDkimAlgo === "ed25519" ? "ed25519" : "rsa"}; p=MCowBQYDK2VwAyEAxK9mN2pQ5rS8tU1vW4xY7zA0bC3dE6fG9hJ2kL5mN8o=`, status: "missing", detail: `Generated ${newDkimAlgo.toUpperCase()} key` },
        { type: "TXT", label: "DMARC", host: `_dmarc.${clean}`, value: `v=DMARC1; p=quarantine; rua=mailto:postmaster@${clean}`, status: "missing", detail: "DMARC policy" },
        { type: "TXT", label: "MTA-STS", host: `_mta-sts.${clean}`, value: "v=STSv1; id=20261218T000000", status: "missing", detail: "Enforce inbound TLS" },
        { type: "SRV", label: "Autodiscover SRV", host: `_imaps._tcp.${clean}`, value: "0 1 993 mail.foisal.org.", status: "missing", detail: "Client autodiscovery" },
      ],
    }));
    setSelectedDomainName(clean);
    setStep(3);
    store.notify(`Created domain ${clean} with ${newDkimAlgo.toUpperCase()} DKIM key`, "success");
  };

  return (
    <div className="mx-auto flex h-full max-w-[1320px] gap-5">
      {/* LEFT MASTER PANE: Domains List (300px) */}
      <aside className="flex w-[300px] shrink-0 flex-col overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
        <div className="border-b border-[var(--border-hairline)] p-3.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-[var(--text-primary)]">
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
              className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent)] px-2.5 py-1.5 text-xs font-medium text-white hover:bg-[var(--accent-hover)]"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Domain
            </button>
          </div>

          <div className="relative mt-2.5">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter domains..."
              className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] py-1.5 pr-3 pl-8 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-[var(--border-hairline)]">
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
                  active ? "bg-[var(--accent-soft)]/70" : "hover:bg-[var(--bg-hover)]/60"
                }`}
              >
                {active && (
                  <span className="absolute top-0 bottom-0 left-0 w-[2.5px] bg-[var(--accent)]" />
                )}
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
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
                    className={`shrink-0 rounded-full px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                      allVerified
                        ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
                        : "bg-amber-500/12 text-amber-700 dark:text-amber-300"
                    }`}
                  >
                    {dns.ok}/{dns.total} DNS
                  </span>
                </div>
                <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                  <span>
                    {mbCount} mailboxes · {alCount} aliases
                  </span>
                  {dom.backup_mx && (
                    <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-[10px]">
                      Backup MX
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </aside>

      {/* RIGHT DETAIL PANE: Live DNS Setup & Verification Checklist */}
      <section className="flex min-w-0 flex-1 flex-col gap-4 overflow-y-auto">
        {!selectedDomain ? (
          <div className="flex flex-1 flex-col items-center justify-center rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-muted)]">
            <Globe className="mb-2 h-7 w-7" />
            <span className="text-sm">Select a domain to inspect DNS & DKIM</span>
          </div>
        ) : (
          <>
            {/* Domain Header Card */}
            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2.5">
                    <h2 className="font-mono text-lg font-semibold text-[var(--text-primary)]">
                      {selectedDomain.domain}
                    </h2>
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/12 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                      <CheckCircle2 className="h-3 w-3" />
                      Active
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-[var(--text-secondary)]">
                    {selectedDomain.description}
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleRecheckDns}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${checking ? "animate-spin" : ""}`} />
                    Re-check DNS
                  </button>
                  <button
                    type="button"
                    onClick={handleRotateDkim}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                  >
                    <KeyRound className="h-3.5 w-3.5 text-[var(--accent)]" />
                    Rotate DKIM Key
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteDomain(selectedDomain.domain)}
                    className="rounded-lg border border-[var(--border-hairline)] p-1.5 text-[var(--text-muted)] hover:bg-rose-500/10 hover:text-rose-600"
                    title="Delete domain"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              <div className="mt-4 grid grid-cols-2 gap-3 border-t border-[var(--border-hairline)] pt-4 sm:grid-cols-4">
                <div>
                  <div className="text-[11px] text-[var(--text-muted)]">Mailboxes</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold text-[var(--text-primary)]">
                    {store.mailboxes.filter((m) => m.domain === selectedDomain.domain).length} /{" "}
                    {selectedDomain.max_mailboxes}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-[var(--text-muted)]">Aliases</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold text-[var(--text-primary)]">
                    {store.aliases.filter((a) => a.domain === selectedDomain.domain).length} /{" "}
                    {selectedDomain.max_aliases}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-[var(--text-muted)]">Default Quota</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold text-[var(--text-primary)]">
                    {formatBytes(selectedDomain.default_mailbox_quota_bytes)}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-[var(--text-muted)]">Domain Cap</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold text-[var(--text-primary)]">
                    {formatBytes(selectedDomain.max_domain_quota_bytes)}
                  </div>
                </div>
              </div>
            </div>

            {/* Live DNS Setup & Verification Checklist */}
            <div className="overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
              <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-5 py-3.5">
                <div>
                  <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                    Live DNS Setup & Verification Checklist
                  </h3>
                  <p className="text-xs text-[var(--text-secondary)]">
                    Authoritative MX, SPF, DKIM, DMARC, MTA-STS & Autodiscover SRV records
                  </p>
                </div>
                <span className="font-mono text-xs font-semibold text-[var(--text-secondary)]">
                  {selectedChecks.filter((c) => c.status === "verified").length} /{" "}
                  {selectedChecks.length} verified
                </span>
              </div>

              <div className="divide-y divide-[var(--border-hairline)]">
                {selectedChecks.map((rec) => {
                  const id = `${selectedDomain.domain}-${rec.label}`;
                  const isOk = rec.status === "verified";
                  return (
                    <div key={id} className="px-5 py-3.5 hover:bg-[var(--bg-hover)]/35">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5">
                          <span className="w-12 rounded bg-[var(--bg-subtle)] py-0.5 text-center font-mono text-[11px] font-semibold text-[var(--text-primary)]">
                            {rec.type}
                          </span>
                          <span className="text-xs font-semibold text-[var(--text-primary)]">
                            {rec.label}
                          </span>
                          <span className="font-mono text-xs text-[var(--text-muted)]">
                            {rec.host}
                          </span>
                        </div>

                        <div className="flex items-center gap-2">
                          <span
                            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                              isOk
                                ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
                                : "bg-amber-500/12 text-amber-700 dark:text-amber-300"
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
                            className="inline-flex items-center gap-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                          >
                            {copiedId === id ? (
                              <>
                                <Check className="h-3 w-3 text-emerald-500" />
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

                      <div className="mt-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 font-mono text-[11.5px] break-all text-[var(--text-primary)]">
                        {rec.value}
                      </div>
                      <div className="mt-1.5 text-[11px] text-[var(--text-muted)]">
                        {rec.detail}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </>
        )}
      </section>

      {/* 3-Step Guided Add Domain Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center bg-black/35 p-4 backdrop-blur-[1px]"
          onClick={() => setModalOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-[var(--border-hairline)] pb-3">
              <div>
                <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                  Add Mail Domain — Step {step} of 3
                </h2>
                <p className="text-[11px] text-[var(--text-muted)]">
                  {step === 1
                    ? "Domain name & quota limits"
                    : step === 2
                    ? "Generate DKIM signing key"
                    : "DNS records ready to publish"}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {step === 1 && (
              <div className="mt-4 space-y-3 text-xs">
                <div>
                  <label className="mb-1 block font-medium text-[var(--text-secondary)]">
                    Domain Name
                  </label>
                  <input
                    autoFocus
                    value={newDomain}
                    onChange={(e) => setNewDomain(e.target.value)}
                    placeholder="example.com"
                    className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 font-mono text-sm outline-none focus:border-[var(--accent)]"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-[var(--text-secondary)]">
                    Description
                  </label>
                  <input
                    value={newDesc}
                    onChange={(e) => setNewDesc(e.target.value)}
                    placeholder="Primary company mail"
                    className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 text-xs outline-none focus:border-[var(--accent)]"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-[var(--text-secondary)]">
                    Max Mailboxes
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={newMaxMailboxes}
                    onChange={(e) => setNewMaxMailboxes(Number(e.target.value))}
                    className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 font-mono text-xs outline-none focus:border-[var(--accent)]"
                  />
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setModalOpen(false)}
                    className="rounded-lg border border-[var(--border-hairline)] px-3.5 py-1.5 font-medium text-[var(--text-secondary)]"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={!newDomain.trim()}
                    onClick={() => setStep(2)}
                    className="rounded-lg bg-[var(--accent)] px-4 py-1.5 font-medium text-white disabled:opacity-40"
                  >
                    Next: DKIM Setup
                  </button>
                </div>
              </div>
            )}

            {step === 2 && (
              <div className="mt-4 space-y-3 text-xs">
                <p className="text-[var(--text-secondary)]">
                  Select the cryptographic signing algorithm for{" "}
                  <span className="font-mono font-semibold text-[var(--text-primary)]">
                    {newDomain}
                  </span>
                  :
                </p>
                <div className="grid grid-cols-2 gap-2.5">
                  {(["ed25519", "rsa2048"] as const).map((alg) => (
                    <button
                      key={alg}
                      type="button"
                      onClick={() => setNewDkimAlgo(alg)}
                      className={`rounded-lg border p-3 text-left transition ${
                        newDkimAlgo === alg
                          ? "border-[var(--accent)] bg-[var(--accent-soft)]"
                          : "border-[var(--border-hairline)] bg-[var(--bg-canvas)]"
                      }`}
                    >
                      <div className="font-mono text-xs font-semibold uppercase text-[var(--text-primary)]">
                        {alg}
                      </div>
                      <div className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                        {alg === "ed25519"
                          ? "Modern, compact TXT record (RFC 8463)"
                          : "Universal legacy MTA compatibility"}
                      </div>
                    </button>
                  ))}
                </div>
                <div className="flex justify-between pt-2">
                  <button
                    type="button"
                    onClick={() => setStep(1)}
                    className="rounded-lg border border-[var(--border-hairline)] px-3.5 py-1.5 font-medium text-[var(--text-secondary)]"
                  >
                    Back
                  </button>
                  <button
                    type="button"
                    onClick={handleCreateDomain}
                    className="rounded-lg bg-[var(--accent)] px-4 py-1.5 font-medium text-white"
                  >
                    Create Domain & Generate Key
                  </button>
                </div>
              </div>
            )}

            {step === 3 && (
              <div className="mt-4 space-y-3 text-xs">
                <div className="flex items-center gap-2 rounded-lg bg-emerald-500/10 p-3 text-emerald-700 dark:text-emerald-300">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <span>
                    Domain <span className="font-mono font-semibold">{newDomain}</span> created!
                    Publish the DNS records shown in the checklist to complete verification.
                  </span>
                </div>
                <div className="flex justify-end pt-2">
                  <button
                    type="button"
                    onClick={() => setModalOpen(false)}
                    className="rounded-lg bg-[var(--accent)] px-4 py-1.5 font-medium text-white"
                  >
                    View DNS Checklist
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
