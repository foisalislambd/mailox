// Real webmail / calendar / contacts data layer.
//
// Everything here talks to the mailox backend proxy
// (POST /api/v1/webmail/jmap, see src/api/routes/ui.rs), which authenticates
// the panel session (mailbox login cookie or API key) and forwards to the
// internal engines: dovecrate (JMAP) and davbay (CalDAV/CardDAV), pinning
// every call to the signed-in mailbox. There is NO demo-data fallback:
// failures throw with the server's real error message, and callers render
// honest empty/error states.

import { ensureCsrfToken, getStoredApiKey } from "./api";

// ---------------------------------------------------------------- identity

export interface MailboxIdentity {
  username: string;
  displayName: string;
  quotaBytes: number;
  usedBytes: number;
  active: boolean;
  davAccess: boolean;
}

export interface WhoAmI {
  username: string;
  isAdmin: boolean;
  mailbox: MailboxIdentity | null;
  liveEngines: boolean;
}

async function proxyPost<T>(payload: unknown): Promise<T> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json",
  };
  const key = getStoredApiKey();
  if (key) headers["X-API-Key"] = key;
  const csrf = await ensureCsrfToken();
  if (csrf) headers["X-CSRF-Token"] = csrf;
  let res: Response;
  try {
    res = await fetch("/api/v1/webmail/jmap", {
      method: "POST",
      headers,
      credentials: "same-origin",
      body: JSON.stringify(payload),
    });
  } catch {
    throw new Error("Cannot reach the mailox server. Check your connection and retry.");
  }
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    /* non-JSON error body handled below */
  }
  if (!res.ok) {
    const obj = (data ?? {}) as { message?: string; error?: string };
    throw new Error(obj.message ?? obj.error ?? `Request failed (HTTP ${res.status})`);
  }
  return data as T;
}

/**
 * Signed-in identity via the webmail proxy's whoami (works for mailbox
 * sessions, which GET /api/v1/auth/me rejects, and returns the mailbox
 * summary), falling back to /api/v1/auth/me. Throws when not signed in.
 */
export async function fetchWhoAmI(): Promise<WhoAmI> {
  try {
    return await proxyPost<WhoAmI>({ whoami: true });
  } catch (proxyErr) {
    // Fall back to /auth/me in case the proxy route is unavailable but an
    // admin session exists; surface the proxy error if both fail.
    try {
      const headers: Record<string, string> = { Accept: "application/json" };
      const key = getStoredApiKey();
      if (key) headers["X-API-Key"] = key;
      const res = await fetch("/api/v1/auth/me", { headers, credentials: "same-origin" });
      if (res.ok) {
        const me = (await res.json()) as { username: string };
        return { username: me.username, isAdmin: true, mailbox: null, liveEngines: false };
      }
    } catch {
      /* fall through */
    }
    throw proxyErr;
  }
}

// ------------------------------------------------------------------- JMAP

export interface JmapMailbox {
  id: string;
  name: string;
  role: string | null;
  parentId: string | null;
  totalEmails: number;
  unreadEmails: number;
}

export interface JmapAddress {
  name: string | null;
  email: string;
}

export interface JmapAttachment {
  blobId: string | null;
  name: string | null;
  type: string;
  size: number;
}

export interface JmapEmail {
  id: string;
  mailboxIds: Record<string, boolean>;
  keywords: Record<string, boolean>;
  from: JmapAddress[];
  to: JmapAddress[];
  cc: JmapAddress[];
  subject: string;
  preview: string;
  receivedAt: string;
  hasAttachment: boolean;
  attachments: JmapAttachment[];
  textBody: string;
  htmlBody: string | null;
  messageId: string[];
}

type JmapCall = [string, Record<string, unknown>, string];
type JmapResponse = [string, Record<string, unknown>, string];

const JMAP_USING = [
  "urn:ietf:params:jmap:core",
  "urn:ietf:params:jmap:mail",
  "urn:ietf:params:jmap:submission",
];

