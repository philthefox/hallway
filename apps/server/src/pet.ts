/**
 * The office pet (design: "busy office", 15). One for the whole office, walked by the server so that
 * everyone sees the same animal in the same place. It wanders between walkable tiles, keeps someone
 * who is in the office company for a while, naps in the sun under a window by day, and now and then
 * goes to its bed or its bowl; at a calm pace, by the same paths people walk.
 *
 * It is no member: it blocks nobody, is in no conversation (groups.ts never sees it) and so never
 * makes anyone "in a call" in Teams. It keeps out of rooms whose Teams meeting runs, so as not to
 * distract, and leaves a room when a meeting starts there.
 *
 * `PetBrain` is the state machine and nothing else: given the time and the world, it decides. Its
 * chance comes from outside, so a test can steer it. `PetKeeper` runs it and puts it on the record.
 */
import {
  DEFAULT_PET, DX, DY, PATH_MAX_NODES, adjacent, findPath, isWalkable, petSpots, roomAt, windowTiles,
  type CompiledFloor, type Dir, type PetActivity, type PetKind, type PetRecord, type PetSpots,
} from '@vo/shared';

/** The pace and the patience of the pet, in milliseconds. A person walks a step every 140 ms; the pet one tile a second (06, 3.15). */
export const PET_TIMING = {
  stepMs: 1000,
  /** The same person is not visited again before this. */
  revisitMs: 30 * 60000,
  /** How long it stays once there, from and to, by what it went for. */
  rest: { wander: [4000, 12000], visit: [25000, 70000], nap: [90000, 240000], bed: [60000, 180000], bowl: [8000, 15000] } as Record<PetActivity, [number, number]>,
  /** How long it stops walking when someone pets it on its way. */
  patPauseMs: 2500,
};
/** How often each activity is chosen, where it can be. */
const WEIGHTS: Record<PetActivity, number> = { wander: 4, visit: 4, nap: 2, bed: 1, bowl: 1 };

export interface PetWorld {
  /** People in the office: online and let in. `free`: they may be visited (not on do-not-disturb, not in a meeting). */
  people(): { id: string; x: number; y: number; free?: boolean }[];
  /** Rooms (area ids) whose Teams meeting runs: the pet does not go in. */
  closedRooms(): ReadonlySet<number>;
  /** Whether the sun is up at the office. Unknown: by the clock of the server, from 7 to 19. */
  isDay(): boolean;
}

export interface PetState {
  x: number; y: number; dir: Dir;
  activity: PetActivity;
  with: string | null;
  path: Dir[];
  /** When the next step is due. */
  stepAt: number;
  /** Until when it stays where it is, once there. */
  restUntil: number;
}

export class PetBrain {
  readonly spots: PetSpots;
  private windows: [number, number][];
  /** When it last kept each person company. */
  private visited = new Map<string, number>();
  /** Sent to its bed by the night or an empty office (06, 3.15 `night`): it wakes when day comes and someone is in. */
  private asleep = false;
  private bedTriedAt = -Infinity;
  /** Since when each person is in, as the pet noticed: woken, it goes to whoever came last. */
  private arrived = new Map<string, number>();
  state: PetState;

  constructor(readonly floor: CompiledFloor, private rng: () => number = Math.random, now = 0, start?: [number, number]) {
    this.spots = petSpots(floor);
    this.windows = windowTiles(floor).filter(([x, y]) => isWalkable(floor, x, y));
    const [x, y] = start && isWalkable(floor, start[0], start[1]) ? start : this.spots.bed;
    this.state = { x, y, dir: 0, activity: 'bed', with: null, path: [], stepAt: now, restUntil: now + this.between(PET_TIMING.rest.bed) / 4 };
  }

  get moving(): boolean { return this.state.path.length > 0; }

  private between([a, b]: [number, number]): number { return a + Math.floor(this.rng() * (b - a)); }
  private pick<T>(list: readonly T[]): T | undefined { return list.length ? list[Math.min(list.length - 1, Math.floor(this.rng() * list.length))] : undefined; }

