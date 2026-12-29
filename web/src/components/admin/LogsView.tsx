import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  Copy,
  Download,
  Info,
  Pause,
  Play,
  RefreshCw,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { getStoredApiKey, mailoxApi } from "../../lib/api";
import type { MailoxStore } from "../../lib/useMailoxData";
import type { LogSourceInfo, UnifiedLogEntry } from "../../types/api";
import { SectionSkeleton } from "../shared";

type Level = "ERROR" | "WARN" | "INFO" | "DEBUG" | "—";
type StreamStatus = "connecting" | "live" | "error" | "idle";

interface LiveEntry {
  id: number;
  source: string;
  raw: string;
  level: Level;
}

/** Keep the tab light on busy servers; oldest lines drop off. */
const MAX_LINES = 2000;
const TAIL_LINES = 200;

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** Best-effort level from the line text (engines log in plain text). */
function detectLevel(raw: string): Level {
  // Earliest level word wins: a WARN line mentioning `error=` in its
  // message is still a warning, not an error.
  const match = raw.match(/\b(FATAL|CRITICAL|PANIC|ERROR|ERR|WARN|WARNING|INFO|DEBUG|TRACE)\b/i);
  if (!match) return "—";
  const word = match[1].toUpperCase();
  if (word === "WARN" || word === "WARNING") return "WARN";
  if (word === "INFO") return "INFO";
  if (word === "DEBUG" || word === "TRACE") return "DEBUG";
  return "ERROR";
}

/** Display text without the duplicated level/timestamp prefix the raw
 *  line carries (the level chip already shows it); copy keeps raw. */
function displayLine(raw: string): string {
  return raw.replace(
    /^(?:FATAL|CRITICAL|PANIC|ERROR|ERR|WARN|WARNING|INFO|DEBUG|TRACE)\s+\d{4}-\d{2}-\d{2}[T ]\S+\s+(?:FATAL|CRITICAL|PANIC|ERROR|ERR|WARN|WARNING|INFO|DEBUG|TRACE)\s+/i,
    "",
  );
}

