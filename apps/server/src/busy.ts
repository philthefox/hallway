/**
 * The busy office (docs/architecture/06-aya-busy-office.md): what happens in the company, read from Aya, shown in
 * the building. A deal won strikes the gong, a lead drops into the mailbox, a new organisation of
 * Aya launches a rocket, a sign-up rings the bell at the reception, and every one of them is a
 * line on the Flurfunk ticker.
 *
 * Three parts:
 * - **Feeds** read Aya on top of the connections of aya.ts (one per organisation, its key kept
 *   there). Each connection has a mapping per feed (`busy.feeds.<connection>`): the workspace and
 *   list, how news is told (busy-feeds.ts), made from a preset for the two organisations the office
 *   knows. A feed is read only while the master switch of Aya, its connection, its mapping and at
 *   least one feature that needs it are on: otherwise nothing is asked of Aya at all.
 * - **Change detection**: what the office knows of each record (`busy_known`) and how far it read
 *   (`busy.cursor.<connection>.<feed>`), so a thing is news once. The first read after a feed is
 *   switched on is the baseline: it is taken as it is, nothing is announced.
 * - **The event bus**: `emit(line)` puts a line on the ticker (`busy.ticker`, today's 20) and sends
 *   it to every member as `{ kind: 'busy', line }`. Anything in the office may emit, also features
 *   of other branches (darts, birthdays…): see the docs/architecture, "The busy office". Guests get nothing.
 *
 * Every feature has an office-wide switch `busy.switch.<feature>`, on unless an owner switched it
 * off ("everything on by default", once Aya is on). The record `busy/main` (shared/busy.ts) is
 * what pages draw from.
 */
import { randomBytes } from 'node:crypto';
import {
  ALSO_READS, BUSY_BUGS_LISTED, BUSY_FEATURES, BUSY_FEEDS, BUSY_LIST_MAX, FEED_OF, FEEDLESS, TICKER_KEEP, ayaWebOrigin, emptyBusy,
  type BusyFeature, type BusyFeed, type BusyIcon, type BusyItem, type BusyLine, type BusyRecord, type BusySprint, type BusyStage,
} from '@vo/shared';
import { AyaError, dayIn, type AyaClient, type AyaConnection, type AyaProblem, type AyaQuery, type AyaRecord } from './aya.ts';
import {
  BUSY_BUDGET, BUSY_HOT_MS, Budget, FEED_PRESETS, FEED_TIER, TIER_FACTOR, changedQuery, createdQuery, detect, detectSnapshot, filled,
  inOfficeHours, ownPart, withPresets, type SavedMappings, mappingReady, openQuery, probeQuery, readMapping, readRecord, snapshotQuery, snapshotDeltaQuery, byIdsQuery, column, startOfDay,
  type FeedEvent, type FeedMapping, type FilterValues, type Known, type ReadRecord, type SnapshotEvent,
} from './busy-feeds.ts';
import {
  birthdayOn, dartsLeaders, lifePerson, newInTeam, pickOkr, reachedGoal, rose, sprintBoard, sprintMilestone, streakStage, teamStreak, WELCOME_DAYS,
  type LifePerson,
} from './busy-life.ts';

export const BUSY_KEYS = {
  switchOf: (name: string) => `busy.switch.${name}`,
  feedsOf: (conn: string) => `busy.feeds.${conn}`,
  cursorOf: (conn: string, feed: string) => `busy.cursor.${conn}.${feed}`,
  ticker: 'busy.ticker',
  /** Members who chose not to show their birthday in the office (Settings, "Show my birthday in the office"): a list of ids, no dates. */
  birthdayHidden: 'busy.birthday.hidden',
  /** Whom the ticker was told about today: `{ day, ids }` per kind (birthdays, welcomes), ids only. */
  told: (kind: string) => `busy.told.${kind}`,
  /** Memberships the office knows (all at its first look, then each new one at its first sign-in), and since when the newest are new: `{ seen: ids, fresh: { id: ms } }`. */
  joined: 'busy.joined',
  /** The stage of the team's plant last announced. */
  streak: 'busy.streak',
  /** Whom the ticker welcomed, and when: `{ id: ms }`. A welcome is said once per person, not on each of their first days. */
  welcomed: 'busy.welcomed',
} as const;
/** A member of the office as the busy office needs them: to find an assignee or a person of Aya by address, and whether they ever signed in. */
export interface BusyMember { id: string; name: string; emails: string[]; lastSeen: number }
/** Snapshot feeds that are a whole list (read page after page, a record missing has left it); the others are the first few by their order. */
const WHOLE_LISTS: readonly BusyFeed[] = ['bugs', 'tasks', 'people', 'okr'];
/** How long a record that is no open stage is remembered after it was last seen. */
const KEEP_MS = 2 * 24 * 3_600_000;
/** The wait between two tests of a mapping, for the whole office (each asks Aya once). */
export const BUSY_TEST_GAP_MS = 5000;
/** At most this many pages per read: a read is of a few minutes, or of one list of open deals. */
const MAX_PAGES = 5;
/** Pages a daily full read of a long list may take (deltaDaily: the tickets of a monthly sprint, some 900). */
const MAX_DAILY_PAGES = 10;
/** Lines one read of a list may make: a list that suddenly changes a lot is not a flood on the ticker. */
const MAX_LINES_PER_READ = 5;
/** Known records from which a sudden empty answer is taken as suspect (access lost, a wrong workspace), not as all of them gone. */
const SUSPECT_EMPTY_FROM = 3;
/** How long a feed waits after Aya refused it for good (401, 403, 404); a change of the settings ends the wait. */
const LASTING_MS = 6 * 3_600_000;
const RETRY_MS = [2000, 8000];

export interface BusyStore {
  setting(key: string): string | undefined;
  setSetting(key: string, value: string): void;
  deleteSetting(key: string): void;
  settingsWith(prefix: string): { key: string; value: string }[];
  busyKnown(conn: string, feed: string): { record_id: string; state: string; item: string; since: number; event_at: number }[];
  busyRecent(since: number): { conn: string; feed: string; record_id: string; state: string; item: string; since: number; event_at: number }[];
  busyKeep(conn: string, feed: string, rows: { id: string; state: string; item: string; since: number; eventAt: number }[], forget: string[], at: number, reset?: boolean): void;
  busyForget(conn: string, feed: string | null): void;
  busyPrune(before: number, keepOpen: (conn: string, feed: string, state: string) => boolean): number;
}
/** What the busy office needs of aya.ts. */
export interface BusyAya {
  readonly enabled: boolean;
  connections(): AyaConnection[];
  reader(id: string): AyaClient | null;
}
export interface BusyDeps {
  store: BusyStore;
  aya: BusyAya;
  /** Hands the record every member's page draws from to the runtime; null takes it away. */
  publish: (record: BusyRecord | null) => void;
  /** Sends a line to every member (never a guest). */
  send: (line: BusyLine) => void;
  log: (action: string, fields: Record<string, unknown>) => void;
  /** The members of the office (not guests, not blocked): to place a beetle at its assignee's desk, a cake at a desk. */
  members?: () => BusyMember[];
  timeZone: string;
  /** The hot interval (3 minutes); warm and cold are multiples of it (busy-feeds.ts, TIER_FACTOR). */
  hotMs?: number;
  /** When Aya is read: `always`, or days and hours like `1-5 07-20` (the default). */
  hours?: string;
  /** Requests per connection and hour. */
  budget?: number;
  testGapMs?: number;
  /** Waits before a request is tried again (a timeout, a network error, 5xx; never 429): each try counts against the budget. */
  retryMs?: number[];
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  newId?: () => string;
}

