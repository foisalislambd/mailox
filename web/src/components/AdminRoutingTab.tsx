import React, { useState } from "react";
import {
  ArrowRightLeft,
  Gauge,
  Globe,
  Lock,
  MailCheck,
  Plus,
  Send,
  Trash2,
  Waypoints,
} from "lucide-react";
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
import {
  ZenBadge,
  ZenDialog,
  ZenPageHeader,
  adminInputClass,
  cn,
  formatRelativeTime,
} from "../zenpanel/components";

interface AdminRoutingTabProps {
  transports: TransportMap[];
  relayhosts: RelayHost[];
  fwdhosts: ForwardingHost[];
  tlsPolicies: TlsPolicy[];
  bccMaps: BccMap[];
  recipientMaps: RecipientMap[];
  ratelimits: RateLimitRule[];
  onHome: () => void;
  onAddTransport: (b: { destination: string; nexthop: string; username?: string; active: boolean }) => Promise<void>;
  onDeleteTransport: (id: string) => Promise<void>;
  onAddRelayhost: (b: { hostname: string; port: number; username?: string; sender_domain?: string; active: boolean }) => Promise<void>;
  onDeleteRelayhost: (id: string) => Promise<void>;
  onAddFwdhost: (b: { host: string; keep_spam_filter: boolean; description: string; active: boolean }) => Promise<void>;
  onDeleteFwdhost: (id: string) => Promise<void>;
  onAddTlsPolicy: (b: { destination: string; policy: TlsPolicyMode; params: string; active: boolean }) => Promise<void>;
  onDeleteTlsPolicy: (id: string) => Promise<void>;
  onAddBccMap: (b: { local_dest: string; bcc_dest: string; domain: string; bcc_type: BccType; active: boolean }) => Promise<void>;
  onDeleteBccMap: (id: string) => Promise<void>;
  onAddRecipientMap: (b: { source_pattern: string; target_address: string; active: boolean }) => Promise<void>;
  onDeleteRecipientMap: (id: string) => Promise<void>;
  onUpsertRatelimit: (b: { object: string; max_messages: number; timeframe_secs: number }) => Promise<void>;
  onDeleteRatelimit: (object: string) => Promise<void>;
}

type SubTab = "transports" | "relayhosts" | "fwdhosts" | "tls" | "bcc" | "rewrite" | "ratelimits";

