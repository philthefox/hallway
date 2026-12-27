/**
 * Back to the desk after hanging up (`meetingWalk`).
 *
 * When the office sees a member leave the Teams meeting of the room they stand in, their figure
 * walks back at once, the way anyone walks (the server's own path, no jump): to the seat of their
 * desk, else to where they stood before they walked into the room, else it stays. No delay, no
 * countdown, nothing to confirm: the walk is the answer, and a step by hand stops it. That goes for
 * whoever took another seat in the room by hand during the meeting too: they asked to go back to
 * their desk after hanging up. Only a step by hand after the meeting ended (or in the last
 * `MOVING_MS`) keeps them where they are.
 *
 * The meetings of a room: its own (a walled room or a Teams zone, 'room:<id>'), and a meeting of a
 * calendar that is in a room (one it holds for walking to a room, or the room mailbox its entry
 * names: a booking, 'cal:<id>'). Not a private or confidential one: as for walking to a room, the
 * office moves nobody for it. A meeting someone was walked into a room for (meeting-walks.ts) is
 * walked back from there, to the desk as well; this covers whoever went into the room by
 * themselves, stood in it already, or stepped about in it by hand.
 *
 * Seeing them leave, two ways:
 * - Where Microsoft tells the office who is inside the meeting: that it reported them leaving
 *   (`left`, from meeting-events.ts: every device of theirs out, or the call ended). Not when the
 *   office only forgets who is inside (a subscription made anew, a link thrown away, nobody named
 *   for hours): that says nothing about anyone hanging up.
 * - Otherwise their Teams presence, paired with the meeting the office handed them in that room
 *   (`joined`), by the activity Microsoft gives (`readingOf`): in a call (`InACall`,
 *   `InAConferenceCall`, which a joined Teams meeting is taken to show, `Presenting`) soon after it
 *   was handed (`JOIN_WINDOW_MS`), then free on two polls in a row (one that says nothing between
 *   them starts the count over). "In a meeting" (`InAMeeting`) comes from the calendar, joined or
 *   not, and is no call; only once a call was seen for a room's own meeting, which no calendar
 *   has, it says nothing (Teams may show that meeting so). Do not disturb, away, busy and the like,
 *   set by hand during a call, hide it: they say nothing either way. While the office sets the
 *   presence itself, Teams only echoes it, and it is not read at all (teams.ts). Each change of
 *   the activity while a meeting is handed goes to the server log (`home.presence`: the activity,
 *   room or calendar, seconds since; the internal identifier, no name), so that what a joined
 *   meeting shows can be checked in the tenant.
 *
 * Never against the member: who is no longer in that room, who stepped by hand since (or a moment
 * ago), who is offline, is not walked. Nor anyone while the owners have it switched off. After a
 * walk home, walking to a room does not take them off again at once (`walked`, meeting-walks.ts).
 * Nothing of it is stored; where someone stood before walking into a room is kept in memory only.
 */

/** A step by hand this recent: the member is on their way, and is not walked anywhere. */
export const MOVING_MS = 3000;
/** Standing still for this long and then stepping starts a walk: where it started is where they came from. */
export const WALK_START_MS = 2000;
/** How long after the office handed the meeting presence may turn to a call for that to count as joining it. */
export const JOIN_WINDOW_MS = 3 * 60_000;
/** Polls in a row that show no call before hanging up is believed: one may be a moment between two calls. */
export const FREE_POLLS = 2;
/** The meeting handed is forgotten after this long at the latest. */
export const JOINED_MAX_MS = 12 * 3600_000;

import { cleanActivity, readingOf } from '@vo/shared';

export interface Spot { x: number; y: number; sit: boolean }

export { readingOf, type Reading } from '@vo/shared';

export interface HomeWorld {
  now(): number;
  /** The owners have it on (`meetingWalk`). */
  on(): boolean;
  member(id: string): { x: number; y: number; seated: boolean; online: boolean } | null;
  /** The seat of a member's desk. */
  deskSeat(id: string): [number, number] | null;
  /** The room to meet in that a tile lies in, if any. */
  roomAt(x: number, y: number): number | null;
  /** The room of a meeting: 'room:<id>' that room, a meeting of a calendar the room it holds or names. */
  roomOfMeeting(meeting: string): number | null;
  /** A meeting of a calendar marked private or confidential: nobody is moved for it. */
  privateMeeting(meeting: string): boolean;
  /** Microsoft tells the office who is inside that meeting: then presence is not taken for it. */
  reported(meeting: string): boolean;
  /** Tiles where someone stands, as 'x,y'. */
  taken(): Set<string>;
  /** The free place nearest to a tile, for a figure whose place is taken. */
  freeNear(x: number, y: number): Spot | null;
  walk(id: string, to: Spot): boolean;
  /** The member was walked home: walking to a room leaves them be for a while. */
  walked(id: string): void;
  /** A line for the server log (`home.presence`): what presence showed while a meeting was handed. */
  note(action: string, fields: Record<string, unknown>): void;
}

interface Handed {
  meeting: string;
  roomId: number;
  at: number;
  /** Presence showed no call since the meeting was handed (or did then). Null until it first said either. */
  seenFree: boolean | null;
  /** In a call since, soon after: taken as being in it. When it was last seen so. */
  callAt: number | null;
  /** Polls in a row since that showed no call. */
  frees: number;
  /** The activity last logged, so that only a change is. */
  logged: string;
}

export class HomeWalks {
  private handed = new Map<string, Handed>();
  /** Where a member stood still before their last walk by hand that began outside a room to meet in. */
  private cameFrom = new Map<string, Spot>();
  private lastStep = new Map<string, number>();
  private sweptAt = 0;
  constructor(private world: HomeWorld) {}