  /** A room whose meeting runs, at a tile: kept out of. */
  private closed(world: PetWorld, x: number, y: number): boolean {
    const closed = world.closedRooms();
    if (!closed.size) return false;
    const room = roomAt(this.floor, x, y);
    return !!room && closed.has(room.id);
  }
  private takenBy(world: PetWorld, x: number, y: number): boolean { return world.people().some(p => p.x === x && p.y === y); }
  /** Whether the pet may end up on a tile: walkable, no seat, nobody on it, not in a room that is closed for a meeting. */
  private allowed(world: PetWorld, x: number, y: number): boolean {
    return isWalkable(this.floor, x, y) && !this.floor.seats.has(y * this.floor.width + x) && !this.closed(world, x, y) && !this.takenBy(world, x, y);
  }
  private route(tx: number, ty: number): Dir[] | null {
    const s = this.state;
    return findPath(this.floor, s.x, s.y, tx, ty, PATH_MAX_NODES * 4);
  }

  /** Where it would go for an activity, with the way there; null when that cannot be done now. */
  /** Who may be visited now: present and free, and not visited in the last half hour. */
  private visitable(world: PetWorld, now: number): { id: string; x: number; y: number }[] {
    return world.people().filter(p => p.free !== false && now - (this.visited.get(p.id) ?? -Infinity) >= PET_TIMING.revisitMs);
  }

  private plan(activity: PetActivity, world: PetWorld, now: number, only?: string): { path: Dir[]; with: string | null } | null {
    const s = this.state;
    const go = (x: number, y: number, withId: string | null = null) => {
      if (!this.allowed(world, x, y)) return null;
      const path = this.route(x, y);
      return path ? { path, with: withId } : null;
    };
    switch (activity) {
      case 'visit': {
        const person = this.pick(this.visitable(world, now).filter(p => (only === undefined || p.id === only) && !this.closed(world, p.x, p.y)));
        if (!person) return null;
        // Next to them, on the side nearest to the pet, with no wall in between.
        const around: [number, number][] = [];
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (dx || dy) around.push([person.x + dx, person.y + dy]);
        around.sort((a, b) => Math.hypot(a[0] - s.x, a[1] - s.y) - Math.hypot(b[0] - s.x, b[1] - s.y));
        for (const [x, y] of around) {
          if (!adjacent(this.floor, person, { x, y })) continue;
          const way = go(x, y, person.id);
          if (way) return way;
        }
        return null;
      }
      case 'nap': {
        // In the sun under a window by day; in its bed by night.
        if (!world.isDay() || !this.windows.length) return go(...this.spots.bed);
        for (let i = 0; i < 6; i++) { const w = this.pick(this.windows)!; const way = go(w[0], w[1] + (i % 2)); if (way) return way; }
        return null;
      }
      case 'bed': return go(...this.spots.bed);
      case 'bowl': return go(...this.spots.bowl);
      case 'wander': {
        for (let i = 0; i < 24; i++) {
          const x = s.x + Math.round((this.rng() * 2 - 1) * 9), y = s.y + Math.round((this.rng() * 2 - 1) * 7);
          if (x === s.x && y === s.y) continue;
          const way = go(x, y);
          if (way && way.path.length <= 30) return way;
        }
        return null;
      }
    }
  }

  /** Chooses what to do next and sets off. Wandering is the fallback; with nowhere to go at all it stays and tries again soon. */
  private choose(now: number, world: PetWorld, not?: PetActivity): void {
    const s = this.state;
    // At night, and while nobody is in, it sleeps in its bed (06, 3.15 `night`).
    if (!world.isDay() || !world.people().length) {
      const way = s.activity === 'bed' && s.x === this.spots.bed[0] && s.y === this.spots.bed[1] ? { path: [], with: null } : this.plan('bed', world, now);
      if (way) {
        this.asleep = true;
        s.activity = 'bed'; s.with = null; s.path = way.path; s.stepAt = now + 400;
        if (!way.path.length) this.arrive(now, world);
        return;
      }
    }
    // Woken by the first person who came in: it goes to them first (to whoever came last, should several be in).
    if (this.asleep) {
      this.asleep = false;
      const newest = [...this.arrived].sort((a, b) => b[1] - a[1]).map(([id]) => id).find(id => this.visitable(world, now).some(p => p.id === id));
      const way = newest === undefined ? null : this.plan('visit', world, now, newest);
      if (way) {
        s.activity = 'visit'; s.with = way.with; s.path = way.path; s.stepAt = now + 400;
        if (!way.path.length) this.arrive(now, world);
        return;
      }
    }
    const options = (Object.keys(WEIGHTS) as PetActivity[]).filter(a => a !== not && (a !== 'visit' || this.visitable(world, now).length > 0));
    const total = options.reduce((n, a) => n + WEIGHTS[a], 0);
    let roll = this.rng() * total, first: PetActivity = 'wander';
    for (const a of options) { roll -= WEIGHTS[a]; if (roll < 0) { first = a; break; } }
    for (const activity of [first, 'wander' as const]) {
      const way = this.plan(activity, world, now);
      if (!way) continue;
      s.activity = activity; s.with = way.with; s.path = way.path; s.stepAt = now + 400;
      if (!way.path.length) this.arrive(now, world);
      return;
    }
    s.activity = 'wander'; s.with = null; s.path = []; s.restUntil = now + 3000;
  }

