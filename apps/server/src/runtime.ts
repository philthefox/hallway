import { createHash } from 'node:crypto';
import { cleanName, sameName, DEFAULT_OUTFIT, DEFAULT_TIME_ZONE, EVENING_AWAY_MS, FEIERABEND_FROM_DEFAULT, FEIERABEND_UNDO_MS, NIGHT_RESET_HOUR, WALK_OUT_MS, afterThreshold, entranceDoor, isClockTime, officeDay,
  ACTIONS, ACTION_BUCKET, DESK_RETURN_MS, FLUSH_MS, FOLLOW_MAX_TILES, OFFLINE_GRACE_MS, PATH_MAX_NODES, RUN_STEP_MS,
  PERSIST_POSITION_MS, PROTOCOL_VERSION, RecordStore, SERVER_ACTIONS, SETTLE_MS, SIT_DWELL_MS, FOCUS_ADMIT_MS, FOCUS_ASK_GAP_MS, STEP_BUCKET, STEP_MS, TIMEOUT_MS,
  OFFICE_SWITCHES, can, compileFloor, keepsApart, ownStatus, computeGroups, findPath, isActionName, isServerActionName, isWalkable, permissionsOf, roomAt, seatFor, sitPatches, tileDistance, wallOnEdge, zoneOf,
  type Ack, type AckError, type BookingItem, type ByeReason, type CompiledFloor, type Dir, type OfficeSwitch,
  type GroupRecord, type Layout, type LayoutArea, type MeetingRecord, type MemberRecord, type VisitorRecord, type Outfit, type Patch, type RecordType,
  type Role, type ServerActionName, type ServerEvent, type ServerMessage, type TeamsNote, type AyaStatus, type BusyRecord, cleanActivity,
  type PetRecord, type WeatherNow,
} from '@vo/shared';
import { CallPairs, PAIR_WINDOW_MS, callKindOf, type CallKind } from './call-pairs.ts';
import { hasJoined, isDbError, type Db, type MemberRow } from './db.ts';
import { ARRIVAL_HELD_MS, RETURN_AS_LEFT_MS, SEEN_REFRESH_MS, apart, calmTiles, nextArrivalTile } from './arrival.ts';

export interface Conn {
  memberId: string;
  send(m: ServerMessage): void;
  /** `retryInMs`: with 'restart', what the page is told to wait before it connects again. */
  close(reason: ByeReason, retryInMs?: number): void;
  seq: number;
  acks: Ack[];
  events: ServerEvent[];
  stepTokens: number;
  actTokens: number;
  refilledAt: number;
  lastSeen: number;
  /** Members this connection currently knows about. Only maintained for guests. */
  visible: Set<string>;
  /**
   * Whether the page is in front of the person, as the page says (`hello`, `visible`). A page that
   * never says counts as in front: then nothing is sent to Teams behind its back.
   */
  pageVisible: boolean;
  /** A page of someone who is out ("Feierabend"): it looks on, is sent everything, and does not bring them in (`attach`). */
  viewer?: boolean;
  /** The page asked for less motion (`hello`): no walk in at the first arrival of the day (docs/architecture/08-presence-end-of-day.md). */
  still?: boolean;
}

/** Why something an owner or a member asked for was not done. The page makes the sentence. */
export type Refusal = 'not_found' | 'not_allowed' | 'self' | 'guest' | 'not_a_guest' | 'bad_role' | 'last_owner' | 'owner_by_config' | 'not_blockable' | 'already_blocked' | 'not_waiting'
  /** A chosen name: not one by the rules (shared/names.ts), or the name of someone else of the office. */
  | 'bad_name' | 'name_taken'
  /** Desks: someone else has it, members may not take desks themselves, the member has none, it is not the member's own. */
  | 'desk_taken' | 'claim_off' | 'no_desk' | 'not_yours';
/** What reaches a person who may not have the office in front of them: see notify.ts. */
export type Nudge = 'knock' | 'wave' | 'guestWaiting';
/** Where an office-wide switch is kept in the settings table. All are on unless switched off. */
const switchKey = (name: OfficeSwitch) => `space.${name}`;

export function makeConn(memberId: string, send: Conn['send'], close: Conn['close']): Conn {
  return {
    memberId, send, close, seq: 0, acks: [], events: [], stepTokens: STEP_BUCKET.capacity, actTokens: ACTION_BUCKET.capacity,
    refilledAt: Date.now(), lastSeen: Date.now(), visible: new Set(), pageVisible: true,
  };
}

/** What the office writes to Teams: a call for a conversation, do not disturb, or "be right back" chosen here. */
export type TeamsWant = 'call' | 'dnd' | 'brb' | 'focus';
/**
 * The safety cap: someone in the office of whom nothing has been heard for this long (no input on a
 * page, no page in front of them, no Teams presence but away or offline) leaves (`sweep`, reason `cap`).
 */
export const SIGNAL_CAP_MS = 12 * 60 * 60000;
export { NIGHT_RESET_HOUR, officeDay };
/** Why someone is out ("Feierabend", docs/architecture/08-presence-end-of-day.md): by hand, or one of the automatic reasons (`away`: an hour away in Teams in the evening). */
export type OffReason = 'hand' | 'teams' | 'night' | 'cap' | 'away';
/** Teams presence that counts as away for the evening rule (`feierabendAway`). */
const EVENING_AWAY = new Set(['Away', 'AvailableIdle', 'BusyIdle']);
/** Where the evening threshold is kept (`SpaceRecord.feierabendFrom`). */
export const FEIERABEND_FROM_KEY = 'feierabend.from';
/** Teams presence that says nothing about the person being at work: no signal for `SIGNAL_CAP_MS`. */
const NO_SIGNAL = new Set(['Away', 'Offline', 'PresenceUnknown', 'AvailableIdle', 'BusyIdle']);
/** Who was in the office when it stopped is brought back, as they were, when it starts within this time. */
export const RESTORE_PRESENT_MS = 30 * 60000;
/** How long a start waits at most for the first answer of Teams about presence before anyone held may be let go. */
export const PRESENCE_WAIT_MS = 3 * 60000;
/** Where the members in the office are written down, for a start after a deploy (`restorePresent`). */
const PRESENT_KEY = 'runtime.present';
/** Where who is out today and why is written down (`off`), so that a restart brings nobody in. No times, no history. */
const OFF_KEY = 'runtime.off';
/** What Teams calls someone who is not signed in to it anywhere. */
const TEAMS_GONE = new Set(['Offline']);
/**
 * Whether, and after how long, a member whose page closed is taken out of the office: null keeps them
 * in it, as they were, for as long as that holds (their figure, their status, their conversation).
 *
 * A closed, hidden or suspended page is not a status: Teams hides and unloads the office whenever the
 * person looks at a chat, and a browser tab is closed while its person is still at work. They look
 * and behave as anyone who is there. The hold ends when they call it a day ("Feierabend", at once,
 * `feierabend`), when they sign out or Teams says they are offline (after the short grace), at the
 * night reset, or after the safety cap without any signal (both `sweep`). A guest is not held.
 */
export function holdOf(o: { guest: boolean; signedOut: boolean; availability: string; /** The office started and Teams has not answered about presence yet. */ pending?: boolean;
  /** Signed in with the development login (never in production): a closed page is leaving, as it always was, so that tests and local work see people go. */ dev?: boolean }): number | null {
  if (o.guest || o.signedOut || o.dev) return OFFLINE_GRACE_MS;
  // Right after a start nobody is let go before Teams has had its say: a deploy announces no departures.
  if (o.pending) return null;
  return TEAMS_GONE.has(o.availability) ? OFFLINE_GRACE_MS : null;
}
/** A member who went offline is shown inside a meeting for this long at most: they may only have closed the page. */
export const ABSENT_MEETING_MS = 15 * 60000;
/** Where a Teams meeting belongs: a room (by the id of its area) or a group standing together. `key` is how members carry it in `inMeeting`. */
export type MeetingPlace = { scope: 'room'; id: number; key: string; name: string } | { scope: 'group'; id: string; key: string; name: string };
/**
 * What Teams reports, as the code a page chooses its words by (`teamsNote`), by the activity Microsoft
 * names. The English text next to it is the old `teams` field, kept for pages from before.
 */
const TEAMS_BUSY: Record<string, TeamsNote> = { InACall: 'call', InAConferenceCall: 'call', InAMeeting: 'meeting', Presenting: 'presenting', DoNotDisturb: 'dnd' };
/** Shown next to the name, but the member can still be approached: they are in the office after all. By availability. */
const TEAMS_SOFT: Record<string, TeamsNote> = { Away: 'away', BeRightBack: 'brb', Offline: 'offline' };
export const TEAMS_NOTE_TEXT: Record<TeamsNote, string> = {
  call: 'In a Teams call', meeting: 'In a meeting', presenting: 'Presenting', dnd: 'Do not disturb',
  away: 'Away in Teams', brb: 'Be right back', offline: 'Offline in Teams',
};
/** The note for what Microsoft reports, and whether it keeps the member busy in the office. */
export function teamsNoteOf(availability: string, activity: string): { note: TeamsNote | ''; busy: boolean } {
  const busy = TEAMS_BUSY[activity] ?? (availability === 'DoNotDisturb' ? 'dnd' : '');
  return { note: busy || TEAMS_SOFT[availability] || '', busy: !!busy };
}
const OUTFIT_LIMITS: Record<keyof Outfit, number> = { body: 5, hair: 12, hairColor: 9, top: 12, bottom: 8, hat: 7, glasses: 3, beard: 3, topStyle: 5, bottomStyle: 3, shoes: 5 };
/** Parts added later. An outfit saved without them means none. */
const OUTFIT_OPTIONAL = new Set<keyof Outfit>(['hat', 'glasses', 'beard', 'topStyle', 'bottomStyle', 'shoes']);
/** An outfit a page sent, checked part by part against what exists; null when any part is not one. */
export function readOutfit(o: unknown): Outfit | null {
  if (!o || typeof o !== 'object') return null;
  const given = o as Record<string, unknown>, outfit = {} as Outfit;
  for (const key of Object.keys(OUTFIT_LIMITS) as (keyof Outfit)[]) {
    const v = given[key] === undefined && OUTFIT_OPTIONAL.has(key) ? 0 : given[key];
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v >= OUTFIT_LIMITS[key]) return null;
    outfit[key] = v;
  }
  return outfit;
}

/** A meeting of a calendar as the server keeps it: `MeetingRecord` plus who is invited, which no page is told. */
export interface Scheduled { id: string; subject: string; invitedIds: string[]; roomId: number | null; end: string; private?: boolean }

export class SpaceRuntime {
  readonly floor: CompiledFloor;
  readonly store = new RecordStore();
  readonly conns = new Map<string, Conn>();
  private log: Patch[] = [];
  private areas = new Map<number, LayoutArea>();
  private lastStep = new Map<string, number>();
  /** Who came to a stop on a chair without sitting (a step onto it, a step against a wall from it), and when: they sit down after `SIT_DWELL_MS` (`runAutoSit`). */
  private seatSince = new Map<string, number>();
  /** "Bin konzentriert" set for a while: when it ends (`runFocusTimers`). */
  private focusUntil = new Map<string, number>();
  /** Requests to talk to someone focused (groups.ts rule 5b), by `from>to`: when last asked, so that standing there asks once a minute at most. */
  private asked = new Map<string, number>();
  /** Who someone focused let in, by `a|b` in either order: until when the two may start to talk. */
  private admits = new Map<string, number>();
  /** Focusing members whom a Teams call or meeting made busy for its length: focusing again after it, if its time is not up. */
  private focusBeforeTeams = new Set<string>();
  private autoWalk = new Map<string, { path: Dir[]; at: number; goal: string; sit: boolean; run: boolean }>();
  private offlineTimers = new Map<string, NodeJS.Timeout>();
  private dirtyPositions = new Set<string>();
  private groupsDirty = true;
  private lastAnyStep = 0;
  private groupCounter = 0;
  private timers: NodeJS.Timeout[] = [];
  private followAt = 0;
  readonly stats = { flushes: 0, lastFlushMs: 0, maxFlushMs: 0, deltas: 0, actions: 0 };

  constructor(private db: Db, layout: Layout, readonly layoutVersion: string, seating: Record<string, string> = {}, private arriveInOrder = false) {
    this.floor = compileFloor(layout);
    for (const a of layout.areas) this.areas.set(a.id, a);
    this.seedDesks(layout, seating);
    this.store.apply(['add', 'space', 'main', {
      id: 'main', layoutUrl: '/api/layout', layoutVersion, meetingRooms: [], bookableRooms: [], aya: null, weather: null,
      feierabendFrom: isClockTime(db.setting(FEIERABEND_FROM_KEY)) ? db.setting(FEIERABEND_FROM_KEY) : FEIERABEND_FROM_DEFAULT,
      ...Object.fromEntries(OFFICE_SWITCHES.map(name => [name, db.setting(switchKey(name)) !== '0'])) as Record<OfficeSwitch, boolean>,
    }]);
    // Someone who is blocked is not part of the office: nobody sees them, on the list or on the floor.
    for (const row of db.allMembers()) if (row.block_id == null) this.store.apply(['add', 'member', row.id, this.recordOf(row)]);
  }

  start(): void {
    this.timers.push(setInterval(() => this.tick(), FLUSH_MS));
    // A database that cannot be written for a while (held by a backup, a full disk) must not end the
    // office from inside a timer: what was not saved stays in memory and is tried again next time.
    this.timers.push(setInterval(() => { try { this.persistPositions(); } catch (err) { this.dbFailed('saving positions', err); } }, PERSIST_POSITION_MS));
    this.timers.push(setInterval(() => this.sweep(), 1000));
    try {
      const saved = JSON.parse(this.db.setting(OFF_KEY) ?? '{}') as Record<string, { day?: unknown; reason?: unknown }>;
      for (const [id, o] of Object.entries(saved) as [string, { day?: unknown; reason?: unknown; late?: unknown }][]) {
        if (typeof o?.day !== 'string' || typeof o.reason !== 'string') continue;
        this.off.set(id, { day: o.day, reason: o.reason as OffReason, late: o.late === true });
        if (this.member(id)) this.set('member', id, 'off', this.labelOf(this.off.get(id)!));
      }
    } catch { /* nobody is out */ }
    this.lastDay = this.today();
    this.restorePresent();
    this.timers.push(setTimeout(() => this.settlePresence(), PRESENCE_WAIT_MS) as unknown as NodeJS.Timeout);
  }

  /**
   * Set by teams.ts when it reads presence, until its first reading has answered (`settlePresence`):
   * meanwhile nobody without a page is let go (`holdOf`).
   */
  presencePending = false;
  /** Teams answered about presence for the first time since the start (or it took too long): from now on `holdOf` decides as usual. */
  settlePresence(): void {
    if (!this.presencePending) return;
    this.presencePending = false;
    for (const m of [...this.members()]) if (m.online && !this.hasPage(m.id)) this.reconsiderDetached(m.id);
  }

