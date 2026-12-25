import { useEffect, useId, useRef } from "react";
import { Keyboard, X } from "lucide-react";

/** Keyboard shortcuts that actually work in the shell today. Keep honest:
 *  only list a shortcut once its handler exists. */
export const SHORTCUTS: { keys: string[]; label: string }[] = [
  { keys: ["Ctrl", "K"], label: "Command palette — search pages & actions (⌘K on Mac)" },
  { keys: ["C"], label: "Compose a new email" },
  { keys: ["?"], label: "This shortcuts help" },
  { keys: ["↑", "↓"], label: "Move in the command palette" },
  { keys: ["Enter"], label: "Open the highlighted command" },
  { keys: ["Esc"], label: "Close dialog, palette or menu" },
  { keys: ["Tab"], label: "Move between controls (Shift+Tab goes back)" },
];

export function ShortcutsHelp({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
      } else if (e.key === "Tab") {
        // Single focusable control: keep Tab inside the dialog.
        e.preventDefault();
        closeRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      document.body.style.overflow = prevOverflow;
      if (previouslyFocused?.isConnected) previouslyFocused.focus?.();
    };
  }, [open]);

  if (!open) return null;

  return (
    <div
      className="mx-fade mx-overlay mx-no-print fixed inset-0 z-[80] flex items-end justify-center p-3 sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="mx-pop mx-dialog max-h-[85dvh] w-full max-w-md overflow-y-auto p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <h2
            id={titleId}
            className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]"
          >
            <Keyboard className="h-4 w-4 text-[var(--text-muted)]" aria-hidden="true" />
            Keyboard shortcuts
          </h2>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label="Close shortcuts help"
            className="mx-icon-btn -mt-1 -mr-1 shrink-0"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
        <dl className="mt-4 divide-y divide-[var(--border-hairline)]">
          {SHORTCUTS.map((s) => (
            <div key={s.label} className="flex items-center justify-between gap-4 py-2.5">
              <dt className="min-w-0 text-[13px] text-[var(--text-secondary)]">{s.label}</dt>
              <dd className="flex shrink-0 items-center gap-1">
                {s.keys.map((k) => (
                  <kbd
                    key={k}
                    className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-1.5 py-0.5 font-mono text-[11px] font-medium text-[var(--text-primary)]"
                  >
                    {k}
                  </kbd>
                ))}
              </dd>
            </div>
          ))}
        </dl>
        <p className="mt-3 text-xs text-[var(--text-muted)]">
          Single-key shortcuts (C, ?) pause while you type in a field.
        </p>
      </div>
    </div>
  );
}
