/**
 * Microsoft Teams integration over Microsoft Graph.
 *
 * Who decides is a setting of the operator (TEAMS_CONSENT). `personal` is the default.
 * `organisation`: the organisation has decided for everyone. Each member is connected when they sign in (`autoConnect`
 * inside Teams, a silent second step of the sign-in in the browser), nobody is asked, nobody
 * disconnects for themselves, and the presence of every member is read from one place, as the
 * application (`pollAsApp`). What is used at all is switched by the owners for the whole office
 * (runtime.ts, `setSwitch`). `personal`: the rest of this comment.
 *
 * In personal mode nothing here acts for a member who has not said yes. The answer is kept per user (`teams_choice`:
 * not asked yet, on, off). There are two ways to say yes: in the browser, a trip to Microsoft that
 * asks for consent to the Graph scopes below (`connectUrl`, `finishConnect`); inside Teams, a button
 * of the page, after which the token Teams gave the page is exchanged on behalf of the user
 * (`connectOnBehalf`), which works once the tenant has consented. Opening the office inside Teams
 * connects nobody by itself. It only renews a connection that the member asked for and that got lost
 * (`reconnect`). Disconnecting or declining is a no that holds until the member says yes again.
 * The refresh token is kept on the server, encrypted. Graph tokens never reach the browser.
 *
 *   Teams -> office   Presence is read every few seconds. A call, a meeting, presenting or do-not-disturb
 *                     in Teams sets the member to "do not disturb" here and shows why.
 *   office -> Teams   A conversation in the office shows as "in a call" in Teams, do-not-disturb here as
 *                     do-not-disturb there.
 *   Calendar          Today's events with their join links.
 *   Meetings          Every call is a Teams meeting: one per room, one per group standing together.
 *                     The office creates the meeting and hands out its link. It carries no audio or
 *                     video itself. Who is inside a meeting comes from meeting-events.ts, when that is on.
 *
 * Much of this runs on timers and after answers of Microsoft, with nobody waiting for it. None of
 * that may end in an error nobody catches: main.ts ends the process for one. So `poll` never
 * rejects, work in the background catches its own failures, and after `stop` nothing touches the
 * database any more.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import * as oidc from 'openid-client';
import type { EntraSignIn } from './auth.ts';
import type { Config } from './config.ts';
import { startingOutfit, type Db, type UserRow } from './db.ts';
import type { Dir, VisitorRecord } from '@vo/shared';
import { Bookings, addressesOf, type Booking } from './bookings.ts';
import { MeetingEvents, withoutLinks } from './meeting-events.ts';
import { CalendarMeetings, refOf, type CalendarMeeting } from './calendar-meetings.ts';
import { MeetingWalks } from './meeting-walks.ts';
import { HomeWalks } from './home-walks.ts';
import { applicationToken } from './notify.ts';
import { PAIR_WINDOW_MS } from './call-pairs.ts';
import type { Rooms } from './rooms.ts';
import { TeamsError } from './teams-error.ts';
import type { Scheduled, SpaceRuntime, TeamsWant } from './runtime.ts';

export const GRAPH_SCOPES = ['Presence.Read', 'Presence.ReadWrite', 'Calendars.Read', 'Calendars.ReadWrite', 'OnlineMeetings.ReadWrite'];
const SCOPE = `openid profile offline_access ${GRAPH_SCOPES.join(' ')}`;
/** After the office wrote a presence, what Teams reports is its echo. Ignore it for this long. */
const QUIET_MS = 20000;
/** A room's meeting link is replaced after this long, see `roomLink`. */
export const ROOM_LINK_HOURS = 24;
/** After Microsoft refused to connect someone without asking them, it is not tried again for this long. */
const NO_CONSENT_MS = 15 * 60000;
/** A group's meeting outlives its group by this long, for the same people: see `groupsChanged`. */
export const GROUP_GRACE_MS = 5 * 60000;
const ROOM_KEY = 'teams.meeting.room.';
export type ConnectResult = 'connected' | 'consent_required' | 'teams_unavailable';

export { TeamsError, type TeamsCode } from './teams-error.ts';
/** How many people Graph answers for in one request for presences. */
const PRESENCE_BATCH = 650;
/** After this many polls in a row that brought no answer for a member, what Teams said about them is no longer shown. */
export const UNCONFIRMED_POLLS = 3;

/**
 * What a meeting of the office is called at Microsoft: in the language its organiser chose for the
 * office, and in the one the operator set (DEFAULT_LANG) while the office does not know theirs.
 */
export function meetingSubject(place: { scope: 'room' | 'group'; name: string }, lang: string, fallback: 'de' | 'en'): string {
  const german = (lang === 'de' || lang === 'en' ? lang : fallback) === 'de';
  if (place.scope === 'room') return `${place.name} (Hallway)`;
  return german ? 'Gespräch in Hallway' : 'Hallway conversation';
}
export const SWITCHED_OFF = () => new TeamsError('The owners of this office have switched this off.', 409, 'switched_off');
const NOBODY_HERE = () => new TeamsError('Nobody is here to meet with. Walk up to someone or into a room.', 409, 'nobody_here');
const LOCKED = () => new TeamsError('This conversation is locked. Knock and wait to be let in.', 409, 'locked');
const MEETING_FAILED = () => new TeamsError('Microsoft did not create the meeting', 502, 'meeting_failed');
const STALE_REPORT = () => new TeamsError('That meeting is not the one where you stand now.', 409, 'stale_report');
/** Only for preparing: a booked meeting runs in the room, or a meeting of a calendar holds it, and it is not this person's to join. */
const BOOKED = () => new TeamsError('A booked meeting runs in this room: nothing is prepared for it.', 409, 'booked');
/** A link handed out this recently is in someone's hands (the page keeps it this long: net/prepare.ts, KEEP_MS), and is not replaced under them. */
export const HELD_MS = 10 * 60000;
/** Past this age a room link is not held any more, however recently it was handed out. */
const HOLD_LIMIT_HOURS = 25;

/**
 * What is stored for the meeting of a room. `meeting` is its id at Microsoft, kept to delete it
 * there when the link is dropped. `prepared`: made in the background (`meeting`, `prepare`) and not
 * opened by anyone yet, so nobody is told that the room has a meeting.
 */
interface RoomLink { url: string; at: number; by: string; meeting?: string; prepared?: true }
/**
 * The meeting of a group on the open floor. `ref` is the name it is listened to under
 * (meeting-events.ts): made up per meeting, so that neither a restart, where group ids start over,
 * nor a change of group can ever point it at other people. `groupId` is the group it belongs to
 * now, or null while it waits for its people to come together again (`goneAt`, `members`).
 */
interface GroupMeeting {
  ref: string; url: string; by: string; graphId: string; groupId: string | null; members: string[]; goneAt: number;
  /** Made in the background and not opened yet: see `RoomLink`. */
  prepared?: true;
  /** Who was handed the link, and under which key of a group ("group:<id>"): told when the office lets the meeting go (`meetingGone`). */
  handed?: Map<string, Set<string>>;
}
/** What Teams reports for someone who sits in a call. */
const IN_CALL = new Set(['InACall', 'InAConferenceCall', 'InAMeeting', 'Presenting']);

/** `roomAreaId`: the room of the office the entry is booked in, when its room mailbox is among the entry's locations or attendees. */
export interface CalendarEvent { subject: string; start: string; end: string; allDay: boolean; joinUrl: string | null; location: string; roomAreaId: number | null }

export class Teams {
  private key: Buffer;
  private access = new Map<string, { token: string; expires: number }>();
  private refreshing = new Map<string, Promise<string | null>>();
  private connected = new Set<string>();
  /** What the last presence request per user returned, for the settings and for finding faults. */
  private last = new Map<string, { at: number; status: number; availability: string; activity: string; error: string }>();
  lastPresence(userId: string) { return this.last.get(userId) ?? null; }
  lastApplied(memberId: string): string | null { return this.applied.get(memberId) ?? null; }
  /** What Microsoft answered to the last change the office made to a user's presence. */
  private wrote = new Map<string, { at: number; call: string; status: number; error: string }>();
  lastWrite(userId: string) { return this.wrote.get(userId) ?? null; }
  private async write(userId: string, path: string, body: unknown): Promise<void> {
    const r = await this.graph(userId, 'POST', path, body);
    this.wrote.set(userId, { at: Date.now(), call: path.slice(path.lastIndexOf('/') + 1), status: r.status, error: String(r.json?.error?.message ?? r.json?.error?.code ?? '') });
  }
  private applied = new Map<string, TeamsWant>();
  private queues = new Map<string, Promise<void>>();
  private quietUntil = new Map<string, number>();
  /** Meetings of groups on the open floor, by `ref`. They live in memory only: as long as the group does, and a little longer. */
  private groupMeetings = new Map<string, GroupMeeting>();
  private timers: NodeJS.Timeout[] = [];
  private polling: Promise<void> | null = null;
  /** Work nobody waits for (deleting a meeting at Microsoft). `stop` does. */
  private jobs = new Set<Promise<void>>();
  private stopped = false;
  /** The clock. Replaced in tests, so that nothing there has to wait for time to pass. */
  now: () => number = Date.now;
  /** Who is inside which meeting, as Microsoft reports it. Null unless TEAMS_MEETING_EVENTS is on. */
  readonly events: MeetingEvents | null;
  /** The Teams meetings of members' calendars, and who is inside them (calendar-meetings.ts). Only with `events`. */
  readonly calendarMeetings: CalendarMeetings | null;
  /** For the log of the server: what happened to the subscriptions for meeting events, and what went wrong with nobody waiting. */
  onAudit: (action: string, fields: Record<string, unknown>) => void = () => {};
  /** A line in the log. Whatever happens to it there must not stop what is under way here. */
  private note(action: string, fields: Record<string, unknown>): void {
    try { this.onAudit(action, fields); } catch { /* the log is not what this is about */ }
  }
  /** Called when a user's Teams becomes connected or stops being so, whatever the reason: their open page is told. */
  onConnection: (userId: string, connected: boolean) => void = () => {};
  /** Called when the office starts or stops being told who is inside its meetings. */
  onMeetingEvents: (working: boolean) => void = () => {};
  private setConnected(userId: string, on: boolean): void {
    if (on === this.connected.has(userId)) return;
    if (on) this.connected.add(userId); else this.connected.delete(userId);
    if (on) this.problems.delete(userId);
    // Their calendar is one of those the bookings of rooms are read from, from now on or no longer.
    if (on) this.background(() => this.bookings.refreshUser(userId), () => {}); else this.bookings.forget(userId);
    try { this.onConnection(userId, on); } catch { /* nobody to tell */ }
  }
  /** Why the office could not connect someone by itself, the last time it tried. Owners see it in the list of members. */
  private problems = new Map<string, string>();
  problemOf(userId: string): string | null { return this.connected.has(userId) ? null : this.problems.get(userId) ?? null; }
  /** Called once per reason when connecting someone by itself did not work: for the record owners read. */
  onProblem: (userId: string, why: string) => void = () => {};
  /**
   * Connecting someone without asking them did not work (the organisation has not consented after
   * all, or Microsoft wants more from the person). They are simply not connected. It is written
   * down once per reason, not at every sign-in, and not tried again for a while.
   */
  connectFailed(userId: string, why: string): void {
    this.noConsent.set(userId, Date.now() + NO_CONSENT_MS);
    if (this.problems.get(userId) === why) return;
    this.problems.set(userId, why);
    try { this.onProblem(userId, why); } catch { /* the log is not what this is about */ }
  }

