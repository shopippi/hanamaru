import type { SVGProps } from 'react';

// 線のアイコン（24×24、線幅1.75）。3つの画面で同じものを使う（UI-06）。
// 装飾なので読み上げない（意味はボタンや見出しの文字で伝える: UI-19）

type P = SVGProps<SVGSVGElement> & { size?: number };

function Svg({ size = 20, children, ...rest }: P) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      {children}
    </svg>
  );
}

export const IconHome = (p: P) => (
  <Svg {...p}>
    <path d="M4 10.5 12 4l8 6.5V19a1 1 0 0 1-1 1h-4.5v-5.5h-5V20H5a1 1 0 0 1-1-1z" />
  </Svg>
);
export const IconCalendar = (p: P) => (
  <Svg {...p}>
    <rect x="3.5" y="5" width="17" height="15" rx="2" />
    <path d="M3.5 9.5h17M8 3v4M16 3v4" />
  </Svg>
);
export const IconCalendarPlus = (p: P) => (
  <Svg {...p}>
    <rect x="3.5" y="5" width="17" height="15" rx="2" />
    <path d="M3.5 9.5h17M8 3v4M16 3v4M12 12.5v5M9.5 15h5" />
  </Svg>
);
export const IconList = (p: P) => (
  <Svg {...p}>
    <path d="M9 6.5h11M9 12h11M9 17.5h11" />
    <circle cx="4.75" cy="6.5" r=".75" fill="currentColor" />
    <circle cx="4.75" cy="12" r=".75" fill="currentColor" />
    <circle cx="4.75" cy="17.5" r=".75" fill="currentColor" />
  </Svg>
);
export const IconUser = (p: P) => (
  <Svg {...p}>
    <circle cx="12" cy="8.5" r="3.75" />
    <path d="M4.5 20c.9-3.6 3.9-5.5 7.5-5.5s6.6 1.9 7.5 5.5" />
  </Svg>
);
export const IconUsers = (p: P) => (
  <Svg {...p}>
    <circle cx="9" cy="8.5" r="3.25" />
    <path d="M2.75 19.5c.7-3.1 3.2-4.75 6.25-4.75s5.55 1.65 6.25 4.75" />
    <path d="M15.5 5.6a3.25 3.25 0 0 1 0 5.8M17.5 14.9c2 .6 3.3 2.2 3.75 4.6" />
  </Svg>
);
export const IconTeacher = (p: P) => (
  <Svg {...p}>
    <circle cx="8.5" cy="8.5" r="3.25" />
    <path d="M2.5 19.5c.7-3 3-4.75 6-4.75s5.3 1.75 6 4.75" />
    <path d="M14 4.5h7v8h-4" />
  </Svg>
);
export const IconYen = (p: P) => (
  <Svg {...p}>
    <path d="M6.5 4 12 12l5.5-8M12 12v8M8 12.5h8M8 16h8" />
  </Svg>
);
export const IconReceipt = (p: P) => (
  <Svg {...p}>
    <path d="M6 3.5h12v17l-2.5-1.5-2 1.5-1.5-1.5-1.5 1.5-2-1.5L6 20.5z" />
    <path d="M9 8.5h6M9 12h6" />
  </Svg>
);
export const IconTag = (p: P) => (
  <Svg {...p}>
    <path d="M3.5 12.2V4.5a1 1 0 0 1 1-1h7.7l8.3 8.3a1 1 0 0 1 0 1.4l-7.3 7.3a1 1 0 0 1-1.4 0z" />
    <circle cx="8" cy="8" r="1.25" />
  </Svg>
);
export const IconSparkle = (p: P) => (
  <Svg {...p}>
    <path d="M12 3.5v4M12 16.5v4M3.5 12h4M16.5 12h4M6 6l2.5 2.5M15.5 15.5 18 18M18 6l-2.5 2.5M8.5 15.5 6 18" />
  </Svg>
);
export const IconBan = (p: P) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="m6 6 12 12" />
  </Svg>
);
export const IconSettings = (p: P) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="3" />
    <path d="M12 2.75v2.5M12 18.75v2.5M21.25 12h-2.5M5.25 12h-2.5M18.54 5.46l-1.77 1.77M7.23 16.77l-1.77 1.77M18.54 18.54l-1.77-1.77M7.23 7.23 5.46 5.46" />
  </Svg>
);
export const IconHistory = (p: P) => (
  <Svg {...p}>
    <path d="M3.5 12a8.5 8.5 0 1 0 2.5-6" />
    <path d="M3.5 4v4h4M12 7.5V12l3 2" />
  </Svg>
);
export const IconChart = (p: P) => (
  <Svg {...p}>
    <path d="M4 20V4M4 20h16" />
    <path d="M8 16v-5M12 16V8M16 16v-3" />
  </Svg>
);
export const IconClock = (p: P) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 7.5V12l3 2" />
  </Svg>
);
export const IconBook = (p: P) => (
  <Svg {...p}>
    <path d="M5 4.5h10a2 2 0 0 1 2 2v13H7a2 2 0 0 1-2-2z" />
    <path d="M5 17.5a2 2 0 0 1 2-2h10M19 7v12.5" />
  </Svg>
);
export const IconLogout = (p: P) => (
  <Svg {...p}>
    <path d="M14 4.5H6a1 1 0 0 0-1 1v13a1 1 0 0 0 1 1h8" />
    <path d="M17 8.5 20.5 12 17 15.5M20.5 12H10" />
  </Svg>
);
export const IconMenu = (p: P) => (
  <Svg {...p}>
    <path d="M4 7h16M4 12h16M4 17h16" />
  </Svg>
);
export const IconClose = (p: P) => (
  <Svg {...p}>
    <path d="m6 6 12 12M18 6 6 18" />
  </Svg>
);
export const IconChevronLeft = (p: P) => (
  <Svg {...p}>
    <path d="m14.5 6-6 6 6 6" />
  </Svg>
);
export const IconChevronRight = (p: P) => (
  <Svg {...p}>
    <path d="m9.5 6 6 6-6 6" />
  </Svg>
);
export const IconChevronDown = (p: P) => (
  <Svg {...p}>
    <path d="m6 9.5 6 6 6-6" />
  </Svg>
);
export const IconPlus = (p: P) => (
  <Svg {...p}>
    <path d="M12 5v14M5 12h14" />
  </Svg>
);
export const IconCheck = (p: P) => (
  <Svg {...p}>
    <path d="m5 12.5 4.5 4.5L19 7.5" />
  </Svg>
);
export const IconCheckCircle = (p: P) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="m8.25 12.25 2.5 2.5 5-5" />
  </Svg>
);
export const IconAlert = (p: P) => (
  <Svg {...p}>
    <path d="M10.3 4.2 2.9 17.5a2 2 0 0 0 1.7 3h14.8a2 2 0 0 0 1.7-3L13.7 4.2a2 2 0 0 0-3.4 0z" />
    <path d="M12 9.5v4.5M12 17.25v.01" />
  </Svg>
);
export const IconInfo = (p: P) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 11v5.5M12 7.75v.01" />
  </Svg>
);
export const IconWifiOff = (p: P) => (
  <Svg {...p}>
    <path d="m3 3 18 18M8.5 16.5a5 5 0 0 1 7 0M5 13a10 10 0 0 1 5-2.7M14.5 10.4A10 10 0 0 1 19 13M2 9.5a15 15 0 0 1 4.3-2.8M11 5.6a15 15 0 0 1 11 3.9" />
    <path d="M12 20h.01" />
  </Svg>
);
export const IconCard = (p: P) => (
  <Svg {...p}>
    <rect x="3" y="5.5" width="18" height="13" rx="2" />
    <path d="M3 10h18M7 15h3" />
  </Svg>
);
export const IconDownload = (p: P) => (
  <Svg {...p}>
    <path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19.5h14" />
  </Svg>
);
export const IconUpload = (p: P) => (
  <Svg {...p}>
    <path d="M12 15V4M7.5 8.5 12 4l4.5 4.5M5 19.5h14" />
  </Svg>
);
export const IconPhone = (p: P) => (
  <Svg {...p}>
    <path d="M5 4.5h3.5l1.5 4-2 1.25a11 11 0 0 0 6.25 6.25L15.5 14l4 1.5V19a1 1 0 0 1-1 1A15.5 15.5 0 0 1 4 5.5a1 1 0 0 1 1-1z" />
  </Svg>
);
export const IconMail = (p: P) => (
  <Svg {...p}>
    <rect x="3" y="5.5" width="18" height="13" rx="2" />
    <path d="m3.5 7 8.5 6 8.5-6" />
  </Svg>
);
export const IconMusic = (p: P) => (
  <Svg {...p}>
    <path d="M9 18V5.5l11-2V16" />
    <circle cx="6.5" cy="18" r="2.5" />
    <circle cx="17.5" cy="16" r="2.5" />
  </Svg>
);
export const IconShare = (p: P) => (
  <Svg {...p}>
    <path d="M8 9.5H6.5a1 1 0 0 0-1 1V19a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1v-8.5a1 1 0 0 0-1-1H16M12 14.5V3.5M8.5 7 12 3.5 15.5 7" />
  </Svg>
);
export const IconSearch = (p: P) => (
  <Svg {...p}>
    <circle cx="11" cy="11" r="6.5" />
    <path d="m16 16 4 4" />
  </Svg>
);
export const IconRefresh = (p: P) => (
  <Svg {...p}>
    <path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3M19.5 4.5v4h-4" />
  </Svg>
);
export const IconInbox = (p: P) => (
  <Svg {...p}>
    <path d="M4 13.5 6.5 5h11l2.5 8.5V19a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z" />
    <path d="M4 13.5h4.5l1 2h5l1-2H20" />
  </Svg>
);
export const IconDoor = (p: P) => (
  <Svg {...p}>
    <path d="M6 20.5V4.5a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v16M4 20.5h16" />
    <path d="M14.5 12v.01" />
  </Svg>
);

