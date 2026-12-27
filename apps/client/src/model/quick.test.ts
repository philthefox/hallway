import { describe, expect, it } from 'vitest';
import { MINUTE, MIN_MINUTES, availability, defaultForm, formProblems, oneAtATime, withEnd, withStart, bookingsByRoom, mergeBookings, nextFree, quickSlot, roomOrder, takenUntil, type Booking } from './bookings.ts';
import { sections } from './people.ts';
import { roomStateOf } from './places.ts';

// Everything is said in the zone the test runs in, as the page says it in the zone of the browser.
const at = (h: number, m = 0, s = 0, day = 10) => +new Date(2026, 2, day, h, m, s);
const b = (id: string, start: number, end: number, more: Partial<Booking> = {}): Booking => ({ id, start, end, subject: id, organiserName: '', organiserMemberId: null, online: false, private: false, createdHere: false, room: 'accepted', allDay: false, ...more });

describe('"Jetzt buchen": the slot', () => {
  const cases: [string, number, number, number][] = [
    ['on the hour', at(14, 0), at(14, 0), at(14, 30)],
    [':14 leaves 16 minutes', at(14, 14), at(14, 14), at(14, 30)],
    [':15 leaves exactly 15', at(14, 15), at(14, 15), at(14, 30)],
    [':16 leaves 14: the next boundary', at(14, 16), at(14, 16), at(15, 0)],
    [':29', at(14, 29), at(14, 29), at(15, 0)],
    [':44', at(14, 44), at(14, 44), at(15, 0)],
    [':45 leaves exactly 15', at(14, 45), at(14, 45), at(15, 0)],
    [':59', at(14, 59), at(14, 59), at(15, 30)],
    ['across midnight', at(23, 50), at(23, 50), at(0, 30, 0, 11)],
  ];
  for (const [name, now, start, end] of cases) it(name, () => { expect(quickSlot(now)).toEqual({ start, end }); });

  it('lasts 15 to 44 minutes, whatever the minute', () => {
    for (let m = 0; m < 120; m++) {
      const s = quickSlot(at(9, 0) + m * MINUTE), length = (s.end - s.start) / MINUTE;
      expect(length).toBeGreaterThanOrEqual(15);
      expect(length).toBeLessThanOrEqual(44);
      expect(new Date(s.end).getMinutes() % 30).toBe(0);
    }
  });
  it('sends the running minute only in its first half, so the office never sees a start more than a minute old', () => {
    expect(quickSlot(at(14, 14, 30)).start).toBe(at(14, 14));
    expect(quickSlot(at(14, 14, 31)).start).toBe(at(14, 15));
    // The step to the next minute can move the end as well: 14:15:40 starts at 14:16, which is 14 minutes before the half hour.
    expect(quickSlot(at(14, 15, 40))).toEqual({ start: at(14, 16), end: at(15, 0) });
    for (let s = 0; s < 60; s++) { const now = at(14, 3, s); expect(Math.abs(quickSlot(now).start - now)).toBeLessThanOrEqual(30_000); }
  });
});

