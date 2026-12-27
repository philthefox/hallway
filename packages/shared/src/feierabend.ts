/**
 * "Feierabend": leaving the office on purpose (docs/architecture/08-presence-end-of-day.md). What the server and the page both need:
 * the clock of the office, the evening threshold, the door people walk out through, the times.
 */
import type { LayoutArea } from './grid.ts';

/** The evening threshold unless the owners set another: 18:00 office time. */
export const FEIERABEND_FROM_DEFAULT = '18:00';
/** The office day changes at this hour, office time (the night reset). */
export const NIGHT_RESET_HOUR = 4;
/** How long the walk out through the door may take; then the figure is at the door (docs/architecture/08-presence-end-of-day.md). Also the walk in on the first arrival of the day. */
export const WALK_OUT_MS = 6000;
/** How long "Feierabend" can be undone (docs/architecture/08-presence-end-of-day.md). */
export const FEIERABEND_UNDO_MS = 10_000;
/** After the evening threshold, this long "away" in Teams without a page in front of the person takes them out (`feierabendAway`). */
export const EVENING_AWAY_MS = 60 * 60_000;
/** The evening hint shows at the earliest this long after the threshold (docs/architecture/08-presence-end-of-day.md). */
export const HINT_AFTER_MS = 60 * 60_000;

/** "HH:MM", 00:00 to 23:59. */
export const isClockTime = (v: unknown): v is string => typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
/** Minutes after midnight of "HH:MM"; the default threshold for anything else. */
export function minutesOf(clock: string | undefined): number {
  const c = isClockTime(clock) ? clock : FEIERABEND_FROM_DEFAULT;
  return Number(c.slice(0, 2)) * 60 + Number(c.slice(3, 5));
}

function parts(timeZone: string, at: number): Record<string, string> {
  let f: Intl.DateTimeFormat;
  try { f = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23' }); }
  catch { f = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23' }); }
  return Object.fromEntries(f.formatToParts(new Date(at)).map(p => [p.type, p.value]));
}
/** Minutes after midnight at the office now. */
export function officeMinutes(timeZone: string, at = Date.now()): number {
  const p = parts(timeZone, at);
  return (Number(p.hour) % 24) * 60 + Number(p.minute);
}
/** The office day of a moment, YYYY-MM-DD in the office's time zone, changing at `NIGHT_RESET_HOUR`. */
export function officeDay(timeZone: string, at = Date.now()): string {
  const p = parts(timeZone, at - NIGHT_RESET_HOUR * 3_600_000);
  return `${p.year}-${p.month}-${p.day}`;
}
/** Whether the office day of a moment is a Friday: then it is "Schönes Wochenende" (docs/architecture/08-presence-end-of-day.md). */
export const officeFriday = (timeZone: string, at = Date.now()): boolean => parts(timeZone, at - NIGHT_RESET_HOUR * 3_600_000).weekday === 'Fri';
/** Whether it is at or after the evening threshold at the office (and before the night reset). */
export function afterThreshold(timeZone: string, from: string | undefined, at = Date.now()): boolean {
  const m = officeMinutes(timeZone, at);
  return m >= minutesOf(from) || m < NIGHT_RESET_HOUR * 60;
}

/**
 * The tile of the door people leave and arrive through: in the entrance area (role `entrance`, or
 * the spawn area), at its doorway to the outside, the first one on its south side (the building's
 * front), else its first doorway, else its middle. Null for a floor plan without an entrance.
 */
export function entranceDoor(areas: readonly LayoutArea[]): [number, number] | null {
  const a = areas.find(x => x.role === 'entrance') ?? areas.find(x => x.kind === 'spawn');
  if (!a) return null;
  const d = a.doorways?.find(w => w.side === 'S') ?? a.doorways?.[0];
  if (!d) return [a.x + Math.floor(a.w / 2), a.y + Math.floor(a.h / 2)];
  switch (d.side) {
    case 'S': return [d.at, a.y + a.h - 1];
    case 'N': return [d.at, a.y];
    case 'W': return [a.x, d.at];
    default: return [a.x + a.w - 1, d.at];
  }
}
