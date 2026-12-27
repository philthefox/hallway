import { afterEach, describe, expect, it } from 'vitest';
import {
  AHEAD_DAYS, DAY, LONG_MINUTES, MINUTE, bookingBody, bookingOf, bookingsFromAnswer, bookingsOf, busyOf, conflicts, dateField, dayAnswer, dayEnd, dayStart, defaultForm, endsNextDay, formProblems, inviteMatches, isLong, lastDay, lengthOf,
  namedScheduled, nowAndNext, onDay, otherDay, segment, slotOf, stripHours, timeField, withDate, withEnd, withLength, withOvernight, withStart, type Booking,
} from './bookings.ts';

// Everything is said in the zone the test runs in, as the page says it in the zone of the browser.
const at = (h: number, m = 0, day = 10) => +new Date(2026, 2, day, h, m);
const b = (id: string, start: number, end: number, more: Partial<Booking> = {}): Booking => ({ id, start, end, subject: id, organiserName: '', organiserMemberId: null, online: false, private: false, createdHere: false, room: 'accepted', allDay: false, ...more });

describe('bookings as the office sends them', () => {
  it('reads one with care and drops what is none', () => {
    expect(bookingOf({ id: 'x', start: '2026-03-10T13:00:00.000Z', end: '2026-03-10T14:00:00.000Z', subject: 'Sprint', organiserName: 'Ada', organiserMemberId: 'm1', online: true }))
      .toEqual({ id: 'x', start: Date.parse('2026-03-10T13:00:00.000Z'), end: Date.parse('2026-03-10T14:00:00.000Z'), subject: 'Sprint', organiserName: 'Ada', organiserMemberId: 'm1', online: true, private: false, createdHere: false, room: 'accepted', allDay: false });
    // What the office says since it tags its own bookings and reads the room's answer.
    expect(bookingOf({ id: 'z', start: '2026-03-10T13:00:00Z', end: '2026-03-10T14:00:00Z', private: true, createdHere: true, room: 'pending', allDay: true })).toMatchObject({ private: true, createdHere: true, room: 'pending', allDay: true });
    expect(bookingOf({ id: 'z', start: '2026-03-10T13:00:00Z', end: '2026-03-10T14:00:00Z', room: 'declined' })!.room).toBe('declined');
    expect(bookingOf({ id: 'z', start: '2026-03-10T13:00:00Z', end: '2026-03-10T14:00:00Z', room: 'whatever', createdHere: 'yes' })).toMatchObject({ room: 'accepted', createdHere: false });
    // A private entry has no subject, and the organiser may be nobody of the office.
    expect(bookingOf({ id: 'y', start: '2026-03-10T13:00:00Z', end: '2026-03-10T14:00:00Z', organiserMemberId: null })).toMatchObject({ subject: '', organiserName: '', organiserMemberId: null, online: false });
    for (const bad of [null, 7, 'x', {}, { start: 'soon', end: 'later' }, { start: '2026-03-10T14:00:00Z', end: '2026-03-10T13:00:00Z' }]) expect(bookingOf(bad)).toBeNull();
  });
  it('sorts a list by when things begin, and takes anything else for none', () => {
    const list = bookingsOf([{ id: 'late', start: '2026-03-10T15:00:00Z', end: '2026-03-10T16:00:00Z' }, 'junk', { id: 'early', start: '2026-03-10T09:00:00Z', end: '2026-03-10T10:00:00Z' }]);
    expect(list.map(x => x.id)).toEqual(['early', 'late']);
    expect(bookingsOf(undefined)).toEqual([]);
    expect(bookingsOf({ items: [] })).toEqual([]);
  });
  it('finds the bookings of one room in every shape an answer may have', () => {
    const one = { id: 'a', start: '2026-03-10T09:00:00Z', end: '2026-03-10T10:00:00Z' };
    // As the office answers for a span of time: every room in one list, each entry with its room.
    expect(bookingsFromAnswer({ bookings: [{ ...one, areaId: 4 }, { ...one, id: 'other', areaId: 5 }] }, 4).map(x => x.id)).toEqual(['a']);
    // As it answers for one room, and as the record of a room.
    expect(bookingsFromAnswer({ areaId: 4, linked: true, bookings: [one] }, 4).map(x => x.id)).toEqual(['a']);
    expect(bookingsFromAnswer({ areaId: 4, items: [one] }, 4).map(x => x.id)).toEqual(['a']);
    expect(bookingsFromAnswer([one], 4).map(x => x.id)).toEqual(['a']);
    expect(bookingsFromAnswer({ rooms: [{ areaId: 5, items: [one] }, { areaId: 4, items: [] }] }, 5).map(x => x.id)).toEqual(['a']);
    for (const none of [null, 'x', {}, { bookings: 'no' }]) expect(bookingsFromAnswer(none, 4)).toEqual([]);
  });
  it('reads a day the office asked Microsoft about: when the room is taken, and nothing else', () => {
    const busy = [{ start: '2026-06-10T09:00:00Z', end: '2026-06-10T10:00:00Z', subject: null, busyOnly: true }, { start: 'soon' }];
    expect(busyOf(busy)).toMatchObject([{ start: Date.parse('2026-06-10T09:00:00Z'), end: Date.parse('2026-06-10T10:00:00Z'), subject: '', busyOnly: true, organiserName: '' }]);
    expect(busyOf(undefined)).toEqual([]);
    const far = dayAnswer({ areaId: 4, linked: true, day: '2026-06-10', known: 'microsoft', bookings: [], busy }, 4);
    expect(far.known).toBe('microsoft');
    expect(far.items.map(x => [x.busyOnly, x.start])).toEqual([[true, Date.parse('2026-06-10T09:00:00Z')]]);
    expect(dayAnswer({ known: 'unknown', bookings: [], busy: [] }, 4)).toEqual({ known: 'unknown', items: [] });
    // The days the office has read, and an office a version behind that says no word about it.
    expect(dayAnswer({ known: 'office', bookings: [{ id: 'a', start: '2026-03-10T09:00:00Z', end: '2026-03-10T10:00:00Z' }], busy: [] }, 4)).toMatchObject({ known: 'office', items: [{ id: 'a' }] });
    expect(dayAnswer({ bookings: [] }, 4).known).toBe('office');
  });
});

