/**
 * The people of the tenant, read from its directory in Microsoft Entra ID (docs/architecture, "Everyone of the
 * tenant in the office"), so that everyone has a place in the office before they first come: in the
 * people list under "not in", with their Teams presence and where Aya says they work, with a look
 * of their own, and a way to write to them in Teams.
 *
 * Read as the application, with the application permission User.Read.All: on start (after a short
 * wait), every few hours, and when an owner asks. Only people count: accounts that are switched on,
 * members of the tenant (no guests of other organisations), with at least one licence (rooms,
 * equipment and shared mailboxes have none, nor do most service accounts).
 *
 * What a reading does, all in one step of the database:
 *   - someone listed who has an account (signed in before, or brought in by an earlier reading):
 *     their name and address from Microsoft are renewed. A name they chose themselves stays.
 *   - someone listed whose address a desk of the floor plan names: that desk becomes theirs.
 *   - anyone else listed: a new member, keyed by tenant and object id, with a look drawn from the
 *     object id. Their first sign-in finds this membership (auth.ts, by the object id).
 *   - someone no longer listed (left, switched off): who never came loses their place; who has been
 *     in the office keeps it, and owners see that the directory no longer lists them.
 *   - a person an owner removed, or who removed themselves, is not brought back.
 * A reading that lists nobody, or would take away more than half of those listed before, changes
 * what it can and takes nothing away: a directory does not empty itself overnight. The record gets
 * one line per reading, with counts only.
 */
import { readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import type { Config } from './config.ts';
import { applyPendingAvatar } from './avatars.ts';
import { hasJoined, type Db, type UserRow } from './db.ts';
import { withoutLinks } from './meeting-events.ts';
import type { SpaceRuntime } from './runtime.ts';

/** A person as the directory lists them, after the filter. `email`: the sign-in name, as a sign-in gives it (auth.ts). */
export interface DirectoryPerson { id: string; name: string; email: string; mail: string; given?: string; surname?: string }

/** Why a reading did not happen, or did not take anything away. */
export type DirectoryProblem = 'not_allowed' | 'throttled' | 'failed' | 'network' | 'empty' | 'too_many_gone' | 'partial' | 'backup_failed';

export interface DirectoryResult {
  at: number;
  /** Whether the directory was read. */
  ok: boolean;
  problem: DirectoryProblem | null;
  /** People the directory lists (after the filter, without those left out). */
  listed: number;
  /** New members. */
  added: number;
  /** Desks of the floor plan that became someone's of the directory. */
  claimed: number;
  /** Members whose name or address from Microsoft changed. */
  renamed: number;
  /** Members who have been in the office and are no longer listed. */
  gone: number;
  /** Members who never came and are no longer listed: their place went. */
  removed: number;
  /** Listed people an owner removed (or who left): not brought back. */
  leftOut: number;
  /** Members of the directory who never came, given the desk of the floor plan that was theirs (its placeholder goes). */
  merged?: number;
  /** A Probelauf only, for owners: the names of the desks of the floor plan the reading would leave to nobody. Never stored or logged. */
  unclaimed?: string[];
  /** A Probelauf only, for owners: which placeholder of a desk would go to whom (`claim`: a new member takes it over; `merge`: a place made before gets its desk). Never stored or logged. */
  pairs?: { placeholder: string; person: string; kind: 'claim' | 'merge' }[];
}

/** How long the copies of the database made before a change (directory, floor plan) are kept. */
export const COPIES_KEPT_DAYS = 30;

/**
 * Deletes the copies of the database made before the first reading of the directory and before a
 * change of the floor plan (`<db>.before-directory-…`, `<db>.before-layout-…`) once they are older
 * than COPIES_KEPT_DAYS. Returns how many went. Never throws: a copy left is no harm.
 */
export function pruneCopies(dbPath: string, now = Date.now()): number {
  if (dbPath === ':memory:') return 0;
  let n = 0;
  try {
    const dir = dirname(dbPath), name = basename(dbPath);
    for (const f of readdirSync(dir)) {
      if (!f.startsWith(`${name}.before-directory-`) && !f.startsWith(`${name}.before-layout-`)) continue;
      try {
        const path = join(dir, f);
        if (now - statSync(path).mtimeMs > COPIES_KEPT_DAYS * 86400_000) { rmSync(path, { force: true }); n++; }
      } catch { /* the next start tries again */ }
    }
  } catch { /* no folder to read */ }
  return n;
}

/** The fields a reading asks for: nothing beyond who someone is and whether they count. */
const SELECT = 'id,displayName,givenName,surname,userPrincipalName,mail,accountEnabled,userType,assignedLicenses';
/** At most this many pages of 999 people: a tenant larger than that is not what this office is for. */
const MAX_PAGES = 60;
const SETTING = 'directory.last';
/** Set once the database was copied before the first reading that changed it (`backupTo`). */
const BACKED_UP = 'directory.backedUp';
/** The object ids (lowercased) the first reading listed: who may get a desk named by a first name (`pairSeeds`). */
const FIRST_LISTED = 'directory.firstListed';

/** A name as two lists may write it differently: composed, any case, ß as ss and ä, ö, ü as ae, oe, ue, single spaces. */
export const nameKey = (name: string): string => name.normalize('NFC').toLocaleLowerCase('de')
  .replace(/ß/g, 'ss').replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/\s+/g, ' ').trim();

