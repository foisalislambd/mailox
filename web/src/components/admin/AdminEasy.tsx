/**
 * Shared easy-use admin building blocks: copy buttons, empty states,
 * generated-password field, share summary and client-setup panel.
 * Existing ZenPanel tokens only (var(--…), mx-btn / mx-input / mx-label).
 */
import { useEffect, useState, type ReactNode } from "react";
import { Check, Copy, Eye, EyeOff, RefreshCw } from "lucide-react";
import {
  clientSettingsText,
  copyText,
  generatePassword,
  passwordStrength,
  shareSummaryText,
} from "../../lib/adminEasy";

/** Small copy button with transient "Copied" feedback. */
export function CopyButton({
  text,
  label = "Copy",
  copiedLabel = "Copied",
  ariaLabel,
  onFail,
  className = "",
}: {
  text: string;
  label?: string;
  copiedLabel?: string;
  ariaLabel?: string;
  onFail?: () => void;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = window.setTimeout(() => setCopied(false), 1500);
    return () => window.clearTimeout(t);
  }, [copied]);
  return (
    <button
      type="button"
      aria-label={ariaLabel ?? label}
      onClick={() => {
        void copyText(text).then((ok) => (ok ? setCopied(true) : onFail?.()));
      }}
      className={`inline-flex min-h-10 shrink-0 items-center gap-1 rounded-lg px-2 text-[11px] font-semibold text-[var(--accent-text)] transition-colors hover:bg-[var(--bg-hover)] ${className}`}
    >
      {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
      {copied ? copiedLabel : label}
    </button>
  );
}

/** Clear empty state with exactly one primary action. */
export function EmptyState({
  icon,
  title,
  hint,
  actionLabel,
  onAction,
}: {
  icon?: ReactNode;
  title: string;
  hint?: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <div className="flex flex-col items-center px-4 py-10 text-center">
      {icon && <span className="mb-2 text-[var(--text-muted)]">{icon}</span>}
      <p className="text-[13px] font-medium text-[var(--text-primary)]">{title}</p>
      {hint && <p className="mt-1 max-w-sm text-xs text-[var(--text-muted)]">{hint}</p>}
      {actionLabel && onAction && (
        <button type="button" onClick={onAction} className="mx-btn mx-btn-primary mt-3.5">
          {actionLabel}
        </button>
      )}
    </div>
  );
}

/** Inline validation message (render nothing when empty). */
export function FieldError({ id, message }: { id: string; message: string }) {
  if (!message) return null;
  return (
    <p id={id} role="alert" className="mt-1 text-[11px] text-rose-700 dark:text-rose-400">
      {message}
    </p>
  );
}

const STRENGTH_BAR = ["", "bg-rose-500", "bg-amber-500", "bg-lime-500", "bg-emerald-500"];

/**
 * Password input with generate / show-hide / copy and a strength meter.
 * `autoGenerate` pre-fills a strong password once on mount.
 */
export function PasswordField({
  id,
  label = "Password",
  value,
  onChange,
  autoGenerate = false,
  onCopyFail,
}: {
  id: string;
  label?: string;
  value: string;
  onChange: (v: string) => void;
  autoGenerate?: boolean;
  onCopyFail?: () => void;
}) {
  const [show, setShow] = useState(autoGenerate);
  useEffect(() => {
    if (autoGenerate && !value) onChange(generatePassword());
    // Only on mount; parent owns the value after that.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const strength = passwordStrength(value);
  return (
    <div>
      <label className="mx-label" htmlFor={id}>
        {label}
      </label>
      <span className="relative block">
        <input
          id={id}
          required
          type={show ? "text" : "password"}
          autoComplete="new-password"
          autoCapitalize="none"
          spellCheck={false}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          aria-describedby={`${id}-strength`}
          className="mx-input pr-[7.5rem] font-mono"
        />
        <span className="absolute top-1/2 right-0 flex -translate-y-1/2 items-center">
          <button
            type="button"
            onClick={() => {
              onChange(generatePassword());
              setShow(true);
            }}
            aria-label="Generate a strong password"
            title="Generate"
            className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-[var(--text-muted)] transition-colors hover:text-[var(--accent-text)]"
          >
            <RefreshCw className="h-4 w-4" />
          </button>
          <CopyButton text={value} label="" ariaLabel="Copy password" onFail={onCopyFail} className="w-10 justify-center px-0" />
          <button
            type="button"
            onClick={() => setShow((v) => !v)}
            aria-label={show ? "Hide password" : "Show password"}
            aria-pressed={show}
            className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-[var(--text-muted)] transition-colors hover:text-[var(--text-primary)]"
          >
            {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
          </button>
        </span>
      </span>
      <div id={`${id}-strength`} aria-live="polite" className="mt-1.5">
        <div className="flex items-center gap-2">
          <span className="flex flex-1 gap-1" aria-hidden="true">
            {[1, 2, 3, 4].map((i) => (
              <span
                key={i}
                className={`h-1 flex-1 rounded-full ${i <= strength.score ? STRENGTH_BAR[strength.score] : "bg-[var(--bg-subtle)]"}`}
              />
            ))}
          </span>
          {strength.label && (
            <span className="text-[11px] font-medium text-[var(--text-secondary)]">{strength.label}</span>
          )}
        </div>
        {strength.hint && <p className="mt-1 text-[11px] text-[var(--text-muted)]">{strength.hint}</p>}
      </div>
    </div>
  );
}

/** Post-create hand-over block: email + password + settings, one copy. */
export function ShareSummary({
  email,
  password,
  onCopyFail,
}: {
  email: string;
  password: string;
  onCopyFail?: () => void;
}) {
  const text = shareSummaryText(email, password);
  return (
    <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/10 p-3.5 text-xs">
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold text-emerald-800 dark:text-emerald-200">
          Share this with the user
        </span>
        <CopyButton text={text} label="Copy all" onFail={onCopyFail} />
      </div>
      <pre className="mt-2 font-mono text-[11.5px] break-all whitespace-pre-wrap text-emerald-900 dark:text-emerald-100">
        {text}
      </pre>
      <p className="mt-2 text-[11px] text-emerald-800/80 dark:text-emerald-200/80">
        The password is shown only here — copy it before closing.
      </p>
    </div>
  );
}

/** Per-mailbox IMAP/POP3/SMTP setup panel with copy-all. */
export function ClientSetupPanel({
  email,
  onCopyFail,
}: {
  email: string;
  onCopyFail?: () => void;
}) {
  const host = window.location.hostname;
  const rows: [string, string][] = [
    ["IMAP", `${host} · 993 · SSL/TLS`],
    ["POP3", `${host} · 995 · SSL/TLS`],
    ["SMTP", `${host} · 587 · STARTTLS`],
    ["Username", email],
    ["Webmail", `${window.location.origin}/webmail`],
  ];
  return (
    <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3.5 text-xs">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="font-semibold text-[var(--text-primary)]">Mail app settings</span>
        <CopyButton text={clientSettingsText(email)} label="Copy all" onFail={onCopyFail} className="-my-2" />
      </div>
      <dl className="space-y-1 font-mono text-[11.5px]">
        {rows.map(([k, v]) => (
          <div key={k} className="flex flex-wrap gap-x-2">
            <dt className="w-20 shrink-0 text-[var(--text-muted)]">{k}</dt>
            <dd className="min-w-0 break-all text-[var(--text-secondary)]">{v}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
