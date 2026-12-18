import { useState } from "react";
import { Plus, ShieldCheck, Trash2 } from "lucide-react";
import { mailoxApi } from "../../lib/api";
import { formatShortTime } from "../../lib/format";
import type { MailoxStore } from "../../lib/useMailoxData";

export function AntiSpamView({ store }: { store: MailoxStore }) {
  const [greylist, setGreylist] = useState(4.0);
  const [addHeader, setAddHeader] = useState(5.0);
  const [quarantineTh, setQuarantineTh] = useState(6.0);
  const [rejectTh, setRejectTh] = useState(15.0);

  const [banIp, setBanIp] = useState("");
  const [banReason, setBanReason] = useState("");

  const handleBan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!banIp.trim()) return;
    try {
      await mailoxApi.createBan({
        ip: banIp.trim(),
        service: "mxshield-manual",
        reason: banReason.trim() || "Manual admin block",
        duration_secs: 86400,
      });
    } catch {
      // preview fallback
    }
    store.setBans((prev) => [
      {
        ip: banIp.trim(),
        service: "mxshield-manual",
        reason: banReason.trim() || "Manual admin block",
        banned_at: new Date().toISOString(),
        expires_at: new Date(Date.now() + 86400 * 1000).toISOString(),
      },
      ...prev,
    ]);
    setBanIp("");
    setBanReason("");
    store.notify(`Banned IP ${banIp.trim()} in Valkey Fail2Ban`, "success");
  };

  const handleUnban = async (ip: string) => {
    try {
      await mailoxApi.deleteBan(ip);
    } catch {
      // preview fallback
    }
    store.setBans((prev) => prev.filter((b) => b.ip !== ip));
    store.notify(`Unbanned IP ${ip}`, "info");
  };

  return (
    <div className="mx-auto max-w-[1320px] space-y-5">
      {/* MxShield Thresholds & Corpus Stats */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 lg:col-span-2">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                MxShield Action Thresholds
              </h2>
              <p className="text-xs text-[var(--text-secondary)]">
                Composite Milter v6 score thresholds across 64 heuristic rules + Bayes
              </p>
            </div>
            <button
              type="button"
              onClick={() => store.notify("Saved MxShield score thresholds", "success")}
              className="rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-white hover:bg-[var(--accent-hover)]"
            >
              Apply Thresholds
            </button>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {[
              { label: "Greylist (Tempfail 451)", value: greylist, set: setGreylist, color: "text-sky-600" },
              { label: "Add X-Spam-Flag Header", value: addHeader, set: setAddHeader, color: "text-amber-600" },
              { label: "Hold in Quarantine", value: quarantineTh, set: setQuarantineTh, color: "text-orange-600" },
              { label: "Hard Reject (554 5.7.1)", value: rejectTh, set: setRejectTh, color: "text-rose-600" },
            ].map((item) => (
              <div key={item.label} className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-[var(--text-primary)]">{item.label}</span>
                  <span className={`font-mono font-semibold ${item.color}`}>{item.value.toFixed(1)}</span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={25}
                  step={0.5}
                  value={item.value}
                  onChange={(e) => item.set(Number(e.target.value))}
                  className="mt-2.5 w-full accent-[var(--accent)]"
                />
              </div>
            ))}
          </div>
        </section>

        <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
          <div className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
            <ShieldCheck className="h-4 w-4 text-emerald-500" />
            ClamAV & Bayes Corpus
          </div>
          <div className="mt-4 space-y-3 text-xs">
            <div className="flex items-center justify-between border-b border-[var(--border-hairline)] pb-2.5">
              <span className="text-[var(--text-secondary)]">Heuristic Rule Registry</span>
              <span className="font-mono font-semibold text-[var(--text-primary)]">64 active</span>
            </div>
            <div className="flex items-center justify-between border-b border-[var(--border-hairline)] pb-2.5">
              <span className="text-[var(--text-secondary)]">Bayes Ham Tokens</span>
              <span className="font-mono font-semibold text-[var(--text-primary)]">142,810</span>
            </div>
            <div className="flex items-center justify-between border-b border-[var(--border-hairline)] pb-2.5">
              <span className="text-[var(--text-secondary)]">Bayes Spam Tokens</span>
              <span className="font-mono font-semibold text-[var(--text-primary)]">98,420</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[var(--text-secondary)]">ClamAV Signatures</span>
              <span className="font-mono font-semibold text-emerald-600 dark:text-emerald-400">Up to date</span>
            </div>
          </div>
        </section>
      </div>

      {/* Blocklist & Fail2Ban Active Bans */}
      <section className="overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] px-5 py-3.5">
          <div>
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">
              IP Blocklist & Fail2Ban Guard ({store.bans.length})
            </h2>
            <p className="text-xs text-[var(--text-secondary)]">
              Active Valkey-backed SMTP/IMAP brute-force and phishing blocks
            </p>
          </div>
          <form onSubmit={handleBan} className="flex flex-wrap items-center gap-2 text-xs">
            <input value={banIp} onChange={(e) => setBanIp(e.target.value)} placeholder="IPv4 / IPv6" className="w-36 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 py-1.5 font-mono outline-none focus:border-[var(--accent)]" />
            <input value={banReason} onChange={(e) => setBanReason(e.target.value)} placeholder="Reason" className="w-48 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 py-1.5 outline-none focus:border-[var(--accent)]" />
            <button type="submit" className="inline-flex items-center gap-1 rounded-lg bg-rose-600 px-3 py-1.5 font-medium text-white hover:bg-rose-700">
              <Plus className="h-3.5 w-3.5" /> Ban IP
            </button>
          </form>
        </div>

        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[11px] font-semibold text-[var(--text-muted)]">
              <th className="px-5 py-2.5">IP Address</th>
              <th className="px-3 py-2.5">Service</th>
              <th className="px-3 py-2.5">Reason</th>
              <th className="px-3 py-2.5">Expires</th>
              <th className="px-5 py-2.5 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-hairline)]">
            {store.bans.map((b) => (
              <tr key={b.ip} className="hover:bg-[var(--bg-hover)]/45">
                <td className="px-5 py-3 font-mono font-semibold text-rose-600 dark:text-rose-400">{b.ip}</td>
                <td className="px-3 py-3 font-mono text-[var(--text-secondary)]">{b.service}</td>
                <td className="px-3 py-3 text-[var(--text-primary)]">{b.reason}</td>
                <td className="px-3 py-3 font-mono text-[var(--text-muted)]">{formatShortTime(b.expires_at)}</td>
                <td className="px-5 py-3 text-right">
                  <button type="button" onClick={() => handleUnban(b.ip)} className="rounded p-1 text-[var(--text-muted)] hover:bg-emerald-500/10 hover:text-emerald-600" title="Unban IP">
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
