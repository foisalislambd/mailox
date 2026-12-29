/**
 * Shared loading skeletons so every shell surface loads the same way
 * (.mx-skeleton shimmer). Prefer these over bare "Loading…" text:
 * the layout stays put instead of jumping when content arrives.
 */

/** One shimmer block. Size it with utility classes. */
export function Skeleton({ className = "" }: { className?: string }) {
  return <div aria-hidden="true" className={`mx-skeleton ${className}`} />;
}

/** Full page skeleton: title bar + two cards. Used for route chunks. */
export function PageSkeleton({ label = "Loading" }: { label?: string }) {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label={label}
      className="w-full space-y-3 p-4 sm:p-5 lg:p-6"
    >
      <span className="sr-only">{label}…</span>
      <Skeleton className="h-7 w-48 max-w-full" />
      <Skeleton className="h-24 w-full" />
      <Skeleton className="h-24 w-full" />
    </div>
  );
}

/** Compact inline skeleton for a panel/section that is refreshing. */
export function SectionSkeleton({
  rows = 3,
  label = "Loading",
}: {
  rows?: number;
  label?: string;
}) {
  return (
    <div role="status" aria-busy="true" aria-label={label} className="space-y-2">
      <span className="sr-only">{label}…</span>
      {Array.from({ length: rows }, (_, i) => (
        <div
          key={i}
          aria-hidden="true"
          className="mx-skeleton h-10 w-full"
          style={{ opacity: Math.max(0.35, 1 - i * 0.18) }}
        />
      ))}
    </div>
  );
}

/**
 * Avatar + two-line rows matching the webmail/contacts lists, so the
 * list does not jump when messages/contacts arrive.
 */
export function ListSkeleton({
  rows = 6,
  label = "Loading",
}: {
  rows?: number;
  label?: string;
}) {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label={label}
      className="min-h-0 flex-1 overflow-hidden"
    >
      <span className="sr-only">{label}…</span>
      {Array.from({ length: rows }, (_, i) => (
        <div
          key={i}
          aria-hidden="true"
          className="flex items-center gap-2.5 border-b border-[var(--border-hairline)] px-3 py-2.5"
          style={{ opacity: Math.max(0.4, 1 - i * 0.1) }}
        >
          <Skeleton className="h-8 w-8 shrink-0 rounded-full" />
          <div className="min-w-0 flex-1 space-y-1.5">
            <Skeleton
              className={`h-3.5 ${i % 3 === 0 ? "w-2/5" : i % 3 === 1 ? "w-3/5" : "w-1/2"}`}
            />
            <Skeleton className={`h-3 ${i % 2 === 0 ? "w-4/5" : "w-3/5"}`} />
          </div>
        </div>
      ))}
    </div>
  );
}

/** Title + meta + body lines for a reading/detail pane. */
export function DetailSkeleton({ label = "Loading" }: { label?: string }) {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label={label}
      className="w-full p-4 sm:p-5"
    >
      <span className="sr-only">{label}…</span>
      <Skeleton className="h-5 w-2/5 max-w-full" />
      <Skeleton className="mt-4 h-3.5 w-3/5 max-w-full" />
      <Skeleton className="mt-2 h-3.5 w-2/5 max-w-full" />
      <div aria-hidden="true" className="mt-6 space-y-2">
        <Skeleton className="h-3.5 w-full" />
        <Skeleton className="h-3.5 w-11/12" />
        <Skeleton className="h-3.5 w-4/5" />
        <Skeleton className="h-3.5 w-3/5" />
      </div>
    </div>
  );
}
