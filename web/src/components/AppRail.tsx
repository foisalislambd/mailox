import { useState } from "react";
import {
  Calendar,
  Command,
  KeyRound,
  LogOut,
  Mail,
  Moon,
  Server,
  Sun,
  Users,
} from "lucide-react";
import { MailoxLogo } from "./MailoxLogo";
import { getStoredApiKey, setStoredApiKey } from "../lib/api";
import { isAdminUser, type CurrentUser } from "../types/api";

interface AppRailProps {
  currentPath: string;
  onNavigate: (path: string) => void;
  unreadCount: number;
  quarantineCount: number;
  dark: boolean;
  onToggleDark: () => void;
  onOpenPalette: () => void;
  currentUser: CurrentUser | null;
  onSignOut: () => void;
  onApiKeySaved: () => void;
}

export function AppRail({
  currentPath,
  onNavigate,
  unreadCount,
  quarantineCount,
  dark,
  onToggleDark,
  onOpenPalette,
  currentUser,
  onSignOut,
  onApiKeySaved,
}: AppRailProps) {
  const [accountOpen, setAccountOpen] = useState(false);
  const [apiKeyInput, setApiKeyInput] = useState(getStoredApiKey());

  const isMail = currentPath === "/webmail" || currentPath.startsWith("/webmail/");
  const isCal = currentPath === "/calendar";
  const isContacts = currentPath === "/contacts";
  const isAdmin = currentPath.startsWith("/admin");
  const username = currentUser?.username ?? "";
  const initials =
    username
      .split(/[@._\-\s]+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() ?? "")
      .join("") || "?";
  const roleLabel = currentUser
    ? isAdminUser(currentUser)
      ? currentUser.role ?? "admin"
      : "mailbox user"
    : "";

  const railBtn = (active: boolean) =>
    `relative flex h-9 w-9 items-center justify-center rounded-lg transition-all duration-150 ${
      active
        ? "bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs ring-1 ring-[var(--border-hairline)]"
        : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
    }`;

  return (
    <aside className="relative z-30 flex h-full w-14 shrink-0 flex-col items-center justify-between border-r border-[var(--border-hairline)] bg-[var(--bg-rail)] py-3 select-none">
      {/* Top Workspace Switcher */}
      <div className="flex flex-col items-center gap-2">
        <button
          type="button"
          onClick={() => onNavigate("/admin/overview")}
          title="Mailox"
          className="mb-1 flex h-9 w-9 items-center justify-center rounded-lg transition-transform hover:scale-[1.03]"
        >
          <MailoxLogo size={28} />
        </button>

        {/* Productivity Suite */}
        <button
          type="button"
          onClick={() => onNavigate("/webmail")}
          title="Webmail (JMAP)"
          className={railBtn(isMail)}
        >
          <Mail className="h-[18px] w-[18px]" strokeWidth={1.8} />
          {unreadCount > 0 && (
            <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--accent)] px-1 text-[10px] font-semibold text-white tabular-nums">
              {unreadCount}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => onNavigate("/calendar")}
          title="Calendar (CalDAV)"
          className={railBtn(isCal)}
        >
          <Calendar className="h-[18px] w-[18px]" strokeWidth={1.8} />
        </button>

        <button
          type="button"
          onClick={() => onNavigate("/contacts")}
          title="Contacts (CardDAV)"
          className={railBtn(isContacts)}
        >
          <Users className="h-[18px] w-[18px]" strokeWidth={1.8} />
        </button>

        {/* Clean divider between Productivity Suite & Mail Server Admin */}
        <div className="my-1.5 h-px w-6 bg-[var(--border-hairline)]" />

        {isAdminUser(currentUser) && (
        <button
          type="button"
          onClick={() => onNavigate("/admin/overview")}
          title="Mail Server Admin Console"
          className={railBtn(isAdmin)}
        >
          <Server className="h-[18px] w-[18px]" strokeWidth={1.8} />
          {quarantineCount > 0 && (
            <span className="absolute top-1 right-1 h-2 w-2 rounded-full bg-amber-500 ring-2 ring-[var(--bg-rail)]" />
          )}
        </button>
        )}
      </div>

      {/* Bottom Utilities */}
      <div className="flex flex-col items-center gap-2">
        <button
          type="button"
          onClick={onOpenPalette}
          title="Command Palette (Ctrl+K)"
          className={railBtn(false)}
        >
          <Command className="h-[17px] w-[17px]" strokeWidth={1.8} />
        </button>

        <button
          type="button"
          onClick={onToggleDark}
          title={dark ? "Switch to Light Mode" : "Switch to Dark Mode"}
          className={railBtn(false)}
        >
          {dark ? (
            <Sun className="h-[17px] w-[17px]" strokeWidth={1.8} />
          ) : (
            <Moon className="h-[17px] w-[17px]" strokeWidth={1.8} />
          )}
        </button>

        <button
          type="button"
          onClick={() => setAccountOpen((v) => !v)}
          title={username || "Account"}
          className="mt-1 flex h-8 w-8 items-center justify-center rounded-full bg-indigo-600 text-xs font-semibold text-white ring-2 ring-transparent transition hover:ring-indigo-500/40"
        >
          {initials}
        </button>
      </div>

      {/* Account & API Key Popover */}
      {accountOpen && (
        <>
          <div
            className="fixed inset-0 z-40"
            onClick={() => setAccountOpen(false)}
          />
          <div className="fixed bottom-3 left-16 z-50 w-72 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3.5 shadow-xl">
            <div className="flex items-center gap-2.5 pb-3 border-b border-[var(--border-hairline)]">
              <div className="flex h-9 w-9 items-center justify-center rounded-full bg-indigo-600 text-xs font-semibold text-white">
                {initials}
              </div>
              <div className="min-w-0">
                <div className="truncate text-sm font-semibold text-[var(--text-primary)]">
                  {username || "Not signed in"}
                </div>
                <div className="truncate font-mono text-xs text-[var(--text-secondary)]">
                  {roleLabel ? `${roleLabel} · ` : ""}
                  {window.location.hostname}
                </div>
              </div>
            </div>

            <div className="py-3 border-b border-[var(--border-hairline)]">
              <label className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium text-[var(--text-secondary)]">
                <KeyRound className="h-3.5 w-3.5" />
                Admin API Key (optional)
              </label>
              <div className="flex gap-1.5">
                <input
                  type="password"
                  value={apiKeyInput}
                  onChange={(e) => setApiKeyInput(e.target.value)}
                  placeholder="Paste API key"
                  className="w-full rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
                />
                <button
                  type="button"
                  onClick={() => {
                    setStoredApiKey(apiKeyInput);
                    onApiKeySaved();
                    setAccountOpen(false);
                  }}
                  className="rounded-md bg-[var(--accent)] px-2.5 py-1.5 text-xs font-medium text-white hover:bg-[var(--accent-hover)]"
                >
                  Save
                </button>
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                setAccountOpen(false);
                onSignOut();
              }}
              className="mt-2 flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-500/10 dark:text-rose-400"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign out
            </button>
          </div>
        </>
      )}
    </aside>
  );
}
