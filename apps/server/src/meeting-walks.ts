/**
 * Walking to a room for a meeting of the calendar (`meetingWalk`).
 *
 * When Microsoft reports a member inside a scheduled Teams meeting of a calendar (calendar-meetings.ts)
 * and they are in the office, their figure walks to a room for it, the way anyone walks (the
 * server's own path, no jump), and sits on a free seat there. Which room, in this order: the room
 * the entry names as its location (a linked room mailbox); the room the meeting already holds
 * because someone of it went there before; the free meeting room nearest to the member's desk, or
 * to where they stand. Free: no booking runs, no other meeting holds it, nobody else stands in it.
 * None free: the figure stays where it is, with the headset.
 *
 * The room is the meeting's until the meeting ends: its end in the calendar, or two minutes after
 * Microsoft reports it empty. It is shown as taken meanwhile (its plate, its details, and nobody
 * can book it). Who walks in without being in the meeting is welcome, and is not put into it.
 *
 * When the member leaves the meeting, the figure walks back at once: to the seat of their desk,
 * else to where it came from (home-walks.ts does the same for who went into a room by themselves).
 * Not sooner than a minute after it set out, though (`RETURN_GUARD_MS`): presence that flickers
 * must not send figures to and fro. Who moved by hand in the meantime is not walked back from
 * here; who still stands in the room when hanging up (a seat taken by hand, say) goes back to the
 * desk all the same (home-walks.ts), and who walked out of the room by hand while still in the
 * meeting stays out. Nobody walked home is walked off to a room again within `RETURN_GUARD_MS`.
 * Nothing of it is stored but the positions, which are stored anyway.
 *
 * For a private or confidential meeting nobody walks anywhere and no room is held: a room would say
 * who meets whom. A real booking always comes first: a room with one that begins before the meeting
 * ends is not chosen. Who already stands in a room no other meeting holds keeps it (after a restart
 * Microsoft reports everyone anew) and is not walked back from it.
 */

/** How long after setting out a figure is walked back at the soonest. */
export const RETURN_GUARD_MS = 60000;
/** How long a meeting Microsoft reports empty keeps its room. */
export const EMPTY_GRACE_MS = 2 * 60000;

export interface Spot { x: number; y: number; sit: boolean }

export interface WalkWorld {
  now(): number;
  /** The owners have it on (`meetingWalk`, `scheduledMeetings`, `meetingDisplay`). */
  on(): boolean;
  /** A meeting of a calendar: when it ends, the room its location names, and whether it is private or confidential. */
  meeting(ref: string): { end: number; roomAreaId: number | null; private?: boolean } | null;
  /** Microsoft reports someone inside. */
  occupied(ref: string): boolean;
  member(id: string): { x: number; y: number; seated: boolean; online: boolean } | null;
  /** The seat of a member's desk. */
  deskSeat(id: string): [number, number] | null;
  /** The rooms to meet in, with where they lie. */
  rooms(): { id: number; x: number; y: number; w: number; h: number }[];
  /** The room a tile lies in. */
  roomAt(x: number, y: number): number | null;
  /** Whoever stands in a room, by id. */
  peopleIn(roomId: number): string[];
  /** Whether a member is inside that meeting, or invited to it. */
  belongs(memberId: string, ref: string): boolean;
  /** Whether Microsoft reports this member inside that meeting now. */
  inside(memberId: string, ref: string): boolean;
  /** A real booking of the room runs now, or begins before `until`. */
  booked(roomId: number, until: number): boolean;
  /** The free place nearest to a tile, for a figure whose old place is taken: a seat, or a tile. */
  freeNear(x: number, y: number): Spot | null;
  /** Where one can stand in a room: its seats first, then the rest of its floor. */
  tilesOf(roomId: number): Spot[];
  /** Tiles where someone stands, as 'x,y'. */
  taken(): Set<string>;
  walk(id: string, to: Spot): boolean;
  /** Which room which meeting holds changed. */
  changed(): void;
}

interface Trip {
  ref: string;
  /** The room walked to; null when none was free and the figure stayed. */
  roomId: number | null;
  /** Where the figure came from, to walk back to. Null when it did not walk. */
  origin: Spot | null;
  target: Spot | null;
  at: number;
  /** Moved by hand since: never walked back, nor walked again for this meeting. */
  manual: boolean;
  /** When to walk back, once the member left the meeting. */
  returnAt: number | null;
}

