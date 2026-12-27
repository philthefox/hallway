import type { Page, WebSocketRoute } from '@playwright/test';
import { ROOM } from './rooms.ts';
import { decode, encode, type ClientMessage, type ServerMessage } from '../../../packages/shared/src/protocol.ts';
import type { Patch } from '../../../packages/shared/src/records.ts';

/**
 * An office with Microsoft Teams, for tests that have none: the test server runs without a
 * Microsoft sign-in, so it has no calendar, no bookings and nobody Teams says anything about.
 * What the page asks over HTTP is answered here, and what the office would send over its
 * connection is put into that connection on the way to the page. Everything else, and every
 * change the real test office makes, passes through as it is.
 */
export interface BookingItem {
  id: string; start: string; end: string; subject: string; organiserName: string; organiserMemberId: string | null; online: boolean;
  /** As the office sends them. Left out here: made in the office, accepted by the room, not private, not for whole days. */
  private?: boolean; createdHere?: boolean; room?: 'pending' | 'accepted' | 'declined'; allDay?: boolean;
  /** Only in what a person asks for over HTTP: whether they are invited. Left out: whoever organises it is. */
  invited?: boolean;
}
/** A booking with everything the office sends. */
const whole = (b: BookingItem): BookingItem => ({ private: false, createdHere: true, room: 'accepted', allDay: false, ...b });

export interface FakeOptions {
  /** Who decides about Teams: the organisation for everyone (the default), or each person. */
  consent?: 'organisation' | 'personal';
  /** Whether the person's Teams is connected. Default true. */
  connected?: boolean;
  /** What the person chose when asked, where each person decides. */
  choice?: 'unset' | 'on' | 'off';
  /** The rooms that are linked to a mailbox, by the id of their area. */
  bookable?: number[];
  /** What is booked, room by room. */
  bookings?: Record<number, BookingItem[]>;
  /** The entries of the person's calendar, for every day asked about. */
  calendar?: unknown[];
  /** When the room is taken at Microsoft, for days the office has not read. Left out: Microsoft does not say. */
  busy?: { start: string; end: string }[];
  /** What the room has answered to a booking made here. Default: accepted. */
  roomAnswer?: 'pending' | 'accepted' | 'declined';
  /** How the office answers a booking instead of taking it: a status and a body. */
  refuse?: { status: number; body: Record<string, unknown> } | null;
}

export interface FakeOffice {
  /** Sends changes to the page as the office would. */
  push(patches: Patch[]): void;
  /** Sets one field of the office's own record (a switch, for one). */
  space(field: string, value: unknown): void;
  /** Sets one field of a member (what Teams says about them, the meeting they are in). */
  member(id: string, field: string, value: unknown): void;
  /** What is booked in a room now, as the page was told. */
  booked(areaId: number): BookingItem[];
  /** What the page sent when it booked, newest last. */
  readonly sent: { areaId: number; body: any }[];
  /** How the next bookings are answered: null takes them. */
  refuse: FakeOptions['refuse'];
  /**
   * Microsoft takes its time: from now on a booking the page sends is noted in `sent` and not answered
   * until the function this returns is called. That answers all that wait, and what comes after is answered at once again.
   */
  hold(): () => void;
  /** Tells the page something as the office would (`booking_declined`, `booking_adopted`, …): the page makes the sentence. */
  notice(code: string, params: Record<string, string | number | boolean>): void;
  /** Puts a booking into a room as if the office had read it from Microsoft, and tells the page. `organiserMemberId: 'self'` is whoever is signed in. */
  book(areaId: number, item: BookingItem): void;
  /** The connection to the office is gone and does not come back until the function this returns is called: what the page sends meanwhile is not sent. */
  cut(): () => void;
}

/** A moment of today in the zone of the browser of the test, as the office sends it. */
export const todayAt = (h: number, m = 0, day = 0): string => { const d = new Date(); d.setDate(d.getDate() + day); d.setHours(h, m, 0, 0); return d.toISOString(); };

