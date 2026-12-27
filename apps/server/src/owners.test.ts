/**
 * What owners do over HTTP, what everyone does with their own account, and desks: every rule of
 * the contract in docs/architecture ("Owner tools"). Microsoft is a stand-in (mock-microsoft.ts).
 *
 * Every `describe` has an office of its own (`office()`): a server with an empty database, and
 * Olga (owner by OWNER_EMAILS), Ada and Ben signed in. What one group of tests leaves behind, or
 * breaks, reaches no other group. Inside a group the tests follow on each other where they say so.
 */
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { AUDIT_ANONYMOUS, EMBEDDED_SESSION_HOURS, EXPORT_RECORD_LIMIT } from './app.ts';
import { SESSION_DAYS } from '@vo/shared';
import { Db, PRESENCE_ACTIONS } from './db.ts';
import { Budget } from './limits.ts';
import { mockMicrosoft } from './mock-microsoft.ts';
import { TestClient, startServer, until } from './testkit.ts';

/** The secret of the desktop app and its hash (PKCE, main.cjs). */
const DESKTOP_VERIFIER = 'v'.repeat(43);
const DESKTOP_CHALLENGE = createHash('sha256').update(DESKTOP_VERIFIER).digest('base64url');

const ADA = { oid: 'oid-a', name: 'Ada', preferred_username: 'ada@example.test' };
const BEN = { oid: 'oid-b', name: 'Ben', preferred_username: 'ben@example.test' };
const OLGA = { oid: 'oid-o', name: 'Olga', preferred_username: 'olga@example.test' };
const DAY = 86400000;

let ms: Awaited<ReturnType<typeof mockMicrosoft>>;
let server: Awaited<ReturnType<typeof startServer>>;
let olga: TestClient, ada: TestClient, ben: TestClient;
const logged: any[] = [];
const settings = (more: Record<string, unknown> = {}) => ms.settings({
  teams: null, ownerEmails: ['olga@example.test'], restartRetryMs: 1234,
  log: true, logStream: { write: (line: string) => { logged.push(JSON.parse(line)); } }, ...more,
});
const notes = (action: string) => logged.filter(l => l.audit === action);
const guestOf = async (inviter: TestClient, name: string) => {
  const made = (await inviter.http('POST', '/api/invites', {})).json;
  const guest = new TestClient(server.base);
  expect((await guest.http('POST', '/api/invites/accept', { token: new URL(made.url).searchParams.get('invite'), name })).status).toBe(200);
  await guest.connect();
  return Object.assign(guest, { inviteId: made.id as number });
};
const members = async () => (await olga.http('GET', '/api/admin/members')).json.members as any[];
const entries = async (query = '') => (await olga.http('GET', `/api/admin/audit${query}`)).json;
const desks = () => server.runtime.floor.areas.filter(a => a.kind === 'desk').map(a => a.id);
const freeDesk = () => { const taken = new Set([...server.runtime.members()].map(m => m.deskId)); return desks().find(d => !taken.has(d))!; };

const count = (where: string) => (server.db.sql.prepare(`SELECT count(*) AS n FROM audit WHERE ${where}`).get() as { n: number }).n;
/** The database refuses the line in the record, as when another process holds it at that moment. Returns how to end that. */
const recordRefuses = () => {
  const real = server.db.audit;
  server.db.audit = () => { throw Object.assign(new Error('database is locked'), { code: 'ERR_SQLITE_ERROR', errcode: 5 }); };
  return () => { server.db.audit = real; };
};
const NOT_SAVED = { status: 503, json: { code: 'not_saved', retryAfter: 2 } };

beforeAll(async () => { ms = await mockMicrosoft(); });
afterAll(async () => { await ms.close(); });
/** An office of its own for the `describe` this is called in. */
const office = () => {
  beforeAll(async () => {
    logged.length = 0;
    server = await startServer(settings());
    olga = await (await ms.signIn(server.base, OLGA)).connect();
    ada = await (await ms.signIn(server.base, ADA)).connect();
    ben = await (await ms.signIn(server.base, BEN)).connect();
  });
  afterAll(async () => {
    for (const c of [olga, ada, ben]) c?.close();
    await server.close();
  });
};

describe('the list of members, for owners', () => {
  office();

  it('is for owners only, and answers with codes', async () => {
    for (const path of ['/api/admin/members', '/api/admin/blocks', '/api/admin/audit', '/api/admin/settings']) {
      expect(await new TestClient(server.base).http('GET', path)).toMatchObject({ status: 401 });
      expect(await ada.http('GET', path)).toEqual({ status: 403, json: { code: 'not_allowed' } });
      expect((await olga.http('GET', path)).status).toBe(200);
    }
    expect(await ada.http('POST', `/api/admin/members/${ben.memberId}/role`, { role: 'owner' })).toEqual({ status: 403, json: { code: 'not_allowed' } });
    expect(await ada.http('POST', `/api/admin/members/${ben.memberId}/block`)).toEqual({ status: 403, json: { code: 'not_allowed' } });
    expect(await ada.http('DELETE', `/api/admin/members/${ben.memberId}`)).toEqual({ status: 403, json: { code: 'not_allowed' } });
    expect(await ada.http('POST', '/api/admin/settings', { deskClaim: false })).toEqual({ status: 403, json: { code: 'not_allowed' } });
    expect(server.runtime.member(ben.memberId)).toMatchObject({ role: 'member' });
  });

  it('names everyone with role, last seen, connection state and whether they are blocked', async () => {
    const gone = await (await ms.signIn(server.base, { oid: 'oid-g', name: 'Gesa', preferred_username: 'gesa@example.test' })).connect();
    gone.close();
    await until(() => !server.runtime.conns.has(gone.memberId));
    clearTimeout((server.runtime as any).offlineTimers.get(gone.memberId));
    (server.runtime as any).goOffline(gone.memberId);
    const before = Date.now();
    const list = await members();
    expect(list.find(m => m.id === olga.memberId)).toMatchObject({ name: 'Olga', email: 'olga@example.test', role: 'owner', provider: 'entra', connection: 'online', blocked: false, blockId: null, ownerByConfig: true, teamsConnected: false });
    expect(list.find(m => m.id === olga.memberId).lastSeenAt).toBeGreaterThanOrEqual(before);
    expect(list.find(m => m.id === ada.memberId)).toMatchObject({ role: 'member', connection: 'online', ownerByConfig: false });
    const offline = list.find(m => m.id === gone.memberId);
    expect(offline).toMatchObject({ name: 'Gesa', connection: 'offline', status: 'offline', blocked: false });
    expect(offline.lastSeenAt).toBeGreaterThan(before - 60000);
    // The desks of the floor plan nobody signed in for yet are on the list, and were never here.
    expect(list.filter(m => m.provider === 'seed').every(m => m.connection === 'never' && m.lastSeenAt === null)).toBe(true);
    // Guests are on a list of their own.
    expect(list.some(m => m.role === 'guest')).toBe(false);
    // No key of a session and no identifier of Microsoft: only what an owner needs to tell people apart.
    expect(Object.keys(list[0]).sort()).toEqual(['blockId', 'blocked', 'chosenName', 'connection', 'deskId', 'directory', 'email', 'id', 'joined', 'lastSeenAt', 'msName', 'name', 'ownerByConfig', 'provider', 'role', 'status', 'teamsConnected', 'teamsProblem']);
  });
});