/** 花丸の線。うずまきから花びらまでを一筆で描く順に並べてある */
const HANAMARU =
  'M23.47 23.40C23.50 23.32 23.54 23.07 23.65 22.93C23.76 22.79 23.94 22.64 24.14 22.56C24.34 22.48 24.61 22.42 24.86 22.45C25.12 22.48 25.42 22.56 25.67 22.73C25.92 22.89 26.18 23.14 26.36 23.43C26.53 23.72 26.67 24.10 26.71 24.48C26.74 24.86 26.71 25.30 26.56 25.70C26.42 26.10 26.17 26.53 25.84 26.86C25.51 27.19 25.07 27.50 24.59 27.68C24.12 27.85 23.54 27.96 22.99 27.92C22.44 27.88 21.82 27.73 21.30 27.44C20.78 27.16 20.25 26.73 19.86 26.23C19.48 25.72 19.14 25.07 18.99 24.41C18.84 23.75 18.80 22.97 18.94 22.26C19.08 21.55 19.38 20.78 19.82 20.16C20.26 19.53 20.89 18.92 21.58 18.51C22.27 18.10 23.14 17.78 23.98 17.68C24.83 17.57 25.79 17.64 26.65 17.90C27.50 18.16 28.40 18.64 29.11 19.25C29.82 19.87 30.47 20.70 30.89 21.59C31.31 22.48 31.58 23.55 31.60 24.58C31.62 25.60 31.43 26.74 31.02 27.73C30.61 28.71 29.95 29.72 29.14 30.48C28.34 31.25 27.28 31.93 26.19 32.32C25.11 32.70 23.82 32.90 22.63 32.82C21.43 32.73 20.13 32.38 19.03 31.80C17.94 31.22 16.85 30.35 16.05 29.34C15.26 28.33 14.63 27.06 14.26 25.77C13.89 24.48 13.80 23.07 13.85 21.59C13.90 20.12 13.97 18.42 14.58 16.91C15.20 15.40 16.22 13.77 17.55 12.55C18.87 11.33 21.71 10.07 22.54 9.57A7.0 7.0 0 1 1 35.18 13.71A6.4 6.4 0 1 1 38.46 25.06A7.2 7.2 0 1 1 31.37 37.18A7.4 7.4 0 1 1 17.89 38.14A6.2 6.2 0 1 1 10.22 29.11A7.3 7.3 0 1 1 11.39 15.51A7.2 7.2 0 1 1 23.99 10.00';

/**
 * 花丸。教室のマークと、受けたレッスンの印だけに使う（赤を使うのもこれと未確認の点だけ: UI-01）。
 * 教室のロゴができたら差し替える（8.2）
 */
export function LogoMark({ size, className }: { size?: number; className?: string }) {
  return (
    <svg className={`hanamaru ${className ?? ''}`.trim()} width={size} height={size} viewBox="-1.5 0.6 49.4 49.4" aria-hidden="true" focusable="false">
      <path d={HANAMARU} pathLength="1" />
    </svg>
  );
}
export const IconPulse = (p: P) => (
  <Svg {...p}>
    <path d="M3 12h4l2.5-6 5 12 2.5-6h4" />
  </Svg>
);
