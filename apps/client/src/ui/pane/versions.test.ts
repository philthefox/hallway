import { describe, expect, it } from 'vitest';
import { ADOPT_WAIT_MS, Unconfirmed, adoptedOf, availability, formFor, mergeBookings, slotOf, type Booking } from '../../model/bookings.ts';
import { shownOf, switchesOf, type ShownInput } from '../../model/office.ts';
import { Watch, oncePer, personShown, shownVersion, visitorShown } from './versions.ts';

/**
 * What the views of the pane are drawn again for (`watch.ts` asks the office and uses these). The
 * office ticks with every step of anyone; a list and the booking form must not follow that.
 */
type Person = { id: string; name: string; online: boolean; status: string; x: number; y: number; dir: number; running: boolean };
const person = (id: string, x: number, more: Partial<Person> = {}): Person => ({ id, name: id, online: true, status: 'available', x, y: 0, dir: 0, running: false, ...more });
/** Two rooms side by side: x below 10 is the first. */
const placeOf = (p: Person) => (p.x < 10 ? 1 : 2);
const people = () => new Watch<string, Person>(p => `${personShown(p)}|${placeOf(p)}`);
const pairs = (list: Person[]) => list.map(p => [p.id, p] as const);
const booking = (id: string, start: number, end: number): Booking => ({ id, start, end, subject: '', organiserName: '', organiserMemberId: null, online: false, private: false, createdHere: true, room: 'accepted', allDay: false });

describe('what a list of people is drawn again for', () => {
  it('not for a step inside a room, and only the one who moved is looked at', () => {
    const watch = people();
    let list = [person('a', 1), person('b', 2), person('c', 12)];
    const before = watch.version(pairs(list));
    expect(watch.looked).toBe(3);
    // The office hands out another record for the one who moved, and the same for everyone else.
    list = [{ ...list[0]!, x: 2, dir: 1, running: true }, list[1]!, list[2]!];
    expect(watch.version(pairs(list))).toBe(before);
    expect(watch.looked).toBe(4);
    // A tick in which nobody changed looks at nobody.
    expect(watch.version(pairs(list))).toBe(before);
    expect(watch.looked).toBe(4);
  });

  it('for a step into another room, a new status, a name, someone coming or going', () => {
    const watch = people();
    let list = [person('a', 1), person('b', 2)];
    let v = watch.version(pairs(list));
    const changed = (next: Person[]) => { list = next; const n = watch.version(pairs(list)); const yes = n !== v; v = n; return yes; };
    expect(changed([{ ...list[0]!, x: 11 }, list[1]!])).toBe(true);
    expect(changed([{ ...list[0]!, status: 'busy' }, list[1]!])).toBe(true);
    expect(changed([list[0]!, { ...list[1]!, name: 'B' }])).toBe(true);
    expect(changed([list[0]!, { ...list[1]!, online: false }])).toBe(true);
    expect(changed([...list, person('c', 3)])).toBe(true);
    expect(changed([list[0]!, list[2]!])).toBe(true);
    expect(changed([...list])).toBe(false);
  });

  it('forgets who left, so that they count as new when they come back', () => {
    const watch = people();
    const a = person('a', 1), b = person('b', 2);
    const one = watch.version(pairs([a, b]));
    const two = watch.version(pairs([a]));
    expect(two).not.toBe(one);
    expect(watch.version(pairs([a, b]))).not.toBe(two);
  });
});

describe('what the rooms list is drawn again for when visitors of a meeting come and go', () => {
  type Visitor = { id: string; roomId: number | null; x: number; y: number; n: number };
  const visitor = (id: string, roomId: number | null, more: Partial<Visitor> = {}): Visitor => ({ id, roomId, x: 1, y: 1, n: 1, ...more });
  const pairsOf = (list: Visitor[]) => list.map(v => [v.id, v] as const);

  it('for a visitor coming, changing rooms and going, also when the last one goes', () => {
    const watch = new Watch<string, Visitor>(visitorShown);
    let list: Visitor[] = [];
    let v = watch.version(pairsOf(list));
    const changed = (next: Visitor[]) => { list = next; const n = watch.version(pairsOf(list)); const yes = n !== v; v = n; return yes; };
    expect(changed([visitor('g1', 5)])).toBe(true);
    expect(changed([...list, visitor('g2', 5, { n: 2 })])).toBe(true);
    expect(changed([{ ...list[0]!, roomId: 6 }, list[1]!])).toBe(true);
    expect(changed([{ ...list[0]!, roomId: null }, list[1]!])).toBe(true);
    expect(changed([list[1]!])).toBe(true);
    // The call ended: nobody is left, which is what "+N Gäste" kept showing.
    expect(changed([])).toBe(true);
    expect(changed([])).toBe(false);
  });

  it('not for a step of a visitor inside its room', () => {
    const watch = new Watch<string, Visitor>(visitorShown);
    const a = visitor('g1', 5);
    const before = watch.version(pairsOf([a]));
    expect(watch.version(pairsOf([{ ...a, x: 3, y: 2 }]))).toBe(before);
  });
});

