import { ensureCsrfToken, getStoredApiKey } from "../../lib/api";
import type { CurrentUser } from "../../types/api";

/**
 * Admin "login as" (impersonation) — Worker A contract:
 *   POST /api/v1/auth/impersonate        { email }
 *   POST /api/v1/auth/impersonate/stop
 *   GET  /api/v1/auth/me  →  includes `impersonated_by` while impersonating
 *
 * Kept here (not lib/api.ts) so the shell can ship it independently; when
 * lib/api.ts grows first-class methods these helpers can delegate to them.
 * Requests mirror apiRequest: session cookie + stored API key + CSRF token.
 */

/** `impersonated_by` may arrive as a username string or an object. */
export type ImpersonatedBy =
  | string
  | { username?: string; email?: string }
  | boolean
  | null
  | undefined;

export type CurrentUserWithImpersonation = CurrentUser & {
  impersonated_by?: ImpersonatedBy;
};

/** Admin identity behind the impersonation, or null when not impersonating. */
export function impersonatedBy(user: CurrentUser | null | undefined): string | null {
  const raw = (user as CurrentUserWithImpersonation | null | undefined)?.impersonated_by;
  if (!raw) return null;
  if (typeof raw === "string") return raw;
  if (typeof raw === "object") return raw.username ?? raw.email ?? "admin";
  return "admin"; // boolean true
}

export function isImpersonating(user: CurrentUser | null | undefined): boolean {
  return impersonatedBy(user) !== null;
}

async function impersonateRequest(path: string, body?: unknown): Promise<unknown> {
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
  const text = await res.text();
  let data: unknown;
  try {
    data = text ? JSON.parse(text) : undefined;
  } catch {
    data = undefined;
  }
  if (!res.ok) {
    const errJson = (data ?? {}) as { error?: string; message?: string };
    const plain = text.trim();
    const msg = errJson.error ?? errJson.message ?? (plain.length <= 200 ? plain : "");
    throw new Error(msg || `Request failed (HTTP ${res.status})`);
  }
  return data;
}

/** Start viewing as `email`. Caller should refresh /auth/me afterwards. */
export async function startImpersonation(email: string): Promise<void> {
  await impersonateRequest("/api/v1/auth/impersonate", { email });
}

/** Stop impersonating and return to the admin identity. */
export async function stopImpersonation(): Promise<void> {
  await impersonateRequest("/api/v1/auth/impersonate/stop");
}

/** Plain-language version of an impersonation error for toasts/banners. */
export function impersonationError(err: unknown, action: "start" | "stop"): string {
  const raw = err instanceof Error ? err.message : "";
  if (/404|not found/i.test(raw)) {
    return "Login-as is not available on this server yet.";
  }
  if (/403|forbidden|permission|not allowed/i.test(raw)) {
    return action === "start"
      ? "You don't have permission to log in as that mailbox."
      : "Couldn't return to your admin account. Try signing out and back in.";
  }
  if (/401|unauthorized/i.test(raw)) {
    return "Your session expired. Sign in again.";
  }
  return raw
    ? `${action === "start" ? "Couldn't log in as that mailbox" : "Couldn't return to admin"}: ${raw}`
    : action === "start"
      ? "Couldn't log in as that mailbox. Please try again."
      : "Couldn't return to your admin account. Please try again.";
}