describe('what runs now and what comes next', () => {
  const items = [b('standup', at(9), at(9, 15)), b('planning', at(14), at(15)), b('tomorrow', at(10, 0, 11), at(11, 0, 11))];
  it('names the one that runs and the first after it', () => {
    expect(nowAndNext(items, at(8))).toMatchObject({ current: null, next: { id: 'standup' } });
    expect(nowAndNext(items, at(9, 5))).toMatchObject({ current: { id: 'standup' }, next: { id: 'planning' } });
    // The end is not part of a meeting: at a quarter past nine the room is free.
    expect(nowAndNext(items, at(9, 15)).current).toBeNull();
    expect(nowAndNext(items, at(14)).current?.id).toBe('planning');
    expect(nowAndNext(items, at(16))).toMatchObject({ current: null, next: { id: 'tomorrow' } });
    expect(nowAndNext([], at(9))).toEqual({ current: null, next: null });
    // One the room declined neither runs nor comes next, and is in nobody's way. One still asked for counts.
    const declined = [b('no', at(9), at(10), { room: 'declined' }), b('asked', at(11), at(12), { room: 'pending' })];
    expect(nowAndNext(declined, at(9, 30))).toMatchObject({ current: null, next: { id: 'asked' } });
    expect(conflicts(declined, at(9), at(12)).map(x => x.id)).toEqual(['asked']);
  });
  it('knows another day from today', () => {
    expect(otherDay(at(23, 59), at(0, 1))).toBe(false);
    expect(otherDay(at(0, 0, 11), at(23, 59))).toBe(true);
  });
});

