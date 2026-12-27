/**
 * A stand-in for Aya's REST API on this machine, for the tests of aya.ts and the browser tests:
 * `GET /api/workspaces/:workspace/records/:spec?query=<Query as JSON>` with a bearer key, the way
 * the office reads it. It applies the filter, the sorting and the pagination of the query itself,
 * so a test sees whether the office asked for the right records, not only whether it can read them.
 *
 * Nothing here talks to the real Aya. Names and addresses in the tests are made up.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface MockAyaRecord { id: string; createdAt?: string; updatedAt?: string; values: Record<string, unknown>; [field: string]: unknown }
export interface MockAya {
  url: string;
  workspace: string;
  key: string;
  /** Records by spec, of `workspace`. Change them at will between requests. */
  records: Record<string, MockAyaRecord[]>;
  /** Further workspaces of the same organisation, each with its records by spec (Aya keeps a list in the workspace that owns it). */
  workspaces: Record<string, Record<string, MockAyaRecord[]>>;
  /** Workspaces the key may not open: answered with 403. */
  forbidden: Set<string>;
  /** Every request as it came: the workspace, the spec, the query and the authorization header. */
  requests: { workspace: string; spec: string; query: any; authorization: string }[];
  /** The next requests are answered with this status (and nothing else) while it is set. */
  failWith: number | null;
  /** Waits this long before answering. */
  delayMs: number;
  close(): Promise<void>;
}

const snake = (s: string) => s.replace(/[A-Z]/g, c => `_${c.toLowerCase()}`);
const field = (r: MockAyaRecord, brick: string, key: string): unknown => {
  if (brick === 'system' || brick === '') return (r as any)[key] ?? null;
  return r.values[`${snake(brick)}__${snake(key)}`] ?? null;
};
const compare = (a: unknown, b: unknown): number => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0);

/** Whether a record passes a filter node of Aya's Query, for the comparators the office uses (and a few more). */
export function passes(r: MockAyaRecord, node: any): boolean {
  if (!node) return true;
  if (node.nodeType === 'never') return false;
  if (node.nodeType === 'group') {
    const results = (node.children ?? []).map((c: any) => passes(r, c));
    return node.logic === 'or' ? results.some(Boolean) : results.every(Boolean);
  }
  if (node.nodeType !== 'condition') throw new Error(`unknown node ${node.nodeType}`);
  if (node.valueType === 'dateExpression' && node.value !== 'now()') throw new Error(`date expression ${node.value} is not supported here`);
  if (node.valueType !== undefined && node.valueType !== 'constant' && node.valueType !== 'dateExpression') throw new Error(`value type ${node.valueType} is not supported here`);
  const v = field(r, node.brickTechName, node.brickValueKey), x = node.valueType === 'dateExpression' ? new Date().toISOString() : node.value;
  switch (node.comparator) {
    case 'isNull': return v === null;
    case 'isNotNull': return v !== null;
    case 'equal': return v !== null && compare(v, x) === 0;
    case 'notEqual': return v === null || compare(v, x) !== 0;
    case 'lessThan': return v !== null && compare(v, x) < 0;
    case 'lessThanEqual': return v !== null && compare(v, x) <= 0;
    case 'greaterThan': return v !== null && compare(v, x) > 0;
    case 'greaterThanEqual': return v !== null && compare(v, x) >= 0;
    case 'inList': return Array.isArray(x) && x.some(y => compare(v, y) === 0);
    default: throw new Error(`comparator ${node.comparator} is not supported here`);
  }
}

/** What a list answers to a query: filtered, sorted, one page. Throws for a query the real API would refuse. */
export function answer(records: MockAyaRecord[], query: any): MockAyaRecord[] {
  for (const k of ['filter', 'sorting', 'pagination']) if (!(k in query)) throw new Error(`query without ${k}`);
  for (const k of Object.keys(query)) if (!['filter', 'sorting', 'pagination'].includes(k)) throw new Error(`query with ${k}`);
  let out = records.filter(r => passes(r, query.filter));
  for (const s of [...(query.sorting ?? [])].reverse()) out = [...out].sort((a, b) => compare(field(a, s.brickTechName, s.brickValueKey), field(b, s.brickTechName, s.brickValueKey)) * (s.descending ? -1 : 1));
  if (query.pagination) {
    const { limit, offset } = query.pagination;
    if (!Number.isInteger(limit) || limit <= 0 || !Number.isInteger(offset) || offset < 0) throw new Error('bad pagination');
    out = out.slice(offset, offset + limit);
  }
  return out;
}

