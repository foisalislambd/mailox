import { useState } from "react";
import { ArrowRight, KeyRound, ShieldCheck } from "lucide-react";
import { MailoxLogo } from "./MailoxLogo";
import { mailoxApi, setStoredApiKey } from "../lib/api";
import { isAdminUser, type CurrentUser } from "../types/api";

interface LoginScreenProps {
  onSuccess: (target: "/webmail" | "/admin/overview", user: CurrentUser) => void;
}

export function LoginScreen({ onSuccess }: LoginScreenProps) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [totp, setTotp] = useState("");
  const [showApiKey, setShowApiKey] = useState(false);
  const [apiKey, setApiKey] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const hostname = window.location.hostname;

  const finish = (user: CurrentUser) => {
    onSuccess(isAdminUser(user) ? "/admin/overview" : "/webmail", user);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const login = await mailoxApi.login({
        username: username.trim(),
        password,
        ...(totp.trim() ? { totp_code: totp.trim() } : {}),
      });
      // Prefer the full identity from /auth/me; fall back to the login body.
      let user: CurrentUser;
      try {
        user = await mailoxApi.me();
      } catch {
        user = {
          username: login.username,
          is_admin: login.is_admin,
          role: login.role,
          allowed_domains: [],
          read_only: false,
          expires_at: login.expires_at,
        };
      }
      finish(user);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sign-in failed. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleApiKeySignIn = async () => {
    const key = apiKey.trim();
    if (!key) {
      setError("Enter an API key first.");
      return;
    }
    setError(null);
    setSubmitting(true);
    setStoredApiKey(key);
    try {
      const user = await mailoxApi.me();
      finish(user);
    } catch (err) {
      setStoredApiKey("");
      setError(
        err instanceof Error
          ? `API key rejected: ${err.message}`
          : "API key rejected. Please check the key and try again."
      );
    } finally {
      setSubmitting(false);
    }
  };

  const inputClass =
    "w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--accent)] disabled:opacity-60";

  return (
    <div className="flex min-h-screen items-center justify-center bg-[var(--bg-canvas)] px-4">
      <div className="w-full max-w-[380px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-7 shadow-sm">
        <div className="mb-6 flex items-center gap-3">
          <MailoxLogo size={32} />
          <div>
            <h1 className="text-base font-semibold tracking-tight text-[var(--text-primary)]">
              Sign in to Mailox
            </h1>
            <p className="text-xs text-[var(--text-secondary)]">
              {hostname} · Rust Mail Suite
            </p>
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="mb-4 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs font-medium text-rose-700 dark:text-rose-300"
          >
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3.5">
          <div>
            <label
              htmlFor="login-username"
              className="mb-1 block text-xs font-medium text-[var(--text-secondary)]"
            >
              Email address / username
            </label>
            <input
              id="login-username"
              type="text"
              autoComplete="username"
              required
              value={username}
              disabled={submitting}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="you@example.com"
              className={inputClass}
            />
          </div>

          <div>
            <label
              htmlFor="login-password"
              className="mb-1 block text-xs font-medium text-[var(--text-secondary)]"
            >
              Password
            </label>
            <input
              id="login-password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              disabled={submitting}
              onChange={(e) => setPassword(e.target.value)}
              className={inputClass}
            />
          </div>

          <div>
            <label
              htmlFor="login-totp"
              className="mb-1 flex items-center justify-between text-xs font-medium text-[var(--text-secondary)]"
            >
              <span>2FA Authenticator Code</span>
              <span className="font-normal text-[var(--text-muted)]">If enabled</span>
            </label>
            <input
              id="login-totp"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={totp}
              disabled={submitting}
              onChange={(e) => setTotp(e.target.value)}
              placeholder="000000"
              className={`${inputClass} font-mono tracking-widest`}
            />
          </div>

          <div className="pt-1">
            <button
              type="submit"
              disabled={submitting}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-[var(--accent)] px-4 py-2.5 text-sm font-medium text-white transition hover:bg-[var(--accent-hover)] disabled:opacity-60"
            >
              {submitting ? "Signing in…" : "Sign in"}
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </form>

        {showApiKey && (
          <div className="mt-4 space-y-2 border-t border-[var(--border-hairline)] pt-4">
            <label
              htmlFor="login-api-key"
              className="block text-xs font-medium text-[var(--text-secondary)]"
            >
              Admin API Key
            </label>
            <input
              id="login-api-key"
              type="password"
              autoComplete="off"
              value={apiKey}
              disabled={submitting}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder="Paste API key"
              className={`${inputClass} font-mono text-xs`}
            />
            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleApiKeySignIn()}
              className="flex w-full items-center justify-center gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-2 text-xs font-medium text-[var(--text-primary)] transition hover:bg-[var(--bg-hover)] disabled:opacity-60"
            >
              <KeyRound className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
              Sign in with API key
            </button>
          </div>
        )}

        <div className="mt-5 flex items-center justify-between border-t border-[var(--border-hairline)] pt-4 text-[11px] text-[var(--text-muted)]">
          <span className="flex items-center gap-1">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
            {hostname}
          </span>
          <button
            type="button"
            onClick={() => setShowApiKey((v) => !v)}
            className="flex items-center gap-1 hover:text-[var(--text-primary)]"
          >
            <KeyRound className="h-3 w-3" />
            {showApiKey ? "Hide API Key" : "Use API Key"}
          </button>
        </div>
      </div>
    </div>
  );
}
