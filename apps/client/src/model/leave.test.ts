import { describe, expect, it } from 'vitest';
import { EXIT_MS, JOIN_WINDOW_MS, JOINED_MAX_MS, LeaveWatch, PRESENCE_GRACE_MS, type LeaveSeen } from './leave.ts';

const CALL = 'InAConferenceCall';
const ROOM = 3, OTHER = 40, CAL = 'cal:0123456789abcdef', URL_ROOM = 'https://teams.example.test/l/room', URL_CAL = 'https://teams.example.test/l/cal';
const NAMES: Record<number, string> = { [ROOM]: 'Cedar', [OTHER]: 'Willow' };

/** What the page sees, step by step: a clock, where the person stands, what the office says. */
function page(start: Partial<LeaveSeen> = {}) {
  const meetings = new Map<string, { subject: string; roomId: number | null }>();
  let s: LeaveSeen = { now: 1_000_000, roomId: null, inMeeting: null, events: true, calendarEvents: true, activity: 'Available', callMark: false, meeting: ref => meetings.get(ref) ?? null, roomName: id => NAMES[id] ?? null, ...start };
  const watch = new LeaveWatch();
  const step = (change: Partial<LeaveSeen> = {}, ms = 1000) => { s = { ...s, ...change, now: s.now + ms }; return watch.update(s); };
  /** Walks out, and stays out long enough for it to count. */
  const out = (change: Partial<LeaveSeen> = {}) => { step({ roomId: null, ...change }); return step({}, EXIT_MS); };
  const joined = (j: { roomId?: number; url?: string; booking?: { subject: string; ref: string | null } | null } = {}) => watch.joined({ roomId: ROOM, url: URL_ROOM, booking: null, at: s.now, ...j });
  return { watch, meetings, step, out, joined, now: () => s.now };
}