  /**
   * The member steps by hand, or asks to walk somewhere (called before the step is taken: where
   * they stand is where the step starts). A step after standing still outside a room to meet in is
   * where they came from, if they walk into one now.
   */
  manual(id: string): void {
    const now = this.world.now(), m = this.world.member(id), last = this.lastStep.get(id) ?? -Infinity;
    this.sweep(now);
    this.lastStep.set(id, now);
    if (m && now - last >= WALK_START_MS && this.world.roomAt(m.x, m.y) == null) this.cameFrom.set(id, { x: m.x, y: m.y, sit: m.seated });
  }

  /**
   * The office handed the member the meeting of the room they stand in ('room:<id>', or the
   * booking's 'cal:<id>'). `activity`: their presence now, as Microsoft last gave it; null when it
   * is not to be read (the office sets it itself, or it is switched off).
   */
  joined(id: string, meeting: string, roomId: number, activity: string | null): void {
    this.sweep(this.world.now());
    this.handed.set(id, { meeting, roomId, at: this.world.now(), seenFree: null, callAt: null, frees: 0, logged: '' });
    this.presence(id, activity);
  }

  /** Microsoft reported the member leaving a meeting, and they are in no other now. Returns whether they were walked. */
  left(id: string, meeting: string): boolean {
    const h = this.handed.get(id);
    if (h?.meeting === meeting) this.handed.delete(id);
    if (this.world.privateMeeting(meeting)) return false;
    const roomId = this.world.roomOfMeeting(meeting);
    return roomId != null && this.home(id, roomId, this.world.now() - MOVING_MS);
  }

  /**
   * Teams presence was read for the member: the activity Microsoft gave, or null when it is not to
   * be read (the office sets it itself, or it is switched off). Returns whether they were walked.
   */
  presence(id: string, activity: string | null): boolean {
    const h = this.handed.get(id);
    if (!h) return false;
    const now = this.world.now();
    if (now - h.at > JOINED_MAX_MS) { this.handed.delete(id); return false; }
    // '' (nothing given) is not logged; anything that is no plain activity is logged as 'Other'.
    const shown = !activity ? '' : cleanActivity(activity) || 'Other';
    // What a joined Teams meeting shows is Microsoft's to say: each change is logged, to be checked in the tenant. No name, no link.
    if (shown && shown !== h.logged) {
      h.logged = shown;
      this.world.note('home.presence', { member: id, kind: h.meeting.startsWith('room:') ? 'room' : 'cal', activity: shown, afterSeconds: Math.round((now - h.at) / 1000) });
    }
    // After a call was seen in a room's own meeting, which no calendar has, "in a meeting" may be that very meeting.
    const reading = activity === null ? 'unknown' : readingOf(activity, h.callAt !== null && h.meeting.startsWith('room:'));
    // Hidden: neither free nor hung up, and two polls without a call are no longer in a row.
    if (reading === 'unknown') { h.frees = 0; return false; }
    if (h.seenFree === null) { h.seenFree = reading === 'free'; return false; }
    if (reading === 'call') {
      h.frees = 0;
      if (h.callAt !== null) h.callAt = now;
      else if (h.seenFree) {
        // In a call soon after the meeting was handed: joined it. Only much later: something else, and nothing after it.
        if (now - h.at <= JOIN_WINDOW_MS) h.callAt = now; else this.handed.delete(id);
      }
      return false;
    }
    h.seenFree = true;
    if (h.callAt === null || ++h.frees < FREE_POLLS) return false;
    // In it, and free again: hung up. Where Microsoft tells about the meeting, its word, not presence's.
    this.handed.delete(id);
    return !this.world.reported(h.meeting) && !this.world.privateMeeting(h.meeting) && this.home(id, h.roomId, h.callAt);
  }

  /** Switched off: nothing is kept. */
  clear(): void { this.handed.clear(); this.cameFrom.clear(); this.lastStep.clear(); }

  /** At most once a minute: forgets members who are gone, meetings handed long ago, steps long past (where they came from stays while they are here). */
  private sweep(now: number): void {
    if (now - this.sweptAt < 60_000) return;
    this.sweptAt = now;
    for (const [id, h] of this.handed) if (now - h.at > JOINED_MAX_MS || !this.world.member(id)) this.handed.delete(id);
    for (const [id, at] of this.lastStep) if (now - at > JOINED_MAX_MS || !this.world.member(id)) this.lastStep.delete(id);
    for (const id of this.cameFrom.keys()) if (!this.world.member(id)?.online) this.cameFrom.delete(id);
  }

  /** Where the member goes back to: their desk, else where they came from; never a place in the room they are in. */
  private homeOf(id: string, roomId: number): Spot | null {
    const desk = this.world.deskSeat(id);
    const to = desk ? { x: desk[0], y: desk[1], sit: true } : this.cameFrom.get(id) ?? null;
    return to && this.world.roomAt(to.x, to.y) !== roomId ? to : null;
  }

  /** Walks the member home from the room, unless that would go against them: elsewhere by now, or stepped by hand after `since`. */
  private home(id: string, roomId: number, since: number): boolean {
    if (!this.world.on()) return false;
    const m = this.world.member(id);
    if (!m || !m.online || this.world.roomAt(m.x, m.y) !== roomId) return false;
    // `since` is at most a moment ago: a step after it is a step after hanging up, or one under way.
    if ((this.lastStep.get(id) ?? -Infinity) > Math.min(since, this.world.now() - MOVING_MS)) return false;
    const to = this.homeOf(id, roomId);
    if (!to) return false;
    // Someone else stands there now: the free place nearest to it.
    const back = this.world.taken().has(`${to.x},${to.y}`) ? this.world.freeNear(to.x, to.y) : to;
    if (!back || !this.world.walk(id, back)) return false;
    this.world.walked(id);
    return true;
  }
}