export class MeetingWalks {
  /**
   * `left`: someone of it was seen to leave. Only then does "empty" let go of the room: right after
   * a restart, or a subscription made anew, Microsoft has not yet said who is inside.
   */
  private held = new Map<string, { roomId: number; emptySince: number | null; left: boolean }>();
  private trips = new Map<string, Trip>();
  /** When each figure was last walked back: not walked off again within `RETURN_GUARD_MS`. */
  private returned = new Map<string, number>();
  /** Meetings whose room a real booking took over: none is held for them again. */
  private yielded = new Set<string>();
  constructor(private world: WalkWorld) {}

  /** The room a meeting holds, if any. */
  roomOf(ref: string): number | null { return this.held.get(ref)?.roomId ?? null; }
  /** Every room held, by meeting. */
  rooms(): Map<string, number> { return new Map([...this.held].map(([ref, h]) => [ref, h.roomId])); }

  /** Microsoft reports a member inside a meeting of a calendar. */
  entered(id: string, ref: string): void {
    if (!this.world.on()) return;
    const trip = this.trips.get(id);
    if (trip && trip.ref === ref) {
      // Back in the meeting before the walk back: stays where it is.
      trip.returnAt = null;
      return;
    }
    const m = this.world.member(id), meeting = this.world.meeting(ref);
    // A private or confidential meeting: nobody is walked anywhere for it, so that a room never says who meets whom.
    if (!m || !m.online || !meeting || meeting.private) return;
    // Walked back a moment ago: presence flickers. The figure stays, with the headset.
    if (this.world.now() - (this.returned.get(id) ?? -Infinity) < RETURN_GUARD_MS) return;
    // Its room went to a real booking: the meeting holds none any more, and nobody walks for it.
    if (this.yielded.has(ref)) return;
    const roomId = this.roomOf(ref) ?? this.choose(ref, id, m);
    if (roomId == null) { this.trips.set(id, { ref, roomId: null, origin: null, target: null, at: this.world.now(), manual: false, returnAt: null }); return; }
    if (!this.held.has(ref)) { this.held.set(ref, { roomId, emptySince: null, left: false }); this.world.changed(); }
    // Already in the room: nothing to walk, and nothing to walk back.
    if (this.world.roomAt(m.x, m.y) === roomId) { this.trips.set(id, { ref, roomId, origin: null, target: null, at: this.world.now(), manual: false, returnAt: null }); return; }
    const target = this.spot(roomId);
    const origin: Spot = { x: m.x, y: m.y, sit: m.seated };
    const walked = !!target && this.world.walk(id, target);
    this.trips.set(id, { ref, roomId, origin: walked ? origin : null, target: walked ? target : null, at: this.world.now(), manual: false, returnAt: null });
  }

  /**
   * Microsoft no longer reports the member inside that meeting. Returns whether the figure is
   * walked back for it (now, or once the guard has passed): who was not walked there is not.
   */
  left(id: string, ref: string): boolean {
    const h = this.held.get(ref);
    if (h) h.left = true;
    const trip = this.trips.get(id);
    if (!trip || trip.ref !== ref) return false;
    // Moved by hand since, or never walked there: not this module's to walk back. Who still stands in
    // the room goes back to the desk all the same (home-walks.ts); who walked out stays out.
    if (trip.manual || !trip.origin) { this.trips.delete(id); return false; }
    trip.returnAt = Math.max(this.world.now(), trip.at + RETURN_GUARD_MS);
    // Hung up: back at once, not at the next tick.
    if (trip.returnAt <= this.world.now()) this.back(id, trip);
    return true;
  }

  /** The member was walked back to the desk after hanging up (home-walks.ts): not walked off to a room again at once, as after a walk back. */
  guard(id: string): void { this.returned.set(id, this.world.now()); }

  /** The member moved by hand: that always wins, and is never undone. */
  manual(id: string): void {
    const trip = this.trips.get(id);
    if (trip) { trip.manual = true; trip.returnAt = null; }
  }