describe('the availability of the rooms while people walk', () => {
  it('is not worked out again for a walking tick, and is for a new booking', () => {
    const walkers = people();
    const booked = new Watch<number, readonly Booking[]>(list => JSON.stringify(list));
    const hour = 3_600_000, slot = { start: 10 * hour, end: 11 * hour };
    let list = [person('a', 1), person('b', 12)];
    let rooms = new Map<number, readonly Booking[]>([[1, [booking('x', 10 * hour, 12 * hour)]], [2, []]]);
    // The booking form as the page keeps it: the answer is kept as long as the version of the bookings is the same (useMemo in Booking.tsx).
    let worked = 0, kept: { version: number; answers: ReturnType<typeof availability> } | null = null;
    const answers = () => {
      const version = booked.version(rooms);
      if (!kept || kept.version !== version) {
        worked++;
        kept = { version, answers: availability([...rooms.keys()].map(id => ({ id, linked: true })), new Map([...rooms].map(([id, items]) => [id, mergeBookings(items)])), slot) };
      }
      return kept.answers;
    };
    const peopleBefore = walkers.version(pairs(list));
    expect(answers().get(1)!.free).toBe(false);
    expect(answers().get(2)!.free).toBe(true);
    expect(worked).toBe(1);
    const looked = booked.looked;

    // Sixty ticks of someone walking through their room: nothing is drawn again and nothing is worked out.
    for (let step = 0; step < 60; step++) {
      list = [{ ...list[0]!, x: 1 + (step % 8), running: step % 2 === 0 }, list[1]!];
      expect(walkers.version(pairs(list))).toBe(peopleBefore);
      answers();
    }
    expect(worked).toBe(1);
    expect(booked.looked).toBe(looked);

    // A booking that came in is another record of that room: now it is worked out again.
    rooms = new Map([[1, rooms.get(1)!], [2, [booking('y', 10 * hour, 11 * hour)]]]);
    expect(answers().get(2)!.free).toBe(false);
    expect(worked).toBe(2);
  });
});

describe('once per tick', () => {
  it('works once however many views ask, and again after the next tick', () => {
    let tick = 0, worked = 0;
    const read = oncePer(() => tick, () => ++worked);
    expect([read(), read(), read()]).toEqual([1, 1, 1]);
    tick++;
    expect(read()).toBe(2);
    expect(worked).toBe(2);
  });
});

describe('a booking the office said had failed, and takes up after all', () => {
  const hour = 3_600_000, sent = { areaId: 2, start: 10 * hour, end: 11 * hour };
  const mine = (more: Partial<Booking> = {}): Booking => ({ ...booking('adopted', sent.start, sent.end), organiserMemberId: 'me', room: 'pending', ...more });

  it('arrives like every booking: the views are drawn again, the room is taken, and the failure is taken back once', () => {
    const booked = new Watch<number, readonly Booking[]>(list => JSON.stringify(list));
    let rooms = new Map<number, readonly Booking[]>([[1, []], [2, []]]);
    const waiting = new Unconfirmed<typeof sent & { at: number }>();
    waiting.add({ ...sent, at: 0 });
    const before = booked.version(rooms);
    // The office changes for other reasons in the meantime: nothing is found, and it is still waited for.
    expect(waiting.check(id => rooms.get(id) ?? [], 'me', 60_000)).toEqual([]);
    expect(booked.version(rooms)).toBe(before);
    // Minutes later the office found the event at Microsoft: the record of the room carries the booking.
    rooms = new Map([[1, rooms.get(1)!], [2, [mine()]]]);
    expect(booked.version(rooms)).not.toBe(before);
    expect(availability([{ id: 2, linked: true }], rooms, sent).get(2)!.free).toBe(false);
    expect(waiting.check(id => rooms.get(id) ?? [], 'me', 6 * 60_000)).toEqual([{ ...sent, at: 0 }]);
    // Said once: the next change of the office finds nothing to take back.
    expect(waiting.size).toBe(0);
    expect(waiting.check(id => rooms.get(id) ?? [], 'me', 6 * 60_000 + 1)).toEqual([]);
  });

  it('is only the booking that was asked for', () => {
    expect(adoptedOf([mine()], sent, 'me')?.id).toBe('adopted');
    expect(adoptedOf([mine({ organiserMemberId: 'other' })], sent, 'me')).toBeNull();
    expect(adoptedOf([mine({ createdHere: false })], sent, 'me')).toBeNull();
    expect(adoptedOf([mine({ end: sent.end + 60_000 })], sent, 'me')).toBeNull();
    expect(adoptedOf([mine({ room: 'declined' })], sent, 'me')).toBeNull();
    expect(adoptedOf([mine()], sent, 'me')).not.toBeNull();
  });

  it('is not waited for longer than the office looks, and another room does not count', () => {
    const waiting = new Unconfirmed<typeof sent & { at: number }>();
    waiting.add({ ...sent, at: 1000 });
    const elsewhere = (id: number) => (id === 1 ? [mine()] : []);
    expect(waiting.check(elsewhere, 'me', 1000 + ADOPT_WAIT_MS - 1)).toEqual([]);
    expect(waiting.size).toBe(1);
    expect(waiting.check(elsewhere, 'me', 1000 + ADOPT_WAIT_MS)).toEqual([]);
    expect(waiting.size).toBe(0);
  });
});

