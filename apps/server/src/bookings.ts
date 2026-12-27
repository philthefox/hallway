/**
 * The bookings of rooms.
 *
 * A room of the floor plan can be linked to a room mailbox at Exchange (rooms.ts). Whoever invites
 * that mailbox to a meeting, in Outlook, in Teams or from the office, has booked the room. The
 * office needs no permission of its own to see that: it reads the calendars of the members whose
 * Teams is connected, with their own delegated access (today and the next seven days), and picks
 * the entries that name a linked room mailbox among their locations or as an attendee. The same
 * meeting seen in several calendars is one booking. What members are told is when, the subject,
 * who organises it, whether it has a Teams meeting and what the room answered. The join link and
 * the addresses of who is invited stay here: the link is handed to the organiser and to the
 * invited who stand in the room while the booking runs (teams.ts, `meeting`).
 *
 * So the office knows a booking only when its organiser or one of its attendees is a connected
 * member. Whether a room is free beyond that, Microsoft is asked each time (`getSchedule`, with the
 * access of whoever asks): before every booking, and for the days the office has not read. That
 * answer comes on top of what the office knows, never instead of it: Exchange takes some seconds
 * before a new event shows as busy, so what was booked here a moment ago is known here only.
 *
 * Booking from the office creates an ordinary Outlook event in the organiser's own calendar
 * (delegated Calendars.ReadWrite) with the room as its location and resource attendee, and marks
 * it as made here (`OFFICE_TAG`). Cancelling cancels that event, as the organiser, and only an
 * event that carries the mark: what was made in Outlook is never changed from the office.
 */
import { createHash, randomUUID } from 'node:crypto';
import type { BookingItem } from '@vo/shared';
import type { Config } from './config.ts';
import { shownName, type Db, type UserRow } from './db.ts';
import { withoutLinks } from './meeting-events.ts';
import type { Rooms } from './rooms.ts';
import type { SpaceRuntime } from './runtime.ts';
import { TEAMS_ENTITY_ID } from './notify.ts';
import { TeamsError } from './teams-error.ts';

/** How far ahead the calendars are read, and bookings are shown. */
export const BOOKING_DAYS = 7;
/** How far ahead a room can be booked from the office. */
export const BOOKING_AHEAD_DAYS = 180;
/** How many bookings of a room every page is given. */
export const BOOKINGS_SHOWN = 10;
/** A booking made from the office is at most this long (the shortest: `BOOKING_MIN_MINUTES` of the shared package, which the page reads too). */
export const BOOKING_MAX_HOURS = 24;
/** How long Microsoft is given to create the event of a booking: with a Teams meeting that takes longer than other requests. */
export const EVENT_TIMEOUT_MS = 30000;
/**
 * How long what was just booked or cancelled here holds against what a calendar says: Exchange
 * needs a moment before a read shows a new event, or no longer shows a cancelled one.
 */
export const FRESH_MS = 120000;
/**
 * When Microsoft never answered whether it made the event of a booking, the office looks for that
 * event again after this long, and takes it up as a booking when it has appeared after all.
 */
export const GHOST_LOOK_MS = [60000, 300000];
/** How long the office waits at most before it asks Microsoft a second time whether a room is free. */
export const SCHEDULE_WAIT_MAX_MS = 3000;
/** How many members one booking invites at most, and how many invitations one member sends through the office in an hour. */
export const BOOKING_MAX_ATTENDEES = 30;
export const INVITATIONS_PER_HOUR = 200;
/** After this many reads in a row that failed, what was read from that calendar before is no longer shown. */
export const FAILED_READS = 3;
/** How many pages of one calendar are followed in one read. */
const PAGES = 10;
/**
 * The mark of an event the office made: a named extended property of the event (a single value,
 * in the public-strings set, under a name of the office's own). Written when the event is created
 * and asked for by exactly this id when calendars are read. It lies on the organiser's copy only.
 */
/** How long after a booking the office looks at it again, to learn what the room mailbox answered. */
export const ROOM_ANSWER_MS = [20000, 90000];
/**
 * A booking for a day the office does not read yet is looked at once more after this long, when
 * the room has still not answered. After that it stays as asked for until its day is read.
 */
export const ROOM_ANSWER_LAST_MS = 300000;
export const OFFICE_TAG = 'String {00020329-0000-0000-C000-000000000046} Name VirtualOfficeBooking';
const DAY = 86400000;

export type RoomAnswer = 'pending' | 'accepted' | 'declined';
const RANK: Record<RoomAnswer | 'none', number> = { none: 0, declined: 1, pending: 2, accepted: 3 };

/** A booking as the office knows it. `start` and `end` in milliseconds. */
export interface Booking {
  id: string; areaId: number; start: number; end: number; subject: string; organiserName: string; organiserEmail: string;
  joinUrl: string | null;
  /** Whose calendar it was read from, and the id of the event there. When that is the organiser's (`own`), the office can cancel it as them. */
  userId: string; graphId: string; own: boolean;
  /** The same for every copy of the meeting, in whoever's calendar: what copies are recognised by. */
  key: string;
  /** The addresses of the organiser and of everyone invited, lower case. Never told to a page: who is among them gets the link. */
  attendees: string[];
  /** Marked private or confidential by its organiser. */
  private: boolean;
  /** Carries the mark of the office (`OFFICE_TAG`), or was made here since the server started. */
  createdHere: boolean;
  room: RoomAnswer;
  allDay: boolean;
}

export interface BookingHooks {
  graph(userId: string, method: string, path: string, body?: unknown, headers?: Record<string, string>, timeoutMs?: number): Promise<{ status: number; json: any; sent?: boolean; retryAfter?: number }>;
  connected(): string[];
  isConnected(userId: string): boolean;
  note(action: string, fields: Record<string, unknown>): void;
  now(): number;
  /** The room declined a booking that was not declined when the office last looked. */
  declined?(b: Booking): void;
  /** A booking whose organiser was told that it failed was found at Microsoft and taken up. Not called for one that was answered as made. */
  adopted?(b: Booking): void;
  /**
   * What a member's calendar said, entry by entry as Graph gave them (null: it could not be read),
   * for the meetings of calendars (calendar-meetings.ts), so that no calendar is read twice.
   */
  calendar?(userId: string, events: any[] | null): void;
  /** A round of reading the calendars is over. */
  calendarsRead?(): void;
}

const FIELDS = 'id,iCalUId,subject,start,end,isAllDay,isCancelled,isOrganizer,sensitivity,onlineMeeting,location,locations,attendees,organizer';
const EXPAND = `singleValueExtendedProperties($filter=id eq '${OFFICE_TAG}')`;
const UTC = { prefer: 'outlook.timezone="UTC"' };
const utc = (v: any): number => Date.parse(`${String(v?.dateTime ?? '').slice(0, 19)}Z`);
/**
 * The beginning of the day an all-day entry names. Such an entry has no hour and no zone: Graph
 * gives midnight of its days, whatever zone was asked for. The office takes the day as the one of
 * its own clock (TZ of the server).
 */