  private arrive(now: number, world: PetWorld): void {
    const s = this.state;
    if (s.activity === 'visit' && s.with) this.visited.set(s.with, now);
    s.restUntil = now + this.between(PET_TIMING.rest[s.activity]);
    this.face(world);
  }

  /** Keeping someone company: it looks at them. */
  private face(world: PetWorld): void {
    const s = this.state;
    const p = s.with ? world.people().find(q => q.id === s.with) : undefined;
    if (!p) return;
    const dx = p.x - s.x, dy = p.y - s.y;
    s.dir = Math.abs(dx) >= Math.abs(dy) ? (dx < 0 ? 1 : 2) : dy < 0 ? 3 : 0;
  }

  /** Someone petted it: on its way it stops a moment, and it looks at whoever did. */
  pat(now: number, from?: { x: number; y: number }): void {
    const s = this.state;
    if (s.path.length) s.stepAt = Math.max(s.stepAt, now + PET_TIMING.patPauseMs);
    if (from && Math.abs(from.x - s.x) + Math.abs(from.y - s.y) <= 3 && (from.x !== s.x || from.y !== s.y)) {
      const dx = from.x - s.x, dy = from.y - s.y;
      s.dir = Math.abs(dx) >= Math.abs(dy) ? (dx < 0 ? 1 : 2) : dy < 0 ? 3 : 0;
    }
  }

  /** Moves the pet on to `now`. Returns whether anything others see changed. */
  update(now: number, world: PetWorld): boolean {
    const s = this.state;
    const before = `${s.x},${s.y},${s.dir},${s.activity},${s.with},${s.path.length > 0}`;
    // Asleep for the night or an empty office (or on its way to bed for it): up as soon as it is day and someone is in.
    const people = world.people();
    for (const p of people) if (!this.arrived.has(p.id)) this.arrived.set(p.id, now);
    for (const id of this.arrived.keys()) if (!people.some(p => p.id === id)) this.arrived.delete(id);
    const bedtime = !world.isDay() || !people.length;
    if (this.asleep && !bedtime) this.choose(now, world);
    // Night fell or the last person left: to bed now, not only once it is done with what it was doing (tried again every 10 s where the bed cannot be reached).
    else if (!this.asleep && bedtime && now >= this.bedTriedAt + 10_000) { this.bedTriedAt = now; this.choose(now, world); }
    else if (s.path.length) {
      if (now >= s.stepAt) {
        const dir = s.path[0], nx = s.x + DX[dir], ny = s.y + DY[dir];
        // A meeting started on the way, or the way is no longer free: it thinks again.
        if (!isWalkable(this.floor, nx, ny) || (this.closed(world, nx, ny) && !this.closed(world, s.x, s.y))) this.choose(now, world, s.activity);
        else {
          s.path.shift(); s.x = nx; s.y = ny; s.dir = dir; s.stepAt = now + PET_TIMING.stepMs;
          if (!s.path.length) {
            // Someone took the place it went for: it goes on a little.
            if (this.takenBy(world, s.x, s.y)) this.choose(now, world, s.activity);
            else this.arrive(now, world);
          }
        }
      }
    } else {
      const company = s.activity === 'visit' ? world.people().find(p => p.id === s.with) : undefined;
      // Its company walked off or left: the visit is over. Somebody stepped onto its tile, or a meeting began in the room: it gets up.
      const over = (s.activity === 'visit' && (!company || Math.max(Math.abs(company.x - s.x), Math.abs(company.y - s.y)) > 1))
        || this.takenBy(world, s.x, s.y) || this.closed(world, s.x, s.y);
      if (over || now >= s.restUntil) this.choose(now, world, s.activity);
      else if (s.activity === 'visit') this.face(world);
    }
    return before !== `${s.x},${s.y},${s.dir},${s.activity},${s.with},${s.path.length > 0}`;
  }
}