/** How the last read of a feed went, for the owners. Numbers and codes only. */
export interface FeedSyncState { at: number | null; ok: boolean; baseline: boolean; problem: AyaProblem | 'budget' | 'suspect_empty' | null; status: number; records: number; events: number }
interface Cursor { sig: string; baselineAt: number; last: number; fullAt: number }
/** What "test mapping" says: whether one record could be read, and what it is called. */
export interface FeedTestResult { ok: boolean; problem: AyaProblem | 'mapping_incomplete' | 'budget' | null; status: number; records: number; sample: { title: string; status?: string } | null }

class BudgetSpent extends Error {}
/** The name of a thing in the English sentence of a line: "Individual" for a private person. */
const nameOf = (it: BusyItem): string => it.title || 'Individual';

/** The icon, feature and kind of a line for each event of a feed. */
const LINE_OF: Partial<Record<BusyFeed, { icon: BusyIcon; feature: BusyFeature }>> = {
  deals: { icon: 'deal', feature: 'gong' }, leads: { icon: 'lead', feature: 'mailbox' }, campaigns: { icon: 'campaign', feature: 'planes' },
  orgs: { icon: 'org', feature: 'rocket' }, signups: { icon: 'signup', feature: 'bell' },
};

export class BusyOffice {
  private timer: NodeJS.Timeout | null = null;
  private now: () => number;
  private hotMs: number;
  private budget: Budget;
  private running = new Set<string>();
  /** After a read failed, not again before this (ms), per connection and feed. */
  private retryAt = new Map<string, number>();
  /** Failures in a row per connection and feed: the wait doubles with each. */
  private fails = new Map<string, number>();
  private states = new Map<string, FeedSyncState>();
  private spentWarned = new Map<string, number>();
  private testedAt = -Infinity;
  private day = 0;
  /** The members of Aya per connection, from the feed `people`: in memory only (a birthday never reaches the database). */
  private people = new Map<string, LifePerson[]>();
  /** Feeds to read at the next look, whatever their tier (the leaderboard after a match). */
  private dueNow = new Set<string>();

  constructor(private d: BusyDeps) {
    this.now = d.now ?? Date.now;
    this.hotMs = d.hotMs ?? BUSY_HOT_MS;
    this.budget = new Budget(d.budget ?? BUSY_BUDGET, this.now);
  }

  // ---- switches and mappings ----

  /** An office-wide switch of the busy office, by feature: on unless an owner switched it off. Also for features of other branches. */
  switchOn(name: string): boolean { return this.d.store.setting(BUSY_KEYS.switchOf(name)) !== '0'; }
  switches(): Record<BusyFeature, boolean> { return Object.fromEntries(BUSY_FEATURES.map(f => [f, this.switchOn(f)])) as Record<BusyFeature, boolean>; }
  /** Returns whether it changed. */
  setSwitch(name: BusyFeature, on: boolean): boolean {
    if (this.switchOn(name) === on) return false;
    this.d.store.setSetting(BUSY_KEYS.switchOf(name), on ? '1' : '0');
    return true;
  }

  /**
   * The mappings of a connection: its preset (or a blank one) with what an owner changed on top.
   * Saved is only what differs from the preset, per feed an owner edited: a fix of a preset (the
   * leads named by their company) reaches every connection, also one whose feed was edited, in every
   * field the owner left alone. A feed nobody edited follows the presets of its organisation.
   */
  mappings(c: AyaConnection): Record<BusyFeed, FeedMapping> { return withPresets(this.savedMappings(c), c.orgId); }
  private savedMappings(c: AyaConnection): SavedMappings {
    try { const raw = this.d.store.setting(BUSY_KEYS.feedsOf(c.id)); const v = raw ? JSON.parse(raw) : null; return v && typeof v === 'object' ? v : {}; } catch { return {}; }
  }
  /** Changes the mapping of one feed of a connection, and saves only that feed. The changed fields, or the code of what is wrong. */
  setMapping(connId: string, feed: BusyFeed, body: unknown): { changed: Record<string, unknown> } | string {
    const c = this.d.aya.connections().find(x => x.id === connId);
    if (!c) return 'not_found';
    const before = this.mappings(c)[feed];
    const next = readMapping(body, before);
    if (typeof next === 'string') return next;
    const changed: Record<string, unknown> = {};
    for (const k of Object.keys(next) as (keyof FeedMapping)[]) if (JSON.stringify(next[k]) !== JSON.stringify(before[k])) changed[k] = k === 'labels' ? 'changed' : next[k];
    const saved = this.savedMappings(c);
    saved[feed] = ownPart(next);
    this.d.store.setSetting(BUSY_KEYS.feedsOf(c.id), JSON.stringify(saved));
    return { changed };
  }

  /** The connections that feed a feed now, with their mapping: Aya on, the connection on with a key, the mapping on and complete. */
  private feeding(feed: BusyFeed): { c: AyaConnection; m: FeedMapping }[] {
    if (!this.d.aya.enabled) return [];
    const out: { c: AyaConnection; m: FeedMapping }[] = [];
    for (const c of this.d.aya.connections()) {
      if (!c.enabled) continue;
      const m = this.mappings(c)[feed];
      if (m.on && mappingReady(m) && this.d.aya.reader(c.id)) out.push({ c, m });
    }
    return out;
  }
  /** Whether any feature that reads a feed is switched on. */
  private wanted(feed: BusyFeed): boolean { return BUSY_FEATURES.some(f => (FEED_OF[f] === feed || ALSO_READS[f]?.includes(feed)) && this.switchOn(f)); }
  /** What is read now: the feeds a switched-on feature wants, through each connection that feeds them. */
  private live(): { c: AyaConnection; feed: BusyFeed; m: FeedMapping }[] {
    return BUSY_FEEDS.filter(f => this.wanted(f)).flatMap(feed => this.feeding(feed).map(x => ({ ...x, feed })));
  }
  /** Each feature: switched on and fed. The ticker: switched on and anything to say. */
  liveFeatures(): Record<BusyFeature, boolean> {
    const out = Object.fromEntries(BUSY_FEATURES.map(f => [f, false])) as Record<BusyFeature, boolean>;
    if (!this.d.aya.enabled) return out;
    const fed = new Set(this.live().map(x => x.feed));
    for (const f of BUSY_FEATURES) {
      const feed = FEED_OF[f];
      if (FEEDLESS.includes(f)) out[f] = this.switchOn(f);
      else if (feed) out[f] = this.switchOn(f) && fed.has(feed);
    }
    out.ticker = this.switchOn('ticker') && (Object.values(out).some(Boolean) || this.ticker().length > 0);
    return out;
  }

  // ---- the owners' view ----

  view() {
    const conns = this.d.aya.connections();
    return {
      switches: this.switches(), live: this.liveFeatures(), hours: this.d.hours ?? '1-5 07-20', budget: this.d.budget ?? BUSY_BUDGET,
      presets: FEED_PRESETS.map(p => ({ id: p.id, feed: p.feed, org: p.org, label: p.label, mapping: p.mapping })),
      connections: conns.map(c => ({
        id: c.id, label: c.label, orgId: c.orgId, enabled: c.enabled, requests: this.budget.used(c.id),
        feeds: this.mappings(c),
        sync: Object.fromEntries(BUSY_FEEDS.map(f => [f, this.states.get(`${c.id}/${f}`) ?? null])),
      })),
    };
  }