function levelClass(level: Level): string {
  switch (level) {
    case "ERROR":
      return "text-rose-700 dark:text-rose-400";
    case "WARN":
      return "text-amber-700 dark:text-amber-400";
    case "INFO":
      return "text-emerald-700 dark:text-emerald-400";
    default:
      return "text-[var(--text-muted)]";
  }
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function InfoTip({ text, label = "More info" }: { text: string; label?: string }) {
  return (
    <span className="mx-tip shrink-0 align-middle">
      <button
        type="button"
        aria-label={label}
        className="-my-2 -mx-1 inline-flex h-10 w-10 items-center justify-center rounded-full text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--accent-text)]"
      >
        <Info className="h-3.5 w-3.5" />
      </button>
      <span role="tooltip" className="mx-tip-bubble mx-tip-bubble-end">
        {text}
      </span>
    </span>
  );
}

export function LogsView({ store }: { store: MailoxStore }) {
  const [tab, setTab] = useState<"live" | "audit">("live");

  // --- live tail state ---
  const [sources, setSources] = useState<LogSourceInfo[]>([]);
  const [sourcesError, setSourcesError] = useState("");
  const [sourceSel, setSourceSel] = useState<string>("");
  const [lines, setLines] = useState<LiveEntry[]>([]);
  const [status, setStatus] = useState<StreamStatus>("connecting");
  const [streamError, setStreamError] = useState("");
  const [paused, setPaused] = useState(false);
  const [pending, setPending] = useState(0);
  const [follow, setFollow] = useState(true);
  const [search, setSearch] = useState("");
  const [level, setLevel] = useState<string>("All");
  const [copiedId, setCopiedId] = useState<number | string | null>(null);
  const [reconnectNonce, setReconnectNonce] = useState(0);

  const seqRef = useRef(0);
  const bufferRef = useRef<LiveEntry[]>([]);
  const pausedRef = useRef(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const appendBatch = useCallback((batch: LiveEntry[]) => {
    if (batch.length === 0) return;
    if (pausedRef.current) {
      bufferRef.current = [...bufferRef.current, ...batch].slice(-MAX_LINES);
      setPending(bufferRef.current.length);
      return;
    }
    setLines((prev) => [...prev, ...batch].slice(-MAX_LINES));
  }, []);

  // Load the configured sources once; default to the first available.
  useEffect(() => {
    let cancelled = false;
    mailoxApi
      .listLogSources()
      .then((list) => {
        if (cancelled) return;
        setSources(list);
        setSourceSel((cur) => cur || list.find((s) => s.available)?.name || list[0]?.name || "");
        if (list.length === 0) {
          setStatus("idle");
          setSourcesError("No log sources are configured on the server.");
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setStatus("error");
        setSourcesError(errMsg(err));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // SSE live tail. Fetched (not EventSource) so the stored API key can
  // ride along for API-key sign-ins; cookie sessions work either way.
  useEffect(() => {
    if (tab !== "live" || !sourceSel || sources.length === 0) return;
    const active =
      sourceSel === "all"
        ? sources.filter((s) => s.available)
        : sources.filter((s) => s.name === sourceSel);
    if (active.length === 0) {
      setStatus("idle");
      setStreamError(
        sourceSel === "all"
          ? "No log files are available yet — services write them as they run."
          : `Log file for ${sourceSel} is not available yet.`
      );
      return;
    }

    const controller = new AbortController();
    const lastRaw = new Map<string, string>();
    let connected = 0;
    setStatus("connecting");
    setStreamError("");

    const runSource = async (source: LogSourceInfo) => {
      let firstConnect = true;
      while (!controller.signal.aborted) {
        try {
          const key = getStoredApiKey();
          const tail = firstConnect ? TAIL_LINES : 1;
          const res = await fetch(
            `/api/v1/logs/${encodeURIComponent(source.name)}/stream?lines=${tail}`,
            {
              credentials: "include",
              signal: controller.signal,
              headers: {
                Accept: "text/event-stream",
                ...(key ? { "X-API-Key": key } : {}),
              },
            }
          );
          if (!res.ok || !res.body) {
            let detail = `HTTP ${res.status}`;
            try {
              const body = (await res.json()) as { error?: string };
              if (body.error) detail = body.error;
            } catch {
              // keep the HTTP status detail
            }
            throw new Error(detail);
          }
          connected += 1;
          setStatus("live");
          // On reconnect the server replays the last line; drop it if
          // it is the one we already have.
          let skipFirst = !firstConnect;
          firstConnect = false;

          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let buf = "";
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            buf += decoder.decode(value, { stream: true });
            const events = buf.split("\n\n");
            buf = events.pop() ?? "";
            const batch: LiveEntry[] = [];
            for (const evt of events) {
              let name = "message";
              let data = "";
              for (const line of evt.split("\n")) {
                if (line.startsWith("event:")) name = line.slice(6).trim();
                else if (line.startsWith("data:")) data += line.slice(5).trim();
              }
              if (name === "line" && data) {
                let raw = data;
                try {
                  raw = JSON.parse(data) as string;
                } catch {
                  // keep the raw payload
                }
                if (skipFirst) {
                  skipFirst = false;
                  if (raw === lastRaw.get(source.name)) continue;
                }
                lastRaw.set(source.name, raw);
                batch.push({
                  id: ++seqRef.current,
                  source: source.name,
                  raw,
                  level: detectLevel(raw),
                });
              } else if (name === "error") {
                let detail = data;
                try {
                  detail = JSON.parse(data) as string;
                } catch {
                  // keep the raw payload
                }
                throw new Error(detail || "log stream error");
              }
              // heartbeat / end: nothing to render; `end` is followed
              // by the server closing, and we reconnect below.
            }
            appendBatch(batch);
          }
          connected = Math.max(0, connected - 1);
          if (controller.signal.aborted) return;
          // Stream ended (server time limit or restart): reconnect.
          setStatus(connected > 0 ? "live" : "connecting");
          await new Promise((r) => setTimeout(r, 1500));
        } catch (err) {
          connected = Math.max(0, connected - 1);
          if (controller.signal.aborted) return;
          const message = errMsg(err);
          // Auth / unknown-source errors will not fix themselves.
          if (/unauthorized|forbidden|super|unknown log source|HTTP 40[134]/i.test(message)) {
            setStatus("error");
            setStreamError(message);
            return;
          }
          setStatus(connected > 0 ? "live" : "connecting");
          setStreamError(message);
          await new Promise((r) => setTimeout(r, 3000));
        }
      }
    };

    for (const source of active) void runSource(source);
    return () => controller.abort();
  }, [tab, sourceSel, sources, reconnectNonce, appendBatch]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return lines.filter((l) => {
      if (level !== "All" && l.level !== level) return false;
      if (!q) return true;
      return `${l.source} ${l.raw}`.toLowerCase().includes(q);
    });
  }, [lines, search, level]);

  // Follow the tail while live.
  useEffect(() => {
    if (!follow || paused) return;
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [filtered.length, follow, paused, tab]);

  const togglePause = () => {
    if (paused) {
      pausedRef.current = false;
      setPaused(false);
      const buffered = bufferRef.current;
      bufferRef.current = [];
      setPending(0);
      if (buffered.length > 0) {
        setLines((prev) => [...prev, ...buffered].slice(-MAX_LINES));
      }
    } else {
      pausedRef.current = true;
      setPaused(true);
    }
  };

  const clearLines = () => {
    setLines([]);
    bufferRef.current = [];
    setPending(0);
  };

  const download = () => {
    const text = filtered
      .map((l) => (sourceSel === "all" ? `[${l.source}] ${l.raw}` : l.raw))
      .join("\n");
    const blob = new Blob([text ? `${text}\n` : ""], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `mailox-logs-${sourceSel || "live"}-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.log`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const changeSource = (value: string) => {
    setSourceSel(value);
    clearLines();
  };

  const copyLine = (id: number | string, text: string) => {
    void navigator.clipboard
      ?.writeText(text)
      .then(() => {
        setCopiedId(id);
        window.setTimeout(() => setCopiedId((c) => (c === id ? null : c)), 1500);
      })
      .catch(() => store.notify("Copy failed", "error"));
  };

  const statusLabel = paused
    ? `Paused${pending > 0 ? ` · ${pending} new` : ""}`
    : status === "live"
      ? "Live"
      : status === "connecting"
        ? "Connecting…"
        : status === "error"
          ? "Disconnected"
          : "Idle";
  const statusDot = paused
    ? "bg-amber-500"
    : status === "live"
      ? "bg-emerald-500"
      : status === "connecting"
        ? "bg-amber-500 animate-pulse"
        : "bg-rose-500";

  return (
    <div className="w-full min-w-0 space-y-3 sm:space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-1 text-xs font-medium">
          {(
            [
              ["live", "Live tail"],
              ["audit", "Audit"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={tab === value}
              onClick={() => setTab(value)}
              className={`min-h-10 rounded-md px-3 py-1.5 transition-colors ${tab === value ? "bg-[var(--accent-soft)] text-[var(--accent-text)]" : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"}`}
            >
              {label}
            </button>
          ))}
        </div>
        {tab === "live" && (
          <>
            <span aria-live="polite" className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)]">
              <span className={`h-2 w-2 rounded-full ${statusDot}`} aria-hidden="true" />
              {statusLabel}
            </span>
            <InfoTip
              label="About live logs"
              text="Streams the last 200 lines, then new lines as services write them. Secrets are redacted by the server. Pause holds new lines; Clear only clears this view."
            />
          </>
        )}
      </div>

      {tab === "live" ? (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter by service"
              value={sourceSel}
              onChange={(e) => changeSource(e.target.value)}
              className="mx-input min-h-10 w-auto max-w-full text-xs"
            >
              <option value="all">All services</option>
              {sources.map((s) => (
                <option key={s.name} value={s.name}>
                  {s.name}
                  {s.available ? ` · ${formatSize(s.size_bytes)}` : " · unavailable"}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter by level"
              value={level}
              onChange={(e) => setLevel(e.target.value)}
              className="mx-input min-h-10 w-auto text-xs"
            >
              {["All", "ERROR", "WARN", "INFO", "DEBUG"].map((l) => (
                <option key={l} value={l}>
                  {l === "All" ? "All levels" : l}
                </option>
              ))}
            </select>
            <div className="relative min-w-[150px] flex-1 sm:max-w-72">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search logs…"
                aria-label="Search logs"
                className="mx-input min-h-10 pr-10 pl-8 font-mono text-xs"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch("")}
                  aria-label="Clear search"
                  className="absolute top-1/2 right-0 inline-flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={togglePause} aria-pressed={paused} className="mx-btn mx-btn-outline text-xs">
                {paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
                {paused ? `Resume${pending > 0 ? ` (${pending})` : ""}` : "Pause"}
              </button>
              <button type="button" onClick={clearLines} disabled={lines.length === 0 && pending === 0} className="mx-btn mx-btn-outline text-xs">
                <Trash2 className="h-3.5 w-3.5" />
                Clear
              </button>
              <button type="button" onClick={download} disabled={filtered.length === 0} className="mx-btn mx-btn-outline text-xs">
                <Download className="h-3.5 w-3.5" />
                Download
              </button>
              <label className="inline-flex min-h-10 cursor-pointer items-center gap-1.5 px-1 text-xs text-[var(--text-secondary)]">
                <input
                  type="checkbox"
                  checked={follow}
                  onChange={(e) => setFollow(e.target.checked)}
                  className="h-4 w-4 accent-[var(--accent)]"
                />
                Follow
              </label>
            </div>
          </div>

          {(sourcesError || streamError) && (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-xs text-[var(--text-secondary)]">
              <span className="min-w-0 flex-1 break-words">{sourcesError || streamError}</span>
              <button
                type="button"
                onClick={() => {
                  setSourcesError("");
                  setStreamError("");
                  if (sources.length === 0) window.location.reload();
                  else setReconnectNonce((n) => n + 1);
                }}
                className="mx-btn mx-btn-outline text-xs"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Retry
              </button>
            </div>
          )}

          {(filtered.length !== lines.length || (paused && pending > 0)) && (
            <p aria-live="polite" className="text-xs text-[var(--text-muted)]">
              {filtered.length} of {lines.length} {lines.length === 1 ? "line" : "lines"}
              {paused && pending > 0 ? ` · ${pending} held while paused` : ""}
            </p>
          )}

          <div className="mx-card overflow-hidden font-mono text-[11.5px]">
            <div ref={scrollRef} className="mx-scroll h-[58dvh] min-h-64 overflow-auto">
              {filtered.length === 0 ? (
                lines.length === 0 && status === "connecting" ? (
                  <div className="p-4 font-sans">
                    <SectionSkeleton rows={5} label="Connecting to the log stream" />
                  </div>
                ) : (
                <div className="px-4 py-10 text-center font-sans text-xs text-[var(--text-muted)]">
                  {lines.length === 0 ? (
                    "No log lines yet."
                  ) : (
                    <>
                      <span className="block">No log lines match.</span>
                      <button
                        type="button"
                        onClick={() => { setSearch(""); setLevel("All"); }}
                        className="mx-btn mx-btn-outline mt-3"
                      >
                        Clear search & filters
                      </button>
                    </>
                  )}
                </div>
                )
              ) : (
                <div className="divide-y divide-[var(--border-hairline)]">
                  {filtered.map((log) => (
                    <div
                      key={log.id}
                      className="flex flex-wrap items-start gap-x-2.5 gap-y-1 px-3 py-1.5 transition-colors hover:bg-[var(--bg-hover)]"
                    >
                      <span className="mt-px w-20 shrink-0 truncate rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-center text-[10px] font-semibold text-[var(--text-secondary)]">
                        {log.source}
                      </span>
                      <span className={`mt-px w-11 shrink-0 text-center text-[10px] font-semibold ${levelClass(log.level)}`}>
                        {log.level}
                      </span>
                      <span className="min-w-0 basis-full leading-relaxed break-all whitespace-pre-wrap text-[var(--text-primary)] sm:flex-1 sm:basis-auto">
                        {displayLine(log.raw)}
                      </span>
                      <button
                        type="button"
                        aria-label="Copy log line"
                        title="Copy log line"
                        onClick={() => copyLine(log.id, log.raw)}
                        className="-my-1.5 ml-auto inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] sm:ml-0"
                      >
                        {copiedId === log.id ? (
                          <Check className="h-3.5 w-3.5 text-emerald-600" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </>
      ) : (
        <AuditLogs store={store} copiedId={copiedId} onCopy={copyLine} />
      )}
    </div>
  );
}

function AuditLogs({
  store,
  copiedId,
  onCopy,
}: {
  store: MailoxStore;
  copiedId: number | string | null;
  onCopy: (id: number | string, text: string) => void;
}) {
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [showAll, setShowAll] = useState(false);

  const combined = useMemo(() => {
    const auditMapped: UnifiedLogEntry[] = store.auditLogs.map((a) => ({
      id: `audit-${a.id}`,
      timestamp: a.created_at.replace("T", " ").replace("Z", ""),
      source: "Audit",
      level: "INFO",
      message: `actor=${a.actor} action=${a.action} target=${a.target} ${a.details}`.trim(),
    }));
    const all = [...store.unifiedLogs, ...auditMapped].sort((x, y) =>
      y.timestamp.localeCompare(x.timestamp)
    );
    const q = search.trim().toLowerCase();
    if (!q) return all;
    return all.filter((l) =>
      `${l.source} ${l.queueId ?? ""} ${l.message}`.toLowerCase().includes(q)
    );
  }, [store.unifiedLogs, store.auditLogs, search]);
  const visible = showAll ? combined : combined.slice(0, 200);

  const handleRefresh = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const logs = await mailoxApi.listAuditLogs(200);
      store.setAuditLogs(logs);
      store.notify(
        `Loaded ${logs.length} audit log entr${logs.length === 1 ? "y" : "ies"}`,
        "info"
      );
    } catch (err) {
      store.notify(`Failed to load audit logs: ${errMsg(err)}`, "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[150px] flex-1 sm:max-w-72">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search audit…"
            aria-label="Filter audit logs"
            className="mx-input min-h-10 pr-10 pl-8 font-mono text-xs"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch("")}
              aria-label="Clear filter"
              className="absolute top-1/2 right-0 inline-flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={() => void handleRefresh()}
          disabled={busy}
          className="mx-btn mx-btn-outline text-xs"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${busy ? "animate-spin" : ""}`} />
          Refresh
        </button>
      </div>

      {combined.length > visible.length && (
        <p aria-live="polite" className="text-xs text-[var(--text-muted)]">
          Showing first {visible.length} of {combined.length} entries
        </p>
      )}

      <div className="mx-card overflow-hidden font-mono text-[11.5px]">
        {combined.length === 0 ? (
          (store.loading || busy) && store.auditLogs.length === 0 && store.unifiedLogs.length === 0 ? (
            <div className="p-4 font-sans">
              <SectionSkeleton rows={4} label="Loading audit entries" />
            </div>
          ) : (
          <div className="px-4 py-6 text-center font-sans text-xs text-[var(--text-muted)]">
            {store.auditLogs.length === 0 && store.unifiedLogs.length === 0 ? (
              "No audit entries yet."
            ) : (
              <>
                <span className="block">No audit entries match.</span>
                <button type="button" onClick={() => setSearch("")} className="mx-btn mx-btn-outline mt-3">
                  Clear search
                </button>
              </>
            )}
          </div>
          )
        ) : (
          <div className="divide-y divide-[var(--border-hairline)]">
            {visible.map((log) => (
              <div
                key={log.id}
                className="flex flex-wrap items-start gap-x-3 gap-y-1 px-3.5 py-2 transition-colors hover:bg-[var(--bg-hover)]"
              >
                <span className="shrink-0 text-[var(--text-muted)]">{log.timestamp}</span>
                <span className="w-20 shrink-0 rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-center text-[10px] font-semibold text-[var(--text-secondary)]">
                  {log.source}
                </span>
                <span className={`w-12 shrink-0 text-center text-[10px] font-semibold ${levelClass(log.level)}`}>
                  {log.level}
                </span>
                <span className="min-w-0 basis-full break-all text-[var(--text-primary)] sm:flex-1 sm:basis-auto">
                  {log.queueId && <span className="mr-2 text-[var(--accent-text)]">[{log.queueId}]</span>}
                  {log.message}
                </span>
                <button
                  type="button"
                  aria-label="Copy log line"
                  title="Copy log line"
                  onClick={() =>
                    onCopy(log.id, `${log.timestamp} ${log.source} ${log.level} ${log.message}`)
                  }
                  className="-my-2 ml-auto inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] sm:ml-0"
                >
                  {copiedId === log.id ? (
                    <Check className="h-3.5 w-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
            ))}
          </div>
        )}
        {combined.length > visible.length && (
          <div className="border-t border-[var(--border-hairline)] px-3.5 py-2 text-center font-sans">
            <button
              type="button"
              onClick={() => setShowAll(true)}
              className="inline-flex min-h-10 items-center rounded-lg px-3 text-xs font-semibold text-[var(--accent-text)] hover:bg-[var(--bg-hover)]"
            >
              Show all {combined.length} entries
            </button>
          </div>
        )}
      </div>
    </>
  );
}