describe('time first: what the rooms answer', () => {
  it('reads the answer of the office for all rooms, and nothing from anything else', () => {
    const json = { bookings: [{ areaId: 2, id: 'x', start: new Date(at(10)).toISOString(), end: new Date(at(11)).toISOString() }, { areaId: 2, id: 'w', start: new Date(at(9)).toISOString(), end: new Date(at(9, 30)).toISOString() }, { areaId: 'no', id: 'y' }, { areaId: 3, id: 'z', start: 'never', end: 'never' }] };
    const by = bookingsByRoom(json);
    expect([...by.keys()]).toEqual([2]);
    expect(by.get(2)!.map(x => x.id)).toEqual(['w', 'x']);
    expect(bookingsByRoom(null).size).toBe(0);
    expect(bookingsByRoom({ bookings: 'none' }).size).toBe(0);
  });
  it('merges lists, each booking once, without what the room declined', () => {
    const merged = mergeBookings([b('a', at(10), at(11)), b('d', at(12), at(13))], [b('a', at(10), at(11, 30)), b('c', at(9), at(9, 30))], [b('d', at(12), at(13), { room: 'declined' })]);
    expect(merged.map(x => [x.id, x.end])).toEqual([['c', at(9, 30)], ['a', at(11, 30)]]);
  });
  it('says until when a chain of bookings lasts', () => {
    const items = [b('a', at(10), at(11)), b('b', at(11), at(12)), b('c', at(12, 30), at(13))];
    expect(takenUntil(items, at(10, 15))).toBe(at(12));
    expect(takenUntil(items, at(9))).toBe(at(9));
  });
  it('finds the next free start for a length, on a five-minute step', () => {
    const items = [b('a', at(10), at(11)), b('b', at(11, 10), at(12, 2))];
    expect(nextFree(items, at(10, 30), 30)).toBe(at(12, 5));
    expect(nextFree(items, at(10, 30), 10)).toBe(at(11));
    expect(nextFree([], at(10, 30), 30)).toBe(at(10, 30));
    expect(nextFree([b('long', at(0), at(23, 0, 0, 12))], at(10), 30)).toBeNull();
  });
  it('answers per room: free, taken until and free from, not bookable; and nothing is free without a time', () => {
    const rooms = [{ id: 1, linked: true }, { id: 2, linked: null }, { id: 3, linked: false }];
    const by = new Map([[1, [b('a', at(10), at(11))]]]);
    const a = availability(rooms, by, { start: at(10, 30), end: at(11, 30) });
    expect(a.get(1)).toEqual({ bookable: true, free: false, until: at(11), next: at(11) });
    expect(a.get(2)).toEqual({ bookable: true, free: true });
    expect(a.get(3)).toEqual({ bookable: false, free: false });
    expect([...availability(rooms, by, null).values()].some(x => x.free)).toBe(false);
  });
  it('lists the room asked for first, then free, taken and unbookable ones, by name', () => {
    const rooms = [{ id: 1, name: 'Zeta' }, { id: 2, name: 'Alpha' }, { id: 3, name: 'Beta' }, { id: 4, name: 'Gamma' }, { id: 5, name: 'Delta' }];
    const answers = new Map([[1, { bookable: true, free: true }], [2, { bookable: true, free: false }], [3, { bookable: false, free: false }], [4, { bookable: true, free: true }], [5, { bookable: true, free: false }]]);
    const cmp = (x: string, y: string) => x.localeCompare(y);
    expect(roomOrder(rooms, answers, null, cmp).map(r => r.name)).toEqual(['Gamma', 'Zeta', 'Alpha', 'Delta', 'Beta']);
    expect(roomOrder(rooms, answers, 5, cmp).map(r => r.name)).toEqual(['Delta', 'Gamma', 'Zeta', 'Alpha', 'Beta']);
  });
});

describe('the state of a room', () => {
  const now = at(10);
  const state = (i: Partial<Parameters<typeof roomStateOf>[0]>) => roomStateOf({ locked: false, meeting: false, bookings: [], now, ...i });
  it('is free with nothing booked, and with a booking further away than a quarter of an hour', () => {
    expect(state({})).toEqual({ state: 'free' });
    expect(state({ bookings: [b('a', at(10, 16), at(11))] })).toEqual({ state: 'free' });
  });
  it('says "soon" from 15 minutes before, with the start', () => { expect(state({ bookings: [b('a', at(10, 15), at(11))] })).toEqual({ state: 'soon', time: at(10, 15) }); });
  it('says "booked" while a booking runs, with its end', () => { expect(state({ bookings: [b('a', at(9, 30), at(10, 30)), b('n', at(10, 40), at(11))] })).toEqual({ state: 'booked', time: at(10, 30) }); });
  it('puts a running meeting over the booking, and a lock over everything', () => {
    const bookings = [b('a', at(9, 30), at(10, 30))];
    expect(state({ bookings, meeting: true })).toEqual({ state: 'live' });
    expect(state({ bookings, meeting: true, locked: true })).toEqual({ state: 'locked' });
  });
  it('does not count what the room declined', () => { expect(state({ bookings: [b('a', at(9, 30), at(10, 30), { room: 'declined' })] })).toEqual({ state: 'free' }); });
});