  /** The organisation decided for everyone (TEAMS_CONSENT): see the head of this file. */
  readonly organisation: boolean;
  /** The bookings of rooms, read from the calendars of connected members. */
  readonly bookings: Bookings;
  private appToken: (scope: string) => Promise<string | null>;

  constructor(private config: Config, private db: Db, private runtime: SpaceRuntime, private entra: EntraSignIn, private rooms: Rooms) {
    this.key = createHash('sha256').update(`vo-graph-tokens:${config.entra!.clientSecret}`).digest();
    this.organisation = config.teamsConsent === 'organisation';
    this.appToken = applicationToken(() => entra.discover());
    this.bookings = new Bookings(config, db, runtime, rooms, {
      graph: (userId, method, path, body, headers, timeoutMs) => this.graph(userId, method, path, body, headers, timeoutMs),
      connected: () => [...this.connected], isConnected: userId => this.connected.has(userId),
      note: (action, fields) => this.note(action, fields), now: () => this.now(),
      // What the calendars say is also where the meetings of calendars come from: read once, for both.
      calendar: (userId, events) => this.calendarMeetings?.ingest(userId, events),
      calendarsRead: () => this.calendarMeetings?.read(),
      // The room said no to a booking: its organiser is told, when they have the office open, with when it was and what about, so that their page can offer another room for it.
      declined: b => {
        const organiser = b.organiserEmail && db.memberByEmail(b.organiserEmail)?.id, room = rooms.get(b.areaId);
        if (organiser && room) runtime.notify([organiser], { kind: 'notice', text: `"${room.name}" declined the booking.`, code: 'booking_declined', params: { room: room.name, areaId: b.areaId, start: b.start, end: b.end, subject: b.subject, madeHere: b.createdHere } });
      },
      // A booking that was said to have failed is there after all: its organiser is told, when they have the office open.
      adopted: b => {
        const organiser = db.membershipOfUser(b.userId)?.id, room = rooms.get(b.areaId);
        if (organiser && room) runtime.notify([organiser], { kind: 'notice', text: `"${room.name}" is booked after all.`, code: 'booking_adopted', params: { room: room.name, areaId: b.areaId, start: b.start, end: b.end, subject: b.subject } });
      },
    });
    rooms.onChange = () => this.bookings.publish();
    runtime.onSwitch = (name, on) => {
      // Switched off: what was read from calendars is not kept, not even in memory.
      if (name === 'teamsCalendar') { if (on) this.background(() => this.bookings.refreshAll(), () => {}); else this.bookings.clear(); }
      // Switched off: Microsoft is told to stop reporting (the subscriptions are deleted there), and asked again when it is switched on.
      if (name === 'meetingDisplay') { this.events?.setListening(on); if (on) this.events?.showAll(); this.onMeetingEvents(on && !!this.events?.working); }
      if (name === 'teamsPresence' && on) void this.poll();
      if (name === 'scheduledMeetings' || name === 'meetingDisplay') { if (on) this.background(() => this.calendarMeetings?.refreshAll() ?? Promise.resolve(), () => {}); else { this.walks?.clear(); this.calendarMeetings?.clear(); } }
      if (name === 'meetingWalk' && !on) { this.walks?.clear(); this.homeWalks.clear(); }
      if (name === 'meetingDisplay' || name === 'scheduledMeetings') this.updateAllVisitors();
    };
    for (const id of db.graphTokenUsers()) this.connected.add(id);
    runtime.onTeamsWant = (memberId, want) => this.enqueue(memberId, want);
    // An account that is deleted takes its connection and the meetings it organised with it.
    runtime.onMemberRemoved = userId => { this.forget(userId); this.bookings.removed(userId); };
    // And so does one that is blocked: the office stops acting for it at Microsoft.
    runtime.onMemberBlocked = userId => this.forget(userId);
    // A group that dissolves leaves its meeting behind for a while, and a group may take one over.
    runtime.onGroupsChanged = gone => { this.groupsChanged(gone); this.updateAllVisitors(); };
    // Presence is polled: a switch to a call is known to within one poll, so two that came together may be that far apart.
    if (runtime.calls) runtime.calls.windowMs = config.teams!.pollMs + PAIR_WINDOW_MS;
    this.events = config.meetingEvents ? new MeetingEvents(config, db, entra, {
      audit: (action, fields) => this.onAudit(action, fields),
      memberOf: oid => { const user = db.findUser('entra', config.entra!.tenantId, oid); return user && db.membershipOfUser(user.id)?.id; },
      setInMeeting: (memberId, meeting) => runtime.setInMeeting(memberId, meeting && this.shownAs(meeting)),
      standsAt: (memberId, meeting) => {
        // A meeting of a calendar is where its room is: the one it holds, else the room mailbox its entry names (a booking).
        const room = meeting.startsWith('cal:') ? this.walks?.roomOf(meeting) ?? this.calendarMeetings?.meetings.get(meeting)?.roomAreaId : undefined;
        const key = room != null ? `room:${room}` : this.shownAs(meeting);
        return !!key && runtime.placeOf(memberId)?.key === key;
      },
      workingChanged: working => this.onMeetingEvents(working),
      entered: meeting => this.openedOutside(meeting),
      visitorsChanged: meeting => this.updateVisitors(meeting),
      refused: meeting => this.refusedAtStart(meeting),
      left: (memberId, meeting) => this.reportedLeft(memberId, this.shownAs(meeting)),
    }) : null;
    if (this.events && !runtime.switchOn('meetingDisplay')) this.events.setListening(false);
    this.calendarMeetings = this.events ? new CalendarMeetings({
      graph: (userId, method, path, body, headers) => this.graph(userId, method, path, body, headers),
      graphUrl: config.teams!.graphUrl,
      fed: () => this.bookings.reads(),
      connected: () => [...this.connected],
      memberOfUser: userId => db.membershipOfUser(userId)?.id,
      roomOf: e => this.bookings.roomsOf(e)[0] ?? null,
      now: () => this.now(),
      on: () => runtime.switchOn('scheduledMeetings') && runtime.switchOn('meetingDisplay') && !!this.events?.working,
      subscribing: () => !!this.events?.subscribing,
      watch: (ref, url) => this.events?.watch(ref, url),
      unwatch: ref => this.events?.unwatch(ref),
      occupied: ref => !!this.events?.occupied(ref),
      note: (action, fields) => this.note(action, fields),
      changed: () => { this.invitedCache.clear(); this.publishScheduled(); },
    }) : null;
    // Rooms to meet in: walled and named, a Teams zone, or linked to a room mailbox. Never a kitchen or a lounge on the open floor.
    const meetRooms = () => { const linked = new Set(rooms.byMailbox().values()); return runtime.rooms().filter(a => a.kind === 'room' && (a.walled || a.teams || linked.has(a.id))); };
    const walkTo = (id: string, to: { x: number; y: number; sit: boolean }) => { runtime.stopFollowersOf(id); return runtime.walkMember(id, to.x, to.y, to.sit); };
    const takenTiles = () => new Set([...[...runtime.members()].filter(m => m.online).map(m => `${m.x},${m.y}`), ...this.visitorTiles()]);
    const deskSeatOf = (id: string) => { const d = runtime.member(id)?.deskId; return (d != null && runtime.floor.deskSeats.get(d)) || null; };
    // The free place nearest to a tile, in the same room as that tile where there is one: never one behind a wall when the room has a free place.
    const freeNear = (x: number, y: number) => {
      const want = runtime.roomIdAt(x, y), skip = new Set(this.visitorTiles());
      let first: { x: number; y: number; sit: boolean } | null = null;
      for (let i = 0; i < 12; i++) {
        const t = runtime.freeTileNear(x, y, skip);
        if (!t) break;
        first ??= t;
        if (runtime.roomIdAt(t.x, t.y) === want) return t;
        skip.add(`${t.x},${t.y}`);
      }
      return first;
    };
    const memberAt = (id: string) => { const m = runtime.member(id); return m ? { x: m.x, y: m.y, seated: m.seated, online: m.online } : null; };
    this.walks = this.calendarMeetings ? new MeetingWalks({
      now: () => this.now(),
      on: () => runtime.switchOn('meetingWalk') && runtime.switchOn('scheduledMeetings') && runtime.switchOn('meetingDisplay'),
      meeting: ref => { const m = this.calendarMeetings?.meetings.get(ref); return m ? { end: m.end, roomAreaId: m.roomAreaId, private: m.private } : null; },
      occupied: ref => !!this.events?.occupied(ref),
      member: memberAt,
      deskSeat: deskSeatOf,
      rooms: () => meetRooms().map(a => ({ id: a.id, x: a.x, y: a.y, w: a.w, h: a.h })),
      roomAt: (x, y) => runtime.roomIdAt(x, y),
      peopleIn: roomId => [...runtime.members()].filter(m => m.online && !m.waiting && runtime.roomIdAt(m.x, m.y) === roomId).map(m => m.id),
      booked: (roomId, until) => this.bookings.realOfRoom(roomId).some(b => b.start < until),
      freeNear,
      belongs: (memberId, ref) => { const m = this.calendarMeetings?.meetings.get(ref); return runtime.member(memberId)?.inMeeting === ref || (!!m && this.invitedTo(m).includes(memberId)); },
      inside: (memberId, ref) => runtime.member(memberId)?.inMeeting === ref,
      tilesOf: roomId => runtime.tilesOfRoom(roomId),
      // Where someone stands, and where a visitor figure is.
      taken: takenTiles,
      walk: walkTo,
      changed: () => this.heldChanged(),
    }) : null;
    this.homeWalks = new HomeWalks({
      now: () => this.now(),
      on: () => runtime.switchOn('meetingWalk'),
      member: memberAt,
      deskSeat: deskSeatOf,
      roomAt: (x, y) => { const id = runtime.roomIdAt(x, y); return id != null && meetRooms().some(a => a.id === id) ? id : null; },
      roomOfMeeting: meeting => {
        if (meeting.startsWith('room:')) return Number(meeting.slice(5));
        if (!meeting.startsWith('cal:')) return null;
        return this.walks?.roomOf(meeting) ?? this.calendarMeetings?.meetings.get(meeting)?.roomAreaId ?? null;
      },
      // Microsoft tells the office who is inside: the links of rooms are listened to, meetings of calendars where those are switched on.
      reported: meeting => !!this.events?.working && runtime.switchOn('meetingDisplay') && (!meeting.startsWith('cal:') || (runtime.switchOn('scheduledMeetings') && !!this.calendarMeetings?.meetings.has(meeting))),
      privateMeeting: meeting => meeting.startsWith('cal:') && !!this.calendarMeetings?.meetings.get(meeting)?.private,
      taken: takenTiles,
      freeNear,
      walk: walkTo,
      walked: id => this.walks?.guard(id),
      note: (action, fields) => this.note(action, fields),
    });
    // Who is inside a meeting of a calendar: what each member is told about it follows, and a figure may walk to a room for it.
    runtime.onInMeeting = (memberId, before, now) => {
      // Walking back from a room is for a leave Microsoft reported (`reportedLeft`), not for whenever the office forgets who is inside.
      if (now?.startsWith('cal:')) this.walks?.entered(memberId, now);
      if (before?.startsWith('cal:') || now?.startsWith('cal:')) this.publishScheduled();
    };
    runtime.onManualMove = memberId => { this.walks?.manual(memberId); this.homeWalks.manual(memberId); };
    // Who may know which meeting of a calendar someone is in (runtime.ts, `meetingFor`).
    runtime.scheduledInfo = ref => { const m = this.calendarMeetings?.meetings.get(ref); return m ? { private: m.private, invitedIds: this.invitedTo(m) } : null; };
    // A link made in the background that nobody opened is no meeting anyone is told of.
    for (const [roomId] of this.storedRoomLinks(true)) runtime.setMeeting({ scope: 'room', id: roomId }, true);
  }

