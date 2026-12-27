/**
 * Rooms that can be booked: which room is which room mailbox (owners), the bookings the office
 * finds in the calendars it reads (made in Outlook or here), booking and cancelling from the
 * office, and the meeting of a room while a booking runs. Microsoft is a stand-in
 * (mock-microsoft.ts): it keeps calendars, puts an event into the calendar of every attendee it
 * knows, and lets a room mailbox accept or decline by itself.
 */
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { BOOKING_MIN_MINUTES, type BookingItem, type Layout } from '@vo/shared';
import { BOOKING_AHEAD_DAYS, BOOKING_MAX_ATTENDEES, BOOKING_MAX_HOURS, EVENT_TIMEOUT_MS, FAILED_READS, FRESH_MS, OFFICE_TAG } from './bookings.ts';
import { DEFAULT_RATE_LIMITS } from './config.ts';
import { mockMicrosoft } from './mock-microsoft.ts';
import { Rooms, aliasesOf, isMailbox } from './rooms.ts';
import { refOf } from './calendar-meetings.ts';
import { CEDAR } from './testkit-spots.ts';
import { TestClient, sleep, startServer, until } from './testkit.ts';

const ADA = { oid: 'oid-a', name: 'Ada', preferred_username: 'ada@example.test' };
const BEN = { oid: 'oid-b', name: 'Ben', preferred_username: 'ben@example.test' };
const OLGA = { oid: 'oid-o', name: 'Olga', preferred_username: 'olga@example.test' };
/** Someone whose mail address is not the name she signs in with. */
const FAY = { oid: 'oid-f', name: 'Fay', preferred_username: 'fay@corp.example.test' }, FAY_MAIL = 'fay.long@example.test';
const MINUTE = 60000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
/** Area ids of the floor plan: Cedar, the Willow, and the room that exists as a real one. */
const LOOP = 3, BOARD = 40, HH = 50;
const LOOP_BOX = 'loop@rooms.example.test', HH_BOX = 'konfi@rooms.example.test';

let ms: Awaited<ReturnType<typeof mockMicrosoft>>;
let server: Awaited<ReturnType<typeof startServer>>;
let olga: TestClient, ada: TestClient, ben: TestClient, dev: TestClient, fay: TestClient;
const logged: any[] = [];
const entries = async () => (await olga.http('GET', '/api/admin/audit')).json.entries as any[];
const iso = (ms: number) => new Date(ms).toISOString();
/** The time as Graph writes it into an event: UTC, without the zone. */
const at = (ms: number) => ({ dateTime: iso(ms).slice(0, 19), timeZone: 'UTC' });
/** An hour on the hour, some hours from now: bookings of different tests do not touch. */
const slot = (hours: number) => Math.floor(Date.now() / HOUR) * HOUR + hours * HOUR;
/** A meeting made in Outlook with the room invited, the way the room finder does it. */
const outlook = (organiser: string, box: string, start: number, end: number, more: Record<string, unknown> = {}) => ms.addEvent(organiser, {
  subject: 'Planning', start: at(start), end: at(end), isOnlineMeeting: true,
  location: { displayName: 'A room', locationEmailAddress: box, uniqueId: box },
  attendees: [{ emailAddress: { address: box, name: 'A room' }, type: 'resource' }], ...more,
});
const read = () => server.teams!.bookings.refreshAll();
/**
 * Empties every calendar at Microsoft. What was booked or cancelled here a moment ago holds for two
 * minutes against a calendar that does not show it: a test that starts over lets go of that too.
 */
const offices: { teams: { bookings: unknown } | null }[] = [];
const wipe = () => { ms.state.events.clear(); for (const o of offices) { const b = o.teams?.bookings as any; b?.fresh?.clear(); b?.cancelled?.clear(); } };
const record = (c: TestClient, areaId: number) => c.mirror.confirmed.get('booking', String(areaId))?.items as BookingItem[] | undefined;
const book = (c: TestClient, areaId: number, body: Record<string, unknown>) => c.http('POST', `/api/rooms/${areaId}/bookings`, body);
const events = (oid: string) => ms.state.events.get(oid) ?? [];
const guestOf = async (inviter: TestClient, name: string) => {
  const made = (await inviter.http('POST', '/api/invites', {})).json;
  const guest = new TestClient(server.base);
  expect((await guest.http('POST', '/api/invites/accept', { token: new URL(made.url).searchParams.get('invite'), name })).status).toBe(200);
  return guest.connect();
};

beforeAll(async () => {
  ms = await mockMicrosoft();
  server = await startServer(ms.settings({
    // Nothing is read by the clock here: every read is asked for. What the room answers has a test of its own.
    teamsConsent: 'organisation', ownerEmails: ['olga@example.test'], teams: { graphUrl: ms.graphUrl, pollMs: 3600000, bookingsPollMs: 3600000, roomAnswerMs: [] },
    // Far more bookings a minute than a person makes: the limit has a test of its own at the end.
    rateLimits: { ...DEFAULT_RATE_LIMITS, booking: 500, availability: 500 },
    log: true, logStream: { write: (line: string) => { logged.push(JSON.parse(line)); } },
  }));
  offices.push(server);
  olga = await (await ms.signIn(server.base, OLGA)).connect();
  ada = await (await ms.signIn(server.base, ADA)).connect();
  // Ben is a member whose Teams the office could not connect.
  ms.state.consent = 'missing';
  ben = await (await ms.signIn(server.base, BEN)).connect();
  ms.state.consent = 'ok';
  dev = await (await new TestClient(server.base).devLogin('Dev Person')).connect();
  ms.state.mail.set(FAY.oid, FAY_MAIL);
  fay = await (await ms.signIn(server.base, FAY)).connect();
});
const logLines = (action: string) => logged.filter(l => l.audit === action);
const userOf = (c: TestClient) => server.db.member(c.memberId)!.user_id;
/** What a booking made in Outlook looks like to members, apart from when, what and who. */
const FROM_OUTLOOK = { private: false, createdHere: false, room: 'accepted', allDay: false };
afterAll(async () => {
  for (const c of [olga, ada, ben, dev, fay]) c?.close();
  await server.close();
  await ms.close();
});

describe('which room is which room mailbox', () => {
  it('is for owners only: nobody else sees or sets an address', async () => {
    expect(await new TestClient(server.base).http('GET', '/api/admin/rooms')).toMatchObject({ status: 401 });
    expect(await ada.http('GET', '/api/admin/rooms')).toEqual({ status: 403, json: { code: 'not_allowed' } });
    expect(await ada.http('POST', '/api/admin/rooms', { rooms: [{ areaId: LOOP, mailbox: LOOP_BOX }] })).toEqual({ status: 403, json: { code: 'not_allowed' } });
    const { rooms } = (await olga.http('GET', '/api/admin/rooms')).json;
    expect(rooms).toHaveLength(9);
    expect(rooms.find((r: any) => r.areaId === LOOP)).toEqual({ areaId: LOOP, name: 'Cedar', mailbox: null, aliases: [], real: false });
    // The room of the building is marked by the floor plan, and nothing is linked before an owner says so.
    expect(rooms.filter((r: any) => r.real)).toEqual([{ areaId: HH, name: 'Konferenzraum Nord', mailbox: null, aliases: [], real: true }]);
    expect(ada.mirror.confirmed.get('space', 'main')!.bookableRooms).toEqual([]);
  });

  it('takes an address by its form only, one room per address, all of a request or nothing', async () => {
    const set = (rooms: unknown) => olga.http('POST', '/api/admin/rooms', { rooms });
    for (const bad of [[], 'x', [{ areaId: LOOP }], [{ areaId: LOOP, mailbox: 'no address' }], [{ areaId: LOOP, mailbox: 'a@b' }], [{ areaId: LOOP, mailbox: 7 }], [{ areaId: '3', mailbox: LOOP_BOX }], [{ areaId: LOOP, real: 'yes' }]]) {
      expect(await set(bad), JSON.stringify(bad)).toEqual({ status: 400, json: { code: 'bad_request' } });
    }
    expect(await set([{ areaId: 9999, mailbox: LOOP_BOX }])).toEqual({ status: 404, json: { code: 'not_found' } });
    // A desk is no room.
    expect(await set([{ areaId: server.runtime.floor.areas.find(a => a.kind === 'desk')!.id, mailbox: LOOP_BOX }])).toEqual({ status: 404, json: { code: 'not_found' } });
    expect(await set([{ areaId: LOOP, mailbox: LOOP_BOX }, { areaId: BOARD, mailbox: LOOP_BOX.toUpperCase() }])).toEqual({ status: 409, json: { code: 'mailbox_in_use' } });
    expect((await olga.http('GET', '/api/admin/rooms')).json.rooms.every((r: any) => r.mailbox === null)).toBe(true);

    const done = await set([{ areaId: LOOP, mailbox: ` ${LOOP_BOX.toUpperCase()} ` }, { areaId: HH, mailbox: HH_BOX }, { areaId: BOARD, real: true }]);
    expect(done.status).toBe(200);
    expect(done.json.rooms.filter((r: any) => r.mailbox || r.real)).toEqual([
      { areaId: LOOP, name: 'Cedar', mailbox: LOOP_BOX, aliases: [], real: false }, { areaId: BOARD, name: 'Willow', mailbox: null, aliases: [], real: true }, { areaId: HH, name: 'Konferenzraum Nord', mailbox: HH_BOX, aliases: [], real: true },
    ]);
    expect(await set([{ areaId: BOARD, mailbox: HH_BOX }])).toEqual({ status: 409, json: { code: 'mailbox_in_use' } });
    // Every member's page learns which rooms can be booked, and that the floor plan changed. No page is told an address.
    await until(() => ada.mirror.confirmed.get('space', 'main')!.bookableRooms.join() === `${LOOP},${HH}`);
    const layout = await ada.http('GET', '/api/layout');
    expect(layout.json.areas.filter((a: any) => a.real).map((a: any) => a.id)).toEqual([BOARD, HH]);
    expect(JSON.stringify(layout.json) + JSON.stringify([...ada.mirror.confirmed.table('space').values()])).not.toContain('rooms.example.test');
    expect(await set([{ areaId: BOARD, real: false }])).toMatchObject({ status: 200 });
    // Written down with the rooms, and without an address.
    const audit = (await entries()).filter(e => e.action === 'rooms.update');
    expect(audit.map(e => e.target)).toEqual([`${BOARD}`, `${LOOP},${BOARD},${HH}`]);
    expect(JSON.stringify(audit) + JSON.stringify(logged.filter(l => l.audit === 'rooms.update'))).not.toContain('rooms.example.test');
  });

  it('starts from the file of the operator, by room name, former name or id, and what an owner set since wins', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'vo-rooms-'));
    const roomsPath = join(dir, 'rooms.json');
    writeFileSync(roomsPath, JSON.stringify({ _note: 'ignored', 'the loop': 'loop@example.com', [BOARD]: { mailbox: 'Board@Example.com', aliases: [], real: true }, 'Konferenzraum Nord': { mailbox: 'nord@example.com' }, Nowhere: 'x@example.com', 'North Star': 'not an address', 'Spruce': 'loop@example.com' }));
    const first = await startServer({ roomsPath, devLogin: true });
    const list = () => first.rooms.list().filter(r => r.mailbox || r.real);
    try {
      expect(list()).toEqual([
        { areaId: LOOP, name: 'Cedar', mailbox: 'loop@example.com', aliases: [], real: false }, { areaId: BOARD, name: 'Willow', mailbox: 'board@example.com', aliases: [], real: true }, { areaId: HH, name: 'Konferenzraum Nord', mailbox: 'nord@example.com', aliases: [], real: true },
      ]);
      // What could not be used is said at start, by the name of the entry.
      // "the loop" is what the Cedar was called before it was renamed: the entry still links it, and that is said too.
      expect(first.rooms.problems).toHaveLength(4);
      expect(first.rooms.problems.join(' ')).toMatch(/"the loop", which is now called "Cedar" \(area 3\): the entry is used.*Nowhere.*North Star.*Spruce/);
      // An owner unlinks one and moves an address to another room: the file does not overrule that.
      expect(first.rooms.update('owner', [{ areaId: LOOP, mailbox: null }, { areaId: BOARD, mailbox: null }, { areaId: 4, mailbox: 'board@example.com' }])).toBeNull();
    } finally { await first.close(); }
    const second = await startServer({ roomsPath, devLogin: true, dbPath: first.config.dbPath });
    try {
      expect(second.rooms.list().filter(r => r.mailbox).map(r => [r.areaId, r.mailbox])).toEqual([[4, 'board@example.com'], [HH, 'nord@example.com']]);
    } finally { await second.close(); }
  });

  it('carries former addresses of a room mailbox: set by owners next to the main one, one room per address, gone with the link', async () => {
    const set = (rooms: unknown) => olga.http('POST', '/api/admin/rooms', { rooms });
    const room = async (areaId: number) => (await olga.http('GET', '/api/admin/rooms')).json.rooms.find((r: any) => r.areaId === areaId);
    try {
      // A new main address, the old one kept as a former address: in lower case, each once, never the main one again.
      expect((await set([{ areaId: HH, mailbox: 'Konfi-Neu@rooms.example.test', aliases: [` ${HH_BOX.toUpperCase()} `, HH_BOX, 'konfi-neu@rooms.example.test'] }])).status).toBe(200);
      expect(await room(HH)).toEqual({ areaId: HH, name: 'Konferenzraum Nord', mailbox: 'konfi-neu@rooms.example.test', aliases: [HH_BOX], real: true });
      expect([...server.rooms.byMailbox()].filter(([, id]) => id === HH).map(([a]) => a)).toEqual(['konfi-neu@rooms.example.test', HH_BOX]);
      // Not a list, no address, too many, or former addresses of a room without a mailbox: refused, and nothing changes.
      for (const bad of [[{ areaId: HH, aliases: HH_BOX }], [{ areaId: HH, aliases: ['no address'] }], [{ areaId: HH, aliases: Array.from({ length: 11 }, (_, i) => `old${i}@rooms.example.test`) }], [{ areaId: BOARD, aliases: ['b@rooms.example.test'] }], [{ areaId: BOARD, mailbox: null, aliases: ['b@rooms.example.test'] }]]) {
        expect(await set(bad), JSON.stringify(bad)).toEqual({ status: 400, json: { code: 'bad_request' } });
      }
      // One address, one room: a former address of one room is no address of another, main or former.
      expect(await set([{ areaId: BOARD, mailbox: HH_BOX }])).toEqual({ status: 409, json: { code: 'mailbox_in_use' } });
      expect(await set([{ areaId: BOARD, mailbox: 'board@rooms.example.test', aliases: [HH_BOX] }])).toEqual({ status: 409, json: { code: 'mailbox_in_use' } });
      expect(await set([{ areaId: LOOP, aliases: ['konfi-neu@rooms.example.test'] }])).toEqual({ status: 409, json: { code: 'mailbox_in_use' } });
      expect(await room(BOARD)).toMatchObject({ mailbox: null, aliases: [] });
      // Left out, the former addresses stay; the main address changed back to the old one is no former address of itself.
      expect((await set([{ areaId: HH, real: true }])).status).toBe(200);
      expect((await room(HH)).aliases).toEqual([HH_BOX]);
      expect((await set([{ areaId: HH, mailbox: HH_BOX }])).status).toBe(200);
      expect(await room(HH)).toMatchObject({ mailbox: HH_BOX, aliases: [] });
      // Unlinked, a room keeps no former address.
      expect((await set([{ areaId: HH, aliases: ['old-hh@rooms.example.test'] }])).status).toBe(200);
      expect((await set([{ areaId: HH, mailbox: null }])).status).toBe(200);
      expect(await room(HH)).toMatchObject({ mailbox: null, aliases: [] });
      // Written down with the rooms, and without an address, former ones neither.
      expect(JSON.stringify((await entries()).filter(e => e.action === 'rooms.update')) + JSON.stringify(logged.filter(l => l.audit === 'rooms.update'))).not.toContain('rooms.example.test');
    } finally { await set([{ areaId: HH, mailbox: HH_BOX, aliases: [] }]); }
  });

  it('reads a link stored before there were former addresses as it is, and former addresses from the file', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'vo-rooms-'));
    const roomsPath = join(dir, 'rooms.json');
    writeFileSync(roomsPath, JSON.stringify({
      Willow: { mailbox: 'willow@example.com', aliases: ['VO-Boardroom@example.com'] },
      Cedar: 'cedar@example.com',
      // Former addresses that are no list, or that are another room's, make the entry unusable; so does one without a mailbox.
      Zelkova: { mailbox: 'zelkova@example.com', aliases: 'vo-green-library@example.com' },
      Magnolia: { mailbox: 'magnolia@example.com', aliases: ['cedar@example.com'] },
      Spruce: { aliases: ['vo-green-room@example.com'] },
    }));
    const first = await startServer({ roomsPath, devLogin: true });
    try {
      const linked = () => first.rooms.list().filter(r => r.mailbox).map(r => [r.name, r.mailbox, r.aliases]);
      expect(linked()).toEqual([['Cedar', 'cedar@example.com', []], ['Willow', 'willow@example.com', ['vo-boardroom@example.com']]]);
      expect(first.rooms.problems).toHaveLength(3);
      expect(first.rooms.problems.join(' ')).toMatch(/"Zelkova".*"Magnolia".*"Spruce"/);
      expect(first.rooms.problems.join(' ')).not.toContain('@');
      // A link an owner stored before: only the main address, no word of former ones.
      first.db.setSetting(`room.link.${LOOP}`, JSON.stringify({ mailbox: 'loop-old@example.com' }));
      // An owner's link wins over the file, a former address of the file included: the file's room loses that one and keeps its own.
      first.db.setSetting(`room.link.${HH}`, JSON.stringify({ mailbox: 'nord@example.com', aliases: ['vo-boardroom@example.com'] }));
      expect(linked()).toEqual([['Cedar', 'loop-old@example.com', []], ['Willow', 'willow@example.com', []], ['Konferenzraum Nord', 'nord@example.com', ['vo-boardroom@example.com']]]);
      expect(first.rooms.byMailbox().get('vo-boardroom@example.com')).toBe(HH);
    } finally { await first.close(); }
  });

  it('uses the file\'s former addresses only with the file\'s main address, and says at start when an owner linked a room to a former one', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'vo-rooms-'));
    const roomsPath = join(dir, 'rooms.json');
    writeFileSync(roomsPath, JSON.stringify({
      Willow: { mailbox: 'willow@example.com', aliases: ['vo-boardroom@example.com'] },
      Cedar: { mailbox: 'cedar@example.com', aliases: ['vo-the-loop@example.com'] },
      Maple: { mailbox: 'maple@example.com', aliases: ['vo-data-huddle@example.com'] },
    }));
    const first = await startServer({ roomsPath, devLogin: true });
    try {
      expect(first.rooms.problems).toEqual([]);
      // Linked by an owner before the rename, to the old address: the room stays on it, without the file's former addresses, which are of another main address.
      first.db.setSetting('room.link.40', JSON.stringify({ mailbox: 'vo-boardroom@example.com' }));
      // An owner who set the same main address as the file: the file's former addresses go with it.
      first.db.setSetting(`room.link.${LOOP}`, JSON.stringify({ mailbox: 'cedar@example.com' }));
      // An owner who linked another mailbox: none of the file's.
      first.db.setSetting('room.link.4', JSON.stringify({ mailbox: 'huddle-2@example.com' }));
      const linked = () => Object.fromEntries(first.rooms.list().filter(r => r.mailbox).map(r => [r.name, [r.mailbox, ...r.aliases]]));
      expect(linked()).toEqual({ Willow: ['vo-boardroom@example.com'], Cedar: ['cedar@example.com', 'vo-the-loop@example.com'], Maple: ['huddle-2@example.com'] });
      expect(first.rooms.byMailbox().has('vo-data-huddle@example.com')).toBe(false);
    } finally { await first.close(); }
    // At the next start the log says which room to bring up to date, never an address.
    const second = await startServer({ roomsPath, devLogin: true, dbPath: first.config.dbPath });
    try {
      expect(second.rooms.problems).toHaveLength(1);
      expect(second.rooms.problems[0]).toMatch(/"Willow" \(area 40\).*former/);
      expect(second.rooms.problems[0]).not.toContain('@');
    } finally { await second.close(); }
  });

  it('counts former addresses once written the way they are kept', () => {
    const many = Array.from({ length: 10 }, (_, i) => `old${i}@example.com`);
    expect(aliasesOf([...many, 'OLD0@example.com', ' old1@example.com '], 'main@example.com')).toEqual(many);
    expect(aliasesOf([...many, 'old10@example.com'], 'main@example.com')).toBeUndefined();
    expect(aliasesOf([...many, 'main@example.com'], 'main@example.com')).toEqual(many);
  });

  it('takes a name of the file whole only, whatever its case: a room whose name starts like another is not mistaken for it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'vo-rooms-'));
    const roomsPath = join(dir, 'rooms.json');
    // "Konferenzpavillon" and "Konferenzraum Nord" start alike; "Konferenz" alone and "Konferenzraum N" are neither.
    writeFileSync(roomsPath, JSON.stringify({ KONFERENZPAVILLON: 'insel@example.com', 'konferenzraum nord': 'nord@example.com', Konferenz: 'a@example.com', 'Konferenzraum N': 'b@example.com', ZELKOVA: 'zelkova2@example.com', ' north star ': 'fix@example.com', 'North-Star': 'c@example.com' }));
    const live = await startServer({ roomsPath, devLogin: true });
    try {
      expect(live.rooms.list().filter(r => r.mailbox).map(r => [r.areaId, r.name, r.mailbox])).toEqual([
        [5, 'North Star', 'fix@example.com'], [39, 'Konferenzpavillon', 'insel@example.com'], [41, 'Zelkova', 'zelkova2@example.com'], [HH, 'Konferenzraum Nord', 'nord@example.com'],
      ]);
      expect(live.rooms.problems).toHaveLength(3);
      expect(live.rooms.problems.join(' ')).toMatch(/"Konferenz", which is no room.*"Konferenzraum N", which is no room.*"North-Star", which is no room/);
    } finally { await live.close(); }
  });

  it('ships an example of that file that fits the floor plan, with placeholder addresses only', () => {
    const example = JSON.parse(readFileSync(new URL('../../../maps/rooms.example.json', import.meta.url), 'utf8'));
    const layout = JSON.parse(readFileSync(new URL('../../../maps/fixtures/test-office.layout.json', import.meta.url), 'utf8')) as Layout;
    const rooms = layout.areas.filter(a => a.kind === 'room');
    const runtime: any = { rooms: () => rooms, setBookableRooms: () => {} };
    const made = new Rooms({ setting: () => undefined } as any, runtime, example);
    expect(made.problems).toEqual([]);
    expect(made.list().every(r => r.mailbox && /@example\.com$/.test(r.mailbox))).toBe(true);
    // The rooms renamed at Exchange carry their former address, a placeholder too.
    expect(made.list().flatMap(r => r.aliases)).toHaveLength(8);
    expect(made.list().every(r => r.aliases.every(a => /^vo-[\w-]+@example\.com$/.test(a)))).toBe(true);
    expect(made.list().filter(r => r.real).map(r => r.name)).toEqual(['Konferenzraum Nord']);
    expect([isMailbox('room@example.com'), isMailbox('a b@example.com'), isMailbox('room@example'), isMailbox('<room@example.com>'), isMailbox('')]).toEqual([true, false, false, false, false]);
  });
});