describe('roles', () => {
  office();

  it('makes a member an owner and back, and tells their page what they may do now', async () => {
    const told = ada.permissions.length;
    expect(ada.permissions.at(-1)).not.toContain('admin.members');
    expect(await olga.http('POST', `/api/admin/members/${ada.memberId}/role`, { role: 'owner' })).toEqual({ status: 200, json: { ok: true } });
    await until(() => ada.permissions.length === told + 1 && ada.me.role === 'owner');
    expect(ada.permissions.at(-1)).toEqual(expect.arrayContaining(['admin.members', 'admin.desks']));
    expect(server.db.member(ada.memberId)!.role).toBe('owner');
    expect((await ada.http('GET', '/api/admin/members')).status).toBe(200);
    // Saying it twice is no error and no second entry.
    expect((await olga.http('POST', `/api/admin/members/${ada.memberId}/role`, { role: 'owner' })).status).toBe(200);
    expect((await entries()).entries.filter((e: any) => e.action === 'member.setRole')).toMatchObject([{ actor: { memberId: olga.memberId, name: 'Olga' }, target: `${ada.memberId}:owner`, targetName: 'Ada' }]);
    // An owner can step down while there is another one.
    expect((await ada.http('POST', `/api/admin/members/${ada.memberId}/role`, { role: 'member' })).status).toBe(200);
    await until(() => ada.permissions.length === told + 2);
    expect(ada.permissions.at(-1)).not.toContain('admin.members');
    expect((await ada.http('GET', '/api/admin/members')).status).toBe(403);
  });

  it('refuses a role that does not exist, someone who does not exist, a guest, and an owner the operator named', async () => {
    expect(await olga.http('POST', `/api/admin/members/${ada.memberId}/role`, { role: 'admin' })).toEqual({ status: 400, json: { code: 'bad_role' } });
    expect(await olga.http('POST', `/api/admin/members/${ada.memberId}/role`, { role: 'guest' })).toEqual({ status: 400, json: { code: 'bad_role' } });
    expect(await olga.http('POST', '/api/admin/members/nobody/role', { role: 'owner' })).toEqual({ status: 404, json: { code: 'not_found' } });
    const guest = await guestOf(olga, 'Gus');
    expect(await olga.http('POST', `/api/admin/members/${guest.memberId}/role`, { role: 'owner' })).toEqual({ status: 409, json: { code: 'guest' } });
    expect(await olga.http('DELETE', `/api/guests/${guest.memberId}`)).toMatchObject({ status: 200 });
    // Olga is an owner by OWNER_EMAILS: the next sign-in would make her one again, so nobody can take it.
    await olga.http('POST', `/api/admin/members/${ada.memberId}/role`, { role: 'owner' });
    expect(await ada.http('POST', `/api/admin/members/${olga.memberId}/role`, { role: 'member' })).toEqual({ status: 409, json: { code: 'owner_by_config' } });
    expect(await olga.result(olga.act('member.setRole', { memberId: olga.memberId, role: 'member' }))).toEqual([false, 'failed']);
    await olga.http('POST', `/api/admin/members/${ada.memberId}/role`, { role: 'member' });
  });

  it('never leaves the office without an owner: the last one cannot step down or delete their account', async () => {
    const small = await startServer({ devLogin: true });
    try {
      const first = await (await new TestClient(small.base).devLogin('First')).connect();
      const second = await (await new TestClient(small.base).devLogin('Second')).connect();
      expect(first.me.role).toBe('owner');
      expect(await first.http('POST', `/api/admin/members/${first.memberId}/role`, { role: 'member' })).toEqual({ status: 409, json: { code: 'last_owner' } });
      expect(await first.result(first.act('member.setRole', { memberId: first.memberId, role: 'member' }))).toEqual([false, 'failed']);
      expect(await first.http('DELETE', '/api/me?confirm=delete')).toEqual({ status: 409, json: { code: 'last_owner' } });
      expect(small.db.member(first.memberId)!.role).toBe('owner');
      // Someone who is blocked is no owner who can act.
      await first.http('POST', `/api/admin/members/${second.memberId}/role`, { role: 'owner' });
      expect((await first.http('POST', `/api/admin/members/${second.memberId}/block`)).status).toBe(200);
      expect(await first.http('POST', `/api/admin/members/${first.memberId}/role`, { role: 'member' })).toEqual({ status: 409, json: { code: 'last_owner' } });
      const blockId = (await first.http('GET', '/api/admin/blocks')).json.blocks[0].id;
      expect((await first.http('DELETE', `/api/admin/blocks/${blockId}`)).status).toBe(200);
      // With a second owner, the first may go.
      expect(await first.http('POST', `/api/admin/members/${first.memberId}/role`, { role: 'member' })).toEqual({ status: 200, json: { ok: true } });
      expect(small.db.member(first.memberId)!.role).toBe('member');
      first.close(); second.close();
    } finally { await small.close(); }
  });
});

describe('signing someone out everywhere and blocking them', () => {
  office();
  let embedded: TestClient;
  let blockId = 0;

  it('ends every session at once, takes them off the floor and the list, frees their desk and writes it down', async () => {
    // Ben has the office open in the browser and inside Teams, and a desk.
    const traded = await ms.trade(server.base, BEN);
    expect(traded.status).toBe(200);
    embedded = traded.client;
    expect((await embedded.http('GET', '/api/me')).status).toBe(200);
    const desk = freeDesk();
    expect((await ben.result(ben.act('desk.claim', { areaId: desk })))[0]).toBe(true);
    const userId = server.db.member(ben.memberId)!.user_id;
    expect(server.db.sessionsOf(userId).map(s => s.kind).sort()).toEqual(['bearer', 'embedded', 'web']);

    expect(await olga.http('POST', `/api/admin/members/${olga.memberId}/block`)).toEqual({ status: 409, json: { code: 'self' } });
    expect(await olga.http('POST', '/api/admin/members/nobody/block')).toEqual({ status: 404, json: { code: 'not_found' } });
    expect(await olga.http('POST', `/api/admin/members/${ben.memberId}/block`)).toEqual({ status: 200, json: { ok: true } });
    await until(() => ben.bye === 'blocked');
    expect((await ben.http('GET', '/api/me')).status).toBe(401);
    expect((await embedded.http('GET', '/api/me')).status).toBe(401);
    expect((await ben.http('POST', '/api/socket-token')).status).toBe(401);
    expect(server.db.sessionsOf(userId)).toEqual([]);
    // Nobody sees him any more, and his desk is free.
    await until(() => !ada.byName('Ben'));
    expect(server.runtime.member(ben.memberId)).toBeUndefined();
    expect(server.runtime.desks().find(d => d.areaId === desk)).toEqual({ areaId: desk, memberId: null });
    // The account is kept, so that taking the block back is all it needs.
    expect(server.db.member(ben.memberId)).toMatchObject({ role: 'member', desk_area_id: null });
    const row = (await members()).find(m => m.id === ben.memberId);
    expect(row).toMatchObject({ blocked: true, connection: 'offline', deskId: null });
    blockId = row.blockId;
    expect((await olga.http('GET', '/api/admin/blocks')).json.blocks).toMatchObject([{ id: blockId, name: 'Ben', email: 'ben@example.test', blockedBy: olga.memberId, blockedByName: 'Olga', memberId: ben.memberId }]);
    expect(await olga.http('POST', `/api/admin/members/${ben.memberId}/block`)).toEqual({ status: 409, json: { code: 'already_blocked' } });
    expect((await entries()).entries.find((e: any) => e.action === 'member.block')).toMatchObject({ actor: { memberId: olga.memberId, name: 'Olga' }, target: ben.memberId, targetName: 'Ben' });
    expect(notes('member.block')).toMatchObject([{ memberId: olga.memberId, target: ben.memberId }]);
  });

  it('refuses them on every way back in: the browser, Teams, and a socket ticket from before', async () => {
    const browser = await ms.signIn(server.base, BEN);
    expect(browser.location).toBe('http://office.test/?signin=blocked&code=blocked');
    expect(browser.cookie).toBe('');
    const traded = await ms.trade(server.base, BEN);
    expect(traded.status).toBe(403);
    expect(traded.body).toEqual({ error: 'blocked', code: 'blocked' });
    expect(traded.cookies).toEqual([]);
    expect(server.db.sessionsOf(server.db.member(ben.memberId)!.user_id)).toEqual([]);
    expect(notes('signin.refused').filter(l => l.reason === 'blocked').map(l => l.method).sort()).toEqual(['entra', 'teams']);
    // Someone else of the same organisation is not held up by it.
    expect((await ms.trade(server.base, ADA)).status).toBe(200);
  });

  it('holds for the development login as well, and cannot be put on a guest or a desk nobody signed in for', async () => {
    const dev = await (await new TestClient(server.base).devLogin('Dev Person')).connect();
    expect((await olga.http('POST', `/api/admin/members/${dev.memberId}/block`)).status).toBe(200);
    await until(() => dev.bye === 'blocked');
    expect(await new TestClient(server.base).http('POST', '/api/auth/dev', { name: 'dev person' })).toEqual({ status: 403, json: { error: 'blocked', code: 'blocked' } });
    const devBlock = (await olga.http('GET', '/api/admin/blocks')).json.blocks.find((b: any) => b.name === 'Dev Person').id;
    expect((await olga.http('DELETE', `/api/admin/blocks/${devBlock}`)).status).toBe(200);
    expect((await new TestClient(server.base).http('POST', '/api/auth/dev', { name: 'Dev Person' })).status).toBe(200);
    const guest = await guestOf(olga, 'Gil');
    expect(await olga.http('POST', `/api/admin/members/${guest.memberId}/block`)).toEqual({ status: 409, json: { code: 'not_blockable' } });
    await olga.http('DELETE', `/api/guests/${guest.memberId}`);
    const seed = (await members()).find(m => m.provider === 'seed');
    expect(await olga.http('POST', `/api/admin/members/${seed.id}/block`)).toEqual({ status: 409, json: { code: 'not_blockable' } });
  });

  it('holds for the desktop app too, when the block falls between its sign-in in the browser and its exchange', async () => {
    const IVO = { oid: 'oid-i', name: 'Ivo', preferred_username: 'ivo@example.test' };
    const browser = new TestClient(server.base);
    const location = await ms.flow(server.base, browser, `/api/auth/start?desktop=1&challenge=${DESKTOP_CHALLENGE}`, '/api/auth/callback', IVO);
    const code = new URL(location).searchParams.get('code')!;
    expect(location.startsWith(`${server.config.desktopScheme}://auth?code=`)).toBe(true);
    const ivo = (await members()).find(m => m.name === 'Ivo');
    expect((await olga.http('POST', `/api/admin/members/${ivo.id}/block`)).status).toBe(200);
    const app = new TestClient(server.base);
    expect(await app.http('POST', '/api/auth/desktop-exchange', { code, verifier: DESKTOP_VERIFIER })).toEqual({ status: 403, json: { error: 'blocked', code: 'blocked' } });
    expect(app.cookie).toBe('');
    expect(notes('signin.refused').some(l => l.reason === 'blocked' && l.method === 'desktop')).toBe(true);
    await olga.http('DELETE', `/api/admin/blocks/${(await members()).find(m => m.name === 'Ivo').blockId}`);
    await olga.http('DELETE', `/api/admin/members/${ivo.id}`);
  });

  it('survives a restart', async () => {
    for (const c of [olga, ada]) c.close();
    const dbPath = server.config.dbPath;
    await server.close();
    server = await startServer(settings({ dbPath }));
    olga = await (await ms.signIn(server.base, OLGA)).connect();
    ada = await (await ms.signIn(server.base, ADA)).connect();
    expect(server.runtime.member(ben.memberId)).toBeUndefined();
    expect(olga.byName('Ben')).toBeUndefined();
    expect((await ms.signIn(server.base, BEN)).location).toBe('http://office.test/?signin=blocked&code=blocked');
    expect((await ms.trade(server.base, BEN)).status).toBe(403);
    expect((await members()).find(m => m.id === ben.memberId)).toMatchObject({ blocked: true, blockId });
    // And so does the record of it.
    expect((await entries()).entries.some((e: any) => e.action === 'member.block' && e.target === ben.memberId)).toBe(true);
  });

  it('is taken back by an owner: they are on the list again and can sign in', async () => {
    expect(await ada.http('DELETE', `/api/admin/blocks/${blockId}`)).toEqual({ status: 403, json: { code: 'not_allowed' } });
    expect(await olga.http('DELETE', '/api/admin/blocks/99999')).toEqual({ status: 404, json: { code: 'not_found' } });
    expect(await olga.http('DELETE', `/api/admin/blocks/${blockId}`)).toEqual({ status: 200, json: { ok: true } });
    await until(() => ada.byName('Ben')?.online === false);
    expect((await olga.http('GET', '/api/admin/blocks')).json.blocks).toEqual([]);
    expect((await members()).find(m => m.id === ben.memberId)).toMatchObject({ blocked: false, blockId: null, role: 'member' });
    const back = await ms.signIn(server.base, BEN);
    expect(back.location).toBe('http://office.test/');
    ben = await back.connect();
    expect(ben.me.name).toBe('Ben');
    expect((await entries()).entries.find((e: any) => e.action === 'member.unblock')).toMatchObject({ actor: { memberId: olga.memberId }, target: ben.memberId });
  });

  it('outlives the account: someone blocked and then removed still cannot come back as a new member', async () => {
    const HAL = { oid: 'oid-h', name: 'Hal', preferred_username: 'hal@example.test' };
    const hal = await ms.signIn(server.base, HAL);
    expect((await olga.http('POST', `/api/admin/members/${hal.memberId || (await hal.http('GET', '/api/me')).json.memberId}/block`)).status).toBe(200);
    const id = (await olga.http('GET', '/api/admin/blocks')).json.blocks[0].memberId;
    expect((await olga.http('DELETE', `/api/admin/members/${id}`)).status).toBe(200);
    expect(server.db.member(id)).toBeUndefined();
    const blocks = (await olga.http('GET', '/api/admin/blocks')).json.blocks;
    expect(blocks).toMatchObject([{ name: 'Hal', email: 'hal@example.test', memberId: null }]);
    expect((await ms.signIn(server.base, HAL)).location).toBe('http://office.test/?signin=blocked&code=blocked');
    expect((await olga.http('DELETE', `/api/admin/blocks/${blocks[0].id}`)).status).toBe(200);
    const back = await ms.signIn(server.base, HAL);
    expect((await back.http('GET', '/api/me')).json.memberId).not.toBe(id);
    await olga.http('DELETE', `/api/admin/members/${(await back.http('GET', '/api/me')).json.memberId}`);
  });
});