/** What the keeper needs of the running office. */
export interface PetHost {
  floor: CompiledFloor;
  world: PetWorld;
  /** Puts the pet on the record, or takes it off (null). */
  showPet(rec: PetRecord | null): void;
  /** Changes some fields of the pet on the record: only those that changed reach the pages. */
  updatePet(fields: Partial<PetRecord>): void;
  /** Where a member stands, for petting. */
  position(memberId: string): { x: number; y: number } | undefined;
}

/** How often petting counts: per person, and for the whole office. More is answered "no" and plays nothing. */
export const PAT_LIMITS = { perMemberMs: 4000, officeMs: 700 };

/**
 * Runs the pet while the owners have it switched on: a state machine that is asked every tick, and
 * the record that every page draws. `now` and the chance are replaced in tests.
 */
export class PetKeeper {
  private brain: PetBrain | null = null;
  private timer: NodeJS.Timeout | null = null;
  private kind: PetKind = DEFAULT_PET.kind;
  private name = DEFAULT_PET.name;
  private pats = 0;
  private lastPat = new Map<string, number>();
  private lastAnyPat = -Infinity;
  now: () => number = Date.now;

  constructor(private host: PetHost, private rng: () => number = Math.random, private tickMs = 100) {}

  get on(): boolean { return !!this.brain; }
  get state(): PetState | null { return this.brain?.state ?? null; }

  /** Lets the pet out (at its bed), or does nothing when it is out. */
  start(kind: PetKind, name: string): void {
    this.kind = kind; this.name = name;
    if (this.brain) { this.host.updatePet({ kind, name }); return; }
    this.brain = new PetBrain(this.host.floor, this.rng, this.now());
    this.host.showPet(this.record());
    if (this.tickMs > 0) { this.timer = setInterval(() => this.tick(), this.tickMs); this.timer.unref?.(); }
  }

  /** Takes the pet away: switched off. */
  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (!this.brain) return;
    this.brain = null;
    this.lastPat.clear();
    this.host.showPet(null);
  }

  /** The kind or the name changed while it is out. */
  rename(kind: PetKind, name: string): void {
    this.kind = kind; this.name = name;
    if (this.brain) this.host.updatePet({ kind, name });
  }

  tick(): void {
    const b = this.brain;
    if (!b) return;
    if (b.update(this.now(), this.host.world)) this.host.updatePet(this.fields());
  }

  /** A member pets it. False while there is no pet, or when they (or anyone) just did. */
  pat(memberId: string): boolean {
    const b = this.brain;
    if (!b) return false;
    const now = this.now();
    if (now - (this.lastPat.get(memberId) ?? -Infinity) < PAT_LIMITS.perMemberMs || now - this.lastAnyPat < PAT_LIMITS.officeMs) return false;
    this.lastPat.set(memberId, now);
    this.lastAnyPat = now;
    if (this.lastPat.size > 500) for (const [id, at] of this.lastPat) if (now - at > PAT_LIMITS.perMemberMs) this.lastPat.delete(id);
    b.pat(now, this.host.position(memberId));
    this.pats++;
    this.host.updatePet({ ...this.fields(), pats: this.pats });
    return true;
  }

  private fields(): Omit<PetRecord, 'id' | 'kind' | 'name' | 'pats'> {
    const s = this.brain!.state;
    return { x: s.x, y: s.y, dir: s.dir, activity: s.activity, moving: s.path.length > 0, with: s.with };
  }
  private record(): PetRecord {
    return { id: 'pet', kind: this.kind, name: this.name, pats: this.pats, ...this.fields() };
  }
}
