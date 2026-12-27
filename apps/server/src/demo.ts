/**
 * The public demo (DEMO_MODE=1, README "Demo mode"). Strangers come in with a name and an outfit,
 * without any account at Microsoft, into a fictional office: simulated colleagues walk around, sit at
 * their desks, go into meetings and call it a day; the busy office plays from made-up feeds; the
 * weather is a fixed one. Nothing here asks anything of the network.
 *
 * - `demoName` and `demoTextOk`: the rules for what a visitor types (the name rules of the office,
 *   shorter, and a filter for slurs, links and names that pose as the office).
 * - `DemoVisitors`: signing up, the limit of visitors at once, and removing whoever has been idle for
 *   too long, with everything the office kept of them (their rows are deleted).
 * - `DemoBots`: the simulated colleagues, members of the office with a connection of their own that
 *   leads nowhere; they act through the same actions a page sends.
 * - `DemoFeeds`: the record of the busy office and its events, made up here (deals, pipeline,
 *   rocket, darts, beetles, a birthday cake, …).
 * - `DemoOffice`: all of it together, and the reset at night (or at start, `prepareDemoDatabase`).
 *
 * Nothing of this is created or started unless `config.demo` is set (app.ts).
 */
import { existsSync, rmSync } from 'node:fs';
import {
  BUSY_FEATURES, TICKER_KEEP, cleanName, emptyBusy, permissionsOf, sameName,
  type BusyFeature, type BusyIcon, type BusyItem, type BusyLeader, type BusyLine, type BusyRecord, type Layout, type Outfit,
} from '@vo/shared';
import type { DemoConfig } from './config.ts';
import { Db, newId, startingOutfit, type MemberRow } from './db.ts';
import { makeConn, type Conn, type SpaceRuntime } from './runtime.ts';

/** How visitors are kept in the database: provider `demo`, no address. */
export const DEMO_PROVIDER = 'demo';
/** How the simulated colleagues are kept. */
export const BOT_PROVIDER = 'demo-bot';
/** A name in the demo is at most this long: shorter than the office's own limit (shared/names.ts), it shows above a figure for strangers. */
export const DEMO_NAME_MAX = 24;
/** A status text in the demo is at most this long. */
export const DEMO_TEXT_MAX = 60;
/** The setting that marks a database as one the demo made. Only such a database is ever deleted. */
export const DEMO_MARK = 'demo.database';

// ---- what visitors type -----------------------------------------------------------------------

/**
 * Words a name or a status text may not contain, written as the filter compares them: lower case,
 * letters only, accents taken off, digits read as the letters they stand for. `ANYWHERE` counts
 * inside other words too and with the words run together ("f u c k"); `WHOLE` only as a word of its
 * own, so that names like "Marschall", "Staffan" or "Dickens" pass.
 */
const ANYWHERE = [
  'fuck', 'cunt', 'nigger', 'nigga', 'faggot', 'asshole', 'whore', 'bitch', 'pussy', 'retard', 'tranny', 'dildo', 'killyourself', 'pedophile',
  'heilhitler', 'siegheil', 'wichser', 'arschloch', 'fotze', 'schlampe', 'hurensohn', 'kinderficker', 'judensau', 'scheisse', 'missgeburt',
  'vergewaltig', 'schwuchtel',
];
const WHOLE = [
  'fuk', 'shit', 'slut', 'dick', 'cock', 'penis', 'vagina', 'anal', 'porn', 'rape', 'rapist', 'fag', 'spastic', 'chink', 'gook', 'kike', 'spic',
  'wetback', 'paki', 'coon', 'hitler', 'nazi', 'nazis', 'kkk', 'isis', 'jihad', 'kys', 'pedo', 'paedo', 'bastard', 'wanker', 'twat', 'cum', 'sex',
  'nude', 'nudes', 'fick', 'ficken', 'scheiss', 'hure', 'arsch', 'spast', 'mongo', 'neger', 'kanake', 'zigeuner', 'nutte', 'schwanz', 'muschi',
];
/** Names that would pose as the office or the people who run it, as whole words. */
const RESERVED = ['admin', 'administrator', 'owner', 'moderator', 'mod', 'support', 'hallway', 'system', 'root', 'staff', 'official', 'verwaltung', 'everyone', 'demo'];
const LEET: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '8': 'b', '@': 'a', '$': 's', '!': 'i', '|': 'l', '+': 't' };

/** The words of a text as the filter sees them. */
function wordsOf(text: string): string[] {
  return text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/ß/g, 'ss')
    .replace(/[0134578@$!|+]/g, c => LEET[c] ?? ' ')
    .split(/[^a-z]+/).filter(Boolean);
}
/** Whether a text holds a word of the filter (`whole`: as a word of its own only). */
function holds(text: string, anywhere: readonly string[], whole: readonly string[]): boolean {
  const words = wordsOf(text), joined = words.join('');
  return anywhere.some(w => joined.includes(w)) || whole.some(w => words.includes(w));
}
/** A link, an address or a handle: nothing that sends strangers elsewhere. */
const LINKISH = /(https?:|www\.|:\/\/|@|\b[a-z0-9-]{2,}\.(?:com|net|org|de|io|ru|xyz|info|biz|co|me|tk|ly|gg|tv|app|dev|link|click|shop|online|site)\b)/i;

export type DemoNameProblem = 'bad_name' | 'name_blocked';

/**
 * The name a visitor typed, as the office keeps it, or why not: not a name by the office's rules
 * (empty, control or invisible characters, `cleanName`), longer than `DEMO_NAME_MAX`, no letter in
 * it (`bad_name`), or a word of the filter, a link, a name that poses as the office (`name_blocked`).
 */
export function demoName(raw: unknown): { name: string } | { problem: DemoNameProblem } {
  const name = cleanName(raw);
  if (!name || [...name].length > DEMO_NAME_MAX || !/\p{L}/u.test(name)) return { problem: 'bad_name' };
  if (LINKISH.test(name) || holds(name, ANYWHERE, [...WHOLE, ...RESERVED])) return { problem: 'name_blocked' };
  return { name };
}