describe('the day of a room', () => {
  const night = b('night', at(23, 30), at(0, 30, 11));
  const items = [b('a', at(9), at(10)), b('b', at(10), at(11)), night, b('next', at(12, 0, 11), at(13, 0, 11))];
  it('counts a meeting across midnight on both of its days', () => {
    expect(onDay(items, at(12)).map(x => x.id)).toEqual(['a', 'b', 'night']);
    expect(onDay(items, at(12, 0, 11)).map(x => x.id)).toEqual(['night', 'next']);
    expect(+dayEnd(at(12)) - +dayStart(at(12))).toBe(DAY);
  });
  it('finds what is in the way, and not what only touches', () => {
    expect(conflicts(items, at(9, 30), at(10, 30)).map(x => x.id)).toEqual(['a', 'b']);
    // Back to back is no conflict.
    expect(conflicts(items, at(11), at(12))).toEqual([]);
    expect(conflicts(items, at(8), at(9))).toEqual([]);
    expect(conflicts(items, at(0, 0, 11), at(0, 15, 11)).map(x => x.id)).toEqual(['night']);
  });
  it('shows the working day on the strip, wider when something lies outside it', () => {
    expect(stripHours([], at(12))).toEqual({ from: 7, to: 20 });
    expect(stripHours([b('early', at(5, 30), at(6))], at(12))).toEqual({ from: 5, to: 20 });
    expect(stripHours([b('late', at(20, 30), at(21, 15))], at(12))).toEqual({ from: 7, to: 22 });
    expect(stripHours([night], at(12))).toEqual({ from: 7, to: 24 });
    // The rest of that meeting, on the day after.
    expect(stripHours([night], at(12, 0, 11))).toEqual({ from: 0, to: 20 });
    // What lies on another day changes nothing.
    expect(stripHours([b('x', at(3, 0, 12), at(4, 0, 12))], at(12))).toEqual({ from: 7, to: 20 });
  });
  it('places a meeting on the strip in per cent, cut at its edges', () => {
    const hours = { from: 8, to: 18 };
    expect(segment({ start: at(8), end: at(13) }, at(12), hours)).toEqual({ left: 0, width: 50 });
    expect(segment({ start: at(17), end: at(19) }, at(12), hours)).toEqual({ left: 90, width: 10 });
    expect(segment({ start: at(19), end: at(20) }, at(12), hours)).toBeNull();
    // A very short one stays visible.
    expect(segment({ start: at(9), end: at(9, 1) }, at(12), hours)!.width).toBe(0.8);
    expect(segment(night, at(12), { from: 7, to: 24 })!.left + segment(night, at(12), { from: 7, to: 24 })!.width).toBeCloseTo(100, 5);
  });
});

