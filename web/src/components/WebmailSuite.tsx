import { useMemo, useState } from "react";
import {
  Building2,
  Calendar as CalendarIcon,
  CheckCircle2,
  FileEdit,
  Inbox,
  Mail,
  MapPin,
  Paperclip,
  Phone,
  Plus,
  Reply,
  Search,
  Send,
  ShieldAlert,
  Star,
  Trash2,
  UserPlus,
  Users,
} from "lucide-react";
import { SEED_CONTACTS, SEED_EVENTS, SEED_WEBMAIL } from "../lib/seedData";
import type { CalendarEvent, ContactItem, WebmailMessage } from "../types/api";
import { Badge, Button, Card, CopyButton, Modal } from "./ui";

type SuiteApp = "mail" | "calendar" | "contacts";
type FolderId = WebmailMessage["folder"];

export function WebmailSuite({
  onToast,
}: {
  onToast: (msg: string, tone?: "ok" | "err") => void;
}) {
  const [app, setApp] = useState<SuiteApp>("mail");

  // Mail state
  const [messages, setMessages] = useState<WebmailMessage[]>(SEED_WEBMAIL);
  const [folder, setFolder] = useState<FolderId>("inbox");
  const [selectedId, setSelectedId] = useState<string>(SEED_WEBMAIL[0].id);
  const [mailSearch, setMailSearch] = useState("");
  const [composeOpen, setComposeOpen] = useState(false);
  const [compTo, setCompTo] = useState("");
  const [compSubj, setCompSubj] = useState("");
  const [compBody, setCompBody] = useState("");

  // Calendar state
  const [events, setEvents] = useState<CalendarEvent[]>(SEED_EVENTS);
  const [eventModal, setEventModal] = useState(false);
  const [evTitle, setEvTitle] = useState("");
  const [evDate, setEvDate] = useState("2026-12-20");
  const [evStart, setEvStart] = useState("14:00");
  const [evEnd, setEvEnd] = useState("15:00");
  const [evLoc, setEvLoc] = useState("");

  // Contacts state
  const [contacts, setContacts] = useState<ContactItem[]>(SEED_CONTACTS);
  const [selectedContactId, setSelectedContactId] = useState<string>(SEED_CONTACTS[0].id);
  const [contactSearch, setContactSearch] = useState("");
  const [contactModal, setContactModal] = useState(false);
  const [ctName, setCtName] = useState("");
  const [ctEmail, setCtEmail] = useState("");
  const [ctPhone, setCtPhone] = useState("");
  const [ctOrg, setCtOrg] = useState("");

  const folders: { id: FolderId; label: string; icon: React.ReactNode }[] = [
    { id: "inbox", label: "Inbox", icon: <Inbox className="h-4 w-4" /> },
    { id: "sent", label: "Sent", icon: <Send className="h-4 w-4" /> },
    { id: "drafts", label: "Drafts", icon: <FileEdit className="h-4 w-4" /> },
    { id: "junk", label: "Junk", icon: <ShieldAlert className="h-4 w-4" /> },
    { id: "trash", label: "Trash", icon: <Trash2 className="h-4 w-4" /> },
  ];

  const folderMessages = useMemo(
    () =>
      messages.filter(
        (m) =>
          m.folder === folder &&
          (m.subject.toLowerCase().includes(mailSearch.toLowerCase()) ||
            m.fromName.toLowerCase().includes(mailSearch.toLowerCase()) ||
            m.preview.toLowerCase().includes(mailSearch.toLowerCase()))
      ),
    [messages, folder, mailSearch]
  );

  const selectedMessage =
    folderMessages.find((m) => m.id === selectedId) ?? folderMessages[0] ?? null;

  const filteredContacts = useMemo(
    () =>
      contacts.filter(
        (c) =>
          c.name.toLowerCase().includes(contactSearch.toLowerCase()) ||
          c.email.toLowerCase().includes(contactSearch.toLowerCase()) ||
          c.organization.toLowerCase().includes(contactSearch.toLowerCase())
      ),
    [contacts, contactSearch]
  );

  const selectedContact =
    filteredContacts.find((c) => c.id === selectedContactId) ?? filteredContacts[0] ?? null;

  // December 2026 calendar grid (Dec 1, 2026 is Tuesday => offset 2)
  const decDays = Array.from({ length: 31 }, (_, i) => i + 1);
  const leadingBlanks = 2;

  const inputCls =
    "w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-blue-500 focus:outline-none";

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      {/* Sub-app switcher bar */}
      <div className="flex items-center justify-between border-b border-slate-800/90 bg-slate-900/70 px-5 py-2.5">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setApp("mail")}
            className={`inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
              app === "mail" ? "bg-blue-600/20 text-blue-300 ring-1 ring-blue-500/30" : "text-slate-400 hover:bg-slate-800 hover:text-white"
            }`}
          >
            <Mail className="h-3.5 w-3.5" /> Webmail (JMAP)
          </button>
          <button
            type="button"
            onClick={() => setApp("calendar")}
            className={`inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
              app === "calendar" ? "bg-blue-600/20 text-blue-300 ring-1 ring-blue-500/30" : "text-slate-400 hover:bg-slate-800 hover:text-white"
            }`}
          >
            <CalendarIcon className="h-3.5 w-3.5" /> Calendar (CalDAV)
          </button>
          <button
            type="button"
            onClick={() => setApp("contacts")}
            className={`inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
              app === "contacts" ? "bg-blue-600/20 text-blue-300 ring-1 ring-blue-500/30" : "text-slate-400 hover:bg-slate-800 hover:text-white"
            }`}
          >
            <Users className="h-3.5 w-3.5" /> Contacts (CardDAV)
          </button>
        </div>

        <div className="flex items-center gap-3 text-xs text-slate-400">
          <span className="font-mono text-slate-300">foisal@foisal.org</span>
          <Badge variant="emerald">JMAP + DAV Synced</Badge>
        </div>
      </div>

      {/* 1. 3-PANE WEBMAIL */}
      {app === "mail" && (
        <div className="flex flex-1 overflow-hidden">
          {/* Pane 1: Folders */}
          <aside className="flex w-56 shrink-0 flex-col border-r border-slate-800/90 bg-slate-900/50 p-3">
            <Button className="w-full" onClick={() => setComposeOpen(true)}>
              <Plus className="h-4 w-4" /> Compose
            </Button>

            <nav className="mt-4 space-y-1">
              {folders.map((f) => {
                const count = messages.filter((m) => m.folder === f.id && (f.id === "inbox" ? m.unread : true)).length;
                const active = folder === f.id;
                return (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => {
                      setFolder(f.id);
                      const first = messages.find((m) => m.folder === f.id);
                      if (first) setSelectedId(first.id);
                    }}
                    className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-sm font-medium transition ${
                      active ? "bg-blue-600/15 text-blue-300" : "text-slate-400 hover:bg-slate-800/70 hover:text-white"
                    }`}
                  >
                    <span className="flex items-center gap-2.5">{f.icon}{f.label}</span>
                    {count > 0 && (
                      <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${active ? "bg-blue-500/20 text-blue-200" : "bg-slate-800 text-slate-400"}`}>
                        {count}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>

            <div className="mt-auto rounded-xl border border-slate-800 bg-slate-950/70 p-3 text-xs">
              <div className="flex justify-between text-slate-400">
                <span>Quota</span>
                <span className="font-mono text-slate-200">3.42 / 10 GB</span>
              </div>
              <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-800">
                <div className="h-full w-[34%] rounded-full bg-emerald-400" />
              </div>
              <p className="mt-2 text-[11px] text-slate-500">Engine: dovecrate JMAP/SSE</p>
            </div>
          </aside>

          {/* Pane 2: Message List */}
          <section className="flex w-96 shrink-0 flex-col border-r border-slate-800/90 bg-slate-950/40">
            <div className="border-b border-slate-800/80 p-3">
              <div className="relative">
                <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-500" />
                <input
                  className="w-full rounded-lg border border-slate-800 bg-slate-900/90 py-2 pr-3 pl-9 text-xs text-white placeholder-slate-500 focus:border-blue-500 focus:outline-none"
                  placeholder="Search messages (Tantivy FTS)..."
                  value={mailSearch}
                  onChange={(e) => setMailSearch(e.target.value)}
                />
              </div>
            </div>
            <div className="flex-1 divide-y divide-slate-800/60 overflow-y-auto">
              {folderMessages.map((m) => {
                const isSelected = selectedMessage?.id === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      setSelectedId(m.id);
                      setMessages((prev) => prev.map((x) => (x.id === m.id ? { ...x, unread: false } : x)));
                    }}
                    className={`block w-full p-3.5 text-left transition ${
                      isSelected ? "bg-blue-600/15 border-l-2 border-l-blue-400" : "hover:bg-slate-900/70"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className={`truncate text-xs ${m.unread ? "font-bold text-white" : "font-medium text-slate-300"}`}>
                        {m.fromName}
                      </span>
                      <span className="shrink-0 text-[11px] text-slate-500">{m.receivedAt}</span>
                    </div>
                    <p className={`mt-1 truncate text-xs ${m.unread ? "font-semibold text-blue-200" : "text-slate-200"}`}>
                      {m.subject}
                    </p>
                    <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-slate-400">{m.preview}</p>
                    <div className="mt-2 flex items-center gap-2">
                      {m.starred && <Star className="h-3 w-3 fill-amber-400 text-amber-400" />}
                      {m.hasAttachment && (
                        <span className="inline-flex items-center gap-1 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
                          <Paperclip className="h-2.5 w-2.5" /> {m.attachmentName}
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
              {folderMessages.length === 0 && (
                <div className="p-8 text-center text-xs text-slate-500">No messages in {folder}</div>
              )}
            </div>
          </section>

          {/* Pane 3: Message Reader */}
          <section className="flex flex-1 flex-col overflow-y-auto bg-slate-950/70 p-6">
            {selectedMessage ? (
              <div className="mx-auto w-full max-w-3xl space-y-5">
                <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-800 pb-4">
                  <div className="space-y-1.5">
                    <h2 className="text-lg font-bold text-white">{selectedMessage.subject}</h2>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                      <span className="font-semibold text-slate-200">{selectedMessage.fromName}</span>
                      <span className="font-mono text-slate-400">&lt;{selectedMessage.from}&gt;</span>
                      <span>→ {selectedMessage.to.join(", ")}</span>
                      <span>· {selectedMessage.receivedAt}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
                      <Badge variant={selectedMessage.spfPass ? "emerald" : "rose"}>
                        <CheckCircle2 className="h-3 w-3" /> SPF {selectedMessage.spfPass ? "Pass" : "Fail"}
                      </Badge>
                      <Badge variant={selectedMessage.dkimPass ? "emerald" : "rose"}>
                        DKIM {selectedMessage.dkimPass ? "Pass" : "Fail"}
                      </Badge>
                      <Badge variant={selectedMessage.dmarcPass ? "emerald" : "rose"}>
                        DMARC {selectedMessage.dmarcPass ? "Aligned" : "Fail"}
                      </Badge>
                      <Badge variant={selectedMessage.spamScore < 5 ? "slate" : "amber"}>
                        MxShield Score: {selectedMessage.spamScore.toFixed(1)}
                      </Badge>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        setCompTo(selectedMessage.from);
                        setCompSubj(`Re: ${selectedMessage.subject}`);
                        setComposeOpen(true);
                      }}
                    >
                      <Reply className="h-3.5 w-3.5" /> Reply
                    </Button>
                    <Button
                      variant="danger"
                      size="sm"
                      onClick={() => {
                        setMessages((prev) =>
                          prev.map((m) => (m.id === selectedMessage.id ? { ...m, folder: "trash" } : m))
                        );
                        onToast("Moved message to Trash");
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>

                {selectedMessage.hasAttachment && selectedMessage.attachmentName && (
                  <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-900/80 px-4 py-2.5 text-xs">
                    <span className="flex items-center gap-2 font-mono text-slate-200">
                      <Paperclip className="h-4 w-4 text-blue-400" /> {selectedMessage.attachmentName}
                    </span>
                    <Badge variant="emerald">ClamAV Clean</Badge>
                  </div>
                )}

                <div className="whitespace-pre-wrap rounded-xl border border-slate-800/80 bg-slate-900/50 p-5 text-sm leading-relaxed text-slate-200">
                  {selectedMessage.body}
                </div>
              </div>
            ) : (
              <div className="flex flex-1 items-center justify-center text-sm text-slate-500">
                Select a message to read
              </div>
            )}
          </section>
        </div>
      )}

      {/* 2. CALENDAR (CalDAV) */}
      {app === "calendar" && (
        <div className="flex-1 overflow-y-auto p-6">
          <div className="mx-auto max-w-6xl space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-white">December 2026 — CalDAV Calendar</h2>
                <p className="text-xs text-slate-400">Powered by <span className="font-mono text-slate-300">davbay</span> · RFC 5545 RRULE &amp; RFC 6638 Auto-Scheduling</p>
              </div>
              <div className="flex items-center gap-2">
                <CopyButton text="https://mail.foisal.org/dav/calendars/foisal@foisal.org/" label="Copy CalDAV URL" />
                <Button size="sm" onClick={() => setEventModal(true)}>
                  <Plus className="h-3.5 w-3.5" /> New Event
                </Button>
              </div>
            </div>

            <div className="grid gap-6 lg:grid-cols-3">
              <Card className="lg:col-span-2 p-4">
                <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-semibold uppercase text-slate-500 pb-2">
                  {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => <div key={d}>{d}</div>)}
                </div>
                <div className="grid grid-cols-7 gap-1.5">
                  {Array.from({ length: leadingBlanks }).map((_, i) => <div key={`b-${i}`} className="h-20 rounded-lg bg-slate-950/30" />)}
                  {decDays.map((day) => {
                    const iso = `2026-12-${String(day).padStart(2, "0")}`;
                    const dayEvents = events.filter((e) => e.date === iso);
                    const isToday = day === 18;
                    return (
                      <div
                        key={day}
                        className={`h-20 rounded-lg border p-1.5 text-xs ${
                          isToday ? "border-blue-500/60 bg-blue-500/10" : "border-slate-800/80 bg-slate-950/50"
                        }`}
                      >
                        <div className={`font-semibold ${isToday ? "text-blue-300" : "text-slate-400"}`}>{day}</div>
                        <div className="mt-1 space-y-1">
                          {dayEvents.map((ev) => (
                            <div
                              key={ev.id}
                              className="truncate rounded bg-blue-600/25 px-1.5 py-0.5 text-[10px] font-medium text-blue-200"
                            >
                              {ev.startTime} {ev.title}
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </Card>

              <Card className="p-5 space-y-3">
                <h3 className="text-sm font-semibold text-white">Upcoming Agenda</h3>
                {events.map((ev) => (
                  <div key={ev.id} className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <Badge variant={ev.color}>{ev.calendar}</Badge>
                      <span className="font-mono text-[11px] text-slate-400">{ev.date}</span>
                    </div>
                    <p className="text-sm font-semibold text-white">{ev.title}</p>
                    <p className="text-xs text-slate-400">{ev.startTime} – {ev.endTime}</p>
                    {ev.location && (
                      <p className="flex items-center gap-1 text-xs text-slate-400">
                        <MapPin className="h-3 w-3" /> {ev.location}
                      </p>
                    )}
                  </div>
                ))}
              </Card>
            </div>
          </div>
        </div>
      )}

      {/* 3. CONTACTS (CardDAV) */}
      {app === "contacts" && (
        <div className="flex flex-1 overflow-hidden">
          <aside className="flex w-80 shrink-0 flex-col border-r border-slate-800/90 bg-slate-900/50 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-white">CardDAV Addressbook</h3>
              <Button size="sm" onClick={() => setContactModal(true)}>
                <UserPlus className="h-3.5 w-3.5" /> New
              </Button>
            </div>
            <div className="relative">
              <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-500" />
              <input
                className="w-full rounded-lg border border-slate-800 bg-slate-950 py-2 pr-3 pl-9 text-xs text-white placeholder-slate-500 focus:border-blue-500 focus:outline-none"
                placeholder="Search contacts..."
                value={contactSearch}
                onChange={(e) => setContactSearch(e.target.value)}
              />
            </div>
            <div className="flex-1 space-y-1.5 overflow-y-auto">
              {filteredContacts.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setSelectedContactId(c.id)}
                  className={`w-full rounded-xl p-3 text-left transition ${
                    selectedContact?.id === c.id ? "bg-blue-600/15 ring-1 ring-blue-500/30" : "hover:bg-slate-800/60"
                  }`}
                >
                  <p className="text-sm font-semibold text-white">{c.name}</p>
                  <p className="font-mono text-xs text-slate-400">{c.email}</p>
                </button>
              ))}
            </div>
          </aside>

          <section className="flex-1 overflow-y-auto p-6">
            {selectedContact && (
              <Card className="mx-auto max-w-2xl p-6 space-y-5">
                <div className="flex items-start justify-between">
                  <div className="flex items-center gap-4">
                    <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-blue-600/20 text-xl font-bold text-blue-300 ring-1 ring-blue-500/30">
                      {selectedContact.name.split(" ").map((n) => n[0]).join("").slice(0, 2)}
                    </div>
                    <div>
                      <h2 className="text-lg font-bold text-white">{selectedContact.name}</h2>
                      <p className="text-xs text-slate-400">{selectedContact.role}</p>
                    </div>
                  </div>
                  <CopyButton text="https://mail.foisal.org/dav/addressbooks/foisal@foisal.org/" label="CardDAV URL" />
                </div>

                <div className="grid gap-3 sm:grid-cols-2 text-xs">
                  <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
                    <p className="text-slate-500">Email</p>
                    <p className="mt-1 font-mono text-white">{selectedContact.email}</p>
                  </div>
                  <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
                    <p className="flex items-center gap-1 text-slate-500"><Phone className="h-3 w-3" /> Phone</p>
                    <p className="mt-1 font-mono text-white">{selectedContact.phone}</p>
                  </div>
                  <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
                    <p className="flex items-center gap-1 text-slate-500"><Building2 className="h-3 w-3" /> Organization</p>
                    <p className="mt-1 text-white">{selectedContact.organization}</p>
                  </div>
                  <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
                    <p className="text-slate-500">Addressbook</p>
                    <p className="mt-1 text-white">{selectedContact.addressBook}</p>
                  </div>
                </div>
                <p className="text-xs leading-relaxed text-slate-400">{selectedContact.notes}</p>
              </Card>
            )}
          </section>
        </div>
      )}

      {/* Compose Modal */}
      <Modal open={composeOpen} onClose={() => setComposeOpen(false)} title="Compose Message" subtitle="Send via JMAP / mxwire Submission">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!compTo.trim() || !compSubj.trim()) return;
            const sent: WebmailMessage = {
              id: crypto.randomUUID(),
              folder: "sent",
              from: "foisal@foisal.org",
              fromName: "Foisal Islam",
              to: [compTo.trim()],
              subject: compSubj.trim(),
              preview: compBody.slice(0, 120),
              body: compBody,
              receivedAt: "Just now",
              unread: false,
              starred: false,
              hasAttachment: false,
              spamScore: 0,
              dkimPass: true,
              spfPass: true,
              dmarcPass: true,
            };
            setMessages((p) => [sent, ...p]);
            setComposeOpen(false);
            setCompTo("");
            setCompSubj("");
            setCompBody("");
            onToast(`Message sent to ${sent.to[0]}`);
          }}
          className="space-y-4"
        >
          <input required className={inputCls} placeholder="To (e.g. alice@example.com)" value={compTo} onChange={(e) => setCompTo(e.target.value)} />
          <input required className={inputCls} placeholder="Subject" value={compSubj} onChange={(e) => setCompSubj(e.target.value)} />
          <textarea rows={6} className={inputCls} placeholder="Write your message..." value={compBody} onChange={(e) => setCompBody(e.target.value)} />
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setComposeOpen(false)}>Cancel</Button>
            <Button type="submit"><Send className="h-3.5 w-3.5" /> Send</Button>
          </div>
        </form>
      </Modal>

      {/* Event Modal */}
      <Modal open={eventModal} onClose={() => setEventModal(false)} title="New Calendar Event" subtitle="Save VEVENT to davbay CalDAV">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!evTitle.trim()) return;
            setEvents((p) => [
              {
                id: crypto.randomUUID(),
                title: evTitle.trim(),
                date: evDate,
                startTime: evStart,
                endTime: evEnd,
                location: evLoc.trim(),
                calendar: "Engineering",
                color: "blue",
                attendees: ["foisal@foisal.org"],
                notes: "",
              },
              ...p,
            ]);
            setEventModal(false);
            setEvTitle("");
            setEvLoc("");
            onToast("Calendar event saved");
          }}
          className="space-y-3"
        >
          <input required className={inputCls} placeholder="Event title" value={evTitle} onChange={(e) => setEvTitle(e.target.value)} />
          <div className="grid grid-cols-3 gap-2">
            <input type="date" className={inputCls} value={evDate} onChange={(e) => setEvDate(e.target.value)} />
            <input type="time" className={inputCls} value={evStart} onChange={(e) => setEvStart(e.target.value)} />
            <input type="time" className={inputCls} value={evEnd} onChange={(e) => setEvEnd(e.target.value)} />
          </div>
          <input className={inputCls} placeholder="Location" value={evLoc} onChange={(e) => setEvLoc(e.target.value)} />
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setEventModal(false)}>Cancel</Button>
            <Button type="submit">Save Event</Button>
          </div>
        </form>
      </Modal>

      {/* Contact Modal */}
      <Modal open={contactModal} onClose={() => setContactModal(false)} title="New Contact" subtitle="Save vCard 4.0 to davbay CardDAV">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!ctName.trim() || !ctEmail.trim()) return;
            const c: ContactItem = {
              id: crypto.randomUUID(),
              name: ctName.trim(),
              email: ctEmail.trim(),
              phone: ctPhone.trim() || "—",
              organization: ctOrg.trim() || "—",
              role: "Contact",
              addressBook: "Personal",
              notes: "",
            };
            setContacts((p) => [c, ...p]);
            setSelectedContactId(c.id);
            setContactModal(false);
            setCtName("");
            setCtEmail("");
            setCtPhone("");
            setCtOrg("");
            onToast("Contact saved to CardDAV");
          }}
          className="space-y-3"
        >
          <input required className={inputCls} placeholder="Full name" value={ctName} onChange={(e) => setCtName(e.target.value)} />
          <input required type="email" className={inputCls} placeholder="Email address" value={ctEmail} onChange={(e) => setCtEmail(e.target.value)} />
          <input className={inputCls} placeholder="Phone" value={ctPhone} onChange={(e) => setCtPhone(e.target.value)} />
          <input className={inputCls} placeholder="Organization" value={ctOrg} onChange={(e) => setCtOrg(e.target.value)} />
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setContactModal(false)}>Cancel</Button>
            <Button type="submit">Save Contact</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
