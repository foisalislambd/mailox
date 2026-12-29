import { useEffect, useMemo, useState } from "react";
import { Ban, Check, CheckCircle2, Copy, Info, KeyRound, LogIn, Mail, Plus,
  Search, Settings2, Trash2, X,
} from "lucide-react";
import { mailoxApi } from "../../lib/api";
import { avatarColorClass, formatBytes, getInitials } from "../../lib/format";
import type { MailoxStore } from "../../lib/useMailoxData";
import type { Mailbox } from "../../types/api";
import {
  clientSettingsText,
  copyText,
  impersonateMailbox,
  isSuperAdmin,
  localPartError,
} from "../../lib/adminEasy";
import { ClientSetupPanel, EmptyState, FieldError, PasswordField, ShareSummary } from "./AdminEasy";
import { MailboxFeatures } from "./MailboxFeatures";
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

export function MailboxesView({ store }: { store: MailoxStore }) {
  const confirm = useConfirm();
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
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [sortBy, setSortBy] = useState<"name" | "quota" | "newest">("name");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "suspended">("all");
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [localTouched, setLocalTouched] = useState(false);
  const [createdShare, setCreatedShare] = useState<{ email: string; password: string } | null>(null);
  const [impersonating, setImpersonating] = useState<string | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);

  const superAdmin = isSuperAdmin(store.currentUser);
  const copyFail = () => store.notify("Copy failed — select the text and copy it manually", "error");

  useEffect(() => {
    if (!domain && store.domains[0]) setDomain(store.domains[0].domain);
  }, [domain, store.domains]);

  useEffect(() => {
    if (!addOpen && !inspectedName) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (addOpen) setAddOpen(false);
      else setInspectedName(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [addOpen, inspectedName]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...store.mailboxes]
      .sort((a, b) =>
        sortBy === "quota"
          ? b.used_bytes / Math.max(1, b.quota_bytes) - a.used_bytes / Math.max(1, a.quota_bytes)
          : sortBy === "newest"
            ? b.created_at.localeCompare(a.created_at)
            : a.username.localeCompare(b.username)
      )
      .filter((m) => {
      if (domainFilter !== "all" && m.domain !== domainFilter) return false;
      if (statusFilter === "active" && !m.active) return false;
      if (statusFilter === "suspended" && m.active) return false;
      if (!q) return true;
      return `${m.username} ${m.display_name} ${m.domain}`.toLowerCase().includes(q);
      });
  }, [store.mailboxes, search, domainFilter, sortBy, statusFilter]);

  // Always render the drawer from live store data, not a stale snapshot.
  const inspected = inspectedName
    ? store.mailboxes.find((m) => m.username === inspectedName) ?? null
    : null;

  const openAdd = () => {
    setCreatedShare(null);
    setLocalTouched(false);
    setPassword("");
    setAddOpen(true);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalTouched(true);
    if (localPartError(localPart) || password.length < 10 || !domain || busy) return;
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
      // Stay open on the share summary so the password can be handed over.
      setCreatedShare({ email: created.username, password });
      setLocalPart("");
      setDisplayName("");
      setLocalTouched(false);
      store.notify(`Created mailbox ${created.username}`, "success");
    } catch (err) {
      store.notify(`Failed to create mailbox: ${errMsg(err)}`, "error");
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (username: string) => {
    if (!(await confirm({ title: `Delete mailbox ${username}?`, message: "Its mail will no longer be accessible.", confirmLabel: "Delete", danger: true }))) return;
    try {
      await mailoxApi.deleteMailbox(username);
      store.setMailboxes((prev) => prev.filter((m) => m.username !== username));
      setSelected((prev) => { const next = new Set(prev); next.delete(username); return next; });
      if (inspectedName === username) setInspectedName(null);
      store.notify(`Deleted mailbox ${username}`, "info");
    } catch (err) {
      store.notify(`Failed to delete mailbox: ${errMsg(err)}`, "error");
    }
  };

  const handleLoginAs = async (username: string) => {
    if (impersonating) return;
    if (!(await confirm({ title: `Open webmail as ${username}?`, message: "You can return to admin from the banner there.", confirmLabel: "Open webmail" }))) return;
    setImpersonating(username);
    try {
      await impersonateMailbox(username);
      // Identity changed server-side; reload into webmail with a fresh store.
      window.location.assign("/webmail");
    } catch (err) {
      store.notify(`Login as user failed: ${errMsg(err)}`, "error");
      setImpersonating(null);
    }
  };

  const toggleSelected = (username: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(username)) next.delete(username);
      else next.add(username);
      return next;
    });

  const selectedList = [...selected].filter((u) => store.mailboxes.some((m) => m.username === u));
  const allFilteredSelected = filtered.length > 0 && filtered.every((m) => selected.has(m.username));

  const bulkSetActive = async (active: boolean) => {
    const targets = selectedList.filter(
      (u) => store.mailboxes.find((m) => m.username === u)?.active !== active
    );
    if (targets.length === 0 || bulkBusy) return;
    setBulkBusy(true);
    const done: string[] = [];
    const failed: string[] = [];
    for (const username of targets) {
      try {
        const updated = await mailoxApi.updateMailbox(username, { active });
        store.setMailboxes((prev) => prev.map((m) => (m.username === username ? updated : m)));
        done.push(username);
      } catch {
        failed.push(username);
      }
    }
    setBulkBusy(false);
    if (done.length) store.notify(`${active ? "Enabled" : "Disabled"} ${done.length} mailbox${done.length === 1 ? "" : "es"}`, "success");
    if (failed.length) store.notify(`Failed for: ${failed.join(", ")}`, "error");
  };

  const bulkDelete = async () => {
    if (selectedList.length === 0 || bulkBusy) return;
    if (!(await confirm({ title: `Delete ${selectedList.length} mailbox${selectedList.length === 1 ? "" : "es"}?`, message: `Their mail will no longer be accessible: ${selectedList.join(", ")}`, confirmLabel: "Delete", danger: true }))) return;
    setBulkBusy(true);
    const done: string[] = [];
    const failed: string[] = [];
    for (const username of selectedList) {
      try {
        await mailoxApi.deleteMailbox(username);
        done.push(username);
      } catch {
        failed.push(username);
      }
    }
    if (done.length) {
      store.setMailboxes((prev) => prev.filter((m) => !done.includes(m.username)));
      setSelected((prev) => new Set([...prev].filter((u) => !done.includes(u))));
      if (inspectedName && done.includes(inspectedName)) setInspectedName(null);
      store.notify(`Deleted ${done.length} mailbox${done.length === 1 ? "" : "es"}`, "info");
    }
    if (failed.length) store.notify(`Failed to delete: ${failed.join(", ")}`, "error");
    setBulkBusy(false);
  };

  const copyClientSettings = async (username: string) => {
    if (await copyText(clientSettingsText(username))) {
      store.notify(`Client settings for ${username} copied`, "success");
    } else copyFail();
  };

  const handleGenerateAppPassword = async () => {
    if (!inspected || !appPwLabel.trim() || busy) return;
    setBusy(true);
    try {
      const res = await mailoxApi.createAppPassword({
        mailbox_username: inspected.username,
        label: appPwLabel.trim(),
        protocols: ["imap", "pop3", "smtp", "dav"],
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
    if (!(await confirm({ title: `Revoke app password “${label}”?`, message: "Clients using it will stop working.", confirmLabel: "Revoke", danger: true }))) return;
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

  const emptyState =
    store.mailboxes.length === 0 ? (
      store.domains.length === 0 ? (
        <EmptyState
          icon={<Mail className="h-7 w-7" />}
          title="No mailboxes yet"
          actionLabel="Add a domain"
          onAction={() => window.location.assign("/admin/domains")}
        />
      ) : (
        <EmptyState
          icon={<Mail className="h-7 w-7" />}
          title="No mailboxes yet"
          actionLabel="Add mailbox"
          onAction={openAdd}
        />
      )
    ) : (
      <EmptyState
        title="No mailboxes match"
        actionLabel="Clear search & filters"
        onAction={() => { setSearch(""); setDomainFilter("all"); setStatusFilter("all"); }}
      />
    );

  const rowActions = (mb: Mailbox) => (
    <span className="flex shrink-0 items-center">
      {superAdmin && mb.active && (
        <button type="button" disabled={impersonating !== null} onClick={(e) => { e.stopPropagation(); void handleLoginAs(mb.username); }} aria-label={`Login as ${mb.username}`} title="Login as user (open their webmail)" className="inline-flex min-h-10 items-center gap-1 rounded-lg px-2 text-[11px] font-semibold text-[var(--accent-text)] transition-colors hover:bg-[var(--accent-soft)] disabled:opacity-50">
          <LogIn className="h-3.5 w-3.5" />
          <span className="hidden xl:inline">{impersonating === mb.username ? "Opening…" : "Login as user"}</span>
        </button>
      )}
      <button type="button" onClick={(e) => { e.stopPropagation(); void copyClientSettings(mb.username); }} aria-label={`Copy client settings for ${mb.username}`} title="Copy IMAP/SMTP settings" className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]">
        <Settings2 className="h-3.5 w-3.5" />
      </button>
      <button type="button" onClick={(e) => { e.stopPropagation(); void handleDelete(mb.username); }} aria-label={`Delete mailbox ${mb.username}`} title="Delete mailbox" className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg text-[var(--text-muted)] transition-colors hover:bg-rose-500/10 hover:text-rose-600">
        <Trash2 className="h-3.5 w-3.5" />
      </button>
    </span>
  );

  return (
    <div className="w-full min-w-0 space-y-3 sm:space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          <div className="relative min-w-0 flex-1 sm:flex-none">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search…" aria-label="Search mailboxes" className="min-h-10 w-full rounded-lg sm:w-64 border border-[var(--border-hairline)] bg-[var(--bg-surface)] py-2 pr-10 pl-8 text-xs text-[var(--text-primary)] outline-none transition focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/25" />
            {search && (
              <button type="button" onClick={() => setSearch("")} aria-label="Clear search" className="absolute top-1/2 right-0 inline-flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)]"><X className="h-3.5 w-3.5" /></button>
            )}
          </div>
          <select aria-label="Sort mailboxes" value={sortBy} onChange={(e) => setSortBy(e.target.value as "name" | "quota" | "newest")} className="min-h-10 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-xs text-[var(--text-primary)] outline-none transition focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/25">
            <option value="name">Sort: name</option>
            <option value="quota">Sort: quota used</option>
            <option value="newest">Sort: newest first</option>
          </select>
          <select aria-label="Filter by status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)} className="min-h-10 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-xs text-[var(--text-primary)] outline-none transition focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/25">
            <option value="all">All statuses</option>
            <option value="active">Active only</option>
            <option value="suspended">Suspended only</option>
          </select>
          <select aria-label="Filter by domain" value={domainFilter} onChange={(e) => setDomainFilter(e.target.value)} className="min-h-10 min-w-0 flex-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 font-mono text-xs sm:flex-none text-[var(--text-primary)] outline-none transition focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/25">
            <option value="all">All domains ({store.domains.length})</option>
            {store.domains.map((d) => (
              <option key={d.domain} value={d.domain}>{d.domain}</option>
            ))}
          </select>
        </div>
        <button
          type="button"
          onClick={openAdd}
          disabled={store.domains.length === 0}
          title={store.domains.length === 0 ? "Create a domain first" : undefined}
          className="mx-btn mx-btn-primary w-full sm:w-auto"
        >
          <Plus className="h-3.5 w-3.5" /> Add mailbox
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <p aria-live="polite" className="text-xs text-[var(--text-muted)]">
          {filtered.length} of {store.mailboxes.length} mailboxes
          {selectedList.length > 0 && <> · {selectedList.length} selected</>}
        </p>
        {selectedList.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Bulk actions">
            <button type="button" disabled={bulkBusy} onClick={() => void bulkSetActive(true)} className="mx-btn mx-btn-outline">
              <CheckCircle2 className="h-3.5 w-3.5" /> Enable
            </button>
            <button type="button" disabled={bulkBusy} onClick={() => void bulkSetActive(false)} className="mx-btn mx-btn-outline">
              <Ban className="h-3.5 w-3.5" /> Disable
            </button>
            <button type="button" disabled={bulkBusy} onClick={() => void bulkDelete()} className="mx-btn mx-btn-outline hover:!bg-rose-500/10 hover:!text-rose-600">
              <Trash2 className="h-3.5 w-3.5" /> Delete
            </button>
            <button type="button" onClick={() => setSelected(new Set())} className="mx-btn mx-btn-ghost">
              Clear
            </button>
          </div>
        )}
      </div>

      {store.loading && store.mailboxes.length === 0 ? (
        <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
          <SectionSkeleton rows={5} label="Loading mailboxes" />
        </div>
      ) : (
      <>
      {/* Stacked cards below lg, no horizontal scroll */}
      <div className="overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] lg:hidden">
        {filtered.length === 0 ? emptyState : (
          <ul className="divide-y divide-[var(--border-hairline)]">
            {filtered.map((mb) => {
              const pct = Math.min(100, Math.round((mb.used_bytes / Math.max(1, mb.quota_bytes)) * 100));
              return (
                <li key={mb.username} className="flex items-stretch gap-1 px-3.5 py-2.5">
                  <label className="flex min-h-10 shrink-0 items-start pt-2" aria-label={`Select ${mb.username}`}>
                    <input type="checkbox" checked={selected.has(mb.username)} onChange={() => toggleSelected(mb.username)} className="h-4 w-4 accent-[var(--accent)]" />
                  </label>
                  <button
                    type="button"
                    onClick={() => { setInspectedName(mb.username); setGeneratedSecret(null); }}
                    aria-label={`Open mailbox ${mb.username}`}
                    className="min-w-0 flex-1 py-0.5 text-left"
                  >
                    <span className="flex items-center gap-2.5">
                      <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold ${avatarColorClass(mb.display_name || mb.username)}`}>
                        {getInitials(mb.display_name || mb.username)}
                      </span>
                      <span className="min-w-0">
                        <span className="block font-mono text-xs font-semibold break-all text-[var(--text-primary)]">{mb.username}</span>
                        <span className="block truncate text-[11px] text-[var(--text-muted)]">{mb.display_name}</span>
                      </span>
                      <span className={`ml-auto shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${mb.active ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300" : "bg-[var(--bg-subtle)] text-[var(--text-muted)]"}`}>
                        {mb.active ? "Active" : "Suspended"}
                      </span>
                    </span>
                    <span className="mt-2 block">
                      <span className="flex items-center justify-between font-mono text-[11px]">
                        <span className="text-[var(--text-primary)]">{formatBytes(mb.used_bytes)}</span>
                        <span className="text-[var(--text-muted)]">/ {formatBytes(mb.quota_bytes)} ({pct}%)</span>
                      </span>
                      <span role="progressbar" aria-label={`Quota used ${pct}%`} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} className="mt-1 block h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                        <span className={`block h-full rounded-full ${pct >= 80 ? "bg-amber-500" : "bg-[var(--accent)]"}`} style={{ width: `${pct}%` }} />
                      </span>
                    </span>
                    <span className="mt-2 block">{protocolBadges(mb)}</span>
                  </button>
                  <span className="self-start">{rowActions(mb)}</span>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="hidden overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] lg:block">
        <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-left text-xs">
          <thead>
            <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[11px] font-semibold tracking-wide text-[var(--text-secondary)] uppercase">
              <th className="w-10 px-3 py-2.5">
                <input type="checkbox" aria-label="Select all shown mailboxes" checked={allFilteredSelected} onChange={(e) => setSelected(e.target.checked ? new Set(filtered.map((m) => m.username)) : new Set())} className="h-4 w-4 align-middle accent-[var(--accent)]" />
              </th>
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
                <td colSpan={6}>{emptyState}</td>
              </tr>
            ) : (
              filtered.map((mb) => {
                const pct = Math.min(100, Math.round((mb.used_bytes / Math.max(1, mb.quota_bytes)) * 100));
                const highUsage = pct >= 80;
                return (
                  <tr key={mb.username} onClick={() => { setInspectedName(mb.username); setGeneratedSecret(null); }} className={`cursor-pointer transition hover:bg-[var(--bg-hover)]/55 ${selected.has(mb.username) ? "bg-[var(--accent-soft)]/50" : ""}`}>
                    <td className="px-3 py-3" onClick={(e) => e.stopPropagation()}>
                      <input type="checkbox" aria-label={`Select ${mb.username}`} checked={selected.has(mb.username)} onChange={() => toggleSelected(mb.username)} className="h-4 w-4 align-middle accent-[var(--accent)]" />
                    </td>
                    <td className="px-4 py-3 sm:px-5">
                      <div className="flex items-center gap-3">
                        <div className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold ${avatarColorClass(mb.display_name || mb.username)}`}>
                          {getInitials(mb.display_name || mb.username)}
                        </div>
                        <div>
                          <button type="button" onClick={(e) => { e.stopPropagation(); setInspectedName(mb.username); setGeneratedSecret(null); }} aria-label={`Open mailbox ${mb.username}`} className="min-h-10 text-left font-mono text-xs font-semibold break-all text-[var(--text-primary)] hover:text-[var(--accent-text)] hover:underline">{mb.username}</button>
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
                        <div role="progressbar" aria-label={`Quota used ${pct}%`} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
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
                    <td className="px-4 py-3 sm:px-5 text-right">{rowActions(mb)}</td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
            </div>
      </div>

      </>
      )}

      {inspected && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/30 backdrop-blur-[1px] sm:items-stretch sm:justify-end" role="dialog" aria-modal="true" aria-label={`Mailbox ${inspected.username}`} onClick={() => setInspectedName(null)}>
          <div onClick={(e) => e.stopPropagation()} className="mx-pop flex max-h-[92dvh] w-full flex-col rounded-t-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-sm sm:h-dvh sm:max-h-none sm:max-w-md sm:rounded-none sm:border-y-0 sm:border-r-0">
            <div className="flex items-center justify-between gap-2 border-b border-[var(--border-hairline)] px-4 py-3">
              <div className="min-w-0">
                <h2 className="font-mono text-sm font-semibold break-all text-[var(--text-primary)]">{inspected.username}</h2>
                <p className="text-xs text-[var(--text-muted)]">{inspected.display_name}</p>
              </div>
              <button type="button" onClick={() => setInspectedName(null)} aria-label="Close mailbox details" className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg p-2 transition-colors text-[var(--text-muted)] hover:bg-[var(--bg-hover)]"><X className="h-4 w-4" /></button>
            </div>

            <div className="min-h-0 flex-1 space-y-3 overflow-x-hidden overflow-y-auto p-3.5 text-xs">
              <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3.5">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[var(--text-primary)]">Quota</span>
                  <span className="font-mono text-[var(--text-secondary)]">{formatBytes(inspected.used_bytes)} / {formatBytes(inspected.quota_bytes)}</span>
                </div>
                <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                  <div className="h-full rounded-full bg-[var(--accent)]" style={{ width: `${Math.min(100, Math.round((inspected.used_bytes / Math.max(1, inspected.quota_bytes)) * 100))}%` }} />
                </div>
                <div className="mt-3">{protocolBadges(inspected)}</div>
              </div>

              {superAdmin && inspected.active && (
                <button type="button" disabled={impersonating !== null} onClick={() => void handleLoginAs(inspected.username)} className="mx-btn mx-btn-primary w-full">
                  <LogIn className="h-3.5 w-3.5" />
                  {impersonating === inspected.username ? "Opening webmail…" : "Login as user"}
                </button>
              )}

              <ClientSetupPanel email={inspected.username} onCopyFail={copyFail} />

              <MailboxFeatures key={inspected.username} mailbox={inspected} store={store} />

              <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3.5">
                <div className="mb-2 flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
                  <KeyRound className="h-3.5 w-3.5 text-[var(--accent)]" /> App passwords
                  <InfoTip label="About app passwords" text="For mail clients (IMAP/SMTP/DAV). The secret is shown once — copy it when created." />
                </div>
                <div className="flex gap-2">
                  <input value={appPwLabel} onChange={(e) => setAppPwLabel(e.target.value)} placeholder="Label, e.g. Thunderbird" aria-label="App password label" className="min-h-10 min-w-0 flex-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-2 text-xs outline-none transition focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/25" />
                  <button type="button" onClick={() => void handleGenerateAppPassword()} disabled={busy || !appPwLabel.trim()} className="rounded-lg bg-[var(--accent)] min-h-10 px-3 py-2 font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-50 transition-colors">Create</button>
                </div>
                {generatedSecret && (
                  <div className="mt-2.5 flex items-start gap-2 rounded-lg border border-emerald-500/25 bg-emerald-500/10 p-2.5 font-mono text-[11px] break-all text-emerald-800 dark:text-emerald-200">
                    <span className="min-w-0 flex-1">Copy now, it will not be shown again: <span className="font-semibold">{generatedSecret}</span></span>
                    <button type="button" aria-label="Copy app password" onClick={() => { void navigator.clipboard?.writeText(generatedSecret).then(() => { setCopiedSecret(true); window.setTimeout(() => setCopiedSecret(false), 1500); }).catch(() => store.notify("Copy failed", "error")); }} className="-my-1 inline-flex min-h-10 shrink-0 items-center gap-1 rounded-lg px-2 font-sans font-semibold hover:bg-emerald-500/10">
                      {copiedSecret ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}{copiedSecret ? "Copied" : "Copy"}
                    </button>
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
                          <button type="button" onClick={() => void handleRevokeAppPassword(ap.id, ap.label)} className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg p-2 transition-colors text-[var(--text-muted)] hover:bg-rose-500/10 hover:text-rose-600" title="Revoke app password" aria-label={`Revoke app password ${ap.label}`}>
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ))
                  )}
                </div>
              </div>

              <div>
                <div className="mb-2 font-semibold text-[var(--text-primary)]">Linked aliases</div>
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

            </div>
          </div>
        </div>
      )}

      {addOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/35 backdrop-blur-[1px] sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label="New mailbox" onClick={() => setAddOpen(false)}>
          <form onSubmit={handleCreate} onClick={(e) => e.stopPropagation()} className="mx-pop max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-t-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-sm sm:max-h-[90vh] sm:rounded-xl sm:pb-4">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">{createdShare ? "Mailbox created" : "New mailbox"}</h2>
              <button type="button" onClick={() => setAddOpen(false)} className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg p-2 transition-colors text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]" aria-label="Close"><X className="h-4 w-4" /></button>
            </div>
            {createdShare ? (
              <div className="space-y-3 text-xs">
                <ShareSummary email={createdShare.email} password={createdShare.password} onCopyFail={copyFail} />
                <div className="flex flex-wrap justify-end gap-2">
                  <button type="button" onClick={() => { setCreatedShare(null); setPassword(""); }} className="mx-btn mx-btn-outline">Add another</button>
                  <button type="button" onClick={() => setAddOpen(false)} className="mx-btn mx-btn-primary">Done</button>
                </div>
              </div>
            ) : (
            <>
            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-2">
                <div><label className="mx-label" htmlFor="mb-local">Email name</label><input id="mb-local" required autoFocus placeholder="sales" autoComplete="off" autoCapitalize="none" spellCheck={false} value={localPart} onChange={(e) => setLocalPart(e.target.value)} onBlur={() => setLocalTouched(true)} aria-invalid={localTouched && !!localPartError(localPart)} aria-describedby="mb-local-error" className="mx-input font-mono" />{localTouched && <FieldError id="mb-local-error" message={localPartError(localPart)} />}</div>
                <label className="block"><span className="mx-label">Domain</span><select value={domain} onChange={(e) => setDomain(e.target.value)} className="mx-input font-mono">
                  {store.domains.map((d) => <option key={d.domain} value={d.domain}>@{d.domain}</option>)}
                </select></label>
              </div>
              {localPart.trim() && domain && !localPartError(localPart) && (
                <p aria-live="polite" className="font-mono text-[11px] text-[var(--text-muted)]">Address: <span className="font-semibold text-[var(--text-primary)]">{localPart.trim().toLowerCase()}@{domain}</span></p>
              )}
              <label className="block"><span className="mx-label">Display name</span><input value={displayName} onChange={(e) => setDisplayName(e.target.value)} className="mx-input" /></label>
              <PasswordField id="mb-password" label="Initial password" value={password} onChange={setPassword} autoGenerate onCopyFail={copyFail} />
              <label className="block"><span className="mx-label">Quota (GB)</span>
                <input type="number" min={1} max={1000} value={quotaGb} onChange={(e) => setQuotaGb(Math.max(0, Number(e.target.value) || 0))} className="mx-input font-mono" />
                {quotaGb < 1 && <span className="mt-1 block text-[11px] text-rose-700 dark:text-rose-400">Quota must be at least 1 GB.</span>}
              </label>
              <label className="flex min-h-10 items-center gap-2 text-[var(--text-secondary)]">
                <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} className="h-4 w-4 shrink-0 accent-[var(--accent)]" /> Active
              </label>
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setAddOpen(false)} className="mx-btn mx-btn-outline">Cancel</button>
              <button type="submit" disabled={busy || password.length < 10 || quotaGb < 1} className="mx-btn mx-btn-primary">{busy ? "Creating…" : "Create"}</button>
            </div>
            </>
            )}
          </form>
        </div>
      )}
    </div>
  );
}