/** Whether a status text may stand in the demo: short, and nothing of the filter or a link in it. Empty is fine (it clears the text). */
export function demoTextOk(text: unknown): boolean {
  if (typeof text !== 'string') return false;
  const t = text.trim();
  if (!t) return true;
  if ([...t].length > DEMO_TEXT_MAX || /[\p{Cc}\p{Cf}]/u.test(t)) return false;
  return !LINKISH.test(t) && !holds(t, ANYWHERE, WHOLE);
}

// ---- the database ------------------------------------------------------------------------------

/**
 * Before the demo opens its database: at every start the database is deleted and made anew
 * (DEMO_KEEP_DB=1 keeps it). Only a database the demo made itself (marked with `DEMO_MARK`), or one
 * without anyone in it, is ever deleted: DEMO_MODE set by mistake on a real office throws here, and
 * the server does not start, rather than wiping that office. Says whether the demo makes the
 * database now (none was there, or it was deleted): only then is it marked as the demo's.
 */
export function prepareDemoDatabase(path: string, wipe: boolean): boolean {
  if (path === ':memory:' || !existsSync(path)) return true;
  const db = new Db(path);
  let ours: boolean;
  try {
    const people = (db.sql.prepare("SELECT count(*) AS n FROM users WHERE provider NOT IN ('demo', 'demo-bot', 'seed')").get() as { n: number }).n;
    ours = db.setting(DEMO_MARK) === '1' || people === 0;
  } finally { db.close(); }
  if (!ours) throw new Error(`DEMO_MODE is 1, but DB_PATH (${path}) is the database of a real office: the demo deletes its database at every start. Point DB_PATH at a file of its own for the demo.`);
  if (!wipe) return false;
  for (const file of [path, `${path}-wal`, `${path}-shm`]) rmSync(file, { force: true });
  return true;
}

// ---- visitors ----------------------------------------------------------------------------------

export type JoinRefusal = DemoNameProblem | 'name_taken' | 'demo_full' | 'address_full';
/**
 * How often one visit may come back through the form within an hour (`DemoVisitors.rejoin`). It spends
 * nothing of the sign-ups of the address, so it has a limit of its own, per visit, counted when it worked.
 */
export const DEMO_REJOINS_PER_HOUR = 10;

/**
 * The visitors of the demo: who came, from which address, when they last did something and when a
 * page of theirs was last connected, and who has to go.
 *
 * A place in the demo is held only by someone who is there: a visitor whose page never connected,
 * or whose last page went, is removed after `offlineMs` (a sign-up kept for later holds nobody's
 * place). Whoever is connected but does nothing goes after `idleMs`. Only who is left counts
 * against `maxVisitors`, and `perAddress` against the address they came from.
 */
export class DemoVisitors {
  private lastActive = new Map<string, number>();
  /** When a page of the visitor was last seen connected (from the moment they came in). */
  private lastLive = new Map<string, number>();
  /** The address each visitor came from, as the limits count it (an IPv6 address by its /48, `demoAddressKey`). Kept for this run only. */
  private address = new Map<string, string>();

  constructor(private db: Db, private runtime: SpaceRuntime, private o: Pick<DemoConfig, 'maxVisitors' | 'idleMs' | 'offlineMs' | 'perAddress'>, private now: () => number = Date.now) {}

  /** Everyone who came in through the demo and has not gone yet. */
  list(): MemberRow[] { return this.db.allMembers().filter(r => r.provider === DEMO_PROVIDER); }
  count(): number { return (this.db.sql.prepare('SELECT count(*) AS n FROM users WHERE provider = ?').get(DEMO_PROVIDER) as { n: number }).n; }
  isVisitor(memberId: string): boolean { return this.db.member(memberId)?.provider === DEMO_PROVIDER; }
  /** How many visitors there are from this address now. */
  fromAddress(key: string): number { return [...this.address.values()].filter(k => k === key).length; }

  /**
   * A visitor comes in: a member without an address, with the name and the outfit they chose, and
   * nothing else. Whoever no longer holds a place goes first (`sweep`); then the name has to be free
   * in the office (colleagues included, lookalike letters too), and there has to be room: `maxVisitors`
   * at once, `perAddress` of them from the address `key`.
   */
  join(rawName: unknown, outfit: Outfit, key = ''): { userId: string; memberId: string } | JoinRefusal {
    const checked = demoName(rawName);
    if ('problem' in checked) return checked.problem;
    this.sweep();
    if (key && this.fromAddress(key) >= this.o.perAddress) return 'address_full';
    if (this.count() >= this.o.maxVisitors) return 'demo_full';
    if (this.db.allMembers().some(r => sameName(r.name, checked.name))) return 'name_taken';
    return this.db.tx(() => {
      const user = this.db.createUser({ provider: DEMO_PROVIDER, tenant_id: '', subject: newId(12), email: '', name: checked.name });
      this.db.markSignedIn(user.id);
      // The tour of the first visit is part of the demo: it is not marked as seen.
      const membership = this.db.createMembership(user.id, 'member', null);
      this.db.saveOutfit(membership.id, outfit);
      const now = this.now();
      this.lastActive.set(membership.id, now);
      this.lastLive.set(membership.id, now);
      if (key) this.address.set(membership.id, key);
      this.runtime.ensureMember(membership.id);
      return { userId: user.id, memberId: membership.id };
    });
  }

