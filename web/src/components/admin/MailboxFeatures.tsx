import { useCallback, useEffect, useState } from "react";
import { Check, Copy, Filter, Forward, Hourglass, Plane, Trash2,
  Info,
} from "lucide-react";
import { mailoxApi } from "../../lib/api";
import { useConfirm } from "../shared";
import type { MailoxStore } from "../../lib/useMailoxData";
import type {
  Mailbox,
  MailboxForwarding,
  SieveActionType,
  SieveFilter,
  SieveMatchField,
  SieveMatchType,
  VacationSettings,
} from "../../types/api";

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

const inputCls =
  "min-h-11 w-full min-w-0 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-[13px] text-[var(--text-primary)] outline-none transition focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/25";
const btnCls =
  "inline-flex min-h-10 items-center justify-center rounded-lg bg-[var(--accent)] px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50";
const cardCls = "rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3.5";

function toLocalInput(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * Per-mailbox user features in the mailbox drawer: edit (quota / active /
 * protocols / password reset), forwarding, vacation/auto-reply, Sieve
 * filters, and temporary alias creation. Everything is wired to the real
 * API; sieve/vacation saves report whether the script was actually
 * pushed to dovecrate (ManageSieve) or only stored.
 */
export function MailboxFeatures({ mailbox, store }: { mailbox: Mailbox; store: MailoxStore }) {
  const confirm = useConfirm();
  const email = mailbox.username;
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Edit mailbox
  const [displayName, setDisplayName] = useState(mailbox.display_name);
  const [quotaGb, setQuotaGb] = useState(Math.max(1, Math.round(mailbox.quota_bytes / 1024 ** 3)));
  const [active, setActive] = useState(mailbox.active);
  const [forcePw, setForcePw] = useState(mailbox.force_pw_update);
  const [protocols, setProtocols] = useState({
    imap_access: mailbox.imap_access,
    pop3_access: mailbox.pop3_access,
    smtp_access: mailbox.smtp_access,
    sieve_access: mailbox.sieve_access,
    dav_access: mailbox.dav_access,
  });
  const [newPassword, setNewPassword] = useState("");

  // Forwarding
  const [forwarding, setForwarding] = useState<MailboxForwarding | null>(null);
  const [fwdDest, setFwdDest] = useState("");
  const [fwdKeep, setFwdKeep] = useState(true);
  const [fwdActive, setFwdActive] = useState(true);

  // Vacation
  const [vacation, setVacation] = useState<VacationSettings | null>(null);
  const [vacActive, setVacActive] = useState(true);
  const [vacSubject, setVacSubject] = useState("");
  const [vacBody, setVacBody] = useState("");
  const [vacStart, setVacStart] = useState("");
  const [vacEnd, setVacEnd] = useState("");
  const [vacInterval, setVacInterval] = useState(1);

  // Sieve filters
  const [filters, setFilters] = useState<SieveFilter[]>([]);
  const [fName, setFName] = useState("");
  const [fField, setFField] = useState<SieveMatchField>("from");
  const [fHeader, setFHeader] = useState("");
  const [fType, setFType] = useState<SieveMatchType>("contains");
  const [fValue, setFValue] = useState("");
  const [fAction, setFAction] = useState<SieveActionType>("fileinto");
  const [fActionValue, setFActionValue] = useState("");
  const [script, setScript] = useState<string | null>(null);

  // Temporary alias
  const [tempTtl, setTempTtl] = useState(24);
  const [createdTemp, setCreatedTemp] = useState<string | null>(null);
  const [copiedTemp, setCopiedTemp] = useState(false);
  const [rowBusy, setRowBusy] = useState<string | null>(null);
  const [tempPrefix, setTempPrefix] = useState("temp");

  const load = useCallback(async () => {
    setLoaded(false);
    setLoadError(null);
    try {
      const [fwd, vac, filts] = await Promise.all([
        mailoxApi.getForwarding(email),
        mailoxApi.getVacation(email),
        mailoxApi.listSieveFilters(email),
      ]);
      setForwarding(fwd);
      if (fwd) {
        setFwdDest(fwd.destinations.join(", "));
        setFwdKeep(fwd.keep_copy);
        setFwdActive(fwd.active);
      }
      setVacation(vac);
      if (vac) {
        setVacActive(vac.active);
        setVacSubject(vac.subject);
        setVacBody(vac.body);
        setVacStart(toLocalInput(vac.start_at));
        setVacEnd(toLocalInput(vac.end_at));
        setVacInterval(vac.interval_days);
      }
      setFilters(filts);
      setLoaded(true);
    } catch (err) {
      setLoadError(errMsg(err));
    }
  }, [email]);

  useEffect(() => {
    void load();
  }, [load]);

  const syncNote = (pushed: boolean, detail: string) =>
    pushed ? "Script pushed to dovecrate." : `Stored in DB only: ${detail}`;

  const saveMailbox = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const updated = await mailoxApi.updateMailbox(email, {
        display_name: displayName.trim(),
        quota_bytes: Math.max(1, quotaGb) * 1024 ** 3,
        active,
        force_pw_update: forcePw,
        ...protocols,
        ...(newPassword ? { password: newPassword } : {}),
      });
      store.setMailboxes((prev) =>
        prev.map((m) => (m.username === updated.username ? updated : m))
      );
      setNewPassword("");
      store.notify(`Updated mailbox ${email}`, "success");
    } catch (err) {
      store.notify(`Failed to update mailbox: ${errMsg(err)}`, "error");
    } finally {
      setBusy(false);
    }
  };

  const saveForwarding = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const destinations = fwdDest.split(",").map((s) => s.trim()).filter(Boolean);
      const bad = destinations.find((d) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d));
      if (bad) {
        store.notify(`Invalid forwarding destination: ${bad}`, "error");
        setBusy(false);
        return;
      }
      const res = await mailoxApi.upsertForwarding(email, {
        destinations,
        keep_copy: fwdKeep,
        active: fwdActive,
      });
      setForwarding(res.forwarding);
      store.notify(`Forwarding saved for ${email} (routing re-synced)`, "success");
    } catch (err) {
      store.notify(`Failed to save forwarding: ${errMsg(err)}`, "error");
    } finally {
      setBusy(false);
    }
  };

  const removeForwarding = async () => {
    if (!(await confirm({ title: `Remove forwarding for ${email}?`, confirmLabel: "Remove", danger: true }))) return;
    try {
      await mailoxApi.deleteForwarding(email);
      setForwarding(null);
      setFwdDest("");
      store.notify(`Forwarding removed for ${email}`, "info");
    } catch (err) {
      store.notify(`Failed to remove forwarding: ${errMsg(err)}`, "error");
    }
  };

  const saveVacation = async () => {
    if (busy || !vacBody.trim()) return;
    if (vacStart && vacEnd && new Date(vacEnd) <= new Date(vacStart)) {
      store.notify("Auto-reply end must be after its start", "error");
      return;
    }
    setBusy(true);
    try {
      const res = await mailoxApi.upsertVacation(email, {
        active: vacActive,
        subject: vacSubject.trim(),
        body: vacBody,
        start_at: vacStart ? new Date(vacStart).toISOString() : null,
        end_at: vacEnd ? new Date(vacEnd).toISOString() : null,
        interval_days: Math.max(1, vacInterval),
      });
      setVacation(res.vacation);
      store.notify(
        `Vacation saved for ${email}. ${syncNote(res.sieve_sync.pushed, res.sieve_sync.detail)}`,
        res.sieve_sync.pushed ? "success" : "info"
      );
    } catch (err) {
      store.notify(`Failed to save vacation: ${errMsg(err)}`, "error");
    } finally {
      setBusy(false);
    }
  };

  const removeVacation = async () => {
    if (!(await confirm({ title: `Remove vacation/auto-reply for ${email}?`, confirmLabel: "Remove", danger: true }))) return;
    try {
      const res = await mailoxApi.deleteVacation(email);
      setVacation(null);
      setVacBody("");
      setVacSubject("");
      store.notify(
        `Vacation removed. ${syncNote(res.sieve_sync.pushed, res.sieve_sync.detail)}`,
        "info"
      );
    } catch (err) {
      store.notify(`Failed to remove vacation: ${errMsg(err)}`, "error");
    }
  };

  const addFilter = async () => {
    if (busy || !fName.trim() || !fValue.trim()) return;
    if (fField === "header" && !fHeader.trim()) {
      store.notify("Enter the header name to match", "error");
      return;
    }
    if (["fileinto", "redirect", "reject"].includes(fAction) && !fActionValue.trim()) {
      store.notify(
        fAction === "fileinto" ? "Enter the destination folder" : fAction === "redirect" ? "Enter the redirect address" : "Enter the reject reason",
        "error"
      );
      return;
    }
    setBusy(true);
    try {
      const res = await mailoxApi.createSieveFilter(email, {
        name: fName.trim(),
        priority: 100,
        active: true,
        match_field: fField,
        match_header: fField === "header" ? fHeader.trim() : null,
        match_type: fType,
        match_value: fValue,
        action_type: fAction,
        action_value: ["fileinto", "redirect", "reject"].includes(fAction)
          ? fActionValue.trim()
          : null,
        stop: true,
      });
      setFilters((prev) => [...prev, res.filter]);
      setFName("");
      setFValue("");
      setFActionValue("");
      store.notify(
        `Filter created. ${syncNote(res.sieve_sync.pushed, res.sieve_sync.detail)}`,
        res.sieve_sync.pushed ? "success" : "info"
      );
    } catch (err) {
      store.notify(`Failed to create filter: ${errMsg(err)}`, "error");
    } finally {
      setBusy(false);
    }
  };

  const toggleFilter = async (f: SieveFilter) => {
    if (rowBusy) return;
    setRowBusy(f.id);
    try {
      const res = await mailoxApi.updateSieveFilter(email, f.id, { active: !f.active });
      setFilters((prev) => prev.map((x) => (x.id === f.id ? res.filter : x)));
      store.notify(
        `Filter ${res.filter.active ? "enabled" : "disabled"}. ${syncNote(res.sieve_sync.pushed, res.sieve_sync.detail)}`,
        "info"
      );
    } catch (err) {
      store.notify(`Failed to update filter: ${errMsg(err)}`, "error");
    } finally {
      setRowBusy(null);
    }
  };

  const removeFilter = async (f: SieveFilter) => {
    if (rowBusy) return;
    if (!(await confirm({ title: `Delete filter “${f.name}”?`, confirmLabel: "Delete", danger: true }))) return;
    setRowBusy(f.id);
    try {
      const sync = await mailoxApi.deleteSieveFilter(email, f.id);
      setFilters((prev) => prev.filter((x) => x.id !== f.id));
      store.notify(`Filter deleted. ${syncNote(sync.pushed, sync.detail)}`, "info");
    } catch (err) {
      store.notify(`Failed to delete filter: ${errMsg(err)}`, "error");
    } finally {
      setRowBusy(null);
    }
  };

  const showScript = async () => {
    if (script !== null) { setScript(null); return; }
    try {
      const res = await mailoxApi.syncSieveScript(email);
      setScript(res.script);
      store.notify(syncNote(res.pushed, res.detail), res.pushed ? "success" : "info");
    } catch (err) {
      store.notify(`Sieve sync failed: ${errMsg(err)}`, "error");
    }
  };

  const createTemp = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const created = await mailoxApi.createTempAlias({
        mailbox: email,
        ttl_hours: Math.max(1, tempTtl),
        prefix: tempPrefix.trim() || "temp",
      });
      store.setAliases((prev) => [created, ...prev.filter((a) => a.id !== created.id)]);
      setCreatedTemp(created.address);
      store.notify(
        `Temporary address ${created.address} (expires ${created.expires_at ?? ""})`,
        "success"
      );
    } catch (err) {
      store.notify(`Failed to create temporary address: ${errMsg(err)}`, "error");
    } finally {
      setBusy(false);
    }
  };

  if (loadError) {
    return (
      <div className={cardCls}>
        <div role="alert" className="text-xs text-rose-700 dark:text-rose-400">
          Failed to load mailbox features: {loadError}
        </div>
        <button type="button" onClick={() => void load()} className={`${btnCls} mt-2`}>
          Retry
        </button>
      </div>
    );
  }
  if (!loaded) {
    return (
      <div role="status" aria-label="Loading mailbox features" className={`${cardCls} space-y-2`}>
        <span className="mx-skeleton block h-4 w-32" />
        <span className="mx-skeleton block h-11 w-full" />
        <span className="mx-skeleton block h-11 w-full" />
      </div>
    );
  }

  return (
    <>
      {/* Edit mailbox */}
      <div className={cardCls}>
        <div className="mb-2 flex items-center font-semibold text-[var(--text-primary)]">Edit Mailbox<InfoTip label="About mailbox settings" text="Quota, active and password are pushed to the mail store. Sieve gates filters/auto-reply here; other protocol toggles are stored, but the engine has no per-protocol account flags yet." /></div>
        <div className="space-y-2">
          <label className="block"><span className="mx-label">Display name</span><input value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="Display name" className={inputCls} /></label>
          <label className="flex min-h-10 items-center gap-2 text-[var(--text-secondary)]">
            <input type="number" min={1} max={1000} value={quotaGb} onChange={(e) => setQuotaGb(Math.max(0, Number(e.target.value) || 0))} className={inputCls} />
            <span className="shrink-0 whitespace-nowrap">GB quota</span>
          </label>
          <label className="block"><span className="mx-label">Reset password (blank = keep)</span><input type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} placeholder="New password" className={inputCls} autoComplete="new-password" /></label>
          <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-[var(--text-secondary)]">
            <label className="flex min-h-10 items-center gap-1.5">
              <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} className="h-4 w-4 shrink-0 accent-[var(--accent)]" /> Active
            </label>
            <label className="flex min-h-10 items-center gap-1.5">
              <input type="checkbox" checked={forcePw} onChange={(e) => setForcePw(e.target.checked)} className="h-4 w-4 shrink-0 accent-[var(--accent)]" /> Force password change
            </label>
            {(Object.keys(protocols) as (keyof typeof protocols)[]).map((key) => (
              <label key={key} className="flex min-h-10 items-center gap-1.5 font-mono text-[11px]">
                <input
                  type="checkbox"
                  checked={protocols[key]}
                  onChange={(e) => setProtocols((p) => ({ ...p, [key]: e.target.checked }))}
                  className="h-4 w-4 shrink-0 accent-[var(--accent)]"
                />
                {key.replace("_access", "").toUpperCase()}
              </label>
            ))}
          </div>
          <button type="button" onClick={() => void saveMailbox()} disabled={busy} className={btnCls}>
            {busy ? "Saving…" : "Save"}
          </button>
        </div>
      </div>

      {/* Forwarding */}
      <div className={cardCls}>
        <div className="mb-2 flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
          <Forward className="h-3.5 w-3.5 text-[var(--accent)]" /> Forwarding
        </div>
        <div className="space-y-2">
          <label className="block"><span className="mx-label">Destination(s), comma-separated</span><input value={fwdDest} onChange={(e) => setFwdDest(e.target.value)} placeholder="user@example.com" autoCapitalize="none" spellCheck={false} className={`${inputCls} font-mono`} /></label>
          <div className="flex flex-wrap gap-x-4 text-[var(--text-secondary)]">
            <label className="flex min-h-10 items-center gap-1.5">
              <input type="checkbox" checked={fwdKeep} onChange={(e) => setFwdKeep(e.target.checked)} className="h-4 w-4 shrink-0 accent-[var(--accent)]" /> Keep a copy
            </label>
            <label className="flex min-h-10 items-center gap-1.5">
              <input type="checkbox" checked={fwdActive} onChange={(e) => setFwdActive(e.target.checked)} className="h-4 w-4 shrink-0 accent-[var(--accent)]" /> Active
            </label>
          </div>
          <div className="flex gap-2">
            <button type="button" onClick={() => void saveForwarding()} disabled={busy} className={btnCls}>Save</button>
            {forwarding && (
              <button type="button" onClick={() => void removeForwarding()} className="rounded-lg border border-[var(--border-strong)] min-h-10 px-3 py-2 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-rose-500/10 hover:text-rose-600">Remove</button>
            )}
          </div>
        </div>
      </div>

      {/* Vacation */}
      <div className={cardCls}>
        <div className="mb-2 flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
          <Plane className="h-3.5 w-3.5 text-[var(--accent)]" /> Auto-Reply
        </div>
        <div className="space-y-2">
          <label className="block"><span className="mx-label">Subject (optional)</span><input value={vacSubject} onChange={(e) => setVacSubject(e.target.value)} placeholder="Out of office" className={inputCls} /></label>
          <label className="block"><span className="mx-label">Message</span><textarea value={vacBody} onChange={(e) => setVacBody(e.target.value)} placeholder="Auto-reply message" rows={3} className={inputCls} /></label>
          <div className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-2">
            <label className="text-[var(--text-secondary)]">
              From
              <input type="datetime-local" value={vacStart} onChange={(e) => setVacStart(e.target.value)} className={inputCls} />
            </label>
            <label className="text-[var(--text-secondary)]">
              Until
              <input type="datetime-local" value={vacEnd} onChange={(e) => setVacEnd(e.target.value)} className={inputCls} />
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-4 text-[var(--text-secondary)]">
            <label className="flex min-h-10 items-center gap-1.5">
              <input type="checkbox" checked={vacActive} onChange={(e) => setVacActive(e.target.checked)} className="h-4 w-4 shrink-0 accent-[var(--accent)]" /> Active
            </label>
            <label className="flex min-h-10 items-center gap-1.5">
              Every
              <input type="number" min={1} max={365} value={vacInterval} onChange={(e) => setVacInterval(Math.max(0, Number(e.target.value) || 0))} className="w-16 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] min-h-10 px-2 py-2 text-xs outline-none transition focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/25" />
              day(s) / sender
            </label>
          </div>
          <div className="flex gap-2">
            <button type="button" onClick={() => void saveVacation()} disabled={busy || !vacBody.trim()} className={btnCls}>Save</button>
            {vacation && (
              <button type="button" onClick={() => void removeVacation()} className="rounded-lg border border-[var(--border-strong)] min-h-10 px-3 py-2 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-rose-500/10 hover:text-rose-600">Remove</button>
            )}
          </div>
        </div>
      </div>

      {/* Sieve filters */}
      <div className={cardCls}>
        <div className="mb-2 flex items-center justify-between">
          <span className="flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
            <Filter className="h-3.5 w-3.5 text-[var(--accent)]" /> Sieve Filters
          </span>
          <button type="button" onClick={() => void showScript()} className="-my-2 inline-flex min-h-10 items-center rounded-lg px-2 text-[11px] font-medium text-[var(--accent-text)] transition-colors hover:bg-[var(--bg-hover)]">
            {script !== null ? "Hide script" : "Script"}
          </button>
        </div>
        <div className="space-y-1.5">
          {filters.length === 0 ? (
            <div className="text-[11px] text-[var(--text-muted)]">No filters.</div>
          ) : (
            filters.map((f) => (
              <div key={f.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5">
                <div className="min-w-0">
                  <div className="font-medium text-[var(--text-primary)]">
                    {f.name} {!f.active && <span className="text-[var(--text-muted)]">(disabled)</span>}
                  </div>
                  <div className="font-mono text-[10px] break-all text-[var(--text-muted)]">
                    if {f.match_field} {f.match_type} “{f.match_value}” → {f.action_type}
                    {f.action_value ? ` ${f.action_value}` : ""}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button type="button" disabled={rowBusy === f.id} aria-label={`${f.active ? "Disable" : "Enable"} filter ${f.name}`} onClick={() => void toggleFilter(f)} className="rounded border border-[var(--border-strong)] min-h-10 px-2 py-2 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] disabled:opacity-50">
                    {f.active ? "Disable" : "Enable"}
                  </button>
                  <button type="button" disabled={rowBusy === f.id} aria-label={`Delete filter ${f.name}`} onClick={() => void removeFilter(f)} className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg p-2 transition-colors text-[var(--text-muted)] hover:bg-rose-500/10 hover:text-rose-600 disabled:opacity-50" title="Delete filter">
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
        <div className="mt-3 space-y-2 border-t border-[var(--border-hairline)] pt-3">
          <input value={fName} onChange={(e) => setFName(e.target.value)} placeholder="Filter name" aria-label="Filter name" className={inputCls} />
          <div className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-3">
            <select aria-label="Match field" value={fField} onChange={(e) => setFField(e.target.value as SieveMatchField)} className={inputCls}>
              <option value="from">From</option>
              <option value="to">To</option>
              <option value="cc">Cc</option>
              <option value="subject">Subject</option>
              <option value="header">Header</option>
              <option value="body">Body</option>
            </select>
            <select aria-label="Match type" value={fType} onChange={(e) => setFType(e.target.value as SieveMatchType)} className={inputCls}>
              <option value="contains">contains</option>
              <option value="is">is</option>
              <option value="matches">matches</option>
              <option value="not_contains">does not contain</option>
            </select>
            <select aria-label="Filter action" value={fAction} onChange={(e) => setFAction(e.target.value as SieveActionType)} className={inputCls}>
              <option value="fileinto">Move to folder</option>
              <option value="redirect">Redirect to</option>
              <option value="discard">Discard</option>
              <option value="reject">Reject</option>
              <option value="keep">Keep</option>
            </select>
          </div>
          {fField === "header" && (
            <input value={fHeader} onChange={(e) => setFHeader(e.target.value)} placeholder="Header name, e.g. X-Campaign" aria-label="Header name, e.g. X-Campaign" className={`${inputCls} font-mono`} />
          )}
          <input value={fValue} onChange={(e) => setFValue(e.target.value)} placeholder="Match value" aria-label="Match value" className={inputCls} />
          {["fileinto", "redirect", "reject"].includes(fAction) && (
            <input
              value={fActionValue}
              onChange={(e) => setFActionValue(e.target.value)}
              placeholder={fAction === "fileinto" ? "Folder, e.g. News" : fAction === "redirect" ? "Destination address" : "Reject reason"}
              className={inputCls}
            />
          )}
          <button type="button" onClick={() => void addFilter()} disabled={busy || !fName.trim() || !fValue.trim()} className={btnCls}>
            Add Filter
          </button>
        </div>
        {script !== null && (
          <pre tabIndex={0} aria-label="Generated Sieve script" className="mt-3 max-h-64 overflow-auto rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] p-3 font-mono text-[10.5px] break-all whitespace-pre-wrap text-[var(--text-secondary)]">
            {script}
          </pre>
        )}
      </div>

      {/* Temporary alias */}
      <div className={cardCls}>
        <div className="mb-2 flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
          <Hourglass className="h-3.5 w-3.5 text-[var(--accent)]" /> Temporary Address
          <InfoTip label="About temporary addresses" text="Delivers to this mailbox, then stops routing and is deleted after expiry." />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input value={tempPrefix} onChange={(e) => setTempPrefix(e.target.value)} placeholder="prefix" aria-label="Temporary address prefix" className="min-h-10 min-w-0 flex-1 rounded-lg sm:w-28 sm:flex-none border border-[var(--border-strong)] bg-[var(--bg-surface)] min-h-10 px-2.5 py-2 font-mono text-xs outline-none transition focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/25" />
          <label className="flex items-center gap-1.5 text-[var(--text-secondary)]">
            for
            <input type="number" min={1} max={8760} value={tempTtl} onChange={(e) => setTempTtl(Math.max(0, Number(e.target.value) || 0))} className="min-h-10 w-20 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-2 text-xs outline-none transition focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/25" />
            hour(s)
          </label>
          <button type="button" onClick={() => void createTemp()} disabled={busy} className={btnCls}>
            Create
          </button>
        </div>
        {createdTemp && (
          <div className="mt-2.5 flex items-center justify-between gap-2 rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-1.5 font-mono text-[11px] break-all text-emerald-800 dark:text-emerald-200">
            <span className="min-w-0 font-semibold">{createdTemp}</span>
            <button type="button" aria-label="Copy temporary address" onClick={() => { void navigator.clipboard?.writeText(createdTemp).then(() => { setCopiedTemp(true); window.setTimeout(() => setCopiedTemp(false), 1500); }).catch(() => store.notify("Copy failed", "error")); }} className="inline-flex min-h-10 shrink-0 items-center gap-1 rounded-lg px-2 font-sans font-semibold hover:bg-emerald-500/10">
              {copiedTemp ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}{copiedTemp ? "Copied" : "Copy"}
            </button>
          </div>
        )}
      </div>
    </>
  );
}