  // ---- the timer ----

  start(): void {
    this.stop();
    this.day = startOfDay(this.now(), this.d.timeZone);
    const every = Math.max(100, Math.min(this.hotMs, 15_000));
    this.timer = setInterval(() => void this.tick(), every);
    this.timer.unref?.();
    this.settingsChanged();
  }
  stop(): void { if (this.timer) clearInterval(this.timer); this.timer = null; }

  /**
   * After a change of the settings (Aya's or the busy office's): a feed that is no longer read
   * forgets what it knew, so that switching it on again starts with a baseline and floods nothing;
   * connections that are gone lose their mappings; what is read now is read at once.
   */
  settingsChanged(): void {
    const conns = new Set(this.d.aya.connections().map(c => c.id));
    for (const { key } of this.d.store.settingsWith('busy.feeds.')) {
      const id = key.slice('busy.feeds.'.length);
      if (!conns.has(id)) { this.d.store.deleteSetting(key); this.d.store.busyForget(id, null); this.budget.forget(id); }
    }
    const live = new Set(this.live().map(x => `${x.c.id}.${x.feed}`));
    for (const { key } of this.d.store.settingsWith('busy.cursor.')) {
      const rest = key.slice('busy.cursor.'.length), dot = rest.lastIndexOf('.');
      if (live.has(rest)) continue;
      this.d.store.deleteSetting(key);
      this.d.store.busyForget(rest.slice(0, dot), rest.slice(dot + 1));
      this.states.delete(`${rest.slice(0, dot)}/${rest.slice(dot + 1)}`);
    }
    for (const k of [...this.states.keys()]) if (!live.has(k.replace('/', '.'))) this.states.delete(k);
    for (const id of [...this.people.keys()]) if (!live.has(`${id}.people`)) this.people.delete(id);
    // Lines about the things of a connection that is gone go with it: what an organisation no longer shares is not shown.
    // With no connection left, nothing of Aya stays, also not today's lines about members (a birthday, a welcome).
    const lines = this.ticker(), kept = conns.size ? lines.filter(l => !l.item || conns.has(l.item.conn)) : [];
    if (kept.length !== lines.length) this.d.store.setSetting(BUSY_KEYS.ticker, JSON.stringify({ day: startOfDay(this.now(), this.d.timeZone), lines: kept }));
    this.retryAt.clear();
    this.fails.clear();
    this.publish();
    void this.tick();
  }

  /** One look at what is due. Outside office hours only a baseline is read (right after a feed was switched on). */
  async tick(): Promise<void> {
    const t = this.now();
    const day = startOfDay(t, this.d.timeZone);
    if (day !== this.day) {
      this.day = day;
      this.d.store.busyPrune(t - KEEP_MS, (conn, feed, state) => {
        const c = this.d.aya.connections().find(x => x.id === conn);
        const m = c ? this.mappings(c)[feed as BusyFeed] : null;
        return !!m && (m.mode === 'snapshot' || m.openValues.includes(state));
      });
      this.lifeDaily();
      this.publish();
    }
    this.watchJoins();
    const hours = inOfficeHours(t, this.d.timeZone, this.d.hours);
    const runs: Promise<void>[] = [];
    const live = this.live();
    // The people first: an assignee or a birthday needs them; the active sprint before its tasks.
    const order = (f: BusyFeed) => (f === 'people' ? 0 : f === 'sprints' ? 1 : 2);
    const first = live.filter(x => order(x.feed) < 2), rest = live.filter(x => order(x.feed) === 2);
    for (const batch of [first, rest]) {
      for (const { c, feed, m } of batch) {
        const key = `${c.id}/${feed}`;
        if (this.running.has(key) || (this.retryAt.get(key) ?? 0) > t) continue;
        const values = this.filterValues(c, t);
        if (m.mode === 'snapshot' && !filled(m, values)) continue;
        const cur = this.cursor(c.id, feed);
        const tierMs = this.hotMs * TIER_FACTOR[FEED_TIER[feed]], fullMs = this.hotMs * TIER_FACTOR.cold;
        // A feed read for the first time (or with a changed mapping) takes its baseline at once, also outside office hours.
        let why: 'regular' | 'full' | null = null;
        if (!cur || cur.sig !== signature(c, m, values)) why = 'full';
        // The people of Aya live in memory only: after a restart they are read at once, also outside office hours (birthdays, assignees).
        else if (feed === 'people' && !this.people.has(c.id)) why = 'full';
        else if (this.dueNow.has(key)) why = 'regular';
        else if (!hours) why = null;
        else if (m.mode === 'transition' && t - cur.fullAt >= fullMs) why = 'full';
        else if (t - cur.last >= tierMs) why = 'regular';
        if (why) { this.dueNow.delete(key); runs.push(m.mode === 'snapshot' ? this.runSnapshot(c, feed, m, values) : this.run(c, feed, m, why)); }
      }
      if (batch === first) { await Promise.all(runs); runs.length = 0; }
    }
    await Promise.all(runs);
  }

  /** Reads one feed of one connection, and announces what is new. Never throws. */
  private async run(c: AyaConnection, feed: BusyFeed, m: FeedMapping, why: 'regular' | 'full'): Promise<void> {
    const key = `${c.id}/${feed}`;
    const reader = this.d.aya.reader(c.id);
    if (!reader) return;
    this.running.add(key);
    const sig = signature(c, m, {}), cur = this.cursor(c.id, feed);
    const baseline = !cur || cur.sig !== sig;
    const t = this.now();
    let requests = 0;
    const pages = async (q: (offset: number) => AyaQuery): Promise<AyaRecord[]> => {
      const out: AyaRecord[] = [];
      for (let n = 0; n < MAX_PAGES; n++) {
        const query = q(out.length), page = await this.ask(c.id, reader, m, query, () => { requests++; });
        out.push(...page);
        if (page.length < (query.pagination?.limit ?? 100)) return out;
      }
      // More than this is not a list the office should show; better said than cut short without a word.
      throw new AyaError('bad_answer', 0, `more than ${MAX_PAGES} pages`);
    };
    try {
      const place = { web: ayaWebOrigin(c.baseUrl), ...(c.orgId ? { org: c.orgId } : {}) };
      const raw: AyaRecord[] = [];
      const iso = (ms: number) => new Date(ms).toISOString();
      const full = baseline || why === 'full';
      if (m.mode === 'transition') {
        // What changed first (it has the latest state, also of what left the stages), then the whole open list.
        if (!baseline) raw.push(...await pages(o => changedQuery(m, iso(cur!.last - 60_000), o)));
        if (full) raw.push(...await pages(o => openQuery(m, o)));
      } else {
        const sod = startOfDay(t, this.d.timeZone);
        raw.push(...await pages(o => createdQuery(m, iso(baseline ? sod : Math.max(sod, cur!.last - 10 * 60_000)), o)));
      }
      // Changed while Aya answered: the answer is not for what holds now.
      const nowC = this.d.aya.connections().find(x => x.id === c.id);
      if (!nowC || !this.live().some(x => x.c.id === c.id && x.feed === feed) || signature(nowC, this.mappings(nowC)[feed], {}) !== sig) return;
      const read = raw.map(r => readRecord(r, m, feed, c.id, place)).filter((r): r is ReadRecord => !!r);
      const known = baseline ? new Map<string, Known>() : this.known(c.id, feed);
      // Old news is no news: a record from before the last look but one, or from before the office was down for a while.
      const tierMs = this.hotMs * TIER_FACTOR[FEED_TIER[feed]];
      const baselineAt = baseline ? t : Math.max(cur!.baselineAt, t - Math.max(3 * tierMs, 30 * 60_000));
      const found = detect(m, known, read, { baseline, full, baselineAt, now: t });
      this.d.store.busyKeep(c.id, feed, found.keep.map(k => ({ id: k.id, state: k.state, item: JSON.stringify(k.item), since: k.since, eventAt: k.eventAt })), found.forget, t, baseline);
      this.fails.delete(key);
      this.saveCursor(c.id, feed, { sig, baselineAt: baseline ? t : cur!.baselineAt, last: t, fullAt: full ? t : cur!.fullAt });
      this.states.set(key, { at: t, ok: true, baseline, problem: null, status: 0, records: read.length, events: found.events.length });
      this.d.log('busy.sync.ok', { connection: c.id, feed, baseline, records: read.length, events: found.events.length, requests });
      this.announce(feed, m, found.events);
      this.publish();
    } catch (err) {
      this.failed(c, feed, t, baseline, err, requests);
    } finally {
      this.running.delete(key);
    }
  }