export const AdminRoutingTab: React.FC<AdminRoutingTabProps> = ({
  transports,
  relayhosts,
  fwdhosts,
  tlsPolicies,
  bccMaps,
  recipientMaps,
  ratelimits,
  onHome,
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
}) => {
  const [sub, setSub] = useState<SubTab>("transports");
  const [modalOpen, setModalOpen] = useState(false);

  // Form states
  const [tDest, setTDest] = useState("");
  const [tNext, setTNext] = useState("");
  const [rHost, setRHost] = useState("");
  const [rPort, setRPort] = useState("587");
  const [rDomain, setRDomain] = useState("");
  const [fHost, setFHost] = useState("");
  const [fDesc, setFDesc] = useState("");
  const [fSpam, setFSpam] = useState(true);
  const [tlsDest, setTlsDest] = useState("");
  const [tlsMode, setTlsMode] = useState<TlsPolicyMode>("dane");
  const [tlsParams, setTlsParams] = useState("");
  const [bccLocal, setBccLocal] = useState("");
  const [bccDest, setBccDest] = useState("");
  const [bccDomain, setBccDomain] = useState("foisal.org");
  const [bccType, setBccType] = useState<BccType>("sender");
  const [rwSrc, setRwSrc] = useState("");
  const [rwDst, setRwDst] = useState("");
  const [rlObj, setRlObj] = useState("");
  const [rlMax, setRlMax] = useState("100");
  const [rlSecs, setRlSecs] = useState("3600");

  const tabs: { id: SubTab; label: string; count: number; icon: React.ComponentType<{ className?: string }> }[] = [
    { id: "transports", label: "Transport Maps", count: transports.length, icon: Waypoints },
    { id: "relayhosts", label: "Relayhosts", count: relayhosts.length, icon: Send },
    { id: "fwdhosts", label: "Forwarding Hosts", count: fwdhosts.length, icon: Globe },
    { id: "tls", label: "TLS Policies", count: tlsPolicies.length, icon: Lock },
    { id: "bcc", label: "BCC Maps", count: bccMaps.length, icon: MailCheck },
    { id: "rewrite", label: "Rewriting", count: recipientMaps.length, icon: ArrowRightLeft },
    { id: "ratelimits", label: "Ratelimits", count: ratelimits.length, icon: Gauge },
  ];

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (sub === "transports" && tDest && tNext) {
      await onAddTransport({ destination: tDest, nexthop: tNext, active: true });
      setTDest("");
      setTNext("");
    } else if (sub === "relayhosts" && rHost) {
      await onAddRelayhost({ hostname: rHost, port: Number(rPort) || 587, sender_domain: rDomain || undefined, active: true });
      setRHost("");
      setRDomain("");
    } else if (sub === "fwdhosts" && fHost) {
      await onAddFwdhost({ host: fHost, keep_spam_filter: fSpam, description: fDesc, active: true });
      setFHost("");
      setFDesc("");
    } else if (sub === "tls" && tlsDest) {
      await onAddTlsPolicy({ destination: tlsDest, policy: tlsMode, params: tlsParams, active: true });
      setTlsDest("");
      setTlsParams("");
    } else if (sub === "bcc" && bccLocal && bccDest) {
      await onAddBccMap({ local_dest: bccLocal, bcc_dest: bccDest, domain: bccDomain, bcc_type: bccType, active: true });
      setBccLocal("");
      setBccDest("");
    } else if (sub === "rewrite" && rwSrc && rwDst) {
      await onAddRecipientMap({ source_pattern: rwSrc, target_address: rwDst, active: true });
      setRwSrc("");
      setRwDst("");
    } else if (sub === "ratelimits" && rlObj) {
      await onUpsertRatelimit({ object: rlObj, max_messages: Number(rlMax) || 100, timeframe_secs: Number(rlSecs) || 3600 });
      setRlObj("");
    }
    setModalOpen(false);
  };

  const activeMeta = tabs.find((t) => t.id === sub)!;

  return (
    <div className="space-y-6">
      <ZenPageHeader
        section="Policy"
        title="Routing & Policies"
        subtitle="SMTP transport maps, sender-dependent relayhosts, DANE/MTA-STS TLS policies, BCC archiving, and rate limits."
        onHome={onHome}
        actions={
          <button
            type="button"
            onClick={() => setModalOpen(true)}
            className="admin-btn admin-btn-primary"
          >
            <Plus className="h-4 w-4" />
            Add {activeMeta.label.replace(/s$/, "")}
          </button>
        }
      />

      {/* Segmented ZenPanel filter pills */}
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
            </button>
          );
        })}
      </div>

      {/* Table card */}
      <div className="admin-card overflow-hidden">
        <div className="overflow-x-auto">
          {sub === "transports" && (
            <table className="w-full text-left text-sm">
              <thead className="border-b border-gray-200 bg-gray-50 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:border-gray-800 dark:bg-white/3 dark:text-gray-400">
                <tr>
                  <th className="px-4 py-3">Destination</th>
                  <th className="px-4 py-3">Nexthop</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200 dark:divide-gray-800">
                {transports.map((t) => (
                  <tr key={t.id} className="hover:bg-gray-50/70 dark:hover:bg-white/2">
                    <td className="px-4 py-3 font-mono text-xs font-medium text-gray-900 dark:text-white">{t.destination}</td>
                    <td className="px-4 py-3 font-mono text-xs text-gray-600 dark:text-gray-300">{t.nexthop}</td>
                    <td className="px-4 py-3"><ZenBadge tone={t.active ? "success" : "neutral"}>{t.active ? "Active" : "Disabled"}</ZenBadge></td>
                    <td className="px-4 py-3 text-right">
                      <button type="button" onClick={() => onDeleteTransport(t.id)} className="admin-btn admin-btn-danger-ghost h-8 px-2" aria-label="Delete">
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {sub === "relayhosts" && (
            <table className="w-full text-left text-sm">
              <thead className="border-b border-gray-200 bg-gray-50 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:border-gray-800 dark:bg-white/3 dark:text-gray-400">
                <tr>
                  <th className="px-4 py-3">Relay Host</th>
                  <th className="px-4 py-3">Port</th>
                  <th className="px-4 py-3">Sender Domain</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200 dark:divide-gray-800">
                {relayhosts.map((r) => (
                  <tr key={r.id} className="hover:bg-gray-50/70 dark:hover:bg-white/2">
                    <td className="px-4 py-3 font-mono text-xs font-medium text-gray-900 dark:text-white">{r.hostname}</td>
                    <td className="px-4 py-3 font-mono text-xs text-gray-600 dark:text-gray-300">{r.port}</td>
                    <td className="px-4 py-3 text-xs text-gray-600 dark:text-gray-300">{r.sender_domain ?? "All domains"}</td>
                    <td className="px-4 py-3"><ZenBadge tone={r.active ? "success" : "neutral"}>{r.active ? "Active" : "Disabled"}</ZenBadge></td>
                    <td className="px-4 py-3 text-right">
                      <button type="button" onClick={() => onDeleteRelayhost(r.id)} className="admin-btn admin-btn-danger-ghost h-8 px-2" aria-label="Delete">
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {sub === "fwdhosts" && (
            <table className="w-full text-left text-sm">
              <thead className="border-b border-gray-200 bg-gray-50 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:border-gray-800 dark:bg-white/3 dark:text-gray-400">
                <tr>
                  <th className="px-4 py-3">Host / CIDR</th>
                  <th className="px-4 py-3">Description</th>
                  <th className="px-4 py-3">Spam Filter</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200 dark:divide-gray-800">
                {fwdhosts.map((f) => (
                  <tr key={f.id} className="hover:bg-gray-50/70 dark:hover:bg-white/2">
                    <td className="px-4 py-3 font-mono text-xs font-medium text-gray-900 dark:text-white">{f.host}</td>
                    <td className="px-4 py-3 text-xs text-gray-600 dark:text-gray-300">{f.description}</td>
                    <td className="px-4 py-3"><ZenBadge tone={f.keep_spam_filter ? "brand" : "warning"}>{f.keep_spam_filter ? "Keep Filter" : "Bypass"}</ZenBadge></td>
                    <td className="px-4 py-3 text-right">
                      <button type="button" onClick={() => onDeleteFwdhost(f.id)} className="admin-btn admin-btn-danger-ghost h-8 px-2" aria-label="Delete">
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {sub === "tls" && (
            <table className="w-full text-left text-sm">
              <thead className="border-b border-gray-200 bg-gray-50 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:border-gray-800 dark:bg-white/3 dark:text-gray-400">
                <tr>
                  <th className="px-4 py-3">Destination</th>
                  <th className="px-4 py-3">Policy</th>
                  <th className="px-4 py-3">Parameters</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200 dark:divide-gray-800">
                {tlsPolicies.map((p) => (
                  <tr key={p.id} className="hover:bg-gray-50/70 dark:hover:bg-white/2">
                    <td className="px-4 py-3 font-mono text-xs font-medium text-gray-900 dark:text-white">{p.destination}</td>
                    <td className="px-4 py-3"><ZenBadge tone="brand">{p.policy.toUpperCase()}</ZenBadge></td>
                    <td className="px-4 py-3 font-mono text-xs text-gray-500 dark:text-gray-400">{p.params || "—"}</td>
                    <td className="px-4 py-3 text-right">
                      <button type="button" onClick={() => onDeleteTlsPolicy(p.id)} className="admin-btn admin-btn-danger-ghost h-8 px-2" aria-label="Delete">
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {sub === "bcc" && (
            <table className="w-full text-left text-sm">
              <thead className="border-b border-gray-200 bg-gray-50 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:border-gray-800 dark:bg-white/3 dark:text-gray-400">
                <tr>
                  <th className="px-4 py-3">Type</th>
                  <th className="px-4 py-3">Local Match</th>
                  <th className="px-4 py-3">BCC Destination</th>
                  <th className="px-4 py-3">Domain</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200 dark:divide-gray-800">
                {bccMaps.map((b) => (
                  <tr key={b.id} className="hover:bg-gray-50/70 dark:hover:bg-white/2">
                    <td className="px-4 py-3"><ZenBadge tone="neutral">{b.bcc_type}</ZenBadge></td>
                    <td className="px-4 py-3 font-mono text-xs font-medium text-gray-900 dark:text-white">{b.local_dest}</td>
                    <td className="px-4 py-3 font-mono text-xs text-gray-600 dark:text-gray-300">{b.bcc_dest}</td>
                    <td className="px-4 py-3 text-xs text-gray-500 dark:text-gray-400">{b.domain}</td>
                    <td className="px-4 py-3 text-right">
                      <button type="button" onClick={() => onDeleteBccMap(b.id)} className="admin-btn admin-btn-danger-ghost h-8 px-2" aria-label="Delete">
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {sub === "rewrite" && (
            <table className="w-full text-left text-sm">
              <thead className="border-b border-gray-200 bg-gray-50 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:border-gray-800 dark:bg-white/3 dark:text-gray-400">
                <tr>
                  <th className="px-4 py-3">Source Pattern</th>
                  <th className="px-4 py-3">Target Address</th>
                  <th className="px-4 py-3">Created</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200 dark:divide-gray-800">
                {recipientMaps.map((m) => (
                  <tr key={m.id} className="hover:bg-gray-50/70 dark:hover:bg-white/2">
                    <td className="px-4 py-3 font-mono text-xs font-medium text-gray-900 dark:text-white">{m.source_pattern}</td>
                    <td className="px-4 py-3 font-mono text-xs text-gray-600 dark:text-gray-300">{m.target_address}</td>
                    <td className="px-4 py-3 text-xs text-gray-500 dark:text-gray-400">{formatRelativeTime(m.created_at)}</td>
                    <td className="px-4 py-3 text-right">
                      <button type="button" onClick={() => onDeleteRecipientMap(m.id)} className="admin-btn admin-btn-danger-ghost h-8 px-2" aria-label="Delete">
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {sub === "ratelimits" && (
            <table className="w-full text-left text-sm">
              <thead className="border-b border-gray-200 bg-gray-50 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:border-gray-800 dark:bg-white/3 dark:text-gray-400">
                <tr>
                  <th className="px-4 py-3">Mailbox / Domain</th>
                  <th className="px-4 py-3">Quota</th>
                  <th className="px-4 py-3">Timeframe</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200 dark:divide-gray-800">
                {ratelimits.map((r) => (
                  <tr key={r.id} className="hover:bg-gray-50/70 dark:hover:bg-white/2">
                    <td className="px-4 py-3 font-mono text-xs font-medium text-gray-900 dark:text-white">{r.object}</td>
                    <td className="px-4 py-3 text-xs font-semibold text-gray-800 dark:text-gray-200">{r.max_messages} msgs</td>
                    <td className="px-4 py-3 text-xs text-gray-500 dark:text-gray-400">per {r.timeframe_secs}s</td>
                    <td className="px-4 py-3 text-right">
                      <button type="button" onClick={() => onDeleteRatelimit(r.object)} className="admin-btn admin-btn-danger-ghost h-8 px-2" aria-label="Delete">
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      <ZenDialog
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={`Add ${activeMeta.label.replace(/s$/, "")}`}
        description="Applied immediately to MxWire SMTP routing and policy maps."
        footer={
          <>
            <button type="button" onClick={() => setModalOpen(false)} className="admin-btn admin-btn-secondary">Cancel</button>
            <button type="submit" form="routing-form" className="admin-btn admin-btn-primary">Save Rule</button>
          </>
        }
      >
        <form id="routing-form" onSubmit={handleSubmit} className="space-y-4">
          {sub === "transports" && (
            <>
              <div>
                <label className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">Destination Domain / Pattern</label>
                <input required value={tDest} onChange={(e) => setTDest(e.target.value)} placeholder="partner.example.com" className={adminInputClass} />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">Nexthop</label>
                <input required value={tNext} onChange={(e) => setTNext(e.target.value)} placeholder="smtp:[10.10.0.25]:2525" className={adminInputClass} />
              </div>
            </>
          )}
          {sub === "relayhosts" && (
            <>
              <div className="grid grid-cols-3 gap-3">
                <div className="col-span-2">
                  <label className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">Hostname</label>
                  <input required value={rHost} onChange={(e) => setRHost(e.target.value)} placeholder="smtp.postmarkapp.com" className={adminInputClass} />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">Port</label>
                  <input type="number" value={rPort} onChange={(e) => setRPort(e.target.value)} className={adminInputClass} />
                </div>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">Sender Domain (optional)</label>
                <input value={rDomain} onChange={(e) => setRDomain(e.target.value)} placeholder="acme-relay.io" className={adminInputClass} />
              </div>
            </>
          )}
          {sub === "fwdhosts" && (
            <>
              <div>
                <label className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">Host IP or CIDR</label>
                <input required value={fHost} onChange={(e) => setFHost(e.target.value)} placeholder="198.51.100.0/24" className={adminInputClass} />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">Description</label>
                <input value={fDesc} onChange={(e) => setFDesc(e.target.value)} placeholder="Inbound MX gateway" className={adminInputClass} />
              </div>
              <label className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300">
                <input type="checkbox" checked={fSpam} onChange={(e) => setFSpam(e.target.checked)} className="rounded border-gray-300 text-brand-600" />
                Keep MxShield spam filtering enabled
              </label>
            </>
          )}
          {sub === "tls" && (
            <>
              <div>
                <label className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">Destination Domain</label>
                <input required value={tlsDest} onChange={(e) => setTlsDest(e.target.value)} placeholder="bank.example.com" className={adminInputClass} />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">TLS Policy Mode</label>
                <select value={tlsMode} onChange={(e) => setTlsMode(e.target.value as TlsPolicyMode)} className={adminInputClass}>
                  <option value="dane">dane</option>
                  <option value="dane_only">dane_only</option>
                  <option value="secure">secure</option>
                  <option value="verify">verify</option>
                  <option value="encrypt">encrypt</option>
                  <option value="opportunistic">opportunistic</option>
                  <option value="fingerprint">fingerprint</option>
                  <option value="none">none</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">Extra Parameters</label>
                <input value={tlsParams} onChange={(e) => setTlsParams(e.target.value)} placeholder="protocols=TLSv1.3" className={adminInputClass} />
              </div>
            </>
          )}
          {sub === "bcc" && (
            <>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">Type</label>
                  <select value={bccType} onChange={(e) => setBccType(e.target.value as BccType)} className={adminInputClass}>
                    <option value="sender">sender</option>
                    <option value="recipient">recipient</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">Domain</label>
                  <input required value={bccDomain} onChange={(e) => setBccDomain(e.target.value)} className={adminInputClass} />
                </div>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">Local Address / Domain</label>
                <input required value={bccLocal} onChange={(e) => setBccLocal(e.target.value)} placeholder="legal@foisal.org" className={adminInputClass} />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">BCC Archive Destination</label>
                <input required value={bccDest} onChange={(e) => setBccDest(e.target.value)} placeholder="archive@foisal.org" className={adminInputClass} />
              </div>
            </>
          )}
          {sub === "rewrite" && (
            <>
              <div>
                <label className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">Source Pattern</label>
                <input required value={rwSrc} onChange={(e) => setRwSrc(e.target.value)} placeholder="billing+*@foisal.org" className={adminInputClass} />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">Target Address</label>
                <input required value={rwDst} onChange={(e) => setRwDst(e.target.value)} placeholder="finance@foisal.org" className={adminInputClass} />
              </div>
            </>
          )}
          {sub === "ratelimits" && (
            <>
              <div>
                <label className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">Object (mailbox or domain)</label>
                <input required value={rlObj} onChange={(e) => setRlObj(e.target.value)} placeholder="noreply@mailox.dev" className={adminInputClass} />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">Max Messages</label>
                  <input type="number" required value={rlMax} onChange={(e) => setRlMax(e.target.value)} className={adminInputClass} />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">Timeframe (secs)</label>
                  <input type="number" required value={rlSecs} onChange={(e) => setRlSecs(e.target.value)} className={adminInputClass} />
                </div>
              </div>
            </>
          )}
        </form>
      </ZenDialog>
    </div>
  );
};
