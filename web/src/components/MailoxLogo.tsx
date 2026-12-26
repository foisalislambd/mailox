/**
 * Mailox mark: the aligned envelope-M (an envelope whose flap folds into
 * an M), solid blue with no gradient box. Fill is `currentColor`; the
 * default tone is the aligned brand blue (#2867f6, lightened to #80acff
 * in dark mode). Pass `className` to override the tone entirely, e.g.
 * "text-white" on the blue login panel. Pass `decorative` when adjacent
 * text or the parent control already names it, so screen readers don't
 * announce it twice.
 */
export function MailoxLogo({
  size = 28,
  decorative = false,
  className,
}: {
  size?: number;
  decorative?: boolean;
  className?: string;
}) {
  return (
    <svg
      width={size}
      height={Math.round((size * 32) / 36)}
      viewBox="0 0 36 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      role={decorative ? undefined : "img"}
      aria-label={decorative ? undefined : "Mailox"}
      aria-hidden={decorative || undefined}
      focusable="false"
      className={`shrink-0 ${className ?? "text-[#2867f6] dark:text-[#80acff]"}`}
    >
      <path
        fill="currentColor"
        d="M1 5Q1 1 5 3L18 13 31 3Q35 1 35 5V26Q35 29 32 29H27V15L18 22 9 15V29H4Q1 29 1 26Z"
      />
      <path fill="currentColor" opacity=".5" d="M10 3L18 9 26 3Z" />
    </svg>
  );
}
