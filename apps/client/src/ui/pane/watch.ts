import { areaAt, roomAt, type MemberRecord, type VisitorRecord } from '@vo/shared';
import type { Booking } from '../../model/bookings.ts';
import { office } from '../../net/office.ts';
import { ui, useOffice, useUi } from '../../store.ts';
import { Watch, oncePer, personShown, shownVersion, visitorShown } from './versions.ts';

/**
 * What the views of the pane draw themselves again for. They used to follow every tick of the
 * office, sixty a second while anyone walks, and sort lists and merge bookings each time. Now a
 * view names what it shows (people with the place they are in, bookings, or both) and is drawn
 * again when that changed: a step inside a room changes nothing here.
 */
const tick = () => ui().tick;
let serial = 0;
const ids = new WeakMap<object, number>();
/** A number for an object, the same as long as it is the same object: the layout, the record of the office. */
const idOf = (o: object | null | undefined): number => { if (!o) return 0; let id = ids.get(o); if (!id) { id = ++serial; ids.set(o, id); } return id; };

/** Where someone is, as the lists say it: the room (walled or drawn) and the innermost area, which is the desk they stand at. */
const placeOf = (m: MemberRecord): string => (m.online && office.floor ? `${roomAt(office.floor, m.x, m.y)?.id ?? ''}/${areaAt(office.floor, m.x, m.y)?.id ?? ''}` : '');
const people = new Watch<string, MemberRecord>(m => `${personShown(m)}|${placeOf(m)}`);
/** The visitor figures of meetings, counted per room in the lists: a list has to see them come, go and change rooms. */
const guests = new Watch<string, VisitorRecord>(visitorShown);
const groups = new Watch<string, object>(g => JSON.stringify(g));
const booked = new Watch<number, readonly Booking[]>(list => JSON.stringify(list));
const rooms = () => (office.layout?.areas ?? []).filter(a => (a.kind === 'room' || a.teams) && !!a.name);

/** Which rooms have a room in the building behind them: the office marks that on the layout it already has, which stays the same object. */
const real = () => rooms().filter(a => (a as { real?: unknown }).real === true).map(a => a.id).join();

/** Who is there and what a list says of each: name, status, the place they are in, the conversations, the visitors of meetings in each room. Not their steps. */
export const peopleVersion = oncePer(tick, () => `${idOf(office.layout)}.${idOf(office.space)}.${office.selfId}.${people.version(office.mirror.members().map(m => [m.id, m] as const))}.${groups.version(office.groups.map(g => [g.id, g] as const))}.${guests.version(office.visitors().map(v => [v.id, v] as const))}`);
/** What is booked in the rooms, which rooms are linked, and what the office shows of it. Nothing about people. */
export const bookingsVersion = oncePer(tick, () => `${idOf(office.layout)}.${real()}.${idOf(office.space)}.${booked.version(rooms().map(a => [a.id, office.bookings(a.id)] as const))}`);

/** What the page shows of Teams (bookings, the calendar, meeting marks): it hangs on the page's own state too (connected, consent), which changes without a tick. */
const useShown = (): string => useUi(() => shownVersion(office.shown()));

/** Draws the view again when people changed what a list shows of them, or what the office shows of Teams. */
export const usePeople = (): string => { const shown = useShown(); return `${useOffice(peopleVersion)}|${shown}`; };
/** Draws the view again when a booking or the link of a room changed, or what the office shows of Teams. */
export const useBookings = (): string => { const shown = useShown(); return `${useOffice(bookingsVersion)}|${shown}`; };
