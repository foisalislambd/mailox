import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
import { Skeleton, useConfirm } from "../shared";

type ViewMode = "month" | "week" | "day";

const COLORS = [
  "bg-[var(--accent)]",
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

export interface QuickEvent {
  title: string;
  start: Date;
  end: Date;
  location: string;
}

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

function to24(hour: number, meridiem?: string): number {
  if (!meridiem) return hour;
  const pm = meridiem.toLowerCase() === "pm";
  if (pm && hour < 12) return hour + 12;
  if (!pm && hour === 12) return 0;
  return hour;
}

/**
 * Parse a one-line event: "Dentist tomorrow 3pm", "Lunch Fri 12:30-13:30",
 * "Call 2026-12-30 10:00 for 30m", "Team sync Dec 30 9am @ Office".
 * Defaults: selected day, next hour (or 9:00), 1 hour long.
 */
export function parseQuickAdd(raw: string, baseDay: Date): QuickEvent | null {
  let text = ` ${raw.trim()} `;
  if (!text.trim()) return null;
  let location = "";
  const at = text.match(/\s@\s(.+)$/);
  if (at) {
    location = at[1].trim();
    text = text.slice(0, at.index) + " ";
  }
  let durationMin = 60;
  const dur = text.match(/\bfor\s+(\d+)\s*(m|min|mins|minutes|h|hr|hrs|hours?)\b/i);
  if (dur) {
    durationMin = Number(dur[1]) * (dur[2].toLowerCase().startsWith("h") ? 60 : 1);
    text = text.replace(dur[0], " ");
  }
  let day: Date | null = null;
  const today = new Date();
  const setDay = (d: Date) => {
    day = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  };
  if (/\btoday\b/i.test(text)) {
    setDay(today);
    text = text.replace(/\btoday\b/i, " ");
  } else if (/\btomorrow\b/i.test(text)) {
    setDay(addDays(today, 1));
    text = text.replace(/\btomorrow\b/i, " ");
  } else {
    const iso = text.match(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/);
    const md = text.match(
      /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+(\d{1,2})(?:st|nd|rd|th)?\b/i,
    );
    const dm = text.match(
      /\b(\d{1,2})(?:st|nd|rd|th)?\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/i,
    );
    const wd = text.match(
      /\b(next\s+)?(sun|mon|tue|tues|wed|thu|thur|thurs|fri|sat)(?:day)?\b/i,
    );
    if (iso) {
      day = new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
      text = text.replace(iso[0], " ");
    } else if (md || dm) {
      const month = MONTHS.indexOf((md ? md[1] : dm![2]).toLowerCase());
      const date = Number(md ? md[2] : dm![1]);
      day = new Date(today.getFullYear(), month, date);
      if (day.getTime() < new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime())
        day = new Date(today.getFullYear() + 1, month, date);
      text = text.replace((md ?? dm)![0], " ");
    } else if (wd) {
      const target = WEEKDAYS.findIndex((w) => w.startsWith(wd[2].toLowerCase().slice(0, 3)));
      let delta = (target - today.getDay() + 7) % 7;
      if (wd[1] && delta === 0) delta = 7;
      setDay(addDays(today, delta));
      text = text.replace(wd[0], " ");
    }
  }
  let startMin: number | null = null;
  let endMin: number | null = null;
  const range = text.match(
    /\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*[-\u2013]\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/i,
  );
  const single = text.match(/\b(\d{1,2}):(\d{2})\s*(am|pm)?\b/i) ??
    text.match(/\b(\d{1,2})\s*(am|pm)\b/i);
  if (range && (range[2] || range[3] || range[5] || range[6])) {
    const endMer = range[6] ?? range[3];
    startMin = to24(Number(range[1]), range[3] ?? endMer) * 60 + Number(range[2] ?? 0);
    endMin = to24(Number(range[4]), endMer) * 60 + Number(range[5] ?? 0);
    if (endMin <= startMin) endMin += 12 * 60;
    text = text.replace(range[0], " ");
  } else if (single) {
    const hasMinutes = single[0].includes(":");
    startMin =
      to24(Number(single[1]), hasMinutes ? single[3] : single[2]) * 60 +
      (hasMinutes ? Number(single[2]) : 0);
    text = text.replace(single[0], " ");
  }
  const title = text.replace(/\s+/g, " ").replace(/\s+(at|on)$/i, "").trim();
  if (!title) return null;
  const base = day ?? new Date(baseDay.getFullYear(), baseDay.getMonth(), baseDay.getDate());
  if (startMin === null) {
    startMin = sameDay(base, today) ? Math.min(23, today.getHours() + 1) * 60 : 9 * 60;
  }
  const start = new Date(base.getFullYear(), base.getMonth(), base.getDate(), 0, startMin);
  const end = new Date(
    base.getFullYear(),
    base.getMonth(),
    base.getDate(),
    0,
    endMin ?? startMin + durationMin,
  );
  return { title, start, end, location };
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
        className="flex h-9 w-9 items-center justify-center rounded-full text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none"
      >
        <Info aria-hidden className="h-3.5 w-3.5" />
      </button>
      <span
        role="tooltip"
        className={`pointer-events-none absolute z-40 hidden w-56 max-w-[80vw] ${side === "top" ? "bottom-full mb-0.5" : "top-full mt-0.5"} rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-2 text-left text-[11px] leading-snug font-normal whitespace-normal text-[var(--text-secondary)] shadow-sm group-hover:block group-focus-within:block ${align === "right" ? "right-0" : "left-0"}`}
      >
        {label}
      </span>
    </span>
  );
}

