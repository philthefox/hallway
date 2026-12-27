import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AHEAD_MS, BEHIND_MS, CalendarMeetings, FAILED_READS, LEAD_MS, OVERRUN_MS, PAGES, refOf } from './calendar-meetings.ts';
import { Bookings, type Booking } from './bookings.ts';
import { Db } from './db.ts';
import { Teams } from './teams.ts';
import { TestClient, startServer, until } from './testkit.ts';

const MIN = 60000;
const at = (ms: number) => ({ dateTime: new Date(ms).toISOString().slice(0, 19), timeZone: 'UTC' });
const event = (url: string | null, start: number, end: number, more: Record<string, unknown> = {}) => ({
  subject: 'Review', start: at(start), end: at(end), isAllDay: false, isCancelled: false, sensitivity: 'normal',
  onlineMeeting: url ? { joinUrl: url } : null, organizer: { emailAddress: { address: 'Ada@Example.test' } },
  attendees: [{ emailAddress: { address: 'ben@example.test' } }], ...more,
});

function harness() {
  const day = new Date(); day.setHours(9, 0, 0, 0);
  const state = {
    now: day.getTime(), on: true, subscribing: true, occupied: new Set<string>(),
    calendars: new Map<string, unknown[] | number>(), watched: [] as string[], paths: [] as string[], fed: false, unwatched: [] as string[], changed: 0, notes: [] as any[],
  };
  const cal = new CalendarMeetings({
    graph: async (userId, _m, path) => {
      state.paths.push(path);
      const c = state.calendars.get(userId);
      if (typeof c === 'number') return { status: c, json: null };
      // Pages of two, as Graph hands a long calendar out.
      const page = Number(/[?&]page=(\d+)/.exec(path)?.[1] ?? 0), list = c ?? [];
      return { status: 200, json: { value: list.slice(page * 2, page * 2 + 2), ...(list.length > page * 2 + 2 ? { '@odata.nextLink': `https://graph.test/v1.0/me/calendarView?page=${page + 1}` } : {}) } };
    },
    graphUrl: 'https://graph.test/v1.0',
    fed: () => state.fed,
    connected: () => [...state.calendars.keys()],
    memberOfUser: userId => `m-${userId}`,
    roomOf: e => (e.location?.displayName === 'Boardroom' ? 7 : null),
    now: () => state.now,
    on: () => state.on,
    subscribing: () => state.subscribing,
    watch: ref => { state.watched.push(ref); },
    unwatch: ref => { state.unwatched.push(ref); },
    occupied: ref => state.occupied.has(ref),
    note: (action, fields) => { state.notes.push({ action, ...fields }); },
    changed: () => { state.changed++; },
  });
  return { cal, state, start: day.getTime() };
}

