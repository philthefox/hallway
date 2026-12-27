import { useEffect, useState } from 'react';
import { compareNames, formatTime, formatWeekday } from '../../i18n/index.ts';
import { useT } from '../../i18n/start.ts';
import { nowAndNext, otherDay, type Booking } from '../../model/bookings.ts';
import { office } from '../../net/office.ts';
import { REAL_MARK } from '../../render/roomLabel.ts';

/**
 * What several parts of the page say and show about rooms and their bookings: the marks of the
 * map, the words for a booking, the list of rooms. Moved here from the old Rooms.tsx unchanged.
 */
type T = ReturnType<typeof useT>;

/** The time of now, looked at again twice a minute: what runs and what comes next changes without anyone doing anything. */
export function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(timer); }, []);
  return now;
}

/** One of the small marks of the map, drawn here from the same squares, so the list and the map show the same sign. */
function PixelMark({ rows, label }: { rows: readonly string[]; label?: string }) {
  const squares = rows.flatMap((row, y) => [...row].map((c, x) => (c === '#' ? <rect key={`${x}.${y}`} x={x} y={y} width="1" height="1" /> : null)));
  return <svg className="vo-pixel-mark" viewBox="0 0 7 7" width="14" height="14" fill="currentColor" shapeRendering="crispEdges" {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}>{squares}</svg>;
}
/** The mark of a room that also exists on site. With `label` it says so to a screen reader, where no words stand next to it. */
export function RealMark({ label }: { label?: boolean }) {
  const t = useT();
  return <span className="vo-real-room" title={t('room.real')}><PixelMark rows={REAL_MARK} label={label ? t('room.real') : undefined} /></span>;
}

/** The rooms of the map that have a name: walled rooms and the areas marked for a Teams meeting. */
export function mapRooms(): { id: number; name: string; real: boolean }[] {
  return (office.layout?.areas ?? []).filter(a => (a.kind === 'room' || a.teams) && !!a.name)
    .map(a => ({ id: a.id, name: a.name!, real: (a as { real?: unknown }).real === true })).sort((a, b) => compareNames(a.name, b.name));
}

/** What a booking is called on the page: "Private" for one marked so in Outlook, whose subject the office tells nobody. */
export const subjectOf = (t: T, b: { subject: string; private?: boolean }): string => (b.private ? t('cal.private') : b.subject || t('cal.noTitle'));

/** "14:00 to 15:00", with the day in front where it is not today. One for whole days says that instead of hours. */
export function whenText(t: T, b: { start: number; end: number; allDay?: boolean }, now: number): string {
  const range = b.allDay ? t('cal.allDay') : t('cal.range', { start: formatTime(b.start), end: formatTime(b.end) });
  return otherDay(b.start, now) ? t('room.when.day', { day: formatWeekday(b.start), range }) : range;
}

/** The one line about a room's bookings for the list: what runs now, else what comes next today. Null when there is nothing to say. */
export function bookingLine(t: T, items: readonly Booking[], now: number): { text: string; current: boolean } | null {
  const { current, next } = nowAndNext(items, now);
  // A booking the room has not answered yet is said to be asked for: the room may still say no.
  const asked = (b: Booking, text: string) => (b.room === 'pending' ? t('room.line.asked', { text }) : text);
  if (current) return { text: asked(current, t('room.line.now', { subject: subjectOf(t, current), time: formatTime(current.end) })), current: true };
  if (next && !otherDay(next.start, now)) return { text: asked(next, t('room.line.next', { subject: subjectOf(t, next), time: formatTime(next.start) })), current: false };
  return null;
}