async function jmap(calls: JmapCall[]): Promise<JmapResponse[]> {
  const data = await proxyPost<{ methodResponses?: JmapResponse[] }>({
    using: JMAP_USING,
    methodCalls: calls,
  });
  if (!data || !Array.isArray(data.methodResponses)) {
    throw new Error("Mail engine returned an unexpected response.");
  }
  for (const [name, args] of data.methodResponses) {
    if (name === "error") {
      const type = typeof args.type === "string" ? args.type : "unknown";
      const desc = typeof args.description === "string" ? `: ${args.description}` : "";
      throw new Error(`Mail engine error (${type})${desc}`);
    }
  }
  return data.methodResponses;
}

function responseFor(responses: JmapResponse[], callId: string): Record<string, unknown> {
  const found = responses.find((r) => r[2] === callId);
  if (!found) throw new Error("Mail engine did not answer the request.");
  return found[1];
}

function asAddresses(value: unknown): JmapAddress[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((v): v is Record<string, unknown> => !!v && typeof v === "object")
    .map((v) => ({
      name: typeof v.name === "string" && v.name ? v.name : null,
      email: typeof v.email === "string" ? v.email : "",
    }))
    .filter((a) => a.email);
}

function bodyText(email: Record<string, unknown>, kind: "textBody" | "htmlBody"): string {
  const parts = email[kind];
  const values = (email.bodyValues ?? {}) as Record<string, { value?: string }>;
  if (!Array.isArray(parts)) return "";
  return parts
    .map((p) => {
      const partId = (p as Record<string, unknown>)?.partId;
      return typeof partId === "string" ? (values[partId]?.value ?? "") : "";
    })
    .join("\n");
}

function toJmapEmail(raw: Record<string, unknown>): JmapEmail {
  const attachments = Array.isArray(raw.attachments)
    ? raw.attachments
        .filter((a): a is Record<string, unknown> => !!a && typeof a === "object")
        .map((a) => ({
          blobId: typeof a.blobId === "string" ? a.blobId : null,
          name: typeof a.name === "string" ? a.name : null,
          type: typeof a.type === "string" ? a.type : "application/octet-stream",
          size: typeof a.size === "number" ? a.size : 0,
        }))
    : [];
  const html = bodyText(raw, "htmlBody");
  return {
    id: String(raw.id ?? ""),
    mailboxIds: (raw.mailboxIds ?? {}) as Record<string, boolean>,
    keywords: (raw.keywords ?? {}) as Record<string, boolean>,
    from: asAddresses(raw.from),
    to: asAddresses(raw.to),
    cc: asAddresses(raw.cc),
    subject: typeof raw.subject === "string" && raw.subject ? raw.subject : "(no subject)",
    preview: typeof raw.preview === "string" ? raw.preview : "",
    receivedAt: typeof raw.receivedAt === "string" ? raw.receivedAt : "",
    hasAttachment: raw.hasAttachment === true || attachments.length > 0,
    attachments,
    textBody: bodyText(raw, "textBody"),
    htmlBody: html ? html : null,
    messageId: Array.isArray(raw.messageId)
      ? raw.messageId.filter((m): m is string => typeof m === "string")
      : [],
  };
}

export async function jmapListMailboxes(): Promise<JmapMailbox[]> {
  const responses = await jmap([["Mailbox/get", { ids: null }, "mb"]]);
  const list = responseFor(responses, "mb").list;
  if (!Array.isArray(list)) return [];
  return list
    .filter((m): m is Record<string, unknown> => !!m && typeof m === "object")
    .map((m) => ({
      id: String(m.id ?? ""),
      name: typeof m.name === "string" ? m.name : String(m.id ?? ""),
      role: typeof m.role === "string" ? m.role : null,
      parentId: typeof m.parentId === "string" ? m.parentId : null,
      totalEmails: typeof m.totalEmails === "number" ? m.totalEmails : 0,
      unreadEmails: typeof m.unreadEmails === "number" ? m.unreadEmails : 0,
    }))
    .filter((m) => m.id);
}

const EMAIL_LIST_PROPERTIES = [
  "id", "mailboxIds", "keywords", "from", "to", "cc", "subject", "preview",
  "receivedAt", "hasAttachment", "attachments", "textBody", "htmlBody", "bodyValues", "messageId",
];