describe('walking out of a room while still in its meeting', () => {
  it('says so once, for the room\'s own meeting Microsoft reports the person inside, and goes when they hang up', () => {
    const { step, out } = page();
    expect(step({ roomId: ROOM, inMeeting: `room:${ROOM}` })).toBeNull();
    const notice = out();
    expect(notice).toMatchObject({ meeting: `room:${ROOM}`, roomId: ROOM, subject: 'Cedar', ofRoom: true, back: { ask: `room:${ROOM}` } });
    // Not again with every poll: the same notice, while it is the case.
    expect(step()).toBe(notice);
    expect(step({ roomId: OTHER })).toBe(notice);
    // Microsoft reports them out of it: gone by itself.
    expect(step({ inMeeting: null })).toBeNull();
    expect(step()).toBeNull();
  });

  it('takes a step out of the door and back for no leaving, and says when to look again meanwhile', () => {
    const { watch, step, now } = page();
    step({ roomId: ROOM, inMeeting: `room:${ROOM}` });
    expect(step({ roomId: null })).toBeNull();
    expect(watch.nextLook(now())).toBe(EXIT_MS);
    expect(step({}, 2000)).toBeNull();
    expect(watch.nextLook(now())).toBe(EXIT_MS - 2000);
    expect(step({ roomId: ROOM }, 1000)).toBeNull();
    expect(watch.nextLook(now())).toBeNull();
    for (let i = 0; i < 5; i++) expect(step({}, EXIT_MS)).toBeNull();
  });

  it('goes when they walk back in, and comes again, new, at the next leaving', () => {
    const { step, out } = page();
    step({ roomId: ROOM, inMeeting: `room:${ROOM}` });
    const first = out()!;
    expect(step({ roomId: ROOM })).toBeNull();
    const second = out()!;
    expect(second).not.toBeNull();
    expect(second.id).not.toBe(first.id);
  });

  it('stays closed once closed, until the next time they walk in and out', () => {
    const { watch, step, out } = page();
    step({ roomId: ROOM, inMeeting: `room:${ROOM}` });
    expect(out()).not.toBeNull();
    watch.dismiss();
    for (let i = 0; i < 5; i++) expect(step({}, EXIT_MS)).toBeNull();
    step({ roomId: ROOM });
    expect(out()).not.toBeNull();
  });

  it('says nothing to who walks out after leaving the meeting, nor about a meeting they never stood in the room of', () => {
    const { step, out } = page();
    step({ roomId: ROOM, inMeeting: `room:${ROOM}` });
    step({ inMeeting: null });
    expect(out()).toBeNull();
    // Reported in a room's meeting while standing elsewhere (after a reload, say): no leaving was seen.
    expect(step({ inMeeting: `room:${OTHER}` }, EXIT_MS)).toBeNull();
    expect(step({ roomId: ROOM }, EXIT_MS)).toBeNull();
  });

  it('names a meeting of a calendar that holds the room by its subject, where the person may know it, and asks the office for its link', () => {
    const { step, out, meetings } = page();
    meetings.set(CAL, { subject: 'Sprint review', roomId: OTHER });
    step({ roomId: OTHER, inMeeting: CAL });
    expect(out()).toMatchObject({ meeting: CAL, roomId: OTHER, subject: 'Sprint review', ofRoom: false, back: { ask: CAL } });
  });

  it('does not flash when the figure is walked to the room the meeting moved to', () => {
    const { step, meetings } = page();
    meetings.set(CAL, { subject: 'Sprint review', roomId: ROOM });
    step({ roomId: ROOM, inMeeting: CAL });
    // Walked over to another room, which the meeting holds now: some seconds on the way, then there.
    meetings.set(CAL, { subject: 'Sprint review', roomId: OTHER });
    expect(step({ roomId: null }, 1000)).toBeNull();
    expect(step({}, 3000)).toBeNull();
    expect(step({ roomId: OTHER }, 1000)).toBeNull();
    expect(step({}, EXIT_MS)).toBeNull();
  });

  it('never names a private meeting, nor one the person is not told the subject of', () => {
    const { step, out, meetings } = page();
    // The office sends a private meeting's record with no subject, also to the invited.
    meetings.set(CAL, { subject: '', roomId: OTHER });
    step({ roomId: OTHER, inMeeting: CAL });
    expect(out()).toMatchObject({ subject: null });
    // A name made for someone else's private meeting is never the person's own.
    const other = page();
    other.step({ roomId: ROOM, inMeeting: 'cal:p0123456789abcd' });
    expect(other.out()).toBeNull();
  });

  it('knows a booked meeting this page joined in a room again by the name the office gave it, also when it holds no room', () => {
    const { joined, step, out } = page();
    joined({ url: URL_CAL, booking: { subject: 'Weekly', ref: CAL } });
    step({ roomId: ROOM, inMeeting: CAL });
    expect(out()).toMatchObject({ meeting: CAL, roomId: ROOM, subject: 'Weekly', back: { url: URL_CAL } });
    // Private booking: nothing of it is named.
    const priv = page();
    priv.joined({ url: URL_CAL, booking: { subject: '', ref: CAL } });
    priv.step({ roomId: ROOM, inMeeting: CAL });
    expect(priv.out()).toMatchObject({ subject: null });
  });

  it('keeps the link this page opened for the room\'s own meeting as the way back', () => {
    const { joined, step, out } = page();
    joined();
    step({ roomId: ROOM, inMeeting: `room:${ROOM}` });
    expect(out()).toMatchObject({ back: { url: URL_ROOM } });
  });
});

