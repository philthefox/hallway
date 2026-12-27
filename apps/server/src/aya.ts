/**
 * Where each member works today, from Aya (a third-party no-code platform): office, home or not there.
 * Optional for the office as a whole, off until an owner switches it on (`POST /api/admin/aya`).
 * Nobody opts in or out for themselves: the owners decide for everyone.
 *
 * What is read, and nothing else: the list `officePresence` ("office presence") of one workspace, only the entries that cover today, and the list `staff` of the
 * same workspace, only to find each entry's person by mail address. Locations, desks and desk
 * assignments of Aya are not read, and nothing is ever written to Aya.
 *
 * Of an entry the office keeps the name of its location as text (with its colour where Aya gives a
 * plain hex colour) and its note, also the note of an entry Aya made from an approved absence (the
 * owners decided so: whatever stands there in Aya is shown to the members of the office).
 *
 * The first half is pure (the query, the choice among entries, matching) and runs in a test as it
 * is; the second half (`AyaSync`) asks Aya on a timer and hands the result to the runtime.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { ayaRecordLink, ayaWebOrigin, type AyaKind, type AyaStatus, type AyaWeb } from '@vo/shared';

export const AYA_DEFAULT_URL = 'https://api.hey-aya.ai';
export const AYA_PRESENCE_SPEC = 'officePresence';
export const AYA_MEMBERS_SPEC = 'staff';
/** How often Aya is asked, unless AYA_POLL_MS says otherwise. */
export const AYA_POLL_MS = 10 * 60000;
/** What is shown when Aya cannot be reached: the last good answer, for this long at most. */
export const AYA_KEEP_MS = 60 * 60000;
/** One request to Aya, and the waits before each repeat of one that failed for a reason that may pass. */
export const AYA_TIMEOUT_MS = 10000;
export const AYA_RETRY_MS = [1000, 3000];
/** How long "Test connection" waits after the last test, for the whole office: a test asks Aya several times at once. */
export const AYA_TEST_GAP_MS = 10_000;
/** Records per page, and how many pages at most per list (a safety net, not a limit anyone reaches). */
export const AYA_PAGE = 200;
/** The most bytes of one answer of Aya that are read (net-guard.ts): a page of AYA_PAGE records is far below it. */
export const AYA_MAX_BYTES = 8 * 1024 * 1024;
export const AYA_MAX_PAGES = 100;
/** The longest note that is passed on. */
export const AYA_NOTE_MAX = 140;

// ---- the query ------------------------------------------------------------------------------------

/** A node of Aya's filter (`components.schemas.FilterNode` of the workspace's OpenAPI): the kinds this module writes. */
export type AyaFilter =
  | { nodeType: 'condition'; brickTechName: string; brickValueKey: string; comparator: string; valueType?: 'constant' | 'dateExpression'; value?: unknown; cast?: string }
  | { nodeType: 'group'; logic: 'and' | 'or'; children: AyaFilter[] };
/** Aya's `Query` (`components.schemas.Query`): all three fields are required. */
export interface AyaQuery {
  filter: AyaFilter | null;
  sorting: { brickTechName: string; brickValueKey: string; descending: boolean }[];
  pagination: { limit: number; offset: number } | null;
}

const dateCondition = (key: 'start' | 'end', comparator: string, day: string): AyaFilter =>
  ({ nodeType: 'condition', brickTechName: 'period', brickValueKey: key, comparator, valueType: 'constant', value: day, cast: 'date' });
/** Stable order for paging: by the record's id, which Aya makes in the order records are created and which is unique. */
const BY_ID: AyaQuery['sorting'] = [{ brickTechName: 'system', brickValueKey: 'id', descending: false }];

/**
 * The entries that cover `day` (YYYY-MM-DD): they start on it or before, and end on it or after,
 * or have no end and start on it (an entry without an end is one day). Aya keeps the span as the
 * brick `period` (`period__start`, `period__end` in a record).
 */
export function presenceQuery(day: string, offset = 0, limit = AYA_PAGE): AyaQuery {
  return {
    filter: {
      nodeType: 'group', logic: 'and', children: [
        dateCondition('start', 'lessThanEqual', day),
        { nodeType: 'group', logic: 'or', children: [
          dateCondition('end', 'greaterThanEqual', day),
          { nodeType: 'group', logic: 'and', children: [{ nodeType: 'condition', brickTechName: 'period', brickValueKey: 'end', comparator: 'isNull' }, dateCondition('start', 'equal', day)] },
        ] },
      ],
    },
    sorting: BY_ID,
    pagination: { limit, offset },
  };
}
/** The active members, a page at a time (`active__value` true; the address is filled for every active member). */
export function membersQuery(offset = 0, limit = AYA_PAGE): AyaQuery {
  return { filter: { nodeType: 'condition', brickTechName: 'active', brickValueKey: 'value', comparator: 'equal', valueType: 'constant', value: true }, sorting: BY_ID, pagination: { limit, offset } };
}
/** Whether a list has anything at all in a workspace: one record of it, unfiltered. */
export function anyQuery(): AyaQuery { return { filter: null, sorting: BY_ID, pagination: { limit: 1, offset: 0 } }; }