/**
 * Which desk of the floor plan without an address is whose (docs/architecture, "Everyone of the tenant in the
 * office"): by name, as the floor plan names it, often a first name only. First the desks whose
 * name is a person's whole name (display name, or given name and surname); then the rest, whose
 * words begin a person's name ("Robin" for "Robin Meyer", "Anna Louise" for "Anna
 * Louise Abc"; the given name alone counts too). A pair only where the desk fits exactly one
 * listed person and that person exactly one of the desks still open: "Emil" with two Emils
 * is nobody's. A name that only begins someone's pairs only for people in `beginsFor` (by object id,
 * lowercased; everyone without it): those the first reading listed, who were there when the floor
 * plan was named. Everyone listed still counts for whether a desk fits one person only. Returns
 * desk (user id of the seed) to person (object id).
 */
export function pairSeeds(seeds: readonly { id: string; name: string }[], people: readonly DirectoryPerson[], beginsFor?: ReadonlySet<string>): Map<string, string> {
  const words = (s: string) => (nameKey(s) ? nameKey(s).split(' ') : []);
  const whole = (p: DirectoryPerson) => [p.name, p.given && p.surname ? `${p.given} ${p.surname}` : ''].filter(Boolean).map(nameKey);
  const begins = (seed: string[], name: string[]) => seed.length > 0 && seed.length <= name.length && seed.every((w, i) => w === name[i]);
  const pairs = new Map<string, string>(), paired = new Set<string>();
  const pass = (fits: (seed: { id: string; name: string }, p: DirectoryPerson) => boolean, may: (p: DirectoryPerson) => boolean = () => true) => {
    const open = seeds.filter(s => !pairs.has(s.id));
    const found = new Map(open.map(s => [s.id, people.filter(p => fits(s, p))]));
    for (const s of open) {
      const ps = found.get(s.id)!;
      if (ps.length !== 1 || paired.has(ps[0].id) || !may(ps[0])) continue;
      if (open.filter(o => found.get(o.id)!.includes(ps[0])).length !== 1) continue;
      pairs.set(s.id, ps[0].id); paired.add(ps[0].id);
    }
  };
  pass((s, p) => !!nameKey(s.name) && whole(p).includes(nameKey(s.name)));
  pass((s, p) => [p.name, p.given && p.surname ? `${p.given} ${p.surname}` : '', p.given ?? ''].some(n => !!n && begins(words(s.name), words(n))),
    p => !beginsFor || beginsFor.has(p.id.toLowerCase()));
  return pairs;
}

/** Thrown inside the step of the database of a Probelauf, so that nothing of it is kept. */
class DryRun extends Error { constructor(readonly result: DirectoryResult) { super('dry run'); } }

