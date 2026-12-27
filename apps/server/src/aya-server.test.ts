/**
 * Aya in the server: the owners' routes, the master switch and the connections, that nothing is
 * asked while off, that statuses reach every page and go when switched off, that guests learn
 * nothing, and that an API key never leaves the server, in no answer, no record and no message on
 * the state socket. Aya is two stand-ins on this machine (mock-aya.ts), one per organisation.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { decode } from '@vo/shared';
import { memberRecord, mockAya, presenceRecord, type MockAya } from './mock-aya.ts';
import { dayIn } from './aya.ts';
import { TestClient, startServer, until } from './testkit.ts';

const KEY_ONE = 'key-one-0123456789-not-real', KEY_TWO = 'key-two-9876543210-not-real';

let one: MockAya, two: MockAya;
let server: Awaited<ReturnType<typeof startServer>>;
let olga: TestClient, ada: TestClient, ben: TestClient, guest: TestClient;
const wire: string[] = [];
const logged: any[] = [];
const today = () => dayIn('Europe/Berlin');

const signIn = async (name: string, email: string) => {
  const c = new TestClient(server.base);
  const r = await c.http('POST', '/api/auth/dev', { name, email });
  expect(r.status).toBe(200);
  return c;
};
const listen = (c: TestClient) => c.ws.on('message', (d: Buffer) => { wire.push(JSON.stringify(decode(d))); });
/** People and presence read through the same workspace. */
const ws = (id: string) => ({ peopleWorkspace: id, features: { presence: { on: true, workspace: id } } });
const requests = () => one.requests.length + two.requests.length;

beforeAll(async () => {
  one = await mockAya({ workspace: 'ws0000000000000000000000one', key: KEY_ONE });
  two = await mockAya({ workspace: 'ws0000000000000000000000two', key: KEY_TWO });
  one.records.officePresence = [
    presenceRecord('rec-presence-ada', 'p-ada', 'Homeoffice', today(), null, { remark__value: 'ab 10 Uhr' }),
    presenceRecord('rec-presence-ben', 'p-ben', 'OOO', today(), null, { reference__record_spec_tech_name: 'absences', remark__value: 'Urlaub', generated__value: true }),
  ];
  one.records.staff = [memberRecord('p-ada', 'Ada@Example.test'), memberRecord('p-ben', 'ben@example.test')];
  // The second organisation has no list of presence, as "Demo Org" has none.
  two.records.staff = [memberRecord('q-ada', 'ada@example.test')];
  // Tests one after the other without the wait between them; the wait has its own test below.
  server = await startServer({ ayaTestGapMs: 0, log: true, logStream: { write: (line: string) => { logged.push(JSON.parse(line)); } } as any });
  olga = await signIn('Olga', 'olga@example.test'); // the first one: owner
  ada = await signIn('Ada', 'ada@example.test');
  ben = await signIn('Ben', 'ben@example.test');
  for (const c of [olga, ada, ben]) { await c.connect(); listen(c); }
  const invite = (await olga.http('POST', '/api/invites', {})).json;
  guest = new TestClient(server.base);
  expect((await guest.http('POST', '/api/invites/accept', { token: new URL(invite.url).searchParams.get('invite'), name: 'Gast' })).status).toBe(200);
  await guest.connect(); listen(guest);
  const g = guest.memberId;
  olga.act('guest.admit', { memberId: g });
  await until(() => !!guest.mirror.member(g) && !guest.mirror.member(g)!.waiting);
});
afterAll(async () => { await server?.close(); await one?.close(); await two?.close(); });