describe('the Teams meetings of members’ calendars', () => {
  it('makes one meeting of the copies in several calendars, and leaves out what is no meeting of today', async () => {
    const { cal, state, start } = harness();
    const url = 'https://teams.example.test/l/meetup-join/1';
    state.calendars.set('a', [event(url, start + 60 * MIN, start + 120 * MIN, { location: { displayName: 'Boardroom' } }), event(null, start, start + MIN), event('https://teams.example.test/l/x', start, start + MIN, { isCancelled: true }), event('https://teams.example.test/l/y', start, start + MIN, { isAllDay: true })]);
    state.calendars.set('b', [event(url, start + 60 * MIN, start + 120 * MIN, { sensitivity: 'private' })]);
    await cal.refreshAll();
    expect([...cal.meetings.keys()]).toEqual([refOf(url)]);
    const m = cal.meetings.get(refOf(url))!;
    expect([...m.calendars].sort()).toEqual(['m-a', 'm-b']);
    expect([...m.attendees].sort()).toEqual(['ada@example.test', 'ben@example.test']);
    // Private in one copy is private.
    expect(m.private).toBe(true);
    expect(m.roomAreaId).toBe(7);
    expect(state.changed).toBe(1);
  });

  it('listens from ten minutes before the start until the end, and on while someone is still inside, two hours at most', async () => {
    const { cal, state, start } = harness();
    const url = 'https://teams.example.test/l/meetup-join/2', ref = refOf(url);
    state.calendars.set('a', [event(url, start + 60 * MIN, start + 90 * MIN)]);
    await cal.refreshAll();
    expect(state.watched).toEqual([]);
    state.now = start + 60 * MIN - LEAD_MS;
    cal.tick();
    expect(state.watched).toEqual([ref]);
    cal.tick();
    expect(state.watched).toEqual([ref]);
    // Over, and someone is still inside: listened to.
    state.now = start + 91 * MIN; state.occupied.add(ref);
    cal.tick();
    expect(state.unwatched).toEqual([]);
    state.now = start + 90 * MIN + OVERRUN_MS;
    cal.tick();
    expect(state.unwatched).toEqual([ref]);
    // Over and empty: never again today.
    cal.tick();
    expect(state.watched).toEqual([ref]);
  });

  it('lets go at the end when nobody is inside, and starts nothing while Microsoft refuses subscriptions', async () => {
    const { cal, state, start } = harness();
    const one = 'https://teams.example.test/l/meetup-join/3', two = 'https://teams.example.test/l/meetup-join/4';
    state.calendars.set('a', [event(one, start, start + 30 * MIN), event(two, start + 5 * MIN, start + 30 * MIN)]);
    state.subscribing = false;
    await cal.refreshAll();
    expect(state.watched).toEqual([]);
    state.subscribing = true;
    cal.tick();
    expect(state.watched.sort()).toEqual([refOf(one), refOf(two)].sort());
    state.now = start + 30 * MIN;
    cal.tick();
    expect(state.unwatched.sort()).toEqual([refOf(one), refOf(two)].sort());
  });

  it('keeps what a calendar said when it cannot be read, says so, and forgets everything when switched off', async () => {
    const { cal, state, start } = harness();
    const url = 'https://teams.example.test/l/meetup-join/5';
    state.calendars.set('a', [event(url, start, start + 30 * MIN)]);
    await cal.refreshAll();
    expect(state.watched).toEqual([refOf(url)]);
    state.calendars.set('a', 503);
    await cal.refreshAll();
    expect(cal.meetings.has(refOf(url))).toBe(true);
    expect(state.notes).toEqual([{ action: 'teams.calendar_meetings.read_failed', calendars: 1, failed: 1 }]);
    // Nothing of a link or a subject in the log.
    expect(JSON.stringify(state.notes)).not.toMatch(/teams\.example|Review/);
    state.on = false;
    await cal.refreshAll();
    expect(cal.meetings.size).toBe(0);
    expect(state.unwatched).toEqual([refOf(url)]);
  });
});