  /** Walks back who is due, and lets go of the rooms of meetings that are over. Called every few seconds. */
  tick(): void {
    const now = this.world.now(), on = this.world.on();
    for (const [id, trip] of [...this.trips]) {
      const m = this.world.member(id);
      if (!on || !m || !m.online) { this.trips.delete(id); continue; }
      if (trip.returnAt === null) {
        // Forgotten without a reported leave (a subscription made anew, nobody named for hours): once
        // the meeting is over and they are not reported inside, back from the room they still stand in.
        const meeting = this.world.meeting(trip.ref);
        const over = !meeting || now >= meeting.end;
        if (over && !trip.manual && trip.roomId != null && this.world.roomAt(m.x, m.y) === trip.roomId && !this.world.inside(id, trip.ref)) this.back(id, trip);
        continue;
      }
      if (now < trip.returnAt) continue;
      this.back(id, trip);
    }
    for (const [id, at] of [...this.returned]) if (now - at >= RETURN_GUARD_MS) this.returned.delete(id);
    for (const ref of [...this.yielded]) { const m = this.world.meeting(ref); if (!m || now >= m.end) this.yielded.delete(ref); }
    let changed = false;
    for (const [ref, h] of [...this.held]) {
      const meeting = this.world.meeting(ref);
      // A real booking begins in the room: it is the booking's. Who walked there stays, and walks back when the meeting is over for them.
      const taken = on && !!meeting && this.world.booked(h.roomId, now + 1);
      if (taken) this.yielded.add(ref);
      if (on && meeting && now < meeting.end && !taken) {
        if (this.world.occupied(ref) || !h.left) { h.emptySince = null; continue; }
        h.emptySince ??= now;
        if (now - h.emptySince < EMPTY_GRACE_MS) continue;
      }
      this.held.delete(ref);
      changed = true;
    }
    if (changed) this.world.changed();
  }

  /** Walks the figure back: to the seat of the member's desk, else to where it came from. */
  private back(id: string, trip: Trip): void {
    this.trips.delete(id);
    if (trip.manual || !trip.origin) return;
    const desk = this.world.deskSeat(id), home: Spot = desk ? { x: desk[0], y: desk[1], sit: true } : trip.origin;
    // Someone else stands there now: the free place nearest to it.
    const to = this.world.taken().has(`${home.x},${home.y}`) ? this.world.freeNear(home.x, home.y) : home;
    if (to) this.world.walk(id, to);
    this.returned.set(id, this.world.now());
  }

  /** Switched off: nobody is walked anywhere any more, and no room is held. */
  clear(): void {
    this.trips.clear();
    this.yielded.clear();
    if (this.held.size) { this.held.clear(); this.world.changed(); }
  }

  /** The room for a meeting nobody of it has gone to yet. */
  private choose(ref: string, id: string, m: { x: number; y: number }): number | null {
    const heldBy = new Map([...this.held].map(([r, h]) => [h.roomId, r]));
    const free = (roomId: number) => !heldBy.has(roomId) && !this.world.booked(roomId, until) && this.world.peopleIn(roomId).every(p => p === id);
    const meeting = this.world.meeting(ref), until = meeting?.end ?? this.world.now();
    const named = meeting?.roomAreaId ?? null, rooms = this.world.rooms();
    // Already in a room no other meeting holds (after a restart, or walked there by hand): that one.
    const here = this.world.roomAt(m.x, m.y);
    if (here != null && rooms.some(r => r.id === here)) {
      // Others talk in it who have nothing to do with this meeting: the room is theirs. Stay, with the headset.
      if (this.world.peopleIn(here).some(p => p !== id && !this.world.belongs(p, ref))) return null;
      if (!heldBy.has(here) && (here === named || !this.world.booked(here, until))) return here;
    }
    // The room the entry names is the meeting's own: taken only when another meeting holds it.
    if (named != null && !heldBy.has(named) && rooms.some(r => r.id === named)) return named;
    const [fx, fy] = this.world.deskSeat(id) ?? [m.x, m.y];
    let best: number | null = null, bestD = Infinity;
    for (const r of rooms) {
      if (!free(r.id) || !this.world.tilesOf(r.id).length) continue;
      const d = Math.abs(r.x + r.w / 2 - fx) + Math.abs(r.y + r.h / 2 - fy);
      if (d < bestD || (d === bestD && best !== null && r.id < best)) { best = r.id; bestD = d; }
    }
    return best;
  }

  /** A free seat in the room, else a free tile: not where someone stands, nor where another figure is walking to. */
  private spot(roomId: number): Spot | null {
    const taken = this.world.taken();
    for (const t of this.trips.values()) if (t.target) taken.add(`${t.target.x},${t.target.y}`);
    return this.world.tilesOf(roomId).find(s => !taken.has(`${s.x},${s.y}`)) ?? null;
  }
}
