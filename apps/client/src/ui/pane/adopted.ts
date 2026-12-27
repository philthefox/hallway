import { useSyncExternalStore } from 'react';
import { formatTime, t as sayNow } from '../../i18n/index.ts';
import { ADOPT_WAIT_MS, Unconfirmed } from '../../model/bookings.ts';
import { office } from '../../net/office.ts';
import { ui } from '../../store.ts';

/**
 * A booking the office said had failed (`booking_failed`) may be taken up by the office within
 * some minutes. It then arrives in two ways, and whichever is first counts (`Unconfirmed`): in the
 * record of its room, like every booking, which the views of the pane are drawn again for
 * (watch.ts); and as a notice to its organiser (`booking_adopted`), which also tells of one the
 * record does not carry: more than a week ahead, or past what a room shows. What is left to do is
 * here: the sentence that said it failed is taken back (the toast, and through `found` the line in
 * the form), the page says that the room is booked, and what a form asked about a day is asked
 * again (`useArrivals`). Kept outside the form, which may be closed long before.
 */
interface Arrived { areaId: number; start: number; end: number; room: string; subject: string }
interface Waiting extends Arrived { at: number; toastId: number | null; found?: () => void }
const waiting = new Unconfirmed<Waiting>();
let stop: (() => void) | null = null, timer: ReturnType<typeof setTimeout> | null = null;

let arrivals = 0;
const listeners = new Set<() => void>();
const subscribe = (fn: () => void): (() => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
/** How many bookings arrived late since the page was loaded: a view that asked the office about a day asks again when this changes. */
export function useArrivals(): number { return useSyncExternalStore(subscribe, () => arrivals, () => arrivals); }

function say(entries: readonly Waiting[], b: Arrived): void {
  for (const e of entries) { if (e.toastId !== null) ui().dismissToast(e.toastId); e.found?.(); }
  const areaId = b.areaId;
  ui().toast(sayNow('book.done', { room: b.room, subject: b.subject || sayNow('cal.noTitle'), time: formatTime(b.start) }), 'info', { actions: [{ id: 'open', label: sayNow('book.show'), run: () => ui().openPane({ kind: 'room', areaId }) }] });
  arrivals++;
  for (const fn of [...listeners]) fn();
}

function rest(): void {
  if (waiting.size) return;
  stop?.(); stop = null;
  if (timer) { clearTimeout(timer); timer = null; }
}

function look(): void {
  for (const e of waiting.check(id => office.bookings(id), office.selfId, Date.now())) say([e], e);
  rest();
}

/** Waits for a booking that failed to come after all. `toastId`: the toast that said it failed, when one did. `found`: what else takes the failure back. */
export function expectBooking(entry: Omit<Waiting, 'at'>): void {
  waiting.add({ ...entry, at: Date.now() });
  stop ??= office.onChange(look);
  // Without a change of the office nobody would let go of what never came.
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => { timer = null; look(); }, ADOPT_WAIT_MS + 1000);
}

/** The office says that a booking of this person was taken up after it was said to have failed. Said once, also on a page that was loaded since and waits for nothing. */
export function bookingArrived(b: Arrived): void {
  const entries = waiting.arrive(b, Date.now());
  if (entries) say(entries, b);
  rest();
}