describe('bookings made in Outlook', () => {
  beforeEach(() => { wipe(); });

  it('are found in the calendars of connected members and shown to members: when, what, who, and no link', async () => {
    const start = slot(2);
    const event = outlook('oid-a', LOOP_BOX, start, start + HOUR);
    // A meeting somewhere else, one that was cancelled, and one the room declined, are no bookings.
    ms.addEvent('oid-a', { subject: 'Elsewhere', start: at(start), end: at(start + HOUR), location: { displayName: 'Cafe' } });
    Object.assign(outlook('oid-a', LOOP_BOX, start + 3 * HOUR, start + 4 * HOUR), { isCancelled: true });
    ms.state.declines.add(HH_BOX);
    outlook('oid-a', HH_BOX, start, start + HOUR);
    ms.state.declines.clear();
    await read();
    await until(() => record(ben, LOOP)?.length === 1);
    const [item] = record(ben, LOOP)!;
    expect(item).toEqual({ id: expect.stringMatching(/^[\w-]{16}$/), start: iso(start), end: iso(start + HOUR), subject: 'Planning', organiserName: 'Ada', organiserMemberId: ada.memberId, online: true, ...FROM_OUTLOOK });
    // The id is the office's own: nothing of the calendar can be read off it.
    expect(item.id).not.toContain(event.id);
    // What the room declined is shown as declined, and is no booking: see "what the room answers".
    expect(record(ben, HH)).toMatchObject([{ room: 'declined' }]);
    const everything = JSON.stringify([...ben.mirror.confirmed.table('booking').values()]);
    expect(everything).not.toMatch(/https?:|ical|ev-|example\.test/);
    // The same over HTTP, for one room and for all.
    expect((await ben.http('GET', `/api/rooms/${LOOP}/bookings`)).json).toEqual({ areaId: LOOP, linked: true, bookings: [{ ...item, invited: false }] });
    expect((await ben.http('GET', `/api/rooms/${BOARD}/bookings`)).json).toEqual({ areaId: BOARD, linked: false, bookings: [] });
    expect((await ben.http('GET', '/api/bookings')).json.bookings.filter((b: any) => b.room !== 'declined')).toEqual([{ areaId: LOOP, ...item }]);
    expect((await ben.http('GET', `/api/bookings?from=${iso(start + HOUR)}&to=${iso(start + 2 * HOUR)}`)).json).toEqual({ bookings: [] });
    expect(await ben.http('GET', '/api/bookings?from=x')).toEqual({ status: 400, json: { code: 'bad_request' } });
    expect(await ben.http('GET', '/api/rooms/9999/bookings')).toEqual({ status: 404, json: { code: 'not_found' } });
  });

  it('are one booking however many calendars show them, and say nothing of a subject marked private', async () => {
    const start = slot(2);
    // Olga organises, Ada is invited: both calendars are read, and both have the meeting.
    outlook('oid-o', HH_BOX, start, start + HOUR, { sensitivity: 'private', subject: 'Salary talk', attendees: [{ emailAddress: { address: HH_BOX }, type: 'resource' }, { emailAddress: { address: 'ada@example.test' }, type: 'required' }] });
    expect(events('oid-a')).toHaveLength(1);
    await read();
    await until(() => record(ada, HH)?.length === 1 && record(ada, HH)![0].private);
    expect(record(ada, HH)![0]).toMatchObject({ subject: '', private: true, organiserName: 'Olga', organiserMemberId: olga.memberId });
    // The same for what Outlook calls confidential. Nowhere does the office say what either is for.
    outlook('oid-a', LOOP_BOX, start, start + HOUR, { sensitivity: 'confidential', subject: 'Merger' });
    await read();
    await until(() => record(ben, LOOP)?.length === 1 && record(ben, LOOP)![0].private);
    expect(record(ben, LOOP)![0]).toMatchObject({ subject: '', private: true });
    const told = JSON.stringify([...ben.mirror.confirmed.table('booking').values()]) + JSON.stringify((await ben.http('GET', '/api/bookings')).json) + JSON.stringify((await ben.http('GET', `/api/rooms/${LOOP}/bookings`)).json);
    expect(told).not.toMatch(/Salary|Merger/);
    // The room is found by its address among the invited, also as an ordinary attendee. An entry
    // that only names it as the place has not booked it: Exchange keeps the room for nobody then.
    wipe();
    ms.addEvent('oid-a', { subject: 'By location', start: at(start), end: at(start + HOUR), location: { displayName: 'Loop', uniqueId: LOOP_BOX.toUpperCase(), locationEmailAddress: LOOP_BOX } });
    ms.addEvent('oid-a', { subject: 'By attendee', start: at(start + HOUR), end: at(start + 2 * HOUR), attendees: [{ emailAddress: { address: LOOP_BOX }, type: 'required' }] });
    await read();
    await until(() => record(ada, LOOP)?.length === 1 && !record(ada, HH));
    expect(record(ada, LOOP)!.map(i => [i.subject, i.online])).toEqual([['By attendee', false]]);
    // So it is in nobody's way.
    expect((await book(olga, LOOP, { start: iso(start), end: iso(start + HOUR) })).status).toBe(201);
  });

  it('are told to no guest, on the socket or over HTTP', async () => {
    outlook('oid-a', LOOP_BOX, slot(2), slot(3));
    await read();
    await until(() => record(ada, LOOP)?.length === 1);
    const guest = await guestOf(olga, 'Gina');
    expect(guest.mirror.confirmed.table('booking').size).toBe(0);
    outlook('oid-a', HH_BOX, slot(4), slot(5));
    await read();
    await until(() => record(ada, HH)?.length === 1);
    expect(guest.mirror.confirmed.table('booking').size).toBe(0);
    for (const path of [`/api/rooms/${LOOP}/bookings`, '/api/bookings']) expect(await guest.http('GET', path)).toEqual({ status: 403, json: { code: 'not_allowed' } });
    expect(await book(guest, LOOP, { start: iso(slot(6)), end: iso(slot(7)), subject: 'x', attendees: [] })).toEqual({ status: 403, json: { code: 'not_allowed' } });
    guest.close();
    await olga.http('DELETE', `/api/guests/${guest.memberId}`);
  });

  it('show at most ten per room and the next seven days, and go when the owners switch the calendar off', async () => {
    for (let i = 0; i < 12; i++) outlook('oid-a', LOOP_BOX, slot(2 + i * 2), slot(3 + i * 2), { subject: `No ${i}` });
    outlook('oid-a', LOOP_BOX, slot(8 * 24), slot(8 * 24 + 1), { subject: 'Next week' });
    await read();
    await until(() => record(ben, LOOP)?.length === 10);
    expect(record(ben, LOOP)!.map(i => i.subject)).toEqual(Array.from({ length: 10 }, (_, i) => `No ${i}`));
    expect((await ben.http('GET', `/api/rooms/${LOOP}/bookings`)).json.bookings).toHaveLength(12);
    await olga.http('POST', '/api/admin/settings', { teamsCalendar: false });
    await until(() => ben.mirror.confirmed.table('booking').size === 0);
    // Switched off, nothing that was read stays: not on a page, and not in the memory of the server.
    expect((server.teams!.bookings as any).byUser.size).toBe(0);
    expect(await book(ada, LOOP, { start: iso(slot(40)), end: iso(slot(41)) })).toEqual({ status: 409, json: { code: 'switched_off' } });
    ms.state.calls.length = 0;
    await read();
    expect(ms.state.calls.filter(c => c.path === '/me/calendarView')).toEqual([]);
    await olga.http('POST', '/api/admin/settings', { teamsCalendar: true });
    await until(() => record(ben, LOOP)?.length === 10);
  });

  it('name their room in the calendar of the person, and a room that is no longer linked has none', async () => {
    const day = Math.floor(Date.now() / (24 * HOUR)) * 24 * HOUR + 24 * HOUR;
    outlook('oid-a', HH_BOX, day + 9 * HOUR, day + 10 * HOUR);
    ms.addEvent('oid-a', { subject: 'Lunch', start: at(day + 12 * HOUR), end: at(day + 13 * HOUR) });
    await read();
    const calendar = await ada.http('GET', `/api/teams/calendar?from=${iso(day)}&to=${iso(day + 24 * HOUR)}`);
    expect(calendar.json.events.map((e: any) => [e.subject, e.roomAreaId])).toEqual([['Planning', HH], ['Lunch', null]]);
    await until(() => record(ada, HH)?.length === 1);
    await olga.http('POST', '/api/admin/rooms', { rooms: [{ areaId: HH, mailbox: null }] });
    await until(() => !record(ada, HH) && ada.mirror.confirmed.get('space', 'main')!.bookableRooms.join() === `${LOOP}`);
    await olga.http('POST', '/api/admin/rooms', { rooms: [{ areaId: HH, mailbox: HH_BOX }] });
    await until(() => record(ada, HH)?.length === 1);
  });
});

