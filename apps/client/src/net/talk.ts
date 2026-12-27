/**
 * Talking happens in Microsoft Teams. This decides what the card of a conversation or a room shows:
 * whose meeting it is, whether one was started, who is inside, and what to say when opening it did
 * not work. Nothing here touches the page or the office, so it runs in a test. The words are chosen
 * by the components.
 */

/** Read with care: an office that is a version behind does not send these fields yet. */
export const inMeetingOf = (m: object | null | undefined): string | null => {
  const v = (m as { inMeeting?: unknown } | null | undefined)?.inMeeting;
  return typeof v === 'string' && v ? v : null;
};
/** On a Teams call, as the office says (call-pairs.ts of the server): since when, and who started one at the same moment. */
export const teamsCallOf = (m: object | null | undefined): { since: number; with: string | null } | null => {
  const v = (m as { teamsCall?: unknown } | null | undefined)?.teamsCall as { since?: unknown; with?: unknown } | null | undefined;
  const since = typeof v?.since === 'string' ? Date.parse(v.since) : NaN;
  return Number.isFinite(since) ? { since, with: typeof v!.with === 'string' && v!.with ? v!.with : null } : null;
};
/** The meeting of an Outlook calendar someone is in ('cal:<id>'), as opposed to one of the office's own. */
export const scheduledOf = (m: object | null | undefined): string | null => { const v = inMeetingOf(m); return v && v.startsWith('cal:') ? v : null; };
export const meetingOf = (g: object | null | undefined): boolean => (g as { meeting?: unknown } | null | undefined)?.meeting === true;

export const roomKey = (areaId: number): string => `room:${areaId}`;
export const groupKey = (groupId: string): string => `group:${groupId}`;

/**
 * Whether the Teams meeting of a room was started. The space lists those rooms (`meetingRooms`),
 * and the conversation of a walled room says so too. Only the list knows it for a room without
 * walls (a `teams` area, where conversations carry no `roomId`) and for a room nobody talks in.
 * Read with care, since an office a version behind sends neither.
 */
export function roomHasMeeting(areaId: number, space: object | null | undefined, groups: readonly object[]): boolean {
  const listed: unknown = (space as { meetingRooms?: unknown } | null | undefined)?.meetingRooms;
  if (Array.isArray(listed) && listed.some(id => typeof id === 'number' && id === areaId)) return true;
  return groups.some(g => (g as { roomId?: unknown }).roomId === areaId && meetingOf(g));
}

/**
 * Why the office did not hand out a meeting. `not_admitted`: a guest nobody has let in yet.
 * `locked`: a locked conversation in this room keeps the person out. `reconnect_required`: the
 * office believed the person's Teams connected and Microsoft says otherwise. `microsoft`: the
 * office asked Microsoft for a meeting and got none. `blocked` is the browser refusing the new tab.
 */
export type TalkProblem = 'nobody_here' | 'locked' | 'connect_required' | 'reconnect_required' | 'teams_unavailable' | 'not_admitted' | 'rate_limited' | 'microsoft' | 'failed' | 'blocked';
const CODES = new Set(['nobody_here', 'locked', 'connect_required', 'reconnect_required', 'teams_unavailable', 'not_admitted', 'rate_limited']);

/**
 * What an answer other than 200 to `POST /api/teams/meeting` means. The office says it with a
 * code. What follows the codes reads the status alone, for an office a version behind and for
 * answers that never came from the office (a proxy in between).
 */
export function talkProblem(status: number, code: unknown): TalkProblem {
  // An office a version behind had one code with two meanings: 404 without Teams, 403 for a guest still in the lobby.
  if (code === 'teams_unavailable' && status === 403) return 'not_admitted';
  if (code === 'meeting_failed') return 'microsoft';
  if (typeof code === 'string' && CODES.has(code)) return code as TalkProblem;
  if (status === 429) return 'rate_limited';
  // An office without Teams does not have the address at all.
  if (status === 404) return 'teams_unavailable';
  if (status === 403) return 'not_admitted';
  // Microsoft did not create the meeting.
  if (status === 502) return 'microsoft';
  return 'failed';
}

/**
 * The locked conversation that keeps a person out of the meeting of the room they stand in, by its
 * id, or null. The office decides the same way (runtime, `lockedOut`): a locked conversation with
 * someone in this room, which the person is not part of.
 */