/** Whether an entry of the directory is a person who counts (see the head of the file). */
export function isPerson(u: any): boolean {
  const upn = typeof u?.userPrincipalName === 'string' ? u.userPrincipalName : '';
  return typeof u?.id === 'string' && !!u.id && u.accountEnabled === true && u.userType === 'Member'
    && Array.isArray(u.assignedLicenses) && u.assignedLicenses.length > 0 && !!upn && !upn.includes('#EXT#');
}

/** An entry of the directory as the office keeps it: trimmed and cut like the claims of a sign-in. */
export function personOf(u: any): DirectoryPerson {
  const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const email = text(u.userPrincipalName).slice(0, 320);
  const given = text(u.givenName).slice(0, 120), surname = text(u.surname).slice(0, 120);
  return { id: u.id, name: (text(u.displayName) || email.split('@')[0]).slice(0, 120), email, mail: text(u.mail).toLowerCase().slice(0, 320), ...(given ? { given } : {}), ...(surname ? { surname } : {}) };
}

/** More people than this added by one later reading (and more than a fifth of those listed) are an import, not new colleagues. */
export const IMPORT_AT_ONCE = 10;

export class DirectorySync {
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<DirectoryResult> | null = null;
  private stopped = false;

  constructor(private o: {
    db: Db; config: Config; runtime: SpaceRuntime;
    token: (scope: string) => Promise<string | null>;
    /** One line of the server log. */
    log: (action: string, fields: Record<string, unknown>) => void;
    /** One line of the record. `actorId`: the owner who asked; '' for a reading on its own. */
    audit: (actorId: string, fields: Record<string, number | boolean | string>) => void;
    /**
     * The members an import brought in, people who were in the organisation before (the welcome
     * balloons of busy.ts take them as known, their first sign-in is no new colleague). See `apply`.
     */
    imported?: (memberIds: string[]) => void;
    /** Where the database is copied before the first reading that changes it; none for a database in memory. */
    backupTo?: string;
  }) {}

  get settings() { return this.o.config.directory!; }

