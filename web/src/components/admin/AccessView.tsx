import { useEffect, useState } from "react";
import { KeyRound, Pencil, Plus, ShieldCheck, Trash2,
  Info,
} from "lucide-react";
import { ensureCsrfToken, getStoredApiKey, mailoxApi } from "../../lib/api";
import type { MailoxStore } from "../../lib/useMailoxData";
import type { AdminRole, ApiKeyInfo } from "../../types/api";

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function InfoTip({ text, label = "More info" }: { text: string; label?: string }) {
  return (
    <span className="group relative inline-flex shrink-0 align-middle">
      <button
        type="button"
        aria-label={label}
        className="-my-2 inline-flex h-10 w-10 items-center justify-center rounded-full text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--accent-text)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
      >
        <Info className="h-4 w-4" />
      </button>
      <span
        role="tooltip"
        className="pointer-events-none absolute top-full left-0 z-30 mt-1 w-60 max-w-[75vw] rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-left text-[11px] leading-relaxed font-normal whitespace-normal text-[var(--text-secondary)] opacity-0 shadow-lg transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100"
      >
        {text}
      </span>
    </span>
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

const inputCls =
  "min-h-10 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] min-h-10 px-2.5 py-2 font-mono outline-none transition focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/25";
const sectionCls = "overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]";
const sectionHeadCls = "border-b border-[var(--border-hairline)] px-4 py-3.5 sm:px-5";

interface TotpEnrollment {
  username: string;
  secret_base32: string;
  otpauth_uri: string;
  recovery_codes: string[];
}

export function AccessView({ store }: { store: MailoxStore }) {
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
  const [apiKeyExpiryDays, setApiKeyExpiryDays] = useState("");

  const loadApiKeys = async () => {
    try {
      setApiKeys(await mailoxApi.listApiKeys());
    } catch {
      // Non-super-admin: list stays empty.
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
        protocols: ["imap", "smtp", "dav"],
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

  const handleDeleteTotp = () => {
    if (!totpUsername.trim()) return;
    if (!window.confirm(`Remove TOTP 2FA for ${totpUsername.trim()}?`)) return;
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
    <div className="mx-auto w-full min-w-0 max-w-[1320px] space-y-4">
      {/* Admins */}
      <section className={sectionCls}>
        <div className={sectionHeadCls}>
          <h2 className="flex items-center text-sm font-semibold text-[var(--text-primary)]">
            Admins ({store.admins.length})
            <InfoTip label="About admins" text="Super admins see everything; domain admins are limited to their allowed domains (empty = all). Saving an admin always requires a password." />
          </h2>
        </div>
        <form onSubmit={handleSaveAdmin} className="flex flex-col gap-2 border-b border-[var(--border-hairline)] p-4 text-xs sm:flex-row sm:flex-wrap sm:items-center">
          <input required value={adminUsername} onChange={(e) => setAdminUsername(e.target.value)} placeholder="Username" className={`${inputCls} w-full sm:w-44`} />
          <input required type="password" value={adminPassword} onChange={(e) => setAdminPassword(e.target.value)} placeholder={editingAdmin ? "New password (required to save)" : "Password"} className={`${inputCls} w-full font-sans sm:w-52`} />
          <select aria-label="Admin role" value={adminRole} onChange={(e) => setAdminRole(e.target.value as AdminRole)} className={inputCls}>
            <option value="domain_admin">domain_admin</option>
            <option value="super_admin">super_admin</option>
          </select>
          <input value={adminDomains} onChange={(e) => setAdminDomains(e.target.value)} placeholder="Allowed domains (empty = all)" className={`${inputCls} w-full min-w-0 flex-1 sm:w-auto sm:min-w-[240px]`} />
          <label className="flex min-h-10 items-center gap-1.5 text-[var(--text-secondary)]">
            <input type="checkbox" checked={adminActive} onChange={(e) => setAdminActive(e.target.checked)} className="h-4 w-4 shrink-0 accent-[var(--accent)]" /> Active
          </label>
          <button type="submit" disabled={busy} className="inline-flex min-h-10 w-full items-center justify-center gap-1 rounded-lg bg-[var(--accent)] px-3.5 py-2 font-medium text-white transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50 sm:w-auto">
            <Plus className="h-3.5 w-3.5" /> {editingAdmin ? "Save Admin" : "Add Admin"}
          </button>
          {editingAdmin && (
            <button type="button" onClick={() => { setEditingAdmin(null); setAdminUsername(""); setAdminPassword(""); setAdminDomains(""); }} className="rounded-lg border border-[var(--border-hairline)] min-h-10 px-3 py-2 font-medium text-[var(--text-secondary)]">Cancel edit</button>
          )}
        </form>
        <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-left text-xs">
          <thead>
            <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[11px] font-semibold text-[var(--text-muted)]">
              <th className="px-4 py-2.5 sm:px-5">Username</th>
              <th className="px-3 py-2.5">Role</th>
              <th className="px-3 py-2.5">Domains</th>
              <th className="px-3 py-2.5">Status</th>
              <th className="px-4 py-2.5 sm:px-5 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-hairline)]">
            {store.admins.length === 0 ? (
              <tr><td colSpan={5} className="py-12 text-center text-xs text-[var(--text-muted)]">No admin users returned by the API.</td></tr>
            ) : (
              store.admins.map((a) => (
                <tr key={a.username}>
                  <td className="px-4 py-3 sm:px-5 font-mono font-semibold text-[var(--text-primary)]">{a.username}</td>
                  <td className="px-3 py-3 font-mono text-[var(--accent-text)]">{a.role}</td>
                  <td className="px-3 py-3 font-mono text-[var(--text-secondary)]">{a.allowed_domains.length ? a.allowed_domains.join(", ") : "All (*)"}</td>
                  <td className="px-3 py-3">
                    <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${a.active ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300" : "bg-[var(--bg-subtle)] text-[var(--text-muted)]"}`}>
                      {a.active ? "Active" : "Inactive"}
                    </span>
                  </td>
                  <td className="px-4 py-3 sm:px-5 text-right">
                    <button type="button" onClick={() => startEditAdmin(a.username)} className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg p-2 transition-colors text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]" title="Edit admin">
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      title="Delete admin"
                      className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg p-2 transition-colors text-[var(--text-muted)] hover:bg-rose-500/10 hover:text-rose-600"
                      onClick={() => {
                        if (!window.confirm(`Delete admin ${a.username}?`)) return;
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
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <section className={sectionCls}>
          <div className={sectionHeadCls}>
            <h3 className="flex items-center gap-1.5 text-sm font-semibold text-[var(--text-primary)]">
              <ShieldCheck className="h-4 w-4 text-emerald-500" /> Two-Factor (TOTP)
              <InfoTip label="About two-factor" text="Enroll a user, add the secret/otpauth URI to an authenticator app, then verify a code to activate it." />
            </h3>
          </div>
          <div className="space-y-3 p-4 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <input value={totpUsername} onChange={(e) => setTotpUsername(e.target.value)} placeholder="Username" className={`${inputCls} w-full min-w-0 flex-1 sm:w-auto sm:min-w-[180px]`} />
              <button type="button" onClick={handleEnrollTotp} disabled={busy || !totpUsername.trim()} className="min-h-10 flex-1 rounded-lg bg-[var(--accent)] px-3.5 py-2 font-medium text-white transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50 sm:flex-none">Enroll</button>
              <button type="button" onClick={handleDeleteTotp} disabled={busy || !totpUsername.trim()} className="min-h-10 flex-1 rounded-lg border border-[var(--border-strong)] px-3.5 py-2 font-medium text-[var(--text-primary)] transition-colors hover:bg-rose-500/10 hover:text-rose-600 disabled:opacity-50 sm:flex-none">Remove 2FA</button>
            </div>
            {enrollment && (
              <div className="space-y-2 rounded-lg border border-emerald-500/25 bg-emerald-500/10 p-3 font-mono text-[11px] break-all text-emerald-800 dark:text-emerald-200">
                <div>User: <span className="font-semibold">{enrollment.username}</span></div>
                <div>Secret (base32): <span className="font-semibold">{enrollment.secret_base32}</span></div>
                <div>otpauth URI: <span className="font-semibold">{enrollment.otpauth_uri}</span></div>
                {enrollment.recovery_codes.length > 0 && (
                  <div>Recovery codes (save these): <span className="font-semibold">{enrollment.recovery_codes.join(" · ")}</span></div>
                )}
              </div>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <input value={totpCode} onChange={(e) => setTotpCode(e.target.value)} placeholder="6-digit code" inputMode="numeric" className={`${inputCls} w-full sm:w-36`} />
              <button type="button" onClick={handleVerifyTotp} disabled={busy || !totpUsername.trim() || !totpCode.trim()} className="min-h-10 flex-1 rounded-lg border border-[var(--border-strong)] px-3.5 py-2 font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-50 sm:flex-none">Verify code</button>
              {totpVerified === true && <span className="font-medium text-emerald-700 dark:text-emerald-400">Verified ✓</span>}
              {totpVerified === false && <span className="font-medium text-rose-700 dark:text-rose-400">Not verified</span>}
            </div>
          </div>
        </section>

        <section className={sectionCls}>
          <div className={sectionHeadCls}>
            <h3 className="flex items-center gap-1.5 text-sm font-semibold text-[var(--text-primary)]">
              <KeyRound className="h-4 w-4 text-[var(--accent)]" /> Your Password
              <InfoTip label="About your password" text="Changes the signed-in account’s password. New password: at least 10 characters." />
            </h3>
          </div>
          <form onSubmit={handleChangePassword} className="flex flex-col gap-2 p-4 text-xs sm:flex-row sm:flex-wrap sm:items-center">
            <input required type="password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} placeholder="Current password" className={`${inputCls} w-full min-w-0 flex-1 sm:w-auto sm:min-w-[180px] font-sans`} />
            <input required type="password" minLength={10} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} placeholder="New password (min 10 chars)" className={`${inputCls} w-full min-w-0 flex-1 sm:w-auto sm:min-w-[180px] font-sans`} />
            <button type="submit" disabled={busy} className="min-h-10 w-full rounded-lg bg-[var(--accent)] px-3.5 py-2 font-medium text-white transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50 sm:w-auto">Change</button>
          </form>
        </section>
      </div>

      {/* OAuth + App passwords */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <section className={sectionCls}>
          <div className={sectionHeadCls}>
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">OAuth Clients ({store.oauthClients.length})</h3>
          </div>
          <form onSubmit={handleCreateOAuth} className="space-y-2 border-b border-[var(--border-hairline)] p-4 text-xs">
            <input required value={oauthName} onChange={(e) => setOauthName(e.target.value)} placeholder="Client name" className={`${inputCls} w-full font-sans`} />
            <input value={oauthRedirects} onChange={(e) => setOauthRedirects(e.target.value)} placeholder="Redirect URIs, comma-separated" className={`${inputCls} w-full`} />
            <div className="flex flex-col gap-2 sm:flex-row">
              <input value={oauthScopes} onChange={(e) => setOauthScopes(e.target.value)} placeholder="Scopes, comma-separated" className={`${inputCls} min-w-0 flex-1`} />
              <button type="submit" disabled={busy} className="inline-flex min-h-10 w-full items-center justify-center gap-1 rounded-lg bg-[var(--accent)] px-3.5 py-2 font-medium text-white transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50 sm:w-auto"><Plus className="h-3.5 w-3.5" /> Create</button>
            </div>
            {newClientSecret && (
              <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/10 p-2.5 font-mono text-[11px] break-all text-emerald-800 dark:text-emerald-200">
                Client ID: <span className="font-semibold">{newClientSecret.clientId}</span><br />
                Client secret (copy now): <span className="font-semibold">{newClientSecret.secret}</span>
              </div>
            )}
          </form>
          <div className="divide-y divide-[var(--border-hairline)] text-xs">
            {store.oauthClients.length === 0 ? (
              <div className="py-10 text-center text-[var(--text-muted)]">No OAuth clients yet.</div>
            ) : (
              store.oauthClients.map((c) => (
                <div key={c.client_id} className="flex items-start justify-between gap-3 px-4 py-3.5 sm:px-5">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-[var(--text-primary)]">{c.name}</span>
                      <span className="font-mono text-[11px] text-[var(--text-muted)]">{c.client_id}</span>
                      <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${c.active ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300" : "bg-[var(--bg-subtle)] text-[var(--text-muted)]"}`}>{c.active ? "Active" : "Inactive"}</span>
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
                    title="Delete OAuth client"
                    className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg p-2 transition-colors text-[var(--text-muted)] hover:bg-rose-500/10 hover:text-rose-600"
                    onClick={() => {
                      if (!window.confirm(`Delete OAuth client ${c.name}?`)) return;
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
              <KeyRound className="h-4 w-4 text-[var(--accent)]" /> App Passwords ({store.appPasswords.length})
            </h3>
          </div>
          <form onSubmit={handleCreateAppPassword} className="space-y-2 border-b border-[var(--border-hairline)] p-4 text-xs">
            <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
              <select aria-label="Mailbox" value={appPwMailbox} onChange={(e) => setAppPwMailbox(e.target.value)} disabled={store.mailboxes.length === 0} className={`${inputCls} w-full min-w-0 flex-1 sm:w-auto sm:min-w-[200px] disabled:opacity-50`}>
                {store.mailboxes.length === 0 && <option value="">No mailboxes yet</option>}
                {store.mailboxes.map((m) => <option key={m.username} value={m.username}>{m.username}</option>)}
              </select>
              <input required value={appPwLabel} onChange={(e) => setAppPwLabel(e.target.value)} placeholder="Label, e.g. Thunderbird" className={`${inputCls} min-w-0 flex-1 font-sans`} />
              <button type="submit" disabled={busy || !appPwMailbox} className="inline-flex min-h-10 w-full items-center justify-center gap-1 rounded-lg bg-[var(--accent)] px-3.5 py-2 font-medium text-white transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50 sm:w-auto"><Plus className="h-3.5 w-3.5" /> Create</button>
            </div>
            {newAppSecret && (
              <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/10 p-2.5 font-mono text-[11px] break-all text-emerald-800 dark:text-emerald-200">
                App password (copy now): <span className="font-semibold">{newAppSecret}</span>
              </div>
            )}
          </form>
          <div className="divide-y divide-[var(--border-hairline)] text-xs">
            {store.appPasswords.length === 0 ? (
              <div className="py-10 text-center text-[var(--text-muted)]">No app passwords yet.</div>
            ) : (
              store.appPasswords.map((ap) => (
                <div key={ap.id} className="flex items-center justify-between gap-3 px-4 py-3.5 sm:px-5">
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
                      title="Revoke app password"
                      className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg p-2 transition-colors text-[var(--text-muted)] hover:bg-rose-500/10 hover:text-rose-600"
                      onClick={() => {
                        if (!window.confirm(`Revoke app password “${ap.label}” for ${ap.mailbox_username}?`)) return;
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
            API Keys
            <InfoTip label="About API keys" text="Each key is shown once at creation — copy it then and treat it like a password." />
          </h3>
        </div>
        <form onSubmit={handleCreateApiKey} className="flex flex-col gap-2 p-4 text-xs sm:flex-row sm:flex-wrap sm:items-center">
          <input required value={apiKeyLabel} onChange={(e) => setApiKeyLabel(e.target.value)} placeholder="Label" className={`${inputCls} w-full min-w-0 flex-1 sm:w-auto sm:min-w-[180px] font-sans`} />
          <input required value={apiKeyOwner} onChange={(e) => setApiKeyOwner(e.target.value)} placeholder="Owner username" className={`${inputCls} w-full min-w-0 flex-1 sm:w-auto sm:min-w-[180px]`} />
          <label className="flex min-h-10 items-center gap-1.5 text-[var(--text-secondary)]">
            <input type="checkbox" checked={apiKeyReadOnly} onChange={(e) => setApiKeyReadOnly(e.target.checked)} className="h-4 w-4 shrink-0 accent-[var(--accent)]" /> Read-only
          </label>
          <input value={apiKeyExpiryDays} onChange={(e) => setApiKeyExpiryDays(e.target.value)} placeholder="Expires in days (optional)" inputMode="numeric" className={`${inputCls} w-full sm:w-[170px]`} />
          <button type="submit" disabled={busy} className="inline-flex min-h-10 w-full items-center justify-center gap-1 rounded-lg bg-[var(--accent)] px-3.5 py-2 font-medium text-white transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50 sm:w-auto"><Plus className="h-3.5 w-3.5" /> Create Key</button>
        </form>
        {newApiKey && (
          <div className="mx-4 mb-4 rounded-lg border border-emerald-500/25 bg-emerald-500/10 p-2.5 font-mono text-[11px] break-all text-emerald-800 dark:text-emerald-200">
            API key (copy now, shown once): <span className="font-semibold">{newApiKey}</span>
          </div>
        )}
        {apiKeys.length > 0 && (
          <div className="divide-y divide-[var(--border-hairline)] border-t border-[var(--border-hairline)] text-xs">
            {apiKeys.map((k) => (
              <div key={k.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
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
                  <button type="button" disabled={busy} onClick={() => void run("Failed to update API key", async () => { await mailoxApi.setApiKeyActive(k.id, !k.active); await loadApiKeys(); })} className="rounded-lg border border-[var(--border-strong)] min-h-10 px-2.5 py-2 font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-50 transition-colors">
                    {k.active ? "Revoke" : "Reactivate"}
                  </button>
                  <button type="button" disabled={busy} onClick={() => void run("Failed to delete API key", async () => { await mailoxApi.deleteApiKey(k.id); await loadApiKeys(); })} className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-strong)] min-h-10 px-2.5 py-2 font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-50 transition-colors">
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