  /**
   * After a deploy, who was in the office a moment ago is in it again, where they stood and with the
   * status they chose (do not disturb, be right back), until their page connects or Teams says they
   * are gone: a restart announces nothing.
   */
  private restorePresent(): void {
    let saved: { at?: unknown; ids?: unknown; status?: Record<string, unknown>; until?: Record<string, unknown> };
    try { saved = JSON.parse(this.db.setting(PRESENT_KEY) ?? '{}'); } catch { return; }
    if (typeof saved.at !== 'number' || !Array.isArray(saved.ids) || Date.now() - saved.at > RESTORE_PRESENT_MS) return;
    for (const id of saved.ids) {
      if (typeof id !== 'string') continue;
      const m = this.member(id), row = this.db.member(id);
      if (!m || !row || m.online || m.role === 'guest' || m.waiting || this.off.has(id)) continue;
      if (row.last_x != null && row.last_y != null && isWalkable(this.floor, row.last_x, row.last_y)) {
        this.set('member', id, 'x', row.last_x); this.set('member', id, 'y', row.last_y); this.set('member', id, 'dir', row.last_dir);
      }
      this.set('member', id, 'online', true);
      const status = saved.status?.[id];
      // Focusing for a while: the time runs on from where it was, and a time already up ends it.
      const until = saved.until?.[id];
      const over = status === 'focus' && typeof until === 'number' && until <= Date.now();
      if (status === 'focus' && typeof until === 'number' && !over) this.focusUntil.set(id, until);
      this.set('member', id, 'status', !over && (status === 'busy' || status === 'brb' || status === 'focus') ? status : 'active');
      this.reconsiderDetached(id);
    }
    this.flush();
  }
  private presentWritten = '';
  private presentWrittenAt = 0;
  /** Writes down who is in the office (`restorePresent`): when it changed, and now and then so that the time stays fresh. */
  private persistPresent(force = false): void {
    const present = [...this.members()].filter(m => m.online && m.role !== 'guest' && !m.waiting).sort((a, b) => a.id < b.id ? -1 : 1);
    const ids = present.map(m => m.id);
    // The status a person chose here goes along, so that a deploy keeps it (and what it wrote to Teams).
    // Focusing that a Teams call made busy for a moment is written as focusing; a time chosen with it goes along, so that it still ends.
    const status = Object.fromEntries(present.filter(m => ownStatus(m)).map(m => [m.id, this.focusBeforeTeams.has(m.id) ? 'focus' : m.status]));
    const until = Object.fromEntries([...this.focusUntil].filter(([id]) => status[id] === 'focus'));
    const text = JSON.stringify([ids, status, until]), now = Date.now();
    if (!force && text === this.presentWritten && now - this.presentWrittenAt < SEEN_REFRESH_MS) return;
    this.db.setSetting(PRESENT_KEY, JSON.stringify({ at: now, ids, status, until }));
    this.presentWritten = text; this.presentWrittenAt = now;
  }

  /**
   * Tells every open page that the server goes away and when to come back, before anything is
   * closed: the page then shows "restarting" and waits, instead of an error and a hurried retry.
   */
  sayGoodbye(retryInMs: number): void {
    this.flush();
    for (const c of [...this.conns.values()]) c.close('restart', retryInMs);
    // The members stay as they are until `stop` writes down where they stood.
    this.conns.clear();
  }

  stop(reason: ByeReason = 'restart'): void {
    for (const t of this.timers) clearInterval(t);
    for (const t of this.offlineTimers.values()) clearTimeout(t);
    this.timers = [];
    this.flush();
    this.persistNow();
    for (const c of [...this.conns.values()]) c.close(reason);
    this.conns.clear();
  }

  // ---- records ----------------------------------------------------------------------------

  members(): IterableIterator<MemberRecord> { return this.store.table('member').values(); }
  groups(): IterableIterator<GroupRecord> { return this.store.table('group').values(); }
  member(id: string): MemberRecord | undefined { return this.store.get('member', id); }

  private patch(p: Patch): void {
    this.store.apply(p);
    this.log.push(p);
    if (p[1] === 'member') {
      if (p[0] !== 'set') this.groupsDirty = true;
      else if (p[3] === 'x' || p[3] === 'y' || p[3] === 'dir') { this.dirtyPositions.add(p[2]); if (p[3] !== 'dir') this.groupsDirty = true; }
      else if (p[3] === 'status' || p[3] === 'online' || p[3] === 'following' || p[3] === 'waiting') this.groupsDirty = true;
    }
  }
  private set<T extends RecordType>(type: T, id: string, field: string, value: unknown): void {
    const rec = this.store.get(type, id) as any;
    if (rec && rec[field] !== value) this.patch(['set', type, id, field, value]);
  }

  private recordOf(row: MemberRow): MemberRecord {
    const seat = row.desk_area_id != null ? this.floor.deskSeats.get(row.desk_area_id) : undefined;
    const stored = row.last_x != null && row.last_y != null && isWalkable(this.floor, row.last_x, row.last_y);
    const joined = hasJoined(row);
    // Someone who has never been here holds no tile of the lobby for themselves: they are not on their way in.
    const [x, y] = seat ?? (stored ? [row.last_x!, row.last_y!] : this.spawnTile(row.id, joined));
    let outfit: Outfit;
    try { outfit = { ...DEFAULT_OUTFIT, ...JSON.parse(row.outfit_json) }; } catch { outfit = { ...DEFAULT_OUTFIT }; }
    return {
      id: row.id, name: row.name, msName: row.display_name ? row.ms_name : '', role: row.role, online: false, status: 'offline', statusText: row.status_text,
      x, y, dir: (seat ? this.floor.seats.get(y * this.floor.width + x) ?? 3 : row.last_dir) as Dir,
      running: false, seated: !!seat && this.floor.seats.has(y * this.floor.width + x),
      deskId: row.desk_area_id, outfit, handRaised: false, following: null,
      teams: '', teamsNote: '', teamsActivity: '', waiting: !row.admitted, off: this.off?.has(row.id) ? this.labelOf(this.off.get(row.id)!) : null, inMeeting: null, teamsCall: null,
      aya: this.ayaOf(row), joined,
    };
  }

  /**
   * A tile of the lobby for `id`. `reserve`: held for them for a while (ARRIVAL_HELD_MS), one tile per person, until they
   * are seen in the office; not for someone who is in the office already, whom everyone else keeps clear of anyway.
   */
  private spawnTile(id: string, reserve = true): [number, number] {
    const tiles = this.floor.spawnTiles;
    const now = Date.now();
    this.justArrived = this.justArrived.filter(a => now - a.at < ARRIVAL_HELD_MS);
    const hold = (tile: [number, number]) => { if (reserve) this.justArrived = this.justArrived.filter(a => a.id !== id).concat({ tile, at: now, id }); };
    if (this.arriveInOrder) {
      // For tests (arrival.ts): the next tile of a fixed order that is clear of everyone in the office and of whoever was just given one.
      const taken = [...this.members()].filter(m => m.online).map(m => [m.x, m.y] as [number, number]).concat(this.justArrived.map(a => a.tile));
      const tile = nextArrivalTile(this.calm ??= calmTiles(this.floor), taken);
      if (tile) { hold(tile); return tile; }
    }
    // A tile of the lobby by chance, but none next to somebody: standing next to someone is a conversation
    // (groups.ts), and "in a call" in Teams, that nobody chose. Only a full lobby leaves no other choice.
    const clear = tiles.filter(([x, y]) => !this.crowded(x, y));
    const pick = clear.length ? clear : tiles;
    const tile = pick[Math.floor(Math.random() * pick.length)] ?? [0, 0];
    if (clear.length) hold(tile);
    return tile;
  }
  /**
   * Whether arriving on a tile would put someone into a conversation: somebody else in the office (at the
   * door too, who may be let in) stands on it or on one of the 8 tiles around it, or in the same room,
   * or the tile was just handed out to someone else who has not connected yet.
   */
  private crowded(x: number, y: number, self?: string): boolean {
    const zone = zoneOf(this.floor, { x, y });
    for (const m of this.members()) {
      if (!m.online || m.id === self) continue;
      if (apart([x, y], [m.x, m.y]) <= 1 || (zone !== 0 && zoneOf(this.floor, m) === zone)) return true;
    }
    return this.justArrived.some(a => a.id !== self && apart([x, y], a.tile) <= 1);
  }
  /** The nearest tile to (x, y) by steps on the floor (through no wall) where arriving puts `self` into no conversation; null when none is near. */
  private clearTileNear(x: number, y: number, self: string): [number, number] | null {
    return this.nearestTile(x, y, (tx, ty) => !this.crowded(tx, ty, self));
  }
  /** Whether somebody else in the office stands on a tile. */
  private standsThere(x: number, y: number, self: string): boolean {
    for (const m of this.members()) if (m.online && m.id !== self && m.x === x && m.y === y) return true;
    return false;
  }
  /** The nearest tile to (x, y) that `ok` takes, by steps on the floor through no wall; null when none is near. */
  private nearestTile(x: number, y: number, ok: (x: number, y: number) => boolean): [number, number] | null {
    const seen = new Set([`${x},${y}`]), queue: [number, number][] = [[x, y]];
    const steps: [number, number, Dir][] = [[1, 0, 2], [-1, 0, 1], [0, 1, 0], [0, -1, 3]];
    for (let i = 0; i < queue.length && i < 400; i++) {
      const [cx, cy] = queue[i];
      if (ok(cx, cy)) return [cx, cy];
      for (const [dx, dy, dir] of steps) {
        const nx = cx + dx, ny = cy + dy, k = `${nx},${ny}`;
        if (seen.has(k) || !isWalkable(this.floor, nx, ny) || wallOnEdge(this.floor, cx, cy, dir)) continue;
        seen.add(k);
        queue.push([nx, ny]);
      }
    }
    return null;
  }
  /** Moves someone who is in the office but stands where they would be in a conversation they did not choose to a tile next to nobody. */
  private standClear(id: string): void {
    const m = this.member(id);
    if (!m || !this.crowded(m.x, m.y, id)) return;
    const [x, y] = this.clearTileNear(m.x, m.y, id) ?? this.spawnTile(id, false);
    this.set('member', id, 'x', x); this.set('member', id, 'y', y);
    this.settleOn(id, x, y);
  }
  private calm: [number, number][] | null = null;
  private justArrived: { tile: [number, number]; at: number; id: string }[] = [];

  /** Creates a placeholder member per desk owner named in the layout, once. */
  private seedDesks(layout: Layout, seating: Record<string, string>): void {
    const done = this.db.sql.prepare("SELECT value FROM settings WHERE key = 'seeded'").get();
    if (done) return;
    for (const a of layout.areas) {
      if (a.kind !== 'desk' || !a.owner) continue;
      const user = this.db.createUser({ provider: 'seed', tenant_id: '', subject: `desk-${a.id}`, email: seating[a.owner] ?? '', name: a.owner });
      this.db.createMembership(user.id, 'member', a.id);
    }
    this.db.sql.prepare("INSERT INTO settings (key, value) VALUES ('seeded', '1')").run();
  }

  /** Makes sure a membership that was created after start has a record. */
  ensureMember(id: string): MemberRecord | undefined {
    const existing = this.member(id);
    const row = this.db.member(id);
    if (!row || row.block_id != null) return undefined;
    if (!existing) this.patch(['add', 'member', id, this.recordOf(row)]);
    else {
      this.set('member', id, 'name', row.name);
      this.set('member', id, 'msName', row.display_name ? row.ms_name : '');
      this.set('member', id, 'role', row.role);
      this.set('member', id, 'joined', hasJoined(row));
    }
    return this.member(id);
  }
  /** What a reading of the directory changed (directory.ts): the records of these members as the database has them now. */
  fromDirectory(ids: readonly string[]): void {
    for (const id of ids) {
      const m = this.ensureMember(id), row = this.db.member(id);
      // A desk of the floor plan that became theirs (directory.ts, merged).
      if (m && row && m.deskId !== row.desk_area_id) this.set('member', id, 'deskId', row.desk_area_id);
    }
  }
  /** Someone of the directory who never came and is no longer listed there: their place goes, quietly (the reading is written down with counts). */
  dropFromDirectory(id: string): void {
    if (!this.db.member(id)) return;
    this.flush();
    this.removeMember(id, 'deleted');
  }

  // ---- connections ------------------------------------------------------------------------

  attach(conn: Conn): boolean {
    const m = this.ensureMember(conn.memberId);
    if (!m) return false;
    this.conns.get(m.id)?.close('replaced');
    this.conns.delete(m.id);
    const timer = this.offlineTimers.get(m.id);
    if (timer) { clearTimeout(timer); this.offlineTimers.delete(m.id); }
    this.signedOut.delete(m.id);
    this.heard(m.id);
    // Out ("Feierabend"): the page looks on without coming in (`viewer`) until the person comes back
    // on purpose, or, after the night or an automatic leave, until it is in front of them (`arrives`).
    if (this.off.has(m.id) && !this.arrives(m.id, conn.pageVisible)) {
      conn.viewer = true;
      this.flush();
      this.conns.set(m.id, conn);
      conn.send({ type: 'welcome', memberId: m.id, serverTime: Date.now(), protocolVersion: PROTOCOL_VERSION, permissions: this.permissionsFor(m.id, m.role) });
      conn.send({ type: 'snapshot', part: 1, last: true, seq: 0, records: this.snapshotFor(conn) });
      conn.events.push({ kind: 'out', reason: this.off.get(m.id)!.reason });
      return true;
    }
    this.setOff(m.id, null);
    this.enter(m.id, conn.still);
    this.flush();
    this.conns.set(m.id, conn);
    const role = this.member(m.id)!.role;
    conn.send({ type: 'welcome', memberId: m.id, serverTime: Date.now(), protocolVersion: PROTOCOL_VERSION, permissions: this.permissionsFor(m.id, role) });
    conn.send({ type: 'snapshot', part: 1, last: true, seq: 0, records: this.snapshotFor(conn) });
    return true;
  }

