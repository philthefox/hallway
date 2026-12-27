import type { ReactNode } from 'react';

/**
 * The line icons of the office, drawn here and by nobody else (docs/architecture/03-rendering.md): a 20 by 20
 * grid with 2 px of air, strokes of 1.5 px with round ends, no fill at rest. An icon may carry one
 * fill layer (`vo-icon-fill`) that shows only while its control is on, so "on" changes the shape
 * and not just the colour (kit.css). No artwork of another product is used or traced.
 *
 * The drawings are data in this module instead of a sprite file (`icons.svg` in the plan): they are
 * typed, tree-shaken with the page, and need no second request.
 */
const fill = (d: string): ReactNode => <path className="vo-icon-fill" d={d} />;

const ICONS = {
  search: <><circle cx="9" cy="9" r="5.25" /><path d="M13 13l4.25 4.25" /></>,
  people: <><circle cx="7.5" cy="7" r="2.75" /><path d="M2.75 16.25c0-2.6 2.1-4.5 4.75-4.5s4.75 1.9 4.75 4.5" /><path d="M13 4.6a2.75 2.75 0 0 1 0 4.8M14.6 12.1c1.6.6 2.65 2.1 2.65 4.15" /></>,
  door: <>{fill('M6 3.75h8v12.5H6z')}<path d="M3 16.25h14M6 16.25V3.75h8v12.5" /><path d="M11.5 10.25v.01" /></>,
  calendar: <><rect x="3.25" y="4.75" width="13.5" height="12" rx="2" /><path d="M3.25 8.75h13.5M7 3v3M13 3v3" /></>,
  meet: <>{fill('M3.25 6.75h13.5v9.5H3.25z')}<rect x="3.25" y="6.75" width="13.5" height="9.5" rx="2" /><path d="M7.5 6.75l1-2h3l1 2" /><circle cx="10" cy="11.5" r="2.5" /></>,
  hand: <>{fill('M6 10V5.5h8V12c0 3-1.7 5.25-4.5 5.25S5 15 4.5 13z')}<path d="M7.25 10V4.75a1.1 1.1 0 0 1 2.2 0V9M9.45 9V3.85a1.1 1.1 0 0 1 2.2 0V9M11.65 9V4.75a1.1 1.1 0 0 1 2.2 0V12c0 3-1.75 5.25-4.6 5.25-2.2 0-3.3-1.2-4.2-3l-1.5-3a1.1 1.1 0 0 1 1.9-1.1l2 2.6" /></>,
  dnd: <>{fill('M10 2.75a7.25 7.25 0 1 0 0 14.5 7.25 7.25 0 0 0 0-14.5z')}<circle cx="10" cy="10" r="7.25" /><path d="M6.5 10h7" /></>,
  lock: <>{fill('M4.75 9.25h10.5v8H4.75z')}<rect x="4.75" y="9.25" width="10.5" height="8" rx="2" /><path d="M7 9.25V6.5a3 3 0 0 1 6 0v2.75" /></>,
  unlock: <><rect x="4.75" y="9.25" width="10.5" height="8" rx="2" /><path d="M7 9.25V6.5a3 3 0 0 1 5.8-1.1" /></>,
  leave: <><path d="M8.25 3.25h-3.5a1.5 1.5 0 0 0-1.5 1.5v10.5a1.5 1.5 0 0 0 1.5 1.5h3.5" /><path d="M8 10h9M13.75 6.5L17.25 10l-3.5 3.5" /></>,
  desk: <><path d="M2.75 11.25h14.5M4.75 11.25v5.5M15.25 11.25v5.5" /><rect x="6.75" y="3.75" width="6.5" height="4.75" rx="1" /><path d="M10 8.5v2.75" /></>,
  walk: <><path d="M3 10h9.5M9.25 6.25L13 10l-3.75 3.75" /><circle cx="16" cy="10" r="1.25" /></>,
  follow: <><circle cx="14.5" cy="10" r="2.25" /><circle cx="7.5" cy="10" r="1.75" /><path d="M2.75 8.5h1.5M2.75 11.5h1.5" /></>,
  guest: <><circle cx="8" cy="7" r="3" /><path d="M2.75 16.75c0-2.9 2.3-5 5.25-5 1.2 0 2.3.35 3.2.95" /><path d="M15 11.75v5M12.5 14.25h5" /></>,
  wave: <><path d="M7.5 10.5V6a1.1 1.1 0 0 1 2.2 0v3.5M9.7 9.5V5a1.1 1.1 0 0 1 2.2 0v5M11.9 10V6.5a1.1 1.1 0 0 1 2.2 0v5.75c0 2.9-1.7 5-4.4 5-2 0-3.1-1.1-3.9-2.7l-1.2-2.5a1.05 1.05 0 0 1 1.8-1.05L7.5 12.5" /><path d="M3.25 6.5c.3-1.5 1.1-2.6 2.25-3.25M16.75 4.5c.6.6 1 1.4 1.1 2.25" /></>,
  knock: <><rect x="6.25" y="7.75" width="8.5" height="7.5" rx="2.5" /><path d="M9 7.75v3M11.75 7.75v3M6.25 11.5H4.5" /><path d="M8 4.75V3M11.5 4.75l.9-1.5M15.5 6.25l1.5-.9" /></>,
  more: <><path d="M5 10v.01M10 10v.01M15 10v.01" strokeWidth="2.25" /></>,
  close: <path d="M5 5l10 10M15 5L5 15" />,
  back: <path d="M12.25 4.75L7 10l5.25 5.25" />,
  next: <path d="M7.75 4.75L13 10l-5.25 5.25" />,
  'chevron-down': <path d="M4.75 7.75L10 13l5.25-5.25" />,
  plus: <path d="M10 4v12M4 10h12" />,
  minus: <path d="M4 10h12" />,
  fit: <path d="M3.75 7.25v-3.5h3.5M12.75 3.75h3.5v3.5M16.25 12.75v3.5h-3.5M7.25 16.25h-3.5v-3.5" />,
  chat: <><path d="M4.75 3.75h10.5a1.5 1.5 0 0 1 1.5 1.5v7a1.5 1.5 0 0 1-1.5 1.5H9.5l-3.75 3v-3h-1a1.5 1.5 0 0 1-1.5-1.5v-7a1.5 1.5 0 0 1 1.5-1.5z" /><path d="M6.75 7.5h6.5M6.75 10.25h4" /></>,
  call: <path d="M4.5 3.25h2.6l1.3 3.5-1.7 1.2a8.6 8.6 0 0 0 5.35 5.35l1.2-1.7 3.5 1.3v2.6a1.25 1.25 0 0 1-1.25 1.25C9 16.75 3.25 11 3.25 4.5A1.25 1.25 0 0 1 4.5 3.25z" />,
  external: <><path d="M8.5 4.75H5.25a1.5 1.5 0 0 0-1.5 1.5v8.5a1.5 1.5 0 0 0 1.5 1.5h8.5a1.5 1.5 0 0 0 1.5-1.5V11.5" /><path d="M11.5 3.25h5.25V8.5M16.5 3.5L9.75 10.25" /></>,
  link: <><path d="M8.5 11.5a3.2 3.2 0 0 0 4.5 0l3-3a3.2 3.2 0 0 0-4.5-4.5l-1 1" /><path d="M11.5 8.5a3.2 3.2 0 0 0-4.5 0l-3 3a3.2 3.2 0 0 0 4.5 4.5l1-1" /></>,
  copy: <><rect x="7.25" y="7.25" width="9.5" height="9.5" rx="2" /><path d="M4.75 12.75h-.5a1 1 0 0 1-1-1v-7.5a1 1 0 0 1 1-1h7.5a1 1 0 0 1 1 1v.5" /></>,
  download: <><path d="M10 3.25v9M6.25 8.75L10 12.5l3.75-3.75" /><path d="M3.25 13.25v2a1.5 1.5 0 0 0 1.5 1.5h10.5a1.5 1.5 0 0 0 1.5-1.5v-2" /></>,
  settings: <><path d="M3.25 6.25h7.5M14.75 6.25h2M3.25 13.75h2M9.25 13.75h7.5" /><circle cx="12.75" cy="6.25" r="2" /><circle cx="7.25" cy="13.75" r="2" /></>,
  keyboard: <><rect x="2.75" y="5.25" width="14.5" height="9.5" rx="2" /><path d="M5.75 8.5v.01M8.6 8.5v.01M11.4 8.5v.01M14.25 8.5v.01M7 11.75h6" /></>,
  outfit: <path d="M7.25 3.25L3 5.5l1.5 3.25 1.75-.75v8.75h7.5V8l1.75.75L17 5.5l-4.25-2.25a2.75 2.75 0 0 1-5.5 0z" />,
  language: <><path d="M4.75 3.75h10.5a1.5 1.5 0 0 1 1.5 1.5v7a1.5 1.5 0 0 1-1.5 1.5H9.5l-3.75 3v-3h-1a1.5 1.5 0 0 1-1.5-1.5v-7a1.5 1.5 0 0 1 1.5-1.5z" /><path d="M7.75 11.25L10 6l2.25 5.25M8.5 9.75h3" /></>,
  manage: <><circle cx="6.75" cy="13.25" r="3.5" /><path d="M9.25 10.75l7-7M13.5 6.5l2 2M15.25 4.75l1.5 1.5" /></>,
  owner: <><circle cx="7.5" cy="12.5" r="2.5" /><path d="M9.3 10.7l5.45-5.45M12.75 7.25l1.5 1.5" /></>,
  block: <><circle cx="10" cy="10" r="7.25" /><path d="M4.9 4.9l10.2 10.2" /></>,
  remove: <><path d="M3.75 5.75h12.5M8 5.75v-2h4v2M5.25 5.75l.75 10.5h8l.75-10.5" /><path d="M8.5 8.75v4.5M11.5 8.75v4.5" /></>,
  'check-circle': <><circle cx="10" cy="10" r="7.25" /><path d="M6.75 10.25l2.25 2.25 4.25-4.75" /></>,
  warning: <><path d="M10 3.25l7.25 13H2.75z" /><path d="M10 8.25v3.5M10 14.25v.01" /></>,
  info: <><circle cx="10" cy="10" r="7.25" /><path d="M10 9.25v4.5M10 6.5v.01" /></>,
  error: <><circle cx="10" cy="10" r="7.25" /><path d="M7.5 7.5l5 5M12.5 7.5l-5 5" /></>,
  clock: <>{fill('M10 2.75a7.25 7.25 0 1 0 0 14.5 7.25 7.25 0 0 0 0-14.5z')}<circle cx="10" cy="10" r="7.25" /><path d="M10 5.75V10l2.75 1.75" /></>,
  check: <path d="M4.5 10.5l3.5 3.5 7.5-8" />,
  // Where someone works today (Aya): a house, an office building, a moon for not in.
  home: <><path d="M3.25 9.25L10 3.75l6.75 5.5" /><path d="M5 8v8.25h10V8" /><path d="M8.5 16.25v-4h3v4" /></>,
  building: <><rect x="4.75" y="3.25" width="10.5" height="13.5" rx="1" /><path d="M7.75 6.5h1M11.25 6.5h1M7.75 9.5h1M11.25 9.5h1M8.75 16.75v-3.5h2.5v3.5" /></>,
  moon: <path d="M15.75 12.25A6.5 6.5 0 0 1 7.75 4.25a6.5 6.5 0 1 0 8 8z" />,
  // "Feierabend" (docs/architecture/08-presence-end-of-day.md): half a sun on the horizon. Not the moon, which is Aya's "not in".
  sunset: <>{fill('M5 13.25a5 5 0 0 1 10 0z')}<path d="M5 13.25a5 5 0 0 1 10 0" /><path d="M2.5 13.25h15M5 16.5h10M10 2.75v2.5M4.1 5.6l1.6 1.6M15.9 5.6l-1.6 1.6" /></>,
  /** Back in after "Feierabend": the sun over the horizon, rising. */
  sunrise: <>{fill('M5 13.25a5 5 0 0 1 10 0z')}<path d="M5 13.25a5 5 0 0 1 10 0" /><path d="M2.5 13.25h15M5 16.5h10M10 7V2.75M7.75 5L10 2.75 12.25 5" /></>,
  /** "Bin konzentriert": headphones; the cups fill while it is on. */
  focus: <>{fill('M3 10.75h3.75v6.25H3zM13.25 10.75H17v6.25h-3.75z')}<path d="M3.75 10.75V9.5a6.25 6.25 0 0 1 12.5 0v1.25" /><rect x="3" y="10.75" width="3.75" height="6.25" rx="1.25" /><rect x="13.25" y="10.75" width="3.75" height="6.25" rx="1.25" /></>,
} as const satisfies Record<string, ReactNode>;

export type IconName = keyof typeof ICONS;
export const ICON_NAMES = Object.keys(ICONS) as IconName[];

/** A line icon. A decoration: the control it stands in carries the name. */
export function Icon({ name, size = 20 }: { name: IconName; size?: 16 | 20 | 24 }) {
  return <svg className={`vo-icon${size === 20 ? '' : ` vo-icon--${size}`}`} viewBox="0 0 20 20" aria-hidden="true" focusable="false" data-icon={name}>{ICONS[name]}</svg>;
}