/** List (newest first) and fetch emails in one mailbox, optionally filtered. */
export async function jmapListEmails(
  mailboxId: string,
  opts: { search?: string; limit?: number } = {},
): Promise<JmapEmail[]> {
  const filter: Record<string, unknown> = { inMailbox: mailboxId };
  if (opts.search?.trim()) filter.text = opts.search.trim();
  const responses = await jmap([
    [
      "Email/query",
      {
        filter,
        sort: [{ property: "receivedAt", isAscending: false }],
        limit: opts.limit ?? 100,
        calculateTotal: true,
      },
      "q",
    ],
    [
      "Email/get",
      {
        "#ids": { resultOf: "q", name: "Email/query", path: "/ids" },
        properties: EMAIL_LIST_PROPERTIES,
        fetchTextBodyValues: true,
        fetchHTMLBodyValues: true,
        maxBodyValueBytes: 262144,
      },
      "g",
    ],
  ]);
  const list = responseFor(responses, "g").list;
  if (!Array.isArray(list)) return [];
  return list
    .filter((e): e is Record<string, unknown> => !!e && typeof e === "object")
    .map(toJmapEmail)
    .filter((e) => e.id);
}

export async function jmapSetKeywords(
  emailId: string,
  keywords: Record<string, boolean | null>,
): Promise<void> {
  const patch: Record<string, boolean | null> = {};
  for (const [k, v] of Object.entries(keywords)) patch[`keywords/${k}`] = v;
  const responses = await jmap([["Email/set", { update: { [emailId]: patch } }, "s"]]);
  const args = responseFor(responses, "s");
  const notUpdated = args.notUpdated as Record<string, { description?: string; type?: string }> | undefined;
  if (notUpdated?.[emailId]) {
    throw new Error(notUpdated[emailId].description ?? `Could not update message (${notUpdated[emailId].type ?? "error"})`);
  }
}

/** Move an email to another mailbox (archive/trash/restore). */
export async function jmapMoveEmail(emailId: string, toMailboxId: string): Promise<void> {
  const responses = await jmap([
    ["Email/set", { update: { [emailId]: { mailboxIds: { [toMailboxId]: true } } } }, "s"],
  ]);
  const args = responseFor(responses, "s");
  const notUpdated = args.notUpdated as Record<string, { description?: string; type?: string }> | undefined;
  if (notUpdated?.[emailId]) {
    throw new Error(notUpdated[emailId].description ?? `Could not move message (${notUpdated[emailId].type ?? "error"})`);
  }
}

export async function jmapDestroyEmail(emailId: string): Promise<void> {
  const responses = await jmap([["Email/set", { destroy: [emailId] }, "s"]]);
  const args = responseFor(responses, "s");
  const notDestroyed = args.notDestroyed as Record<string, { description?: string; type?: string }> | undefined;
  if (notDestroyed?.[emailId]) {
    throw new Error(notDestroyed[emailId].description ?? `Could not delete message (${notDestroyed[emailId].type ?? "error"})`);
  }
}

/** One attachment already uploaded to the mail store (see uploadAttachment). */
export interface UploadedAttachment {
  blobId: string;
  name: string;
  type: string;
  size: number;
}

export interface ComposeInput {
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  body: string;
  inReplyTo?: string | null;
  references?: string[];
  attachments?: UploadedAttachment[];
}

/**
 * Upload one compose attachment as raw bytes to
 * POST /api/v1/webmail/upload (25 MiB server limit), reporting real
 * upload progress (0-100) via XMLHttpRequest. Returns the blob reference
 * to pass in ComposeInput.attachments. Throws with the server's message.
 */