// ---- what Aya answers -----------------------------------------------------------------------------

/** A record as Aya sends it. The values are under `values` in what the API answers, and flat in what its OpenAPI describes: both are read. */
export interface AyaRecord { id: string; createdAt?: string; updatedAt?: string; values?: Record<string, unknown>; [field: string]: unknown }
const valuesOf = (r: AyaRecord): Record<string, unknown> => (r.values && typeof r.values === 'object' ? r.values : r);
const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** One entry of `officePresence`, as far as the office reads it. */
export interface PresenceEntry {
  id: string;
  personId: string;
  location: string;
  color: string | null;
  start: string;
  end: string | null;
  note: string;
  /** Aya made it by itself (from an approved absence): a manual entry of the same day wins over it. */
  auto: boolean;
  updatedAt: string;
}
export function readEntry(r: AyaRecord): PresenceEntry | null {
  const v = valuesOf(r);
  const personId = text(v.person__id), location = text(v.office__computed_title), start = text(v.period__start);
  if (!r.id || !personId || !location || !/^\d{4}-\d{2}-\d{2}$/.test(start)) return null;
  const end = text(v.period__end);
  const color = text(v.office__computed_title_color);
  const fromAbsence = text(v.reference__record_spec_tech_name) === 'absences';
  return {
    id: String(r.id), personId, location, color: /^#[0-9a-f]{6}$/i.test(color) ? color.toLowerCase() : null,
    start, end: /^\d{4}-\d{2}-\d{2}$/.test(end) ? end : null, note: text(v.remark__value),
    auto: v.generated__value === true || fromAbsence, updatedAt: text(r.updatedAt) || text(r.createdAt),
  };
}
/** One member of the workspace: their id and mail address. */
export function readMember(r: AyaRecord): { id: string; email: string } | null {
  const email = text(valuesOf(r).email__value).toLowerCase();
  return r.id && email.includes('@') ? { id: String(r.id), email } : null;
}

/** Whether an entry covers the day. Asked of Aya already; checked again, so that an answer that ignored the filter shows nothing wrong. */
export const coversDay = (e: PresenceEntry, day: string): boolean => e.start <= day && (e.end === null ? e.start === day : e.end >= day);

/**
 * The entry that holds for one person when several cover the day: one someone made by hand before
 * one Aya made from an absence, then the one changed last, then the one with the greater id (made
 * later). So a person who planned "Homeoffice" for a day keeps it even when an absence approved
 * later covers it too; whoever wants the absence shown removes the other entry in Aya.
 */
export function pickEntry(entries: PresenceEntry[]): PresenceEntry | null {
  let best: PresenceEntry | null = null;
  for (const e of entries) {
    if (!best) { best = e; continue; }
    if (e.auto !== best.auto) { if (!e.auto) best = e; continue; }
    if (e.updatedAt !== best.updatedAt) { if (e.updatedAt > best.updatedAt) best = e; continue; }
    if (e.id > best.id) best = e;
  }
  return best;
}

/** What a location means. Only two names are known; any other is an office of that name. */
export function kindOf(location: string): AyaKind {
  const l = location.trim().toLowerCase().replace(/[\s-]+/g, '');
  if (l === 'ooo' || l === 'outofoffice') return 'away';
  if (l === 'homeoffice' || l === 'home' || l === 'remote' || l === 'mobilesarbeiten') return 'home';
  return 'office';
}

/** What the office passes on about an entry. `conn`: the connection it came from, for the link into Aya. */
export function statusOf(e: PresenceEntry, conn = ''): AyaStatus {
  const note = e.note.replace(/\s+/g, ' ').slice(0, AYA_NOTE_MAX);
  return { location: e.location.slice(0, 60), kind: kindOf(e.location), ...(note ? { note } : {}), ...(e.color ? { color: e.color } : {}), recordId: e.id, conn };
}

/** Each entry that covers the day with the address of its person; entries of a person Aya does not list are dropped. Addresses in lower case. */
export function rowsOf(entries: PresenceEntry[], members: { id: string; email: string }[], day: string): { email: string; entry: PresenceEntry }[] {
  const emailOf = new Map(members.map(m => [m.id, m.email.toLowerCase()]));
  return entries.filter(e => coversDay(e, day) && emailOf.has(e.personId)).map(entry => ({ email: emailOf.get(entry.personId)!, entry }));
}

/**
 * Today's status per mail address, from every connection that feeds presence: all entries of one
 * person, from whichever connection, are one list, and the one that holds is chosen as `pickEntry`
 * says (by hand before made by Aya, then changed last). Someone listed in two organisations of Aya
 * is so shown with what they entered last by hand.
 */