  /**
   * A visitor whose browser comes back through the form while the session of the visit is still valid:
   * the same visit goes on, with the name and the outfit chosen now. No new account, membership or
   * session, so nobody sees them leave and come in, and the session ends when it would have.
   * `gone`: the visit has ended in the meantime (idle or offline, `sweep`), so this is a new sign-up.
   */
  rejoin(memberId: string, rawName: unknown, outfit: Outfit): { userId: string; memberId: string } | DemoNameProblem | 'name_taken' | 'gone' {
    this.sweep();
    const row = this.db.member(memberId);
    if (!row || row.provider !== DEMO_PROVIDER) return 'gone';
    const checked = demoName(rawName);
    if ('problem' in checked) return checked.problem;
    if (row.name !== checked.name) {
      const refused = this.runtime.rename(memberId, memberId, checked.name);
      if (refused === 'name_taken') return 'name_taken';
      if (refused) return 'bad_name';
    }
    this.db.saveOutfit(memberId, outfit);
    this.runtime.showOutfit(memberId, outfit);
    this.touch(memberId);
    return { userId: row.user_id, memberId };
  }

  /** The visitor did something (a step, an action, a new connection): their idle time starts again. */
  touch(memberId: string): void {
    if (!this.lastActive.has(memberId) && !this.isVisitor(memberId)) return;
    const now = this.now();
    this.lastActive.set(memberId, now);
    if (this.runtime.conns.has(memberId)) this.lastLive.set(memberId, now);
  }
  lastActiveOf(memberId: string): number | undefined { return this.lastActive.get(memberId); }

  /** Removes a visitor now, with their rows (account, membership, sessions). */
  remove(memberId: string): void {
    this.lastActive.delete(memberId);
    this.lastLive.delete(memberId);
    this.address.delete(memberId);
    this.runtime.expire(memberId, 'deleted');
  }

  /**
   * Removes every visitor idle for longer than `idleMs`, and every one without a page connected
   * for longer than `offlineMs`. Returns how many went.
   */
  sweep(): number {
    const now = this.now();
    let gone = 0;
    for (const row of this.list()) {
      if (this.runtime.conns.has(row.id)) this.lastLive.set(row.id, now);
      const last = this.lastActive.get(row.id), live = this.lastLive.get(row.id);
      // Someone the office knows nothing of in this run (DEMO_KEEP_DB=1 across a restart): from now.
      if (last === undefined || live === undefined) { this.lastActive.set(row.id, last ?? now); this.lastLive.set(row.id, live ?? now); continue; }
      if (now - last <= this.o.idleMs && now - live <= this.o.offlineMs) continue;
      this.remove(row.id);
      gone++;
    }
    for (const map of [this.lastActive, this.lastLive, this.address]) for (const id of [...map.keys()]) if (!this.db.member(id)) map.delete(id);
    return gone;
  }

  /** Every visitor goes (the reset at night). */
  removeAll(): number {
    const rows = this.list();
    for (const row of rows) this.remove(row.id);
    return rows.length;
  }
}

// ---- the simulated colleagues ------------------------------------------------------------------

type Persona = 'focused' | 'social' | 'meetings' | 'parttime';
type Activity = 'desk' | 'focus' | 'meeting' | 'coffee' | 'games' | 'wander' | 'brb' | 'feierabend';

/** The colleagues of the demo: made-up names, each with a way of spending the day. */
export const DEMO_COLLEAGUES: readonly { name: string; persona: Persona }[] = [
  { name: 'Ava Lindqvist', persona: 'meetings' },
  { name: 'Ben Okafor', persona: 'social' },
  { name: 'Chiara Rossi', persona: 'focused' },
  { name: 'Daniel Park', persona: 'meetings' },
  { name: 'Elif Yılmaz', persona: 'social' },
  { name: 'Felix Brandt', persona: 'parttime' },
  { name: 'Grace Mensah', persona: 'focused' },
  { name: 'Hugo Martin', persona: 'social' },
  { name: 'Ines Duarte', persona: 'meetings' },
  { name: 'Jonas Weber', persona: 'focused' },
  { name: 'Keiko Tanaka', persona: 'parttime' },
  { name: 'Liam Novak', persona: 'social' },
];

const WEIGHTS: Record<Persona, Partial<Record<Activity, number>>> = {
  focused: { focus: 4, desk: 3, coffee: 1, meeting: 1, brb: 1 },
  social: { coffee: 3, games: 3, wander: 2, desk: 2, meeting: 1 },
  meetings: { meeting: 4, desk: 2, coffee: 1, brb: 1 },
  parttime: { desk: 3, feierabend: 1, coffee: 1, brb: 1, focus: 1 },
};
/** How long an activity lasts, in seconds, from and to. */
const LASTS: Record<Activity, [number, number]> = {
  desk: [60, 180], focus: [90, 240], meeting: [120, 300], coffee: [40, 90], games: [60, 150], wander: [40, 100], brb: [60, 120], feierabend: [240, 480],
};
/** What the first look at the office shows: a little of everything at once. */
const FIRST: readonly Activity[] = ['focus', 'meeting', 'coffee', 'desk', 'brb', 'games', 'meeting', 'focus', 'wander', 'desk', 'feierabend', 'coffee'];

interface Bot { id: string; name: string; persona: Persona; deskId: number | null; conn: Conn; activity: Activity | null; until: number; tx: number }

/**
 * The desks the colleagues sit at: the desks of the team areas of the plan, taken in turns from each
 * team so that every team has people.
 */
export function colleagueDesks(layout: Layout): number[] {
  const teams = layout.areas.filter(a => a.kind === 'open' && a.label === 'team').map(t => layout.areas.filter(d => d.kind === 'desk' && d.parent === t.id).map(d => d.id));
  const out: number[] = [];
  for (let i = 0; teams.some(t => i < t.length); i++) for (const t of teams) if (i < t.length) out.push(t[i]);
  return out;
}

export class DemoBots {
  readonly bots: Bot[] = [];
  private timer: NodeJS.Timeout | null = null;
  private places: { kitchen: number[]; games: number[]; wander: number[]; rooms: number[] };

  constructor(private db: Db, private runtime: SpaceRuntime, private layout: Layout, private o: Pick<DemoConfig, 'bots' | 'botTickMs'>, private rng: () => number = Math.random, private now: () => number = Date.now) {
    const ids = (ok: (a: Layout['areas'][number]) => boolean) => layout.areas.filter(ok).map(a => a.id);
    this.places = {
      kitchen: ids(a => a.role === 'kitchen'),
      games: ids(a => a.role === 'games'),
      wander: ids(a => a.kind === 'open' && (a.label === 'zone' || a.role === 'outdoor') && a.role !== 'kitchen' && a.role !== 'games' && a.role !== 'sales'),
      rooms: ids(a => a.kind === 'room'),
    };
  }

