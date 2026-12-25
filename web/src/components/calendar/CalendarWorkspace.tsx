import { useCallback, useEffect, useMemo, useState } from "react";
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Copy,
  Info,
  Loader2,
  MapPin,
  Plus,
  RefreshCw,
  Trash2,
  TriangleAlert,
  Users,
  X,
} from "lucide-react";
import {
  buildVEvent,
  davCreateDefaultCollection,
  davListCollections,
  davQueryObjects,
  davRequest,
  fetchWhoAmI,
  newUid,
  parseVEvent,
  type DavCollection,
  type DavEvent,
  type WhoAmI,
} from "../../lib/jmapDav";
import type { MailoxStore } from "../../lib/useMailoxData";

type ViewMode = "month" | "week" | "day";

const COLORS = [
  "bg-indigo-500",
  "bg-emerald-500",
  "bg-amber-500",
  "bg-sky-500",
  "bg-rose-500",
  "bg-violet-500",
];

function colorFor(href: string): string {
  let hash = 0;
  for (let i = 0; i < href.length; i++) hash = (hash * 31 + href.charCodeAt(i)) | 0;
  return COLORS[Math.abs(hash) % COLORS.length];
}

function sameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

function addDays(d: Date, n: number): Date {
  const out = new Date(d);
  out.setDate(out.getDate() + n);
  return out;
}

function startOfWeek(d: Date): Date {
  const out = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  out.setDate(out.getDate() - out.getDay());
  return out;
}

