import { useEffect, useId, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Eye,
  EyeOff,
  Info,
  KeyRound,
  Loader2,
  TriangleAlert,
} from "lucide-react";
import { MailoxLogo } from "./MailoxLogo";
import { isTotpRequiredError, mailoxApi, setStoredApiKey } from "../lib/api";
import { isAdminUser, type CurrentUser } from "../types/api";

const REMEMBER_KEY = "mailox_remember_email";

function rememberedEmail(): string {
  try {
    return localStorage.getItem(REMEMBER_KEY) ?? "";
  } catch {
    return "";
  }
}

/** Plain-language sign-in errors (never raw HTTP / server jargon). */
function plainLoginError(err: unknown): string {
  const raw = err instanceof Error ? err.message : "";
  const status = (err as { status?: number } | null)?.status;
  if (isTotpRequiredError(err)) {
    // Normally handled by switching to the 2FA step, never shown.
    return "Enter your 2FA code to finish signing in.";
  }
  if (/totp|2fa|two-factor|authenticator|one-time/i.test(raw)) {
    return "That 2FA code didn't work. Wait for a fresh code in your authenticator app and try again.";
  }
  if (status === 429 || /rate|too many|locked|lockout|try again later/i.test(raw)) {
    return "Too many sign-in tries. Wait a few minutes, then try again.";
  }
  if (status === 401 || status === 403 || /invalid|incorrect|wrong|credential|unauthorized|forbidden/i.test(raw)) {
    return "Email or password is wrong. Check both (and Caps Lock) and try again.";
  }
  if (/failed to fetch|network|load failed|offline/i.test(raw)) {
    return "Can't reach the mail server. Check your connection and try again.";
  }
  if (status !== undefined && status >= 500) {
    return "The mail server hit a problem. Wait a moment and try again.";
  }
  return raw && raw.length <= 160 ? raw : "Sign-in failed. Please try again.";
}

interface LoginScreenProps {
  onSuccess: (target: "/webmail" | "/admin/overview", user: CurrentUser) => void;
}

function InfoTip({ label, text, end = false }: { label: string; text: string; end?: boolean }) {
  const tipId = useId();
  return (
    <span className="mx-tip -my-1.5">
      <button
        type="button"
        aria-label={label}
        aria-describedby={tipId}
        className="flex h-9 w-9 items-center justify-center rounded-full text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none"
      >
        <Info aria-hidden className="h-3.5 w-3.5" />
      </button>
      <span id={tipId} role="tooltip" className={`mx-tip-bubble ${end ? "mx-tip-bubble-end" : ""}`}>
        {text}
      </span>
    </span>
  );
}