  /** Puts a member who is not in the office into it: where they left, at their desk, or at the door. */
  private enter(id: string, still = false): void {
    const m = this.member(id)!;
    if (!m.online) {
      const row = this.db.member(m.id)!;
      const away = Date.now() - row.last_seen_at > DESK_RETURN_MS;
      const seat = m.deskId != null ? this.floor.deskSeats.get(m.deskId) : undefined;
      if (m.waiting || (!seat && row.last_x == null)) {
        const [x, y] = this.spawnTile(m.id);
        this.set('member', m.id, 'x', x); this.set('member', m.id, 'y', y);
      } else if (seat && away) {
        this.placeAtDesk(m.id);
        // The first arrival of the office day: in at the door, and to the desk (docs/architecture/08-presence-end-of-day.md).
        const door = this.door();
        if (door && !still && row.last_seen_at > 0 && officeDay(this.timeZone(), row.last_seen_at) !== this.today() && !(door[0] === seat[0] && door[1] === seat[1])) {
          this.set('member', m.id, 'x', door[0]); this.set('member', m.id, 'y', door[1]); this.set('member', m.id, 'seated', false);
          this.pendingWalkIn.set(m.id, seat);
        }
      } else if (row.last_x != null && row.last_y != null && isWalkable(this.floor, row.last_x, row.last_y)) {
        // Back where they left. Away only briefly (a connection that dropped, a laptop that slept, a deploy):
        // back into the very conversation or room they were in. Away for longer, and somebody stands there or
        // next to it now: the nearest tile next to nobody. Their own desk is theirs to come back to, whoever stands next to it.
        const brief = Date.now() - row.last_seen_at < RETURN_AS_LEFT_MS;
        const atOwnDesk = !!seat && seat[0] === row.last_x && seat[1] === row.last_y;
        const [lx, ly] = [row.last_x, row.last_y];
        // Somebody stands on the very tile now: the nearest free one, which may be next to people (the conversation is kept), never on top of them.
        const [x, y] = !brief && !atOwnDesk && this.crowded(lx, ly, m.id) ? this.clearTileNear(lx, ly, m.id) ?? this.spawnTile(m.id, false)
          : this.standsThere(lx, ly, m.id) ? this.nearestTile(lx, ly, (tx, ty) => !this.standsThere(tx, ty, m.id)) ?? this.spawnTile(m.id, false) : [lx, ly];
        this.set('member', m.id, 'x', x); this.set('member', m.id, 'y', y);
        // Back on a chair (a reload, a connection that dropped while seated): seated again, as the position says.
        this.settleOn(m.id, x, y);
      }
      this.set('member', m.id, 'online', true);
      this.set('member', m.id, 'status', 'active');
      this.absentSince.delete(m.id);
      // Online now: the walk in can start (it needs a member who is in the office).
      const walkIn = this.pendingWalkIn.get(m.id);
      this.pendingWalkIn.delete(m.id);
      if (walkIn && this.walkTo(m.id, walkIn[0], walkIn[1], { sit: true })) this.walkCap.set(m.id, { until: Date.now() + WALK_OUT_MS, x: walkIn[0], y: walkIn[1], then: 'sit' });
      // A guest at the door. In the office everyone who may let them in sees it. Outside of it
      // (notify.ts) only who has a reason to hear: whoever invited them, in the office or not, and
      // the owners who are in the office right now but are looking at something else. An owner who
      // is not here today is not told about every visitor of someone else.
      if (m.waiting) {
        const inviter = this.invitedBy.get(m.id), host = inviter ? this.member(inviter) : undefined;
        const owners = [...this.members()].filter(o => o.role === 'owner' && o.online).map(o => o.id);
        this.nudge('guestWaiting', m.id, [...new Set([...(host && host.role !== 'guest' ? [host.id] : []), ...owners])]);
      }
    }
  }
  /**
   * Whether a page of someone who is out brings them in by itself (docs/architecture/08-presence-end-of-day.md): never on the day
   * they left by hand ("Ich bin wieder da" does, `presence.back`); after the night or an automatic
   * leave, once a page is in front of them.
   */
  private arrives(id: string, visible: boolean): boolean {
    const o = this.off.get(id);
    if (!o) return true;
    if (o.reason === 'hand' && o.day === this.today()) return false;
    return visible;
  }
  /** A page that looked on (`viewer`) comes in: the person came back on purpose, or it is in front of them after the night. */
  private comeIn(conn: Conn): void {
    if (!conn.viewer || this.conns.get(conn.memberId) !== conn) return;
    conn.viewer = false;
    // Still on the way out: the walk ends where it is.
    if (this.walkCap.get(conn.memberId)?.then === 'leave') { this.walkCap.delete(conn.memberId); this.autoWalk.delete(conn.memberId); }
    this.undoable.delete(conn.memberId);
    this.setOff(conn.memberId, null);
    this.heard(conn.memberId);
    this.enter(conn.memberId, conn.still);
    this.flush();
  }

  /**
   * A connection closed. That alone changes nothing anybody sees: Teams hides and unloads the page
   * whenever the person looks at a chat, a browser tab is closed while the person is still at work.
   * Whether they are gone is for Microsoft Teams to say (`holdOf`); `signedOut` is the exception:
   * whoever signed out is gone after the usual grace time.
   */
  detach(conn: Conn, signedOut = false): void {
    if (this.conns.get(conn.memberId) !== conn) return;
    this.conns.delete(conn.memberId);
    const id = conn.memberId;
    if (conn.viewer) return;
    if (signedOut) this.signedOut.add(id); else this.signedOut.delete(id);
    this.reconsiderDetached(id);
  }

  /** Forgets what holding a member needed: they left, or are gone for good. */
  private forgetHold(id: string): void { this.availability.delete(id); this.signedOut.delete(id); this.lastSignal.delete(id); this.awaySince.delete(id); }
  /** What Teams last said about the availability of each member (`Available`, `Away`, `Offline` …), as read (teams.ts). */
  private availability = new Map<string, string>();
  /** Members whose connection ended because their sessions ended: no holding them present. */
  private signedOut = new Set<string>();
  /**
   * Members who called it a day ("Feierabend"): out of the office for everyone at once, and kept out
   * until they come back on purpose. Their presence in Teams is not touched (what the office wrote
   * there goes, as for anyone who leaves).
   */
  private off = new Map<string, { day: string; reason: OffReason; /** At or after the evening threshold: shown as "Feierabend". */ late: boolean }>();
  /** Why a member is out today, if they are ("Feierabend"). */
  offOf(id: string): { day: string; reason: OffReason } | undefined { return this.off.get(id); }
  private setOff(id: string, reason: OffReason | null): void {
    if (!reason && !this.off.has(id)) return;
    if (reason) this.off.set(id, { day: this.today(), reason, late: afterThreshold(this.timeZone(), this.space().feierabendFrom) }); else this.off.delete(id);
    if (this.member(id)) this.set('member', id, 'off', reason ? this.labelOf(this.off.get(id)!) : null);
    try { this.db.setSetting(OFF_KEY, JSON.stringify(Object.fromEntries(this.off))); } catch (err) { this.dbFailed('noting who is out', err); }
  }
  /**
   * What others are told (docs/architecture/08-presence-end-of-day.md): "Feierabend" when they chose it, or left automatically at
   * or after the evening threshold; otherwise nothing ("Nicht da"). No time, no reason.
   */
  private labelOf(o: { reason: OffReason; late: boolean }): 'feierabend' | null { return o.reason === 'hand' || (o.late && o.reason !== 'night' && o.reason !== 'cap') ? 'feierabend' : null; }
  private space() { return this.store.get('space', 'main')!; }
  private timeZone(): string { return this.space().timeZone || DEFAULT_TIME_ZONE; }
  /** The office day now (`officeDay`). */
  private today(): string { return officeDay(this.timeZone()); }
  /** The tile of the entrance door (`entranceDoor`), if it can be stood on. */
  private door(): [number, number] | null {
    const d = entranceDoor([...this.areas.values()]);
    return d && isWalkable(this.floor, d[0], d[1]) ? d : null;
  }
  /** The evening threshold changed (owners, `/api/admin/feierabend`). */
  setFeierabendFrom(actorId: string, from: string): void {
    if (!isClockTime(from) || this.space().feierabendFrom === from) return;
    this.noted(actorId, 'feierabend.from', from, () => this.db.setSetting(FEIERABEND_FROM_KEY, from));
    this.set('space', 'main', 'feierabendFrom', from);
  }
  /** A walk the office takes for someone that must end by a time (walking out, walking in): then they are put where it led. */
  private walkCap = new Map<string, { until: number; x: number; y: number; then: 'sit' | 'leave' }>();
  /** A walk in to wait for the member to be online (`enter`). */
  private pendingWalkIn = new Map<string, [number, number]>();
  /** Where someone stood before "Feierabend" by hand, for its undo (`presence.undo`, `FEIERABEND_UNDO_MS`). */
  private undoable = new Map<string, { until: number; x: number; y: number; dir: Dir; seated: boolean; status: MemberRecord['status']; online: boolean }>();
  /** Since when Teams says each member is away (`EVENING_AWAY`): for the evening rule. */
  private awaySince = new Map<string, number>();
  /** Ends capped walks that ran out of time, and walks out that arrived: called every tick. */
  private runWalkCaps(now: number): void {
    for (const [id, w] of [...this.walkCap]) {
      const m = this.member(id);
      if (!m || !m.online) { this.walkCap.delete(id); continue; }
      const walking = this.autoWalk.has(id);
      if (walking && now < w.until) continue;
      this.walkCap.delete(id);
      this.autoWalk.delete(id);
      if (m.x !== w.x || m.y !== w.y) { this.set('member', id, 'x', w.x); this.set('member', id, 'y', w.y); }
      if (w.then === 'sit') this.sitDown(id);
      else this.goOffline(id);
    }
  }
  /** The office day the last `sweep` saw: when it changes, the night reset. */
  private lastDay = '';
  /** When something was last heard of each member in the office (`heard`): for the safety cap. */
  private lastSignal = new Map<string, number>();
  private heard(id: string): void { this.lastSignal.set(id, Date.now()); }
  /**
   * Takes a member out of the office now, with the reason (docs/architecture/08-presence-end-of-day.md): by hand ("Feierabend"), or
   * automatically. A page of theirs stays open and looks on (`viewer`). Whatever the office wrote to
   * Teams goes with them (`trackTeamsWants`: no want for who is not in); nothing else is written there.
   */
  takeOut(id: string, reason: OffReason, o: { still?: boolean } = {}): void {
    const m = this.member(id);
    if (!m || m.role === 'guest' || m.waiting) return;
    const timer = this.offlineTimers.get(id);
    if (timer) { clearTimeout(timer); this.offlineTimers.delete(id); }
    // "Feierabend" by hand is for today, whatever the reason before; an automatic leave does not overwrite it.
    if (reason === 'hand' || !this.off.has(id) || this.off.get(id)!.day !== this.today()) this.setOff(id, reason);
    const conn = this.conns.get(id);
    // The page is told: it looks on from now (the event says why; the page shows how to come back).
    if (conn) { conn.viewer = true; conn.events.push({ kind: 'out', reason: this.off.get(id)!.reason }); }
    if (!m.online) return;
    this.pendingWalkIn.delete(id);
    this.awaySince.delete(id);
    if (reason === 'hand') {
      this.undoable.set(id, { until: Date.now() + FEIERABEND_UNDO_MS, x: m.x, y: m.y, dir: m.dir, seated: m.seated, status: m.status === 'brb' ? 'active' : m.status, online: true });
      // By hand: the figure walks out through the door, six seconds at most (docs/architecture/08-presence-end-of-day.md). An automatic leave has nobody to walk.
      const door = this.door();
      if (m.following) this.set('member', id, 'following', null);
      this.stopFollowersOf(id);
      if (ownStatus(m)) this.set('member', id, 'status', 'active');
      if (!o.still && door && (m.x !== door[0] || m.y !== door[1]) && this.walkTo(id, door[0], door[1])) {
        this.walkCap.set(id, { until: Date.now() + WALK_OUT_MS, x: door[0], y: door[1], then: 'leave' });
        return;
      }
    }
    this.walkCap.delete(id);
    this.autoWalk.delete(id);
    this.goOffline(id);
  }
  /** "Rückgängig" within `FEIERABEND_UNDO_MS` of "Feierabend" by hand: back where they stood, as they were (be right back not again). */
  undoFeierabend(conn: Conn): boolean {
    const id = conn.memberId, u = this.undoable.get(id), o = this.off.get(id);
    this.undoable.delete(id);
    if (!u || Date.now() > u.until || o?.reason !== 'hand' || this.conns.get(id) !== conn) return false;
    this.walkCap.delete(id);
    this.autoWalk.delete(id);
    conn.viewer = false;
    this.setOff(id, null);
    this.heard(id);
    const m = this.member(id)!;
    const [x, y] = this.standsThere(u.x, u.y, id) ? this.nearestTile(u.x, u.y, (tx, ty) => !this.standsThere(tx, ty, id)) ?? [u.x, u.y] : [u.x, u.y];
    this.set('member', id, 'x', x); this.set('member', id, 'y', y); this.set('member', id, 'dir', u.dir);
    this.settleOn(id, x, y);
    if (!m.online) { this.set('member', id, 'online', true); this.absentSince.delete(id); }
    this.set('member', id, 'status', u.status);
    this.flush();
    return true;
  }
  /** Whether someone is out today: then nothing of the office reaches them, no knock, no wave, no notification in Teams. */
  isOff(id: string): boolean { return this.off.has(id) && !this.member(id)?.online; }
  /**
   * Teams said how available a member is. Read for everyone or per person in the office (teams.ts),
   * before anything else is done with it: someone who is in the office without a page open is gone
   * once Teams says they are offline, and kept once it says anything else.
   */
  noteAvailability(id: string, availability: string): void {
    const before = this.availability.get(id);
    if (availability) this.availability.set(id, availability); else this.availability.delete(id);
    if (availability && !NO_SIGNAL.has(availability)) this.heard(id);
    if (EVENING_AWAY.has(availability)) { if (!this.awaySince.has(id) || !EVENING_AWAY.has(before ?? '')) this.awaySince.set(id, Date.now()); } else this.awaySince.delete(id);
    if (before !== availability && !this.hasPage(id) && this.member(id)?.online) this.reconsiderDetached(id);
  }
  /** (Re)sets the timer of a member who is in the office without a connection, by `holdOf`. */
  private reconsiderDetached(id: string): void {
    const m = this.member(id);
    if (!m || this.hasPage(id)) return;
    const timer = this.offlineTimers.get(id);
    if (timer) { clearTimeout(timer); this.offlineTimers.delete(id); }
    if (!m.online) return;
    const hold = holdOf({ guest: m.role === 'guest', signedOut: this.signedOut.has(id), availability: this.availability.get(id) ?? '', pending: this.presencePending, dev: this.db.member(id)?.provider === 'dev' });
    if (hold === null) return;
    // Gone from Teams: out, with that reason (they did not choose it; opening the office brings them in).
    const teamsGone = TEAMS_GONE.has(this.availability.get(id) ?? '') && m.role !== 'guest' && !this.signedOut.has(id);
    this.offlineTimers.set(id, setTimeout(() => { if (teamsGone) this.takeOut(id, 'teams'); else this.goOffline(id); }, hold));
  }
  /** Whether a member has a page in the office (one that only looks on, after "Feierabend", does not count). */
  private hasPage(id: string): boolean { const c = this.conns.get(id); return !!c && !c.viewer; }