describe('a room mailbox that got a new main address', () => {
  beforeEach(() => { wipe(); });
  const NEW_BOX = 'konfi-hh@rooms.example.test';
  const relink = (rooms: unknown) => olga.http('POST', '/api/admin/rooms', { rooms });
  // The tests after these look for the first event created: what was booked here is not among what they see.
  afterAll(async () => { await relink([{ areaId: HH, mailbox: HH_BOX, aliases: [] }]); wipe(); ms.state.calls.length = 0; });

  it('finds the room by every address: meetings made before name the old one, new ones the new one', async () => {
    expect((await relink([{ areaId: HH, mailbox: NEW_BOX, aliases: [HH_BOX] }])).status).toBe(200);
    const start = slot(2);
    // Made before the change, with the old address; and one made since, with the new one.
    outlook('oid-a', HH_BOX, start, start + HOUR, { subject: 'Before' });
    outlook('oid-a', NEW_BOX, start + 2 * HOUR, start + 3 * HOUR, { subject: 'After' });
    // An old one that names the room as its location only, by its old address: in the calendar of the person, no booking.
    ms.addEvent('oid-a', { subject: 'Only the place', start: at(start + 4 * HOUR), end: at(start + 5 * HOUR), location: { displayName: 'HH', uniqueId: HH_BOX.toUpperCase(), locationEmailAddress: HH_BOX } });
    await read();
    await until(() => record(ben, HH)?.length === 2);
    expect(record(ben, HH)!.map(i => i.subject)).toEqual(['Before', 'After']);
    const day = await ada.http('GET', `/api/teams/calendar?from=${iso(start - HOUR)}&to=${iso(start + 6 * HOUR)}`);
    expect(day.json.events.map((e: any) => [e.subject, e.roomAreaId])).toEqual([['Before', HH], ['After', HH], ['Only the place', HH]]);
    // The old booking is in the way of a new one at its time.
    expect(await book(olga, HH, { start: iso(start), end: iso(start + HOUR) })).toMatchObject({ status: 409, json: { code: 'room_taken' } });
  });

  it('books with the new main address and asks Microsoft about that one only', async () => {
    expect((await relink([{ areaId: HH, mailbox: NEW_BOX, aliases: [HH_BOX] }])).status).toBe(200);
    const start = slot(30);
    ms.state.calls.length = 0;
    expect((await book(ada, HH, { start: iso(start), end: iso(start + HOUR), subject: 'Neu' })).status).toBe(201);
    expect(ms.state.calls.find(c => c.path === '/me/calendar/getSchedule')).toMatchObject({ body: { schedules: [NEW_BOX] } });
    const sent = ms.state.calls.find(c => c.path === '/me/events' && c.method === 'POST')!;
    expect(sent.body.location).toMatchObject({ locationEmailAddress: NEW_BOX });
    expect(sent.body.attendees.filter((a: any) => a.type === 'resource')).toEqual([{ emailAddress: { address: NEW_BOX, name: 'Konferenzraum Nord' }, type: 'resource' }]);
    expect(JSON.stringify(sent.body)).not.toContain(HH_BOX);
    // Read back from the calendar it is that room's booking, as made here.
    await read();
    await until(() => !!record(ben, HH)?.some(i => i.subject === 'Neu' && i.createdHere));
  });

  it('takes the better answer when an entry names the room under both addresses', async () => {
    expect((await relink([{ areaId: HH, mailbox: NEW_BOX, aliases: [HH_BOX] }])).status).toBe(200);
    const linked = server.rooms.byMailbox();
    const entry = (old: string, now: string) => ({ attendees: [{ emailAddress: { address: HH_BOX }, type: 'resource', status: { response: old } }, { emailAddress: { address: NEW_BOX }, type: 'resource', status: { response: now } }] });
    expect(server.teams!.bookings.roomAnswers(entry('declined', 'accepted'), linked).get(HH)).toBe('accepted');
    expect(server.teams!.bookings.roomAnswers(entry('accepted', 'declined'), linked).get(HH)).toBe('accepted');
    expect(server.teams!.bookings.roomAnswers(entry('declined', 'none'), linked).get(HH)).toBe('pending');
    expect(server.teams!.bookings.roomAnswers(entry('declined', 'declined'), linked).get(HH)).toBe('declined');
  });
});

describe('the meeting of a room while a booking runs', () => {
  const inLoop = async (c: TestClient, x: number, y: number) => {
    // Someone in the way stops a walk: then the rest of it is walked again.
    for (let tries = 0; ; tries++) { try { await c.walkTo(x, y); break; } catch (err) { if (tries === 5) throw err; await sleep(150); } }
    await until(() => server.runtime.placeOf(c.memberId)?.key === `room:${LOOP}`);
  };
  const meeting = (c: TestClient) => c.http('POST', '/api/teams/meeting');

  it('is the booked meeting for its organiser and for who is invited, and the room\'s own meeting for everyone else', async () => {
    wipe();
    const now = Date.now(), end = iso(Math.floor((now + 25 * MINUTE) / 1000) * 1000);
    // Olga organises, Ada and Fay are invited: Fay under her mail address, which is not the name she signs in with.
    const event = outlook('oid-o', LOOP_BOX, now - 5 * MINUTE, now + 25 * MINUTE, { subject: 'Weekly', attendees: [{ emailAddress: { address: LOOP_BOX }, type: 'resource' }, { emailAddress: { address: 'ada@example.test' }, type: 'required' }, { emailAddress: { address: FAY_MAIL }, type: 'required' }] });
    await read();
    const guest = await guestOf(olga, 'Gina');
    // Let in: a guest who waits at the door stands in no room.
    await olga.result(olga.act('guest.admit', { memberId: guest.memberId }));
    await until(() => guest.me.waiting === false);
    // All at once: the room lies a long walk from the lobby.
    await Promise.all([inLoop(ada, ...CEDAR.at(2, 1)), inLoop(olga, ...CEDAR.at(3, 1)), inLoop(fay, ...CEDAR.at(1, 1)), inLoop(ben, ...CEDAR.at(1, 0)), inLoop(dev, ...CEDAR.at(4, 0)), inLoop(guest, ...CEDAR.at(4, 1))]);
    const theirs = { status: 200, json: { url: event.onlineMeeting.joinUrl, scope: 'room', id: LOOP, created: false, booking: { subject: 'Weekly', end } } };
    for (const invited of [ada, olga, fay]) {
      const got = await meeting(invited);
      expect(got).toMatchObject(theirs);
      expect(got.json.booked).toBeUndefined();
      // Under the name the office carries it by in `inMeeting` while Microsoft reports them inside: their page knows it again after they walk out.
      expect(got.json.booking.ref).toBe(refOf(event.onlineMeeting.joinUrl));
    }
    // Asked about the room, each is told whether the booking is theirs to walk into. The record everyone is sent does not say.
    const told = async (c: TestClient) => (await c.http('GET', `/api/rooms/${LOOP}/bookings`)).json.bookings.map((x: any) => x.invited);
    expect([await told(ada), await told(olga), await told(fay), await told(ben)]).toEqual([[true], [true], [true], [false]]);
    expect(JSON.stringify(record(ben, LOOP))).not.toContain('invited');
    // No meeting was made at Microsoft for them.
    expect(ms.state.calls.filter(c => c.path === '/me/onlineMeetings')).toEqual([]);
    // Ben is a member and not invited, Dev did not sign in with Microsoft: nobody has opened the
    // room's own meeting yet, and neither of them can. Neither is handed the booked one instead.
    for (const other of [ben, dev]) expect(await meeting(other)).toEqual({ status: 409, json: expect.objectContaining({ code: 'connect_required' }) });
    // A guest who was let in stands in the room as well: nothing of the booking reaches them, on any way.
    expect(await meeting(guest)).toEqual({ status: 409, json: expect.objectContaining({ code: 'connect_required' }) });
    // Someone who is connected and not invited opens the room's own meeting, the way it is without a booking.
    const cleo = await (await ms.signIn(server.base, { oid: 'oid-c', name: 'Cleo', preferred_username: 'cleo@example.test' })).connect();
    await inLoop(cleo, ...CEDAR.at(0, 1));
    const own = await meeting(cleo);
    expect(own).toMatchObject({ status: 200, json: { created: true, booked: true, bookedMeeting: { subject: 'Weekly', end } } });
    expect(own.json.url).not.toBe(event.onlineMeeting.joinUrl);
    expect(own.json.booking).toBeUndefined();
    // The others who are not invited get that meeting: a member is told what runs, a guest only that something does.
    for (const other of [ben, dev]) expect((await meeting(other)).json).toEqual({ url: own.json.url, scope: 'room', id: LOOP, zone: 'Cedar', created: false, booked: true, bookedMeeting: { subject: 'Weekly', end } });
    const forGuest = await meeting(guest);
    expect(forGuest.json).toEqual({ url: own.json.url, scope: 'room', id: LOOP, zone: 'Cedar', created: false, booked: true });
    expect(JSON.stringify(forGuest.json) + JSON.stringify([...guest.mirror.confirmed.table('booking').values()])).not.toMatch(/Weekly|Olga|booked-/);
    // The invited still get theirs.
    expect((await meeting(ada)).json.url).toBe(event.onlineMeeting.joinUrl);

    // Back to a meeting after walking out of its room: only for who Microsoft reports inside it. A guest is told nothing.
    const rejoin = (c: TestClient, body: unknown) => c.http('POST', '/api/teams/meeting/rejoin', body);
    expect(await rejoin(cleo, { meeting: `room:${LOOP}` })).toEqual({ status: 409, json: expect.objectContaining({ code: 'not_inside' }) });
    server.runtime.setInMeeting(cleo.memberId, `room:${LOOP}`);
    try {
      expect(await rejoin(cleo, { meeting: `room:${LOOP}` })).toEqual({ status: 200, json: { url: own.json.url } });
      expect(await rejoin(ben, { meeting: `room:${LOOP}` })).toEqual({ status: 409, json: expect.objectContaining({ code: 'not_inside' }) });
      expect(await rejoin(cleo, { meeting: `room:${BOARD}` })).toEqual({ status: 409, json: expect.objectContaining({ code: 'not_inside' }) });
      expect(await rejoin(guest, { meeting: `room:${LOOP}` })).toEqual({ status: 403, json: expect.objectContaining({ code: 'not_allowed' }) });
      for (const bad of [{}, { meeting: 7 }, { meeting: 'group:x' }, { meeting: 'cal:p0123456789abcde' }, { meeting: `room:${LOOP} ` }]) expect(await rejoin(cleo, bad), JSON.stringify(bad)).toEqual({ status: 400, json: expect.objectContaining({ code: 'bad_request' }) });
    } finally { server.runtime.setInMeeting(cleo.memberId, null); }

    // Over: the room has its own meeting for everyone, and the answer names no booking.
    (server.teams as any).now = () => now + 26 * MINUTE;
    const after = await meeting(ada);
    expect(after.json).toEqual({ url: own.json.url, scope: 'room', id: LOOP, zone: 'Cedar', created: false });
    (server.teams as any).now = () => Date.now();
    guest.close(); cleo.close();
    await olga.http('DELETE', `/api/guests/${guest.memberId}`);
  });

  it('hands the way back into a meeting of a calendar to who is invited or inside, and to nobody else', async () => {
    const ref = 'cal:00112233445566ff', url = 'https://teams.example.test/l/meetup-join/back-again';
    const teams = server.teams as any, before = teams.calendarMeetings;
    teams.calendarMeetings = { meetings: new Map([[ref, { ref, url, subject: 'Weekly', private: false, start: Date.now() - MINUTE, end: Date.now() + HOUR, calendars: new Set([ada.memberId]), attendees: new Set<string>(), roomAreaId: null }]]) };
    const rejoin = (c: TestClient) => c.http('POST', '/api/teams/meeting/rejoin', { meeting: ref });
    try {
      // Invited and not inside: it lies in their calendar. Not invited: refused, also when standing next to it.
      expect(await rejoin(ada)).toEqual({ status: 200, json: { url } });
      expect(await rejoin(ben)).toEqual({ status: 409, json: expect.objectContaining({ code: 'not_inside' }) });
      // Microsoft reports Ben inside: his too.
      server.runtime.setInMeeting(ben.memberId, ref);
      expect(await rejoin(ben)).toEqual({ status: 200, json: { url } });
      // Switched off: for nobody.
      expect((await olga.http('POST', '/api/admin/settings', { scheduledMeetings: false })).status).toBe(200);
      for (const c of [ada, ben]) expect(await rejoin(c)).toEqual({ status: 409, json: expect.objectContaining({ code: 'switched_off' }) });
    } finally {
      await olga.http('POST', '/api/admin/settings', { scheduledMeetings: true });
      server.runtime.setInMeeting(ben.memberId, null);
      teams.calendarMeetings = before; teams.invitedCache.clear();
    }
  });

  it('hands a private booking to the same people only, and tells nobody else what it is', async () => {
    wipe();
    const now = Date.now();
    const event = outlook('oid-o', LOOP_BOX, now - 5 * MINUTE, now + 25 * MINUTE, { subject: 'Salary talk', sensitivity: 'private', attendees: [{ emailAddress: { address: LOOP_BOX }, type: 'resource' }, { emailAddress: { address: 'ada@example.test' }, type: 'required' }] });
    await read();
    expect((await meeting(ada)).json).toMatchObject({ url: event.onlineMeeting.joinUrl, booking: { subject: '' } });
    const other = await meeting(ben);
    expect(other.json).toMatchObject({ booked: true, bookedMeeting: { subject: '' } });
    expect(other.json.url).not.toBe(event.onlineMeeting.joinUrl);
    expect(JSON.stringify(other.json)).not.toContain('Salary');
    // A booking the room declined is none: nobody is handed its meeting, and nothing is said to run.
    wipe();
    ms.state.declines.add(LOOP_BOX);
    outlook('oid-a', LOOP_BOX, now - 5 * MINUTE, now + 25 * MINUTE, { subject: 'Declined' });
    ms.state.declines.clear();
    await read();
    expect(server.teams!.bookings.running(LOOP)).toBeNull();
    const none = await meeting(ada);
    expect(none.json.booking).toBeUndefined();
    expect(none.json.booked).toBeUndefined();
  });
});