const localDay = (v: any): number => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v?.dateTime ?? ''));
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime() : NaN;
};
const address = (v: unknown): string => (typeof v === 'string' && v.includes('@') ? v.trim().toLowerCase() : '');
const safeUrl = (v: unknown): string | null => { try { return typeof v === 'string' && new URL(v).protocol === 'https:' ? v : null; } catch { return null; } };
const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const graphTime = (ms: number) => ({ dateTime: new Date(ms).toISOString().slice(0, 19), timeZone: 'UTC' });
/** A moment as Graph keeps it: whole seconds. */
const second = (ms: number) => Math.floor(ms / 1000) * 1000;
/** The addresses a member is written to and named by at Microsoft: the name they sign in with, and their mail address where that differs. */
export const addressesOf = (user: { email: string; mail?: string }): string[] => [...new Set([address(user.email), address(user.mail)].filter(Boolean))];

export class Bookings {
  /** What was last read from each connected member's calendar. */
  private byUser = new Map<string, Booking[]>();
  /** One booking of a room is made at a time, so that two requests for the same hour cannot both pass the check. */
  private making = new Map<number, Promise<unknown>>();
  private reading = new Map<string, Promise<number>>();
  /** Reads in a row that failed, per member. */
  private fails = new Map<string, number>();
  /** Whose mail address Microsoft was asked for since the server started. */
  private asked = new Set<string>();
  /** The bookings made from here, by `key`, with when they end: known as made here whoever's copy is read. Those that are over are let go. */
  private madeHere = new Map<string, number>();
  /**
   * The bookings made from here for a day the calendars are not read for yet, by their id. No read
   * shows them, so no read, no failed read and no connection that ends takes them away: they are
   * kept in the database too (`office_bookings`) and are here again after a restart. One leaves
   * when its day is read, when it is cancelled, found gone or over.
   */
  private far = new Map<string, Booking>();
  /** Of those, the ones taken from the database of which only when and where is known: the rest is read from the event at the next occasion. */
  private bare = new Set<string>();
  /** Counts what was booked or cancelled here in each member's calendar: a read that began before is not the last word. */
  private written = new Map<string, number>();
  /** What was booked here a moment ago, by id, and what was cancelled here a moment ago, by `key`, with when. */
  private fresh = new Map<string, number>();
  private cancelled = new Map<string, number>();
  /** What the room had answered to each booking when the office last looked: a change to `declined` is told once. */
  private answers = new Map<string, RoomAnswer>();
  /** When each member sent invitations through the office, one entry per invitation. */
  private invitations = new Map<string, number[]>();
  invitationsPerHour = INVITATIONS_PER_HOUR;
  roomAnswerLastMs = ROOM_ANSWER_LAST_MS;
  scheduleWaitMaxMs = SCHEDULE_WAIT_MAX_MS;
  ghostLookMs = GHOST_LOOK_MS;
  private timers = new Set<NodeJS.Timeout>();
  private stopped = false;

  private loaded = false;

  constructor(private config: Config, private db: Db, private runtime: SpaceRuntime, private rooms: Rooms, private hooks: BookingHooks) {}

  /**
   * Takes up what was booked here for later days before the server last stopped, or before the
   * calendar was switched off. The database holds who, where, when and what the room said. The
   * subject and who is invited are read from the event again.
   */
  private load(): void {
    if (this.loaded) return;
    this.loaded = true;
    for (const row of this.db.officeBookings(this.hooks.now())) {
      const user = this.db.getUser(row.user_id);
      if (!user) { this.db.deleteOfficeBooking(row.id); continue; }
      const mine = addressesOf(user);
      this.far.set(row.id, {
        id: row.id, key: row.key, areaId: row.area_id, userId: row.user_id, graphId: row.graph_id, start: row.start_at, end: row.end_at,
        room: row.room === 'accepted' || row.room === 'declined' ? row.room : 'pending',
        subject: '', private: false, allDay: false, organiserName: shownName(user), organiserEmail: mine.at(-1) ?? '', attendees: mine, joinUrl: null, own: true, createdHere: true,
      });
      this.bare.add(row.id);
      this.madeHere.set(row.key, row.end_at);
    }
  }

  private on(): boolean { return this.runtime.switchOn('teamsCalendar'); }
  /**
   * Rooms a scheduled meeting holds while it runs (meeting-walks.ts), as bookings: shown as taken,
   * in the way of a booking, and the meeting's link for who is invited. In any room, linked or not,
   * whatever `teamsCalendar` says, since they come from elsewhere.
   */
  private held: Booking[] = [];
  setHeld(list: Booking[]): void {
    if (JSON.stringify(list) === JSON.stringify(this.held)) return;
    this.held = list;
    this.publish();
  }
  /** A room held by a meeting of a calendar, not a booking. */
  isHeld(b: Booking): boolean { return this.held.includes(b); }
  /** The real bookings of a room from now on: no held one among them. */
  realOfRoom(areaId: number): Booking[] {
    const now = this.hooks.now();
    return this.on() ? this.all().filter(b => b.areaId === areaId && b.end > now && b.room !== 'declined') : [];
  }
  /**
   * What is known and what is held. A real booking always comes first: a held room yields to one
   * that runs in it, so that its organiser and the invited keep their meeting and their button.
   */
  private known_(): Booking[] {
    const real = this.on() ? this.all() : [], now = this.hooks.now();
    const held = this.held.filter(h => !real.some(r => r.areaId === h.areaId && r.room !== 'declined' && r.start <= now && now < r.end && r.start < h.end));
    return [...real, ...held].sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
  }
  stop(): void { this.stopped = true; for (const t of this.timers) clearTimeout(t); this.timers.clear(); }

  /**
   * What each linked room answered to an entry of a calendar. The rooms are found by the addresses
   * of its attendees and of its locations. A room that is only named as the location was not
   * invited: the entry says where people meet, and `invitedOnly` leaves it out, because it has not
   * booked the room. Nothing at Exchange keeps the room for it.
   */
  roomAnswers(e: any, linked = this.rooms.byMailbox(), invitedOnly = false): Map<number, RoomAnswer> {
    const found = new Map<number, RoomAnswer>();
    if (!linked.size || !e) return found;
    for (const a of Array.isArray(e.attendees) ? e.attendees : []) {
      // A room is a resource. Outlook on some clients adds it as an ordinary attendee: the address decides.
      const id = linked.get(address(a?.emailAddress?.address));
      if (id === undefined) continue;
      const said = String(a?.status?.response ?? '').toLowerCase();
      const answer: RoomAnswer = said === 'declined' ? 'declined' : said === 'accepted' ? 'accepted' : 'pending';
      // The same room under its main and a former address: the better answer counts (accepted, then pending, then declined).
      if (RANK[answer] > RANK[found.get(id) ?? 'none']) found.set(id, answer);
    }
    if (invitedOnly) return found;
    for (const l of [e.location, ...(Array.isArray(e.locations) ? e.locations : [])]) for (const a of [address(l?.locationEmailAddress), address(l?.uniqueId)]) {
      const id = linked.get(a);
      if (id !== undefined && !found.has(id)) found.set(id, 'accepted');
    }
    return found;
  }
  /** The linked rooms an entry of a calendar is in. A room that declined the invitation is not booked by it. */
  roomsOf(e: any, linked = this.rooms.byMailbox()): number[] {
    return [...this.roomAnswers(e, linked)].filter(([, answer]) => answer !== 'declined').map(([id]) => id);
  }