export function LoginScreen({ onSuccess }: LoginScreenProps) {
  // Two-step sign-in: "credentials" (email + password only, no 2FA
  // field) first; the separate "totp" screen appears only when the
  // server answers totp_required after the password verifies.
  const [step, setStep] = useState<"credentials" | "totp">("credentials");
  const [username, setUsername] = useState(rememberedEmail);
  const [rememberEmail, setRememberEmail] = useState(() => rememberedEmail() !== "");
  // The password stays in memory only while on the 2FA step, because
  // the server re-verifies password + code together (no partial
  // session is issued at step 1). It is never stored, and Back clears
  // it (email is kept for convenience).
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [totp, setTotp] = useState("");
  const [showApiKey, setShowApiKey] = useState(false);
  const [apiKey, setApiKey] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState<null | "password" | "totp" | "apiKey">(null);
  const [capsLock, setCapsLock] = useState(false);
  const [showApiKeyValue, setShowApiKeyValue] = useState(false);
  const usernameRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const totpRef = useRef<HTMLInputElement>(null);
  const apiKeyRef = useRef<HTMLInputElement>(null);
  const inFlightRef = useRef(false);
  const focusPasswordOnReturnRef = useRef(false);

  // Autofocus only with a fine pointer: on touch it pops the keyboard and
  // scrolls the form before the user has seen the screen.
  useEffect(() => {
    if (window.matchMedia("(hover: hover) and (pointer: fine)").matches) {
      // Remembered email: go straight to the password field.
      if (rememberedEmail()) passwordRef.current?.focus();
      else usernameRef.current?.focus();
    }
  }, []);

  useEffect(() => {
    if (showApiKey) apiKeyRef.current?.focus();
  }, [showApiKey]);

  // Focus management across steps: code input on entering the 2FA
  // step; password field when returning via Back.
  useEffect(() => {
    if (step === "totp") {
      totpRef.current?.focus();
    } else if (focusPasswordOnReturnRef.current) {
      focusPasswordOnReturnRef.current = false;
      passwordRef.current?.focus();
    }
  }, [step]);

  const edit = (fn: (v: string) => void) => (e: React.ChangeEvent<HTMLInputElement>) => {
    fn(e.target.value);
    if (error) setError(null);
  };

  const hostname = window.location.hostname;

  const finish = (user: CurrentUser) => {
    onSuccess(isAdminUser(user) ? "/admin/overview" : "/webmail", user);
  };

  const persistRememberedEmail = () => {
    try {
      if (rememberEmail && username.trim()) {
        localStorage.setItem(REMEMBER_KEY, username.trim());
      } else {
        localStorage.removeItem(REMEMBER_KEY);
      }
    } catch {
      // storage unavailable; sign-in still works
    }
  };

  /** One login attempt; step 1 sends no code, step 2 sends it. Throws on failure. */
  const attemptLogin = async (totpCode?: string) => {
    const login = await mailoxApi.login({
      username: username.trim(),
      password,
      ...(totpCode ? { totp_code: totpCode } : {}),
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
    persistRememberedEmail();
    setPassword("");
    setTotp("");
    finish(user);
  };

  const handleCredentialsSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setError(null);
    setSubmitting("password");
    try {
      await attemptLogin();
    } catch (err) {
      if (isTotpRequiredError(err)) {
        // Password verified, 2FA enabled: move to the 2FA screen.
        setTotp("");
        setError(null);
        setStep("totp");
      } else {
        setError(plainLoginError(err));
        passwordRef.current?.select();
      }
    } finally {
      inFlightRef.current = false;
      setSubmitting(null);
    }
  };

  const submitTotp = async (code: string) => {
    if (inFlightRef.current || code.length !== 6) return;
    inFlightRef.current = true;
    setError(null);
    setSubmitting("totp");
    try {
      await attemptLogin(code);
    } catch (err) {
      // Wrong code (or any other failure): stay on the 2FA step,
      // clear the code so a fresh one can be typed straight away.
      setError(plainLoginError(err));
      setTotp("");
      requestAnimationFrame(() => totpRef.current?.focus());
    } finally {
      inFlightRef.current = false;
      setSubmitting(null);
    }
  };

  const handleTotpSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (totp.length !== 6) {
      setError("Enter the 6-digit code from your authenticator app.");
      totpRef.current?.focus();
      return;
    }
    void submitTotp(totp);
  };

  const handleBackToCredentials = () => {
    if (inFlightRef.current) return;
    // Secure + usable: keep the email, clear code and password.
    setTotp("");
    setPassword("");
    setShowPassword(false);
    setCapsLock(false);
    setError(null);
    focusPasswordOnReturnRef.current = true;
    setStep("credentials");
  };

  const handleApiKeySignIn = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const key = apiKey.trim();
    if (!key) {
      setError("Enter an API key first.");
      return;
    }
    setError(null);
    setSubmitting("apiKey");
    setStoredApiKey(key);
    try {
      const user = await mailoxApi.me();
      finish(user);
    } catch (err) {
      setStoredApiKey("");
      setError("That API key was rejected. Check the key and try again.");
    } finally {
      setSubmitting(null);
    }
  };

  const busy = submitting !== null;

  return (
    <div className="grid min-h-dvh grid-rows-[auto_1fr] bg-[var(--bg-surface)] lg:grid-cols-2 lg:grid-rows-1">
      <a href="#login-main" className="mx-skip-link">
        Skip to sign-in form
      </a>
      {/* Aligned split-screen brand panel: solid blue in both themes,
          stacked on top on small screens like the design. */}
      <div className="flex flex-col justify-center bg-[#195de7] px-[7%] py-8 text-white lg:p-[10%]">
        <div className="flex items-center gap-2.5 text-[30px] font-[730] tracking-[-0.055em] lg:text-[2.6rem]">
          <MailoxLogo size={48} decorative className="h-auto w-10 text-white lg:w-12" />
          mailox
        </div>
        <p className="mt-3 text-xl font-[660] tracking-[-0.045em] lg:mt-4 lg:text-[1.75rem] lg:leading-[1.3]">
          Self-hosted email, built with Rust.
        </p>
      </div>
      <main id="login-main" tabIndex={-1} className="flex items-center justify-center px-6 py-10 pb-[max(2.5rem,env(safe-area-inset-bottom))] outline-none">
      <div className="mx-pop w-full max-w-[390px]">
        <div className="mb-[18px]">
          <h1 className="text-[1.75rem] leading-[1.3] font-[660] tracking-[-0.045em] text-[var(--text-primary)]">
            {step === "totp" ? "Two-factor authentication" : "Sign in"}
          </h1>
          {step === "totp" ? (
            <p className="mt-1 text-sm break-words text-[var(--text-muted)]">
              Enter the code for{" "}
              <span className="font-medium break-all text-[var(--text-secondary)]">
                {username.trim()}
              </span>
            </p>
          ) : (
            <p className="mt-1 truncate font-mono text-xs text-[var(--text-muted)]">{hostname}</p>
          )}
        </div>

        {error && (
          <div
            id="login-error"
            role="alert"
            className="mx-fade mb-4 flex gap-2 rounded-lg border border-[#bd3742]/30 bg-[#fff0f0] px-3 py-2.5 text-xs font-medium break-words text-[#bd3742] dark:border-[#ffa3a8]/30 dark:bg-[#451e2b] dark:text-[#ffa3a8]"
          >
            <TriangleAlert aria-hidden className="mt-px h-3.5 w-3.5 shrink-0" />
            <span className="min-w-0">{error}</span>
          </div>
        )}

        {step === "credentials" ? (
        <>
        <form onSubmit={handleCredentialsSubmit} className="space-y-[18px]">
          <div>
            <label htmlFor="login-username" className="mx-label">
              Email / username
            </label>
            <input
              ref={usernameRef}
              id="login-username"
              name="username"
              type="text"
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="next"
              required
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? "login-error" : undefined}
              value={username}
              disabled={busy}
              onChange={edit(setUsername)}
              placeholder="you@example.com"
              className="mx-input text-base sm:text-sm"
            />
          </div>

          <div>
            <label htmlFor="login-password" className="mx-label">
              Password
            </label>
            <div className="relative">
              <input
                ref={passwordRef}
                id="login-password"
                name="password"
                type={showPassword ? "text" : "password"}
                autoComplete="current-password"
                enterKeyHint="go"
                required
                aria-invalid={error ? true : undefined}
                aria-describedby={
                  [error ? "login-error" : null, capsLock ? "login-capslock" : null]
                    .filter(Boolean)
                    .join(" ") || undefined
                }
                value={password}
                disabled={busy}
                onChange={edit(setPassword)}
                onKeyDown={(e) => setCapsLock(e.getModifierState?.("CapsLock") ?? false)}
                onKeyUp={(e) => setCapsLock(e.getModifierState?.("CapsLock") ?? false)}
                onBlur={() => setCapsLock(false)}
                className="mx-input pr-12 text-base sm:text-sm"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? "Hide password" : "Show password"}
                aria-pressed={showPassword}
                className="absolute top-1/2 right-0.5 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none"
              >
                {showPassword ? (
                  <EyeOff aria-hidden className="h-4 w-4" />
                ) : (
                  <Eye aria-hidden className="h-4 w-4" />
                )}
              </button>
            </div>
            {capsLock && (
              <p id="login-capslock" role="status" className="mt-1 text-xs font-medium text-[#995900] dark:text-[#ffcc7c]">
                Caps Lock is on
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <label className="flex min-h-10 cursor-pointer items-center gap-2 text-[13px] font-medium text-[var(--text-secondary)]">
              <input
                type="checkbox"
                checked={rememberEmail}
                disabled={busy}
                onChange={(e) => setRememberEmail(e.target.checked)}
                className="h-4 w-4 shrink-0 accent-[var(--accent)]"
              />
              Remember my email
            </label>
            <span className="text-xs text-[var(--text-muted)]">
              Forgot password? Ask your admin to reset it.
            </span>
          </div>

          <button
            type="submit"
            disabled={busy}
            aria-busy={submitting === "password"}
            className="mx-btn mx-btn-primary group w-full"
          >
            {submitting === "password" ? (
              <>
                <Loader2 aria-hidden className="h-4 w-4 animate-spin motion-reduce:animate-none" />
                Signing in…
              </>
            ) : (
              <>
                Sign in
                <ArrowRight aria-hidden className="h-4 w-4 transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none" />
              </>
            )}
          </button>
        </form>

        {showApiKey && (
          <form
            onSubmit={(e) => void handleApiKeySignIn(e)}
            className="mx-fade mt-5 space-y-2.5 border-t border-[var(--border-hairline)] pt-5"
          >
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
            <div className="relative">
              <input
                ref={apiKeyRef}
                id="login-api-key"
                name="api-key"
                type={showApiKeyValue ? "text" : "password"}
                autoComplete="off"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="go"
                value={apiKey}
                disabled={busy}
                onChange={edit(setApiKey)}
                placeholder="Paste API key"
                className="mx-input pr-12 font-mono text-base sm:text-xs"
              />
              <button
                type="button"
                onClick={() => setShowApiKeyValue((v) => !v)}
                aria-label={showApiKeyValue ? "Hide API key" : "Show API key"}
                aria-pressed={showApiKeyValue}
                className="absolute top-1/2 right-0.5 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none"
              >
                {showApiKeyValue ? (
                  <EyeOff aria-hidden className="h-4 w-4" />
                ) : (
                  <Eye aria-hidden className="h-4 w-4" />
                )}
              </button>
            </div>
            <button
              type="submit"
              disabled={busy || !apiKey.trim()}
              aria-busy={submitting === "apiKey"}
              className="mx-btn mx-btn-outline w-full"
            >
              {submitting === "apiKey" ? (
                <Loader2 aria-hidden className="h-4 w-4 animate-spin motion-reduce:animate-none" />
              ) : (
                <KeyRound aria-hidden className="h-4 w-4 text-[var(--text-secondary)]" />
              )}
              Sign in with API key
            </button>
          </form>
        )}

        <div className="mt-5 flex items-center justify-end border-t border-[var(--border-hairline)] pt-3 text-[11px] text-[var(--text-muted)]">
          <button
            type="button"
            onClick={() => {
              setShowApiKey((v) => !v);
              setError(null);
            }}
            aria-expanded={showApiKey}
            aria-controls="login-api-key"
            className="-mr-2 flex min-h-10 shrink-0 items-center gap-1 rounded-md px-2 font-medium hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none"
          >
            <KeyRound aria-hidden className="h-3.5 w-3.5" />
            {showApiKey ? "Hide API key" : "Use API key"}
          </button>
        </div>
        </>
        ) : (
        <form onSubmit={handleTotpSubmit} className="mx-fade space-y-[18px]">
          <div>
            <label htmlFor="login-totp" className="mx-label">
              6-digit code
            </label>
            <input
              ref={totpRef}
              id="login-totp"
              name="totp"
              type="text"
              inputMode="numeric"
              pattern="[0-9]*"
              autoComplete="one-time-code"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="go"
              autoFocus
              maxLength={6}
              required
              aria-invalid={error ? true : undefined}
              aria-describedby={
                [error ? "login-error" : null, "login-totp-hint"].filter(Boolean).join(" ")
              }
              value={totp}
              disabled={busy}
              onChange={(e) => {
                const digits = e.target.value.replace(/\D/g, "").slice(0, 6);
                setTotp(digits);
                if (error) setError(null);
                // Auto-verify as soon as the full code is in (typed or pasted).
                if (digits.length === 6) void submitTotp(digits);
              }}
              placeholder="000000"
              className="mx-input text-center font-mono text-lg tracking-[0.35em]"
            />
            <p id="login-totp-hint" className="mt-1.5 text-xs text-[var(--text-muted)]">
              From your authenticator app. It refreshes every 30 seconds.
            </p>
          </div>

          <button
            type="submit"
            disabled={busy || totp.length !== 6}
            aria-busy={submitting === "totp"}
            className="mx-btn mx-btn-primary group w-full"
          >
            {submitting === "totp" ? (
              <>
                <Loader2 aria-hidden className="h-4 w-4 animate-spin motion-reduce:animate-none" />
                Verifying…
              </>
            ) : (
              <>
                Verify
                <ArrowRight aria-hidden className="h-4 w-4 transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none" />
              </>
            )}
          </button>

          <button
            type="button"
            onClick={handleBackToCredentials}
            disabled={busy}
            className="mx-btn mx-btn-outline w-full"
          >
            <ArrowLeft aria-hidden className="h-4 w-4 text-[var(--text-secondary)]" />
            Back to sign in
          </button>

          <p className="text-center text-xs text-[var(--text-muted)]">
            Lost your authenticator? Ask your admin to reset 2FA for your account.
          </p>
        </form>
        )}
      </div>
      </main>
    </div>
  );
}