  /** Makes the colleagues once, in a fresh database: a desk each, an outfit drawn from their name. */
  seed(): void {
    const have = new Set(this.db.allMembers().filter(r => r.provider === BOT_PROVIDER).map(r => r.subject));
    const desks = colleagueDesks(this.layout);
    DEMO_COLLEAGUES.slice(0, this.o.bots).forEach((c, i) => {
      const subject = `bot-${i}`;
      if (have.has(subject)) return;
      const user = this.db.createUser({ provider: BOT_PROVIDER, tenant_id: '', subject, email: '', name: c.name });
      this.db.markSignedIn(user.id);
      const m = this.db.createMembership(user.id, 'member', desks[i] ?? null);
      this.db.saveOutfit(m.id, startingOutfit(`demo:${c.name}`), false);
      this.runtime.ensureMember(m.id);
    });
  }

  /** The colleagues come in and start their day. */
  start(): void {
    this.seed();
    const rows = this.db.allMembers().filter(r => r.provider === BOT_PROVIDER).sort((a, b) => a.subject.localeCompare(b.subject, 'en', { numeric: true }));
    for (const row of rows) {
      const persona = DEMO_COLLEAGUES.find(c => c.name === row.name)?.persona ?? 'social';
      const conn = this.connect(row.id);
      this.bots.push({ id: row.id, name: row.name, persona, deskId: row.desk_area_id, conn, activity: null, until: 0, tx: 1 });
    }
    const now = this.now();
    this.bots.forEach((b, i) => this.begin(b, FIRST[i % FIRST.length], now));
    this.timer = setInterval(() => this.tick(), this.o.botTickMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    for (const b of this.bots) this.runtime.detach(b.conn);
    this.bots.length = 0;
  }

  /** A connection that leads nowhere: what the office sends a colleague is dropped. */
  private connect(memberId: string): Conn {
    const conn = makeConn(memberId, () => {}, () => {});
    this.runtime.attach(conn);
    return conn;
  }

  private act(b: Bot, name: string, args: unknown = {}): void { this.runtime.handleAct(b.conn, b.tx++, name, args); }

  /** Once per tick: every colleague stays connected and in, and whoever is done with what they do picks the next thing. */
  tick(now = this.now()): void {
    for (const b of this.bots) {
      // The office takes connections that say nothing for a while for lost (runtime.ts, `sweep`): these always speak.
      b.conn.lastSeen = now;
      if (this.runtime.conns.get(b.id) !== b.conn) { b.conn = this.connect(b.id); }
      // Taken out by the office (the night, the safety cap) while not calling it a day themselves: back in.
      if (b.conn.viewer && b.activity !== 'feierabend') this.act(b, 'presence.back');
      if (now >= b.until) this.begin(b, this.pick(b), now);
    }
  }

  private pick(b: Bot): Activity {
    const options = Object.entries(WEIGHTS[b.persona]).filter(([a]) => a !== b.activity) as [Activity, number][];
    let r = this.rng() * options.reduce((n, [, w]) => n + w, 0);
    for (const [a, w] of options) { r -= w; if (r < 0) return a; }
    return options[0][0];
  }

  /** Ends what a colleague did: their status as it was before. */
  private end(b: Bot): void {
    const m = this.runtime.member(b.id);
    if (b.activity === 'feierabend') this.act(b, 'presence.back');
    if (b.activity === 'meeting') this.runtime.setTeamsPresence(b.id, 'Available', 'Available');
    if (m?.status === 'busy') this.act(b, 'presence.setBusy', { busy: false });
    if (m?.status === 'brb') this.act(b, 'presence.setBrb', { brb: false });
    if (m?.status === 'focus') this.act(b, 'presence.setFocus', { focus: false });
    if (m?.statusText) this.act(b, 'presence.setText', { text: '' });
  }

  /** Starts one thing for a colleague, for a while. */
  begin(b: Bot, activity: Activity, now = this.now()): void {
    this.end(b);
    b.activity = activity;
    const [from, to] = LASTS[activity];
    b.until = now + (from + this.rng() * (to - from)) * 1000;
    switch (activity) {
      case 'desk': this.toDesk(b); break;
      case 'focus':
        // "Bin konzentriert" at the desk: who walks up is asked first, and a colleague deep in work does not answer.
        this.toDesk(b);
        this.act(b, 'presence.setFocus', { focus: true });
        break;
      case 'meeting': {
        // Whoever goes into a meeting in the same few minutes goes into the same room: it looks like one.
        const room = this.places.rooms[Math.floor(now / 300000) % Math.max(1, this.places.rooms.length)];
        if (room === undefined || !this.toRoom(b, room)) { this.toDesk(b); }
        this.runtime.setTeamsPresence(b.id, 'Busy', 'InAMeeting');
        this.act(b, 'presence.setText', { text: 'In a meeting' });
        break;
      }
      case 'coffee': this.toArea(b, this.places.kitchen); this.act(b, 'presence.setText', { text: 'Getting a coffee' }); break;
      case 'games': this.toArea(b, this.places.games); break;
      case 'wander': this.toArea(b, this.places.wander); break;
      case 'brb': this.act(b, 'presence.setBrb', { brb: true }); break;
      case 'feierabend': this.act(b, 'presence.feierabend'); break;
    }
  }

  private toDesk(b: Bot): void {
    const seat = b.deskId != null ? this.runtime.floor.deskSeats.get(b.deskId) : undefined;
    if (seat) this.runtime.walkMember(b.id, seat[0], seat[1], true);
  }
  private toRoom(b: Bot, areaId: number): boolean {
    const taken = new Set([...this.runtime.members()].filter(m => m.online && m.id !== b.id).map(m => `${m.x},${m.y}`));
    const free = this.runtime.tilesOfRoom(areaId).filter(t => !taken.has(`${t.x},${t.y}`));
    const spot = free.find(t => t.sit) ?? free[0];
    return !!spot && this.runtime.walkMember(b.id, spot.x, spot.y, spot.sit);
  }
  private toArea(b: Bot, areas: number[]): void {
    const area = this.layout.areas.find(a => a.id === areas[Math.floor(this.rng() * areas.length)]);
    if (!area) { this.toDesk(b); return; }
    const spot = this.runtime.freeTileNear(area.x + Math.floor(this.rng() * area.w), area.y + Math.floor(this.rng() * area.h));
    if (spot) this.runtime.walkMember(b.id, spot.x, spot.y, spot.sit); else this.toDesk(b);
  }
}

// ---- the made-up feeds -------------------------------------------------------------------------

// The words of the colleagues and the feeds are written in English and serve as keys: the page speaks each in the
// language of its reader (apps/client/src/model/demo.ts, `fictional`). A new word here needs its key there.

const CUSTOMERS = ['Northwind Traders', 'Globex', 'Initech', 'Umbrella Gardens', 'Stark Bakery', 'Wayne Logistics', 'Acme Robotics', 'Hooli', 'Vandelay Industries', 'Soylent Foods', 'Tyrell Optics', 'Cyberdyne Labs', 'Pied Piper', 'Wonka Sweets', 'Oscorp Energy', 'Duff Brewing'];
const DEALS = ['renewal', 'pilot', 'rollout', 'expansion', 'starter plan', 'enterprise plan', 'workshop', 'second site'];
const ORGS = ['Blue Harbor Studio', 'Maple & Co', 'Fjord Analytics', 'Sunset Clinics', 'Kettle Coffee Roasters', 'Atlas Architects', 'Pixel Pantry', 'Lighthouse Legal'];
const BUGS = ['Login button misaligned on Safari', 'Export ignores the time zone', 'Search finds archived items', 'Dark mode: unreadable chart labels', 'Typo on the pricing page', 'Upload stalls at 99 %', 'Reminder mail sent twice', 'Sidebar flickers on resize', 'Wrong currency in invoices', 'Avatar crops the chin'];
const TASKS = ['Write release notes', 'Review onboarding flow', 'Update the API docs', 'Fix flaky test', 'Prepare sprint demo', 'Translate settings page', 'Clean up feature flags'];
const STAGES = [{ id: 'lead', label: 'Lead' }, { id: 'qualified', label: 'Qualified' }, { id: 'proposal', label: 'Proposal' }, { id: 'negotiation', label: 'Negotiation' }];

/** What the made-up feeds need of the office: the colleagues (darts players, bug owners, a birthday) and where to publish. */
export interface FeedsDeps {
  colleagues: () => { id: string; name: string }[];
  publish: (record: BusyRecord) => void;
  send: (line: BusyLine) => void;
}

export class DemoFeeds {
  record: BusyRecord = emptyBusy();
  private timer: NodeJS.Timeout | null = null;
  private n = 0;