  start(): void {
    const t = this.config.teams!;
    // Until the first reading of presence has answered, nobody without a page open is let go (runtime.ts, `holdOf`).
    this.runtime.presencePending = true;
    this.dropUnreadable();
    this.timers.push(setInterval(() => void this.poll(), t.pollMs));
    this.timers.push(setInterval(() => this.background(() => this.bookings.refreshAll(), () => {}), t.bookingsPollMs ?? 300000));
    this.background(() => this.bookings.refreshAll(), () => {});
    // A presence session set by the office runs out after ten minutes. Renew the ones still wanted.
    this.timers.push(setInterval(() => this.renew('call'), 4 * 60000));
    // "Be right back" runs out after an hour in Teams (so that it does not outlive the office), and is renewed while it still holds here.
    this.timers.push(setInterval(() => this.renew('brb'), 30 * 60000));
    // "Bin konzentriert" the same way: an hour of Busy in Teams at a time, renewed while it holds here.
    this.timers.push(setInterval(() => this.renew('focus'), 30 * 60000));
    this.timers.push(setInterval(() => { try { this.expireGroupMeetings(); } catch (err) { this.note('teams.error', { detail: withoutLinks(String((err as Error)?.message ?? err)).slice(0, 200) }); } this.updateAllVisitors(); }, 15000));
    // Prepared links are listened to as well: someone may sit in one the office was not told was opened.
    this.events?.start(new Map([...this.storedRoomLinks()].map(([roomId, url]) => [`room:${roomId}`, url])));
    if (this.calendarMeetings) {
      const cal = this.calendarMeetings;
      this.timers.push(setInterval(() => this.background(() => cal.refreshAll(), () => {}), t.bookingsPollMs ?? 300000));
      this.timers.push(setInterval(() => { try { cal.tick(); } catch (err) { this.note('teams.error', { detail: withoutLinks(String((err as Error)?.message ?? err)).slice(0, 200) }); } }, 60000));
      this.background(() => cal.refreshAll(), () => {});
    }
    if (this.walks) {
      const walks = this.walks;
      this.timers.push(setInterval(() => { try { walks.tick(); } catch (err) { this.note('teams.error', { detail: withoutLinks(String((err as Error)?.message ?? err)).slice(0, 200) }); } }, 5000));
    }
  }

  // ---- meetings of calendars ------------------------------------------------------------------

  /** Who of the office is invited to a meeting of a calendar: it lies in their calendar, or one of their addresses is among its attendees. */
  private invitedCache = new Map<string, string[]>();
  private invitedTo(m: CalendarMeeting): string[] {
    let ids = this.invitedCache.get(m.ref);
    if (!ids) {
      const found = new Set(m.calendars);
      for (const r of this.db.allMembers()) {
        if (r.role === 'guest' || r.block_id != null) continue;
        if (addressesOf({ email: r.email, mail: r.mail }).some(a => m.attendees.has(a))) found.add(r.id);
      }
      this.invitedCache.set(m.ref, ids = [...found].sort());
    }
    return ids;
  }
  /**
   * What members are told about the meetings of calendars: one record for each that someone of the
   * office is inside, or that holds a room. The subject is left out for a private one here, and for
   * who is not invited when it is sent (runtime.ts, `projectMeeting`).
   */
  publishScheduled(): void {
    const cal = this.calendarMeetings;
    if (!cal || !this.runtime.switchOn('scheduledMeetings') || !this.runtime.switchOn('meetingDisplay')) { this.runtime.setScheduled?.([]); return; }
    const inside = new Set([...this.runtime.members()].map(m => m.inMeeting).filter((x): x is string => !!x?.startsWith('cal:')));
    const list: Scheduled[] = [];
    for (const m of cal.meetings.values()) {
      const roomId = this.heldRoomOf(m.ref);
      if (!inside.has(m.ref) && roomId == null) continue;
      list.push({ id: m.ref, subject: m.private ? '' : m.subject, invitedIds: this.invitedTo(m), roomId: m.private ? null : roomId, end: new Date(m.end).toISOString(), private: m.private });
    }
    this.runtime.setScheduled?.(list);
    // Whether a meeting is private, or who is invited, changed: who is in it is told everyone anew, as they may now know it.
    const told = new Map<string, string>();
    for (const m of cal.meetings.values()) {
      const sig = `${m.private ? 1 : 0}|${this.invitedTo(m).join()}`;
      told.set(m.ref, sig);
      const before = this.privacyTold.get(m.ref);
      if (before !== undefined && before !== sig) this.runtime.reprojectMeeting?.(m.ref);
    }
    this.privacyTold = told;
  }
  // ---- visitor figures ------------------------------------------------------------------------

  /**
   * The visitor figures of each meeting: a random seed for their looks (this meeting only) and,
   * slot by slot, a random id and where the figure is. Nothing of Microsoft's: not who they are,
   * not their ids. In memory only.
   */
  private visitorsOf = new Map<string, { salt: string; place: string; slots: { id: string; x: number; y: number; dir: Dir; seated: boolean }[] }>();
  /**
   * Where the visitors of a meeting are shown: the room of a room's meeting, the room a calendar
   * meeting holds (not a private one), next to the group of a group's meeting. Null: nowhere.
   */
  private visitorPlace(meeting: string): { key: string; roomId: number | null; x: number; y: number } | null {
    const rt = this.runtime;
    if (!rt.switchOn('meetingDisplay')) return null;
    const roomPlace = (roomId: number) => { const a = rt.rooms().find(r => r.id === roomId); return a ? { key: `room:${roomId}`, roomId, x: a.x + Math.floor(a.w / 2), y: a.y + Math.floor(a.h / 2) } : null; };
    if (meeting.startsWith('room:')) return roomPlace(Number(meeting.slice(5)));
    if (meeting.startsWith('cal:')) {
      const m = this.calendarMeetings?.meetings.get(meeting), room = this.walks?.roomOf(meeting);
      return rt.switchOn('scheduledMeetings') && m && !m.private && room != null ? roomPlace(room) : null;
    }
    if (meeting.startsWith('group:')) {
      const groupId = this.groupMeetings.get(meeting)?.groupId, g = groupId ? [...rt.groups()].find(x => x.id === groupId) : undefined;
      const at = (g?.memberIds ?? []).map(id => rt.member(id)).filter(m => !!m && m.online);
      // A locked conversation is private: nobody is shown next to it.
      if (!g || g.locked || !at.length) return null;
      if (g.roomId != null) return roomPlace(g.roomId);
      return { key: `group:${g.id}`, roomId: null, x: Math.round(at.reduce((n, m) => n + m!.x, 0) / at.length), y: Math.round(at.reduce((n, m) => n + m!.y, 0) / at.length) };
    }
    return null;
  }
  /** How many visitors a meeting has changed, or where it is: the figures follow. Never throws. */
  updateVisitors(meeting: string): void {
    try {
      const place = this.visitorPlace(meeting);
      const count = place && this.events ? Math.min(this.events.visitors(meeting), 50) : 0;
      let st = this.visitorsOf.get(meeting);
      if (!count || !place) { if (st) { this.visitorsOf.delete(meeting); this.publishVisitors(); } return; }
      if (!st) this.visitorsOf.set(meeting, st = { salt: randomBytes(12).toString('base64url'), place: place.key, slots: [] });
      // Moved to another place: every figure is placed anew there.
      // A group walks about: its visitors stay next to it.
      const fresh = st.place !== place.key || (place.roomId == null && st.slots.some(v => Math.abs(v.x - place.x) + Math.abs(v.y - place.y) > 4));
      st.place = place.key;
      const people = new Set([...this.runtime.members()].filter(m => m.online).map(m => `${m.x},${m.y}`));
      const taken = new Set<string>();
      for (const [ref, other] of this.visitorsOf) if (ref !== meeting) for (const v of other.slots) taken.add(`${v.x},${v.y}`);
      // A member stands where a visitor figure was: that one moves to the next free place, keeping its id and look.
      const kept = fresh ? [] : st.slots.slice(0, count).filter(v => !people.has(`${v.x},${v.y}`) && !taken.has(`${v.x},${v.y}`));
      const keptIds = new Set(kept.map(v => v.id));
      for (const v of kept) taken.add(`${v.x},${v.y}`);
      const spots = place.roomId != null ? this.runtime.tilesOfRoom(place.roomId) : [];
      // Slot by slot, in the order they came (their number and look go with the slot): kept where it is, else placed anew.
      const slots: typeof st.slots = [];
      for (let i = 0; i < count; i++) {
        const had = st.slots[i];
        if (had && keptIds.has(had.id)) { slots.push(had); continue; }
        // A free seat in the room, else its floor, else the nearest free place: no limit to how many.
        const spot = spots.find(s => !taken.has(`${s.x},${s.y}`) && !people.has(`${s.x},${s.y}`)) ?? this.runtime.freeTileNear(place.x, place.y, taken);
        if (!spot) break;
        taken.add(`${spot.x},${spot.y}`);
        const dir = (spot.sit ? this.runtime.seatDir(spot.x, spot.y) : null) ?? 0;
        slots.push({ id: had?.id ?? randomBytes(9).toString('base64url'), x: spot.x, y: spot.y, dir, seated: !!spot.sit && dir !== null });
      }
      st.slots = slots.slice(0, count);
      this.publishVisitors();
    } catch (err) {
      this.note('teams.error', { detail: withoutLinks(String((err as Error)?.message ?? err)).slice(0, 200) });
    }
  }
  /** The tiles visitor figures are on, as 'x,y'. */
  private visitorTiles(): Set<string> {
    const out = new Set<string>();
    for (const st of this.visitorsOf.values()) for (const v of st.slots) out.add(`${v.x},${v.y}`);
    return out;
  }
  /** Every meeting with visitors, and every one that may now have a place for them, again. */
  updateAllVisitors(): void {
    const refs = new Set([...this.visitorsOf.keys(), ...(this.events?.heard?.() ?? [])]);
    for (const ref of refs) this.updateVisitors(ref);
  }
  private publishVisitors(): void {
    const list: VisitorRecord[] = [];
    for (const st of this.visitorsOf.values()) {
      const roomId = st.place.startsWith('room:') ? Number(st.place.slice(5)) : null;
      st.slots.forEach((v, i) => list.push({ id: v.id, x: v.x, y: v.y, dir: v.dir, seated: v.seated, outfit: startingOutfit(`${st.salt}:${i}`), n: i + 1, roomId }));
    }
    this.runtime.setVisitors(list);
  }