export async function fakeTeams(page: Page, options: FakeOptions = {}): Promise<FakeOffice> {
  const connected = options.connected ?? true;
  const bookable = options.bookable ?? [];
  const bookings = new Map<number, BookingItem[]>(Object.entries(options.bookings ?? {}).map(([id, items]) => [Number(id), items.map(whole)]));
  const sockets: { page: WebSocketRoute; seq: number }[] = [];
  /** How many changes this stand-in added: the office counts its own, and the page counts all it gets. */
  let added = 0;
  let self = { memberId: '', name: '' };
  let next = 1;

  const push = (patches: Patch[], events?: unknown[]) => {
    for (const s of sockets) {
      s.seq++;
      s.page.send(Buffer.from(encode({ type: 'delta', seq: s.seq, patches, acks: [], ...(events ? { events } : {}) } as ServerMessage)));
    }
    added++;
  };
  let down = false;
  /** `organiserMemberId: 'self'` in what a test sets up stands for whoever is signed in on the page. */
  const own = (b: BookingItem): BookingItem => (b.organiserMemberId === 'self' ? { ...b, organiserMemberId: self.memberId } : b);
  const record = (areaId: number) => ({ id: String(areaId), areaId, items: [...(bookings.get(areaId) ?? [])].map(own).map(({ invited: _invited, ...b }) => b).sort((a, b) => a.start.localeCompare(b.start)) });
  const publish = (areaId: number) => push([['remove', 'booking', String(areaId)], ...(bookings.get(areaId)?.length ? [['add', 'booking', String(areaId), record(areaId)] as Patch] : [])]);

  await page.routeWebSocket(/\/ws$/, ws => {
    if (down) { void ws.close(); return; }
    const server = ws.connectToServer();
    const entry = { page: ws, seq: 0 };
    // A new connection starts with what the office itself counts: what was added before is in its snapshot here.
    const offset = added;
    sockets.push(entry);
    ws.onClose(() => { const i = sockets.indexOf(entry); if (i >= 0) sockets.splice(i, 1); });
    ws.onMessage(data => {
      if (typeof data === 'string') { server.send(data); return; }
      const msg = decode<ClientMessage>(new Uint8Array(data));
      if (msg.type === 'ping') msg.lastSeq -= added - offset;
      server.send(Buffer.from(encode(msg)));
    });
    server.onMessage(data => {
      if (typeof data === 'string') { ws.send(data); return; }
      const msg = decode<ServerMessage>(new Uint8Array(data));
      if (msg.type === 'snapshot') {
        for (const space of msg.records.space ?? []) space.bookableRooms = bookable;
        if (msg.last) msg.records.booking = [...bookings.keys()].filter(id => bookings.get(id)!.length).map(record);
        msg.seq += added - offset;
        entry.seq = msg.seq;
      } else if (msg.type === 'delta') {
        msg.seq += added - offset;
        entry.seq = msg.seq;
      } else if (msg.type === 'ping') msg.lastSeq += added - offset;
      ws.send(Buffer.from(encode(msg)));
    });
  });

  await page.route('**/api/me', async route => {
    const response = await route.fetch();
    if (response.status() !== 200) { await route.fulfill({ response }); return; }
    const json = await response.json();
    self = { memberId: json.memberId, name: json.user?.name ?? '' };
    await route.fulfill({
      response,
      json: {
        ...json, teams: { available: true, connected, consent: options.consent ?? 'organisation' }, teamsChoice: options.choice ?? (connected ? 'on' : 'unset'),
        meetingEvents: true, notifications: { available: true, enabled: true },
      },
    });
  });
  // With Teams connected the Profil asks for the work address of a colleague. The development login of the tests has none and is refused; the fake knows one.
  await page.route('**/api/members/*/contact', route => route.fulfill({ json: { memberId: route.request().url().split('/').at(-2), name: '', email: 'colleague@example.com' } }));
  await page.route('**/api/teams/calendar?*', route => route.fulfill({ json: { events: options.calendar ?? [] } }));
  await page.route('**/api/bookings?*', route => route.fulfill({ json: { bookings: [...bookings].flatMap(([areaId, items]) => items.map(b => ({ areaId, ...b }))) } }));
  await page.route(/\/api\/rooms\/\d+\/bookings(\/[^/?]+)?(\?.*)?$/, async route => {
    const request = route.request(), url = new URL(request.url()), parts = url.pathname.split('/');
    const areaId = Number(parts[3]);
    if (request.method() === 'GET') {
      const mine = (bookings.get(areaId) ?? []).map(own).map(b => ({ ...b, invited: b.invited ?? b.organiserMemberId === self.memberId }));
      const day = url.searchParams.get('day');
      if (!day) { await route.fulfill({ json: { areaId, linked: bookable.includes(areaId), bookings: mine } }); return; }
      // One day, for the form: within the days the office reads it knows itself, beyond them Microsoft says when the room is taken.
      const from = Date.parse(url.searchParams.get('from') ?? ''), to = Date.parse(url.searchParams.get('to') ?? '');
      const far = from - Date.now() > 7 * 86400000;
      const busy = far ? (options.busy ?? []).filter(b => Date.parse(b.start) < to && Date.parse(b.end) > from).map(b => ({ ...b, subject: null, busyOnly: true })) : [];
      await route.fulfill({ json: { areaId, linked: bookable.includes(areaId), day, known: far ? (options.busy ? 'microsoft' : 'unknown') : 'office', bookings: far ? [] : mine.filter(b => Date.parse(b.start) < to && Date.parse(b.end) > from), busy } });
      return;
    }
    if (request.method() === 'DELETE') {
      bookings.set(areaId, (bookings.get(areaId) ?? []).filter(b => b.id !== decodeURIComponent(parts[5] ?? '')));
      await route.fulfill({ json: { ok: true } });
      publish(areaId);
      return;
    }
    const body = request.postDataJSON();
    fake.sent.push({ areaId, body });
    if (held) await held;
    if (fake.refuse) { await route.fulfill({ status: fake.refuse.status, json: fake.refuse.body }); return; }
    if (!bookable.includes(areaId)) { await route.fulfill({ status: 409, json: { code: 'room_not_linked' } }); return; }
    const clash = (bookings.get(areaId) ?? []).find(b => Date.parse(b.start) < Date.parse(body.end) && Date.parse(b.end) > Date.parse(body.start));
    if (clash) { await route.fulfill({ status: 409, json: { code: 'room_taken', conflict: { start: clash.start, end: clash.end } } }); return; }
    const made = whole({ id: `made-${next++}`, start: body.start, end: body.end, subject: body.subject, organiserName: self.name, organiserMemberId: self.memberId, online: true, room: options.roomAnswer ?? 'accepted' });
    bookings.set(areaId, [...(bookings.get(areaId) ?? []), made]);
    await route.fulfill({ status: 201, json: { ok: true, booking: made } });
    publish(areaId);
  });

  let held: Promise<void> | null = null;
  const fake: FakeOffice = {
    notice: (code, params) => push([], [{ kind: 'notice', text: '', code, params }]),
    book: (areaId, item) => { bookings.set(areaId, [...(bookings.get(areaId) ?? []), whole(item)]); publish(areaId); },
    cut: () => { down = true; for (const s of [...sockets]) void s.page.close(); return () => { down = false; }; },
    hold: () => { let release = () => {}; held = new Promise<void>(done => { release = done; }); return () => { held = null; release(); }; },
    push,
    space: (field, value) => push([['set', 'space', 'main', field, value]]),
    member: (id, field, value) => push([['set', 'member', id, field, value]]),
    booked: areaId => bookings.get(areaId) ?? [],
    sent: [],
    refuse: options.refuse ?? null,
  };
  return fake;
}

