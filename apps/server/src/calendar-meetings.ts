/**
 * Who is inside which Teams meeting of the members' Outlook calendars.
 *
 * The calendar of every member whose Teams is connected is read with their own delegated access
 * (Calendars.Read) every few minutes: by bookings.ts, which reads it anyway and hands every entry
 * on (`ingest`), and here only while that does not happen (the calendar switched off, no room
 * linked). Of it the entries from two hours ago to a day ahead that have a Teams join link count. The same meeting in several calendars is one, by its join link. Shortly before such a
 * meeting begins (`LEAD_MS`) the office asks Microsoft for the events of its call, exactly as for
 * the meetings it created itself (meeting-events.ts: the same subscription, certificate, pauses and
 * refusals), and lets go after it ended (and after the last person left, `OVERRUN_MS` at most).
 * Members Microsoft reports inside wear the headset and carry the meeting in `inMeeting`
 * ('cal:<id>'); people who are not members of the office are never shown.
 *
 * What the subject is, is told per member (teams.ts, the `meeting` records): only to those invited,
 * and to nobody when the entry is private or confidential. Guests are told nothing.
 *
 * Microsoft lets an application subscribe to the call events of any online meeting by its join
 * link (application permission OnlineMeetings.Read.All), but the tenant may require an application
 * access policy for the organiser, and meetings organised in another tenant may be refused. Then
 * nothing changes on the page: the refusal is written to the log once an hour (meeting-events.ts).
 *
 * Nothing of it is stored: what was read lives in memory and is gone with a restart.
 */
import { createHash } from 'node:crypto';
import { withoutLinks } from './meeting-events.ts';

/** How long before a meeting begins the office starts listening to it. */
export const LEAD_MS = 10 * 60000;
/** How long after its end a meeting someone is still inside is listened to, at most. */
export const OVERRUN_MS = 2 * 3600000;
/** Which entries count: from this long ago… */
export const BEHIND_MS = 2 * 3600000;
/** …to this far ahead. */
export const AHEAD_MS = 24 * 3600000;
/** Pages of a calendar read here, at most (of 50 entries each). */
export const PAGES = 5;
/** Reads of a calendar that failed in a row after which what it said before no longer counts. */
export const FAILED_READS = 3;
const UTC = { prefer: 'outlook.timezone="UTC"' };
const FIELDS = 'subject,start,end,isAllDay,isCancelled,sensitivity,onlineMeeting,attendees,organizer,location,locations';

export interface CalendarMeeting {
  /** The name it is watched and shown under: 'cal:' and a fingerprint of the join link. */
  ref: string;
  url: string;
  subject: string;
  /** Marked private or confidential by its organiser in any copy. */
  private: boolean;
  start: number;
  end: number;
  /** The members in whose calendar it lies. */
  calendars: Set<string>;
  /** The addresses of its organiser and of everyone invited, lower case. Never told to a page. */
  attendees: Set<string>;
  /** The room of the floor plan its location names (a linked room mailbox), if any. */
  roomAreaId: number | null;
}

interface Entry { url: string; subject: string; private: boolean; start: number; end: number; attendees: string[]; roomAreaId: number | null }

