import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import {
  CheckCircle2,
  ChevronRight,
  Info,
  Search,
  X,
  XCircle,
  type LucideIcon,
} from "lucide-react";

/** Shared ZenPanel class strings for form controls. */
export const adminInputClass =
  "h-10 w-full rounded-lg border border-gray-200 bg-white px-3 text-sm text-gray-900 transition placeholder:text-gray-400 focus:border-brand-400 focus:ring-2 focus:ring-brand-500/20 focus:outline-none disabled:cursor-not-allowed disabled:bg-gray-50 disabled:text-gray-500 dark:border-gray-700 dark:bg-gray-900 dark:text-white dark:disabled:bg-white/5";

export const adminTextareaClass =
  "w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-gray-900 transition placeholder:text-gray-400 focus:border-brand-400 focus:ring-2 focus:ring-brand-500/20 focus:outline-none dark:border-gray-700 dark:bg-gray-900 dark:text-white";

export function cn(...classes: Array<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(" ");
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const val = bytes / 1024 ** idx;
  return `${val >= 10 || idx === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
}

export function formatRelativeTime(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime();
  if (Number.isNaN(diffMs)) return iso;
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

/* ---------------------------------------------------------------------------
   ZenPanel Badge
   ------------------------------------------------------------------------- */
export function ZenBadge({
  children,
  tone = "neutral",
  className = "",
}: {
  children: ReactNode;
  tone?: "success" | "warning" | "danger" | "brand" | "neutral";
  className?: string;
}) {
  const styles: Record<string, string> = {
    success:
      "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30",
    warning:
      "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30",
    danger:
      "bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-500/30",
    brand:
      "bg-brand-50 text-brand-700 border-brand-200 dark:bg-brand-500/15 dark:text-brand-300 dark:border-brand-500/30",
    neutral:
      "bg-gray-100 text-gray-700 border-gray-200 dark:bg-white/8 dark:text-gray-300 dark:border-gray-700",
  };

  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap",
        styles[tone],
        className
      )}
    >
      {children}
    </span>
  );
}

/* ---------------------------------------------------------------------------
   ZenPanel Page Header (Breadcrumb + Title + Actions)
   ------------------------------------------------------------------------- */
export function ZenPageHeader({
  section,
  title,
  subtitle,
  onHome,
  actions,
}: {
  section?: string;
  title: string;
  subtitle?: string;
  onHome?: () => void;
  actions?: ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0 flex-1">
        <nav aria-label="Breadcrumb" className="mb-1.5">
          <ol className="flex flex-wrap items-center gap-1 text-xs font-medium text-gray-500 dark:text-gray-400">
            <li>
              <button
                type="button"
                onClick={onHome}
                className="rounded transition hover:text-gray-900 dark:hover:text-white"
              >
                Dashboard
              </button>
            </li>
            {section && section !== "Overview" && (
              <li className="flex items-center gap-1">
                <ChevronRight className="h-3.5 w-3.5 opacity-60" aria-hidden />
                <span>{section}</span>
              </li>
            )}
            <li aria-current="page" className="flex items-center gap-1 text-gray-700 dark:text-gray-200">
              <ChevronRight className="h-3.5 w-3.5 opacity-60" aria-hidden />
              <span className="truncate">{title}</span>
            </li>
          </ol>
        </nav>
        <h1 className="truncate text-xl font-semibold tracking-tight text-gray-900 dark:text-white sm:text-2xl">
          {title}
        </h1>
        {subtitle && (
          <p className="mt-0.5 text-sm text-gray-500 dark:text-gray-400">{subtitle}</p>
        )}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/* ---------------------------------------------------------------------------
   ZenPanel Stat Card
   ------------------------------------------------------------------------- */
export function ZenStatCard({
  label,
  value,
  sub,
  icon,
  iconBg,
  onClick,
}: {
  label: string;
  value: string | number;
  sub?: string;
  icon: ReactNode;
  iconBg: string;
  onClick?: () => void;
}) {
  const Tag = onClick ? "button" : "div";
  return (
    <Tag
      type={onClick ? "button" : undefined}
      onClick={onClick}
      className={cn(
        "admin-card h-full w-full overflow-hidden text-left transition",
        onClick && "cursor-pointer hover:border-brand-300 dark:hover:border-brand-500/40"
      )}
    >
      <div className="flex h-full items-center justify-between gap-2.5 p-3.5">
        <div className="min-w-0">
          <p
            className="truncate text-[11px] font-medium uppercase tracking-wide text-gray-500 dark:text-gray-400"
            title={label}
          >
            {label}
          </p>
          <p className="mt-0.5 truncate text-lg font-semibold tracking-tight text-gray-900 dark:text-white sm:text-xl">
            {value}
          </p>
          {sub && (
            <p className="mt-0.5 truncate text-[11px] text-gray-500 dark:text-gray-400">{sub}</p>
          )}
        </div>
        <div
          className={cn(
            "flex h-9 w-9 shrink-0 items-center justify-center rounded-lg",
            iconBg
          )}
        >
          {icon}
        </div>
      </div>
    </Tag>
  );
}

/* ---------------------------------------------------------------------------
   ZenPanel Quota Progress Bar
   ------------------------------------------------------------------------- */
export function ZenQuotaBar({ used, total }: { used: number; total: number }) {
  const pct = total > 0 ? Math.min(100, Math.round((used / total) * 100)) : 0;
  const barColor =
    pct >= 90 ? "bg-error-500" : pct >= 70 ? "bg-amber-500" : "bg-brand-500";
  return (
    <div className="w-36">
      <div className="mb-1 flex justify-between text-[11px] text-gray-500 dark:text-gray-400">
        <span>{formatBytes(used)}</span>
        <span className="font-medium text-gray-700 dark:text-gray-300">{pct}%</span>
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-gray-100 dark:bg-gray-800">
        <div
          className={cn("h-full rounded-full transition-all", barColor)}
          style={{ width: `${pct}%` }}
        />
      </div>
      <div className="mt-0.5 text-[10px] text-gray-400 dark:text-gray-500">
        of {formatBytes(total)}
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------------------
   ZenPanel Accessible Modal Dialog
   ------------------------------------------------------------------------- */
export function ZenDialog({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  size = "md",
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  size?: "sm" | "md" | "lg";
}) {
  const widthMap = {
    sm: "max-w-md",
    md: "max-w-lg",
    lg: "max-w-2xl",
  };

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  return createPortal(
    <div
      className="admin-portal fixed inset-0 z-50 flex items-center justify-center bg-gray-900/50 p-4 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div
        className={cn(
          "flex max-h-[88dvh] w-full flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-2xl dark:border-gray-800 dark:bg-gray-900",
          widthMap[size]
        )}
      >
        <div className="flex items-start justify-between gap-4 border-b border-gray-200 px-5 py-4 dark:border-gray-800">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-gray-900 dark:text-white">{title}</h2>
            {description && (
              <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">{description}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="-mr-1.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-gray-500 transition hover:bg-gray-100 hover:text-gray-800 dark:hover:bg-white/10 dark:hover:text-gray-200"
            aria-label="Close"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>
        <div className="admin-scrollbar min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && (
          <div className="flex flex-col-reverse gap-2 border-t border-gray-200 px-5 py-3.5 sm:flex-row sm:justify-end dark:border-gray-800">
            {footer}
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}

/* ---------------------------------------------------------------------------
   ZenPanel Command Palette (Ctrl+K / Cmd+K)
   ------------------------------------------------------------------------- */
export interface CommandItem {
  id: string;
  label: string;
  section: string;
  hint?: string;
  icon: LucideIcon;
  onSelect: () => void;
}

export function ZenCommandPalette({
  open,
  onClose,
  items,
}: {
  open: boolean;
  onClose: () => void;
  items: CommandItem[];
}) {
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setQuery("");
      setTimeout(() => inputRef.current?.focus(), 10);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const q = query.trim().toLowerCase();
  const filtered = q
    ? items.filter(
        (i) =>
          i.label.toLowerCase().includes(q) ||
          i.section.toLowerCase().includes(q) ||
          (i.hint && i.hint.toLowerCase().includes(q))
      )
    : items;

  return createPortal(
    <div
      className="admin-portal fixed inset-0 z-50 flex items-start justify-center bg-gray-900/50 px-4 pt-[12vh] backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Command palette"
    >
      <div className="w-full max-w-lg overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-2xl dark:border-gray-800 dark:bg-gray-900">
        <div className="flex items-center gap-2.5 border-b border-gray-200 px-4 py-3 dark:border-gray-800">
          <Search className="h-4 w-4 shrink-0 text-gray-400" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to page or run action…"
            className="w-full bg-transparent text-sm text-gray-900 placeholder:text-gray-400 focus:outline-none dark:text-white"
          />
          <kbd className="rounded border border-gray-200 px-1.5 py-0.5 text-[10px] font-medium text-gray-500 dark:border-gray-700 dark:text-gray-400">
            ESC
          </kbd>
        </div>
        <div className="admin-scrollbar max-h-80 overflow-y-auto p-2">
          {filtered.length === 0 ? (
            <div className="py-8 text-center text-sm text-gray-500 dark:text-gray-400">
              No matching pages or actions.
            </div>
          ) : (
            filtered.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    item.onSelect();
                    onClose();
                  }}
                  className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm text-gray-700 transition hover:bg-brand-50 hover:text-brand-700 dark:text-gray-200 dark:hover:bg-brand-500/15 dark:hover:text-brand-300"
                >
                  <Icon className="h-4 w-4 shrink-0 text-gray-400" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">{item.label}</div>
                    {item.hint && (
                      <div className="truncate text-xs text-gray-500 dark:text-gray-400">
                        {item.hint}
                      </div>
                    )}
                  </div>
                  <span className="rounded bg-gray-100 px-1.5 py-0.5 text-[10px] font-medium text-gray-500 dark:bg-gray-800 dark:text-gray-400">
                    {item.section}
                  </span>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}

/* ---------------------------------------------------------------------------
   ZenPanel Toast Provider
   ------------------------------------------------------------------------- */
type ToastTone = "success" | "error" | "info";
interface ToastEntry {
  id: number;
  message: string;
  tone: ToastTone;
}

const ToastContext = createContext<{
  toast: (message: string, tone?: ToastTone) => void;
}>({ toast: () => {} });

export function ZenToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastEntry[]>([]);
  const nextId = useRef(1);

  const toast = useCallback((message: string, tone: ToastTone = "info") => {
    const id = nextId.current++;
    setToasts((prev) => [...prev.slice(-3), { id, message, tone }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3600);
  }, []);

  return (
    <ToastContext.Provider value={{ toast }}>
      {children}
      <div className="admin-portal pointer-events-none fixed right-4 bottom-4 z-50 flex flex-col gap-2">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={cn(
              "pointer-events-auto flex items-center gap-2.5 rounded-xl border px-3.5 py-2.5 text-sm font-medium shadow-lg",
              t.tone === "success" &&
                "border-emerald-200 bg-white text-emerald-800 dark:border-emerald-500/30 dark:bg-gray-900 dark:text-emerald-300",
              t.tone === "error" &&
                "border-rose-200 bg-white text-rose-800 dark:border-rose-500/30 dark:bg-gray-900 dark:text-rose-300",
              t.tone === "info" &&
                "border-gray-200 bg-white text-gray-800 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-200"
            )}
          >
            {t.tone === "success" && <CheckCircle2 className="h-4 w-4 text-emerald-500" />}
            {t.tone === "error" && <XCircle className="h-4 w-4 text-rose-500" />}
            {t.tone === "info" && <Info className="h-4 w-4 text-brand-500" />}
            <span>{t.message}</span>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useZenToast() {
  return useContext(ToastContext);
}
