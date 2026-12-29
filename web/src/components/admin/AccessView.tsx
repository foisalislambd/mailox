import { useEffect, useState } from "react";
import { Check, Copy, KeyRound, Pencil, Plus, ShieldCheck, Trash2,
  Info,
} from "lucide-react";
import { ensureCsrfToken, getStoredApiKey, mailoxApi } from "../../lib/api";
import type { MailoxStore } from "../../lib/useMailoxData";
import type { AdminRole, ApiKeyInfo } from "../../types/api";
import { SectionSkeleton, useConfirm } from "../shared";

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function InfoTip({ text, label = "More info", end = false }: { text: string; label?: string; end?: boolean }) {
  return (
    <span className="mx-tip shrink-0 align-middle">
      <button
        type="button"
        aria-label={label}
        className="-my-2 -mx-1 inline-flex h-10 w-10 items-center justify-center rounded-full text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--accent-text)]"
      >
        <Info className="h-3.5 w-3.5" />
      </button>
      <span role="tooltip" className={`mx-tip-bubble${end ? " mx-tip-bubble-end" : ""}`}>
        {text}
      </span>
    </span>
  );
}


function CopyBtn({ value, label, notify }: { value: string; label: string; notify: (t: string, tone: "error") => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      aria-label={label}
      onClick={() => {
        void navigator.clipboard?.writeText(value)
          .then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 1500); })
          .catch(() => notify("Copy failed — select the value and copy it manually", "error"));
      }}
      className="-my-1 inline-flex min-h-10 shrink-0 items-center gap-1 rounded-lg px-2 font-sans text-[11px] font-semibold hover:bg-emerald-500/10"
    >
      {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
      {copied ? "Copied" : "Copy"}
    </button>
  );
}