export interface CalendarHooks {
  graph(userId: string, method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<{ status: number; json: any }>;
  /** Where Graph is: only a next page there is followed. */
  graphUrl: string;
  /** The calendars are read elsewhere and handed on (`ingest`, `read`). */
  fed(): boolean;
  /** The users whose Teams is connected. */
  connected(): string[];
  /** The member of a user. */
  memberOfUser(userId: string): string | undefined;
  /** The linked room an entry of a calendar is in. */
  roomOf(e: any): number | null;
  now(): number;
  /** The owners have it on (`scheduledMeetings` and `meetingDisplay`), and the office is told by Microsoft at all. */
  on(): boolean;
  /** Microsoft grants subscriptions, as far as is known. */
  subscribing(): boolean;
  watch(ref: string, url: string): void;
  unwatch(ref: string): void;
  occupied(ref: string): boolean;
  note(action: string, fields: Record<string, unknown>): void;
  /** What is known about the meetings changed. */
  changed(): void;
}

export const refOf = (url: string): string => `cal:${createHash('sha256').update(url.trim()).digest('hex').slice(0, 16)}`;
const address = (v: unknown): string => (typeof v === 'string' ? v.trim().toLowerCase() : '');
const utc = (v: any): number => Date.parse(`${String(v?.dateTime ?? '').slice(0, 19)}Z`);
const safeUrl = (v: unknown): string | null => {
  if (typeof v !== 'string') return null;
  try { const u = new URL(v); return u.protocol === 'https:' ? v : null; } catch { return null; }
};

export class CalendarMeetings {
  /** What was last read from each calendar. A calendar that could not be read keeps what it said before. */
  private byUser = new Map<string, Entry[]>();
  private fails = new Map<string, number>();
  private watching = new Set<string>();
  /** The meetings with a join link from two hours ago to a day ahead, by `ref`. */
  readonly meetings = new Map<string, CalendarMeeting>();
  private reading: Promise<void> | null = null;

  constructor(private hooks: CalendarHooks) {}

  /** The calendars read anew, unless bookings.ts reads them. Never rejects. One line in the log for a run in which some could not be read. */
  refreshAll(): Promise<void> {
    this.reading ??= this.readAll().catch(err => this.hooks.note('teams.calendar_meetings.failed', { detail: withoutLinks(String((err as Error)?.message ?? err)).slice(0, 200) })).finally(() => { this.reading = null; });
    return this.reading;
  }

  private async readAll(): Promise<void> {
    if (!this.hooks.on()) { this.clear(); return; }
    // bookings.ts reads the calendars and hands them on: nothing to read here.
    if (this.hooks.fed()) { this.tick(); return; }
    const users = this.hooks.connected();
    const now = this.hooks.now();
    const query = new URLSearchParams({ startDateTime: new Date(now - BEHIND_MS).toISOString(), endDateTime: new Date(now + AHEAD_MS).toISOString(), $orderby: 'start/dateTime', $top: '50', $select: FIELDS });
    let failed = 0;
    for (let i = 0; i < users.length; i += 5) {
      await Promise.all(users.slice(i, i + 5).map(async userId => {
        const events: any[] = [];
        let path: string | null = `/me/calendarView?${query}`;
        for (let page = 0; path && page < PAGES; page++) {
          let r: { status: number; json: any };
          try { r = await this.hooks.graph(userId, 'GET', path, undefined, UTC); } catch { r = { status: 0, json: null }; }
          if (r.status !== 200) { failed++; this.ingest(userId, null); return; }
          if (Array.isArray(r.json?.value)) events.push(...r.json.value);
          const next: unknown = r.json?.['@odata.nextLink'];
          path = typeof next === 'string' && next.startsWith(this.hooks.graphUrl) ? next.slice(this.hooks.graphUrl.length) : null;
        }
        this.ingest(userId, events);
      }));
    }
    if (failed) this.hooks.note('teams.calendar_meetings.read_failed', { calendars: users.length, failed });
    this.read();
  }

  /**
   * What one calendar said (null: it could not be read). Not read is not empty: what it said
   * before counts until `FAILED_READS` reads in a row failed. Nothing changes until `read`.
   */
  ingest(userId: string, events: any[] | null): void {
    if (!this.hooks.on()) return;
    if (events === null) {
      const n = (this.fails.get(userId) ?? 0) + 1;
      this.fails.set(userId, n);
      if (n >= FAILED_READS) this.byUser.delete(userId);
      return;
    }
    this.fails.delete(userId);
    const now = this.hooks.now();
    this.byUser.set(userId, events.flatMap(e => this.entryOf(e)).filter(e => e.end > now - BEHIND_MS && e.start < now + AHEAD_MS));
  }