describe('Aya in the office', () => {
  it('is off at first, for owners only, and asks Aya nothing', async () => {
    expect((await olga.http('GET', '/api/admin/aya')).json).toEqual({ enabled: false, features: ['presence'], connections: [] });
    expect((await ada.http('GET', '/api/admin/aya')).status).toBe(403);
    expect((await ada.http('POST', '/api/admin/aya', { enabled: true })).status).toBe(403);
    expect((await ada.http('POST', '/api/admin/aya/connections', { label: 'x' })).status).toBe(403);
    expect(ada.me.aya ?? null).toBeNull();
    expect(olga.mirror.confirmed.get('space', 'main')?.aya ?? null).toBeNull();
    expect(requests()).toBe(0);
  });

  it('refuses what is not right: an address that is no web address, a key with spaces, on without a key', async () => {
    expect((await olga.http('POST', '/api/admin/aya/connections', { label: 'X', baseUrl: 'ftp://x.test', ...ws('ws'), key: 'k' })).json.code).toBe('bad_address');
    expect((await olga.http('POST', '/api/admin/aya/connections', { label: 'X', ...ws('ws'), key: 'a b' })).json.code).toBe('bad_key');
    expect((await olga.http('POST', '/api/admin/aya/connections', { label: 'X', peopleWorkspace: 'w-s' })).json.code).toBe('bad_workspace');
    expect((await olga.http('POST', '/api/admin/aya/connections', { label: 'X', ...ws('ws') })).json.code).toBe('aya_not_configured');
    expect((await olga.http('POST', '/api/admin/aya/connections', { label: 'X', peopleWorkspace: 'ws', key: 'k' })).json.code).toBe('aya_not_configured');
    expect((await olga.http('POST', '/api/admin/aya/connections', { ...ws('ws'), key: 'k' })).json.code).toBe('bad_request');
  });

  let c1 = '', c2 = '';
  it('keeps connections while the master switch is off, and still asks nothing', async () => {
    const r1 = await olga.http('POST', '/api/admin/aya/connections', { label: 'Example Co', baseUrl: one.url, orgId: 'org1', ...ws(one.workspace), key: KEY_ONE });
    expect(r1.status).toBe(200);
    c1 = r1.json.id;
    const r2 = await olga.http('POST', '/api/admin/aya/connections', { label: 'Demo Org', baseUrl: two.url, orgId: 'org2', ...ws(two.workspace), key: KEY_TWO });
    c2 = r2.json.id;
    expect(r2.json.connections.map((c: any) => [c.label, c.keySaved, c.features.presence.on, c.enabled])).toEqual([['Example Co', true, true, true], ['Demo Org', true, true, true]]);
    expect((await olga.http('POST', `/api/admin/aya/connections/${c1}/test`)).json).toMatchObject({ ok: false, problem: 'switched_off' });
    await new Promise(r => setTimeout(r, 100));
    expect(requests()).toBe(0);
  });

  it('switched on, shows where people work on every page, from the right organisation', async () => {
    expect((await olga.http('POST', '/api/admin/aya', { enabled: true })).status).toBe(200);
    await until(() => !!olga.byName('Ada')?.aya && !!olga.byName('Ben')?.aya);
    expect(olga.byName('Ada')!.aya).toEqual({ location: 'Homeoffice', kind: 'home', note: 'ab 10 Uhr', color: '#a0d6c1', recordId: 'rec-presence-ada', conn: c1, link: `${one.url}/workspace/${one.workspace}/record/officePresence/rec-presence-ada` });
    // Made from an absence: its note is shown too.
    expect(ben.me.aya).toMatchObject({ location: 'OOO', kind: 'away', note: 'Urlaub', recordId: 'rec-presence-ben', conn: c1 });
    expect(olga.byName('Olga')!.aya ?? null).toBeNull();
    expect(olga.mirror.confirmed.get('space', 'main')!.aya).toEqual({ [c1]: { web: one.url, org: 'org1' }, [c2]: { web: two.url, org: 'org2' } });
    // Guests learn nothing about where others work.
    expect(guest.byName('Ada')?.aya ?? null).toBeNull();
    // Nor where Aya is: not in a change, not in the state a new connection starts with.
    expect(guest.mirror.confirmed.get('space', 'main')!.aya ?? null).toBeNull();
    const again = new TestClient(server.base);
    again.cookie = guest.cookie;
    await again.connect();
    expect(again.mirror.confirmed.get('space', 'main')!.aya ?? null).toBeNull();
    again.close();
  });

  it('tests a connection in plain codes: one with the list, one without', async () => {
    expect((await olga.http('POST', `/api/admin/aya/connections/${c1}/test`)).json).toMatchObject({ ok: true, entries: 2, matched: 2, people: 'ok', presence: 'ok' });
    expect((await olga.http('POST', `/api/admin/aya/connections/${c2}/test`)).json).toMatchObject({ ok: false, problem: 'no_presence_list', people: 'ok', presence: 'no_presence_list' });
    const view = (await olga.http('GET', '/api/admin/aya')).json;
    expect(view.connections.find((c: any) => c.id === c1).sync).toMatchObject({ ok: true, entries: 2, matched: 2 });
  });

  it('a wrong key is said as such', async () => {
    expect((await olga.http('PATCH', `/api/admin/aya/connections/${c2}`, { key: 'wrong-key' })).status).toBe(200);
    { const t = (await olga.http('POST', `/api/admin/aya/connections/${c2}/test`)).json; expect(t).toMatchObject({ ok: false, problem: 'unauthorized' }); expect(t.status).toBeUndefined(); }
    expect((await olga.http('PATCH', `/api/admin/aya/connections/${c2}`, { features: { presence: { on: false } } })).status).toBe(200);
  });

  it('someone new gets their status as they come in', async () => {
    one.records.staff.push(memberRecord('p-cleo', 'cleo@example.test'));
    one.records.officePresence.push(presenceRecord('rec-presence-cleo', 'p-cleo', 'Berlin', today(), null));
    expect((await olga.http('POST', `/api/admin/aya/connections/${c1}/test`)).json).toMatchObject({ ok: true, entries: 3 });
    const cleo = await signIn('Cleo', 'cleo@example.test');
    await cleo.connect(); listen(cleo);
    expect(cleo.me.aya).toMatchObject({ location: 'Berlin', kind: 'office' });
    cleo.close();
  });

  it('a connection switched off takes its statuses away at once, and asks no more', async () => {
    expect((await olga.http('PATCH', `/api/admin/aya/connections/${c1}`, { enabled: false })).status).toBe(200);
    await until(() => !olga.byName('Ada')?.aya);
    expect((await olga.http('PATCH', `/api/admin/aya/connections/${c1}`, { enabled: true })).status).toBe(200);
    await until(() => !!olga.byName('Ada')?.aya);
  });

  it('the master switch off takes everything away at once, and asks no more', async () => {
    expect((await olga.http('POST', '/api/admin/aya', { enabled: false })).status).toBe(200);
    await until(() => !olga.byName('Ada')?.aya && !ben.me.aya && !olga.mirror.confirmed.get('space', 'main')?.aya);
    const before = requests();
    await server.aya.sync();
    await new Promise(r => setTimeout(r, 100));
    expect(requests()).toBe(before);
  });

  it('a removed connection takes its key with it', async () => {
    expect((await olga.http('DELETE', `/api/admin/aya/connections/${c2}`)).status).toBe(200);
    expect((await olga.http('DELETE', `/api/admin/aya/connections/${c2}`)).status).toBe(404);
    expect(server.db.setting(`aya.key.${c2}`)).toBeUndefined();
    expect((await olga.http('GET', '/api/admin/aya')).json.connections.map((c: any) => c.id)).toEqual([c1]);
  });

  it('the record says what owners changed', async () => {
    const entries = (await olga.http('GET', '/api/admin/audit?limit=200')).json.entries as any[];
    const actions = entries.map(e => e.action);
    expect(actions).toEqual(expect.arrayContaining(['aya.switch', 'aya.connection.add', 'aya.connection.update', 'aya.connection.remove']));
    expect(entries.find(e => e.action === 'aya.connection.update' && e.detail.key)?.detail.key).toBe('replaced');
  });

  it('never lets a key out: no answer, no record, no log line, nothing on the state socket', async () => {
    const answers = JSON.stringify([
      (await olga.http('GET', '/api/admin/aya')).json,
      (await olga.http('GET', '/api/admin/audit?limit=200')).json,
      (await olga.http('GET', '/api/me/export')).json,
      (await olga.http('GET', '/api/me')).json,
    ]);
    for (const key of [KEY_ONE, KEY_TWO, 'wrong-key']) {
      expect(answers).not.toContain(key);
      expect(wire.join('\n')).not.toContain(key);
      expect(JSON.stringify(logged)).not.toContain(key);
      expect(String(server.db.setting(`aya.connections`))).not.toContain(key);
    }
    expect(wire.length).toBeGreaterThan(0);
    expect(logged.some(l => l.audit === 'aya.sync.ok')).toBe(true);
    expect(logged.some(l => l.audit === 'aya.sync.failed' && l.problem === 'no_presence_list')).toBe(true);
  });
});

