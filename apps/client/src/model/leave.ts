/**
 * "You're still in the meeting": walking out of a room while still in its Teams meeting.
 *
 * The office cannot hang up anyone's call in Teams (that needs a calling bot, and there is none),
 * so it says so instead: once per leaving, as long as it believes the person is still inside, and
 * not again until they have walked back in and out once more. The notice goes by itself when the
 * office sees them leave the meeting, or when they walk back into the room. A step out of the door
 * and back is no leaving: only who stays out for `EXIT_MS` is told.
 *
 * Which meetings are of a room: the room's own meeting (a walled room or a Teams zone, 'room:<id>'),
 * a meeting of a calendar that holds a room ('cal:<id>' with `roomId`, walking to a room), and a
 * booked meeting this page joined in its room. Whether they are still inside is what the office
 * knows and nothing more:
 *
 * - Where Microsoft tells the office who is inside its meetings, the person's `inMeeting`, and
 *   nothing else: a room's own meeting is always told (`events`), a meeting of a calendar where
 *   those are switched on too (`calendarEvents`) and the office named it (`booking.ref`).
 * - Otherwise their Teams presence together with the meeting this page opened in that room, and only
 *   when it turned to a call soon after it was opened (`JOIN_WINDOW_MS`). Read as the server reads
 *   it for walking home (`readingOf` of @vo/shared, by the person's own `teamsActivity`): on a call
 *   (which a joined Teams meeting is taken to show) or presenting. "In a meeting" comes from the
 *   calendar, joined or not, and is no call: who is invited to the room's booking shows it all
 *   through; only after a call in a room's own meeting, which no calendar has, it says nothing. Do
 *   not disturb, away, busy and be right back, set by hand during a call, hide it: they say
 *   nothing, and what presence said before still holds. A call that was there before the meeting
 *   was opened proves nothing, and is not taken.
 *
 * Nothing here touches the page or the office, so it runs in a test. The words are the component's.
 */

import { readingOf } from '@vo/shared';

/** After walking out, how long Teams presence may take to say "on a call": it is polled, and not read while the office sets it itself. */
export const PRESENCE_GRACE_MS = 2 * 60_000;
/** Out of the room for at least this long before it counts as leaving: a step out of the door and back is none. */
export const EXIT_MS = 5000;
/**
 * How long after opening a meeting presence may turn busy for that to count as joining it. Joining
 * takes a moment; a meeting of the calendar that begins later turns presence busy too, call or not.
 */
export const JOIN_WINDOW_MS = 3 * 60_000;
/** A meeting this page opened is forgotten after this long at the latest. */
export const JOINED_MAX_MS = 12 * 3600_000;

/** The meeting this page opened in a room (the deck's button, the room's details). */
export interface Joined {
  roomId: number;
  url: string;
  /** A booked meeting of the room, not the room's own: what it is called ('' when private or without a title) and the name the office carries it by ('cal:<id>'), when it said one. */
  booking: { subject: string; ref: string | null } | null;
  at: number;
}

/** What the page knows now, with presence read: in a call or not. */
type Seen = LeaveSeen & { inCall: boolean };

/** What the page knows now. */
export interface LeaveSeen {
  now: number;
  /** The room the person stands in, or null. */
  roomId: number | null;
  /** The meeting Microsoft reports them inside, as the office tells it. */
  inMeeting: string | null;
  /** The office is told who is inside the meetings of its rooms, and shows it (`shown().meetingMarks`). */
  events: boolean;
  /** And who is inside meetings of calendars, bookings included (`shown().scheduledMarks`). */
  calendarEvents: boolean;
  /** The activity of their own Teams presence, as the office last read it (`teamsActivity`), or null when it is not shown. */
  activity: string | null;
  /** The office guesses they are on a Teams call (`teamsCall`): a call, whatever the activity. */
  callMark: boolean;
  /** A meeting of a calendar as the office tells it to the person: its subject ('' unless they may know it) and the room it holds. */
  meeting(ref: string): { subject: string; roomId: number | null } | null;
  roomName(roomId: number): string | null;
}

export interface LeaveNotice {
  /** New with each leaving. */
  id: number;
  meeting: string;
  roomId: number;
  /** What the meeting is called, or null where it is not to be named (private, not known): "in a meeting". */
  subject: string | null;
  /** The meeting of a room itself, not one of a calendar: it is named by the room (`subject` is the room's name). */
  ofRoom: boolean;
  /** The way back in Teams: the link this page opened, or the meeting to ask the office for. */
  back: { url: string } | { ask: string };
}

type Current = Omit<LeaveNotice, 'id'>;

interface Watched extends Joined {
  /** Presence said "not in a call" since it was opened (or did when it was): a call after that may be this meeting. Null until first seen. */
  seenFree: boolean | null;
  /** Presence went from free to busy since: taken as being in it. */
  trusted: boolean;
}

/** The name the office carries a meeting this page opened by. */
const idOf = (j: Joined): string => j.booking?.ref ?? `room:${j.roomId}`;

export class LeaveWatch {
  private joinedNow: Watched | null = null;
  /** In the room of a meeting they are in, or of one this page opened there: walking out is watched. */
  private armed: { meeting: string; roomId: number } | null = null;
  /** Walked out of it a moment ago, and not (yet) told. */
  private pending: { meeting: string; roomId: number; at: number } | null = null;
  private shown: LeaveNotice | null = null;
  private count = 0;
  /** What presence last said, for while it hides it. */
  private lastCall = false;