  /** A round of reading is over: the meetings are what the calendars say now. */
  read(): void {
    if (!this.hooks.on()) { this.clear(); return; }
    const users = new Set(this.hooks.connected());
    for (const id of [...this.byUser.keys()]) if (!users.has(id)) { this.byUser.delete(id); this.fails.delete(id); }
    this.merge();
    this.tick();
  }

  /** An entry of a calendar that is a Teams meeting: not cancelled, not for whole days, with a join link. */
  private entryOf(e: any): Entry[] {
    const url = safeUrl(e?.onlineMeeting?.joinUrl);
    if (!url || e.isCancelled || e.isAllDay) return [];
    const start = utc(e.start), end = utc(e.end);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return [];
    const attendees = [...new Set([address(e.organizer?.emailAddress?.address), ...(Array.isArray(e.attendees) ? e.attendees : []).map((a: any) => address(a?.emailAddress?.address))].filter(Boolean))];
    let roomAreaId: number | null = null;
    try { roomAreaId = this.hooks.roomOf(e); } catch { /* no linked room */ }
    return [{
      url, start, end, attendees, roomAreaId,
      subject: String(e.subject ?? '').slice(0, 200),
      private: ['private', 'confidential'].includes(String(e.sensitivity ?? '').toLowerCase()),
    }];
  }

  /** One meeting per join link, from every calendar it lies in. */
  private merge(): void {
    const next = new Map<string, CalendarMeeting>();
    for (const [userId, entries] of this.byUser) {
      const memberId = this.hooks.memberOfUser(userId);
      for (const e of entries) {
        const ref = refOf(e.url);
        let m = next.get(ref);
        if (!m) next.set(ref, m = { ref, url: e.url, subject: e.subject, private: e.private, start: e.start, end: e.end, calendars: new Set(), attendees: new Set(), roomAreaId: e.roomAreaId });
        if (memberId) m.calendars.add(memberId);
        for (const a of e.attendees) m.attendees.add(a);
        m.private ||= e.private;
        if (!m.subject) m.subject = e.subject;
        m.roomAreaId ??= e.roomAreaId;
      }
    }
    // One that someone is still inside after its end is kept while it is listened to, though no read shows it any more.
    const now = this.hooks.now();
    for (const [ref, m] of this.meetings) if (!next.has(ref) && this.watching.has(ref) && now < m.end + OVERRUN_MS && m.end <= now) next.set(ref, m);
    this.meetings.clear();
    for (const [ref, m] of next) this.meetings.set(ref, m);
    this.hooks.changed();
  }

  /**
   * Starts listening to what begins soon, stops for what is over. Called every minute and after
   * each read. Nothing is started while Microsoft refuses subscriptions: that refusal was said.
   */
  tick(): void {
    const now = this.hooks.now(), on = this.hooks.on();
    for (const ref of [...this.watching]) {
      const m = this.meetings.get(ref);
      const keep = on && !!m && now >= m.start - LEAD_MS && (now < m.end || (this.hooks.occupied(ref) && now < m.end + OVERRUN_MS));
      if (!keep) { this.watching.delete(ref); this.hooks.unwatch(ref); }
    }
    if (!on || !this.hooks.subscribing()) return;
    for (const m of this.meetings.values()) {
      if (this.watching.has(m.ref) || now < m.start - LEAD_MS || now >= m.end) continue;
      this.watching.add(m.ref);
      this.hooks.watch(m.ref, m.url);
    }
  }

  /** Whether the office listens to a meeting now. */
  watched(ref: string): boolean { return this.watching.has(ref); }

  /** Switched off: nothing is listened to and nothing is kept. */
  clear(): void {
    for (const ref of this.watching) this.hooks.unwatch(ref);
    this.watching.clear();
    this.byUser.clear();
    this.fails.clear();
    if (this.meetings.size) { this.meetings.clear(); this.hooks.changed(); }
  }
}
