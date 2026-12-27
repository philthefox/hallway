import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DEFAULT_OUTFIT, type Outfit, type Role } from '@vo/shared';

export const newId = (bytes = 8): string => randomBytes(bytes).toString('base64url');
export const hashToken = (token: string): string => createHash('sha256').update(token).digest('hex');

/** A varied look for new members, derived from their id, until they pick their own. Also the look of a visitor figure, from a random seed. */
export function startingOutfit(id: string): Outfit {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619) >>> 0;
  const pick = (n: number) => { const v = h % n; h = Math.floor(h / n) + 7919; return v; };
  return { ...DEFAULT_OUTFIT, body: pick(5), hair: pick(12), hairColor: pick(6), top: pick(12), bottom: pick(8), topStyle: pick(5), bottomStyle: [0, 0, 0, 1, 2][pick(5)], shoes: pick(5), hat: [0, 0, 0, 0, 1, 2, 4][pick(7)], glasses: [0, 0, 0, 1, 2][pick(5)], beard: [0, 0, 0, 1, 2][pick(5)] };
}

/** Whether someone wants Microsoft Teams connected: not asked yet, yes, or no. Nothing connects Teams without a yes. */
export type TeamsChoice = 'unset' | 'on' | 'off';
/**
 * `notify`: 1 unless the person switched Teams notifications of the office off for themselves.
 * `tour_seen`: 1 once they went through the tour of the first visit, or closed it, on any device.
 * `lang`: the language they chose for the office ('de', 'en'), '' while they left it to the browser.
 * `mail`: their mail address at Microsoft, where the office has asked for it (bookings.ts): the name
 * someone signs in with (`email`) is not always the address their invitations go to. '' until known.
 */
export interface UserRow { id: string; provider: string; tenant_id: string; subject: string; email: string; name: string; teams_choice: TeamsChoice; notify: number; tour_seen: number; lang: string; mail: string; display_name: string; signed_in_at: number; directory: DirectoryState; from_seed: number }
type NewUser = Omit<UserRow, 'id' | 'teams_choice' | 'notify' | 'tour_seen' | 'lang' | 'mail' | 'display_name' | 'signed_in_at' | 'directory' | 'from_seed'>;
/**
 * Where an account stands with the directory of the tenant (directory.ts): 0 never listed there
 * (signed in before the directory was read, a guest, the development login), 1 listed at the last
 * reading, 2 listed once and no longer (left the company, or the account was switched off).
 */
export type DirectoryState = 0 | 1 | 2;
/**
 * Whether someone has been in the office: signed in at least once (`signed_in_at`). A desk
 * placeholder of the floor plan and a person of the directory who never came have not.
 */
export const hasJoined = (u: Pick<UserRow, 'provider' | 'signed_in_at'>): boolean => u.provider !== 'seed' && u.signed_in_at > 0;
/**
 * The name the office shows for an account: the one the person chose for themselves
 * (`display_name`), else the one Microsoft (or the development login, or the floor plan) gives,
 * which is kept in `name` and renewed at every sign-in. Members carry it as `name` (`MEMBERS`).
 */
export const shownName = (u: Pick<UserRow, 'name' | 'display_name'>): string => u.display_name || u.name;
/** How long a statement waits for another process that holds the database, before it fails. */
const BUSY_TIMEOUT_MS = 1500;
/** `outfit_custom`: 1 once the person chose their outfit themselves; an avatar import leaves it alone then. */
export interface MembershipRow {
  id: string; user_id: string; role: Role; desk_area_id: number | null; outfit_json: string; outfit_custom: number; status_text: string;
  last_x: number | null; last_y: number | null; last_dir: number; last_seen_at: number; admitted: number;
}
/** A look of the avatar import for someone who is not (yet) a member: by `e:<address>` or `n:<name in lower case>`. */
export interface PendingAvatarRow { key: string; spec_json: string; imported_at: number }
/** The same outfit, whatever the order of its keys and whether parts added later are written out. */
const outfitSame = (a: string, b: Outfit): boolean => {
  try {
    const x = { ...DEFAULT_OUTFIT, ...JSON.parse(a) } as Record<string, unknown>, y = { ...DEFAULT_OUTFIT, ...b } as Record<string, unknown>;
    return Object.keys(DEFAULT_OUTFIT).every(k => x[k] === y[k]);
  } catch { return false; }
};
/** `web`: the cookie of the site. `embedded`: the cookie inside Teams. `bearer`: sent in a header, kept in memory by the page. */
export type SessionKind = 'web' | 'embedded' | 'bearer';
/**
 * `block_id`: the id of the block on this person's account, null for everyone who is not blocked.
 * `name`: the name the office shows (`shownName`). `ms_name`: the one Microsoft gives (or the
 * development login, or the floor plan). `display_name`: the one the person chose, '' for none.
 */
export type MemberRow = MembershipRow & { name: string; ms_name: string; display_name: string; email: string; mail: string; provider: string; tenant_id: string; subject: string; signed_in_at: number; directory: DirectoryState; block_id: number | null };
/**
 * A block names an account the way a sign-in does (provider, tenant, subject), not by a row of
 * `users`: it has to hold after the account was removed, and for an account that comes back.
 * Name and address are kept so that an owner can see whom they blocked and take it back.
 */
export interface BlockRow { id: number; provider: string; tenant_id: string; subject: string; email: string; name: string; blocked_at: number; blocked_by: string }
export interface OfficeBookingRow { id: string; key: string; area_id: number; user_id: string; graph_id: string; room: string; start_at: number; end_at: number }
export interface AuditRow { id: number; actor_id: string; action: string; target: string; detail: string; at: number }
export interface InviteRow { id: number; role: string; expires_at: number; max_uses: number; uses: number; created_by: string; created_at: number }
/**
 * How many live sessions of one kind a person can have. One more ends the oldest. Enough for every
 * device and tab someone really uses. Without it a page that never returns its cookie, or someone
 * who replays one valid Teams token, would leave a row behind with every sign-in.
 */