export function mergeStatuses(sources: { conn: string; rows: { email: string; entry: PresenceEntry }[] }[]): Map<string, AyaStatus> {
  const byEmail = new Map<string, { entry: PresenceEntry; conn: string }[]>();
  for (const src of sources) for (const r of src.rows) {
    const list = byEmail.get(r.email);
    const item = { entry: r.entry, conn: src.conn };
    if (list) list.push(item); else byEmail.set(r.email, [item]);
  }
  const out = new Map<string, AyaStatus>();
  for (const [email, list] of byEmail) {
    const picked = pickEntry(list.map(i => i.entry));
    const from = list.find(i => i.entry === picked)!;
    out.set(email, statusOf(from.entry, from.conn));
  }
  return out;
}

/** The same for one connection. */
export function statusesByEmail(entries: PresenceEntry[], members: { id: string; email: string }[], day: string, conn = ''): Map<string, AyaStatus> {
  return mergeStatuses([{ conn, rows: rowsOf(entries, members, day) }]);
}

/** The status of each member of the office, by member id: matched by their sign-in name or mail address, in any case. */
export function statusesByMember(byEmail: Map<string, AyaStatus>, members: { id: string; emails: string[] }[]): Map<string, AyaStatus> {
  const out = new Map<string, AyaStatus>();
  for (const m of members) {
    for (const email of m.emails) {
      const s = email && byEmail.get(email.trim().toLowerCase());
      if (s) { out.set(m.id, s); break; }
    }
  }
  return out;
}

/** Today in a time zone, as YYYY-MM-DD. */
export function dayIn(timeZone: string, at = Date.now()): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(at));
  const get = (t: string) => parts.find(p => p.type === t)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

// ---- asking Aya -----------------------------------------------------------------------------------

/** Why a sync did not work, as the code the page chooses its words by. */
export type AyaProblem = 'not_configured' | 'switched_off' | 'unauthorized' | 'forbidden' | 'not_found' | 'no_presence_list' | 'timeout' | 'network' | 'server' | 'bad_answer';
export class AyaError extends Error {
  constructor(readonly code: AyaProblem, readonly status = 0, detail = '') { super(detail || code); }
  /** Worth another try a moment later: Aya was slow, not reachable or had a problem of its own. */
  get passing(): boolean { return this.code === 'timeout' || this.code === 'network' || this.code === 'server'; }
}

export interface AyaClientOptions {
  baseUrl: string; key: string;
  fetch?: typeof fetch; timeoutMs?: number; retryMs?: number[]; sleep?: (ms: number) => Promise<void>;
}

/**
 * Reads lists of an organisation of Aya with its API key. Read only. One key reaches every
 * workspace of the organisation its user may open; each list is read through the workspace that
 * owns it (another workspace answers an empty list, and computes some fields wrongly).
 */
export class AyaClient {
  private fetch: typeof fetch;
  private timeoutMs: number;
  private retryMs: number[];
  private sleep: (ms: number) => Promise<void>;
  /** How many requests were sent, for the log. */
  requests = 0;
  constructor(private o: AyaClientOptions) {
    this.fetch = o.fetch ?? fetch;
    this.timeoutMs = o.timeoutMs ?? AYA_TIMEOUT_MS;
    this.retryMs = o.retryMs ?? AYA_RETRY_MS;
    this.sleep = o.sleep ?? (ms => new Promise(r => setTimeout(r, ms)));
  }

  urlOf(workspace: string, spec: string, query: AyaQuery): string {
    const base = this.o.baseUrl.replace(/\/+$/, '');
    return `${base}/api/workspaces/${encodeURIComponent(workspace)}/records/${encodeURIComponent(spec)}?query=${encodeURIComponent(JSON.stringify(query))}`;
  }

  /** One page, with repeats for what may pass. */
  async page(workspace: string, spec: string, query: AyaQuery): Promise<AyaRecord[]> {
    for (let attempt = 0; ; attempt++) {
      try { return await this.once(workspace, spec, query); } catch (err) {
        const e = err instanceof AyaError ? err : new AyaError('network', 0, String((err as Error)?.message ?? err));
        if (!e.passing || attempt >= this.retryMs.length) throw e;
        await this.sleep(this.retryMs[attempt]);
      }
    }
  }

  /** One page, one request, no repeat: for a caller that counts its tries itself (busy.ts). */
  pageOnce(workspace: string, spec: string, query: AyaQuery): Promise<AyaRecord[]> { return this.once(workspace, spec, query); }

