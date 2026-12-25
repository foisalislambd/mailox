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

/**
 * App switcher: left rail on md+, bottom navigation bar on mobile.
 * Same actions in both layouts; mobile adds tiny labels under icons.
 */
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

  const railBtn = (active: boolean, grow = true) =>
    `relative flex h-12 min-w-0 ${grow ? "flex-1" : "w-11"} flex-col items-center justify-center gap-0.5 rounded-lg text-[10px] font-medium transition-colors md:h-10 md:w-10 md:flex-none md:text-[0px] ${
      active
        ? "bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs ring-1 ring-[var(--border-hairline)]"
        : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] active:bg-[var(--bg-hover)]"
    }`;

  return (
    <aside
      aria-label="App switcher"
      className="fixed inset-x-0 bottom-0 z-40 flex shrink-0 items-center justify-between gap-1 border-t border-[var(--border-hairline)] bg-[var(--bg-rail)] px-1.5 pt-1.5 pb-[max(0.375rem,env(safe-area-inset-bottom))] select-none md:static md:h-full md:w-14 md:flex-col md:border-t-0 md:border-r md:px-0 md:py-3"
    >
      {/* Workspaces */}
      <div className="flex min-w-0 flex-1 items-center gap-1 md:flex-none md:flex-col md:gap-2">
        <button
          type="button"
          onClick={() => onNavigate("/admin/overview")}
          title="Mailox"
          aria-label="Mailox home"
          className="mb-1 hidden h-10 w-10 items-center justify-center rounded-lg transition-transform hover:scale-[1.03] md:flex"
        >
          <MailoxLogo size={28} />
        </button>

        <button
          type="button"
          onClick={() => onNavigate("/webmail")}
          title="Webmail"
          aria-label="Webmail"
          aria-current={isMail ? "page" : undefined}
          className={railBtn(isMail)}
        >
          <Mail className="h-5 w-5 md:h-[18px] md:w-[18px]" strokeWidth={1.8} />
          <span className="md:hidden">Mail</span>
          {unreadCount > 0 && (
            <span className="absolute top-0.5 right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--accent)] px-1 text-[10px] font-semibold text-white tabular-nums md:-top-0.5 md:-right-0.5">
              {unreadCount > 99 ? "99+" : unreadCount}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => onNavigate("/calendar")}
          title="Calendar"
          aria-label="Calendar"
          aria-current={isCal ? "page" : undefined}
          className={railBtn(isCal)}
        >
          <Calendar className="h-5 w-5 md:h-[18px] md:w-[18px]" strokeWidth={1.8} />
          <span className="md:hidden">Calendar</span>
        </button>

        <button
          type="button"
          onClick={() => onNavigate("/contacts")}
          title="Contacts"
          aria-label="Contacts"
          aria-current={isContacts ? "page" : undefined}
          className={railBtn(isContacts)}
        >
          <Users className="h-5 w-5 md:h-[18px] md:w-[18px]" strokeWidth={1.8} />
          <span className="md:hidden">Contacts</span>
        </button>

        <div className="my-1.5 hidden h-px w-6 bg-[var(--border-hairline)] md:block" />

        {isAdminUser(currentUser) && (
          <button
            type="button"
            onClick={() => onNavigate("/admin/overview")}
            title="Admin console"
            aria-label="Admin console"
            aria-current={isAdmin ? "page" : undefined}
            className={railBtn(isAdmin)}
          >
            <Server className="h-5 w-5 md:h-[18px] md:w-[18px]" strokeWidth={1.8} />
            <span className="md:hidden">Admin</span>
            {quarantineCount > 0 && (
              <span className="absolute top-1.5 right-2 h-2 w-2 rounded-full bg-amber-500 ring-2 ring-[var(--bg-rail)] md:top-1 md:right-1" />
            )}
          </button>
        )}
      </div>

      {/* Utilities */}
      <div className="flex items-center gap-1 md:flex-col md:gap-2">
        <button
          type="button"
          onClick={onOpenPalette}
          title="Command palette (Ctrl+K)"
          aria-label="Command palette"
          className={railBtn(false, false)}
        >
          <Command className="h-5 w-5 md:h-[17px] md:w-[17px]" strokeWidth={1.8} />
          <span className="md:hidden">Search</span>
        </button>

        <button
          type="button"
          onClick={onToggleDark}
          title={dark ? "Light mode" : "Dark mode"}
          aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}
          className={railBtn(false, false)}
        >
          {dark ? (
            <Sun className="h-5 w-5 md:h-[17px] md:w-[17px]" strokeWidth={1.8} />
          ) : (
            <Moon className="h-5 w-5 md:h-[17px] md:w-[17px]" strokeWidth={1.8} />
          )}
          <span className="md:hidden">{dark ? "Light" : "Dark"}</span>
        </button>

        <button
          type="button"
          onClick={() => setAccountOpen((v) => !v)}
          title={username || "Account"}
          aria-label="Account"
          aria-expanded={accountOpen}
          className="flex h-12 w-11 flex-col items-center justify-center gap-0.5 rounded-lg text-[10px] font-medium text-[var(--text-secondary)] md:mt-1 md:h-10 md:w-10"
        >
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--accent)] text-xs font-semibold text-white ring-2 ring-transparent transition hover:ring-[var(--ring)]">
            {initials}
          </span>
          <span className="md:hidden">Account</span>
        </button>
      </div>

      {/* Account & API key popover */}
      {accountOpen && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setAccountOpen(false)} />
          <div className="mx-pop fixed right-3 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] left-3 z-50 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3.5 shadow-xl sm:right-auto sm:bottom-3 sm:left-16 sm:w-72">
            <div className="flex items-center gap-2.5 border-b border-[var(--border-hairline)] pb-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-xs font-semibold text-white">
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

            <div className="border-b border-[var(--border-hairline)] py-3">
              <label
                htmlFor="rail-api-key"
                className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium text-[var(--text-secondary)]"
              >
                <KeyRound className="h-3.5 w-3.5" />
                Admin API key (optional)
              </label>
              <div className="flex gap-1.5">
                <input
                  id="rail-api-key"
                  type="password"
                  autoComplete="off"
                  value={apiKeyInput}
                  onChange={(e) => setApiKeyInput(e.target.value)}
                  placeholder="Paste API key"
                  className="mx-input min-w-0 flex-1 min-h-10 font-mono text-xs"
                />
                <button
                  type="button"
                  onClick={() => {
                    setStoredApiKey(apiKeyInput);
                    onApiKeySaved();
                    setAccountOpen(false);
                  }}
                  className="mx-btn mx-btn-primary shrink-0"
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
              className="mt-2 flex min-h-10 w-full items-center gap-2 rounded-lg px-2.5 text-[13px] font-medium text-rose-600 hover:bg-rose-500/10 dark:text-rose-400"
            >
              <LogOut className="h-4 w-4" />
              Sign out
            </button>
          </div>
        </>
      )}
    </aside>
  );
}