  /** A read that failed: when to try again (longer after each failure in a row, hours after a lasting refusal), and a line of the log. */
  private failed(c: AyaConnection, feed: BusyFeed, t: number, baseline: boolean, err: unknown, requests: number): void {
    const key = `${c.id}/${feed}`;
    const spent = err instanceof BudgetSpent;
    const e = spent ? null : err instanceof AyaError ? err : new AyaError('network', 0, String((err as Error)?.message ?? err));
    const tierMs = this.hotMs * TIER_FACTOR[FEED_TIER[feed]], n = (this.fails.get(key) ?? 0) + 1;
    if (!spent) this.fails.set(key, n);
    // A key refused, a list not to be opened or not there: that does not pass by itself. Long, until an owner changes something.
    const lasting = !!e && (e.code === 'unauthorized' || e.code === 'forbidden' || e.code === 'not_found');
    const waitMs = spent ? tierMs : lasting ? LASTING_MS : Math.min(LASTING_MS, tierMs * 2 ** Math.min(n - 1, 6));
    this.retryAt.set(key, t + waitMs);
    this.states.set(key, { at: t, ok: false, baseline, problem: spent ? 'budget' : e!.code, status: e?.status ?? 0, records: 0, events: 0 });
    if (spent) {
      if (t - (this.spentWarned.get(c.id) ?? -Infinity) > 3_600_000) { this.spentWarned.set(c.id, t); this.d.log('busy.budget.spent', { connection: c.id, feed, used: this.budget.used(c.id), budget: this.d.budget ?? BUSY_BUDGET }); }
    } else {
      // The detail is what went wrong, never the key: no message of this module carries it.
      this.d.log('busy.sync.failed', { connection: c.id, feed, problem: e!.code, status: e!.status, detail: e!.message.slice(0, 200), requests, waitMs });
    }
  }

  // ---- the life of the office (round two) ----

  /** What the tokens of a filter stand for now, for one connection: the moment, today's date, the sprint its feed `sprints` found active. */
  private filterValues(c: AyaConnection, t: number): FilterValues {
    const out: FilterValues = { $now: new Date(t).toISOString(), $today: dayIn(this.d.timeZone, t) };
    const sprint = [...this.known(c.id, 'sprints').values()][0];
    if (sprint) out.$activeSprint = sprint.id;
    return out;
  }

  /**
   * Reads a snapshot feed of one connection: the whole list (or its first few), compared with the
   * last read; what is new, gone or moved becomes lines. The people are kept in memory only. Never throws.
   */
  private async runSnapshot(c: AyaConnection, feed: BusyFeed, m: FeedMapping, values: FilterValues): Promise<void> {
    const key = `${c.id}/${feed}`;
    const reader = this.d.aya.reader(c.id);
    if (!reader) return;
    this.running.add(key);
    const sig = signature(c, m, values), cur = this.cursor(c.id, feed);
    // The people have no baseline of their own in the database: they are not kept there.
    const baseline = !cur || cur.sig !== sig;
    const t = this.now();
    let requests = 0;
    // A long list (deltaDaily) is read whole once a day; in between only what changed since the last read, a minute of overlap.
    const today = dayIn(this.d.timeZone, t);
    const delta = m.deltaDaily && !baseline && !!cur && dayIn(this.d.timeZone, cur.fullAt) === today;
    try {
      const raw: AyaRecord[] = [];
      const whole = WHOLE_LISTS.includes(feed) || m.deltaDaily, most = m.deltaDaily ? MAX_DAILY_PAGES : MAX_PAGES;
      for (let n = 0; ; n++) {
        if (n >= most) throw new AyaError('bad_answer', 0, `more than ${most} pages`);
        const q = delta ? snapshotDeltaQuery(m, values, new Date(cur!.last - 60_000).toISOString(), raw.length) : snapshotQuery(m, values, raw.length);
        const page = await this.ask(c.id, reader, m, q, () => { requests++; });
        raw.push(...page);
        if (!whole || page.length < m.limit) break;
      }
      const nowC = this.d.aya.connections().find(x => x.id === c.id);
      if (!nowC || !this.live().some(x => x.c.id === c.id && x.feed === feed) || signature(nowC, this.mappings(nowC)[feed], this.filterValues(nowC, this.now())) !== sig) return;
      const place = { web: ayaWebOrigin(c.baseUrl), ...(c.orgId ? { org: c.orgId } : {}) };
      const read = raw.map(r => readRecord(r, m, feed, c.id, place)).filter((r): r is ReadRecord => !!r);
      let events = 0;
      if (feed === 'people') {
        this.people.set(c.id, read.map(r => lifePerson(r.item.id, r.item.title, r.extra)).filter((p): p is LifePerson => !!p));
      } else {
        const known = baseline ? new Map<string, Known>() : this.known(c.id, feed);
        // A whole list that suddenly comes back empty while many were known: rather access lost than all of them gone at once. Nothing changes, nothing is said.
        if (!baseline && !delta && WHOLE_LISTS.includes(feed) && read.length === 0 && known.size >= SUSPECT_EMPTY_FROM) {
          this.fails.delete(key);
          // Said once while it lasts (not at every read), and read again at the feed's own pace: the known records and
          // the time of the last whole read stay as they were, so the next good answer is compared with what was known.
          const already = this.states.get(key)?.problem === 'suspect_empty';
          this.states.set(key, { at: t, ok: false, baseline, problem: 'suspect_empty', status: 200, records: 0, events: 0 });
          if (!already) this.d.log('busy.sync.suspect', { connection: c.id, feed, known: known.size, requests });
          this.saveCursor(c.id, feed, { sig, baselineAt: cur!.baselineAt, last: t, fullAt: cur!.fullAt });
          this.retryAt.set(key, t + this.hotMs * TIER_FACTOR[FEED_TIER[feed]]);
          return;
        }
        const before = feed === 'tasks' ? this.sprintOf(c) : null;
        const found = detectSnapshot(known, read, { baseline, full: !delta, now: t });
        // What became of bugs that left the list of open ones: closed (fixed) or discarded. One small request; unknown says nothing.
        if (feed === 'bugs' && m.statusBrick && m.doneValues.length) {
          const gone = found.events.filter((e): e is Extract<SnapshotEvent, { type: 'gone' }> => e.type === 'gone');
          if (gone.length) {
            const statusCol = m.cols.status ?? `${m.statusBrick.replace(/[A-Z]/g, x => `_${x.toLowerCase()}`)}__value`;
            const now = await this.ask(c.id, reader, m, byIdsQuery(gone.map(e => e.item.id)), () => { requests++; }).catch(() => [] as AyaRecord[]);
            const status = new Map(now.map(r => [r.id, column(r, statusCol)]));
            found.events = found.events.map(e => (e.type === 'gone' && typeof status.get(e.item.id) === 'string' ? { type: 'moved', item: e.item, extra: e.extra, from: e.from, to: status.get(e.item.id) as string } : e));
          }
        }
        this.d.store.busyKeep(c.id, feed, found.keep.map(k => ({ id: k.id, state: k.state, item: JSON.stringify(k.item), since: k.since, eventAt: k.eventAt })), found.forget, t, baseline);
        events = found.events.length;
        this.announceLife(c, feed, m, found.events, before);
      }
      this.fails.delete(key);
      this.saveCursor(c.id, feed, { sig, baselineAt: baseline ? t : cur!.baselineAt, last: t, fullAt: delta ? cur!.fullAt : t });
      this.states.set(key, { at: t, ok: true, baseline, problem: null, status: 0, records: read.length, events });
      this.d.log('busy.sync.ok', { connection: c.id, feed, baseline, records: read.length, events, requests });
      if (feed === 'people') this.lifeDaily(baseline);
      this.publish();
    } catch (err) {
      this.failed(c, feed, t, baseline, err, requests);
    } finally {
      this.running.delete(key);
    }
  }