describe('the form to book a room', () => {
  const blank = { date: '2026-03-10', start: '14:00', end: '14:30', subject: 'x', minutes: 30, overnight: false };
  it('starts with the next half hour that has not begun, for half an hour', () => {
    expect(defaultForm(at(9, 10))).toEqual({ date: '2026-03-10', start: '09:30', end: '10:00', subject: '', minutes: 30, overnight: false });
    expect(defaultForm(at(9, 30))).toMatchObject({ date: '2026-03-10', start: '10:00', end: '10:30' });
    expect(defaultForm(at(9, 59))).toMatchObject({ start: '10:00', end: '10:30' });
    // Late in the evening it is the next day. A meeting that ends at midnight sharp ends with its day.
    expect(defaultForm(at(23, 40))).toMatchObject({ date: '2026-03-11', start: '00:00', end: '00:30', overnight: false });
    expect(defaultForm(at(23, 10))).toMatchObject({ date: '2026-03-10', start: '23:30', end: '00:00', overnight: false });
    expect(lengthOf(defaultForm(at(23, 10)))).toBe(30);
  });
  it('reads the fields as two moments, and guesses nothing about an end that lies before the beginning', () => {
    const slot = slotOf({ ...blank, end: '15:30' })!;
    expect([+slot.start, +slot.end]).toEqual([at(14), at(15, 30)]);
    // 23:30 to 00:15 is a meeting only when the form says "until the next day".
    expect(slotOf({ ...blank, start: '23:30', end: '00:15' })).toBeNull();
    const over = slotOf({ ...blank, start: '23:30', end: '00:15', overnight: true })!;
    expect([+over.start, +over.end]).toEqual([at(23, 30), at(0, 15, 11)]);
    // Midnight as an end is the end of the day, ticked or not.
    for (const overnight of [false, true]) expect(+slotOf({ ...blank, start: '23:00', end: '00:00', overnight })!.end).toBe(at(0, 0, 11));
    expect(slotOf({ ...blank, end: '14:00' })).toBeNull();
    expect(slotOf({ ...blank, end: '13:00' })).toBeNull();
    for (const bad of [{ ...blank, date: '' }, { ...blank, start: '' }, { ...blank, start: '25:00' }, { ...blank, date: '2026-02-31' }, { ...blank, date: '10.03.2026' }, { ...blank, end: '14:61' }]) expect(slotOf(bad)).toBeNull();
    expect(dateField(new Date(2026, 0, 5))).toBe('2026-01-05');
    expect(timeField(new Date(2026, 0, 5, 7, 5))).toBe('07:05');
  });
  it('keeps the length: a new beginning moves the end, a new end changes the length', () => {
    expect(withLength(blank, 45)).toMatchObject({ end: '14:45', minutes: 45 });
    expect(lengthOf(withLength(blank, 60))).toBe(60);
    expect(withStart(withLength(blank, 45), '16:10')).toMatchObject({ start: '16:10', end: '16:55', minutes: 45, overnight: false });
    // The end the person typed is the length from then on.
    const longer = withEnd(blank, '16:00');
    expect(longer).toMatchObject({ end: '16:00', minutes: 120 });
    expect(withStart(longer, '09:15')).toMatchObject({ start: '09:15', end: '11:15', minutes: 120 });
    // Another day keeps the beginning and the length.
    expect(withDate(longer, '2026-03-12')).toMatchObject({ date: '2026-03-12', start: '14:00', end: '16:00', minutes: 120 });
    // Moved across midnight by its beginning, the meeting says that it ends on the next day, and back again.
    const late = withStart(withLength(blank, 60), '23:30');
    expect(late).toMatchObject({ end: '00:30', overnight: true, minutes: 60 });
    expect(+slotOf(late)!.end).toBe(at(0, 30, 11));
    expect(withStart(late, '10:00')).toMatchObject({ end: '11:00', overnight: false });
    expect(withStart(withLength(blank, 30), '23:30')).toMatchObject({ end: '00:00', overnight: false });
    // A field that holds no time is left alone.
    expect(withLength({ ...blank, start: '' }, 30).end).toBe('14:30');
    expect(lengthOf({ ...blank, start: '' })).toBe(0);
  });
  it('takes an end at or before the beginning for a mistake, not for the next day, unless that is said', () => {
    const wrong = withEnd(blank, '13:00');
    // The fields stay as typed and the length as it was: nothing is turned into 23 hours behind the person's back.
    expect(wrong).toMatchObject({ start: '14:00', end: '13:00', minutes: 30, overnight: false });
    expect(lengthOf(wrong)).toBe(0);
    expect(formProblems(wrong, at(9))).toEqual(['end']);
    expect(formProblems(withEnd(blank, '14:00'), at(9))).toEqual(['end']);
    expect(bookingBody(wrong, [])).toBeNull();
    // Said to be until the next day, it is a meeting of 23 hours: long, and asked about.
    const night = withOvernight(wrong, true);
    expect(night).toMatchObject({ overnight: true, minutes: 23 * 60 });
    expect(formProblems(night, at(9))).toEqual([]);
    expect(isLong(night)).toBe(true);
    // And unticked again it is the mistake it was.
    expect(formProblems(withOvernight(night, false), at(9))).toEqual(['end']);
    // A real night shift.
    const shift = withOvernight({ ...blank, start: '22:00', end: '02:00' }, true);
    expect(shift.minutes).toBe(240);
    expect(isLong(shift)).toBe(false);
  });
  it('asks about anything longer than eight hours, and says which meeting ends on the next day', () => {
    expect(LONG_MINUTES).toBe(480);
    expect(isLong(withEnd({ ...blank, start: '09:00' }, '17:00'))).toBe(false);
    expect(isLong(withEnd({ ...blank, start: '09:00' }, '17:05'))).toBe(true);
    expect(isLong({ ...blank, start: '' })).toBe(false);
    expect(endsNextDay({ start: at(23), end: at(0, 0, 11) })).toBe(false);
    expect(endsNextDay({ start: at(23), end: at(0, 1, 11) })).toBe(true);
    expect(endsNextDay({ start: at(9), end: at(10) })).toBe(false);
    expect(endsNextDay({ start: at(0), end: at(0, 0, 11) })).toBe(false);
  });
  it('says what keeps it from being sent, in the order of the fields', () => {
    const form = { ...blank, subject: 'Planning' };
    expect(formProblems(form, at(9))).toEqual([]);
    expect(formProblems({ ...form, subject: '  ' }, at(9))).toEqual(['subject']);
    expect(formProblems(form, at(15))).toEqual(['past']);
    // A minute of grace: the clock moves on while the form is filled in.
    expect(formProblems(form, at(14) + 30_000)).toEqual([]);
    expect(formProblems({ ...form, end: '', subject: '' }, at(9))).toEqual(['time', 'subject']);
    // A whole day is as long as a meeting may be.
    expect(formProblems({ ...form, start: '00:00', end: '00:00' }, at(9, 0, 9))).toEqual([]);
    // Further ahead than a room is booked.
    expect(AHEAD_DAYS).toBe(180);
    expect(formProblems({ ...form, date: '2026-09-05' }, at(9))).toEqual([]);
    expect(formProblems({ ...form, date: '2026-09-07' }, at(9))).toEqual(['far']);
    expect(lastDay(at(9))).toBe('2026-09-06');
  });
  it('sends ISO times, the subject without air around it, and everyone once', () => {
    const body = bookingBody({ ...blank, start: '23:30', end: '00:15', overnight: true, subject: '  Night shift  ' }, ['a', 'b', 'a'])!;
    expect(body).toEqual({ start: new Date(at(23, 30)).toISOString(), end: new Date(at(0, 15, 11)).toISOString(), subject: 'Night shift', attendees: ['a', 'b'] });
    expect(Date.parse(body.end) - Date.parse(body.start)).toBe(45 * MINUTE);
    expect(bookingBody({ ...blank, date: '', start: '', end: '' }, [])).toBeNull();
    expect(bookingBody({ ...blank, start: '10:00', end: '11:00', subject: 'x'.repeat(300) }, [])!.subject).toHaveLength(120);
  });
});