describe('an owner the operator named in OWNER_EMAILS', () => {
  office();

  it('cannot be blocked or removed by another owner, over HTTP or the state socket', async () => {
    expect((await olga.http('POST', `/api/admin/members/${ada.memberId}/role`, { role: 'owner' })).status).toBe(200);
    await until(() => ada.me.role === 'owner');
    expect(await ada.http('POST', `/api/admin/members/${olga.memberId}/block`)).toEqual({ status: 409, json: { code: 'owner_by_config' } });
    expect(await ada.http('DELETE', `/api/admin/members/${olga.memberId}`)).toEqual({ status: 409, json: { code: 'owner_by_config' } });
    expect(await ada.result(ada.act('member.kick', { memberId: olga.memberId }))).toEqual([false, 'failed']);
    // Nothing happened to her: she is in the office, signed in, an owner, and nothing was written down.
    expect(olga.bye).toBeNull();
    expect((await olga.http('GET', '/api/me')).json).toMatchObject({ role: 'owner' });
    expect(server.runtime.member(olga.memberId)).toMatchObject({ online: true, role: 'owner' });
    expect((await olga.http('GET', '/api/admin/blocks')).json.blocks).toEqual([]);
    expect(count("action IN ('member.block', 'member.kick')")).toBe(0);
    // An owner who is one because another owner said so can be: that is what the rule about the last owner is for.
    expect((await olga.http('POST', `/api/admin/members/${ada.memberId}/block`)).status).toBe(200);
    const blockId = (await olga.http('GET', '/api/admin/blocks')).json.blocks[0].id;
    expect((await olga.http('DELETE', `/api/admin/blocks/${blockId}`)).status).toBe(200);
    ada = await (await ms.signIn(server.base, ADA)).connect();
  });

  it('is never kept out by a block: it is lifted when they sign in, on every way in, and written down', async () => {
    // A block from before she was named (or from before this rule): the operator names her afterwards.
    const blocked = async () => {
      server.config.ownerEmails.length = 0;
      expect((await ada.http('POST', `/api/admin/members/${olga.memberId}/block`)).status).toBe(200);
      server.config.ownerEmails.push('olga@example.test');
      expect((await ada.http('GET', '/api/admin/blocks')).json.blocks).toMatchObject([{ name: 'Olga', memberId: olga.memberId }]);
      expect(server.runtime.member(olga.memberId)).toBeUndefined();
    };
    const lifted = async (n: number) => {
      expect((await ada.http('GET', '/api/admin/blocks')).json.blocks).toEqual([]);
      const lines = (await ada.http('GET', '/api/admin/audit')).json.entries.filter((e: any) => e.action === 'member.unblock' && e.detail.why);
      expect(lines).toHaveLength(n);
      // She lifted it herself, by being who the operator named: no owner did.
      expect(lines[0]).toMatchObject({ actor: { memberId: olga.memberId, name: 'Olga' }, target: olga.memberId, detail: { why: 'owner_by_config' } });
      expect(server.runtime.member(olga.memberId)).toMatchObject({ role: 'owner' });
      expect(notes('signin.refused').filter(l => l.reason === 'blocked')).toEqual([]);
    };
    expect((await olga.http('POST', `/api/admin/members/${ada.memberId}/role`, { role: 'owner' })).status).toBe(200);
    // The browser.
    await blocked();
    const browser = await ms.signIn(server.base, OLGA);
    expect(browser.location).toBe('http://office.test/');
    expect((await browser.http('GET', '/api/me')).json).toMatchObject({ memberId: olga.memberId, role: 'owner' });
    await lifted(1);
    // Inside Teams.
    await blocked();
    const traded = await ms.trade(server.base, OLGA);
    expect(traded.status).toBe(200);
    expect((await traded.client.http('GET', '/api/me')).json).toMatchObject({ memberId: olga.memberId, role: 'owner' });
    await lifted(2);
    // The desktop app, blocked between its sign-in in the browser and its exchange.
    const first = new TestClient(server.base);
    const code = new URL(await ms.flow(server.base, first, `/api/auth/start?desktop=1&challenge=${DESKTOP_CHALLENGE}`, '/api/auth/callback', OLGA)).searchParams.get('code')!;
    await blocked();
    const app = new TestClient(server.base);
    expect(await app.http('POST', '/api/auth/desktop-exchange', { code, verifier: DESKTOP_VERIFIER })).toEqual({ status: 200, json: { ok: true } });
    expect((await app.http('GET', '/api/me')).json).toMatchObject({ memberId: olga.memberId, role: 'owner' });
    await lifted(3);
    // Everyone else who is blocked stays out, as before.
    expect((await ada.http('POST', `/api/admin/members/${ben.memberId}/block`)).status).toBe(200);
    expect((await ms.signIn(server.base, BEN)).location).toBe('http://office.test/?signin=blocked&code=blocked');
    olga = await app.connect();
  });
});

