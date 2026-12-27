/**
 * Aya without the server: the query, paging, the choice among entries, matching by address,
 * several connections, and what happens when Aya is slow, refuses or is gone. Aya is a stand-in
 * (mock-aya.ts) or a fake `fetch`; nothing here reaches the real one. Names are made up.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ayaListLink, ayaRecordLink, ayaWebOrigin } from '@vo/shared';
import {
  AYA_KEEP_MS, AyaClient, AyaError, AyaSync, KeyBox, coversDay, dayIn, kindOf, membersQuery, mergeStatuses, pickEntry, presenceQuery, readEntry, statusOf,
  statusesByEmail, statusesByMember, type AyaStore, type PresenceEntry,
} from './aya.ts';
import { answer, memberRecord, mockAya, presenceRecord, type MockAya } from './mock-aya.ts';

const DAY = '2026-12-28';
const entry = (over: Partial<PresenceEntry> = {}): PresenceEntry => ({
  id: '01a', personId: 'p1', location: 'Berlin', color: null, start: DAY, end: null, note: '', auto: false, updatedAt: '2026-12-01T00:00:00Z', ...over,
});

describe('the query', () => {
  it('is a whole Query of Aya: filter, sorting and pagination, the dates as dates', () => {
    const q = presenceQuery(DAY, 400, 200);
    expect(Object.keys(q).sort()).toEqual(['filter', 'pagination', 'sorting']);
    expect(q.pagination).toEqual({ limit: 200, offset: 400 });
    expect(q.sorting).toEqual([{ brickTechName: 'system', brickValueKey: 'id', descending: false }]);
    expect(JSON.stringify(q.filter)).toContain('"cast":"date"');
    expect(membersQuery(0)).toMatchObject({ filter: { brickTechName: 'active', brickValueKey: 'value', comparator: 'equal', value: true }, sorting: q.sorting, pagination: { limit: 200, offset: 0 } });
  });

  it('asks for exactly the entries that cover the day', () => {
    const records = [
      presenceRecord('01a', 'p', 'Berlin', DAY, null), // today, one day
      presenceRecord('01b', 'p', 'Berlin', '2026-12-27', null), // yesterday, one day
      presenceRecord('01c', 'p', 'Berlin', '2026-12-20', '2026-12-31'), // a span over today
      presenceRecord('01d', 'p', 'Berlin', '2026-12-20', '2026-12-27'), // a span that ended yesterday
      presenceRecord('01e', 'p', 'Berlin', '2026-12-29', '2027-01-03'), // starts tomorrow
      presenceRecord('01f', 'p', 'Berlin', DAY, DAY), // today to today
      presenceRecord('01g', 'p', 'Berlin', '2026-12-01', DAY), // ends today
    ];
    expect(answer(records, presenceQuery(DAY)).map(r => r.id)).toEqual(['01a', '01c', '01f', '01g']);
  });

  it('is in the address as one JSON parameter, the workspace and list in the path', () => {
    const c = new AyaClient({ baseUrl: 'https://api.example.test/', key: 'k' });
    const url = new URL(c.urlOf('ws1', 'staff', membersQuery(0)));
    expect(url.origin + url.pathname).toBe('https://api.example.test/api/workspaces/ws1/records/staff');
    expect(JSON.parse(url.searchParams.get('query')!)).toEqual(membersQuery(0));
  });
});

describe('reading entries', () => {
  it('reads values nested under `values` and flat ones, and keeps only a plain hex colour', () => {
    const r = presenceRecord('01a', 'p1', 'Homeoffice', DAY, null, { office__computed_title_color: 'green', remark__value: ' ab 10 Uhr ' });
    expect(readEntry(r)).toMatchObject({ id: '01a', personId: 'p1', location: 'Homeoffice', color: null, note: 'ab 10 Uhr', end: null });
    expect(readEntry({ id: '01b', ...r.values, office__computed_title_color: '#A0D6C1' } as any)).toMatchObject({ id: '01b', color: '#a0d6c1' });
    expect(readEntry(presenceRecord('01c', '', 'Berlin', DAY, null))).toBeNull();
    expect(readEntry(presenceRecord('01d', 'p', '', DAY, null))).toBeNull();
  });

  it('knows Homeoffice and OOO in any case, and takes every other name as an office', () => {
    expect(kindOf('Homeoffice')).toBe('home');
    expect(kindOf('home office')).toBe('home');
    expect(kindOf('OOO')).toBe('away');
    expect(kindOf('ooo')).toBe('away');
    expect(kindOf('Berlin Tiefgarage')).toBe('office');
    expect(kindOf('Flensburg')).toBe('office');
  });

  it('passes on location, kind, note, colour and where the record is, and no room or desk', () => {
    const s = statusOf(entry({ location: 'Berlin', note: 'Workshop', color: '#a0d6c1' }), 'c1');
    expect(s).toEqual({ location: 'Berlin', kind: 'office', note: 'Workshop', color: '#a0d6c1', recordId: '01a', conn: 'c1' });
  });

  it('passes on the note of an entry made from an absence too, and counts the entry as made by Aya', () => {
    // The note of an entry made from an absence is shown like any other.
    expect(statusOf(entry({ location: 'OOO', note: 'Urlaub', auto: true }))).toEqual({ location: 'OOO', kind: 'away', note: 'Urlaub', recordId: '01a', conn: '' });
    const raw = readEntry(presenceRecord('01x', 'p', 'OOO', DAY, null, { reference__record_spec_tech_name: 'absences', remark__value: 'Urlaub' }))!;
    expect(raw.auto).toBe(true);
    expect(statusOf(raw).note).toBe('Urlaub');
  });

  it('checks the day again, also for an answer that ignored the filter', () => {
    expect(coversDay(entry(), DAY)).toBe(true);
    expect(coversDay(entry({ start: '2026-12-27' }), DAY)).toBe(false);
    expect(coversDay(entry({ start: '2026-12-27', end: DAY }), DAY)).toBe(true);
    expect(coversDay(entry({ start: '2026-12-29', end: '2026-12-30' }), DAY)).toBe(false);
  });
});

describe('several entries for one person', () => {
  it('takes one made by hand over one Aya made', () => {
    expect(pickEntry([entry({ id: '01a', auto: true, updatedAt: '2026-12-27' }), entry({ id: '01b', updatedAt: '2026-12-01' })])!.id).toBe('01b');
    expect(pickEntry([entry({ id: '01b', updatedAt: '2026-12-01' }), entry({ id: '01a', auto: true, updatedAt: '2026-12-27' })])!.id).toBe('01b');
  });
  it('then the one changed last, then the one made last', () => {
    expect(pickEntry([entry({ id: '01a', updatedAt: '2026-12-27' }), entry({ id: '01b', updatedAt: '2026-12-01' })])!.id).toBe('01a');
    expect(pickEntry([entry({ id: '01a' }), entry({ id: '01c' }), entry({ id: '01b' })])!.id).toBe('01c');
    expect(pickEntry([])).toBeNull();
  });
  it('over two connections the same way, and says which connection it came from', () => {
    const merged = mergeStatuses([
      { conn: 'c1', rows: [{ email: 'ada@example.test', entry: entry({ id: '01a', location: 'OOO', auto: true, updatedAt: '2026-12-27' }) }] },
      { conn: 'c2', rows: [{ email: 'ada@example.test', entry: entry({ id: '01b', location: 'Berlin', updatedAt: '2026-12-02' }) }, { email: 'ben@example.test', entry: entry({ id: '01c', location: 'Homeoffice' }) }] },
    ]);
    expect(merged.get('ada@example.test')).toMatchObject({ location: 'Berlin', conn: 'c2', recordId: '01b' });
    expect(merged.get('ben@example.test')).toMatchObject({ location: 'Homeoffice', conn: 'c2' });
  });
});

describe('matching', () => {
  it('finds members of the office by address, in any case, and nobody else', () => {
    const byEmail = statusesByEmail(
      [entry({ id: '01a', personId: 'p1', location: 'Homeoffice' }), entry({ id: '01b', personId: 'p2', location: 'Berlin' }), entry({ id: '01c', personId: 'p3' }), entry({ id: '01d', personId: 'p1', location: 'Berlin', auto: true })],
      [{ id: 'p1', email: 'ada@example.test' }, { id: 'p2', email: 'BEN@example.test' }],
      DAY,
    );
    expect([...byEmail.keys()].sort()).toEqual(['ada@example.test', 'ben@example.test']);
    expect(byEmail.get('ada@example.test')!.location).toBe('Homeoffice');
    const byMember = statusesByMember(byEmail, [{ id: 'm1', emails: ['Ada@Example.TEST'] }, { id: 'm2', emails: ['', 'ben@example.test'] }, { id: 'm3', emails: ['cleo@example.test'] }]);
    expect([...byMember.entries()].map(([id, s]) => [id, s.location])).toEqual([['m1', 'Homeoffice'], ['m2', 'Berlin']]);
  });

  it('takes today in the time zone of the office', () => {
    // 23:30 UTC on the 27th is already the 28th in Berlin.
    expect(dayIn('Europe/Berlin', Date.parse('2026-12-27T23:30:00Z'))).toBe('2026-12-28');
    expect(dayIn('UTC', Date.parse('2026-12-27T23:30:00Z'))).toBe('2026-12-27');
  });
});

describe('the client against the stand-in', () => {
  let aya: MockAya;
  beforeAll(async () => { aya = await mockAya(); });
  afterAll(async () => { await aya.close(); });

  it('pages through more than one page until a short one, with the key as bearer', async () => {
    aya.records.officePresence = Array.from({ length: 450 }, (_, i) => presenceRecord(`01${String(i).padStart(4, '0')}`, `p${i}`, i % 2 ? 'Homeoffice' : 'Berlin', DAY, null));
    aya.records.officePresence.push(presenceRecord('01zold', 'p0', 'Berlin', '2026-11-01', null));
    aya.records.staff = Array.from({ length: 450 }, (_, i) => memberRecord(`p${i}`, `person${i}@example.test`));
    aya.records.staff.push({ ...memberRecord('pgone', 'gone@example.test'), values: { ...memberRecord('pgone', 'gone@example.test').values, active__value: false } });
    aya.requests.length = 0;
    const c = new AyaClient({ baseUrl: aya.url, key: aya.key });
    const { entries, members } = await c.today(aya.workspace, aya.workspace, DAY);
    expect(entries).toHaveLength(450);
    expect(members).toHaveLength(450);
    expect(aya.requests.map(r => [r.spec, r.query.pagination.offset])).toEqual([
      ['officePresence', 0], ['officePresence', 200], ['officePresence', 400],
      ['staff', 0], ['staff', 200], ['staff', 400],
    ]);
    expect(new Set(aya.requests.map(r => r.authorization))).toEqual(new Set([`Bearer ${aya.key}`]));
  });

  it('asks for no members on a day without entries', async () => {
    aya.records.officePresence = [];
    aya.requests.length = 0;
    const c = new AyaClient({ baseUrl: aya.url, key: aya.key });
    expect(await c.today(aya.workspace, aya.workspace, DAY)).toEqual({ entries: [], members: [] });
    expect(aya.requests.map(r => r.spec)).toEqual(['officePresence']);
  });

  it('tells a workspace without the list of presence from one that is not there', async () => {
    const c = new AyaClient({ baseUrl: aya.url, key: aya.key, sleep: async () => {} });
    const kept = aya.records.officePresence;
    delete aya.records.officePresence;
    await expect(c.today(aya.workspace, aya.workspace, DAY)).rejects.toMatchObject({ code: 'no_presence_list' });
    await expect(c.today('other', 'other', DAY)).rejects.toMatchObject({ code: 'not_found' });
    aya.records.officePresence = kept;
  });

  it('says a wrong key, no access and a failing Aya as codes, and tries again only what may pass', async () => {
    const sleeps: number[] = [];
    const client = (key = aya.key) => new AyaClient({ baseUrl: aya.url, key, sleep: async ms => { sleeps.push(ms); } });
    await expect(client('wrong').today(aya.workspace, aya.workspace, DAY)).rejects.toMatchObject({ code: 'unauthorized', status: 401 });
    aya.failWith = 403;
    await expect(client().today(aya.workspace, aya.workspace, DAY)).rejects.toMatchObject({ code: 'forbidden', status: 403 });
    expect(sleeps).toEqual([]);
    aya.failWith = 503;
    aya.requests.length = 0;
    await expect(client().today(aya.workspace, aya.workspace, DAY)).rejects.toMatchObject({ code: 'server', status: 503 });
    expect(aya.requests).toHaveLength(3);
    expect(sleeps).toEqual([1000, 3000]);
    aya.failWith = null;
  });
});

describe('the client with a fake fetch', () => {
  const page = (records: unknown[]) => new Response(JSON.stringify(records), { status: 200, headers: { 'content-type': 'application/json' } });
  const client = (f: typeof fetch, timeoutMs = 50) => ({ today: (day: string) => new AyaClient({ baseUrl: 'https://api.example.test', key: 'secret-key', fetch: f, timeoutMs, retryMs: [1, 1] }).today('ws', 'ws', day) });

  it('gives up after a timeout and two more tries', async () => {
    let calls = 0;
    const slow: typeof fetch = (_url, init) => { calls++; return new Promise((_, reject) => init!.signal!.addEventListener('abort', () => reject(Object.assign(new Error('timed out'), { name: 'TimeoutError' })))); };
    await expect(client(slow).today(DAY)).rejects.toMatchObject({ code: 'timeout' });
    expect(calls).toBe(3);
  });

  it('comes through when a second try works', async () => {
    let calls = 0;
    const flaky: typeof fetch = async () => { calls++; if (calls === 1) throw new TypeError('fetch failed'); return page([]); };
    expect(await client(flaky).today(DAY)).toEqual({ entries: [], members: [] });
    expect(calls).toBe(2);
  });

  it('takes an answer that is no list for a bad answer, and does not repeat it', async () => {
    let calls = 0;
    const odd: typeof fetch = async () => { calls++; return new Response('{"error":"x"}', { status: 200 }); };
    await expect(client(odd).today(DAY)).rejects.toMatchObject({ code: 'bad_answer' });
    expect(calls).toBe(1);
  });

  it('never puts the key into an error', async () => {
    const failing: typeof fetch = async () => { throw new TypeError('connect ECONNREFUSED'); };
    const err = (await client(failing).today(DAY).catch(e => e)) as AyaError;
    expect(err).toBeInstanceOf(AyaError);
    expect(JSON.stringify({ message: err.message, code: err.code })).not.toContain('secret-key');
  });
});

describe('the sync', () => {
  const store = (): AyaStore & { map: Map<string, string> } => {
    const map = new Map<string, string>();
    return { map, setting: k => map.get(k), setSetting: (k, v) => { map.set(k, v); }, deleteSetting: k => { map.delete(k); } };
  };
  /** A fetch that answers per workspace: its entries and its members. */
  const workspaces = (data: Record<string, { presence?: unknown[]; members: unknown[] } | 'down'>) => {
    const f = (async (url: string) => {
      f.calls++;
      const [, , , ws, , spec] = new URL(url).pathname.split('/');
      const d = data[ws];
      if (!d) return new Response('{}', { status: 404 });
      if (d === 'down') throw new TypeError('fetch failed');
      const list = spec === 'staff' ? d.members : d.presence;
      return list ? new Response(JSON.stringify(list), { status: 200 }) : new Response('{}', { status: 404 });
    }) as typeof fetch & { calls: number };
    f.calls = 0;
    return f;
  };
  const setup = (fetcher: typeof fetch, now: () => number) => {
    const s = store(), published: Map<string, any>[] = [], logs: [string, Record<string, unknown>][] = [], places: unknown[] = [];
    let n = 0;
    const sync = new AyaSync({
      store: s, secret: 'test-secret', members: () => [{ id: 'm1', emails: ['ada@example.test'] }, { id: 'm2', emails: ['ben@example.test'] }], publish: m => published.push(m), places: p => places.push(p),
      log: (a, f) => logs.push([a, f]), timeZone: 'Europe/Berlin', fetch: fetcher, retryMs: [], now, newId: () => `c${++n}`,
    });
    return { s, sync, published, logs, places };
  };
  const noon = Date.parse('2026-12-28T11:00:00Z');
  /** A connection whose people and presence are read through `ws` (or `presenceWs`). */
  const conn = (label: string, ws: string, key: string, more: Record<string, any> = {}) =>
    ({ label, key, peopleWorkspace: ws, features: { presence: { on: true, workspace: more.presenceWs ?? ws } }, ...more });

  it('asks nothing while off or not set up, and keeps the keys encrypted and apart', async () => {
    const f = workspaces({});
    const { s, sync } = setup(f, () => noon);
    const id = sync.add(conn('One', 'ws1', 'the-real-key'));
    await sync.sync();
    expect(f.calls).toBe(0);
    expect((await sync.test(id)).problem).toBe('switched_off');
    expect(f.calls).toBe(0);
    expect(s.map.get('aya.key.c1')).toBeTruthy();
    expect(s.map.get('aya.key.c1')).not.toContain('the-real-key');
    expect(s.map.get('aya.connections')).not.toContain('the-real-key');
    expect(sync.view().connections[0]).toMatchObject({ id: 'c1', label: 'One', keySaved: true, peopleWorkspace: 'ws1', features: { presence: { on: true, workspace: 'ws1' } } });
    expect(JSON.stringify(sync.view())).not.toContain('the-real-key');
  });

  it('a key encrypted with another secret, or for another connection, counts as none', () => {
    const box = new KeyBox('one'), other = new KeyBox('two');
    expect(box.open(box.seal('k', 'c1'), 'c1')).toBe('k');
    expect(other.open(box.seal('k', 'c1'), 'c1')).toBeNull();
    expect(box.open(box.seal('k', 'c1'), 'c2')).toBeNull();
  });

  it('a stored key copied to another connection cannot be read there', () => {
    const { s, sync } = setup(workspaces({}), () => noon);
    const a = sync.add(conn('One', 'ws', 'the-key')), b = sync.add({ label: 'Two', peopleWorkspace: 'ws', features: { presence: { on: true, workspace: 'ws' } }, enabled: false });
    s.map.set(`aya.key.${b}`, s.map.get(`aya.key.${a}`)!);
    expect(sync.keySaved(a)).toBe(true);
    expect(sync.keySaved(b)).toBe(false);
  });

  it('drops a kept key when the address changes without a new one, and removes it with the connection', () => {
    const { s, sync } = setup(workspaces({}), () => noon);
    const id = sync.add(conn('One', 'ws', 'k'));
    expect(sync.update(id, { baseUrl: 'https://aya.other.test' })).toEqual({ baseUrl: 'https://aya.other.test', key: 'removed' });
    expect(s.map.has('aya.key.c1')).toBe(false);
    expect(sync.update(id, { baseUrl: 'https://api.hey-aya.ai', key: 'k2' })).toEqual({ baseUrl: 'https://api.hey-aya.ai', key: 'replaced' });
    expect(sync.update(id, { features: { presence: { workspace: 'ws9' } } })).toEqual({ 'presence.workspace': 'ws9' });
    expect(sync.keySaved(id)).toBe(true);
    expect(sync.remove(id)).toBe(true);
    expect(s.map.has('aya.key.c1')).toBe(false);
  });

  it('reads people and presence each through the workspace that owns them', async () => {
    const f = workspaces({
      org: { presence: [presenceRecord('01a', 'p1', 'Homeoffice', DAY, null)], members: [] },
      master: { members: [memberRecord('p1', 'ada@example.test')] },
    });
    const { sync, published } = setup(f, () => noon);
    sync.setEnabled(true);
    sync.add(conn('Example Co', 'master', 'k', { presenceWs: 'org' }));
    await sync.sync();
    expect(published.at(-1)!.get('m1')).toMatchObject({ location: 'Homeoffice', link: 'https://app.hey-aya.ai/workspace/org/record/officePresence/01a' });
  });

  it('merges two connections, skips one without the list or with presence off, and links each into its own workspace', async () => {
    const f = workspaces({
      ws1: { presence: [presenceRecord('01a', 'p1', 'Homeoffice', DAY, null)], members: [memberRecord('p1', 'ada@example.test')] },
      ws2: { members: [memberRecord('q1', 'ben@example.test')] },
      ws3: { presence: [presenceRecord('01b', 'q1', 'Berlin', DAY, null)], members: [memberRecord('q1', 'ben@example.test')] },
    });
    const { sync, published, places, logs } = setup(f, () => noon);
    sync.setEnabled(true);
    sync.add(conn('Example Co', 'ws1', 'k1', { orgId: 'org1' }));
    const second = sync.add(conn('Software', 'ws2', 'k2', { orgId: 'org2' }));
    sync.add({ ...conn('Off', 'ws3', 'k3'), features: { presence: { on: false, workspace: 'ws3' } } });
    await sync.sync();
    const shown = published.at(-1)!;
    expect([...shown.keys()]).toEqual(['m1']);
    expect(shown.get('m1')).toMatchObject({ location: 'Homeoffice', conn: 'c1', recordId: '01a', link: 'https://app.hey-aya.ai/workspace/ws1/record/officePresence/01a' });
    expect(places.at(-1)).toEqual({ c1: { web: 'https://app.hey-aya.ai', org: 'org1' }, c2: { web: 'https://app.hey-aya.ai', org: 'org2' }, c3: { web: 'https://app.hey-aya.ai' } });
    expect(sync.view().connections.map(c => [c.id, c.sync.ok, c.sync.problem])).toEqual([['c1', true, null], ['c2', false, 'no_presence_list'], ['c3', false, null]]);
    expect(logs.filter(l => l[0] === 'aya.sync.failed').map(l => l[1].connection)).toEqual(['c2']);
    expect(await sync.test(second)).toMatchObject({ ok: false, problem: 'no_presence_list', people: 'ok', presence: 'no_presence_list' });
  });

  it('waits 10 seconds between two tests of the office, and does not count one that asked nothing', async () => {
    let now = noon;
    const f = workspaces({ ws1: { presence: [], members: [] } });
    const { sync } = setup(f, () => now);
    const id = sync.add(conn('One', 'ws1', 'k'));
    await sync.test(id); // switched off: asks nothing, counts nothing
    expect(sync.testWait()).toBe(0);
    sync.setEnabled(true);
    await sync.test(id);
    expect(sync.testWait()).toBe(10);
    now += 9_500;
    expect(sync.testWait()).toBe(1);
    now += 500;
    expect(sync.testWait()).toBe(0);
  });

  it('says in the test that a list came back empty, which may be the wrong workspace', async () => {
    const f = workspaces({ ws1: { presence: [], members: [] } });
    const { sync } = setup(f, () => noon);
    sync.setEnabled(true);
    const id = sync.add(conn('One', 'ws1', 'k'));
    expect(await sync.test(id)).toMatchObject({ ok: true, people: 'empty', presence: 'empty' });
  });

  it('keeps what a connection read through a failure for an hour, then clears it', async () => {
    let now = noon;
    const data: Record<string, any> = { ws1: { presence: [presenceRecord('01a', 'p1', 'Homeoffice', DAY, null)], members: [memberRecord('p1', 'ada@example.test')] } };
    const { sync, published, logs } = setup(workspaces(data), () => now);
    sync.setEnabled(true);
    sync.add(conn('One', 'ws1', 'k'));
    await sync.sync();
    expect(published.at(-1)!.size).toBe(1);
    data.ws1 = 'down'; now += 30 * 60000;
    await sync.sync();
    expect(published.at(-1)!.size).toBe(1);
    expect(sync.view().connections[0].sync).toMatchObject({ ok: false, problem: 'network', goodAt: noon });
    expect(logs.at(-1)![0]).toBe('aya.sync.failed');
    expect(JSON.stringify(logs)).not.toContain('"k"');
    now = noon + AYA_KEEP_MS + 60000;
    await sync.sync();
    expect(published.at(-1)!.size).toBe(0);
  });

  it('clears at once, without a request, when the master switch or a connection goes off', async () => {
    const f = workspaces({ ws1: { presence: [presenceRecord('01a', 'p1', 'Berlin', DAY, null)], members: [memberRecord('p1', 'ada@example.test')] } });
    const { sync, published, places } = setup(f, () => noon);
    sync.setEnabled(true);
    const id = sync.add(conn('One', 'ws1', 'k'));
    await sync.sync();
    expect(published.at(-1)!.size).toBe(1);
    const calls = f.calls;
    sync.update(id, { features: { presence: { on: false } } });
    sync.settingsChanged();
    expect(published.at(-1)!.size).toBe(0);
    sync.update(id, { features: { presence: { on: true } } });
    sync.setEnabled(false);
    sync.settingsChanged();
    expect(published.at(-1)!.size).toBe(0);
    expect(places.at(-1)).toBeNull();
    expect(sync.statusFor(['ada@example.test'])).toBeNull();
    expect(f.calls).toBe(calls);
  });
});

describe('links into Aya', () => {
  it('make the web app of the API address and link records and lists the way `aya link` does', () => {
    expect(ayaWebOrigin('https://api.hey-aya.ai')).toBe('https://app.hey-aya.ai');
    expect(ayaWebOrigin('http://127.0.0.1:4000/base')).toBe('http://127.0.0.1:4000');
    const place = { web: 'https://app.hey-aya.ai', workspace: 'wsexample' };
    expect(ayaRecordLink(place, 'officePresence', 'rec-example-1')).toBe('https://app.hey-aya.ai/workspace/wsexample/record/officePresence/rec-example-1');
    expect(ayaListLink(place, 'officePresence')).toBe('https://app.hey-aya.ai/workspace/wsexample/list/officePresence');
  });
});