describe('the form on the days the clocks change', () => {
  // The zone is the one of the machine the page runs on. Node reads TZ anew when it is set.
  const zone = process.env.TZ;
  afterEach(() => { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; });
  const form = (date: string, start: string, end: string, more: object = {}) => ({ date, start, end, subject: 'x', minutes: 60, overnight: false, ...more });
  const sent = (f: ReturnType<typeof form>) => { const body = bookingBody(f, [])!; return [body.start, body.end]; };

  it('counts real time in Berlin: the night in March has an hour less, the one in October an hour more', () => {
    process.env.TZ = 'Europe/Berlin';
    // 29 March 2026: 02:00 becomes 03:00. "01:30 to 03:30" is one hour.
    const spring = withEnd(form('2026-03-29', '01:30', '02:30'), '03:30');
    expect(spring.minutes).toBe(60);
    expect(sent(spring)).toEqual(['2026-03-29T00:30:00.000Z', '2026-03-29T01:30:00.000Z']);
    // An hour from 01:30 ends at 03:30 on the clock, and a meeting of two hours moved to that night keeps its two hours.
    expect(withLength(form('2026-03-29', '01:30', ''), 60)).toMatchObject({ end: '03:30', minutes: 60 });
    const moved = withDate(withEnd(form('2026-03-27', '01:30', '02:30'), '03:30'), '2026-03-29');
    expect(moved).toMatchObject({ start: '01:30', end: '04:30', minutes: 120 });
    expect(Date.parse(sent(moved)[1]) - Date.parse(sent(moved)[0])).toBe(120 * MINUTE);
    // The day itself is 23 hours long: from midnight to midnight is no more than that.
    expect(lengthOf(form('2026-03-29', '00:00', '00:00'))).toBe(23 * 60);
    // An ordinary afternoon on that day is what it says.
    expect(sent(form('2026-03-29', '14:00', '15:00'))).toEqual(['2026-03-29T12:00:00.000Z', '2026-03-29T13:00:00.000Z']);
    // 25 October 2026: 03:00 becomes 02:00. "01:30 to 03:30" is three hours.
    const autumn = withEnd(form('2026-10-25', '01:30', '02:00'), '03:30');
    expect(autumn.minutes).toBe(180);
    expect(sent(autumn)).toEqual(['2026-10-24T23:30:00.000Z', '2026-10-25T02:30:00.000Z']);
    expect(withStart(withLength(form('2026-10-25', '00:30', ''), 180), '01:30')).toMatchObject({ end: '03:30', minutes: 180 });
    expect(lengthOf(form('2026-10-25', '00:00', '00:00'))).toBe(25 * 60);
    // Across midnight into the short day, said to be until the next day.
    const night = withOvernight(form('2026-03-28', '23:00', '04:00'), true);
    expect(night.minutes).toBe(240);
    expect(endsNextDay(slotOf(night)!)).toBe(true);
    expect(formProblems(form('2026-03-29', '03:30', '01:30'), Date.parse('2026-03-01T00:00:00Z'))).toEqual(['end']);
  });
  it('does the same where the clocks change on other days, and where they never do', () => {
    process.env.TZ = 'America/New_York';
    // 8 March 2026: 02:00 becomes 03:00 there. Berlin's day is an ordinary one here.
    expect(withEnd(form('2026-03-08', '01:30', '02:00'), '03:30').minutes).toBe(60);
    expect(withEnd(form('2026-03-29', '01:30', '02:00'), '03:30').minutes).toBe(120);
    expect(sent(form('2026-03-08', '14:00', '15:00'))).toEqual(['2026-03-08T18:00:00.000Z', '2026-03-08T19:00:00.000Z']);
    expect(withEnd(form('2026-11-01', '01:30', '02:00'), '03:30').minutes).toBe(180);
    process.env.TZ = 'Asia/Kolkata';
    for (const day of ['2026-03-08', '2026-03-29', '2026-10-25']) expect(withEnd(form(day, '01:30', '02:00'), '03:30').minutes).toBe(120);
    expect(sent(form('2026-03-29', '14:00', '15:00'))).toEqual(['2026-03-29T08:30:00.000Z', '2026-03-29T09:30:00.000Z']);
    expect(withStart(withLength(form('2026-03-29', '10:00', ''), 45), '23:30')).toMatchObject({ end: '00:15', overnight: true });
  });
});

