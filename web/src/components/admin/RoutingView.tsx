import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { mailoxApi } from "../../lib/api";
import type { MailoxStore } from "../../lib/useMailoxData";

type RoutingTab = "transports" | "relays" | "bcc" | "rewrites" | "ratelimits";

export function RoutingView({ store }: { store: MailoxStore }) {
  const [tab, setTab] = useState<RoutingTab>("transports");
  const [dest, setDest] = useState("");
  const [nexthop, setNexthop] = useState("");

  const addTransport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dest.trim() || !nexthop.trim()) return;
    try {
      await mailoxApi.createTransport({ destination: dest.trim(), nexthop: nexthop.trim(), active: true });
    } catch {
      // preview fallback
    }
    store.setTransports((prev) => [
      ...prev,
      { id: `tr-${Date.now()}`, destination: dest.trim(), nexthop: nexthop.trim(), active: true, created_at: new Date().toISOString() },
    ]);
    setDest("");
    setNexthop("");
    store.notify("Added transport map", "success");
  };

  return (
    <div className="mx-auto max-w-[1320px] space-y-4">
      <div className="flex flex-wrap items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-1 text-xs font-medium w-fit">
        {(
          [
            { id: "transports", label: "Transport Maps" },
            { id: "relays", label: "Sender Relays" },
            { id: "bcc", label: "BCC Maps" },
            { id: "rewrites", label: "Address Rewriting" },
            { id: "ratelimits", label: "Rate Limits" },
          ] as { id: RoutingTab; label: string }[]
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`rounded-md px-3 py-1.5 transition ${
              tab === t.id
                ? "bg-[var(--accent-soft)] text-[var(--accent-text)]"
                : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === "transports" && (
        <div className="space-y-4">
          <form onSubmit={addTransport} className="flex flex-wrap gap-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 text-xs">
            <input value={dest} onChange={(e) => setDest(e.target.value)} placeholder="Destination domain (e.g. partner.de)" className="flex-1 min-w-[200px] rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-1.5 font-mono outline-none focus:border-[var(--accent)]" />
            <input value={nexthop} onChange={(e) => setNexthop(e.target.value)} placeholder="Nexthop (e.g. smtp:[mx.partner.de]:587)" className="flex-1 min-w-[240px] rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-1.5 font-mono outline-none focus:border-[var(--accent)]" />
            <button type="submit" className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent)] px-3.5 py-1.5 font-medium text-white">
              <Plus className="h-3.5 w-3.5" /> Add Route
            </button>
          </form>

          <div className="overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[11px] font-semibold text-[var(--text-muted)]">
                  <th className="px-5 py-2.5">Destination</th>
                  <th className="px-3 py-2.5">Nexthop</th>
                  <th className="px-3 py-2.5">Auth User</th>
                  <th className="px-5 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {store.transports.map((tr) => (
                  <tr key={tr.id} className="hover:bg-[var(--bg-hover)]/45">
                    <td className="px-5 py-3 font-mono font-semibold text-[var(--text-primary)]">{tr.destination}</td>
                    <td className="px-3 py-3 font-mono text-[var(--text-secondary)]">{tr.nexthop}</td>
                    <td className="px-3 py-3 font-mono text-[var(--text-muted)]">{tr.username ?? "—"}</td>
                    <td className="px-5 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => store.setTransports((prev) => prev.filter((x) => x.id !== tr.id))}
                        className="rounded p-1 text-[var(--text-muted)] hover:bg-rose-500/10 hover:text-rose-600"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === "relays" && (
        <div className="overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[11px] font-semibold text-[var(--text-muted)]">
                <th className="px-5 py-2.5">Relay Host</th>
                <th className="px-3 py-2.5">Sender Domain</th>
                <th className="px-3 py-2.5">Username</th>
                <th className="px-5 py-2.5 text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)]">
              {store.relayhosts.map((rh) => (
                <tr key={rh.id}>
                  <td className="px-5 py-3 font-mono font-semibold">{rh.hostname}:{rh.port}</td>
                  <td className="px-3 py-3 font-mono">{rh.sender_domain ?? "*"}</td>
                  <td className="px-3 py-3 font-mono text-[var(--text-secondary)]">{rh.username ?? "—"}</td>
                  <td className="px-5 py-3 text-right">
                    <span className="rounded-full bg-emerald-500/12 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">Active</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === "bcc" && (
        <div className="overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[11px] font-semibold text-[var(--text-muted)]">
                <th className="px-5 py-2.5">Local Address</th>
                <th className="px-3 py-2.5">BCC Copy To</th>
                <th className="px-3 py-2.5">Type</th>
                <th className="px-5 py-2.5 text-right">Domain</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)]">
              {store.bccMaps.map((b) => (
                <tr key={b.id}>
                  <td className="px-5 py-3 font-mono font-semibold">{b.local_dest}</td>
                  <td className="px-3 py-3 font-mono text-[var(--text-secondary)]">{b.bcc_dest}</td>
                  <td className="px-3 py-3 capitalize">{b.bcc_type}</td>
                  <td className="px-5 py-3 text-right font-mono text-[var(--text-muted)]">{b.domain}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === "rewrites" && (
        <div className="overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[11px] font-semibold text-[var(--text-muted)]">
                <th className="px-5 py-2.5">Source Pattern</th>
                <th className="px-3 py-2.5">Target Address</th>
                <th className="px-5 py-2.5 text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)]">
              {store.recipientMaps.map((r) => (
                <tr key={r.id}>
                  <td className="px-5 py-3 font-mono font-semibold">{r.source_pattern}</td>
                  <td className="px-3 py-3 font-mono text-[var(--text-secondary)]">→ {r.target_address}</td>
                  <td className="px-5 py-3 text-right">
                    <span className="rounded-full bg-emerald-500/12 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">Active</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === "ratelimits" && (
        <div className="overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[11px] font-semibold text-[var(--text-muted)]">
                <th className="px-5 py-2.5">Target Object</th>
                <th className="px-3 py-2.5">Max Messages</th>
                <th className="px-5 py-2.5 text-right">Window</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)]">
              {store.ratelimits.map((rl) => (
                <tr key={rl.id}>
                  <td className="px-5 py-3 font-mono font-semibold">{rl.object}</td>
                  <td className="px-3 py-3 font-mono">{rl.max_messages} msgs</td>
                  <td className="px-5 py-3 text-right font-mono text-[var(--text-muted)]">{rl.timeframe_secs}s</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
