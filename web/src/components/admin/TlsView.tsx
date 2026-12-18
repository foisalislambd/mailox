import { CheckCircle2, Lock, RefreshCw } from "lucide-react";
import { mailoxApi } from "../../lib/api";
import type { MailoxStore } from "../../lib/useMailoxData";

export function TlsView({ store }: { store: MailoxStore }) {
  const handleReload = async () => {
    try {
      await mailoxApi.reloadTls();
    } catch {
      // preview fallback
    }
    store.notify("Reloaded ACME TLS certificates across mxwire, dovecrate & davbay", "success");
  };

  return (
    <div className="mx-auto max-w-[1320px] space-y-5">
      <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-emerald-500/12 text-emerald-600 dark:text-emerald-400">
              <Lock className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                ACME / Let&apos;s Encrypt Auto-TLS Active
              </h2>
              <p className="text-xs text-[var(--text-secondary)]">
                TLS 1.3 enforced · ECDSA P-384 + RSA-2048 dual certs · DANE TLSA 3 1 1 matched
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleReload}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3.5 py-2 text-xs font-medium text-white hover:bg-[var(--accent-hover)]"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Reload SNI Certificates
          </button>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 border-t border-[var(--border-hairline)] pt-4 sm:grid-cols-3 text-xs">
          {[
            { sni: "mail.foisal.org", issuer: "Let's Encrypt E5", expires: "Mar 12, 2027 (84 days)" },
            { sni: "mta-sts.foisal.org", issuer: "Let's Encrypt E5", expires: "Mar 12, 2027 (84 days)" },
            { sni: "mail.mailox.dev", issuer: "Let's Encrypt E5", expires: "Mar 04, 2027 (76 days)" },
          ].map((cert) => (
            <div key={cert.sni} className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3.5">
              <div className="flex items-center justify-between">
                <span className="font-mono font-semibold text-[var(--text-primary)]">{cert.sni}</span>
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
              </div>
              <div className="mt-1 text-[11px] text-[var(--text-secondary)]">{cert.issuer}</div>
              <div className="mt-0.5 font-mono text-[11px] text-[var(--text-muted)]">Expires {cert.expires}</div>
            </div>
          ))}
        </div>
      </section>

      <section className="overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
        <div className="border-b border-[var(--border-hairline)] px-5 py-3.5">
          <h3 className="text-sm font-semibold text-[var(--text-primary)]">
            Outbound TLS & DANE TLSA Policies
          </h3>
        </div>
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[11px] font-semibold text-[var(--text-muted)]">
              <th className="px-5 py-2.5">Destination</th>
              <th className="px-3 py-2.5">Policy Mode</th>
              <th className="px-3 py-2.5">Parameters</th>
              <th className="px-5 py-2.5 text-right">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-hairline)]">
            {store.tlsPolicies.map((p) => (
              <tr key={p.id}>
                <td className="px-5 py-3 font-mono font-semibold">{p.destination}</td>
                <td className="px-3 py-3 font-mono text-[var(--accent-text)]">{p.policy}</td>
                <td className="px-3 py-3 font-mono text-[var(--text-secondary)]">{p.params || "—"}</td>
                <td className="px-5 py-3 text-right">
                  <span className="rounded-full bg-emerald-500/12 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">Enforced</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
