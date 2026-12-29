import { useState } from "react";
import { Plus, Search, Trash2, X,
  Info,
} from "lucide-react";
import { mailoxApi } from "../../lib/api";
import type { MailoxStore } from "../../lib/useMailoxData";
import type { BccType } from "../../types/api";
import { SectionSkeleton, useConfirm } from "../shared";

type RoutingTab = "transports" | "relays" | "fwdhosts" | "bcc" | "rewrites" | "ratelimits";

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

const inputCls = "mx-input min-h-10 min-w-0 flex-1 font-mono text-xs sm:w-auto sm:min-w-[180px]";
const formCls =
  "mx-card flex flex-col gap-2 p-3.5 text-xs sm:flex-row sm:flex-wrap sm:items-center";
const tableWrapCls = "mx-card overflow-hidden";

function ActiveBadge({ active }: { active: boolean }) {
  return (
    <span className={`mx-badge ${active ? "bg-success-500/10 text-emerald-700 dark:text-emerald-300" : "bg-[var(--bg-subtle)] text-[var(--text-muted)]"}`}>
      {active ? "Active" : "Inactive"}
    </span>
  );
}

function EmptyRow({ colSpan, text, loading = false }: { colSpan: number; text: string; loading?: boolean }) {
  if (loading) {
    return (
      <tr>
        <td colSpan={colSpan} className="px-4 py-4">
          <SectionSkeleton rows={3} label="Loading routing entries" />
        </td>
      </tr>
    );
  }
  return (
    <tr>
      <td colSpan={colSpan} className="py-6 text-center text-xs text-[var(--text-muted)]">{text}</td>
    </tr>
  );
}