describe('booking a room from the office', () => {
  beforeEach(async () => { wipe(); ms.state.createEvent = 'ok'; await read(); });

  it('makes an Outlook event in the calendar of whoever books, with a Teams meeting, the room and the invited members', async () => {
    const start = slot(3), end = start + 90 * MINUTE;
    const made = await book(ada, HH, { start: iso(start), end: iso(end), subject: '  Roadmap\n review ', attendees: [ben.memberId, olga.memberId, ada.memberId, ben.memberId] });
    // Asked for: the room has not answered yet. Made here: it can be cancelled here.
    expect(made).toMatchObject({ status: 201, json: { ok: true, booking: { start: iso(start), end: iso(end), subject: 'Roadmap  review', organiserName: 'Ada', organiserMemberId: ada.memberId, online: true, private: false, createdHere: true, room: 'pending', allDay: false } } });
    const [event] = events('oid-a');
    expect(event).toMatchObject({
      subject: 'Roadmap  review', start: at(start), end: at(end), onlineMeeting: { joinUrl: expect.any(String) },
      location: { displayName: 'Konferenzraum Nord', locationEmailAddress: HH_BOX },
    });
    const sent = ms.state.calls.find(c => c.path === '/me/events' && c.method === 'POST')!;
    expect(sent.oid).toBe('oid-a');
    expect(sent.body).toMatchObject({ isOnlineMeeting: true, onlineMeetingProvider: 'teamsForBusiness' });
    // The mark by which the office knows its own events again.
    expect(sent.body.singleValueExtendedProperties).toEqual([{ id: OFFICE_TAG, value: `room:${HH}` }]);
    // Before it, Microsoft was asked whether the room is free then, as Ada.
    const asked = ms.state.calls.filter(c => c.path === '/me/calendar/getSchedule');
    expect(asked.at(-1)).toMatchObject({ oid: 'oid-a', body: { schedules: [HH_BOX], startTime: at(start), endTime: at(end) } });
    expect(ms.state.calls.indexOf(asked.at(-1)!)).toBeLessThan(ms.state.calls.indexOf(sent));
    expect(sent.body.attendees).toEqual([
      { emailAddress: { address: HH_BOX, name: 'Konferenzraum Nord' }, type: 'resource' },
      { emailAddress: { address: 'ben@example.test', name: 'Ben' }, type: 'required' }, { emailAddress: { address: 'olga@example.test', name: 'Olga' }, type: 'required' },
    ]);
    // One line that says where this is, and the way there.
    expect(sent.body.body.contentType).toBe('html');
    expect(sent.body.body.content).toContain('” in Hallway:');
    expect(sent.body.body.content).toContain(`href="http://office.test/?to=room:${HH}"`);
    // Every member's page has it at once, and the link is on none.
    await until(() => record(ben, HH)?.length === 1);
    expect(record(ben, HH)![0]).toEqual({ ...made.json.booking, room: expect.stringMatching(/^(pending|accepted)$/) });
    expect(JSON.stringify(made.json)).not.toMatch(/https?:|example\.test/);
    // The record says who, where and when, and not what for.
    const [line] = (await entries()).filter(e => e.action === 'booking.create');
    expect(line).toMatchObject({ actor: { memberId: ada.memberId }, target: `room ${HH}`, detail: { areaId: HH, start: iso(start), end: iso(end), invited: 2 } });
    expect(JSON.stringify(line) + JSON.stringify(logged.filter(l => l.audit === 'booking.create'))).not.toMatch(/Roadmap|https?:/);
    // Read again from the calendar it is the same booking, not a second one.
    await read();
    await until(() => record(ben, HH)?.[0]?.room === 'accepted');
    expect(record(ben, HH)).toEqual([{ ...made.json.booking, room: 'accepted' }]);
    // Known as made here by the mark on the event, not by what the server remembers: after a restart it still is.
    (server.teams!.bookings as any).madeHere.clear();
    await read();
    expect(record(ben, HH)![0].createdHere).toBe(true);
    expect(decodeURIComponent(ms.state.calls.filter(c => c.path === '/me/calendarView').at(-1)!.query)).toContain(`$expand=singleValueExtendedProperties($filter=id eq '${OFFICE_TAG}')`.replace(/ /g, '+'));
  });

  it('writes the invitation in the language of whoever books', async () => {
    await ada.http('POST', '/api/me/settings', { lang: 'de' });
    ms.state.calls.length = 0;
    expect((await book(ada, LOOP, { start: iso(slot(30)), end: iso(slot(31)), subject: '' })).status).toBe(201);
    const sent = ms.state.calls.find(c => c.path === '/me/events')!;
    expect(sent.body.subject).toBe('Cedar');
    expect(sent.body.body.content).toContain('“ in Hallway statt:');
    await ada.http('POST', '/api/me/settings', { lang: 'en' });
  });

  it('refuses what cannot be: a room that is taken, the past, more than a day, no mailbox, no connection', async () => {
    const start = slot(3), end = start + HOUR;
    expect((await book(ada, LOOP, { start: iso(start), end: iso(end), subject: 'First' })).status).toBe(201);
    const posted = () => ms.state.calls.filter(c => c.path === '/me/events').length, before = posted();
    // Taken, by a booking made here or in Outlook: the answer says when, and nothing else of the other booking.
    expect(await book(olga, LOOP, { start: iso(start + 30 * MINUTE), end: iso(end + 30 * MINUTE), subject: 'Second' })).toEqual({ status: 409, json: { code: 'room_taken', conflict: { start: iso(start), end: iso(end) } } });
    outlook('oid-o', HH_BOX, start, end);
    await read();
    expect(await book(ada, HH, { start: iso(start - 30 * MINUTE), end: iso(start + MINUTE) })).toMatchObject({ status: 409, json: { code: 'room_taken', conflict: { start: iso(start) } } });
    // Right after it is free, and another room is free at the same time.
    expect((await book(olga, LOOP, { start: iso(end), end: iso(end + HOUR) })).status).toBe(201);
    expect(await book(ada, LOOP, { start: iso(Date.now() - 10 * MINUTE), end: iso(Date.now() + HOUR) })).toEqual({ status: 400, json: { code: 'in_the_past' } });
    expect(await book(ada, LOOP, { start: iso(slot(50)), end: iso(slot(50) + BOOKING_MAX_HOURS * HOUR + MINUTE) })).toEqual({ status: 400, json: { code: 'too_long' } });
    expect((await book(ada, LOOP, { start: iso(slot(50)), end: iso(slot(50) + BOOKING_MAX_HOURS * HOUR) })).status).toBe(201);
    expect(await book(ada, BOARD, { start: iso(slot(3)), end: iso(slot(4)) })).toEqual({ status: 409, json: { code: 'room_not_linked' } });
    expect(await book(ben, HH, { start: iso(slot(6)), end: iso(slot(7)) })).toEqual({ status: 409, json: { code: 'connect_required' } });
    expect(await book(dev, HH, { start: iso(slot(6)), end: iso(slot(7)) })).toEqual({ status: 403, json: { code: 'teams_unavailable' } });
    expect(await book(ada, 9999, { start: iso(slot(6)), end: iso(slot(7)) })).toEqual({ status: 404, json: { code: 'not_found' } });
    for (const bad of [{}, { start: 'x', end: iso(slot(7)) }, { start: iso(slot(7)), end: iso(slot(6)) }, { start: iso(slot(6)), end: iso(slot(7)), subject: 5 }, { start: iso(slot(6)), end: iso(slot(7)), attendees: 'ben' }, { start: iso(slot(6)), end: iso(slot(7)), attendees: ['nobody'] }]) {
      expect(await book(ada, HH, bad), JSON.stringify(bad)).toEqual({ status: 400, json: { code: 'bad_request' } });
    }
    // Someone the office has no address of cannot be invited, and the answer says who.
    expect(await book(ada, HH, { start: iso(slot(6)), end: iso(slot(7)), attendees: [dev.memberId] })).toEqual({ status: 400, json: { code: 'no_address', memberId: dev.memberId } });
    // Microsoft does not take it: a code, and nothing is shown as booked.
    ms.state.createEvent = 'refused';
    expect(await book(ada, HH, { start: iso(slot(6)), end: iso(slot(7)) })).toEqual({ status: 502, json: { code: 'booking_failed' } });
    // A connection from before the office asked for the right to write calendars.
    ms.state.createEvent = 'forbidden';
    expect(await book(ada, HH, { start: iso(slot(6)), end: iso(slot(7)) })).toEqual({ status: 409, json: { code: 'reconnect_required' } });
    expect(posted() - before).toBe(4);
    expect((await ada.http('GET', `/api/rooms/${HH}/bookings`)).json.bookings).toHaveLength(1);
    ms.state.createEvent = 'ok';
    // Not further ahead than half a year.
    const far = Date.now() + BOOKING_AHEAD_DAYS * DAY;
    expect(await book(ada, HH, { start: iso(far + HOUR), end: iso(far + 2 * HOUR) })).toEqual({ status: 400, json: { code: 'too_far', days: BOOKING_AHEAD_DAYS } });
    expect((await book(ada, HH, { start: iso(far - 2 * HOUR), end: iso(far - HOUR) })).status).toBe(201);
    // Not more people than an invitation should go to at once, and not more invitations an hour than a person sends.
    expect(await book(ada, HH, { start: iso(slot(8)), end: iso(slot(9)), attendees: Array.from({ length: BOOKING_MAX_ATTENDEES + 1 }, (_, i) => `member-${i}`) })).toEqual({ status: 400, json: { code: 'too_many_attendees', max: BOOKING_MAX_ATTENDEES } });
    server.teams!.bookings.invitationsPerHour = (server.teams!.bookings as any).invitations.get(userOf(ada)).length + 2;
    expect((await book(ada, HH, { start: iso(slot(8)), end: iso(slot(9)), attendees: [ben.memberId, olga.memberId] })).status).toBe(201);
    expect(await book(ada, HH, { start: iso(slot(10)), end: iso(slot(11)), attendees: [ben.memberId] })).toEqual({ status: 429, json: { code: 'too_many_attendees', max: BOOKING_MAX_ATTENDEES } });
    // Without inviting anyone there is nothing to count.
    expect((await book(ada, HH, { start: iso(slot(10)), end: iso(slot(11)) })).status).toBe(201);
    server.teams!.bookings.invitationsPerHour = 200;
    expect(posted() - before).toBe(7);
  });

  it('asks Microsoft whether the room is free, because the office knows the calendars of its own members only', async () => {
    // Taken by someone whose calendar the office does not read: Microsoft says so, the office says when, and nothing is created.
    const start = slot(5), posted = () => ms.state.calls.filter(c => c.path === '/me/events').length, before = posted();
    ms.state.busy.set(HH_BOX, [{ start: start + 30 * MINUTE, end: start + 90 * MINUTE }]);
    expect(await book(ada, HH, { start: iso(start), end: iso(start + HOUR) })).toEqual({ status: 409, json: { code: 'room_taken', conflict: { start: iso(start + 30 * MINUTE), end: iso(start + 90 * MINUTE) } } });
    expect((await book(ada, HH, { start: iso(start - HOUR), end: iso(start + 30 * MINUTE) })).status).toBe(201);
    // In a month, where the office has read nothing: the same question decides.
    const later = slot(30 * 24);
    ms.state.busy.set(HH_BOX, [{ start: later, end: later + HOUR }]);
    expect(await book(ada, HH, { start: iso(later), end: iso(later + HOUR) })).toMatchObject({ status: 409, json: { code: 'room_taken', conflict: { start: iso(later) } } });
    expect((await book(ada, HH, { start: iso(later + HOUR), end: iso(later + 2 * HOUR) })).status).toBe(201);
    // Microsoft does not say: nobody knows whether someone outside the office has the room, and nothing is booked, on any day.
    const asked = () => ms.state.calls.filter(c => c.path === '/me/calendar/getSchedule').length;
    const unknown = { status: 503, json: { code: 'availability_unknown' } };
    try {
      // Refused to this member (403): no outage, and not asked a second time. Connecting again is what helps.
      ms.state.schedule = 'refused';
      let n = asked();
      expect(await book(ada, HH, { start: iso(start + 2 * HOUR), end: iso(start + 3 * HOUR) })).toEqual({ status: 409, json: { code: 'reconnect_required' } });
      expect(await book(ada, HH, { start: iso(later + 3 * HOUR), end: iso(later + 4 * HOUR) })).toEqual({ status: 409, json: { code: 'reconnect_required' } });
      expect(asked() - n).toBe(2);
      // Busy for a moment (429, "again in 30 seconds"): asked once more, after a few seconds at most, here after a moment.
      server.teams!.bookings.scheduleWaitMaxMs = 20;
      ms.state.schedule = 'throttled once'; n = asked();
      expect((await book(ada, HH, { start: iso(start + 2 * HOUR), end: iso(start + 3 * HOUR) })).status).toBe(201);
      expect(asked() - n).toBe(2);
      // Not there at all: asked twice, and then nothing is booked.
      ms.state.schedule = 'unavailable'; n = asked();
      expect(await book(ada, HH, { start: iso(start + 4 * HOUR), end: iso(start + 5 * HOUR) })).toEqual(unknown);
      expect(asked() - n).toBe(2);
      // What the office knows itself refuses before Microsoft is asked.
      expect(await book(olga, HH, { start: iso(start + 2 * HOUR), end: iso(start + 3 * HOUR) })).toMatchObject({ status: 409, json: { code: 'room_taken' } });
      expect(asked() - n).toBe(2);
    } finally { ms.state.schedule = 'ok'; ms.state.busy.clear(); server.teams!.bookings.scheduleWaitMaxMs = 3000; }
    expect(posted() - before).toBe(3);
  });

  it('tells the form what a day looks like: what the office knows, and for later days when the room is taken at Microsoft', async () => {
    const tomorrow = new Date(Date.now() + DAY), ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const noon = new Date(tomorrow.getFullYear(), tomorrow.getMonth(), tomorrow.getDate(), 12).getTime();
    const mine = (await book(ada, HH, { start: iso(noon), end: iso(noon + HOUR), subject: 'Lunch talk' })).json.booking;
    const day = (c: TestClient, d: string, more = '') => c.http('GET', `/api/rooms/${HH}/bookings?day=${d}${more}`);
    ms.state.calls.length = 0;
    expect((await day(ben, ymd(tomorrow))).json).toEqual({ areaId: HH, linked: true, day: ymd(tomorrow), known: 'office', bookings: [{ ...mine, invited: false, room: expect.stringMatching(/^(pending|accepted)$/) }], busy: [] });
    // A day the office reads costs no request to Microsoft.
    expect(ms.state.calls.filter(c => c.path === '/me/calendar/getSchedule')).toEqual([]);
    // In a month: Microsoft is asked, as whoever looks. What comes back are spans without a name.
    const month = new Date(Date.now() + 45 * DAY), nine = new Date(month.getFullYear(), month.getMonth(), month.getDate(), 9).getTime();
    ms.state.busy.set(HH_BOX, [{ start: nine, end: nine + 2 * HOUR }]);
    expect((await day(ada, ymd(month))).json).toEqual({ areaId: HH, linked: true, day: ymd(month), known: 'microsoft', bookings: [], busy: [{ start: iso(nine), end: iso(nine + 2 * HOUR), subject: null, busyOnly: true }] });
    expect(ms.state.calls.filter(c => c.path === '/me/calendar/getSchedule').map(c => [c.oid, c.body.schedules])).toEqual([['oid-a', [HH_BOX]]]);
    // The page may name its own day, in its own zone, as two moments.
    expect((await day(ada, ymd(month), `&from=${iso(nine + 3 * HOUR)}&to=${iso(nine + 20 * HOUR)}`)).json).toMatchObject({ known: 'microsoft', busy: [] });
    // Ben's Teams is not connected, and when Microsoft does not say nobody knows: the answer says so instead of "free".
    expect((await day(ben, ymd(month))).json).toMatchObject({ known: 'unknown', bookings: [], busy: [] });
    ms.state.schedule = 'refused';
    expect((await day(ada, ymd(month))).json).toMatchObject({ known: 'unknown', busy: [] });
    ms.state.schedule = 'ok'; ms.state.busy.clear();
    for (const bad of ['tomorrow', '2026-13-01x', `${ymd(month)}&from=x`, `${ymd(month)}&from=${iso(nine)}&to=${iso(nine + 3 * DAY)}`]) expect(await day(ada, bad), bad).toEqual({ status: 400, json: { code: 'bad_request' } });
    const guest = await guestOf(olga, 'Gero');
    expect(await day(guest, ymd(month))).toEqual({ status: 403, json: { code: 'not_allowed' } });
    guest.close();
    await olga.http('DELETE', `/api/guests/${guest.memberId}`);
  });

  it('invites under the mail address, and knows an organiser by it, where that is not the name someone signs in with', async () => {
    // Asked of Microsoft once, when Fay's calendar was first read, and kept with her account.
    await until(() => server.db.getUser(userOf(fay))!.mail === FAY_MAIL);
    expect(server.db.getUser(userOf(fay))!.email).toBe('fay@corp.example.test');
    ms.state.calls.length = 0;
    const start = slot(3);
    expect((await book(ada, LOOP, { start: iso(start), end: iso(start + HOUR), attendees: [fay.memberId] })).status).toBe(201);
    expect(ms.state.calls.find(c => c.path === '/me/events')!.body.attendees[1]).toEqual({ emailAddress: { address: FAY_MAIL, name: 'Fay' }, type: 'required' });
    // The invitation reached her calendar.
    expect(events('oid-f')).toHaveLength(1);
    // What she organises in Outlook names her by the mail address: the office knows it is hers.
    outlook('oid-f', HH_BOX, start, start + HOUR);
    await read();
    await until(() => record(ben, HH)?.length === 1 && record(ben, HH)![0].organiserName === 'Fay');
    expect(record(ben, HH)![0]).toMatchObject({ organiserName: 'Fay', organiserMemberId: fay.memberId });
    // And what she books here is hers to cancel.
    const hers = (await book(fay, HH, { start: iso(start + 2 * HOUR), end: iso(start + 3 * HOUR) })).json.booking as BookingItem;
    expect(hers).toMatchObject({ organiserMemberId: fay.memberId, createdHere: true });
    await read();
    expect(await fay.http('DELETE', `/api/rooms/${HH}/bookings/${hers.id}`)).toEqual({ status: 200, json: { ok: true } });
    // The address is asked for once and kept: none of this asked again.
    expect(ms.state.calls.filter(c => c.path === '/me')).toEqual([]);
    // Whose event it is, Microsoft says too (isOrganizer): that holds while the office has not learned the address.
    server.db.setMail(userOf(fay), '');
    (server.teams!.bookings as any).asked.add(userOf(fay));
    await read();
    expect((server.teams!.bookings as any).byUser.get(userOf(fay)).filter((b: any) => b.areaId === HH).map((b: any) => b.own)).toEqual([true]);
    (server.teams!.bookings as any).asked.delete(userOf(fay));
    await read();
    expect(server.db.getUser(userOf(fay))!.mail).toBe(FAY_MAIL);
  });

  it('lets two people who ask for the same hour at once have it once', async () => {
    const body = { start: iso(slot(12)), end: iso(slot(13)) };
    const both = await Promise.all([book(ada, LOOP, body), book(olga, LOOP, body)]);
    expect(both.map(r => r.status).sort()).toEqual([201, 409]);
    expect(both.find(r => r.status === 409)!.json.code).toBe('room_taken');
  });

  it('is cancelled by its organiser, or by an owner through the organiser, and by nobody else', async () => {
    const mine = (await book(ada, LOOP, { start: iso(slot(3)), end: iso(slot(4)), attendees: [olga.memberId] })).json.booking as BookingItem;
    const cancel = (c: TestClient, areaId: number, id: string) => c.http('DELETE', `/api/rooms/${areaId}/bookings/${id}`);
    await until(() => record(ben, LOOP)?.length === 1);
    ms.state.calls.length = 0;
    expect(await cancel(ben, LOOP, mine.id)).toEqual({ status: 403, json: { code: 'not_allowed' } });
    expect(await cancel(ada, HH, mine.id)).toEqual({ status: 404, json: { code: 'not_found' } });
    expect(await cancel(ada, LOOP, 'no-such-booking')).toEqual({ status: 404, json: { code: 'not_found' } });
    expect(await cancel(ada, LOOP, mine.id)).toEqual({ status: 200, json: { ok: true } });
    // Cancelled at Microsoft as Ada: gone from her calendar, cancelled in Olga's, and gone from every page.
    expect(ms.state.calls.filter(c => /\/me\/events\/.+\/cancel$/.test(c.path)).map(c => c.oid)).toEqual(['oid-a']);
    expect(events('oid-a')).toEqual([]);
    expect(events('oid-o')).toMatchObject([{ isCancelled: true }]);
    await until(() => !record(ben, LOOP));
    await read();
    expect(record(ben, LOOP)).toBeUndefined();
    expect(await cancel(ada, LOOP, mine.id)).toEqual({ status: 404, json: { code: 'not_found' } });

    // An owner cancels Ada's booking: with Ada's connection, as Ada.
    const hers = (await book(ada, HH, { start: iso(slot(5)), end: iso(slot(6)) })).json.booking as BookingItem;
    ms.state.calls.length = 0;
    expect(await cancel(olga, HH, hers.id)).toEqual({ status: 200, json: { ok: true } });
    expect(ms.state.calls.filter(c => /cancel$/.test(c.path)).map(c => c.oid)).toEqual(['oid-a']);
    const lines = (await entries()).filter(e => e.action === 'booking.cancel');
    expect(lines.slice(0, 2).map(e => [e.actor.memberId, e.target, e.detail.own])).toEqual([[olga.memberId, `room ${HH}`, false], [ada.memberId, `room ${LOOP}`, true]]);

    // A booking whose organiser the office has no connection of: only they can cancel it. Here Ben
    // organised it in Outlook, and the office knows it from Ada's copy.
    wipe();
    outlook('oid-b', LOOP_BOX, slot(8), slot(9), { attendees: [{ emailAddress: { address: LOOP_BOX }, type: 'resource' }, { emailAddress: { address: 'ada@example.test' }, type: 'required' }] });
    await read();
    await until(() => record(ada, LOOP)?.length === 1);
    const bens = record(ada, LOOP)![0];
    expect(bens).toMatchObject({ organiserName: 'Ben', organiserMemberId: ben.memberId });
    expect(await cancel(olga, LOOP, bens.id)).toEqual({ status: 409, json: { code: 'organiser_only' } });
    expect(await cancel(ben, LOOP, bens.id)).toEqual({ status: 409, json: { code: 'connect_required' } });
    expect(await cancel(ada, LOOP, bens.id)).toEqual({ status: 403, json: { code: 'not_allowed' } });
    expect(record(ada, LOOP)).toHaveLength(1);
  });

  it('never cancels or changes what was made in Outlook, whoever asks', async () => {
    const cancel = (c: TestClient, areaId: number, id: string) => c.http('DELETE', `/api/rooms/${areaId}/bookings/${id}`);
    // Ada made this one in Outlook. The office reads her calendar and could cancel it as her: it does not.
    const event = outlook('oid-a', LOOP_BOX, slot(3), slot(4));
    await read();
    await until(() => record(ben, LOOP)?.length === 1 && record(ben, LOOP)![0].start === iso(slot(3)) && record(ben, LOOP)![0].organiserMemberId === ada.memberId);
    const item = record(ben, LOOP)![0];
    expect(item).toMatchObject({ organiserMemberId: ada.memberId, createdHere: false });
    ms.state.calls.length = 0;
    const cancelled = (await entries()).filter(e => e.action === 'booking.cancel').length;
    expect(await cancel(ada, LOOP, item.id)).toEqual({ status: 409, json: { code: 'made_in_outlook' } });
    expect(await cancel(olga, LOOP, item.id)).toEqual({ status: 409, json: { code: 'made_in_outlook' } });
    expect(await cancel(ben, LOOP, item.id)).toEqual({ status: 403, json: { code: 'not_allowed' } });
    // Nothing was asked of Microsoft, and the event is as it was.
    expect(ms.state.calls.filter(c => c.method !== 'GET' && /^\/me\/events|\/cancel$|getSchedule$/.test(c.path)).map(c => `${c.path} ${c.oid}`)).toEqual([]);
    expect(events('oid-a')).toEqual([event]);
    expect((await entries()).filter(e => e.action === 'booking.cancel')).toHaveLength(cancelled);
    // One made here, next to it, is cancelled as before.
    const here = (await book(ada, HH, { start: iso(slot(3)), end: iso(slot(4)) })).json.booking as BookingItem;
    expect(await cancel(olga, HH, here.id)).toEqual({ status: 200, json: { ok: true } });
  });

  it('is limited per member', async () => {
    const small = await startServer(ms.settings({ teamsConsent: 'organisation', teams: { graphUrl: ms.graphUrl, pollMs: 3600000 }, rateLimits: { ...DEFAULT_RATE_LIMITS, booking: 2, availability: 1 } }));
    try {
      const cleo = await ms.signIn(small.base, { oid: 'oid-c', name: 'Cleo', preferred_username: 'cleo@example.test' });
      const body = { start: iso(slot(3)), end: iso(slot(4)) };
      expect((await book(cleo, LOOP, body)).json.code).toBe('room_not_linked');
      expect((await book(cleo, LOOP, body)).json.code).toBe('room_not_linked');
      expect(await book(cleo, LOOP, body)).toMatchObject({ status: 429, json: { code: 'rate_limited' } });
      // Reading is not counted.
      expect((await cleo.http('GET', '/api/bookings')).status).toBe(200);
      // Looking at a day the office has not read is, on its own: each look is a request to Microsoft.
      const far = new Date(Date.now() + 40 * DAY).toISOString().slice(0, 10), near = new Date(Date.now() + DAY).toISOString().slice(0, 10);
      expect((await cleo.http('GET', `/api/rooms/${LOOP}/bookings?day=${far}`)).status).toBe(200);
      expect(await cleo.http('GET', `/api/rooms/${LOOP}/bookings?day=${far}`)).toMatchObject({ status: 429, json: { code: 'rate_limited' } });
      expect((await cleo.http('GET', `/api/rooms/${LOOP}/bookings?day=${near}`)).status).toBe(200);
    } finally { await small.close(); }
  });
});

