/**
 * Easy-use admin helpers (Worker B): impersonation API, password
 * generation/strength, client-setup text, clipboard and validation.
 * Kept out of lib/api.ts so parallel workers don't collide there.
 */
import { ensureCsrfToken, getStoredApiKey } from "./api";
import type { CurrentUser } from "../types/api";

export function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** Only super admins may impersonate (backend enforces this too). */
export function isSuperAdmin(user: CurrentUser | null | undefined): boolean {
  return (user?.role ?? "").toLowerCase() === "super_admin";
}

/**
 * POST /api/v1/auth/impersonate {email} — swaps the session to the mailbox
 * user (super-admin only). Caller should hard-navigate to /webmail after,
 * since the whole identity changed. stopImpersonation() returns to admin.
 */
async function impersonateRequest(path: string, body?: unknown): Promise<void> {
  const headers: Record<string, string> = { Accept: "application/json" };
  const key = getStoredApiKey();
  if (key) headers["X-API-Key"] = key;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const csrf = await ensureCsrfToken();
  if (csrf) headers["X-CSRF-Token"] = csrf;
  const res = await fetch(path, {
    method: "POST",
    headers,
    credentials: "include",
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    let msg = "";
    try {
      const j = JSON.parse(text) as { error?: string; message?: string };
      msg = j.error ?? j.message ?? "";
    } catch {
      msg = text.trim().length <= 200 ? text.trim() : "";
    }
    throw new Error(msg || `HTTP ${res.status}`);
  }
}

export function impersonateMailbox(email: string): Promise<void> {
  return impersonateRequest("/api/v1/auth/impersonate", { email });
}

export function stopImpersonation(): Promise<void> {
  return impersonateRequest("/api/v1/auth/impersonate/stop");
}

/** Copy text; returns false instead of throwing so callers can toast. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

// --- Passwords -----------------------------------------------------------

const PW_SETS = [
  "abcdefghjkmnpqrstuvwxyz",
  "ABCDEFGHJKMNPQRSTUVWXYZ",
  "23456789",
  "!@#$%^&*()-_=+",
];

/** Cryptographically random password, guaranteed one char per set. */
export function generatePassword(length = 16): string {
  const all = PW_SETS.join("");
  const rand = (n: number) => {
    const buf = new Uint32Array(1);
    // Rejection sampling to avoid modulo bias.
    const limit = Math.floor(0xffffffff / n) * n;
    do {
      crypto.getRandomValues(buf);
    } while (buf[0] >= limit);
    return buf[0] % n;
  };
  const chars = PW_SETS.map((s) => s[rand(s.length)]);
  while (chars.length < length) chars.push(all[rand(all.length)]);
  for (let i = chars.length - 1; i > 0; i--) {
    const j = rand(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join("");
}

export interface PasswordStrength {
  /** 0 (empty) .. 4 (strong) */
  score: 0 | 1 | 2 | 3 | 4;
  label: string;
  hint: string;
}

export function passwordStrength(pw: string): PasswordStrength {
  if (!pw) return { score: 0, label: "", hint: "At least 10 characters." };
  let points = 0;
  if (pw.length >= 10) points++;
  if (pw.length >= 14) points++;
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(pw)).length;
  if (classes >= 3) points++;
  if (classes === 4 && pw.length >= 12) points++;
  const score = Math.min(4, Math.max(1, points)) as PasswordStrength["score"];
  const label = ["", "Weak", "Fair", "Good", "Strong"][score];
  const hint =
    pw.length < 10
      ? `${10 - pw.length} more character${10 - pw.length === 1 ? "" : "s"} needed (min 10).`
      : classes < 3
        ? "Mix upper/lowercase, numbers and symbols."
        : "";
  return { score, label, hint };
}

// --- Client setup / share text ------------------------------------------

export function mailHost(): string {
  return window.location.hostname;
}

/** Plain-text IMAP/POP3/SMTP settings for one mailbox (copy-paste ready). */
export function clientSettingsText(email: string, host = mailHost()): string {
  return [
    `Email: ${email}`,
    `IMAP: ${host} · port 993 · SSL/TLS`,
    `POP3: ${host} · port 995 · SSL/TLS`,
    `SMTP: ${host} · port 587 · STARTTLS`,
    `Username: ${email}`,
    `Webmail: ${window.location.origin}/webmail`,
  ].join("\n");
}

/** Everything a new user needs, in one copyable block. */
export function shareSummaryText(email: string, password: string, host = mailHost()): string {
  return [
    `Your email account is ready`,
    ``,
    `Email: ${email}`,
    `Password: ${password}`,
    `Webmail: ${window.location.origin}/webmail`,
    ``,
    `Mail app settings`,
    `IMAP: ${host} · port 993 · SSL/TLS`,
    `POP3: ${host} · port 995 · SSL/TLS`,
    `SMTP: ${host} · port 587 · STARTTLS`,
    `Username: ${email} (same password)`,
  ].join("\n");
}

// --- Validation ----------------------------------------------------------

const DOMAIN_RE = /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/i;
const LOCAL_RE = /^[a-z0-9](?:[a-z0-9._%+-]*[a-z0-9])?$/i;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function domainError(value: string): string {
  const v = value.trim().toLowerCase();
  if (!v) return "Enter a domain, e.g. example.com";
  if (v.includes("://") || v.includes("/")) return "Domain only — no https:// or paths.";
  if (v.includes("@")) return "Domain only — no @. Use example.com, not you@example.com.";
  if (!DOMAIN_RE.test(v)) return "Enter a valid domain, e.g. example.com";
  return "";
}

export function localPartError(value: string): string {
  const v = value.trim();
  if (!v) return "Enter the part before @, e.g. sales";
  if (v.includes("@")) return "Only the part before @ — pick the domain on the right.";
  if (v.includes("..")) return "No double dots.";
  if (!LOCAL_RE.test(v)) return "Letters, numbers, dots, underscores and hyphens only.";
  return "";
}

export function emailError(value: string, what = "email address"): string {
  const v = value.trim();
  if (!v) return `Enter an ${what}.`;
  if (!EMAIL_RE.test(v)) return `Enter a valid ${what}, e.g. sales@example.com`;
  return "";
}

/** Comma/space separated destinations; returns "" when all look valid. */
export function destinationsError(value: string): string {
  const parts = value.split(/[,\s]+/).map((s) => s.trim()).filter(Boolean);
  if (parts.length === 0) return "Enter at least one destination mailbox.";
  const bad = parts.find((p) => !EMAIL_RE.test(p));
  if (bad) return `“${bad}” is not a valid email address.`;
  return "";
}
