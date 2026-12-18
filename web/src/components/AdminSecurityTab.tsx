import { useState } from "react";
import { KeyRound, Plus, ShieldAlert, ShieldCheck, Trash2 } from "lucide-react";
import type { AdminUser, AppPassword, AuditLogEntry, BanEntry, OAuth2Client } from "../types/api";
import { Badge, Button, Card, CopyButton, formatShortDate } from "./ui";

type SecuritySubTab = "bans" | "admins" | "2fa" | "app-passwords" | "oauth2" | "audit";

export function AdminSecurityTab({
  bans,
  admins,
  appPasswords,
  oauthClients,
  auditLogs,
  onCreateBan,
  onDeleteBan,
  onUpsertAdmin,
  onDeleteAdmin,
  onEnrollTotp,
  onCreateAppPassword,
  onDeleteAppPassword,
  onCreateOAuthClient,
  onDeleteOAuthClient,
}: {
  bans: BanEntry[];
  admins: AdminUser[];
  appPasswords: AppPassword[];
  oauthClients: OAuth2Client[];
  auditLogs: AuditLogEntry[];
  onCreateBan: (d: { ip: string; service: string; reason: string; duration_secs: number }) => void;
  onDeleteBan: (ip: string) => void;
  onUpsertAdmin: (d: { username: string; password: string; role: "super_admin" | "domain_admin"; allowed_domains: string[] }) => void;
  onDeleteAdmin: (username: string) => void;
  onEnrollTotp: (username: string) => Promise<{ secret_base32: string; otpauth_uri: string; recovery_codes: string[] } | null>;
  onCreateAppPassword: (d: { mailbox_username: string; label: string; protocols: string[] }) => Promise<string | null>;
  onDeleteAppPassword: (id: string) => void;
  onCreateOAuthClient: (d: { name: string; redirect_uris: string[]; allowed_scopes: string[] }) => Promise<{ client_id: string; client_secret: string } | null>;
  onDeleteOAuthClient: (id: string) => void;
}) {
  const [sub, setSub] = useState<SecuritySubTab>("bans");
  const [banIp, setBanIp] = useState("");
  const [banReason, setBanReason] = useState("Manual admin block");
  const [adminUser, setAdminUser] = useState("");
  const [adminPw, setAdminPw] = useState("");
  const [adminRole, setAdminRole] = useState<"super_admin" | "domain_admin">("domain_admin");
  const [adminDomains, setAdminDomains] = useState("foisal.org");
  const [totpUser, setTotpUser] = useState("bootstrap-admin");
  const [totpResult, setTotpResult] = useState<{ secret_base32: string; otpauth_uri: string; recovery_codes: string[] } | null>(null);
  const [apMailbox, setApMailbox] = useState("foisal@foisal.org");
  const [apLabel, setApLabel] = useState("");
  const [apSecret, setApSecret] = useState<string | null>(null);
  const [oauthName, setOauthName] = useState("");
  const [oauthRedirect, setOauthRedirect] = useState("https://app.foisal.org/callback");
  const [oauthSecret, setOauthSecret] = useState<{ client_id: string; client_secret: string } | null>(null);

  const tabs: { id: SecuritySubTab; label: string; count?: number }[] = [
    { id: "bans", label: "Valkey / Fail2Ban", count: bans.length },
    { id: "admins", label: "Domain Admins (RBAC)", count: admins.length },
    { id: "2fa", label: "2FA (TOTP & WebAuthn)" },
    { id: "app-passwords", label: "App Passwords", count: appPasswords.length },
    { id: "oauth2", label: "OAuth2 / OIDC", count: oauthClients.length },
    { id: "audit", label: "Audit Logs", count: auditLogs.length },
  ];

  const inputCls =
    "rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-sm text-white placeholder-slate-500 focus:border-blue-500 focus:outline-none";

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap gap-2">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setSub(t.id)}
            className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
              sub === t.id
                ? "border-blue-500/40 bg-blue-500/15 text-blue-300"
                : "border-slate-800 bg-slate-900/70 text-slate-400 hover:text-slate-200"
            }`}
          >
            {t.label}
            {t.count !== undefined && (
              <span className="rounded-full bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">{t.count}</span>
            )}
          </button>
        ))}
      </div>

      {sub === "bans" && (
        <Card className="p-5 space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <input className={inputCls} placeholder="IP address (e.g. 203.0.113.55)" value={banIp} onChange={(e) => setBanIp(e.target.value)} />
            <input className={inputCls + " flex-1"} placeholder="Reason" value={banReason} onChange={(e) => setBanReason(e.target.value)} />
            <Button
              variant="danger"
              size="sm"
              onClick={() => {
                if (!banIp.trim()) return;
                onCreateBan({ ip: banIp.trim(), service: "mailox-guard", reason: banReason.trim(), duration_secs: 3600 });
                setBanIp("");
              }}
            >
              <ShieldAlert className="h-3.5 w-3.5" /> Ban IP (1h)
            </Button>
          </div>
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-800 text-xs uppercase text-slate-400">
              <tr><th className="py-2.5">IP Address</th><th className="py-2.5">Service</th><th className="py-2.5">Reason</th><th className="py-2.5">Expires</th><th className="py-2.5 text-right">Action</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {bans.map((b) => (
                <tr key={b.ip}>
                  <td className="py-3 font-mono text-xs text-rose-300">{b.ip}</td>
                  <td className="py-3"><Badge variant="slate">{b.service}</Badge></td>
                  <td className="py-3 text-slate-300 text-xs">{b.reason}</td>
                  <td className="py-3 text-slate-400 text-xs">{formatShortDate(b.expires_at)}</td>
                  <td className="py-3 text-right">
                    <Button variant="emerald" size="sm" onClick={() => onDeleteBan(b.ip)}>Unban</Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {sub === "admins" && (
        <Card className="p-5 space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <input className={inputCls} placeholder="Username" value={adminUser} onChange={(e) => setAdminUser(e.target.value)} />
            <input className={inputCls} type="password" placeholder="Password" value={adminPw} onChange={(e) => setAdminPw(e.target.value)} />
            <select className={inputCls} value={adminRole} onChange={(e) => setAdminRole(e.target.value as "super_admin" | "domain_admin")}>
              <option value="domain_admin">Domain Admin</option>
              <option value="super_admin">Super Admin</option>
            </select>
            <input className={inputCls + " flex-1"} placeholder="Allowed domains (comma-sep)" value={adminDomains} onChange={(e) => setAdminDomains(e.target.value)} />
            <Button
              size="sm"
              onClick={() => {
                if (!adminUser.trim() || !adminPw.trim()) return;
                onUpsertAdmin({
                  username: adminUser.trim(),
                  password: adminPw,
                  role: adminRole,
                  allowed_domains: adminDomains.split(",").map((d) => d.trim()).filter(Boolean),
                });
                setAdminUser("");
                setAdminPw("");
              }}
            >
              <Plus className="h-3.5 w-3.5" /> Add Admin
            </Button>
          </div>
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-800 text-xs uppercase text-slate-400">
              <tr><th className="py-2.5">Username</th><th className="py-2.5">Role</th><th className="py-2.5">Scoped Domains</th><th className="py-2.5 text-right">Action</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {admins.map((a) => (
                <tr key={a.username}>
                  <td className="py-3 font-medium text-white">{a.username}</td>
                  <td className="py-3"><Badge variant={a.role === "super_admin" ? "violet" : "blue"}>{a.role}</Badge></td>
                  <td className="py-3 text-xs text-slate-300">{a.allowed_domains.length ? a.allowed_domains.join(", ") : "All domains (*)"}</td>
                  <td className="py-3 text-right">
                    {a.username !== "bootstrap-admin" && (
                      <Button variant="danger" size="sm" onClick={() => onDeleteAdmin(a.username)}><Trash2 className="h-3.5 w-3.5" /></Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {sub === "2fa" && (
        <div className="grid gap-4 md:grid-cols-2">
          <Card className="p-5 space-y-4">
            <div className="flex items-center gap-2 text-white font-semibold">
              <ShieldCheck className="h-5 w-5 text-emerald-400" /> TOTP Authenticator Enrollment
            </div>
            <p className="text-xs text-slate-400">
              Enroll an admin or mailbox user in RFC 6238 TOTP two-factor authentication with one-time recovery codes.
            </p>
            <div className="flex gap-2">
              <input className={inputCls + " flex-1"} value={totpUser} onChange={(e) => setTotpUser(e.target.value)} placeholder="Username" />
              <Button
                size="sm"
                onClick={async () => {
                  const res = await onEnrollTotp(totpUser.trim());
                  if (res) setTotpResult(res);
                }}
              >
                Enroll TOTP
              </Button>
            </div>
            {totpResult && (
              <div className="rounded-xl border border-emerald-500/30 bg-emerald-950/20 p-4 space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-emerald-300 font-medium">Base32 Secret</span>
                  <CopyButton text={totpResult.secret_base32} />
                </div>
                <p className="font-mono text-white break-all">{totpResult.secret_base32}</p>
                <p className="text-slate-400 pt-1">Recovery Codes: <span className="font-mono text-slate-200">{totpResult.recovery_codes.join(" · ")}</span></p>
              </div>
            )}
          </Card>

          <Card className="p-5 space-y-3">
            <div className="flex items-center gap-2 text-white font-semibold">
              <KeyRound className="h-5 w-5 text-blue-400" /> WebAuthn / FIDO2 Passkeys
            </div>
            <p className="text-xs text-slate-400">
              Hardware security keys (YubiKey, Touch ID, Passkeys) are backed by <code className="text-blue-300">/api/v1/auth/2fa/webauthn/*</code> with challenge verification and replay-safe sign counters.
            </p>
            <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 text-xs text-slate-300 space-y-1">
              <p>RP ID: <span className="font-mono text-white">mail.foisal.org</span></p>
              <p>Attestation: <span className="font-mono text-emerald-300">Ed25519 / ES256</span></p>
            </div>
          </Card>
        </div>
      )}

      {sub === "app-passwords" && (
        <Card className="p-5 space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <input className={inputCls} placeholder="Mailbox" value={apMailbox} onChange={(e) => setApMailbox(e.target.value)} />
            <input className={inputCls + " flex-1"} placeholder="Label (e.g. Thunderbird Linux)" value={apLabel} onChange={(e) => setApLabel(e.target.value)} />
            <Button
              size="sm"
              onClick={async () => {
                if (!apMailbox.trim() || !apLabel.trim()) return;
                const secret = await onCreateAppPassword({ mailbox_username: apMailbox.trim(), label: apLabel.trim(), protocols: ["imap", "smtp", "dav"] });
                if (secret) setApSecret(secret);
                setApLabel("");
              }}
            >
              <Plus className="h-3.5 w-3.5" /> Generate App Password
            </Button>
          </div>
          {apSecret && (
            <div className="flex items-center justify-between rounded-xl border border-amber-500/30 bg-amber-950/20 px-4 py-3 text-xs">
              <div>
                <span className="text-amber-300 font-semibold">One-time secret: </span>
                <span className="font-mono text-white">{apSecret}</span>
              </div>
              <CopyButton text={apSecret} />
            </div>
          )}
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-800 text-xs uppercase text-slate-400">
              <tr><th className="py-2.5">Mailbox</th><th className="py-2.5">Label</th><th className="py-2.5">Protocols</th><th className="py-2.5 text-right">Action</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {appPasswords.map((p) => (
                <tr key={p.id}>
                  <td className="py-3 font-mono text-xs text-white">{p.mailbox_username}</td>
                  <td className="py-3 text-slate-200">{p.label}</td>
                  <td className="py-3 flex gap-1.5">{p.protocols.map((pr) => <Badge key={pr} variant="blue">{pr.toUpperCase()}</Badge>)}</td>
                  <td className="py-3 text-right"><Button variant="danger" size="sm" onClick={() => onDeleteAppPassword(p.id)}><Trash2 className="h-3.5 w-3.5" /></Button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {sub === "oauth2" && (
        <Card className="p-5 space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <input className={inputCls} placeholder="Client name" value={oauthName} onChange={(e) => setOauthName(e.target.value)} />
            <input className={inputCls + " flex-1"} placeholder="Redirect URI" value={oauthRedirect} onChange={(e) => setOauthRedirect(e.target.value)} />
            <Button
              size="sm"
              onClick={async () => {
                if (!oauthName.trim() || !oauthRedirect.trim()) return;
                const created = await onCreateOAuthClient({
                  name: oauthName.trim(),
                  redirect_uris: [oauthRedirect.trim()],
                  allowed_scopes: ["openid", "profile", "email"],
                });
                if (created) setOauthSecret(created);
                setOauthName("");
              }}
            >
              <Plus className="h-3.5 w-3.5" /> Register OIDC Client
            </Button>
          </div>
          {oauthSecret && (
            <div className="rounded-xl border border-blue-500/30 bg-blue-950/20 p-3 text-xs space-y-1">
              <p>Client ID: <span className="font-mono text-white">{oauthSecret.client_id}</span></p>
              <p>Client Secret: <span className="font-mono text-emerald-300">{oauthSecret.client_secret}</span></p>
            </div>
          )}
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-800 text-xs uppercase text-slate-400">
              <tr><th className="py-2.5">Client Name</th><th className="py-2.5">Client ID</th><th className="py-2.5">Scopes</th><th className="py-2.5 text-right">Action</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {oauthClients.map((c) => (
                <tr key={c.client_id}>
                  <td className="py-3 font-medium text-white">{c.name}</td>
                  <td className="py-3 font-mono text-xs text-blue-300">{c.client_id}</td>
                  <td className="py-3 text-xs text-slate-300">{c.allowed_scopes.join(", ")}</td>
                  <td className="py-3 text-right"><Button variant="danger" size="sm" onClick={() => onDeleteOAuthClient(c.client_id)}><Trash2 className="h-3.5 w-3.5" /></Button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {sub === "audit" && (
        <Card className="p-5">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-800 text-xs uppercase text-slate-400">
              <tr><th className="py-2.5">Time</th><th className="py-2.5">Actor</th><th className="py-2.5">Action</th><th className="py-2.5">Target</th><th className="py-2.5">Details</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {auditLogs.map((l) => (
                <tr key={l.id}>
                  <td className="py-2.5 text-xs text-slate-400">{formatShortDate(l.created_at)}</td>
                  <td className="py-2.5 text-xs font-medium text-white">{l.actor}</td>
                  <td className="py-2.5"><Badge variant="blue">{l.action}</Badge></td>
                  <td className="py-2.5 font-mono text-xs text-slate-200">{l.target}</td>
                  <td className="py-2.5 text-xs text-slate-400">{l.details}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}