  /** The member of the office with an address, or null. */
  private memberOf(email: string): string | null {
    const e = email.toLowerCase();
    if (!e) return null;
    return (this.d.members?.() ?? []).find(m => m.emails.some(x => x.toLowerCase() === e))?.id ?? null;
  }
  /** The member of the office a member of Aya (by their record id, through one connection) is, or null. */
  private memberOfAya(conn: string, ayaId: unknown): string | null {
    if (typeof ayaId !== 'string' || !ayaId) return null;
    const p = this.people.get(conn)?.find(x => x.id === ayaId);
    return p ? this.memberOf(p.email) : null;
  }

  /** Turns what a snapshot read found into lines (docs/architecture/06-aya-busy-office.md: each feature's ticker copy). */
  private announceLife(c: AyaConnection, feed: BusyFeed, m: FeedMapping, events: SnapshotEvent[], before: BusySprint | null): void {
    // At most a few lines per read (quiet ones, like a check mark, count too): the rest only change what the office shows.
    let said = 0;
    const emit = this.emit.bind(this);
    const say = (l: Parameters<BusyOffice['emit']>[0]) => { if (said < MAX_LINES_PER_READ) { said++; emit(l); } };
    for (const e of events) {
      const it = e.item;
      if (feed === 'darts' && e.type === 'new') {
        // Whether both players allow their names on the ticker is not known (docs/architecture/06-aya-busy-office.md): the line names nobody.
        say({ kind: 'darts', icon: 'darts', feature: 'darts', params: {}, text: 'Darts: a match was recorded', item: it });
        // The leaderboard after the match: the people are read at the next look.
        this.dueNow.add(`${c.id}/people`);
      } else if (feed === 'foosball' && e.type === 'new') {
        say({ kind: 'foosball', icon: 'foosball', feature: 'foosball', params: { score: it.score ?? '' }, text: `Foosball: a match was recorded${it.score ? ` (${it.score})` : ''}`, item: it });
        this.dueNow.add(`${c.id}/foosballPlayers`);
      } else if (feed === 'events' && e.type === 'new') {
        say({ kind: 'event', icon: 'event', feature: 'events', params: { title: it.title, date: it.start ?? '' }, text: `New event: ${it.title}${it.start ? ` on ${it.start.slice(0, 10)}` : ''}`, item: it });
      } else if (feed === 'okr' && e.type === 'moved') {
        if (rose(e.from, e.to)) say({ kind: 'okrRise', icon: 'okr', feature: 'okr', params: { kr: it.title, progress: it.progress ?? 0 }, text: `Key result rose: ${it.title}`, item: it, quiet: true });
        if (reachedGoal(e.from, e.to)) say({ kind: 'okr', icon: 'okr', feature: 'okr', params: { kr: it.title }, text: `Key result reached: ${it.title}`, item: it });
      } else if (feed === 'bugs' && e.type === 'moved' && m.doneValues.includes(e.to)) {
        // Only on closing, never "new bug" (docs/architecture/06-aya-busy-office.md). The title only: never the text of a ticket.
        const memberId = this.memberOfAya(c.id, e.extra?.assignee);
        say({ kind: 'bugFixed', icon: 'bug', feature: 'bugs', params: { title: it.title }, text: `Bug fixed: ${it.title}`, item: { ...it, ...(memberId ? { memberId } : {}) } });
      } else if (feed === 'tasks' && e.type === 'moved' && m.doneValues.includes(e.to) && !m.doneValues.includes(e.from)) {
        // A check mark above whoever finished it, if they are in the office: not on the ticker (only the sprint's half and end are).
        const memberId = this.memberOfAya(c.id, e.extra?.assignee);
        say({ kind: 'taskDone', icon: 'task', feature: 'sprint', params: { task: it.title }, text: `Task done: ${it.title}`, item: it, ...(memberId ? { memberId } : {}), quiet: true });
      }
    }
    if (feed === 'tasks' && before) {
      const after = this.sprintOf(c);
      const step = after ? sprintMilestone(before, after) : null;
      if (after && step === 'half') this.emit({ kind: 'sprintHalf', icon: 'task', feature: 'sprint', params: { name: after.item.title }, text: `Sprint ${after.item.title}: halfway there`, item: after.item });
      if (after && step === 'done') this.emit({ kind: 'sprintDone', icon: 'task', feature: 'sprint', params: { name: after.item.title }, text: `Sprint ${after.item.title} is done`, item: after.item });
    }
  }

  /** The sprint board of a connection: its active sprint and the tasks read of it; null without either. */
  private sprintOf(c: AyaConnection): BusySprint | null {
    const ms = this.mappings(c);
    const sprint = [...this.known(c.id, 'sprints').values()][0];
    if (!sprint) return null;
    const { extra, ...item } = sprint.item as BusyItem & { extra?: Record<string, unknown> };
    const tasks = [...this.known(c.id, 'tasks').values()].map(k => ({ status: k.state }));
    return sprintBoard(item, extra, tasks, ms.tasks);
  }

  /** Whether a member shows their birthday in the office: yes, unless they switched it off themselves. */
  birthdayShown(memberId: string): boolean { return !this.hiddenBirthdays().includes(memberId); }
  private hiddenBirthdays(): string[] {
    try { const v = JSON.parse(this.d.store.setting(BUSY_KEYS.birthdayHidden) ?? '[]'); return Array.isArray(v) ? v.filter(x => typeof x === 'string') : []; } catch { return []; }
  }
  /** A member's own choice; the record goes out again at once (a cake that should not be there goes). */
  setBirthdayShown(memberId: string, shown: boolean): void {
    const list = new Set(this.hiddenBirthdays());
    if (shown) list.delete(memberId); else list.add(memberId);
    if (list.size) this.d.store.setSetting(BUSY_KEYS.birthdayHidden, JSON.stringify([...list])); else this.d.store.deleteSetting(BUSY_KEYS.birthdayHidden);
    this.publish();
  }

