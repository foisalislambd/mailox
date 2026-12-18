import React, { useState } from "react";
import {
  Ban,
  Copy,
  FileText,
  KeyRound,
  Plus,
  QrCode,
  ShieldCheck,
  Trash2,
  UserCog,
} from "lucide-react";
import type {
  AdminUser,
  AppPassword,
  AuditLogEntry,
  BanEntry,
  OAuth2Client,
} from "../types/api";
import {
  ZenBadge,
  ZenDialog,
  ZenPageHeader,
  adminInputClass,
  cn,
  formatRelativeTime,
} from "../zenpanel/components";

interface AdminSecurityTabProps {
  bans: BanEntry[];
  domainAdmins: AdminUser[];
  appPasswords: AppPassword[];
  oauthClients: OAuth2Client[];
  auditLogs: AuditLogEntry[];
  onHome: () => void;
  onAddBan: (b: { ip: string; service: string; reason: string; duration_secs: number }) => Promise<void>;
  onDeleteBan: (ip: string) => Promise<void>;
  onAddAdmin: (b: { username: string; password: string; role: "super_admin" | "domain_admin"; allowed_domains: string[]; active: boolean }) => Promise<void>;
  onDeleteAdmin: (username: string) => Promise<void>;
  onCreateAppPassword: (b: { mailbox_username: string; label: string; protocols: string[] }) => Promise<string>;
  onDeleteAppPassword: (id: string) => Promise<void>;
  onEnrollTotp: (username: string) => Promise<{ secret_base32: string; otpauth_uri: string; recovery_codes: string[] }>;
  onCreateOAuthClient: (b: { name: string; redirect_uris: string[]; allowed_scopes: string[] }) => Promise<{ client_id: string; client_secret: string }>;
  onDeleteOAuthClient: (clientId: string) => Promise<void>;
  onCopy: (text: string, label: string) => void;
}

type SecTab = "bans" | "admins" | "app_passwords" | "oauth2" | "totp" | "audit";