  /** What was last said of each meeting of a calendar: private or not, and who is invited. */
  private privacyTold = new Map<string, string>();
  /** The room a meeting of a calendar holds, if any (walking to a room). */
  private heldRoomOf(ref: string): number | null { return this.walks?.roomOf(ref) ?? null; }
  /** Walking to a room for meetings of calendars (meeting-walks.ts). Only with `calendarMeetings`. */
  readonly walks: MeetingWalks | null;
  /** Back to the desk after hanging up (home-walks.ts). */
  readonly homeWalks: HomeWalks;
  /**
   * Microsoft reported a member leaving a meeting (meeting-events.ts, `left`): only then, never when
   * the office merely forgets who is inside (a subscription made anew, listening switched off, a
   * link thrown away, nobody named for hours). Walked to a room for it: back from there
   * (meeting-walks.ts). Otherwise, out of it and in no other: back to the desk (home-walks.ts).
   */
  private reportedLeft(memberId: string, meeting: string | null): void {
    if (!meeting) return;
    if (meeting.startsWith('cal:') && this.walks?.left(memberId, meeting)) return;
    // Gone on into another meeting: still in a call.
    if (this.runtime.member(memberId)?.inMeeting) return;
    this.homeWalks.left(memberId, meeting);
  }
  /** The activity of a member's presence now, as last read; null while the office sets it itself (Teams only echoes it) or it is switched off. */
  private activityNow(memberId: string, userId: string): string | null {
    if (!this.runtime.switchOn('teamsPresence') || this.applied.has(memberId) || (this.quietUntil.get(memberId) ?? 0) > Date.now()) return null;
    return this.last.get(userId)?.activity ?? '';
  }
  /**
   * The rooms meetings of calendars hold changed: they are bookings of those rooms while they run
   * (taken, in the way of a booking, joined by who is invited), and members are told which room.
   */
  private heldChanged(): void {
    const list: Booking[] = [];
    for (const [ref, roomId] of this.walks?.rooms() ?? []) {
      const m = this.calendarMeetings?.meetings.get(ref);
      // Private: never on a plate. Booked in that very room already: the booking says it.
      if (!m || m.private || this.bookings.realOfRoom(roomId).some(b => b.joinUrl === m.url)) continue;
      const invited = new Set(m.attendees);
      for (const id of this.invitedTo(m)) { const r = this.db.member(id); if (r) for (const a of addressesOf({ email: r.email, mail: r.mail })) invited.add(a); }
      list.push({
        id: ref, key: ref, areaId: roomId, start: m.start, end: m.end, subject: '', private: true, organiserName: '', organiserEmail: '',
        joinUrl: m.url, userId: '', graphId: '', own: false, attendees: [...invited].sort(), createdHere: false, room: 'accepted', allDay: false,
      });
    }
    this.bookings.setHeld(list);
    this.publishScheduled();
    this.updateAllVisitors();
  }

  /**
   * Stops the timers, waits for a poll that is under way, takes back every presence the office has
   * set and waits for what else is still running. After it nothing here runs any more: the
   * database may be closed.
   */
  async stop(): Promise<void> {
    this.stopped = true;
    for (const t of this.timers) clearInterval(t);
    this.bookings.stop();
    this.runtime.onTeamsWant = () => {};
    this.runtime.onGroupsChanged = () => {};
    await this.polling;
    for (const id of [...this.applied.keys()]) this.enqueue(id, null);
    await Promise.allSettled([...this.queues.values()]);
    await Promise.allSettled([...this.jobs]);
    await this.events?.stop();
  }

  /** Runs something nobody waits for. A failure is written down, never thrown into the void. */
  private background(work: () => Promise<void>, failed: (err: unknown) => void): void {
    if (this.stopped) return;
    const job: Promise<void> = work().catch(err => { try { failed(err); } catch { /* nothing left to do */ } }).finally(() => { this.jobs.delete(job); });
    this.jobs.add(job);
  }

  get redirectUri(): string { return `${this.config.publicUrl}/api/teams/callback`; }
  isConnected(userId: string): boolean { return this.connected.has(userId); }

  // ---- connecting ---------------------------------------------------------------------------

  /**
   * Whether the sign-in in the browser should go on to connect Teams without asking: where the
   * organisation decided for everyone, for someone who is not connected, unless Microsoft refused
   * that a moment ago.
   */
  wantsSilentConnect(user: UserRow): boolean {
    return this.organisation && user.provider === 'entra' && !this.connected.has(user.id) && (this.noConsent.get(user.id) ?? 0) <= Date.now();
  }

  /** `silent`: Microsoft shows nothing and answers with an error where it would have to ask (`prompt=none`). */
  async connectUrl(user: UserRow, silent = false): Promise<{ url: string; state: string; nonce: string; verifier: string }> {
    const configuration = await this.entra.discover();
    const verifier = oidc.randomPKCECodeVerifier(), state = oidc.randomState(), nonce = oidc.randomNonce();
    const url = oidc.buildAuthorizationUrl(configuration, {
      redirect_uri: this.redirectUri, scope: SCOPE, state, nonce,
      code_challenge: await oidc.calculatePKCECodeChallenge(verifier), code_challenge_method: 'S256',
      ...(user.email ? { login_hint: user.email } : {}), ...(silent ? { prompt: 'none' } : {}),
    });
    return { url: url.href, state, nonce, verifier };
  }

  async finishConnect(currentUrl: URL, saved: { state: string; nonce: string; verifier: string }, user: UserRow): Promise<void> {
    const configuration = await this.entra.discover();
    let tokens: Awaited<ReturnType<typeof oidc.authorizationCodeGrant>>;
    try {
      tokens = await oidc.authorizationCodeGrant(configuration, currentUrl, {
        pkceCodeVerifier: saved.verifier, expectedNonce: saved.nonce, expectedState: saved.state, idTokenExpected: true,
      });
    } catch (err) {
      throw new TeamsError(`Microsoft did not grant access: ${(err as Error).message}`, 400, 'access_denied');
    }
    const claims = tokens.claims();
    // The Microsoft account must be the one this user signed in with.
    if (!claims || claims.tid !== user.tenant_id || claims.oid !== user.subject) throw new TeamsError('that is a different Microsoft account', 400, 'different_account');
    if (!tokens.refresh_token) throw new TeamsError('Microsoft returned no refresh token', 400, 'connect_failed');
    this.db.saveGraphToken(user.id, this.encrypt(tokens.refresh_token));
    this.setConnected(user.id, true);
    this.access.set(user.id, { token: tokens.access_token, expires: Date.now() + (tokens.expires_in ?? 3000) * 1000 });
  }

  /**
   * Connects Teams without a trip to Microsoft: the token Teams gave the embedded page is exchanged
   * for Graph access on behalf of the user. Works once the tenant has consented. Only called when
   * the member asked for it, see the head of this file: `asked` when they ask right now, otherwise
   * their stored yes must still stand when Microsoft has answered.
   */
  async connectOnBehalf(user: UserRow, assertion: string, asked = true): Promise<ConnectResult> {
    if (this.connected.has(user.id)) return 'connected';
    // Two requests of one person at the same time are one exchange.
    let running = this.connecting.get(user.id);
    if (!running) {
      running = this.exchange(user, assertion, asked).finally(() => this.connecting.delete(user.id));
      this.connecting.set(user.id, running);
    }
    return running;
  }
  private connecting = new Map<string, Promise<ConnectResult>>();
  private noConsent = new Map<string, number>();

  private async exchange(user: UserRow, assertion: string, asked: boolean): Promise<ConnectResult> {
    try {
      const t = await oidc.genericGrantRequest(await this.entra.discover(), 'urn:ietf:params:oauth:grant-type:jwt-bearer', {
        assertion, requested_token_use: 'on_behalf_of', scope: `offline_access ${GRAPH_SCOPES.join(' ')}`,
      });
      if (!t.refresh_token) return 'teams_unavailable';
      // The member said no while Microsoft answered: the no holds.
      const now = this.db.getUser(user.id);
      if (!now || (!asked && !this.organisation && now.teams_choice !== 'on')) return 'teams_unavailable';
      this.db.saveGraphToken(user.id, this.encrypt(t.refresh_token));
      this.setConnected(user.id, true);
      this.noConsent.delete(user.id);
      this.access.set(user.id, { token: t.access_token, expires: Date.now() + (t.expires_in ?? 3000) * 1000 });
      this.onChange(user.id, 'connect', asked ? 'asked for inside Teams' : this.organisation ? 'for everyone, as the organisation decided, inside Teams' : 'again, on behalf of the user, inside Teams');
      return 'connected';
    } catch (err) {
      // Microsoft answers `invalid_grant` or `interaction_required` when the tenant has not consented
      // to the Graph permissions or wants more from the user (a second factor). Anything else is a fault.
      const consent = err instanceof oidc.ResponseBodyError && ['invalid_grant', 'interaction_required', 'consent_required'].includes(err.error);
      if (consent) this.noConsent.set(user.id, Date.now() + NO_CONSENT_MS);
      return consent ? 'consent_required' : 'teams_unavailable';
    }
  }

  /**
   * For someone who opens the office inside Teams, wanted Teams connected and is not (Microsoft
   * revoked the grant, or the database was restored): connect again, without making them wait for
   * it. After Microsoft said that consent is missing, it is not asked again for a while.
   */
  reconnect(user: UserRow, assertion: string): void {
    if (user.teams_choice !== 'on' || this.connected.has(user.id)) return;
    const until = this.noConsent.get(user.id) ?? 0;
    if (until > Date.now()) return;
    this.noConsent.delete(user.id);
    void this.connectOnBehalf(user, assertion, false).then(r => { if (r === 'connected') void this.poll(); });
  }

  /**
   * Where the organisation decided for everyone: connects whoever opens the office inside Teams and
   * is not connected, with the token Teams gave the page, in the background. When Microsoft refuses
   * (no consent of the tenant after all), they are not connected and one line says why.
   */
  autoConnect(user: UserRow, assertion: string): void {
    if (!this.organisation || user.provider !== 'entra' || this.connected.has(user.id) || (this.noConsent.get(user.id) ?? 0) > Date.now()) return;
    void this.connectOnBehalf(user, assertion, false).then(r => { if (r === 'connected') void this.poll(); else this.connectFailed(user.id, r); }).catch(() => {});
  }

  async disconnect(user: UserRow, memberId: string): Promise<void> {
    this.enqueue(memberId, null);
    await this.queues.get(memberId);
    // The meetings this person organised go with the connection. They are deleted at Microsoft
    // too, which only works while the office may still act for them: so the token is fetched first.
    const access = this.connected.has(user.id) ? await this.token(user.id).catch(() => null) : null;
    this.forget(user.id, access);
    this.runtime.setTeamsPresence(memberId, '', '');
  }

  /** Called when Teams is connected or disconnected without a request of its own in the settings: on behalf of the user inside Teams, or when Microsoft revokes the grant. */
  onChange: (userId: string, what: 'connect' | 'disconnect', why: string) => void = () => {};
  /** The same, from places where a failure of whoever listens must not stop what is under way. */
  private changed(userId: string, what: 'connect' | 'disconnect', why: string): void {
    try { this.onChange(userId, what, why); } catch { /* the log is not what this is about */ }
  }

  /**
   * Ends the connection of a user, and with it the meetings they organised: those are theirs at
   * Microsoft. `access` is a Graph token of theirs to delete the meetings there with, when the
   * caller has one. Otherwise one that is still in memory is used, and without any the meetings
   * stay at Microsoft and the log says so.
   */
  private forget(userId: string, access?: string | null): void {
    const cached = this.access.get(userId);
    const token = access !== undefined ? access : cached && cached.expires - 60000 > Date.now() ? cached.token : null;
    this.db.deleteGraphToken(userId);
    this.setConnected(userId, false);
    this.access.delete(userId);
    this.noConsent.delete(userId);
    for (const { key, value } of this.db.settingsWith(ROOM_KEY)) {
      try { if (JSON.parse(value)?.by === userId) this.clearRoomLink(Number(key.slice(ROOM_KEY.length)), token); } catch { /* not ours to read */ }
    }
    for (const gm of [...this.groupMeetings.values()]) if (gm.by === userId) this.dropGroupMeeting(gm, token, 'delete');
  }

  /**
   * After the client secret of the app registration was replaced, the refresh tokens encrypted
   * with the old one cannot be read. Such a connection is as gone as one Microsoft revoked, and is
   * treated the same, at start and whenever one is met later: forgotten, written down, and the
   * person's page is told, so that it offers to connect again instead of failing at everything.
   */
  private dropUnreadable(): void {
    for (const userId of [...this.connected]) {
      try {
        const stored = this.db.graphToken(userId);
        if (stored) this.decrypt(stored);
      } catch (err) {
        if (isUnreadable(err)) this.unreadable(userId);
      }
    }
  }
  private unreadable(userId: string): void {
    this.forget(userId, null);
    this.changed(userId, 'disconnect', 'the stored connection cannot be read: the client secret was replaced');
  }