function timeLabel(d: Date): string {
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function dateInputValue(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function InfoTip({
  label,
  align = "left",
  side = "bottom",
}: {
  label: string;
  align?: "left" | "right";
  side?: "top" | "bottom";
}) {
  return (
    <span className="group relative inline-flex shrink-0">
      <button
        type="button"
        aria-label={label}
        title={label}
        className="flex h-10 w-10 items-center justify-center rounded-full text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none"
      >
        <Info className="h-4 w-4" />
      </button>
      <span
        role="tooltip"
        className={`pointer-events-none absolute z-40 hidden w-56 ${side === "top" ? "bottom-full mb-0.5" : "top-full mt-0.5"} rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-2 text-left text-[11px] leading-snug font-normal whitespace-normal text-[var(--text-secondary)] shadow-md group-hover:block group-focus-within:block ${align === "right" ? "right-0" : "left-0"}`}
      >
        {label}
      </span>
    </span>
  );
}

export function CalendarWorkspace({ store }: { store: MailoxStore }) {
  const notify = store.notify;
  const today = useMemo(() => new Date(), []);
  const [who, setWho] = useState<WhoAmI | null>(null);
  const [calendars, setCalendars] = useState<DavCollection[]>([]);
  const [events, setEvents] = useState<DavEvent[]>([]);
  const [enabled, setEnabled] = useState<Record<string, boolean>>({});
  const [viewMode, setViewMode] = useState<ViewMode>("month");
  const [cursor, setCursor] = useState<Date>(today);
  const [selectedDate, setSelectedDate] = useState<Date>(today);
  const [selectedEvent, setSelectedEvent] = useState<DavEvent | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [needsDefaultCalendar, setNeedsDefaultCalendar] = useState(false);
  const [creatingDefault, setCreatingDefault] = useState(false);
  const [copied, setCopied] = useState(false);

  const [newOpen, setNewOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [title, setTitle] = useState("");
  const [date, setDate] = useState(dateInputValue(today));
  const [startTime, setStartTime] = useState("09:00");
  const [endTime, setEndTime] = useState("10:00");
  const [location, setLocation] = useState("");
  const [notes, setNotes] = useState("");
  const [calendarHref, setCalendarHref] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const me = await fetchWhoAmI();
      setWho(me);
      if (!me.mailbox) {
        setCalendars([]);
        setEvents([]);
        setError(null);
        return;
      }
      const cols = await davListCollections(me.username, "calendars");
      setCalendars(cols);
      setNeedsDefaultCalendar(cols.length === 0);
      setEnabled((prev) => {
        const next: Record<string, boolean> = {};
        for (const c of cols) next[c.href] = prev[c.href] ?? true;
        return next;
      });
      setCalendarHref((prev) => (cols.some((c) => c.href === prev) ? prev : (cols[0]?.href ?? "")));
      const all: DavEvent[] = [];
      for (const col of cols) {
        const objects = await davQueryObjects(col.href, "calendar");
        for (const obj of objects) {
          const ev = parseVEvent(obj.data, obj.href, col.href, col.displayName);
          if (ev) all.push(ev);
        }
      }
      all.sort((a, b) => a.start.getTime() - b.start.getTime());
      setEvents(all);
      setError(null);
    } catch (e) {
      setEvents([]);
      setError(e instanceof Error ? e.message : "Could not load calendar.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const visibleEvents = useMemo(
    () => events.filter((e) => enabled[e.calendarHref] !== false),
    [events, enabled],
  );

  const eventsOn = useCallback(
    (day: Date) => visibleEvents.filter((e) => sameDay(e.start, day)),
    [visibleEvents],
  );

  const createDefault = async () => {
    if (!who) return;
    setCreatingDefault(true);
    try {
      await davCreateDefaultCollection(who.username, "calendars");
      notify("Calendar created", "success");
      await load();
    } catch (e) {
      notify(e instanceof Error ? e.message : "Could not create calendar.", "error");
    } finally {
      setCreatingDefault(false);
    }
  };

  const createEvent = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (!title.trim() || !calendarHref) return;
    const start = new Date(`${date}T${startTime}:00`);
    const end = new Date(`${date}T${endTime}:00`);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
      notify("End time must be after start time.", "error");
      return;
    }
    const uid = newUid("event");
    const href = `${calendarHref.replace(/\/?$/, "/")}${uid.split("@")[0]}.ics`;
    setSaving(true);
    try {
      await davRequest("PUT", href, {
        body: buildVEvent({
          uid,
          title: title.trim(),
          start,
          end,
          location,
          description: notes,
        }),
        contentType: "text/calendar; charset=utf-8",
      });
      setNewOpen(false);
      setTitle("");
      setLocation("");
      setNotes("");
      notify("Event created", "success");
      await load();
    } catch (e) {
      notify(e instanceof Error ? e.message : "Could not create event.", "error");
    } finally {
      setSaving(false);
    }
  };

  const deleteEvent = async (event: DavEvent) => {
    if (!window.confirm(`Delete event “${event.title}”?`)) return;
    try {
      await davRequest("DELETE", event.href);
      setSelectedEvent(null);
      notify("Event deleted", "success");
      await load();
    } catch (e) {
      notify(e instanceof Error ? e.message : "Could not delete event.", "error");
    }
  };

  const move = (dir: number) => {
    if (viewMode === "month") {
      setCursor(new Date(cursor.getFullYear(), cursor.getMonth() + dir, 1));
    } else if (viewMode === "week") {
      setCursor(addDays(cursor, dir * 7));
    } else {
      const next = addDays(cursor, dir);
      setCursor(next);
      setSelectedDate(next);
    }
  };

  const goToday = () => {
    const now = new Date();
    setCursor(now);
    setSelectedDate(now);
  };

  const headerLabel =
    viewMode === "month"
      ? cursor.toLocaleDateString([], { month: "long", year: "numeric" })
      : viewMode === "week"
        ? `Week of ${startOfWeek(cursor).toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" })}`
        : cursor.toLocaleDateString([], {
            weekday: "long",
            month: "long",
            day: "numeric",
            year: "numeric",
          });

  const monthCells = useMemo(() => {
    const first = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
    const start = startOfWeek(first);
    return Array.from({ length: 42 }, (_, i) => addDays(start, i));
  }, [cursor]);

  const weekDays = useMemo(() => {
    const start = startOfWeek(cursor);
    return Array.from({ length: 7 }, (_, i) => addDays(start, i));
  }, [cursor]);

  const caldavPath = who ? `/dav/calendars/${encodeURIComponent(who.username)}/` : "";

  const copyCaldav = async () => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}${caldavPath}`);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      notify("Could not copy to clipboard.", "error");
    }
  };

  const inputCls =
    "min-h-11 w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 py-2 text-base text-[var(--text-primary)] transition-colors outline-none placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-soft)] sm:min-h-10 sm:text-sm";
  const iconBtn =
    "flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none";

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center gap-2 text-sm text-[var(--text-secondary)]">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading calendar…
      </div>
    );
  }

  if (who && !who.mailbox) {
    return (
      <div className="flex h-full items-center justify-center p-8">
        <div className="max-w-md space-y-2 text-center">
          <CalendarDays className="mx-auto h-8 w-8 text-[var(--text-muted)]" />
          <p className="flex items-center justify-center gap-1 text-sm font-semibold text-[var(--text-primary)]">
            No mailbox
            <InfoTip label="This account has no mailbox or calendar. Sign in with a mailbox account to use the calendar." />
          </p>
          <p className="font-mono text-xs break-all text-[var(--text-secondary)]">
            {who.username}
            {who.isAdmin ? " (admin)" : ""}
          </p>
        </div>
      </div>
    );
  }

  const dayEventList = (day: Date) => {
    const list = eventsOn(day);
    if (list.length === 0) {
      return <p className="py-2 text-sm text-[var(--text-muted)]">No events.</p>;
    }
    return (
      <ul className="space-y-2">
        {list.map((e) => (
          <li key={e.href}>
            <button
              onClick={() => setSelectedEvent(e)}
              className="min-h-10 w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2.5 text-left transition-colors hover:bg-[var(--bg-hover)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none"
            >
              <span className="flex items-center gap-2">
                <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${colorFor(e.calendarHref)}`} />
                <span className="min-w-0 flex-1 truncate text-sm font-medium text-[var(--text-primary)]">
                  {e.title}
                </span>
                <span className="shrink-0 text-xs text-[var(--text-muted)]">
                  {e.allDay ? "All day" : timeLabel(e.start)}
                </span>
              </span>
              {e.location && (
                <span className="mt-0.5 flex items-center gap-1 pl-4 text-xs text-[var(--text-muted)]">
                  <MapPin className="h-3 w-3" /> {e.location}
                </span>
              )}
            </button>
          </li>
        ))}
      </ul>
    );
  };

  return (
    <div className="flex h-full w-full overflow-hidden bg-[var(--bg-canvas)]">
      <aside className="hidden w-60 shrink-0 flex-col border-r border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3 lg:flex">
        <button
          onClick={() => {
            setDate(dateInputValue(selectedDate));
            setNewOpen(true);
          }}
          disabled={calendars.length === 0}
          className="mb-3 flex min-h-11 items-center justify-center gap-2 rounded-lg bg-[var(--accent)] px-3 text-sm font-semibold text-white transition-colors hover:bg-[var(--accent-hover)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none disabled:opacity-50"
          title={calendars.length === 0 ? "Create a calendar first" : undefined}
        >
          <Plus className="h-4 w-4" /> New event
        </button>

        <p className="px-1 text-[10px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
          Calendars
        </p>
        <div className="mt-1.5 space-y-1">
          {calendars.map((cal) => (
            <label
              key={cal.href}
              className="flex min-h-10 cursor-pointer items-center gap-2 rounded-lg px-2 text-sm text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <input
                type="checkbox"
                checked={enabled[cal.href] !== false}
                onChange={(e) => setEnabled({ ...enabled, [cal.href]: e.target.checked })}
                className="h-4 w-4 shrink-0 accent-[var(--accent)]"
              />
              <span className={`h-2.5 w-2.5 rounded-full ${colorFor(cal.href)}`} />
              <span className="min-w-0 flex-1 truncate">{cal.displayName}</span>
            </label>
          ))}
          {calendars.length === 0 && !error && (
            <p className="px-2 py-2 text-xs text-[var(--text-muted)]">No calendars yet.</p>
          )}
        </div>

        {needsDefaultCalendar && !error && (
          <button
            onClick={() => void createDefault()}
            disabled={creatingDefault}
            className="mt-2 flex min-h-11 items-center justify-center gap-2 rounded-lg border border-[var(--border-hairline)] px-3 text-sm font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none disabled:opacity-50"
          >
            {creatingDefault && <Loader2 className="h-4 w-4 animate-spin" />}
            Create my calendar
          </button>
        )}

        <div className="mt-auto space-y-1.5 pt-3">
          <p className="flex items-center px-1 text-[10px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
            CalDAV
            <InfoTip side="top" label="Sync phone/desktop calendar apps with this URL and your mailbox login." />
          </p>
          <div className="flex items-center gap-1.5 px-1">
            <code className="min-w-0 flex-1 truncate font-mono text-[11px] text-[var(--text-muted)]" title={caldavPath}>
              {caldavPath}
            </code>
            <button
              onClick={() => void copyCaldav()}
              className={iconBtn}
              title="Copy CalDAV URL"
              aria-label="Copy CalDAV URL"
            >
              <Copy className="h-3.5 w-3.5" />
            </button>
          </div>
          {copied && <p className="px-1 text-[11px] text-emerald-600">Copied</p>}
        </div>
      </aside>

      <section className="flex min-w-0 flex-1 flex-col">
        <header className="flex flex-wrap items-center gap-1.5 border-b border-[var(--border-hairline)] px-3 py-2 sm:gap-2 sm:px-4 sm:py-3">
          <h2 className="order-first w-full min-w-0 truncate text-base font-semibold text-[var(--text-primary)] sm:order-none sm:w-auto sm:flex-1">
            {headerLabel}
          </h2>
          <button onClick={goToday} className="min-h-10 rounded-lg border border-[var(--border-hairline)] px-3 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none">
            Today
          </button>
          <button onClick={() => move(-1)} className={iconBtn} aria-label="Previous">
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button onClick={() => move(1)} className={iconBtn} aria-label="Next">
            <ChevronRight className="h-4 w-4" />
          </button>
          <div className="flex gap-1">
            {(["month", "week", "day"] as ViewMode[]).map((mode) => (
              <button
                key={mode}
                onClick={() => setViewMode(mode)}
                aria-pressed={viewMode === mode}
                className={`min-h-10 rounded-full px-3.5 text-xs font-medium capitalize transition-colors focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none ${
                  viewMode === mode
                    ? "bg-[var(--accent)] text-white"
                    : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                }`}
              >
                {mode}
              </button>
            ))}
          </div>
          <button onClick={() => void load()} title="Refresh" aria-label="Refresh" className={iconBtn}>
            <RefreshCw className="h-4 w-4" />
          </button>
          <button
            onClick={() => {
              setDate(dateInputValue(selectedDate));
              setNewOpen(true);
            }}
            disabled={calendars.length === 0}
            title={calendars.length === 0 ? "Create a calendar first" : undefined}
            className="ml-auto flex min-h-10 items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 text-sm font-semibold text-white transition-colors hover:bg-[var(--accent-hover)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none disabled:opacity-50 lg:hidden"
          >
            <Plus className="h-4 w-4" /> Event
          </button>
        </header>

        {/* Mobile/tablet: calendar toggles + CalDAV (sidebar is lg+) */}
        <div className="flex items-center gap-1.5 overflow-x-auto border-b border-[var(--border-hairline)] px-3 py-1.5 [scrollbar-width:none] lg:hidden [&::-webkit-scrollbar]:hidden">
          {calendars.map((cal) => (
            <label
              key={cal.href}
              className="flex min-h-10 shrink-0 cursor-pointer items-center gap-2 rounded-full border border-[var(--border-hairline)] px-3 text-xs font-medium whitespace-nowrap text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)]"
            >
              <input
                type="checkbox"
                checked={enabled[cal.href] !== false}
                onChange={(e) => setEnabled({ ...enabled, [cal.href]: e.target.checked })}
                className="h-4 w-4 shrink-0 accent-[var(--accent)]"
              />
              <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${colorFor(cal.href)}`} />
              {cal.displayName}
            </label>
          ))}
          {calendars.length === 0 && !error && (
            <span className="px-1 text-xs whitespace-nowrap text-[var(--text-muted)]">No calendars yet.</span>
          )}
          {needsDefaultCalendar && !error && (
            <button
              onClick={() => void createDefault()}
              disabled={creatingDefault}
              className="flex min-h-10 shrink-0 items-center gap-2 rounded-full bg-[var(--accent)] px-3.5 text-xs font-semibold whitespace-nowrap text-white transition-colors hover:bg-[var(--accent-hover)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none disabled:opacity-50"
            >
              {creatingDefault && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Create my calendar
            </button>
          )}
          <span className="ml-auto flex shrink-0 items-center gap-0.5 pl-2">
            <span className="text-[10px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
              CalDAV
            </span>
            <button
              onClick={() => void copyCaldav()}
              className={iconBtn}
              title="Copy CalDAV URL — sync calendar apps with this URL and your mailbox login"
              aria-label="Copy CalDAV URL"
            >
              <Copy className="h-4 w-4" />
            </button>
            {copied && <span className="text-[11px] font-medium text-emerald-600">Copied</span>}
          </span>
        </div>

        {error ? (
          <div className="space-y-3 p-6">
            <p className="flex gap-2 text-sm text-rose-600">
              <TriangleAlert className="h-4 w-4 shrink-0" /> {error}
            </p>
            <button
              onClick={() => void load()}
              className="min-h-10 rounded-lg border border-[var(--border-hairline)] px-4 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none"
            >
              Retry
            </button>
          </div>
        ) : viewMode === "month" ? (
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto lg:flex-row lg:overflow-hidden">
            <div className="min-w-0 p-2 sm:p-4 lg:flex-1 lg:overflow-y-auto">
              <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-semibold text-[var(--text-muted)]">
                {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
                  <div key={d} className="py-1">
                    <span className="sm:hidden">{d[0]}</span>
                    <span className="hidden sm:inline">{d}</span>
                  </div>
                ))}
              </div>
              <div className="grid grid-cols-7 gap-1">
                {monthCells.map((day) => {
                  const inMonth = day.getMonth() === cursor.getMonth();
                  const dayEvents = eventsOn(day);
                  return (
                    <button
                      key={day.toISOString()}
                      onClick={() => setSelectedDate(day)}
                      aria-pressed={sameDay(day, selectedDate)}
                      aria-label={day.toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" })}
                      className={`min-h-14 rounded-lg border p-1.5 text-left align-top transition-colors focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none sm:min-h-20 ${
                        sameDay(day, selectedDate)
                          ? "border-[var(--accent)] bg-[var(--accent-soft)]"
                          : "border-[var(--border-hairline)]"
                      } ${inMonth ? "" : "opacity-40"} hover:bg-[var(--bg-hover)]`}
                    >
                      <span
                        className={`inline-flex h-5 w-5 items-center justify-center rounded-full text-xs ${
                          sameDay(day, today)
                            ? "bg-[var(--accent)] font-semibold text-white"
                            : "text-[var(--text-secondary)]"
                        }`}
                      >
                        {day.getDate()}
                      </span>
                      {dayEvents.length > 0 && (
                        <span className="mt-1 flex flex-wrap gap-1 sm:hidden">
                          {dayEvents.slice(0, 4).map((e) => (
                            <span key={e.href} className={`h-1.5 w-1.5 rounded-full ${colorFor(e.calendarHref)}`} />
                          ))}
                        </span>
                      )}
                      <span className="mt-1 hidden space-y-0.5 sm:block">
                        {dayEvents.slice(0, 3).map((e) => (
                          <span key={e.href} title={e.title} className="flex items-center gap-1 truncate text-[11px] text-[var(--text-secondary)]">
                            <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${colorFor(e.calendarHref)}`} />
                            <span className="truncate">{e.title}</span>
                          </span>
                        ))}
                        {dayEvents.length > 3 && (
                          <span className="block text-[11px] text-[var(--text-muted)]">
                            +{dayEvents.length - 3} more
                          </span>
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
            <aside className="shrink-0 border-t border-[var(--border-hairline)] p-4 lg:w-72 lg:overflow-y-auto lg:border-t-0 lg:border-l">
              <div className="mb-2 flex items-center justify-between gap-2">
                <h3 className="min-w-0 truncate text-sm font-semibold text-[var(--text-primary)]">
                  {selectedDate.toLocaleDateString([], {
                    weekday: "long",
                    month: "long",
                    day: "numeric",
                  })}
                </h3>
                <button
                  onClick={() => {
                    setDate(dateInputValue(selectedDate));
                    setNewOpen(true);
                  }}
                  disabled={calendars.length === 0}
                  title={calendars.length === 0 ? "Create a calendar first" : "New event this day"}
                  aria-label="New event this day"
                  className={iconBtn + " disabled:opacity-50"}
                >
                  <Plus className="h-4 w-4" />
                </button>
              </div>
              {dayEventList(selectedDate)}
            </aside>
          </div>
        ) : viewMode === "week" ? (
          <div className="min-h-0 flex-1 overflow-auto">
            <div className="grid min-h-full min-w-[700px] grid-cols-7 divide-x divide-[var(--border-hairline)] sm:min-w-0">
            {weekDays.map((day) => (
              <div key={day.toISOString()} className="min-w-0 p-2">
                <button
                  onClick={() => {
                    setSelectedDate(day);
                    setCursor(day);
                    setViewMode("day");
                  }}
                  className={`mb-2 min-h-10 w-full rounded-lg px-2 text-left text-xs font-semibold transition-colors focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none ${
                    sameDay(day, today)
                      ? "bg-[var(--accent)] text-white"
                      : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                  }`}
                >
                  {day.toLocaleDateString([], { weekday: "short", day: "numeric" })}
                </button>
                {dayEventList(day)}
              </div>
            ))}
            </div>
          </div>
        ) : (
          <div className="mx-auto w-full max-w-2xl overflow-y-auto p-4 sm:p-6">
            {dayEventList(cursor)}
          </div>
        )}
      </section>

      {selectedEvent && (
        <div className="fixed inset-0 z-30 flex items-end justify-center bg-black/40 sm:items-center sm:p-4" onClick={() => setSelectedEvent(null)}>
          <div
            className="max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-t-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-5 shadow-lg sm:rounded-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <h3 className="min-w-0 text-base font-semibold break-words text-[var(--text-primary)]">{selectedEvent.title}</h3>
              <button onClick={() => setSelectedEvent(null)} className={iconBtn} aria-label="Close">
                <X className="h-4 w-4" />
              </button>
            </div>
            <dl className="mt-3 space-y-2 text-sm text-[var(--text-secondary)]">
              <div>
                {selectedEvent.start.toLocaleString([], {
                  weekday: "short",
                  month: "short",
                  day: "numeric",
                  year: "numeric",
                  ...(selectedEvent.allDay ? {} : { hour: "2-digit", minute: "2-digit" }),
                })}
                {selectedEvent.end && !selectedEvent.allDay && ` – ${timeLabel(selectedEvent.end)}`}
                {selectedEvent.allDay && " (all day)"}
              </div>
              <div className="flex items-center gap-2">
                <span className={`h-2.5 w-2.5 rounded-full ${colorFor(selectedEvent.calendarHref)}`} />
                {selectedEvent.calendarName}
              </div>
              {selectedEvent.location && (
                <div className="flex items-center gap-2">
                  <MapPin className="h-4 w-4" /> {selectedEvent.location}
                </div>
              )}
              {selectedEvent.attendees.length > 0 && (
                <div className="flex items-start gap-2">
                  <Users className="mt-0.5 h-4 w-4 shrink-0" />
                  <span className="min-w-0 font-mono text-xs break-all">{selectedEvent.attendees.join(", ")}</span>
                </div>
              )}
              {selectedEvent.recurrence && (
                <div className="font-mono text-xs">Repeats: {selectedEvent.recurrence}</div>
              )}
              {selectedEvent.description && (
                <p className="break-words whitespace-pre-wrap">{selectedEvent.description}</p>
              )}
            </dl>
            <div className="mt-5 flex justify-end gap-2">
              <button
                onClick={() => void deleteEvent(selectedEvent)}
                className="flex min-h-11 items-center gap-1.5 rounded-lg border border-rose-300 px-3 text-sm font-medium text-rose-600 transition-colors hover:bg-rose-500/10 focus-visible:ring-2 focus-visible:ring-rose-500 focus-visible:outline-none"
              >
                <Trash2 className="h-4 w-4" /> Delete event
              </button>
              <button
                onClick={() => setSelectedEvent(null)}
                className="min-h-11 rounded-lg bg-[var(--accent)] px-4 text-sm font-semibold text-white transition-colors hover:bg-[var(--accent-hover)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {newOpen && (
        <div className="fixed inset-0 z-30 flex items-end justify-center bg-black/40 sm:items-center sm:p-4">
          <form
            onSubmit={(e) => void createEvent(e)}
            className="max-h-[92dvh] w-full max-w-md space-y-3 overflow-y-auto rounded-t-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-5 shadow-lg sm:rounded-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-[var(--text-primary)]">New event</h3>
              <button type="button" onClick={() => setNewOpen(false)} className={iconBtn} aria-label="Close">
                <X className="h-4 w-4" />
              </button>
            </div>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Title"
              required
              className={inputCls}
            />
            <label className="block text-xs font-medium text-[var(--text-muted)]">
              Calendar
              <select
                value={calendarHref}
                onChange={(e) => setCalendarHref(e.target.value)}
                className={`${inputCls} mt-1`}
              >
                {calendars.map((cal) => (
                  <option key={cal.href} value={cal.href}>
                    {cal.displayName}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-xs font-medium text-[var(--text-muted)]">
              Date
              <input type="date" value={date} onChange={(e) => setDate(e.target.value)} required className={`${inputCls} mt-1`} />
            </label>
            <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2">
              <label className="block text-xs font-medium text-[var(--text-muted)]">
                Starts
                <input type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} required className={`${inputCls} mt-1`} />
              </label>
              <label className="block text-xs font-medium text-[var(--text-muted)]">
                Ends
                <input type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} required className={`${inputCls} mt-1`} />
              </label>
            </div>
            <input value={location} onChange={(e) => setLocation(e.target.value)} placeholder="Location" className={inputCls} />
            <textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Notes" rows={3} className={inputCls} />
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => setNewOpen(false)} className="min-h-11 rounded-lg px-3 text-sm font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none">
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving || !title.trim() || !calendarHref}
                className="flex min-h-11 items-center gap-2 rounded-lg bg-[var(--accent)] px-4 text-sm font-semibold text-white transition-colors hover:bg-[var(--accent-hover)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none disabled:opacity-50"
              >
                {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                Create event
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