const item = (id: string, subject: string, start: string, end: string, organiserName: string): BookingItem => ({ id, subject, start, end, organiserName, organiserMemberId: null, online: true });
/** A day with something in several rooms, for pictures and for checks of whole screens. Made-up names only. */
export const sampleDay = (): FakeOptions => ({
  bookable: [5, 40, 41, 50],
  bookings: {
    5: [item('s1', 'Daily', todayAt(9, 45), todayAt(10, 30), 'Greta Muster'), item('s2', 'Sprint-Planung', todayAt(14), todayAt(15), 'Bruno Muster'), item('s3', 'Retro', todayAt(9, 0, 1), todayAt(10, 0, 1), 'Carla Muster')],
    40: [item('s4', 'Quartalsplanung mit allen Teams und Gästen', todayAt(11), todayAt(12, 30), 'Alma Muster')],
    50: [item('s5', 'Kundentermin', todayAt(16), todayAt(17, 30), 'Dario Muster')],
  },
  calendar: [
    { subject: 'Sprint-Planung', start: todayAt(14), end: todayAt(15), allDay: false, joinUrl: null, location: ROOM.blue, roomAreaId: 5 },
    { subject: 'Mittagessen', start: todayAt(12, 30), end: todayAt(13, 15), allDay: false, joinUrl: null, location: 'Kantine', roomAreaId: null },
  ],
});
/** Ten past ten in the morning, for the page: what runs now and what comes next does not depend on when the tests run. */
export const morning = async (page: Page): Promise<void> => { const at = new Date(); at.setHours(10, 7, 0, 0); await page.clock.setFixedTime(at); };
