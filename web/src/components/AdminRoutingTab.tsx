import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import type {
  BccMap,
  BccType,
  ForwardingHost,
  RateLimitRule,
  RecipientMap,
  RelayHost,
  TlsPolicy,
  TlsPolicyMode,
  TransportMap,
} from "../types/api";
import { Badge, Button, Card } from "./ui";

type RoutingSubTab =
  | "transports"
  | "relayhosts"
  | "fwdhosts"
  | "tls"
  | "bcc"
  | "rewriting"
  | "ratelimits";

export function AdminRoutingTab({
  transports,
  relayhosts,
  fwdhosts,
  tlsPolicies,
  bccMaps,
  recipientMaps,
  ratelimits,
  onAddTransport,
  onDeleteTransport,
  onAddRelayhost,
  onDeleteRelayhost,
  onAddFwdhost,
  onDeleteFwdhost,
  onAddTlsPolicy,
  onDeleteTlsPolicy,
  onAddBccMap,
  onDeleteBccMap,
  onAddRecipientMap,
  onDeleteRecipientMap,
  onUpsertRatelimit,
  onDeleteRatelimit,
}: {
  transports: TransportMap[];
  relayhosts: RelayHost[];
  fwdhosts: ForwardingHost[];
  tlsPolicies: TlsPolicy[];
  bccMaps: BccMap[];
  recipientMaps: RecipientMap[];
  ratelimits: RateLimitRule[];
  onAddTransport: (d: { destination: string; nexthop: string; username?: string }) => void;
  onDeleteTransport: (id: string) => void;
  onAddRelayhost: (d: { hostname: string; port: number; sender_domain?: string }) => void;
  onDeleteRelayhost: (id: string) => void;
  onAddFwdhost: (d: { host: string; description: string; keep_spam_filter: boolean }) => void;
  onDeleteFwdhost: (id: string) => void;
  onAddTlsPolicy: (d: { destination: string; policy: TlsPolicyMode; params: string }) => void;
  onDeleteTlsPolicy: (id: string) => void;
  onAddBccMap: (d: { local_dest: string; bcc_dest: string; domain: string; bcc_type: BccType }) => void;
  onDeleteBccMap: (id: string) => void;
  onAddRecipientMap: (d: { source_pattern: string; target_address: string }) => void;
  onDeleteRecipientMap: (id: string) => void;
  onUpsertRatelimit: (d: { object: string; max_messages: number; timeframe_secs: number }) => void;
  onDeleteRatelimit: (object: string) => void;
}) {
  const [sub, setSub] = useState<RoutingSubTab>("transports");
  const [dest, setDest] = useState("");
  const [nexthop, setNexthop] = useState("");
  const [relayHost, setRelayHost] = useState("");
  const [relayPort, setRelayPort] = useState("587");
  const [relayDomain, setRelayDomain] = useState("");
  const [fwdHost, setFwdHost] = useState("");
  const [fwdDesc, setFwdDesc] = useState("");
  const [tlsDest, setTlsDest] = useState("");
  const [tlsMode, setTlsMode] = useState<TlsPolicyMode>("dane_only");
  const [bccLocal, setBccLocal] = useState("");
  const [bccDest, setBccDest] = useState("");
  const [bccType, setBccType] = useState<BccType>("recipient");
  const [rwSrc, setRwSrc] = useState("");
  const [rwTarget, setRwTarget] = useState("");
  const [rlObj, setRlObj] = useState("");
  const [rlMax, setRlMax] = useState("250");
  const [rlWin, setRlWin] = useState("3600");

  const tabs: { id: RoutingSubTab; label: string; count: number }[] = [
    { id: "transports", label: "Transport Maps", count: transports.length },
    { id: "relayhosts", label: "Relayhosts", count: relayhosts.length },
    { id: "fwdhosts", label: "Forwarding Hosts", count: fwdhosts.length },
    { id: "tls", label: "TLS Policies", count: tlsPolicies.length },
    { id: "bcc", label: "BCC Maps", count: bccMaps.length },
    { id: "rewriting", label: "Recipient Rewriting", count: recipientMaps.length },
    { id: "ratelimits", label: "Ratelimits", count: ratelimits.length },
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
            <span className="rounded-full bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">{t.count}</span>
          </button>
        ))}
      </div>

      {sub === "transports" && (
        <Card className="p-5 space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <input className={inputCls} placeholder="Destination (e.g. corp.local)" value={dest} onChange={(e) => setDest(e.target.value)} />
            <input className={inputCls + " flex-1 min-w-[220px]"} placeholder="Nexthop (e.g. smtp:[10.0.0.5]:25)" value={nexthop} onChange={(e) => setNexthop(e.target.value)} />
            <Button
              size="sm"
              onClick={() => {
                if (!dest.trim() || !nexthop.trim()) return;
                onAddTransport({ destination: dest.trim(), nexthop: nexthop.trim() });
                setDest("");
                setNexthop("");
              }}
            >
              <Plus className="h-3.5 w-3.5" /> Add Transport
            </Button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-800 text-xs uppercase text-slate-400">
                <tr>
                  <th className="py-2.5 pr-4">Destination</th>
                  <th className="py-2.5 pr-4">Nexthop</th>
                  <th className="py-2.5 pr-4">Status</th>
                  <th className="py-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {transports.map((t) => (
                  <tr key={t.id}>
                    <td className="py-3 pr-4 font-mono text-xs text-white">{t.destination}</td>
                    <td className="py-3 pr-4 font-mono text-xs text-blue-300">{t.nexthop}</td>
                    <td className="py-3 pr-4"><Badge variant={t.active ? "emerald" : "slate"}>{t.active ? "Active" : "Disabled"}</Badge></td>
                    <td className="py-3 text-right">
                      <Button variant="danger" size="sm" onClick={() => onDeleteTransport(t.id)}><Trash2 className="h-3.5 w-3.5" /></Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {sub === "relayhosts" && (
        <Card className="p-5 space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <input className={inputCls + " flex-1"} placeholder="Relay hostname (e.g. smtp.sendgrid.net)" value={relayHost} onChange={(e) => setRelayHost(e.target.value)} />
            <input className={inputCls + " w-24"} placeholder="Port" value={relayPort} onChange={(e) => setRelayPort(e.target.value)} />
            <input className={inputCls} placeholder="Sender domain (optional)" value={relayDomain} onChange={(e) => setRelayDomain(e.target.value)} />
            <Button
              size="sm"
              onClick={() => {
                if (!relayHost.trim()) return;
                onAddRelayhost({ hostname: relayHost.trim(), port: Number(relayPort) || 587, sender_domain: relayDomain.trim() || undefined });
                setRelayHost("");
                setRelayDomain("");
              }}
            >
              <Plus className="h-3.5 w-3.5" /> Add Relayhost
            </Button>
          </div>
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-800 text-xs uppercase text-slate-400">
              <tr><th className="py-2.5">Hostname</th><th className="py-2.5">Port</th><th className="py-2.5">Sender Scope</th><th className="py-2.5 text-right">Action</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {relayhosts.map((r) => (
                <tr key={r.id}>
                  <td className="py-3 font-mono text-xs text-white">{r.hostname}</td>
                  <td className="py-3 text-slate-300">{r.port}</td>
                  <td className="py-3"><Badge variant="blue">{r.sender_domain ?? "All domains"}</Badge></td>
                  <td className="py-3 text-right"><Button variant="danger" size="sm" onClick={() => onDeleteRelayhost(r.id)}><Trash2 className="h-3.5 w-3.5" /></Button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {sub === "fwdhosts" && (
        <Card className="p-5 space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <input className={inputCls} placeholder="IP / CIDR (e.g. 203.0.113.10/32)" value={fwdHost} onChange={(e) => setFwdHost(e.target.value)} />
            <input className={inputCls + " flex-1"} placeholder="Description" value={fwdDesc} onChange={(e) => setFwdDesc(e.target.value)} />
            <Button
              size="sm"
              onClick={() => {
                if (!fwdHost.trim()) return;
                onAddFwdhost({ host: fwdHost.trim(), description: fwdDesc.trim(), keep_spam_filter: false });
                setFwdHost("");
                setFwdDesc("");
              }}
            >
              <Plus className="h-3.5 w-3.5" /> Add Forwarding Host
            </Button>
          </div>
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-800 text-xs uppercase text-slate-400">
              <tr><th className="py-2.5">Host / CIDR</th><th className="py-2.5">Description</th><th className="py-2.5">Spam Filter</th><th className="py-2.5 text-right">Action</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {fwdhosts.map((f) => (
                <tr key={f.id}>
                  <td className="py-3 font-mono text-xs text-white">{f.host}</td>
                  <td className="py-3 text-slate-300">{f.description || "—"}</td>
                  <td className="py-3"><Badge variant={f.keep_spam_filter ? "amber" : "emerald"}>{f.keep_spam_filter ? "Keep filter" : "Trusted bypass"}</Badge></td>
                  <td className="py-3 text-right"><Button variant="danger" size="sm" onClick={() => onDeleteFwdhost(f.id)}><Trash2 className="h-3.5 w-3.5" /></Button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {sub === "tls" && (
        <Card className="p-5 space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <input className={inputCls + " flex-1"} placeholder="Destination domain (e.g. bank.com)" value={tlsDest} onChange={(e) => setTlsDest(e.target.value)} />
            <select className={inputCls} value={tlsMode} onChange={(e) => setTlsMode(e.target.value as TlsPolicyMode)}>
              <option value="dane_only">dane_only</option>
              <option value="dane">dane</option>
              <option value="secure">secure</option>
              <option value="verify">verify</option>
              <option value="encrypt">encrypt</option>
              <option value="opportunistic">opportunistic</option>
            </select>
            <Button
              size="sm"
              onClick={() => {
                if (!tlsDest.trim()) return;
                onAddTlsPolicy({ destination: tlsDest.trim(), policy: tlsMode, params: "" });
                setTlsDest("");
              }}
            >
              <Plus className="h-3.5 w-3.5" /> Add TLS Policy
            </Button>
          </div>
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-800 text-xs uppercase text-slate-400">
              <tr><th className="py-2.5">Destination</th><th className="py-2.5">Policy Mode</th><th className="py-2.5">Params</th><th className="py-2.5 text-right">Action</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {tlsPolicies.map((p) => (
                <tr key={p.id}>
                  <td className="py-3 font-mono text-xs text-white">{p.destination}</td>
                  <td className="py-3"><Badge variant="violet">{p.policy}</Badge></td>
                  <td className="py-3 font-mono text-xs text-slate-400">{p.params || "default"}</td>
                  <td className="py-3 text-right"><Button variant="danger" size="sm" onClick={() => onDeleteTlsPolicy(p.id)}><Trash2 className="h-3.5 w-3.5" /></Button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {sub === "bcc" && (
        <Card className="p-5 space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <input className={inputCls} placeholder="Local address" value={bccLocal} onChange={(e) => setBccLocal(e.target.value)} />
            <input className={inputCls} placeholder="BCC destination" value={bccDest} onChange={(e) => setBccDest(e.target.value)} />
            <select className={inputCls} value={bccType} onChange={(e) => setBccType(e.target.value as BccType)}>
              <option value="recipient">Recipient BCC</option>
              <option value="sender">Sender BCC</option>
            </select>
            <Button
              size="sm"
              onClick={() => {
                if (!bccLocal.trim() || !bccDest.trim()) return;
                const dom = bccLocal.includes("@") ? bccLocal.split("@")[1] : "foisal.org";
                onAddBccMap({ local_dest: bccLocal.trim(), bcc_dest: bccDest.trim(), domain: dom, bcc_type: bccType });
                setBccLocal("");
                setBccDest("");
              }}
            >
              <Plus className="h-3.5 w-3.5" /> Add BCC Map
            </Button>
          </div>
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-800 text-xs uppercase text-slate-400">
              <tr><th className="py-2.5">Local</th><th className="py-2.5">BCC Copy To</th><th className="py-2.5">Type</th><th className="py-2.5 text-right">Action</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {bccMaps.map((b) => (
                <tr key={b.id}>
                  <td className="py-3 font-mono text-xs text-white">{b.local_dest}</td>
                  <td className="py-3 font-mono text-xs text-blue-300">{b.bcc_dest}</td>
                  <td className="py-3"><Badge variant="blue">{b.bcc_type}</Badge></td>
                  <td className="py-3 text-right"><Button variant="danger" size="sm" onClick={() => onDeleteBccMap(b.id)}><Trash2 className="h-3.5 w-3.5" /></Button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {sub === "rewriting" && (
        <Card className="p-5 space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <input className={inputCls + " flex-1"} placeholder="Source pattern (e.g. support+*@foisal.org)" value={rwSrc} onChange={(e) => setRwSrc(e.target.value)} />
            <input className={inputCls + " flex-1"} placeholder="Target address (e.g. ops@mailox.dev)" value={rwTarget} onChange={(e) => setRwTarget(e.target.value)} />
            <Button
              size="sm"
              onClick={() => {
                if (!rwSrc.trim() || !rwTarget.trim()) return;
                onAddRecipientMap({ source_pattern: rwSrc.trim(), target_address: rwTarget.trim() });
                setRwSrc("");
                setRwTarget("");
              }}
            >
              <Plus className="h-3.5 w-3.5" /> Add Rewrite Rule
            </Button>
          </div>
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-800 text-xs uppercase text-slate-400">
              <tr><th className="py-2.5">Source Pattern</th><th className="py-2.5">Target Address</th><th className="py-2.5 text-right">Action</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {recipientMaps.map((m) => (
                <tr key={m.id}>
                  <td className="py-3 font-mono text-xs text-white">{m.source_pattern}</td>
                  <td className="py-3 font-mono text-xs text-emerald-300">{m.target_address}</td>
                  <td className="py-3 text-right"><Button variant="danger" size="sm" onClick={() => onDeleteRecipientMap(m.id)}><Trash2 className="h-3.5 w-3.5" /></Button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {sub === "ratelimits" && (
        <Card className="p-5 space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <input className={inputCls + " flex-1"} placeholder="Domain or mailbox (e.g. foisal.org)" value={rlObj} onChange={(e) => setRlObj(e.target.value)} />
            <input className={inputCls + " w-28"} type="number" placeholder="Max msgs" value={rlMax} onChange={(e) => setRlMax(e.target.value)} />
            <input className={inputCls + " w-28"} type="number" placeholder="Window (s)" value={rlWin} onChange={(e) => setRlWin(e.target.value)} />
            <Button
              size="sm"
              onClick={() => {
                if (!rlObj.trim()) return;
                onUpsertRatelimit({ object: rlObj.trim(), max_messages: Number(rlMax) || 100, timeframe_secs: Number(rlWin) || 3600 });
                setRlObj("");
              }}
            >
              <Plus className="h-3.5 w-3.5" /> Save Ratelimit
            </Button>
          </div>
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-800 text-xs uppercase text-slate-400">
              <tr><th className="py-2.5">Object</th><th className="py-2.5">Limit</th><th className="py-2.5">Window</th><th className="py-2.5 text-right">Action</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {ratelimits.map((r) => (
                <tr key={r.id}>
                  <td className="py-3 font-mono text-xs text-white">{r.object}</td>
                  <td className="py-3 text-slate-200 font-medium">{r.max_messages} msgs</td>
                  <td className="py-3 text-slate-400">{r.timeframe_secs}s</td>
                  <td className="py-3 text-right"><Button variant="danger" size="sm" onClick={() => onDeleteRatelimit(r.object)}><Trash2 className="h-3.5 w-3.5" /></Button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}