  /** The page said whether it is in front of the person. */
  setPageVisible(conn: Conn, visible: boolean): void {
    conn.pageVisible = visible;
    if (!visible) return;
    this.heard(conn.memberId);
    // After the night or an automatic leave, the page in front of the person brings them in.
    if (conn.viewer && this.arrives(conn.memberId, true)) this.comeIn(conn);
  }
  /** Whether a member has the office open and in front of them: then they see what happens, and Teams need not tell them. */
  watching(memberId: string): boolean { const c = this.conns.get(memberId); return !!c && !c.viewer && c.pageVisible; }
  /**
   * Called for a knock, a wave and a waiting guest, with who caused it and whom it is for. The
   * event on the state socket is sent either way; this is for telling the ones who are not looking.
   */
  onNudge: (kind: Nudge, fromId: string, toIds: string[]) => void = () => {};
  private nudge(kind: Nudge, fromId: string, toIds: string[]): void {
    // Whatever goes wrong with telling Teams must not undo what happened in the office.
    // Nobody who is out ("Feierabend") is told anything (docs/architecture/08-presence-end-of-day.md).
    // Nor is anyone focused ("Bin konzentriert"): the office's own notifications stay quiet for them.
    try { this.onNudge(kind, fromId, toIds.filter(id => id !== fromId && !this.isOff(id) && this.member(id)?.status !== 'focus')); } catch { /* nobody to tell */ }
  }

  /** Which member's invitation a guest came in with (app.ts says so when the guest signs in). Forgotten with the guest. */
  readonly invitedBy = new Map<string, string>();

  /** Called when the database did not take a write that a timer or an action needed. */
  onDbError: (doing: string, err: Error) => void = (doing, err) => console.error(`database error while ${doing}: ${err.message}`);
  /** Notes a failed write. Anything that is not the database refusing is a bug, and goes on up. */
  private dbFailed(doing: string, err: unknown): void {
    if (!isDbError(err)) throw err;
    this.onDbError(doing, err);
  }
  /** When everyone in the office was last written down, standing still or not (`persistPositions`). */
  private seenWrittenAt = Date.now();
  /** Positions that could not be written when their member went offline. `persistPositions` writes them later. */
  private unsaved = new Map<string, [x: number, y: number, dir: number]>();

  /** The offline timer. A guest whose account could not be deleted because the database was held is tried again. */
  private goOffline(id: string): void {
    this.offlineTimers.delete(id);
    try { this.setOffline(id); } catch (err) {
      this.dbFailed('taking a member offline', err);
      if (!this.hasPage(id)) this.offlineTimers.set(id, setTimeout(() => this.goOffline(id), OFFLINE_GRACE_MS));
    }
    // Whatever way it went: once out, nothing of the hold is kept.
    if (!this.member(id)?.online) this.forgetHold(id);
  }

  private setOffline(id: string): void {
    const m = this.member(id);
    if (!m || this.hasPage(id)) return;
    this.autoWalk.delete(id);
    if (m.role === 'guest') { this.removeMember(id); return; }
    // Everyone else sees the member leave whether or not the position could be written.
    try { this.db.savePosition(id, m.x, m.y, m.dir); } catch (err) {
      this.dbFailed('saving the position of a member who left', err);
      this.unsaved.set(id, [m.x, m.y, m.dir]);
    }
    this.dirtyPositions.delete(id);
    this.forgetHold(id);
    if (m.inMeeting) this.absentSince.set(id, Date.now());
    for (const [field, value] of [['online', false], ['status', 'offline'], ['following', null], ['handRaised', false], ['running', false]] as const) {
      this.set('member', id, field, value);
    }
    // What Teams says about someone who left stays only where the office reads it for everyone (teams.ts): it would go stale otherwise.
    this.teamsBusy.delete(id);
    if (!this.teamsForAll) { this.set('member', id, 'teams', ''); this.set('member', id, 'teamsNote', ''); this.set('member', id, 'teamsActivity', ''); }
    // A call is shown on figures in the office only.
    this.observeCall(id, null);
    if (m.deskId != null) this.placeAtDesk(id);
    for (const other of this.members()) if (other.following === id) this.set('member', other.id, 'following', null);
  }

  private placeAtDesk(id: string): void {
    const m = this.member(id)!;
    const seat = m.deskId != null ? this.floor.deskSeats.get(m.deskId) : undefined;
    if (!seat) return;
    const facing = this.floor.seats.get(seat[1] * this.floor.width + seat[0]);
    this.set('member', id, 'x', seat[0]); this.set('member', id, 'y', seat[1]);
    this.set('member', id, 'dir', facing ?? 3);
    this.set('member', id, 'seated', facing != null);
  }

  /**
   * Called with the user id when a membership is deleted (a guest leaving, a member removed), while
   * the database is held for that deletion and before the account is gone. What it writes is
   * written with the deletion or not at all.
   */
  onMemberRemoved: (userId: string) => void = () => {};

  /**
   * Removes a member for good. The database goes first, in one piece: when it does not take the
   * deletion (held by a backup, full), this throws and nothing has changed, the member keeps their
   * connection and their place. Only after it took it do the connection and the record go, and
   * nothing after that point can fail.
   */
  private removeMember(id: string, reason: ByeReason = 'kicked', note?: [actorId: string, action: string], leaveOut = false): void {
    const row = this.db.member(id), userId = row?.user_id;
    this.forgetHold(id);
    // The line in the record is written with the deletion: when it cannot be written, nothing was deleted either.
    // Someone of the tenant whom an owner removed, or who left, is not brought back by the next reading of the directory.
    this.db.deleteMember(id, () => {
      if (userId) this.onMemberRemoved(userId);
      if (note) this.db.audit(note[0], note[1], id);
      if (leaveOut && row?.provider === 'entra' && row.tenant_id && row.subject) this.db.leaveOutOfDirectory(row.tenant_id, row.subject);
    });
    this.dropRecord(id, reason);
    this.gone(id, userId);
    if (note) this.onAudit(note[0], note[1], id);
  }
  /**
   * Called once someone is out for good or blocked, after the database took it, on every way
   * there: an owner over HTTP or the state socket, the person themselves, a guest who left. For
   * what is kept about a person outside the database (tickets for the state socket, what the
   * notifier counted).
   */
  onGone: (memberId: string, userId: string | undefined) => void = () => {};
  private gone(memberId: string, userId: string | undefined): void {
    this.invitedBy.delete(memberId);
    for (const [guest, host] of this.invitedBy) if (host === memberId) this.invitedBy.delete(guest);
    // The change is done and stays done, whatever whoever listens makes of it.
    try { this.onGone(memberId, userId); } catch { /* nothing to undo */ }
  }
  /** Takes someone out of the running office: their connection, their figure, whoever followed them. Nothing here can fail. */
  private dropRecord(id: string, reason: ByeReason): void {
    this.conns.get(id)?.close(reason);
    this.conns.delete(id);
    this.autoWalk.delete(id);
    this.absentSince.delete(id);
    this.dirtyPositions.delete(id);
    this.unsaved.delete(id);
    const timer = this.offlineTimers.get(id);
    if (timer) { clearTimeout(timer); this.offlineTimers.delete(id); }
    if (this.member(id)) this.patch(['remove', 'member', id]);
    for (const other of this.members()) if (other.following === id) this.set('member', other.id, 'following', null);
  }

  /** When members who are shown inside a meeting went offline. */
  private absentSince = new Map<string, number>();
  /** Nobody is shown inside a meeting for long after they left the office: see ABSENT_MEETING_MS. */
  private clearMeetingsOfAbsent(now = Date.now()): void {
    for (const [id, at] of this.absentSince) {
      if (now - at < ABSENT_MEETING_MS) continue;
      this.absentSince.delete(id);
      if (!this.member(id)?.online) this.set('member', id, 'inMeeting', null);
    }
  }

  private sweep(): void {
    const now = Date.now();
    for (const c of [...this.conns.values()]) if (now - c.lastSeen > TIMEOUT_MS) { c.close('timeout'); this.detach(c); }
    this.clearMeetingsOfAbsent(now);
    this.sweepDay(now);
  }
  /**
   * The night reset and the safety cap (docs/architecture/08-presence-end-of-day.md): at `NIGHT_RESET_HOUR` everyone still in the
   * office leaves; and whoever has given no signal for `SIGNAL_CAP_MS` (no input, no page in front of
   * them, no Teams presence but away or offline) leaves too. Nothing waits on Teams after a start.
   */
  private sweepDay(now: number): void {
    const day = this.today();
    const night = !!this.lastDay && day !== this.lastDay;
    this.lastDay = day;
    for (const m of [...this.members()]) {
      if (!m.online || m.role === 'guest' || m.waiting) continue;
      if (night) { this.takeOut(m.id, 'night'); continue; }
      const c = this.conns.get(m.id);
      if (c && !c.viewer && c.pageVisible) { this.heard(m.id); continue; }
      // In the evening, an hour away in Teams with no page in front of them: they went home without saying (docs/architecture/08-presence-end-of-day.md).
      const since = this.awaySince.get(m.id);
      if (since !== undefined && now - since >= EVENING_AWAY_MS && this.switchOn('feierabendAway') && afterThreshold(this.timeZone(), this.space().feierabendFrom, now)) { this.takeOut(m.id, 'away'); continue; }
      if (this.presencePending) continue;
      const last = this.lastSignal.get(m.id);
      if (last === undefined) this.lastSignal.set(m.id, now);
      else if (now - last > SIGNAL_CAP_MS) this.takeOut(m.id, 'cap');
    }
    // Yesterday's leaves are history the office does not keep (docs/architecture/08-presence-end-of-day.md): only today's are kept.
    for (const [id, o] of [...this.off]) if (o.day !== day) this.setOff(id, null);
  }

  // ---- visibility -------------------------------------------------------------------------

  private canSee(viewer: MemberRecord, m: MemberRecord): boolean {
    if (viewer.id === m.id) return true;
    if (viewer.waiting) return false;
    // A guest sees who is in the office, never who has a place in it and has not come (the directory, desks of the floor plan).
    if (viewer.role === 'guest') return m.online && !m.waiting && m.joined !== false;
    return true;
  }
  private project(viewer: MemberRecord, m: MemberRecord): MemberRecord {
    // Guests are not told who sits in which meeting either.
    if (viewer.role === 'guest' && viewer.id !== m.id) return { ...m, msName: '', deskId: null, statusText: '', teams: '', teamsNote: '', teamsActivity: '', inMeeting: null, teamsCall: null, aya: null };
    const inMeeting = this.meetingFor(viewer, m.id, m.inMeeting);
    // The raw activity is for the member themselves.
    const own = viewer.id === m.id || !m.teamsActivity ? {} : { teamsActivity: '' };
    return inMeeting === m.inMeeting && !('teamsActivity' in own) ? m : { ...m, inMeeting, ...own };
  }
  /**
   * What a member is told about the meeting of a calendar someone else is in. A private or
   * confidential one, to whoever is not invited, is a name of its own for each person in it
   * (`cal:p…`, made from both of them and the meeting): it says "in a meeting" and nothing about
   * who meets whom. So is one the office knows nothing about (yet).
   */
  private meetingFor(viewer: MemberRecord, memberId: string, inMeeting: string | null): string | null {
    if (!inMeeting?.startsWith('cal:') || viewer.id === memberId) return inMeeting;
    const told = this.store.get('meeting', inMeeting) as unknown as Scheduled | undefined;
    const known = this.scheduledInfo(inMeeting) ?? (told ? { private: !!told.private, invitedIds: told.invitedIds } : null);
    if (known && (!known.private || known.invitedIds.includes(viewer.id))) return inMeeting;
    return `cal:p${createHash('sha256').update(`${viewer.id}\n${memberId}\n${inMeeting}`).digest('hex').slice(0, 15)}`;
  }
  /** Tells every member anew which meeting the people in this one are in, as each may know it now (private, or invited, changed). */
  reprojectMeeting(ref: string): void {
    for (const m of [...this.members()]) if (m.inMeeting === ref) this.patch(['set', 'member', m.id, 'inMeeting', ref]);
  }
  /** Whether a meeting of a calendar is private, and who is invited (teams.ts). Null for one not known. */
  scheduledInfo: (ref: string) => { private: boolean; invitedIds: string[] } | null = () => null;
  /** What a guest never learns about others. */
  private static readonly HIDDEN_FROM_GUESTS = new Set(['msName', 'deskId', 'statusText', 'teams', 'teamsNote', 'teamsActivity', 'inMeeting', 'teamsCall', 'aya']);
  /** What only the member themselves learns about themselves. */
  private static readonly OWN_ONLY = new Set(['teamsActivity']);

  private snapshotFor(conn: Conn): Record<string, any[]> {
    const viewer = this.member(conn.memberId)!;
    const members = [...this.members()].filter(m => this.canSee(viewer, m)).map(m => this.project(viewer, m));
    conn.visible = new Set(members.map(m => m.id));
    return {
      // Where Aya is (web addresses, organisation ids) is for members.
      space: [viewer.role === 'guest' ? { ...this.store.get('space', 'main')!, aya: null } : this.store.get('space', 'main')],
      member: members,
      group: viewer.waiting ? [] : [...this.store.table('group').values()],
      // Who booked which room, and what for, is for members.
      booking: viewer.role === 'guest' ? [] : [...this.store.table('booking').values()],
      // Meetings of calendars: for members, each as it is for them.
      // Visitor figures of meetings: for members only.
      visitor: viewer.role === 'guest' ? [] : [...this.store.table('visitor').values()],
      // The office pet: for everyone who is let in.
      pet: viewer.waiting ? [] : [...this.store.table('pet').values()],
      meeting: viewer.role === 'guest' ? [] : [...this.store.table('meeting').values()].map(r => this.projectMeeting(viewer, r as unknown as Scheduled)).filter(r => !!r),
      // The busy office (busy.ts): for members only, never for a guest.
      busy: viewer.role === 'guest' || viewer.waiting ? [] : [...this.store.table('busy').values()],
    };
  }