export const MAX_SESSIONS: Record<SessionKind, number> = { web: 20, embedded: 5, bearer: 10 };

/**
 * Whether something thrown is the database not taking a statement for a reason outside the program:
 * held by another process (busy 5, locked 6), read-only (8), an error of the disk (10), full (13),
 * not to be opened (14). A statement that is wrong in itself is a bug and not one of these.
 */
export const isDbError = (err: unknown): err is Error => {
  const e = err as { code?: string; errcode?: number } | null;
  return err instanceof Error && e?.code === 'ERR_SQLITE_ERROR' && [5, 6, 8, 10, 13, 14].includes((e.errcode ?? 0) & 0xff);
};

const MEMBERS = `SELECT m.*, CASE WHEN u.display_name != '' THEN u.display_name ELSE u.name END AS name, u.name AS ms_name, u.display_name, u.email, u.mail, u.provider, u.tenant_id, u.subject, u.signed_in_at, u.directory, b.id AS block_id FROM memberships m JOIN users u ON u.id = m.user_id
  LEFT JOIN blocks b ON b.provider = u.provider AND b.tenant_id = u.tenant_id AND b.subject = u.subject`;

/** Anything that looks like a web address, up to the next space or quote. */
const LINK = /\bhttps?:\/\/[^\s"\\]+/gi;

/**
 * What earlier versions wrote into the audit table and this one writes to the server log only:
 * each line says no more than that someone had the office open or used it, and when.
 */
export const PRESENCE_ACTIONS = ['signin', 'signin.refused', 'signout', 'meeting.create', 'export'] as const;

export class Db {
  readonly sql: DatabaseSync;
  /** How deep in `tx` the current work is: 0 outside any step. */
  private txDepth = 0;

  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.sql = new DatabaseSync(path);
    // Another process holding the database (a backup, someone with the sqlite3 shell) makes a
    // statement wait this long and then fail, instead of failing at once.
    this.sql.exec(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}`);
    this.sql.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY, provider TEXT NOT NULL, tenant_id TEXT NOT NULL DEFAULT '', subject TEXT NOT NULL,
        email TEXT NOT NULL DEFAULT '', name TEXT NOT NULL, created_at INTEGER NOT NULL,
        UNIQUE (provider, tenant_id, subject));
      CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS memberships (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL UNIQUE, role TEXT NOT NULL, desk_area_id INTEGER UNIQUE,
        outfit_json TEXT NOT NULL, status_text TEXT NOT NULL DEFAULT '', last_x INTEGER, last_y INTEGER,
        last_dir INTEGER NOT NULL DEFAULT 0, last_seen_at INTEGER NOT NULL DEFAULT 0, admitted INTEGER NOT NULL DEFAULT 1);
      CREATE TABLE IF NOT EXISTS invites (
        token_hash TEXT PRIMARY KEY, role TEXT NOT NULL, expires_at INTEGER NOT NULL, max_uses INTEGER NOT NULL,
        uses INTEGER NOT NULL DEFAULT 0, created_by TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS graph_tokens (user_id TEXT PRIMARY KEY, refresh TEXT NOT NULL, updated_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS audit (id INTEGER PRIMARY KEY AUTOINCREMENT, actor_id TEXT NOT NULL, action TEXT NOT NULL, target TEXT NOT NULL, at INTEGER NOT NULL);
    `);
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS blocks (
        id INTEGER PRIMARY KEY AUTOINCREMENT, provider TEXT NOT NULL, tenant_id TEXT NOT NULL DEFAULT '', subject TEXT NOT NULL,
        email TEXT NOT NULL DEFAULT '', name TEXT NOT NULL DEFAULT '', blocked_at INTEGER NOT NULL, blocked_by TEXT NOT NULL,
        UNIQUE (provider, tenant_id, subject));
    `);
    // The bookings made in the office for a day its calendars are not read for yet: what it takes to
    // know them again after a restart, and nothing of what they are about.
    this.sql.exec(`CREATE TABLE IF NOT EXISTS office_bookings (
      id TEXT PRIMARY KEY, key TEXT NOT NULL, area_id INTEGER NOT NULL, user_id TEXT NOT NULL, graph_id TEXT NOT NULL,
      room TEXT NOT NULL, start_at INTEGER NOT NULL, end_at INTEGER NOT NULL)`);
    // The busy office (busy.ts): what the office knows of each record a feed of Aya has shown it, so
    // that something is news only once. A title, a stage, a time: no amount, no address, no person.
    this.sql.exec(`CREATE TABLE IF NOT EXISTS busy_known (
      conn TEXT NOT NULL, feed TEXT NOT NULL, record_id TEXT NOT NULL, state TEXT NOT NULL, item TEXT NOT NULL,
      since INTEGER NOT NULL, event_at INTEGER NOT NULL DEFAULT 0, seen_at INTEGER NOT NULL, PRIMARY KEY (conn, feed, record_id))`);
    const has = (table: string, column: string) => (this.sql.prepare(`PRAGMA table_info(${table})`).all() as any[]).some(c => c.name === column);
    // Added later, each with the value that means what was the case before.
    if (!has('users', 'notify')) this.sql.exec('ALTER TABLE users ADD COLUMN notify INTEGER NOT NULL DEFAULT 1');
    if (!has('users', 'tour_seen')) this.sql.exec('ALTER TABLE users ADD COLUMN tour_seen INTEGER NOT NULL DEFAULT 0');
    if (!has('users', 'lang')) this.sql.exec("ALTER TABLE users ADD COLUMN lang TEXT NOT NULL DEFAULT ''");
    if (!has('users', 'mail')) this.sql.exec("ALTER TABLE users ADD COLUMN mail TEXT NOT NULL DEFAULT ''");
    if (!has('users', 'display_name')) this.sql.exec("ALTER TABLE users ADD COLUMN display_name TEXT NOT NULL DEFAULT ''");
    if (!has('audit', 'detail')) this.sql.exec("ALTER TABLE audit ADD COLUMN detail TEXT NOT NULL DEFAULT ''");
    if (!has('invites', 'created_at')) this.sql.exec('ALTER TABLE invites ADD COLUMN created_at INTEGER NOT NULL DEFAULT 0');
    // Whether someone chose their outfit. Before it was kept, an outfit that is not the one the office
    // gave at the start (`startingOutfit`) was chosen by the person: only those count as their own.
    if (!has('memberships', 'outfit_custom')) {
      this.sql.exec('ALTER TABLE memberships ADD COLUMN outfit_custom INTEGER NOT NULL DEFAULT 0');
      const mark = this.sql.prepare('UPDATE memberships SET outfit_custom = 1 WHERE id = ?');
      for (const m of this.sql.prepare('SELECT id, outfit_json FROM memberships').all() as { id: string; outfit_json: string }[]) if (!outfitSame(m.outfit_json, startingOutfit(m.id))) mark.run(m.id);
    }
    // When an account first signed in. Before it was kept, everyone with an account (no desk
    // placeholder) had signed in: they count from when the account was made.
    if (!has('users', 'signed_in_at')) {
      this.sql.exec('ALTER TABLE users ADD COLUMN signed_in_at INTEGER NOT NULL DEFAULT 0');
      this.sql.exec("UPDATE users SET signed_in_at = max(created_at, 1) WHERE provider != 'seed'");
    }
    if (!has('users', 'directory')) this.sql.exec('ALTER TABLE users ADD COLUMN directory INTEGER NOT NULL DEFAULT 0');
    // Whether the account took over a desk of the floor plan (a seed, claimed at a sign-in or by the directory): such a place is never dropped by the directory.
    if (!has('users', 'from_seed')) this.sql.exec('ALTER TABLE users ADD COLUMN from_seed INTEGER NOT NULL DEFAULT 0');
    // People of the directory an owner removed, or who removed themselves: not brought back by the next reading (directory.ts).
    this.sql.exec('CREATE TABLE IF NOT EXISTS directory_left_out (tenant_id TEXT NOT NULL, subject TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (tenant_id, subject))');
    this.sql.exec('CREATE TABLE IF NOT EXISTS pending_avatars (key TEXT PRIMARY KEY, spec_json TEXT NOT NULL, imported_at INTEGER NOT NULL)');
    // The office carried sound of its own once, with a setting for how far it reached. No longer.
    this.sql.exec("DELETE FROM settings WHERE key = 'ambient'");
    // Databases from before sessions had a kind: what they hold are cookies of the site.
    if (!(this.sql.prepare('PRAGMA table_info(sessions)').all() as any[]).some(c => c.name === 'kind')) {
      this.sql.exec("ALTER TABLE sessions ADD COLUMN kind TEXT NOT NULL DEFAULT 'web'");
    }
    // Databases from before connecting Teams was a recorded choice. Until then the office inside
    // Teams connected people without asking, and connected them again after they had disconnected.
    // What someone asked for in the settings is in the audit table, so the last entry decides:
    // a connection that was asked for stays, as 'on'. Any other connection was never asked for
    // (or was taken back) and is removed. Who disconnected last keeps that, as 'off'.
    if (!(this.sql.prepare('PRAGMA table_info(users)').all() as any[]).some(c => c.name === 'teams_choice')) {
      const last = `(SELECT a.action FROM audit a JOIN memberships m ON m.id = a.actor_id
        WHERE m.user_id = users.id AND a.action IN ('teams.connect', 'teams.disconnect') ORDER BY a.id DESC LIMIT 1)`;
      this.sql.exec(`
        BEGIN;
        ALTER TABLE users ADD COLUMN teams_choice TEXT NOT NULL DEFAULT 'unset';
        UPDATE users SET teams_choice = 'off' WHERE ${last} = 'teams.disconnect';
        UPDATE users SET teams_choice = 'on' WHERE ${last} = 'teams.connect' AND id IN (SELECT user_id FROM graph_tokens);
        DELETE FROM graph_tokens WHERE user_id NOT IN (SELECT id FROM users WHERE teams_choice = 'on');
        COMMIT;
      `);
    }
  }

  /**
   * Whether the database can be read and written. The write is what a full disk, a read-only
   * volume or another process holding the file stops. It is taken back, so nothing changes.
   */
  alive(): boolean {
    try {
      this.sql.exec('BEGIN IMMEDIATE');
      try {
        this.sql.prepare('SELECT count(*) AS n FROM users').get();
        this.sql.prepare("INSERT INTO settings (key, value) VALUES ('alive', '1') ON CONFLICT (key) DO UPDATE SET value = excluded.value").run();
      } finally { this.sql.exec('ROLLBACK'); }
      return true;
    } catch { return false; }
  }

  close(): void { this.sql.close(); }

  // Users and memberships.
  findUser(provider: string, tenantId: string, subject: string): UserRow | undefined {
    return this.sql.prepare('SELECT * FROM users WHERE provider = ? AND tenant_id = ? AND subject = ?').get(provider, tenantId, subject) as any;
  }
  getUser(id: string): UserRow | undefined {
    return this.sql.prepare('SELECT * FROM users WHERE id = ?').get(id) as any;
  }
  createUser(u: NewUser): UserRow {
    const row = { id: newId(), ...u, teams_choice: 'unset' as const, notify: 1, tour_seen: 0, lang: '', mail: '', display_name: '', signed_in_at: 0, directory: 0 as DirectoryState, from_seed: 0 };
    this.sql.prepare('INSERT INTO users (id, provider, tenant_id, subject, email, name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(row.id, row.provider, row.tenant_id, row.subject, row.email, row.name, Date.now());
    return row;
  }
  /** Notes the first sign-in of an account: from now on it has been in the office (`hasJoined`). */
  markSignedIn(id: string): void {
    this.sql.prepare('UPDATE users SET signed_in_at = ? WHERE id = ? AND signed_in_at = 0').run(Date.now(), id);
  }
  setDirectoryState(id: string, state: DirectoryState): void {
    this.sql.prepare('UPDATE users SET directory = ? WHERE id = ?').run(state, id);
  }
  /** The accounts of a tenant the directory listed at some time (`directory` 1 or 2). */
  directoryUsers(tenantId: string): UserRow[] {
    return this.sql.prepare("SELECT * FROM users WHERE provider = 'entra' AND tenant_id = ? AND directory != 0").all(tenantId) as any;
  }
  /** Leaves a person of the directory out of every reading from now on: an owner removed them, or they left. */
  leaveOutOfDirectory(tenantId: string, subject: string): void {
    this.sql.prepare('INSERT OR REPLACE INTO directory_left_out (tenant_id, subject, at) VALUES (?, ?, ?)').run(tenantId, subject, Date.now());
  }
  directoryLeftOut(tenantId: string): Set<string> {
    return new Set((this.sql.prepare('SELECT subject FROM directory_left_out WHERE tenant_id = ?').all(tenantId) as { subject: string }[]).map(r => r.subject.toLowerCase()));
  }
  /** Takes back every "leave out": the next reading brings those people back, as far as they are still listed. */
  clearDirectoryLeftOut(): number {
    return Number(this.sql.prepare('DELETE FROM directory_left_out').run().changes);
  }
  /** Forgets the people left out whom the directory no longer lists (by lowercased object id): nothing is kept about someone who left. */
  forgetLeftOut(tenantId: string, listed: ReadonlySet<string>): number {
    const del = this.sql.prepare('DELETE FROM directory_left_out WHERE tenant_id = ? AND subject = ?');
    let n = 0;
    for (const { subject } of this.sql.prepare('SELECT subject FROM directory_left_out WHERE tenant_id = ?').all(tenantId) as { subject: string }[]) {
      if (!listed.has(subject.toLowerCase())) n += Number(del.run(tenantId, subject).changes);
    }
    return n;
  }
  /** A seeded desk owner who has not signed in yet, found by email first and by name second. */
  findSeed(email: string, name: string): UserRow | undefined {
    const byEmail = email ? this.sql.prepare("SELECT * FROM users WHERE provider = 'seed' AND lower(email) = ?").get(email.toLowerCase()) : undefined;
    return (byEmail ?? this.sql.prepare("SELECT * FROM users WHERE provider = 'seed' AND email = '' AND name = ?").get(name)) as any;
  }
  claimSeed(id: string, u: NewUser): void {
    this.sql.prepare('UPDATE users SET provider = ?, tenant_id = ?, subject = ?, email = ?, name = ?, from_seed = 1 WHERE id = ?')
      .run(u.provider, u.tenant_id, u.subject, u.email, u.name, id);
  }
  updateUserProfile(id: string, email: string, name: string): void {
    this.sql.prepare('UPDATE users SET email = ?, name = ? WHERE id = ?').run(email, name, id);
  }
  /** The name the person chose for themselves; '' goes back to the one Microsoft gives. Sign-ins never touch it. */
  setDisplayName(userId: string, name: string): void {
    this.sql.prepare('UPDATE users SET display_name = ? WHERE id = ?').run(name, userId);
  }
  setMail(userId: string, mail: string): void {
    this.sql.prepare('UPDATE users SET mail = ? WHERE id = ?').run(mail.toLowerCase(), userId);
  }
  setTeamsChoice(userId: string, choice: TeamsChoice): void {
    this.sql.prepare('UPDATE users SET teams_choice = ? WHERE id = ?').run(choice, userId);
  }
  membershipOfUser(userId: string): MembershipRow | undefined {
    return this.sql.prepare('SELECT * FROM memberships WHERE user_id = ?').get(userId) as any;
  }
  /** `look`: what the starting outfit is drawn from; the id of the membership unless given (the object id for a person of the directory). */
  createMembership(userId: string, role: Role, deskAreaId: number | null, admitted = true, look?: string): MembershipRow {
    const id = newId(6);
    this.sql.prepare('INSERT INTO memberships (id, user_id, role, desk_area_id, outfit_json, admitted, outfit_custom) VALUES (?, ?, ?, ?, ?, ?, 0)')
      .run(id, userId, role, deskAreaId, JSON.stringify(startingOutfit(look ?? id)), admitted ? 1 : 0);
    return this.membershipOfUser(userId)!;
  }
  allMembers(): MemberRow[] {
    return this.sql.prepare(`${MEMBERS} ORDER BY name COLLATE NOCASE, m.id`).all() as any;
  }
  member(id: string): MemberRow | undefined {
    return this.sql.prepare(`${MEMBERS} WHERE m.id = ?`).get(id) as any;
  }
  /** The member with that sign-in name or mail address, to say who organises a booking. Guests have none. Someone who signed in comes before a desk nobody signed in for. */
  memberByEmail(email: string): MemberRow | undefined {
    const address = email.toLowerCase();
    return this.sql.prepare(`${MEMBERS} WHERE (lower(u.email) = ? OR (u.mail != '' AND u.mail = ?)) AND m.role != 'guest' ORDER BY (u.provider = 'seed' OR u.signed_in_at = 0), m.id LIMIT 1`).get(address, address) as any;
  }
  /** Owners who can act as one: signed in at least once (no desk placeholder, nobody of the directory who never came) and not blocked. */
  countOwners(): number {
    return (this.sql.prepare(`SELECT count(*) AS n FROM (${MEMBERS} WHERE m.role = 'owner' AND u.provider != 'seed' AND u.signed_in_at > 0 AND b.id IS NULL)`).get() as any).n;
  }
  setNotify(userId: string, on: boolean): void {
    this.sql.prepare('UPDATE users SET notify = ? WHERE id = ?').run(on ? 1 : 0, userId);
  }
  setTourSeen(userId: string, seen: boolean): void {
    this.sql.prepare('UPDATE users SET tour_seen = ? WHERE id = ?').run(seen ? 1 : 0, userId);
  }
  setLang(userId: string, lang: string): void {
    this.sql.prepare('UPDATE users SET lang = ? WHERE id = ?').run(lang, userId);
  }

  // Blocks. See `BlockRow` for why they stand apart from the accounts.
  blockOf(provider: string, tenantId: string, subject: string): BlockRow | undefined {
    return this.sql.prepare('SELECT * FROM blocks WHERE provider = ? AND tenant_id = ? AND subject = ?').get(provider, tenantId, subject) as any;
  }
  blocks(): BlockRow[] {
    return this.sql.prepare('SELECT * FROM blocks ORDER BY id DESC').all() as any;
  }
  block(id: number): BlockRow | undefined {
    return this.sql.prepare('SELECT * FROM blocks WHERE id = ?').get(id) as any;
  }
  /**
   * Blocks the account of a member, in one step with everything that has to go with it: every
   * session ends and the desk is free again. Nothing else of the member is touched, so taking the
   * block back gives them their place back. `before` as for `deleteMember`.
   */
  blockMember(row: MemberRow, by: string, before?: () => void): void {
    this.sql.exec('BEGIN IMMEDIATE');
    try {
      before?.();
      this.sql.prepare('INSERT INTO blocks (provider, tenant_id, subject, email, name, blocked_at, blocked_by) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING')
        .run(row.provider, row.tenant_id, row.subject, row.email, row.name, Date.now(), by);
      this.sql.prepare('DELETE FROM sessions WHERE user_id = ?').run(row.user_id);
      this.sql.prepare('UPDATE memberships SET desk_area_id = NULL WHERE id = ?').run(row.id);
      this.sql.exec('COMMIT');
    } catch (err) {
      try { this.sql.exec('ROLLBACK'); } catch { /* nothing was open any more */ }
      throw err;
    }
  }
  unblock(id: number): void {
    this.sql.prepare('DELETE FROM blocks WHERE id = ?').run(id);
  }
  /**
   * Runs `work` as one step: all of what it writes is kept, or none of it when it throws. For a
   * change and the line about it in the record, so that the answer "not saved" is never given
   * for something that was saved. A database held by someone else fails on the first line.
   */
  tx<T>(work: () => T): T {
    // Inside a step already open (a reading of the directory that puts on an imported look, directory.ts),
    // the work is a step of its own within it (a savepoint): undone alone when it fails, even if the
    // outer step catches that and goes on, and kept only if the outer step is kept.
    if (this.txDepth > 0) {
      const name = `vo_step_${this.txDepth++}`;
      this.sql.exec(`SAVEPOINT ${name}`);
      try {
        const result = work();
        this.sql.exec(`RELEASE ${name}`);
        return result;
      } catch (err) {
        try { this.sql.exec(`ROLLBACK TO ${name}`); this.sql.exec(`RELEASE ${name}`); } catch { /* the outer step is gone already */ }
        throw err;
      } finally { this.txDepth--; }
    }
    this.sql.exec('BEGIN IMMEDIATE');
    this.txDepth = 1;
    try {
      const result = work();
      this.txDepth = 0;
      this.sql.exec('COMMIT');
      return result;
    } catch (err) {
      this.txDepth = 0;
      try { this.sql.exec('ROLLBACK'); } catch { /* nothing was open any more */ }
      throw err;
    }
  }
  /** The member behind a block, when their account still exists. */
  memberOfBlock(b: BlockRow): MemberRow | undefined {
    const user = this.findUser(b.provider, b.tenant_id, b.subject);
    const membership = user && this.membershipOfUser(user.id);
    return membership ? this.member(membership.id) : undefined;
  }
  countMembers(): number {
    return (this.sql.prepare("SELECT count(*) AS n FROM memberships m JOIN users u ON u.id = m.user_id WHERE u.provider != 'seed' AND u.signed_in_at > 0").get() as any).n;
  }
  savePosition(id: string, x: number, y: number, dir: number): void {
    this.sql.prepare('UPDATE memberships SET last_x = ?, last_y = ?, last_dir = ?, last_seen_at = ? WHERE id = ?').run(x, y, dir, Date.now(), id);
  }
  /** Several positions in one transaction: all of them are written, or none. */
  savePositions(rows: readonly [id: string, x: number, y: number, dir: number][]): void {
    const now = Date.now(), update = this.sql.prepare('UPDATE memberships SET last_x = ?, last_y = ?, last_dir = ?, last_seen_at = ? WHERE id = ?');
    this.sql.exec('BEGIN IMMEDIATE');
    try {
      for (const [id, x, y, dir] of rows) update.run(x, y, dir, now, id);
      this.sql.exec('COMMIT');
    } catch (err) {
      try { this.sql.exec('ROLLBACK'); } catch { /* nothing was open any more */ }
      throw err;
    }
  }
  /** `custom`: the person chose it (an outfit of their own from now on); false for one the avatar import gave. */
  saveOutfit(id: string, outfit: Outfit, custom = true): void {
    this.sql.prepare('UPDATE memberships SET outfit_json = ?, outfit_custom = ? WHERE id = ?').run(JSON.stringify(outfit), custom ? 1 : 0, id);
  }

  // Looks of the avatar import kept for people who are not members yet (docs/architecture, "Avatars like in Gather").
  /** Replaces all of them: the newest import is the one that holds. */
  setPendingAvatars(rows: readonly { key: string; spec: unknown }[]): void {
    const now = Date.now(), add = this.sql.prepare('INSERT OR REPLACE INTO pending_avatars (key, spec_json, imported_at) VALUES (?, ?, ?)');
    this.sql.prepare('DELETE FROM pending_avatars').run();
    for (const r of rows) add.run(r.key, JSON.stringify(r.spec), now);
  }
  /** The look kept for one of these keys, the first that has one. */
  pendingAvatar(keys: readonly string[]): PendingAvatarRow | undefined {
    const get = this.sql.prepare('SELECT * FROM pending_avatars WHERE key = ?');
    for (const k of keys) { const row = get.get(k) as PendingAvatarRow | undefined; if (row) return row; }
    return undefined;
  }
  deletePendingAvatar(key: string): void { this.sql.prepare('DELETE FROM pending_avatars WHERE key = ?').run(key); }
  pendingAvatarCount(): { n: number; at: number | null } {
    const r = this.sql.prepare('SELECT count(*) AS n, max(imported_at) AS at FROM pending_avatars').get() as { n: number; at: number | null };
    return { n: r.n, at: r.at };
  }
  saveStatusText(id: string, text: string): void {
    this.sql.prepare('UPDATE memberships SET status_text = ? WHERE id = ?').run(text, id);
  }
  saveRole(id: string, role: Role): void {
    this.sql.prepare('UPDATE memberships SET role = ? WHERE id = ?').run(role, id);
  }
  saveDesk(id: string, deskAreaId: number | null): void {
    this.sql.prepare('UPDATE memberships SET desk_area_id = ? WHERE id = ?').run(deskAreaId, id);
  }
  setAdmitted(id: string): void {
    this.sql.prepare('UPDATE memberships SET admitted = 1 WHERE id = ?').run(id);
  }
  /**
   * Deletes a member and their account. `before` runs once the database is held for writing and
   * before anything is deleted: what it writes is part of the same step.
   */
  deleteMember(id: string, before?: () => void): void {
    const row = this.member(id);
    if (!row) return;
    // All of it or nothing: a database that stops halfway must not leave an account without a membership.
    // A database held by someone else fails here, on the first line, before anything was done.
    this.sql.exec('BEGIN IMMEDIATE');
    try {
      before?.();
      this.sql.prepare('DELETE FROM sessions WHERE user_id = ?').run(row.user_id);
      this.sql.prepare('DELETE FROM graph_tokens WHERE user_id = ?').run(row.user_id);
      this.sql.prepare('DELETE FROM office_bookings WHERE user_id = ?').run(row.user_id);
      // An invitation outlives nobody: the links a removed member handed out stop working with them.
      this.sql.prepare('DELETE FROM invites WHERE created_by = ?').run(id);
      this.sql.prepare('DELETE FROM memberships WHERE id = ?').run(id);
      this.sql.prepare('DELETE FROM users WHERE id = ?').run(row.user_id);
      this.sql.exec('COMMIT');
    } catch (err) {
      try { this.sql.exec('ROLLBACK'); } catch { /* nothing was open any more */ }
      throw err;
    }
  }

  // Bookings made in the office for a day beyond the ones it reads (bookings.ts).
  saveOfficeBooking(b: OfficeBookingRow): void {
    this.sql.prepare('INSERT OR REPLACE INTO office_bookings (id, key, area_id, user_id, graph_id, room, start_at, end_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(b.id, b.key, b.area_id, b.user_id, b.graph_id, b.room, b.start_at, b.end_at);
  }
  deleteOfficeBooking(id: string): void {
    this.sql.prepare('DELETE FROM office_bookings WHERE id = ?').run(id);
  }
  /** Those that have not ended. What has is deleted on the way. */
  officeBookings(now: number): OfficeBookingRow[] {
    this.sql.prepare('DELETE FROM office_bookings WHERE end_at <= ?').run(now);
    return this.sql.prepare('SELECT * FROM office_bookings ORDER BY start_at').all() as unknown as OfficeBookingRow[];
  }

  // Sessions. Only hashes are stored. The kind says how a session may be presented: a token handed
  // out for one way (a cookie of the site, the cookie inside Teams, a header) is not taken in another.
  createSession(userId: string, ms: number, kind: SessionKind): string {
    const token = newId(32);
    this.sql.prepare('INSERT INTO sessions (token_hash, user_id, expires_at, kind) VALUES (?, ?, ?, ?)').run(hashToken(token), userId, Date.now() + ms, kind);
    // Never more than MAX_SESSIONS of a kind per person: the ones that would have run out first go.
    this.sql.prepare(`DELETE FROM sessions WHERE user_id = ? AND kind = ? AND token_hash NOT IN
      (SELECT token_hash FROM sessions WHERE user_id = ? AND kind = ? ORDER BY expires_at DESC, rowid DESC LIMIT ?)`).run(userId, kind, userId, kind, MAX_SESSIONS[kind]);
    return token;
  }
  sessionUser(token: string | undefined, kind: SessionKind): UserRow | undefined {
    if (!token) return undefined;
    const row = this.sql.prepare('SELECT user_id, expires_at FROM sessions WHERE token_hash = ? AND kind = ?').get(hashToken(token), kind) as any;
    if (!row || row.expires_at < Date.now()) return undefined;
    return this.getUser(row.user_id);
  }
  deleteSession(token: string): void {
    this.sql.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));
  }
  /** Sessions of every kind that ran out. */
  deleteExpiredSessions(): void {
    this.sql.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
  }
  /** Invitations that ran out. One that is used up but not run out stays until then: it costs nothing and is refused anyway. */
  deleteExpiredInvites(): void {
    this.sql.prepare('DELETE FROM invites WHERE expires_at < ?').run(Date.now());
  }
  deleteSessionsOfUser(userId: string): void {
    this.sql.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
  }
  /**
   * No session of a kind lasts longer than `ms` from now. For the start after an update that
   * shortened a kind: what older code handed out with more time is cut down to the new length.
   * Returns how many were shortened.
   */
  capSessions(kind: SessionKind, ms: number, now = Date.now()): number {
    return Number(this.sql.prepare('UPDATE sessions SET expires_at = ? WHERE kind = ? AND expires_at > ?').run(now + ms, kind, now + ms).changes);
  }

  // Invitations.
  createInvite(createdBy: string, hours: number, maxUses: number): string {
    const token = newId(18);
    this.sql.prepare('INSERT INTO invites (token_hash, role, expires_at, max_uses, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(hashToken(token), 'guest', Date.now() + hours * 3600000, maxUses, createdBy, Date.now());
    return token;
  }
  /** The invitations that have not run out, newest first. Their links cannot be shown again: only a fingerprint is kept. */
  invites(): InviteRow[] {
    return this.sql.prepare('SELECT rowid AS id, role, expires_at, max_uses, uses, created_by, created_at FROM invites WHERE expires_at > ? ORDER BY rowid DESC').all(Date.now()) as any;
  }
  /** Takes an invitation back. Whoever came in with it already stays. */
  revokeInvite(id: number): boolean {
    return this.sql.prepare('DELETE FROM invites WHERE rowid = ?').run(id).changes === 1;
  }
  /** What is kept of a person's own sessions: how each is presented and when it runs out. Never the key. */
  sessionsOf(userId: string): { kind: SessionKind; expires_at: number }[] {
    return this.sql.prepare('SELECT kind, expires_at FROM sessions WHERE user_id = ? AND expires_at > ? ORDER BY expires_at').all(userId, Date.now()) as any;
  }
  /** Uses an invitation once. Returns the id of the member who made it, or null when it is unknown, used up or ran out. */
  useInvite(token: string): string | null {
    const r = this.sql.prepare('UPDATE invites SET uses = uses + 1 WHERE token_hash = ? AND expires_at > ? AND uses < max_uses RETURNING created_by').get(hashToken(token), Date.now()) as { created_by: string } | undefined;
    return r ? r.created_by : null;
  }

  // Microsoft Graph refresh tokens, stored encrypted.
  saveGraphToken(userId: string, encrypted: string): void {
    this.sql.prepare('INSERT INTO graph_tokens (user_id, refresh, updated_at) VALUES (?, ?, ?) ON CONFLICT (user_id) DO UPDATE SET refresh = excluded.refresh, updated_at = excluded.updated_at')
      .run(userId, encrypted, Date.now());
  }
  graphToken(userId: string): string | undefined {
    return (this.sql.prepare('SELECT refresh FROM graph_tokens WHERE user_id = ?').get(userId) as any)?.refresh;
  }
  deleteGraphToken(userId: string): void {
    this.sql.prepare('DELETE FROM graph_tokens WHERE user_id = ?').run(userId);
  }
  graphTokenUsers(): string[] {
    return (this.sql.prepare('SELECT user_id FROM graph_tokens').all() as any[]).map(r => r.user_id);
  }

  // Settings and audit.
  setting(key: string): string | undefined {
    return (this.sql.prepare('SELECT value FROM settings WHERE key = ?').get(key) as any)?.value;
  }
  setSetting(key: string, value: string): void {
    this.sql.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(key, value);
  }
  deleteSetting(key: string): void {
    this.sql.prepare('DELETE FROM settings WHERE key = ?').run(key);
  }
  /** What the busy office knows of the records of one feed of one connection (busy.ts). */
  busyKnown(conn: string, feed: string): { record_id: string; state: string; item: string; since: number; event_at: number }[] {
    return this.sql.prepare('SELECT record_id, state, item, since, event_at FROM busy_known WHERE conn = ? AND feed = ?').all(conn, feed) as any;
  }
  /** Every record of every feed that made an event since `since` (ms), or was seen since then: what today's lists are made of. */
  busyRecent(since: number): { conn: string; feed: string; record_id: string; state: string; item: string; since: number; event_at: number }[] {
    return this.sql.prepare('SELECT conn, feed, record_id, state, item, since, event_at FROM busy_known WHERE event_at >= ? OR seen_at >= ?').all(since, since) as any;
  }
  /** Writes what a sync of a feed learned, in one step. */
  /** Keeps what a read of a feed found, in one step; `reset` first forgets everything it knew (a baseline). */
  busyKeep(conn: string, feed: string, rows: { id: string; state: string; item: string; since: number; eventAt: number }[], forget: string[], at: number, reset = false): void {
    const put = this.sql.prepare(`INSERT INTO busy_known (conn, feed, record_id, state, item, since, event_at, seen_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (conn, feed, record_id) DO UPDATE SET state = excluded.state, item = excluded.item, since = excluded.since, event_at = excluded.event_at, seen_at = excluded.seen_at`);
    const del = this.sql.prepare('DELETE FROM busy_known WHERE conn = ? AND feed = ? AND record_id = ?');
    this.tx(() => {
      if (reset) this.sql.prepare('DELETE FROM busy_known WHERE conn = ? AND feed = ?').run(conn, feed);
      for (const r of rows) put.run(conn, feed, r.id, r.state, r.item, r.since, r.eventAt, at);
      for (const id of forget) del.run(conn, feed, id);
    });
  }
  /** Forgets what a feed knew (switched off, its list changed), or everything of a connection (`feed` null). */
  busyForget(conn: string, feed: string | null): void {
    if (feed === null) this.sql.prepare('DELETE FROM busy_known WHERE conn = ?').run(conn);
    else this.sql.prepare('DELETE FROM busy_known WHERE conn = ? AND feed = ?').run(conn, feed);
  }
  /** Forgets what was last seen before `before` (ms) and is no open stage of a deal any more (`keepStates`). */
  busyPrune(before: number, keepOpen: (conn: string, feed: string, state: string) => boolean): number {
    const rows = this.sql.prepare('SELECT conn, feed, record_id, state FROM busy_known WHERE seen_at < ? AND event_at < ?').all(before, before) as { conn: string; feed: string; record_id: string; state: string }[];
    const del = this.sql.prepare('DELETE FROM busy_known WHERE conn = ? AND feed = ? AND record_id = ?');
    let n = 0;
    this.tx(() => { for (const r of rows) if (!keepOpen(r.conn, r.feed, r.state)) { del.run(r.conn, r.feed, r.record_id); n++; } });
    return n;
  }
  /** Every setting whose key starts with `prefix`. The prefix is one the server wrote itself. */
  settingsWith(prefix: string): { key: string; value: string }[] {
    return this.sql.prepare('SELECT key, value FROM settings WHERE substr(key, 1, ?) = ?').all(prefix.length, prefix) as any;
  }
  /**
   * The record of who did what. `actorId` is a member id, or '' when nobody of the office did it
   * (a refused sign-in, something Microsoft did). `detail` is a small JSON object the caller has
   * cleaned: never a link, a token or anything somebody typed as a message.
   */
  audit(actorId: string, action: string, target: string, detail = '', at = Date.now()): void {
    // Owners read this table. A link into a meeting or an invitation lets whoever has it in: none is ever kept here, whoever writes.
    this.sql.prepare('INSERT INTO audit (actor_id, action, target, at, detail) VALUES (?, ?, ?, ?, ?)').run(actorId, action, target.replace(LINK, '[link]'), at, detail.replace(LINK, '[link]'));
  }
  /**
   * The same without waiting for a database that someone else holds: it fails at once then. For
   * lines that are written in passing, where a wait would hold up the whole office for a note.
   */
  auditNow(actorId: string, action: string, target: string, detail: string, at: number): void {
    this.sql.exec('PRAGMA busy_timeout = 0');
    try { this.audit(actorId, action, target, detail, at); } finally { this.sql.exec(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}`); }
  }
  /** A page of the record, newest first. `before`: only entries with a smaller id (the last one of the page before). */
  auditPage(before: number | null, limit: number): AuditRow[] {
    // Rows from before sign-ins and the like stopped being written here (PRESENCE_ACTIONS) are deleted when the
    // server starts (`dropPresenceAudit`). Leaving them out here as well is the safety net: no owner is ever shown one.
    return this.sql.prepare(`SELECT * FROM audit WHERE id < ? AND action NOT IN (${PRESENCE_ACTIONS.map(() => '?').join(', ')}) ORDER BY id DESC LIMIT ?`).all(before ?? Number.MAX_SAFE_INTEGER, ...PRESENCE_ACTIONS, limit) as any;
  }
  /**
   * Deletes what an earlier version wrote into the record and this one writes to the server log only
   * (PRESENCE_ACTIONS): lines that say no more than when someone had the office open. Says how many
   * rows went. Run at every start: the second time there is nothing left to delete.
   */
  dropPresenceAudit(): number {
    return Number(this.sql.prepare(`DELETE FROM audit WHERE action IN (${PRESENCE_ACTIONS.map(() => '?').join(', ')})`).run(...PRESENCE_ACTIONS).changes);
  }
  /**
   * What the record says a member did, and what it says was done to them (their id is the target,
   * or one part of it: `<desk>:<member>`, `<member>:<role>`). Newest first, `limit` at most.
   */
  auditAbout(memberId: string, limit: number): AuditRow[] {
    // `instr` narrows, the exact look at the parts decides: an id may be the beginning of another one.
    const rows = this.sql.prepare('SELECT * FROM audit WHERE actor_id = ? OR instr(target, ?) > 0 ORDER BY id DESC').iterate(memberId, memberId) as Iterable<AuditRow>;
    const out: AuditRow[] = [];
    for (const r of rows) {
      if (r.actor_id !== memberId && !r.target.split(':').includes(memberId)) continue;
      out.push(r);
      if (out.length >= limit) break;
    }
    return out;
  }
  /**
   * Removes what is older than `olderThan`, and of the rest the oldest beyond `maxRows`. Lines
   * without an actor (nobody of the office caused them) are counted apart, against `maxAnonymous`:
   * however many of those there are, they never push out a line that says what someone did.
   * Returns how many went.
   */
  pruneAudit(olderThan: number, maxRows: number, maxAnonymous: number): number {
    const old = this.sql.prepare('DELETE FROM audit WHERE at < ?').run(olderThan).changes;
    const beyond = (who: string, keep: number) => this.sql.prepare(`DELETE FROM audit WHERE ${who} AND id <= (SELECT id FROM audit WHERE ${who} ORDER BY id DESC LIMIT 1 OFFSET ?)`).run(keep).changes;
    return Number(old) + Number(beyond("actor_id = ''", maxAnonymous)) + Number(beyond("actor_id != ''", maxRows));
  }
}