describe('Teams presence and the meeting this page opened', () => {
  it('without word from Microsoft: takes a call that began after opening the room\'s meeting as being in it, and its end as having hung up', () => {
    const { joined, step, out } = page({ events: false, calendarEvents: false });
    step({ roomId: ROOM });
    joined();
    step();
    step({ activity: CALL });
    const notice = out();
    expect(notice).toMatchObject({ meeting: `room:${ROOM}`, subject: 'Cedar', back: { url: URL_ROOM } });
    expect(step({ activity: 'Available' })).toBeNull();
    // Hung up: a call later on is not that meeting.
    step({ roomId: ROOM });
    expect(out({ activity: CALL })).toBeNull();
  });

  it('never takes presence for a room\'s own meeting where Microsoft tells the office who is inside', () => {
    const { joined, step, out } = page();
    step({ roomId: ROOM });
    joined();
    step();
    step({ activity: CALL });
    expect(out()).toBeNull();
  });

  it('takes no "in a meeting" from the calendar for the booking: invited, pressed Talk, did not join, walked out, and again', () => {
    // Presence says "in a meeting" all through the booking, from the calendar alone.
    for (const calendarEvents of [true, false]) {
      const { joined, step, out } = page({ events: true, calendarEvents, activity: CALL });
      step({ roomId: ROOM });
      joined({ url: URL_CAL, booking: { subject: 'Weekly', ref: CAL } });
      step();
      for (let i = 0; i < 3; i++) {
        expect(out(), `calendarEvents ${calendarEvents}, leaving ${i}`).toBeNull();
        step({ roomId: ROOM });
      }
    }
  });

  it('takes presence for a booking only where Microsoft does not tell about it: switched off, or the office did not name it', () => {
    const { joined, step, out } = page({ events: true, calendarEvents: true });
    step({ roomId: ROOM });
    joined({ url: URL_CAL, booking: { subject: 'Weekly', ref: null } });
    step();
    step({ activity: CALL });
    expect(out()).toMatchObject({ meeting: `room:${ROOM}`, subject: 'Weekly', ofRoom: false, back: { url: URL_CAL } });
    // Reported inside something else since: not that meeting.
    expect(step({ inMeeting: 'room:99' })).toBeNull();
    const off = page({ events: true, calendarEvents: false });
    off.step({ roomId: ROOM });
    off.joined({ url: URL_CAL, booking: { subject: 'Weekly', ref: CAL } });
    off.step();
    off.step({ activity: CALL });
    expect(off.out()).toMatchObject({ meeting: CAL, subject: 'Weekly' });
  });

  it('waits a little for presence after walking out, which is polled, and no longer than that', () => {
    const { joined, step } = page({ events: false });
    step({ roomId: ROOM });
    joined();
    step();
    expect(step({ roomId: null })).toBeNull();
    expect(step({ activity: CALL }, PRESENCE_GRACE_MS - 10_000)).not.toBeNull();
    const late = page({ events: false });
    late.step({ roomId: ROOM });
    late.joined();
    late.step();
    late.step({ roomId: null });
    expect(late.step({ activity: CALL }, PRESENCE_GRACE_MS + EXIT_MS + 10_000)).toBeNull();
  });

  it('says nothing on presence alone, without a meeting this page opened in that room', () => {
    const { step, out } = page({ events: false });
    step({ roomId: ROOM });
    step({ activity: CALL });
    expect(out()).toBeNull();
  });

  it('takes presence that turns busy only well after opening the meeting for something else: a meeting of the calendar beginning, another call', () => {
    const { joined, step, out } = page({ events: false });
    step({ roomId: ROOM });
    joined();
    step();
    step({ activity: CALL }, JOIN_WINDOW_MS + 1);
    expect(out()).toBeNull();
    step({ roomId: ROOM, activity: 'Available' });
    expect(out({ activity: CALL })).toBeNull();
  });

  it('forgets a meeting this page opened long ago', () => {
    const { joined, step, out } = page({ events: false });
    step({ roomId: ROOM });
    joined();
    step();
    step({ activity: CALL });
    step({}, JOINED_MAX_MS + 1);
    expect(out()).toBeNull();
  });

  it('takes do not disturb, away and be right back set by hand during the call for nothing: the call still holds', () => {
    const { joined, step, out } = page({ events: false, calendarEvents: false });
    step({ roomId: ROOM });
    joined();
    step();
    step({ activity: CALL });
    step({ activity: 'DoNotDisturb' });
    const notice = out({ activity: 'DoNotDisturb' });
    expect(notice).toMatchObject({ meeting: `room:${ROOM}` });
    expect(step({ activity: 'DoNotDisturb' }, 60_000)).toBe(notice);
    expect(step({ activity: 'Available' })).toBeNull();
  });

  it('reads presence as the server does: a "Busy" set by hand during the call says nothing, nor does "in a meeting" after a call in a room\'s own meeting', () => {
    const { joined, step, out } = page({ events: false, calendarEvents: false });
    step({ roomId: ROOM });
    joined();
    step();
    step({ activity: CALL });
    const notice = out({ activity: 'Busy' });
    expect(notice).toMatchObject({ meeting: `room:${ROOM}` });
    expect(step({ activity: 'InAMeeting' }, 60_000)).toBe(notice);
    expect(step({ activity: 'Available' })).toBeNull();
  });

  it('takes "in a meeting" for a booking as the calendar\'s, no call, and the office\'s guess of a call as a call', () => {
    const { joined, step, out } = page({ events: false, calendarEvents: false });
    step({ roomId: ROOM });
    joined({ booking: { subject: 'Weekly', ref: null } });
    step();
    step({ activity: 'Available', callMark: true });
    expect(out({ activity: 'Available', callMark: true })).toMatchObject({ subject: 'Weekly' });
    expect(step({ activity: 'InAMeeting', callMark: false })).toBeNull();
  });
});