  private async once(workspace: string, spec: string, query: AyaQuery): Promise<AyaRecord[]> {
    this.requests++;
    let res: Response;
    try {
      res = await this.fetch(this.urlOf(workspace, spec, query), { headers: { authorization: `Bearer ${this.o.key}`, accept: 'application/json' }, signal: AbortSignal.timeout(this.timeoutMs), redirect: 'error' });
    } catch (err) {
      const name = (err as Error)?.name;
      if (name === 'TimeoutError' || name === 'AbortError') throw new AyaError('timeout');
      throw new AyaError('network', 0, String((err as Error)?.message ?? err));
    }
    if (res.status === 401) { await res.body?.cancel(); throw new AyaError('unauthorized', res.status); }
    if (res.status === 403) { await res.body?.cancel(); throw new AyaError('forbidden', res.status); }
    if (res.status === 404) { await res.body?.cancel(); throw new AyaError('not_found', res.status); }
    if (res.status === 429 || res.status >= 500) { await res.body?.cancel(); throw new AyaError('server', res.status); }
    if (!res.ok) { await res.body?.cancel(); throw new AyaError('bad_answer', res.status); }
    let body: unknown;
    try { body = await res.json(); } catch (err) {
      if ((err as Error)?.name === 'TimeoutError' || (err as Error)?.name === 'AbortError') throw new AyaError('timeout');
      throw new AyaError('bad_answer', res.status, 'not JSON');
    }
    if (!Array.isArray(body)) throw new AyaError('bad_answer', res.status, 'not a list');
    return body.filter((r): r is AyaRecord => !!r && typeof r === 'object' && typeof (r as AyaRecord).id === 'string');
  }

  /** Every page of a list, until one comes back short. */
  async all(workspace: string, spec: string, queryAt: (offset: number) => AyaQuery): Promise<AyaRecord[]> {
    const out: AyaRecord[] = [];
    for (let n = 0; n < AYA_MAX_PAGES; n++) {
      const q = queryAt(out.length), limit = q.pagination?.limit ?? AYA_PAGE;
      const page = await this.page(workspace, spec, q);
      out.push(...page);
      if (page.length < limit) return out;
    }
    throw new AyaError('bad_answer', 0, `more than ${AYA_MAX_PAGES} pages`);
  }

  /** Whether a list has a record in a workspace. An empty answer may also mean: not this list's workspace. */
  async hasAny(workspace: string, spec: string): Promise<boolean> { return (await this.page(workspace, spec, anyQuery())).length > 0; }

  /** The active members and their addresses. */
  async people(workspace: string): Promise<{ id: string; email: string }[]> {
    return (await this.all(workspace, AYA_MEMBERS_SPEC, offset => membersQuery(offset))).map(readMember).filter((m): m is { id: string; email: string } => !!m);
  }

  /** Today's entries (through `presenceWs`) and the members they belong to (through `peopleWs`). */
  async today(presenceWs: string, peopleWs: string, day: string): Promise<{ entries: PresenceEntry[]; members: { id: string; email: string }[] }> {
    let raw: AyaRecord[];
    try { raw = await this.all(presenceWs, AYA_PRESENCE_SPEC, offset => presenceQuery(day, offset)); } catch (err) {
      // Not found: the workspace, or only the list? A workspace that answers for members has no list of presence.
      if (!(err instanceof AyaError) || err.code !== 'not_found') throw err;
      await this.page(presenceWs, AYA_MEMBERS_SPEC, anyQuery());
      throw new AyaError('no_presence_list', 404);
    }
    const entries = raw.map(readEntry).filter((e): e is PresenceEntry => !!e && coversDay(e, day));
    // The members only when there is someone to find: a day without entries asks Aya once.
    return { entries, members: entries.length ? await this.people(peopleWs) : [] };
  }
}

// ---- the key, kept encrypted ----------------------------------------------------------------------

/**
 * The API key is kept in the database encrypted with AES-256-GCM, with a key made from
 * SESSION_SECRET (required in production), else from the client secret of the app registration,
 * else from a random secret the database keeps for itself (a development machine without either:
 * then the encryption only keeps the key out of a casual look at the file). A key that can no
 * longer be read (the secret was replaced) counts as none: an owner enters it again.
 *
 * `bound`, the id of the connection, is authenticated with it (AES-GCM additional data): a stored
 * key copied to the setting of another connection cannot be read there.
 */
export class KeyBox {
  private key: Buffer;
  constructor(secret: string) { this.key = createHash('sha256').update(`vo-aya-key:${secret}`).digest(); }
  seal(text: string, bound: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    cipher.setAAD(Buffer.from(`aya-connection:${bound}`, 'utf8'));
    const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
  }
  /** Null when it cannot be read. */
  open(stored: string, bound: string): string | null {
    try {
      const raw = Buffer.from(stored, 'base64');
      const decipher = createDecipheriv('aes-256-gcm', this.key, raw.subarray(0, 12));
      decipher.setAAD(Buffer.from(`aya-connection:${bound}`, 'utf8'));
      decipher.setAuthTag(raw.subarray(12, 28));
      return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
    } catch { return null; }
  }
}

// ---- the connections, the settings and the timer ---------------------------------------------------

export const AYA_FEATURES = ['presence'] as const;
export type AyaFeature = (typeof AYA_FEATURES)[number];
/** What a connection feeds of a feature: on or off, and the workspace that owns the feature's list. */
export interface AyaFeatureSetting { on: boolean; workspace: string }