  private filterFor(conn: Conn, log: Patch[]): Patch[] {
    const viewer = this.member(conn.memberId);
    if (!viewer) return [];
    const guest = viewer.role === 'guest';
    const out: Patch[] = [];
    const touched = new Set<string>();
    const meetings = new Set<string>();
    for (const p of log) {
      if (p[1] === 'meeting') {
        // Told as it is for this member: added anew with each change, never to a guest.
        if (guest) continue;
        if (p[0] === 'remove') { meetings.delete(p[2]); out.push(p); } else if (!meetings.has(p[2])) {
          meetings.add(p[2]);
          const r = this.store.get('meeting', p[2]) as unknown as Scheduled | undefined;
          const told = r && this.projectMeeting(viewer, r);
          if (told) out.push(['add', 'meeting', p[2], told]); else if (r) out.push(['remove', 'meeting', p[2]]);
        }
      } else if (p[1] === 'group' || p[1] === 'pet') {
        if (!viewer.waiting) out.push(p);
      } else if (p[1] === 'booking' || p[1] === 'visitor') {
        if (!guest) out.push(p);
      } else if (p[1] === 'busy') {
        // The busy office is for members only.
        if (!guest && !viewer.waiting) out.push(p);
      } else if (p[1] === 'space') {
        // Where Aya is (web addresses, organisation ids) is for members.
        if (guest && p[0] === 'set' && p[3] === 'aya') continue;
        out.push(guest && p[0] === 'add' ? ['add', 'space', p[2], { ...(p[3] as object), aya: null }] : p);
      } else if (!guest) {
        // Members: the meeting of a calendar as this member may know it.
        if (p[1] === 'member' && p[0] === 'add') { const m = this.member(p[2]); out.push(m ? ['add', 'member', p[2], this.project(viewer, m)] : p); }
        else if (p[1] === 'member' && p[0] === 'set' && p[3] === 'inMeeting') out.push(['set', 'member', p[2], 'inMeeting', this.meetingFor(viewer, p[2], p[4] as string | null)]);
        else if (p[1] === 'member' && p[0] === 'set' && p[2] !== viewer.id && SpaceRuntime.OWN_ONLY.has(p[3])) continue;
        else out.push(p);
      } else {
        touched.add(p[2]);
      }
    }
    if (guest) {
      // A guest sees a filtered directory: patches turn into adds and removes as members appear and vanish.
      for (const id of touched) {
        const m = this.member(id);
        const was = conn.visible.has(id);
        const now = !!m && this.canSee(viewer, m);
        if (now && !was) { conn.visible.add(id); out.push(['add', 'member', id, this.project(viewer, m!)]); }
        else if (!now && was) { conn.visible.delete(id); out.push(['remove', 'member', id]); }
        else if (now) {
          for (const p of log) {
            if (p[1] !== 'member' || p[2] !== id) continue;
            if (p[0] === 'add') out.push(['add', 'member', id, this.project(viewer, m!)]);
            else if (p[0] === 'set' && (id === viewer.id || !SpaceRuntime.HIDDEN_FROM_GUESTS.has(p[3]))) out.push(p);
          }
        }
      }
    }
    return out;
  }

  // ---- Microsoft Teams ---------------------------------------------------------------------

  private teamsAt = 0;
  /** Members whose do-not-disturb comes from Teams and not from their own choice. */
  private teamsBusy = new Set<string>();
  private teamsWants = new Map<string, TeamsWant>();
  /** Called when what the office wants a member's Teams presence to be changes. */
  onTeamsWant: (memberId: string, want: TeamsWant | null) => void = () => {};

  /**
   * Set while the office reads the Teams presence of every member from one place (teams.ts, as the
   * application). Then a member who is not in the office carries what Teams says about them too.
   */
  teamsForAll = false;
  /**
   * Applies what Teams reports for a member. A call, a meeting, presenting or do-not-disturb keeps
   * them busy here too. Someone who is not in the office only carries the note, and only where the
   * office reads presence for everyone. Nothing is shown while the owners have it switched off.
   */
  setTeamsPresence(id: string, availability: string, activity: string): void {
    const m = this.member(id);
    if (!m || (!m.online && !this.teamsForAll)) return;
    if (!this.switchOn('teamsPresence')) availability = activity = '';
    const { note, busy } = teamsNoteOf(availability, activity);
    const shown = note ? TEAMS_NOTE_TEXT[note] : '';
    if ((m.teamsNote ?? '') !== note) this.set('member', id, 'teamsNote', note);
    const own = cleanActivity(activity);
    if ((m.teamsActivity ?? '') !== own) this.set('member', id, 'teamsActivity', own);
    if (m.teams !== shown) this.set('member', id, 'teams', shown);
    const label = busy && m.online;
    if (label && m.status !== 'busy') {
      this.teamsBusy.add(id);
      // A call while focusing: busy for the call, focusing again after it (unless its time ran out meanwhile).
      if (m.status === 'focus') this.focusBeforeTeams.add(id);
      this.set('member', id, 'status', 'busy');
    } else if (!label && this.teamsBusy.delete(id)) {
      const back = this.focusBeforeTeams.delete(id) && (this.focusUntil.get(id) ?? Infinity) > Date.now();
      if (m.status === 'busy') this.set('member', id, 'status', back ? 'focus' : 'active');
    }
    this.observeCall(id, callKindOf(activity));
  }

  /** Who is on a Teams call, and two who started one at the same moment (call-pairs.ts). The window is set by teams.ts. */
  readonly calls = new CallPairs(PAIR_WINDOW_MS + 15000);
  /** The clock of calls and of walks: replaced in tests. */
  now: () => number = Date.now;
  /** What presence says about a member's call now. A call is only shown for someone in the office, with both switches on. */
  private observeCall(id: string, kind: CallKind | null): void {
    const m = this.member(id);
    if (!m || !m.online || !this.switchOn('callGuess') || !this.switchOn('teamsPresence')) kind = null;
    for (const changed of this.calls.observe(id, kind, this.now(), !m?.inMeeting)) this.showCall(changed);
  }
  private showCall(id: string): void {
    const state = this.calls.state(id), m = this.member(id);
    if (!m) return;
    const value = state ? { since: new Date(state.since).toISOString(), with: state.with } : null;
    if (JSON.stringify(m.teamsCall ?? null) !== JSON.stringify(value)) this.set('member', id, 'teamsCall', value);
  }

  /** In a conversation: "in a call" in Teams. Do-not-disturb chosen here: do-not-disturb there. "Be right back" here: the same there. "Bin konzentriert": Busy there (teams.ts). */
  private trackTeamsWants(): void {
    const talking = new Set<string>();
    for (const g of this.store.table('group').values()) if (g.memberIds.length > 1) for (const id of g.memberIds) talking.add(id);
    const seen = new Set<string>();
    for (const m of this.members()) {
      seen.add(m.id);
      if (m.status !== 'busy') { this.teamsBusy.delete(m.id); this.focusBeforeTeams.delete(m.id); }
      const want: TeamsWant | null = !m.online || m.waiting || !this.switchOn('teamsPresence') ? null : talking.has(m.id) ? 'call'
        : m.status === 'busy' && !this.teamsBusy.has(m.id) ? 'dnd' : m.status === 'brb' ? 'brb' : m.status === 'focus' ? 'focus' : null;
      if ((this.teamsWants.get(m.id) ?? null) === want) continue;
      if (want) this.teamsWants.set(m.id, want); else this.teamsWants.delete(m.id);
      this.onTeamsWant(m.id, want);
    }
    for (const id of [...this.teamsWants.keys()]) if (!seen.has(id)) { this.teamsWants.delete(id); this.onTeamsWant(id, null); }
  }

  groupOf(memberId: string): GroupRecord | undefined {
    for (const g of this.store.table('group').values()) if (g.memberIds.includes(memberId)) return g;
    return undefined;
  }
  areaName(id: number): string | undefined { return this.areas.get(id)?.name; }
  hasArea(id: number): boolean { return this.areas.has(id); }

  /**
   * Whose Teams meeting a member is offered where they stand: the room's when they stand in a
   * walled room or in a meeting zone of the layout, otherwise the one of the group they stand in.
   * Null when they are alone on the open floor, offline or not let in yet.
   *
   * This is the one rule about whose meeting is whose. The link that is handed out (teams.ts), who
   * hears that a meeting was started, and the `meeting` flag of a group (`hasMeeting`) all ask it.
   * It goes by where each person stands: of a conversation across the edge of a meeting zone
   * without walls, those inside are offered the zone's meeting and those outside the group's own.
   */
  placeOf(memberId: string): MeetingPlace | null {
    const m = this.member(memberId);
    if (!m || !m.online || m.waiting) return null;
    return this.placeIn(m, this.groupOf(memberId));
  }
  private placeIn(m: { x: number; y: number }, group: { id: string } | undefined): MeetingPlace | null {
    const room = roomAt(this.floor, m.x, m.y);
    if (room) return { scope: 'room', id: room.id, key: `room:${room.id}`, name: room.name ?? 'Room' };
    return group ? { scope: 'group', id: group.id, key: `group:${group.id}`, name: 'Conversation' } : null;
  }
  /** Everyone who is offered that meeting where they stand: the people in the room, or those of the group who stand in no room. */
  membersAt(place: { key: string }): string[] {
    return [...this.members()].filter(m => this.placeOf(m.id)?.key === place.key).map(m => m.id);
  }
  /**
   * A locked conversation in a room keeps the room's meeting to itself: whoever stands in that room
   * without being part of the conversation is not given the link and not told about the meeting.
   * Returns the id of the conversation that keeps the member out, to knock at, or null.
   */
  lockedOut(memberId: string): string | null {
    const place = this.placeOf(memberId);
    if (!place || place.scope !== 'room') return null;
    for (const g of this.store.table('group').values()) {
      if (g.locked && !g.memberIds.includes(memberId) && g.memberIds.some(id => this.placeOf(id)?.key === place.key)) return g.id;
    }
    return null;
  }

  private meetingRooms = new Set<number>();
  private meetingGroups = new Set<string>();
  /**
   * Called whenever the groups were worked out anew, with the ones that no longer exist and who was
   * in them last. A meeting of a group does not end with it at once: see teams.ts, `groupsChanged`.
   */
  onGroupsChanged: (gone: { id: string; memberIds: string[] }[]) => void = () => {};

  /** Notes that a room or a group has a Teams meeting, or has none any more. Everyone sees that, nobody the link. */
  setMeeting(place: { scope: 'room'; id: number } | { scope: 'group'; id: string }, on: boolean): void {
    if (place.scope === 'room') {
      if (on === this.meetingRooms.has(place.id)) return;
      if (on) this.meetingRooms.add(place.id); else this.meetingRooms.delete(place.id);
    } else if (on) this.meetingGroups.add(place.id); else this.meetingGroups.delete(place.id);
    this.showMeetings();
  }
  /** What everyone is told about meetings: nothing while the owners have talking in Teams switched off. */
  private showMeetings(): void {
    const rooms = this.switchOn('teamsMeetings') ? [...this.meetingRooms].sort((a, b) => a - b) : [];
    if (this.store.get('space', 'main')!.meetingRooms.join() !== rooms.join()) this.patch(['set', 'space', 'main', 'meetingRooms', rooms]);
    for (const g of this.store.table('group').values()) this.set('group', g.id, 'meeting', this.hasMeeting(g));
  }
  /**
   * Whether the meeting the people of a group are offered was started, by the rule of `placeOf`:
   * the room's when they all stand in one room, the group's own otherwise (which is what the ones
   * outside a room are offered).
   */
  private hasMeeting(g: { id: string; memberIds: string[] }): boolean {
    if (!this.switchOn('teamsMeetings')) return false;
    const places = g.memberIds.map(id => this.member(id)).map(m => (m ? this.placeIn(m, g) : null));
    const first = places[0];
    // In a room where a locked conversation keeps them out, there is no meeting for them to be told of.
    if (first?.scope === 'room' && places.every(p => p?.key === first.key)) return this.meetingRooms.has(first.id) && !g.memberIds.some(id => this.lockedOut(id));
    return this.meetingGroups.has(g.id);
  }
  /**
   * Which of the office's meetings Microsoft reports a member inside ('room:<areaId>',
   * 'group:<groupId>'), or none. Never set for someone who is not online in the office: what they
   * carried when they left stays for a while (`clearMeetingsOfAbsent`), and taking it away always works.
   */
  setInMeeting(memberId: string, meeting: string | null): void {
    const m = this.member(memberId);
    if (!m || (meeting && (!m.online || !this.switchOn('meetingDisplay') || (meeting.startsWith('cal:') && !this.switchOn('scheduledMeetings'))))) return;
    const before = m.inMeeting;
    this.set('member', memberId, 'inMeeting', meeting);
    // Inside a Teams meeting: back, not "right back".
    if (meeting && !before && m.status === 'brb') this.set('member', memberId, 'status', 'active');
    // In a meeting the office knows: a call of theirs is that meeting, and pairs with nobody.
    if (meeting && this.calls.kind(memberId)) this.observeCall(memberId, this.calls.kind(memberId));
    if (before !== meeting) { try { this.onInMeeting(memberId, before, meeting); } catch { /* the meeting is shown all the same */ } }
  }
  /** A meeting of a calendar as one member receives it (`MeetingRecord`): the subject only for who is invited. */
  private projectMeeting(viewer: MemberRecord, r: Scheduled): MeetingRecord | null {
    const invited = r.invitedIds.includes(viewer.id);
    // A private one is nobody's business but the invited's: not even when it ends.
    if (r.private && !invited) return null;
    return { id: r.id, subject: invited ? r.subject : '', invited, roomId: r.roomId, end: r.end };
  }
  /**
   * The meetings of calendars someone of the office is inside, or that hold a room (teams.ts). The
   * subject is empty already for a private one; who is invited is kept here and never sent.
   */
  setScheduled(list: Scheduled[]): void {
    const table = this.store.table('meeting') as unknown as Map<string, Scheduled>, keep = new Set(list.map(r => r.id));
    for (const id of [...table.keys()]) if (!keep.has(id)) this.patch(['remove', 'meeting', id]);
    for (const r of list) if (JSON.stringify(table.get(r.id)) !== JSON.stringify(r)) this.patch(['add', 'meeting', r.id, r]);
  }
  /** The visitor figures of meetings (teams.ts): what each looks like and where it is. Members only. */
  setVisitors(list: VisitorRecord[]): void {
    const table = this.store.table('visitor'), keep = new Set(list.map(r => r.id));
    for (const id of [...table.keys()]) if (!keep.has(id)) this.patch(['remove', 'visitor', id]);
    for (const r of list) if (JSON.stringify(table.get(r.id)) !== JSON.stringify(r)) this.patch(['add', 'visitor', r.id, r]);
  }
  /** The office pet (pet.ts): put on the record, or taken off with null. Everyone who is let in sees it. */
  setPet(rec: PetRecord | null): void {
    const had = this.store.get('pet', 'pet');
    if (!rec) { if (had) this.patch(['remove', 'pet', 'pet']); return; }
    this.patch(['add', 'pet', 'pet', rec]);
  }
  /** Changes fields of the pet: only those that differ go out. */
  updatePet(fields: Partial<PetRecord>): void {
    if (!this.store.get('pet', 'pet')) return;
    for (const [field, value] of Object.entries(fields)) if (field !== 'id') this.set('pet', 'pet', field, value);
  }
  /** Called when a member pets the pet (`pet.pat`). Answers whether it counted: there is a pet, and it was not petted just now. */
  onPetPat: (memberId: string) => boolean = () => false;
  /** The weather outside (weather.ts), or null for none. Only a change goes out. */
  setWeather(w: WeatherNow | null): void {
    const space = this.store.get('space', 'main')!;
    const value = w && this.switchOn('ambience') ? { kind: w.kind, isDay: w.isDay, tempC: w.tempC } : null;
    if (JSON.stringify(space.weather ?? null) !== JSON.stringify(value)) this.patch(['set', 'space', 'main', 'weather', value]);
  }
  /** Where the office is, as pages are told: its time zone and the name of its place. */
  setPlace(timeZone: string, city: string, sun: { rise: number; set: number }): void {
    const space = this.store.get('space', 'main')!;
    if (space.timeZone !== timeZone) this.set('space', 'main', 'timeZone', timeZone);
    if (space.city !== city) this.set('space', 'main', 'city', city);
    // For the light on the pages: sunrise and sunset today, worked out here (`sunTimes`), so pages are not told where the office is.
    if (space.sun?.rise !== sun.rise || space.sun?.set !== sun.set) this.set('space', 'main', 'sun', sun);
  }
  /** Rooms whose Teams meeting runs, as everyone is told (`meetingRooms`). */
  runningMeetingRooms(): ReadonlySet<number> { return new Set(this.store.get('space', 'main')!.meetingRooms); }