describe('Aya in production', () => {
  it('takes no plain http address', async () => {
    const prod = await startServer({ ayaPlainHttp: false });
    try {
      const owner = new TestClient(prod.base);
      await owner.devLogin('Owner');
      expect((await owner.http('POST', '/api/admin/aya/connections', { label: 'X', baseUrl: 'http://aya.example.test', ...ws('ws'), key: 'k' })).json.code).toBe('bad_address');
      expect((await owner.http('POST', '/api/admin/aya/connections', { label: 'X', baseUrl: 'https://aya.example.test/', ...ws('ws'), key: 'k', enabled: false })).json.connections[0].baseUrl).toBe('https://aya.example.test');
    } finally { await prod.close(); }
  });
});

describe('testing a connection', () => {
  it('waits 10 seconds between two tests of the office, and says so', async () => {
    const other = await startServer();
    try {
      const owner = new TestClient(other.base);
      await owner.devLogin('Owner');
      expect((await owner.http('POST', '/api/admin/aya', { enabled: true })).status).toBe(200);
      const id = (await owner.http('POST', '/api/admin/aya/connections', { label: 'One', baseUrl: one.url, ...ws(one.workspace), key: KEY_ONE })).json.connections[0].id;
      expect((await owner.http('POST', `/api/admin/aya/connections/${id}/test`)).json).toMatchObject({ ok: true });
      const again = await owner.http('POST', `/api/admin/aya/connections/${id}/test`);
      expect(again.status).toBe(429);
      expect(again.json).toMatchObject({ code: 'aya_test_wait' });
      expect(again.json.retryAfter).toBeGreaterThan(0);
    } finally { await other.close(); }
  });
});

