import type { SVGProps } from "react";

// Thin line icons, hand-drawn on a 24x24 grid. One component, many paths:
// stroke-only (fill="none"), 1.4px, round caps — that is what gives the "thin line" look.
const PATHS = {
  coffee: (
    <>
      <path d="M5 9h11v5a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5V9Z" />
      <path d="M16 10.5h1.5a2.5 2.5 0 0 1 0 5H16" />
      <path d="M8.5 3.5c-.8 1 .8 1.8 0 3M12 3.5c-.8 1 .8 1.8 0 3" />
    </>
  ),
  museum: (
    <>
      <path d="M3.5 9.5 12 4l8.5 5.5" />
      <path d="M5 9.5h14M6.5 12v5.5M10 12v5.5M14 12v5.5M17.5 12v5.5M4 20h16M4.5 17.5h15" />
    </>
  ),
  walk: (
    <>
      <circle cx="13" cy="4.5" r="1.6" />
      <path d="m10.5 21 1.5-6-2.5-2.5 1-5 3-.5 2 3 3 1M9.5 12.5 7 14" />
      <path d="m12 15 3 2.5 1 3.5" />
    </>
  ),
  restaurant: (
    <>
      <path d="M7 3v7a2 2 0 0 0 2 2v9M5 3v6M9 3v6" />
      <path d="M17 21V3c-2.5 1.5-3.5 4.5-3.5 7.5 0 1 .8 1.5 1.5 1.5h2" />
    </>
  ),
  games: (
    <>
      <rect x="4" y="4" width="16" height="16" rx="3.5" />
      <circle cx="8.8" cy="8.8" r=".7" fill="currentColor" />
      <circle cx="15.2" cy="8.8" r=".7" fill="currentColor" />
      <circle cx="12" cy="12" r=".7" fill="currentColor" />
      <circle cx="8.8" cy="15.2" r=".7" fill="currentColor" />
      <circle cx="15.2" cy="15.2" r=".7" fill="currentColor" />
    </>
  ),
  trip: (
    <>
      <rect x="5" y="3.5" width="14" height="13" rx="3" />
      <path d="M5 11h14M9 20l-2 1.5M15 20l2 1.5M7.5 16.5 6.5 20h11l-1-3.5" />
      <circle cx="8.8" cy="13.6" r=".6" fill="currentColor" />
      <circle cx="15.2" cy="13.6" r=".6" fill="currentColor" />
    </>
  ),
  theater: (
    <>
      <path d="M3.5 9.5 12 4l8.5 5.5" />
      <path d="M5 9.5h14M6.5 12v5.5M10 12v5.5M14 12v5.5M17.5 12v5.5M4 20h16M4.5 17.5h15" />
    </>
  ),
  cafe: (
    <>
      <path d="M5 9h11v5a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5V9Z" />
      <path d="M16 10.5h1.5a2.5 2.5 0 0 1 0 5H16" />
      <path d="M8.5 3.5c-.8 1 .8 1.8 0 3M12 3.5c-.8 1 .8 1.8 0 3" />
    </>
  ),
  board_games: (
    <>
      <rect x="4" y="4" width="16" height="16" rx="3.5" />
      <circle cx="8.8" cy="8.8" r=".7" fill="currentColor" />
      <circle cx="15.2" cy="8.8" r=".7" fill="currentColor" />
      <circle cx="12" cy="12" r=".7" fill="currentColor" />
      <circle cx="8.8" cy="15.2" r=".7" fill="currentColor" />
      <circle cx="15.2" cy="15.2" r=".7" fill="currentColor" />
    </>
  ),
  cinema: (
    <>
      <rect x="3.5" y="9" width="17" height="11" rx="2.5" />
      <path d="m3.5 13h17M4.5 9 3.8 5.7l16.5-1.5.7 3.5M8.5 8.6l-.9-3.2M13 8.2l-.9-3.2M17.3 7.8l-.9-3.2" />
    </>
  ),
  sport: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M3.5 12h17M12 3.5v17M6 5.8c3 2.4 3 10 0 12.4M18 5.8c-3 2.4-3 10 0 12.4" />
    </>
  ),
  club: (
    <>
      <path d="M9 17.5V6l10-2v11.5" />
      <circle cx="6.5" cy="17.5" r="2.5" />
      <circle cx="16.5" cy="15.5" r="2.5" />
    </>
  ),
  alert: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5v5.5M12 16.2v.1" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  close: <path d="m6 6 12 12M18 6 6 18" />,
  trash: <path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-12M9 7V4h6v3" />,
  home: (
    <>
      <path d="M4 11 12 4l8 7" />
      <path d="M6 10v9.5h4.5v-5h3v5H18V10" />
    </>
  ),
  calendar: (
    <>
      <rect x="4" y="5.5" width="16" height="14.5" rx="3" />
      <path d="M4 10h16M8.5 3.5v4M15.5 3.5v4" />
    </>
  ),
  chat: <path d="M5 5.5h14a1.5 1.5 0 0 1 1.5 1.5v8.5A1.5 1.5 0 0 1 19 17h-8l-4.5 3.5V17H5a1.5 1.5 0 0 1-1.5-1.5V7A1.5 1.5 0 0 1 5 5.5Z" />,
  user: (
    <>
      <circle cx="12" cy="8.5" r="3.5" />
      <path d="M5 20c.5-3.5 3.5-5.5 7-5.5s6.5 2 7 5.5" />
    </>
  ),
  back: <path d="m14.5 5-7 7 7 7" />,
  arrow: <path d="M5 12h14m-5.5-5.5L19 12l-5.5 5.5" />,
  chevron: <path d="m9.5 5 7 7-7 7" />,
  clock: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </>
  ),
  pin: (
    <>
      <path d="M12 21s6.5-5.8 6.5-11A6.5 6.5 0 0 0 5.5 10c0 5.2 6.5 11 6.5 11Z" />
      <circle cx="12" cy="10" r="2.3" />
    </>
  ),
  users: (
    <>
      <circle cx="9" cy="8.5" r="3" />
      <path d="M3.5 19.5c.5-3 2.8-4.7 5.5-4.7s5 1.7 5.5 4.7M16 5.8a3 3 0 0 1 0 5.4M17.5 14.8c1.8.5 3 2 3.3 4.2" />
    </>
  ),
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  send: <path d="M20 4 10 14M20 4l-6.5 16-3.5-6-6-3.5L20 4Z" />,
  search: (
    <>
      <circle cx="11" cy="11" r="6.5" />
      <path d="m16 16 4 4" />
    </>
  ),
  sliders: <path d="M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4" />,
  logout: <path d="M10 5H6.5A1.5 1.5 0 0 0 5 6.5v11A1.5 1.5 0 0 0 6.5 19H10M15 8l4 4-4 4M19 12H9.5" />,
  globe: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M3.5 12h17M12 3.5c2.5 2.3 3.5 5.2 3.5 8.5s-1 6.2-3.5 8.5c-2.5-2.3-3.5-5.2-3.5-8.5s1-6.2 3.5-8.5Z" />
    </>
  ),
  bell: <path d="M6 17V11a6 6 0 0 1 12 0v6l1.5 1.5h-15L6 17ZM10 21h4" />,
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 22, ...rest }: { name: IconName; size?: number } & SVGProps<SVGSVGElement>) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.4}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      {...rest}
    >
      {PATHS[name]}
    </svg>
  );
}
