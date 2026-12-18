export function MailoxLogo({ size = 28 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-label="Mailox"
      className="shrink-0"
    >
      <rect width="32" height="32" rx="8" fill="url(#mailox-grad)" />
      <path
        d="M7.5 11.2C7.5 10.2611 8.26112 9.5 9.2 9.5H22.8C23.7389 9.5 24.5 10.2611 24.5 11.2V20.8C24.5 21.7389 23.7389 22.5 22.8 22.5H9.2C8.26112 22.5 7.5 21.7389 7.5 20.8V11.2Z"
        stroke="white"
        strokeWidth="1.8"
      />
      <path
        d="M8.5 11L15.16 16.08C15.656 16.458 16.344 16.458 16.84 16.08L23.5 11"
        stroke="white"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <defs>
        <linearGradient id="mailox-grad" x1="2" y1="2" x2="30" y2="30" gradientUnits="userSpaceOnUse">
          <stop stopColor="#4F46E5" />
          <stop offset="1" stopColor="#312E81" />
        </linearGradient>
      </defs>
    </svg>
  );
}