export const AdminSecurityTab: React.FC<AdminSecurityTabProps> = ({
  bans,
  domainAdmins,
  appPasswords,
  oauthClients,
  auditLogs,
  onHome,
  onAddBan,
  onDeleteBan,
  onAddAdmin,
  onDeleteAdmin,
  onCreateAppPassword,
  onDeleteAppPassword,
  onEnrollTotp,
  onCreateOAuthClient,
  onDeleteOAuthClient,
  onCopy,
}) => {
  const [sub, setSub] = useState<SecTab>("bans");
  const [modalOpen, setModalOpen] = useState(false);

  // Ban form
  const [banIp, setBanIp] = useState("");
  const [banSvc, setBanSvc] = useState("mxwire-smtp");
  const [banReason, setBanReason] = useState("Repeated AUTH failures");
  const [banDur, setBanDur] = useState("3600");

  // Admin form
  const [admUser, setAdmUser] = useState("");
  const [admPass, setAdmPass] = useState("");
  const [admRole, setAdmRole] = useState<"super_admin" | "domain_admin">("domain_admin");
  const [admDomains, setAdmDomains] = useState("foisal.org");

  // App password
  const [apMailbox, setApMailbox] = useState("foisal@foisal.org");
  const [apLabel, setApLabel] = useState("");
  const [createdSecret, setCreatedSecret] = useState<string | null>(null);

  // OAuth2
  const [oaName, setOaName] = useState("");
  const [oaRedirect, setOaRedirect] = useState("https://mail.foisal.org/oauth/callback");
  const [createdOAuth, setCreatedOAuth] = useState<{ client_id: string; client_secret: string } | null>(null);

  // TOTP
  const [totpUser, setTotpUser] = useState("admin");
  const [totpResult, setTotpResult] = useState<{ secret_base32: string; otpauth_uri: string; recovery_codes: string[] } | null>(null);

  const tabs: { id: SecTab; label: string; count?: number; icon: React.ComponentType<{ className?: string }> }[] = [
    { id: "bans", label: "Guard / Bans", count: bans.length, icon: Ban },
    { id: "admins", label: "Domain Admins", count: domainAdmins.length, icon: UserCog },
    { id: "app_passwords", label: "App Passwords", count: appPasswords.length, icon: KeyRound },
    { id: "oauth2", label: "OAuth2 / OIDC", count: oauthClients.length, icon: ShieldCheck },
    { id: "totp", label: "2FA / TOTP", icon: QrCode },
    { id: "audit", label: "Audit Logs", count: auditLogs.length, icon: FileText },
  ];

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (sub === "bans" && banIp) {
      await onAddBan({ ip: banIp, service: banSvc, reason: banReason, duration_secs: Number(banDur) || 3600 });
      setBanIp("");
      setModalOpen(false);
    } else if (sub === "admins" && admUser && admPass) {
      await onAddAdmin({
        username: admUser,
        password: admPass,
        role: admRole,
        allowed_domains: admDomains.split(",").map((s) => s.trim()).filter(Boolean),
        active: true,
      });
      setAdmUser("");
      setAdmPass("");
      setModalOpen(false);
    } else if (sub === "app_passwords" && apMailbox && apLabel) {
      const secret = await onCreateAppPassword({
        mailbox_username: apMailbox,
        label: apLabel,
        protocols: ["imap", "smtp", "dav"],
      });
      setCreatedSecret(secret);
      setApLabel("");
      setModalOpen(false);
    } else if (sub === "oauth2" && oaName) {
      const res = await onCreateOAuthClient({
        name: oaName,
        redirect_uris: [oaRedirect],
        allowed_scopes: ["openid", "profile", "email", "mail"],
      });
      setCreatedOAuth(res);
      setOaName("");
      setModalOpen(false);
    }
  };

  return (
    <div className="space-y-6">
      <ZenPageHeader
        section="Security"
        title="Security & Access Control"
        subtitle="Valkey Fail2Ban netfilter bans, RBAC domain admins, protocol-scoped App Passwords, OAuth2/PKCE, 2FA, and audit trail."
        onHome={onHome}
        actions={
          sub !== "totp" && sub !== "audit" ? (
            <button type="button" onClick={() => setModalOpen(true)} className="admin-btn admin-btn-primary">
              <Plus className="h-4 w-4" />
              {sub === "bans"
                ? "Ban IP"
                : sub === "admins"
                  ? "Add Admin"
                  : sub === "app_passwords"
                    ? "New App Password"
                    : "New OAuth2 Client"}
            </button>
          ) : undefined
        }
      />

      {/* Sub-navigation pills */}
      <div className="flex flex-wrap gap-2">
        {tabs.map((t) => {
          const Icon = t.icon;
          const active = sub === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setSub(t.id)}
              className={cn(
                "inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold transition",
                active
                  ? "border-brand-500 bg-brand-500 text-white"
                  : "border-gray-200 bg-white text-gray-600 hover:bg-gray-50 dark:border-gray-800 dark:bg-gray-900 dark:text-gray-300 dark:hover:bg-white/5"
              )}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{t.label}</span>
              {t.count !== undefined && (
                <span
                  className={cn(
                    "rounded-full px-1.5 py-0.5 text-[10px]",
                    active
                      ? "bg-white/20 text-white"
                      : "bg-gray-100 text-gray-500 dark:bg-gray-800 dark:text-gray-400"
                  )}
                >
                  {t.count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {createdSecret && (
        <div className="admin-card border-emerald-300 bg-emerald-50/70 p-4 dark:border-emerald-500/30 dark:bg-emerald-500/10">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs font-semibold text-emerald-800 dark:text-emerald-300">
                App Password Generated (copy now — shown once)
              </p>
              <code className="mt-1 block font-mono text-sm font-bold text-gray-900 dark:text-white">
                {createdSecret}
              </code>
            </div>
            <div className="flex gap-2">
              <button type="button" onClick={() => onCopy(createdSecret, "App password")} className="admin-btn admin-btn-secondary h-8 text-xs">
                <Copy className="h-3.5 w-3.5" /> Copy
              </button>
              <button type="button" onClick={() => setCreatedSecret(null)} className="admin-btn admin-btn-secondary h-8 text-xs">
                Dismiss
              </button>
            </div>
          </div>
        </div>
      )}

      {createdOAuth && (
        <div className="admin-card border-brand-300 bg-brand-50/70 p-4 dark:border-brand-500/30 dark:bg-brand-500/10">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs">
              <p className="font-semibold text-brand-800 dark:text-brand-300">OAuth2 Client Created</p>
              <p className="mt-1 font-mono text-gray-900 dark:text-white">Client ID: {createdOAuth.client_id}</p>
              <p className="font-mono text-gray-900 dark:text-white">Secret: {createdOAuth.client_secret}</p>
            </div>
            <button type="button" onClick={() => setCreatedOAuth(null)} className="admin-btn admin-btn-secondary h-8 text-xs">
              Dismiss
            </button>
          </div>
        </div>
      )}

      {sub === "totp" ? (
        <div className="admin-card admin-card-body max-w-xl space-y-4">
          <div>
            <h2 className="text-base font-semibold text-gray-900 dark:text-white">Enroll 2FA (RFC 6238 TOTP & WebAuthn)</h2>
            <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
              Generate a TOTP secret and single-use recovery codes for any admin or mailbox user.
            </p>
          </div>
          <div className="flex gap-2">
            <input
              value={totpUser}
              onChange={(e) => setTotpUser(e.target.value)}
              placeholder="Username (e.g. admin)"
              className={adminInputClass}
            />
            <button
              type="button"
              onClick={async () => {
                const res = await onEnrollTotp(totpUser);
                setTotpResult(res);
              }}
              className="admin-btn admin-btn-primary shrink-0"
            >
              <QrCode className="h-4 w-4" />
              Enroll TOTP
            </button>
          </div>
          {totpResult && (
            <div className="space-y-3 rounded-xl border border-gray-200 bg-gray-50 p-4 dark:border-gray-800 dark:bg-white/3">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">Base32 Secret</p>
                <div className="mt-1 flex items-center justify-between gap-2">
                  <code className="font-mono text-sm font-semibold text-gray-900 dark:text-white">{totpResult.secret_base32}</code>
                  <button type="button" onClick={() => onCopy(totpResult.secret_base32, "TOTP secret")} className="admin-btn admin-btn-secondary h-8 text-xs">
                    <Copy className="h-3.5 w-3.5" /> Copy
                  </button>
                </div>
              </div>
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">Recovery Codes</p>
                <div className="mt-1.5 grid grid-cols-2 gap-1.5">
                  {totpResult.recovery_codes.map((c) => (
                    <code key={c} className="rounded border border-gray-200 bg-white px-2 py-1 font-mono text-xs text-gray-800 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-200">
                      {c}
                    </code>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="admin-card overflow-hidden">
          <div className="overflow-x-auto">
            {sub === "bans" && (
              <table className="w-full text-left text-sm">
                <thead className="border-b border-gray-200 bg-gray-50 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:border-gray-800 dark:bg-white/3 dark:text-gray-400">
                  <tr>
                    <th className="px-4 py-3">IP Address</th>
                    <th className="px-4 py-3">Service</th>
                    <th className="px-4 py-3">Reason</th>
                    <th className="px-4 py-3">Banned</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-200 dark:divide-gray-800">
                  {bans.map((b) => (
                    <tr key={b.ip} className="hover:bg-gray-50/70 dark:hover:bg-white/2">
                      <td className="px-4 py-3 font-mono text-xs font-semibold text-gray-900 dark:text-white">{b.ip}</td>
                      <td className="px-4 py-3"><ZenBadge tone="danger">{b.service}</ZenBadge></td>
                      <td className="px-4 py-3 text-xs text-gray-600 dark:text-gray-300">{b.reason}</td>
                      <td className="px-4 py-3 text-xs text-gray-500 dark:text-gray-400">{formatRelativeTime(b.banned_at)}</td>
                      <td className="px-4 py-3 text-right">
                        <button type="button" onClick={() => onDeleteBan(b.ip)} className="admin-btn admin-btn-secondary h-8 px-2.5 text-xs">
                          Unban
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            {sub === "admins" && (
              <table className="w-full text-left text-sm">
                <thead className="border-b border-gray-200 bg-gray-50 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:border-gray-800 dark:bg-white/3 dark:text-gray-400">
                  <tr>
                    <th className="px-4 py-3">Username</th>
                    <th className="px-4 py-3">Role</th>
                    <th className="px-4 py-3">Allowed Domains</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-200 dark:divide-gray-800">
                  {domainAdmins.map((a) => (
                    <tr key={a.username} className="hover:bg-gray-50/70 dark:hover:bg-white/2">
                      <td className="px-4 py-3 font-medium text-gray-900 dark:text-white">{a.username}</td>
                      <td className="px-4 py-3">
                        <ZenBadge tone={a.role === "super_admin" ? "brand" : "neutral"}>
                          {a.role === "super_admin" ? "Super Admin" : "Domain Admin"}
                        </ZenBadge>
                      </td>
                      <td className="px-4 py-3 text-xs text-gray-600 dark:text-gray-300">
                        {a.allowed_domains.length ? a.allowed_domains.join(", ") : "All domains"}
                      </td>
                      <td className="px-4 py-3"><ZenBadge tone={a.active ? "success" : "neutral"}>{a.active ? "Active" : "Disabled"}</ZenBadge></td>
                      <td className="px-4 py-3 text-right">
                        <button type="button" onClick={() => onDeleteAdmin(a.username)} className="admin-btn admin-btn-danger-ghost h-8 px-2" aria-label="Delete">
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            {sub === "app_passwords" && (
              <table className="w-full text-left text-sm">
                <thead className="border-b border-gray-200 bg-gray-50 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:border-gray-800 dark:bg-white/3 dark:text-gray-400">
                  <tr>
                    <th className="px-4 py-3">Mailbox</th>
                    <th className="px-4 py-3">Label</th>
                    <th className="px-4 py-3">Protocols</th>
                    <th className="px-4 py-3">Created</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-200 dark:divide-gray-800">
                  {appPasswords.map((p) => (
                    <tr key={p.id} className="hover:bg-gray-50/70 dark:hover:bg-white/2">
                      <td className="px-4 py-3 font-mono text-xs font-medium text-gray-900 dark:text-white">{p.mailbox_username}</td>
                      <td className="px-4 py-3 text-xs text-gray-700 dark:text-gray-200">{p.label}</td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap gap-1">
                          {p.protocols.map((proto) => (
                            <ZenBadge key={proto} tone="neutral">{proto.toUpperCase()}</ZenBadge>
                          ))}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs text-gray-500 dark:text-gray-400">{formatRelativeTime(p.created_at)}</td>
                      <td className="px-4 py-3 text-right">
                        <button type="button" onClick={() => onDeleteAppPassword(p.id)} className="admin-btn admin-btn-danger-ghost h-8 px-2" aria-label="Revoke">
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            {sub === "oauth2" && (
              <table className="w-full text-left text-sm">
                <thead className="border-b border-gray-200 bg-gray-50 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:border-gray-800 dark:bg-white/3 dark:text-gray-400">
                  <tr>
                    <th className="px-4 py-3">Client Name</th>
                    <th className="px-4 py-3">Client ID</th>
                    <th className="px-4 py-3">Scopes</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-200 dark:divide-gray-800">
                  {oauthClients.map((c) => (
                    <tr key={c.client_id} className="hover:bg-gray-50/70 dark:hover:bg-white/2">
                      <td className="px-4 py-3 font-medium text-gray-900 dark:text-white">{c.name}</td>
                      <td className="px-4 py-3 font-mono text-xs text-gray-600 dark:text-gray-300">{c.client_id}</td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap gap-1">
                          {c.allowed_scopes.map((s) => (
                            <ZenBadge key={s} tone="brand">{s}</ZenBadge>
                          ))}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button type="button" onClick={() => onDeleteOAuthClient(c.client_id)} className="admin-btn admin-btn-danger-ghost h-8 px-2" aria-label="Delete">
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            {sub === "audit" && (
              <table className="w-full text-left text-sm">
                <thead className="border-b border-gray-200 bg-gray-50 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:border-gray-800 dark:bg-white/3 dark:text-gray-400">
                  <tr>
                    <th className="px-4 py-3">Actor</th>
                    <th className="px-4 py-3">Action</th>
                    <th className="px-4 py-3">Target</th>
                    <th className="px-4 py-3">Details</th>
                    <th className="px-4 py-3">Time</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-200 dark:divide-gray-800">
                  {auditLogs.map((l) => (
                    <tr key={l.id} className="hover:bg-gray-50/70 dark:hover:bg-white/2">
                      <td className="px-4 py-3 font-medium text-gray-900 dark:text-white">{l.actor}</td>
                      <td className="px-4 py-3"><ZenBadge tone="brand">{l.action}</ZenBadge></td>
                      <td className="px-4 py-3 font-mono text-xs text-gray-600 dark:text-gray-300">{l.target}</td>
                      <td className="px-4 py-3 text-xs text-gray-600 dark:text-gray-300">{l.details}</td>
                      <td className="px-4 py-3 text-xs text-gray-500 dark:text-gray-400">{formatRelativeTime(l.created_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      <ZenDialog
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={
          sub === "bans"
            ? "Ban IP Address"
            : sub === "admins"
              ? "Add Domain Admin"
              : sub === "app_passwords"
                ? "Generate App Password"
                : "Register OAuth2 / OIDC Client"
        }
        footer={
          <>
            <button type="button" onClick={() => setModalOpen(false)} className="admin-btn admin-btn-secondary">Cancel</button>
            <button type="submit" form="sec-form" className="admin-btn admin-btn-primary">Save</button>
          </>
        }
      >
        <form id="sec-form" onSubmit={handleSubmit} className="space-y-4">
          {sub === "bans" && (
            <>
              <div>
                <label className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">IP / CIDR</label>
                <input required value={banIp} onChange={(e) => setBanIp(e.target.value)} placeholder="203.0.113.42" className={adminInputClass} />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">Service</label>
                  <select value={banSvc} onChange={(e) => setBanSvc(e.target.value)} className={adminInputClass}>
                    <option value="mxwire-smtp">mxwire-smtp</option>
                    <option value="dovecrate-imap">dovecrate-imap</option>
                    <option value="davbay-dav">davbay-dav</option>
                    <option value="mailox-api">mailox-api</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">Duration (secs)</label>
                  <input type="number" value={banDur} onChange={(e) => setBanDur(e.target.value)} className={adminInputClass} />
                </div>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">Reason</label>
                <input required value={banReason} onChange={(e) => setBanReason(e.target.value)} className={adminInputClass} />
              </div>
            </>
          )}
          {sub === "admins" && (
            <>
              <div>
                <label className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">Username</label>
                <input required value={admUser} onChange={(e) => setAdmUser(e.target.value)} placeholder="ops-admin" className={adminInputClass} />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">Password</label>
                <input type="password" required value={admPass} onChange={(e) => setAdmPass(e.target.value)} className={adminInputClass} />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">Role</label>
                <select value={admRole} onChange={(e) => setAdmRole(e.target.value as "super_admin" | "domain_admin")} className={adminInputClass}>
                  <option value="domain_admin">Domain Admin</option>
                  <option value="super_admin">Super Admin</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">Allowed Domains (comma-separated)</label>
                <input value={admDomains} onChange={(e) => setAdmDomains(e.target.value)} className={adminInputClass} />
              </div>
            </>
          )}
          {sub === "app_passwords" && (
            <>
              <div>
                <label className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">Mailbox</label>
                <input required value={apMailbox} onChange={(e) => setApMailbox(e.target.value)} className={adminInputClass} />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">Device / App Label</label>
                <input required value={apLabel} onChange={(e) => setApLabel(e.target.value)} placeholder="Apple Mail (MacBook Pro)" className={adminInputClass} />
              </div>
            </>
          )}
          {sub === "oauth2" && (
            <>
              <div>
                <label className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">Application Name</label>
                <input required value={oaName} onChange={(e) => setOaName(e.target.value)} placeholder="Roundcube / Thunderbird SSO" className={adminInputClass} />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">Redirect URI</label>
                <input required value={oaRedirect} onChange={(e) => setOaRedirect(e.target.value)} className={adminInputClass} />
              </div>
            </>
          )}
        </form>
      </ZenDialog>
    </div>
  );
};