describe('which entries count, and how calendars are read', () => {
  it('counts what runs from two hours ago to a day ahead, follows pages up to a cap, and reads nothing while bookings.ts hands calendars on', async () => {
    const { cal, state, start } = harness();
    const url = (n: number) => `https://teams.example.test/l/meetup-join/w${n}`;
    state.calendars.set('a', [
      event(url(1), start - BEHIND_MS - 60 * MIN, start - BEHIND_MS - 1), // over before the window
      event(url(2), start - 3 * 60 * MIN, start - 60 * MIN), // ended an hour ago: in
      event(url(3), start + AHEAD_MS - MIN, start + AHEAD_MS + 30 * MIN), // begins just within a day
      event(url(4), start + AHEAD_MS + MIN, start + AHEAD_MS + 60 * MIN), // beyond
      event(url(5), start, start + MIN),
    ]);
    await cal.refreshAll();
    expect([...cal.meetings.keys()].sort()).toEqual([refOf(url(2)), refOf(url(3)), refOf(url(5))].sort());
    // Five entries in pages of two: three pages, the next ones only on the same Graph.
    expect(state.paths).toHaveLength(3);
    expect(state.paths[1]).toBe('/me/calendarView?page=1');
    expect(decodeURIComponent(state.paths[0])).toContain(`startDateTime=${new Date(start - BEHIND_MS).toISOString()}`);
    // A calendar of many pages: no more than the cap.
    state.paths.length = 0;
    state.calendars.set('a', Array.from({ length: 30 }, (_, i) => event(url(100 + i), start + i * MIN, start + (i + 1) * MIN)));
    await cal.refreshAll();
    expect(state.paths).toHaveLength(PAGES);
    expect(cal.meetings.size).toBe(PAGES * 2);
    // Read by bookings.ts: no request here, what it hands on counts.
    state.paths.length = 0; state.fed = true;
    await cal.refreshAll();
    expect(state.paths).toEqual([]);
    cal.ingest('a', [event(url(9), start, start + 30 * MIN)]);
    cal.read();
    expect([...cal.meetings.keys()]).toEqual([refOf(url(9))]);
  });

  it('forgets a calendar after a few failed reads in a row, not after one', async () => {
    const { cal, state, start } = harness();
    const url = 'https://teams.example.test/l/meetup-join/f';
    state.calendars.set('a', [event(url, start, start + 30 * MIN)]);
    await cal.refreshAll();
    state.calendars.set('a', 503);
    for (let i = 1; i < FAILED_READS; i++) { await cal.refreshAll(); expect(cal.meetings.has(refOf(url))).toBe(true); }
    await cal.refreshAll();
    expect(cal.meetings.size).toBe(0);
  });

  it('keeps a meeting someone is still inside after its end, though no read shows it any more', async () => {
    const { cal, state, start } = harness();
    const url = 'https://teams.example.test/l/meetup-join/o';
    state.fed = true; state.calendars.set('a', []);
    cal.ingest('a', [event(url, start, start + 30 * MIN)]);
    cal.read();
    state.now = start + 40 * MIN; state.occupied.add(refOf(url));
    cal.ingest('a', []);
    cal.read();
    expect(cal.watched(refOf(url))).toBe(true);
    expect(cal.meetings.has(refOf(url))).toBe(true);
    state.occupied.delete(refOf(url));
    cal.read();
    expect(cal.watched(refOf(url))).toBe(false);
  });
});

describe('real bookings and rooms held for meetings of calendars', () => {
  const MIN_ = 60000, now = 10_000_000;
  const real = (over: Partial<Booking>): Booking => ({
    id: 'r1', key: 'k1', areaId: 5, start: now - 5 * MIN_, end: now + 30 * MIN_, subject: 'Weekly', organiserName: 'Ada', organiserEmail: 'ada@example.test',
    joinUrl: 'https://teams.example.test/real', userId: 'u1', graphId: 'g1', own: true, attendees: [], private: false, createdHere: false, room: 'accepted', allDay: false, ...over,
  });
  const held = (over: Partial<Booking>): Booking => ({ ...real({}), id: 'cal:1', key: 'cal:1', subject: '', private: true, own: false, userId: '', graphId: '', joinUrl: 'https://teams.example.test/cal', ...over });
  function bookings() {
    const published: any[] = [];
    const runtime: any = { switchOn: () => true, setBookings: (m: Map<number, unknown[]>) => { published.push(m); } };
    const b = new Bookings({ teams: { graphUrl: 'https://graph.test' } } as any, new Db(':memory:'), runtime, { byMailbox: () => new Map([['room@example.test', 5]]) } as any, {
      graph: async () => ({ status: 500, json: null }), connected: () => [], isConnected: () => false, note: () => {}, now: () => now,
    });
    return { b, published };
  }

  it('a real booking that runs wins over a held room: it is the one that runs, and the held one yields', () => {
    const { b } = bookings();
    (b as any).byUser.set('u1', [real({})]);
    b.setHeld([held({ start: now - 10 * MIN_ })]);
    expect(b.running(5)?.id).toBe('r1');
    expect(b.ofRoom(5).map(x => x.id)).toEqual(['r1']);
    // One that begins later: the held room shows until then.
    (b as any).byUser.set('u1', [real({ start: now + 20 * MIN_, end: now + 50 * MIN_ })]);
    expect(b.running(5)?.id).toBe('cal:1');
    expect(b.ofRoom(5).map(x => x.id)).toEqual(['cal:1', 'r1']);
    expect(b.realOfRoom(5).map(x => x.id)).toEqual(['r1']);
  });

  it('holds no room for a meeting already booked in that room, nor for a private one', () => {
    const db = new Db(':memory:');
    const runtime: any = { switchOn: () => true, members: () => [], setScheduled: () => {}, onSwitch: null };
    const teams: any = new Teams({ entra: { tenantId: 't', clientId: 'c', clientSecret: 's' }, teams: { graphUrl: 'https://graph.invalid', pollMs: 3600000 }, meetingEvents: null } as any, db, runtime, {} as any, { byMailbox: () => new Map() } as any);
    const setHeld: Booking[][] = [];
    teams.bookings = { realOfRoom: (areaId: number) => (areaId === 5 ? [real({ joinUrl: 'https://teams.example.test/booked' })] : []), setHeld: (l: Booking[]) => { setHeld.push(l); } };
    const meeting = (url: string, priv = false) => ({ ref: refOf(url), url, subject: 'S', private: priv, start: now, end: now + 30 * MIN_, calendars: new Set<string>(), attendees: new Set<string>(), roomAreaId: null });
    const m1 = meeting('https://teams.example.test/booked'), m2 = meeting('https://teams.example.test/other'), m3 = meeting('https://teams.example.test/private', true);
    teams.calendarMeetings = { meetings: new Map([[m1.ref, m1], [m2.ref, m2], [m3.ref, m3]]) };
    teams.walks = { rooms: () => new Map([[m1.ref, 5], [m2.ref, 6], [m3.ref, 7]]), roomOf: () => null };
    teams.heldChanged();
    expect(setHeld.at(-1)!.map(b => [b.id, b.areaId])).toEqual([[m2.ref, 6]]);
  });
});

