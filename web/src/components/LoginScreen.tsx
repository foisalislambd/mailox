import { useState } from "react";
import { ArrowRight, Eye, EyeOff, Info, KeyRound, Loader2, ShieldCheck } from "lucide-react";
import { MailoxLogo } from "./MailoxLogo";
import { mailoxApi, setStoredApiKey } from "../lib/api";
import { isAdminUser, type CurrentUser } from "../types/api";

interface LoginScreenProps {
  onSuccess: (target: "/webmail" | "/admin/overview", user: CurrentUser) => void;
}

function InfoTip({ label, text, end = false }: { label: string; text: string; end?: boolean }) {
  return (
    <span className="mx-tip">
      <button
        type="button"
        aria-label={label}
        className="flex h-6 w-6 items-center justify-center rounded-full text-[var(--text-muted)] hover:text-[var(--text-primary)]"
      >
        <Info className="h-3.5 w-3.5" />
      </button>
      <span role="tooltip" className={`mx-tip-bubble ${end ? "mx-tip-bubble-end" : ""}`}>
        {text}
      </span>
    </span>
  );
}

export function LoginScreen({ onSuccess }: LoginScreenProps) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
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

  return (
    <div className="flex min-h-dvh items-center justify-center bg-[var(--bg-canvas)] px-4 py-8">
      <div className="mx-pop w-full max-w-[380px] rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 shadow-sm sm:p-7">
        <div className="mb-6 flex items-center gap-3">
          <MailoxLogo size={34} />
          <div className="min-w-0">
            <h1 className="text-base font-semibold tracking-tight text-[var(--text-primary)]">
              Sign in
            </h1>
            <p className="truncate font-mono text-xs text-[var(--text-muted)]">{hostname}</p>
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="mx-fade mb-4 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2.5 text-xs font-medium break-words text-rose-700 dark:text-rose-300"
          >
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="login-username" className="mx-label">
              Email / username
            </label>
            <input
              id="login-username"
              type="text"
              autoComplete="username"
              autoFocus
              required
              value={username}
              disabled={submitting}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="you@example.com"
              className="mx-input"
            />
          </div>

          <div>
            <label htmlFor="login-password" className="mx-label">
              Password
            </label>
            <div className="relative">
              <input
                id="login-password"
                type={showPassword ? "text" : "password"}
                autoComplete="current-password"
                required
                value={password}
                disabled={submitting}
                onChange={(e) => setPassword(e.target.value)}
                className="mx-input pr-11"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? "Hide password" : "Show password"}
                className="absolute top-1/2 right-1 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <div>
            <div className="mb-1 flex items-center justify-between">
              <label htmlFor="login-totp" className="text-xs font-medium text-[var(--text-secondary)]">
                2FA code <span className="font-normal text-[var(--text-muted)]">(if enabled)</span>
              </label>
              <InfoTip
                end
                label="About the 2FA code"
                text="6-digit code from your authenticator app. Leave empty if 2FA is off."
              />
            </div>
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
              className="mx-input font-mono tracking-[0.3em]"
            />
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="mx-btn mx-btn-primary group min-h-11 w-full text-sm"
          >
            {submitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Signing in…
              </>
            ) : (
              <>
                Sign in
                <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
              </>
            )}
          </button>
        </form>

        {showApiKey && (
          <div className="mx-fade mt-5 space-y-2.5 border-t border-[var(--border-hairline)] pt-5">
            <div className="flex items-center justify-between">
              <label htmlFor="login-api-key" className="text-xs font-medium text-[var(--text-secondary)]">
                Admin API key
              </label>
              <InfoTip
                end
                label="About API key sign-in"
                text="For admins with an API key from Access settings. Normal users sign in above."
              />
            </div>
            <input
              id="login-api-key"
              type="password"
              autoComplete="off"
              value={apiKey}
              disabled={submitting}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder="Paste API key"
              className="mx-input font-mono text-xs"
            />
            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleApiKeySignIn()}
              className="mx-btn mx-btn-outline w-full"
            >
              {submitting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <KeyRound className="h-4 w-4 text-[var(--text-secondary)]" />
              )}
              Sign in with API key
            </button>
          </div>
        )}

        <div className="mt-5 flex items-center justify-between gap-2 border-t border-[var(--border-hairline)] pt-3 text-[11px] text-[var(--text-muted)]">
          <span className="flex min-w-0 items-center gap-1">
            <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
            <span className="truncate">{hostname}</span>
          </span>
          <button
            type="button"
            onClick={() => setShowApiKey((v) => !v)}
            aria-expanded={showApiKey}
            className="-mr-2 flex min-h-10 shrink-0 items-center gap-1 rounded-md px-2 font-medium hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <KeyRound className="h-3.5 w-3.5" />
            {showApiKey ? "Hide API key" : "Use API key"}
          </button>
        </div>
      </div>
    </div>
  );
}
