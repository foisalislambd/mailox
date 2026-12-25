import { useState } from "react";
import { ArrowLeft, Eye, Loader2 } from "lucide-react";
import type { CurrentUser } from "../../types/api";
import {
  impersonatedBy,
  impersonationError,
  stopImpersonation,
} from "./impersonation";

/**
 * Persistent "viewing as" strip shown across the whole shell (webmail,
 * calendar, contacts, admin) while an admin impersonates a mailbox.
 * Amber on purpose: it must never blend into the normal ZenPanel chrome,
 * so nobody mistakes the mailbox view for their own account.
 */
export function ImpersonationBanner({
  currentUser,
  onStopped,
  onError,
}: {
  currentUser: CurrentUser | null;
  /** Called after the stop endpoint succeeds (refresh identity + navigate). */
  onStopped: () => void | Promise<void>;
  onError?: (message: string) => void;
}) {
  const [stopping, setStopping] = useState(false);
  const admin = impersonatedBy(currentUser);
  if (!currentUser || !admin) return null;

  const stop = async () => {
    if (stopping) return;
    setStopping(true);
    try {
      await stopImpersonation();
      await onStopped();
    } catch (err) {
      onError?.(impersonationError(err, "stop"));
    } finally {
      setStopping(false);
    }
  };

  return (
    <div
      role="status"
      aria-label={`Viewing as ${currentUser.username}`}
      className="mx-no-print flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-amber-600/40 bg-amber-400 px-3 py-1.5 text-[13px] font-medium text-amber-950 sm:px-4 dark:border-amber-400/40 dark:bg-amber-500 dark:text-amber-950"
    >
      <span className="flex min-w-0 items-center gap-1.5">
        <Eye className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span className="min-w-0 truncate">
          Viewing as <strong className="font-semibold">{currentUser.username}</strong>
          {admin !== "admin" && (
            <span className="hidden sm:inline"> (admin: {admin})</span>
          )}
        </span>
      </span>
      <button
        type="button"
        onClick={() => void stop()}
        disabled={stopping}
        aria-busy={stopping}
        className="ml-auto flex min-h-9 shrink-0 items-center gap-1.5 rounded-lg bg-amber-950 px-3 py-1 text-[13px] font-semibold text-amber-50 hover:bg-amber-900 disabled:opacity-60 sm:min-h-8"
      >
        {stopping ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
        ) : (
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
        )}
        {stopping ? "Returning…" : "Back to admin"}
      </button>
    </div>
  );
}
