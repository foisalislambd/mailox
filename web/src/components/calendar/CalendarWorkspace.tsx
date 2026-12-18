import { useMemo, useState } from "react";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  MapPin,
  Plus,
  Repeat,
  Trash2,
  Users,
  X,
} from "lucide-react";
import type { MailoxStore } from "../../lib/useMailoxData";
import type { CalendarEvent } from "../../types/api";

type ViewMode = "month" | "week" | "day";
type CalName = "Personal" | "Work" | "Team";

const CAL_META: Record<CalName, { color: CalendarEvent["color"]; dot: string; pill: string }> = {
  Work: {
    color: "indigo",
    dot: "bg-indigo-600",
    pill: "bg-indigo-100/90 text-indigo-900 border-indigo-300/80 dark:bg-indigo-500/20 dark:text-indigo-200 dark:border-indigo-500/35",
  },
  Team: {
    color: "emerald",
    dot: "bg-emerald-600",
    pill: "bg-emerald-100/90 text-emerald-900 border-emerald-300/80 dark:bg-emerald-500/20 dark:text-emerald-200 dark:border-emerald-500/35",
  },
  Personal: {
    color: "amber",
    dot: "bg-amber-600",
    pill: "bg-amber-100/90 text-amber-950 border-amber-300/80 dark:bg-amber-500/20 dark:text-amber-200 dark:border-amber-500/35",
  },
};

const TODAY_ISO = "2026-12-18";

function toIso(year: number, monthIndex: number, day: number): string {
  const m = String(monthIndex + 1).padStart(2, "0");
  const d = String(day).padStart(2, "0");
  return `${year}-${m}-${d}`;
}