describe('going back to a meeting of a calendar after walking out of its room', () => {
  it('hands its link to who is inside or invited, and to nobody else', () => {
    const inMeeting = new Map<string, string | null>([['m1', 'cal:0123456789abcdef'], ['m2', null], ['m3', null]]);
    const switches = new Map<string, boolean>();
    const runtime: any = { switchOn: (n: string) => switches.get(n) ?? true, members: () => [], setScheduled: () => {}, member: (id: string) => (inMeeting.has(id) ? { id, inMeeting: inMeeting.get(id) } : undefined) };
    const db = new Db(':memory:');
    const teams: any = new Teams({ entra: { tenantId: 't', clientId: 'c', clientSecret: 's' }, teams: { graphUrl: 'https://graph.invalid', pollMs: 3600000 }, meetingEvents: null } as any, db, runtime, {} as any, { byMailbox: () => new Map() } as any);
    const url = 'https://teams.example.test/l/meetup-join/rejoin';
    const m = { ref: 'cal:0123456789abcdef', url, subject: 'S', private: true, start: 0, end: Date.now() + 3600000, calendars: new Set<string>(['m2']), attendees: new Set<string>(), roomAreaId: null };
    teams.calendarMeetings = { meetings: new Map([[m.ref, m]]) };
    // Inside (even when not invited), or invited (it lies in their calendar): the link. Neither: refused.
    expect(teams.rejoinUrl('m1', m.ref)).toBe(url);
    expect(teams.rejoinUrl('m2', m.ref)).toBe(url);
    expect(() => teams.rejoinUrl('m3', m.ref)).toThrow(expect.objectContaining({ code: 'not_inside', status: 409 }));
    expect(() => teams.rejoinUrl('m1', 'cal:ffffffffffffffff')).toThrow(expect.objectContaining({ code: 'not_inside' }));
    // A room's own meeting: only while Microsoft reports them inside it, and only one that has a link.
    expect(() => teams.rejoinUrl('m1', 'room:5')).toThrow(expect.objectContaining({ code: 'not_inside' }));
    // Switched off: nothing of it is handed out.
    switches.set('scheduledMeetings', false);
    expect(() => teams.rejoinUrl('m1', m.ref)).toThrow(expect.objectContaining({ code: 'switched_off' }));
  });
});

