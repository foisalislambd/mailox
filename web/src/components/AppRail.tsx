import { useEffect, useRef, useState } from "react";
import {
  Calendar,
  Command,
  Eye,
  KeyRound,
  Keyboard,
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
import { isImpersonating, useConfirm } from "./shared";

interface AppRailProps {
  currentPath: string;
  onNavigate: (path: string) => void;
  unreadCount: number;
  quarantineCount: number;
  dark: boolean;
  onToggleDark: () => void;
  onOpenPalette: () => void;
  onOpenShortcuts?: () => void;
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
  onOpenShortcuts,
  currentUser,
  onSignOut,
  onApiKeySaved,
}: AppRailProps) {
  const confirm = useConfirm();
  const [accountOpen, setAccountOpen] = useState(false);
  const [apiKeyInput, setApiKeyInput] = useState(getStoredApiKey());
  const accountBtnRef = useRef<HTMLButtonElement>(null);
  const accountPanelRef = useRef<HTMLDivElement>(null);

  // Account popover: focus the panel on open, Escape closes and returns
  // focus to the avatar button.
  useEffect(() => {
    if (!accountOpen) return;
    accountPanelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setAccountOpen(false);
        accountBtnRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [accountOpen]);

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

  const railBtn = (active: boolean, grow = true, extra = "") =>
    `relative flex h-12 min-w-0 ${grow ? "flex-1" : "w-11"} flex-col items-center justify-center gap-0.5 rounded-lg px-0.5 text-[10px] transition-colors md:h-10 md:w-10 md:flex-none md:px-0 md:text-[0px] ${extra} ${
      active
        ? "bg-[var(--accent-soft)] font-semibold text-[var(--accent-text)] ring-1 ring-[var(--border-hairline)]"
        : "font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] active:bg-[var(--bg-hover)]"
    }`;

  return (
    <aside
      aria-label="App switcher"
      className="mx-no-print fixed inset-x-0 bottom-0 z-40 flex shrink-0 items-center justify-between gap-1 border-t border-[var(--border-hairline)] bg-[var(--bg-rail)] pt-1.5 pr-[max(0.375rem,env(safe-area-inset-right))] pl-[max(0.375rem,env(safe-area-inset-left))] pb-[max(0.375rem,env(safe-area-inset-bottom))] select-none md:static md:h-full md:w-[52px] md:flex-col md:border-t-0 md:border-r md:px-0 md:py-2.5"
    >
      {/* Workspaces */}
      <nav aria-label="Apps" className="flex min-w-0 flex-1 items-center gap-1 md:flex-none md:flex-col md:gap-1.5">
        <button
          type="button"
          onClick={() => onNavigate(isAdminUser(currentUser) ? "/admin/overview" : "/webmail")}
          title="Mailox"
          aria-label="Mailox home"
          className="mb-0.5 hidden h-10 w-10 items-center justify-center rounded-lg transition-transform hover:scale-[1.03] md:flex"
        >
          <MailoxLogo size={26} decorative />
        </button>

        <button
          type="button"
          onClick={() => onNavigate("/webmail")}
          title="Webmail"
          aria-label={unreadCount > 0 ? `Webmail, ${unreadCount} unread` : "Webmail"}
          aria-current={isMail ? "page" : undefined}
          className={railBtn(isMail)}
        >
          <Mail className="h-5 w-5 md:h-[18px] md:w-[18px]" aria-hidden="true" />
          <span aria-hidden="true" className="max-w-full truncate md:hidden">Mail</span>
          {unreadCount > 0 && (
            <span aria-hidden="true" className="absolute top-0.5 right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--accent)] px-1 text-[10px] font-semibold text-white tabular-nums md:-top-0.5 md:-right-0.5">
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
          <Calendar className="h-5 w-5 md:h-[18px] md:w-[18px]" aria-hidden="true" />
          <span aria-hidden="true" className="max-w-full truncate md:hidden">Calendar</span>
        </button>

        <button
          type="button"
          onClick={() => onNavigate("/contacts")}
          title="Contacts"
          aria-label="Contacts"
          aria-current={isContacts ? "page" : undefined}
          className={railBtn(isContacts)}
        >
          <Users className="h-5 w-5 md:h-[18px] md:w-[18px]" aria-hidden="true" />
          <span aria-hidden="true" className="max-w-full truncate md:hidden">Contacts</span>
        </button>

        <div className="my-1.5 hidden h-px w-6 bg-[var(--border-hairline)] md:block" />

        {isAdminUser(currentUser) && (
          <button
            type="button"
            onClick={() => onNavigate("/admin/overview")}
            title="Admin console"
            aria-label={quarantineCount > 0 ? `Admin console, ${quarantineCount} quarantined` : "Admin console"}
            aria-current={isAdmin ? "page" : undefined}
            className={railBtn(isAdmin)}
          >
            <Server className="h-5 w-5 md:h-[18px] md:w-[18px]" aria-hidden="true" />
            <span aria-hidden="true" className="max-w-full truncate md:hidden">Admin</span>
            {quarantineCount > 0 && (
              <span aria-hidden="true" className="absolute top-1.5 right-2 h-2 w-2 rounded-full bg-amber-500 ring-2 ring-[var(--bg-rail)] md:top-1 md:right-1" />
            )}
          </button>
        )}
      </nav>

      {/* Utilities */}
      <div className="flex items-center gap-1 md:flex-col md:gap-1.5">
        <button
          type="button"
          onClick={onOpenPalette}
          title="Command palette (Ctrl+K)"
          aria-label="Command palette"
          aria-keyshortcuts="Control+K Meta+K"
          className={railBtn(false, false)}
        >
          <Command className="h-5 w-5 md:h-[17px] md:w-[17px]" aria-hidden="true" />
          <span aria-hidden="true" className="max-w-full truncate md:hidden">Search</span>
        </button>

        {onOpenShortcuts && (
          <button
            type="button"
            onClick={onOpenShortcuts}
            title="Keyboard shortcuts (?)"
            aria-label="Keyboard shortcuts"
            aria-keyshortcuts="?"
            className={railBtn(false, false, "hidden md:flex")}
          >
            <Keyboard className="h-5 w-5 md:h-[17px] md:w-[17px]" aria-hidden="true" />
          </button>
        )}

        <button
          type="button"
          onClick={onToggleDark}
          title={dark ? "Light mode" : "Dark mode"}
          aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}
          aria-pressed={dark}
          className={railBtn(false, false)}
        >
          {dark ? (
            <Sun className="h-5 w-5 md:h-[17px] md:w-[17px]" aria-hidden="true" />
          ) : (
            <Moon className="h-5 w-5 md:h-[17px] md:w-[17px]" aria-hidden="true" />
          )}
          <span aria-hidden="true" className="max-w-full truncate md:hidden">{dark ? "Light" : "Dark"}</span>
        </button>

        <button
          ref={accountBtnRef}
          type="button"
          onClick={() => setAccountOpen((v) => !v)}
          title={
            isImpersonating(currentUser)
              ? `Viewing as ${username} — account`
              : username || "Account"
          }
          aria-label={isImpersonating(currentUser) ? `Account, viewing as ${username}` : "Account"}
          aria-haspopup="dialog"
          aria-expanded={accountOpen}
          aria-controls="rail-account-panel"
          className="flex h-12 w-11 flex-col items-center justify-center gap-0.5 rounded-lg text-[10px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] md:mt-0.5 md:h-10 md:w-10"
        >
          <span aria-hidden="true" className={`flex h-7 w-7 items-center justify-center rounded-full bg-[var(--accent)] text-[11px] font-semibold text-white ring-2 transition hover:ring-[var(--ring)] ${isImpersonating(currentUser) ? "ring-amber-400" : "ring-transparent"}`}>
            {initials}
          </span>
          <span aria-hidden="true" className="max-w-full truncate md:hidden">Account</span>
        </button>
      </div>

      {/* Account & API key popover */}
      {accountOpen && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setAccountOpen(false)} />
          <div
            ref={accountPanelRef}
            id="rail-account-panel"
            role="dialog"
            aria-label="Account"
            tabIndex={-1}
            className="mx-pop mx-popover fixed right-3 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] left-3 z-50 max-h-[calc(100dvh-6rem)] overflow-y-auto p-3 outline-none md:right-auto md:bottom-3 md:left-14 md:w-72"
          >
            <div className="flex items-center gap-2.5 border-b border-[var(--border-hairline)] pb-2.5">
              <div aria-hidden="true" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-xs font-semibold text-white">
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

            {isImpersonating(currentUser) && (
              <p className="mt-2.5 flex items-center gap-1.5 rounded-lg bg-amber-400/20 px-2.5 py-2 text-xs font-medium text-amber-800 dark:text-amber-200">
                <Eye className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                Viewing as this user — use “Back to admin” in the amber banner to return.
              </p>
            )}

            <div className="border-b border-[var(--border-hairline)] py-2.5">
              <label
                htmlFor="rail-api-key"
                className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium text-[var(--text-secondary)]"
              >
                <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                Admin API key (optional)
              </label>
              <form
                className="flex gap-1.5"
                onSubmit={(e) => {
                  e.preventDefault();
                  void (async () => {
                    if (!apiKeyInput.trim() && getStoredApiKey()) {
                      const ok = await confirm({
                        title: "Clear the saved API key?",
                        message:
                          "This browser will forget the key. You can paste it again later from Access settings.",
                        confirmLabel: "Clear key",
                        danger: true,
                      });
                      if (!ok) return;
                    }
                    setStoredApiKey(apiKeyInput);
                    onApiKeySaved();
                    setAccountOpen(false);
                    accountBtnRef.current?.focus();
                  })();
                }}
              >
                <input
                  id="rail-api-key"
                  type="password"
                  autoComplete="off"
                  value={apiKeyInput}
                  onChange={(e) => setApiKeyInput(e.target.value)}
                  placeholder="Paste API key"
                  aria-describedby="rail-api-key-hint"
                  spellCheck={false}
                  autoCapitalize="off"
                  autoCorrect="off"
                  className="mx-input min-h-10 min-w-0 flex-1 font-mono text-xs"
                />
                <button type="submit" className="mx-btn mx-btn-primary shrink-0">
                  Save
                </button>
              </form>
              <p id="rail-api-key-hint" className="mt-1.5 text-[11px] text-[var(--text-muted)]">
                Stored only in this browser. Leave empty and save to clear.
              </p>
            </div>

            {onOpenShortcuts && (
              <button
                type="button"
                onClick={() => {
                  setAccountOpen(false);
                  onOpenShortcuts();
                }}
                className="mt-1.5 flex min-h-10 w-full items-center gap-2 rounded-lg px-2.5 text-[13px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                <Keyboard className="h-4 w-4" aria-hidden="true" />
                Keyboard shortcuts
                <kbd className="ml-auto rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-1.5 py-0.5 font-mono text-[11px]">?</kbd>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setAccountOpen(false);
                onSignOut();
              }}
              className="mt-1.5 flex min-h-10 w-full items-center gap-2 rounded-lg px-2.5 text-[13px] font-medium text-rose-600 hover:bg-rose-500/10 dark:text-rose-400"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
              Sign out
            </button>
          </div>
        </>
      )}
    </aside>
  );
}