/**
 * One connection to Aya: an organisation, read with one API key. An office may have several (one
 * per organisation). People (`staff`, to find someone by address) are read through the
 * workspace that owns them, each feature through the workspace that owns its list. The key is not
 * part of this: it is kept apart, encrypted (`KeyBox`).
 */
export interface AyaConnection {
  id: string;
  label: string;
  baseUrl: string;
  /** The organisation in Aya, to tell connections apart. May be empty. */
  orgId: string;
  enabled: boolean;
  /** The workspace that owns the list `staff`. */
  peopleWorkspace: string;
  features: Record<AyaFeature, AyaFeatureSetting>;
}
export const AYA_MAX_CONNECTIONS = 20;

/** Where the settings are kept in the settings table. */
export const AYA_KEYS = { enabled: 'aya.enabled', connections: 'aya.connections', keyOf: (id: string) => `aya.key.${id}`, seal: 'aya.seal' } as const;

export interface AyaStore {
  setting(key: string): string | undefined;
  setSetting(key: string, value: string): void;
  deleteSetting(key: string): void;
}

/** What the owners see of the last sync of a connection. Never the key, never anything Aya answered beyond numbers. */
export interface AyaSyncState {
  /** When the last sync ended, ms; null before the first. */
  at: number | null;
  ok: boolean;
  /** Entries of today Aya listed, and how many members of the office they matched. */
  entries: number;
  matched: number;
  problem: AyaProblem | null;
  /** The HTTP status Aya answered with, where one is the reason. */
  status: number;
  /** When the statuses now shown were read (the last sync that worked), ms. */
  goodAt: number | null;
}
const FRESH: AyaSyncState = { at: null, ok: false, entries: 0, matched: 0, problem: null, status: 0, goodAt: null };

/** What "test the connection" says: for people and each feature, whether its list could be read, and whether it had anything. */
export type AyaListCheck = 'ok' | 'empty' | 'off' | AyaProblem;
export interface AyaTestResult { ok: boolean; problem: AyaProblem | null; status: number; people: AyaListCheck; presence: AyaListCheck; entries: number; matched: number }

export interface AyaConnectionView extends AyaConnection {
  /** Whether a key is kept. The key itself never leaves the server. */
  keySaved: boolean;
  sync: AyaSyncState;
}
export interface AyaSettingsView { enabled: boolean; features: readonly AyaFeature[]; connections: AyaConnectionView[] }

/** What an owner may change of a connection. `key`: a new one, null to remove it, undefined to keep it. */
export type AyaConnectionChange = Partial<Omit<AyaConnection, 'id' | 'features'>> & { features?: Partial<Record<AyaFeature, Partial<AyaFeatureSetting>>>; key?: string | null };

export interface AyaSyncDeps {
  store: AyaStore;
  /** The secret the keys are encrypted with, see `KeyBox`; null where the server has none of its own. */
  secret: string | null;
  /** The members of the office to match: id and every address they are known by. */
  members: () => { id: string; emails: string[] }[];
  /** Hands the statuses to the state every page has: all of them, every time. */
  publish: (byMember: Map<string, AyaStatus>) => void;
  /** Hands over where each connection's web app is, for links into Aya; null while Aya is off. */
  places: (places: Record<string, AyaWeb> | null) => void;
  log: (action: string, fields: Record<string, unknown>) => void;
  timeZone: string;
  pollMs?: number;
  fetch?: typeof fetch;
  timeoutMs?: number;
  retryMs?: number[];
  now?: () => number;
  newId?: () => string;
  /** The wait between two tests of a connection, any connection (AYA_TEST_GAP_MS; 0: none). */
  testGapMs?: number;
}

const blankFeatures = (): Record<AyaFeature, AyaFeatureSetting> => Object.fromEntries(AYA_FEATURES.map(f => [f, { on: false, workspace: '' }])) as Record<AyaFeature, AyaFeatureSetting>;
function withFeatures(base: Record<AyaFeature, AyaFeatureSetting>, change?: AyaConnectionChange['features']): Record<AyaFeature, AyaFeatureSetting> {
  const out = { ...base };
  for (const f of AYA_FEATURES) out[f] = { ...base[f], ...(change?.[f] ?? {}) };
  return out;
}

export class AyaSync {
  private box: KeyBox;
  private timer: NodeJS.Timeout | null = null;
  private dayTimer: NodeJS.Timeout | null = null;
  private running: Promise<void> | null = null;
  /** Asked again while one ran: once it ends, one more. */
  private again = false;
  /** The last good answer of each connection, for the day it was read for. */
  private good = new Map<string, { rows: { email: string; entry: PresenceEntry }[]; day: string; at: number }>();
  private byEmail = new Map<string, AyaStatus>();
  private shownCount = 0;
  private now: () => number;
  private warned = new Set<string>();
  private testedAt = -Infinity;
  private states = new Map<string, AyaSyncState>();