export function lockedOutBy(
  me: string, roomId: number | null,
  groups: readonly { id: string; memberIds: string[]; locked: boolean }[],
  roomOf: (memberId: string) => number | null,
): string | null {
  if (roomId == null) return null;
  return groups.find(g => g.locked && !g.memberIds.includes(me) && g.memberIds.some(id => roomOf(id) === roomId))?.id ?? null;
}

/** What the page knows about Teams for the person, which the office can correct while the page is open. */
export interface TeamsKnown { teams: { available: boolean; connected: boolean; choice: 'unset' | 'on' | 'off' }; meetingEvents: boolean }
/**
 * Takes in what the office says changed (the `teams` event of the state socket): the person's
 * Teams got connected or lost its connection without this page asking, or the office started or
 * stopped hearing who is inside its meetings. What the event does not mention stays.
 */
export function teamsAfter(known: TeamsKnown, event: { connected?: unknown; meetingEvents?: unknown }): TeamsKnown {
  let { teams, meetingEvents } = known;
  if (typeof event.connected === 'boolean' && event.connected !== teams.connected) teams = { ...teams, connected: event.connected, ...(event.connected ? { choice: 'on' as const } : {}) };
  if (typeof event.meetingEvents === 'boolean') meetingEvents = event.meetingEvents;
  return { teams, meetingEvents };
}

/** What asking for the meeting of where the person stands ended with. `offline`: the office did not answer at all. */
export type MeetingAnswer =
  /** `key` is whose meeting it is, as the office says it: "room:<areaId>" or "group:<groupId>". Empty when the office did not say. */
  | {
    ok: true; url: string; key: string;
    /** The booked meeting that runs in the room right now, for who organises it or is invited: the link is that meeting's. */
    booking: {
      subject: string; end: number;
      /** The name the office carries the booked meeting by in `inMeeting` ('cal:<id>'), where it says so: an office a version behind does not. */
      ref?: string;
    } | null;
    /**
     * A booked meeting runs in the room and the person is not invited to it: the link is the room's
     * own meeting. What it is called and until when is told to members only (`subject` null for a
     * guest, and empty for a private one), so there may be nothing but the fact.
     */
    uninvited: { subject: string | null; end: number | null } | null;
  }
  | { ok: false; problem: TalkProblem | 'offline'; /** Seconds to wait, when the office asked for that. */ wait: number };

/** What the office answered when asked for the way back into a meeting (`POST /api/teams/meeting/rejoin`). */
export type RejoinAnswer = { ok: true; url: string } | { ok: false; code: 'not_inside' | 'rate_limited' | 'offline' | 'failed'; wait: number };
export function rejoinAnswer(status: number, json: any, retryAfter = 0): RejoinAnswer {
  if (status === 200 && typeof json?.url === 'string' && json.url) return { ok: true, url: json.url };
  if (status === 0) return { ok: false, code: 'offline', wait: 0 };
  const code = json?.code;
  if (status === 429 || code === 'rate_limited') return { ok: false, code: 'rate_limited', wait: Math.max(1, Math.ceil(Number(json?.retryAfter) || retryAfter || 1)) };
  if (code === 'not_inside') return { ok: false, code: 'not_inside', wait: 0 };
  return { ok: false, code: 'failed', wait: 0 };
}

/**
 * Reads the answer to `POST /api/teams/meeting`: `{ url, scope, id, created }`, with `id` a number
 * for a room and a text for a conversation. `retryAfter` is the header of that name, in seconds.
 */