// Endpoints that exist in the backend but have no mailoxApi method yet
// (TOTP verify/delete, API-key creation, own-password change). Call them
// directly with the same auth/CSRF headers lib/api.ts uses.
async function directRequest<T>(path: string, method: "POST" | "DELETE", body?: unknown): Promise<T> {
  const headers: Record<string, string> = { Accept: "application/json" };
  const key = getStoredApiKey();
  if (key) headers["X-API-Key"] = key;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const csrf = await ensureCsrfToken();
  if (csrf) headers["X-CSRF-Token"] = csrf;
  const res = await fetch(path, {
    method,
    headers,
    credentials: "same-origin",
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const errJson = (await res.json()) as { error?: string; message?: string };
      msg = errJson.error ?? errJson.message ?? msg;
    } catch {
      // non-JSON error body
    }
    throw new Error(msg);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

const inputCls = "mx-input min-h-10 font-mono text-xs";
const sectionCls = "mx-card overflow-hidden";
const sectionHeadCls = "border-b border-[var(--border-hairline)] px-3.5 py-3";

interface TotpEnrollment {
  username: string;
  secret_base32: string;
  otpauth_uri: string;
  recovery_codes: string[];
}

export function AccessView({ store }: { store: MailoxStore }) {
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);

  // Admin form (create / edit via upsert; password always required by API)
  const [adminUsername, setAdminUsername] = useState("");
  const [adminPassword, setAdminPassword] = useState("");
  const [adminRole, setAdminRole] = useState<AdminRole>("domain_admin");
  const [adminDomains, setAdminDomains] = useState("");
  const [adminActive, setAdminActive] = useState(true);
  const [editingAdmin, setEditingAdmin] = useState<string | null>(null);

  // OAuth client form
  const [oauthName, setOauthName] = useState("");
  const [oauthRedirects, setOauthRedirects] = useState("");
  const [oauthScopes, setOauthScopes] = useState("");
  const [newClientSecret, setNewClientSecret] = useState<{ clientId: string; secret: string } | null>(null);

  // App password form
  const [appPwMailbox, setAppPwMailbox] = useState("");
  const [appPwLabel, setAppPwLabel] = useState("");
  const [newAppSecret, setNewAppSecret] = useState<string | null>(null);

  // API key form
  const [apiKeyLabel, setApiKeyLabel] = useState("");
  const [apiKeyOwner, setApiKeyOwner] = useState("");
  const [apiKeyReadOnly, setApiKeyReadOnly] = useState(false);
  const [newApiKey, setNewApiKey] = useState<string | null>(null);
  const [apiKeys, setApiKeys] = useState<ApiKeyInfo[]>([]);
  const [apiKeysLoading, setApiKeysLoading] = useState(true);
  const [apiKeyExpiryDays, setApiKeyExpiryDays] = useState("");

  const loadApiKeys = async () => {
    try {
      setApiKeys(await mailoxApi.listApiKeys());
    } catch {
      // Non-super-admin: list stays empty.
    } finally {
      setApiKeysLoading(false);
    }
  };

  useEffect(() => {
    void loadApiKeys();
  }, []);

  // TOTP
  const [totpUsername, setTotpUsername] = useState("");
  const [enrollment, setEnrollment] = useState<TotpEnrollment | null>(null);
  const [totpCode, setTotpCode] = useState("");
  const [totpVerified, setTotpVerified] = useState<boolean | null>(null);

  // Own password change
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");

  useEffect(() => {
    if (!appPwMailbox && store.mailboxes[0]) setAppPwMailbox(store.mailboxes[0].username);
  }, [appPwMailbox, store.mailboxes]);

  useEffect(() => {
    if (!totpUsername && store.admins[0]) setTotpUsername(store.admins[0].username);
  }, [totpUsername, store.admins]);

  useEffect(() => {
    if (!apiKeyOwner && store.admins[0]) setApiKeyOwner(store.admins[0].username);
  }, [apiKeyOwner, store.admins]);

  const run = async (label: string, fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
    } catch (err) {
      store.notify(`${label}: ${errMsg(err)}`, "error");
    } finally {
      setBusy(false);
    }
  };

  const handleSaveAdmin = (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminUsername.trim() || !adminPassword) return;
    void run("Failed to save admin", async () => {
      const saved = await mailoxApi.upsertDomainAdmin({
        username: adminUsername.trim(),
        password: adminPassword,
        role: adminRole,
        allowed_domains: adminDomains.split(",").map((s) => s.trim()).filter(Boolean),
        active: adminActive,
      });
      store.setAdmins((prev) => [...prev.filter((a) => a.username !== saved.username), saved]);
      store.notify(`${editingAdmin ? "Updated" : "Created"} admin ${saved.username}`, "success");
      setAdminUsername(""); setAdminPassword(""); setAdminDomains(""); setEditingAdmin(null);
    });
  };

  const startEditAdmin = (username: string) => {
    const admin = store.admins.find((a) => a.username === username);
    if (!admin) return;
    setEditingAdmin(username);
    setAdminUsername(admin.username);
    setAdminRole(admin.role);
    setAdminDomains(admin.allowed_domains.join(", "));
    setAdminActive(admin.active);
    setAdminPassword("");
    store.notify(`Editing ${username}: enter a password to save (the API requires it on every save)`, "info");
    document.getElementById("admin-form")?.scrollIntoView({ behavior: "smooth", block: "center" });
    window.setTimeout(() => document.getElementById("admin-password")?.focus(), 300);
  };

  const handleCreateOAuth = (e: React.FormEvent) => {
    e.preventDefault();
    if (!oauthName.trim()) return;
    void run("Failed to create OAuth client", async () => {
      const res = await mailoxApi.createOAuth2Client({
        name: oauthName.trim(),
        redirect_uris: oauthRedirects.split(",").map((s) => s.trim()).filter(Boolean),
        allowed_scopes: oauthScopes.split(",").map((s) => s.trim()).filter(Boolean),
      });
      store.setOauthClients((prev) => [...prev.filter((c) => c.client_id !== res.client.client_id), res.client]);
      setNewClientSecret({ clientId: res.client.client_id, secret: res.client_secret });
      setOauthName(""); setOauthRedirects(""); setOauthScopes("");
      store.notify(`Created OAuth client ${res.client.name}`, "success");
    });
  };

  const handleCreateAppPassword = (e: React.FormEvent) => {
    e.preventDefault();
    if (!appPwMailbox || !appPwLabel.trim()) return;
    void run("Failed to create app password", async () => {
      const res = await mailoxApi.createAppPassword({
        mailbox_username: appPwMailbox,
        label: appPwLabel.trim(),
        protocols: ["imap", "pop3", "smtp", "dav"],
      });
      try {
        store.setAppPasswords(await mailoxApi.listAppPasswords());
      } catch {
        // Secret below is still valid; list refreshes on next load.
      }
      setNewAppSecret(res.plaintext_secret);
      setAppPwLabel("");
      store.notify(`Generated app password for ${appPwMailbox}`, "success");
    });
  };

  const handleCreateApiKey = (e: React.FormEvent) => {
    e.preventDefault();
    if (!apiKeyLabel.trim() || !apiKeyOwner.trim()) return;
    void run("Failed to create API key", async () => {
      const res = await mailoxApi.createApiKey({
        label: apiKeyLabel.trim(),
        owner_username: apiKeyOwner.trim(),
        read_only: apiKeyReadOnly,
        expires_in_days: apiKeyExpiryDays ? Number(apiKeyExpiryDays) : undefined,
      });
      setNewApiKey(res.plaintext_key);
      await loadApiKeys();
      setApiKeyLabel("");
      store.notify("API key created — copy it now, it will not be shown again", "success");
    });
  };

  const handleEnrollTotp = () => {
    if (!totpUsername.trim()) return;
    void run("Failed to enroll TOTP", async () => {
      const res = await mailoxApi.totpEnroll(totpUsername.trim());
      setEnrollment(res);
      setTotpVerified(null);
      setTotpCode("");
      store.notify(`TOTP enrollment started for ${res.username}. Add it to an authenticator app, then verify a code.`, "success");
    });
  };

  const handleVerifyTotp = () => {
    if (!totpUsername.trim() || !totpCode.trim()) return;
    void run("Failed to verify TOTP code", async () => {
      const res = await directRequest<{ verified: boolean }>("/api/v1/auth/2fa/totp/verify", "POST", {
        username: totpUsername.trim(),
        code: totpCode.trim(),
      });
      setTotpVerified(res.verified);
      if (res.verified) {
        store.notify(`TOTP verified for ${totpUsername.trim()}`, "success");
      } else {
        store.notify("That code did not verify. Check the authenticator app and try the next code.", "error");
      }
    });
  };

  const handleDeleteTotp = async () => {
    if (!totpUsername.trim()) return;
    if (!(await confirm({ title: `Remove TOTP 2FA for ${totpUsername.trim()}?`, confirmLabel: "Remove", danger: true }))) return;
    void run("Failed to remove TOTP", async () => {
      await directRequest<void>("/api/v1/auth/2fa/totp", "DELETE", { username: totpUsername.trim() });
      setEnrollment(null);
      setTotpVerified(null);
      store.notify(`Removed TOTP 2FA for ${totpUsername.trim()}`, "info");
    });
  };

  const handleChangePassword = (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentPassword || !newPassword) return;
    void run("Failed to change password", async () => {
      await mailoxApi.changePassword({
        current_password: currentPassword,
        new_password: newPassword,
      });
      setCurrentPassword(""); setNewPassword("");
      store.notify("Password changed", "success");
    });
  };

  return (
    <div className="w-full min-w-0 space-y-3 sm:space-y-4">
      {/* Admins */}
      <section className={sectionCls}>
        <div className={sectionHeadCls}>
          <h2 className="flex items-center text-sm font-semibold text-[var(--text-primary)]">
            Admins ({store.admins.length})
            <InfoTip label="About admins" text="Super admins see everything; domain admins are limited to their allowed domains (empty = all). Saving an admin always requires a password." />
          </h2>
        </div>
        <form id="admin-form" onSubmit={handleSaveAdmin} className="flex flex-col gap-2 border-b border-[var(--border-hairline)] p-3.5 text-xs sm:flex-row sm:flex-wrap sm:items-center">
          <input required value={adminUsername} onChange={(e) => setAdminUsername(e.target.value)} placeholder="Username" aria-label="Username" className={`${inputCls} w-full sm:w-44`} />
          <input id="admin-password" required type="password" autoComplete="new-password" aria-label="Admin password" value={adminPassword} onChange={(e) => setAdminPassword(e.target.value)} placeholder={editingAdmin ? "New password (required to save)" : "Password"} className={`${inputCls} w-full font-sans sm:w-52`} />
          <select aria-label="Admin role" value={adminRole} onChange={(e) => setAdminRole(e.target.value as AdminRole)} className={`${inputCls} sm:w-auto`}>
            <option value="domain_admin">Domain admin</option>
            <option value="super_admin">Super admin</option>
          </select>
          <input value={adminDomains} onChange={(e) => setAdminDomains(e.target.value)} placeholder="Allowed domains (empty = all)" aria-label="Allowed domains (empty = all)" className={`${inputCls} w-full min-w-0 flex-1 sm:w-auto sm:min-w-[240px]`} />
          <label className="flex min-h-10 items-center gap-1.5 text-[var(--text-secondary)]">
            <input type="checkbox" checked={adminActive} onChange={(e) => setAdminActive(e.target.checked)} className="h-4 w-4 shrink-0 accent-[var(--accent)]" /> Active
          </label>
          <button type="submit" disabled={busy} className="mx-btn mx-btn-primary w-full sm:w-auto">
            <Plus className="h-3.5 w-3.5" /> {editingAdmin ? "Save admin" : "Add admin"}
          </button>
          {editingAdmin && (
            <button type="button" onClick={() => { setEditingAdmin(null); setAdminUsername(""); setAdminPassword(""); setAdminDomains(""); }} className="mx-btn mx-btn-ghost w-full sm:w-auto">Cancel edit</button>
          )}
        </form>
        <div className="overflow-x-auto">
            <table className="mx-table w-full text-xs">
          <thead>
            <tr className="bg-[var(--bg-canvas)]">
              <th>Username</th>
              <th>Role</th>
              <th scope="col" className="hidden md:table-cell">Domains</th>
              <th>Status</th>
              <th className="text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {store.loading && store.admins.length === 0 ? (
              <tr><td colSpan={5} className="px-4 py-4"><SectionSkeleton rows={3} label="Loading admins" /></td></tr>
            ) : store.admins.length === 0 ? (
              <tr><td colSpan={5} className="py-6 text-center text-xs text-[var(--text-muted)]">No admins yet.</td></tr>
            ) : (
              store.admins.map((a) => (
                <tr key={a.username}>
                  <td className="font-mono font-semibold text-[var(--text-primary)]">{a.username}</td>
                  <td className="text-[var(--accent-text)]">{a.role === "super_admin" ? "Super admin" : "Domain admin"}</td>
                  <td className="hidden font-mono break-all text-[var(--text-secondary)] md:table-cell">{a.allowed_domains.length ? a.allowed_domains.join(", ") : "All"}</td>
                  <td>
                    <span className={`mx-badge ${a.active ? "bg-success-500/10 text-emerald-700 dark:text-emerald-300" : "bg-[var(--bg-subtle)] text-[var(--text-muted)]"}`}>
                      {a.active ? "Active" : "Inactive"}
                    </span>
                  </td>
                  <td className="text-right">
                    <button type="button" onClick={() => startEditAdmin(a.username)} className="mx-icon-btn text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]" title="Edit admin" aria-label={`Edit admin ${a.username}`}>
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      title="Delete admin" aria-label={`Delete admin ${a.username}`}
                      className="mx-icon-btn text-[var(--text-muted)] hover:bg-error-500/10 hover:text-error-500"
                      onClick={async () => {
                        if (!(await confirm({ title: `Delete admin ${a.username}?`, confirmLabel: "Delete", danger: true }))) return;
                        void run("Failed to delete admin", async () => {
                          await mailoxApi.deleteDomainAdmin(a.username);
                          store.setAdmins((prev) => prev.filter((x) => x.username !== a.username));
                          store.notify(`Deleted admin ${a.username}`, "info");
                        });
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
            </div>
      </section>

      {/* TOTP + own password */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <section className={sectionCls}>
          <div className={sectionHeadCls}>
            <h3 className="flex items-center gap-1.5 text-sm font-semibold text-[var(--text-primary)]">
              <ShieldCheck className="h-4 w-4 text-success-500" /> Two-factor (TOTP)
              <InfoTip label="About two-factor" text="Enroll a user, add the secret/otpauth URI to an authenticator app, then verify a code to activate it." />
            </h3>
          </div>
          <div className="space-y-3 p-3.5 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <input value={totpUsername} onChange={(e) => setTotpUsername(e.target.value)} placeholder="Username" aria-label="Username" className={`${inputCls} w-full min-w-0 flex-1 sm:w-auto sm:min-w-[180px]`} />
              <button type="button" onClick={handleEnrollTotp} disabled={busy || !totpUsername.trim()} className="mx-btn mx-btn-primary flex-1 sm:flex-none">Enroll</button>
              <button type="button" onClick={handleDeleteTotp} disabled={busy || !totpUsername.trim()} className="mx-btn mx-btn-outline flex-1 hover:bg-error-500/10 hover:text-error-500 sm:flex-none">Remove 2FA</button>
            </div>
            {enrollment && (
              <div className="space-y-2 rounded-lg border border-success-500/30 bg-success-500/10 p-3 font-mono text-[11px] break-all text-emerald-800 dark:text-emerald-200">
                <div>User: <span className="font-semibold">{enrollment.username}</span></div>
                <div className="flex items-start justify-between gap-2"><span className="min-w-0">Secret (base32): <span className="font-semibold">{enrollment.secret_base32}</span></span><CopyBtn value={enrollment.secret_base32} label="Copy TOTP secret" notify={store.notify} /></div>
                <div className="flex items-start justify-between gap-2"><span className="min-w-0">otpauth URI: <span className="font-semibold">{enrollment.otpauth_uri}</span></span><CopyBtn value={enrollment.otpauth_uri} label="Copy otpauth URI" notify={store.notify} /></div>
                {enrollment.recovery_codes.length > 0 && (
                  <div className="flex items-start justify-between gap-2"><span className="min-w-0">Recovery codes (save these): <span className="font-semibold">{enrollment.recovery_codes.join(" · ")}</span></span><CopyBtn value={enrollment.recovery_codes.join("\n")} label="Copy recovery codes" notify={store.notify} /></div>
                )}
              </div>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <input value={totpCode} onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, "").slice(0, 6))} placeholder="6-digit code" aria-label="6-digit code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" className={`${inputCls} w-full sm:w-36`} />
              <button type="button" onClick={handleVerifyTotp} disabled={busy || !totpUsername.trim() || !totpCode.trim()} className="mx-btn mx-btn-outline flex-1 sm:flex-none">Verify code</button>
              {totpVerified === true && <span className="font-medium text-emerald-700 dark:text-emerald-400">Verified</span>}
              {totpVerified === false && <span className="font-medium text-rose-700 dark:text-rose-400">Not verified</span>}
            </div>
          </div>
        </section>

        <section className={sectionCls}>
          <div className={sectionHeadCls}>
            <h3 className="flex items-center gap-1.5 text-sm font-semibold text-[var(--text-primary)]">
              <KeyRound className="h-4 w-4 text-[var(--accent)]" /> Your password
              <InfoTip label="About your password" text="Changes the signed-in account’s password. New password: at least 10 characters." />
            </h3>
          </div>
          <form onSubmit={handleChangePassword} className="flex flex-col gap-2 p-3.5 text-xs sm:flex-row sm:flex-wrap sm:items-center">
            <input required type="password" autoComplete="current-password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} placeholder="Current password" aria-label="Current password" className={`${inputCls} w-full min-w-0 flex-1 sm:w-auto sm:min-w-[180px] font-sans`} />
            <input required type="password" autoComplete="new-password" minLength={10} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} placeholder="New password (min 10 chars)" aria-label="New password (min 10 chars)" className={`${inputCls} w-full min-w-0 flex-1 sm:w-auto sm:min-w-[180px] font-sans`} />
            <button type="submit" disabled={busy} className="mx-btn mx-btn-primary w-full sm:w-auto">Change</button>
          </form>
        </section>
      </div>

      {/* OAuth + App passwords */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <section className={sectionCls}>
          <div className={sectionHeadCls}>
            <h3 className="flex items-center text-sm font-semibold text-[var(--text-primary)]">OAuth clients ({store.oauthClients.length})<InfoTip label="About OAuth clients" text="The client secret is shown once at creation — copy it then." /></h3>
          </div>
          <form onSubmit={handleCreateOAuth} className="space-y-2 border-b border-[var(--border-hairline)] p-3.5 text-xs">
            <input required value={oauthName} onChange={(e) => setOauthName(e.target.value)} placeholder="Client name" aria-label="Client name" className={`${inputCls} w-full font-sans`} />
            <input value={oauthRedirects} onChange={(e) => setOauthRedirects(e.target.value)} placeholder="Redirect URIs, comma-separated" aria-label="Redirect URIs, comma-separated" className={`${inputCls} w-full`} />
            <div className="flex flex-col gap-2 sm:flex-row">
              <input value={oauthScopes} onChange={(e) => setOauthScopes(e.target.value)} placeholder="Scopes, comma-separated" aria-label="Scopes, comma-separated" className={`${inputCls} min-w-0 flex-1`} />
              <button type="submit" disabled={busy} className="mx-btn mx-btn-primary w-full sm:w-auto"><Plus className="h-3.5 w-3.5" /> Create</button>
            </div>
            {newClientSecret && (
              <div className="rounded-lg border border-success-500/30 bg-success-500/10 p-2.5 font-mono text-[11px] break-all text-emerald-800 dark:text-emerald-200">
                <div className="flex items-start justify-between gap-2"><span className="min-w-0">Client ID: <span className="font-semibold">{newClientSecret.clientId}</span></span><CopyBtn value={newClientSecret.clientId} label="Copy client ID" notify={store.notify} /></div>
                <div className="flex items-start justify-between gap-2"><span className="min-w-0">Client secret (copy now): <span className="font-semibold">{newClientSecret.secret}</span></span><CopyBtn value={newClientSecret.secret} label="Copy client secret" notify={store.notify} /></div>
              </div>
            )}
          </form>
          <div className="divide-y divide-[var(--border-hairline)] text-xs">
            {store.loading && store.oauthClients.length === 0 ? (
              <div className="p-3.5"><SectionSkeleton rows={2} label="Loading OAuth clients" /></div>
            ) : store.oauthClients.length === 0 ? (
              <div className="py-6 text-center text-xs text-[var(--text-muted)]">No OAuth clients yet.</div>
            ) : (
              store.oauthClients.map((c) => (
                <div key={c.client_id} className="flex items-start justify-between gap-3 px-3.5 py-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-[var(--text-primary)]">{c.name}</span>
                      <span className="font-mono text-[11px] text-[var(--text-muted)]">{c.client_id}</span>
                      <span className={`mx-badge ${c.active ? "bg-success-500/10 text-emerald-700 dark:text-emerald-300" : "bg-[var(--bg-subtle)] text-[var(--text-muted)]"}`}>{c.active ? "Active" : "Inactive"}</span>
                    </div>
                    <div className="mt-1 font-mono text-[11px] break-all text-[var(--text-secondary)]">
                      Scopes: {c.allowed_scopes.length ? c.allowed_scopes.join(" · ") : "—"}
                    </div>
                    <div className="font-mono text-[11px] break-all text-[var(--text-muted)]">
                      Redirects: {c.redirect_uris.length ? c.redirect_uris.join(" · ") : "—"}
                    </div>
                  </div>
                  <button
                    type="button"
                    title="Delete OAuth client" aria-label={`Delete OAuth client ${c.name}`}
                    className="mx-icon-btn text-[var(--text-muted)] hover:bg-error-500/10 hover:text-error-500"
                    onClick={async () => {
                      if (!(await confirm({ title: `Delete OAuth client ${c.name}?`, confirmLabel: "Delete", danger: true }))) return;
                      void run("Failed to delete OAuth client", async () => {
                        await mailoxApi.deleteOAuth2Client(c.client_id);
                        store.setOauthClients((prev) => prev.filter((x) => x.client_id !== c.client_id));
                        store.notify(`Deleted OAuth client ${c.name}`, "info");
                      });
                    }}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>
        </section>

        <section className={sectionCls}>
          <div className={sectionHeadCls}>
            <h3 className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
              <KeyRound className="h-4 w-4 text-[var(--accent)]" /> App passwords ({store.appPasswords.length})
              <InfoTip label="About app passwords" text="Per-mailbox passwords for IMAP, SMTP and DAV clients. Shown once at creation." />
            </h3>
          </div>
          <form onSubmit={handleCreateAppPassword} className="space-y-2 border-b border-[var(--border-hairline)] p-3.5 text-xs">
            <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
              <select aria-label="Mailbox" value={appPwMailbox} onChange={(e) => setAppPwMailbox(e.target.value)} disabled={store.mailboxes.length === 0} className={`${inputCls} w-full min-w-0 flex-1 sm:w-auto sm:min-w-[200px] disabled:opacity-50`}>
                {store.mailboxes.length === 0 && <option value="">No mailboxes yet</option>}
                {store.mailboxes.map((m) => <option key={m.username} value={m.username}>{m.username}</option>)}
              </select>
              <input required value={appPwLabel} onChange={(e) => setAppPwLabel(e.target.value)} placeholder="Label, e.g. Thunderbird" aria-label="Label, e.g. Thunderbird" className={`${inputCls} min-w-0 flex-1 font-sans`} />
              <button type="submit" disabled={busy || !appPwMailbox} className="mx-btn mx-btn-primary w-full sm:w-auto"><Plus className="h-3.5 w-3.5" /> Create</button>
            </div>
            {newAppSecret && (
              <div className="rounded-lg border border-success-500/30 bg-success-500/10 p-2.5 font-mono text-[11px] break-all text-emerald-800 dark:text-emerald-200">
                <span className="flex items-start justify-between gap-2"><span className="min-w-0">App password (copy now): <span className="font-semibold">{newAppSecret}</span></span><CopyBtn value={newAppSecret} label="Copy app password" notify={store.notify} /></span>
              </div>
            )}
          </form>
          <div className="divide-y divide-[var(--border-hairline)] text-xs">
            {store.loading && store.appPasswords.length === 0 ? (
              <div className="p-3.5"><SectionSkeleton rows={2} label="Loading app passwords" /></div>
            ) : store.appPasswords.length === 0 ? (
              <div className="py-6 text-center text-xs text-[var(--text-muted)]">No app passwords yet.</div>
            ) : (
              store.appPasswords.map((ap) => (
                <div key={ap.id} className="flex items-center justify-between gap-3 px-3.5 py-3">
                  <div>
                    <div className="font-medium text-[var(--text-primary)]">{ap.label}</div>
                    <div className="font-mono text-[11px] break-all text-[var(--text-muted)]">{ap.mailbox_username}{ap.active ? "" : " · inactive"}</div>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="flex flex-wrap gap-1 font-mono text-[10px]">
                      {ap.protocols.map((p) => (
                        <span key={p} className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 uppercase text-[var(--text-secondary)]">{p}</span>
                      ))}
                    </div>
                    <button
                      type="button"
                      title="Revoke app password" aria-label={`Revoke app password ${ap.label} for ${ap.mailbox_username}`}
                      className="mx-icon-btn text-[var(--text-muted)] hover:bg-error-500/10 hover:text-error-500"
                      onClick={async () => {
                        if (!(await confirm({ title: `Revoke app password “${ap.label}” for ${ap.mailbox_username}?`, confirmLabel: "Revoke", danger: true }))) return;
                        void run("Failed to revoke app password", async () => {
                          await mailoxApi.deleteAppPassword(ap.id);
                          store.setAppPasswords((prev) => prev.filter((x) => x.id !== ap.id));
                          store.notify(`Revoked app password “${ap.label}”`, "info");
                        });
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      </div>

      {/* API keys */}
      <section className={sectionCls}>
        <div className={sectionHeadCls}>
          <h3 className="flex items-center text-sm font-semibold text-[var(--text-primary)]">
            API keys
            <InfoTip label="About API keys" text="Each key is shown once at creation — copy it then and treat it like a password. Keys are listed for super admins." />
          </h3>
        </div>
        <form onSubmit={handleCreateApiKey} className="flex flex-col gap-2 p-3.5 text-xs sm:flex-row sm:flex-wrap sm:items-center">
          <input required value={apiKeyLabel} onChange={(e) => setApiKeyLabel(e.target.value)} placeholder="Label" aria-label="Label" className={`${inputCls} w-full min-w-0 flex-1 sm:w-auto sm:min-w-[180px] font-sans`} />
          <input required value={apiKeyOwner} onChange={(e) => setApiKeyOwner(e.target.value)} placeholder="Owner username" aria-label="Owner username" className={`${inputCls} w-full min-w-0 flex-1 sm:w-auto sm:min-w-[180px]`} />
          <label className="flex min-h-10 items-center gap-1.5 text-[var(--text-secondary)]">
            <input type="checkbox" checked={apiKeyReadOnly} onChange={(e) => setApiKeyReadOnly(e.target.checked)} className="h-4 w-4 shrink-0 accent-[var(--accent)]" /> Read-only
          </label>
          <input type="number" min={1} max={3650} value={apiKeyExpiryDays} onChange={(e) => setApiKeyExpiryDays(e.target.value)} placeholder="Expires in days (optional)" aria-label="Expires in days (optional)" inputMode="numeric" className={`${inputCls} w-full sm:w-[170px]`} />
          <button type="submit" disabled={busy} className="mx-btn mx-btn-primary w-full sm:w-auto"><Plus className="h-3.5 w-3.5" /> Create key</button>
        </form>
        {newApiKey && (
          <div className="mx-3.5 mb-3.5 rounded-lg border border-success-500/30 bg-success-500/10 p-2.5 font-mono text-[11px] break-all text-emerald-800 dark:text-emerald-200">
            <span className="flex items-start justify-between gap-2"><span className="min-w-0">API key (copy now, shown once): <span className="font-semibold">{newApiKey}</span></span><CopyBtn value={newApiKey} label="Copy API key" notify={store.notify} /></span>
          </div>
        )}
        {apiKeysLoading && apiKeys.length === 0 ? (
          <div className="px-3.5 pb-3.5"><SectionSkeleton rows={2} label="Loading API keys" /></div>
        ) : apiKeys.length === 0 && !newApiKey && (
          <p className="px-3.5 pb-3.5 text-xs text-[var(--text-muted)]">No API keys yet.</p>
        )}
        {apiKeys.length > 0 && (
          <div className="divide-y divide-[var(--border-hairline)] border-t border-[var(--border-hairline)] text-xs">
            {apiKeys.map((k) => (
              <div key={k.id} className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 hover:bg-[var(--bg-hover)]">
                <span className="text-[var(--text-primary)]">
                  <span className="font-medium">{k.label}</span>{" "}
                  <span className="text-[var(--text-muted)]">
                    owner {k.owner_username} · {k.read_only ? "read-only" : "read/write"} ·{" "}
                    {k.active ? "active" : "revoked"}
                    {k.expires_at ? ` · expires ${k.expires_at.slice(0, 10)}` : ""}
                    {k.last_used_at ? ` · last used ${k.last_used_at.slice(0, 10)}` : " · never used"}
                  </span>
                </span>
                <span className="flex gap-2">
                  <button type="button" disabled={busy} onClick={async () => { if (k.active && !(await confirm({ title: `Revoke API key “${k.label}”?`, message: "Clients using it will stop working.", confirmLabel: "Revoke", danger: true }))) return; void run("Failed to update API key", async () => { await mailoxApi.setApiKeyActive(k.id, !k.active); await loadApiKeys(); store.notify(k.active ? `Revoked API key “${k.label}”` : `Reactivated API key “${k.label}”`, "info"); }); }} className="mx-btn mx-btn-outline min-h-10 px-2.5 py-1.5 text-xs">
                    {k.active ? "Revoke" : "Reactivate"}
                  </button>
                  <button type="button" disabled={busy} onClick={async () => { if (!(await confirm({ title: `Delete API key “${k.label}” permanently?`, confirmLabel: "Delete", danger: true }))) return; void run("Failed to delete API key", async () => { await mailoxApi.deleteApiKey(k.id); await loadApiKeys(); store.notify(`Deleted API key “${k.label}”`, "info"); }); }} className="inline-flex items-center gap-1 mx-btn mx-btn-outline min-h-10 px-2.5 py-1.5 text-xs hover:bg-error-500/10 hover:text-error-500">
                    <Trash2 className="h-3.5 w-3.5" /> Delete
                  </button>
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