describe('what the room answers', () => {
  beforeEach(async () => { wipe(); ms.state.roomAnswer = 'auto'; await read(); });

  it('is asked for until the room accepts, and a room that declines is told to the organiser and blocks nobody', async () => {
    ms.state.roomAnswer = 'none';
    const start = slot(3);
    const made = (await book(ada, HH, { start: iso(start), end: iso(start + HOUR), subject: 'Review' })).json.booking as BookingItem;
    expect(made.room).toBe('pending');
    await read();
    await until(() => record(ben, HH)?.length === 1);
    expect(record(ben, HH)).toMatchObject([{ id: made.id, room: 'pending' }]);
    // While the answer is open the room is not free for someone else.
    expect(await book(olga, HH, { start: iso(start), end: iso(start + HOUR) })).toMatchObject({ status: 409, json: { code: 'room_taken' } });
    ms.answerRoom(events('oid-a')[0].iCalUId, HH_BOX, 'accepted');
    await read();
    await until(() => record(ben, HH)?.[0].room === 'accepted');
    expect(ada.events.filter(e => e.kind === 'notice')).toEqual([]);

    // The room says no after all (someone at Exchange was faster): Ada is told once, by a code her page makes the sentence from.
    ms.answerRoom(events('oid-a')[0].iCalUId, HH_BOX, 'declined');
    await read();
    await until(() => record(ben, HH)?.[0].room === 'declined');
    await ada.result(ada.act('social.wave', { memberId: olga.memberId }));
    await until(() => ada.events.some(e => e.kind === 'notice'));
    expect(ada.events.filter(e => e.kind === 'notice')).toMatchObject([{ code: 'booking_declined', params: { room: 'Konferenzraum Nord', areaId: HH } }]);
    expect(olga.events.filter(e => e.kind === 'notice')).toEqual([]);
    await read();
    expect(ada.events.filter(e => e.kind === 'notice')).toHaveLength(1);
    // Declined is not booked: someone else gets the hour, and the declined one stays on the list, marked.
    const theirs = await book(olga, HH, { start: iso(start), end: iso(start + HOUR), subject: 'Instead' });
    expect(theirs.status).toBe(201);
    await read();
    await until(() => record(ben, HH)?.length === 2);
    expect(record(ben, HH)!.map(i => [i.subject, i.room]).sort()).toEqual([['Instead', 'pending'], ['Review', 'declined']]);
  });

  it('is looked for by itself a little after a booking was made', async () => {
    const quick = await startServer(ms.settings({ teamsConsent: 'organisation', ownerEmails: ['olga@example.test'], teams: { graphUrl: ms.graphUrl, pollMs: 3600000, bookingsPollMs: 3600000, roomAnswerMs: [150, 400] } }));
    try {
      const owner = await (await ms.signIn(quick.base, OLGA)).connect();
      expect((await owner.http('POST', '/api/admin/rooms', { rooms: [{ areaId: BOARD, mailbox: 'board@rooms.example.test' }] })).status).toBe(200);
      ms.state.roomAnswer = 'none';
      const made = await book(owner, BOARD, { start: iso(slot(3)), end: iso(slot(4)) });
      expect(made.json.booking.room).toBe('pending');
      const mine = events('oid-o')[0];
      await sleep(60);
      expect(record(owner, BOARD)).toMatchObject([{ room: 'pending' }]);
      ms.answerRoom(mine.iCalUId, 'board@rooms.example.test', 'accepted');
      // Nobody asks for a read: the office looks again by itself.
      await until(() => record(owner, BOARD)?.[0].room === 'accepted');
      owner.close();
    } finally { await quick.close(); ms.state.roomAnswer = 'auto'; }
  });
});

