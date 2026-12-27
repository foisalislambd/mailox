/**
 * Guided setup: domain → DNS check → mailbox → test mail.
 * Plain language, one decision per step, copy buttons everywhere.
 * Reachable from Overview / Domains (empty state + button).
 */
import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Globe,
  LogIn,
  Mail,
  Network,
  RefreshCw,
  Send,
  UserPlus,
  X,
} from "lucide-react";
import { mailoxApi } from "../../lib/api";
import {
  domainError,
  errMsg,
  impersonateMailbox,
  isSuperAdmin,
  localPartError,
} from "../../lib/adminEasy";
import type { MailoxStore } from "../../lib/useMailoxData";
import type { DnsRecordsResponse } from "../../types/api";
import { CopyButton, FieldError, PasswordField, ShareSummary } from "./AdminEasy";
import { useConfirm } from "../shared";

const STEPS = [
  { label: "Domain", icon: Globe },
  { label: "DNS", icon: Network },
  { label: "Mailbox", icon: UserPlus },
  { label: "Test mail", icon: Send },
] as const;

export function SetupWizard({
  store,
  open,
  onClose,
  initialStep = 0,
}: {
  store: MailoxStore;
  open: boolean;
  onClose: () => void;
  initialStep?: number;
}) {
  const confirm = useConfirm();
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);

  // Step 1 — domain
  const [domainInput, setDomainInput] = useState("");
  const [domainTouched, setDomainTouched] = useState(false);
  const [domain, setDomain] = useState("");

  // Step 2 — DNS
  const [dns, setDns] = useState<DnsRecordsResponse | null>(null);
  const [dnsLoading, setDnsLoading] = useState(false);
  const [dnsError, setDnsError] = useState<string | null>(null);

  // Step 3 — mailbox
  const [localPart, setLocalPart] = useState("");
  const [localTouched, setLocalTouched] = useState(false);
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [createdEmail, setCreatedEmail] = useState<string | null>(null);
  const [testEmail, setTestEmail] = useState("");

  useEffect(() => {
    if (!open) return;
    setStep(initialStep);
    setDomain(store.domains[0]?.domain ?? "");
    setDomainInput("");
    setDomainTouched(false);
    setDns(null);
    setDnsError(null);
    setLocalPart("");
    setLocalTouched(false);
    setDisplayName("");
    setPassword("");
    setCreatedEmail(null);
    setTestEmail(store.mailboxes[0]?.username ?? "");
    // Reset only when opened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const checkDns = useCallback(
    async (target: string) => {
      if (!target) return;
      setDnsLoading(true);
      setDnsError(null);
      try {
        const res = await mailoxApi.getDomainDns(target);
        setDns(res);
        // Keep Overview's DNS summary fresh.
        store.setDnsChecks((prev) => ({
          ...prev,
          [target]: (res.records ?? []).map((r) => ({
            type: (["MX", "TXT", "SRV", "CNAME"].includes(r.record_type)
              ? r.record_type
              : "TXT") as "MX" | "TXT" | "SRV" | "CNAME",
            label: r.record_type,
            host: r.name,
            value: r.priority != null ? `${r.priority} ${r.value}` : r.value,
            priority: r.priority ?? undefined,
            status: r.status === "ok" ? "verified" : r.status === "missing" ? "missing" : "warning",
            detail: r.purpose,
          })),
        }));
      } catch (err) {
        setDns(null);
        setDnsError(errMsg(err));
      } finally {
        setDnsLoading(false);
      }
    },
    // store setters are stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  useEffect(() => {
    if (open && step === 1 && domain && !dns && !dnsLoading) void checkDns(domain);
  }, [open, step, domain, dns, dnsLoading, checkDns]);

  if (!open) return null;

  const copyFail = () => store.notify("Copy failed — select the text and copy it manually", "error");
  const newDomainErr = domainError(domainInput);
  const domainExists = store.domains.some(
    (d) => d.domain === domainInput.trim().toLowerCase()
  );

  const submitDomain = async () => {
    if (busy) return;
    // Existing domain picked from the list: nothing to create.
    if (!domainInput.trim() && domain) {
      setStep(1);
      return;
    }
    setDomainTouched(true);
    if (newDomainErr) return;
    const clean = domainInput.trim().toLowerCase();
    if (domainExists) {
      setDomain(clean);
      setStep(1);
      return;
    }
    setBusy(true);
    try {
      const created = await mailoxApi.createDomain({ domain: clean, active: true });
      store.setDomains((prev) => [...prev.filter((d) => d.domain !== created.domain), created]);
      setDomain(created.domain);
      store.notify(`Domain ${created.domain} added`, "success");
      // DKIM key so the DNS step can show a real TXT record (best effort).
      try {
        await mailoxApi.generateDkimKey(created.domain, "mailox", "ed25519");
      } catch {
        store.notify("DKIM key could not be generated — add one from the Domains page", "error");
      }
      setDns(null);
      setStep(1);
    } catch (err) {
      store.notify(`Could not add domain: ${errMsg(err)}`, "error");
    } finally {
      setBusy(false);
    }
  };

  const submitMailbox = async () => {
    if (busy || createdEmail) {
      if (createdEmail) setStep(3);
      return;
    }
    setLocalTouched(true);
    if (localPartError(localPart) || password.length < 10) return;
    setBusy(true);
    try {
      const created = await mailoxApi.createMailbox({
        local_part: localPart.trim().toLowerCase(),
        domain,
        display_name: displayName.trim() || localPart.trim(),
        password,
        active: true,
      });
      store.setMailboxes((prev) => [
        created,
        ...prev.filter((m) => m.username !== created.username),
      ]);
      setCreatedEmail(created.username);
      store.notify(`Mailbox ${created.username} created`, "success");
    } catch (err) {
      store.notify(`Could not create mailbox: ${errMsg(err)}`, "error");
    } finally {
      setBusy(false);
    }
  };

  const testTarget = createdEmail ?? (testEmail || null);
  const loginAsCreated = async () => {
    if (!testTarget || busy) return;
    if (!(await confirm({ title: `Open webmail as ${testTarget}?`, message: "You can return to admin from the banner there.", confirmLabel: "Open webmail" }))) return;
    setBusy(true);
    try {
      await impersonateMailbox(testTarget);
      window.location.assign("/webmail");
    } catch (err) {
      store.notify(`Login as user failed: ${errMsg(err)}`, "error");
      setBusy(false);
    }
  };

  const dnsOk = dns?.records.filter((r) => r.status === "ok").length ?? 0;
  const dnsTotal = dns?.records.length ?? 0;
  const dnsRequiredMissing =
    dns?.records.filter((r) => r.required && r.status !== "ok").length ?? 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/35 backdrop-blur-[1px] sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Set up mail"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="mx-pop flex max-h-[94dvh] w-full max-w-lg flex-col rounded-t-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-sm sm:max-h-[92vh] sm:rounded-xl"
      >
        <div className="flex items-center justify-between gap-2 px-4 pt-4">
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">Set up mail</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close setup"
            className="-my-2 inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Progress */}
        <ol className="flex items-center gap-1 px-4 pt-3" aria-label="Setup progress">
          {STEPS.map((s, i) => {
            const Icon = s.icon;
            const done = i < step;
            const current = i === step;
            return (
              <li key={s.label} className="flex flex-1 items-center gap-1 last:flex-none">
                <span
                  aria-current={current ? "step" : undefined}
                  className={`flex items-center gap-1.5 rounded-full px-2 py-1 text-[11px] font-medium whitespace-nowrap ${
                    current
                      ? "bg-[var(--accent-soft)] text-[var(--accent-text)]"
                      : done
                        ? "text-emerald-700 dark:text-emerald-300"
                        : "text-[var(--text-muted)]"
                  }`}
                >
                  {done ? <Check className="h-3.5 w-3.5" /> : <Icon className="h-3.5 w-3.5" />}
                  <span className="hidden min-[420px]:inline">{s.label}</span>
                </span>
                {i < STEPS.length - 1 && (
                  <span aria-hidden="true" className={`h-px flex-1 ${done ? "bg-emerald-500/50" : "bg-[var(--border-hairline)]"}`} />
                )}
              </li>
            );
          })}
        </ol>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 pb-[max(1rem,env(safe-area-inset-bottom))] text-xs sm:pb-4">
          {step === 0 && (
            <div className="space-y-3">
              <p className="text-[13px] text-[var(--text-secondary)]">
                Which domain will receive mail? Example: <span className="font-mono">example.com</span>
              </p>
              {store.domains.length > 0 && (
                <label className="block">
                  <span className="mx-label">Use an existing domain</span>
                  <select
                    value={domain}
                    onChange={(e) => {
                      setDomain(e.target.value);
                      setDomainInput("");
                      setDns(null);
                    }}
                    className="mx-input font-mono"
                  >
                    {store.domains.map((d) => (
                      <option key={d.domain} value={d.domain}>
                        {d.domain}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <div>
                <label className="mx-label" htmlFor="wizard-domain">
                  {store.domains.length > 0 ? "…or add a new domain" : "Domain"}
                </label>
                <input
                  id="wizard-domain"
                  autoFocus={store.domains.length === 0}
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  placeholder="example.com"
                  value={domainInput}
                  onChange={(e) => setDomainInput(e.target.value)}
                  onBlur={() => setDomainTouched(true)}
                  aria-invalid={domainTouched && domainInput.trim() !== "" && !!newDomainErr}
                  aria-describedby="wizard-domain-error"
                  className="mx-input font-mono"
                />
                {domainTouched && domainInput.trim() !== "" && (
                  <FieldError id="wizard-domain-error" message={newDomainErr} />
                )}
                {domainExists && !newDomainErr && (
                  <p className="mt-1 text-[11px] text-[var(--text-muted)]">
                    Already added — Next will check its DNS.
                  </p>
                )}
              </div>
              <div className="flex justify-end pt-1">
                <button
                  type="button"
                  disabled={busy || (!domainInput.trim() && !domain)}
                  onClick={() => void submitDomain()}
                  className="mx-btn mx-btn-primary"
                >
                  {busy ? "Adding…" : domainInput.trim() && !domainExists ? "Add domain" : "Next"}
                </button>
              </div>
            </div>
          )}

          {step === 1 && (
            <div className="space-y-3">
              <p className="text-[13px] text-[var(--text-secondary)]">
                Add these records where you manage DNS for{" "}
                <span className="font-mono font-semibold text-[var(--text-primary)]">{domain}</span>,
                then re-check. DNS changes can take a while to appear.
              </p>
              {dnsError ? (
                <div role="alert" className="rounded-lg border border-rose-500/25 bg-rose-500/10 px-3 py-2.5 text-rose-800 dark:text-rose-200">
                  Could not check DNS: {dnsError}
                </div>
              ) : dnsLoading && !dns ? (
                <div role="status" className="space-y-2" aria-label="Checking DNS">
                  {[0, 1, 2].map((i) => (
                    <span key={i} className="mx-skeleton block h-10 w-full" />
                  ))}
                </div>
              ) : dns ? (
                <>
                  <p aria-live="polite" className="flex items-center gap-1.5 font-medium text-[var(--text-primary)]">
                    {dnsRequiredMissing === 0 ? (
                      <>
                        <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                        All required records look good ({dnsOk}/{dnsTotal}).
                      </>
                    ) : (
                      <>
                        <AlertTriangle className="h-4 w-4 text-amber-600" />
                        {dnsRequiredMissing} required record{dnsRequiredMissing === 1 ? "" : "s"} still
                        missing ({dnsOk}/{dnsTotal} OK).
                      </>
                    )}
                  </p>
                  <ul className="divide-y divide-[var(--border-hairline)] rounded-xl border border-[var(--border-hairline)]">
                    {dns.records.map((rec, i) => (
                      <li key={`${rec.record_type}-${rec.name}-${i}`} className="px-3 py-2.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-[11px] font-bold text-[var(--text-primary)]">
                            {rec.record_type}
                          </span>
                          <span
                            className={`rounded-full px-2 py-0.5 text-[11px] font-semibold capitalize ${
                              rec.status === "ok"
                                ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
                                : rec.status === "missing"
                                  ? "bg-rose-500/12 text-rose-700 dark:text-rose-300"
                                  : "bg-amber-500/12 text-amber-700 dark:text-amber-300"
                            }`}
                          >
                            {rec.status === "ok" ? "Found" : rec.status}
                          </span>
                          {rec.required && rec.status !== "ok" && (
                            <span className="text-[11px] font-medium text-rose-700 dark:text-rose-300">Required</span>
                          )}
                          <span className="text-[11px] text-[var(--text-muted)]">{rec.purpose}</span>
                        </div>
                        <div className="mt-1.5 flex items-start gap-1">
                          <code className="min-w-0 flex-1 font-mono text-[11.5px] break-all text-[var(--text-secondary)]">
                            {rec.name}
                            {rec.priority != null ? ` · priority ${rec.priority}` : ""} → {rec.value}
                          </code>
                          <CopyButton
                            text={rec.value}
                            label="Copy value"
                            ariaLabel={`Copy ${rec.record_type} value`}
                            onFail={copyFail}
                            className="-my-2"
                          />
                        </div>
                      </li>
                    ))}
                  </ul>
                </>
              ) : null}
              <div className="flex flex-wrap justify-between gap-2 pt-1">
                <button type="button" onClick={() => setStep(0)} className="mx-btn mx-btn-outline">
                  Back
                </button>
                <span className="flex gap-2">
                  <button
                    type="button"
                    disabled={dnsLoading}
                    onClick={() => void checkDns(domain)}
                    className="mx-btn mx-btn-outline"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${dnsLoading ? "animate-spin" : ""}`} />
                    {dnsLoading ? "Checking…" : "Re-check"}
                  </button>
                  <button type="button" onClick={() => setStep(2)} className="mx-btn mx-btn-primary">
                    {dnsRequiredMissing > 0 ? "Continue anyway" : "Next"}
                  </button>
                </span>
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-3">
              {createdEmail ? (
                <>
                  <p className="flex items-center gap-1.5 text-[13px] font-medium text-[var(--text-primary)]">
                    <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                    Mailbox <span className="font-mono">{createdEmail}</span> is ready.
                  </p>
                  <ShareSummary email={createdEmail} password={password} onCopyFail={copyFail} />
                </>
              ) : (
                <>
                  <p className="text-[13px] text-[var(--text-secondary)]">
                    Create the first mailbox on{" "}
                    <span className="font-mono font-semibold text-[var(--text-primary)]">{domain}</span>.
                    A strong password is generated for you.
                  </p>
                  <div>
                    <label className="mx-label" htmlFor="wizard-local">
                      Email address
                    </label>
                    <span className="flex items-center gap-1.5">
                      <input
                        id="wizard-local"
                        autoFocus
                        autoComplete="off"
                        autoCapitalize="none"
                        spellCheck={false}
                        placeholder="sales"
                        value={localPart}
                        onChange={(e) => setLocalPart(e.target.value)}
                        onBlur={() => setLocalTouched(true)}
                        aria-invalid={localTouched && !!localPartError(localPart)}
                        aria-describedby="wizard-local-error"
                        className="mx-input min-w-0 flex-1 font-mono"
                      />
                      <span className="shrink-0 font-mono text-[var(--text-muted)]">@{domain}</span>
                    </span>
                    {localTouched && (
                      <FieldError id="wizard-local-error" message={localPartError(localPart)} />
                    )}
                  </div>
                  <label className="block">
                    <span className="mx-label">Display name (optional)</span>
                    <input
                      placeholder="Sales Team"
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      className="mx-input"
                    />
                  </label>
                  <PasswordField
                    id="wizard-password"
                    value={password}
                    onChange={setPassword}
                    autoGenerate
                    onCopyFail={copyFail}
                  />
                </>
              )}
              <div className="flex justify-between gap-2 pt-1">
                <button type="button" onClick={() => setStep(1)} className="mx-btn mx-btn-outline">
                  Back
                </button>
                <button
                  type="button"
                  disabled={busy || (!createdEmail && password.length < 10)}
                  onClick={() => void submitMailbox()}
                  className="mx-btn mx-btn-primary"
                >
                  {busy ? "Creating…" : createdEmail ? "Next" : "Create mailbox"}
                </button>
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-3">
              <p className="text-[13px] text-[var(--text-secondary)]">
                Send a test email to{" "}
                <span className="font-mono font-semibold text-[var(--text-primary)]">
                  {testTarget ?? `someone@${domain}`}
                </span>{" "}
                from any other account (e.g. your personal Gmail), then open the mailbox to confirm it
                arrived. Also send one reply out to check sending.
              </p>
              {dnsRequiredMissing > 0 && (
                <p className="flex items-start gap-1.5 rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 py-2.5 text-amber-800 dark:text-amber-200">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  {dnsRequiredMissing} required DNS record{dnsRequiredMissing === 1 ? " is" : "s are"} still
                  missing — test mail may not arrive until DNS is published and has propagated.
                </p>
              )}
              {!createdEmail && store.mailboxes.length > 0 && (
                <label className="block">
                  <span className="mx-label">Mailbox to test</span>
                  <select value={testEmail} onChange={(e) => setTestEmail(e.target.value)} className="mx-input font-mono">
                    {store.mailboxes.map((m) => (
                      <option key={m.username} value={m.username}>{m.username}</option>
                    ))}
                  </select>
                </label>
              )}
              <div className="flex flex-wrap gap-2">
                {testTarget && (
                  <CopyButton text={testTarget} label="Copy address" onFail={copyFail} className="border border-[var(--border-strong)]" />
                )}
                {testTarget && isSuperAdmin(store.currentUser) && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void loginAsCreated()}
                    className="mx-btn mx-btn-outline"
                  >
                    <LogIn className="h-3.5 w-3.5" />
                    Open webmail as user
                  </button>
                )}
                <a
                  href={`/admin/dns/${encodeURIComponent(domain)}`}
                  className="mx-btn mx-btn-outline"
                >
                  <Network className="h-3.5 w-3.5" /> DNS records
                </a>
              </div>
              <p className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                <Mail className="h-3.5 w-3.5" />
                No test mail after a few minutes? Check the Queue and Quarantine pages.
              </p>
              <div className="flex justify-between gap-2 pt-1">
                <button type="button" onClick={() => setStep(2)} className="mx-btn mx-btn-outline">
                  Back
                </button>
                <button type="button" onClick={onClose} className="mx-btn mx-btn-primary">
                  Done
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