  // ---- reading ------------------------------------------------------------------------------

  /** Reads every connected member's calendar anew. Never rejects. One line in the log for a run in which a calendar could not be read. */
  async refreshAll(): Promise<void> {
    if (this.on()) { this.load(); this.prune(); }
    if (!this.on() || !this.rooms.byMailbox().size) { this.publish(); return; }
    const users = this.hooks.connected();
    for (const id of [...this.byUser.keys()]) if (!users.includes(id)) { this.byUser.delete(id); this.fails.delete(id); }
    const statuses = new Map<number, number>();
    let failed = 0, dropped = 0;
    // A few at a time: an office of hundreds must not open hundreds of requests at once.
    for (let i = 0; i < users.length; i += 5) {
      for (const [n, status] of (await Promise.all(users.slice(i, i + 5).map(id => this.read(id)))).entries()) {
        if (status === 200) continue;
        failed++; statuses.set(status, (statuses.get(status) ?? 0) + 1);
        if ((this.fails.get(users[i + n]) ?? 0) === FAILED_READS) dropped++;
      }
    }
    // Which calendars is nobody's business in a log: how many, and what Microsoft answered (0: no answer at all).
    if (failed) this.hooks.note('teams.bookings.read_failed', { calendars: users.length, failed, statuses: [...statuses].map(([status, n]) => `${status}: ${n}`).join(', '), noLongerShown: dropped });
    this.publish();
    this.hooks.calendarsRead?.();
  }
  /** Whether the calendars are read here (the calendar is switched on and some room is linked): then calendar-meetings.ts reads none itself. */
  reads(): boolean { return this.on() && this.rooms.byMailbox().size > 0; }
  /** Reads one member's calendar anew: after they connected, and after they booked or cancelled. Never rejects. */
  async refreshUser(userId: string): Promise<void> {
    if (!this.on() || !this.rooms.byMailbox().size) return;
    await this.read(userId);
    this.publish();
    this.hooks.calendarsRead?.();
  }
  /**
   * Someone's Teams is no longer connected: what was read from their calendar is not kept. What
   * they booked here for later days is (nothing else would know of it when they connect again),
   * and so is how many invitations they sent this hour: connecting again is no way around that.
   */
  forget(userId: string): void {
    this.fails.delete(userId); this.asked.delete(userId);
    if (this.byUser.delete(userId)) this.publish();
  }
  /** Lets go of what is over or no longer needed: called with every round of reads. */
  private prune(): void {
    const now = this.hooks.now();
    for (const [key, end] of this.madeHere) if (end <= now) this.madeHere.delete(key);
    // Over, or of someone whose account is gone.
    for (const b of [...this.far.values()]) if (b.end <= now || !this.db.getUser(b.userId)) this.dropFar(b.id);
    for (const map of [this.fresh, this.cancelled]) for (const [k, at] of map) if (now - at >= FRESH_MS) map.delete(k);
    for (const [userId, sent] of this.invitations) {
      const left = sent.filter(at => now - at < 3600000);
      if (left.length) this.invitations.set(userId, left); else this.invitations.delete(userId);
    }
  }
  private keepFar(b: Booking): void {
    this.far.set(b.id, b);
    // The event exists at Microsoft by now: a database that does not take the line (held by a backup,
    // full) must not turn the booking into a failure. It is known until the server stops, and the log says so.
    try {
      this.db.saveOfficeBooking({ id: b.id, key: b.key, area_id: b.areaId, user_id: b.userId, graph_id: b.graphId, room: b.room, start_at: b.start, end_at: b.end });
    } catch (err) {
      this.hooks.note('teams.bookings.not_saved', { detail: withoutLinks(String((err as Error)?.message ?? err)).slice(0, 200) });
    }
  }
  /** Someone's account is being deleted: what they booked here for later days goes with it, from memory as from the database. */
  removed(userId: string): void {
    const theirs = [...this.far.values()].filter(b => b.userId === userId);
    for (const b of theirs) { this.far.delete(b.id); this.bare.delete(b.id); }
    this.invitations.delete(userId); this.written.delete(userId);
    if (theirs.length) this.publish();
  }
  private dropFar(id: string): void {
    if (this.far.delete(id)) this.db.deleteOfficeBooking(id);
    this.bare.delete(id);
  }
  /**
   * The owners switched the calendar off: nothing of any booking stays in memory. What was booked
   * here for later days stays written down in the database, and is taken up again when it is on.
   */
  clear(): void {
    this.byUser.clear(); this.fails.clear(); this.answers.clear();
    this.far.clear(); this.bare.clear(); this.madeHere.clear(); this.fresh.clear(); this.cancelled.clear(); this.loaded = false;
    this.publish();
  }

  /** The status Microsoft answered with (200: read), 0 when it did not answer. Never rejects. */
  private read(userId: string): Promise<number> {
    let running = this.reading.get(userId);
    if (!running) {
      running = this.readOnce(userId).catch(err => {
        this.hooks.note('teams.bookings.failed', { detail: withoutLinks(String((err as Error)?.message ?? err)).slice(0, 200) });
        return 0;
      }).then(status => {
        if (status === 200) this.fails.delete(userId);
        else {
          this.hooks.calendar?.(userId, null);
          // Not read is not empty: what was known stays until the calendar answers again. Not for
          // ever, though: after a few failed reads in a row nobody knows whether it still holds.
          const n = (this.fails.get(userId) ?? 0) + 1;
          this.fails.set(userId, n);
          if (n >= FAILED_READS || !this.hooks.isConnected(userId)) this.byUser.delete(userId);
        }
        return status;
      }).finally(() => this.reading.delete(userId));
      this.reading.set(userId, running);
    }
    return running;
  }

  /**
   * The mail address of a member, asked of Microsoft once: the name someone signs in with is not
   * always the address their invitations go to and their events name them by. Kept with the user.
   */
  private async identity(user: UserRow): Promise<UserRow> {
    if (user.mail || this.asked.has(user.id)) return user;
    this.asked.add(user.id);
    try {
      const r = await this.hooks.graph(user.id, 'GET', '/me?$select=mail,userPrincipalName');
      const mail = r.status === 200 ? address(r.json?.mail) || address(r.json?.userPrincipalName) : '';
      // Not answered: asked again at the next read.
      if (r.status !== 200) this.asked.delete(user.id);
      if (mail) { this.db.setMail(user.id, mail); return { ...user, mail }; }
    } catch { this.asked.delete(user.id); }
    return user;
  }