  /** Which way a seat faces, or null for a tile that is none. */
  seatDir(x: number, y: number): Dir | null { return this.floor.seats.get(y * this.floor.width + x) ?? null; }
  /** Called when the meeting Microsoft reports a member inside changes. */
  onInMeeting: (memberId: string, before: string | null, now: string | null) => void = () => {};

  // ---- where people work today, from Aya (aya.ts) ----------------------------------------------

  /** The status from Aya of a member who comes into the state (aya.ts keeps the last one read). Null without. */
  ayaOf: (row: MemberRow) => AyaStatus | null = () => null;
  /** Where Aya's web app and workspace are per connection, for links into Aya, or null. */
  setAyaPlace(place: Record<string, { web: string; org?: string }> | null): void {
    if (JSON.stringify(this.store.get('space', 'main')!.aya ?? null) !== JSON.stringify(place)) this.patch(['set', 'space', 'main', 'aya', place]);
  }
  /** Sets every member's status from Aya at once: whoever is not in the map has none. */
  setAya(byMember: Map<string, AyaStatus>): void {
    const same = (a: AyaStatus | null | undefined, b: AyaStatus | null) => (a ?? null) === b || (!!a && !!b && a.location === b.location && a.kind === b.kind && a.note === b.note && a.color === b.color && a.recordId === b.recordId && a.conn === b.conn && a.link === b.link);
    for (const m of [...this.members()]) {
      const next = byMember.get(m.id) ?? null;
      if (!same(m.aya, next)) this.patch(['set', 'member', m.id, 'aya', next]);
    }
  }

  // ---- the busy office (busy.ts) ------------------------------------------------------------

  /**
   * The record `busy/main` every member's page reads the busy office from. Only the fields that
   * changed are sent. Null takes it away (Aya off, every feature off). Guests never receive it.
   */
  setBusy(record: BusyRecord | null): void {
    const had = this.store.get('busy', 'main');
    if (!record) { if (had) this.patch(['remove', 'busy', 'main']); return; }
    if (!had) { this.patch(['add', 'busy', 'main', record]); return; }
    for (const [k, v] of Object.entries(record)) if (k !== 'id' && JSON.stringify((had as unknown as Record<string, unknown>)[k]) !== JSON.stringify(v)) this.patch(['set', 'busy', 'main', k, v]);
  }
  /** Sends an event of the busy office to every member who has the office open: never to a guest, nor to someone still waiting to be let in. */
  notifyMembers(event: ServerEvent): void {
    for (const c of this.conns.values()) {
      const m = this.member(c.memberId);
      if (m && m.role !== 'guest' && !m.waiting) c.events.push(event);
    }
  }

  // ---- what the owners switched on, rooms and their bookings --------------------------------

  switchOn(name: OfficeSwitch): boolean { return this.store.get('space', 'main')![name] !== false; }
  /** Called after an office-wide switch changed, so that whatever feeds on it starts or stops. */
  onSwitch: (name: OfficeSwitch, on: boolean) => void = () => {};
  /** More who hear about a changed switch, besides `onSwitch` (which Teams takes): the ambience and the pet (app.ts). */
  readonly switchWatchers: ((name: OfficeSwitch, on: boolean) => void)[] = [];
  /**
   * Switches something on or off for the whole office. It holds at once and for everyone: what the
   * switch feeds is taken out of the state every page has, here and by whoever listens (`onSwitch`).
   */
  setSwitch(actorId: string, name: OfficeSwitch, on: boolean): void {
    if (this.switchOn(name) === on) return;
    this.noted(actorId, `space.${name}`, on ? 'on' : 'off', () => this.db.setSetting(switchKey(name), on ? '1' : '0'));
    this.set('space', 'main', name, on);
    if (name === 'teamsPresence') {
      if (!on) for (const m of [...this.members()]) this.clearTeamsNote(m.id);
      this.teamsAt = 0;
    }
    if ((name === 'teamsPresence' || name === 'callGuess') && !on) for (const id of this.calls.clear()) this.showCall(id);
    if (name === 'teamsMeetings') this.showMeetings();
    if (name === 'meetingDisplay' && !on) for (const m of [...this.members()]) this.set('member', m.id, 'inMeeting', null);
    if ((name === 'meetingDisplay' || name === 'scheduledMeetings') && !on) {
      for (const m of [...this.members()]) if (m.inMeeting?.startsWith('cal:')) this.set('member', m.id, 'inMeeting', null);
      this.setScheduled([]);
    }
    if (name === 'teamsCalendar' && !on) for (const id of [...this.store.table('booking').keys()]) this.patch(['remove', 'booking', id]);
    if (name === 'ambience' && !on) this.setWeather(null);
    try { this.onSwitch(name, on); } catch { /* the switch itself holds */ }
    for (const watch of this.switchWatchers) { try { watch(name, on); } catch { /* the switch itself holds */ } }
  }
  /** The office sets the member's presence itself: what Teams says is its echo, and their page reads nothing from it. */
  blankTeamsActivity(id: string): void {
    if (this.member(id)?.teamsActivity) this.set('member', id, 'teamsActivity', '');
  }
  /** Takes away what Teams said about a member, and the do-not-disturb that came from it. */
  clearTeamsNote(id: string): void {
    const m = this.member(id);
    if (!m) return;
    this.set('member', id, 'teamsNote', ''); this.set('member', id, 'teams', ''); this.set('member', id, 'teamsActivity', '');
    if (this.teamsBusy.delete(id) && m.status === 'busy') this.set('member', id, 'status', 'active');
  }
  /** The rooms that can be booked, for every page: the ones linked to a room mailbox. */
  setBookableRooms(ids: number[]): void {
    const sorted = [...ids].sort((a, b) => a - b);
    if (this.store.get('space', 'main')!.bookableRooms.join() !== sorted.join()) this.patch(['set', 'space', 'main', 'bookableRooms', sorted]);
  }
  /** The floor plan every page has was changed (a room is marked as a real one, or no longer): pages load it again. */
  setLayoutVersion(version: string): void { this.set('space', 'main', 'layoutVersion', version); }
  /** The next bookings of every room that has any, as members see them. Rooms that are not named have none. */
  setBookings(byRoom: Map<number, BookingItem[]>): void {
    const table = this.store.table('booking');
    for (const id of [...table.keys()]) if (!byRoom.get(Number(id))?.length) this.patch(['remove', 'booking', id]);
    if (!this.switchOn('teamsCalendar')) return;
    for (const [areaId, items] of byRoom) {
      if (!items.length) continue;
      const id = String(areaId), had = table.get(id);
      if (!had) this.patch(['add', 'booking', id, { id, areaId, items }]);
      else if (JSON.stringify(had.items) !== JSON.stringify(items)) this.patch(['set', 'booking', id, 'items', items]);
    }
  }
  /** The rooms of the floor plan: what has a meeting of its own and a name. */
  rooms(): LayoutArea[] { return [...this.areas.values()].filter(a => (a.kind === 'room' || a.teams) && !!a.name); }
  area(id: number): LayoutArea | undefined { return this.areas.get(id); }
  /** Ends the state socket of a member whose sessions ended. They go offline after the usual grace time. */
  signOut(memberId: string): void {
    const conn = this.conns.get(memberId);
    if (!conn) {
      // Held in the office without a page (`detach`): signing out ends that too.
      if (this.member(memberId)?.online) { this.signedOut.add(memberId); this.reconsiderDetached(memberId); }
      return;
    }
    conn.close('auth');
    this.detach(conn, true);
  }
  /** Sends an event to some members with their next update. */
  notify(memberIds: string[], event: ServerEvent): void {
    for (const id of memberIds) this.conns.get(id)?.events.push(event);
  }

  // ---- loop -------------------------------------------------------------------------------

  tick(): void {
    const started = performance.now();
    const now = Date.now();
    this.runAutoWalk(now);
    this.runWalkCaps(now);
    this.runAutoSit(now);
    this.runFocusTimers(now);
    if (now >= this.followAt) { this.followAt = now + 150; this.runFollow(); }
    if (this.groupsDirty || now - this.lastAnyStep < SETTLE_MS + 2 * FLUSH_MS) this.recomputeGroups(now);
    if (now >= this.teamsAt) { this.teamsAt = now + 1000; this.trackTeamsWants(); }
    this.flush();
    const took = performance.now() - started;
    this.stats.lastFlushMs = took;
    this.stats.maxFlushMs = Math.max(this.stats.maxFlushMs, took);
  }

  flush(): void {
    const log = this.log;
    this.log = [];
    for (const conn of this.conns.values()) {
      const patches = log.length ? this.filterFor(conn, log) : [];
      if (!patches.length && !conn.acks.length && !conn.events.length) continue;
      const msg: ServerMessage = { type: 'delta', seq: ++conn.seq, patches, acks: conn.acks };
      if (conn.events.length) msg.events = conn.events;
      conn.acks = [];
      conn.events = [];
      conn.send(msg);
      this.stats.deltas++;
    }
    this.stats.flushes++;
  }

  /** Throws when the database does not take a write. What was not written is kept for the next call. */
  private persistPositions(): void {
    // Everyone in the office is written down now and then even standing still: when they were last seen is then
    // at most a minute old after a crash too, and a restart brings them back where they were (`attach`, RETURN_AS_LEFT_MS).
    const now = Date.now();
    if (now - this.seenWrittenAt >= SEEN_REFRESH_MS) { this.seenWrittenAt = now; for (const m of this.members()) if (m.online) this.dirtyPositions.add(m.id); }
    const rows: [id: string, x: number, y: number, dir: number][] = [];
    // Back online since: where they stand now is what counts, and that is written below.
    for (const [id, [x, y, dir]] of this.unsaved) { const m = this.member(id); if (m && !m.online) rows.push([id, x, y, dir]); }
    for (const id of this.dirtyPositions) { const m = this.member(id); if (m && m.online) rows.push([id, m.x, m.y, m.dir]); }
    // In one transaction: all or nothing. Taken off the lists only once written, so a failure loses nothing.
    if (rows.length) this.db.savePositions(rows);
    this.unsaved.clear();
    this.dirtyPositions.clear();
    this.persistPresent();
  }
  /** Writes down where everyone in the office stands now, and so when they were last seen: at the start of a shutdown, before anything slow. */
  persistNow(): void {
    for (const m of this.members()) if (m.online) this.dirtyPositions.add(m.id);
    try { this.persistPositions(); this.persistPresent(true); } catch (err) { this.dbFailed('saving positions at the end', err); }
  }

  private recomputeGroups(now: number): void {
    this.groupsDirty = false;
    const groups = this.store.table('group');
    const out = computeGroups({
      floor: this.floor,
      members: [...this.members()],
      previousGroups: [...groups.values()],
      settled: id => now - (this.lastStep.get(id) ?? 0) >= SETTLE_MS,
      newGroupId: () => `g${++this.groupCounter}`,
      lastMoved: id => this.lastStep.get(id) ?? 0,
      admitted: (focused, came) => (this.admits.get(`${focused}>${came}`) ?? 0) > now,
    });
    this.askFocused(out.asks, now);
    const nextGroups = new Map(out.groups.map(g => [g.id, g]));
    const gone: { id: string; memberIds: string[] }[] = [];
    for (const [id, g] of [...groups]) {
      if (nextGroups.has(id)) continue;
      gone.push({ id, memberIds: g.memberIds });
      this.patch(['remove', 'group', id]);
      this.meetingGroups.delete(id);
    }
    for (const g of out.groups) {
      const prev = groups.get(g.id);
      if (!prev) this.patch(['add', 'group', g.id, { ...g, meeting: false }]);
      else {
        if (prev.memberIds.join() !== g.memberIds.join()) this.patch(['set', 'group', g.id, 'memberIds', g.memberIds]);
        this.set('group', g.id, 'locked', g.locked);
        this.set('group', g.id, 'roomId', g.roomId);
      }
    }
    // Meetings follow the groups: one that lost its group is kept for a while, and may pass to a group here.
    this.onGroupsChanged(gone);
    for (const g of out.groups) this.set('group', g.id, 'meeting', this.hasMeeting(g));
  }

  // ---- movement ---------------------------------------------------------------------------

  /** Executes one step. Returns true when the position changed. A room takes as many people as walk in: `capacity` of the floor plan refuses nobody. */
  private applyStep(m: MemberRecord, dir: Dir, run: boolean): boolean {
    const patches = ACTIONS['move.step'].predict({ floor: this.floor }, m, { dir, run });
    const moved = patches.some(p => p[0] === 'set' && (p[3] === 'x' || p[3] === 'y'));
    for (const p of patches) this.patch(p);
    if (moved) { const now = Date.now(); this.lastStep.set(m.id, now); this.lastAnyStep = now; }
    // Ended on a chair (or stood up on one by a step against a wall): it sits down once the figure stays there a moment.
    const after = this.member(m.id)!;
    if (!after.seated && this.floor.seats.has(after.y * this.floor.width + after.x)) this.seatSince.set(m.id, Date.now()); else this.seatSince.delete(m.id);
    return moved;
  }

  private walkTo(id: string, tx: number, ty: number, opts: { dropLast?: boolean; sit?: boolean; run?: boolean } = {}): boolean {
    const m = this.member(id);
    if (!m) return false;
    const path = findPath(this.floor, m.x, m.y, tx, ty, PATH_MAX_NODES * 4);
    if (!path) return false;
    if (opts.dropLast) path.pop();
    if (!path.length) { this.autoWalk.delete(id); if (opts.sit) this.sitDown(id); return true; }
    this.autoWalk.set(id, { path, at: Date.now(), goal: `${tx},${ty}`, sit: !!opts.sit, run: !!opts.run });
    return true;
  }

