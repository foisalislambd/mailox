/**
 * Shared loading skeletons so every shell surface loads the same way
 * (ZenPanel .mx-skeleton shimmer). Prefer these over bare "Loading…" text:
 * the layout stays put instead of jumping when content arrives.
 */

/** Full page skeleton: title bar + two cards. Used for route chunks. */
export function PageSkeleton({ label = "Loading" }: { label?: string }) {
  return (
    <div
      role="status"
      aria-label={label}
      className="mx-auto w-full max-w-[1320px] space-y-3 p-4 sm:p-5 lg:p-6"
    >
      <span className="sr-only">{label}…</span>
      <div aria-hidden="true" className="mx-skeleton h-7 w-48 max-w-full" />
      <div aria-hidden="true" className="mx-skeleton h-24 w-full" />
      <div aria-hidden="true" className="mx-skeleton h-24 w-full" />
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
    <div role="status" aria-label={label} className="space-y-2">
      <span className="sr-only">{label}…</span>
      {Array.from({ length: rows }, (_, i) => (
        <div
          key={i}
          aria-hidden="true"
          className="mx-skeleton h-10 w-full"
          style={{ opacity: 1 - i * 0.18 }}
        />
      ))}
    </div>
  );
}