export function RoutingView({ store }: { store: MailoxStore }) {
  const confirm = useConfirm();
  const [tab, setTab] = useState<RoutingTab>("transports");
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState("");
  const matches = (row: unknown) =>
    !search.trim() || JSON.stringify(row).toLowerCase().includes(search.trim().toLowerCase());
  const counts: Record<RoutingTab, number> = {
    transports: store.transports.length,
    relays: store.relayhosts.length,
    fwdhosts: store.fwdhosts.length,
    bcc: store.bccMaps.length,
    rewrites: store.recipientMaps.length,
    ratelimits: store.ratelimits.length,
  };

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

  const confirmDelete = (what: string) =>
    confirm({ title: `Delete ${what}?`, confirmLabel: "Delete", danger: true });

  return (
    <div className="w-full min-w-0 space-y-3 sm:space-y-4">
      <div className="flex items-center gap-1">
      <div className="flex max-w-full flex-nowrap items-center gap-1 overflow-x-auto rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-1 text-xs font-medium sm:flex-wrap">
        {(
          [
            { id: "transports", label: "Transports" },
            { id: "relays", label: "Relays" },
            { id: "fwdhosts", label: "Forwarding" },
            { id: "bcc", label: "BCC" },
            { id: "rewrites", label: "Rewrites" },
            { id: "ratelimits", label: "Rate limits" },
          ] as { id: RoutingTab; label: string }[]
        ).map((t) => (
          <button key={t.id} type="button" aria-pressed={tab === t.id} onClick={() => setTab(t.id)} className={`min-h-10 shrink-0 rounded-md px-3 py-1.5 whitespace-nowrap transition-colors ${tab === t.id ? "bg-[var(--accent-soft)] font-semibold text-[var(--accent-text)]" : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"}`}>
            {t.label}
            <span className="ml-1.5 tabular-nums text-[var(--text-muted)]">{counts[t.id]}</span>
          </button>
        ))}
      </div>
      <InfoTip end label="About routing entries" text="Entries can’t be edited yet — delete and recreate to change one. Rate limits are saved by object, so saving the same object updates it." />
      </div>

      <div className="relative max-w-sm">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search…" aria-label="Search routing entries" className="min-h-10 w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] py-2 pr-10 pl-8 text-xs text-[var(--text-primary)] outline-none transition focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/25" />
        {search && (
          <button type="button" onClick={() => setSearch("")} aria-label="Clear search" className="absolute top-1/2 right-0 inline-flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)]"><X className="h-3.5 w-3.5" /></button>
        )}
      </div>

      {tab === "transports" && (
        <div className="space-y-3">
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
            <input required value={dest} onChange={(e) => setDest(e.target.value)} placeholder="Destination domain" aria-label="Destination domain" className={inputCls} />
            <input required value={nexthop} onChange={(e) => setNexthop(e.target.value)} placeholder="Nexthop, e.g. smtp:[mx.example.com]:587" aria-label="Nexthop, e.g. smtp:[mx.example.com]:587" className={inputCls} />
            <input value={transportUser} onChange={(e) => setTransportUser(e.target.value)} placeholder="Auth user (optional)" aria-label="Auth user (optional)" className={inputCls} />
            <button type="submit" disabled={busy} className="mx-btn mx-btn-primary w-full sm:w-auto"><Plus className="h-3.5 w-3.5" /> Add route</button>
          </form>
          <div className={tableWrapCls}>
            <div className="overflow-x-auto">
            <table className="mx-table w-full text-xs">
              <thead><tr className="bg-[var(--bg-canvas)]">
                <th scope="col">Destination</th><th scope="col">Nexthop</th><th scope="col" className="hidden lg:table-cell">Auth user</th><th>Status</th><th className="text-right">Actions</th>
              </tr></thead>
              <tbody>
                {store.transports.filter(matches).length === 0 ? <EmptyRow colSpan={5} text={search ? "No transport maps match your search." : "No transport maps yet."} /> : store.transports.filter(matches).map((tr) => (
                  <tr key={tr.id}>
                    <td className="font-mono font-semibold break-all text-[var(--text-primary)]">{tr.destination}</td>
                    <td className="font-mono break-all text-[var(--text-secondary)]">{tr.nexthop}</td>
                    <td className="hidden font-mono text-[var(--text-muted)] lg:table-cell">{tr.username ?? "—"}</td>
                    <td><ActiveBadge active={tr.active} /></td>
                    <td className="text-right">
                      <button type="button" title="Delete transport map" aria-label={`Delete transport map for ${tr.destination}`} className="mx-icon-btn text-[var(--text-muted)] hover:bg-error-500/10 hover:text-error-500" onClick={async () => { if (await confirmDelete(`transport map for ${tr.destination}`)) void run("Failed to delete transport map", async () => { await mailoxApi.deleteTransport(tr.id); store.setTransports((prev) => prev.filter((x) => x.id !== tr.id)); store.notify(`Deleted transport map for ${tr.destination}`, "info"); }); }}>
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
        <div className="space-y-3">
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
            <input required value={relayHost} onChange={(e) => setRelayHost(e.target.value)} placeholder="Relay hostname" aria-label="Relay hostname" className={inputCls} />
            <input type="number" min={1} max={65535} value={relayPort} onChange={(e) => setRelayPort(Math.max(0, Number(e.target.value) || 0))} placeholder="Port" aria-label="Port" className="mx-input min-h-10 font-mono text-xs sm:w-24" />
            <input value={relayUser} onChange={(e) => setRelayUser(e.target.value)} placeholder="Username (optional)" aria-label="Username (optional)" className={inputCls} />
            <input value={relayDomain} onChange={(e) => setRelayDomain(e.target.value)} placeholder="Sender domain (optional)" aria-label="Sender domain (optional)" className={inputCls} />
            <button type="submit" disabled={busy} className="mx-btn mx-btn-primary w-full sm:w-auto"><Plus className="h-3.5 w-3.5" /> Add relay</button>
          </form>
          <div className={tableWrapCls}>
            <div className="overflow-x-auto">
            <table className="mx-table w-full text-xs">
              <thead><tr className="bg-[var(--bg-canvas)]">
                <th scope="col">Relay host</th><th scope="col">Sender domain</th><th scope="col" className="hidden lg:table-cell">Username</th><th>Status</th><th className="text-right">Actions</th>
              </tr></thead>
              <tbody>
                {store.relayhosts.filter(matches).length === 0 ? <EmptyRow colSpan={5} text={search ? "No relay hosts match your search." : "No relay hosts yet."} /> : store.relayhosts.filter(matches).map((rh) => (
                  <tr key={rh.id}>
                    <td className="font-mono font-semibold break-all">{rh.hostname}:{rh.port}</td>
                    <td className="font-mono">{rh.sender_domain ?? "*"}</td>
                    <td className="hidden font-mono text-[var(--text-secondary)] lg:table-cell">{rh.username ?? "—"}</td>
                    <td><ActiveBadge active={rh.active} /></td>
                    <td className="text-right">
                      <button type="button" title="Delete relay host" aria-label={`Delete relay host ${rh.hostname}`} className="mx-icon-btn text-[var(--text-muted)] hover:bg-error-500/10 hover:text-error-500" onClick={async () => { if (await confirmDelete(`relay host ${rh.hostname}`)) void run("Failed to delete relay host", async () => { await mailoxApi.deleteRelayhost(rh.id); store.setRelayhosts((prev) => prev.filter((x) => x.id !== rh.id)); store.notify(`Deleted relay host ${rh.hostname}`, "info"); }); }}>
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
        <div className="space-y-3">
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
            <input required value={fwdHost} onChange={(e) => setFwdHost(e.target.value)} placeholder="Forwarding host" aria-label="Forwarding host" className={inputCls} />
            <input value={fwdDesc} onChange={(e) => setFwdDesc(e.target.value)} placeholder="Description (optional)" aria-label="Description (optional)" className={inputCls} />
            <label className="flex min-h-10 items-center gap-1.5 text-[var(--text-secondary)]">
              <input type="checkbox" checked={fwdKeepSpam} onChange={(e) => setFwdKeepSpam(e.target.checked)} className="h-4 w-4 shrink-0 accent-[var(--accent)]" />
              Keep spam filter
            </label>
            <button type="submit" disabled={busy} className="mx-btn mx-btn-primary w-full sm:w-auto"><Plus className="h-3.5 w-3.5" /> Add host</button>
          </form>
          <div className={tableWrapCls}>
            <div className="overflow-x-auto">
            <table className="mx-table w-full text-xs">
              <thead><tr className="bg-[var(--bg-canvas)]">
                <th scope="col">Host</th><th scope="col" className="hidden md:table-cell">Description</th><th scope="col">Spam filter</th><th>Status</th><th className="text-right">Actions</th>
              </tr></thead>
              <tbody>
                {store.fwdhosts.filter(matches).length === 0 ? <EmptyRow colSpan={5} text={search ? "No forwarding hosts match your search." : "No forwarding hosts yet."} /> : store.fwdhosts.filter(matches).map((fh) => (
                  <tr key={fh.id}>
                    <td className="font-mono font-semibold break-all">{fh.host}</td>
                    <td className="hidden text-[var(--text-secondary)] md:table-cell">{fh.description || "—"}</td>
                    <td className="text-[var(--text-secondary)]">{fh.keep_spam_filter ? "Kept" : "Bypassed"}</td>
                    <td><ActiveBadge active={fh.active} /></td>
                    <td className="text-right">
                      <button type="button" title="Delete forwarding host" aria-label={`Delete forwarding host ${fh.host}`} className="mx-icon-btn text-[var(--text-muted)] hover:bg-error-500/10 hover:text-error-500" onClick={async () => { if (await confirmDelete(`forwarding host ${fh.host}`)) void run("Failed to delete forwarding host", async () => { await mailoxApi.deleteFwdhost(fh.id); store.setFwdhosts((prev) => prev.filter((x) => x.id !== fh.id)); store.notify(`Deleted forwarding host ${fh.host}`, "info"); }); }}>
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
        <div className="space-y-3">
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
            <input required value={bccLocal} onChange={(e) => setBccLocal(e.target.value)} placeholder="Local address" aria-label="Local address" className={inputCls} />
            <input required value={bccDest} onChange={(e) => setBccDest(e.target.value)} placeholder="BCC copy to" aria-label="BCC copy to" className={inputCls} />
            <input required value={bccDomain} onChange={(e) => setBccDomain(e.target.value)} placeholder="Domain" aria-label="Domain" className={inputCls} />
            <select aria-label="BCC type" value={bccType} onChange={(e) => setBccType(e.target.value as BccType)} className="mx-input min-h-10 font-mono text-xs sm:w-auto">
              <option value="sender">Sender</option>
              <option value="recipient">Recipient</option>
            </select>
            <button type="submit" disabled={busy} className="mx-btn mx-btn-primary w-full sm:w-auto"><Plus className="h-3.5 w-3.5" /> Add BCC</button>
          </form>
          <div className={tableWrapCls}>
            <div className="overflow-x-auto">
            <table className="mx-table w-full text-xs">
              <thead><tr className="bg-[var(--bg-canvas)]">
                <th scope="col">Local</th><th scope="col">BCC to</th><th scope="col">Type</th><th scope="col" className="hidden lg:table-cell">Domain</th><th>Status</th><th className="text-right">Actions</th>
              </tr></thead>
              <tbody>
                {store.bccMaps.filter(matches).length === 0 ? <EmptyRow colSpan={6} text={search ? "No BCC maps match your search." : "No BCC maps yet."} /> : store.bccMaps.filter(matches).map((b) => (
                  <tr key={b.id}>
                    <td className="font-mono font-semibold break-all">{b.local_dest}</td>
                    <td className="font-mono break-all text-[var(--text-secondary)]">{b.bcc_dest}</td>
                    <td className="capitalize">{b.bcc_type}</td>
                    <td className="hidden font-mono text-[var(--text-muted)] lg:table-cell">{b.domain}</td>
                    <td><ActiveBadge active={b.active} /></td>
                    <td className="text-right">
                      <button type="button" title="Delete BCC map" aria-label={`Delete BCC map for ${b.local_dest}`} className="mx-icon-btn text-[var(--text-muted)] hover:bg-error-500/10 hover:text-error-500" onClick={async () => { if (await confirmDelete(`BCC map for ${b.local_dest}`)) void run("Failed to delete BCC map", async () => { await mailoxApi.deleteBccMap(b.id); store.setBccMaps((prev) => prev.filter((x) => x.id !== b.id)); store.notify(`Deleted BCC map for ${b.local_dest}`, "info"); }); }}>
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
        <div className="space-y-3">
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
            <input required value={rcptSource} onChange={(e) => setRcptSource(e.target.value)} placeholder="Source pattern" aria-label="Source pattern" className={inputCls} />
            <input required value={rcptTarget} onChange={(e) => setRcptTarget(e.target.value)} placeholder="Target address" aria-label="Target address" className={inputCls} />
            <button type="submit" disabled={busy} className="mx-btn mx-btn-primary w-full sm:w-auto"><Plus className="h-3.5 w-3.5" /> Add rewrite</button>
          </form>
          <div className={tableWrapCls}>
            <div className="overflow-x-auto">
            <table className="mx-table w-full text-xs">
              <thead><tr className="bg-[var(--bg-canvas)]">
                <th>Source</th><th>Target</th><th>Status</th><th className="text-right">Actions</th>
              </tr></thead>
              <tbody>
                {store.recipientMaps.filter(matches).length === 0 ? <EmptyRow colSpan={4} text={search ? "No recipient maps match your search." : "No recipient maps yet."} /> : store.recipientMaps.filter(matches).map((r) => (
                  <tr key={r.id}>
                    <td className="font-mono font-semibold break-all">{r.source_pattern}</td>
                    <td className="font-mono break-all text-[var(--text-secondary)]">→ {r.target_address}</td>
                    <td><ActiveBadge active={r.active} /></td>
                    <td className="text-right">
                      <button type="button" title="Delete recipient map" aria-label={`Delete recipient map ${r.source_pattern}`} className="mx-icon-btn text-[var(--text-muted)] hover:bg-error-500/10 hover:text-error-500" onClick={async () => { if (await confirmDelete(`recipient map ${r.source_pattern}`)) void run("Failed to delete recipient map", async () => { await mailoxApi.deleteRecipientMap(r.id); store.setRecipientMaps((prev) => prev.filter((x) => x.id !== r.id)); store.notify(`Deleted recipient map ${r.source_pattern}`, "info"); }); }}>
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
        <div className="space-y-3">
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
            <input required value={rlObject} onChange={(e) => setRlObject(e.target.value)} placeholder="Mailbox or domain" aria-label="Mailbox or domain" className={inputCls} />
            <label className="flex items-center gap-1.5 text-[var(--text-secondary)]">
              <input type="number" min={1} value={rlMax} onChange={(e) => setRlMax(Math.max(0, Number(e.target.value) || 0))} className="mx-input min-h-10 font-mono text-xs sm:w-24" />
              messages
            </label>
            <label className="flex items-center gap-1.5 text-[var(--text-secondary)]">
              per
              <input type="number" min={1} value={rlWindow} onChange={(e) => setRlWindow(Math.max(0, Number(e.target.value) || 0))} className="mx-input min-h-10 font-mono text-xs sm:w-24" />
              seconds
            </label>
            <button type="submit" disabled={busy} className="mx-btn mx-btn-primary w-full sm:w-auto"><Plus className="h-3.5 w-3.5" /> Save limit</button>
          </form>
          <div className={tableWrapCls}>
            <div className="overflow-x-auto">
            <table className="mx-table w-full text-xs">
              <thead><tr className="bg-[var(--bg-canvas)]">
                <th>Object</th><th>Max messages</th><th>Window</th><th className="text-right">Actions</th>
              </tr></thead>
              <tbody>
                {store.ratelimits.filter(matches).length === 0 ? <EmptyRow colSpan={4} text={search ? "No rate limits match your search." : "No rate limits yet."} /> : store.ratelimits.filter(matches).map((rl) => (
                  <tr key={rl.id}>
                    <td className="font-mono font-semibold break-all">{rl.object}</td>
                    <td className="font-mono">{rl.max_messages}</td>
                    <td className="font-mono text-[var(--text-muted)]">{rl.timeframe_secs}s</td>
                    <td className="text-right">
                      <button type="button" title="Delete rate limit" aria-label={`Delete rate limit for ${rl.object}`} className="mx-icon-btn text-[var(--text-muted)] hover:bg-error-500/10 hover:text-error-500" onClick={async () => { if (await confirmDelete(`rate limit for ${rl.object}`)) void run("Failed to delete rate limit", async () => { await mailoxApi.deleteRatelimit(rl.object); store.setRatelimits((prev) => prev.filter((x) => x.object !== rl.object)); store.notify(`Deleted rate limit for ${rl.object}`, "info"); }); }}>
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