  constructor(private d: AyaSyncDeps) {
    this.now = d.now ?? Date.now;
    let secret = d.secret;
    if (!secret) {
      secret = d.store.setting(AYA_KEYS.seal) ?? null;
      if (!secret) { secret = randomBytes(32).toString('hex'); d.store.setSetting(AYA_KEYS.seal, secret); }
    }
    this.box = new KeyBox(secret);
  }

  // ---- settings ----

  /** The master switch: off, nothing of Aya is asked or shown, whatever the connections say. */
  get enabled(): boolean { return this.d.store.setting(AYA_KEYS.enabled) === '1'; }
  connections(): AyaConnection[] {
    try {
      const list = JSON.parse(this.d.store.setting(AYA_KEYS.connections) ?? '[]');
      return Array.isArray(list) ? list.map(c => ({ ...c, features: withFeatures(blankFeatures(), c.features) })) : [];
    } catch { return []; }
  }
  connection(id: string): AyaConnection | undefined { return this.connections().find(c => c.id === id); }
  private saveConnections(list: AyaConnection[]): void { this.d.store.setSetting(AYA_KEYS.connections, JSON.stringify(list)); }
  /** The key of a connection, or null where none is kept or it cannot be read. Only for the request to Aya. */
  private key(id: string): string | null {
    const stored = this.d.store.setting(AYA_KEYS.keyOf(id));
    if (!stored) return null;
    const key = this.box.open(stored, id);
    if (key === null && !this.warned.has(id)) { this.warned.add(id); this.d.log('aya.key.unreadable', { connection: id, why: 'the stored key cannot be read: the secret it was encrypted with was replaced, or it belongs to another connection. An owner enters it again' }); }
    return key;
  }
  keySaved(id: string): boolean { return this.key(id) !== null; }
  /** Whether a feature of a connection can be read: a key, the people's workspace and the feature's. */
  ready(c: AyaConnection, feature: AyaFeature): boolean { return !!c.peopleWorkspace && !!c.features[feature].workspace && this.keySaved(c.id); }
  /** The names of the organisations that feed where people work today now: none while it is off (the privacy page). */
  presenceSources(): string[] { return this.feeding('presence').map(c => c.label); }
  /** The connections that feed a feature now. */
  private feeding(feature: AyaFeature): AyaConnection[] {
    return this.enabled ? this.connections().filter(c => c.enabled && c.features[feature].on && this.ready(c, feature)) : [];
  }

  view(): AyaSettingsView {
    return {
      enabled: this.enabled, features: AYA_FEATURES,
      connections: this.connections().map(c => ({ ...c, keySaved: this.keySaved(c.id), sync: { ...(this.states.get(c.id) ?? FRESH) } })),
    };
  }

  setEnabled(on: boolean): boolean {
    if (on === this.enabled) return false;
    this.d.store.setSetting(AYA_KEYS.enabled, on ? '1' : '0');
    return true;
  }

  /** A new connection; its id. Presence is on unless said otherwise. */
  add(change: AyaConnectionChange): string {
    const id = this.d.newId?.() ?? randomBytes(6).toString('hex');
    const c: AyaConnection = { id, label: '', baseUrl: AYA_DEFAULT_URL, orgId: '', enabled: true, peopleWorkspace: '', ...pickFields(change), features: withFeatures({ ...blankFeatures(), presence: { on: true, workspace: '' } }, change.features) };
    this.saveConnections([...this.connections(), c]);
    if (typeof change.key === 'string') this.d.store.setSetting(AYA_KEYS.keyOf(id), this.box.seal(change.key, id));
    return id;
  }

  /**
   * Writes what an owner changed of a connection. A new address of Aya drops a kept key unless a
   * new one comes with it: the key is not sent to a server it was not given for. Returns what
   * changed, for the record (no values of the key).
   */
  update(id: string, change: AyaConnectionChange): Record<string, string | boolean> | null {
    const list = this.connections(), at = list.findIndex(c => c.id === id);
    if (at < 0) return null;
    const before = list[at], after: AyaConnection = { ...before, ...pickFields(change), features: withFeatures(before.features, change.features) };
    const changed: Record<string, string | boolean> = {};
    for (const k of ['label', 'baseUrl', 'orgId', 'peopleWorkspace', 'enabled'] as const) if (after[k] !== before[k]) changed[k] = after[k];
    for (const f of AYA_FEATURES) {
      if (after.features[f].on !== before.features[f].on) changed[`${f}.on`] = after.features[f].on;
      if (after.features[f].workspace !== before.features[f].workspace) changed[`${f}.workspace`] = after.features[f].workspace;
    }
    list[at] = after;
    this.saveConnections(list);
    const s = this.d.store, keyAt = AYA_KEYS.keyOf(id);
    if ((change.key === null || ('baseUrl' in changed && change.key === undefined)) && s.setting(keyAt)) { s.deleteSetting(keyAt); changed.key = 'removed'; }
    if (typeof change.key === 'string') { s.setSetting(keyAt, this.box.seal(change.key, id)); changed.key = 'replaced'; this.warned.delete(id); }
    return changed;
  }