export function CalendarWorkspace({ store }: { store: MailoxStore }) {
  const [viewMode, setViewMode] = useState<ViewMode>("month");
  const [year, setYear] = useState(2026);
  const [month, setMonth] = useState(11); // December (0-indexed)
  const [selectedDate, setSelectedDate] = useState(TODAY_ISO);
  const [enabledCalendars, setEnabledCalendars] = useState<Record<CalName, boolean>>({
    Personal: true,
    Work: true,
    Team: true,
  });
  const [selectedEvent, setSelectedEvent] = useState<CalendarEvent | null>(null);
  const [newModalOpen, setNewModalOpen] = useState(false);
  const [copiedCaldav, setCopiedCaldav] = useState(false);

  // New event form state
  const [title, setTitle] = useState("");
  const [date, setDate] = useState(TODAY_ISO);
  const [startTime, setStartTime] = useState("10:00");
  const [endTime, setEndTime] = useState("11:00");
  const [location, setLocation] = useState("");
  const [calendar, setCalendar] = useState<CalName>("Work");
  const [notes, setNotes] = useState("");

  const visibleEvents = useMemo(
    () => store.events.filter((e) => enabledCalendars[e.calendar]),
    [store.events, enabledCalendars]
  );

  const monthLabel = useMemo(
    () => new Date(year, month, 1).toLocaleDateString("en-US", { month: "long", year: "numeric" }),
    [year, month]
  );

  // Build 35 or 42 day cells for Month grid
  const monthCells = useMemo(() => {
    const firstDay = new Date(year, month, 1).getDay(); // 0=Sun
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const prevMonthDays = new Date(year, month, 0).getDate();
    const cells: { iso: string; day: number; inMonth: boolean }[] = [];

    for (let i = firstDay - 1; i >= 0; i--) {
      const d = prevMonthDays - i;
      const pm = month === 0 ? 11 : month - 1;
      const py = month === 0 ? year - 1 : year;
      cells.push({ iso: toIso(py, pm, d), day: d, inMonth: false });
    }
    for (let d = 1; d <= daysInMonth; d++) {
      cells.push({ iso: toIso(year, month, d), day: d, inMonth: true });
    }
    while (cells.length % 7 !== 0) {
      const d = cells.length - (firstDay + daysInMonth) + 1;
      const nm = month === 11 ? 0 : month + 1;
      const ny = month === 11 ? year + 1 : year;
      cells.push({ iso: toIso(ny, nm, d), day: d, inMonth: false });
    }
    return cells;
  }, [year, month]);

  // Week days around selectedDate
  const weekDays = useMemo(() => {
    const base = new Date(`${selectedDate}T00:00:00`);
    const start = new Date(base);
    start.setDate(base.getDate() - base.getDay());
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(start);
      d.setDate(start.getDate() + i);
      return {
        iso: toIso(d.getFullYear(), d.getMonth(), d.getDate()),
        label: d.toLocaleDateString("en-US", { weekday: "short" }),
        day: d.getDate(),
      };
    });
  }, [selectedDate]);

  const hours = Array.from({ length: 13 }, (_, i) => i + 8); // 08:00..20:00

  const stepMonth = (delta: number) => {
    const d = new Date(year, month + delta, 1);
    setYear(d.getFullYear());
    setMonth(d.getMonth());
  };

  const openCreateOnDate = (iso: string) => {
    setDate(iso);
    setSelectedDate(iso);
    setTitle("");
    setLocation("");
    setNotes("");
    setNewModalOpen(true);
  };

  const handleCreateEvent = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    const ev: CalendarEvent = {
      id: `ev-${Date.now()}`,
      title: title.trim(),
      date,
      startTime,
      endTime,
      location: location.trim() || "Online",
      calendar,
      color: CAL_META[calendar].color,
      attendees: ["foisal@foisal.org"],
      notes: notes.trim(),
    };
    store.setEvents((prev) => [...prev, ev]);
    store.notify(`Added "${ev.title}" to ${calendar} (CalDAV)`, "success");
    setNewModalOpen(false);
  };

  const handleDeleteEvent = (id: string) => {
    store.setEvents((prev) => prev.filter((e) => e.id !== id));
    setSelectedEvent(null);
    store.notify("Event removed from CalDAV calendar", "info");
  };

  return (
    <div className="relative flex h-full w-full overflow-hidden bg-[var(--bg-canvas)]">
      {/* Left Calendar Sidebar (244px) */}
      <aside className="flex w-[244px] shrink-0 flex-col border-r border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3.5">
        <button
          type="button"
          onClick={() => openCreateOnDate(selectedDate)}
          className="flex w-full items-center justify-center gap-2 rounded-lg bg-[var(--accent)] px-3.5 py-2 text-sm font-medium text-white shadow-xs transition hover:bg-[var(--accent-hover)]"
        >
          <Plus className="h-4 w-4" />
          New Event
        </button>

        {/* Mini Month Picker */}
        <div className="mt-5">
          <div className="mb-2 flex items-center justify-between px-1">
            <span className="text-xs font-semibold text-[var(--text-primary)]">{monthLabel}</span>
            <div className="flex items-center gap-0.5">
              <button
                type="button"
                onClick={() => stepMonth(-1)}
                className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => stepMonth(1)}
                className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
          <div className="grid grid-cols-7 text-center text-[10px] font-medium text-[var(--text-muted)]">
            {["S", "M", "T", "W", "T", "F", "S"].map((d, i) => (
              <div key={i} className="py-1">
                {d}
              </div>
            ))}
          </div>
          <div className="grid grid-cols-7 gap-y-0.5 text-center">
            {monthCells.map((c) => {
              const isToday = c.iso === TODAY_ISO;
              const isSelected = c.iso === selectedDate;
              const hasEvents = visibleEvents.some((e) => e.date === c.iso);
              return (
                <button
                  key={c.iso}
                  type="button"
                  onClick={() => setSelectedDate(c.iso)}
                  className={`relative mx-auto flex h-7 w-7 items-center justify-center rounded-full text-[11px] tabular-nums transition ${
                    isToday
                      ? "bg-[var(--accent)] font-semibold text-white"
                      : isSelected
                      ? "bg-[var(--accent-soft)] font-semibold text-[var(--accent-text)]"
                      : c.inMonth
                      ? "text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                      : "text-[var(--text-muted)]/50"
                  }`}
                >
                  {c.day}
                  {hasEvents && !isToday && (
                    <span className="absolute bottom-0.5 h-1 w-1 rounded-full bg-[var(--accent)]" />
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* CalDAV Calendar Toggles */}
        <div className="mt-6 flex-1">
          <div className="mb-2 px-1 text-[11px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
            Calendars
          </div>
          <div className="space-y-1">
            {(["Personal", "Work", "Team"] as CalName[]).map((name) => {
              const on = enabledCalendars[name];
              const count = store.events.filter((e) => e.calendar === name).length;
              return (
                <button
                  key={name}
                  type="button"
                  onClick={() =>
                    setEnabledCalendars((prev) => ({ ...prev, [name]: !prev[name] }))
                  }
                  className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                >
                  <span className="flex items-center gap-2.5">
                    <span
                      className={`flex h-3.5 w-3.5 items-center justify-center rounded border transition ${
                        on
                          ? `${CAL_META[name].dot} border-transparent text-white`
                          : "border-[var(--border-strong)] bg-transparent"
                      }`}
                    >
                      {on && <Check className="h-2.5 w-2.5" strokeWidth={3} />}
                    </span>
                    <span>{name}</span>
                  </span>
                  <span className="font-mono text-[11px] text-[var(--text-muted)]">{count}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* CalDAV Sync Box */}
        <div className="flex items-center justify-between rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2.5">
          <span className="text-xs font-semibold text-[var(--text-secondary)]">CalDAV Sync</span>
          <button
            type="button"
            onClick={() => {
              navigator.clipboard?.writeText("https://mail.foisal.org/dav/");
              setCopiedCaldav(true);
              setTimeout(() => setCopiedCaldav(false), 1600);
            }}
            className="inline-flex items-center gap-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
          >
            {copiedCaldav ? (
              <>
                <Check className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                Copied
              </>
            ) : (
              <>
                <Copy className="h-3 w-3" />
                Copy URL
              </>
            )}
          </button>
        </div>
      </aside>

      {/* Main Calendar Grid */}
      <main className="flex min-w-0 flex-1 flex-col bg-[var(--bg-surface)]">
        {/* Top Bar */}
        <header className="flex h-13 shrink-0 items-center justify-between border-b border-[var(--border-hairline)] px-5">
          <div className="flex items-center gap-3">
            <h1 className="text-base font-semibold tracking-tight text-[var(--text-primary)]">
              {monthLabel}
            </h1>
            <div className="flex items-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-0.5">
              <button
                type="button"
                onClick={() => stepMonth(-1)}
                className="rounded-md p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setYear(2026);
                  setMonth(11);
                  setSelectedDate(TODAY_ISO);
                }}
                className="px-2.5 text-xs font-medium text-[var(--text-primary)] hover:text-[var(--accent)]"
              >
                Today
              </button>
              <button
                type="button"
                onClick={() => stepMonth(1)}
                className="rounded-md p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="flex items-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-0.5 text-xs font-medium">
            {(["month", "week", "day"] as ViewMode[]).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setViewMode(m)}
                className={`rounded-md px-3 py-1 capitalize transition ${
                  viewMode === m
                    ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                {m}
              </button>
            ))}
          </div>
        </header>

        {/* MONTH VIEW */}
        {viewMode === "month" && (
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="grid grid-cols-7 border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)]">
              {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
                <div
                  key={d}
                  className="px-3 py-2 text-[11.5px] font-semibold tracking-wider text-[var(--text-secondary)] uppercase"
                >
                  {d}
                </div>
              ))}
            </div>
            <div
              className="grid flex-1 grid-cols-7 divide-x divide-y divide-[var(--border-hairline)] overflow-y-auto"
              style={{ gridAutoRows: "minmax(112px, 1fr)" }}
            >
              {monthCells.map((cell) => {
                const dayEvents = visibleEvents
                  .filter((e) => e.date === cell.iso)
                  .sort((a, b) => a.startTime.localeCompare(b.startTime));
                const isToday = cell.iso === TODAY_ISO;
                return (
                  <div
                    key={cell.iso}
                    onClick={() => openCreateOnDate(cell.iso)}
                    className={`group flex cursor-pointer flex-col p-2 transition-colors hover:bg-[var(--bg-hover)]/45 ${
                      cell.inMonth ? "" : "bg-[var(--bg-canvas)]/60"
                    }`}
                  >
                    <div className="mb-1.5 flex items-center justify-between">
                      <span
                        className={`flex h-6 w-6 items-center justify-center rounded-full text-xs tabular-nums ${
                          isToday
                            ? "bg-[var(--accent)] font-semibold text-white"
                            : cell.inMonth
                            ? "font-medium text-[var(--text-primary)]"
                            : "text-[var(--text-muted)]/60"
                        }`}
                      >
                        {cell.day}
                      </span>
                      <span className="text-[10px] text-[var(--text-muted)] opacity-0 transition group-hover:opacity-100">
                        + Add
                      </span>
                    </div>

                    <div className="space-y-1">
                      {dayEvents.map((ev) => (
                        <button
                          key={ev.id}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedEvent(ev);
                          }}
                          className={`flex w-full items-center gap-1.5 truncate rounded-md border px-2 py-1 text-left text-[11.5px] font-semibold transition hover:brightness-95 ${CAL_META[ev.calendar].pill}`}
                        >
                          <span className="shrink-0 font-mono text-[10.5px] font-medium opacity-85">
                            {ev.startTime}
                          </span>
                          <span className="truncate">{ev.title}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* WEEK / DAY TIME GRID VIEW */}
        {(viewMode === "week" || viewMode === "day") && (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <div
              className="grid border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)]"
              style={{
                gridTemplateColumns:
                  viewMode === "week" ? "64px repeat(7, minmax(0, 1fr))" : "64px minmax(0, 1fr)",
              }}
            >
              <div className="py-2.5 text-center font-mono text-[10px] text-[var(--text-muted)]">
                UTC+6
              </div>
              {(viewMode === "week"
                ? weekDays
                : weekDays.filter((d) => d.iso === selectedDate)
              ).map((d) => (
                <div
                  key={d.iso}
                  className="border-l border-[var(--border-hairline)] px-3 py-2 text-center"
                >
                  <div className="text-[11px] font-medium text-[var(--text-muted)]">{d.label}</div>
                  <div
                    className={`mx-auto mt-0.5 flex h-7 w-7 items-center justify-center rounded-full text-sm font-semibold tabular-nums ${
                      d.iso === TODAY_ISO
                        ? "bg-[var(--accent)] text-white"
                        : "text-[var(--text-primary)]"
                    }`}
                  >
                    {d.day}
                  </div>
                </div>
              ))}
            </div>

            <div className="flex-1 overflow-y-auto">
              {hours.map((h) => {
                const hh = String(h).padStart(2, "0");
                const cols =
                  viewMode === "week"
                    ? weekDays
                    : weekDays.filter((d) => d.iso === selectedDate);
                return (
                  <div
                    key={h}
                    className="grid min-h-[60px] border-b border-[var(--border-hairline)]"
                    style={{
                      gridTemplateColumns:
                        viewMode === "week"
                          ? "64px repeat(7, minmax(0, 1fr))"
                          : "64px minmax(0, 1fr)",
                    }}
                  >
                    <div className="pr-2.5 pt-1 text-right font-mono text-[11px] text-[var(--text-muted)]">
                      {hh}:00
                    </div>
                    {cols.map((col) => {
                      const slotEvents = visibleEvents.filter(
                        (e) => e.date === col.iso && e.startTime.startsWith(`${hh}:`)
                      );
                      return (
                        <div
                          key={col.iso}
                          onClick={() => openCreateOnDate(col.iso)}
                          className="cursor-pointer border-l border-[var(--border-hairline)] p-1 hover:bg-[var(--bg-hover)]/40"
                        >
                          {slotEvents.map((ev) => (
                            <button
                              key={ev.id}
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedEvent(ev);
                              }}
                              className={`mb-1 block w-full rounded-md border px-2 py-1 text-left text-xs font-medium ${CAL_META[ev.calendar].pill}`}
                            >
                              <div className="truncate font-semibold">{ev.title}</div>
                              <div className="font-mono text-[10px] opacity-80">
                                {ev.startTime}–{ev.endTime} · {ev.location}
                              </div>
                            </button>
                          ))}
                        </div>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </main>

      {/* Event Detail Popover Modal */}
      {selectedEvent && (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center bg-black/30 p-4 backdrop-blur-[1px]"
          onClick={() => setSelectedEvent(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2">
                <span className={`h-2.5 w-2.5 rounded-full ${CAL_META[selectedEvent.calendar].dot}`} />
                <span className="text-xs font-medium text-[var(--text-secondary)]">
                  {selectedEvent.calendar} Calendar
                </span>
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => handleDeleteEvent(selectedEvent.id)}
                  className="rounded-md p-1.5 text-[var(--text-muted)] hover:bg-rose-500/10 hover:text-rose-600"
                  title="Delete event"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedEvent(null)}
                  className="rounded-md p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <h2 className="mt-2 text-lg font-semibold text-[var(--text-primary)]">
              {selectedEvent.title}
            </h2>

            <div className="mt-4 space-y-2.5 text-xs text-[var(--text-secondary)]">
              <div className="flex items-center gap-2.5">
                <Clock className="h-4 w-4 text-[var(--text-muted)]" />
                <span className="font-mono">
                  {selectedEvent.date} · {selectedEvent.startTime} – {selectedEvent.endTime} (UTC+6)
                </span>
              </div>
              {selectedEvent.location && (
                <div className="flex items-center gap-2.5">
                  <MapPin className="h-4 w-4 text-[var(--text-muted)]" />
                  <span>{selectedEvent.location}</span>
                </div>
              )}
              {selectedEvent.recurrence && (
                <div className="flex items-center gap-2.5">
                  <Repeat className="h-4 w-4 text-[var(--text-muted)]" />
                  <span>{selectedEvent.recurrence}</span>
                </div>
              )}
              {selectedEvent.attendees.length > 0 && (
                <div className="flex items-start gap-2.5">
                  <Users className="mt-0.5 h-4 w-4 text-[var(--text-muted)]" />
                  <div className="flex flex-wrap gap-1.5">
                    {selectedEvent.attendees.map((a) => (
                      <span
                        key={a}
                        className="rounded-md bg-[var(--bg-subtle)] px-2 py-0.5 font-mono text-[11px] text-[var(--text-primary)]"
                      >
                        {a}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {selectedEvent.notes && (
              <p className="mt-4 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3 text-xs leading-relaxed text-[var(--text-secondary)]">
                {selectedEvent.notes}
              </p>
            )}
          </div>
        </div>
      )}

      {/* + New Event Modal */}
      {newModalOpen && (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center bg-black/30 p-4 backdrop-blur-[1px]"
          onClick={() => setNewModalOpen(false)}
        >
          <form
            onSubmit={handleCreateEvent}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 shadow-2xl"
          >
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">New CalDAV Event</h2>
              <button
                type="button"
                onClick={() => setNewModalOpen(false)}
                className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="mb-1 block font-medium text-[var(--text-secondary)]">Title</label>
                <input
                  required
                  autoFocus
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Team standup, DNS rollover..."
                  className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
                />
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="mb-1 block font-medium text-[var(--text-secondary)]">Date</label>
                  <input
                    type="date"
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                    className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 py-2 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-[var(--text-secondary)]">Start</label>
                  <input
                    type="time"
                    value={startTime}
                    onChange={(e) => setStartTime(e.target.value)}
                    className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 py-2 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-[var(--text-secondary)]">End</label>
                  <input
                    type="time"
                    value={endTime}
                    onChange={(e) => setEndTime(e.target.value)}
                    className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 py-2 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="mb-1 block font-medium text-[var(--text-secondary)]">Calendar</label>
                  <select
                    value={calendar}
                    onChange={(e) => setCalendar(e.target.value as CalName)}
                    className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 py-2 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
                  >
                    <option value="Work">Work</option>
                    <option value="Team">Team</option>
                    <option value="Personal">Personal</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block font-medium text-[var(--text-secondary)]">Location</label>
                  <input
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                    placeholder="Jitsi / Office"
                    className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 py-2 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block font-medium text-[var(--text-secondary)]">Notes</label>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
                />
              </div>
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setNewModalOpen(false)}
                className="rounded-lg border border-[var(--border-hairline)] px-3.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-[var(--accent)] px-4 py-1.5 text-xs font-medium text-white hover:bg-[var(--accent-hover)]"
              >
                Save Event
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