export function meetingAnswer(status: number, json: any, retryAfter = 0): MeetingAnswer {
  if (status === 200 && typeof json?.url === 'string' && json.url) {
    const { scope, id } = json;
    const key = scope === 'room' && Number.isInteger(id) ? roomKey(id) : scope === 'group' && typeof id === 'string' && id ? groupKey(id) : '';
    const end = Date.parse(String(json.booking?.end ?? ''));
    const ref = json.booking?.ref;
    const booking = json.booking && typeof json.booking === 'object' && Number.isFinite(end)
      ? { subject: typeof json.booking.subject === 'string' ? json.booking.subject : '', end, ...(typeof ref === 'string' && /^cal:[0-9a-f]{16}$/.test(ref) ? { ref } : {}) } : null;
    const other = json.bookedMeeting && typeof json.bookedMeeting === 'object' ? json.bookedMeeting : null, otherEnd = Date.parse(String(other?.end ?? ''));
    const uninvited = json.booked === true && !booking ? { subject: typeof other?.subject === 'string' ? other.subject as string : null, end: Number.isFinite(otherEnd) ? otherEnd : null } : null;
    return { ok: true, url: json.url, key, booking, uninvited };
  }
  const problem = status === 200 ? 'failed' : talkProblem(status, json?.code);
  return { ok: false, problem, wait: problem === 'rate_limited' ? Math.max(1, Math.ceil(retryAfter || Number(json?.retryAfter) || 30)) : 0 };
}

export interface CardInput {
  me: { id: string; guest: boolean; inMeeting: string | null };
  /** The conversation the person is part of. Its `meeting` is the room's only inside walls: see `roomHasMeeting`. */
  group: { id: string; memberIds: string[]; locked: boolean; meeting: boolean } | null;
  /**
   * The room the person stands in. `open` rooms are places to meet and show their card to someone
   * alone in them. An office of one's own is not: there the card comes with the first visitor.
   */
  room: { id: number; name: string | null; open: boolean; meeting: boolean } | null;
  /** The others standing in the room, when there is one. */
  inRoom: string[];
  /** The locked conversation in this room that the person is not part of, when there is one: see `lockedOutBy`. */
  lockedBy?: string | null;
  /** Everyone in the office, for who Microsoft reports inside a meeting. */
  members: { id: string; inMeeting: string | null }[];
  meetingEvents: boolean;
  teams: { available: boolean; connected: boolean };
  /** What the last try to open the meeting of this place ended with. */
  problem: TalkProblem | null;
  /** Seconds the office asked to wait before the next try. */
  wait: number;
  /** This page opened the meeting of this place. */
  opened: boolean;
  /** The office has talking in Teams switched off for everyone (`teamsMeetings`): no button, and a sentence that says so. */
  talkOff?: boolean;
  /** The office is the public demo (README, "Demo mode"): there is no Teams to open a meeting in, and the card says what an office of one's own would do here. */
  demo?: boolean;
  /** A meeting booked in this room runs right now and the person organises it or is invited: the button joins that one, whoever started what. */
  booked?: boolean;
}

export interface CardView {
  /** Whose meeting it is, in the words of the office: "room:<areaId>" or "group:<groupId>". */
  key: string;
  scope: 'room' | 'group';
  roomId: number | null;
  roomName: string | null;
  /** The other people here, by id. */
  others: string[];
  locked: boolean;
  /**
   * `start`: nobody has started the meeting. `join`: there is one. `opened`: this page opened it.
   * `inside`: Microsoft reports the person in it.
   */
  state: 'start' | 'join' | 'opened' | 'inside';
  /** People Microsoft reports inside, the person included. Null where the office cannot know. */
  inside: number | null;
  /** Who of the people here is inside. Empty where the office cannot know. */
  insideIds: string[];
  notice: 'demo' | 'off' | 'connect' | 'reconnect' | 'colleague' | 'nobody' | 'locked' | 'wait' | 'unavailable' | 'lobby' | 'microsoft' | 'failed' | 'blocked' | null;
  /** The button that opens the meeting, or null when there is nothing to press. `knock` asks a locked conversation to be let in. */
  action: 'talk' | 'join' | 'again' | 'retry' | 'knock' | null;
  /** The locked conversation to knock at, when one keeps the person out of the meeting here. */
  knockAt: string | null;
  /** The button is there but has to wait. */
  held: boolean;
}

/**
 * The card for where the person stands, or null when there is nobody to talk to and no room to
 * meet in. The meeting is the one the office would hand out: the room's inside walls, the
 * conversation's otherwise.
 */