  remove(id: string): boolean {
    const list = this.connections();
    if (!list.some(c => c.id === id)) return false;
    this.saveConnections(list.filter(c => c.id !== id));
    this.d.store.deleteSetting(AYA_KEYS.keyOf(id));
    return true;
  }

  /**
   * A reader of a connection for the other parts of the office that read Aya (busy.ts): only while
   * the master switch and the connection are on and its key can be read. Null otherwise. The key
   * stays inside the reader.
   */
  reader(id: string): AyaClient | null {
    const c = this.connection(id);
    if (!c || !c.enabled || !this.enabled) return null;
    const key = this.key(id);
    return key ? this.client(c, key) : null;
  }
  /** Told after every change of the settings (the master switch, a connection added, changed or removed). */
  onSettings: (() => void) | null = null;

  /** After a change of the settings: what no longer feeds presence goes at once, without a request; the rest is read anew now. */
  settingsChanged(): void {
    this.onSettings?.();
    const feeding = new Set(this.feeding('presence').map(c => c.id));
    for (const id of [...this.states.keys()]) if (!feeding.has(id)) this.states.delete(id);
    // A changed connection is read anew: what it said before may be of another workspace.
    this.good.clear();
    this.show();
    if (feeding.size) void this.sync();
  }

  // ---- the timer ----

  start(): void {
    this.stop();
    this.timer = setInterval(() => { if (this.feeding('presence').length) void this.sync(); }, this.d.pollMs ?? AYA_POLL_MS);
    // A new day: asked at once, and nothing of yesterday is shown meanwhile.
    let day = this.today();
    this.dayTimer = setInterval(() => {
      const now = this.today();
      if (now === day) return;
      day = now;
      for (const [id, g] of [...this.good]) if (g.day !== now) this.good.delete(id);
      this.show();
      if (this.feeding('presence').length) void this.sync();
    }, 60000);
    this.timer.unref?.(); this.dayTimer.unref?.();
    this.show();
    if (this.feeding('presence').length) void this.sync();
  }
  stop(): void {
    if (this.timer) clearInterval(this.timer);
    if (this.dayTimer) clearInterval(this.dayTimer);
    this.timer = this.dayTimer = null;
  }

  today(): string { return dayIn(this.d.timeZone, this.now()); }

  /** A member who came into the office since the last sync: their status from that sync. */
  statusFor(emails: string[]): AyaStatus | null {
    if (!this.enabled) return null;
    for (const e of emails) { const s = e && this.byEmail.get(e.trim().toLowerCase()); if (s) return s; }
    return null;
  }

  /** Asks every connection that feeds presence, now. One round at a time: asked while one runs, one more follows it. Never throws. */
  sync(): Promise<void> {
    if (this.running) { this.again = true; return this.running; }
    this.running = this.round().finally(() => {
      this.running = null;
      if (this.again) { this.again = false; void this.sync(); }
    });
    return this.running;
  }

  /**
   * "Test the connection": reads, with what is saved, the people and each feature that is on,
   * while the master switch is on, and says for each whether it could be read and whether it had
   * anything. An empty list is a warning: Aya answers a workspace that does not own a list with an
   * empty one. A connection that is switched on is also synced, so what it read is shown.
   */
  /** Seconds until the next test may ask Aya, 0 when it may now. */
  testWait(): number {
    const left = this.testedAt + (this.d.testGapMs ?? AYA_TEST_GAP_MS) - this.now();
    return left > 0 ? Math.ceil(left / 1000) : 0;
  }

  async test(id: string): Promise<AyaTestResult> {
    const none: AyaTestResult = { ok: false, problem: null, status: 0, people: 'off', presence: 'off', entries: 0, matched: 0 };
    const c = this.connection(id);
    if (!c) return { ...none, problem: 'not_found' };
    if (!this.enabled) return { ...none, problem: 'switched_off' };
    const key = this.key(c.id);
    if (!key || !c.peopleWorkspace) return { ...none, problem: 'not_configured' };
    this.testedAt = this.now();
    const client = this.client(c, key);
    const check = async (ws: string, spec: string): Promise<{ result: AyaListCheck; status: number }> => {
      try { return { result: (await client.hasAny(ws, spec)) ? 'ok' : 'empty', status: 0 }; } catch (err) { const e = problemOf(err); return { result: e.code, status: e.status }; }
    };
    const people = await check(c.peopleWorkspace, AYA_MEMBERS_SPEC);
    const presence: { result: AyaListCheck; status: number } = !c.features.presence.on ? { result: 'off', status: 0 }
      : !c.features.presence.workspace ? { result: 'not_configured', status: 0 }
      : await check(c.features.presence.workspace, AYA_PRESENCE_SPEC);
    if (presence.result === 'not_found' && people.result === 'ok' && c.features.presence.workspace === c.peopleWorkspace) presence.result = 'no_presence_list';
    const results = [people, presence].filter(r => r.result !== 'off');
    const failed = results.find(r => r.result !== 'ok' && r.result !== 'empty');
    let entries = 0, matched = 0;
    if (!failed && c.enabled && c.features.presence.on) {
      await this.sync(); await this.sync();
      const st = this.states.get(c.id);
      entries = st?.entries ?? 0; matched = st?.matched ?? 0;
    }
    return {
      ok: !failed, problem: failed ? (failed.result as AyaProblem) : null, status: failed?.status ?? 0,
      people: people.result, presence: presence.result, entries, matched,
    };
  }

