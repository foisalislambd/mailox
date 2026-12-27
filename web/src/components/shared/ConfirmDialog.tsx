import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { TriangleAlert, X } from "lucide-react";

/**
 * Shared confirmation dialog — the shared replacement for native browser confirms.
 *
 * Usage (anywhere under <ConfirmProvider>, which App mounts at the root):
 *
 *   const confirm = useConfirm();
 *   if (!(await confirm({ title: "Delete mailbox?", message: "…", danger: true }))) return;
 *
 * Or render <ConfirmDialog open … /> directly for fully controlled flows.
 * Destructive dialogs focus Cancel first so Enter/Space can't delete by
 * reflex; Escape and backdrop click cancel; focus returns to the trigger.
 */
export interface ConfirmOptions {
  title: string;
  message?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  /** Red confirm button + Cancel gets initial focus. */
  danger?: boolean;
  /** Require typing this exact text before Confirm enables (e.g. a domain). */
  requireText?: string;
}

type ConfirmFn = (options: ConfirmOptions) => Promise<boolean>;

const ConfirmContext = createContext<ConfirmFn | null>(null);

export function useConfirm(): ConfirmFn {
  const fn = useContext(ConfirmContext);
  if (!fn) throw new Error("useConfirm must be used inside <ConfirmProvider>");
  return fn;
}

interface PendingConfirm {
  options: ConfirmOptions;
  resolve: (ok: boolean) => void;
}

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [pending, setPending] = useState<PendingConfirm | null>(null);

  const confirm = useCallback<ConfirmFn>((options) => {
    return new Promise<boolean>((resolve) => {
      setPending((prev) => {
        // A second confirm supersedes the first; never leave it hanging.
        prev?.resolve(false);
        return { options, resolve };
      });
    });
  }, []);

  const settle = useCallback(
    (ok: boolean) => {
      setPending((prev) => {
        prev?.resolve(ok);
        return null;
      });
    },
    []
  );

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {pending && (
        <ConfirmDialog
          {...pending.options}
          open
          onConfirm={() => settle(true)}
          onCancel={() => settle(false)}
        />
      )}
    </ConfirmContext.Provider>
  );
}

export interface ConfirmDialogProps extends ConfirmOptions {
  open: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  /** Disables both buttons while the confirmed action runs. */
  busy?: boolean;
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  danger = false,
  requireText,
  busy = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const titleId = useId();
  const messageId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const [typed, setTyped] = useState("");
  const typedOk = !requireText || typed.trim() === requireText;

  // Reset the type-to-confirm field each time the dialog (re)opens.
  useEffect(() => {
    if (open) setTyped("");
  }, [open]);

  // Focus in (Cancel for destructive actions), trap Tab, Escape cancels,
  // focus returns to whatever opened the dialog.
  useEffect(() => {
    if (!open) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    (danger ? cancelRef.current : confirmRef.current)?.focus();
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (!busy) onCancel();
        return;
      }
      if (e.key !== "Tab") return;
      const panel = panelRef.current;
      if (!panel) return;
      const nodes = [
        ...panel.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])'
        ),
      ];
      if (nodes.length === 0) return;
      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      const active = document.activeElement;
      if (!active || !panel.contains(active)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      } else if (e.shiftKey && active === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      document.body.style.overflow = prevOverflow;
      if (previouslyFocused?.isConnected) previouslyFocused.focus?.();
    };
    // onCancel/busy read fresh via closure each render is fine: the effect
    // re-runs only when open/danger change because busy flips are handled
    // by the disabled buttons; keep deps minimal to avoid refocusing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, danger]);

  if (!open) return null;

  return (
    <div
      className="mx-fade mx-overlay mx-no-print fixed inset-0 z-[80] flex items-end justify-center p-3 sm:items-center sm:p-4"
      onClick={() => !busy && onCancel()}
    >
      <div
        ref={panelRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={message ? messageId : undefined}
        className="mx-pop mx-dialog w-full max-w-md p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start gap-3">
          {danger && (
            <span
              aria-hidden="true"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-rose-500/10 text-rose-600 dark:text-rose-400"
            >
              <TriangleAlert className="h-4.5 w-4.5" />
            </span>
          )}
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className="text-sm font-semibold break-words text-[var(--text-primary)]">
              {title}
            </h2>
            {message && (
              <div id={messageId} className="mt-1 text-[13px] break-words text-[var(--text-secondary)]">
                {message}
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            aria-label="Close"
            className="mx-icon-btn -mt-1 -mr-1 shrink-0"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {requireText && (
          <div className="mt-4">
            <label htmlFor={`${titleId}-type`} className="mx-label">
              Type <span className="font-mono font-semibold">{requireText}</span> to confirm
            </label>
            <input
              id={`${titleId}-type`}
              type="text"
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              value={typed}
              disabled={busy}
              onChange={(e) => setTyped(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && typedOk && !busy) onConfirm();
              }}
              className="mx-input font-mono text-base sm:text-sm"
            />
          </div>
        )}

        <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button
            ref={cancelRef}
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="mx-btn mx-btn-outline min-h-11 sm:min-h-10"
          >
            {cancelLabel}
          </button>
          <button
            ref={confirmRef}
            type="button"
            onClick={onConfirm}
            disabled={busy || !typedOk}
            aria-busy={busy}
            className={`mx-btn min-h-11 sm:min-h-10 ${
              danger
                ? "bg-rose-600 text-white hover:bg-rose-700"
                : "mx-btn-primary"
            }`}
          >
            {busy ? "Working…" : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