  /** The bookings an entry of a calendar is, one per linked room that is invited to it. None when it is cancelled or has no time. */
  private bookingsOf(e: any, userId: string, mine: Set<string>, linked: Map<string, number>): Booking[] {
    if (!e || e.isCancelled) return [];
    const allDay = !!e.isAllDay;
    const start = allDay ? localDay(e.start) : utc(e.start), end = allDay ? localDay(e.end) : utc(e.end);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return [];
    const organiserEmail = address(e.organizer?.emailAddress?.address);
    // Their own event: Microsoft says so, and so does the organiser's address when it is one of theirs.
    const own = e.isOrganizer === true || (!!organiserEmail && mine.has(organiserEmail));
    // Every occurrence of a series carries the same iCalUId: the start tells them apart.
    const key = `${String(e.iCalUId || e.id || '')}|${allDay ? String(e.start?.dateTime ?? '').slice(0, 10) : start}`;
    const hidden = ['private', 'confidential'].includes(String(e.sensitivity ?? '').toLowerCase());
    const tagged = (Array.isArray(e.singleValueExtendedProperties) ? e.singleValueExtendedProperties : []).some((p: any) => String(p?.id ?? '').toLowerCase() === OFFICE_TAG.toLowerCase());
    const attendees = [...new Set([organiserEmail, ...(Array.isArray(e.attendees) ? e.attendees : []).map((a: any) => address(a?.emailAddress?.address))].filter(Boolean))];
    // Only a room that was invited is booked: one that is merely named as the place is not kept by Exchange for anyone.
    return [...this.roomAnswers(e, linked, true)].map(([areaId, answer]): Booking => ({
      id: bookingId(areaId, key), areaId, start, end, key, allDay,
      // What its organiser marked as private in Outlook is shown as booked, without what for.
      subject: hidden ? '' : String(e.subject ?? '').slice(0, 200), private: hidden,
      organiserName: String(e.organizer?.emailAddress?.name ?? '').slice(0, 120), organiserEmail, attendees,
      joinUrl: safeUrl(e.onlineMeeting?.joinUrl), userId, graphId: String(e.id ?? ''), own, createdHere: own && tagged,
      // Only the organiser's copy is told what the room answered. In anyone else's the room counts as booked unless it says declined.
      room: own || answer === 'declined' ? answer : 'accepted',
    }));
  }

  private async readOnce(userId: string): Promise<number> {
    // A read that something was booked or cancelled during is not the last word: it is made again.
    for (let again = 0; ; again++) {
      const row = this.db.getUser(userId);
      if (!row || !this.hooks.isConnected(userId)) { this.byUser.delete(userId); this.hooks.calendar?.(userId, []); return 200; }
      const written = this.written.get(userId) ?? 0;
      const user = await this.identity(row), mine = new Set(addressesOf(user));
      const now = this.hooks.now(), until = now + BOOKING_DAYS * DAY, linked = this.rooms.byMailbox();
      const query = new URLSearchParams({ startDateTime: new Date(now).toISOString(), endDateTime: new Date(until).toISOString(), $orderby: 'start/dateTime', $top: '100', $select: FIELDS, $expand: EXPAND });
      const found: Booking[] = [], raw: any[] = [];
      let path: string | null = `/me/calendarView?${query}`;
      // Graph hands a long calendar out in pages. A week of one person fits into a few.
      for (let page = 0; path && page < PAGES; page++) {
        const r: { status: number; json: any } = await this.hooks.graph(userId, 'GET', path, undefined, UTC);
        if (r.status !== 200) return r.status;
        for (const e of r.json?.value ?? []) { raw.push(e); found.push(...this.bookingsOf(e, userId, mine, linked)); }
        const next: unknown = r.json?.['@odata.nextLink'];
        // Only a next page of the same Graph is followed, with the same token.
        path = typeof next === 'string' && next.startsWith(this.config.teams!.graphUrl) ? next.slice(this.config.teams!.graphUrl.length) : null;
      }
      if ((this.written.get(userId) ?? 0) !== written && again < 2) continue;
      this.hooks.calendar?.(userId, raw);
      // What was booked or cancelled here a moment ago holds against a calendar that does not show it yet.
      const at = this.hooks.now(), young = (when: number | undefined) => when !== undefined && at - when < FRESH_MS;
      const read = found.filter(b => !young(this.cancelled.get(b.key)));
      const kept = (this.byUser.get(userId) ?? []).filter(b => young(this.fresh.get(b.id)) && !read.some(x => x.id === b.id));
      this.byUser.set(userId, [...read, ...kept]);
      // A booking made here for a later day whose day is read now: from here on the calendar says what holds.
      const mineFar = [...this.far.values()].filter(b => b.userId === userId);
      for (const b of mineFar) if (b.start < until) this.dropFar(b.id);
      // One taken from the database after a restart: what it is about is read from its event, once.
      for (const b of mineFar) if (this.bare.has(b.id) && this.far.has(b.id)) await this.look(b);
      return 200;
    }
  }

  /** What is known now of a booking in its organiser's calendar, by the event it is: its id here changes when the event is moved. */
  private known(b: { userId: string; graphId: string; areaId: number }): Booking | undefined {
    const same = (x: Booking) => x.own && x.userId === b.userId && x.graphId === b.graphId && x.areaId === b.areaId;
    return [...this.far.values()].find(same) ?? (this.byUser.get(b.userId) ?? []).find(same);
  }