  private client(c: AyaConnection, key: string): AyaClient {
    return new AyaClient({ baseUrl: c.baseUrl, key, fetch: this.d.fetch, timeoutMs: this.d.timeoutMs, retryMs: this.d.retryMs });
  }

  private async round(): Promise<void> {
    const day = this.today();
    await Promise.all(this.feeding('presence').map(c => this.one(c, day)));
    this.show();
  }

  private async one(c: AyaConnection, day: string): Promise<void> {
    const key = this.key(c.id);
    if (!key) return;
    const client = this.client(c, key), sig = JSON.stringify([c.baseUrl, c.peopleWorkspace, c.features.presence]);
    try {
      const read = await client.today(c.features.presence.workspace, c.peopleWorkspace, day);
      // Changed while Aya answered: the answer is not for what holds now.
      const now = this.connection(c.id);
      if (!now || !this.enabled || this.key(c.id) !== key || JSON.stringify([now.baseUrl, now.peopleWorkspace, now.features.presence]) !== sig) return;
      const rows = rowsOf(read.entries, read.members, day);
      this.good.set(c.id, { rows, day, at: this.now() });
      this.states.set(c.id, { at: this.now(), ok: true, entries: read.entries.length, matched: 0, problem: null, status: 0, goodAt: this.now() });
      this.d.log('aya.sync.ok', { connection: c.id, entries: read.entries.length, people: new Set(rows.map(r => r.email)).size, requests: client.requests });
    } catch (err) {
      const e = problemOf(err);
      // What was read last is kept for a while; what is older than that, or of another day, goes.
      const g = this.good.get(c.id);
      if (g && (this.now() - g.at > AYA_KEEP_MS || g.day !== day)) this.good.delete(c.id);
      this.states.set(c.id, { at: this.now(), ok: false, entries: 0, matched: 0, problem: e.code, status: e.status, goodAt: this.good.get(c.id)?.at ?? null });
      // The detail is what went wrong, never the key: the key is in no message this module makes, and a message from the network carries no headers.
      this.d.log('aya.sync.failed', { connection: c.id, problem: e.code, status: e.status, detail: e.message.slice(0, 200), keptFromMinutesAgo: this.good.has(c.id) ? Math.round((this.now() - this.good.get(c.id)!.at) / 60000) : null });
    }
  }

  /** Puts together what every connection that feeds presence read last, and hands it on. */
  private show(): void {
    const feeding = this.feeding('presence'), ids = new Set(feeding.map(c => c.id));
    const now = this.now();
    for (const [id, g] of [...this.good]) if (!ids.has(id) || now - g.at > AYA_KEEP_MS) this.good.delete(id);
    const merged = mergeStatuses(feeding.filter(c => this.good.has(c.id)).map(c => ({ conn: c.id, rows: this.good.get(c.id)!.rows })));
    // Each status links to its record, in the workspace it was read through.
    const conns = new Map(feeding.map(c => [c.id, c]));
    for (const st of merged.values()) {
      const c = conns.get(st.conn ?? '');
      if (c && st.recordId) st.link = ayaRecordLink({ web: ayaWebOrigin(c.baseUrl), workspace: c.features.presence.workspace }, AYA_PRESENCE_SPEC, st.recordId);
    }
    this.byEmail = merged;
    const byMember = statusesByMember(this.byEmail, this.d.members());
    for (const c of feeding) {
      const st = this.states.get(c.id);
      if (st) st.matched = [...byMember.values()].filter(s => s.conn === c.id).length;
    }
    this.shownCount = byMember.size;
    const places = this.enabled ? Object.fromEntries(this.connections().filter(c => c.enabled).map(c => [c.id, { web: ayaWebOrigin(c.baseUrl), ...(c.orgId ? { org: c.orgId } : {}) }])) : null;
    this.d.places(places && Object.keys(places).length ? places : null);
    this.d.publish(byMember);
  }

  /** How many members are shown with a status now. */
  get shown(): number { return this.shownCount; }
}

const problemOf = (err: unknown): AyaError => (err instanceof AyaError ? err : new AyaError('network', 0, String((err as Error)?.message ?? err)));
function pickFields(change: AyaConnectionChange): Partial<AyaConnection> {
  const out: Partial<AyaConnection> = {};
  for (const k of ['label', 'baseUrl', 'orgId', 'peopleWorkspace', 'enabled'] as const) if (change[k] !== undefined) (out as any)[k] = change[k];
  return out;
}