describe('a change and the line about it in the record', () => {
  office();

  it('are written together or not at all: "not saved" is never the answer for something that happened', async () => {
    const DORA = { oid: 'oid-d', name: 'Dora', preferred_username: 'dora@example.test' };
    const dora = await (await ms.signIn(server.base, DORA)).connect();
    const guest = await guestOf(olga, 'Gwen');
    const desk = freeDesk(), before = count('1 = 1');
    const here = async (c: TestClient) => { expect(c.bye).toBeNull(); expect((await c.http('GET', '/api/me')).status).toBe(200); expect(server.runtime.member(c.memberId)).toBeDefined(); };
    const restore = recordRefuses();
    try {
      // Removing, over HTTP and over the state socket: she is still here, signed in, on the floor.
      expect(await olga.http('DELETE', `/api/admin/members/${dora.memberId}`)).toEqual(NOT_SAVED);
      expect(await olga.result(olga.act('member.kick', { memberId: dora.memberId }))).toEqual([false, 'failed']);
      await here(dora);
      // Blocking: no block, her sessions and her desk untouched.
      expect(await olga.http('POST', `/api/admin/members/${dora.memberId}/block`)).toEqual(NOT_SAVED);
      expect(server.db.member(dora.memberId)).toMatchObject({ block_id: null });
      await here(dora);
      // Deleting one's own account.
      expect(await dora.http('DELETE', '/api/me?confirm=delete')).toEqual(NOT_SAVED);
      await here(dora);
      // A guest: neither let in nor sent away.
      expect(await olga.http('POST', `/api/guests/${guest.memberId}/admit`)).toEqual(NOT_SAVED);
      expect(server.db.member(guest.memberId)).toMatchObject({ admitted: 0 });
      expect(await olga.http('DELETE', `/api/guests/${guest.memberId}`)).toEqual(NOT_SAVED);
      await here(guest);
      // A role, a desk, a switch of the office: as they were, in the database and for everyone who looks.
      expect(await olga.http('POST', `/api/admin/members/${dora.memberId}/role`, { role: 'owner' })).toEqual(NOT_SAVED);
      expect([server.db.member(dora.memberId)!.role, server.runtime.member(dora.memberId)!.role]).toEqual(['member', 'member']);
      expect(await olga.http('POST', `/api/desks/${desk}/assign`, { memberId: dora.memberId })).toEqual(NOT_SAVED);
      expect(await dora.http('POST', `/api/desks/${desk}/claim`)).toEqual(NOT_SAVED);
      expect([server.db.member(dora.memberId)!.desk_area_id, server.runtime.member(dora.memberId)!.deskId]).toEqual([null, null]);
      expect(await olga.http('POST', '/api/admin/settings', { deskClaim: false })).toEqual(NOT_SAVED);
      expect([server.db.setting('space.deskClaim'), server.runtime.switchOn('deskClaim')]).toEqual([undefined, true]);
    } finally { restore(); }
    expect(count('1 = 1')).toBe(before);
    // The same requests once the database takes the line: done, and written down.
    expect((await olga.http('POST', `/api/admin/members/${dora.memberId}/block`)).status).toBe(200);
    const blockId = (await olga.http('GET', '/api/admin/blocks')).json.blocks[0].id;
    const again = recordRefuses();
    try {
      expect(await olga.http('DELETE', `/api/admin/blocks/${blockId}`)).toEqual(NOT_SAVED);
      expect((await olga.http('GET', '/api/admin/blocks')).json.blocks).toHaveLength(1);
      expect(server.runtime.member(dora.memberId)).toBeUndefined();
    } finally { again(); }
    expect((await olga.http('DELETE', `/api/admin/blocks/${blockId}`)).status).toBe(200);
    expect((await olga.http('DELETE', `/api/admin/members/${dora.memberId}`)).status).toBe(200);
    expect((await olga.http('DELETE', `/api/guests/${guest.memberId}`)).status).toBe(200);
    expect((await entries()).entries.slice(0, 4).map((e: any) => e.action)).toEqual(['guest.remove', 'member.kick', 'member.unblock', 'member.block']);
  });

  it('tell whoever keeps something about the person in memory, on every way out and only once it happened', async () => {
    const left: string[] = [];
    server.runtime.onGone = (wrapped => (memberId, userId) => { left.push(memberId); wrapped(memberId, userId); })(server.runtime.onGone);
    const EVE = { oid: 'oid-e', name: 'Eve', preferred_username: 'eve@example.test' };
    // Removed over the state socket (app.ts voids her tickets for the socket and what the notifier counted, from this call).
    const eve = await (await ms.signIn(server.base, EVE)).connect();
    const refuses = recordRefuses();
    try { expect((await olga.result(olga.act('member.kick', { memberId: eve.memberId })))[0]).toBe(false); } finally { refuses(); }
    expect(left).toEqual([]);
    expect((await olga.result(olga.act('member.kick', { memberId: eve.memberId })))[0]).toBe(true);
    expect(left).toEqual([eve.memberId]);
    // A guest who is denied over the state socket, and one who simply leaves.
    const denied = await guestOf(olga, 'Gabi'), leaving = await guestOf(olga, 'Gert');
    expect((await olga.result(olga.act('guest.deny', { memberId: denied.memberId })))[0]).toBe(true);
    leaving.close();
    await until(() => !server.runtime.conns.has(leaving.memberId));
    clearTimeout((server.runtime as any).offlineTimers.get(leaving.memberId));
    (server.runtime as any).goOffline(leaving.memberId);
    expect(left).toEqual([eve.memberId, denied.memberId, leaving.memberId]);
  });
});

describe('the cookie inside Teams', () => {
  office();

  it('lasts a day, and the session behind it no longer', async () => {
    const before = Date.now();
    const traded = await ms.trade(server.base, ADA);
    expect(EMBEDDED_SESSION_HOURS).toBe(24);
    expect(traded.cookies.find(c => c.startsWith('vo_session_teams='))).toMatch(/Max-Age=86400;/);
    const sessions = server.db.sessionsOf(server.db.member(ada.memberId)!.user_id);
    const embedded = sessions.filter(s => s.kind === 'embedded'), web = sessions.find(s => s.kind === 'web')!;
    expect(embedded.length).toBeGreaterThan(0);
    expect(Math.max(...embedded.map(s => s.expires_at))).toBeGreaterThanOrEqual(before + DAY);
    expect(Math.max(...embedded.map(s => s.expires_at))).toBeLessThanOrEqual(Date.now() + DAY);
    // The key the page inside Teams keeps in memory is shorter still.
    expect(sessions.filter(s => s.kind === 'bearer').every(s => s.expires_at < Date.now() + DAY)).toBe(true);
    // The browser's own session is as long as it was.
    expect(web.expires_at).toBeGreaterThan(before + (SESSION_DAYS - 1) * DAY);
  });

  it('is cut down to a day when the server starts, where a version from before handed out a week', async () => {
    // What the code from before the cookie was shortened left behind: a session inside Teams that lasts seven days.
    const userId = server.db.member(ada.memberId)!.user_id;
    const old = server.db.createSession(userId, 7 * DAY, 'embedded');
    const fresh = server.db.createSession(userId, 3600000, 'embedded');
    const longest = (kind: string) => Math.max(...server.db.sessionsOf(userId).filter(s => s.kind === kind).map(s => s.expires_at));
    expect(longest('embedded')).toBeGreaterThan(Date.now() + 6 * DAY);
    const web = longest('web');
    for (const c of [olga, ada, ben]) c.close();
    const dbPath = server.config.dbPath;
    await server.close();
    const before = Date.now();
    server = await startServer(settings({ dbPath }));
    expect(longest('embedded')).toBeGreaterThanOrEqual(before + DAY);
    expect(longest('embedded')).toBeLessThanOrEqual(Date.now() + DAY);
    // It still works until then, a shorter one keeps its time, and the cookie of the site its week.
    expect(server.db.sessionUser(old, 'embedded')?.id).toBe(userId);
    expect(Math.min(...server.db.sessionsOf(userId).filter(s => s.kind === 'embedded').map(s => s.expires_at))).toBeLessThanOrEqual(Date.now() + 3600000);
    expect(server.db.sessionUser(fresh, 'embedded')?.id).toBe(userId);
    expect(longest('web')).toBe(web);
  });
});