  /** The people of Aya of every connection that feeds them, with the connection. */
  private allPeople(): { conn: string; p: LifePerson }[] {
    const live = new Set(this.live().filter(x => x.feed === 'people').map(x => x.c.id));
    return [...this.people].filter(([conn]) => live.has(conn)).flatMap(([conn, list]) => list.map(p => ({ conn, p })));
  }
  /** Members of the office with a birthday today (and who show it), and who are new in the team: ids only. */
  private peopleToday(): { welcome: string[]; birthday: string[] } {
    const day = dayIn(this.d.timeZone, this.now());
    const welcome = new Set<string>(), birthday = new Set<string>();
    for (const { p } of this.allPeople()) {
      const id = p.email ? this.memberOf(p.email) : null;
      if (!id) continue;
      if (birthdayOn(p.birthday, day) && this.birthdayShown(id)) birthday.add(id);
      if (newInTeam(p.since, day)) welcome.add(id);
    }
    for (const [id, at] of Object.entries(this.joinedState().fresh)) if (this.now() - at < WELCOME_DAYS * 86400_000) welcome.add(id);
    return { welcome: [...welcome], birthday: [...birthday] };
  }
  private joinedState(): { seen: string[]; fresh: Record<string, number> } {
    try { const v = JSON.parse(this.d.store.setting(BUSY_KEYS.joined) ?? 'null'); return v && Array.isArray(v.seen) && v.fresh && typeof v.fresh === 'object' ? v : { seen: [], fresh: {} }; } catch { return { seen: [], fresh: {} }; }
  }
  /**
   * Members who sign in to the office for the first time are new too (balloons for their first
   * days). The first look takes everyone who signed in before as known: switching the feature on
   * fills no office with balloons.
   */
  private watchJoins(): void {
    if (!this.d.aya.enabled || !this.switchOn('welcome') || !this.d.members) {
      // Off, nobody is watched: on again is a new baseline, so who signed in meanwhile gets no balloons.
      if (this.d.store.setting(BUSY_KEYS.joined) != null) this.d.store.deleteSetting(BUSY_KEYS.joined);
      return;
    }
    const raw = this.d.store.setting(BUSY_KEYS.joined);
    const state = this.joinedState(), seen = new Set(state.seen), t = this.now();
    // The first look takes every membership there is as known, signed in or not: the desks seeded from
    // the seating plan (and claimed at a first sign-in, keeping their membership) are people who were
    // there before, not new colleagues. Later, a membership not known then is new once it signs in.
    const all = this.d.members();
    const fresh = raw ? all.filter(m => !seen.has(m.id) && m.lastSeen > 0) : all;
    if (raw && !fresh.length) return;
    for (const m of fresh) { seen.add(m.id); if (raw) state.fresh[m.id] = t; }
    for (const [id, at] of Object.entries(state.fresh)) if (t - at >= WELCOME_DAYS * 86400_000) delete state.fresh[id];
    this.d.store.setSetting(BUSY_KEYS.joined, JSON.stringify({ seen: [...seen], fresh: state.fresh }));
    if (raw) for (const m of fresh) this.welcomeOnce(m.id, () => this.emit({ kind: 'welcome', icon: 'welcome', feature: 'welcome', params: { name: m.name }, text: `Welcome to the team, ${m.name}`, memberId: m.id }));
    this.publish();
  }
  /**
   * Members who were in the organisation before they came to the office (the first import of the
   * directory, directory.ts): known, so that their first sign-in brings no balloons. Without a
   * baseline yet there is nothing to do: the first look takes every membership as known anyway.
   */
  knownBefore(memberIds: readonly string[]): void {
    const raw = this.d.store.setting(BUSY_KEYS.joined);
    if (!raw || !memberIds.length) return;
    const state = this.joinedState(), seen = new Set(state.seen);
    for (const id of memberIds) seen.add(id);
    this.d.store.setSetting(BUSY_KEYS.joined, JSON.stringify({ seen: [...seen], fresh: state.fresh }));
  }
  /** Welcomes a person once, not on each of their first days: whom, and when, kept by id for a month. */
  private welcomeOnce(memberId: string, say: () => unknown): void {
    let done: Record<string, number> = {};
    try { const v = JSON.parse(this.d.store.setting(BUSY_KEYS.welcomed) ?? '{}'); if (v && typeof v === 'object' && !Array.isArray(v)) done = v; } catch { /* none yet */ }
    if (done[memberId]) return;
    const t = this.now();
    for (const [id, at] of Object.entries(done)) if (t - at > 30 * 86400_000) delete done[id];
    done[memberId] = t;
    this.d.store.setSetting(BUSY_KEYS.welcomed, JSON.stringify(done));
    say();
  }
  /** Says something about a person once a day (a welcome, a birthday): who was told today is kept by id, nothing else. */
  private tell(kind: string, memberId: string, say: () => unknown): void {
    const day = dayIn(this.d.timeZone, this.now());
    let told: { day: string; ids: string[] } = { day, ids: [] };
    try { const v = JSON.parse(this.d.store.setting(BUSY_KEYS.told(kind)) ?? 'null'); if (v && v.day === day && Array.isArray(v.ids)) told = v; } catch { /* a new day */ }
    if (told.ids.includes(memberId)) return;
    told.ids.push(memberId);
    this.d.store.setSetting(BUSY_KEYS.told(kind), JSON.stringify(told));
    say();
  }
  /**
   * What the people of Aya mean today: a line for each birthday and each new colleague (once a
   * day), and one when the team's plant grows a stage. After every read of the people and at
   * midnight. `quietly`: the first read after the feed was switched on announces no plant.
   */
  private lifeDaily(quietly = false): void {
    if (!this.d.aya.enabled) return;
    const names = new Map((this.d.members?.() ?? []).map(m => [m.id, m.name]));
    const today = this.peopleToday();
    if (this.switchOn('birthday')) for (const id of today.birthday) this.tell('birthday', id, () => this.emit({ kind: 'birthday', icon: 'birthday', feature: 'birthday', params: { name: names.get(id) ?? '' }, text: `It's ${names.get(id) ?? ''}'s birthday today`, memberId: id }));
    if (this.switchOn('welcome')) for (const id of today.welcome) this.welcomeOnce(id, () => this.emit({ kind: 'welcome', icon: 'welcome', feature: 'welcome', params: { name: names.get(id) ?? '' }, text: `Welcome to the team, ${names.get(id) ?? ''}`, memberId: id }));
    const streak = this.streak();
    if (streak && this.switchOn('streak')) {
      let last: { stage: number } | null = null;
      try { last = JSON.parse(this.d.store.setting(BUSY_KEYS.streak) ?? 'null'); } catch { last = null; }
      if (last && streak.stage > last.stage && !quietly) this.emit({ kind: 'streak', icon: 'streak', feature: 'streak', params: { days: streak.days }, text: `The team plant grew: ${streak.days} days in a row` });
      if (!last || last.stage !== streak.stage) this.d.store.setSetting(BUSY_KEYS.streak, JSON.stringify({ stage: streak.stage }));
    }
  }
  /** The team's streak from the people of the first connection that has streaks. */
  private streak(): { days: number; stage: number } | null {
    for (const [, list] of this.people) {
      const days = teamStreak(list.map(p => p.streak));
      if (days !== null) return { days, stage: streakStage(days) };
    }
    return null;
  }