  /** The member moved by hand (a step, walking to their desk or to someone, following): meeting-walks.ts never undoes that. */
  onManualMove: (memberId: string) => void = () => {};
  private movedByHand(id: string): void { try { this.onManualMove(id); } catch { /* the step is taken all the same */ } }
  /** The member set off by hand (a step, or a walk to their desk, to someone, after someone): "be right back" ends. */
  private backByHand(id: string): void { if (this.member(id)?.status === 'brb') this.set('member', id, 'status', 'active'); }
  /** Walks a member somewhere by the server's own path, as for walking to a desk; not by their hand. */
  walkMember(id: string, x: number, y: number, sit: boolean): boolean {
    const m = this.member(id);
    if (!m || !m.online) return false;
    if (m.following) this.set('member', id, 'following', null);
    return this.walkTo(id, x, y, { sit });
  }
  /** Where one can stand in a room: its seats first, then the rest of its walkable floor. */
  tilesOfRoom(areaId: number): { x: number; y: number; sit: boolean }[] {
    const a = this.areas.get(areaId);
    if (!a) return [];
    const seats: { x: number; y: number; sit: boolean }[] = [], floor: { x: number; y: number; sit: boolean }[] = [];
    for (let y = a.y; y < a.y + a.h; y++) for (let x = a.x; x < a.x + a.w; x++) {
      if (!isWalkable(this.floor, x, y) || roomAt(this.floor, x, y)?.id !== areaId) continue;
      (this.floor.seats.has(y * this.floor.width + x) ? seats : floor).push({ x, y, sit: this.floor.seats.has(y * this.floor.width + x) });
    }
    return [...seats, ...floor];
  }
  /** The free place nearest to a tile (none standing there), by steps on the floor; a seat sits down. Null when none is within reach. */
  freeTileNear(x: number, y: number, exclude: ReadonlySet<string> = new Set()): { x: number; y: number; sit: boolean } | null {
    const taken = new Set([...this.members()].filter(m => m.online).map(m => `${m.x},${m.y}`));
    for (const k of exclude) taken.add(k);
    const seen = new Set([`${x},${y}`]), queue: [number, number][] = [[x, y]];
    for (let i = 0; i < queue.length && i < 2000; i++) {
      const [cx, cy] = queue[i];
      if (isWalkable(this.floor, cx, cy) && !taken.has(`${cx},${cy}`)) return { x: cx, y: cy, sit: this.floor.seats.has(cy * this.floor.width + cx) };
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = cx + dx, ny = cy + dy, k = `${nx},${ny}`;
        if (nx < 0 || ny < 0 || nx >= this.floor.width || ny >= this.floor.height || seen.has(k)) continue;
        seen.add(k);
        queue.push([nx, ny]);
      }
    }
    return null;
  }
  /** Who follows a member stops: a figure walked by the server is not followed into a room held for a meeting. */
  stopFollowersOf(id: string): void {
    for (const m of [...this.members()]) if (m.following === id) this.set('member', m.id, 'following', null);
  }
  /** The room a tile lies in, by the same rule as `placeOf`. */
  roomIdAt(x: number, y: number): number | null { return roomAt(this.floor, x, y)?.id ?? null; }

  /** Sits a member down on the chair they stand on, facing its way. Nothing when there is no chair, or somebody else sits on it already. */
  /**
   * Rule 5b: whoever stands at someone focused and is not let in asks them, quietly, once a minute at most. The one asked
   * gets a request to let them in (`social.admit`); the one asking is told they asked. Nothing goes to Teams.
   */
  private askFocused(asks: { from: string; to: string }[], now: number): void {
    for (const [k, at] of this.asked) if (now - at >= FOCUS_ASK_GAP_MS) this.asked.delete(k);
    for (const [k, until] of this.admits) if (until <= now) this.admits.delete(k);
    for (const { from, to } of asks) {
      const k = `${from}>${to}`;
      if (this.asked.has(k)) continue;
      this.asked.set(k, now);
      this.conns.get(to)?.events.push({ kind: 'ask', from });
      this.conns.get(from)?.events.push({ kind: 'asked', to });
    }
    // Recomputed while someone is asked: once let in, the two talk without another step.
    if (asks.length) this.groupsDirty = true;
  }
  /** "Bin konzentriert" for a while: ended when the time is up; forgotten once it ended otherwise. */
  private runFocusTimers(now: number): void {
    for (const [id, until] of [...this.focusUntil]) {
      const m = this.member(id);
      // Busy for a Teams call in between is still the same focusing: its time runs on.
      const held = this.focusBeforeTeams.has(id);
      if (!m || (m.status !== 'focus' && !held)) { this.focusUntil.delete(id); continue; }
      if (now < until) continue;
      this.focusUntil.delete(id);
      this.focusBeforeTeams.delete(id);
      if (m.status === 'focus') this.set('member', id, 'status', 'active');
      this.conns.get(id)?.events.push({ kind: 'notice', text: 'Focus time is over.', code: 'focus_over' });
    }
  }

  private sitDown(id: string): void {
    this.seatSince.delete(id);
    const m = this.member(id);
    if (!m) return;
    const dir = seatFor(this.floor, m, this.members());
    if (dir != null) for (const p of sitPatches(m, dir)) this.patch(p);
  }
  /**
   * A member put on a tile by the office (back in, an undo, moved clear) sits there by the same rule as everywhere (`seatFor`),
   * facing the chair's way; anywhere else they stand.
   */
  private settleOn(id: string, x: number, y: number): void {
    const dir = seatFor(this.floor, { id, x, y }, this.members());
    this.set('member', id, 'seated', dir != null);
    if (dir != null) this.set('member', id, 'dir', dir);
  }

  /**
   * Sitting follows from the position: whoever came to a stop on a chair sits down after `SIT_DWELL_MS`, facing the chair's way.
   * Passing over a chair does not sit, as the next step comes sooner; a walk of the office's own sits where it ends (`walkTo`).
   */
  private runAutoSit(now: number): void {
    for (const [id, since] of [...this.seatSince]) {
      if (now - since < SIT_DWELL_MS) continue;
      const m = this.member(id);
      if (!m || !m.online || m.seated || this.autoWalk.has(id)) { this.seatSince.delete(id); continue; }
      this.sitDown(id);
    }
  }

  private runAutoWalk(now: number): void {
    for (const [id, walk] of this.autoWalk) {
      if (now < walk.at) continue;
      const m = this.member(id);
      if (!m || !m.online) { this.autoWalk.delete(id); continue; }
      const moved = this.applyStep(m, walk.path.shift()!, walk.run);
      // Running (Shift held at the double click on a person): a step every RUN_STEP_MS on average. Counted on from the last
      // step rather than from this tick, else the beat of the ticks (FLUSH_MS) would round every step up to 100 ms.
      walk.at = walk.run ? Math.max(walk.at, now - FLUSH_MS) + RUN_STEP_MS : now + STEP_MS;
      if (!moved || !walk.path.length) {
        this.autoWalk.delete(id);
        if (moved && walk.sit) this.sitDown(id);
      }
    }
  }

  private runFollow(): void {
    for (const m of this.members()) {
      if (!m.following) continue;
      const leader = this.member(m.following);
      const d = leader ? tileDistance(m, leader) : Infinity;
      if (!leader || !leader.online || d > FOLLOW_MAX_TILES || keepsApart(m)) {
        this.set('member', m.id, 'following', null);
        // Do not disturb or "be right back" while following: the walk after the leader stops where it is too.
        if (keepsApart(m)) this.autoWalk.delete(m.id);
        continue;
      }
      if (d < 1.5) continue;
      const goal = `${leader.x},${leader.y}`;
      if (this.autoWalk.get(m.id)?.goal === goal) continue;
      if (!this.walkTo(m.id, leader.x, leader.y, { dropLast: true })) this.set('member', m.id, 'following', null);
    }
  }

  // ---- actions ----------------------------------------------------------------------------

  private refill(conn: Conn): void {
    const now = Date.now();
    const dt = now - conn.refilledAt;
    conn.refilledAt = now;
    conn.stepTokens = Math.min(STEP_BUCKET.capacity, conn.stepTokens + dt / STEP_BUCKET.refillMs);
    conn.actTokens = Math.min(ACTION_BUCKET.capacity, conn.actTokens + dt / ACTION_BUCKET.refillMs);
  }

  handleAct(conn: Conn, tx: unknown, name: unknown, rawArgs: unknown): void {
    if (typeof tx !== 'number') return;
    this.stats.actions++;
    const fail = (error: AckError) => { conn.acks.push([tx, false, error]); };
    const m = this.member(conn.memberId);
    if (!m || m.waiting) return fail('denied');
    this.refill(conn);
    // An action that needs the database while it cannot be written fails for the one who asked, and
    // is said to them. It does not end the office for everybody.
    try { this.act(conn, m, tx, name, rawArgs, fail); } catch (err) {
      this.dbFailed(`handling the action ${typeof name === 'string' ? name.slice(0, 40) : '?'}`, err);
      fail('failed');
      conn.events.push({ kind: 'notice', text: 'That could not be saved just now. Try again in a moment.', code: 'not_saved' });
    }
  }

  private act(conn: Conn, m: MemberRecord, tx: number, name: unknown, rawArgs: unknown, fail: (error: AckError) => void): void {
    // A page that looks on (someone who is out): any input after the night or an automatic leave is
    // the person being back; after "Feierabend" the same day only "Ich bin wieder da" is.
    if (conn.viewer) {
      if (name === 'presence.undo') return conn.acks.push(this.undoFeierabend(conn) ? [tx, true] : [tx, false, 'failed']), undefined;
      if (name !== 'presence.back' && !this.arrives(m.id, true)) return fail('denied');
      this.comeIn(conn);
      m = this.member(m.id)!;
      if (name === 'presence.back') { conn.acks.push([tx, true]); return; }
    }
    // What the office running this server does not take, whoever asks (the demo: a status text that is no fit one, a wave
    // at the same person twice in half a minute). Asked once the page is in: what a page that looks on may do is decided above.
    if (!this.allowAct(m.id, name, rawArgs)) return fail('denied');
    if (isActionName(name)) {
      const def = ACTIONS[name];
      if (!can(m.role, def.permission)) return fail('denied');
      const args = def.parse(rawArgs) as any;
      if (!args) return fail('args');
      if (name === 'move.step') {
        const cost = args.run ? STEP_BUCKET.runCost : STEP_BUCKET.walkCost;
        if (conn.stepTokens < cost) return fail('rate');
        conn.stepTokens -= cost;
        // A manual step ends walking to a target and following.
        this.autoWalk.delete(m.id);
        this.set('member', m.id, 'following', null);
        this.movedByHand(m.id);
        // A step by hand onto another tile: back, not "right back". Steps the office takes for the member (a walk home, a walk
        // started before "be right back") keep it.
        if (this.applyStep(this.member(m.id)!, args.dir, args.run)) this.backByHand(m.id);
      } else {
        if (conn.actTokens < 1) return fail('rate');
        conn.actTokens -= 1;
        // Written first: if the database refuses, nothing has changed for anyone.
        if (name === 'presence.setText') this.db.saveStatusText(m.id, args.text);
        for (const p of def.predict({ floor: this.floor }, m, args)) this.patch(p);
        if (name === 'presence.setFocus') {
          if (args.focus && args.minutes) this.focusUntil.set(m.id, Date.now() + args.minutes * 60_000); else this.focusUntil.delete(m.id);
          this.focusBeforeTeams.delete(m.id);
        }
      }
      conn.acks.push([tx, true]);
      return;
    }
    if (isServerActionName(name)) {
      if (!can(m.role, SERVER_ACTIONS[name])) return fail('denied');
      if (conn.actTokens < 1) return fail('rate');
      conn.actTokens -= 1;
      const args = (rawArgs && typeof rawArgs === 'object' ? rawArgs : {}) as Record<string, unknown>;
      const ok = this.serverAction(conn, m, name, args);
      if (ok) this.acted(m.id, name, args);
      conn.acks.push(ok ? [tx, true] : [tx, false, 'failed']);
      return;
    }
    fail('unknown');
  }

  /** Asked before every action on the state socket: false refuses it (`denied`). Everything passes unless a mode of the server says otherwise (demo.ts). */
  allowAct: (memberId: string, name: unknown, args: unknown) => boolean = () => true;
  /** Told after an action of the office's own (a wave, a follow, a knock, …) worked. Nothing listens unless a mode of the server does (demo.ts). */
  acted: (memberId: string, name: ServerActionName, args: Record<string, unknown>) => void = () => {};
  /** What the page of a member is told they may do. The public demo (demo.ts) narrows it for its visitors; otherwise it is what their role allows. */
  permissionsFor: (memberId: string, role: Role) => ReturnType<typeof permissionsOf> = (_memberId, role) => permissionsOf(role);

  /**
   * Removes a member for good, with no one who asked for it: the visitors of the demo whose time is up
   * (demo.ts). Everything `removeMember` does, the connection told why (`deleted` unless said otherwise).
   */
  expire(id: string, reason: ByeReason = 'deleted'): void {
    if (!this.db.member(id)) return;
    this.flush();
    this.removeMember(id, reason);
  }

  private serverAction(conn: Conn, m: MemberRecord, name: ServerActionName, a: Record<string, unknown>): boolean {
    const target = typeof a.memberId === 'string' ? this.member(a.memberId) : undefined;
    switch (name) {
      case 'move.toDesk': {
        const seat = m.deskId != null ? this.floor.deskSeats.get(m.deskId) : undefined;
        if (!seat) return false;
        this.set('member', m.id, 'following', null);
        this.movedByHand(m.id);
        // Back only once there is a way: a walk that cannot start leaves "be right back" alone.
        if (!this.walkTo(m.id, seat[0], seat[1], { sit: true })) return false;
        this.backByHand(m.id);
        return true;
      }
      case 'move.toMember':
        if (!target || !target.online || target.id === m.id) return false;
        this.set('member', m.id, 'following', null);
        this.movedByHand(m.id);
        if (!this.walkTo(m.id, target.x, target.y, { dropLast: true, run: a.run === true })) return false;
        this.backByHand(m.id);
        return true;
      case 'presence.feierabend':
        if (m.role === 'guest') return false;
        // `still`: the page asked for less motion, so there is no walk out (docs/architecture/08-presence-end-of-day.md).
        this.takeOut(m.id, 'hand', { still: a.still === true });
        return true;
      case 'presence.back':
        this.comeIn(conn);
        return true;
      case 'presence.undo':
        return this.undoFeierabend(conn);
      case 'presence.report':
        if (a.state !== 'active' && a.state !== 'away') return false;
        // Idle or back at the keyboard says nothing about a status chosen by hand: moving the mouse does not end "be right back".
        if (!ownStatus(m)) this.set('member', m.id, 'status', a.state);
        return true;
      case 'social.wave':
        if (!target || !target.online || target.waiting) return false;
        this.conns.get(target.id)?.events.push({ kind: 'wave', from: m.id });
        this.nudge('wave', m.id, [target.id]);
        return true;
      case 'social.admit': {
        // Only someone focused lets in, only who is in the office, and only who asked them within the last minute:
        // nobody admits themselves. The grant is one way, from the one focused to the one who asked.
        if (!target || !target.online || target.waiting || target.id === m.id || m.status !== 'focus') return false;
        const askedAt = this.asked.get(`${target.id}>${m.id}`);
        if (askedAt == null || Date.now() - askedAt >= FOCUS_ASK_GAP_MS) return false;
        this.admits.set(`${m.id}>${target.id}`, Date.now() + FOCUS_ADMIT_MS);
        this.groupsDirty = true;
        return true;
      }
      case 'social.follow':
        if (!target || !target.online || target.waiting || target.id === m.id || target.following === m.id) return false;
        this.set('member', m.id, 'following', target.id);
        this.movedByHand(m.id);
        this.backByHand(m.id);
        return true;
      case 'social.unfollow':
        this.set('member', m.id, 'following', null);
        this.autoWalk.delete(m.id);
        return true;
      case 'group.lock':
      case 'group.unlock': {
        const group = [...this.store.table('group').values()].find(g => g.memberIds.includes(m.id));
        if (!group) return false;
        this.set('group', group.id, 'locked', name === 'group.lock');
        this.groupsDirty = true;
        return true;
      }
      case 'group.knock': {
        const group = typeof a.groupId === 'string' ? this.store.get('group', a.groupId) : undefined;
        if (!group || group.memberIds.includes(m.id)) return false;
        for (const id of group.memberIds) this.conns.get(id)?.events.push({ kind: 'knock', from: m.id });
        this.nudge('knock', m.id, group.memberIds);
        return true;
      }
      case 'outfit.save': {
        const outfit = readOutfit(a.outfit);
        if (!outfit) return false;
        this.db.saveOutfit(m.id, outfit);
        this.patch(['set', 'member', m.id, 'outfit', outfit]);
        return true;
      }
      case 'desk.claim':
        return !this.claimDesk(m.id, Number(a.areaId));
      case 'desk.release':
        return !this.releaseDesk(m.id);
      case 'desk.assign':
        return !this.assignDeskTo(m.id, Number(a.areaId), String(a.memberId ?? ''));
      case 'desk.unassign':
        return !this.unassignDesk(m.id, Number(a.areaId));
      case 'guest.admit':
        return !this.admitGuest(m.id, String(a.memberId ?? ''));
      case 'guest.deny':
        return !this.removeGuest(m.id, String(a.memberId ?? ''), 'guest.deny');
      case 'member.setRole':
        return !this.setRole(m.id, String(a.memberId ?? ''), a.role);
      case 'member.kick':
        return !this.removeByOwner(m.id, String(a.memberId ?? ''));
      case 'pet.pat':
        try { return this.onPetPat(m.id); } catch { return false; }
    }
  }

  // ---- what owners do, over the state socket and over HTTP alike ---------------------------
  // Each returns null when it was done, or why not. The database goes first: when it does not
  // take the write, the call throws and nothing has changed.

  /** Lets a waiting guest in. */
  admitGuest(actorId: string, id: string): Refusal | null {
    const target = this.member(id);
    if (!target) return 'not_found';
    if (!target.waiting) return 'not_waiting';
    this.noted(actorId, 'guest.admit', target.id, () => this.db.setAdmitted(target.id));
    this.set('member', target.id, 'waiting', false);
    // Let in next to somebody who happens to stand there: moved to a tile next to nobody first. Let in by the one
    // standing next to them, who came to the door for it: they are welcomed into that conversation.
    const actor = this.member(actorId);
    if (target.online && !(actor && apart([actor.x, actor.y], [target.x, target.y]) <= 1)) this.standClear(target.id);
    this.resync(target.id);
    return null;
  }
  /** Sends a guest away, waiting or let in: their account goes with them. `action` is what the record says. */
  removeGuest(actorId: string, id: string, action: 'guest.deny' | 'guest.remove'): Refusal | null {
    const target = this.member(id);
    if (!target) return 'not_found';
    if (target.role !== 'guest') return 'not_a_guest';
    this.flush();
    this.removeMember(target.id, 'denied', [actorId, action]);
    return null;
  }
  /** Whether a member is an owner because the operator named them (OWNER_EMAILS): every sign-in makes them one again. */
  ownerByConfig: (memberId: string) => boolean = () => false;
  /**
   * Owner or member. An office never ends up without an owner who can act: the last one cannot be
   * made a member, by themselves or by anyone. Someone the operator named as owner stays one.
   */
  setRole(actorId: string, id: string, role: unknown): Refusal | null {
    const target = this.member(id);
    if (!target) return 'not_found';
    if (role !== 'owner' && role !== 'member') return 'bad_role';
    if (target.role === 'guest') return 'guest';
    if (target.role === role) return null;
    if (role === 'member') {
      if (this.ownerByConfig(target.id)) return 'owner_by_config';
      if (this.db.countOwners() <= 1) return 'last_owner';
    }
    this.noted(actorId, 'member.setRole', `${target.id}:${role}`, () => this.db.saveRole(target.id, role));
    this.set('member', target.id, 'role', role);
    // What the person may do changed: their page is told, the same way as when it connected.
    this.conns.get(target.id)?.send({ type: 'welcome', memberId: target.id, serverTime: Date.now(), protocolVersion: PROTOCOL_VERSION, permissions: this.permissionsFor(target.id, role) });
    return null;
  }
  /**
   * The name a member chose for themselves (`name`), or back to the one Microsoft gives (null, or
   * the very name Microsoft gives). By the member themselves, or by an owner, who may only take a
   * chosen name back (the route sees to that). Guests keep the name they came with. A name that is
   * another member's, shown or from Microsoft, whatever the case, is refused: nobody passes for
   * someone else. Written down as `member.rename`, with the name before and after.
   */
  rename(actorId: string, id: string, name: string | null): Refusal | null {
    const row = this.db.member(id);
    if (!row || row.block_id != null) return 'not_found';
    if (row.role === 'guest') return 'guest';
    let chosen = '';
    if (name !== null) {
      const clean = cleanName(name);
      if (!clean) return 'bad_name';
      chosen = clean === row.ms_name ? '' : clean;
      if (chosen && this.db.allMembers().some(o => o.id !== row.id && (sameName(o.name, chosen) || sameName(o.ms_name, chosen)))) return 'name_taken';
    }
    if (chosen === row.display_name) return null;
    const before = row.name, after = chosen || row.ms_name;
    this.noted(actorId, 'member.rename', row.id, () => this.db.setDisplayName(row.user_id, chosen), JSON.stringify({ from: before, to: after, ...(chosen ? {} : { reset: true }) }));
    this.set('member', row.id, 'name', after);
    this.set('member', row.id, 'msName', chosen ? row.ms_name : '');
    return null;
  }
  /** An outfit from the avatar import (avatars.ts), already saved: shown on the pages once the import was kept. */
  showOutfit(id: string, outfit: Outfit): void {
    if (this.member(id)) this.patch(['set', 'member', id, 'outfit', outfit]);
  }
  /** Removes someone else and what the office keeps of them. For oneself there is `leave`. */
  removeByOwner(actorId: string, id: string): Refusal | null {
    const target = this.member(id) ?? (this.db.member(id) ? { id } : undefined);
    if (!target) return 'not_found';
    if (target.id === actorId) return 'self';
    // Someone the operator named as owner is the one who can always get back in and put things
    // right. No other owner takes that away: the operator does, by changing OWNER_EMAILS.
    if (this.ownerByConfig(target.id)) return 'owner_by_config';
    this.flush();
    this.removeMember(target.id, 'kicked', [actorId, 'member.kick'], true);
    return null;
  }
  /** A member deletes their own account. The last owner cannot: the office would be left without one. */
  leave(memberId: string): Refusal | null {
    const row = this.db.member(memberId);
    if (!row) return 'not_found';
    if (row.role === 'owner' && this.db.countOwners() <= 1) return 'last_owner';
    this.flush();
    this.removeMember(memberId, 'deleted', [memberId, 'member.leave'], true);
    return null;
  }

  /** Called with the user id while an account is being blocked, like `onMemberRemoved`: their Teams connection ends with it. */
  onMemberBlocked: (userId: string) => void = () => {};
  /**
   * Signs someone out everywhere and keeps them out: every session ends, the page is told
   * ('blocked'), their figure leaves the floor and the list, and their desk is free. Signing in
   * again is refused (app.ts) until an owner takes the block back. The account itself stays, with
   * its look and its role, so taking it back is all it needs.
   */
  blockMember(actorId: string, id: string): Refusal | null {
    const row = this.db.member(id);
    if (!row) return 'not_found';
    if (row.id === actorId) return 'self';
    // A guest has no account to come back with, and a desk placeholder nobody to sign in as.
    if (row.role === 'guest' || row.provider === 'guest' || row.provider === 'seed') return 'not_blockable';
    if (row.block_id != null) return 'already_blocked';
    // As for removing: an owner the operator named is never locked out by another owner (see `removeByOwner`).
    if (this.ownerByConfig(row.id)) return 'owner_by_config';
    this.flush();
    // Where they stood and that they were here until now is written down first, as for anyone who leaves.
    const live = this.member(id);
    if (live?.online) this.db.savePosition(id, live.x, live.y, live.dir);
    // The line in the record is part of the same step: blocked and written down, or neither.
    this.db.blockMember(row, actorId, () => { this.onMemberBlocked(row.user_id); this.db.audit(actorId, 'member.block', id); });
    this.dropRecord(id, 'blocked');
    this.gone(id, row.user_id);
    this.onAudit(actorId, 'member.block', id);
    return null;
  }
  /** Takes a block back. When the account still exists, the person is on the list again, offline. */
  unblockMember(actorId: string, blockId: number, why?: string): Refusal | null {
    const block = this.db.block(blockId);
    if (!block) return 'not_found';
    const memberId = this.db.memberOfBlock(block)?.id;
    this.noted(actorId, 'member.unblock', memberId ?? '', () => this.db.unblock(blockId), why ? JSON.stringify({ why }) : '');
    if (memberId) this.ensureMember(memberId);
    return null;
  }

  // Desks, over the state socket and over HTTP alike. Each returns null when it was done, or why not.

  private deskArea(areaId: number): LayoutArea | undefined { const a = this.areas.get(areaId); return a?.kind === 'desk' ? a : undefined; }
  /** A member takes a free desk for themselves, where the office allows it. Owners give out desks either way (`assignDeskTo`). */
  claimDesk(memberId: string, areaId: number): Refusal | null {
    const m = this.member(memberId), area = this.deskArea(areaId);
    if (!m || !area) return 'not_found';
    if (!this.switchOn('deskClaim')) return 'claim_off';
    if ([...this.members()].some(o => o.deskId === area.id && o.id !== memberId)) return 'desk_taken';
    this.assignDesk(memberId, area, [memberId, 'desk.claim', String(area.id)]);
    return null;
  }
  /** A member gives their desk back. `areaId`, when given, has to be that desk. */
  releaseDesk(memberId: string, areaId?: number): Refusal | null {
    const m = this.member(memberId);
    if (!m) return 'not_found';
    if (m.deskId == null) return 'no_desk';
    if (areaId !== undefined && m.deskId !== areaId) return 'not_yours';
    const desk = m.deskId;
    this.noted(memberId, 'desk.release', String(desk), () => this.db.saveDesk(memberId, null));
    this.set('member', memberId, 'deskId', null);
    return null;
  }
  /** An owner gives a desk to someone, themselves included. Whoever had it loses it. */
  assignDeskTo(actorId: string, areaId: number, memberId: string): Refusal | null {
    const target = this.member(memberId), area = this.deskArea(areaId);
    if (!target || !area) return 'not_found';
    if (target.role === 'guest') return 'guest';
    this.assignDesk(target.id, area, [actorId, 'desk.assign', `${area.id}:${target.id}`]);
    return null;
  }
  /** An owner clears a desk. */
  unassignDesk(actorId: string, areaId: number): Refusal | null {
    const area = this.deskArea(areaId);
    if (!area) return 'not_found';
    const had = [...this.members()].filter(o => o.deskId === area.id).map(o => o.id);
    this.noted(actorId, 'desk.unassign', String(area.id), () => { for (const id of had) this.db.saveDesk(id, null); });
    for (const id of had) this.set('member', id, 'deskId', null);
    return null;
  }
  /** The desks of the floor plan and who has each. */
  desks(): { areaId: number; memberId: string | null }[] {
    const taken = new Map<number, string>();
    for (const m of this.members()) if (m.deskId != null) taken.set(m.deskId, m.id);
    return [...this.areas.values()].filter(a => a.kind === 'desk').map(a => ({ areaId: a.id, memberId: taken.get(a.id) ?? null }));
  }

  /** Whoever had the desk loses it. The database goes first, as everywhere, with the line in the record in the same step. */
  private assignDesk(memberId: string, area: LayoutArea, note: [actorId: string, action: string, target: string]): void {
    const had = [...this.members()].filter(o => o.deskId === area.id && o.id !== memberId).map(o => o.id);
    this.noted(...note, () => {
      for (const id of had) this.db.saveDesk(id, null);
      this.db.saveDesk(memberId, area.id);
    });
    for (const id of had) this.set('member', id, 'deskId', null);
    this.set('member', memberId, 'deskId', area.id);
  }

  /** After a change of what a connection may see, start it over with a fresh snapshot. */
  private resync(memberId: string): void {
    const conn = this.conns.get(memberId);
    if (!conn) return;
    this.flush();
    conn.seq = 0;
    conn.send({ type: 'snapshot', part: 1, last: true, seq: 0, records: this.snapshotFor(conn) });
  }

  /** Called for everything written to the audit table, so the server can put it into its log as well. */
  onAudit: (actorId: string, action: string, target: string) => void = () => {};
  /**
   * Writes a change and the line about it in the record as one step: both or neither. Before this
   * a database that took the change and then not the line made the answer "not saved, nothing
   * changed" for something that had happened. Throws what the database throws; nothing in memory
   * is touched before it returns.
   */
  private noted(actorId: string, action: string, target: string, write: () => void, detail = ''): void {
    this.db.tx(() => { write(); this.db.audit(actorId, action, target, detail); });
    this.onAudit(actorId, action, target);
  }

  /** An owner changed which rooms are linked to a room mailbox or exist as real ones (rooms.ts): `write` saves it. `target`: the ids of the rooms. */
  noteRooms(actorId: string, target: string, write: () => void): void { this.noted(actorId, 'rooms.update', target, write); }

  /** Kicks from outside the action path (used when a session is revoked). */
  kick(memberId: string): void { this.removeMember(memberId); }
}