export async function uploadAttachment(
  file: File,
  onProgress?: (percent: number) => void,
): Promise<UploadedAttachment> {
  const csrf = await ensureCsrfToken();
  const apiKey = getStoredApiKey();
  return new Promise<UploadedAttachment>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/v1/webmail/upload");
    xhr.withCredentials = true;
    xhr.setRequestHeader("Content-Type", file.type || "application/octet-stream");
    if (csrf) xhr.setRequestHeader("X-CSRF-Token", csrf);
    if (apiKey) xhr.setRequestHeader("X-API-Key", apiKey);
    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && onProgress) {
        onProgress(Math.min(100, Math.round((ev.loaded / ev.total) * 100)));
      }
    };
    xhr.onload = () => {
      let data: { blobId?: unknown; size?: unknown; type?: unknown; message?: string; error?: string } | null =
        null;
      try {
        data = xhr.responseText ? JSON.parse(xhr.responseText) : null;
      } catch {
        /* non-JSON error body handled below */
      }
      if (xhr.status >= 200 && xhr.status < 300 && data && typeof data.blobId === "string") {
        onProgress?.(100);
        resolve({
          blobId: data.blobId,
          name: file.name,
          type: typeof data.type === "string" && data.type ? data.type : file.type || "application/octet-stream",
          size: typeof data.size === "number" ? data.size : file.size,
        });
        return;
      }
      reject(
        new Error(
          data?.message ??
            data?.error ??
            (xhr.status === 413
              ? `“${file.name}” is too large (25 MiB max per file).`
              : `Upload of “${file.name}” failed (HTTP ${xhr.status}).`),
        ),
      );
    };
    xhr.onerror = () =>
      reject(new Error(`Upload of “${file.name}” failed. Check your connection and retry.`));
    xhr.onabort = () => reject(new Error(`Upload of “${file.name}” was cancelled.`));
    xhr.send(file);
  });
}

/**
 * Same-origin download URL for a received attachment. With
 * `{ inline: true }` image attachments render in place (reader preview);
 * the server still forces download for non-image types.
 */
export function attachmentDownloadUrl(
  att: Pick<JmapAttachment, "blobId" | "name">,
  opts: { inline?: boolean } = {},
): string | null {
  if (!att.blobId) return null;
  const url = `/api/v1/webmail/download/${encodeURIComponent(att.blobId)}/${encodeURIComponent(att.name ?? "attachment")}`;
  return opts.inline ? `${url}?inline=1` : url;
}

function parseAddresses(list: string[]): JmapAddress[] {
  return list.map((email) => ({ name: null, email }));
}


/** Email/set create payload shared by send + draft-save. */
function composeCreate(input: ComposeInput, draftsId: string): Record<string, unknown> {
  const emailCreate = composeCreate(input, draftsId);
  if (input.attachments?.length) {
    emailCreate.attachments = input.attachments.map((a) => ({
      blobId: a.blobId,
      name: a.name,
      type: a.type,
    }));
  }
  return emailCreate;
}

/**
 * Send a real message: Email/set creates it in Drafts, then
 * EmailSubmission/set submits it (moving it to Sent on success).
 * Throws with the engine's reason when either step is rejected.
 */
export async function jmapSendEmail(
  input: ComposeInput,
  mailboxByRole: Record<string, string>,
  identityId: string | null,
): Promise<void> {
  const draftsId = mailboxByRole["drafts"];
  const sentId = mailboxByRole["sent"];
  if (!draftsId) {
    throw new Error("No Drafts mailbox exists on the server, so mail cannot be composed/sent.");
  }
  const emailCreate: Record<string, unknown> = {
    mailboxIds: { [draftsId]: true },
    keywords: { $draft: true },
    to: parseAddresses(input.to),
    subject: input.subject,
    bodyStructure: { type: "text/plain", partId: "body" },
    bodyValues: { body: { value: input.body } },
  };
  if (input.cc.length) emailCreate.cc = parseAddresses(input.cc);
  if (input.bcc.length) emailCreate.bcc = parseAddresses(input.bcc);
  if (input.inReplyTo) emailCreate.inReplyTo = [input.inReplyTo];
  if (input.references?.length) emailCreate.references = input.references;

  const createResponses = await jmap([["Email/set", { create: { draft: emailCreate } }, "c"]]);
  const createArgs = responseFor(createResponses, "c");
  const created = (createArgs.created ?? {}) as Record<string, { id?: string }>;
  const emailId = created["draft"]?.id;
  if (!emailId) {
    const notCreated = (createArgs.notCreated ?? {}) as Record<
      string,
      { description?: string; type?: string }
    >;
    throw new Error(
      notCreated["draft"]?.description ??
        `Mail engine rejected the message (${notCreated["draft"]?.type ?? "unknown error"})`,
    );
  }

  const submission: Record<string, unknown> = {
    emailId,
    envelope: {
      mailFrom: { email: "" }, // pinned to the signed-in mailbox by the proxy
      rcptTo: [...input.to, ...input.cc, ...input.bcc].map((email) => ({ email })),
    },
  };
  if (identityId) submission.identityId = identityId;
  const onSuccess: Record<string, unknown> = { "keywords/$draft": null };
  if (sentId) onSuccess.mailboxIds = { [sentId]: true };

  const subResponses = await jmap([
    ["EmailSubmission/set", { create: { send: submission }, onSuccessUpdateEmail: { "#send": onSuccess } }, "s"],
  ]);
  const subArgs = responseFor(subResponses, "s");
  const subCreated = (subArgs.created ?? {}) as Record<string, unknown>;
  if (!subCreated["send"]) {
    const notCreated = (subArgs.notCreated ?? {}) as Record<
      string,
      { description?: string; type?: string }
    >;
    throw new Error(
      notCreated["send"]?.description ??
        `Submission failed (${notCreated["send"]?.type ?? "unknown error"}). The draft was saved in Drafts.`,
    );
  }
}

