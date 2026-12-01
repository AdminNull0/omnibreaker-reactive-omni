export function BrandMark() {
  return (
    <div className="flex items-center gap-3">
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 32 32"
        role="img"
        aria-label="OmniBreaker mark"
        className="h-8 w-8 shrink-0"
      >
        <title>OmniBreaker</title>
        <rect
          x="2"
          y="2"
          width="28"
          height="28"
          rx="6"
          fill="var(--ob-surface-recessed)"
          stroke="var(--ob-accent)"
          strokeWidth="1.75"
        />
        <path
          d="M8 10.5A9.5 9.5 0 0 1 24 10.5"
          fill="none"
          stroke="var(--ob-accent)"
          strokeWidth="1.75"
          strokeLinecap="round"
        />
        <path
          d="M17.5 8.5L11.5 17H16L14.5 23.5L20.5 15H16L17.5 8.5Z"
          fill="var(--ob-text-primary)"
        />
      </svg>
      <div className="leading-tight">
        <div className="text-sm font-semibold tracking-tight text-[var(--ob-text-primary)]">
          OmniBreaker
        </div>
        <div className="text-[11px] uppercase tracking-wider text-[var(--ob-text-muted)]">
          Reactive Omni Shield
        </div>
      </div>
    </div>
  );
}
