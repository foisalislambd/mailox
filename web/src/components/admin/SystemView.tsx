import { CheckCircle2, Database, Download, Server } from "lucide-react";
import type { MailoxStore } from "../../lib/useMailoxData";

export function SystemView({ store }: { store: MailoxStore }) {
  return (
    <div className="mx-auto max-w-[1320px] space-y-5">
      {/* 5-Crate Cluster Services */}
      <section className="overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
        <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Server className="h-4 w-4 text-[var(--accent)]" />
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">
              Rust Mail Suite Services & Data Stores
            </h2>
          </div>
          <button
            type="button"
            onClick={() => store.notify("Triggered encrypted PostgreSQL + Maildir backup snapshot", "success")}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-white hover:bg-[var(--accent-hover)]"
          >
            <Download className="h-3.5 w-3.5" />
            Run Backup Now
          </button>
        </div>

        <div className="divide-y divide-[var(--border-hairline)] text-xs">
          {store.services.map((svc) => (
            <div key={svc.name} className="flex items-center justify-between px-5 py-3">
              <div className="flex items-center gap-3">
                <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                <div>
                  <div className="font-mono font-semibold text-[var(--text-primary)]">{svc.name}</div>
                  <div className="text-[11px] text-[var(--text-secondary)]">{svc.detail}</div>
                </div>
              </div>
              <span className="rounded-full bg-emerald-500/12 px-2 py-0.5 text-[11px] font-medium capitalize text-emerald-700 dark:text-emerald-300">
                {svc.status}
              </span>
            </div>
          ))}
        </div>
      </section>

      {/* Mail Client Autoconfig Guide */}
      <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
        <div className="mb-3 flex items-center gap-2">
          <Database className="h-4 w-4 text-[var(--accent)]" />
          <h3 className="text-sm font-semibold text-[var(--text-primary)]">
            Mail & DAV Client Configuration (Apple Mail · Thunderbird · Outlook · DAVx⁵)
          </h3>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 text-xs">
          {[
            { name: "IMAP4rev2 (Inbound)", host: "mail.foisal.org", port: "993 · SSL/TLS", note: "dovecrate · IDLE & CONDSTORE" },
            { name: "SMTP Submission", host: "mail.foisal.org", port: "587 · STARTTLS", note: "mxwire · Port 465 SMTPS also active" },
            { name: "JMAP (Fastmail-compatible)", host: "https://mail.foisal.org", port: "/.well-known/jmap", note: "Instant push sync & search" },
            { name: "CalDAV & CardDAV", host: "https://mail.foisal.org", port: "/dav/ (DAVx⁵ / macOS)", note: "davbay · RFC 6638 scheduling" },
          ].map((c) => (
            <div key={c.name} className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3.5">
              <div className="font-semibold text-[var(--text-primary)]">{c.name}</div>
              <div className="mt-1.5 font-mono text-[11.5px] text-[var(--accent-text)]">{c.host}</div>
              <div className="font-mono text-[11px] text-[var(--text-secondary)]">{c.port}</div>
              <div className="mt-1.5 text-[11px] text-[var(--text-muted)]">{c.note}</div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