describe('guests and invitations, over HTTP', () => {
  office();

  it('lists who waits, lets them in, and sends them away', async () => {
    const waiting = await guestOf(ada, 'Wanda'), other = await guestOf(ada, 'Will');
    expect((await ada.http('GET', '/api/guests')).json.guests.map((g: any) => [g.name, g.waiting, g.online]).sort()).toEqual([['Wanda', true, true], ['Will', true, true]]);
    expect(await waiting.http('GET', '/api/guests')).toEqual({ status: 403, json: { code: 'not_allowed' } });
    expect(await waiting.http('POST', `/api/guests/${waiting.memberId}/admit`)).toEqual({ status: 403, json: { code: 'not_allowed' } });
    expect(await ada.http('POST', `/api/guests/${waiting.memberId}/admit`)).toEqual({ status: 200, json: { ok: true } });
    await until(() => waiting.me.waiting === false);
    expect(await ada.http('POST', `/api/guests/${waiting.memberId}/admit`)).toEqual({ status: 409, json: { code: 'not_waiting' } });
    expect(await ada.http('POST', '/api/guests/nobody/admit')).toEqual({ status: 404, json: { code: 'not_found' } });
    // Denied at the door: told so, and gone with their account.
    expect(await ada.http('POST', `/api/guests/${other.memberId}/deny`)).toEqual({ status: 200, json: { ok: true } });
    await until(() => other.bye === 'denied');
    expect(server.db.member(other.memberId)).toBeUndefined();
    // These are for guests only: a member is not removed through the side door.
    expect(await ada.http('DELETE', `/api/guests/${ben.memberId}`)).toEqual({ status: 409, json: { code: 'not_a_guest' } });
    expect(await ada.http('DELETE', `/api/guests/${waiting.memberId}`)).toEqual({ status: 200, json: { ok: true } });
    await until(() => waiting.bye === 'denied');
    expect((await ada.http('GET', '/api/guests')).json.guests).toEqual([]);
    const actions = (await entries()).entries.map((e: any) => e.action);
    expect(actions).toEqual(expect.arrayContaining(['guest.admit', 'guest.deny', 'guest.remove']));
  });

  it('lists invitations with when they end, without their links, and takes one back', async () => {
    const before = Date.now();
    const made = (await ada.http('POST', '/api/invites', { hours: 2, maxUses: 3 })).json;
    expect(made).toMatchObject({ url: expect.stringMatching(/^http:\/\/office\.test\/\?invite=/), id: expect.any(Number), maxUses: 3 });
    expect(made.expiresAt).toBeGreaterThanOrEqual(before + 2 * 3600000);
    expect(made.expiresAt).toBeLessThanOrEqual(Date.now() + 2 * 3600000);
    const token = new URL(made.url).searchParams.get('invite')!;
    const listed = (await olga.http('GET', '/api/invites')).json.invites.find((i: any) => i.id === made.id);
    expect(listed).toMatchObject({ id: made.id, expiresAt: made.expiresAt, maxUses: 3, uses: 0, createdBy: ada.memberId, createdByName: 'Ada' });
    expect(JSON.stringify((await olga.http('GET', '/api/invites')).json)).not.toContain(token);
    // One guest comes in with it. Then it is taken back: the link is dead, the guest stays.
    const inside = new TestClient(server.base);
    expect((await inside.http('POST', '/api/invites/accept', { token, name: 'Ina' })).status).toBe(200);
    expect((await olga.http('GET', '/api/invites')).json.invites.find((i: any) => i.id === made.id).uses).toBe(1);
    expect(await inside.http('DELETE', `/api/invites/${made.id}`)).toEqual({ status: 403, json: { code: 'not_allowed' } });
    expect(await olga.http('DELETE', `/api/invites/${made.id}`)).toEqual({ status: 200, json: { ok: true } });
    expect(await olga.http('DELETE', `/api/invites/${made.id}`)).toEqual({ status: 404, json: { code: 'not_found' } });
    expect((await new TestClient(server.base).http('POST', '/api/invites/accept', { token, name: 'Late' })).status).toBe(403);
    expect((await inside.http('GET', '/api/me')).status).toBe(200);
    expect((await olga.http('GET', '/api/invites')).json.invites.some((i: any) => i.id === made.id)).toBe(false);
    await olga.http('DELETE', `/api/guests/${(await inside.http('GET', '/api/me')).json.memberId}`);
  });
});

describe('desks', () => {
  office();

  it('shows the desks and who has each, to members and not to guests', async () => {
    const guest = await guestOf(olga, 'Greta');
    expect(await guest.http('GET', '/api/desks')).toEqual({ status: 403, json: { code: 'not_allowed' } });
    await olga.http('DELETE', `/api/guests/${guest.memberId}`);
    const r = (await ada.http('GET', '/api/desks')).json;
    expect(r.claim).toBe(true);
    expect(r.desks.map((d: any) => d.areaId).sort()).toEqual(desks().sort());
    expect(ada.mirror.confirmed.get('space', 'main')!.deskClaim).toBe(true);
  });

  it('lets a member take a free desk and give it back, where the office allows it', async () => {
    const desk = freeDesk();
    expect((await ada.result(ada.act('desk.claim', { areaId: desk })))[0]).toBe(true);
    await until(() => olga.byName('Ada')?.deskId === desk);
    expect(server.db.member(ada.memberId)!.desk_area_id).toBe(desk);
    expect((await ada.http('GET', '/api/desks')).json.desks.find((d: any) => d.areaId === desk)).toEqual({ areaId: desk, memberId: ada.memberId });
    // A desk that is taken is not for the taking, and what is no desk neither.
    expect((await ben.result(ben.act('desk.claim', { areaId: desk })))[0]).toBe(false);
    expect((await ben.result(ben.act('desk.claim', { areaId: 999999 })))[0]).toBe(false);
    expect((await ada.result(ada.act('desk.release')))[0]).toBe(true);
    await until(() => olga.byName('Ada')?.deskId === null);
    expect(server.db.member(ada.memberId)!.desk_area_id).toBeNull();
    // Nothing to give back.
    expect((await ada.result(ada.act('desk.release')))[0]).toBe(false);
  });

  it('is given out by owners only, also a desk someone else has', async () => {
    const desk = freeDesk();
    expect(await ada.result(ada.act('desk.assign', { memberId: ben.memberId, areaId: desk }))).toEqual([false, 'denied']);
    expect(await ada.result(ada.act('desk.unassign', { areaId: desk }))).toEqual([false, 'denied']);
    expect((await olga.result(olga.act('desk.assign', { memberId: ben.memberId, areaId: desk })))[0]).toBe(true);
    await until(() => ada.byName('Ben')?.deskId === desk);
    // The same desk for Ada: Ben has none after that.
    expect((await olga.result(olga.act('desk.assign', { memberId: ada.memberId, areaId: desk })))[0]).toBe(true);
    await until(() => ben.byName('Ada')?.deskId === desk && ben.me.deskId === null);
    expect(server.db.member(ben.memberId)!.desk_area_id).toBeNull();
    expect((await entries()).entries.filter((e: any) => e.action === 'desk.assign').map((e: any) => e.target)).toEqual([`${desk}:${ada.memberId}`, `${desk}:${ben.memberId}`]);
    const guest = await guestOf(olga, 'Gina');
    expect((await olga.result(olga.act('desk.assign', { memberId: guest.memberId, areaId: freeDesk() })))[0]).toBe(false);
    await olga.http('DELETE', `/api/guests/${guest.memberId}`);
    expect((await olga.result(olga.act('desk.unassign', { areaId: desk })))[0]).toBe(true);
    await until(() => ben.byName('Ada')?.deskId === null);
  });

  it('is no longer for the taking once an owner says so, while owners still give desks out', async () => {
    expect(await olga.http('POST', '/api/admin/settings', { deskClaim: 'no' })).toEqual({ status: 400, json: { code: 'bad_request' } });
    expect(await olga.http('POST', '/api/admin/settings', { deskClaim: false })).toMatchObject({ status: 200, json: { ok: true, deskClaim: false, teamsPresence: true } });
    await until(() => ada.mirror.confirmed.get('space', 'main')!.deskClaim === false);
    expect((await olga.http('GET', '/api/admin/settings')).json).toEqual({ deskClaim: false, teamsPresence: true, teamsCalendar: true, teamsMeetings: true, meetingDisplay: true, teamsNotifications: true, scheduledMeetings: true, callGuess: true, meetingWalk: true, ambience: true, officePet: true, feierabendHint: true, feierabendAway: true });
    expect((await ada.http('GET', '/api/desks')).json.claim).toBe(false);
    const desk = freeDesk();
    expect((await ada.result(ada.act('desk.claim', { areaId: desk })))[0]).toBe(false);
    expect(ada.me.deskId).toBeNull();
    expect((await olga.result(olga.act('desk.assign', { memberId: ada.memberId, areaId: desk })))[0]).toBe(true);
    await until(() => ada.me.deskId === desk);
    // Giving a desk back is always possible.
    expect((await ada.result(ada.act('desk.release')))[0]).toBe(true);
    expect((await olga.result(olga.act('desk.assign', { memberId: ada.memberId, areaId: desk })))[0]).toBe(true);
    await until(() => ada.me.deskId === desk);
  });

  it('keeps desks and the setting over a restart', async () => {
    const desk = ada.me.deskId;
    for (const c of [olga, ada, ben]) c.close();
    const dbPath = server.config.dbPath;
    await server.close();
    server = await startServer(settings({ dbPath }));
    olga = await (await ms.signIn(server.base, OLGA)).connect();
    ada = await (await ms.signIn(server.base, ADA)).connect();
    ben = await (await ms.signIn(server.base, BEN)).connect();
    expect(ada.me.deskId).toBe(desk);
    expect(olga.mirror.confirmed.get('space', 'main')!.deskClaim).toBe(false);
    expect((await olga.http('POST', '/api/admin/settings', { deskClaim: true })).status).toBe(200);
    expect((await entries()).entries.filter((e: any) => e.action === 'space.deskClaim').map((e: any) => e.target)).toEqual(['on', 'off']);
  });
});