  constructor(private d: FeedsDeps, private o: Pick<DemoConfig, 'feedMs'>, private rng: () => number = Math.random, private now: () => number = Date.now) {}

  private pickOf<T>(list: readonly T[]): T { return list[Math.floor(this.rng() * list.length)]; }
  private iso(msAgo = 0): string { return new Date(this.now() - msAgo).toISOString(); }
  private id(prefix: string): string { return `${prefix}-${++this.n}`; }
  private item(feed: BusyItem['feed'], title: string, more: Partial<BusyItem> = {}): BusyItem {
    return { id: this.id(feed), conn: 'demo', feed, title, at: this.iso(), ...more };
  }
  private deal(): BusyItem {
    const customer = this.pickOf(CUSTOMERS);
    return this.item('deals', `${customer} ${this.pickOf(DEALS)}`, { sub: customer, stage: this.pickOf(STAGES).id, since: this.iso(Math.floor(this.rng() * 9 * 86400000)) });
  }
  private leaders(): BusyLeader[] {
    return this.d.colleagues().slice(0, 6).map((c, i) => ({ name: c.name, score: 1480 - i * 37 + Math.floor(this.rng() * 20), memberId: c.id })).sort((a, b) => b.score - a.score);
  }

  /** The office as the first visitor of the day finds it: things have happened today already. */
  build(): BusyRecord {
    const people = this.d.colleagues();
    const on = Object.fromEntries(BUSY_FEATURES.map(f => [f, true])) as Record<BusyFeature, boolean>;
    const open = Array.from({ length: 11 }, () => this.deal());
    const day = 86400000;
    const r: BusyRecord = {
      ...emptyBusy(), on,
      deals: [this.item('deals', 'Globex enterprise plan', { sub: 'Globex', at: this.iso(2 * 3600000) })],
      pipeline: STAGES.map(s => { const deals = open.filter(d => d.stage === s.id); return { id: s.id, label: s.label, deals: deals.slice(0, 4), total: deals.length }; }),
      leads: { count: 3, items: [this.item('leads', 'Fjord Analytics', { sub: 'Website' }), this.item('leads', 'Pixel Pantry', { sub: 'Fair' })] },
      campaigns: [this.item('campaigns', 'Spring newsletter')],
      orgs: [this.item('orgs', 'Maple & Co', { sub: 'Starter' })],
      signups: { count: 2, items: [this.item('signups', 'mapleandco.example', { sub: 'Maple & Co' })] },
      ticker: [],
      darts: { matches: people.length >= 2 ? [this.item('darts', `${people[0].name} vs ${people[1].name}`, { score: '3:1' })] : [], leaders: this.leaders() },
      foosball: { last: people.length >= 4 ? this.item('foosball', `${people[2].name} & ${people[3].name}`, { score: '10:7' }) : null, leaders: this.leaders().slice(0, 4) },
      events: [
        this.item('events', 'Friday breakfast', { start: new Date(this.now() + day).toISOString(), place: 'Kitchen', going: 14 }),
        this.item('events', 'Product demo day', { start: new Date(this.now() + 3 * day).toISOString(), place: 'Town Hall', going: 31 }),
        this.item('events', 'Summer party', { start: new Date(this.now() + 12 * day).toISOString(), place: 'Terrace', going: 42 }),
      ],
      okr: [
        this.item('okr', 'Ship the mobile app', { progress: 64 }),
        this.item('okr', 'Happy customers: NPS 50', { progress: 81 }),
        this.item('okr', 'Onboarding under 10 minutes', { progress: 37 }),
      ],
      bugs: { items: BUGS.slice(0, 5).map((t, i) => this.item('bugs', t, { at: this.iso((5 - i) * day), ...(people[(i * 2) % Math.max(1, people.length)] ? { memberId: people[(i * 2) % people.length].id } : {}) })), total: 5 },
      sprint: {
        item: this.item('sprints', 'Sprint 42'), start: this.iso(4 * day), end: new Date(this.now() + 6 * day).toISOString(),
        columns: [{ id: 'todo', label: 'To do', count: 5, done: false }, { id: 'doing', label: 'In progress', count: 3, done: false }, { id: 'review', label: 'Review', count: 2, done: false }, { id: 'done', label: 'Done', count: 7, done: true }],
        done: 7, total: 17,
      },
      streak: { days: 12, stage: 3 },
      people: { welcome: people[people.length - 1] ? [people[people.length - 1].id] : [], birthday: people[4] ? [people[4].id] : [] },
    };
    this.record = r;
    this.say({ kind: 'dealWon', icon: 'deal', feature: 'gong', params: { deal: r.deals[0].title, customer: 'Globex' }, text: `Deal won: ${r.deals[0].title}`, item: r.deals[0] }, false);
    if (people[4]) this.say({ kind: 'birthday', icon: 'birthday', feature: 'birthday', params: { name: people[4].name }, text: `It's ${people[4].name}'s birthday today`, memberId: people[4].id }, false);
    return this.record;
  }