  /**
   * Reads one event the office made again, by its id, as its organiser: when it is, what the room
   * answered, and whether it is still there. The calendars are read for the next days only, so for
   * a booking beyond them this is the only way to learn any of it. `gone`: cancelled or deleted
   * since, or the room is no longer invited, and no longer known here. `there`: read, and what is
   * known is as the event says, also when it was moved in Outlook. `unknown`: Microsoft did not
   * say, and nothing changed. Never rejects.
   */
  private async look(b: Booking): Promise<'there' | 'gone' | 'unknown'> {
    if (!this.on() || !b.own || !b.graphId || !this.hooks.isConnected(b.userId)) return 'unknown';
    // A room that is not linked just now cannot be found in any event: that says nothing about the booking.
    if (![...this.rooms.byMailbox().values()].includes(b.areaId)) return 'unknown';
    let r: { status: number; json: any };
    try {
      r = await this.hooks.graph(b.userId, 'GET', `/me/events/${encodeURIComponent(b.graphId)}?${new URLSearchParams({ $select: FIELDS, $expand: EXPAND })}`, undefined, UTC);
    } catch { return 'unknown'; }
    const gone = r.status === 404 || (r.status === 200 && r.json?.isCancelled === true);
    if (!gone && (r.status !== 200 || typeof r.json?.id !== 'string')) return 'unknown';
    // What is known now, not what was when the question was sent: a read of the calendar may have come in between.
    const known = this.known(b);
    if (!known) return 'gone';
    const user = this.db.getUser(b.userId);
    // The event as it is now. Without this room among the invited it is no booking of it any more.
    const seen = gone || !user ? undefined : this.bookingsOf({ ...r.json, isOrganizer: true }, b.userId, new Set(addressesOf(user)), this.rooms.byMailbox()).find(x => x.areaId === b.areaId);
    if (!seen) {
      // Cancelled or deleted: every copy of the meeting goes. The room taken out: this room's booking does.
      for (const [userId, all] of this.byUser) this.byUser.set(userId, all.filter(x => (gone ? x.key !== known.key : x.id !== known.id)));
      for (const x of [...this.far.values()]) if (gone ? x.key === known.key : x.id === known.id) this.dropFar(x.id);
      this.publish();
      return 'gone';
    }
    const now = { ...seen, createdHere: true, joinUrl: seen.joinUrl ?? known.joinUrl };
    const changed = (['id', 'start', 'end', 'room', 'joinUrl', 'subject', 'private', 'allDay'] as const).some(k => now[k] !== known[k]) || now.attendees.join() !== known.attendees.join();
    this.madeHere.set(now.key, now.end);
    const moment = this.fresh.get(known.id);
    if (moment !== undefined && now.id !== known.id) { this.fresh.delete(known.id); this.fresh.set(now.id, moment); }
    // Moved in Outlook, it has another id here and is the same booking: what the room had said to it
    // goes along, so that a room that declined it in the same breath is still told to its organiser.
    const said = this.answers.get(known.id);
    if (said !== undefined && now.id !== known.id) { this.answers.delete(known.id); this.answers.set(now.id, said); }
    // Kept where its day says: with the later days, or with what the calendar of the next days shows.
    const later = now.start >= this.hooks.now() + BOOKING_DAYS * DAY;
    const others = (this.byUser.get(b.userId) ?? []).filter(x => x !== known && x.id !== now.id);
    if (this.far.has(known.id) && (!later || known.id !== now.id)) this.dropFar(known.id);
    if (later) { this.byUser.set(b.userId, others); if (changed || !this.far.has(now.id)) this.keepFar(now); else this.far.set(now.id, now); }
    else this.byUser.set(b.userId, [...others, now]);
    this.bare.delete(now.id);
    // Tells the pages, and the organiser when the room declined.
    if (changed) this.publish();
    return 'there';
  }

