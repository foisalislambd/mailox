import { useState } from "react";
import { Plus, Trash2,
  Info,
} from "lucide-react";
import { mailoxApi } from "../../lib/api";
import type { MailoxStore } from "../../lib/useMailoxData";
import type { BccType } from "../../types/api";

type RoutingTab = "transports" | "relays" | "fwdhosts" | "bcc" | "rewrites" | "ratelimits";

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

const inputCls =
  "min-h-10 w-full min-w-0 flex-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 font-mono text-xs text-[var(--text-primary)] outline-none sm:w-auto sm:min-w-[180px] transition focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/25";
const formCls =
  "flex flex-col gap-2 rounded-xl sm:flex-row sm:flex-wrap sm:items-center border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 text-xs";
const tableWrapCls = "overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]";
const thCls = "px-3 py-2.5";
const thFirstCls = "px-4 py-2.5 sm:px-5";

function ActiveBadge({ active }: { active: boolean }) {
  return (
    <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${active ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300" : "bg-[var(--bg-subtle)] text-[var(--text-muted)]"}`}>
      {active ? "Active" : "Inactive"}
    </span>
  );
}

function EmptyRow({ colSpan, text }: { colSpan: number; text: string }) {
  return (
    <tr>
      <td colSpan={colSpan} className="py-12 text-center text-xs text-[var(--text-muted)]">{text}</td>
    </tr>
  );
}

export function RoutingView({ store }: { store: MailoxStore }) {
  const [tab, setTab] = useState<RoutingTab>("transports");
  const [busy, setBusy] = useState(false);

  // Transport form
  const [dest, setDest] = useState("");
  const [nexthop, setNexthop] = useState("");
  const [transportUser, setTransportUser] = useState("");
  // Relay form
  const [relayHost, setRelayHost] = useState("");
  const [relayPort, setRelayPort] = useState(587);
  const [relayUser, setRelayUser] = useState("");
  const [relayDomain, setRelayDomain] = useState("");
  // Fwdhost form
  const [fwdHost, setFwdHost] = useState("");
  const [fwdDesc, setFwdDesc] = useState("");
  const [fwdKeepSpam, setFwdKeepSpam] = useState(true);
  // BCC form
  const [bccLocal, setBccLocal] = useState("");
  const [bccDest, setBccDest] = useState("");
  const [bccDomain, setBccDomain] = useState("");
  const [bccType, setBccType] = useState<BccType>("sender");
  // Recipient map form
  const [rcptSource, setRcptSource] = useState("");
  const [rcptTarget, setRcptTarget] = useState("");
  // Ratelimit form
  const [rlObject, setRlObject] = useState("");
  const [rlMax, setRlMax] = useState(100);
  const [rlWindow, setRlWindow] = useState(3600);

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

  const confirmDelete = (what: string) => window.confirm(`Delete ${what}?`);

  return (
    <div className="mx-auto w-full min-w-0 max-w-[1320px] space-y-4">
      <div className="flex items-center gap-1">
      <div className="flex max-w-full flex-nowrap items-center gap-1 overflow-x-auto rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-1 text-xs font-medium sm:flex-wrap">
        {(
          [
            { id: "transports", label: "Transports" },
            { id: "relays", label: "Relays" },
            { id: "fwdhosts", label: "Forwarding" },
            { id: "bcc", label: "BCC" },
            { id: "rewrites", label: "Rewrites" },
            { id: "ratelimits", label: "Rate Limits" },
          ] as { id: RoutingTab; label: string }[]
        ).map((t) => (
          <button key={t.id} type="button" onClick={() => setTab(t.id)} className={`min-h-10 shrink-0 rounded-md px-3 py-2 whitespace-nowrap transition-colors ${tab === t.id ? "bg-[var(--accent-soft)] text-[var(--accent-text)]" : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"}`}>
            {t.label}
          </button>
        ))}
      </div>
      <InfoTip label="About routing entries" text="Entries can’t be edited yet — delete and recreate to change one. Rate limits are saved by object, so saving the same object updates it." />
      </div>

      {tab === "transports" && (
        <div className="space-y-4">
          <form
            className={formCls}
            onSubmit={(e) => {
              e.preventDefault();
              if (!dest.trim() || !nexthop.trim()) return;
              void run("Failed to add transport map", async () => {
                const created = await mailoxApi.createTransport({
                  destination: dest.trim(),
                  nexthop: nexthop.trim(),
                  username: transportUser.trim() || undefined,
                  active: true,
                });
                store.setTransports((prev) => [...prev.filter((x) => x.id !== created.id), created]);
                setDest(""); setNexthop(""); setTransportUser("");
                store.notify(`Added transport map for ${created.destination}`, "success");
              });
            }}
          >
            <input required value={dest} onChange={(e) => setDest(e.target.value)} placeholder="Destination domain" className={inputCls} />
            <input required value={nexthop} onChange={(e) => setNexthop(e.target.value)} placeholder="Nexthop, e.g. smtp:[mx.example.com]:587" className={inputCls} />
            <input value={transportUser} onChange={(e) => setTransportUser(e.target.value)} placeholder="Auth user (optional)" className={inputCls} />
            <button type="submit" disabled={busy} className="inline-flex min-h-10 w-full items-center justify-center gap-1 rounded-lg bg-[var(--accent)] px-3.5 py-2 font-medium text-white transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50 sm:w-auto"><Plus className="h-3.5 w-3.5" /> Add Route</button>
          </form>
          <div className={tableWrapCls}>
            <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-left text-xs">
              <thead><tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[11px] font-semibold text-[var(--text-muted)]">
                <th className={thFirstCls}>Destination</th><th className={thCls}>Nexthop</th><th className={thCls}>Auth User</th><th className={thCls}>Status</th><th className="px-4 py-2.5 sm:px-5 text-right">Actions</th>
              </tr></thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {store.transports.length === 0 ? <EmptyRow colSpan={5} text="No transport maps yet." /> : store.transports.map((tr) => (
                  <tr key={tr.id} className="hover:bg-[var(--bg-hover)]/45 transition-colors">
                    <td className="px-4 py-3 sm:px-5 font-mono font-semibold text-[var(--text-primary)]">{tr.destination}</td>
                    <td className="px-3 py-3 font-mono text-[var(--text-secondary)]">{tr.nexthop}</td>
                    <td className="px-3 py-3 font-mono text-[var(--text-muted)]">{tr.username ?? "—"}</td>
                    <td className="px-3 py-3"><ActiveBadge active={tr.active} /></td>
                    <td className="px-4 py-3 sm:px-5 text-right">
                      <button type="button" title="Delete transport map" className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg p-2 transition-colors text-[var(--text-muted)] hover:bg-rose-500/10 hover:text-rose-600" onClick={() => { if (confirmDelete(`transport map for ${tr.destination}`)) void run("Failed to delete transport map", async () => { await mailoxApi.deleteTransport(tr.id); store.setTransports((prev) => prev.filter((x) => x.id !== tr.id)); store.notify(`Deleted transport map for ${tr.destination}`, "info"); }); }}>
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </div>
        </div>
      )}

      {tab === "relays" && (
        <div className="space-y-4">
          <form
            className={formCls}
            onSubmit={(e) => {
              e.preventDefault();
              if (!relayHost.trim()) return;
              void run("Failed to add relay host", async () => {
                const created = await mailoxApi.createRelayhost({
                  hostname: relayHost.trim(),
                  port: relayPort,
                  username: relayUser.trim() || undefined,
                  sender_domain: relayDomain.trim() || undefined,
                  active: true,
                });
                store.setRelayhosts((prev) => [...prev.filter((x) => x.id !== created.id), created]);
                setRelayHost(""); setRelayUser(""); setRelayDomain("");
                store.notify(`Added relay host ${created.hostname}`, "success");
              });
            }}
          >
            <input required value={relayHost} onChange={(e) => setRelayHost(e.target.value)} placeholder="Relay hostname" className={inputCls} />
            <input type="number" min={1} max={65535} value={relayPort} onChange={(e) => setRelayPort(Number(e.target.value))} placeholder="Port" className="min-h-10 w-full rounded-lg sm:w-24 border border-[var(--border-strong)] bg-[var(--bg-canvas)] min-h-10 px-3 py-2 font-mono outline-none transition focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/25" />
            <input value={relayUser} onChange={(e) => setRelayUser(e.target.value)} placeholder="Username (optional)" className={inputCls} />
            <input value={relayDomain} onChange={(e) => setRelayDomain(e.target.value)} placeholder="Sender domain (optional)" className={inputCls} />
            <button type="submit" disabled={busy} className="inline-flex min-h-10 w-full items-center justify-center gap-1 rounded-lg bg-[var(--accent)] px-3.5 py-2 font-medium text-white transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50 sm:w-auto"><Plus className="h-3.5 w-3.5" /> Add Relay</button>
          </form>
          <div className={tableWrapCls}>
            <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-left text-xs">
              <thead><tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[11px] font-semibold text-[var(--text-muted)]">
                <th className={thFirstCls}>Relay Host</th><th className={thCls}>Sender Domain</th><th className={thCls}>Username</th><th className={thCls}>Status</th><th className="px-4 py-2.5 sm:px-5 text-right">Actions</th>
              </tr></thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {store.relayhosts.length === 0 ? <EmptyRow colSpan={5} text="No relay hosts yet." /> : store.relayhosts.map((rh) => (
                  <tr key={rh.id}>
                    <td className="px-4 py-3 sm:px-5 font-mono font-semibold">{rh.hostname}:{rh.port}</td>
                    <td className="px-3 py-3 font-mono">{rh.sender_domain ?? "*"}</td>
                    <td className="px-3 py-3 font-mono text-[var(--text-secondary)]">{rh.username ?? "—"}</td>
                    <td className="px-3 py-3"><ActiveBadge active={rh.active} /></td>
                    <td className="px-4 py-3 sm:px-5 text-right">
                      <button type="button" title="Delete relay host" className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg p-2 transition-colors text-[var(--text-muted)] hover:bg-rose-500/10 hover:text-rose-600" onClick={() => { if (confirmDelete(`relay host ${rh.hostname}`)) void run("Failed to delete relay host", async () => { await mailoxApi.deleteRelayhost(rh.id); store.setRelayhosts((prev) => prev.filter((x) => x.id !== rh.id)); store.notify(`Deleted relay host ${rh.hostname}`, "info"); }); }}>
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </div>
        </div>
      )}

      {tab === "fwdhosts" && (
        <div className="space-y-4">
          <form
            className={formCls}
            onSubmit={(e) => {
              e.preventDefault();
              if (!fwdHost.trim()) return;
              void run("Failed to add forwarding host", async () => {
                const created = await mailoxApi.createFwdhost({
                  host: fwdHost.trim(),
                  keep_spam_filter: fwdKeepSpam,
                  description: fwdDesc.trim(),
                  active: true,
                });
                store.setFwdhosts((prev) => [...prev.filter((x) => x.id !== created.id), created]);
                setFwdHost(""); setFwdDesc("");
                store.notify(`Added forwarding host ${created.host}`, "success");
              });
            }}
          >
            <input required value={fwdHost} onChange={(e) => setFwdHost(e.target.value)} placeholder="Forwarding host" className={inputCls} />
            <input value={fwdDesc} onChange={(e) => setFwdDesc(e.target.value)} placeholder="Description (optional)" className={inputCls} />
            <label className="flex min-h-10 items-center gap-1.5 text-[var(--text-secondary)]">
              <input type="checkbox" checked={fwdKeepSpam} onChange={(e) => setFwdKeepSpam(e.target.checked)} className="h-4 w-4 shrink-0 accent-[var(--accent)]" />
              Keep spam filter
            </label>
            <button type="submit" disabled={busy} className="inline-flex min-h-10 w-full items-center justify-center gap-1 rounded-lg bg-[var(--accent)] px-3.5 py-2 font-medium text-white transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50 sm:w-auto"><Plus className="h-3.5 w-3.5" /> Add Host</button>
          </form>
          <div className={tableWrapCls}>
            <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-left text-xs">
              <thead><tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[11px] font-semibold text-[var(--text-muted)]">
                <th className={thFirstCls}>Host</th><th className={thCls}>Description</th><th className={thCls}>Spam Filter</th><th className={thCls}>Status</th><th className="px-4 py-2.5 sm:px-5 text-right">Actions</th>
              </tr></thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {store.fwdhosts.length === 0 ? <EmptyRow colSpan={5} text="No forwarding hosts yet." /> : store.fwdhosts.map((fh) => (
                  <tr key={fh.id}>
                    <td className="px-4 py-3 sm:px-5 font-mono font-semibold">{fh.host}</td>
                    <td className="px-3 py-3 text-[var(--text-secondary)]">{fh.description || "—"}</td>
                    <td className="px-3 py-3 text-[var(--text-secondary)]">{fh.keep_spam_filter ? "Kept" : "Bypassed"}</td>
                    <td className="px-3 py-3"><ActiveBadge active={fh.active} /></td>
                    <td className="px-4 py-3 sm:px-5 text-right">
                      <button type="button" title="Delete forwarding host" className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg p-2 transition-colors text-[var(--text-muted)] hover:bg-rose-500/10 hover:text-rose-600" onClick={() => { if (confirmDelete(`forwarding host ${fh.host}`)) void run("Failed to delete forwarding host", async () => { await mailoxApi.deleteFwdhost(fh.id); store.setFwdhosts((prev) => prev.filter((x) => x.id !== fh.id)); store.notify(`Deleted forwarding host ${fh.host}`, "info"); }); }}>
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </div>
        </div>
      )}

      {tab === "bcc" && (
        <div className="space-y-4">
          <form
            className={formCls}
            onSubmit={(e) => {
              e.preventDefault();
              if (!bccLocal.trim() || !bccDest.trim() || !bccDomain.trim()) return;
              void run("Failed to add BCC map", async () => {
                const created = await mailoxApi.createBccMap({
                  local_dest: bccLocal.trim(),
                  bcc_dest: bccDest.trim(),
                  domain: bccDomain.trim(),
                  bcc_type: bccType,
                  active: true,
                });
                store.setBccMaps((prev) => [...prev.filter((x) => x.id !== created.id), created]);
                setBccLocal(""); setBccDest("");
                store.notify(`Added BCC map for ${created.local_dest}`, "success");
              });
            }}
          >
            <input required value={bccLocal} onChange={(e) => setBccLocal(e.target.value)} placeholder="Local address" className={inputCls} />
            <input required value={bccDest} onChange={(e) => setBccDest(e.target.value)} placeholder="BCC copy to" className={inputCls} />
            <input required value={bccDomain} onChange={(e) => setBccDomain(e.target.value)} placeholder="Domain" className={inputCls} />
            <select aria-label="BCC type" value={bccType} onChange={(e) => setBccType(e.target.value as BccType)} className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] min-h-10 px-3 py-2 font-mono outline-none transition focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/25">
              <option value="sender">sender</option>
              <option value="recipient">recipient</option>
            </select>
            <button type="submit" disabled={busy} className="inline-flex min-h-10 w-full items-center justify-center gap-1 rounded-lg bg-[var(--accent)] px-3.5 py-2 font-medium text-white transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50 sm:w-auto"><Plus className="h-3.5 w-3.5" /> Add BCC</button>
          </form>
          <div className={tableWrapCls}>
            <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-left text-xs">
              <thead><tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[11px] font-semibold text-[var(--text-muted)]">
                <th className={thFirstCls}>Local</th><th className={thCls}>BCC to</th><th className={thCls}>Type</th><th className={thCls}>Domain</th><th className={thCls}>Status</th><th className="px-4 py-2.5 sm:px-5 text-right">Actions</th>
              </tr></thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {store.bccMaps.length === 0 ? <EmptyRow colSpan={6} text="No BCC maps yet." /> : store.bccMaps.map((b) => (
                  <tr key={b.id}>
                    <td className="px-4 py-3 sm:px-5 font-mono font-semibold">{b.local_dest}</td>
                    <td className="px-3 py-3 font-mono text-[var(--text-secondary)]">{b.bcc_dest}</td>
                    <td className="px-3 py-3 capitalize">{b.bcc_type}</td>
                    <td className="px-3 py-3 font-mono text-[var(--text-muted)]">{b.domain}</td>
                    <td className="px-3 py-3"><ActiveBadge active={b.active} /></td>
                    <td className="px-4 py-3 sm:px-5 text-right">
                      <button type="button" title="Delete BCC map" className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg p-2 transition-colors text-[var(--text-muted)] hover:bg-rose-500/10 hover:text-rose-600" onClick={() => { if (confirmDelete(`BCC map for ${b.local_dest}`)) void run("Failed to delete BCC map", async () => { await mailoxApi.deleteBccMap(b.id); store.setBccMaps((prev) => prev.filter((x) => x.id !== b.id)); store.notify(`Deleted BCC map for ${b.local_dest}`, "info"); }); }}>
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </div>
        </div>
      )}

      {tab === "rewrites" && (
        <div className="space-y-4">
          <form
            className={formCls}
            onSubmit={(e) => {
              e.preventDefault();
              if (!rcptSource.trim() || !rcptTarget.trim()) return;
              void run("Failed to add recipient map", async () => {
                const created = await mailoxApi.createRecipientMap({
                  source_pattern: rcptSource.trim(),
                  target_address: rcptTarget.trim(),
                  active: true,
                });
                store.setRecipientMaps((prev) => [...prev.filter((x) => x.id !== created.id), created]);
                setRcptSource(""); setRcptTarget("");
                store.notify(`Added recipient map ${created.source_pattern}`, "success");
              });
            }}
          >
            <input required value={rcptSource} onChange={(e) => setRcptSource(e.target.value)} placeholder="Source pattern" className={inputCls} />
            <input required value={rcptTarget} onChange={(e) => setRcptTarget(e.target.value)} placeholder="Target address" className={inputCls} />
            <button type="submit" disabled={busy} className="inline-flex min-h-10 w-full items-center justify-center gap-1 rounded-lg bg-[var(--accent)] px-3.5 py-2 font-medium text-white transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50 sm:w-auto"><Plus className="h-3.5 w-3.5" /> Add Rewrite</button>
          </form>
          <div className={tableWrapCls}>
            <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-left text-xs">
              <thead><tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[11px] font-semibold text-[var(--text-muted)]">
                <th className={thFirstCls}>Source</th><th className={thCls}>Target</th><th className={thCls}>Status</th><th className="px-4 py-2.5 sm:px-5 text-right">Actions</th>
              </tr></thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {store.recipientMaps.length === 0 ? <EmptyRow colSpan={4} text="No recipient maps yet." /> : store.recipientMaps.map((r) => (
                  <tr key={r.id}>
                    <td className="px-4 py-3 sm:px-5 font-mono font-semibold">{r.source_pattern}</td>
                    <td className="px-3 py-3 font-mono text-[var(--text-secondary)]">→ {r.target_address}</td>
                    <td className="px-3 py-3"><ActiveBadge active={r.active} /></td>
                    <td className="px-4 py-3 sm:px-5 text-right">
                      <button type="button" title="Delete recipient map" className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg p-2 transition-colors text-[var(--text-muted)] hover:bg-rose-500/10 hover:text-rose-600" onClick={() => { if (confirmDelete(`recipient map ${r.source_pattern}`)) void run("Failed to delete recipient map", async () => { await mailoxApi.deleteRecipientMap(r.id); store.setRecipientMaps((prev) => prev.filter((x) => x.id !== r.id)); store.notify(`Deleted recipient map ${r.source_pattern}`, "info"); }); }}>
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </div>
        </div>
      )}

      {tab === "ratelimits" && (
        <div className="space-y-4">
          <form
            className={formCls}
            onSubmit={(e) => {
              e.preventDefault();
              if (!rlObject.trim()) return;
              void run("Failed to save rate limit", async () => {
                const saved = await mailoxApi.upsertRatelimit({
                  object: rlObject.trim(),
                  max_messages: rlMax,
                  timeframe_secs: rlWindow,
                });
                store.setRatelimits((prev) => [...prev.filter((x) => x.object !== saved.object), saved]);
                store.notify(`Saved rate limit for ${saved.object}`, "success");
              });
            }}
          >
            <input required value={rlObject} onChange={(e) => setRlObject(e.target.value)} placeholder="Mailbox or domain" className={inputCls} />
            <label className="flex items-center gap-1.5 text-[var(--text-secondary)]">
              <input type="number" min={1} value={rlMax} onChange={(e) => setRlMax(Number(e.target.value))} className="min-h-10 w-full rounded-lg sm:w-24 border border-[var(--border-strong)] bg-[var(--bg-canvas)] min-h-10 px-3 py-2 font-mono outline-none transition focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/25" />
              msgs
            </label>
            <label className="flex items-center gap-1.5 text-[var(--text-secondary)]">
              per
              <input type="number" min={1} value={rlWindow} onChange={(e) => setRlWindow(Number(e.target.value))} className="min-h-10 w-full rounded-lg sm:w-24 border border-[var(--border-strong)] bg-[var(--bg-canvas)] min-h-10 px-3 py-2 font-mono outline-none transition focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/25" />
              seconds
            </label>
            <button type="submit" disabled={busy} className="inline-flex min-h-10 w-full items-center justify-center gap-1 rounded-lg bg-[var(--accent)] px-3.5 py-2 font-medium text-white transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50 sm:w-auto"><Plus className="h-3.5 w-3.5" /> Save Limit</button>
          </form>
          <div className={tableWrapCls}>
            <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-left text-xs">
              <thead><tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[11px] font-semibold text-[var(--text-muted)]">
                <th className={thFirstCls}>Object</th><th className={thCls}>Max</th><th className={thCls}>Window</th><th className="px-4 py-2.5 sm:px-5 text-right">Actions</th>
              </tr></thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {store.ratelimits.length === 0 ? <EmptyRow colSpan={4} text="No rate limits yet." /> : store.ratelimits.map((rl) => (
                  <tr key={rl.id}>
                    <td className="px-4 py-3 sm:px-5 font-mono font-semibold">{rl.object}</td>
                    <td className="px-3 py-3 font-mono">{rl.max_messages} msgs</td>
                    <td className="px-3 py-3 font-mono text-[var(--text-muted)]">{rl.timeframe_secs}s</td>
                    <td className="px-4 py-3 sm:px-5 text-right">
                      <button type="button" title="Delete rate limit" className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg p-2 transition-colors text-[var(--text-muted)] hover:bg-rose-500/10 hover:text-rose-600" onClick={() => { if (confirmDelete(`rate limit for ${rl.object}`)) void run("Failed to delete rate limit", async () => { await mailoxApi.deleteRatelimit(rl.object); store.setRatelimits((prev) => prev.filter((x) => x.object !== rl.object)); store.notify(`Deleted rate limit for ${rl.object}`, "info"); }); }}>
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