  /** A line on the ticker, and (`send`) the event that makes the map play it. */
  private say(l: Omit<BusyLine, 'id' | 'at'>, send = true): BusyLine {
    const line: BusyLine = { id: this.id('line'), at: this.now(), ...l };
    this.record = { ...this.record, ticker: [...this.record.ticker, line].slice(-TICKER_KEEP) };
    if (send) { this.d.publish(this.record); this.d.send(line); }
    return line;
  }

  /** Something happens. `kind` for tests; otherwise one by chance. */
  happen(kind?: string): BusyLine {
    const kinds = ['dealWon', 'dealStage', 'lead', 'org', 'darts', 'bugFixed', 'bugNew', 'okrRise', 'taskDone', 'signup', 'campaign', 'foosball'];
    const k = kind ?? this.pickOf(kinds);
    const r = this.record, people = this.d.colleagues(), icon = (i: BusyIcon) => i;
    switch (k) {
      case 'dealWon': {
        const it = { ...this.deal(), stage: undefined };
        this.record = { ...r, deals: [it, ...r.deals].slice(0, 10) };
        return this.say({ kind: 'dealWon', icon: icon('deal'), feature: 'gong', params: { deal: it.title, customer: it.sub ?? '' }, text: `Deal won: ${it.title}`, item: it });
      }
      case 'dealStage': {
        const stages = (r.pipeline ?? []).map(s => ({ ...s, deals: [...s.deals] }));
        const from = stages.findIndex((s, i) => i < stages.length - 1 && s.deals.length);
        if (from < 0) return this.happen('dealWon');
        const it = { ...stages[from].deals.shift()!, stage: stages[from + 1].id, since: this.iso() };
        stages[from].total--; stages[from + 1].deals.unshift(it); stages[from + 1].deals = stages[from + 1].deals.slice(0, 4); stages[from + 1].total++;
        this.record = { ...r, pipeline: stages };
        return this.say({ kind: 'dealStage', icon: icon('deal'), feature: 'pipeline', params: { deal: it.title, stage: stages[from + 1].label }, text: `${it.title} moved to ${stages[from + 1].label}`, item: it });
      }
      case 'lead': {
        const it = this.item('leads', this.pickOf(ORGS), { sub: 'Website' });
        this.record = { ...r, leads: { count: r.leads.count + 1, items: [it, ...r.leads.items].slice(0, 10) } };
        return this.say({ kind: 'lead', icon: icon('lead'), feature: 'mailbox', params: { company: it.title }, text: `New website lead: ${it.title}`, item: it });
      }
      case 'org': {
        const it = this.item('orgs', this.pickOf(ORGS), { sub: 'Starter' });
        this.record = { ...r, orgs: [it, ...r.orgs].slice(0, 10) };
        return this.say({ kind: 'org', icon: icon('org'), feature: 'rocket', params: { org: it.title }, text: `New organisation: ${it.title}`, item: it });
      }
      case 'signup': {
        const org = this.pickOf(ORGS), it = this.item('signups', `${org.toLowerCase().replace(/[^a-z]+/g, '')}.example`, { sub: org });
        this.record = { ...r, signups: { count: r.signups.count + 1, items: [it, ...r.signups.items].slice(0, 10) } };
        return this.say({ kind: 'signup', icon: icon('signup'), feature: 'bell', params: { name: it.title, org }, text: `New sign-up: ${it.title}`, item: it });
      }
      case 'campaign': {
        const it = this.item('campaigns', this.pickOf(['Product update', 'Webinar invitation', 'Customer story', 'Holiday greetings']));
        this.record = { ...r, campaigns: [it, ...r.campaigns].slice(0, 10) };
        return this.say({ kind: 'campaign', icon: icon('campaign'), feature: 'planes', params: { campaign: it.title }, text: `Campaign sent: ${it.title}`, item: it });
      }
      case 'darts': {
        if (people.length < 2) return this.happen('dealWon');
        const a = this.pickOf(people), b = this.pickOf(people.filter(p => p.id !== a.id));
        const it = this.item('darts', `${a.name} vs ${b.name}`, { score: `3:${Math.floor(this.rng() * 3)}` });
        this.record = { ...r, darts: { matches: [it, ...(r.darts?.matches ?? [])].slice(0, 3), leaders: this.leaders() } };
        return this.say({ kind: 'darts', icon: icon('darts'), feature: 'darts', params: {}, text: 'Darts: a match was recorded', item: it });
      }
      case 'foosball': {
        if (people.length < 2) return this.happen('dealWon');
        const it = this.item('foosball', `${this.pickOf(people).name} & ${this.pickOf(people).name}`, { score: `10:${Math.floor(this.rng() * 10)}` });
        this.record = { ...r, foosball: { last: it, leaders: this.leaders().slice(0, 4) } };
        return this.say({ kind: 'foosball', icon: icon('foosball'), feature: 'foosball', params: { score: it.score ?? '' }, text: `Foosball: a match was recorded (${it.score})`, item: it });
      }
      case 'bugFixed': {
        const bugs = r.bugs?.items ?? [];
        if (!bugs.length) return this.happen('bugNew');
        const [it, ...rest] = bugs;
        this.record = { ...r, bugs: { items: rest, total: rest.length } };
        return this.say({ kind: 'bugFixed', icon: icon('bug'), feature: 'bugs', params: { title: it.title }, text: `Bug fixed: ${it.title}`, item: it });
      }
      case 'bugNew': {
        const owner = people.length ? this.pickOf(people) : null;
        const it = this.item('bugs', this.pickOf(BUGS), owner ? { memberId: owner.id } : {});
        const items = [...(r.bugs?.items ?? []), it].slice(0, 8);
        this.record = { ...r, bugs: { items, total: items.length } };
        this.d.publish(this.record);
        // A new bug has no line of its own on the ticker: a beetle more crawls at the desk.
        return { id: this.id('line'), kind: 'bugNew', icon: 'bug', feature: 'bugs', at: this.now(), params: { title: it.title }, text: `New bug: ${it.title}`, item: it };
      }
      case 'okrRise': {
        const okr = (r.okr ?? []).map(k => ({ ...k }));
        if (!okr.length) return this.happen('dealWon');
        const it = this.pickOf(okr);
        it.progress = Math.min(100, (it.progress ?? 0) + 3 + Math.floor(this.rng() * 6));
        // A key result that reached its goal starts over, so the thermometers keep moving.
        if (it.progress >= 100) { this.record = { ...r, okr }; this.say({ kind: 'okr', icon: icon('okr'), feature: 'okr', params: { kr: it.title }, text: `Key result reached: ${it.title}`, item: it }); it.progress = 20; this.record = { ...this.record, okr }; this.d.publish(this.record); return this.record.ticker.at(-1)!; }
        this.record = { ...r, okr };
        return this.say({ kind: 'okrRise', icon: icon('okr'), feature: 'okr', params: { kr: it.title, progress: it.progress }, text: `Key result rose: ${it.title}`, item: it });
      }
      default: {
        const sprint = r.sprint;
        const who = people.length ? this.pickOf(people) : null;
        if (sprint) {
          const columns = sprint.columns.map(c => ({ ...c }));
          const todo = columns.find(c => !c.done && c.count > 0), doneCol = columns.find(c => c.done);
          if (todo && doneCol) { todo.count--; doneCol.count++; }
          const done = Math.min(sprint.total, sprint.done + 1);
          // A sprint that is done starts the next one.
          this.record = { ...r, sprint: done >= sprint.total ? { ...sprint, done: 3, columns: [{ ...columns[0], count: 8 }, { ...columns[1], count: 4 }, { ...columns[2], count: 2 }, { ...columns[3], count: 3 }] } : { ...sprint, columns, done } };
        }
        const it = this.item('tasks', this.pickOf(TASKS), who ? { memberId: who.id } : {});
        return this.say({ kind: 'taskDone', icon: icon('task'), feature: 'sprint', params: { task: it.title }, text: `Task done: ${it.title}`, item: it, ...(who ? { memberId: who.id } : {}) });
      }
    }
  }