describe('the people list: who stands with you', () => {
  const p = (id: string, online = true) => ({ id, name: id, online, status: 'available', statusText: '', waiting: false, role: 'member', x: 0, y: 0, deskId: null }) as unknown as import('@vo/shared').MemberRecord;
  const opts = { query: '', areas: [], selfId: 'me', byTeam: false, label: () => '', presence: { present: 'In', absent: 'Out', near: 'With you' }, compare: (x: string, y: string) => x.localeCompare(y) } as never as Parameters<typeof sections>[1];
  it('get a section of their own, first; the person themselves stays with "in the office"', () => {
    const out = sections([p('me'), p('ann'), p('bob'), p('cy', false)], { ...opts, near: new Set(['bob', 'me']) });
    expect(out.map(s => [s.kind, s.people.map(x => x.id)])).toEqual([['near', ['bob']], ['present', ['me', 'ann']], ['absent', ['cy']]]);
    expect(out[0].label).toBe('With you');
  });
  it('have no section when nobody is near', () => {
    expect(sections([p('me'), p('ann')], { ...opts, near: new Set<string>() }).map(s => s.kind)).toEqual(['present']);
    expect(sections([p('me'), p('ann')], opts).map(s => s.kind)).toEqual(['present']);
  });
});

describe('the shortest meeting', () => {
  it('is five minutes: a shorter one is said at the end field, before anything is sent', () => {
    const form = { ...withStart(defaultForm(at(9)), '14:00'), subject: 'x' };
    expect(MIN_MINUTES).toBe(5);
    expect(formProblems(withEnd(form, '14:04'), at(9))).toEqual(['short']);
    expect(formProblems(withEnd(form, '14:05'), at(9))).toEqual([]);
    // An end at the start is the older mistake, and keeps its own sentence.
    expect(formProblems(withEnd(form, '14:00'), at(9))).toEqual(['end']);
  });
});

describe('a booking that takes long', () => {
  const clock = () => { const due: { fn: () => void; ms: number; id: number }[] = []; let n = 0; return { due, timers: { set: (fn: () => void, ms: number) => { due.push({ fn, ms, id: ++n }); return n; }, clear: (id: unknown) => { const i = due.findIndex(d => d.id === id); if (i >= 0) due.splice(i, 1); } } }; };
  it('is sent once: a second press while it is on its way does nothing', async () => {
    const c = clock(), said: boolean[] = [];
    const one = oneAtATime(5000, on => said.push(on), c.timers);
    let answer!: (v: string) => void, sent = 0;
    const first = one.run(() => { sent++; return new Promise<string>(r => { answer = r; }); });
    expect(one.busy()).toBe(true);
    expect(await one.run(async () => { sent++; return 'second'; })).toBeNull();
    expect(sent).toBe(1);
    answer('booked');
    expect(await first).toBe('booked');
    expect(one.busy()).toBe(false);
    // Afterwards the next one goes out again.
    expect(await one.run(async () => 'again')).toBe('again');
  });
  it('says after five seconds that it takes long, never gives up, and takes the word back with the answer', async () => {
    const c = clock(), said: boolean[] = [];
    const one = oneAtATime(5000, on => said.push(on), c.timers);
    let answer!: (v: string) => void;
    const going = one.run(() => new Promise<string>(r => { answer = r; }));
    // One timer, for the word. Nothing that would end the request.
    expect(c.due.map(d => d.ms)).toEqual([5000]);
    expect(said).toEqual([]);
    c.due[0].fn();
    expect(said).toEqual([true]);
    answer('after two minutes');
    expect(await going).toBe('after two minutes');
    expect(said).toEqual([true, false]);
    expect(c.due).toEqual([]);
  });
  it('is free again after a request that broke', async () => {
    const one = oneAtATime(5000, () => {}, clock().timers);
    await expect(one.run(async () => { throw new Error('no answer'); })).rejects.toThrow('no answer');
    expect(one.busy()).toBe(false);
  });
});