describe('a booking for a day the office does not read yet', () => {
  // An office of its own: what it looks at again by itself comes after moments here, not after seconds and minutes.
  const BOX = 'board@rooms.example.test';
  let far: Awaited<ReturnType<typeof startServer>>, owner: TestClient, other: TestClient;
  const known = (id: string) => far.teams!.bookings.ofRoom(BOARD).find(b => b.id === id);
  const looks = (event: any) => ms.state.calls.filter(c => c.method === 'GET' && c.path === `/me/events/${event.id}`);
  /** Every look the office planned has been taken, and Microsoft has answered each. */
  let asking = 0;
  const looked = () => until(() => (far.teams!.bookings as any).timers.size === 0 && asking === 0);
  const posted = () => ms.state.calls.filter(c => c.path === '/me/events' && c.method === 'POST').length;
  beforeAll(async () => {
    far = await startServer(ms.settings({ teamsConsent: 'organisation', ownerEmails: ['olga@example.test'], teams: { graphUrl: ms.graphUrl, pollMs: 3600000, bookingsPollMs: 3600000, roomAnswerMs: [40, 80] }, rateLimits: { ...DEFAULT_RATE_LIMITS, booking: 500, availability: 500 } }));
    far.teams!.bookings.roomAnswerLastMs = 160;
    const hooks = (far.teams!.bookings as any).hooks, graph = hooks.graph;
    hooks.graph = async (...args: unknown[]) => { asking++; try { return await graph(...args); } finally { asking--; } };
    owner = await (await ms.signIn(far.base, OLGA)).connect();
    other = await (await ms.signIn(far.base, ADA)).connect();
    expect((await owner.http('POST', '/api/admin/rooms', { rooms: [{ areaId: BOARD, mailbox: BOX }] })).status).toBe(200);
  });
  const reset = () => { ms.state.scheduleLagMs = 0; ms.state.now = () => Date.now(); ms.state.roomAnswersAtRead = 0; ms.state.roomAnswer = 'auto'; ms.state.declines.clear(); ms.state.busy.clear(); };
  beforeEach(async () => { await looked(); wipe(); reset(); ms.state.calls.length = 0; });
  afterAll(async () => { reset(); owner?.close(); other?.close(); await far?.close(); });

  it('is never made twice from here, however long Microsoft takes to show the first as busy', async () => {
    // Exchange shows a new event in free and busy only after most of a minute.
    ms.state.scheduleLagMs = 45000;
    const start = slot(12 * 24), body = { start: iso(start), end: iso(start + HOUR) };
    expect((await book(owner, BOARD, body)).status).toBe(201);
    // Two seconds later Microsoft still calls the room free. The office knows what it made itself.
    const taken = { status: 409, json: { code: 'room_taken', conflict: { start: iso(start), end: iso(start + HOUR) } } };
    expect(await book(owner, BOARD, body)).toEqual(taken);
    expect(await book(other, BOARD, body)).toEqual(taken);
    expect(await book(other, BOARD, { start: iso(start + 30 * MINUTE), end: iso(start + 2 * HOUR) })).toEqual(taken);
    // Two at once, for another hour of that day: one of them.
    const next = { start: iso(start + 3 * HOUR), end: iso(start + 4 * HOUR) };
    expect((await Promise.all([book(owner, BOARD, next), book(other, BOARD, next)])).map(r => r.status).sort()).toEqual([201, 409]);
    expect(posted()).toBe(2);
    expect(events('oid-o').length + events('oid-a').length).toBe(2);
    // The hour right after is free.
    expect((await book(other, BOARD, { start: iso(start + HOUR), end: iso(start + 2 * HOUR) })).status).toBe(201);
    // The stand-in does what Exchange did: once it has caught up, it refuses by itself, also for an office that remembers nothing.
    await looked();
    (far.teams!.bookings as any).byUser.clear(); (far.teams!.bookings as any).far.clear();
    ms.state.now = () => Date.now() + 60000;
    expect(await book(other, BOARD, body)).toEqual(taken);
    expect(posted()).toBe(3);
  });

  it('stops being in the way when the room declined it or it was cancelled in Outlook, which the office asks before it refuses', async () => {
    ms.state.scheduleLagMs = 45000;
    const start = slot(13 * 24), body = { start: iso(start), end: iso(start + HOUR) };
    const first = (await book(owner, BOARD, body)).json.booking as BookingItem;
    await looked();
    const [event] = events('oid-o');
    ms.state.calls.length = 0;
    expect((await book(other, BOARD, body)).json.code).toBe('room_taken');
    // Asked of Microsoft as the organiser of what is in the way, by the id of the event.
    expect(looks(event).map(c => c.oid)).toEqual(['oid-o']);
    // The room said no to it since: it takes nothing, and stays known as declined.
    ms.answerRoom(event.iCalUId, BOX, 'declined');
    const second = await book(other, BOARD, body);
    expect(second.status).toBe(201);
    expect(known(first.id)?.room).toBe('declined');
    await until(() => owner.events.some(e => e.kind === 'notice'));
    expect(owner.events.filter(e => e.kind === 'notice')).toMatchObject([{ code: 'booking_declined', params: { room: 'Willow', areaId: BOARD } }]);
    // Deleted in Outlook, where the office made no change: the next who asks gets the hour.
    await looked();
    ms.state.events.set('oid-a', []);
    expect((await book(owner, BOARD, body)).status).toBe(201);
    expect(known(second.json.booking.id)).toBeUndefined();
    // When Microsoft does not say whether it is still there, it stays in the way.
    await looked();
    owner.events.length = 0;
    const third = far.teams!.bookings.ofRoom(BOARD).find(b => b.start === start && b.room !== 'declined')!;
    const graph = (far.teams!.bookings as any).hooks.graph;
    (far.teams!.bookings as any).hooks.graph = (userId: string, method: string, path: string, ...rest: unknown[]) => (method === 'GET' && path.startsWith('/me/events/') ? Promise.resolve({ status: 503, json: {} }) : graph(userId, method, path, ...rest));
    try { expect((await book(other, BOARD, body)).json.code).toBe('room_taken'); } finally { (far.teams!.bookings as any).hooks.graph = graph; }
    expect(known(third.id)?.room).toBe('accepted');
  });

  it('learns what the room answered from the event itself, which no read of the next days shows', async () => {
    // The room answers at the second look.
    ms.state.roomAnswersAtRead = 2;
    const start = slot(14 * 24);
    const made = (await book(owner, BOARD, { start: iso(start), end: iso(start + HOUR) })).json.booking as BookingItem;
    expect(made.room).toBe('pending');
    const [event] = events('oid-o');
    await until(() => known(made.id)?.room === 'accepted');
    // Read by its id, as its organiser, with what the office asks of every event.
    expect(looks(event).map(c => c.oid)).toEqual(['oid-o', 'oid-o']);
    const asked = new URLSearchParams(looks(event)[0].query);
    expect(asked.get('$select')).toContain('attendees');
    expect(asked.get('$expand')).toBe(`singleValueExtendedProperties($filter=id eq '${OFFICE_TAG}')`);
    expect((await other.http('GET', `/api/rooms/${BOARD}/bookings`)).json.bookings.filter((b: any) => b.id === made.id)).toMatchObject([{ room: 'accepted', createdHere: true }]);
    // Answered: nothing more is asked.
    await looked();
    expect(looks(event)).toHaveLength(2);
    // A read of the calendars keeps it, with the answer.
    await far.teams!.bookings.refreshAll();
    expect(known(made.id)?.room).toBe('accepted');
    expect(owner.events.filter(e => e.kind === 'notice')).toEqual([]);
  });

  it('is looked at once more after a while when the room is slow, and then left as asked for', async () => {
    const start = slot(15 * 24);
    // The room answers at the third look, which is the last one.
    ms.state.roomAnswersAtRead = 3;
    const slow = (await book(owner, BOARD, { start: iso(start), end: iso(start + HOUR) })).json.booking as BookingItem;
    await until(() => known(slow.id)?.room === 'accepted');
    expect(looks(events('oid-o')[0])).toHaveLength(3);
    // A room that does not answer at all: three looks, and no more.
    ms.state.roomAnswersAtRead = 99;
    const open = (await book(owner, BOARD, { start: iso(start + 2 * HOUR), end: iso(start + 3 * HOUR) })).json.booking as BookingItem;
    await looked();
    expect(looks(events('oid-o')[1])).toHaveLength(3);
    expect(known(open.id)?.room).toBe('pending');
    // Within the days the office reads, the regular read does that: two looks.
    ms.state.calls.length = 0;
    expect((await book(owner, BOARD, { start: iso(slot(5)), end: iso(slot(6)) })).status).toBe(201);
    await looked();
    expect(looks(events('oid-o')[2])).toHaveLength(2);
  });

  it('tells its organiser when the room declined', async () => {
    owner.events.length = 0;
    ms.state.declines.add(BOX);
    ms.state.roomAnswersAtRead = 1;
    const start = slot(16 * 24);
    const made = (await book(owner, BOARD, { start: iso(start), end: iso(start + HOUR) })).json.booking as BookingItem;
    expect(made.room).toBe('pending');
    await until(() => known(made.id)?.room === 'declined');
    await until(() => owner.events.some(e => e.kind === 'notice'));
    expect(owner.events.filter(e => e.kind === 'notice')).toMatchObject([{ code: 'booking_declined', params: { room: 'Willow', areaId: BOARD } }]);
    // With when it was and what about, and that it was booked here: the page offers another room for the same time.
    expect((owner.events.find(e => e.kind === 'notice') as unknown as { params: unknown }).params).toEqual({ room: 'Willow', areaId: BOARD, start, end: start + HOUR, subject: made.subject, madeHere: true });
    expect(other.events.filter(e => e.kind === 'notice')).toEqual([]);
    await looked();
    expect(owner.events.filter(e => e.kind === 'notice')).toHaveLength(1);
  });

  it('is shown once in the form of its day: not again as a block without a name', async () => {
    const date = new Date(Date.now() + 20 * DAY), ymd = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    const nine = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 9).getTime();
    const day = async () => (await other.http('GET', `/api/rooms/${BOARD}/bookings?day=${ymd}`)).json;
    // Asked for with a fraction of a second, as a script does. Microsoft keeps whole seconds, and so does the office.
    const made = (await book(owner, BOARD, { start: iso(nine + 400), end: iso(nine + HOUR + 400), subject: 'Named' })).json.booking as BookingItem;
    expect(made).toMatchObject({ start: iso(nine), end: iso(nine + HOUR) });
    await until(() => known(made.id)?.room === 'accepted');
    // Somebody else's, which the office does not know, and one that only begins inside the booking.
    ms.state.busy.set(BOX, [{ start: nine + 2 * HOUR, end: nine + 3 * HOUR }, { start: nine + 30 * MINUTE, end: nine + 90 * MINUTE }, { start: nine + 15 * MINUTE, end: nine + 45 * MINUTE }]);
    const block = (from: number, to: number) => ({ start: iso(from), end: iso(to), subject: null, busyOnly: true });
    const seen = await day();
    // Microsoft names the booking as busy too.
    expect(ms.state.calls.filter(c => c.path === '/me/calendar/getSchedule').at(-1)!.oid).toBe('oid-a');
    expect(seen).toMatchObject({ known: 'microsoft', bookings: [{ id: made.id, subject: 'Named' }] });
    expect(seen.bookings).toHaveLength(1);
    expect(seen.busy).toEqual([block(nine + 30 * MINUTE, nine + 90 * MINUTE), block(nine + 2 * HOUR, nine + 3 * HOUR)]);
    // One the room declined took nothing: a block at its time is somebody else's, and is shown.
    ms.state.busy.clear();
    ms.answerRoom(events('oid-o')[0].iCalUId, BOX, 'declined');
    ms.state.busy.set(BOX, [{ start: nine, end: nine + HOUR }]);
    // The office learns of the answer when somebody asks for that hour.
    expect((await book(other, BOARD, { start: iso(nine), end: iso(nine + HOUR) })).json.code).toBe('room_taken');
    expect(await day()).toMatchObject({ bookings: [{ id: made.id, room: 'declined' }], busy: [block(nine, nine + HOUR)] });
  });
});