/** Save a compose draft in the Drafts mailbox. Returns the new email id. */
export async function jmapSaveDraft(
  input: ComposeInput,
  draftsMailboxId: string,
): Promise<string> {
  const emailCreate = composeCreate(input, draftsMailboxId);
  const responses = await jmap([["Email/set", { create: { draft: emailCreate } }, "c"]]);
  const args = responseFor(responses, "c");
  const created = (args.created ?? {}) as Record<string, { id?: string }>;
  const id = created["draft"]?.id;
  if (!id) {
    const notCreated = (args.notCreated ?? {}) as Record<string, { description?: string; type?: string }>;
    throw new Error(notCreated["draft"]?.description ?? "Mail engine rejected the draft.");
  }
  return id;
}

/** First submission identity id, or null when the engine has none. */
export async function jmapIdentityId(): Promise<string | null> {
  try {
    const responses = await jmap([["Identity/get", { ids: null }, "i"]]);
    const list = responseFor(responses, "i").list;
    if (Array.isArray(list) && list.length > 0) {
      const id = (list[0] as Record<string, unknown>)?.id;
      return typeof id === "string" ? id : null;
    }
  } catch {
    /* identity is optional for many engines; submission will say if required */
  }
  return null;
}

// -------------------------------------------------------------------- DAV

export interface DavResult {
  status: number;
  contentType: string;
  etag: string | null;
  body: string;
}

/**
 * One CalDAV/CardDAV request through the backend proxy, pinned server-side
 * to the signed-in user's own collections. Throws on transport/auth/engine
 * failure and on DAV error statuses (pass `allowStatuses` for expected
 * 404s during discovery).
 */
export async function davRequest(
  method: string,
  path: string,
  opts: { body?: string; contentType?: string; depth?: string; allowStatuses?: number[] } = {},
): Promise<DavResult> {
  const result = await proxyPost<DavResult>({
    davProxy: {
      method,
      path,
      body: opts.body,
      contentType: opts.contentType,
      depth: opts.depth,
    },
  });
  const ok = (result.status >= 200 && result.status < 300) || result.status === 207;
  if (!ok && !(opts.allowStatuses ?? []).includes(result.status)) {
    const snippet = result.body.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 200);
    throw new Error(`DAV ${method} ${path} failed (HTTP ${result.status})${snippet ? `: ${snippet}` : ""}`);
  }
  return result;
}

export function davUserSegment(username: string): string {
  return encodeURIComponent(username);
}