  start(): void {
    this.d.publish(this.build());
    const next = () => { this.timer = setTimeout(() => { this.happen(); next(); }, Math.round(this.o.feedMs * (0.5 + this.rng()))); this.timer.unref?.(); };
    next();
  }
  stop(): void { if (this.timer) clearTimeout(this.timer); this.timer = null; }
}

// ---- the weather -------------------------------------------------------------------------------

/**
 * The weather of the demo: always the same mild, partly cloudy day, answered in the form of MET
 * Norway (weather.ts reads it like any answer). Handed to the weather watch instead of `fetch`, so
 * nothing is asked of the network.
 */
export const demoWeatherFetch: typeof fetch = async () => {
  const hour = new Date(Math.floor(Date.now() / 3_600_000) * 3_600_000).toISOString();
  return new Response(JSON.stringify({ type: 'Feature', properties: { timeseries: [{ time: hour, data: { instant: { details: { air_temperature: 17.5 } }, next_1_hours: { summary: { symbol_code: 'partlycloudy_day' } } } }] } }), {
    status: 200, headers: { 'content-type': 'application/json' },
  });
};

// ---- all of it ---------------------------------------------------------------------------------

/** What a visitor does to someone else that the other notices: once per target in `NUDGE_COOLDOWN_MS`. */
const NUDGES = new Set(['social.wave', 'social.follow', 'group.knock']);
export const NUDGE_COOLDOWN_MS = 30_000;

/** Actions nobody takes in the demo: letting guests in, handling members, assigning desks. */
const CLOSED_ACTIONS = /^(guest|member)\.|^desk\.assign$/;
/** What the page of nobody in the demo is told they may do: the same things, as permissions (the buttons for them are not shown). */
const CLOSED_PERMISSIONS = new Set<string>(['admin.guests', 'admin.members', 'admin.desks']);

/** The day of the demo that `at` falls into, in the office's time zone, changing at `resetHour`. */
export function demoDay(timeZone: string, resetHour: number, at: number): string {
  const d = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(at - resetHour * 3600000));
  const get = (t: string) => d.find(p => p.type === t)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export interface DemoOfficeDeps {
  db: Db;
  runtime: SpaceRuntime;
  layout: Layout;
  config: DemoConfig;
  timeZone: string;
  log: (action: string, fields?: Record<string, unknown>) => void;
  /** The demo made this database at this start (`prepareDemoDatabase`): then it is marked as the demo's. A database it found is never marked by it. */
  created: boolean;
  rng?: () => number;
  now?: () => number;
}

export class DemoOffice {
  readonly visitors: DemoVisitors;
  readonly bots: DemoBots;
  readonly feeds: DemoFeeds;
  private timer: NodeJS.Timeout | null = null;
  private day = '';