/** Escape to close, Tab trapped inside, initial focus, focus restored. */
function useDialog(open: boolean, onClose: () => void) {
  const ref = useRef<HTMLDivElement | HTMLFormElement | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    const node = ref.current;
    const focusables = () =>
      Array.from(
        node?.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
        ) ?? [],
      ).filter((el) => el.offsetParent !== null || el === document.activeElement);
    (node?.querySelector<HTMLElement>("[data-autofocus]") ?? focusables()[0])?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        closeRef.current();
      } else if (e.key === "Tab") {
        const items = focusables();
        if (items.length === 0) return;
        const first = items[0];
        const last = items[items.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      prev?.focus?.();
    };
  }, [open ]);
  return ref;
}

export function CalendarWorkspace({ store }: { store: MailoxStore }) {
  const confirm = useConfirm();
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
  const [refreshing, setRefreshing] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const hasLoadedRef = useRef(false);
  const monthGridRef = useRef<HTMLDivElement>(null);

  const [newOpen, setNewOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [title, setTitle] = useState("");
  const [date, setDate] = useState(dateInputValue(today));
  const [startTime, setStartTime] = useState("09:00");
  const [endTime, setEndTime] = useState("10:00");
  const [location, setLocation] = useState("");
  const [notes, setNotes] = useState("");
  const [calendarHref, setCalendarHref] = useState("");
  const [quickText, setQuickText] = useState("");
  const [quickSaving, setQuickSaving] = useState(false);
  const [showMore, setShowMore] = useState(false);
  const quickInputRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    // Refresh must not unmount the workspace (focus/scroll/modal loss).
    if (!hasLoadedRef.current) setLoading(true);
    else setRefreshing(true);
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
      setError(e instanceof Error ? e.message : "Could not load calendar.");
    } finally {
      hasLoadedRef.current = true;
      setLoading(false);
      setRefreshing(false);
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
    (day: Date) => {
      const dayStart = new Date(day.getFullYear(), day.getMonth(), day.getDate()).getTime();
      const dayEnd = dayStart + 24 * 60 * 60 * 1000;
      return visibleEvents.filter((e) => {
        if (!e.end || e.end.getTime() <= e.start.getTime()) return sameDay(e.start, day);
        // iCal DTEND is exclusive (all-day and timed alike).
        return e.start.getTime() < dayEnd && e.end.getTime() > dayStart;
      });
    },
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

  const putEvent = async (input: {
    title: string;
    start: Date;
    end: Date;
    location: string;
    description: string;
  }) => {
    const uid = newUid("event");
    const href = `${calendarHref.replace(/\/?$/, "/")}${uid.split("@")[0]}.ics`;
    await davRequest("PUT", href, {
      body: buildVEvent({ uid, ...input }),
      contentType: "text/calendar; charset=utf-8",
    });
  };

  const quickParsed = quickText.trim() ? parseQuickAdd(quickText, selectedDate) : null;

  const createQuick = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (!quickParsed || !calendarHref || quickSaving) return;
    setQuickSaving(true);
    try {
      await putEvent({ ...quickParsed, description: "" });
      setQuickText("");
      setCursor(quickParsed.start);
      setSelectedDate(quickParsed.start);
      notify(`Added “${quickParsed.title}”`, "success");
      await load();
      quickInputRef.current?.focus();
    } catch (e) {
      notify(e instanceof Error ? e.message : "Could not create event.", "error");
    } finally {
      setQuickSaving(false);
    }
  };

  const createEvent = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (!title.trim() || !calendarHref) return;
    const start = new Date(`${date}T${startTime}:00`);
    const end = new Date(`${date}T${endTime}:00`);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
      setFormError("End time must be after start time.");
      return;
    }
    setFormError(null);
    setSaving(true);
    try {
      await putEvent({
        title: title.trim(),
        start,
        end,
        location: location.trim(),
        description: notes.trim(),
      });
      setNewOpen(false);
      setTitle("");
      setLocation("");
      setNotes("");
      // Show the day the event landed on, even if it was created elsewhere.
      setCursor(start);
      setSelectedDate(start);
      notify("Event created", "success");
      await load();
    } catch (e) {
      notify(e instanceof Error ? e.message : "Could not create event.", "error");
    } finally {
      setSaving(false);
    }
  };

  const deleteEvent = async (event: DavEvent) => {
    if (!(await confirm({ title: `Delete event “${event.title}”?`, confirmLabel: "Delete", danger: true }))) return;
    try {
      await davRequest("DELETE", event.href);
      setSelectedEvent(null);
      notify("Event deleted", "success");
      await load();
    } catch (e) {
      notify(e instanceof Error ? e.message : "Could not delete event.", "error");
    }
  };

  const openNewEvent = (day: Date) => {
    setDate(dateInputValue(day));
    setFormError(null);
    setShowMore(Boolean(location.trim() || notes.trim()));
    setNewOpen(true);
  };
  const closeNewEvent = async () => {
    if (
      (title.trim() || location.trim() || notes.trim()) &&
      !(await confirm({ title: "Discard this event?", confirmLabel: "Discard", danger: true }))
    )
      return;
    setNewOpen(false);
  };
  const detailDialogRef = useDialog(selectedEvent !== null, () => setSelectedEvent(null));
  const newDialogRef = useDialog(newOpen, closeNewEvent);

  // Shortcuts: t today, m/w/d views, n new event, ←/→ previous/next.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || newOpen || selectedEvent) return;
      const t = e.target as HTMLElement | null;
      if (
        t &&
        (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)
      )
        return;
      if (e.key === "t") goToday();
      else if (e.key === "m") setViewMode("month");
      else if (e.key === "w") setViewMode("week");
      else if (e.key === "d") setViewMode("day");
      else if (e.key === "n" && calendars.length > 0) openNewEvent(selectedDate);
      else if (e.key === "ArrowLeft" && t?.tagName !== "BUTTON") move(-1);
      else if (e.key === "ArrowRight" && t?.tagName !== "BUTTON") move(1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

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
    "min-h-10 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-2 text-base text-[var(--text-primary)] transition-colors outline-none placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--ring)] sm:text-[13px]";
  const iconBtn =
    "flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none";

  if (loading) {
    return (
      <div role="status" aria-busy="true" aria-label="Loading calendar" className="flex h-full w-full overflow-hidden bg-[var(--bg-canvas)]">
        <span className="sr-only">Loading calendar…</span>
        <div aria-hidden="true" className="hidden w-52 shrink-0 flex-col gap-1.5 border-r border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2.5 lg:flex">
          <Skeleton className="mb-2 h-10 w-full" />
          <Skeleton className="h-3 w-20" />
          {Array.from({ length: 3 }, (_, i) => (
            <Skeleton key={i} className="h-9 w-full" />
          ))}
        </div>
        <div className="flex min-w-0 flex-1 flex-col">
          <div aria-hidden="true" className="flex items-center gap-2 border-b border-[var(--border-hairline)] px-3 py-2.5">
            <Skeleton className="h-6 w-44 max-w-full" />
            <Skeleton className="ml-auto h-9 w-16" />
            <Skeleton className="h-9 w-40 max-w-full" />
          </div>
          <div aria-hidden="true" className="border-b border-[var(--border-hairline)] px-3 py-2">
            <Skeleton className="h-10 w-full" />
          </div>
          <div aria-hidden="true" className="grid flex-1 grid-cols-7 gap-1 p-2 sm:p-3">
            {Array.from({ length: 35 }, (_, i) => (
              <Skeleton key={i} className="min-h-12 w-full sm:min-h-16" />
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (who && !who.mailbox) {
    return (
      <div className="flex h-full items-center justify-center p-6">
        <div className="max-w-md space-y-2 text-center">
          <CalendarDays className="mx-auto h-6 w-6 text-[var(--text-muted)]" />
          <p className="flex items-center justify-center gap-1 text-sm font-semibold text-[var(--text-primary)]">
            No mailbox
            <InfoTip label="This account has no mailbox or calendar. Sign in with a mailbox account to use the calendar." />
          </p>
          <p className="font-mono text-xs break-all text-[var(--text-secondary)]">
            {who.username}
            {who.isAdmin ? " (admin)" : ""}
          </p>
          {who.isAdmin && (
            <p className="pt-2">
              <a href="/admin/mailboxes" className="mx-btn mx-btn-primary">
                Open mailboxes
              </a>
            </p>
          )}
        </div>
      </div>
    );
  }

  const dayEventList = (day: Date, compactEmpty = false) => {
    const list = eventsOn(day);
    if (list.length === 0) {
      if (compactEmpty)
        return (
          <button
            onClick={() => openNewEvent(day)}
            disabled={calendars.length === 0}
            aria-label={`Add event on ${day.toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" })}`}
            className="flex min-h-10 w-full items-center gap-1 rounded-lg px-2 text-xs font-medium text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none disabled:opacity-50 sm:min-h-9"
          >
            <Plus aria-hidden className="h-3.5 w-3.5" /> Add
          </button>
        );
      return (
        <div className="py-2">
          <p className="text-sm text-[var(--text-muted)]">No events.</p>
          <button
            onClick={() => openNewEvent(day)}
            disabled={calendars.length === 0}
            title={calendars.length === 0 ? "Create a calendar first" : undefined}
            className="mt-2 flex min-h-10 items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 text-xs font-semibold text-white transition-colors hover:bg-[var(--accent-hover)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none disabled:opacity-50"
          >
            <Plus aria-hidden className="h-3.5 w-3.5" /> Add event
          </button>
        </div>
      );
    }
    return (
      <ul className="space-y-1.5">
        {list.map((e) => (
          <li key={e.href}>
            <button
              onClick={() => setSelectedEvent(e)}
              aria-label={`${e.title}, ${e.allDay ? "all day" : `${timeLabel(e.start)}${e.end && sameDay(e.start, e.end) ? ` to ${timeLabel(e.end)}` : ""}`}${e.location ? `, ${e.location}` : ""}`}
              className="min-h-10 w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-2 text-left transition-colors hover:bg-[var(--bg-hover)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none"
            >
              <span className="flex items-center gap-2">
                <span aria-hidden className={`h-2.5 w-2.5 shrink-0 rounded-full ${colorFor(e.calendarHref)}`} />
                <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-[var(--text-primary)]">
                  {e.title}
                </span>
                <span aria-hidden className="shrink-0 text-xs text-[var(--text-muted)] tabular-nums">
                  {e.allDay
                    ? "All day"
                    : `${timeLabel(e.start)}${e.end && sameDay(e.start, e.end) ? `–${timeLabel(e.end)}` : ""}`}
                </span>
              </span>
              {e.location && (
                <span className="mt-0.5 flex items-center gap-1 pl-4 text-xs text-[var(--text-muted)]">
                  <MapPin aria-hidden className="h-3 w-3 shrink-0" /> <span className="min-w-0 truncate">{e.location}</span>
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
      <aside className="hidden w-52 shrink-0 flex-col border-r border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2.5 lg:flex">
        <button
          onClick={() => openNewEvent(selectedDate)}
          disabled={calendars.length === 0}
          className="mb-2.5 flex min-h-10 items-center justify-center gap-2 rounded-lg bg-[var(--accent)] px-3 text-[13px] font-semibold text-white transition-colors hover:bg-[var(--accent-hover)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none disabled:opacity-50"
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
              className="flex min-h-10 cursor-pointer items-center gap-2 rounded-lg px-2 text-[13px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-within:ring-2 focus-within:ring-[var(--accent)]"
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
          {calendars.length === 0 && !error && !needsDefaultCalendar && (
            <p className="px-2 py-2 text-xs text-[var(--text-muted)]">No calendars yet.</p>
          )}
        </div>

        {needsDefaultCalendar && !error && (
          <button
            onClick={() => void createDefault()}
            disabled={creatingDefault}
            className="mt-2 flex min-h-10 items-center justify-center gap-2 rounded-lg border border-[var(--border-hairline)] px-3 text-[13px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none disabled:opacity-50"
          >
            {creatingDefault && <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" />}
            Create calendar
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
          {copied && (
            <p role="status" className="px-1 text-[11px] text-emerald-600 dark:text-emerald-400">
              Copied
            </p>
          )}
        </div>
      </aside>

      <section className="flex min-w-0 flex-1 flex-col">
        <header className="flex flex-wrap items-center gap-1.5 border-b border-[var(--border-hairline)] px-3 py-1.5 sm:px-3.5">
          <h2 className="order-first w-full min-w-0 truncate text-[15px] font-semibold text-[var(--text-primary)] sm:order-none sm:w-auto sm:flex-1">
            {headerLabel}
          </h2>
          <button onClick={goToday} title="Today (t)" className="min-h-10 rounded-lg border border-[var(--border-hairline)] px-2.5 text-xs font-medium sm:min-h-9 text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none">
            Today
          </button>
          <button onClick={() => move(-1)} className={iconBtn} aria-label={`Previous ${viewMode}`} title={`Previous ${viewMode}`}>
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button onClick={() => move(1)} className={iconBtn} aria-label={`Next ${viewMode}`} title={`Next ${viewMode}`}>
            <ChevronRight className="h-4 w-4" />
          </button>
          <div role="group" aria-label="Calendar view" className="flex gap-1">
            {(["month", "week", "day"] as ViewMode[]).map((mode) => (
              <button
                key={mode}
                onClick={() => setViewMode(mode)}
                aria-pressed={viewMode === mode}
                title={`${mode} view (${mode[0]})`} className={`min-h-10 rounded-lg px-3 text-xs font-medium capitalize transition-colors sm:min-h-9 focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none ${
                  viewMode === mode
                    ? "bg-[var(--accent)] text-white"
                    : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                }`}
              >
                {mode}
              </button>
            ))}
          </div>
          <button
            onClick={() => void load()}
            title="Refresh"
            aria-label="Refresh"
            aria-busy={refreshing}
            className={iconBtn}
          >
            <RefreshCw aria-hidden className={`h-4 w-4 ${refreshing ? "animate-spin motion-reduce:animate-none" : ""}`} />
          </button>
          <button
            onClick={() => openNewEvent(selectedDate)}
            disabled={calendars.length === 0}
            title={calendars.length === 0 ? "Create a calendar first" : undefined}
            className="ml-auto flex min-h-10 items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 text-[13px] font-semibold text-white transition-colors hover:bg-[var(--accent-hover)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none disabled:opacity-50 lg:hidden"
          >
            <Plus className="h-4 w-4" /> New event
          </button>
        </header>

        <form
          onSubmit={(e) => void createQuick(e)}
          className="border-b border-[var(--border-hairline)] px-3 py-1.5 sm:px-3.5"
        >
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Plus
                aria-hidden
                className="pointer-events-none absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]"
              />
              <input
                ref={quickInputRef}
                value={quickText}
                onChange={(e) => setQuickText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape" && quickText) {
                    e.stopPropagation();
                    setQuickText("");
                  }
                }}
                disabled={calendars.length === 0}
                placeholder={
                  calendars.length === 0
                    ? "Create a calendar first"
                    : 'Quick add: Dentist tomorrow 3pm'
                }
                aria-label="Quick add event, for example Dentist tomorrow 3pm"
                autoComplete="off"
                enterKeyHint="done"
                className="h-10 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] pr-3 pl-8 text-base text-[var(--text-primary)] transition-colors outline-none placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--ring)] disabled:opacity-50 md:text-[13px]"
              />
            </div>
            <button
              type="submit"
              disabled={!quickParsed || quickSaving}
              className="flex min-h-10 shrink-0 items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 text-[13px] font-semibold text-white transition-colors hover:bg-[var(--accent-hover)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none disabled:opacity-50"
            >
              {quickSaving && <Loader2 aria-hidden className="h-4 w-4 animate-spin motion-reduce:animate-none" />}
              Add
            </button>
          </div>
          {quickText.trim() && (
            <p role="status" className="pt-1.5 pl-1 text-xs text-[var(--text-muted)]">
              {quickParsed ? (
                <>
                  <span className="font-medium text-[var(--text-secondary)]">{quickParsed.title}</span>
                  {" · "}
                  {quickParsed.start.toLocaleDateString([], {
                    weekday: "short",
                    month: "short",
                    day: "numeric",
                  })}
                  {" · "}
                  {timeLabel(quickParsed.start)}–{timeLabel(quickParsed.end)}
                  {quickParsed.location ? ` · ${quickParsed.location}` : ""}
                </>
              ) : (
                "Add a title, e.g. Dentist tomorrow 3pm."
              )}
            </p>
          )}
        </form>

        {/* Mobile/tablet: calendar toggles + CalDAV (sidebar is lg+) */}
        <div className="flex items-center gap-1.5 overflow-x-auto border-b border-[var(--border-hairline)] px-3 py-1.5 [scrollbar-width:none] lg:hidden [&::-webkit-scrollbar]:hidden">
          {calendars.map((cal) => (
            <label
              key={cal.href}
              className="flex min-h-10 shrink-0 cursor-pointer items-center gap-2 rounded-full border border-[var(--border-hairline)] px-3 text-xs font-medium whitespace-nowrap text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] focus-within:ring-2 focus-within:ring-[var(--accent)]"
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
          {calendars.length === 0 && !error && !needsDefaultCalendar && (
            <span className="px-1 text-xs whitespace-nowrap text-[var(--text-muted)]">No calendars yet.</span>
          )}
          {needsDefaultCalendar && !error && (
            <button
              onClick={() => void createDefault()}
              disabled={creatingDefault}
              className="flex min-h-10 shrink-0 items-center gap-2 rounded-full bg-[var(--accent)] px-3 text-xs font-semibold whitespace-nowrap text-white transition-colors hover:bg-[var(--accent-hover)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none disabled:opacity-50"
            >
              {creatingDefault && <Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" />}
              Create calendar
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
            {copied && (
              <span role="status" className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                Copied
              </span>
            )}
          </span>
        </div>

        {error && (
          <div
            role="alert"
            className="mx-3 mt-2.5 flex items-start gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs font-medium break-words text-rose-700 dark:text-rose-300"
          >
            <TriangleAlert aria-hidden className="mt-px h-3.5 w-3.5 shrink-0" />
            <span className="min-w-0 flex-1">{error}</span>
            <button
              onClick={() => void load()}
              className="-my-1 min-h-9 shrink-0 rounded-md px-2 font-semibold underline-offset-2 transition-colors hover:bg-rose-500/10 hover:underline focus-visible:ring-2 focus-visible:ring-rose-500 focus-visible:outline-none"
            >
              Retry
            </button>
          </div>
        )}
        {viewMode === "month" ? (
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto lg:flex-row lg:overflow-hidden">
            <div className="min-w-0 p-2 sm:p-3 lg:flex-1 lg:overflow-y-auto">
              <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-semibold text-[var(--text-muted)]">
                {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
                  <div key={d} className="py-1">
                    <span className="sm:hidden">{d[0]}</span>
                    <span className="hidden sm:inline">{d}</span>
                  </div>
                ))}
              </div>
              <div
                ref={monthGridRef}
                role="group"
                aria-label="Month days. Arrow keys move, Enter selects, double-click adds an event."
                onKeyDown={(e) => {
                  const delta =
                    e.key === "ArrowRight" ? 1
                    : e.key === "ArrowLeft" ? -1
                    : e.key === "ArrowDown" ? 7
                    : e.key === "ArrowUp" ? -7
                    : 0;
                  if (!delta) return;
                  e.preventDefault();
                  const next = addDays(selectedDate, delta);
                  setSelectedDate(next);
                  if (next.getMonth() !== cursor.getMonth())
                    setCursor(new Date(next.getFullYear(), next.getMonth(), 1));
                  window.requestAnimationFrame(() => {
                    monthGridRef.current
                      ?.querySelector<HTMLElement>(`[data-day="${dateInputValue(next)}"]`)
                      ?.focus();
                  });
                }}
                className="grid grid-cols-7 gap-1"
              >
                {monthCells.map((day) => {
                  const inMonth = day.getMonth() === cursor.getMonth();
                  const dayEvents = eventsOn(day);
                  return (
                    <button
                      key={day.toISOString()}
                      data-day={dateInputValue(day)}
                      tabIndex={sameDay(day, selectedDate) ? 0 : -1}
                      onClick={() => {
                        setSelectedDate(day);
                        if (!inMonth) setCursor(new Date(day.getFullYear(), day.getMonth(), 1));
                      }}
                      onDoubleClick={() => {
                        if (calendars.length > 0) openNewEvent(day);
                      }}
                      aria-pressed={sameDay(day, selectedDate)}
                      aria-current={sameDay(day, today) ? "date" : undefined}
                      aria-label={`${day.toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" })}${sameDay(day, today) ? ", today" : ""}, ${dayEvents.length} event${dayEvents.length === 1 ? "" : "s"}`}
                      className={`min-h-12 rounded-lg border p-1.5 text-left align-top transition-colors focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none sm:min-h-16 ${
                        sameDay(day, selectedDate)
                          ? "border-[var(--accent)] bg-[var(--accent-soft)]"
                          : "border-[var(--border-hairline)]"
                      } ${inMonth ? "" : "opacity-60"} hover:bg-[var(--bg-hover)]`}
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
                        <span aria-hidden className="mt-1 flex flex-wrap items-center gap-1 sm:hidden">
                          {dayEvents.slice(0, 4).map((e) => (
                            <span key={e.href} className={`h-1.5 w-1.5 rounded-full ${colorFor(e.calendarHref)}`} />
                          ))}
                          {dayEvents.length > 4 && (
                            <span className="text-[10px] text-[var(--text-muted)]">
                              +{dayEvents.length - 4}
                            </span>
                          )}
                        </span>
                      )}
                      <span aria-hidden className="mt-1 hidden space-y-0.5 sm:block">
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
            <aside className="shrink-0 border-t border-[var(--border-hairline)] p-3 lg:w-64 lg:overflow-y-auto lg:border-t-0 lg:border-l">
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <h3 className="min-w-0 truncate text-sm font-semibold text-[var(--text-primary)]">
                  {selectedDate.toLocaleDateString([], {
                    weekday: "long",
                    month: "long",
                    day: "numeric",
                  })}
                </h3>
                <button
                  onClick={() => openNewEvent(selectedDate)}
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
            <div className="grid min-h-full grid-cols-1 divide-y divide-[var(--border-hairline)] sm:grid-cols-7 sm:divide-x sm:divide-y-0">
            {weekDays.map((day) => (
              <div key={day.toISOString()} className="min-w-0 p-1.5">
                <button
                  onClick={() => {
                    setSelectedDate(day);
                    setCursor(day);
                    setViewMode("day");
                  }}
                  className={`mb-1.5 min-h-10 w-full rounded-lg px-2 text-left text-xs font-semibold transition-colors sm:min-h-9 focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none ${
                    sameDay(day, today)
                      ? "bg-[var(--accent)] text-white"
                      : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                  }`}
                >
                  {day.toLocaleDateString([], { weekday: "short", day: "numeric" })}
                </button>
                {dayEventList(day, true)}
              </div>
            ))}
            </div>
          </div>
        ) : (
          <div className="w-full overflow-y-auto p-3 sm:p-4">
            {dayEventList(cursor)}
          </div>
        )}
      </section>

      {selectedEvent && (
        <div className="mx-fade fixed inset-0 z-50 flex items-end justify-center bg-black/30 sm:items-center sm:p-4" onClick={() => setSelectedEvent(null)}>
          <div
            ref={detailDialogRef as React.RefObject<HTMLDivElement>}
            role="dialog"
            aria-modal="true"
            aria-label={selectedEvent.title}
            className="mx-pop max-h-[92dvh] w-full max-w-md overflow-y-auto overscroll-contain rounded-t-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-md sm:rounded-xl sm:pb-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div aria-hidden className="mx-auto mb-3 h-1 w-10 rounded-full bg-[var(--border-strong)] sm:hidden" />
            <div className="flex items-start justify-between gap-3">
              <h3 className="min-w-0 text-base font-semibold break-words text-[var(--text-primary)]">{selectedEvent.title}</h3>
              <button data-autofocus onClick={() => setSelectedEvent(null)} className={iconBtn} aria-label="Close event details">
                <X aria-hidden className="h-4 w-4" />
              </button>
            </div>
            <dl className="mt-2.5 space-y-1.5 text-[13px] text-[var(--text-secondary)]">
              <div>
                <dt className="sr-only">When</dt>
                <dd>
                {selectedEvent.start.toLocaleString([], {
                  weekday: "short",
                  month: "short",
                  day: "numeric",
                  year: "numeric",
                  ...(selectedEvent.allDay ? {} : { hour: "2-digit", minute: "2-digit" }),
                })}
                {selectedEvent.end && !selectedEvent.allDay && ` – ${timeLabel(selectedEvent.end)}`}
                {selectedEvent.allDay && " (all day)"}
                </dd>
              </div>
              <div className="flex items-center gap-2">
                <dt className="sr-only">Calendar</dt>
                <dd className="flex items-center gap-2">
                  <span aria-hidden className={`h-2.5 w-2.5 rounded-full ${colorFor(selectedEvent.calendarHref)}`} />
                  {selectedEvent.calendarName}
                </dd>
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
            <div className="mt-4 flex justify-end gap-2">
              <button
                onClick={() => void deleteEvent(selectedEvent)}
                className="flex min-h-10 items-center gap-1.5 rounded-lg border border-rose-300 px-3 text-[13px] font-medium text-rose-600 transition-colors hover:bg-rose-500/10 focus-visible:ring-2 focus-visible:ring-rose-500 focus-visible:outline-none dark:border-rose-500/40 dark:text-rose-400"
              >
                <Trash2 className="h-4 w-4" /> Delete event
              </button>
              <button
                onClick={() => setSelectedEvent(null)}
                className="min-h-10 rounded-lg bg-[var(--accent)] px-4 text-[13px] font-semibold text-white transition-colors hover:bg-[var(--accent-hover)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {newOpen && (
        <div
          className="mx-fade fixed inset-0 z-50 flex items-end justify-center bg-black/30 sm:items-center sm:p-4"
          onClick={closeNewEvent}
        >
          <form
            ref={newDialogRef as React.RefObject<HTMLFormElement>}
            role="dialog"
            aria-modal="true"
            aria-label="New event"
            onSubmit={(e) => void createEvent(e)}
            onClick={(e) => e.stopPropagation()}
            className="mx-pop max-h-[92dvh] w-full max-w-md space-y-2.5 overflow-y-auto overscroll-contain rounded-t-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-md sm:rounded-xl sm:pb-4"
          >
            <div aria-hidden className="mx-auto h-1 w-10 rounded-full bg-[var(--border-strong)] sm:hidden" />
            <div className="flex items-center justify-between">
              <h3 className="text-[15px] font-semibold text-[var(--text-primary)]">New event</h3>
              <button type="button" onClick={closeNewEvent} className={iconBtn} aria-label="Close new event">
                <X aria-hidden className="h-4 w-4" />
              </button>
            </div>
            {formError && (
              <p
                role="alert"
                className="flex gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs font-medium text-rose-700 dark:text-rose-300"
              >
                <TriangleAlert aria-hidden className="mt-px h-3.5 w-3.5 shrink-0" />
                {formError}
              </p>
            )}
            <label className="block text-xs font-medium text-[var(--text-muted)]">
              Title
              <input
                data-autofocus
                value={title}
                onChange={(e) => setTitle(e.target.value)}
               
                required
                autoComplete="off"
                enterKeyHint="next"
                className={`${inputCls} mt-1`}
              />
            </label>
            {calendars.length > 1 && (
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
            )}
            <label className="block text-xs font-medium text-[var(--text-muted)]">
              Date
              <input type="date" value={date} onChange={(e) => setDate(e.target.value)} required className={`${inputCls} mt-1`} />
            </label>
            <div className="grid grid-cols-1 gap-2.5 min-[420px]:grid-cols-2">
              <label className="block text-xs font-medium text-[var(--text-muted)]">
                Starts
                <input
                  type="time"
                  value={startTime}
                  onChange={(e) => {
                    setStartTime(e.target.value);
                    setFormError(null);
                    // Keep a 1-hour duration when the end would be invalid.
                    if (e.target.value && endTime <= e.target.value) {
                      const [h, m] = e.target.value.split(":").map(Number);
                      const end = new Date(2000, 0, 1, h + 1, m);
                      setEndTime(
                        `${String(end.getHours()).padStart(2, "0")}:${String(end.getMinutes()).padStart(2, "0")}`,
                      );
                    }
                  }}
                  required
                  className={`${inputCls} mt-1`}
                />
              </label>
              <label className="block text-xs font-medium text-[var(--text-muted)]">
                Ends
                <input
                  type="time"
                  value={endTime}
                  onChange={(e) => {
                    setEndTime(e.target.value);
                    setFormError(null);
                  }}
                  required
                  aria-invalid={formError ? true : undefined}
                  className={`${inputCls} mt-1`}
                />
              </label>
            </div>
            <div className="flex items-center gap-1.5" role="group" aria-label="Duration">
              <span className="text-xs font-medium text-[var(--text-muted)]">Length</span>
              {([30, 60, 120] as const).map((mins) => (
                <button
                  key={mins}
                  type="button"
                  onClick={() => {
                    if (!startTime) return;
                    const [h, m] = startTime.split(":").map(Number);
                    const end = new Date(2000, 0, 1, h, m + mins);
                    setEndTime(
                      `${String(end.getHours()).padStart(2, "0")}:${String(end.getMinutes()).padStart(2, "0")}`,
                    );
                    setFormError(null);
                  }}
                  className="min-h-10 rounded-lg border border-[var(--border-hairline)] px-2.5 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none sm:min-h-9"
                >
                  {mins < 60 ? `${mins}m` : `${mins / 60}h`}
                </button>
              ))}
              {!showMore && (
                <button
                  type="button"
                  onClick={() => setShowMore(true)}
                  aria-expanded={showMore}
                  className="ml-auto min-h-10 rounded-lg px-2 text-xs font-medium text-[var(--accent-text)] transition-colors hover:bg-[var(--bg-hover)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none sm:min-h-9"
                >
                  Location / notes
                </button>
              )}
            </div>
            {showMore && (
              <>
            <label className="block text-xs font-medium text-[var(--text-muted)]">
              Location
              <input
                value={location}
                onChange={(e) => setLocation(e.target.value)}
               
                autoComplete="off"
                className={`${inputCls} mt-1`}
              />
            </label>
            <label className="block text-xs font-medium text-[var(--text-muted)]">
              Notes
              <textarea
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
               
                rows={3}
                className={`${inputCls} mt-1`}
              />
            </label>
              </>
            )}
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={closeNewEvent} className="min-h-10 rounded-lg px-3 text-[13px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none">
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving || !title.trim() || !calendarHref}
                className="flex min-h-10 items-center gap-2 rounded-lg bg-[var(--accent)] px-4 text-[13px] font-semibold text-white transition-colors hover:bg-[var(--accent-hover)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none disabled:opacity-50"
              >
                {saving && <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" />}
                Create event
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