describe('the privacy page', () => {
  it('says what is read from Aya, and from whom, only while it is read', async () => {
    const other = await startServer({ ayaTestGapMs: 0 });
    try {
      const page = async (lang: string) => (await fetch(`${other.base}/privacy?lang=${lang}`)).text();
      expect(await page('en')).not.toContain('Aya');
      const owner = new TestClient(other.base);
      await owner.devLogin('Owner');
      await owner.http('POST', '/api/admin/aya/connections', { label: 'North <wind>', baseUrl: one.url, ...ws(one.workspace), key: KEY_ONE });
      // A connection alone is not on: the master switch is off.
      expect(await page('de')).not.toContain('Aya');
      expect((await owner.http('POST', '/api/admin/aya', { enabled: true })).status).toBe(200);
      const en = await page('en'), de = await page('de');
      expect(en).toContain('Aya: where people work today');
      expect(en).toContain('“North &lt;wind&gt;”');
      expect(en).toContain('also the note of an entry Aya made from an absence');
      expect(en).toContain('every 10 minutes');
      expect(en).toContain('Guests see none of it');
      expect(en).not.toContain(KEY_ONE);
      expect(de).toContain('Aya: wo heute alle arbeiten');
      expect(de).toContain('„North &lt;wind&gt;“');
      expect(de).toContain('alle 10 Minuten');
      expect((await owner.http('POST', '/api/admin/aya', { enabled: false })).status).toBe(200);
      expect(await page('en')).not.toContain('Aya');
    } finally { await other.close(); }
  });
});