  constructor(private d: DemoOfficeDeps) {
    const now = d.now ?? Date.now;
    if (d.created) d.db.setSetting(DEMO_MARK, '1');
    this.visitors = new DemoVisitors(d.db, d.runtime, d.config, now);
    this.bots = new DemoBots(d.db, d.runtime, d.layout, d.config, d.rng, now);
    this.feeds = new DemoFeeds({
      colleagues: () => this.bots.bots.map(b => ({ id: b.id, name: b.name })),
      publish: record => d.runtime.setBusy(record),
      send: line => d.runtime.notifyMembers({ kind: 'busy', line }),
    }, d.config, d.rng, now);
    // What a visitor may type on the state socket: a status text that passes the filter. Colleagues type nothing by hand.
    // Nor letting guests in or handling the members of the office: the demo has no guests, and nobody in it runs it.
    // And a visitor waves at, follows or knocks at the same person or conversation once in `NUDGE_COOLDOWN_MS`: strangers cannot pester each other.
    d.runtime.allowAct = (memberId, name, args) => {
      if (typeof name === 'string' && CLOSED_ACTIONS.test(name)) return false;
      if (name === 'presence.setText') return demoTextOk((args as { text?: unknown } | null)?.text);
      if (typeof name === 'string' && NUDGES.has(name) && this.visitors.isVisitor(memberId)) return this.nudgeOk(memberId, name, args);
      return true;
    };
    d.runtime.acted = (memberId, name, args) => this.nudged(memberId, name, args);
    d.runtime.permissionsFor = (_memberId, role) => permissionsOf(role).filter(p => !CLOSED_PERMISSIONS.has(p));
  }

  /**
   * When each visitor may next wave at, follow or knock at a target, by `<visitor>|<action>|<target>`.
   * Asked before the action (`nudgeOk`), and only an action that worked starts the wait (`nudged`):
   * a wave the office refused costs nothing. A follow that has ended (unfollowing, a step by hand, the
   * other one leaving) may be taken up again once inside the wait, not more: follow, step, follow, step …
   * is held by the wait like any other repeat (`refollowed`).
   */
  private nudges = new Map<string, number>();
  /** The follows inside their wait that were already taken up again once. */
  private refollowed = new Set<string>();
  private nudgeKey(memberId: string, name: string, args: unknown): string | null {
    const a = (args && typeof args === 'object' ? args : {}) as { memberId?: unknown; groupId?: unknown };
    const target = name === 'group.knock' ? a.groupId : a.memberId;
    return typeof target === 'string' ? `${memberId}|${name}|${target}` : null;
  }
  private nudgeOk(memberId: string, name: string, args: unknown): boolean {
    const key = this.nudgeKey(memberId, name, args);
    if (!key || (this.nudges.get(key) ?? 0) <= (this.d.now ?? Date.now)()) return true;
    return name === 'social.follow' && !this.d.runtime.member(memberId)?.following && !this.refollowed.has(key);
  }
  private nudged(memberId: string, name: string, args: unknown): void {
    if (!NUDGES.has(name) || !this.visitors.isVisitor(memberId)) return;
    const key = this.nudgeKey(memberId, name, args);
    if (!key) return;
    const now = (this.d.now ?? Date.now)();
    if (this.nudges.size > 5000) for (const [k, until] of this.nudges) if (until <= now) { this.nudges.delete(k); this.refollowed.delete(k); }
    // Taken up again inside the wait: the wait stays as it was, and that was the one time.
    if ((this.nudges.get(key) ?? 0) > now) { this.refollowed.add(key); return; }
    this.refollowed.delete(key);
    this.nudges.set(key, now + NUDGE_COOLDOWN_MS);
  }

  start(): void {
    this.bots.start();
    this.feeds.start();
    this.day = demoDay(this.d.timeZone, this.d.config.resetHour, (this.d.now ?? Date.now)());
    this.timer = setInterval(() => this.minute(), 60000);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.feeds.stop();
    this.bots.stop();
  }

  /** Once a minute: idle visitors go, and at the hour of the reset everything is put back. */
  minute(now = (this.d.now ?? Date.now)()): void {
    const gone = this.visitors.sweep();
    if (gone) this.d.log('demo.idle', { visitors: gone });
    const day = demoDay(this.d.timeZone, this.d.config.resetHour, now);
    if (day !== this.day) { this.day = day; this.reset(); }
  }

  /**
   * The office as it started: every visitor goes with their rows, the record of who did what is
   * emptied, the colleagues start their day at their desks and the feeds begin anew. The database
   * itself is made anew at the next start (`prepareDemoDatabase`).
   */
  reset(): void {
    const visitors = this.visitors.removeAll();
    try { this.d.db.sql.exec("DELETE FROM audit; DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE provider != 'demo-bot');"); } catch { /* the next reset tries again */ }
    this.feeds.stop();
    this.bots.stop();
    this.bots.start();
    this.feeds.start();
    this.d.log('demo.reset', { visitors });
  }
}