describe('what was booked here, when Microsoft or the office falters', () => {
  const BOX = 'attic@rooms.example.test', BOARD_ROOMS = { rooms: [{ areaId: BOARD, mailbox: BOX }] };
  const settings = (more: Record<string, unknown> = {}) => ms.settings({ teamsConsent: 'organisation', ownerEmails: ['olga@example.test'], teams: { graphUrl: ms.graphUrl, pollMs: 3600000, bookingsPollMs: 3600000, roomAnswerMs: [] }, rateLimits: { ...DEFAULT_RATE_LIMITS, booking: 500, availability: 500 }, ...more });
  let office: Awaited<ReturnType<typeof startServer>>, owner: TestClient, other: TestClient;
  const bookings = () => office.teams!.bookings;
  const known = (id: string) => bookings().ofRoom(BOARD).find(b => b.id === id);
  const posts = () => ms.state.calls.filter(c => c.path === '/me/events' && c.method === 'POST');
  const views = (oid: string) => ms.state.calls.filter(c => c.path === '/me/calendarView' && c.oid === oid);
  const userId = (c: TestClient) => office.db.member(c.memberId)!.user_id;
  const reset = () => { ms.state.createEvent = 'ok'; ms.state.schedule = 'ok'; ms.state.scheduleLagMs = 0; ms.state.calendarLagMs = 0; ms.state.calendarGate = null; ms.state.now = () => Date.now(); ms.state.calendarFails.clear(); ms.state.busy.clear(); ms.state.roomAnswer = 'auto'; };
  beforeAll(async () => {
    office = await startServer(settings());
    offices.push(office);
    owner = await (await ms.signIn(office.base, OLGA)).connect();
    other = await (await ms.signIn(office.base, ADA)).connect();
    expect((await owner.http('POST', '/api/admin/rooms', BOARD_ROOMS)).status).toBe(200);
  });
  beforeEach(async () => { reset(); wipe(); for (const id of [...((bookings() as any).far?.keys() ?? [])]) (bookings() as any).dropFar(id); await bookings().refreshAll(); ms.state.calls.length = 0; });
  afterAll(async () => { reset(); owner?.close(); other?.close(); await office?.close(); });

  it('is made once when the answer to creating the event does not arrive: looked for, asked again as the same request, and looked for again', async () => {
    const start = slot(3);
    // What the office is given to ask Microsoft with: creating an event gets longer than the ten seconds of everything else.
    const hooks = (bookings() as any).hooks, graph = hooks.graph, note = hooks.note, timeouts: unknown[] = [], notes: [string, any][] = [];
    let onPost = () => {};
    hooks.graph = (...args: unknown[]) => { if (args[1] === 'POST' && args[2] === '/me/events') { timeouts.push(args[5]); onPost(); } return graph(...args); };
    hooks.note = (action: string, fields: unknown) => { notes.push([action, fields]); note(action, fields); };
    const lookups = (from: number) => views('oid-o').filter(c => new URLSearchParams(c.query).get('startDateTime') === iso(from) && new URLSearchParams(c.query).get('$select')!.includes('transactionId'));
    bookings().ghostLookMs = [];
    try {
      // The event is made and the answer is lost. It is found in the calendar, by the mark of the office and the id of the request: nothing is sent again.
      ms.state.createEvent = 'lost once';
      const first = await book(owner, BOARD, { start: iso(start), end: iso(start + HOUR), subject: 'Once' });
      expect(first).toMatchObject({ status: 201, json: { booking: { subject: 'Once', online: true, createdHere: true } } });
      expect(posts()).toHaveLength(1);
      expect(posts()[0].body.transactionId).toMatch(/^[0-9a-f-]{36}$/);
      expect(events('oid-o')).toHaveLength(1);
      expect(lookups(start)).toHaveLength(2);
      expect(new URLSearchParams(lookups(start)[0].query).get('endDateTime')).toBe(iso(start + HOUR));
      expect(timeouts).toEqual([EVENT_TIMEOUT_MS]);
      expect(EVENT_TIMEOUT_MS).toBeGreaterThan(10000);
      // It is the event Microsoft has: cancelling it here cancels that one.
      expect((await owner.http('DELETE', `/api/rooms/${BOARD}/bookings/${first.json.booking.id}`)).status).toBe(200);
      expect(events('oid-o')).toEqual([]);

      // The request never arrived: nothing is found, and it is sent once more, as the same request.
      ms.state.createEvent = 'silent once'; ms.state.calls.length = 0;
      expect((await book(owner, BOARD, { start: iso(start + 2 * HOUR), end: iso(start + 3 * HOUR), subject: 'Twice' })).status).toBe(201);
      expect(posts()).toHaveLength(2);
      expect(posts()[1].body.transactionId).toBe(posts()[0].body.transactionId);
      expect(events('oid-o').map(e => e.subject)).toEqual(['Twice']);

      // A Graph that does not go by that id, and a calendar that does not show the first event yet:
      // the second request makes a second event. The office finds both and cancels the one too many.
      wipe();
      ms.state.transactionIds = 'ignored'; ms.state.createEvent = 'lost once'; ms.state.calendarLagMs = 600000; ms.state.calls.length = 0;
      onPost = () => { if (timeouts.length % 2 === 0) ms.state.calendarLagMs = 0; };
      timeouts.length = 0; notes.length = 0;
      const third = await book(owner, BOARD, { start: iso(start + 4 * HOUR), end: iso(start + 5 * HOUR), subject: 'Thrice' });
      onPost = () => {};
      expect(third.status).toBe(201);
      expect(posts()).toHaveLength(2);
      expect(ms.state.calls.filter(c => /\/cancel$/.test(c.path)).map(c => c.oid)).toEqual(['oid-o']);
      expect(events('oid-o').map(e => e.subject)).toEqual(['Thrice']);
      expect(notes).toEqual([['teams.bookings.duplicate', { cancelled: true }]]);
      // The one that stayed is the booking: read again, it is the same one.
      await bookings().refreshAll();
      expect(bookings().ofRoom(BOARD).map(b => [b.id, b.graphId])).toEqual([[third.json.booking.id, events('oid-o')[0].id]]);
      ms.state.transactionIds = 'honoured';
    } finally { hooks.graph = graph; hooks.note = note; bookings().ghostLookMs = [60000, 300000]; ms.state.transactionIds = 'honoured'; }
  });

  it('takes up an event that appears after booking was said to have failed, and stops looking after two more looks', async () => {
    const hooks = (bookings() as any).hooks, note = hooks.note, notes: string[] = [];
    hooks.note = (action: string, fields: unknown) => { notes.push(action); note(action, fields); };
    const idle = () => until(() => (bookings() as any).timers.size === 0);
    const lookups = (from: number) => views('oid-o').filter(c => new URLSearchParams(c.query).get('startDateTime') === iso(from));
    bookings().ghostLookMs = [40, 80]; bookings().roomAnswerLastMs = 50;
    try {
      // Nothing answers, twice, and nothing is found, twice: booking failed, as far as anyone can tell.
      const near = slot(8), far = slot(25 * 24);
      ms.state.createEvent = 'silent';
      expect(await book(owner, BOARD, { start: iso(near), end: iso(near + HOUR), subject: 'Ghost', attendees: [other.memberId] })).toEqual({ status: 502, json: { code: 'booking_failed' } });
      expect([posts().length, lookups(near).length]).toEqual([2, 2]);
      expect(bookings().ofRoom(BOARD)).toEqual([]);
      // Microsoft made the event after all.
      const sent = posts()[0].body;
      ms.addEvent('oid-o', sent);
      await until(() => bookings().ofRoom(BOARD).length === 1);
      expect(bookings().ofRoom(BOARD)[0]).toMatchObject({ subject: 'Ghost', start: near, end: near + HOUR, createdHere: true, own: true, graphId: events('oid-o')[0].id, attendees: expect.arrayContaining(['ada@example.test']) });
      await until(() => record(other, BOARD)?.length === 1);
      expect(notes).toContain('teams.bookings.adopted');
      // The organiser, who was told it failed, is told that it is booked; nobody else is.
      await until(() => owner.events.some(e => e.kind === 'notice' && e.code === 'booking_adopted'));
      expect(owner.events.filter(e => e.kind === 'notice' && e.code === 'booking_adopted')).toMatchObject([{ params: { room: 'Willow', areaId: BOARD, start: near, end: near + HOUR, subject: 'Ghost' } }]);
      expect(other.events.filter(e => e.kind === 'notice' && e.code === 'booking_adopted')).toEqual([]);
      // Found at the first later look: there is no second.
      await idle();
      expect(lookups(near)).toHaveLength(3);
      // The same for a later day, where it is written down as well. This one appears before the second look only.
      ms.state.calls.length = 0;
      bookings().ghostLookMs = [40, 400];
      expect((await book(owner, BOARD, { start: iso(far), end: iso(far + HOUR) })).status).toBe(502);
      await until(() => lookups(far).length === 3);
      ms.addEvent('oid-o', posts()[0].body);
      await until(() => office.db.officeBookings(Date.now()).length === 1);
      // Beyond the days the record of the room carries, the notice is the only way the page hears of it.
      await until(() => owner.events.filter(e => e.kind === 'notice' && e.code === 'booking_adopted').length === 2);
      expect(owner.events.filter(e => e.kind === 'notice' && e.code === 'booking_adopted')[1]).toMatchObject({ params: { areaId: BOARD, start: far, end: far + HOUR } });
      expect(office.db.officeBookings(Date.now())).toMatchObject([{ area_id: BOARD, start_at: far, end_at: far + HOUR, graph_id: events('oid-o')[1].id }]);
      // One that never appears: two later looks, and then nothing looks any more.
      await idle();
      ms.state.calls.length = 0;
      bookings().ghostLookMs = [30, 30];
      expect((await book(owner, BOARD, { start: iso(near + 3 * HOUR), end: iso(near + 4 * HOUR) })).status).toBe(502);
      await until(() => lookups(near + 3 * HOUR).length === 4);
      await idle();
      expect(lookups(near + 3 * HOUR)).toHaveLength(4);
      // A server that stops takes its looks with it.
      expect((await book(owner, BOARD, { start: iso(near + 5 * HOUR), end: iso(near + 6 * HOUR) })).status).toBe(502);
      expect((bookings() as any).timers.size).toBe(1);
      bookings().stop();
      expect((bookings() as any).timers.size).toBe(0);
      (bookings() as any).stopped = false;
    } finally { hooks.note = note; bookings().ghostLookMs = [60000, 300000]; bookings().roomAnswerLastMs = 300000; }
  });

  it('tells an answer Microsoft will not give from one it cannot give just now, and writes the first into the log', async () => {
    const hooks = (bookings() as any).hooks, note = hooks.note, notes: [string, any][] = [];
    hooks.note = (action: string, fields: unknown) => { notes.push([action, fields]); note(action, fields); };
    const asked = () => ms.state.calls.filter(c => c.path === '/me/calendar/getSchedule').length;
    const body = { start: iso(slot(9)), end: iso(slot(10)) };
    try {
      // The address the room is linked to is no mailbox Exchange answers for: an answer that came, with an error in it.
      ms.state.schedule = 'mailbox error';
      expect(await book(owner, BOARD, body)).toEqual({ status: 409, json: { code: 'availability_refused' } });
      // Graph refuses the question itself.
      ms.state.schedule = 'bad request';
      expect(await book(owner, BOARD, body)).toEqual({ status: 409, json: { code: 'availability_refused' } });
      // Graph refuses this member.
      ms.state.schedule = 'refused';
      expect(await book(owner, BOARD, body)).toEqual({ status: 409, json: { code: 'reconnect_required' } });
      // None of them is asked twice, and each is one line for the operator: the status and Microsoft's word for it.
      expect(asked()).toBe(3);
      expect(notes).toEqual([
        ['teams.bookings.schedule_refused', { status: 200, error: 'ErrorMailRecipientNotFound' }],
        ['teams.bookings.schedule_refused', { status: 400, error: 'ErrorInvalidRequest' }],
        ['teams.bookings.schedule_refused', { status: 403, error: 'ErrorAccessDenied' }],
      ]);
      expect(JSON.stringify(notes)).not.toMatch(/@|https?:|rooms\.example/);
      // Not there just now is something else: asked twice, 503, and no such line.
      notes.length = 0;
      bookings().scheduleWaitMaxMs = 10;
      ms.state.schedule = 'unavailable';
      expect(await book(owner, BOARD, body)).toEqual({ status: 503, json: { code: 'availability_unknown' } });
      expect(asked()).toBe(5);
      expect(notes).toEqual([]);
      expect(posts()).toEqual([]);
      // The form of a later day says "unknown" for all of them.
      ms.state.schedule = 'mailbox error';
      const day = new Date(Date.now() + 30 * DAY).toISOString().slice(0, 10);
      expect((await owner.http('GET', `/api/rooms/${BOARD}/bookings?day=${day}`)).json).toMatchObject({ known: 'unknown', busy: [] });
    } finally { hooks.note = note; bookings().scheduleWaitMaxMs = 3000; }
  });

  it('answers a booking as made when the database does not take the line for it, and says so in the log', async () => {
    const hooks = (bookings() as any).hooks, note = hooks.note, notes: [string, any][] = [];
    hooks.note = (action: string, fields: unknown) => { notes.push([action, fields]); note(action, fields); };
    const save = office.db.saveOfficeBooking;
    office.db.saveOfficeBooking = () => { throw new Error('database is locked'); };
    try {
      const start = slot(26 * 24);
      const made = await book(owner, BOARD, { start: iso(start), end: iso(start + HOUR) });
      expect(made.status).toBe(201);
      expect(events('oid-o')).toHaveLength(1);
      expect(known(made.json.booking.id)).toBeDefined();
      expect(await book(other, BOARD, { start: iso(start), end: iso(start + HOUR) })).toMatchObject({ status: 409, json: { code: 'room_taken' } });
      // Once when it was made, and once more when the office learned what the room said to it.
      expect(notes.length).toBeGreaterThan(0);
      for (const line of notes) expect(line).toEqual(['teams.bookings.not_saved', { detail: 'database is locked' }]);
      expect(office.db.officeBookings(Date.now())).toEqual([]);
    } finally { hooks.note = note; office.db.saveOfficeBooking = save; }
  });

  it('tells the organiser of a later booking that the room declined it, also when the event was moved in the same breath', async () => {
    owner.events.length = 0;
    const start = slot(27 * 24), body = { start: iso(start), end: iso(start + HOUR) };
    const made = (await book(owner, BOARD, body)).json.booking as BookingItem;
    const [event] = events('oid-o');
    // Moved in Outlook, and the room says no to the new time.
    event.start = at(start + 2 * HOUR); event.end = at(start + 3 * HOUR);
    ms.answerRoom(event.iCalUId, BOX, 'declined');
    // The office learns of both when somebody asks for the old hour.
    expect((await book(other, BOARD, body)).status).toBe(201);
    expect(known(made.id)).toBeUndefined();
    expect(bookings().ofRoom(BOARD).find(b => b.graphId === event.id)).toMatchObject({ start: start + 2 * HOUR, room: 'declined' });
    await until(() => owner.events.some(e => e.kind === 'notice'));
    expect(owner.events.filter(e => e.kind === 'notice')).toMatchObject([{ code: 'booking_declined', params: { room: 'Willow', areaId: BOARD } }]);
    expect(other.events.filter(e => e.kind === 'notice')).toEqual([]);
  });

  it('forgets what someone booked for later days when their account is deleted, at once and not only at the next start', async () => {
    const cleo = await (await ms.signIn(office.base, { oid: 'oid-c', name: 'Cleo', preferred_username: 'cleo@example.test' })).connect();
    const start = slot(28 * 24), body = { start: iso(start), end: iso(start + HOUR) };
    const made = (await book(cleo, BOARD, body)).json.booking as BookingItem;
    expect(known(made.id)).toBeDefined();
    expect(office.db.officeBookings(Date.now()).map(r => r.id)).toEqual([made.id]);
    expect((await cleo.http('DELETE', '/api/me?confirm=delete')).status).toBe(200);
    expect(known(made.id)).toBeUndefined();
    expect((bookings() as any).far.size).toBe(0);
    expect(office.db.officeBookings(Date.now())).toEqual([]);
    cleo.close();
  });

  it('follows an event of a later day that was moved in Outlook, and lets go of one the room was taken out of', async () => {
    const start = slot(21 * 24), body = { start: iso(start), end: iso(start + HOUR) };
    const made = (await book(owner, BOARD, { ...body, subject: 'Moved' })).json.booking as BookingItem;
    const [event] = events('oid-o');
    // Moved in Outlook to three hours later, and made longer.
    event.start = at(start + 3 * HOUR); event.end = at(start + 5 * HOUR);
    // Whoever asks for the old hour gets it: the office reads the event before it refuses.
    expect((await book(other, BOARD, body)).status).toBe(201);
    expect(known(made.id)).toBeUndefined();
    const moved = bookings().ofRoom(BOARD).find(b => b.subject === 'Moved')!;
    expect([moved.start, moved.end, moved.createdHere, moved.room]).toEqual([start + 3 * HOUR, start + 5 * HOUR, true, 'accepted']);
    // And the hours it was moved to are taken.
    expect(await book(other, BOARD, { start: iso(start + 4 * HOUR), end: iso(start + 6 * HOUR) })).toEqual({ status: 409, json: { code: 'room_taken', conflict: { start: iso(start + 3 * HOUR), end: iso(start + 5 * HOUR) } } });
    // It is still theirs to cancel here, under the id it has now.
    expect((await other.http('DELETE', `/api/rooms/${BOARD}/bookings/${moved.id}`)).json.code).toBe('not_allowed');
    // The room is taken out of the event in Outlook: the meeting stays, the room is free.
    event.attendees = event.attendees.filter((a: any) => a.emailAddress.address !== BOX);
    expect((await book(other, BOARD, { start: iso(start + 4 * HOUR), end: iso(start + 6 * HOUR) })).status).toBe(201);
    expect(bookings().ofRoom(BOARD).some(b => b.subject === 'Moved')).toBe(false);
    expect((office.db.officeBookings(Date.now())).map(r => r.user_id)).toEqual([userId(other), userId(other)]);
  });

  it('keeps a booking for a later day through calendars that fail, a connection that ends, and a restart', async () => {
    const start = slot(22 * 24), body = { start: iso(start), end: iso(start + HOUR) };
    const made = (await book(owner, BOARD, { ...body, subject: 'Offsite', attendees: [other.memberId] })).json.booking as BookingItem;
    const taken = { status: 409, json: { code: 'room_taken', conflict: { start: iso(start), end: iso(start + HOUR) } } };
    // Written down with what it takes to know it again, and nothing of what it is about.
    expect(office.db.officeBookings(Date.now())).toEqual([{ id: made.id, key: expect.any(String), area_id: BOARD, user_id: userId(owner), graph_id: events('oid-o')[0].id, room: 'pending', start_at: start, end_at: start + HOUR }]);
    // Her calendar cannot be read, as often as it takes for the office to let go of what it read from it.
    ms.state.calendarFails.set('oid-o', { status: 503 });
    for (let n = 0; n < FAILED_READS + 1; n++) await bookings().refreshAll();
    expect((bookings() as any).byUser.has(userId(owner))).toBe(false);
    expect(known(made.id)).toMatchObject({ subject: 'Offsite', room: 'pending' });
    ms.state.calendarFails.clear();
    // Her Teams is disconnected and connected again.
    bookings().forget(userId(owner));
    expect(known(made.id)).toBeDefined();
    expect(await book(other, BOARD, body)).toEqual(taken);
    // One whose time is over, left in the database: not taken up again.
    office.db.saveOfficeBooking({ id: 'over', key: 'k|1', area_id: BOARD, user_id: userId(owner), graph_id: 'ev-none', room: 'accepted', start_at: Date.now() - 2 * HOUR, end_at: Date.now() - HOUR });
    // The server restarts on the same database.
    owner.close(); other.close();
    const dbPath = office.config.dbPath;
    await office.close();
    office = await startServer(settings({ dbPath }));
    offices[offices.length - 1] = office;
    owner = await (await ms.signIn(office.base, OLGA)).connect();
    other = await (await ms.signIn(office.base, ADA)).connect();
    expect(office.db.officeBookings(Date.now()).map(r => r.id)).toEqual([made.id]);
    // Known at once: when, where, whose, and what the room had said.
    expect(await book(other, BOARD, body)).toEqual(taken);
    // What it is about comes from the event, at the first read of her calendar: the database never held it.
    await bookings().refreshAll();
    expect(known(made.id)).toMatchObject({ id: made.id, start, end: start + HOUR, subject: 'Offsite', room: 'accepted', createdHere: true, joinUrl: expect.stringContaining('https://') });
    expect((await other.http('GET', `/api/rooms/${BOARD}/bookings`)).json.bookings).toMatchObject([{ id: made.id, subject: 'Offsite', invited: true, organiserMemberId: owner.memberId }]);
    expect(office.db.officeBookings(Date.now())).toMatchObject([{ id: made.id, room: 'accepted' }]);
    // And it is hers to cancel, which takes it out of the database too.
    expect((await owner.http('DELETE', `/api/rooms/${BOARD}/bookings/${made.id}`)).status).toBe(200);
    expect(office.db.officeBookings(Date.now())).toEqual([]);
    expect((await book(other, BOARD, body)).status).toBe(201);
  });

  it('does not lose a booking or bring back a cancelled one through a read of the calendar that began before', async () => {
    const start = slot(4), body = { start: iso(start), end: iso(start + HOUR) };
    const gate = () => { let open = () => {}; ms.state.calendarGate = new Promise<void>(r => { open = r; }); return () => { ms.state.calendarGate = null; open(); }; };
    // A read of her calendar is under way: Microsoft has looked, and has not answered yet.
    let open = gate();
    let reading = bookings().refreshUser(userId(owner));
    await until(() => views('oid-o').length === 1);
    const made = (await book(owner, BOARD, body)).json.booking as BookingItem;
    // Without the rule for what is new, so that only the order of things decides here.
    (bookings() as any).fresh.clear();
    open();
    await reading;
    // The answer that came is from before the booking: the calendar was read again, and the booking is known.
    expect(views('oid-o').length).toBeGreaterThanOrEqual(2);
    expect(known(made.id)).toMatchObject({ room: 'accepted' });
    expect(await book(other, BOARD, body)).toMatchObject({ status: 409, json: { code: 'room_taken' } });

    // The same for a cancelled one: the read that began before still shows it.
    ms.state.calls.length = 0;
    open = gate();
    reading = bookings().refreshUser(userId(owner));
    await until(() => views('oid-o').length === 1);
    expect((await owner.http('DELETE', `/api/rooms/${BOARD}/bookings/${made.id}`)).status).toBe(200);
    // Again without the rule for what was cancelled a moment ago: the read is made anew because something was written.
    (bookings() as any).cancelled.clear();
    const before = views('oid-o').length;
    open();
    await reading;
    expect(views('oid-o').length).toBeGreaterThan(before);
    expect(known(made.id)).toBeUndefined();
    await until(() => !record(other, BOARD));

    // Exchange shows a new event in a calendar only after a while: what was booked here holds for two minutes against a read without it.
    wipe();
    ms.state.calendarLagMs = 10 * 60000; ms.state.scheduleLagMs = 10 * 60000;
    const young = (await book(owner, BOARD, body)).json.booking as BookingItem;
    await bookings().refreshAll();
    expect(known(young.id)).toBeDefined();
    expect(await book(other, BOARD, body)).toMatchObject({ status: 409, json: { code: 'room_taken' } });
    // Not for longer: after that a calendar without it means it is gone.
    const clock = (office.teams as any).now;
    (office.teams as any).now = () => Date.now() + FRESH_MS + 1000;
    try {
      await bookings().refreshAll();
      expect(known(young.id)).toBeUndefined();
    } finally { (office.teams as any).now = clock; }
  });

  it('is not what an entry is that only names the room as its place: that neither takes the room nor is the meeting that runs in it', async () => {
    const now = Date.now();
    ms.addEvent('oid-a', { subject: 'Somewhere', start: at(now - 5 * MINUTE), end: at(now + 25 * MINUTE), isOnlineMeeting: true, location: { displayName: 'Willow', locationEmailAddress: BOX, uniqueId: BOX } });
    const real = outlook('oid-o', BOX, now - 10 * MINUTE, now + 20 * MINUTE, { subject: 'Booked' });
    await bookings().refreshAll();
    expect(bookings().ofRoom(BOARD).map(b => b.subject)).toEqual(['Booked']);
    // The one that started later would be the running one, were it a booking.
    expect(bookings().running(BOARD)).toMatchObject({ subject: 'Booked', joinUrl: real.onlineMeeting.joinUrl });
    wipe();
    ms.addEvent('oid-a', { subject: 'Somewhere', start: at(slot(3)), end: at(slot(4)), location: { displayName: 'Willow', locationEmailAddress: BOX } });
    await bookings().refreshAll();
    expect((await book(owner, BOARD, { start: iso(slot(3)), end: iso(slot(4)) })).status).toBe(201);
    // In the calendar of the person the entry still says which room it names.
    expect(bookings().roomsOf(events('oid-a')[0])).toEqual([BOARD]);
  });

  it('is at least five minutes long, by the seconds Microsoft keeps', async () => {
    const start = slot(6);
    const short = { status: 400, json: { code: 'too_short', minutes: BOOKING_MIN_MINUTES } };
    // Later by a fraction of a second: an event without any length, as Graph would keep it.
    expect(await book(owner, BOARD, { start: iso(start + 100), end: iso(start + 900) })).toEqual({ status: 400, json: { code: 'bad_request' } });
    expect(await book(owner, BOARD, { start: iso(start), end: iso(start + 5 * MINUTE - 1) })).toEqual(short);
    expect(await book(owner, BOARD, { start: iso(start), end: iso(start + 4 * MINUTE) })).toEqual(short);
    expect(posts()).toEqual([]);
    expect(await book(owner, BOARD, { start: iso(start + 900), end: iso(start + 5 * MINUTE + 100) })).toMatchObject({ status: 201, json: { booking: { start: iso(start), end: iso(start + 5 * MINUTE) } } });
  });

  it('counts the invitations of an hour through a connection that ends and begins again, and lets go of what is over', async () => {
    const start = slot(7), b = bookings() as any;
    bookings().invitationsPerHour = (b.invitations.get(userId(owner))?.length ?? 0) + 1;
    try {
      expect((await book(owner, BOARD, { start: iso(start), end: iso(start + HOUR), attendees: [other.memberId] })).status).toBe(201);
      // Disconnected and connected again, and the calendar switched off and on: the hour is still the hour.
      bookings().forget(userId(owner));
      bookings().clear();
      expect(await book(owner, BOARD, { start: iso(start + 2 * HOUR), end: iso(start + 3 * HOUR), attendees: [other.memberId] })).toEqual({ status: 429, json: { code: 'too_many_attendees', max: BOOKING_MAX_ATTENDEES } });
    } finally { bookings().invitationsPerHour = 200; }
    // What the office remembers of its own bookings ends with them.
    expect((await book(owner, BOARD, { start: iso(start + 2 * HOUR), end: iso(start + 3 * HOUR) })).status).toBe(201);
    expect([b.madeHere.size, b.fresh.size]).toEqual([1, 1]);
    const clock = (office.teams as any).now;
    (office.teams as any).now = () => Date.now() + 60 * DAY;
    try {
      await bookings().refreshAll();
      expect([b.madeHere.size, b.invitations.size, b.fresh.size, b.cancelled.size]).toEqual([0, 0, 0, 0]);
    } finally { (office.teams as any).now = clock; }
  });

  it('has its tests run by the package of the server, and its days counted in the zone of the office', () => {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    expect(pkg.scripts.test).toMatch(/^vitest run /);
    // Entries for whole days are days of the server's clock: the image says which, and the environment may say otherwise.
    const image = readFileSync(new URL('../../../deploy/Dockerfile', import.meta.url), 'utf8');
    expect(image.slice(image.lastIndexOf('FROM '))).toMatch(/^ENV .*\bTZ=Europe\/Berlin\b/m);
  });
});