  /** This page opened the meeting of a room. */
  joined(j: Joined): void { this.joinedNow = { ...j, seenFree: null, trusted: false }; }

  /** Closed by the person, or the office says they are not inside: not shown again until they walk back in and out once more. */
  dismiss(): void { this.shown = null; this.pending = null; this.armed = null; }

  /** Everything forgotten: signed out, or the office started over. */
  clear(): void { this.dismiss(); this.joinedNow = null; this.lastCall = false; }

  /** In how many milliseconds to look again although nothing changed (a leaving that is to count), or null for not at all. */
  nextLook(now: number): number | null {
    return this.pending && now - this.pending.at < EXIT_MS ? this.pending.at + EXIT_MS - now : null;
  }

  /** The notice to show now, or null. The same object while nothing about it changed. */
  update(seen: LeaveSeen): LeaveNotice | null {
    const opened = this.joinedNow;
    // After a call in a room's own meeting (no booking), "in a meeting" may be that meeting: it says nothing then.
    const reading = seen.callMark ? 'call' : seen.activity === null ? 'unknown' : readingOf(seen.activity, !!opened?.trusted && !opened.booking);
    const inCall = reading === 'unknown' ? null : reading === 'call';
    this.follow({ ...seen, inCall });
    if (inCall !== null) this.lastCall = inCall;
    const s: Seen = { ...seen, inCall: inCall ?? this.lastCall };
    const c = this.current(s);
    if (this.shown) {
      // Out of the meeting, as far as the office can tell, or back in its room: gone.
      if (!c || c.meeting !== this.shown.meeting || s.roomId === c.roomId) this.shown = null;
      else if (c.subject !== this.shown.subject || c.roomId !== this.shown.roomId || JSON.stringify(c.back) !== JSON.stringify(this.shown.back)) this.shown = { ...c, id: this.shown.id };
    }
    const j = this.joinedNow;
    // In the meeting's room: walking out is watched. A meeting that moved to the room the figure was walked to counts as that room.
    const here = c && s.roomId === c.roomId ? { meeting: c.meeting, roomId: c.roomId } : j && s.roomId === j.roomId ? { meeting: idOf(j), roomId: j.roomId } : null;
    if (here) { this.armed = here; this.pending = null; return this.shown; }
    if (this.armed) { this.pending = { ...this.armed, at: s.now }; this.armed = null; }
    if (this.pending) {
      const out = s.now - this.pending.at;
      if (out > PRESENCE_GRACE_MS + EXIT_MS) this.pending = null;
      else if (out >= EXIT_MS && c && c.meeting === this.pending.meeting) { this.shown = { ...c, id: ++this.count }; this.pending = null; }
    }
    return this.shown;
  }

  /** What the page opened, against what presence says since: trusted, or hung up. */
  private follow(s: LeaveSeen & { inCall: boolean | null }): void {
    const j = this.joinedNow;
    if (!j) return;
    if (s.now - j.at > JOINED_MAX_MS) { this.joinedNow = null; return; }
    // Hidden by something set by hand: neither free nor hung up.
    if (s.inCall === null) return;
    if (j.seenFree === null) { j.seenFree = !s.inCall; return; }
    if (!s.inCall) {
      // Busy since it was opened, and free again: hung up.
      if (j.trusted) { this.joinedNow = null; return; }
      j.seenFree = true;
    } else if (j.seenFree && !j.trusted) {
      if (s.now - j.at <= JOIN_WINDOW_MS) j.trusted = true;
      // Busy only later: a meeting of the calendar, or another call. Not this meeting, and nothing after it.
      else this.joinedNow = null;
    }
  }

  /** Whether presence may stand for being inside the meeting this page opened: only where Microsoft does not tell the office about it. */
  private presenceCounts(j: Watched, s: Seen): boolean {
    if (!j.trusted || !s.inCall) return false;
    return j.booking ? !s.calendarEvents || !j.booking.ref : !s.events;
  }

  /** The meeting of a room the person is in now, as far as the office knows. */
  private current(s: Seen): Current | null {
    const j = this.joinedNow;
    const id = s.inMeeting;
    // A name made for someone else's private meeting is never one's own (`cal:p…`): skipped.
    if (id?.startsWith('room:') && s.events) {
      const roomId = Number(id.slice(5));
      if (Number.isInteger(roomId)) return { meeting: id, roomId, subject: s.roomName(roomId), ofRoom: true, back: j && !j.booking && j.roomId === roomId ? { url: j.url } : { ask: id } };
    } else if (id?.startsWith('cal:') && !id.startsWith('cal:p') && s.calendarEvents) {
      const rec = s.meeting(id), mine = j && j.booking?.ref === id ? j : null;
      const roomId = rec?.roomId ?? mine?.roomId ?? null;
      if (roomId != null) return { meeting: id, roomId, subject: rec?.subject || mine?.booking?.subject || null, ofRoom: false, back: mine ? { url: mine.url } : { ask: id } };
    }
    if (j && !id && this.presenceCounts(j, s)) {
      return { meeting: idOf(j), roomId: j.roomId, subject: j.booking ? j.booking.subject || null : s.roomName(j.roomId), ofRoom: !j.booking, back: { url: j.url } };
    }
    return null;
  }
}