  private encrypt(text: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
  }
  private decrypt(stored: string): string {
    const raw = Buffer.from(stored, 'base64');
    const decipher = createDecipheriv('aes-256-gcm', this.key, raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
  }

  // ---- Graph --------------------------------------------------------------------------------

  private token(userId: string): Promise<string | null> {
    const cached = this.access.get(userId);
    if (cached && cached.expires - 60000 > Date.now()) return Promise.resolve(cached.token);
    let running = this.refreshing.get(userId);
    if (!running) {
      running = this.refresh(userId).finally(() => this.refreshing.delete(userId));
      this.refreshing.set(userId, running);
    }
    return running;
  }

  private async refresh(userId: string): Promise<string | null> {
    const stored = this.db.graphToken(userId);
    if (!stored) return null;
    let refreshToken: string;
    try { refreshToken = this.decrypt(stored); } catch (err) {
      if (!isUnreadable(err)) throw err;
      if (this.db.graphToken(userId) === stored) this.unreadable(userId);
      return null;
    }
    try {
      const t = await oidc.refreshTokenGrant(await this.entra.discover(), refreshToken);
      // The user disconnected (or connected anew) while Microsoft answered: this answer is void.
      if (this.db.graphToken(userId) !== stored) return this.connected.has(userId) ? this.refresh(userId) : null;
      if (t.refresh_token) this.db.saveGraphToken(userId, this.encrypt(t.refresh_token));
      this.access.set(userId, { token: t.access_token, expires: Date.now() + (t.expires_in ?? 3000) * 1000 });
      return t.access_token;
    } catch (err) {
      // The grant was revoked or ran out: the user has to connect again. Anything else may pass.
      if (err instanceof oidc.ResponseBodyError && err.error === 'invalid_grant' && this.db.graphToken(userId) === stored) {
        this.forget(userId, null);
        this.changed(userId, 'disconnect', 'Microsoft revoked the grant');
      }
      return null;
    }
  }

  /** `sent` is false when there was no token to ask Microsoft with: then the 401 is the office's own. */
  private async graph(userId: string, method: string, path: string, body?: unknown, headers: Record<string, string> = {}, timeoutMs = 10000): Promise<{ status: number; json: any; sent?: boolean; retryAfter?: number }> {
    const token = await this.token(userId);
    if (!token) return { status: 401, json: null, sent: false };
    const res = await fetch(this.config.teams!.graphUrl + path, {
      method, headers: { authorization: `Bearer ${token}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers },
      body: body !== undefined ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(timeoutMs),
    });
    if (res.status === 401) this.access.delete(userId);
    const text = await res.text();
    let json: any = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
    return { status: res.status, json, sent: true, ...(res.status === 429 || res.status === 503 ? { retryAfter: Number(res.headers.get('retry-after')) || 0 } : {}) };
  }

  private userOf(memberId: string): UserRow | undefined {
    const row = this.db.member(memberId);
    return row && this.connected.has(row.user_id) ? this.db.getUser(row.user_id) : undefined;
  }

  // ---- presence -----------------------------------------------------------------------------

  /**
   * Teams -> office, for everyone who is online and connected. Never rejects: it is started from
   * timers and in passing, where nobody would catch that. One poll at a time, and none after `stop`.
   */
  poll(): Promise<void> {
    if (this.stopped) return Promise.resolve();
    this.polling ??= this.pollOnce()
      .catch(err => this.note('teams.poll.failed', { detail: withoutLinks(String((err as Error)?.message ?? err)).slice(0, 200) }))
      .finally(() => { this.polling = null; });
    return this.polling;
  }

  /** Reads one member's calendar again for the bookings of rooms, with nobody waiting: after they booked or cancelled. */
  refreshBookings(userId: string): void { this.background(() => this.bookings.refreshUser(userId), () => {}); }

  /** Until when presence is read per person, because Graph refused to answer it as the application. */
  private appOffUntil = 0;

  /** Until when Microsoft asked not to be asked for presences at all (429 with Retry-After). */
  private throttledUntil = 0;
  /** Polls in a row that did not confirm what is shown about a member, per member. */
  private unconfirmed = new Map<string, number>();

  private async pollOnce(): Promise<void> {
    // Switched off by the owners: nothing is read.
    if (!this.runtime.switchOn('teamsPresence')) { this.unconfirmed.clear(); this.runtime.settlePresence(); return; }
    const confirmed = new Set<string>();
    try { await this.readPresence(confirmed); } finally { if (!this.stopped) { this.expireNotes(confirmed); this.runtime.settlePresence(); } }
  }

  /**
   * What Teams said about someone is shown only while Teams keeps saying it. A member whom a few
   * polls in a row brought no answer for (left out of an answer, or the polls failed) loses the
   * note: "in a call" from an hour ago is worse than nothing.
   */
  private expireNotes(confirmed: Set<string>): void {
    for (const m of [...this.runtime.members()]) {
      if (confirmed.has(m.id) || !(m.teams || m.teamsNote || m.teamsActivity)) { this.unconfirmed.delete(m.id); continue; }
      const n = (this.unconfirmed.get(m.id) ?? 0) + 1;
      if (n < UNCONFIRMED_POLLS) { this.unconfirmed.set(m.id, n); continue; }
      this.unconfirmed.delete(m.id);
      this.runtime.clearTeamsNote(m.id);
    }
  }

  /** Microsoft says it is asked too often: nothing is asked for as long as it says (a minute when it names no time, an hour at most). */
  private throttled(retryAfter: number | undefined, how: string): void {
    const wait = Math.min(3600, Math.max(1, Number(retryAfter) || 60)) * 1000;
    if (this.now() + wait > this.throttledUntil) this.throttledUntil = this.now() + wait;
    this.note('teams.presence.throttled', { how, retryInSeconds: Math.round(wait / 1000) });
  }

  private async readPresence(confirmed: Set<string>): Promise<void> {
    if (this.now() < this.throttledUntil) return;
    if (this.organisation && this.now() >= this.appOffUntil && await this.pollAsApp(confirmed)) return;
    if (this.stopped) return;
    if (this.runtime.teamsForAll) {
      // From here on only people in the office are read: what was known about the others would go stale.
      this.runtime.teamsForAll = false;
      for (const m of [...this.runtime.members()]) if (!m.online) this.runtime.clearTeamsNote(m.id);
    }
    const online = [...this.runtime.members()].filter(m => m.online && !m.waiting);
    let throttled: number | null = null;
    await Promise.allSettled(online.map(async m => {
      const user = this.userOf(m.id);
      if (!user) return;
      const r = await this.graph(user.id, 'GET', '/me/presence');
      // The office closed while Microsoft answered: nothing is touched any more.
      if (this.stopped) return;
      this.last.set(user.id, { at: Date.now(), status: r.status, availability: String(r.json?.availability ?? ''), activity: String(r.json?.activity ?? ''), error: String(r.json?.error?.message ?? r.json?.error?.code ?? '') });
      if (r.status === 429) throttled = Math.max(throttled ?? 0, r.retryAfter ?? 0);
      if (r.status !== 200 || !r.json) return;
      confirmed.add(m.id);
      // Whether someone without a page open is still at work: Teams says (runtime.ts, `holdOf`).
      this.runtime.noteAvailability(m.id, String(r.json.availability ?? ''));
      // While the office itself sets the presence, or just did, Teams only echoes it.
      if (this.applied.has(m.id) || (this.quietUntil.get(m.id) ?? 0) > Date.now()) { this.runtime.blankTeamsActivity(m.id); return; }
      this.runtime.setTeamsPresence(m.id, String(r.json.availability ?? ''), String(r.json.activity ?? ''));
      this.homeWalks.presence(m.id, this.runtime.switchOn('teamsPresence') ? String(r.json.activity ?? '') : null);
      // And it says whether they may still be shown in a meeting the events put them into.
      this.events?.presence(user.subject, IN_CALL.has(String(r.json.activity ?? '')));
    }));
    if (throttled !== null && !this.stopped) this.throttled(throttled, 'per person');
    if (!this.stopped) this.events?.showAll();
  }

  /**
   * Teams -> office from one place: the presence of every member who signed in with Microsoft, in
   * the office or not, connected or not, read as the application (application permission
   * Presence.Read.All) in batches. Returns false when that did not work, and the caller reads per
   * person instead: refused by Graph (401, 403: the permission is missing), any other answer that
   * is not the presences, or no answer at all. One line each, and not tried again for a while.
   * The exception is 429, "asked too often": then nobody is asked, per person neither, for as long
   * as Microsoft says, and this returns true.
   */
  private async pollAsApp(confirmed = new Set<string>()): Promise<boolean> {
    const tenant = this.config.entra!.tenantId, t = this.config.teams!;
    const people = this.db.allMembers().filter(r => r.provider === 'entra' && r.tenant_id === tenant && r.role !== 'guest' && r.block_id == null && r.subject);
    const failed = (action: string, fields: Record<string, unknown>, waitMs: number) => {
      this.appOffUntil = this.now() + waitMs;
      this.note(action, { ...fields, retryInSeconds: Math.round(waitMs / 1000) });
      return false;
    };
    const retryMs = t.appRetryMs ?? NO_CONSENT_MS;
    const token = await this.appToken(`${new URL(t.graphUrl).origin}/.default`);
    if (this.stopped) return true;
    if (!token) return failed('teams.presence.app_refused', { status: 0, detail: 'no token as the application' }, retryMs);
    const answers = new Map<string, { availability: string; activity: string }>();
    for (let i = 0; i < people.length; i += PRESENCE_BATCH) {
      let status = 0, json: any = null, retryAfter = 0;
      try {
        const res = await fetch(`${t.graphUrl}/communications/getPresencesByUserId`, {
          method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
          body: JSON.stringify({ ids: people.slice(i, i + PRESENCE_BATCH).map(r => r.subject) }), signal: AbortSignal.timeout(10000),
        });
        status = res.status; retryAfter = Number(res.headers.get('retry-after')) || 0;
        const text = await res.text();
        try { json = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
      } catch (err) {
        if (this.stopped) return true;
        // Microsoft did not answer (the network, a timeout): read per person this time, and soon again from one place.
        return failed('teams.poll.failed', { status: 0, detail: withoutLinks(String((err as Error)?.message ?? err)).slice(0, 200) }, Math.min(retryMs, 60000));
      }
      if (this.stopped) return true;
      if (status === 429) { this.throttled(retryAfter, 'as the application'); return true; }
      if (status !== 200) {
        const said = { status, code: withoutLinks(String(json?.error?.code ?? '')).slice(0, 100), detail: withoutLinks(String(json?.error?.message ?? '')).slice(0, 200) };
        // Refused: the permission or its consent is missing. Anything else may pass sooner.
        return status === 401 || status === 403 ? failed('teams.presence.app_refused', said, retryMs) : failed('teams.poll.failed', said, Math.min(retryMs, 60000));
      }
      for (const p of json?.value ?? []) if (typeof p?.id === 'string') answers.set(p.id.toLowerCase(), { availability: String(p.availability ?? ''), activity: String(p.activity ?? '') });
    }
    this.runtime.teamsForAll = true;
    const at = Date.now();
    for (const r of people) {
      const a = answers.get(r.subject.toLowerCase());
      // Left out of the answer: what is shown about them is not confirmed (`expireNotes`).
      if (!a) continue;
      confirmed.add(r.id);
      this.last.set(r.user_id, { at, status: 200, ...a, error: '' });
      this.runtime.noteAvailability(r.id, a.availability);
      // While the office itself sets the presence, or just did, Teams only echoes it.
      if (this.applied.has(r.id) || (this.quietUntil.get(r.id) ?? 0) > Date.now()) { this.runtime.blankTeamsActivity(r.id); continue; }
      this.runtime.setTeamsPresence(r.id, a.availability, a.activity);
      this.homeWalks.presence(r.id, this.runtime.switchOn('teamsPresence') ? a.activity : null);
      this.events?.presence(r.subject, IN_CALL.has(a.activity));
    }
    this.events?.showAll();
    return true;
  }

  /** Writes again every presence of this kind the office set and still wants (the timers of `start`). */
  renew(kind: TeamsWant): void { for (const [id, want] of this.applied) if (want === kind) this.enqueue(id, want, true); }

  /** office -> Teams. Changes for one member are applied in order. */
  private enqueue(memberId: string, want: TeamsWant | null, renew = false): void {
    const prev = this.queues.get(memberId) ?? Promise.resolve();
    this.queues.set(memberId, prev.then(() => this.apply(memberId, want, renew)).catch(() => {}));
  }

  private async apply(memberId: string, want: TeamsWant | null, renew: boolean): Promise<void> {
    const user = this.userOf(memberId);
    const before = this.applied.get(memberId) ?? null;
    if (!user) { this.applied.delete(memberId); return; }
    if (before === want && !renew) return;
    // A renewal that comes after the wanted state changed renews nothing: what is wanted now was queued before it.
    if (renew && before !== want) return;
    const base = `/users/${user.subject}/presence`;
    const sessionId = this.config.entra!.clientId;
    this.quietUntil.set(memberId, Date.now() + QUIET_MS);
    // What Teams says from now on is the office's own echo: the member's page reads nothing from it.
    this.runtime.blankTeamsActivity(memberId);
    // Do not disturb and "be right back" are the member's own choice, so both are their preferred presence: one replaces the other
    // without being cleared in between, and the preferred presence is cleared only when neither is wanted any more.
    const preferred = (w: TeamsWant | null) => w === 'dnd' || w === 'brb' || w === 'focus';
    if (before === 'call' && want !== 'call') await this.write(user.id, `${base}/clearPresence`, { sessionId });
    if (preferred(before) && !preferred(want)) await this.write(user.id, `${base}/clearUserPreferredPresence`, {});
    if (want === 'call') await this.write(user.id, `${base}/setPresence`, { sessionId, availability: 'Busy', activity: 'InACall', expirationDuration: 'PT10M' });
    if (want === 'dnd') await this.write(user.id, `${base}/setUserPreferredPresence`, { availability: 'DoNotDisturb', activity: 'DoNotDisturb', expirationDuration: 'PT8H' });
    // A short break: if the office never says "back" (the server stopped), Teams forgets it by itself after an hour.
    if (want === 'brb') await this.write(user.id, `${base}/setUserPreferredPresence`, { availability: 'BeRightBack', activity: 'BeRightBack', expirationDuration: 'PT1H' });
    // "Bin konzentriert": Busy. Graph lets nobody set Teams' own "Focusing" (an activity of Viva Insights, under do not disturb, which
    // would silence Teams too); Busy is what a preferred presence offers between Available and DoNotDisturb, and Teams still notifies.
    if (want === 'focus') await this.write(user.id, `${base}/setUserPreferredPresence`, { availability: 'Busy', activity: 'Busy', expirationDuration: 'PT1H' });
    if (want) {
      this.applied.set(memberId, want);
      // Whatever Teams said before no longer holds.
      this.runtime.setTeamsPresence(memberId, '', '');
    } else this.applied.delete(memberId);
    this.quietUntil.set(memberId, Date.now() + QUIET_MS);
  }

  // ---- calendar -----------------------------------------------------------------------------

  async calendar(user: UserRow, from: Date, to: Date): Promise<CalendarEvent[]> {
    if (!this.runtime.switchOn('teamsCalendar')) throw SWITCHED_OFF();
    if (!this.connected.has(user.id)) throw new TeamsError('Connect Microsoft Teams in the settings first', 409, 'connect_required');
    const query = new URLSearchParams({
      startDateTime: from.toISOString(), endDateTime: to.toISOString(), $orderby: 'start/dateTime', $top: '50',
      $select: 'subject,start,end,isAllDay,isCancelled,onlineMeeting,location,locations,attendees',
    });
    const r = await this.graph(user.id, 'GET', `/me/calendarView?${query}`, undefined, { prefer: 'outlook.timezone="UTC"' });
    if (r.status !== 200) throw new TeamsError(r.status === 401 ? 'Connect Microsoft Teams again' : 'Microsoft did not return the calendar', r.status === 401 ? 409 : 502, r.status === 401 ? 'reconnect_required' : 'calendar_failed');
    const utc = (v: any) => `${String(v?.dateTime ?? '').slice(0, 19)}Z`;
    return (r.json?.value ?? []).filter((e: any) => !e.isCancelled).map((e: any): CalendarEvent => ({
      subject: String(e.subject ?? '').slice(0, 200) || '(no subject)', start: utc(e.start), end: utc(e.end), allDay: !!e.isAllDay,
      joinUrl: safeUrl(e.onlineMeeting?.joinUrl), location: String(e.location?.displayName ?? '').slice(0, 120),
      roomAreaId: this.bookings.roomsOf(e)[0] ?? null,
    }));
  }

  // ---- meetings -----------------------------------------------------------------------------

  /**
   * The Teams meeting for where a member stands: the room's, or the one of the group they stand in.
   * The first to ask who has Teams connected creates it with their own account. Everyone after gets
   * the same link, guests and people without Teams connected included. A room keeps its link (see
   * `roomLink`), a group loses it a while after it dissolved (see `groupsChanged`). The link goes
   * to the people who stand there and ask, and to nobody and nowhere else: not to someone a locked
   * conversation in that room keeps out.
   *
   * While a booking with a Teams meeting runs in a room, that meeting is handed to its organiser
   * and to who is invited to it (`booking`), and to nobody else: a booked meeting belongs to the
   * people Outlook names. Everyone else in the room gets the room's own meeting as always, and
   * `booked` says that a booking runs. A member is also told what it is called and until when
   * (`bookedMeeting`; nothing of a private one), a guest is told no more than that.
   *
   * `prepare`: the page asks ahead, while the person stands still with someone, so that the link is
   * at hand the moment they press the button (the browser opens a tab only during the click). The
   * meeting is made, or found, exactly as for a press and under the same key (one per room, one
   * per group), but nothing else happens: nobody is told, the room or group is not shown as having
   * a meeting, and the log says nothing. That happens when someone opens it (`openMeeting`): the next
   * request without `prepare` from anyone there. `created` then says whether this request started it.
   * Nothing is prepared for the room's own meeting while a booked meeting runs there (one with a
   * Teams link, or a meeting of a calendar that holds the room): `booked`.
   */
  /**
   * The meeting of where the member stands (`answerMeeting`). Handed in a room to someone about to
   * join it: kept, so that they walk back to the desk when they hang up (home-walks.ts).
   */
  async meeting(user: UserRow, memberId: string, opts: { prepare?: boolean; opened?: { key: string; url: string } } = {}): Promise<{ url: string; scope: 'room' | 'group'; id: number | string; name: string; created: boolean; booking?: { subject: string; end: string; ref: string }; booked?: true; bookedMeeting?: { subject: string; end: string } }> {
    const r = await this.answerMeeting(user, memberId, opts);
    if (!opts.prepare && r.scope === 'room' && typeof r.id === 'number') { try { this.homeWalks.joined(memberId, r.booking?.ref ?? `room:${r.id}`, r.id, this.activityNow(memberId, user.id)); } catch { /* the meeting is handed all the same */ } }
    return r;
  }
  private async answerMeeting(user: UserRow, memberId: string, { prepare = false, opened: report }: { prepare?: boolean; opened?: { key: string; url: string } } = {}): Promise<{ url: string; scope: 'room' | 'group'; id: number | string; name: string; created: boolean; booking?: { subject: string; end: string; ref: string }; booked?: true; bookedMeeting?: { subject: string; end: string } }> {
    if (!this.runtime.switchOn('teamsMeetings')) throw SWITCHED_OFF();
    const place = this.runtime.placeOf(memberId);
    if (!place) throw NOBODY_HERE();
    if (this.runtime.lockedOut(memberId)) throw LOCKED();
    const running: Booking | null = place.scope === 'room' ? this.bookings.running(place.id) : null;
    const booked = running?.joinUrl ? running : null, guest = this.db.member(memberId)?.role === 'guest';
    const told = booked && { subject: booked.subject, end: new Date(booked.end).toISOString() };
    // The page says it opened a link it kept, perhaps a while ago and somewhere else. That opens the
    // meeting of where the person stands only when it is that place and that link: a report must not
    // act as a press at a place the person walked to since. Nothing happens otherwise.
    const invited = !!(booked && told && !guest && this.bookings.invited(booked, user));
    // For who joins the booked meeting: the name the office would carry it under ('cal:<id>', calendar-meetings.ts), so that the page knows it again in `inMeeting`.
    const joined = invited ? { ...told!, ref: refOf(booked!.joinUrl!) } : null;
    const answer = (url: string, created: boolean) => ({ url, scope: place.scope, id: place.id, name: place.name, created, ...(told ? { booked: true as const, ...(guest ? {} : { bookedMeeting: told }) } : {}) });
    if (report) {
      const current = place.scope === 'room' ? this.storedRoomLinks().get(place.id) : this.meetingOfGroup(place.id)?.url;
      if (report.key !== place.key || !current || current !== report.url) throw STALE_REPORT();
      // In someone's hands now, and opened: not replaced under them for a while (`roomLink`).
      if (place.scope === 'room') this.handedAt.set(place.id, this.now());
      const created = this.openMeeting(place, memberId);
      // A booking began since the link was kept: told as at a press, so the page can open that one too.
      return joined ? { url: booked!.joinUrl!, scope: place.scope, id: place.id, name: place.name, created, booking: joined } : answer(current, created);
    }
    if (joined) return { url: booked!.joinUrl!, scope: place.scope, id: place.id, name: place.name, created: false, booking: joined };
    // While a booking with a Teams meeting runs in the room, or a meeting of a calendar holds it, the
    // room's meeting is that one: nothing is made or handed out in the background for the room's
    // own. Who is not invited still gets the room's own meeting at a press, as always. Of two that
    // overlap, `running` names one with a Teams link first, so this holds whenever any running booking
    // has one: the page asks the same of all of them (net/prepare.ts, `bookedMeetingRuns`).
    if (prepare && booked) throw BOOKED();
    // Opened by this request: the people there are told, and the room or the group shows a meeting.
    const opened = () => !prepare && this.openMeeting(place, memberId);
    // Who holds the link of a group, and under which key: told when the office lets the meeting go.
    const hand = () => { if (place.scope === 'group') { const gm = this.meetingOfGroup(place.id); if (gm) { gm.handed ??= new Map(); let who = gm.handed.get(place.key); if (!who) gm.handed.set(place.key, who = new Set()); who.add(memberId); } } };
    const existing = place.scope === 'room' ? this.roomLink(place.id, memberId) : this.meetingOfGroup(place.id)?.url;
    if (existing) { hand(); return answer(existing, opened()); }
    // Two people asking together must not create two meetings, and a press while the page prepares neither.
    const waiting = this.making.get(place.key);
    if (waiting) {
      const url = await waiting;
      // Whoever walked away while Microsoft answered is no longer one of the people it is for.
      if (this.runtime.placeOf(memberId)?.key !== place.key) throw NOBODY_HERE();
      if (this.runtime.lockedOut(memberId)) throw LOCKED();
      if (place.scope === 'room') this.handed.get(place.id)?.add(memberId);
      hand();
      return answer(url, opened());
    }
    if (!this.connected.has(user.id)) throw new TeamsError('Nobody has started this meeting yet. Someone who has connected Microsoft Teams has to start it.', 409, 'connect_required');
    const subject = meetingSubject(place, user.lang, this.config.defaultLang);
    // Kept as made in the background first. `openMeeting` below makes it the meeting everyone sees.
    const making = this.create(user, subject).then(({ url, id }) => {
      if (place.scope === 'room') {
        // A link the office cannot keep is a link nobody may be given: the next one to ask would get
        // another meeting. So this meeting goes again, and the one who asked is told that it failed.
        try { this.saveRoomLink(place.id, url, user.id, memberId, id); } catch (err) {
          this.deleteAtMicrosoft(user.id, id, undefined, place.key);
          this.note('teams.meeting.not_kept', { place: place.key, detail: withoutLinks(err instanceof Error ? err.message : String(err)) });
          throw MEETING_FAILED();
        }
        // Listened to from the start: the link is in someone's hands from now on, opened or not.
        this.events?.watch(place.key, url);
      } else if (this.runtime.placeOf(memberId)?.key === place.key) {
        const ref = `group:${randomBytes(9).toString('base64url')}`;
        this.groupMeetings.set(ref, { ref, url, by: user.id, graphId: id, groupId: place.id, members: this.runtime.membersAt(place), goneAt: 0, prepared: true });
        // Listened to from the start: the link is in someone's hands from now on, opened or not.
        this.events?.watch(ref, url);
      } else {
        // The group dissolved while Microsoft answered. Nobody will ever get this link, so the meeting goes again.
        this.deleteAtMicrosoft(user.id, id, undefined, place.key);
        throw new TeamsError('The conversation ended before the meeting was ready.', 409, 'nobody_here');
      }
      return url;
    }).finally(() => this.making.delete(place.key));
    this.making.set(place.key, making);
    const url = await making;
    hand();
    // A press that waited for this one may have opened it already: only one of them says so.
    return answer(url, opened());
  }
  private making = new Map<string, Promise<string>>();

  /**
   * Someone opens the meeting of a place that was only prepared until now: the room or the group
   * is shown as having a meeting, and the others who stand there are told. (The office listens to
   * who is inside from the moment the meeting is made.) Says whether it did that; false for a
   * meeting that was open already.
   */
  private openMeeting(place: { scope: 'room'; id: number; key: string } | { scope: 'group'; id: string; key: string }, memberId: string): boolean {
    if (place.scope === 'room') {
      let link: RoomLink | null = null;
      try { link = JSON.parse(this.db.setting(ROOM_KEY + place.id) ?? 'null'); } catch { /* unreadable: as good as none */ }
      if (!link?.prepared) return false;
      const { prepared: _, ...open } = link;
      this.db.setSetting(ROOM_KEY + place.id, JSON.stringify(open));
      this.runtime.setMeeting({ scope: 'room', id: place.id }, true);
    } else {
      const gm = this.meetingOfGroup(place.id);
      if (!gm?.prepared) return false;
      delete gm.prepared;
      this.runtime.setMeeting(place, true);
    }
    // Told to the people it is for, which leaves out whoever a locked conversation keeps out. `from`
    // is empty when nobody in the office is known to have opened it (`openedOutside`): the page then says it without a name.
    this.runtime.notify(this.runtime.membersAt(place).filter(id => id !== memberId && !this.runtime.lockedOut(id)), { kind: 'meeting', from: memberId, scope: place.scope, id: place.id });
    return true;
  }

  /**
   * Microsoft reports someone inside a meeting the office still holds as prepared: a page opened
   * it and could not tell the office (it went offline, the person walked on). It is opened now as
   * if someone had pressed, with nobody named as having started it, and one line in the log says
   * that it was opened outside the office. A group's meeting that waits for its people has no group
   * to show it on: it only stops being prepared.
   */
  openedOutside(meeting: string): void {
    let place: { scope: 'room'; id: number; key: string } | { scope: 'group'; id: string; key: string } | null = null;
    if (meeting.startsWith('room:')) {
      const id = Number(meeting.slice('room:'.length));
      let link: RoomLink | null = null;
      try { link = JSON.parse(this.db.setting(ROOM_KEY + id) ?? 'null'); } catch { /* unreadable: as good as none */ }
      if (!link?.prepared) return;
      place = { scope: 'room', id, key: meeting };
    } else {
      const gm = this.groupMeetings.get(meeting);
      if (!gm?.prepared) return;
      if (!gm.groupId) { delete gm.prepared; this.note('meeting.opened_outside', { place: 'group' }); return; }
      place = { scope: 'group', id: gm.groupId, key: `group:${gm.groupId}` };
    }
    if (this.openMeeting(place, '')) this.note('meeting.opened_outside', { place: place.scope === 'room' ? `room ${this.runtime.areaName(place.id) ?? place.id}` : 'conversation' });
  }

  /**
   * Microsoft refused to let the office listen to a meeting it had made, at its first try or, when
   * Graph could not reach the notification address at first, at the try where that turned into a
   * refusal (about a quarter of an hour later, meeting-events.ts). A meeting that is still only
   * prepared goes at once, with a plain delete: its link was never reported opened, so nobody can
   * be inside, and without the reports it could never be deleted later. One that was opened stays,
   * as any other.
   */
  private refusedAtStart(meeting: string): void {
    if (meeting.startsWith('room:')) {
      const id = Number(meeting.slice('room:'.length));
      let link: RoomLink | null = null;
      try { link = JSON.parse(this.db.setting(ROOM_KEY + id) ?? 'null'); } catch { /* unreadable: as good as none */ }
      if (link?.prepared) this.clearRoomLink(id, undefined, 'delete');
      return;
    }
    const gm = this.groupMeetings.get(meeting);
    if (gm?.prepared) this.dropGroupMeeting(gm, undefined, 'delete');
  }

  /**
   * Creates the meeting as the person who asked. What Teams would otherwise take from the
   * organiser's own defaults is said here: no attendance report, no recording by itself, and only
   * people of the organisation walk straight in, everyone else waits in the lobby.
   *
   * Refusals: Microsoft not answering, or answering with anything but a meeting, is
   * `meeting_failed`. A connection the office believed in and Microsoft does not (the grant is
   * gone, or Graph refuses a token that was just made) is `reconnect_required`, and the person is
   * marked as not connected, so that their page offers to connect again.
   */
  private async create(user: UserRow, subject: string): Promise<{ url: string; id: string }> {
    const now = new Date();
    const body = {
      subject, startDateTime: now.toISOString(), endDateTime: new Date(now.getTime() + 3600000).toISOString(),
      allowAttendanceReport: false, recordAutomatically: false, lobbyBypassSettings: { scope: 'organization' },
    };
    const ask = () => this.graph(user.id, 'POST', '/me/onlineMeetings', body).catch(() => { throw MEETING_FAILED(); });
    let r = await ask();
    // Refused with a token from memory: once more with a new one, before the person is sent to connect again.
    if (r.status === 401 && r.sent) r = await ask();
    if (r.status === 401) {
      // Without a token there are two cases: the grant is gone (then `refresh` has forgotten the
      // connection already), or Microsoft's sign-in did not answer, which says nothing about the connection.
      if (!r.sent && this.connected.has(user.id)) throw MEETING_FAILED();
      if (this.connected.has(user.id)) {
        this.forget(user.id, null);
        this.changed(user.id, 'disconnect', 'Microsoft Graph refused the connection');
      }
      throw new TeamsError('Microsoft Teams has to be connected again.', 409, 'reconnect_required');
    }
    const url = safeUrl(r.json?.joinWebUrl);
    if (r.status >= 300 || !url) throw MEETING_FAILED();
    return { url, id: typeof r.json?.id === 'string' ? r.json.id : '' };
  }

  /**
   * Deletes a meeting at Microsoft, as its organiser, so that its link stops working. Nobody waits
   * for that, and when it does not work there is one line in the log and nothing else: the link is
   * forgotten here either way. `token`: a Graph token of the organiser, null when there is none
   * any more, undefined to ask for one.
   *
   * Deleting ends the meeting for whoever sits in it, so this is only called where that is wanted
   * or cannot happen: see `mayDelete`.
   */
  private deleteAtMicrosoft(userId: string, graphId: string, token: string | null | undefined, place: string): void {
    // A link from before the office kept the ids.
    if (!graphId) return;
    this.background(async () => {
      const access = token !== undefined ? token : this.connected.has(userId) ? await this.token(userId) : null;
      if (!access) return this.note('teams.meeting.delete_failed', { place, reason: "the organiser's Teams connection is gone, the meeting stays at Microsoft" });
      const res = await fetch(`${this.config.teams!.graphUrl}/me/onlineMeetings/${encodeURIComponent(graphId)}`, { method: 'DELETE', headers: { authorization: `Bearer ${access}` }, signal: AbortSignal.timeout(10000) });
      // 404: it is gone already, which is what was wanted.
      if (res.status >= 300 && res.status !== 404) this.note('teams.meeting.delete_failed', { place, reason: 'Microsoft refused', status: res.status });
    }, err => this.note('teams.meeting.delete_failed', { place, reason: withoutLinks(String((err as Error)?.message ?? err)).slice(0, 200) }));
  }

  /**
   * Whether a meeting the office lets go of may also be deleted at Microsoft. People may still be
   * talking in it: a link is handed out and then lives in their Teams, whatever the office does.
   *
   *   'delete'    the organiser disconnected or was removed, or an owner threw the link away: the
   *               meeting is theirs to end, and it is deleted as before.
   *   'if empty'  the office lets go by itself (a room link after a day, a group that is gone, a
   *               merge). Deleted only when Microsoft's own reports say that nobody is inside
   *               (meeting-events.ts, `inUse`). Without those reports, or while they cannot be
   *               trusted to be whole, the office only forgets the link and the meeting stays
   *               valid at Microsoft. One line in the log says so.
   */
  private mayDelete(ref: string, how: 'delete' | 'if empty', place: string): boolean {
    if (how === 'delete') return true;
    const use = this.events ? this.events.inUse(ref) : 'unknown';
    if (use === 'empty') return true;
    this.note('teams.meeting.kept', { place, reason: !this.events ? 'the office is not told who is inside its meetings, so the meeting stays at Microsoft' : use === 'occupied' ? 'Microsoft reports someone inside, so the meeting stays at Microsoft' : 'not known to be empty, so the meeting stays at Microsoft' });
    return false;
  }

  // ---- meetings of groups -----------------------------------------------------------------------

  private meetingOfGroup(groupId: string): GroupMeeting | undefined {
    for (const gm of this.groupMeetings.values()) if (gm.groupId === groupId) return gm;
    return undefined;
  }
  /**
   * How a meeting that is listened to shows in `inMeeting` of a member: a room's under its own
   * name, a group's under the id of the group it belongs to now. One that waits for its people
   * shows as nothing.
   */
  private shownAs(meeting: string): string | null {
    if (!meeting.startsWith('group:')) return meeting;
    const groupId = this.groupMeetings.get(meeting)?.groupId;
    return groupId ? `group:${groupId}` : null;
  }

  /**
   * Groups form and dissolve by where people stand, and people shift about while they talk: one
   * steps aside, a third walks up, two groups become one. The Teams meeting must not end under
   * them for that. So when the group of a meeting is gone, the meeting waits (`GROUP_GRACE_MS`) for
   * its people: the first group that holds at least two of them, has no meeting and is offered its
   * own takes it over, link, subscription, list of who is in and all. That covers a group that
   * re-forms and a group that merges into one without a meeting. Where both groups of a merge had
   * one, the one of the larger group stays. A meeting nobody took over in time is dropped.
   *
   * A group whose people all stand in a room is offered the room's meeting (runtime, `placeOf`).
   * A meeting of its own could not be reached by anyone there, so it waits in the same way.
   */
  private groupsChanged(gone: { id: string; memberIds: string[] }[]): void {
    try {
      const now = this.now();
      const groups = [...this.runtime.groups()];
      const own = (g: { id: string; memberIds: string[] }) => g.memberIds.filter(id => this.runtime.placeOf(id)?.key === `group:${g.id}`);
      let changed = false;
      const wait = (gm: GroupMeeting, members: string[]) => {
        if (!gm.prepared) this.runtime.setMeeting({ scope: 'group', id: gm.groupId! }, false);
        gm.groupId = null; gm.members = members; gm.goneAt = now;
        changed = true;
      };
      for (const gm of this.groupMeetings.values()) {
        if (!gm.groupId) continue;
        const lost = gone.find(g => g.id === gm.groupId);
        const group = groups.find(g => g.id === gm.groupId);
        if (lost) wait(gm, lost.memberIds);
        else if (!group) wait(gm, gm.members);
        else if (!own(group).length) wait(gm, group.memberIds);
      }
      // Largest first: of two meetings that want the same group, the one of the larger group gets it.
      const waiting = [...this.groupMeetings.values()].filter(gm => !gm.groupId && now - gm.goneAt < GROUP_GRACE_MS).sort((a, b) => b.members.length - a.members.length);
      for (const gm of waiting) {
        const shared = (g: { memberIds: string[] }) => g.memberIds.filter(id => gm.members.includes(id)).length;
        const heir = groups.filter(g => shared(g) >= 2 && own(g).length).sort((a, b) => shared(b) - shared(a))[0];
        if (!heir) continue;
        const has = this.meetingOfGroup(heir.id);
        // `members` of the one it has is still who was in that group before this change. A meeting
        // someone opened goes before one that was only prepared, whatever the size of the groups.
        if (has && ((gm.prepared && !has.prepared) || (!!has.prepared === !!gm.prepared && has.members.length >= gm.members.length))) continue;
        if (has) this.dropGroupMeeting(has, undefined, 'if empty');
        gm.groupId = heir.id; gm.goneAt = 0;
        if (!gm.prepared) this.runtime.setMeeting({ scope: 'group', id: heir.id }, true);
        changed = true;
      }
      for (const gm of this.groupMeetings.values()) {
        const group = gm.groupId && groups.find(g => g.id === gm.groupId);
        if (group) gm.members = group.memberIds;
      }
      // Who is shown inside which meeting goes by the group a meeting belongs to.
      if (changed) this.events?.showAll();
    } catch (err) {
      this.note('teams.error', { detail: withoutLinks(String((err as Error)?.message ?? err)).slice(0, 200) });
    }
  }

  /**
   * Drops the meetings of groups that are gone for longer than the people get to come together
   * again. One that Microsoft reports people inside is kept on, listened to and offered to nobody,
   * until they have left: then it can be deleted at Microsoft as well. The reports forget people
   * they heard nothing about for hours (meeting-events.ts, STALE_MS), so that wait ends.
   */
  expireGroupMeetings(now = this.now()): void {
    for (const gm of [...this.groupMeetings.values()]) {
      if (gm.groupId || now - gm.goneAt < GROUP_GRACE_MS) continue;
      if (this.events?.inUse(gm.ref) === 'occupied') continue;
      this.dropGroupMeeting(gm, undefined, 'if empty');
    }
  }

  /**
   * A meeting that was only prepared is treated like any other: the office cannot know that nobody
   * opened its link (the page may have opened it and not been able to say so), so it is deleted
   * at Microsoft only as `mayDelete` allows. Whoever was handed the link is told that it is gone.
   */
  private dropGroupMeeting(gm: GroupMeeting, token: string | null | undefined, how: 'delete' | 'if empty'): void {
    if (!this.groupMeetings.delete(gm.ref)) return;
    if (!gm.prepared && gm.groupId) this.runtime.setMeeting({ scope: 'group', id: gm.groupId }, false);
    for (const [key, who] of gm.handed ?? []) this.gone([...who], key, !!gm.prepared);
    // Asked before the office stops listening: afterwards nothing is known about the meeting.
    const gone = this.mayDelete(gm.ref, how, 'group');
    this.events?.unwatch(gm.ref);
    if (gone) this.deleteAtMicrosoft(gm.by, gm.graphId, token, 'group');
  }

  /**
   * Tells the people who were handed a link that the office let its meeting go, so that their page
   * does not open it from what it keeps (net/prepare.ts). No link in it, and nobody else is told:
   * that a place had a meeting prepared is nobody else's to know. `unopened`: it was only prepared.
   */
  private gone(memberIds: string[], key: string, unopened: boolean): void {
    try { this.runtime.notify(memberIds, { kind: 'meetingGone', key, unopened }); } catch { /* nobody to tell */ }
  }

  // ---- meetings of rooms ------------------------------------------------------------------------

  /** Who was handed the current link of a room since the server started. Not known for links from before. */
  private handed = new Map<number, Set<string>>();

  /** Keeps a new link as prepared: nobody is told of it until someone opens it (`openMeeting`). */
  private saveRoomLink(roomId: number, url: string, byUserId: string, memberId: string, graphId: string): void {
    const link: RoomLink = { url, at: Date.now(), by: byUserId, meeting: graphId, prepared: true };
    this.db.setSetting(ROOM_KEY + roomId, JSON.stringify(link));
    this.handed.set(roomId, new Set([memberId]));
    this.handedAt.set(roomId, this.now());
  }
  /**
   * The link of a meeting someone is in, to go back to it in Teams after walking out of its room
   * (the page's notice "You're still in …"). Only for a meeting the office knows them to be in, or
   * one they are invited to: a room's own meeting while Microsoft reports them inside it
   * (`inMeeting` 'room:<id>'), a meeting of a calendar while Microsoft reports them inside it or
   * they are among its invited. Nobody learns a link here they could not open anyway. Refused with
   * `not_inside` otherwise, `switched_off` while what feeds it is off.
   */
  rejoinUrl(memberId: string, meeting: string): string {
    const m = this.runtime.member(memberId);
    if (meeting.startsWith('room:')) {
      if (!this.runtime.switchOn('teamsMeetings')) throw SWITCHED_OFF();
      const url = m?.inMeeting === meeting ? this.storedRoomLinks(true).get(Number(meeting.slice(5))) : undefined;
      if (url) return url;
    } else if (meeting.startsWith('cal:')) {
      if (!this.runtime.switchOn('scheduledMeetings') || !this.runtime.switchOn('meetingDisplay')) throw SWITCHED_OFF();
      const cal = this.calendarMeetings?.meetings.get(meeting);
      if (cal && (m?.inMeeting === meeting || this.invitedTo(cal).includes(memberId))) return cal.url;
    }
    throw new TeamsError('You are not in that meeting.', 409, 'not_inside');
  }

  /** When the link of a room was made, or last reported opened by a page that kept it. */
  private handedAt = new Map<number, number>();

  /** The rooms that have a link, as stored. `opened`: only those someone opened, not those only prepared. */
  private storedRoomLinks(opened = false): Map<number, string> {
    const out = new Map<number, string>();
    for (const { key, value } of this.db.settingsWith(ROOM_KEY)) {
      try {
        const link = JSON.parse(value), url = safeUrl(link?.url);
        if (url && !(opened && link?.prepared)) out.set(Number(key.slice(ROOM_KEY.length)), url);
      } catch { /* unreadable: as good as none */ }
    }
    return out;
  }

  /**
   * Forgets the link of a room. The next person who asks and has Teams connected opens a new
   * meeting. Whether the old one is deleted at Microsoft too: see `mayDelete`. `token` as for
   * `deleteAtMicrosoft`.
   */
  clearRoomLink(roomId: number, token?: string | null, how: 'delete' | 'if empty' = 'delete'): boolean {
    const stored = this.db.setting(ROOM_KEY + roomId);
    let link: Partial<RoomLink> | null = null;
    try { link = JSON.parse(stored ?? 'null'); } catch { /* unreadable: nothing to delete at Microsoft */ }
    this.db.deleteSetting(ROOM_KEY + roomId);
    const held = this.handed.get(roomId);
    this.handed.delete(roomId);
    this.handedAt.delete(roomId);
    this.runtime.setMeeting({ scope: 'room', id: roomId }, false);
    if (stored !== undefined && held) this.gone([...held], `room:${roomId}`, !!link?.prepared);
    const gone = stored !== undefined && this.mayDelete(`room:${roomId}`, how, `room:${roomId}`);
    // Nobody listens to a meeting the office no longer leads to, and nobody is shown inside it.
    this.events?.unwatch(`room:${roomId}`);
    if (gone && typeof link?.by === 'string' && typeof link.meeting === 'string') this.deleteAtMicrosoft(link.by, link.meeting, token, `room:${roomId}`);
    return stored !== undefined;
  }

  /**
   * The link of a room's meeting, for the member who asks. A link stays for a day, so that people
   * coming and going land in the same meeting, and not longer, so that whoever once had it (a
   * guest, someone who left) does not walk into what is said there weeks later.
   *
   * A link older than a day is replaced at the next request, but never under people who are using
   * it: it stays while someone else who was handed it is still standing in the room, and while
   * Microsoft reports someone inside the meeting. After a restart the server no longer knows who
   * was handed it. Then it stays while anyone else stands in the room, which errs on the side of
   * not splitting a meeting.
   */
  private roomLink(roomId: number, memberId: string): string | null {
    let saved: Partial<RoomLink> | null = null;
    try { saved = JSON.parse(this.db.setting(ROOM_KEY + roomId) ?? 'null'); } catch { /* unreadable: as good as none */ }
    const url = safeUrl(saved?.url);
    if (!saved || !url) return null;
    const known = this.handed.get(roomId);
    if (this.now() - Number(saved.at) >= ROOM_LINK_HOURS * 3600000) {
      const others = known ? [...known] : [...this.runtime.members()].map(m => m.id);
      // Made, or reported opened, a moment ago: someone holds it and may be about to open it. Never
      // for a link past HOLD_LIMIT_HOURS, so that a link handed out over and over still ends.
      const held = this.now() - (this.handedAt.get(roomId) ?? 0) < HELD_MS && this.now() - Number(saved.at) < HOLD_LIMIT_HOURS * 3600000;
      const inUse = held || this.events?.occupied(`room:${roomId}`) || others.some(id => id !== memberId && this.runtime.placeOf(id)?.key === `room:${roomId}`);
      if (!inUse) { this.clearRoomLink(roomId, undefined, 'if empty'); return null; }
    }
    if (known) known.add(memberId); else this.handed.set(roomId, new Set([memberId]));
    return url;
  }
}

/** What decrypting gives when the key is not the one that encrypted: the client secret was replaced, or the stored text is damaged. */
function isUnreadable(err: unknown): boolean {
  const code = String((err as { code?: unknown })?.code ?? ''), message = String((err as Error)?.message ?? '');
  return code.startsWith('ERR_CRYPTO') || code.startsWith('ERR_OSSL') || /authenticate data|auth(entication)? tag|Invalid/i.test(message);
}

/** Only https links are handed to clients. */
function safeUrl(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  try { return new URL(v).protocol === 'https:' ? v : null; } catch { return null; }
}