/** DAV hrefs may come back as absolute URLs; the proxy wants paths. */
export function normalizeDavHref(href: string): string {
  const trimmed = href.trim();
  try {
    if (/^https?:\/\//i.test(trimmed)) return new URL(trimmed).pathname;
  } catch {
    /* keep raw */
  }
  return trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
}

export interface DavCollection {
  href: string;
  displayName: string;
  isCalendar: boolean;
  isAddressBook: boolean;
}

function xmlUnescape(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

/** Parse a DAV multistatus body into per-href property blocks. */
export function parseMultistatus(xml: string): { href: string; block: string }[] {
  const out: { href: string; block: string }[] = [];
  const responseRe = /<(?:[A-Za-z0-9_-]+:)?response[\s>][\s\S]*?<\/(?:[A-Za-z0-9_-]+:)?response>/g;
  for (const match of xml.matchAll(responseRe)) {
    const block = match[0];
    const hrefMatch = block.match(/<(?:[A-Za-z0-9_-]+:)?href[^>]*>([^<]*)<\//);
    if (hrefMatch) out.push({ href: xmlUnescape(hrefMatch[1].trim()), block });
  }
  return out;
}

function propText(block: string, localName: string): string | null {
  const re = new RegExp(`<(?:[A-Za-z0-9_-]+:)?${localName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:[A-Za-z0-9_-]+:)?${localName}>`);
  const m = block.match(re);
  return m ? xmlUnescape(m[1].trim()) : null;
}

const COLLECTION_PROPFIND = `<?xml version="1.0" encoding="utf-8"?>
<propfind xmlns="DAV:"><prop><displayname/><resourcetype/></prop></propfind>`;

/**
 * Discover the user's calendar/addressbook collections. When the home set
 * does not exist yet (404), returns [] so callers can offer/create the
 * default collection instead of showing fake data.
 */
export async function davListCollections(
  username: string,
  kind: "calendars" | "addressbooks",
): Promise<DavCollection[]> {
  const home = `/dav/${kind}/${davUserSegment(username)}/`;
  const res = await davRequest("PROPFIND", home, {
    body: COLLECTION_PROPFIND,
    contentType: "application/xml; charset=utf-8",
    depth: "1",
    allowStatuses: [404],
  });
  if (res.status === 404) return [];
  const homeNorm = decodeURIComponent(home).replace(/\/$/, "");
  return parseMultistatus(res.body)
    .map(({ href, block }) => ({ href: normalizeDavHref(href), block }))
    .filter(({ href }) => decodeURIComponent(href).replace(/\/$/, "") !== homeNorm)
    .map(({ href, block }) => ({
      href,
      displayName: propText(block, "displayname") || href.split("/").filter(Boolean).pop() || href,
      isCalendar: /calendar/i.test(block) && /resourcetype/i.test(block),
      isAddressBook: /addressbook/i.test(block),
    }));
}

/** Create the default collection (calendar or address book) for the user. */
export async function davCreateDefaultCollection(
  username: string,
  kind: "calendars" | "addressbooks",
): Promise<string> {
  const name = kind === "calendars" ? "personal" : "contacts";
  const display = kind === "calendars" ? "Personal" : "Contacts";
  const href = `/dav/${kind}/${davUserSegment(username)}/${name}/`;
  const typeTag = kind === "calendars" ? "calendar" : "addressbook";
  const ns = kind === "calendars" ? "urn:ietf:params:xml:ns:caldav" : "urn:ietf:params:xml:ns:carddav";
  const body = `<?xml version="1.0" encoding="utf-8"?>
<mkcol xmlns="DAV:" xmlns:C="${ns}"><set><prop><resourcetype><collection/><C:${typeTag}/></resourcetype><displayname>${display}</displayname></prop></set></mkcol>`;
  await davRequest("MKCOL", href, {
    body,
    contentType: "application/xml; charset=utf-8",
    allowStatuses: [405], // already exists
  });
  return href;
}

// ------------------------------------------------------- iCalendar / vCard

export interface DavEvent {
  href: string;
  uid: string;
  title: string;
  start: Date;
  end: Date | null;
  allDay: boolean;
  location: string;
  description: string;
  recurrence: string | null;
  attendees: string[];
  calendarHref: string;
  calendarName: string;
}

export interface DavContact {
  href: string;
  uid: string;
  name: string;
  email: string;
  phone: string;
  organization: string;
  role: string;
  notes: string;
  categories: string[];
  bookHref: string;
  bookName: string;
}

function unfoldLines(text: string): string[] {
  return text.replace(/\r\n[ \t]/g, "").replace(/\n[ \t]/g, "").split(/\r\n|\n/);
}

function parseIcsFields(text: string): Map<string, { params: string; value: string }[]> {
  const fields = new Map<string, { params: string; value: string }[]>();
  for (const line of unfoldLines(text)) {
    const idx = line.indexOf(":");
    if (idx < 0) continue;
    const left = line.slice(0, idx);
    const semi = left.indexOf(";");
    const name = (semi >= 0 ? left.slice(0, semi) : left).toUpperCase();
    const params = semi >= 0 ? left.slice(semi + 1) : "";
    const value = line.slice(idx + 1);
    const arr = fields.get(name) ?? [];
    arr.push({ params, value });
    fields.set(name, arr);
  }
  return fields;
}

function icsUnescape(s: string): string {
  return s
    .replace(/\\n/gi, "\n")
    .replace(/\\,/g, ",")
    .replace(/\\;/g, ";")
    .replace(/\\\\/g, "\\");
}

export function icsEscape(s: string): string {
  return s
    .replace(/\\/g, "\\\\")
    .replace(/\n/g, "\\n")
    .replace(/,/g, "\\,")
    .replace(/;/g, "\\;");
}

/** Parse an iCalendar date/date-time (UTC Z, floating, or DATE value). */
export function parseIcsDate(value: string, params: string): { date: Date; allDay: boolean } | null {
  const v = value.trim();
  const dateOnly = /VALUE=DATE/i.test(params) || /^\d{8}$/.test(v);
  const m = v.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?/);
  if (!m) {
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? null : { date: d, allDay: false };
  }
  const [, y, mo, da, h, mi, sec, z] = m;
  if (dateOnly || h === undefined) {
    return { date: new Date(Number(y), Number(mo) - 1, Number(da)), allDay: true };
  }
  if (z) {
    return {
      date: new Date(Date.UTC(Number(y), Number(mo) - 1, Number(da), Number(h), Number(mi), Number(sec ?? 0))),
      allDay: false,
    };
  }
  return {
    date: new Date(Number(y), Number(mo) - 1, Number(da), Number(h), Number(mi), Number(sec ?? 0)),
    allDay: false,
  };
}

export function formatIcsUtc(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}T${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`;
}

export function parseVEvent(
  ics: string,
  href: string,
  calendarHref: string,
  calendarName: string,
): DavEvent | null {
  const begin = ics.indexOf("BEGIN:VEVENT");
  const end = ics.indexOf("END:VEVENT");
  if (begin < 0 || end < 0) return null;
  const f = parseIcsFields(ics.slice(begin, end));
  const first = (name: string) => f.get(name)?.[0];
  const dtstart = first("DTSTART");
  if (!dtstart) return null;
  const start = parseIcsDate(dtstart.value, dtstart.params);
  if (!start) return null;
  const dtend = first("DTEND");
  const endParsed = dtend ? parseIcsDate(dtend.value, dtend.params) : null;
  return {
    href,
    uid: first("UID")?.value.trim() ?? href,
    title: icsUnescape(first("SUMMARY")?.value ?? "(no title)"),
    start: start.date,
    end: endParsed?.date ?? null,
    allDay: start.allDay,
    location: icsUnescape(first("LOCATION")?.value ?? ""),
    description: icsUnescape(first("DESCRIPTION")?.value ?? ""),
    recurrence: first("RRULE")?.value.trim() ?? null,
    attendees: (f.get("ATTENDEE") ?? []).map((a) =>
      a.value.replace(/^mailto:/i, "").trim(),
    ),
    calendarHref,
    calendarName,
  };
}

export function buildVEvent(input: {
  uid: string;
  title: string;
  start: Date;
  end: Date;
  location: string;
  description: string;
}): string {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//mailox//webmail//EN",
    "BEGIN:VEVENT",
    `UID:${input.uid}`,
    `DTSTAMP:${formatIcsUtc(new Date())}`,
    `DTSTART:${formatIcsUtc(input.start)}`,
    `DTEND:${formatIcsUtc(input.end)}`,
    `SUMMARY:${icsEscape(input.title)}`,
  ];
  if (input.location.trim()) lines.push(`LOCATION:${icsEscape(input.location.trim())}`);
  if (input.description.trim()) lines.push(`DESCRIPTION:${icsEscape(input.description.trim())}`);
  lines.push("END:VEVENT", "END:VCALENDAR", "");
  return lines.join("\r\n");
}

export function parseVCard(
  vcf: string,
  href: string,
  bookHref: string,
  bookName: string,
): DavContact | null {
  if (!/BEGIN:VCARD/i.test(vcf)) return null;
  const f = parseIcsFields(vcf);
  const first = (name: string) => f.get(name)?.[0]?.value ?? "";
  const name =
    icsUnescape(first("FN")).trim() ||
    icsUnescape(first("N")).split(";").filter(Boolean).reverse().join(" ").trim();
  if (!name && !first("EMAIL")) return null;
  return {
    href,
    uid: first("UID").trim() || href,
    name: name || first("EMAIL"),
    email: first("EMAIL").trim(),
    phone: first("TEL").trim(),
    organization: icsUnescape(first("ORG")).split(";")[0].trim(),
    role: icsUnescape(first("TITLE")).trim(),
    notes: icsUnescape(first("NOTE")).trim(),
    categories: first("CATEGORIES")
      ? first("CATEGORIES").split(",").map((c) => icsUnescape(c).trim()).filter(Boolean)
      : [],
    bookHref,
    bookName,
  };
}

export function buildVCard(input: {
  uid: string;
  name: string;
  email: string;
  phone: string;
  organization: string;
  role: string;
  notes: string;
  category: string;
}): string {
  const lines = [
    "BEGIN:VCARD",
    "VERSION:3.0",
    `UID:${input.uid}`,
    `FN:${icsEscape(input.name)}`,
  ];
  if (input.email.trim()) lines.push(`EMAIL;TYPE=INTERNET:${input.email.trim()}`);
  if (input.phone.trim()) lines.push(`TEL:${input.phone.trim()}`);
  if (input.organization.trim()) lines.push(`ORG:${icsEscape(input.organization.trim())}`);
  if (input.role.trim()) lines.push(`TITLE:${icsEscape(input.role.trim())}`);
  if (input.category.trim()) lines.push(`CATEGORIES:${icsEscape(input.category.trim())}`);
  if (input.notes.trim()) lines.push(`NOTE:${icsEscape(input.notes.trim())}`);
  lines.push("END:VCARD", "");
  return lines.join("\r\n");
}

/** REPORT calendar-query / addressbook-query returning object data. */
export async function davQueryObjects(
  collectionHref: string,
  kind: "calendar" | "addressbook",
): Promise<{ href: string; data: string }[]> {
  const ns = kind === "calendar" ? "urn:ietf:params:xml:ns:caldav" : "urn:ietf:params:xml:ns:carddav";
  const queryTag = kind === "calendar" ? "calendar-query" : "addressbook-query";
  const dataTag = kind === "calendar" ? "calendar-data" : "address-data";
  const filter =
    kind === "calendar"
      ? `<C:filter><C:comp-filter name="VCALENDAR"><C:comp-filter name="VEVENT"/></C:comp-filter></C:filter>`
      : `<C:filter/>`;
  const body = `<?xml version="1.0" encoding="utf-8"?>
<C:${queryTag} xmlns:D="DAV:" xmlns:C="${ns}"><D:prop><D:getetag/><C:${dataTag}/></D:prop>${filter}</C:${queryTag}>`;
  const res = await davRequest("REPORT", collectionHref, {
    body,
    contentType: "application/xml; charset=utf-8",
    depth: "1",
    allowStatuses: [404],
  });
  if (res.status === 404) return [];
  const out: { href: string; data: string }[] = [];
  for (const { href, block } of parseMultistatus(res.body)) {
    const data = propText(block, dataTag);
    if (data && /BEGIN:(VCALENDAR|VCARD)/i.test(data)) {
      out.push({ href: normalizeDavHref(href), data });
    }
  }
  return out;
}

export function newUid(prefix: string): string {
  const rand =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}-${rand}@mailox`;
}
