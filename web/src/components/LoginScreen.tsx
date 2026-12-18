import { useState } from "react";
import { ArrowRight, KeyRound, Lock, ShieldCheck } from "lucide-react";
import { MailoxLogo } from "./MailoxLogo";
import { getStoredApiKey, setStoredApiKey } from "../lib/api";

interface LoginScreenProps {
  onSuccess: (target: "/webmail" | "/admin/overview") => void;
}

export function LoginScreen({ onSuccess }: LoginScreenProps) {
  const [email, setEmail] = useState("foisal@foisal.org");
  const [password, setPassword] = useState("••••••••••••");
  const [totp, setTotp] = useState("");
  const [showApiKey, setShowApiKey] = useState(false);
  const [apiKey, setApiKey] = useState(getStoredApiKey());

  const handleSubmit = (e: React.FormEvent, target: "/webmail" | "/admin/overview") => {
    e.preventDefault();
    if (apiKey.trim()) {
      setStoredApiKey(apiKey.trim());
    }
    onSuccess(target);
  };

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
              mail.foisal.org · Rust Mail Suite
            </p>
          </div>
        </div>

        <form onSubmit={(e) => handleSubmit(e, "/webmail")} className="space-y-3.5">
          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
              Email address
            </label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
              Password
            </label>
            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
            />
          </div>

          <div>
            <label className="mb-1 flex items-center justify-between text-xs font-medium text-[var(--text-secondary)]">
              <span>2FA Authenticator Code</span>
              <span className="font-normal text-[var(--text-muted)]">Optional</span>
            </label>
            <input
              type="text"
              inputMode="numeric"
              maxLength={6}
              value={totp}
              onChange={(e) => setTotp(e.target.value)}
              placeholder="000 000"
              className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 font-mono text-sm tracking-widest text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
            />
          </div>

          {showApiKey && (
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                Admin API Key
              </label>
              <input
                type="password"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder="mlx_live_..."
                className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
              />
            </div>
          )}

          <div className="pt-1 flex flex-col gap-2">
            <button
              type="submit"
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-[var(--accent)] px-4 py-2.5 text-sm font-medium text-white transition hover:bg-[var(--accent-hover)]"
            >
              Open Webmail
              <ArrowRight className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={(e) => handleSubmit(e, "/admin/overview")}
              className="flex w-full items-center justify-center gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-2 text-xs font-medium text-[var(--text-primary)] transition hover:bg-[var(--bg-hover)]"
            >
              <Lock className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
              Enter Admin Console
            </button>
          </div>
        </form>

        <div className="mt-5 flex items-center justify-between border-t border-[var(--border-hairline)] pt-4 text-[11px] text-[var(--text-muted)]">
          <span className="flex items-center gap-1">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
            TLS 1.3 · CSRF Protected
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