export function conversationCard(i: CardInput): CardView | null {
  const { group, room } = i;
  if (!group && !(room && room.open)) return null;
  const key = room ? roomKey(room.id) : groupKey(group!.id);
  const here = new Set<string>(room ? i.inRoom : []);
  for (const id of group?.memberIds ?? []) here.add(id);
  here.delete(i.me.id);
  const others = [...here].sort();

  // Without word from Microsoft nobody is marked, whatever a record may still carry.
  const insideAll = i.meetingEvents ? i.members.filter(m => m.inMeeting === key).map(m => m.id) : [];
  const meInside = i.meetingEvents && i.me.inMeeting === key;
  if (meInside && !insideAll.includes(i.me.id)) insideAll.push(i.me.id);
  // In a room the office hands out the room's meeting, so only that one counts: a conversation that
  // walked into a room without walls may still carry a meeting of its own, which is not offered here.
  // Someone reported inside is proof of a meeting, even before the office has said that one was started.
  const started = (room ? room.meeting : !!group?.meeting) || insideAll.length > 0;
  // A booked meeting that runs exists at Microsoft already: there is nothing to start, only to join.
  const state: CardView['state'] = meInside ? 'inside' : i.opened ? 'opened' : started || (!!room && !!i.booked) ? 'join' : 'start';

  // A locked conversation in this room keeps the meeting to itself: nothing here invites the person
  // to join it. The office refuses the link in the same case, and may say so before the page sees why.
  const knockAt = i.lockedBy ?? null;
  let notice: CardView['notice'] = null;
  if (i.demo) notice = 'demo';
  else if (i.talkOff) notice = 'off';
  else if (knockAt || i.problem === 'locked') notice = 'locked';
  else if (i.problem === 'teams_unavailable') notice = 'unavailable';
  else if (i.problem === 'rate_limited') notice = i.wait > 0 ? 'wait' : null;
  else if (i.problem === 'not_admitted') notice = 'lobby';
  else if (i.problem === 'nobody_here') notice = 'nobody';
  else if (i.problem === 'microsoft') notice = 'microsoft';
  else if (i.problem === 'failed') notice = 'failed';
  else if (i.problem === 'blocked') notice = 'blocked';
  // Only said while it is still true: once someone has started the meeting, joining needs no connection.
  else if (i.problem === 'connect_required' && state === 'start') notice = !i.me.guest && i.teams.available && !i.teams.connected ? 'connect' : 'colleague';
  // The connection the page believed in is gone. Once it is back, there is nothing left to say.
  else if (i.problem === 'reconnect_required' && state === 'start' && !i.teams.connected) notice = 'reconnect';

  const action: CardView['action'] = notice === 'off' || notice === 'demo' ? null : notice === 'locked' ? (knockAt ? 'knock' : null)
    : notice === 'unavailable' ? 'retry' : state === 'start' ? 'talk' : state === 'join' ? 'join' : 'again';
  return {
    key, scope: room ? 'room' : 'group', roomId: room?.id ?? null, roomName: room?.name ?? null, others, locked: !!group?.locked,
    state, inside: i.meetingEvents ? insideAll.length : null,
    insideIds: insideAll.filter(id => id === i.me.id || here.has(id)),
    notice, action, held: notice === 'wait', knockAt: notice === 'off' || notice === 'demo' ? null : knockAt,
  };
}

/** Where a person is in a meeting, for the line next to their name. */
export type MeetingPlace =
  | { kind: 'room'; name: string | null }
  /** `first` is one of the others in the meeting, `more` how many there are besides. */
  | { kind: 'group'; first: string | null; more: number };

const PLACE = /^(room|group):(.+)$/;

/**
 * What to say about someone Microsoft reports inside a meeting: the room by its name, a
 * conversation by who else is in it. Null when they are in none, or when the office cannot know.
 */
export function meetingPlace(
  who: { id: string; inMeeting: string | null },
  members: { id: string; name: string; inMeeting: string | null }[],
  roomName: (areaId: number) => string | null,
  meetingEvents: boolean,
): MeetingPlace | null {
  const m = meetingEvents && who.inMeeting ? PLACE.exec(who.inMeeting) : null;
  if (!m) return null;
  if (m[1] === 'room') return { kind: 'room', name: roomName(Number(m[2])) };
  const others = members.filter(o => o.id !== who.id && o.inMeeting === who.inMeeting).sort((a, b) => a.name.localeCompare(b.name));
  return { kind: 'group', first: others[0]?.name ?? null, more: Math.max(0, others.length - 1) };
}
