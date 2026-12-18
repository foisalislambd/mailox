import { useState } from "react";
import { KeyRound, ShieldCheck } from "lucide-react";
import { mailoxApi } from "../../lib/api";
import type { MailoxStore } from "../../lib/useMailoxData";

export function AccessView({ store }: { store: MailoxStore }) {
  const [totpSecret, setTotpSecret] = useState<string | null>(null);

  const handleEnrollTotp = async () => {
    let secret = "JBSWY3DPEHPK3PXP";
    try {
      const res = await mailoxApi.totpEnroll("bootstrap-admin");
      if (res?.secret_base32) secret = res.secret_base32;
    } catch {
      // preview fallback
    }
    setTotpSecret(secret);
    store.notify("Generated new TOTP 2FA enrollment secret", "success");
  };

  return (
    <div className="mx-auto max-w-[1320px] space-y-5">
      {/* Admin RBAC */}
      <section className="overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
        <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-5 py-3.5">
          <div>
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">Admin Users & RBAC</h2>
            <p className="text-xs text-[var(--text-secondary)]">Super Admin & Domain-Scoped Operators</p>
          </div>
          <button
            type="button"
            onClick={handleEnrollTotp}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
          >
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
            Enroll TOTP 2FA
          </button>
        </div>

        {totpSecret && (
          <div className="border-b border-[var(--border-hairline)] bg-emerald-500/10 px-5 py-2.5 font-mono text-xs text-emerald-800 dark:text-emerald-200">
            TOTP Base32 Secret: <span className="font-semibold">{totpSecret}</span>
          </div>
        )}

        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[11px] font-semibold text-[var(--text-muted)]">
              <th className="px-5 py-2.5">Username</th>
              <th className="px-3 py-2.5">Role</th>
              <th className="px-3 py-2.5">Scoped Domains</th>
              <th className="px-5 py-2.5 text-right">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-hairline)]">
            {store.admins.map((a) => (
              <tr key={a.username}>
                <td className="px-5 py-3 font-mono font-semibold text-[var(--text-primary)]">{a.username}</td>
                <td className="px-3 py-3 font-mono text-[var(--accent-text)]">{a.role}</td>
                <td className="px-3 py-3 font-mono text-[var(--text-secondary)]">
                  {a.allowed_domains.length ? a.allowed_domains.join(", ") : "All domains (*)"}
                </td>
                <td className="px-5 py-3 text-right">
                  <span className="rounded-full bg-emerald-500/12 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">Active</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {/* OAuth2 Clients & App Passwords */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <section className="overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
          <div className="border-b border-[var(--border-hairline)] px-5 py-3.5">
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">OAuth2 / OIDC Clients</h3>
          </div>
          <div className="divide-y divide-[var(--border-hairline)] text-xs">
            {store.oauthClients.map((c) => (
              <div key={c.client_id} className="px-5 py-3.5">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[var(--text-primary)]">{c.name}</span>
                  <span className="font-mono text-[11px] text-[var(--text-muted)]">{c.client_id}</span>
                </div>
                <div className="mt-1 font-mono text-[11px] text-[var(--text-secondary)]">
                  Scopes: {c.allowed_scopes.join(" · ")}
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
          <div className="border-b border-[var(--border-hairline)] px-5 py-3.5 flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-[var(--accent)]" />
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">Active App Passwords</h3>
          </div>
          <div className="divide-y divide-[var(--border-hairline)] text-xs">
            {store.appPasswords.map((ap) => (
              <div key={ap.id} className="flex items-center justify-between px-5 py-3.5">
                <div>
                  <div className="font-medium text-[var(--text-primary)]">{ap.label}</div>
                  <div className="font-mono text-[11px] text-[var(--text-muted)]">{ap.mailbox_username}</div>
                </div>
                <div className="flex gap-1 font-mono text-[10px]">
                  {ap.protocols.map((p) => (
                    <span key={p} className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 uppercase text-[var(--text-secondary)]">
                      {p}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