  /**
   * One page through the budget of the connection: every try counts, also a repeat. Repeated after
   * a timeout, a network error or 5xx; a 429 is not repeated (Aya asked for less, not for more).
   */
  private async ask(conn: string, reader: AyaClient, m: FeedMapping, query: AyaQuery, counted: () => void, retries = this.d.retryMs ?? RETRY_MS): Promise<AyaRecord[]> {
    for (let attempt = 0; ; attempt++) {
      if (!this.budget.take(conn)) throw new BudgetSpent();
      counted();
      try { return await reader.pageOnce(m.workspace, m.spec, query); } catch (err) {
        const e = err instanceof AyaError ? err : new AyaError('network', 0, String((err as Error)?.message ?? err));
        if (!e.passing || e.status === 429 || attempt >= retries.length) throw e;
        await (this.d.sleep ?? (ms => new Promise(r => setTimeout(r, ms))))(retries[attempt]);
      }
    }
  }

  private cursor(conn: string, feed: string): Cursor | null {
    try { const raw = this.d.store.setting(BUSY_KEYS.cursorOf(conn, feed)); return raw ? JSON.parse(raw) as Cursor : null; } catch { return null; }
  }
  private saveCursor(conn: string, feed: string, c: Cursor): void { this.d.store.setSetting(BUSY_KEYS.cursorOf(conn, feed), JSON.stringify(c)); }
  private known(conn: string, feed: string): Map<string, Known> {
    const out = new Map<string, Known>();
    for (const r of this.d.store.busyKnown(conn, feed)) {
      try { out.set(r.record_id, { id: r.record_id, state: r.state, item: JSON.parse(r.item) as BusyItem, since: r.since, eventAt: r.event_at }); } catch { /* a row that cannot be read is news again */ }
    }
    return out;
  }

  // ---- lines ----

  /** Turns what a read found into lines. Sign-ups of one read are one line with their number. */
  private announce(feed: BusyFeed, m: FeedMapping, events: FeedEvent[]): void {
    const of = LINE_OF[feed];
    if (!of) return;
    const { icon, feature } = of;
    const lastTwo = m.openValues.slice(-2);
    const label = (v: string) => m.labels[v] || v;
    if (feed === 'signups') {
      const fresh = events.filter(e => e.type === 'new');
      if (fresh.length === 1) { const it = fresh[0].item; this.emit({ kind: 'signup', icon, feature, params: { name: it.title, org: it.sub ?? '' }, text: `New in Aya: ${nameOf(it)}${it.sub ? ` (${it.sub})` : ''}`, item: it }); }
      else if (fresh.length > 1) this.emit({ kind: 'signups', icon, feature, params: { count: fresh.length }, text: `${fresh.length} new people in Aya`, item: fresh[0].item, count: fresh.length });
      return;
    }
    for (const e of events) {
      const it = e.item;
      if (feed === 'deals' && e.type === 'done') this.emit({ kind: 'dealWon', icon, feature, params: { deal: it.title, customer: it.sub ?? '' }, text: `Deal won: ${nameOf(it)}${it.sub ? ` with ${it.sub}` : ''}`, item: it });
      else if (feed === 'deals' && e.type === 'stage' && lastTwo.includes(e.to)) this.emit({ kind: 'dealStage', icon, feature: 'pipeline', params: { deal: it.title, stage: label(e.to) }, text: `${nameOf(it)} moved to ${label(e.to)}`, item: it });
      else if (feed === 'leads' && e.type === 'new') this.emit({ kind: 'lead', icon, feature, params: { company: it.title }, text: `New website lead: ${nameOf(it)}`, item: it });
      else if (feed === 'campaigns' && e.type === 'done') this.emit({ kind: 'campaign', icon, feature, params: { campaign: it.title }, text: `Campaign sent: ${nameOf(it)}`, item: it });
      else if (feed === 'orgs' && e.type === 'new') this.emit({ kind: 'org', icon, feature, params: { org: it.title }, text: `New Aya organisation: ${nameOf(it)}`, item: it });
    }
  }

  /**
   * The event bus: announces something that happened. The line goes on today's ticker (unless
   * `quiet`) and to every member's page, which plays it on the map. Nothing happens while Aya is
   * off or the feature's switch (`busy.switch.<feature>`) is off. Returns the line, or null.
   * Anything in the office may call it; `feature` may be one this file does not know.
   */
  emit(l: { kind: string; icon: BusyIcon; feature: string; params: Record<string, string | number>; text: string; item?: BusyItem; memberId?: string; count?: number; at?: number; quiet?: boolean }): BusyLine | null {
    if (!this.d.aya.enabled || !this.switchOn(l.feature)) return null;
    const line: BusyLine = {
      id: this.d.newId?.() ?? randomBytes(6).toString('hex'), kind: l.kind, icon: l.icon, feature: l.feature, at: l.at ?? this.now(),
      params: l.params, text: l.text.slice(0, 160), ...(l.item ? { item: l.item } : {}), ...(l.memberId ? { memberId: l.memberId } : {}), ...(l.count ? { count: l.count } : {}),
    };
    if (!l.quiet && this.switchOn('ticker')) {
      const lines = [...this.ticker(), line].slice(-TICKER_KEEP);
      this.d.store.setSetting(BUSY_KEYS.ticker, JSON.stringify({ day: startOfDay(this.now(), this.d.timeZone), lines }));
    }
    this.d.send(line);
    this.publish();
    return line;
  }
  /** Today's ticker lines, oldest first. */
  ticker(): BusyLine[] {
    try {
      const raw = this.d.store.setting(BUSY_KEYS.ticker);
      const kept = raw ? JSON.parse(raw) as { day: number; lines: BusyLine[] } : null;
      return kept && kept.day === startOfDay(this.now(), this.d.timeZone) && Array.isArray(kept.lines) ? kept.lines : [];
    } catch { return []; }
  }

  // ---- the record ----

  /** What every member's page draws from, now. Null while Aya is off. */
  record(): BusyRecord | null {
    if (!this.d.aya.enabled) return null;
    const r = emptyBusy(), on = this.liveFeatures();
    r.on = on;
    const sod = startOfDay(this.now(), this.d.timeZone);
    const live = this.live(), byKey = new Map(live.map(x => [`${x.c.id}/${x.feed}`, x]));
    const rows = this.d.store.busyRecent(sod).map(row => {
      const x = byKey.get(`${row.conn}/${row.feed}`);
      if (!x) return null;
      try { return { feed: row.feed as BusyFeed, m: x.m, state: row.state, item: JSON.parse(row.item) as BusyItem, eventAt: row.event_at }; } catch { return null; }
    }).filter(x => !!x);
    const newest = (a: { item: BusyItem; eventAt: number }, b: { item: BusyItem; eventAt: number }) => (b.eventAt - a.eventAt) || b.item.at.localeCompare(a.item.at);
    const today = (feed: BusyFeed) => rows.filter(x => x.feed === feed && Date.parse(x.item.at) >= sod).sort(newest);
    const fired = (feed: BusyFeed) => rows.filter(x => x.feed === feed && x.eventAt >= sod && x.m.doneValues.includes(x.state)).sort(newest);
    if (on.gong || on.pipeline) r.deals = fired('deals').slice(0, BUSY_LIST_MAX).map(x => x.item);
    if (on.planes) r.campaigns = fired('campaigns').slice(0, BUSY_LIST_MAX).map(x => x.item);
    if (on.mailbox) { const l = today('leads'); r.leads = { count: l.length, items: l.slice(0, BUSY_LIST_MAX).map(x => x.item) }; }
    if (on.rocket) r.orgs = today('orgs').slice(0, BUSY_LIST_MAX).map(x => x.item);
    if (on.bell) { const l = today('signups'); r.signups = { count: l.length, items: l.slice(0, BUSY_LIST_MAX).map(x => x.item) }; }
    if (on.pipeline) r.pipeline = this.pipeline(live.find(x => x.feed === 'deals')!);
    if (on.ticker) r.ticker = this.ticker().filter(l => l.kind !== 'birthday' || (on.birthday && !!l.memberId && this.birthdayShown(l.memberId)));
    this.lifeRecord(r, live);
    return r;
  }