describe('a meeting that becomes private, or gets other invitees', () => {
  it('has who is in it told everyone anew', () => {
    const runtime: any = { switchOn: () => true, members: () => [], setScheduled: () => {}, reprojected: [] as string[], reprojectMeeting(ref: string) { this.reprojected.push(ref); } };
    const teams: any = new Teams({ entra: { tenantId: 't', clientId: 'c', clientSecret: 's' }, teams: { graphUrl: 'https://graph.invalid', pollMs: 3600000 }, meetingEvents: null } as any, new Db(':memory:'), runtime, {} as any, { byMailbox: () => new Map() } as any);
    const m = { ref: 'cal:x', url: 'https://teams.example.test/x', subject: 'S', private: false, start: 0, end: Date.now() + 3600000, calendars: new Set<string>(['m1']), attendees: new Set<string>(), roomAreaId: null };
    teams.calendarMeetings = { meetings: new Map([[m.ref, m]]) };
    teams.publishScheduled();
    teams.publishScheduled();
    expect(runtime.reprojected).toEqual([]);
    m.private = true;
    teams.publishScheduled();
    expect(runtime.reprojected).toEqual(['cal:x']);
    m.calendars.add('m2'); teams.invitedCache.clear();
    teams.publishScheduled();
    expect(runtime.reprojected).toEqual(['cal:x', 'cal:x']);
  });
});

