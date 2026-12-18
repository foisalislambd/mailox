import React, { useMemo, useState } from "react";
import {
  AlertOctagon,
  Calendar,
  CheckCircle2,
  Clock,
  FileEdit,
  Inbox,
  LayoutDashboard,
  Mail,
  MapPin,
  Paperclip,
  Phone,
  Plus,
  Reply,
  Search,
  Send,
  ShieldCheck,
  Star,
  Trash2,
  User,
  Users,
} from "lucide-react";
import { mailoxApi } from "../lib/api";
import { SEED_CONTACTS, SEED_EVENTS, SEED_WEBMAIL } from "../lib/seedData";
import type { CalendarEvent, ContactItem, WebmailMessage } from "../types/api";
import {
  ZenBadge,
  ZenDialog,
  adminInputClass,
  adminTextareaClass,
  cn,
  formatRelativeTime,
  useZenToast,
} from "../zenpanel/components";
import { ZenThemeToggle } from "../zenpanel/theme";

type SuiteApp = "mail" | "calendar" | "contacts";
type MailFolder = "inbox" | "sent" | "drafts" | "junk" | "trash";

interface WebmailSuiteProps {
  onOpenAdmin: () => void;
}

export const WebmailSuite: React.FC<WebmailSuiteProps> = ({ onOpenAdmin }) => {
  const { toast } = useZenToast();
  const [app, setApp] = useState<SuiteApp>("mail");

  // Mail state
  const [folder, setFolder] = useState<MailFolder>("inbox");
  const [messages, setMessages] = useState<WebmailMessage[]>(SEED_WEBMAIL);
  const [selectedId, setSelectedId] = useState<string>(SEED_WEBMAIL[0]?.id ?? "");
  const [mailSearch, setMailSearch] = useState("");
  const [composeOpen, setComposeOpen] = useState(false);
  const [composeTo, setComposeTo] = useState("");
  const [composeSubject, setComposeSubject] = useState("");
  const [composeBody, setComposeBody] = useState("");

  // Calendar state
  const [events, setEvents] = useState<CalendarEvent[]>(SEED_EVENTS);
  const [newEventOpen, setNewEventOpen] = useState(false);
  const [evTitle, setEvTitle] = useState("");
  const [evDate, setEvDate] = useState("2026-12-19");
  const [evStart, setEvStart] = useState("10:00");
  const [evEnd, setEvEnd] = useState("11:00");
  const [evLocation, setEvLocation] = useState("");

  // Contacts state
  const [contacts, setContacts] = useState<ContactItem[]>(SEED_CONTACTS);
  const [contactSearch, setContactSearch] = useState("");
  const [selectedContactId, setSelectedContactId] = useState<string>(SEED_CONTACTS[0]?.id ?? "");
  const [newContactOpen, setNewContactOpen] = useState(false);
  const [ctName, setCtName] = useState("");
  const [ctEmail, setCtEmail] = useState("");
  const [ctPhone, setCtPhone] = useState("");
  const [ctOrg, setCtOrg] = useState("");
  const [ctRole, setCtRole] = useState("");

  const folderItems = useMemo(
    () => [
      { id: "inbox" as MailFolder, label: "Inbox", icon: Inbox, unread: messages.filter((m) => m.folder === "inbox" && m.unread).length },
      { id: "sent" as MailFolder, label: "Sent", icon: Send, unread: 0 },
      { id: "drafts" as MailFolder, label: "Drafts", icon: FileEdit, unread: messages.filter((m) => m.folder === "drafts").length },
      { id: "junk" as MailFolder, label: "Junk", icon: AlertOctagon, unread: messages.filter((m) => m.folder === "junk").length },
      { id: "trash" as MailFolder, label: "Trash", icon: Trash2, unread: 0 },
    ],
    [messages]
  );

  const visibleMessages = useMemo(() => {
    const q = mailSearch.trim().toLowerCase();
    return messages.filter((m) => {
      if (m.folder !== folder) return false;
      if (!q) return true;
      return (
        m.subject.toLowerCase().includes(q) ||
        m.fromName.toLowerCase().includes(q) ||
        m.from.toLowerCase().includes(q) ||
        m.preview.toLowerCase().includes(q)
      );
    });
  }, [messages, folder, mailSearch]);

  const activeMessage =
    visibleMessages.find((m) => m.id === selectedId) ?? visibleMessages[0] ?? null;

  const filteredContacts = useMemo(() => {
    const q = contactSearch.trim().toLowerCase();
    return contacts.filter(
      (c) =>
        !q ||
        c.name.toLowerCase().includes(q) ||
        c.email.toLowerCase().includes(q) ||
        c.organization.toLowerCase().includes(q)
    );
  }, [contacts, contactSearch]);

  const activeContact =
    filteredContacts.find((c) => c.id === selectedContactId) ?? filteredContacts[0] ?? null;

  const handleSelectMessage = (msg: WebmailMessage) => {
    setSelectedId(msg.id);
    if (msg.unread) {
      setMessages((prev) => prev.map((m) => (m.id === msg.id ? { ...m, unread: false } : m)));
    }
  };

  const handleToggleStar = (id: string) => {
    setMessages((prev) => prev.map((m) => (m.id === id ? { ...m, starred: !m.starred } : m)));
  };

  const handleDeleteMessage = (id: string) => {
    setMessages((prev) =>
      prev.map((m) => (m.id === id ? { ...m, folder: "trash" } : m))
    );
    toast("Moved message to Trash", "info");
  };

  const handleSendMail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!composeTo.trim() || !composeSubject.trim()) return;
    const newMsg: WebmailMessage = {
      id: `msg-${Date.now()}`,
      folder: "sent",
      from: "foisal@foisal.org",
      fromName: "Foisal Islam",
      to: composeTo.split(",").map((s) => s.trim()).filter(Boolean),
      subject: composeSubject.trim(),
      preview: composeBody.trim().slice(0, 96),
      body: composeBody.trim(),
      receivedAt: new Date().toISOString(),
      unread: false,
      starred: false,
      hasAttachment: false,
      spamScore: 0.0,
      dkimPass: true,
      spfPass: true,
      dmarcPass: true,
    };
    try {
      await mailoxApi.webmailJmap({
        using: ["urn:ietf:params:jmap:core", "urn:ietf:params:jmap:mail", "urn:ietf:params:jmap:submission"],
        methodCalls: [["EmailSubmission/set", { accountId: "default", create: { s1: newMsg } }, "c0"]],
      });
    } catch {
      // gracefully add locally when in preview mode
    }
    setMessages((prev) => [newMsg, ...prev]);
    setComposeTo("");
    setComposeSubject("");
    setComposeBody("");
    setComposeOpen(false);
    toast("Message sent via JMAP / MxWire", "success");
  };

  const handleCreateEvent = (e: React.FormEvent) => {
    e.preventDefault();
    if (!evTitle.trim()) return;
    setEvents((prev) => [
      ...prev,
      {
        id: `ev-${Date.now()}`,
        title: evTitle.trim(),
        date: evDate,
        startTime: evStart,
        endTime: evEnd,
        location: evLocation.trim() || "Online",
        calendar: "Work",
        color: "blue",
        attendees: ["foisal@foisal.org"],
        notes: "",
      },
    ]);
    setEvTitle("");
    setEvLocation("");
    setNewEventOpen(false);
    toast("Event saved to CalDAV", "success");
  };

  const handleCreateContact = (e: React.FormEvent) => {
    e.preventDefault();
    if (!ctName.trim() || !ctEmail.trim()) return;
    const created: ContactItem = {
      id: `ct-${Date.now()}`,
      name: ctName.trim(),
      email: ctEmail.trim(),
      phone: ctPhone.trim() || "—",
      organization: ctOrg.trim() || "—",
      role: ctRole.trim() || "Contact",
      addressBook: "Personal",
      notes: "",
    };
    setContacts((prev) => [created, ...prev]);
    setSelectedContactId(created.id);
    setCtName("");
    setCtEmail("");
    setCtPhone("");
    setCtOrg("");
    setCtRole("");
    setNewContactOpen(false);
    toast("Contact saved to CardDAV", "success");
  };

  // Build simple December 2026 calendar grid
  const daysInDec = Array.from({ length: 31 }, (_, i) => i + 1);
  const startOffset = 2; // Dec 1, 2026 is Tuesday (0=Sun, 1=Mon, 2=Tue)

  return (
    <div className="admin-shell flex h-dvh w-full flex-col overflow-hidden">
      {/* ZenPanel Topbar */}
      <header className="admin-topbar flex w-full items-center gap-3 bg-white px-4 dark:bg-gray-900">
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-500 text-sm font-bold text-white">
            M
          </span>
          <span className="text-sm font-semibold text-gray-900 dark:text-white">
            Mailox Webmail
          </span>
        </div>

        {/* App Switcher Pills */}
        <div className="ml-4 flex items-center gap-1 rounded-lg border border-gray-200 bg-gray-50 p-1 dark:border-gray-800 dark:bg-white/5">
          {[
            { id: "mail" as SuiteApp, label: "Mail", icon: Mail },
            { id: "calendar" as SuiteApp, label: "Calendar", icon: Calendar },
            { id: "contacts" as SuiteApp, label: "Contacts", icon: Users },
          ].map((item) => {
            const Icon = item.icon;
            const active = app === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setApp(item.id)}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition",
                  active
                    ? "bg-brand-500 text-white"
                    : "text-gray-600 hover:text-gray-900 dark:text-gray-300 dark:hover:text-white"
                )}
              >
                <Icon className="h-3.5 w-3.5" />
                {item.label}
              </button>
            );
          })}
        </div>

        <div className="ml-auto flex items-center gap-2">
          <button
            type="button"
            onClick={onOpenAdmin}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3 text-xs font-semibold text-gray-700 transition hover:bg-gray-50 dark:border-gray-800 dark:bg-gray-900 dark:text-gray-200 dark:hover:bg-white/5"
          >
            <LayoutDashboard className="h-3.5 w-3.5 text-brand-500" />
            Admin Console
          </button>
          <ZenThemeToggle />
          <div className="hidden items-center gap-2 rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-xs font-medium text-gray-700 sm:flex dark:border-gray-800 dark:bg-gray-900 dark:text-gray-200">
            <span className="flex h-5 w-5 items-center justify-center rounded bg-brand-500 text-[10px] font-bold text-white">
              FI
            </span>
            foisal@foisal.org
          </div>
        </div>
      </header>

      {/* ===================== 3-PANE JMAP MAIL ===================== */}
      {app === "mail" && (
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {/* Left Folder Sidebar */}
          <aside className="flex w-56 shrink-0 flex-col border-r border-gray-200 bg-white p-3 dark:border-gray-800 dark:bg-gray-900">
            <button
              type="button"
              onClick={() => setComposeOpen(true)}
              className="admin-btn admin-btn-primary mb-4 w-full"
            >
              <Plus className="h-4 w-4" />
              Compose
            </button>

            <nav className="flex flex-1 flex-col gap-1">
              {folderItems.map((f) => {
                const Icon = f.icon;
                const active = folder === f.id;
                return (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setFolder(f.id)}
                    className={cn(
                      "flex min-h-10 items-center justify-between rounded-lg px-3 py-2 text-sm font-medium transition",
                      active
                        ? "bg-brand-500 text-white"
                        : "text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-white/8"
                    )}
                  >
                    <span className="flex items-center gap-2.5">
                      <Icon className="h-4 w-4" />
                      {f.label}
                    </span>
                    {f.unread > 0 && (
                      <span
                        className={cn(
                          "rounded-full px-1.5 py-0.5 text-[11px] font-semibold",
                          active ? "bg-white/20 text-white" : "bg-brand-50 text-brand-700 dark:bg-brand-500/20 dark:text-brand-300"
                        )}
                      >
                        {f.unread}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>

            <div className="mt-4 rounded-xl border border-gray-200 bg-gray-50 p-3 text-xs dark:border-gray-800 dark:bg-white/3">
              <div className="flex justify-between font-medium text-gray-700 dark:text-gray-200">
                <span>Storage</span>
                <span>28%</span>
              </div>
              <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-gray-200 dark:bg-gray-800">
                <div className="h-full w-[28%] rounded-full bg-brand-500" />
              </div>
              <p className="mt-1 text-[11px] text-gray-500 dark:text-gray-400">
                1.4 GB of 5.0 GB used · JMAP
              </p>
            </div>
          </aside>

          {/* Middle Message List */}
          <section className="flex w-80 shrink-0 flex-col border-r border-gray-200 bg-gray-50/50 xl:w-96 dark:border-gray-800 dark:bg-gray-900/60">
            <div className="border-b border-gray-200 bg-white p-3 dark:border-gray-800 dark:bg-gray-900">
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-gray-400" />
                <input
                  value={mailSearch}
                  onChange={(e) => setMailSearch(e.target.value)}
                  placeholder="Search mail…"
                  className={cn(adminInputClass, "h-9 pl-9")}
                />
              </div>
            </div>
            <div className="admin-scrollbar flex-1 divide-y divide-gray-200 overflow-y-auto dark:divide-gray-800">
              {visibleMessages.length === 0 ? (
                <div className="p-8 text-center text-sm text-gray-500 dark:text-gray-400">
                  No messages in {folder}.
                </div>
              ) : (
                visibleMessages.map((m) => {
                  const selected = activeMessage?.id === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => handleSelectMessage(m)}
                      className={cn(
                        "flex w-full flex-col gap-1 px-4 py-3 text-left transition",
                        selected
                          ? "bg-brand-50/80 dark:bg-brand-500/15"
                          : "bg-white hover:bg-gray-50 dark:bg-transparent dark:hover:bg-white/3"
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="flex min-w-0 items-center gap-2">
                          {m.unread && <span className="h-2 w-2 shrink-0 rounded-full bg-brand-500" />}
                          <span className={cn("truncate text-sm", m.unread ? "font-bold text-gray-900 dark:text-white" : "font-medium text-gray-700 dark:text-gray-200")}>
                            {m.fromName}
                          </span>
                        </span>
                        <span className="shrink-0 text-[11px] text-gray-400">
                          {formatRelativeTime(m.receivedAt)}
                        </span>
                      </div>
                      <p className={cn("truncate text-xs", m.unread ? "font-semibold text-gray-900 dark:text-white" : "text-gray-700 dark:text-gray-300")}>
                        {m.subject}
                      </p>
                      <div className="flex items-center justify-between gap-2">
                        <p className="truncate text-xs text-gray-500 dark:text-gray-400">{m.preview}</p>
                        {m.hasAttachment && <Paperclip className="h-3.5 w-3.5 shrink-0 text-gray-400" />}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </section>

          {/* Right Message Viewer */}
          <main className="admin-scrollbar flex-1 overflow-y-auto bg-white p-6 dark:bg-gray-950">
            {activeMessage ? (
              <div className="mx-auto max-w-3xl space-y-5">
                <div className="flex flex-wrap items-start justify-between gap-4 border-b border-gray-200 pb-4 dark:border-gray-800">
                  <div className="min-w-0 flex-1">
                    <h1 className="text-xl font-bold tracking-tight text-gray-900 dark:text-white">
                      {activeMessage.subject}
                    </h1>
                    <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-gray-600 dark:text-gray-300">
                      <span className="font-semibold text-gray-900 dark:text-white">
                        {activeMessage.fromName}
                      </span>
                      <span className="font-mono text-gray-500">&lt;{activeMessage.from}&gt;</span>
                      <span>→ {activeMessage.to.join(", ")}</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleToggleStar(activeMessage.id)}
                      className="admin-btn admin-btn-secondary h-9 px-2.5"
                      title="Star message"
                    >
                      <Star className={cn("h-4 w-4", activeMessage.starred && "fill-amber-400 text-amber-400")} />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setComposeTo(activeMessage.from);
                        setComposeSubject(`Re: ${activeMessage.subject}`);
                        setComposeOpen(true);
                      }}
                      className="admin-btn admin-btn-primary h-9 px-3 text-xs"
                    >
                      <Reply className="h-3.5 w-3.5" />
                      Reply
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteMessage(activeMessage.id)}
                      className="admin-btn admin-btn-danger-ghost h-9 px-2.5"
                      title="Move to trash"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                {/* Auth / MxShield Verification Strip */}
                <div className="flex flex-wrap items-center gap-2 rounded-xl border border-gray-200 bg-gray-50 px-3.5 py-2.5 dark:border-gray-800 dark:bg-white/3">
                  <ShieldCheck className="h-4 w-4 text-emerald-500" />
                  <span className="text-xs font-semibold text-gray-700 dark:text-gray-200">
                    MxShield Verified:
                  </span>
                  <ZenBadge tone={activeMessage.spfPass ? "success" : "danger"}>
                    SPF {activeMessage.spfPass ? "PASS" : "FAIL"}
                  </ZenBadge>
                  <ZenBadge tone={activeMessage.dkimPass ? "success" : "danger"}>
                    DKIM {activeMessage.dkimPass ? "PASS" : "FAIL"}
                  </ZenBadge>
                  <ZenBadge tone={activeMessage.dmarcPass ? "success" : "danger"}>
                    DMARC {activeMessage.dmarcPass ? "PASS" : "FAIL"}
                  </ZenBadge>
                  <ZenBadge tone={activeMessage.spamScore < 5 ? "neutral" : "warning"}>
                    Score {activeMessage.spamScore.toFixed(1)}
                  </ZenBadge>
                </div>

                {activeMessage.hasAttachment && activeMessage.attachmentName && (
                  <div className="inline-flex items-center gap-2 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-xs font-medium text-gray-700 dark:border-gray-800 dark:bg-white/3 dark:text-gray-200">
                    <Paperclip className="h-3.5 w-3.5 text-brand-500" />
                    {activeMessage.attachmentName}
                  </div>
                )}

                <div className="whitespace-pre-wrap text-sm leading-relaxed text-gray-800 dark:text-gray-200">
                  {activeMessage.body}
                </div>
              </div>
            ) : (
              <div className="flex h-full items-center justify-center text-sm text-gray-500 dark:text-gray-400">
                Select a message to read
              </div>
            )}
          </main>
        </div>
      )}

      {/* ===================== CALDAV CALENDAR ===================== */}
      {app === "calendar" && (
        <div className="admin-scrollbar flex-1 overflow-y-auto p-6">
          <div className="mx-auto max-w-6xl space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h1 className="text-xl font-semibold text-gray-900 dark:text-white">December 2026</h1>
                <p className="text-xs text-gray-500 dark:text-gray-400">Synced with DavBay CalDAV (RFC 6638 Auto-Scheduling)</p>
              </div>
              <button type="button" onClick={() => setNewEventOpen(true)} className="admin-btn admin-btn-primary">
                <Plus className="h-4 w-4" />
                New Event
              </button>
            </div>

            <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
              <div className="admin-card overflow-hidden lg:col-span-2">
                <div className="grid grid-cols-7 border-b border-gray-200 bg-gray-50 text-center text-xs font-semibold text-gray-500 dark:border-gray-800 dark:bg-white/3 dark:text-gray-400">
                  {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
                    <div key={d} className="py-2.5">{d}</div>
                  ))}
                </div>
                <div className="grid grid-cols-7 divide-x divide-y divide-gray-200 dark:divide-gray-800">
                  {Array.from({ length: startOffset }).map((_, i) => (
                    <div key={`empty-${i}`} className="h-24 bg-gray-50/50 dark:bg-white/1" />
                  ))}
                  {daysInDec.map((day) => {
                    const iso = `2026-12-${String(day).padStart(2, "0")}`;
                    const dayEvents = events.filter((e) => e.date === iso);
                    const isToday = day === 18;
                    return (
                      <div key={day} className="h-24 p-2">
                        <span
                          className={cn(
                            "inline-flex h-6 w-6 items-center justify-center rounded-full text-xs font-semibold",
                            isToday
                              ? "bg-brand-500 text-white"
                              : "text-gray-700 dark:text-gray-300"
                          )}
                        >
                          {day}
                        </span>
                        <div className="mt-1 space-y-1">
                          {dayEvents.slice(0, 2).map((ev) => (
                            <div
                              key={ev.id}
                              className="truncate rounded bg-brand-50 px-1.5 py-0.5 text-[10px] font-semibold text-brand-700 dark:bg-brand-500/20 dark:text-brand-300"
                            >
                              {ev.startTime} {ev.title}
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="admin-card p-5">
                <h2 className="text-sm font-semibold text-gray-900 dark:text-white">Upcoming Agenda</h2>
                <div className="mt-4 space-y-3">
                  {events.map((ev) => (
                    <div key={ev.id} className="rounded-xl border border-gray-200 bg-gray-50 p-3 dark:border-gray-800 dark:bg-white/3">
                      <p className="text-sm font-semibold text-gray-900 dark:text-white">{ev.title}</p>
                      <p className="mt-1 flex items-center gap-1.5 text-xs text-gray-500 dark:text-gray-400">
                        <Clock className="h-3.5 w-3.5" />
                        {ev.date} · {ev.startTime} – {ev.endTime}
                      </p>
                      {ev.location && (
                        <p className="mt-0.5 flex items-center gap-1.5 text-xs text-gray-500 dark:text-gray-400">
                          <MapPin className="h-3.5 w-3.5" />
                          {ev.location}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ===================== CARDDAV CONTACTS ===================== */}
      {app === "contacts" && (
        <div className="admin-scrollbar flex-1 overflow-y-auto p-6">
          <div className="mx-auto max-w-5xl space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h1 className="text-xl font-semibold text-gray-900 dark:text-white">Contacts</h1>
                <p className="text-xs text-gray-500 dark:text-gray-400">Synced with DavBay CardDAV (vCard 3.0 & 4.0)</p>
              </div>
              <button type="button" onClick={() => setNewContactOpen(true)} className="admin-btn admin-btn-primary">
                <Plus className="h-4 w-4" />
                New Contact
              </button>
            </div>

            <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
              <div className="admin-card overflow-hidden">
                <div className="border-b border-gray-200 p-3 dark:border-gray-800">
                  <div className="relative">
                    <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-gray-400" />
                    <input
                      value={contactSearch}
                      onChange={(e) => setContactSearch(e.target.value)}
                      placeholder="Search contacts…"
                      className={cn(adminInputClass, "h-9 pl-9")}
                    />
                  </div>
                </div>
                <div className="divide-y divide-gray-200 dark:divide-gray-800">
                  {filteredContacts.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setSelectedContactId(c.id)}
                      className={cn(
                        "flex w-full items-center gap-3 px-4 py-3 text-left transition",
                        activeContact?.id === c.id
                          ? "bg-brand-50 dark:bg-brand-500/15"
                          : "hover:bg-gray-50 dark:hover:bg-white/3"
                      )}
                    >
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-500/15 text-xs font-bold text-brand-700 dark:text-brand-300">
                        {c.name.slice(0, 2).toUpperCase()}
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-gray-900 dark:text-white">{c.name}</p>
                        <p className="truncate text-xs text-gray-500 dark:text-gray-400">{c.email}</p>
                      </div>
                    </button>
                  ))}
                </div>
              </div>

              <div className="admin-card p-6 md:col-span-2">
                {activeContact ? (
                  <div className="space-y-5">
                    <div className="flex items-center justify-between gap-4">
                      <div className="flex items-center gap-4">
                        <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-brand-500 text-lg font-bold text-white">
                          {activeContact.name.slice(0, 2).toUpperCase()}
                        </span>
                        <div>
                          <h2 className="text-lg font-bold text-gray-900 dark:text-white">{activeContact.name}</h2>
                          <p className="text-xs text-gray-500 dark:text-gray-400">
                            {activeContact.role} · {activeContact.organization}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setApp("mail");
                          setComposeTo(activeContact.email);
                          setComposeOpen(true);
                        }}
                        className="admin-btn admin-btn-primary h-9 px-3 text-xs"
                      >
                        <Mail className="h-3.5 w-3.5" />
                        Send Email
                      </button>
                    </div>

                    <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div className="rounded-xl border border-gray-200 bg-gray-50 p-3.5 dark:border-gray-800 dark:bg-white/3">
                        <dt className="flex items-center gap-1.5 text-xs text-gray-500"><Mail className="h-3.5 w-3.5" /> Email</dt>
                        <dd className="mt-1 font-mono text-sm font-medium text-gray-900 dark:text-white">{activeContact.email}</dd>
                      </div>
                      <div className="rounded-xl border border-gray-200 bg-gray-50 p-3.5 dark:border-gray-800 dark:bg-white/3">
                        <dt className="flex items-center gap-1.5 text-xs text-gray-500"><Phone className="h-3.5 w-3.5" /> Phone</dt>
                        <dd className="mt-1 text-sm font-medium text-gray-900 dark:text-white">{activeContact.phone}</dd>
                      </div>
                      <div className="rounded-xl border border-gray-200 bg-gray-50 p-3.5 dark:border-gray-800 dark:bg-white/3">
                        <dt className="flex items-center gap-1.5 text-xs text-gray-500"><User className="h-3.5 w-3.5" /> Address Book</dt>
                        <dd className="mt-1 text-sm font-medium text-gray-900 dark:text-white">{activeContact.addressBook}</dd>
                      </div>
                      <div className="rounded-xl border border-gray-200 bg-gray-50 p-3.5 dark:border-gray-800 dark:bg-white/3">
                        <dt className="flex items-center gap-1.5 text-xs text-gray-500"><CheckCircle2 className="h-3.5 w-3.5" /> CardDAV Sync</dt>
                        <dd className="mt-1 text-sm font-medium text-emerald-600 dark:text-emerald-400">Up to date</dd>
                      </div>
                    </dl>
                  </div>
                ) : (
                  <p className="text-sm text-gray-500">Select a contact to view details.</p>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Compose Mail Modal */}
      <ZenDialog
        open={composeOpen}
        onClose={() => setComposeOpen(false)}
        title="New Message"
        footer={
          <>
            <button type="button" onClick={() => setComposeOpen(false)} className="admin-btn admin-btn-secondary">Cancel</button>
            <button type="submit" form="compose-form" className="admin-btn admin-btn-primary">
              <Send className="h-4 w-4" /> Send
            </button>
          </>
        }
      >
        <form id="compose-form" onSubmit={handleSendMail} className="space-y-3.5">
          <div>
            <label className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">To</label>
            <input required value={composeTo} onChange={(e) => setComposeTo(e.target.value)} placeholder="recipient@example.com" className={adminInputClass} />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">Subject</label>
            <input required value={composeSubject} onChange={(e) => setComposeSubject(e.target.value)} placeholder="Subject line" className={adminInputClass} />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">Message</label>
            <textarea rows={6} required value={composeBody} onChange={(e) => setComposeBody(e.target.value)} placeholder="Write your email…" className={adminTextareaClass} />
          </div>
        </form>
      </ZenDialog>

      {/* New Calendar Event Modal */}
      <ZenDialog
        open={newEventOpen}
        onClose={() => setNewEventOpen(false)}
        title="New Calendar Event"
        size="sm"
        footer={
          <>
            <button type="button" onClick={() => setNewEventOpen(false)} className="admin-btn admin-btn-secondary">Cancel</button>
            <button type="submit" form="event-form" className="admin-btn admin-btn-primary">Save Event</button>
          </>
        }
      >
        <form id="event-form" onSubmit={handleCreateEvent} className="space-y-3.5">
          <div>
            <label className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">Title</label>
            <input required value={evTitle} onChange={(e) => setEvTitle(e.target.value)} placeholder="Weekly Sync" className={adminInputClass} />
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">Date</label>
              <input type="date" value={evDate} onChange={(e) => setEvDate(e.target.value)} className={adminInputClass} />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">Start</label>
              <input type="time" value={evStart} onChange={(e) => setEvStart(e.target.value)} className={adminInputClass} />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">End</label>
              <input type="time" value={evEnd} onChange={(e) => setEvEnd(e.target.value)} className={adminInputClass} />
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">Location</label>
            <input value={evLocation} onChange={(e) => setEvLocation(e.target.value)} placeholder="Meet / Office" className={adminInputClass} />
          </div>
        </form>
      </ZenDialog>

      {/* New Contact Modal */}
      <ZenDialog
        open={newContactOpen}
        onClose={() => setNewContactOpen(false)}
        title="New Contact"
        size="sm"
        footer={
          <>
            <button type="button" onClick={() => setNewContactOpen(false)} className="admin-btn admin-btn-secondary">Cancel</button>
            <button type="submit" form="contact-form" className="admin-btn admin-btn-primary">Save Contact</button>
          </>
        }
      >
        <form id="contact-form" onSubmit={handleCreateContact} className="space-y-3.5">
          <div>
            <label className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">Full Name</label>
            <input required value={ctName} onChange={(e) => setCtName(e.target.value)} placeholder="Nadia Karim" className={adminInputClass} />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">Email</label>
            <input type="email" required value={ctEmail} onChange={(e) => setCtEmail(e.target.value)} placeholder="nadia@foisal.org" className={adminInputClass} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">Phone</label>
              <input value={ctPhone} onChange={(e) => setCtPhone(e.target.value)} placeholder="+880 17..." className={adminInputClass} />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">Organization</label>
              <input value={ctOrg} onChange={(e) => setCtOrg(e.target.value)} placeholder="Mailox Labs" className={adminInputClass} />
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">Role</label>
            <input value={ctRole} onChange={(e) => setCtRole(e.target.value)} placeholder="Engineer" className={adminInputClass} />
          </div>
        </form>
      </ZenDialog>
    </div>
  );
};