describe('reading the calendars', () => {
  beforeEach(async () => { wipe(); ms.state.pageSize = 0; ms.state.calendarFails.clear(); (server.teams!.bookings as any).fails.clear(); await read(); logged.length = 0; });
  const reads = (oid: string) => ms.state.calls.filter(c => c.path === '/me/calendarView' && c.oid === oid);

  it('follows the pages Microsoft hands a long calendar out in', async () => {
    for (let i = 0; i < 5; i++) outlook('oid-a', LOOP_BOX, slot(2 + i * 2), slot(3 + i * 2), { subject: `No ${i}` });
    ms.state.pageSize = 2;
    ms.state.calls.length = 0;
    await read();
    await until(() => record(ben, LOOP)?.length === 5);
    expect(record(ben, LOOP)!.map(i => i.subject)).toEqual(['No 0', 'No 1', 'No 2', 'No 3', 'No 4']);
    expect(reads('oid-a').map(c => new URLSearchParams(c.query).get('$skip'))).toEqual([null, '2', '4']);
  });

  it('keeps what it knew when a calendar does not answer once, says so in one line, and lets go after three times', async () => {
    outlook('oid-a', LOOP_BOX, slot(2), slot(3));
    await read();
    await until(() => record(ben, LOOP)?.length === 1);
    expect(logLines('teams.bookings.read_failed')).toEqual([]);
    ms.state.calendarFails.set('oid-a', { status: 503 });
    for (let n = 1; n < FAILED_READS; n++) {
      await read();
      // Not read is not empty.
      expect(record(ben, LOOP)).toHaveLength(1);
      expect(logLines('teams.bookings.read_failed')).toHaveLength(n);
    }
    expect(logLines('teams.bookings.read_failed')[0]).toMatchObject({ failed: 1, statuses: '503: 1', noLongerShown: 0 });
    expect(logLines('teams.bookings.read_failed')[0].calendars).toBeGreaterThanOrEqual(3);
    expect(JSON.stringify(logLines('teams.bookings.read_failed'))).not.toMatch(/example\.test|oid-/);
    // The third failure in a row: nobody knows any more whether it still holds.
    await read();
    await until(() => !record(ben, LOOP));
    expect(logLines('teams.bookings.read_failed').at(-1)).toMatchObject({ failed: 1, noLongerShown: 1 });
    // A line of the operator's log, not of the record owners read.
    expect((await entries()).some(e => e.action.startsWith('teams.bookings'))).toBe(false);
    ms.state.calendarFails.clear();
    await read();
    await until(() => record(ben, LOOP)?.length === 1);
    // A calendar that answers its first page and not its second was not read either: half of it does not replace the whole.
    for (let i = 1; i < 5; i++) outlook('oid-a', LOOP_BOX, slot(2 + i * 2), slot(3 + i * 2));
    await read();
    await until(() => record(ben, LOOP)?.length === 5);
    ms.state.pageSize = 2;
    ms.state.calendarFails.set('oid-a', { status: 500, page: 1 });
    await read();
    expect(record(ben, LOOP)).toHaveLength(5);
  });

  it('takes an entry for whole days as its days, not as hours of another zone', async () => {
    const tomorrow = new Date(Date.now() + DAY), next = new Date(Date.now() + 2 * DAY);
    const date = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    // Graph gives midnight to midnight for such an entry, whatever zone was asked for.
    ms.addEvent('oid-a', { subject: 'Offsite', isAllDay: true, start: { dateTime: `${date(tomorrow)}T00:00:00.0000000`, timeZone: 'UTC' }, end: { dateTime: `${date(next)}T00:00:00.0000000`, timeZone: 'UTC' }, attendees: [{ emailAddress: { address: HH_BOX }, type: 'resource' }] });
    await read();
    await until(() => record(ben, HH)?.length === 1);
    const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).toISOString();
    expect(record(ben, HH)![0]).toMatchObject({ subject: 'Offsite', allDay: true, start: midnight(tomorrow), end: midnight(next) });
    // The room is taken for that day.
    const noon = new Date(tomorrow.getFullYear(), tomorrow.getMonth(), tomorrow.getDate(), 12).getTime();
    expect(await book(olga, HH, { start: iso(noon), end: iso(noon + HOUR) })).toMatchObject({ status: 409, json: { code: 'room_taken' } });
  });
});
