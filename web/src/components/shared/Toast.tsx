import {
  createContext,
  useCallback,
  useContext,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { AlertCircle, CheckCircle2, Info, Undo2, X } from "lucide-react";

/**
 * Shared toasts with an optional action (Undo etc.).
 *
 *   const toast = useToast();
 *   toast.push("Alias deleted", { action: { label: "Undo", onClick: restore } });
 *   // or: toast.undo("Alias deleted", restore)
 *
 * App mounts <ToastProvider> at the root; it renders its own stack.
 * The older store.notify() toasts keep working — App renders those through
 * <ToastStack> below so both stacks look identical. New code should prefer
 * useToast() whenever an Undo/action makes sense (delete, move, toggle).
 */
export type ToastTone = "success" | "error" | "info";

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastItem {
  id: string;
  text: string;
  tone: ToastTone;
  action?: ToastAction;
}

export interface ToastOptions {
  tone?: ToastTone;
  action?: ToastAction;
  /** ms before auto-dismiss; defaults: 9s error, 8s with action, else 4s. 0 = sticky. */
  durationMs?: number;
}

export interface ToastApi {
  push: (text: string, options?: ToastOptions) => string;
  undo: (text: string, onUndo: () => void, options?: Omit<ToastOptions, "action">) => string;
  dismiss: (id: string) => void;
}

const ToastContext = createContext<ToastApi | null>(null);

export function useToast(): ToastApi {
  const api = useContext(ToastContext);
  if (!api) throw new Error("useToast must be used inside <ToastProvider>");
  return api;
}

const MAX_TOASTS = 4;

export function ToastProvider({
  children,
  externalItems = [],
  onDismissExternal,
}: {
  children: ReactNode;
  /** Legacy store.notify() toasts, merged into the same stack (no overlap). */
  externalItems?: ToastItem[];
  onDismissExternal?: (id: string) => void;
}) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const timers = useRef(new Map<string, number>());

  const dismiss = useCallback((id: string) => {
    const timer = timers.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      timers.current.delete(id);
    }
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const push = useCallback<ToastApi["push"]>(
    (text, options) => {
      const tone = options?.tone ?? "info";
      const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev.slice(-(MAX_TOASTS - 1)), { id, text, tone, action: options?.action }]);
      const duration =
        options?.durationMs ?? (tone === "error" ? 9000 : options?.action ? 8000 : 4000);
      if (duration > 0) {
        timers.current.set(id, window.setTimeout(() => dismiss(id), duration));
      }
      return id;
    },
    [dismiss]
  );

  const undo = useCallback<ToastApi["undo"]>(
    (text, onUndo, options) =>
      push(text, { ...options, action: { label: "Undo", onClick: onUndo } }),
    [push]
  );

  return (
    <ToastContext.Provider value={{ push, undo, dismiss }}>
      {children}
      <ToastStack
        items={[...externalItems, ...toasts].slice(-(MAX_TOASTS + 1))}
        onDismiss={(id) => {
          if (externalItems.some((t) => t.id === id)) onDismissExternal?.(id);
          else dismiss(id);
        }}
      />
    </ToastContext.Provider>
  );
}

/**
 * Presentational stack (also used by App for legacy store.notify toasts).
 * Full-width above the mobile bottom nav; bottom-right on md+.
 */
export function ToastStack({
  items,
  onDismiss,
}: {
  items: ToastItem[];
  onDismiss: (id: string) => void;
}) {
  if (items.length === 0) return null;
  return (
    <div className="mx-no-print pointer-events-none fixed inset-x-3 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-[70] flex flex-col gap-2 md:inset-x-auto md:right-5 md:bottom-5 md:w-[22.5rem] md:max-w-[calc(100vw-2.5rem)]">
      {items.map((t) => (
        <div
          key={t.id}
          role={t.tone === "error" ? "alert" : "status"}
          className={`mx-toast pointer-events-auto flex items-start gap-2 rounded-xl border bg-[var(--bg-surface)] px-3.5 py-2.5 text-[13px] font-medium break-words shadow-lg ${
            t.tone === "success"
              ? "border-emerald-500/30 text-emerald-700 dark:text-emerald-300"
              : t.tone === "error"
                ? "border-rose-500/30 text-rose-700 dark:text-rose-300"
                : "border-[var(--border-hairline)] text-[var(--text-primary)]"
          }`}
        >
          {t.tone === "success" ? (
            <CheckCircle2 className="mt-px h-4 w-4 shrink-0" aria-hidden="true" />
          ) : t.tone === "error" ? (
            <AlertCircle className="mt-px h-4 w-4 shrink-0" aria-hidden="true" />
          ) : (
            <Info className="mt-px h-4 w-4 shrink-0" aria-hidden="true" />
          )}
          <span className="min-w-0 flex-1">{t.text}</span>
          {t.action && (
            <button
              type="button"
              onClick={() => {
                onDismiss(t.id);
                t.action?.onClick();
              }}
              className="-my-1 flex min-h-8 shrink-0 items-center gap-1 rounded-lg px-2 font-semibold text-[var(--accent-text)] underline decoration-2 underline-offset-2 hover:bg-[var(--bg-hover)]"
            >
              {t.action.label === "Undo" && <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />}
              {t.action.label}
            </button>
          )}
          <button
            type="button"
            aria-label="Dismiss notification"
            onClick={() => onDismiss(t.id)}
            className="-my-1 -mr-1.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg opacity-70 hover:bg-[var(--bg-hover)] hover:opacity-100"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      ))}
    </div>
  );
}