describe('the record of who did what', () => {
  office();
  // What a day in an office leaves behind: things done to it, and people coming and going.
  beforeAll(async () => {
    const DORA = { oid: 'oid-d', name: 'Dora', preferred_username: 'dora@example.test' };
    for (const role of ['owner', 'member']) await olga.http('POST', `/api/admin/members/${ada.memberId}/role`, { role });
    const made = (await ada.http('POST', '/api/invites', { hours: 2 })).json;
    await ada.http('DELETE', `/api/invites/${made.id}`);
    const guest = await guestOf(olga, 'Gil');
    await olga.http('POST', `/api/guests/${guest.memberId}/admit`);
    await olga.http('DELETE', `/api/guests/${guest.memberId}`);
    const desk = freeDesk();
    await olga.http('POST', `/api/desks/${desk}/assign`, { memberId: ben.memberId });
    await olga.http('POST', `/api/desks/${desk}/unassign`);
    await ada.http('POST', `/api/desks/${desk}/claim`);
    await ada.http('POST', `/api/desks/${desk}/release`);
    for (const deskClaim of [false, true]) await olga.http('POST', '/api/admin/settings', { deskClaim });
    await olga.http('POST', `/api/admin/members/${ben.memberId}/block`);
    // Coming and going: a sign-in that is refused, one inside Teams, the hourly renewal there, signing out, one's own data.
    expect((await ms.signIn(server.base, BEN)).location).toMatch(/code=blocked$/);
    await olga.http('DELETE', `/api/admin/blocks/${(await olga.http('GET', '/api/admin/blocks')).json.blocks[0].id}`);
    ben = await (await ms.signIn(server.base, BEN)).connect();
    for (let renewal = 0; renewal < 3; renewal++) expect((await ms.trade(server.base, ADA)).status).toBe(200);
    expect((await new TestClient(server.base).http('POST', '/api/invites/accept', { token: 'guessed', name: 'Nobody' })).status).toBe(403);
    const dora = await ms.signIn(server.base, DORA);
    const id = (await dora.http('GET', '/api/me')).json.memberId;
    expect((await dora.http('GET', '/api/me/export')).status).toBe(200);
    expect((await dora.http('POST', '/api/auth/logout')).status).toBe(200);
    await olga.http('DELETE', `/api/admin/members/${id}`);
  });

  it('is paged, newest first', async () => {
    const all = (await entries('?limit=200')).entries as any[];
    expect(all.length).toBeGreaterThan(12);
    expect(all.map(e => e.id)).toEqual([...all.map(e => e.id)].sort((a, b) => b - a));
    const first = await entries('?limit=5');
    expect(first.entries.map((e: any) => e.id)).toEqual(all.slice(0, 5).map(e => e.id));
    expect(first.next).toBe(all[4].id);
    expect(first.retentionDays).toBe(90);
    const second = await entries(`?limit=5&before=${first.next}`);
    expect(second.entries.map((e: any) => e.id)).toEqual(all.slice(5, 10).map(e => e.id));
    // The last page says that it is the last.
    const last = await entries(`?limit=200&before=${all.at(-2).id}`);
    expect(last.entries.map((e: any) => e.id)).toEqual([all.at(-1).id]);
    expect(last.next).toBeNull();
    expect((await olga.http('GET', '/api/admin/audit?before=abc')).status).toBe(400);
    // More than 200 at once are not handed out, and nonsense is the default.
    expect((await entries('?limit=100000')).entries.length).toBeLessThanOrEqual(200);
    expect((await entries('?limit=-3')).entries.length).toBeGreaterThan(0);
  });

  it('keeps what was done to the office, and nothing that only says who was here and when', async () => {
    const all = (await entries('?limit=200')).entries as any[];
    expect([...new Set(all.map(e => e.action))].sort()).toEqual(['desk.assign', 'desk.claim', 'desk.release', 'desk.unassign', 'guest.admit', 'guest.remove', 'invite.create', 'invite.revoke', 'member.block', 'member.kick', 'member.setRole', 'member.unblock', 'space.deskClaim']);
    // Signing in (seven times by now, three of them the renewal inside Teams), being refused, signing
    // out and asking for one's own data happened, and the operator's log has each of them. The
    // table owners read has none: line by line it would say when each person had the office open.
    expect(notes('signin').length).toBeGreaterThanOrEqual(8);
    expect(notes('signin').filter(l => l.method === 'teams')).toHaveLength(3);
    expect(notes('signin.refused').map(l => l.reason).sort()).toEqual(['blocked', 'invitation unknown, used up or expired']);
    expect(notes('signout')).toHaveLength(1);
    expect(notes('export')).toHaveLength(1);
    expect(count("action LIKE 'signin%' OR action IN ('signout', 'export', 'meeting.create')")).toBe(0);
    expect(count("actor_id = ''")).toBe(0);
    const text = JSON.stringify(all) + JSON.stringify(server.db.sql.prepare('SELECT * FROM audit').all());
    expect(text).not.toMatch(/https?:\/\//);
    expect(text).not.toMatch(/invite=|"ip"|"forwarded"|127\.0\.0\.1|at\|oid|rt\|oid/);
    for (const c of [olga, ada, ben]) expect(text).not.toContain(c.cookie.split('=')[1]);
    // The table itself takes no link, whoever writes to it and whatever they hand over.
    server.db.audit(olga.memberId, 'test.note', 'see https://teams.example.test/l/meeting-1?x=1 now', JSON.stringify({ why: 'at HTTP://x.test/y?token=abc it failed' }));
    const noted = (await entries('?limit=1')).entries[0];
    expect(noted).toMatchObject({ action: 'test.note', target: 'see [link] now', detail: { why: 'at [link] it failed' } });
  });

  it('shows no owner the sign-ins an earlier version left in the table, and deletes them at the next start', async () => {
    const presence = () => (server.db.sql.prepare(`SELECT count(*) AS n FROM audit WHERE action IN (${PRESENCE_ACTIONS.map(a => `'${a}'`).join(', ')})`).get() as any).n as number;
    const others = () => server.db.sql.prepare(`SELECT id, action FROM audit WHERE action NOT IN (${PRESENCE_ACTIONS.map(a => `'${a}'`).join(', ')}) ORDER BY id`).all();
    expect(presence()).toBe(0);
    for (const action of PRESENCE_ACTIONS) server.db.sql.prepare('INSERT INTO audit (actor_id, action, target, at, detail) VALUES (?, ?, ?, ?, ?)').run(ada.memberId, action, '', Date.now(), '');
    expect(presence()).toBe(PRESENCE_ACTIONS.length);
    // While they lie there, the page of the record leaves them out.
    const shown = (await entries('?limit=200')).entries as any[];
    expect(shown.length).toBeGreaterThan(0);
    expect(shown.filter(e => (PRESENCE_ACTIONS as readonly string[]).includes(e.action))).toEqual([]);
    const kept = others();
    expect(kept.length).toBeGreaterThan(0);
    // The next start deletes them, says so once with the number, and touches nothing else.
    for (const c of [olga, ada, ben]) c.close();
    const dbPath = server.config.dbPath;
    await server.close();
    server = await startServer(settings({ dbPath }));
    expect(presence()).toBe(0);
    expect(others()).toEqual(kept);
    expect(notes('audit.presence.deleted')).toMatchObject([{ rows: PRESENCE_ACTIONS.length }]);
    // And the start after that finds nothing and says nothing.
    await server.close();
    server = await startServer(settings({ dbPath }));
    expect(presence()).toBe(0);
    expect(others()).toEqual(kept);
    expect(notes('audit.presence.deleted')).toHaveLength(1);
    olga = await (await ms.signIn(server.base, OLGA)).connect();
    ada = await (await ms.signIn(server.base, ADA)).connect();
    ben = await (await ms.signIn(server.base, BEN)).connect();
  });

  it('loses what is older than AUDIT_RETENTION_DAYS, once an hour', async () => {
    const now = Date.now();
    server.db.audit(olga.memberId, 'old.entry', 'a', '', now - 91 * DAY);
    server.db.audit(olga.memberId, 'kept.entry', 'b', '', now - 89 * DAY);
    const before = (server.db.sql.prepare('SELECT count(*) AS n FROM audit').get() as any).n;
    server.hourly(now);
    expect((server.db.sql.prepare('SELECT count(*) AS n FROM audit').get() as any).n).toBe(before - 1);
    expect(server.db.sql.prepare("SELECT action FROM audit WHERE action LIKE '%.entry'").all()).toEqual([{ action: 'kept.entry' }]);
    expect(notes('audit.pruned').at(-1)).toMatchObject({ entries: 1 });
    // With 0 everything is kept.
    const forever = await startServer({ auditRetentionDays: 0 });
    try {
      forever.db.audit('', 'old.entry', '', '', now - 4000 * DAY);
      forever.hourly(now);
      expect(forever.db.sql.prepare("SELECT count(*) AS n FROM audit WHERE action = 'old.entry'").get()).toEqual({ n: 1 });
    } finally { await forever.close(); }
  });

  it('gives lines without an actor a small budget and rows of their own: a flood of them never pushes out what someone did', async () => {
    const mine = count("actor_id != ''");
    expect(mine).toBeGreaterThan(12);
    // Something that names nobody, five thousand times in a moment. The log has every one of them, the record a handful.
    const before = notes('door.rattled').length;
    for (let i = 0; i < 5000; i++) server.audit('door.rattled', { reason: `try ${i}` });
    expect(notes('door.rattled').length - before).toBe(5000);
    expect(count("action = 'door.rattled'")).toBe(AUDIT_ANONYMOUS.perHour);
    // Per hour and per day: the budget fills up again slowly, and a day has a ceiling of its own.
    const HOUR = 3600000, budget = new Budget([[HOUR, 20], [DAY, 100]]);
    const taken = (now: number) => Array.from({ length: 50 }, () => budget.take(now)).filter(Boolean).length;
    expect([0, 1, 2, 3, 4, 5, 6, 23].map(h => taken(h * HOUR))).toEqual([20, 20, 20, 20, 20, 0, 0, 0]);
    expect(taken(24 * HOUR)).toBe(20);
    // Even written past the budget (a restart forgets it): they are counted apart from the lines
    // about people, and only they go.
    server.db.sql.exec('BEGIN');
    for (let i = 0; i < AUDIT_ANONYMOUS.maxRows + 500; i++) server.db.audit('', 'door.rattled', '', '', Date.now());
    server.db.sql.exec('COMMIT');
    server.hourly();
    expect(count("actor_id = ''")).toBe(AUDIT_ANONYMOUS.maxRows);
    expect(count("actor_id != ''")).toBe(mine);
    // The rule itself, in small: three lines of people kept at most, two of the others.
    const db = new Db(':memory:');
    for (const [actor, action] of [['m1', 'a'], ['', 'x1'], ['m1', 'b'], ['', 'x2'], ['', 'x3'], ['', 'x4'], ['m2', 'c'], ['', 'x5'], ['m2', 'd'], ['', 'x6']]) db.audit(actor, action, '');
    expect(db.pruneAudit(0, 3, 2)).toBe(5);
    expect(db.auditPage(null, 50).map(r => r.action).reverse()).toEqual(['b', 'c', 'x5', 'd', 'x6']);
    // However many of the others come after: the lines of people stay.
    for (let i = 0; i < 100; i++) db.audit('', `y${i}`, '');
    db.pruneAudit(0, 3, 2);
    expect(db.auditPage(null, 50).map(r => r.action).reverse()).toEqual(['b', 'c', 'd', 'y98', 'y99']);
    db.close();
    server.db.sql.exec("DELETE FROM audit WHERE actor_id = ''");
  });

  it('says once how many lines it lost while the database could not be written', async () => {
    const lostLines = () => server.db.sql.prepare("SELECT actor_id, detail FROM audit WHERE action = 'audit.lost'").all();
    // Another process holds the database (a backup, someone with the sqlite3 shell) while a lot happens.
    const other = new DatabaseSync(server.config.dbPath);
    other.exec('BEGIN IMMEDIATE');
    try { for (let i = 0; i < 530; i++) server.audit('held.line', { memberId: olga.memberId, n: i }); }
    finally { other.exec('ROLLBACK'); other.close(); }
    expect(count("action = 'held.line'")).toBe(0);
    // The next look, once the wait after a failure is over: what waited is written, with the time it happened.
    server.sweep(Date.now() + 11000);
    expect(count("action = 'held.line'")).toBe(500);
    expect(lostLines()).toEqual([{ actor_id: '', detail: '{"lines":30}' }]);
    expect((await entries('?limit=1')).entries[0]).toMatchObject({ action: 'audit.lost', actor: null, detail: { lines: 30 } });
    expect(notes('audit.lost')).toMatchObject([{ lines: 30 }]);
    // Said once: nothing more is lost, nothing more is said.
    server.audit('held.line', { memberId: olga.memberId });
    server.sweep(Date.now() + 22000);
    expect(lostLines()).toHaveLength(1);
    expect(count("action = 'held.line'")).toBe(501);
  });
});

describe("one's own data", () => {
  office();

  it('is handed out as a file, complete and without anything that opens a door', async () => {
    await ada.http('POST', '/api/invites', { hours: 3 });
    expect((await ms.trade(server.base, ADA)).status).toBe(200);
    // What Ada did, what was done to her, and things between other people.
    const EDA = { oid: 'oid-ed', name: 'Eda', preferred_username: 'eda@example.test' };
    const eda = (await (await ms.signIn(server.base, EDA)).http('GET', '/api/me')).json.memberId as string;
    const [desk, other, third] = desks().filter(d => ![...server.runtime.members()].some(m => m.deskId === d));
    expect((await olga.http('POST', `/api/admin/members/${ada.memberId}/role`, { role: 'owner' })).status).toBe(200);
    expect((await olga.http('POST', `/api/desks/${desk}/assign`, { memberId: ada.memberId })).status).toBe(200);
    expect((await ada.http('POST', `/api/desks/${other}/assign`, { memberId: ben.memberId })).status).toBe(200);
    expect((await ada.http('POST', `/api/desks/${third}/assign`, { memberId: eda })).status).toBe(200);
    expect((await ada.http('DELETE', `/api/admin/members/${eda}`)).status).toBe(200);
    expect((await olga.http('POST', `/api/desks/${other}/unassign`)).status).toBe(200);
    expect((await olga.http('POST', `/api/admin/members/${ben.memberId}/role`, { role: 'owner' })).status).toBe(200);
    await until(() => ada.me.deskId === desk);
    const res = await fetch(server.base + '/api/me/export', { headers: { cookie: ada.cookie } });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-disposition')).toBe('attachment; filename="hallway-export.json"');
    const text = await res.text(), data = JSON.parse(text);
    expect(Object.keys(data).sort()).toEqual(['account', 'exportedAt', 'invitations', 'membership', 'record', 'recordComplete', 'recordLimit', 'sessions', 'teams']);
    expect(data.account).toMatchObject({ name: 'Ada', email: 'ada@example.test', signInWith: 'entra', identifier: 'oid-a', teamsNotifications: true });
    expect(data.membership).toMatchObject({ id: ada.memberId, role: 'owner', deskAreaId: ada.me.deskId, admitted: true });
    expect(data.membership.outfit).toEqual(ada.me.outfit);
    expect(data.sessions.map((s: any) => s.kind)).toEqual(expect.arrayContaining(['web', 'embedded']));
    expect(data.teams).toEqual({ connected: false, connectedSince: null, meetingsOrganised: [] });
    expect(data.invitations.length).toBeGreaterThan(0);
    expect(Object.keys(data.invitations[0]).sort()).toEqual(['createdAt', 'expiresAt', 'id', 'maxUses', 'uses']);
    expect(data.invitations.some((i: any) => i.uses === 0 && i.maxUses === 1)).toBe(true);
    // What the record says she did and what it says was done to her, newest first. Nothing that was
    // between other people. Others are named by the name she saw in the office, or not at all
    // once they are gone, and never by their id.
    expect(data.record.map((r: any) => [r.action, r.by, r.target])).toEqual([
      ['member.kick', 'you', '(someone)'],
      ['desk.assign', 'you', `${third}:(someone)`],
      ['desk.assign', 'you', `${other}:Ben`],
      ['desk.assign', 'Olga', `${desk}:you`],
      ['member.setRole', 'Olga', 'you:owner'],
      ['invite.create', 'you', '3h x1'],
    ]);
    expect(Object.keys(data.record[0]).sort()).toEqual(['action', 'at', 'by', 'detail', 'target']);
    for (const id of [olga.memberId, ben.memberId, eda]) expect(text).not.toContain(id);
    // That it holds the newest 5000 at most is said in the file, and so is whether that was all.
    expect([data.recordLimit, data.recordComplete, EXPORT_RECORD_LIMIT]).toEqual([5000, true, 5000]);
    expect(text).not.toContain(ada.cookie.split('=')[1]);
    expect(text).not.toMatch(/https?:\/\/|invite=|"token|"key_hash|refresh/);
    expect((await new TestClient(server.base).http('GET', '/api/me/export')).status).toBe(401);
    // That she asked is in the operator's log, and not in the record the owners read.
    expect(notes('export')).toMatchObject([{ memberId: ada.memberId }]);
    expect(count("action = 'export'")).toBe(0);
    // More lines than the file holds: the newest 5000, and the file says that there are more.
    server.db.sql.exec('BEGIN');
    for (let i = 0; i < EXPORT_RECORD_LIMIT; i++) server.db.audit(ada.memberId, 'test.fill', String(i));
    server.db.sql.exec('COMMIT');
    const full = await (await fetch(server.base + '/api/me/export', { headers: { cookie: ada.cookie } })).json() as any;
    expect([full.record.length, full.recordComplete, full.record[0].target, full.record.at(-1).target]).toEqual([5000, false, '4999', '0']);
    server.db.sql.exec("DELETE FROM audit WHERE action = 'test.fill'");
    // An id that begins like hers is someone else.
    server.db.audit(olga.memberId, 'member.block', `${ada.memberId}x`);
    const after = await (await fetch(server.base + '/api/me/export', { headers: { cookie: ada.cookie } })).json() as any;
    expect(after.record).toHaveLength(6);
    for (const role of [[ada, 'member'], [ben, 'member']] as const) await olga.http('POST', `/api/admin/members/${role[0].memberId}/role`, { role: role[1] });
  });

  it('keeps what a person set for themselves: the tour they have seen and their language, on every device', async () => {
    expect((await ben.http('GET', '/api/me')).json.settings).toEqual({ tourSeen: false, lang: null });
    expect((await ben.http('POST', '/api/me/settings', { tourSeen: true })).json).toEqual({ ok: true, tourSeen: true });
    expect((await ben.http('POST', '/api/me/settings', { lang: 'de' })).json).toEqual({ ok: true, lang: 'de' });
    // Another device of the same person: a session of its own, the same answer.
    const elsewhere = await ms.signIn(server.base, BEN);
    expect((await elsewhere.http('GET', '/api/me')).json.settings).toEqual({ tourSeen: true, lang: 'de' });
    // And nobody else's.
    expect((await ada.http('GET', '/api/me')).json.settings).toEqual({ tourSeen: false, lang: null });
    // Several at once, and each can be taken back. Notifications are untouched by a request that does not name them.
    expect((await ben.http('POST', '/api/me/settings', { tourSeen: false, lang: 'en', teamsNotifications: false })).json).toEqual({ ok: true, teamsNotifications: false, tourSeen: false, lang: 'en' });
    expect((await ben.http('POST', '/api/me/settings', { lang: null })).json).toEqual({ ok: true, lang: null });
    expect(server.db.getUser(server.db.member(ben.memberId)!.user_id)).toMatchObject({ tour_seen: 0, lang: '', notify: 0 });
    expect((await ben.http('POST', '/api/me/settings', { teamsNotifications: true })).status).toBe(200);
    // Anything else changes nothing and is refused with a code.
    for (const body of [{}, { lang: 'fr' }, { lang: 5 }, { tourSeen: 'yes' }, { tourSeen: true, lang: 'xx' }, { teamsNotifications: 1 }, { something: true }]) {
      expect(await ben.http('POST', '/api/me/settings', body), JSON.stringify(body)).toEqual({ status: 400, json: { code: 'bad_request' } });
    }
    expect(server.db.getUser(server.db.member(ben.memberId)!.user_id)).toMatchObject({ tour_seen: 0, lang: '', notify: 1 });
    expect((await new TestClient(server.base).http('POST', '/api/me/settings', { tourSeen: true })).status).toBe(401);
    // The file with one's own data has both.
    await ben.http('POST', '/api/me/settings', { tourSeen: true, lang: 'de' });
    const data = await (await fetch(server.base + '/api/me/export', { headers: { cookie: ben.cookie } })).json() as any;
    expect(data.account).toMatchObject({ tourSeen: true, language: 'de' });
    await ben.http('POST', '/api/me/settings', { tourSeen: false, lang: null });
  });

  it('is deleted on request, with a confirmation, and what is deleted is everything but the record', async () => {
    const CARL = { oid: 'oid-ca', name: 'Carl', preferred_username: 'carl@example.test' };
    const carl = await (await ms.signIn(server.base, CARL)).connect();
    const embedded = (await ms.trade(server.base, CARL)).client;
    const userId = server.db.member(carl.memberId)!.user_id;
    const desk = freeDesk();
    await olga.result(olga.act('desk.assign', { memberId: carl.memberId, areaId: desk }));
    const invite = (await carl.http('POST', '/api/invites', {})).json;
    expect(await carl.http('DELETE', '/api/me')).toEqual({ status: 400, json: { code: 'confirmation_required' } });
    expect(await carl.http('DELETE', '/api/me?confirm=yes')).toEqual({ status: 400, json: { code: 'confirmation_required' } });
    expect(server.db.member(carl.memberId)).toBeDefined();
    const res = await fetch(server.base + '/api/me?confirm=delete', { method: 'DELETE', headers: { cookie: carl.cookie } });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(res.headers.getSetCookie().filter(c => /^vo_session(_teams)?=;/.test(c))).toHaveLength(2);
    // The page is told that the account is gone, not that the session ran out: inside Teams it would sign in again otherwise.
    await until(() => carl.bye === 'deleted');
    await until(() => !olga.byName('Carl'));
    expect(server.db.member(carl.memberId)).toBeUndefined();
    expect(server.db.getUser(userId)).toBeUndefined();
    expect(server.db.sessionsOf(userId)).toEqual([]);
    expect(server.db.invites().some(i => i.id === invite.id)).toBe(false);
    expect(server.runtime.desks().find(d => d.areaId === desk)!.memberId).toBeNull();
    expect((await carl.http('GET', '/api/me')).status).toBe(401);
    expect((await embedded.http('GET', '/api/me')).status).toBe(401);
    // The record keeps that it happened, under an id that names nobody any more.
    expect((await entries('?limit=1')).entries[0]).toMatchObject({ action: 'member.leave', actor: { memberId: carl.memberId, name: null }, targetName: null });
    // Nothing keeps them from coming back as someone new.
    const again = await ms.signIn(server.base, CARL);
    const id = (await again.http('GET', '/api/me')).json.memberId;
    expect(id).not.toBe(carl.memberId);
    await olga.http('DELETE', `/api/admin/members/${id}`);
  });
});

describe('removing a member', () => {
  office();

  it('deletes the account and what hangs on it, ends their sessions, and refuses oneself and guests', async () => {
    const DORA = { oid: 'oid-d', name: 'Dora', preferred_username: 'dora@example.test' };
    const dora = await (await ms.signIn(server.base, DORA)).connect();
    const userId = server.db.member(dora.memberId)!.user_id;
    const invite = (await dora.http('POST', '/api/invites', {})).json;
    expect(await olga.http('DELETE', `/api/admin/members/${olga.memberId}`)).toEqual({ status: 409, json: { code: 'self' } });
    expect(await olga.http('DELETE', '/api/admin/members/nobody')).toEqual({ status: 404, json: { code: 'not_found' } });
    const guest = await guestOf(olga, 'Gero');
    expect(await olga.http('DELETE', `/api/admin/members/${guest.memberId}`)).toEqual({ status: 409, json: { code: 'guest' } });
    await olga.http('DELETE', `/api/guests/${guest.memberId}`);
    expect(await olga.http('DELETE', `/api/admin/members/${dora.memberId}`)).toEqual({ status: 200, json: { ok: true } });
    await until(() => dora.bye === 'kicked');
    await until(() => !ada.byName('Dora'));
    for (const table of ['users', 'sessions', 'memberships', 'graph_tokens', 'invites']) {
      const column = table === 'users' ? 'id' : table === 'memberships' ? 'user_id' : table === 'invites' ? 'created_by' : 'user_id';
      expect(server.db.sql.prepare(`SELECT count(*) AS n FROM ${table} WHERE ${column} IN (?, ?)`).get(userId, dora.memberId), table).toEqual({ n: 0 });
    }
    expect(server.db.invites().some(i => i.id === invite.id)).toBe(false);
    expect((await dora.http('GET', '/api/me')).status).toBe(401);
    expect((await members()).some(m => m.id === dora.memberId)).toBe(false);
    expect((await entries('?limit=1')).entries[0]).toMatchObject({ action: 'member.kick', actor: { memberId: olga.memberId, name: 'Olga' }, target: dora.memberId, targetName: null });
  });
});

describe('stopping the server', () => {
  it('tells every open page that it restarts and when to come back', async () => {
    const stopping = await startServer({ restartRetryMs: 4321 });
    const a = await (await new TestClient(stopping.base).devLogin('Stay A')).connect();
    const b = await (await new TestClient(stopping.base).devLogin('Stay B')).connect();
    await stopping.close();
    await until(() => a.bye === 'restart' && b.bye === 'restart');
    expect([a.byeRetryInMs, b.byeRetryInMs]).toEqual([4321, 4321]);
    // Where they stood was written down after the goodbye.
    expect(stopping.config.restartRetryMs).toBe(4321);
  });

  it('suggests five seconds unless told otherwise, and takes no new connection on its way out', async () => {
    const stopping = await startServer(ms.settings());
    expect(stopping.config.restartRetryMs).toBe(5000);
    const a = await (await new TestClient(stopping.base).devLogin('Stay C')).connect();
    // The moment after the goodbye, while the server finishes what is under way with Microsoft:
    // a page that asks for a new connection is told to wait, and one that tries is turned away.
    const stop = stopping.teams!.stop.bind(stopping.teams);
    let asked: { status: number; json: any } | null = null, upgrade = 0;
    stopping.teams!.stop = async () => {
      asked = await a.http('POST', '/api/socket-token');
      upgrade = await new Promise<number>(resolve => {
        const ws = new WebSocket(stopping.base.replace('http', 'ws') + '/ws');
        ws.on('unexpected-response', (_req, res) => { resolve(res.statusCode ?? 0); res.resume(); });
        ws.on('open', () => { resolve(101); ws.close(); });
        ws.on('error', () => resolve(-1));
      });
      return stop();
    };
    await stopping.close();
    expect(asked).toEqual({ status: 503, json: { code: 'restarting', retryAfter: 5 } });
    expect(upgrade).toBe(503);
    expect(a.bye).toBe('restart');
    expect(a.byeRetryInMs).toBe(5000);
  });
});