describe('whom to invite', () => {
  const members = [{ id: 'me', name: 'Ada Lovelace', role: 'owner' }, { id: 'a', name: 'Anna Ahrens', role: 'member' }, { id: 'b', name: 'Hanna Berg', role: 'member' }, { id: 'g', name: 'Anna Gast', role: 'guest' }];
  const compare = (x: string, y: string) => x.localeCompare(y, 'de');
  it('finds members by a part of their name: not oneself, no guests, nobody twice', () => {
    expect(inviteMatches(members, 'ann', [], 'me', compare).map(m => m.id)).toEqual(['a', 'b']);
    expect(inviteMatches(members, 'ANN', ['a'], 'me', compare).map(m => m.id)).toEqual(['b']);
    expect(inviteMatches(members, 'ada', [], 'me', compare)).toEqual([]);
    expect(inviteMatches(members, '  ', [], 'me', compare)).toEqual([]);
    expect(inviteMatches(members, 'a', [], 'me', compare, 1)).toHaveLength(1);
  });
});

describe('a room held by a Teams meeting of someone\'s calendar', () => {
  it('is named with its subject for who may know it, else plainly as a meeting, and never as private', () => {
    const list = bookingsOf([
      { id: 'cal:1', start: '2026-03-10T09:00:00Z', end: '2026-03-10T10:00:00Z', subject: '', private: true },
      { id: 'b2', start: '2026-03-10T11:00:00Z', end: '2026-03-10T12:00:00Z', subject: 'Weekly', private: false },
    ]);
    const quoted = (s: string) => `„${s}“`;
    expect(namedScheduled(list, ['Review', null], quoted, 'Besprechung').map(b => [b.subject, b.private])).toEqual([['„Review“', false], ['Weekly', false]]);
    // Not invited, or private: no subject.
    expect(namedScheduled(list, ['', null], quoted, 'Besprechung')[0]).toMatchObject({ subject: 'Besprechung', private: false });
  });
});