  start(): void {
    const next = (ms: number) => {
      if (this.stopped) return;
      this.timer = setTimeout(() => { void this.run('').finally(() => next(this.settings.everyMs)); }, ms);
      this.timer.unref();
    };
    next(this.settings.startDelayMs);
  }
  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    await this.running?.catch(() => {});
  }

  /** What the last reading found, kept over a restart. Null before the first. */
  last(): DirectoryResult | null {
    const row = this.o.db.sql.prepare('SELECT value FROM settings WHERE key = ?').get(SETTING) as { value: string } | undefined;
    try { return row ? JSON.parse(row.value) as DirectoryResult : null; } catch { return null; }
  }

  /** Reads the directory now, one reading at a time: a second ask while one runs gets that one. Never rejects. */
  run(actorId: string): Promise<DirectoryResult> {
    this.running ??= this.readAndApply(actorId).finally(() => { this.running = null; });
    return this.running;
  }

  /**
   * A Probelauf: reads the directory and says what a reading would do (new, desks claimed, renamed,
   * gone, removed), changing nothing, writing nothing down but the server log. Never rejects.
   */
  async tryOut(): Promise<DirectoryResult> {
    const empty = { added: 0, claimed: 0, renamed: 0, gone: 0, removed: 0, leftOut: 0, listed: 0 };
    await this.running?.catch(() => {});
    const read = await this.read();
    let result: DirectoryResult;
    if ('problem' in read) result = { at: Date.now(), ok: false, problem: read.problem, ...empty };
    else {
      try { result = this.apply(read.people, { dryRun: true }); } catch (err) {
        this.o.log('directory.failed', { detail: withoutLinks(String((err as Error)?.message ?? err)).slice(0, 200) });
        result = { at: Date.now(), ok: false, problem: 'failed', ...empty };
      }
    }
    const { at: _at, unclaimed, pairs: _pairs, ...counts } = result;
    this.o.log('directory.tryOut', { ...counts, unclaimed: unclaimed?.length ?? 0 });
    return result;
  }

  /**
   * Before the first reading that changes this database, a copy of it next to itself
   * (`VACUUM INTO`, as layout-migration.ts does): what was there before can be put back by hand.
   * Written under a name of its own and named only once whole. False when it could not be made.
   */
  private backUpOnce(): boolean {
    const { db } = this.o, to = this.o.backupTo;
    if (!to || db.setting(BACKED_UP)) return true;
    try {
      const unfinished = `${to}.tmp`;
      rmSync(unfinished, { force: true });
      db.sql.prepare('VACUUM INTO ?').run(unfinished);
      renameSync(unfinished, to);
      db.setSetting(BACKED_UP, String(Date.now()));
      this.o.log('directory.backup', { ok: true });
      return true;
    } catch (err) {
      this.o.log('directory.backup', { ok: false, detail: withoutLinks(String((err as Error)?.message ?? err)).slice(0, 200) });
      return false;
    }
  }

  private async readAndApply(actorId: string): Promise<DirectoryResult> {
    const empty = { added: 0, claimed: 0, renamed: 0, gone: 0, removed: 0, leftOut: 0, listed: 0 };
    let result: DirectoryResult;
    const read = await this.read();
    if (this.stopped) return { at: Date.now(), ok: false, problem: 'failed', ...empty };
    if ('problem' in read) result = { at: Date.now(), ok: false, problem: read.problem, ...empty };
    else if (!this.backUpOnce()) result = { at: Date.now(), ok: false, problem: 'backup_failed', ...empty };
    else {
      try { result = this.apply(read.people); } catch (err) {
        this.o.log('directory.failed', { detail: withoutLinks(String((err as Error)?.message ?? err)).slice(0, 200) });
        result = { at: Date.now(), ok: false, problem: 'failed', ...empty };
      }
    }
    try { this.o.db.sql.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(SETTING, JSON.stringify(result)); } catch { /* shown again next time */ }
    const { at: _at, unclaimed: _names, pairs: _pairs, ...counts } = result;
    this.o.log('directory.read', counts);
    try { this.o.audit(actorId, { ...counts, problem: counts.problem ?? '' }); } catch { /* the log has it */ }
    return result;
  }

  /** Every person of the directory, page by page, or why not. Links to further pages are followed only to Graph itself. */
  private async read(): Promise<{ people: DirectoryPerson[] } | { problem: DirectoryProblem }> {
    const base = this.settings.graphUrl, origin = new URL(base).origin;
    const token = await this.o.token(`${origin}/.default`);
    if (!token) { this.o.log('directory.refused', { status: 0, detail: 'no token as the application' }); return { problem: 'not_allowed' }; }
    const people: DirectoryPerson[] = [];
    let url: string | null = `${base}/users?$select=${SELECT}&$top=999`;
    for (let page = 0; url && page < MAX_PAGES; page++) {
      let status = 0, json: any = null;
      try {
        const res = await fetch(url, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20000) });
        status = res.status;
        const text = await res.text();
        try { json = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
      } catch (err) {
        this.o.log('directory.failed', { status: 0, detail: withoutLinks(String((err as Error)?.message ?? err)).slice(0, 200) });
        return { problem: 'network' };
      }
      if (status !== 200 || !Array.isArray(json?.value)) {
        const said = { status, code: withoutLinks(String(json?.error?.code ?? '')).slice(0, 100), detail: withoutLinks(String(json?.error?.message ?? '')).slice(0, 200) };
        this.o.log(status === 401 || status === 403 ? 'directory.refused' : 'directory.failed', said);
        return { problem: status === 401 || status === 403 ? 'not_allowed' : status === 429 ? 'throttled' : 'failed' };
      }
      for (const u of json.value) if (isPerson(u)) people.push(personOf(u));
      const next = typeof json['@odata.nextLink'] === 'string' ? json['@odata.nextLink'] : null;
      if (next && !next.startsWith(`${origin}/`)) {
        // A part of a list is no list: those not on it would count as gone.
        this.o.log('directory.failed', { status, detail: 'a link to the next page that does not lead to Graph' });
        return { problem: 'partial' };
      }
      url = next;
    }
    if (url) { this.o.log('directory.failed', { status: 200, detail: `more than ${MAX_PAGES} pages` }); return { problem: 'partial' }; }
    return { people };
  }

  /** Puts what was read into the office (see the head of the file). */
  apply(listedAll: readonly DirectoryPerson[], options: { dryRun?: boolean } = {}): DirectoryResult {
    const { db, runtime } = this.o, tenant = this.o.config.entra!.tenantId;
    const result: DirectoryResult = { at: Date.now(), ok: true, problem: null, listed: 0, added: 0, claimed: 0, renamed: 0, gone: 0, removed: 0, leftOut: 0, merged: 0 };
    const leftOut = db.directoryLeftOut(tenant);
    const seen = new Set<string>(), changed: string[] = [], drop: string[] = [], created: string[] = [];
    let initial = false;
    // The same object id twice (a page boundary that moved) counts once.
    const listed = listedAll.filter(p => { const k = p.id.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
    // The desks of the floor plan nobody has taken yet, to be matched like a first sign-in does (auth.ts,
    // db.findSeed): by an address (the sign-in name or the mail address), else, for a desk that has no
    // address, by the name, where that name is one desk's and one listed person's only.
    const seeds = db.sql.prepare("SELECT * FROM users WHERE provider = 'seed'").all() as unknown as UserRow[];
    const seedByEmail = new Map<string, UserRow>(), byId = new Map(seeds.map(s => [s.id, s]));
    for (const s of seeds) if (s.email && !seedByEmail.has(s.email.toLowerCase())) seedByEmail.set(s.email.toLowerCase(), s);
    // Who the first reading listed: this one, if there was none before; else as kept, or, for an office
    // that read its directory before this was kept, the people of the directory made by then (the
    // first reading runs right after the copy of the database, `backedUp`).
    const firstListed = ((): Set<string> => {
      try { const kept = db.setting(FIRST_LISTED); if (kept) return new Set(JSON.parse(kept) as string[]); } catch { /* made again */ }
      const known = db.directoryUsers(tenant);
      if (!known.length) return new Set(listed.map(p => p.id.toLowerCase()));
      const by = Number(db.setting(BACKED_UP) ?? 0);
      const at = (u: UserRow) => (db.sql.prepare('SELECT created_at FROM users WHERE id = ?').get(u.id) as { created_at: number }).created_at;
      return new Set(known.filter(u => !by || at(u) <= by + 10 * 60_000).map(u => u.subject.toLowerCase()));
    })();
    const seedOfPerson = new Map<string, UserRow>();
    for (const [seedId, oid] of pairSeeds(seeds.filter(s => !s.email), listed, firstListed)) seedOfPerson.set(oid, byId.get(seedId)!);
    const pairs: NonNullable<DirectoryResult['pairs']> = [];
    const taken = new Set<string>();
    const seedFor = (p: DirectoryPerson): UserRow | undefined => {
      const free = (s: UserRow | undefined) => (s && !taken.has(s.id) ? s : undefined);
      return free(seedByEmail.get(p.email.toLowerCase())) ?? (p.mail ? free(seedByEmail.get(p.mail)) : undefined) ?? free(seedOfPerson.get(p.id));
    };
    /** Placeholders of desks whose desk went to the member of the directory it was for (merged): they go after the step. */
    const placeholders: string[] = [];
    try {
    db.tx(() => {
      // (A step of its own, left early where nothing may be taken away; a Probelauf is undone after it either way.)
      (() => {
      const known = db.directoryUsers(tenant);
      const prior = known.filter(u => u.directory === 1);
      // The first reading of a directory, and the office has never read it: everyone it lists was in the organisation before.
      initial = known.length === 0;
      if (!db.setting(FIRST_LISTED) && listed.length) db.setSetting(FIRST_LISTED, JSON.stringify([...firstListed]));
      for (const p of listed) {
        let user = db.findUser('entra', tenant, p.id);
        if (!user && leftOut.has(p.id.toLowerCase())) { result.leftOut++; continue; }
        result.listed++;
        if (user) {
          if (user.name !== p.name || user.email !== p.email) { db.updateUserProfile(user.id, p.email, p.name); result.renamed++; }
          // Made by an earlier reading while the desk meant for them still has its placeholder: the desk
          // becomes theirs and the placeholder goes. Only for someone who never came and has no desk.
          const mine = !hasJoined(user) && !user.from_seed ? db.membershipOfUser(user.id) : undefined;
          const seed = mine && mine.desk_area_id == null ? seedFor(p) : undefined;
          const spot = seed ? db.membershipOfUser(seed.id) : undefined;
          // Only where there is a desk to move.
          if (mine && seed && spot && spot.desk_area_id != null) {
            pairs.push({ placeholder: seed.name, person: p.name, kind: 'merge' });
            taken.add(seed.id);
            db.sql.prepare('UPDATE memberships SET desk_area_id = NULL WHERE id = ?').run(spot.id);
            db.sql.prepare('UPDATE memberships SET desk_area_id = ?, last_x = coalesce(last_x, ?), last_y = coalesce(last_y, ?), last_dir = CASE WHEN last_x IS NULL THEN ? ELSE last_dir END WHERE id = ?')
              .run(spot.desk_area_id, spot.last_x, spot.last_y, spot.last_dir, mine.id);
            db.sql.prepare('UPDATE users SET from_seed = 1 WHERE id = ?').run(user.id);
            placeholders.push(spot.id);
            result.merged!++;
          }
        } else {
          const seed = seedFor(p);
          if (seed) { pairs.push({ placeholder: seed.name, person: p.name, kind: 'claim' }); taken.add(seed.id); db.claimSeed(seed.id, { provider: 'entra', tenant_id: tenant, subject: p.id, email: p.email, name: p.name }); user = db.getUser(seed.id)!; result.claimed++; }
          else { user = db.createUser({ provider: 'entra', tenant_id: tenant, subject: p.id, email: p.email, name: p.name }); result.added++; }
        }
        if (p.mail && p.mail !== p.email.toLowerCase() && !user.mail) db.setMail(user.id, p.mail);
        if (user.directory !== 1) db.setDirectoryState(user.id, 1);
        let membership = db.membershipOfUser(user.id);
        if (!membership) {
          membership = db.createMembership(user.id, 'member', null, true, p.id);
          applyPendingAvatar(db, membership.id);
          created.push(membership.id);
        }
        changed.push(membership.id);
      }
      // Who the directory listed before and lists no longer.
      const before = prior.filter(u => !seen.has(u.subject.toLowerCase()));
      if (!result.listed) { result.problem = 'empty'; return; }
      if (before.length > Math.max(5, Math.floor(prior.length / 2))) { result.problem = 'too_many_gone'; return; }
      // Nothing is kept about someone left out whom the directory no longer lists.
      db.forgetLeftOut(tenant, seen);
      for (const u of before) {
        const membership = db.membershipOfUser(u.id);
        // Only a place made by the directory itself goes: never a desk, never a desk of the floor plan taken over.
        if (!hasJoined(u) && membership && membership.desk_area_id == null && !u.from_seed) { drop.push(membership.id); result.removed++; continue; }
        db.setDirectoryState(u.id, 2);
        if (membership) changed.push(membership.id);
        result.gone++;
      }
      })();
      if (options.dryRun) throw new DryRun({ ...result, pairs, unclaimed: seeds.filter(s => !taken.has(s.id)).map(s => s.name).sort((a, b) => a.localeCompare(b, 'de')) });
    });
    } catch (err) {
      if (err instanceof DryRun) return err.result;
      throw err;
    }
    // The placeholders of merged desks go first, so that the pages see the desk freed and then taken.
    for (const id of placeholders) {
      try { runtime.dropFromDirectory(id); } catch (err) { this.o.log('directory.failed', { detail: withoutLinks(String((err as Error)?.message ?? err)).slice(0, 200) }); }
    }
    runtime.fromDirectory(changed);
    // New colleagues are those a later reading finds, a few at a time. The first reading, or one that
    // brings in many at once (the directory read again after a long pause, a licence given to a whole
    // department), imports people who were there before: no welcome for them at their first sign-in.
    if (created.length && (initial || created.length > Math.max(IMPORT_AT_ONCE, Math.floor(result.listed / 5)))) this.o.imported?.(created);
    for (const id of drop) {
      try { runtime.dropFromDirectory(id); } catch (err) { result.removed--; this.o.log('directory.failed', { detail: withoutLinks(String((err as Error)?.message ?? err)).slice(0, 200) }); }
    }
    return result;
  }
}
