/**
 * "Feierabend" on the page (docs/architecture/08-presence-end-of-day.md): what the person sees while out, when the evening hint may
 * show, where someone stands in Personen. Nothing here touches the page or the office, so it runs in a test.
 */
import { HINT_AFTER_MS, NIGHT_RESET_HOUR, minutesOf, officeDay, officeMinutes } from '@vo/shared';

/** Why the person is out, as the office said (`{ kind: 'out' }`). */
export type OutReason = 'hand' | 'teams' | 'night' | 'cap' | 'away';

/** The sentence of the self card under its title, by why the person is out. */
export function outBody(reason: OutReason): string {
  return reason === 'hand' ? 'feierabend.card.body' : `feierabend.card.auto.${reason}`;
}

/** Where someone stands in Personen: in the office, out for the day ("Feierabend"), or not in. */
export type PeopleKind = 'present' | 'feierabend' | 'absent';
export const peopleKind = (m: { online: boolean; off?: 'feierabend' | null }): PeopleKind => (m.online ? 'present' : m.off === 'feierabend' ? 'feierabend' : 'absent');

/**
 * Whether the evening hint shows now (docs/architecture/08-presence-end-of-day.md): the owners have it on, it is at least an hour
 * after the evening threshold (and before the night reset), it has not been shown (or answered)
 * today, and the person is in, with the page in front of them, in no conversation, meeting or call,
 * and not typing.
 */
export function hintDue(i: {
  now: number; timeZone: string; from: string | undefined; on: boolean;
  /** The office day the hint was last shown on (local storage). */
  seen: string | null;
  in: boolean; visible: boolean; talking: boolean; meeting: boolean; typing: boolean;
}): boolean {
  if (!i.on || !i.in || !i.visible || i.talking || i.meeting || i.typing) return false;
  if (i.seen === officeDay(i.timeZone, i.now)) return false;
  const m = officeMinutes(i.timeZone, i.now);
  if (m < NIGHT_RESET_HOUR * 60) return false;
  return m >= minutesOf(i.from) + HINT_AFTER_MS / 60_000;
}
/** The keys in local storage that keep the day the hint was shown, and of the last morning greeting: the person's (net/target.ts). */
export { GREETING_KEY, HINT_KEY } from '../net/target.ts';

/** Whether a tile is the entrance door or right next to it (in front of it): there `E` asks "Feierabend machen?". */
export function atDoor(me: { x: number; y: number }, door: readonly [number, number] | null): boolean {
  return !!door && Math.abs(me.x - door[0]) + Math.abs(me.y - door[1]) <= 1;
}

/** Ctrl or ⌘ with Z, and nothing else: the undo of "Feierabend" while its toast is up. */
export const isUndoKey = (e: { key: string; metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean; shiftKey?: boolean; repeat?: boolean }): boolean =>
  (!!e.metaKey || !!e.ctrlKey) && !e.altKey && !e.shiftKey && !e.repeat && e.key.toLowerCase() === 'z';