describe('what members are told about a meeting of a calendar', () => {
  let server: Awaited<ReturnType<typeof startServer>>;
  let ada: TestClient, ben: TestClient, gus: TestClient;
  beforeAll(async () => {
    server = await startServer();
    ada = await (await new TestClient(server.base).devLogin('Ada')).connect();
    ben = await (await new TestClient(server.base).devLogin('Ben')).connect();
    const invite = (await ada.http('POST', '/api/invites', {})).json.url as string;
    gus = new TestClient(server.base);
    await gus.http('POST', '/api/invites/accept', { token: new URL(invite).searchParams.get('invite'), name: 'Gus' });
    await gus.connect();
    await ada.result(ada.act('guest.admit', { memberId: gus.memberId }));
  });
  afterAll(async () => { for (const c of [ada, ben, gus]) c.ws?.close(); await server.close(); });

  it('tells who is not invited to a private meeting a name of its own for each person in it, and nothing else of it', async () => {
    const cy = await (await new TestClient(server.base).devLogin('Cy')).connect();
    try {
      server.runtime.scheduledInfo = ref => (ref === 'cal:priv' ? { private: true, invitedIds: [ada.memberId, ben.memberId] } : null);
      const end = new Date(Date.now() + 3600000).toISOString();
      server.runtime.setScheduled([{ id: 'cal:priv', subject: '', invitedIds: [ada.memberId, ben.memberId], roomId: null, end, private: true }]);
      server.runtime.setInMeeting(ada.memberId, 'cal:priv');
      server.runtime.setInMeeting(ben.memberId, 'cal:priv');
      await until(() => !!cy.mirror.member(ben.memberId)?.inMeeting && !!cy.mirror.member(ada.memberId)?.inMeeting && ada.mirror.member(ben.memberId)?.inMeeting === 'cal:priv');
      const a = cy.mirror.member(ada.memberId)!.inMeeting!, b = cy.mirror.member(ben.memberId)!.inMeeting!;
      // "In a meeting", for each a name of its own: nothing says the two meet each other.
      expect(a).toMatch(/^cal:p[0-9a-f]{15}$/);
      expect(b).toMatch(/^cal:p[0-9a-f]{15}$/);
      expect(a).not.toBe(b);
      expect(seen(cy, 'cal:priv')).toBeUndefined();
      // The invited see it as it is; each sees their own.
      expect(seen(ada, 'cal:priv')).toMatchObject({ invited: true });
      expect(ben.mirror.member(ben.memberId)?.inMeeting).toBe('cal:priv');
      // Made public: once told anew, Cy sees the meeting as it is.
      server.runtime.scheduledInfo = ref => (ref === 'cal:priv' ? { private: false, invitedIds: [ada.memberId, ben.memberId] } : null);
      server.runtime.reprojectMeeting('cal:priv');
      await until(() => cy.mirror.member(ada.memberId)?.inMeeting === 'cal:priv');
      server.runtime.scheduledInfo = ref => (ref === 'cal:priv' ? { private: true, invitedIds: [ada.memberId, ben.memberId] } : null);
      server.runtime.reprojectMeeting('cal:priv');
      await until(() => cy.mirror.member(ada.memberId)?.inMeeting === a);
      // One the office knows nothing about is private as well.
      server.runtime.setInMeeting(ben.memberId, 'cal:unknown');
      await until(() => cy.mirror.member(ben.memberId)?.inMeeting !== b);
      expect(cy.mirror.member(ben.memberId)?.inMeeting).toMatch(/^cal:p/);
      cy.ws?.close();
      // A page connecting now: the same in its snapshot.
      const late = await (await new TestClient(server.base).devLogin('Cy')).connect();
      expect(late.mirror.member(ada.memberId)?.inMeeting).toBe(a);
      expect(seen(late, 'cal:priv')).toBeUndefined();
      late.ws?.close();
    } finally {
      server.runtime.setInMeeting(ada.memberId, null);
      server.runtime.setInMeeting(ben.memberId, null);
      server.runtime.setScheduled([]);
      server.runtime.scheduledInfo = () => null;
      cy.ws?.close();
    }
  });
  const seen = (c: TestClient, id: string) => (c.mirror.confirmed as any).tables.get('meeting')?.get(id);

  it('tells the subject to the invited only, nothing of a private one, and guests nothing at all', async () => {
    const end = new Date(Date.now() + 3600000).toISOString();
    server.runtime.setScheduled([
      { id: 'cal:open', subject: 'Review', invitedIds: [ada.memberId], roomId: null, end },
      { id: 'cal:private', subject: '', invitedIds: [ada.memberId, ben.memberId], roomId: 7, end },
    ]);
    await until(() => !!seen(ben, 'cal:private') && !!seen(ada, 'cal:private'));
    expect(seen(ada, 'cal:open')).toEqual({ id: 'cal:open', subject: 'Review', invited: true, roomId: null, end });
    expect(seen(ben, 'cal:open')).toEqual({ id: 'cal:open', subject: '', invited: false, roomId: null, end });
    expect(seen(ben, 'cal:private')).toEqual({ id: 'cal:private', subject: '', invited: true, roomId: 7, end });
    // A page that connects now gets the same in its snapshot.
    const late = await (await new TestClient(server.base).devLogin('Ben')).connect();
    expect(seen(late, 'cal:open')).toMatchObject({ subject: '', invited: false });
    late.ws?.close();
    expect(seen(gus, 'cal:open')).toBeUndefined();
    expect(JSON.stringify(gus.mirror.members())).not.toContain('cal:');
    // A guest connecting now: nothing in the snapshot either.
    const again = new TestClient(server.base); again.cookie = gus.cookie; await again.connect();
    expect((again.mirror.confirmed as any).tables.get('meeting')?.size ?? 0).toBe(0);
    again.ws?.close();
  });

  it('shows who is inside to members, hides it from guests, and forgets all of it when switched off', async () => {
    server.runtime.setInMeeting(ben.memberId, 'cal:open');
    await until(() => ada.mirror.member(ben.memberId)?.inMeeting === 'cal:open');
    await until(() => !!gus.mirror.member(ben.memberId));
    expect(gus.mirror.member(ben.memberId)?.inMeeting).toBeNull();
    expect((await ada.http('POST', '/api/admin/settings', { scheduledMeetings: false })).status).toBe(200);
    await until(() => ada.mirror.member(ben.memberId)?.inMeeting === null && !seen(ada, 'cal:open'));
    // While it is off, nobody is put into such a meeting.
    server.runtime.setInMeeting(ben.memberId, 'cal:open');
    expect(server.runtime.member(ben.memberId)!.inMeeting).toBeNull();
    expect((await ada.http('POST', '/api/admin/settings', { scheduledMeetings: true })).status).toBe(200);
  });
});