describe('a booking the office took up, told by its notice', () => {
  const day = 86_400_000, far = { areaId: 2, start: 30 * day, end: 30 * day + 3_600_000 };
  type Entry = typeof far & { at: number };

  it('arrives without the record of the room: a day more than a week ahead is never in it', () => {
    const waiting = new Unconfirmed<Entry>();
    waiting.add({ ...far, at: 0 });
    // The record of the room stays empty, whatever changes in the office.
    expect(waiting.check(() => [], 'me', 60_000)).toEqual([]);
    // The notice of the office is the arrival: the failure is taken back for who waited.
    expect(waiting.arrive(far, 6 * 60_000)).toEqual([{ ...far, at: 0 }]);
    expect(waiting.size).toBe(0);
  });

  it('is said once, whichever of the two tells first', () => {
    const waiting = new Unconfirmed<Entry>(), near = { areaId: 2, start: 10 * 3_600_000, end: 11 * 3_600_000 };
    const mine: Booking = { ...booking('a', near.start, near.end), organiserMemberId: 'me' };
    // The record first, then the notice: nothing more to say.
    waiting.add({ ...near, at: 0 });
    expect(waiting.check(() => [mine], 'me', 1000)).toHaveLength(1);
    expect(waiting.arrive(near, 2000)).toBeNull();
    // The notice first, then the record: nobody waits any more.
    waiting.add({ ...far, at: 0 });
    expect(waiting.arrive(far, 3000)).toHaveLength(1);
    expect(waiting.arrive(far, 4000)).toBeNull();
    expect(waiting.check(() => [{ ...mine, start: far.start, end: far.end }], 'me', 5000)).toEqual([]);
  });

  it('is said on a page that waits for nothing (loaded since), and another time or room is another booking', () => {
    const waiting = new Unconfirmed<Entry>();
    waiting.add({ ...far, at: 0 });
    expect(waiting.arrive({ ...far, areaId: 3 }, 1000)).toEqual([]);
    expect(waiting.arrive({ ...far, end: far.end + 60_000 }, 1000)).toEqual([]);
    expect(waiting.size).toBe(1);
    // The same booking again much later is a new arrival: what was said is not kept for ever.
    expect(waiting.arrive({ ...far, areaId: 3 }, 1000 + ADOPT_WAIT_MS)).toEqual([]);
  });
});

describe('the form opened for a meeting that exists already', () => {
  const now = new Date(2026, 4, 4, 9, 10).getTime(), start = new Date(2026, 4, 5, 14, 0).getTime(), end = start + 90 * 60_000;
  it('carries the time and the subject: another room for a declined booking', () => {
    const form = formFor({ start, end, subject: 'Quarterly review' }, now);
    expect(form.subject).toBe('Quarterly review');
    const slot = slotOf(form)!;
    expect([+slot.start, +slot.end]).toEqual([start, end]);
  });
  it('is the usual one without them, and a subject alone does not move the time', () => {
    expect(formFor({}, now).subject).toBe('');
    expect(formFor({ subject: 'Stand-up' }, now)).toEqual({ ...formFor({}, now), subject: 'Stand-up' });
    expect(formFor({ start, end }, now).subject).toBe('');
  });
});

describe('what the office shows of Teams, as the views follow it', () => {
  const all = Object.fromEntries(Object.keys(switchesOf(undefined)).map(k => [k, true])) as ReturnType<typeof switchesOf>;
  const input: ShownInput = { switches: all, consent: 'personal', teams: { available: true, connected: false, choice: 'unset' }, guest: false, inTeams: true, meetingEvents: false, notifications: true };
  const version = (i: ShownInput) => shownVersion(shownOf(i));

  it('is another one when Teams is connected or disconnected, when the organisation decides, and when the office is told who is in its meetings', () => {
    const before = version(input);
    const connected = version({ ...input, teams: { ...input.teams, connected: true } });
    expect(connected).not.toBe(before);
    expect(version({ ...input, teams: { ...input.teams, connected: false } })).toBe(before);
    // Teams is gone altogether: no bookings, no calendar.
    expect(version({ ...input, teams: { available: false, connected: false, choice: 'off' } })).not.toBe(before);
    expect(version({ ...input, consent: 'organisation' })).not.toBe(before);
    expect(version({ ...input, meetingEvents: true })).not.toBe(before);
  });

  it('is the same after a walking tick: nothing of it is about where anyone stands', () => {
    const walkers = people();
    let list = [person('a', 1), person('b', 12)];
    const peopleBefore = walkers.version(pairs(list)), before = version(input);
    for (let step = 0; step < 60; step++) {
      list = [{ ...list[0]!, x: 1 + (step % 8) }, list[1]!];
      expect(`${walkers.version(pairs(list))}|${version({ ...input })}`).toBe(`${peopleBefore}|${before}`);
    }
  });
});