export async function mockAya(o: { workspace?: string; key?: string; port?: number } = {}): Promise<MockAya> {
  const state = {
    workspace: o.workspace ?? 'wstest', key: o.key ?? 'aya-test-key-not-real',
    records: {} as Record<string, MockAyaRecord[]>, workspaces: {} as MockAya['workspaces'], forbidden: new Set<string>(), requests: [] as MockAya['requests'], failWith: null as number | null, delayMs: 0,
  };
  const send = (res: ServerResponse, status: number, body: unknown) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
  const server: Server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const m = /^\/api\/workspaces\/([^/]+)\/records\/([^/]+)$/.exec(url.pathname);
    const authorization = String(req.headers.authorization ?? '');
    let query: any = null;
    try { query = JSON.parse(url.searchParams.get('query') ?? 'null'); } catch { /* answered below */ }
    if (m) state.requests.push({ workspace: decodeURIComponent(m[1]), spec: decodeURIComponent(m[2]), query, authorization });
    if (state.delayMs) await new Promise(r => setTimeout(r, state.delayMs));
    if (res.destroyed) return;
    if (req.method !== 'GET' || !m) return send(res, 404, { error: 'not found' });
    if (state.failWith) return send(res, state.failWith, { error: 'failing as asked' });
    if (authorization !== `Bearer ${state.key}`) return send(res, 401, { error: 'unauthorized' });
    const ws = decodeURIComponent(m[1]);
    if (state.forbidden.has(ws)) return send(res, 403, { error: 'forbidden' });
    const lists = ws === state.workspace ? state.records : state.workspaces[ws];
    if (!lists) return send(res, 404, { error: 'no such workspace' });
    const records = lists[decodeURIComponent(m[2])];
    if (!records) return send(res, 404, { error: 'no such list' });
    try { send(res, 200, answer(records, query ?? { filter: null, sorting: [], pagination: null })); } catch (err) { send(res, 400, { error: (err as Error).message }); }
  });
  await new Promise<void>(resolve => server.listen(o.port ?? 0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return Object.assign(state, {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>(resolve => { server.closeAllConnections?.(); server.close(() => resolve()); }),
  });
}

/** A presence entry as Aya answers it. `end` null: one day. */
export function presenceRecord(id: string, personId: string, location: string, start: string, end: string | null, more: Record<string, unknown> = {}, updatedAt = '2026-01-01T08:00:00+00:00'): MockAyaRecord {
  return {
    id, createdAt: updatedAt, updatedAt,
    values: {
      person__id: personId, office__id: `loc-${location}`, office__computed_title: location, office__computed_title_color: '#a0d6c1',
      period__start: start, period__end: end, remark__value: null, reference__record_spec_tech_name: null, generated__value: false,
      room_number__value: 3, desk_number__value: 7, ...more,
    },
  };
}
/** A member of the workspace as Aya answers it. */
export function memberRecord(id: string, email: string, first = 'Test', last = 'Person'): MockAyaRecord {
  return { id, values: { email__value: email, first_name__value: first, last_name__value: last, active__value: true } };
}

/**
 * A record of any list as Aya answers it, for the busy office (busy-feeds.ts): its values in their
 * snake-case columns, `computedTitle`, and when it was made and last changed (ISO, now by default).
 */
export function listRecord(id: string, values: Record<string, unknown>, o: { title?: string; createdAt?: string; updatedAt?: string } = {}): MockAyaRecord {
  const now = new Date().toISOString();
  return { id, createdAt: o.createdAt ?? now, updatedAt: o.updatedAt ?? o.createdAt ?? now, ...(o.title ? { computedTitle: o.title } : {}), values };
}
/** Changes a record as someone in Aya would: its values, and when it was last changed (now). */
export function touchRecord(r: MockAyaRecord, values: Record<string, unknown>): void {
  Object.assign(r.values, values);
  r.updatedAt = new Date().toISOString();
}

// ---- the life of the office (round two): records as Aya answers them, for the tests ----

/** A member of Aya with what the office's life reads of them (birthday, first day, streak, darts), for the feed `people`. */
export function personRecord(id: string, name: string, email: string, more: { birthday?: string; since?: string; streak?: number; elo?: number; games?: number } = {}): MockAyaRecord {
  return {
    id, computedTitle: name, createdAt: '2025-01-01T08:00:00Z', updatedAt: '2025-01-01T08:00:00Z',
    values: {
      email__value: email, active__value: true,
      birth_date__value: more.birthday ?? null, start_date__value: more.since ?? null, tracking_streak__value: more.streak ?? null,
      darts_rating__value: more.elo ?? null, darts_games_played__value: more.games ?? 0,
    },
  };
}
/** A ticket of Demo Org's ticket system: a bug (`category` defect) or a task of a sprint. */
export function ticketRecord(id: string, title: string, status: string, o: { assignee?: string; sprint?: string; category?: string } = {}): MockAyaRecord {
  const now = new Date().toISOString();
  // The computed title of a real ticket is not its title alone: the office reads `subject__value`.
  return { id, computedTitle: `${id} · ${title}`, createdAt: now, updatedAt: now, values: { subject__value: title, status__value: status, category__value: o.category ?? 'defect', assignee__id: o.assignee ?? null, iteration__id: o.sprint ?? null, details__value: 'Internal description, never shown' } };
}