  /** The parts of the record that are the life of the office: from what the snapshot feeds keep, and the people in memory. */
  private lifeRecord(r: BusyRecord, live: { c: AyaConnection; feed: BusyFeed; m: FeedMapping }[]): void {
    const on = r.on;
    const first = (feed: BusyFeed) => live.find(x => x.feed === feed);
    const rows = (feed: BusyFeed) => { const x = first(feed); return x ? [...this.known(x.c.id, feed).values()] : []; };
    const plain = (k: Known): BusyItem => { const { extra, ...item } = k.item as BusyItem & { extra?: unknown }; void extra; return item; };
    const extraOf = (k: Known) => (k.item as BusyItem & { extra?: Record<string, unknown> }).extra ?? {};
    const byAt = (a: Known, b: Known) => b.item.at.localeCompare(a.item.at);
    if (on.darts) {
      const x = first('darts');
      const people = x ? this.people.get(x.c.id) ?? [] : [];
      r.darts = { matches: rows('darts').sort(byAt).slice(0, 3).map(plain), leaders: dartsLeaders(people, e => this.memberOf(e)) };
    }
    if (on.foosball) {
      const players = rows('foosballPlayers').filter(k => typeof extraOf(k).elo === 'number').sort((a, b) => (extraOf(b).elo as number) - (extraOf(a).elo as number));
      r.foosball = { last: rows('foosball').sort(byAt).map(plain)[0] ?? null, leaders: players.filter(k => Number(extraOf(k).games ?? 0) > 0).slice(0, 10).map(k => ({ name: k.item.title, score: Math.round(extraOf(k).elo as number) })).filter(l => l.name) };
    }
    if (on.events) {
      const now = new Date(this.now()).toISOString();
      r.events = rows('events').filter(k => !k.item.start || k.item.start >= now.slice(0, 10)).sort((a, b) => (a.item.start ?? '').localeCompare(b.item.start ?? '')).slice(0, 5).map(plain);
    }
    if (on.okr) r.okr = pickOkr(rows('okr').map(k => ({ item: plain(k), level: extraOf(k).level })));
    if (on.bugs) {
      const x = first('bugs');
      const open = rows('bugs').filter(k => !x || !x.m.doneValues.includes(k.state)).sort((a, b) => a.since - b.since || a.id.localeCompare(b.id));
      r.bugs = { total: open.length, items: open.slice(0, BUSY_BUGS_LISTED).map(k => { const memberId = x ? this.memberOfAya(x.c.id, extraOf(k).assignee) : null; return { ...plain(k), ...(memberId ? { memberId } : {}) }; }) };
    }
    if (on.sprint) { const x = first('tasks'); r.sprint = x ? this.sprintOf(x.c) : null; }
    if (on.streak) r.streak = this.streak();
    const today = this.peopleToday();
    r.people = { welcome: on.welcome ? today.welcome : [], birthday: on.birthday ? today.birthday : [] };
  }

  /**
   * The stages of the pipeline wall: the open deals of the first connection that feeds deals, by
   * stage in the order of the mapping, newest change first; won deals of today make the last.
   */
  private pipeline(x: { c: AyaConnection; m: FeedMapping }): BusyStage[] {
    const all = [...this.known(x.c.id, 'deals').values()];
    const stages: BusyStage[] = x.m.openValues.map(v => {
      const deals = all.filter(k => k.state === v).sort((a, b) => b.item.at.localeCompare(a.item.at));
      return { id: v, label: x.m.labels[v] || v, deals: deals.slice(0, BUSY_LIST_MAX).map(k => k.item), total: deals.length };
    });
    const sod = startOfDay(this.now(), this.d.timeZone);
    const won = all.filter(k => x.m.doneValues.includes(k.state) && k.eventAt >= sod).sort((a, b) => b.eventAt - a.eventAt);
    const done = x.m.doneValues[0];
    stages.push({ id: done, label: x.m.labels[done] || done, deals: won.slice(0, BUSY_LIST_MAX).map(k => k.item), total: won.length });
    return stages;
  }

  publish(): void { this.d.publish(this.record()); }

  // ---- test a mapping ----

  /** Seconds until the next test may ask Aya, 0 when it may now. */
  testWait(): number {
    const left = this.testedAt + (this.d.testGapMs ?? BUSY_TEST_GAP_MS) - this.now();
    return left > 0 ? Math.ceil(left / 1000) : 0;
  }
  /**
   * "Test mapping": reads one record of the list as the mapping says, with what is saved (or with
   * changes not yet saved, `body`). An empty answer is a warning: Aya answers a workspace that
   * does not own a list with an empty one.
   */
  async test(connId: string, feed: BusyFeed, body?: unknown): Promise<FeedTestResult | string> {
    const c = this.d.aya.connections().find(x => x.id === connId);
    if (!c) return 'not_found';
    let m = this.mappings(c)[feed];
    if (body !== undefined) { const next = readMapping({ ...(body as object), on: false }, m); if (typeof next === 'string') return next; m = next; }
    if (!mappingReady({ ...m, on: true })) return { ok: false, problem: 'mapping_incomplete', status: 0, records: 0, sample: null };
    const reader = this.d.aya.reader(c.id);
    if (!reader) return { ok: false, problem: this.d.aya.enabled ? 'not_configured' : 'switched_off', status: 0, records: 0, sample: null };
    this.testedAt = this.now();
    try {
      // A test is a request like any other: it counts against the budget of the connection, and is not repeated.
      const page = await this.ask(c.id, reader, m, probeQuery(m), () => {}, []);
      const read = page.map(r => readRecord(r, m, feed, c.id, null)).filter((r): r is ReadRecord => !!r);
      this.d.log('busy.test', { connection: c.id, feed, records: page.length });
      return { ok: true, problem: null, status: 0, records: page.length, sample: read[0] ? { title: read[0].item.title, ...(read[0].status ? { status: read[0].status } : {}) } : null };
    } catch (err) {
      if (err instanceof BudgetSpent) return { ok: false, problem: 'budget', status: 0, records: 0, sample: null };
      const e = err instanceof AyaError ? err : new AyaError('network', 0, String((err as Error)?.message ?? err));
      return { ok: false, problem: e.code, status: e.status, records: 0, sample: null };
    }
  }
}

/** What a feed's reading depends on: a change of any of it starts again with a baseline. */
function signature(c: AyaConnection, m: FeedMapping, values: FilterValues): string {
  const base = [c.baseUrl, m.workspace, m.spec, m.mode, m.statusBrick, m.openValues, m.doneValues, m.timeBrick, m.filters];
  // A snapshot also depends on how it is sorted and cut, and on what a token stands for now (another sprint is a new baseline); not on the moment.
  return JSON.stringify(m.mode === 'snapshot' ? [...base, m.sortBrick, m.sortDesc, m.limit, m.cols, m.deltaDaily, values.$activeSprint ?? null] : base);
}