  /** Looks at a booking made here again after a while, when the room has not answered it yet. */
  private lookLater(made: Booking, ms: number): void {
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      if (this.stopped) return;
      const known = this.known(made);
      if (known?.room === 'pending') void this.look(known).catch(() => {});
    }, ms);
    timer.unref();
    this.timers.add(timer);
  }

  // ---- what is known ------------------------------------------------------------------------

  /** Every booking the office knows, one per meeting and room: of the copies, the organiser's own wins, because that one can be cancelled. */
  private all(): Booking[] {
    this.load();
    const best = new Map<string, Booking>();
    for (const list of [...this.byUser.values(), this.far.values()]) for (const b of list) {
      const had = best.get(b.id);
      if (!had || (b.own && !had.own) || (!had.joinUrl && b.joinUrl && b.own === had.own)) best.set(b.id, b);
    }
    // A room that is no longer linked, or linked to another mailbox since, has none of these.
    const linked = new Set(this.rooms.byMailbox().values());
    return [...best.values()].filter(b => linked.has(b.areaId)).map(b => (!b.createdHere && this.madeHere.has(b.key) ? { ...b, createdHere: true } : b)).sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
  }
  private organiserId = (email: string): string | null => (email ? this.db.memberByEmail(email)?.id ?? null : null);
  /** A booking as members see it: without the link, without who is invited, and without whose calendar it came from. */
  item(b: Booking): BookingItem {
    return {
      id: b.id, start: new Date(b.start).toISOString(), end: new Date(b.end).toISOString(), subject: b.subject, organiserName: b.organiserName, organiserMemberId: this.organiserId(b.organiserEmail),
      online: !!b.joinUrl, private: b.private, createdHere: b.createdHere, room: b.room, allDay: b.allDay,
    };
  }
  /** The bookings of a room that have not ended, soonest first. Those the room declined are among them, marked. */
  ofRoom(areaId: number): Booking[] {
    const now = this.hooks.now();
    return this.known_().filter(b => b.areaId === areaId && b.end > now);
  }
  /** The bookings of every room that touch a span of time. */
  between(from: number, to: number): Booking[] {
    return this.known_().filter(b => b.start < to && b.end > from);
  }
  /** The booking of a room that runs right now. Of two, the one that started last: the one people walk in for. One the room declined is none. */
  running(areaId: number): Booking | null {
    const now = this.hooks.now();
    return this.ofRoom(areaId).filter(b => b.room !== 'declined' && b.start <= now && now < b.end).sort((a, b) => Number(this.isHeld(a)) - Number(this.isHeld(b)) || Number(!!b.joinUrl) - Number(!!a.joinUrl) || b.start - a.start)[0] ?? null;
  }
  /**
   * Whether a booking is this member's to walk into: they organise it or are invited. Told by
   * their addresses (the name they sign in with and their mail address), and by the entry lying in
   * their own calendar, which Microsoft puts there for the invited only.
   */
  invited(b: Booking, user: UserRow): boolean {
    if ((this.byUser.get(user.id) ?? []).some(x => x.key === b.key)) return true;
    return addressesOf(user).some(a => a === b.organiserEmail || b.attendees.includes(a));
  }

  /** Tells every member's page the next bookings of each room, and an organiser that their room declined. */
  publish(): void {
    const now = this.hooks.now(), byRoom = new Map<number, BookingItem[]>(), seen = new Set<string>();
    for (const b of this.known_()) {
      seen.add(b.id);
      const before = this.answers.get(b.id);
      this.answers.set(b.id, b.room);
      if (b.room === 'declined' && before && before !== 'declined') { try { this.hooks.declined?.(b); } catch { /* nobody to tell */ } }
      if (b.end <= now || b.start >= now + BOOKING_DAYS * DAY) continue;
      const items = byRoom.get(b.areaId) ?? [];
      if (items.length < BOOKINGS_SHOWN) items.push(this.item(b));
      byRoom.set(b.areaId, items);
    }
    for (const id of [...this.answers.keys()]) if (!seen.has(id)) this.answers.delete(id);
    this.runtime.setBookings(byRoom);
  }

  // ---- whether a room is free, as Microsoft knows it ------------------------------------------

  /**
   * When a room mailbox is taken in a span of time, asked of Microsoft with the access of the
   * member who wants to know (`getSchedule`: free and busy, nothing of what the entries are).
   * Instead of the spans, why Microsoft did not say: `outage` (busy, broken or no answer: later it
   * may), `reconnect` (it refuses this member: 401 or 403), `refused` (it refuses the question or
   * the mailbox for good: another 4xx, or an error for the mailbox in an answer that came). What is
   * for good is written to the log of the operator, with the status and Microsoft's code for it.
   * `again`: when Microsoft was busy or did not answer, it is asked a second time, after as long
   * as it asked for (`Retry-After`), a few seconds at most.
   */
  private async schedule(userId: string, mailbox: string, from: number, to: number, again = false): Promise<{ start: number; end: number }[] | 'outage' | 'reconnect' | 'refused'> {
    // Microsoft's own word for an error, and nothing a mailbox or a person could be read from.
    const code = (v: unknown) => (typeof v === 'string' && /^[A-Za-z0-9_.]{1,80}$/.test(v) ? v : '');
    const never = (status: number, error: unknown): 'reconnect' | 'refused' => {
      this.hooks.note('teams.bookings.schedule_refused', { status, error: code(error) });
      return status === 401 || status === 403 ? 'reconnect' : 'refused';
    };
    for (let attempt = 0; ; attempt++) {
      let wait = 300;
      try {
        const r = await this.hooks.graph(userId, 'POST', '/me/calendar/getSchedule', { schedules: [mailbox], startTime: graphTime(from), endTime: graphTime(to), availabilityViewInterval: 15 }, UTC);
        if (r.status === 200) {
          const entries: any[] = Array.isArray(r.json?.value) ? r.json.value : [];
          const entry = entries.find(v => address(v?.scheduleId) === mailbox) ?? entries[0];
          // Answered, with an error for this mailbox (it does not exist, or is none): asking again changes nothing.
          if (entry?.error) return never(200, entry.error.responseCode);
          if (!entry || !Array.isArray(entry.scheduleItems)) return 'outage';
          return entry.scheduleItems
            .filter((i: any) => ['busy', 'oof', 'tentative'].includes(String(i?.status ?? '').toLowerCase()))
            .map((i: any) => ({ start: utc(i.start), end: utc(i.end) }))
            .filter((i: { start: number; end: number }) => Number.isFinite(i.start) && Number.isFinite(i.end) && i.end > i.start && i.start < to && i.end > from)
            .sort((a: { start: number }, b: { start: number }) => a.start - b.start);
        }
        // Refused: asking again changes nothing. A 401 without a token is the office's own: the connection is gone.
        if (r.status !== 429 && r.status < 500) return r.sent === false ? 'reconnect' : never(r.status, r.json?.error?.code);
        if (r.retryAfter) wait = r.retryAfter * 1000;
      } catch { /* no answer: as good as busy */ }
      if (!again || attempt) return 'outage';
      await new Promise(resolve => setTimeout(resolve, Math.min(wait, this.scheduleWaitMaxMs)));
    }
  }

  /**
   * A room in a span of time, for the form that books it: the bookings the office knows, and for
   * what lies beyond the days it reads, when the room is taken at Microsoft. `known` says where the
   * answer comes from: `office` (the days that are read), `microsoft` (asked just now), `unknown`
   * (beyond what is read, and Microsoft did not say).
   */
  async day(user: UserRow, areaId: number, from: number, to: number): Promise<{ bookings: Booking[]; busy: { start: number; end: number }[]; known: 'office' | 'microsoft' | 'unknown' }> {
    const bookings = this.between(from, to).filter(b => b.areaId === areaId);
    const mailbox = this.rooms.get(areaId)?.mailbox;
    if (!this.on() || !mailbox || to <= this.hooks.now() + BOOKING_DAYS * DAY) return { bookings, busy: [], known: 'office' };
    const blocks = this.hooks.isConnected(user.id) ? await this.schedule(user.id, mailbox, from, to) : null;
    if (!Array.isArray(blocks)) return { bookings, busy: [], known: 'unknown' };
    // What the office knows by name is not shown a second time as a block without one: a block that
    // is a booking listed here, or lies within one. Compared by the second, which is what Microsoft
    // keeps. One the room declined took nothing: a block at its time is somebody else's.
    const named = bookings.filter(b => b.room !== 'declined');
    return { bookings, busy: blocks.filter(k => !named.some(b => second(b.start) <= k.start && k.end <= second(b.end))), known: 'microsoft' };
  }

  // ---- booking and cancelling ---------------------------------------------------------------

  /**
   * Books a room for a member: an Outlook event in their own calendar, with a Teams meeting, the
   * room as location and resource attendee and the invited members as attendees. Refusals carry a
   * code; what they are is in the docs/architecture, "Booking a room".
   */
  book(user: UserRow, areaId: number, given: { start: number; end: number; subject: string; attendees: { name: string; email: string }[] }): Promise<Booking> {
    // Graph keeps whole seconds: the booking is known here by the times the event will carry.
    const input = { ...given, start: second(given.start), end: second(given.end) };
    // One at a time per room: the second of two requests for the same hour sees the first.
    const turn = (this.making.get(areaId) ?? Promise.resolve()).catch(() => {}).then(() => this.bookOnce(user, areaId, input));
    const tail = turn.catch(() => {}).finally(() => { if (this.making.get(areaId) === tail) this.making.delete(areaId); });
    this.making.set(areaId, tail);
    return turn;
  }

  private async bookOnce(asking: UserRow, areaId: number, input: { start: number; end: number; subject: string; attendees: { name: string; email: string }[] }): Promise<Booking> {
    const room = this.rooms.get(areaId);
    if (!room) throw new TeamsError('no such room', 404, 'not_found');
    if (!room.mailbox) throw new TeamsError('This room is not linked to a room mailbox, so it cannot be booked.', 409, 'room_not_linked');
    if (!this.hooks.isConnected(asking.id)) throw new TeamsError('Booking a room needs Microsoft Teams connected.', 409, 'connect_required');
    const now = this.hooks.now(), later = input.start >= now + BOOKING_DAYS * DAY;
    // Everything the office knows is in the way, on any day: what it read, and what was booked here
    // for a day it does not read yet. Microsoft is asked as well, below, and learns of a new event
    // only some seconds after it was made: two bookings made here must not both pass in that time.
    const clash = await this.inTheWay(areaId, input.start, input.end);
    if (clash) throw new RoomTaken(clash);
    // Every member sends a bounded number of invitations through the office in an hour.
    const sent = (this.invitations.get(asking.id) ?? []).filter(at => now - at < 3600000 && at <= now);
    if (input.attendees.length && sent.length + input.attendees.length > this.invitationsPerHour) throw new TeamsError('Too many invitations within an hour.', 429, 'too_many_attendees');
    const user = await this.identity(asking);
    // The office knows the calendars of connected members only. Whether anyone else has the room, Microsoft says.
    const busy = await this.schedule(user.id, room.mailbox, input.start, input.end, true);
    // Microsoft did not say. The office knows the calendars of its own members only: booking on
    // that alone would book over whoever else has the room. Nothing is booked, on any day. Why it
    // did not say decides what the member is told: trying again helps with the first only.
    if (busy === 'outage') throw new TeamsError('Microsoft did not say whether the room is free then.', 503, 'availability_unknown');
    if (busy === 'reconnect') throw new TeamsError('Microsoft Teams has to be connected again.', 409, 'reconnect_required');
    // For good, and not this member's to mend: the address the room is linked to is no mailbox Microsoft answers for.
    // A code of its own: the room is linked, so "not linked" would send its owners looking for something that is there.
    if (busy === 'refused') throw new TeamsError('Microsoft does not say whether this room is free: its mailbox is not one it answers for.', 409, 'availability_refused');
    if (busy.length) throw new RoomTaken(busy[0]);
    const german = (user.lang === 'de' || user.lang === 'en' ? user.lang : this.config.defaultLang) === 'de';
    const subject = input.subject || room.name;
    const event = {
      subject, start: graphTime(input.start), end: graphTime(input.end),
      isOnlineMeeting: true, onlineMeetingProvider: 'teamsForBusiness',
      location: { displayName: room.name, locationEmailAddress: room.mailbox },
      attendees: [
        { emailAddress: { address: room.mailbox, name: room.name }, type: 'resource' },
        ...input.attendees.map(a => ({ emailAddress: { address: a.email, name: a.name }, type: 'required' })),
      ],
      body: { contentType: 'html', content: this.bodyOf(room.areaId, room.name, german) },
      // The mark by which the office knows its own events again: only those can be cancelled from here.
      singleValueExtendedProperties: [{ id: OFFICE_TAG, value: `room:${areaId}` }],
      // Sent again with the same one, Microsoft answers with the event it made the first time instead of making a second.
      transactionId: randomUUID(),
    };
    // Creating an event with a Teams meeting takes Microsoft longer than other requests: it is given longer.
    const post = () => this.hooks.graph(user.id, 'POST', '/me/events', event, undefined, EVENT_TIMEOUT_MS).catch(() => null);
    const find = () => this.findMade(user.id, event.transactionId, input.start, input.end);
    const found = (list: any[] | null): { status: number; json: any; sent?: boolean } | null => (list?.length ? { status: 201, json: list[0] } : null);
    let r = await post(), unsure = false;
    // Refused with a token from memory: once more with a new one.
    if (r?.status === 401 && r.sent) r = await post();
    if (!r) {
      // No answer in time, which does not say that nothing was made. The event is looked for first,
      // and the request is sent again only when it is not there: the same request by its
      // `transactionId`, which Graph answers with the event of the first. Should Graph not go by
      // that id, a second event is the worst that comes of it, and that is looked for below.
      unsure = true;
      r = found(await find()) ?? await post() ?? found(await find());
    }
    if (!r) {
      // Asked twice, looked for twice, and nobody knows. Microsoft may still make the event: the office looks again later.
      this.ghostLater({ userId: user.id, areaId, transactionId: event.transactionId, start: input.start, end: input.end, subject, attendees: input.attendees.map(a => a.email) }, 0);
      throw FAILED();
    }
    // 401: the connection is gone. 403: it is one from before the office asked for the right to write calendars.
    if (r.status === 401 || r.status === 403) throw new TeamsError('Microsoft Teams has to be connected again.', 409, 'reconnect_required');
    if (r.status >= 300 || typeof r.json?.id !== 'string') throw FAILED();
    if (unsure) {
      // Two requests may have made two events. Any other than the one the booking is, is cancelled, as its organiser.
      for (const extra of (await find()) ?? []) {
        if (extra.id === r.json.id) continue;
        const gone = await this.hooks.graph(user.id, 'POST', `/me/events/${encodeURIComponent(extra.id)}/cancel`, { comment: '' }).catch(() => null);
        this.hooks.note('teams.bookings.duplicate', { cancelled: !!gone && (gone.status < 300 || gone.status === 404) });
      }
    }
    return this.adopt(user, areaId, input, subject, r.json, now);
  }

  /** Takes an event Microsoft made for a booking up as that booking: known at once, told to every page, and looked at again for the room's answer. */
  private adopt(user: UserRow, areaId: number, input: { start: number; end: number; attendees: { email: string }[] }, subject: string, event: any, now: number): Booking {
    const room = this.rooms.get(areaId), later = input.start >= now + BOOKING_DAYS * DAY;
    const sent = (this.invitations.get(user.id) ?? []).filter(at => now - at < 3600000 && at <= now);
    const r = { json: event };
    const key = `${String(r.json.iCalUId || r.json.id)}|${input.start}`, mine = addressesOf(user);
    const made: Booking = {
      id: bookingId(areaId, key), areaId, start: input.start, end: input.end, key, subject: subject.slice(0, 200), private: false, allDay: false,
      organiserName: shownName(user), organiserEmail: mine.at(-1) ?? '', attendees: [...new Set([...mine, ...(room?.mailbox ? [room.mailbox] : []), ...input.attendees.map(a => a.email.toLowerCase())])],
      joinUrl: safeUrl(r.json.onlineMeeting?.joinUrl), userId: user.id, graphId: r.json.id, own: true, createdHere: true,
      // Asked for, not booked: the room mailbox answers the invitation a moment later.
      room: 'pending',
    };
    this.madeHere.set(key, made.end);
    this.invitations.set(user.id, [...sent, ...input.attendees.map(() => now)]);
    // A read of this calendar that is under way began before the booking: it is made again.
    this.written.set(user.id, (this.written.get(user.id) ?? 0) + 1);
    // Known at once, before the calendar is read again: the next request for this hour is refused, and every page shows it.
    // For a day no read shows, it is kept apart and written down, so that nothing but its own end takes it away.
    if (later) this.keepFar(made);
    else {
      this.fresh.set(made.id, this.hooks.now());
      this.byUser.set(user.id, [...(this.byUser.get(user.id) ?? []).filter(b => b.id !== made.id), made]);
    }
    this.publish();
    // What the room answers is read from the event itself a little later, twice: by its id, so that
    // it is found on whatever day it lies. One the calendars do not show yet is looked at a last
    // time after some minutes, and then left as asked for.
    for (const ms of this.config.teams?.roomAnswerMs ?? ROOM_ANSWER_MS) this.lookLater(made, ms);
    if (later) this.lookLater(made, this.roomAnswerLastMs);
    return made;
  }

  /**
   * A booking Microsoft never answered: whoever asked was told that it failed. The event may
   * appear all the same. It is looked for again after a while, and once more after a longer
   * while; when it is there, it is a booking like any other, in the calendar of its organiser and
   * here. After that nothing looks any more.
   */
  private ghostLater(ghost: { userId: string; areaId: number; transactionId: string; start: number; end: number; subject: string; attendees: string[] }, n: number): void {
    const ms = this.ghostLookMs[n];
    if (ms === undefined || this.stopped) return;
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      if (this.stopped) return;
      void (async () => {
        const user = this.db.getUser(ghost.userId);
        if (!user || !this.on() || !this.hooks.isConnected(ghost.userId) || !this.rooms.get(ghost.areaId)?.mailbox) return;
        const [event] = (await this.findMade(ghost.userId, ghost.transactionId, ghost.start, ghost.end)) ?? [];
        if (this.stopped) return;
        if (!event) { this.ghostLater(ghost, n + 1); return; }
        const made = this.adopt(user, ghost.areaId, { start: ghost.start, end: ghost.end, attendees: ghost.attendees.map(email => ({ email })) }, ghost.subject, event, this.hooks.now());
        // The organiser was told it failed: their page is told otherwise, also for a day the record of the room does not carry.
        try { this.hooks.adopted?.(made); } catch { /* nobody to tell */ }
        this.hooks.note('teams.bookings.adopted', { areaId: ghost.areaId, afterSeconds: Math.round(this.ghostLookMs.slice(0, n + 1).reduce((a, b) => a + b, 0) / 1000) });
      })().catch(() => {});
    }, ms);
    timer.unref();
    this.timers.add(timer);
  }

  /**
   * The event of a booking Microsoft did not confirm, looked for in the organiser's calendar at the
   * time it was for: the one that carries the mark of the office and the id the request was sent
   * with. All of them: there is more than one only when Graph made the same request twice. Null
   * when Microsoft does not say.
   */
  private async findMade(userId: string, transactionId: string, start: number, end: number): Promise<any[] | null> {
    try {
      const query = new URLSearchParams({ startDateTime: new Date(start).toISOString(), endDateTime: new Date(end).toISOString(), $top: '100', $select: `${FIELDS},transactionId`, $expand: EXPAND });
      const r = await this.hooks.graph(userId, 'GET', `/me/calendarView?${query}`, undefined, UTC);
      if (r.status !== 200) return null;
      const tagged = (e: any) => (Array.isArray(e?.singleValueExtendedProperties) ? e.singleValueExtendedProperties : []).some((p: any) => String(p?.id ?? '').toLowerCase() === OFFICE_TAG.toLowerCase());
      return (r.json?.value ?? []).filter((e: any) => typeof e?.id === 'string' && !e.isCancelled && tagged(e) && e.transactionId === transactionId);
    } catch { return null; }
  }

  /**
   * The booking the office knows that takes a room in a span of time, if any. One the room declined
   * takes nothing. A booking made here for a day the calendars are not read for is known from when
   * it was made, and nothing would tell the office that it was cancelled in Outlook since: before
   * it refuses someone, the event is read again. Only when it is gone, or the room declined it,
   * does it stop being in the way; when Microsoft does not say, it stays.
   */
  private async inTheWay(areaId: number, start: number, end: number): Promise<Booking | null> {
    // A real booking is named before a room held by a meeting of a calendar.
    const all = this.ofRoom(areaId);
    for (const b of [...all.filter(x => !this.isHeld(x)), ...all.filter(x => this.isHeld(x))]) {
      if (b.room === 'declined' || !(b.start < end && start < b.end)) continue;
      if (this.far.has(b.id)) {
        const state = await this.look(b), known = this.known(b);
        if (state === 'gone' || !known) continue;
        // Declined since, or moved in Outlook to another time: no longer in the way.
        if (known.room === 'declined' || !(known.start < end && start < known.end)) continue;
        return known;
      }
      return b;
    }
    return null;
  }

  /** What stands in the invitation: one line that says where this is, and the way there. No sentence beyond it. */
  private bodyOf(areaId: number, roomName: string, german: boolean): string {
    const link = `${this.config.publicUrl}/?to=room:${areaId}`;
    const lines = [german
      ? `Dieser Termin findet im Raum „${esc(roomName)}“ in Hallway statt: <a href="${esc(link)}">${esc(link)}</a>`
      : `This meeting takes place in the room “${esc(roomName)}” in Hallway: <a href="${esc(link)}">${esc(link)}</a>`];
    if (this.config.teamsApp && this.config.entra) {
      // The same room inside Teams: the link form the pages and the notifications use.
      const teams = `https://teams.microsoft.com/l/entity/${encodeURIComponent(this.config.entra.clientId)}/${encodeURIComponent(TEAMS_ENTITY_ID)}?context=${encodeURIComponent(JSON.stringify({ subEntityId: `room:${areaId}` }))}`;
      lines.push(`<a href="${esc(teams)}">${german ? 'In Microsoft Teams öffnen' : 'Open in Microsoft Teams'}</a>`);
    }
    return lines.map(l => `<p>${l}</p>`).join('');
  }

  /**
   * Cancels a booking that was made from the office, as its organiser, which tells the attendees
   * and frees the room. `byOwner`: an owner of the office asks for someone else's booking. That
   * works only through the organiser's own connection: where the office does not have it, the
   * organiser has to cancel. An entry that was made in Outlook is never changed from here, whoever
   * asks: `made_in_outlook`.
   */
  async cancel(areaId: number, id: string, me: UserRow, byOwner: boolean): Promise<Booking> {
    const b = this.ofRoom(areaId).find(x => x.id === id);
    if (!b) throw new TeamsError('no such booking', 404, 'not_found');
    const mine = (b.own && b.userId === me.id) || (!!b.organiserEmail && addressesOf(me).includes(b.organiserEmail));
    if (!mine && !byOwner) throw new TeamsError('Only the organiser or an owner of the office cancels a booking.', 403, 'not_allowed');
    // The organiser's own copy says whether the office made it. Without the mark it is an entry of Outlook, and stays one.
    if (b.own && !b.createdHere) throw new TeamsError('This entry was made in Outlook. It is cancelled there.', 409, 'made_in_outlook');
    // Their own copy of the event is the one that can be cancelled: it is known when their calendar is one the office reads.
    if (!b.own || !this.hooks.isConnected(b.userId)) {
      throw mine ? new TeamsError('Cancelling a booking needs Microsoft Teams connected.', 409, 'connect_required')
        : new TeamsError('Only its organiser can cancel this booking: the office has no connection of theirs.', 409, 'organiser_only');
    }
    const r = await this.hooks.graph(b.userId, 'POST', `/me/events/${encodeURIComponent(b.graphId)}/cancel`, { comment: '' }).catch(() => { throw FAILED(); });
    if (r.status === 401 || r.status === 403) throw mine ? new TeamsError('Microsoft Teams has to be connected again.', 409, 'reconnect_required') : new TeamsError('Only its organiser can cancel this booking.', 409, 'organiser_only');
    // 404: it is gone already, which is what was wanted.
    if (r.status >= 300 && r.status !== 404) throw FAILED();
    for (const [userId, list] of this.byUser) this.byUser.set(userId, list.filter(x => x.key !== b.key));
    for (const x of [...this.far.values()]) if (x.key === b.key) this.dropFar(x.id);
    // A read that is under way, or a calendar that still shows the event for a moment, does not bring it back.
    this.cancelled.set(b.key, this.hooks.now());
    this.written.set(b.userId, (this.written.get(b.userId) ?? 0) + 1);
    this.publish();
    return b;
  }
}

/** The office's own id of a booking: stable for as long as the meeting is, and nothing of the calendar it came from can be read off it. */
const bookingId = (areaId: number, key: string): string => createHash('sha256').update(`${areaId}|${key}`).digest('base64url').slice(0, 16);
const FAILED = () => new TeamsError('Microsoft did not take the booking', 502, 'booking_failed');

/** The room is taken at that time, as far as the office or Microsoft knows. Carries when, and nothing else of the other booking. */
export class RoomTaken extends TeamsError {
  readonly conflict: { start: string; end: string };
  constructor(b: { start: number; end: number }) {
    super('The room is booked at that time.', 409, 'room_taken');
    this.conflict = { start: new Date(b.start).toISOString(), end: new Date(b.end).toISOString() };
  }
}
