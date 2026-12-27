/**
 * What makes the server fit for a company inside Teams: sessions without a cookie, limits, health,
 * the privacy and terms pages, the log, and what the client learns for links into Teams.
 * Tokens come from a mock tenant, as in sso.test.ts.
 */
import { WEATHER_DEFAULTS } from './weather.ts';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { SignJWT, exportJWK, generateKeyPair } from 'jose';
import { WebSocket } from 'ws';
import { PROTOCOL_VERSION, SESSION_DAYS, decode, encode } from '@vo/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { APP_CSP, EMBEDDED_SESSION_HOURS } from './app.ts';
import { BOOKING_AHEAD_DAYS, BOOKING_DAYS, BOOKING_MAX_ATTENDEES, FAILED_READS, INVITATIONS_PER_HOUR, ROOM_ANSWER_LAST_MS, ROOM_ANSWER_MS } from './bookings.ts';
import { UNCONFIRMED_POLLS } from './teams.ts';
import { DEFAULT_RATE_LIMITS, TEAMS_CLIENTS, loadConfig, startErrors, startWarnings } from './config.ts';
import { MAX_SESSIONS, hashToken } from './db.ts';
import { RateLimiter, addressKey, clientIp } from './limits.ts';
import { takeFatalErrors } from './test-guard.ts';
import { TestClient, startServer, until } from './testkit.ts';

const ROOT = resolve(import.meta.dirname, '../../..');

const TENANT = '11111111-2222-3333-4444-555555555555';
const CLIENT = 'office-client-id';
const SECRET = 'client-secret-that-must-not-leak';

let provider: Server, issuer = '';
let keys: Awaited<ReturnType<typeof generateKeyPair>>;
const servers: Awaited<ReturnType<typeof startServer>>[] = [];
/** A server that offers the office inside Teams, against the mock tenant. */
const teamsServer = async (overrides: Parameters<typeof startServer>[0] = {}) => {
  const s = await startServer({
    devLogin: true, publicUrl: 'http://office.test', teamsApp: true, ownerEmails: ['olga@example.test'],
    entra: { tenantId: TENANT, clientId: CLIENT, clientSecret: SECRET, issuer }, ...overrides,
  });
  servers.push(s);
  return s;
};
/** A token the way Teams hands one to the page it embeds. */
const teamsToken = async (claims: Record<string, unknown> = {}) => {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({ tid: TENANT, oid: 'oid-tessa', name: 'Tessa', preferred_username: 'tessa@example.test', scp: 'access_as_user', azp: TEAMS_CLIENTS[0].id, acct: 0, ...claims })
    .setProtectedHeader({ alg: 'RS256', kid: 'k1' }).setIssuer(issuer).setAudience(`api://office.test/${CLIENT}`).setIssuedAt(now - 5).setExpirationTime(now + 300)
    .sign(keys.privateKey);
};
const trade = (base: string, token: string, headers: Record<string, string> = {}) =>
  fetch(base + '/api/auth/teams', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ token }) });
/** Signs someone in the way the page inside a Teams client without cookies does: the session lives in a header. */
const inTeams = async (base: string, claims: Record<string, unknown> = {}) => {
  const res = await trade(base, await teamsToken(claims));
  const c = new TestClient(base);
  c.bearer = (await res.json() as any).session.token;
  return c;
};
const call = (base: string, method: string, path: string, headers: Record<string, string> = {}) => fetch(base + path, { method, headers, redirect: 'manual' });

beforeAll(async () => {
  keys = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(keys.publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };
  provider = createServer((req, res) => {
    const send = (body: unknown) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(body)); };
    if (req.url?.endsWith('/.well-known/openid-configuration')) {
      return send({
        issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/keys`,
        response_types_supported: ['code'], subject_types_supported: ['pairwise'], id_token_signing_alg_values_supported: ['RS256'],
      });
    }
    if (req.url?.endsWith('/keys')) return send({ keys: [jwk] });
    res.statusCode = 404; res.end();
  });
  await new Promise<void>(r => provider.listen(0, '127.0.0.1', r));
  issuer = `http://127.0.0.1:${(provider.address() as any).port}/${TENANT}/v2.0`;
});
afterAll(async () => { for (const s of servers) await s.close(); provider.close(); });

describe('a session inside Teams without a cookie', () => {
  let server: Awaited<ReturnType<typeof teamsServer>>;
  let key = '', cookie = '';
  beforeAll(async () => { server = await teamsServer({ teams: null }); });

  it('comes with the answer to the Teams token, short-lived, and is kept as a fingerprint only', async () => {
    const res = await trade(server.base, await teamsToken());
    const body = await res.json() as any;
    expect(body).toEqual({ ok: true, memberId: expect.any(String), teamsConnected: false, teamsChoice: 'unset', session: { token: expect.stringMatching(/^[A-Za-z0-9_-]{40,}$/), expiresIn: 3600 } });
    expect(res.headers.get('cache-control')).toBe('no-store');
    key = body.session.token;
    cookie = res.headers.getSetCookie().find(c => c.startsWith('vo_session_teams='))!.split(';')[0];
    const rows = server.db.sql.prepare("SELECT token_hash, expires_at FROM sessions WHERE kind = 'bearer'").all() as any[];
    expect(rows.map(r => r.token_hash)).toEqual([hashToken(key)]);
    expect(rows[0].expires_at - Date.now()).toBeLessThanOrEqual(3600_000);
    expect(JSON.stringify(server.db.sql.prepare('SELECT * FROM sessions').all())).not.toContain(key);
  });
  it('signs requests in through the Authorization header, with no cookie at all', async () => {
    const me = await call(server.base, 'GET', '/api/me', { authorization: `Bearer ${key}` });
    expect(me.status).toBe(200);
    expect((await me.json() as any).user).toEqual({ name: 'Tessa', email: 'tessa@example.test', msName: 'Tessa', chosenName: false, teamsUser: { oid: 'oid-tessa', tid: expect.any(String) } });
    expect((await call(server.base, 'GET', '/api/layout', { authorization: `Bearer ${key}` })).status).toBe(200);
  });
  it('opens the state socket with it, through the one-time socket token', async () => {
    const c = new TestClient(server.base);
    c.bearer = key;
    await c.connect();
    expect(c.me.name).toBe('Tessa');
    c.close();
  });
  it('is taken in the header only, and a cookie session only as a cookie', async () => {
    expect((await call(server.base, 'GET', '/api/me', { cookie: `vo_session=${key}` })).status).toBe(401);
    expect((await call(server.base, 'GET', '/api/me', { cookie: `vo_session_teams=${key}` })).status).toBe(401);
    expect((await call(server.base, 'GET', '/api/me', { cookie })).status).toBe(200);
    expect((await call(server.base, 'GET', '/api/me', { authorization: `Bearer ${cookie.split('=')[1]}` })).status).toBe(401);
    // The cookie of the site and the cookie inside Teams do not stand in for each other either.
    expect((await call(server.base, 'GET', '/api/me', { cookie: `vo_session=${cookie.split('=')[1]}` })).status).toBe(401);
  });
  it('does not fall back to a cookie when the key in the header is wrong', async () => {
    expect((await call(server.base, 'GET', '/api/me', { authorization: 'Bearer AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', cookie })).status).toBe(401);
  });
  it('passes the check for requests from other sites, which a wrong key or a cookie does not', async () => {
    const elsewhere = { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' };
    expect((await call(server.base, 'POST', '/api/socket-token', { ...elsewhere, authorization: `Bearer ${key}` })).status).toBe(200);
    expect((await call(server.base, 'POST', '/api/socket-token', { ...elsewhere, authorization: 'Bearer AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' })).status).toBe(403);
    expect((await call(server.base, 'POST', '/api/socket-token', { ...elsewhere, cookie })).status).toBe(403);
  });
  it('does not set a second cookie when the first one came back', async () => {
    const again = await trade(server.base, await teamsToken(), { cookie });
    expect(again.status).toBe(200);
    expect(again.headers.getSetCookie().filter(c => c.startsWith('vo_session_teams='))).toHaveLength(0);
    server.db.deleteSession((await again.json() as any).session.token);
  });
  it('ends when it runs out, and expired sessions are removed', async () => {
    const other = (await (await trade(server.base, await teamsToken())).json() as any).session.token;
    server.db.sql.prepare('UPDATE sessions SET expires_at = ? WHERE token_hash = ?').run(Date.now() - 1000, hashToken(other));
    expect((await call(server.base, 'GET', '/api/me', { authorization: `Bearer ${other}` })).status).toBe(401);
    server.db.deleteExpiredSessions();
    expect(server.db.sql.prepare('SELECT count(*) AS n FROM sessions WHERE token_hash = ?').get(hashToken(other))).toEqual({ n: 0 });
  });
  it('gives way to the Teams token when the cookie that came back belongs to someone else', async () => {
    // Anna used this Teams before. Her cookie and her key are still in the page when Boris opens the office.
    const anna = await trade(server.base, await teamsToken({ oid: 'oid-anna', name: 'Anna', preferred_username: 'anna@example.test' }));
    const annaCookie = anna.headers.getSetCookie().find(c => c.startsWith('vo_session_teams='))!.split(';')[0];
    const annaKey = (await anna.json() as any).session.token;
    expect((await (await call(server.base, 'GET', '/api/me', { cookie: annaCookie })).json() as any).user.name).toBe('Anna');
    const boris = await trade(server.base, await teamsToken({ oid: 'oid-boris', name: 'Boris', preferred_username: 'boris@example.test' }), { cookie: annaCookie, authorization: `Bearer ${annaKey}` });
    expect(boris.status).toBe(200);
    const borisCookie = boris.headers.getSetCookie().find(c => c.startsWith('vo_session_teams='))!.split(';')[0];
    expect(borisCookie).not.toBe(annaCookie);
    const borisKey = (await boris.json() as any).session.token;
    for (const headers of [{ cookie: borisCookie }, { authorization: `Bearer ${borisKey}` }] as Record<string, string>[]) {
      expect((await (await call(server.base, 'GET', '/api/me', headers)).json() as any).user).toEqual({ name: 'Boris', email: 'boris@example.test', msName: 'Boris', chosenName: false, teamsUser: { oid: 'oid-boris', tid: expect.any(String) } });
    }
    // Anna's sessions that this page carried are gone on the server, not only replaced in the browser.
    expect((await call(server.base, 'GET', '/api/me', { cookie: annaCookie })).status).toBe(401);
    expect((await call(server.base, 'GET', '/api/me', { authorization: `Bearer ${annaKey}` })).status).toBe(401);
    expect(server.db.sql.prepare('SELECT count(*) AS n FROM sessions WHERE token_hash IN (?, ?)').get(hashToken(annaCookie.split('=')[1]), hashToken(annaKey))).toEqual({ n: 0 });
  });
  it('gives way the same when a cookie of the site for someone else comes along', async () => {
    const dev = await new TestClient(server.base).devLogin('Someone Else');
    const res = await trade(server.base, await teamsToken({ oid: 'oid-boris', name: 'Boris', preferred_username: 'boris@example.test' }), { cookie: dev.cookie });
    const cookies = res.headers.getSetCookie();
    const mine = cookies.find(c => c.startsWith('vo_session_teams='))!.split(';')[0];
    // The cookie of the other person is taken away, so the page is Boris whatever it sends.
    expect(cookies.some(c => /^vo_session=;/.test(c))).toBe(true);
    expect((await dev.http('GET', '/api/me')).status).toBe(401);
    expect((await (await call(server.base, 'GET', '/api/me', { cookie: mine })).json() as any).user.name).toBe('Boris');
  });
  it('ends at sign-out', async () => {
    expect((await call(server.base, 'POST', '/api/auth/logout', { authorization: `Bearer ${key}` })).status).toBe(200);
    expect((await call(server.base, 'GET', '/api/me', { authorization: `Bearer ${key}` })).status).toBe(401);
  });
  it('ends at sign-out with every other session of that person, and with their state socket', async () => {
    const first = await trade(server.base, await teamsToken({ oid: 'oid-fay', name: 'Fay', preferred_username: 'fay@example.test' }));
    const embedded = first.headers.getSetCookie().find(c => c.startsWith('vo_session_teams='))!.split(';')[0];
    const inTab = new TestClient(server.base);
    inTab.bearer = (await first.json() as any).session.token;
    const userId = (server.db.sql.prepare("SELECT id FROM users WHERE subject = 'oid-fay'").get() as any).id;
    // The same person in a browser and in the desktop app, each with a session of its own.
    const browser = `vo_session=${server.db.createSession(userId, 60000, 'web')}`, desktop = `vo_session=${server.db.createSession(userId, 60000, 'web')}`;
    await inTab.connect();
    const ticket = (await call(server.base, 'POST', '/api/socket-token', { cookie: desktop }).then(r => r.json()) as any).token;
    for (const headers of [{ cookie: browser }, { cookie: desktop }, { cookie: embedded }]) expect((await call(server.base, 'GET', '/api/me', headers)).status).toBe(200);
    // Someone else stays signed in.
    const other = await inTeams(server.base, { oid: 'oid-gil', name: 'Gil', preferred_username: 'gil@example.test' });

    expect((await call(server.base, 'POST', '/api/auth/logout', { cookie: browser })).status).toBe(200);
    for (const headers of [{ cookie: browser }, { cookie: desktop }, { cookie: embedded }, { authorization: `Bearer ${inTab.bearer}` }] as Record<string, string>[]) {
      const res = await call(server.base, 'GET', '/api/me', headers);
      expect(res.status).toBe(401);
      expect((await res.json() as any).code).toBe('not_signed_in');
    }
    expect(server.db.sql.prepare('SELECT count(*) AS n FROM sessions WHERE user_id = ?').get(userId)).toEqual({ n: 0 });
    await until(() => inTab.bye === 'auth');
    await until(() => inTab.ws.readyState === WebSocket.CLOSED);
    // A ticket for the socket that was handed out before does not open one after.
    const late = new WebSocket(server.base.replace('http', 'ws') + '/ws');
    const answer = await new Promise<any>(resolve => {
      late.on('open', () => late.send(encode({ type: 'hello', token: ticket, spaceId: 'main', clientVersion: PROTOCOL_VERSION })));
      late.on('message', (data: Buffer) => resolve(decode(data)));
    });
    expect(answer).toEqual({ type: 'bye', reason: 'auth' });
    expect((await other.http('GET', '/api/me')).status).toBe(200);
  });
  it('ends at sign-out with every session of the person the cookies name, when the key in the header ran out', async () => {
    const first = await trade(server.base, await teamsToken({ oid: 'oid-hal', name: 'Hal', preferred_username: 'hal@example.test' }));
    const embedded = first.headers.getSetCookie().find(c => c.startsWith('vo_session_teams='))!.split(';')[0];
    const stale = (await first.json() as any).session.token;
    const userId = (server.db.sql.prepare("SELECT id FROM users WHERE subject = 'oid-hal'").get() as any).id;
    const browser = `vo_session=${server.db.createSession(userId, 60000, 'web')}`;
    const fresh = server.db.createSession(userId, 60000, 'bearer');
    server.db.sql.prepare('UPDATE sessions SET expires_at = ? WHERE token_hash = ?').run(Date.now() - 1000, hashToken(stale));
    // The page still sends the key that ran out, next to its cookie.
    expect((await call(server.base, 'POST', '/api/auth/logout', { authorization: `Bearer ${stale}`, cookie: embedded })).status).toBe(200);
    for (const headers of [{ cookie: embedded }, { cookie: browser }, { authorization: `Bearer ${fresh}` }] as Record<string, string>[]) expect((await call(server.base, 'GET', '/api/me', headers)).status).toBe(401);
    expect(server.db.sql.prepare('SELECT count(*) AS n FROM sessions WHERE user_id = ?').get(userId)).toEqual({ n: 0 });
    // Everywhere else such a key is still nobody, whatever cookie comes with it.
    const again = await trade(server.base, await teamsToken({ oid: 'oid-hal', name: 'Hal', preferred_username: 'hal@example.test' }));
    const cookie = again.headers.getSetCookie().find(c => c.startsWith('vo_session_teams='))!.split(';')[0];
    expect((await call(server.base, 'GET', '/api/me', { authorization: `Bearer ${stale}`, cookie })).status).toBe(401);
  });
  it('does not exist on a server that does not offer the office inside Teams', async () => {
    const plain = await startServer({ publicUrl: 'http://office.test', entra: { tenantId: TENANT, clientId: CLIENT, clientSecret: SECRET, issuer } });
    servers.push(plain);
    const off = await trade(plain.base, await teamsToken());
    expect(off.status).toBe(404);
    expect((await off.json() as any).code).toBe('teams_app_disabled');
    const dev = await new TestClient(plain.base).devLogin('Header Person');
    const userId = (plain.db.sql.prepare("SELECT id FROM users WHERE name = 'Header Person'").get() as any).id;
    const forged = plain.db.createSession(userId, 60000, 'bearer');
    expect((await call(plain.base, 'GET', '/api/me', { authorization: `Bearer ${forged}` })).status).toBe(401);
    expect((await dev.http('GET', '/api/me')).json.teamsApp).toBeNull();
  });
});

describe('limits', () => {
  it('counts per key and minute and says when to come back', () => {
    const l = new RateLimiter(60000);
    expect([l.take('a', 2, 0), l.take('a', 2, 10), l.take('b', 2, 20)]).toEqual([0, 0, 0]);
    expect(l.take('a', 2, 30000)).toBe(30);
    expect(l.take('a', 2, 60000)).toBe(0);
    expect(l.take('c', 0, 0) + l.take('c', 0, 0)).toBe(0);
  });
  it('at its cap drops the oldest counters and keeps the others counting', () => {
    const small = new RateLimiter(60000, 3);
    for (let i = 0; i < 100; i++) small.take(`k${i}`, 1, i);
    expect([...(small as any).hits.keys()]).toEqual(['k97', 'k98', 'k99']);
    // Someone who is being limited stays limited while others fill the table, as long as they keep coming.
    const l = new RateLimiter(60000, 3);
    expect([l.take('guesser', 1, 0), l.take('guesser', 1, 1)]).toEqual([0, 60]);
    l.take('a', 1, 2); l.take('b', 1, 3);
    expect(l.take('guesser', 1, 4)).toBe(60);
    expect((l as any).hits.size).toBe(3);
    // What ran out goes before anything that still counts.
    l.take('c', 1, 61000);
    expect([...(l as any).hits.keys()]).toEqual(['c']);
  });
  it('can be asked without counting, for what is counted only when it fails', () => {
    const l = new RateLimiter(60000);
    for (let i = 0; i < 10; i++) expect(l.blocked('a', 2, i)).toBe(0);
    l.take('a', 2, 0);
    expect(l.blocked('a', 2, 10)).toBe(0);
    l.take('a', 2, 20);
    expect(l.blocked('a', 2, 30000)).toBe(30);
    expect(l.blocked('a', 2, 60000)).toBe(0);
    expect(l.blocked('a', 0, 30000)).toBe(0);
  });
  it('believes a forwarded address only from the proxies it was told about', () => {
    expect(clientIp('10.0.0.1', '6.6.6.6', 0)).toBe('10.0.0.1');
    expect(clientIp('10.0.0.1', '6.6.6.6, 203.0.113.7', 1)).toBe('203.0.113.7');
    expect(clientIp('10.0.0.1', '6.6.6.6, 203.0.113.7, 10.0.0.2', 2)).toBe('203.0.113.7');
    expect(clientIp('10.0.0.1', undefined, 1)).toBe('10.0.0.1');
    expect(clientIp('10.0.0.1', '203.0.113.7', 5)).toBe('203.0.113.7');
  });
  it('counts a whole IPv6 line as one address', () => {
    expect(addressKey('203.0.113.7')).toBe('203.0.113.7');
    expect(addressKey('::ffff:203.0.113.7')).toBe('203.0.113.7');
    expect(addressKey('2001:db8:1:2:aaaa::1')).toBe(addressKey('2001:0db8:0001:0002::ffff'));
    expect(addressKey('2001:db8:1:2::1')).not.toBe(addressKey('2001:db8:1:3::1'));
    expect(addressKey('::1')).toBe('0:0:0:0::/64');
  });
  it('reads addresses the ways proxies write them', () => {
    // With a port, as some proxies put them into X-Forwarded-For.
    expect(addressKey('203.0.113.7:4711')).toBe('203.0.113.7');
    expect(addressKey('[2001:db8:1:2::9]:4711')).toBe('2001:db8:1:2::/64');
    expect(addressKey('[2001:db8:1:2::9]')).toBe('2001:db8:1:2::/64');
    // IPv4 inside IPv6, in both notations, with and without a port.
    expect(addressKey('::ffff:203.0.113.7')).toBe('203.0.113.7');
    expect(addressKey('::FFFF:cb00:7107')).toBe('203.0.113.7');
    expect(addressKey('0:0:0:0:0:ffff:cb00:7107')).toBe('203.0.113.7');
    expect(addressKey('[::ffff:203.0.113.7]:443')).toBe('203.0.113.7');
    // A zone, upper case, leading zeros.
    expect(addressKey('fe80::1%eth0')).toBe('fe80:0:0:0::/64');
    expect(addressKey('2001:0DB8:0001:0002:0000:0000:0000:0001')).toBe('2001:db8:1:2::/64');
    // The last 32 bits written as IPv4 without being a mapped address.
    expect(addressKey('64:ff9b::203.0.113.7')).toBe('64:ff9b:0:0::/64');
    // What is no address shares one counter, however it is spelled.
    for (const junk of ['', 'unknown', 'not an address', '999.1.1.1', '1.2.3.4:99999999', '2001:db8::1::2', '[::1', 'a'.repeat(5000)]) expect(addressKey(junk)).toBe('unknown');
  });

  let server: Awaited<ReturnType<typeof teamsServer>>;
  beforeAll(async () => {
    server = await teamsServer({
      teams: { graphUrl: 'http://127.0.0.1:1/graph', pollMs: 3600_000 },
      rateLimits: { ...DEFAULT_RATE_LIMITS, signIn: 3, guest: 2, invite: 2, meeting: 2, socketUser: 2, socketIp: 6 },
    });
  });
  const tooMany = async (res: Response | { status: number }) => {
    expect(res.status).toBe(429);
    if (res instanceof Response) {
      expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(0);
      expect(await res.json()).toMatchObject({ error: 'too many requests', code: 'rate_limited' });
    }
  };
  it('counts only failed sign-ins with a Teams token, so one guesser does not lock out the colleagues behind the same address', async () => {
    // More people than the limit sign in from one address, as a company behind one proxy does.
    for (let i = 0; i < 8; i++) expect((await trade(server.base, await teamsToken({ oid: `oid-crowd-${i}`, name: `Crowd ${i}` }))).status).toBe(200);
    for (let i = 0; i < 2; i++) expect((await trade(server.base, 'not-a-token')).status).toBe(401);
    expect((await trade(server.base, await teamsToken())).status).toBe(200);
    // The third failure fills the count. From then on the address waits, with whatever token.
    expect((await trade(server.base, 'not-a-token')).status).toBe(401);
    const res = await trade(server.base, await teamsToken());
    expect(await res.clone().json()).toMatchObject({ code: 'rate_limited', retryAfter: expect.any(Number) });
    await tooMany(res);
    await tooMany(await trade(server.base, 'not-a-token'));
  });
  it('limits the other ways to sign in by their failures, each on its own', async () => {
    const dev = (name: string) => fetch(server.base + '/api/auth/dev', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }) });
    for (let i = 0; i < 6; i++) expect((await dev('Limit Tester')).status).toBe(200);
    for (let i = 0; i < 3; i++) expect((await dev('')).status).toBe(400);
    await tooMany(await dev('Limit Tester'));
    // Starting a sign-in at Microsoft tries nothing and is not counted. What comes back is.
    for (let i = 0; i < 6; i++) expect((await call(server.base, 'GET', '/api/auth/start')).status).toBe(302);
    for (let i = 0; i < 3; i++) expect((await call(server.base, 'GET', '/api/auth/callback?code=x&state=y')).status).toBe(400);
    await tooMany(await call(server.base, 'GET', '/api/auth/callback?code=x&state=y'));
    for (let i = 0; i < 3; i++) expect((await call(server.base, 'POST', '/api/auth/desktop-exchange')).status).toBe(400);
    await tooMany(await call(server.base, 'POST', '/api/auth/desktop-exchange'));
  });
  it('limits accepting invitations per address and creating them per member', async () => {
    const accept = () => fetch(server.base + '/api/invites/accept', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: 'guessed', name: 'Guest' }) });
    for (let i = 0; i < 2; i++) expect((await accept()).status).toBe(403);
    await tooMany(await accept());
    // "Limit Tester" was the first to sign in on this server, which makes them owner.
    const owner = new TestClient(server.base);
    owner.cookie = `vo_session=${server.db.createSession((server.db.sql.prepare("SELECT id FROM users WHERE name = 'Limit Tester'").get() as any).id, 60000, 'web')}`;
    for (let i = 0; i < 2; i++) expect((await owner.http('POST', '/api/invites', {})).status).toBe(200);
    await tooMany(await owner.http('POST', '/api/invites', {}));
  });
  it('limits asking for Teams meetings per member', async () => {
    const userId = (server.db.sql.prepare("SELECT id FROM users WHERE name = 'Limit Tester'").get() as any).id;
    const a = new TestClient(server.base);
    a.cookie = `vo_session=${server.db.createSession(userId, 60000, 'web')}`;
    // Not in a meeting zone: refused, but counted.
    for (let i = 0; i < 2; i++) expect((await a.http('POST', '/api/teams/zone')).status).toBe(409);
    await tooMany(await a.http('POST', '/api/teams/zone'));
    // Per member, and not per address on top: a colleague behind the same address still asks, however many asked before.
    expect(Object.keys(DEFAULT_RATE_LIMITS)).not.toContain('meetingIp');
    for (let i = 0; i < 12; i++) {
      // (Put into the database by hand: the tests before used up the sign-ins of this address.)
      const user = server.db.createUser({ provider: 'dev', tenant_id: '', subject: `colleague-${i}`, email: '', name: `Colleague ${i}` });
      server.db.createMembership(user.id, 'member', null);
      const other = new TestClient(server.base);
      other.cookie = `vo_session=${server.db.createSession(user.id, 60000, 'web')}`;
      expect((await other.http('POST', '/api/teams/meeting')).status, `colleague ${i}`).toBe(409);
    }
    await tooMany(await a.http('POST', '/api/teams/meeting'));
  });
  /** Opens the state socket and says what became of it. `hello`: what to send first, nothing, or nothing and stay. */
  const openSocket = (base: string, hello?: 'stay' | { token: string }) => new Promise<{ status: number; retry: string; ws: WebSocket }>(resolve => {
    const ws = new WebSocket(base.replace('http', 'ws') + '/ws');
    ws.on('open', () => {
      if (typeof hello === 'object') ws.send(encode({ type: 'hello', token: hello.token, spaceId: 'main', clientVersion: PROTOCOL_VERSION }));
      else if (!hello) ws.close();
      resolve({ status: 101, retry: '', ws });
    });
    ws.on('unexpected-response', (_req, res) => { resolve({ status: res.statusCode ?? 0, retry: String(res.headers['retry-after'] ?? ''), ws }); res.resume(); });
    ws.on('error', () => {});
  });
  /** One more connection of someone who is signed in, as a tab of its own. It has to get in. */
  const again = async (m: TestClient) => {
    const c = new TestClient(m.base);
    c.bearer = m.bearer;
    await c.connect();
    expect(c.bye).toBeNull();
    c.close();
    return c;
  };
  it('limits the one-time tokens for the state socket per member, and not per address', async () => {
    const userId = (server.db.sql.prepare("SELECT id FROM users WHERE name = 'Limit Tester'").get() as any).id;
    const a = new TestClient(server.base);
    a.cookie = `vo_session=${server.db.createSession(userId, 60000, 'web')}`;
    for (let i = 0; i < 2; i++) expect((await a.http('POST', '/api/socket-token')).status).toBe(200);
    await tooMany(await a.http('POST', '/api/socket-token'));
    // Colleagues behind the same address are not held up by that, however many they are.
    for (let i = 0; i < 8; i++) {
      const user = server.db.createUser({ provider: 'dev', tenant_id: '', subject: `socket-${i}`, email: '', name: `Socket ${i}` });
      server.db.createMembership(user.id, 'member', null);
      const c = new TestClient(server.base);
      c.cookie = `vo_session=${server.db.createSession(user.id, 60000, 'web')}`;
      expect((await c.http('POST', '/api/socket-token')).status).toBe(200);
    }
  });
  it('counts connections to the state socket per address only when they show no valid token', async () => {
    const s = await teamsServer({ teams: null, rateLimits: { ...DEFAULT_RATE_LIMITS, socketIp: 4 } });
    // Far more proper connections than the limit, all from one address: none of them is counted.
    const members = await Promise.all(Array.from({ length: 3 }, (_, i) => inTeams(s.base, { oid: `oid-ws-${i}`, name: `Ws ${i}` })));
    for (let round = 0; round < 4; round++) for (const m of members) expect((await again(m)).me.name).toMatch(/^Ws/);
    // Four that show nothing valid: two leave without a word, one makes a token up, one shows a token twice.
    for (let i = 0; i < 2; i++) expect((await openSocket(s.base)).status).toBe(101);
    expect((await openSocket(s.base, { token: 'made-up' })).status).toBe(101);
    const ticket = (await members[0].http('POST', '/api/socket-token')).json.token;
    expect((await openSocket(s.base, { token: ticket })).status).toBe(101);
    expect((await openSocket(s.base, { token: ticket })).status).toBe(101);
    // From then on the address waits, a member with a good token included, until the minute is over.
    const late = await openSocket(s.base, { token: (await members[1].http('POST', '/api/socket-token')).json.token });
    expect(late.status).toBe(429);
    expect(Number(late.retry)).toBeGreaterThan(0);
    for (const m of members) m.close();
  });
  it('tells a page of an older version to load anew, and does not count that against the address', async () => {
    const s = await teamsServer({ teams: null, rateLimits: { ...DEFAULT_RATE_LIMITS, socketIp: 2 } });
    expect(PROTOCOL_VERSION).toBe(7);
    const member = await inTeams(s.base, { oid: 'oid-old-tab', name: 'Old Tab' });
    /** The page as it was before the update: it knows the version before this one. */
    const outdated = async () => {
      const token = (await member.http('POST', '/api/socket-token')).json.token;
      const ws = new WebSocket(s.base.replace('http', 'ws') + '/ws');
      return new Promise<unknown>((done, fail) => {
        ws.on('open', () => ws.send(encode({ type: 'hello', token, spaceId: 'main', clientVersion: PROTOCOL_VERSION - 1 })));
        ws.on('message', data => done(decode(data as Buffer)));
        ws.on('close', () => done('closed without a word'));
        ws.on('error', fail);
      });
    };
    // Far more often than the limit on failed connections allows: every tab that was open during the update does this once.
    for (let i = 0; i < 6; i++) expect(await outdated()).toEqual({ type: 'bye', reason: 'version' });
    // The address is not held up: the page that loaded anew gets in, and so does anyone else from there.
    expect((await again(member)).me.name).toBe('Old Tab');
    expect((await openSocket(s.base)).status).toBe(101);
    // Without a valid token the version is not even looked at, and that does count.
    const ws = new WebSocket(s.base.replace('http', 'ws') + '/ws');
    const answer = await new Promise<unknown>(done => {
      ws.on('open', () => ws.send(encode({ type: 'hello', token: 'made-up', spaceId: 'main', clientVersion: PROTOCOL_VERSION - 1 })));
      ws.on('message', data => done(decode(data as Buffer)));
    });
    expect(answer).toEqual({ type: 'bye', reason: 'auth' });
    await until(() => ws.readyState === WebSocket.CLOSED);
    expect((await openSocket(s.base)).status).toBe(429);
  });
  it('counts connections that have not said anything yet as failed until they do', async () => {
    const s = await teamsServer({ teams: null, rateLimits: { ...DEFAULT_RATE_LIMITS, socketIp: 3 } });
    const silent = [];
    for (let i = 0; i < 3; i++) silent.push(await openSocket(s.base, 'stay'));
    expect(silent.map(o => o.status)).toEqual([101, 101, 101]);
    // The fourth does not get in, though none of the three has run out of time yet.
    expect((await openSocket(s.base, 'stay')).status).toBe(429);
    for (const o of silent) o.ws.terminate();
  });
  it('has a wide limit on every connection attempt per address on top, as a guard against a flood', async () => {
    const s = await teamsServer({ teams: null, rateLimits: { ...DEFAULT_RATE_LIMITS, socketRawIp: 5 } });
    const member = await inTeams(s.base);
    for (let i = 0; i < 5; i++) await again(member);
    const sixth = await openSocket(s.base, { token: (await member.http('POST', '/api/socket-token')).json.token });
    expect(sixth.status).toBe(429);
    expect(DEFAULT_RATE_LIMITS.socketRawIp).toBeGreaterThanOrEqual(10 * DEFAULT_RATE_LIMITS.socketIp);
    member.close();
  });
  it('survives peers that reset the connection while the state socket is refused', async () => {
    const small = await startServer({ rateLimits: { ...DEFAULT_RATE_LIMITS, socketIp: 1 } });
    servers.push(small);
    // What main.ts would end the process for: an error nobody caught, and a promise nobody waited for.
    const uncaught: Error[] = [];
    const note = (err: unknown) => { uncaught.push(err instanceof Error ? err : new Error(String(err))); };
    process.on('uncaughtException', note);
    process.on('unhandledRejection', note);
    try {
      const reset = () => new Promise<void>(resolve => {
        const s = connect(small.port, '127.0.0.1');
        s.on('error', () => {});
        s.on('close', () => resolve());
        // Ask for the socket and reset before the answer can be written.
        s.on('connect', () => s.write('GET /ws HTTP/1.1\r\nHost: office.test\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n', () => s.resetAndDestroy()));
      });
      for (let round = 0; round < 8; round++) await Promise.all(Array.from({ length: 50 }, reset));
      // The server has seen every one of them off by the time it answers a request made after them.
      expect(await (await fetch(small.base + '/healthz')).json()).toEqual({ ok: true });
      await new Promise(done => setImmediate(done));
      expect(uncaught.map(e => e.message)).toEqual([]);
      expect(takeFatalErrors()).toEqual([]);
    } finally { process.off('uncaughtException', note); process.off('unhandledRejection', note); }
  });
  it('counts by the forwarded address only behind a proxy it was told about', async () => {
    const accept = (base: string, from: string) => fetch(base + '/api/invites/accept', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': from }, body: JSON.stringify({ token: 'guessed', name: 'Guest' }) });
    const limits = { ...DEFAULT_RATE_LIMITS, guest: 1 };
    const direct = await startServer({ rateLimits: limits });
    const proxied = await startServer({ rateLimits: limits, trustProxy: 1 });
    servers.push(direct, proxied);
    // Without a trusted proxy a made-up header does not buy a fresh budget.
    expect((await accept(direct.base, '198.51.100.1')).status).toBe(403);
    expect((await accept(direct.base, '198.51.100.2')).status).toBe(429);
    // Behind one, every client has its own. What a client wrote into the header itself does not count.
    expect((await accept(proxied.base, '198.51.100.1')).status).toBe(403);
    expect((await accept(proxied.base, '198.51.100.2')).status).toBe(403);
    expect((await accept(proxied.base, '198.51.100.9, 198.51.100.2')).status).toBe(429);
  });
});

describe('health', () => {
  it('says the process is up, and whether it is ready, and nothing about how it is set up', async () => {
    const server = await teamsServer();
    expect(await (await fetch(server.base + '/healthz')).json()).toEqual({ ok: true });
    const ready = await fetch(server.base + '/readyz');
    expect(ready.status).toBe(200);
    const text = await ready.text();
    // Not which ways to sign in exist either: that the development login is on is nobody's business.
    expect(JSON.parse(text)).toEqual({ ok: true, database: true });
    for (const secret of [SECRET, CLIENT, TENANT]) expect(text).not.toContain(secret);
  });
  it('is not ready while another process holds the database, and survives it', async () => {
    const lines: any[] = [];
    const server = await startServer({ log: true, logStream: { write: line => { lines.push(JSON.parse(line)); } } });
    servers.push(server);
    expect((await fetch(server.base + '/readyz')).status).toBe(200);
    // A second connection, as a backup tool or someone with the sqlite3 shell would open, takes the write lock.
    const other = new DatabaseSync(server.config.dbPath);
    other.exec('BEGIN IMMEDIATE');
    try {
      // Reading still works (the journal allows it), which is why the check writes.
      expect(() => server.db.sql.prepare('SELECT count(*) AS n FROM users').get()).not.toThrow();
      // (A second has not passed since the answer above, which is kept that long: here it is asked anew.)
      server.readiness.at = 0;
      const started = Date.now();
      const res = await fetch(server.base + '/readyz');
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({ ok: false, database: false });
      // It waited for the lock a moment before giving up, and not for long.
      expect(Date.now() - started).toBeGreaterThan(1000);
      expect(Date.now() - started).toBeLessThan(2900);
      expect((await fetch(server.base + '/healthz')).status).toBe(200);
      // The periodic clean-up meets the same lock. It writes that down and carries on.
      expect(() => server.db.deleteExpiredSessions()).toThrow(/locked/);
      expect(() => server.sweep()).not.toThrow();
      await until(() => lines.some(l => l.level === 50 && /expired sessions could not be removed/.test(l.msg)));
    } finally { other.exec('ROLLBACK'); other.close(); }
    server.readiness.at = 0;
    expect((await fetch(server.base + '/readyz')).status).toBe(200);
    // The check left nothing behind.
    expect(server.db.setting('alive')).toBeUndefined();
    expect(() => server.sweep()).not.toThrow();
  });
  it('is not ready when the database cannot be written at all', async () => {
    const server = await startServer();
    servers.push(server);
    server.db.sql.exec('PRAGMA query_only = 1');
    expect((await fetch(server.base + '/readyz')).status).toBe(503);
    server.db.sql.exec('PRAGMA query_only = 0');
    server.readiness.at = 0;
    expect((await fetch(server.base + '/readyz')).status).toBe(200);
  });
  it('looks at the database once a second at most, however often it is asked', async () => {
    const server = await startServer();
    servers.push(server);
    // Anyone may ask, and every look writes to the database and can wait for a lock.
    let looks = 0;
    const alive = server.db.alive.bind(server.db);
    server.db.alive = () => { looks++; return alive(); };
    const ask = async () => { const res = await fetch(server.base + '/readyz'); return [res.status, await res.json()]; };
    const ready = [200, { ok: true, database: true }], not = [503, { ok: false, database: false }];
    expect(await Promise.all(Array.from({ length: 40 }, ask))).toEqual(Array(40).fill(ready));
    expect(looks).toBe(1);
    // What it found is what it says until the second is over, also when that has changed since.
    server.db.sql.exec('PRAGMA query_only = 1');
    expect(await ask()).toEqual(ready);
    expect(looks).toBe(1);
    // A second later (the clock is set back by hand instead of waited for) it looks again.
    server.readiness.at -= 1000;
    expect(await Promise.all(Array.from({ length: 40 }, ask))).toEqual(Array(40).fill(not));
    expect(looks).toBe(2);
    server.db.sql.exec('PRAGMA query_only = 0');
    expect(await ask()).toEqual(not);
    server.readiness.at -= 1000;
    expect(await ask()).toEqual(ready);
    expect(looks).toBe(3);
  });
});

describe('the numbers about the office', () => {
  it('do not exist without a token in the configuration', async () => {
    const server = await startServer();
    servers.push(server);
    expect((await fetch(server.base + '/metrics')).status).toBe(404);
    expect((await call(server.base, 'GET', '/metrics', { authorization: 'Bearer anything' })).status).toBe(404);
  });
  it('are given for the token only', async () => {
    const server = await teamsServer({ metricsToken: 'a-long-metrics-token' });
    for (const headers of [{}, { authorization: 'Bearer wrong' }, { authorization: 'a-long-metrics-token' }, { authorization: 'Bearer a-long-metrics-token-and-more' }] as Record<string, string>[]) {
      const res = await call(server.base, 'GET', '/metrics', headers);
      expect(res.status).toBe(401);
      expect(await res.text()).not.toContain('vo_');
    }
    expect((await fetch(server.base + '/metrics?token=a-long-metrics-token')).status).toBe(401);
    const res = await call(server.base, 'GET', '/metrics', { authorization: 'Bearer a-long-metrics-token' });
    expect(res.status).toBe(200);
    expect(await res.text()).toMatch(/^vo_connections 0\nvo_members_online 0\n/);
  });
});

describe('behind a proxy', () => {
  it('warns at start when production trusts no proxy, and not otherwise', () => {
    const config = loadConfig({ trustProxy: 0, teamsApp: false });
    expect(startWarnings(config, true)).toEqual([expect.stringMatching(/TRUST_PROXY is 0 in production.*Railway/)]);
    expect(startWarnings(config, false)).toEqual([]);
    expect(startWarnings({ ...config, trustProxy: 1 }, true)).toEqual([]);
    expect(startWarnings({ ...config, trustProxy: 1, teamsApp: true, publicUrl: 'http://office.test' }, true)).toEqual([expect.stringMatching(/https/)]);
  });
  it('does not start as a Teams app in production while it trusts no proxy, unless told that this is meant', () => {
    const config = loadConfig({ trustProxy: 0, teamsApp: true, allowUntrustedProxy: false, publicUrl: 'https://office.test', sessionSecret: 'a-long-random-value-of-at-least-32-characters' });
    expect(startErrors(config, true)).toEqual([expect.stringMatching(/TEAMS_APP=1 with TRUST_PROXY=0 in production.*Set TRUST_PROXY.*ALLOW_UNTRUSTED_PROXY=1/)]);
    expect(startErrors({ ...config, allowUntrustedProxy: true }, true)).toEqual([]);
    expect(startErrors({ ...config, trustProxy: 1 }, true)).toEqual([]);
    expect(startErrors({ ...config, teamsApp: false }, true)).toEqual([]);
    // Development is left alone.
    expect(startErrors(config, false)).toEqual([]);
  });
  it('does not start in production without an https address, without a secret for its cookies, or listening for Graph where Graph cannot reach it', () => {
    const good = loadConfig({ trustProxy: 1, teamsApp: true, publicUrl: 'https://office.test', sessionSecret: 'a-long-random-value-of-at-least-32-characters' });
    const events = { graphBase: 'https://graph.microsoft.com/v1.0', scope: 'https://graph.microsoft.com/.default', cert: null, key: null, checkMs: 3600000, retryMs: 900000, presenceGraceMs: 600000, answerMs: 2000 };
    expect(startErrors(good, true)).toEqual([]);
    expect(startErrors({ ...good, meetingEvents: events }, true)).toEqual([]);
    // Each on its own.
    expect(startErrors({ ...good, publicUrl: 'http://office.test' }, true)).toEqual([expect.stringMatching(/^PUBLIC_URL is http:\/\/office\.test, which is not an https address/)]);
    expect(startErrors({ ...good, publicUrl: loadConfig({}).publicUrl }, true)).toEqual([expect.stringMatching(/^PUBLIC_URL is not set/)]);
    expect(loadConfig({}).publicUrl).toMatch(/^http:\/\/localhost/);
    expect(startErrors({ ...good, sessionSecret: null }, true)).toEqual([expect.stringMatching(/^SESSION_SECRET is not set/)]);
    expect(startErrors({ ...good, sessionSecret: '' }, true)).toEqual([expect.stringMatching(/^SESSION_SECRET is not set/)]);
    // Everything at once comes back at once, so that one start names all there is to fix.
    const all = startErrors({ ...good, publicUrl: 'http://office.test', sessionSecret: null, meetingEvents: events, trustProxy: 0 }, true);
    expect(all).toEqual([
      expect.stringMatching(/^PUBLIC_URL is http/), expect.stringMatching(/^SESSION_SECRET is not set/),
      expect.stringMatching(/^TEAMS_MEETING_EVENTS=1 needs an https PUBLIC_URL/), expect.stringMatching(/^TEAMS_APP=1 with TRUST_PROXY=0/),
    ]);
    // Development is left alone: there the address is localhost and the secret is made up at start.
    expect(startErrors({ ...good, publicUrl: 'http://localhost:5173', sessionSecret: null, meetingEvents: events, trustProxy: 0 }, false)).toEqual([]);
  });
  it('says everything that keeps it from starting in one message, and ends before it opens anything', () => {
    const dir = mkdtempSync(join(tmpdir(), 'vo-start-'));
    const start = (extra: Record<string, string>) => spawnSync(process.execPath, ['--import', 'tsx', join(ROOT, 'apps/server/src/main.ts')], {
      cwd: join(ROOT, 'apps/server'), encoding: 'utf8', timeout: 20000,
      // Nothing of the machine's own settings, and no .env: only what a container would be given.
      env: { PATH: process.env.PATH ?? '', HOME: dir, NODE_ENV: 'production', DB_PATH: join(dir, 'office.sqlite'), PORT: '0', HOST: '127.0.0.1', DOTENV_CONFIG_PATH: join(dir, 'no.env'), ...extra },
    });
    const bad = start({ PUBLIC_URL: 'http://office.example.test', TEAMS_APP: '1', TRUST_PROXY: '0', TEAMS_MEETING_EVENTS: '1', ENTRA_TENANT_ID: TENANT, ENTRA_CLIENT_ID: CLIENT, ENTRA_CLIENT_SECRET: SECRET });
    expect(bad.status).toBe(1);
    expect(bad.stderr).toMatch(/NOT STARTING\. 4 settings have to be fixed first:/);
    expect(bad.stderr.match(/^ {2}\d\. /gm)).toEqual(['  1. ', '  2. ', '  3. ', '  4. ']);
    for (const name of ['PUBLIC_URL is http://office.example.test', 'SESSION_SECRET is not set', 'TEAMS_MEETING_EVENTS=1 needs', 'TEAMS_APP=1 with TRUST_PROXY=0']) expect(bad.stderr).toContain(name);
    expect(bad.stderr).not.toContain(SECRET);
    expect(bad.stdout).not.toContain('Hallway server on');
    // Nothing was opened: not even the database.
    expect(existsSync(join(dir, 'office.sqlite'))).toBe(false);
    const one = start({ PUBLIC_URL: 'https://office.example.test', TRUST_PROXY: '1' });
    expect(one.status).toBe(1);
    expect(one.stderr).toMatch(/NOT STARTING\. One setting has to be fixed first:\n\n {2}1\. SESSION_SECRET is not set/);
  }, 60000);
  it('does not start in production with a setting that exists for tests, unless that is said to be meant', () => {
    const good = loadConfig({ trustProxy: 1, teamsApp: true, publicUrl: 'https://office.test', sessionSecret: 'a-long-random-value-of-at-least-32-characters', testSettings: [], allowTestSettings: false });
    expect(startErrors(good, true)).toEqual([]);
    expect(startErrors({ ...good, testSettings: ['GRAPH_URL'] }, true)).toEqual([expect.stringMatching(/^GRAPH_URL is set in production\. These settings exist for tests.*ALLOW_TEST_ENDPOINTS=1/)]);
    expect(startErrors({ ...good, testSettings: ['ENTRA_ISSUER', 'GRAPH_URL', 'RATE_LIMIT_FACTOR'] }, true)).toEqual([expect.stringMatching(/^ENTRA_ISSUER, GRAPH_URL, RATE_LIMIT_FACTOR are set in production/)]);
    expect(startErrors({ ...good, testSettings: ['GRAPH_URL'], allowTestSettings: true }, true)).toEqual([]);
    // Development and the tests themselves are left alone.
    expect(startErrors({ ...good, testSettings: ['GRAPH_URL'] }, false)).toEqual([]);
    // The settings are read from the environment, each by its name.
    const names = ['ENTRA_ISSUER', 'GRAPH_URL', 'RATE_LIMIT_FACTOR', 'ALLOW_TEST_ENDPOINTS'], before = names.map(n => process.env[n]);
    try {
      for (const n of names) delete process.env[n];
      expect(loadConfig()).toMatchObject({ testSettings: [], allowTestSettings: false });
      process.env.RATE_LIMIT_FACTOR = '0'; process.env.GRAPH_URL = 'http://127.0.0.1:9/graph'; process.env.ALLOW_TEST_ENDPOINTS = '1';
      expect(loadConfig()).toMatchObject({ testSettings: ['GRAPH_URL', 'RATE_LIMIT_FACTOR'], allowTestSettings: true });
    } finally { names.forEach((n, i) => { if (before[i] === undefined) delete process.env[n]; else process.env[n] = before[i]; }); }
  });
  it('keeps what exists for tests out of the image, and nothing the server runs needs it', () => {
    const ignored = readFileSync(join(ROOT, '.dockerignore'), 'utf8').split('\n').map(l => l.trim());
    const testOnly = ['mock-microsoft.ts', 'mock-microsoft-cli.ts', 'testkit.ts', 'test-guard.ts'];
    for (const name of testOnly) expect(ignored, name).toContain(`apps/server/src/${name}`);
    expect(ignored).toContain('**/*.test.ts');
    // The image copies the folder of the server whole (deploy/Dockerfile), so the list above is what keeps these out.
    expect(readFileSync(join(ROOT, 'deploy/Dockerfile'), 'utf8')).toContain('COPY apps/server apps/server');
    // What is left out must not be missed: no file the server runs imports one of them.
    const src = join(ROOT, 'apps/server/src');
    for (const name of readdirSync(src).filter(n => n.endsWith('.ts') && !n.endsWith('.test.ts') && !testOnly.includes(n))) {
      const text = readFileSync(join(src, name), 'utf8');
      expect(/from '\.\/(mock-microsoft|mock-microsoft-cli|testkit|test-guard)\.ts'|from '\.\/[\w-]+\.test\.ts'|from 'vitest'/.test(text), name).toBe(false);
    }
  });
  it('writes the address it took for the client into the sign-in line, and how many the request named', async () => {
    const lines: any[] = [];
    const proxied = await teamsServer({ teams: null, trustProxy: 1, log: true, logStream: { write: line => { lines.push(JSON.parse(line)); } } });
    // The proxy appends the address it saw. What the client wrote in front of it does not count.
    expect((await trade(proxied.base, await teamsToken(), { 'x-forwarded-for': '198.51.100.9, 203.0.113.7' })).status).toBe(200);
    expect((await trade(proxied.base, 'not-a-token', { 'x-forwarded-for': '203.0.113.8' })).status).toBe(401);
    await until(() => lines.filter(l => l.audit).length === 2);
    expect(lines.find(l => l.audit === 'signin')).toMatchObject({ ip: '203.0.113.7', forwarded: 2 });
    expect(lines.find(l => l.audit === 'signin.refused')).toMatchObject({ ip: '203.0.113.8', forwarded: 1 });
    expect(JSON.stringify(lines.filter(l => l.audit))).not.toContain('198.51.100.9');
  });
  it('counts failed sign-ins per client behind it, and for everyone together when it was not told about the proxy', async () => {
    const limits = { ...DEFAULT_RATE_LIMITS, signIn: 2 };
    const fromAddress = (base: string, from: string, token: string) => trade(base, token, { 'x-forwarded-for': from });
    const proxied = await teamsServer({ teams: null, trustProxy: 1, rateLimits: limits });
    for (let i = 0; i < 2; i++) expect((await fromAddress(proxied.base, '203.0.113.66', 'not-a-token')).status).toBe(401);
    expect((await fromAddress(proxied.base, '203.0.113.66', await teamsToken())).status).toBe(429);
    expect((await fromAddress(proxied.base, '203.0.113.7', await teamsToken())).status).toBe(200);
    // Not told about the proxy, the guesser stops everyone for a minute. That is what the warning at start is about.
    const untold = await teamsServer({ teams: null, trustProxy: 0, rateLimits: limits });
    for (let i = 0; i < 2; i++) expect((await fromAddress(untold.base, '203.0.113.66', 'not-a-token')).status).toBe(401);
    expect((await fromAddress(untold.base, '203.0.113.7', await teamsToken())).status).toBe(429);
  });
});

describe('cookies and frames', () => {
  let server: Awaited<ReturnType<typeof teamsServer>>;
  beforeAll(async () => {
    const dir = mkdtempSync(join(tmpdir(), 'vo-static-'));
    mkdirSync(join(dir, 'assets'));
    writeFileSync(join(dir, 'index.html'), '<!doctype html><title>the office</title>');
    writeFileSync(join(dir, 'assets', 'app.js'), 'console.log(1)');
    // As deployed: an https address, the built client next to the interface.
    server = await teamsServer({ teams: null, publicUrl: 'https://office.test', staticDir: dir, rateLimits: { ...DEFAULT_RATE_LIMITS, guest: 1 } });
  });
  const attributes = (cookie: string) => cookie.split(';').slice(1).map(a => a.trim()).sort();

  it('sets the cookie for Teams so that it comes back inside a frame of another site, and the cookie of the site so that it does not', async () => {
    const res = await trade(server.base, await teamsToken());
    expect(res.status).toBe(200);
    const embedded = res.headers.getSetCookie().find(c => c.startsWith('vo_session_teams='))!;
    // A day, not the week of the site's cookie: inside Teams the page trades a fresh token at every start.
    expect(attributes(embedded)).toEqual(['HttpOnly', `Max-Age=${EMBEDDED_SESSION_HOURS * 3600}`, 'Partitioned', 'Path=/', 'SameSite=None', 'Secure']);
    const dev = await fetch(server.base + '/api/auth/dev', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Site Person' }) });
    const site = dev.headers.getSetCookie().find(c => c.startsWith('vo_session='))!;
    expect(attributes(site)).toEqual(['HttpOnly', `Max-Age=${SESSION_DAYS * 86400}`, 'Path=/', 'SameSite=Lax', 'Secure']);
    // Signing out takes the cookie for Teams away with the same attributes, or the browser would keep it.
    const out = await call(server.base, 'POST', '/api/auth/logout', { cookie: embedded.split(';')[0] });
    const cleared = out.headers.getSetCookie().find(c => c.startsWith('vo_session_teams=;'))!;
    for (const a of ['Partitioned', 'SameSite=None', 'Secure']) expect(attributes(cleared)).toContain(a);
  });
  it('refuses a request from another site that would change something, though the cookie for Teams comes with it', async () => {
    const res = await trade(server.base, await teamsToken());
    const cookie = res.headers.getSetCookie().find(c => c.startsWith('vo_session_teams='))!.split(';')[0];
    const elsewhere = { cookie, origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' };
    for (const path of ['/api/auth/logout', '/api/teams/decline', '/api/invites', '/api/socket-token']) {
      const refused = await call(server.base, 'POST', path, elsewhere);
      expect(refused.status, path).toBe(403);
      expect(await refused.json()).toEqual({ error: 'request from another site', code: 'cross_site' });
    }
    // Nothing happened: the session is still there. From the office's own page the same request passes.
    expect((await call(server.base, 'GET', '/api/me', { cookie })).status).toBe(200);
    expect((await call(server.base, 'POST', '/api/socket-token', { cookie, origin: 'https://office.test', 'sec-fetch-site': 'same-origin' })).status).toBe(200);
  });
  it('lets Teams and nobody else frame every answer: a file, a page that is not there, a refusal, a limit', async () => {
    const policy = "frame-ancestors 'self' https://teams.microsoft.com https://*.teams.microsoft.com https://teams.cloud.microsoft";
    const accept = () => fetch(server.base + '/api/invites/accept', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: 'guessed', name: 'Guest' }) });
    expect((await accept()).status).toBe(403);
    const answers: [number, Response][] = [
      [200, await fetch(server.base + '/assets/app.js')],
      [200, await fetch(server.base + '/')],
      [200, await fetch(server.base + '/somewhere/in/the/office')],
      [404, await fetch(server.base + '/api/nothing-here')],
      [401, await fetch(server.base + '/api/me')],
      [403, await call(server.base, 'POST', '/api/socket-token', { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' })],
      [429, await accept()],
    ];
    for (const [status, res] of answers) {
      expect(res.status, res.url).toBe(status);
      // The whole policy of the office's page (APP_CSP), ending in who may frame it.
      expect(res.headers.get('content-security-policy'), res.url).toBe(`${APP_CSP}; connect-src 'self' wss://office.test https://res.cdn.office.net; ${policy}`);
      expect(res.headers.get('x-frame-options'), res.url).toBeNull();
      expect(res.headers.get('x-content-type-options'), res.url).toBe('nosniff');
      // The office asks for neither camera, microphone nor screen: calls happen in Teams. No frame inside it may either.
      expect(res.headers.get('permissions-policy'), res.url).toBe('camera=(), microphone=(), display-capture=()');
      // The address is https: browsers are told to come back over https only, for a year.
      expect(res.headers.get('strict-transport-security'), res.url).toBe('max-age=31536000');
    }
    // The health checks and the pages for everyone carry them as well.
    for (const path of ['/healthz', '/readyz', '/privacy', '/terms']) {
      const res = await fetch(server.base + path);
      expect(res.headers.get('permissions-policy'), path).toBe('camera=(), microphone=(), display-capture=()');
      expect(res.headers.get('strict-transport-security'), path).toBe('max-age=31536000');
      // Privacy and terms keep their own, stricter rule: nobody else frames them, Teams neither.
      if (path.endsWith('z')) expect(res.headers.get('content-security-policy'), path).toBe(`${APP_CSP}; connect-src 'self' wss://office.test https://res.cdn.office.net; ${policy}`);
      else expect(res.headers.get('content-security-policy'), path).toBe("default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; frame-ancestors 'self'");
    }
    for (const host of ['office.com', 'outlook', 'microsoft365', 'office365']) expect(policy).not.toContain(host);
    // Without the Teams app nobody frames anything, whatever the answer.
    const plain = await startServer({ rateLimits: { ...DEFAULT_RATE_LIMITS, guest: 1 } });
    servers.push(plain);
    for (const res of [await fetch(plain.base + '/api/me'), await fetch(plain.base + '/api/nothing-here')]) {
      expect(res.headers.get('x-frame-options')).toBe('DENY');
      expect(res.headers.get('content-security-policy')).toMatch(/; frame-ancestors 'none'$/);
      expect(res.headers.get('permissions-policy')).toBe('camera=(), microphone=(), display-capture=()');
      // Reached over plain http, as in development: a browser must not be told to insist on https for localhost.
      expect(res.headers.get('strict-transport-security')).toBeNull();
    }
  });
});

describe('privacy and terms', () => {
  it('are served as plain pages, with placeholders for what the operator has not said', async () => {
    const server = await teamsServer({ teams: { graphUrl: 'http://127.0.0.1:1/graph', pollMs: 3600_000 } });
    for (const path of ['/privacy', '/terms']) {
      for (const lang of ['en', 'de']) {
        const res = await fetch(`${server.base}${path}?lang=${lang}`);
        expect(res.status).toBe(200);
        expect(res.headers.get('content-type')).toMatch(/^text\/html; charset=utf-8/);
        expect(res.headers.get('content-language')).toBe(lang);
        // Not for frames of other sites, Teams included, and without script.
        expect(res.headers.get('content-security-policy')).toBe("default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; frame-ancestors 'self'");
        const html = await res.text();
        expect(html).toContain(`<html lang="${lang}">`);
        // The same marker in both languages: in the source, and as a box on the page.
        expect(html).toContain('NOT REVIEWED LEGAL TEXT');
        expect(html).toContain('NICHT GEPRÜFTER RECHTSTEXT');
        expect(html).toContain(lang === 'de' ? '<strong>Entwurf.</strong>' : '<strong>Draft.</strong>');
        expect(html).toContain('OPERATOR_NAME');
        expect(html).toContain('OPERATOR_CONTACT');
        expect(html).not.toMatch(/<script/i);
        expect(html).not.toContain(SECRET);
      }
    }
    const privacy = await (await fetch(server.base + '/privacy?lang=en')).text();
    expect(privacy).toContain('OPERATOR_RETENTION');
    expect(privacy).toContain('Calendars.Read');
    expect(privacy).toContain('vo_session_teams');
    expect(await (await fetch(server.base + '/terms?lang=en')).text()).toContain('OPERATOR_TERMS');
  });
  it('carry what the operator set, and leave out what this server does not do', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'vo-static-'));
    writeFileSync(join(dir, 'index.html'), '<!doctype html><title>the office</title>');
    const server = await startServer({
      staticDir: dir,
      operator: { name: 'Example <b>GmbH</b>', contact: 'privacy@example.test', retention: 'Accounts are deleted 30 days after someone leaves.', terms: 'The house rules apply.', reviewed: true },
    });
    servers.push(server);
    for (const lang of ['en', 'de']) {
      const privacy = await (await fetch(`${server.base}/privacy?lang=${lang}`)).text();
      expect(privacy).toContain('Example &lt;b&gt;GmbH&lt;/b&gt;');
      expect(privacy).toContain('privacy@example.test');
      expect(privacy).toContain('Accounts are deleted 30 days after someone leaves.');
      expect(privacy).not.toContain('<mark>');
      expect(privacy).not.toContain('<strong>Draft.</strong>');
      expect(privacy).not.toContain('<strong>Entwurf.</strong>');
      // The marker in the source stays, whoever set the switch.
      expect(privacy).toContain('NOT REVIEWED LEGAL TEXT');
      for (const absent of ['Calendars.Read', 'vo_session_teams', 'Microsoft Graph', 'MET Norway']) expect(privacy).not.toContain(absent);
      expect(await (await fetch(`${server.base}/terms?lang=${lang}`)).text()).toContain('The house rules apply.');
    }
    // Next to the built client, the pages are still the pages and everything else is the client.
    expect(await (await fetch(server.base + '/somewhere')).text()).toContain('the office');
    expect((await fetch(server.base + '/somewhere')).headers.get('x-frame-options')).toBe('DENY');
  });
  it('say what the weather request sends, and credit MET Norway, where the office reads the weather', async () => {
    const server = await startServer({ weather: { ...WEATHER_DEFAULTS, url: 'http://127.0.0.1:1/weather' } });
    servers.push(server);
    const de = await (await fetch(`${server.base}/privacy?lang=de`)).text(), en = await (await fetch(`${server.base}/privacy?lang=en`)).text();
    expect(de).toContain('Wetterdaten: MET Norway (CC BY 4.0)');
    expect(de).toContain('nur die Koordinaten des Büros');
    expect(en).toContain('Weather data: MET Norway (CC BY 4.0)');
    expect(en).toContain('the coordinates of the office, rounded to two decimals');
  });
  it('come in German or English by what the browser asks for, and a link on the page leads to the other one', async () => {
    const server = await teamsServer({ teams: { graphUrl: 'http://127.0.0.1:1/graph', pollMs: 3600_000 } });
    const get = async (path: string, accept?: string) => {
      const res = await fetch(server.base + path, { headers: accept === undefined ? {} : { 'accept-language': accept } });
      return { lang: res.headers.get('content-language'), vary: res.headers.get('vary'), html: await res.text() };
    };
    // The header decides, by the order and the weights the browser gives.
    for (const [accept, lang] of [
      ['de-DE,de;q=0.9,en;q=0.8', 'de'], ['de', 'de'], ['de-AT', 'de'], ['en-US,en;q=0.9', 'en'], ['en-GB,de;q=0.5', 'en'],
      ['en;q=0.3,de;q=0.9', 'de'], ['fr-FR,de;q=0.4,en;q=0.2', 'de'], ['fr-FR,en;q=0.4,de;q=0.2', 'en'],
      // Neither German nor English: English, like the office itself. Nothing said at all: German, the leading version.
      ['fr-FR,nl;q=0.5', 'en'], ['*', 'de'], ['', 'de'], ['de;q=0,en', 'en'], [';;;,,q=', 'de'],
    ] as const) {
      const page = await get('/privacy', accept);
      expect(page.lang, `Accept-Language: ${accept}`).toBe(lang);
      expect(page.vary).toMatch(/accept-language/i);
    }
    // The link on the page wins over the header, in both directions, and anything else in `lang` is ignored.
    expect((await get('/privacy?lang=en', 'de-DE')).lang).toBe('en');
    expect((await get('/terms?lang=de', 'en-US')).lang).toBe('de');
    expect((await get('/terms?lang=fr', 'en-US')).lang).toBe('en');
    expect((await get('/terms?lang=de&lang=en', 'en-US')).lang).toBe('en');

    const de = await get('/privacy?lang=de'), en = await get('/privacy?lang=en');
    expect(de.html).toContain('<h1>Datenschutz</h1>');
    expect(en.html).toContain('<h1>Privacy</h1>');
    expect(de.html).toContain('<a href="/privacy?lang=en" lang="en" hreflang="en">This page in English</a>');
    expect(en.html).toContain('<a href="/privacy?lang=de" lang="de" hreflang="de">Diese Seite auf Deutsch</a>');
    // Both say which version leads, and the links at the foot stay in the language of the page.
    expect(de.html).toContain('Maßgeblich ist die deutsche Fassung.');
    expect(en.html).toContain('The German version is the leading one.');
    expect(de.html).toContain('<a href="/terms?lang=de">Nutzungsbedingungen</a>');
    expect(en.html).toContain('<a href="/terms?lang=en">Terms of use</a>');
    const terms = await get('/terms?lang=de');
    expect(terms.html).toContain('<h1>Nutzungsbedingungen</h1>');
    expect(terms.html).toContain('<a href="/privacy?lang=de">Datenschutz</a>');
  });
  it('say the same in both languages: the same structure, the same facts, the same technical names', async () => {
    // Every combination of what a server can be set up to do changes sentences in both languages alike.
    const setups: Parameters<typeof startServer>[0][] = [
      {},
      { log: true },
      // The activity log kept for good, and a copy of the database every day.
      { auditRetentionDays: 0, backup: { dir: mkdtempSync(join(tmpdir(), 'vo-legal-backup-')), keep: 5 } },
      { auditRetentionDays: 30, devLogin: true, publicUrl: 'http://office.test', teamsApp: true, entra: { tenantId: TENANT, clientId: CLIENT, clientSecret: SECRET, issuer }, teams: { graphUrl: 'http://127.0.0.1:1/graph', pollMs: 45_000 },
        notifications: { graphUrl: 'http://127.0.0.1:1/graph', path: '/users/{id}/teamwork/sendActivityNotification', scope: 'http://127.0.0.1:1/.default', appName: 'Hallway', pairMs: 120000, perRecipientHour: 20, perSenderHour: 30, unreachableMs: 86400000 } },
      { devLogin: true, publicUrl: 'http://office.test', entra: { tenantId: TENANT, clientId: CLIENT, clientSecret: SECRET, issuer } },
      { devLogin: true, publicUrl: 'http://office.test', teamsApp: true, entra: { tenantId: TENANT, clientId: CLIENT, clientSecret: SECRET, issuer }, teams: { graphUrl: 'http://127.0.0.1:1/graph', pollMs: 45_000 } },
      // The organisation decided about Teams for everyone: with the app in Teams and the reports of meetings, and without.
      { teamsConsent: 'organisation', devLogin: true, publicUrl: 'http://office.test', entra: { tenantId: TENANT, clientId: CLIENT, clientSecret: SECRET, issuer }, teams: { graphUrl: 'http://127.0.0.1:1/graph', pollMs: 30_000, bookingsPollMs: 420_000 } },
      { teamsConsent: 'organisation', log: true, devLogin: true, publicUrl: 'https://office.test', teamsApp: true, operator: { name: 'Example GmbH', contact: 'privacy@example.com' } as any, entra: { tenantId: TENANT, clientId: CLIENT, clientSecret: SECRET, issuer }, teams: { graphUrl: 'http://127.0.0.1:1/graph', pollMs: 45_000 },
        notifications: { graphUrl: 'http://127.0.0.1:1/graph', path: '/users/{id}/teamwork/sendActivityNotification', scope: 'http://127.0.0.1:1/.default', appName: 'Hallway', pairMs: 120000, perRecipientHour: 20, perSenderHour: 30, unreachableMs: 86400000 } },
    ];
    const shape = (html: string) => (html.match(/<\/?(h1|h2|table|tr|th|td|ul|li|p|code|mark|nav)\b/g) ?? []).join(' ');
    // Numbers in the text (days, minutes, hours, seconds) and names that are the same in every language.
    const numbers = (html: string) => (html.replace(/<style>[\s\S]*?<\/style>/, '').replace(/<[^>]+>/g, ' ').match(/\d+/g) ?? []).sort().join(' ');
    const names = (html: string) => [...new Set(html.match(/\b(vo_[a-z_]+|[A-Z][A-Za-z]+\.[A-Z][A-Za-z.]+|OPERATOR_[A-Z]+|Microsoft Graph|Microsoft Entra ID)\b/g) ?? [])].sort().join(' ');
    for (const setup of setups) {
      const server = await startServer(setup);
      servers.push(server);
      for (const path of ['/privacy', '/terms']) {
        const de = await (await fetch(`${server.base}${path}?lang=de`)).text(), en = await (await fetch(`${server.base}${path}?lang=en`)).text();
        const what = `${path} with ${Object.keys(setup ?? {}).join(', ') || 'nothing set'}`;
        expect(shape(de), what).toBe(shape(en));
        expect(numbers(de), what).toBe(numbers(en));
        expect(names(de), what).toBe(names(en));
        // No sentence of the other language left in a page (the link to the other language aside).
        expect(de.replace(/<p class="languages">.*<\/p>/, ''), what).not.toMatch(/\b(the office|is stored|your data|Whoever|operator)\b/);
        expect(en.replace(/<p class="languages">.*<\/p>/, '').replace(/<!--[\s\S]*?-->/, ''), what).not.toMatch(/\b(das Büro|gespeichert|deine|Betreiber)\b/);
      }
    }
  });
  it('refuses a request from another site that would change something on a server without the Teams app as well', async () => {
    const plain = await startServer();
    servers.push(plain);
    const dev = await fetch(plain.base + '/api/auth/dev', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Site Person' }) });
    const cookie = dev.headers.getSetCookie().find(c => c.startsWith('vo_session='))!.split(';')[0];
    // What a browser says about a request no page can change: from another site, or from another host of the same site.
    for (const site of ['cross-site', 'same-site']) {
      for (const path of ['/api/auth/logout', '/api/invites', '/api/socket-token', '/api/me/settings']) {
        const refused = await call(plain.base, 'POST', path, { cookie, origin: 'https://evil.example', 'sec-fetch-site': site });
        expect(refused.status, `${site} ${path}`).toBe(403);
        expect(await refused.json()).toEqual({ error: 'request from another site', code: 'cross_site' });
      }
      expect((await call(plain.base, 'DELETE', '/api/me?confirm=delete', { cookie, 'sec-fetch-site': site })).status, site).toBe(403);
    }
    // A browser from before that header names the page instead: only the office's own passes.
    expect((await call(plain.base, 'POST', '/api/socket-token', { cookie, origin: 'https://evil.example' })).status).toBe(403);
    expect((await call(plain.base, 'POST', '/api/socket-token', { cookie, origin: plain.config.publicUrl })).status).toBe(200);
    // Nothing happened: the session is still there. Reading is not held up, nor is the office's own
    // page, nor what is no browser at all (the desktop app, a script): those send neither header.
    expect((await call(plain.base, 'GET', '/api/me', { cookie, origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' })).status).toBe(200);
    expect((await call(plain.base, 'POST', '/api/socket-token', { cookie, origin: 'http://localhost:5173', 'sec-fetch-site': 'same-origin' })).status).toBe(200);
    expect((await call(plain.base, 'POST', '/api/socket-token', { cookie })).status).toBe(200);
  });
});

describe('privacy: what the pages say follows what the server does', () => {
  const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  const pages = async (setup: Parameters<typeof startServer>[0]) => {
    const server = await startServer(setup);
    servers.push(server);
    return { de: text(await (await fetch(`${server.base}/privacy?lang=de`)).text()), en: text(await (await fetch(`${server.base}/privacy?lang=en`)).text()) };
  };
  const office = { devLogin: true, publicUrl: 'http://office.test', teamsApp: true, entra: { tenantId: TENANT, clientId: CLIENT, clientSecret: SECRET, issuer }, teams: { graphUrl: 'http://127.0.0.1:1/graph', pollMs: 45_000 } };
  const notifications = { graphUrl: 'http://127.0.0.1:1/graph', path: '/users/{id}/teamwork/sendActivityNotification', scope: 'http://127.0.0.1:1/.default', appName: 'Hallway', pairMs: 120000, perRecipientHour: 20, perSenderHour: 30, unreachableMs: 86400000 };

  it('gives the cookie inside Teams the time the server gives it, not the time of the other one', async () => {
    const { de, en } = await pages(office);
    expect(EMBEDDED_SESSION_HOURS).toBe(24);
    expect(en).toContain(`vo_session_teams Keeps you signed in when the office runs inside Microsoft Teams. ${EMBEDDED_SESSION_HOURS} hours.`);
    expect(de).toContain(`vo_session_teams Hält dich angemeldet, wenn das Büro in Microsoft Teams läuft. ${EMBEDDED_SESSION_HOURS} Stunden.`);
    expect(en).toContain(`vo_session Keeps you signed in. ${SESSION_DAYS} days.`);
  });

  it('states how long the activity log is kept by what is set, and what is not in it', async () => {
    const usual = await pages({}), long = await pages({ auditRetentionDays: 400 }), forever = await pages({ auditRetentionDays: 0 });
    expect(usual.en).toContain('An entry is deleted after 90 days');
    expect(usual.de).toContain('Ein Eintrag wird nach 90 Tagen gelöscht');
    expect(long.en).toContain('An entry is deleted after 400 days');
    expect(long.de).toContain('Ein Eintrag wird nach 400 Tagen gelöscht');
    expect(forever.en).toContain('entries are not deleted after a set time');
    expect(forever.de).toContain('werden Einträge nicht nach einer Frist gelöscht');
    for (const p of [usual, long, forever]) {
      expect(p.en).toContain('Not in it: network addresses (IP), links, session keys, tokens and the content of conversations.');
      expect(p.de).toContain('Nicht darin stehen: Netzwerkadressen (IP), Links, Sitzungsschlüssel, Token und der Inhalt von Gesprächen.');
      // Blocking, removal and doing it oneself are described on every server.
      for (const heading of ['Blocks', 'Activity log', 'Your settings']) expect(p.en).toContain(heading);
      for (const heading of ['Sperren', 'Aktivitätsprotokoll', 'Deine Einstellungen']) expect(p.de).toContain(heading);
      expect(p.en).toContain('"Download my data"');
      expect(p.de).toContain('„Meine Daten herunterladen“');
      // The statement from before the log was pruned is gone.
      expect(p.en).not.toContain('is not deleted by the software');
      expect(p.de).not.toContain('wird von der Software nicht gelöscht');
    }
  });

  it('says that the activity log holds what was done to the office, and that coming and going is in the server log only', async () => {
    const plain = await pages({ log: true, logStream: { write: () => {} } }), teams = await pages({ ...office, log: true, logStream: { write: () => {} } });
    for (const p of [plain, teams]) {
      expect(p.en).toContain('Who (by internal identifier) did what to the office and when: creating or revoking an invitation');
      expect(p.de).toContain('Wer (mit interner Kennung) wann was am Büro getan hat: eine Einladung erstellen oder widerrufen');
      expect(p.en).toMatch(/Not written to it is what only shows when someone had the office open: signing in and out, the renewal of a session, refused sign-ins.* and downloading one's own data\. That is in the server log only/);
      expect(p.de).toMatch(/Nicht hineingeschrieben wird, was nur zeigt, wann jemand das Büro geöffnet hatte: An- und Abmelden, das Erneuern einer Sitzung, abgelehnte Anmeldungen.* und das Herunterladen der eigenen Daten\. Das steht nur im Serverprotokoll/);
      // The list of what the log holds no longer names any of them.
      const listed = (text: string, from: string, to: string) => text.slice(text.indexOf(from), text.indexOf(to));
      expect(listed(p.en, 'did what to the office and when', 'Not written to it')).not.toMatch(/signing in|sign-in|download|creating a Teams meeting/i);
      expect(listed(p.de, 'wann was am Büro getan hat', 'Nicht hineingeschrieben')).not.toMatch(/meld|herunterladen|Teams-Besprechung erstellen/i);
      expect(p.en).not.toContain('Refused sign-ins are in it');
      expect(p.de).not.toContain('Abgelehnte Anmeldungen stehen');
      // The server log says that it has them.
      expect(p.en).toMatch(/what is left out there on purpose: sign-ins and sign-outs, the renewal of a session, refused sign-ins with the way of signing in and the reason/);
      expect(p.de).toMatch(/was dort bewusst fehlt: An- und Abmeldungen, das Erneuern einer Sitzung, abgelehnte Anmeldungen mit Anmeldeweg und Grund/);
      // The file with one's own data: what was done to the person too, others by name at most, and its limit.
      expect(p.en).toContain('the entries of the activity log about what you did and what was done to your account, the newest 5,000 at most, other people in them by name at most');
      expect(p.de).toContain('die Einträge des Aktivitätsprotokolls über das, was du getan hast und was mit deinem Konto getan wurde, höchstens die neuesten 5.000, andere Personen darin höchstens mit ihrem Namen');
    }
    expect(teams.en).toContain('opening a Teams meeting to talk, Teams being connected by the office itself at a sign-in');
    expect(teams.de).toContain('das Öffnen einer Teams-Besprechung zum Sprechen, das Verbinden von Teams durch das Büro selbst bei einer Anmeldung');
    expect(plain.en).not.toMatch(/opening a Teams meeting to talk/);
  });

  it('forms its numbers with the count, and names people in German without the generic masculine', async () => {
    const one = await pages({ auditRetentionDays: 1, backup: { dir: mkdtempSync(join(tmpdir(), 'vo-legal-backup-')), keep: 1 } });
    expect(one.de).toContain('Ein Eintrag wird nach 1 Tag gelöscht');
    expect(one.en).toContain('An entry is deleted after 1 day,');
    expect(one.de).toContain('sobald es mehr als 200.000 Einträge sind');
    expect(one.en).toContain('once there are more than 200,000 entries');
    expect(one.de).toContain('behält nur die neueste.');
    expect(one.en).toContain('keeps only the newest one.');
    const full = await pages({ ...office, teamsConsent: 'organisation', notifications, backup: { dir: mkdtempSync(join(tmpdir(), 'vo-legal-backup-')), keep: 3 } });
    const personal = await pages({ ...office, notifications });
    for (const p of [one, full, personal]) {
      expect(p.de).not.toMatch(/\bBesitzer|\bBetreiber\b|Organisator\b|Empfänger\b|Kollegen\b|(?<![-\wäöü])Adresse\b/);
      expect(p.de).toContain('Du im Büro');
      expect(p.de).toContain('Deine Rolle (Verwaltung, Mitglied oder Gast)');
    }
    expect(personal.de).toContain('Ein Nein bleibt bestehen, bis du Teams selbst wieder verbindest.');
    expect(full.de).toContain('mindestens zwei Personen aus der Gruppe');
    // A guest is never named to Microsoft, and the page says who is told about one.
    expect(full.de).toContain('von einem Gast nie den Namen, nur „Ein Gast“');
    expect(full.en).toContain('of a guest never the name, only “A guest”');
  });

  it('speaks of backups, Teams notifications and the Teams connection only where this server has them', async () => {
    const plain = await pages({}), teams = await pages(office);
    const full = await pages({ ...office, notifications, backup: { dir: mkdtempSync(join(tmpdir(), 'vo-legal-backup-')), keep: 3 } });
    for (const p of [plain, teams]) {
      expect(p.en).not.toMatch(/Backup copies|TeamsActivity\.Send|keeps the newest/);
      expect(p.de).not.toMatch(/Der Server schreibt einmal am Tag|TeamsActivity\.Send/);
    }
    expect(full.en).toContain('keeps the newest 3');
    expect(full.de).toContain('behält die neuesten 3');
    expect(full.en).toContain('TeamsActivity.Send');
    expect(full.de).toContain('TeamsActivity.Send');
    expect(full.en).toContain('You can switch these notifications off for yourself');
    expect(plain.en).not.toContain('disconnects its Teams connection');
    expect(teams.en).toContain('disconnects its Teams connection');
    // Without the reports of Microsoft the office never deletes a meeting it lets go of by itself, and says so.
    expect(teams.en).toContain('it does not delete the meeting at Microsoft, because it is not told whether someone is still inside it');
    expect(teams.de).toContain('löscht es die Besprechung bei Microsoft nicht, weil es nicht erfährt, ob sich noch jemand darin befindet');
    // The walk back to the desk is told of with Teams alone, by presence, and where it goes without a desk is kept in memory only.
    expect(plain.en).not.toContain('Back to the desk');
    expect(teams.en).toContain(' Back to the desk Where it is on, the figure of a member who leaves');
    expect(teams.en).toContain('learns from their Teams presence');
    expect(teams.en).toContain('where it last stood outside a meeting room, the office keeps in memory only');
    expect(teams.de).toContain(' Zurück an den Schreibtisch Ist es eingeschaltet');
    expect(teams.de).toContain('erfährt das Büro aus seiner Teams-Anwesenheit');
    expect(teams.de).toContain('hält das Büro nur im Arbeitsspeicher');
  });
});

describe('privacy: the pages say who decided about Microsoft Teams', () => {
  const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  const pages = async (setup: Parameters<typeof startServer>[0]) => {
    const server = await startServer(setup);
    servers.push(server);
    const get = async (path: string) => text(await (await fetch(`${server.base}${path}`)).text());
    return { de: await get('/privacy?lang=de'), en: await get('/privacy?lang=en'), termsDe: await get('/terms?lang=de'), termsEn: await get('/terms?lang=en') };
  };
  const office = { devLogin: true, publicUrl: 'http://office.test', teamsApp: true, entra: { tenantId: TENANT, clientId: CLIENT, clientSecret: SECRET, issuer }, teams: { graphUrl: 'http://127.0.0.1:1/graph', pollMs: 45_000 } };

  it('the organisation, for everyone: no switch for a person, presence of all members read as the application, and whom to ask', async () => {
    const p = await pages({ ...office, teamsConsent: 'organisation', operator: { name: 'Example GmbH', contact: 'privacy@example.com' } as any });
    expect(p.en).toContain('The organisation that runs this office has decided that Microsoft Teams is used in the office for all members');
    expect(p.de).toContain('Die Organisation, die dieses Büro betreibt, hat entschieden, dass Microsoft Teams im Büro für alle Mitglieder genutzt wird');
    expect(p.en).toContain('There is no switch for individual people.');
    expect(p.de).toContain('Einen Schalter für einzelne Personen gibt es dafür nicht.');
    expect(p.en).toContain('Questions about this go to privacy@example.com');
    expect(p.de).toContain('Fragen dazu gehen an privacy@example.com');
    expect(p.en).toContain('application permission Presence.Read.All');
    expect(p.de).toContain('Anwendungsberechtigung Presence.Read.All');
    expect(p.en).toContain('whether they are in the office right now or not');
    expect(p.termsEn).toContain('The organisation has decided that Microsoft Teams is used in the office for all members.');
    expect(p.termsDe).toContain('Die Organisation hat entschieden, dass Microsoft Teams im Büro für alle Mitglieder genutzt wird.');
    // Nothing of the other mode is left standing: nobody is asked here, and nobody disconnects for themselves.
    for (const page of [p.en, p.termsEn]) expect(page).not.toMatch(/Only after you said yes|You can disconnect Teams|before you have connected Teams yourself|your own decision/);
    for (const page of [p.de, p.termsDe]) expect(page).not.toMatch(/Erst nachdem du Ja gesagt hast|Du kannst Teams jederzeit|bevor du Teams selbst verbunden hast|entscheidest du selbst/);
  });

  it('each person for themselves: nothing before a yes, and no word of an application permission to read presence', async () => {
    const p = await pages(office);
    expect(p.en).toContain('Only after you said yes');
    expect(p.en).toContain('None of this happens before you have connected Teams yourself.');
    expect(p.de).toContain('Nichts davon geschieht, bevor du Teams selbst verbunden hast.');
    expect(p.termsEn).toContain('Whether Microsoft Teams is used for you is your own decision');
    for (const page of [p.en, p.de, p.termsEn, p.termsDe]) expect(page).not.toMatch(/Presence\.Read\.All|has decided that Microsoft Teams|hat entschieden, dass Microsoft Teams/);
  });

  it('says of bookings what the code does: only its own entries are cancelled, who gets a booked link, what is held and asked, and where failures are written', async () => {
    for (const p of [await pages(office), await pages({ ...office, teamsConsent: 'organisation' })]) {
      // Cancelling: only what the office created (bookings.ts, `createdHere`).
      expect(p.de).toContain('Das Büro sagt nur Termine ab, die es selbst angelegt hat');
      expect(p.de).toContain('Einträge, die in Outlook angelegt wurden, ändert und löscht das Büro nie.');
      expect(p.en).toContain('Entries that were made in Outlook are never changed or deleted by the office.');
      // Who gets the link of a booked meeting, and what guests learn (teams.ts, `meeting`).
      expect(p.de).toContain('erhält deren Beitrittslink nur, wer sie organisiert oder dazu eingeladen ist');
      expect(p.de).toContain('Betreff, organisierende Person und Link einer Buchung erreichen Gäste nie.');
      expect(p.en).toContain('subject, organiser and link of a booking never reach guests');
      // Lobby and recording are set for the office's own meetings, not for those of a booking.
      expect(p.de).toContain('Die Besprechungen, die das Büro für Räume und Gruppen erstellt, legt es so an');
      expect(p.de).toContain('Für die Besprechung einer Buchung gilt das nicht');
      expect(p.en).toContain('This does not hold for the meeting of a booking');
      // The mailbox address is in the invitations.
      expect(p.de).toContain('Im Büro sieht nur sie die E-Mail-Adresse des Postfachs. In den Einladungen');
      // What is transferred at each read, and what is held: the numbers are the ones of the code.
      expect(p.de).toContain('überträgt Microsoft dem Büro dafür von jedem Eintrag dieser Tage');
      expect(p.de).toContain('die Liste der Teilnehmenden mit ihren Antworten');
      for (const page of [p.de, p.en]) for (const word of ['iCalUId', 'getSchedule']) expect(page).toContain(word);
      expect(p.de).toContain(`Gelingt das Lesen eines Kalenders ${FAILED_READS} Mal in Folge nicht`);
      expect(p.de).toContain(`höchstens ${BOOKING_AHEAD_DAYS} Tage im Voraus`);
      expect(p.de).toContain(`höchstens ${BOOKING_MAX_ATTENDEES} Personen je Buchung und ${INVITATIONS_PER_HOUR} Einladungen je Stunde`);
      expect(p.de).toContain(`Nach etwa ${ROOM_ANSWER_MS.map(ms => ms / 1000).join(' und ')} Sekunden liest das Büro diesen einen Eintrag noch einmal, nicht deinen Kalender,`);
      expect(p.de).toContain(`die später liegt als die nächsten ${BOOKING_DAYS} Tage, nach etwa ${ROOM_ANSWER_LAST_MS / 60000} Minuten ein weiteres Mal`);
      expect(p.de).toContain(`für einen Tag, der später liegt als die nächsten ${BOOKING_DAYS} Tage, im Weg ist, liest es deren Eintrag noch einmal`);
      expect(p.en).toContain(`After about ${ROOM_ANSWER_MS.map(ms => ms / 1000).join(' and ')} seconds the office reads that one entry again, not your calendar,`);
      expect(p.en).toContain(`later than the next ${BOOKING_DAYS} days, once more after about ${ROOM_ANSWER_LAST_MS / 60000} minutes`);
      expect(p.en).toContain(`for a day after the next ${BOOKING_DAYS} days is in the way, it reads the entry of that booking again`);
      expect(p.en).toContain(`${BOOKING_AHEAD_DAYS} days ahead at most`);
      // What is written into the database of a booking for a later day, and what is not.
      expect(p.de).toContain(`der später liegt als die nächsten ${BOOKING_DAYS} Tage, speichert das Büro außerdem in seiner Datenbank`);
      expect(p.de).toContain('Den Betreff und die Eingeladenen speichert es nicht');
      expect(p.en).toContain(`later than the next ${BOOKING_DAYS} days, the office also stores in its database`);
      expect(p.en).toContain('It does not store the subject or the invited');
      for (const page of [p.de, p.en]) expect(page).not.toMatch(/als Ort oder unter|as their location or among/);
      expect(p.de).toContain(`wenn es ${UNCONFIRMED_POLLS} Mal in Folge nicht bestätigt wurde`);
      expect(p.de).toContain('„Abwesend“, „Bin gleich zurück“ oder „Offline“');
      // Switched off means not read: said for each switch (teams.ts `onSwitch`, bookings.ts `clear`, meeting-events.ts `setListening`).
      expect(p.de).toContain('Ohne den Kalender liest es keinen Kalender, fragt nicht, wann ein Raum belegt ist, und verwirft, was es über Buchungen im Arbeitsspeicher hielt.');
      expect(p.en).toContain('Without the calendar it reads no calendar, does not ask when a room is taken, and drops what it held in memory about bookings.');
      // Connecting that failed and connections that ended by themselves are in the server log, not in what owners read.
      expect(p.de).not.toMatch(/Aktivitätsprotokoll vermerkt einmal|Im Aktivitätsprotokoll steht dagegen/);
      expect(p.en).not.toMatch(/activity log notes once why|The activity log does say/);
      expect(p.de).toContain('Ebenfalls nur im Serverprotokoll steht, wenn das Büro ein Mitglied nicht von selbst mit Teams verbinden konnte');
      expect(p.de).toContain('ob sein Teams verbunden ist und, falls nicht, warum das Büro es nicht verbinden konnte');
      // An error of the page: one line in the server log, and what is not in it.
      expect(p.de).toContain('meldet sie dem Server die Fehlermeldung, die obersten Zeilen der Aufrufliste (Stack) und die Version der Seite, höchstens dreimal je Seitenaufruf');
      expect(p.en).toContain('three times per page load at most');
      expect(p.termsDe).toContain('Diese verlässt du in Teams selbst');
      // Every case in which the stored key goes (teams.ts: `forget` and who calls it).
      for (const part of ['wenn Microsoft ihn widerruft oder die Verbindung ablehnt', 'weil das Geheimnis der App-Registrierung ersetzt wurde', 'wenn dein Konto gesperrt oder entfernt wird']) expect(p.de).toContain(part);
    }
    const org = await pages({ ...office, teamsConsent: 'organisation' });
    expect(org.de).toContain('immer dann, wenn das Lesen als Anwendung (siehe unten) nicht gelingt, aus welchem Grund auch immer');
    expect(org.en).toContain('whenever reading it as an application (see below) does not work, for whatever reason');
    // Where meetings are not reported, nothing is said about subscriptions.
    expect((await pages(office)).de).not.toContain('löscht es seine Abonnements');
  });

  it('in both: what of a calendar is read for the bookings of rooms, who sees a booking, and that an event is written only when a room is booked', async () => {
    for (const p of [await pages(office), await pages({ ...office, teamsConsent: 'organisation', teams: { ...office.teams, bookingsPollMs: 420_000 } })]) {
      expect(p.en).toMatch(/reads, about every (5|7) minutes, the calendar of every member whose Teams is connected, for the next 7 days/);
      expect(p.de).toMatch(/liest das Büro etwa alle (5|7) Minuten den Kalender jedes Mitglieds, dessen Teams verbunden ist, für die nächsten 7 Tage/);
      expect(p.en).toContain('Calendars.ReadWrite');
      expect(p.en).toContain('The office changes only entries it created itself, and those only by cancelling them.');
      expect(p.de).toContain('Das Büro ändert nur Einträge, die es selbst angelegt hat, und diese nur, indem es sie absagt.');
      expect(p.en).toContain('the bookings of the rooms: start, end, subject, the name of the organiser, whether there is a Teams meeting, whether the booking was made in the office and whether the room accepted it');
      expect(p.en).toContain('Your own calendar is shown to you alone');
      expect(p.de).toContain('Deinen eigenen Kalender siehst nur du selbst');
      expect(p.en).toContain('for 24 hours at most');
      // The technical lines are in the log of the server, no longer in the record owners read.
      expect(p.en).not.toContain('So are technical notes without a person');
    }
    // An office without Teams says none of it.
    const plain = await pages({});
    expect(plain.en).not.toMatch(/Room bookings|Calendars\.|room mailbox|getSchedule|iCalUId/);
    expect(plain.de).not.toMatch(/Buchungen von Räumen|Raumpostfach/);
  });
});

describe('the log', () => {
  const lines: any[] = [];
  let raw = '';
  let server: Awaited<ReturnType<typeof teamsServer>>;
  const audits = (action: string) => lines.filter(l => l.audit === action);
  beforeAll(async () => {
    server = await teamsServer({ teams: null, log: true, logStream: { write: line => { raw += line; lines.push(JSON.parse(line)); } } });
  });

  it('is on in production unless switched off, and off elsewhere unless asked for', () => {
    const before = { NODE_ENV: process.env.NODE_ENV, LOG: process.env.LOG };
    const logs = (nodeEnv: string, log?: string) => {
      process.env.NODE_ENV = nodeEnv;
      if (log === undefined) delete process.env.LOG; else process.env.LOG = log;
      return loadConfig().log;
    };
    try {
      expect([logs('production'), logs('production', '0'), logs('development'), logs('development', '1')]).toEqual([true, false, false, true]);
    } finally {
      process.env.NODE_ENV = before.NODE_ENV;
      if (before.LOG === undefined) delete process.env.LOG; else process.env.LOG = before.LOG;
    }
  });
  it('notes who signed in and how, and who was refused and why', async () => {
    const tessa = await inTeams(server.base);
    const me = (await tessa.http('GET', '/api/me')).json;
    await until(() => audits('signin').length === 1);
    expect(audits('signin')[0]).toMatchObject({ level: 30, method: 'teams', memberId: me.memberId, ip: '127.0.0.1' });
    const foreign = await teamsToken({ tid: 'another-tenant', oid: 'oid-foreign', preferred_username: 'mallory@elsewhere.test' });
    expect((await trade(server.base, foreign)).status).toBe(401);
    expect((await trade(server.base, 'not-a-token')).status).toBe(401);
    await until(() => audits('signin.refused').length === 2);
    expect(audits('signin.refused')[0]).toMatchObject({ method: 'teams', reason: 'account belongs to another tenant', ip: '127.0.0.1' });
    expect(audits('signin.refused')[1].reason).toMatch(/^token rejected/);
    // Of a refused token nothing is written: not the token, not who it names.
    expect(raw).not.toContain(foreign);
    expect(raw).not.toContain('mallory');
    expect(raw).not.toContain('not-a-token');
  });
  it('notes which application a token came from that is no Teams client, and does not tell the browser', async () => {
    const other = '00000000-aaaa-bbbb-cccc-000000000000';
    const res = await trade(server.base, await teamsToken({ azp: other.toUpperCase() }));
    expect(res.status).toBe(401);
    const answer = await res.text();
    expect(JSON.parse(answer)).toEqual({ error: 'token was not issued to a Microsoft Teams client', code: 'token_rejected' });
    expect(answer.toLowerCase()).not.toContain(other);
    expect((await trade(server.base, await teamsToken({ azp: undefined }))).status).toBe(401);
    await until(() => audits('signin.refused').filter(l => /Teams client/.test(l.reason)).length === 2);
    // What an operator adds to TEAMS_CLIENT_IDS, should it be a new client of Teams.
    expect(audits('signin.refused').filter(l => /Teams client/.test(l.reason)).map(l => l.reason)).toEqual([
      `token was not issued to a Microsoft Teams client: ${other}`,
      'token was not issued to a Microsoft Teams client: the token names no client',
    ]);
  });
  it('writes the path of a request, and never its parameters, cookies, session keys or bodies', async () => {
    const res = await trade(server.base, await teamsToken({ oid: 'oid-quiet', name: 'Quinn', preferred_username: 'quinn@example.test' }));
    const key = (await res.json() as any).session.token;
    const cookie = res.headers.getSetCookie().find(c => c.startsWith('vo_session_teams='))!.split(';')[0];
    await call(server.base, 'GET', '/api/auth/callback?code=secret-sign-in-code&state=secret-state');
    await call(server.base, 'GET', '/api/me?invite=secret-invite', { authorization: `Bearer ${key}`, cookie });
    await until(() => lines.filter(l => l.res && l.msg === 'request completed').length >= 3);
    expect(lines.some(l => l.req?.url === '/api/auth/callback' && l.req.method === 'GET' && l.req.ip === '127.0.0.1')).toBe(true);
    for (const secret of ['secret-sign-in-code', 'secret-state', 'secret-invite', key, cookie.split('=')[1], SECRET]) expect(raw).not.toContain(secret);
    expect(raw).not.toMatch(/authorization|set-cookie/i);
  });
  it('notes when an administrator removes a member', async () => {
    const olga = await (await inTeams(server.base, { oid: 'oid-olga', name: 'Olga', preferred_username: 'olga@example.test' })).connect();
    const tessa = await (await inTeams(server.base)).connect();
    expect((await olga.result(olga.act('member.kick', { memberId: tessa.memberId })))[0]).toBe(true);
    await until(() => audits('member.kick').length === 1);
    expect(audits('member.kick')[0]).toMatchObject({ memberId: olga.memberId, target: tessa.memberId });
    olga.close(); tessa.close();
  });
  it('stays quiet about health checks', async () => {
    const n = lines.length;
    await fetch(server.base + '/healthz'); await fetch(server.base + '/readyz');
    await fetch(server.base + '/terms');
    await until(() => lines.some(l => l.req?.url === '/terms'));
    expect(lines.slice(n).some(l => l.req?.url === '/healthz' || l.req?.url === '/readyz')).toBe(false);
  });
});

describe('what the client learns for links into Teams', () => {
  let server: Awaited<ReturnType<typeof teamsServer>>;
  let olga: TestClient, tessa: TestClient, guest: TestClient, dev: TestClient;
  beforeAll(async () => {
    server = await teamsServer({ teams: null });
    olga = await inTeams(server.base, { oid: 'oid-olga', name: 'Olga', preferred_username: 'olga@example.test' });
    tessa = await inTeams(server.base);
    const invite = (await olga.http('POST', '/api/invites', {})).json.url as string;
    guest = new TestClient(server.base);
    expect((await guest.http('POST', '/api/invites/accept', { token: new URL(invite).searchParams.get('invite'), name: 'Gus' })).status).toBe(200);
    dev = await new TestClient(server.base).devLogin('Dev Person');
  });
  afterAll(() => { for (const c of [olga, tessa, guest, dev]) c.close(); });

  it('the id of the app in Teams and of its tab, with the first answer', async () => {
    expect((await tessa.http('GET', '/api/me')).json.teamsApp).toEqual({ appId: CLIENT, entityId: 'office' });
    // And whether they want Teams connected. Guests are never asked.
    expect((await tessa.http('GET', '/api/me')).json.teamsChoice).toBe('unset');
    expect((await guest.http('GET', '/api/me')).json.teamsChoice).toBe('unset');
    // Nothing of it before sign-in.
    expect((await new TestClient(server.base).http('GET', '/api/me')).json.teamsApp).toBeUndefined();
  });
  it('the work address of a colleague of the same tenant, one at a time', async () => {
    const olgaId = (await olga.http('GET', '/api/me')).json.memberId;
    expect((await tessa.http('GET', `/api/members/${olgaId}/contact`)).json).toEqual({ memberId: olgaId, name: 'Olga', email: 'olga@example.test' });
    expect((await tessa.http('GET', '/api/members/nobody/contact')).status).toBe(404);
    expect((await new TestClient(server.base).http('GET', `/api/members/${olgaId}/contact`)).status).toBe(401);
    // Someone of the tenant who has a desk but no address on file, a guest, a development account: no address.
    const guestId = (await guest.http('GET', '/api/me')).json.memberId, devId = (await dev.http('GET', '/api/me')).json.memberId;
    expect((await tessa.http('GET', `/api/members/${guestId}/contact`)).status).toBe(404);
    expect((await tessa.http('GET', `/api/members/${devId}/contact`)).status).toBe(404);
    // Someone signed in to another tenant would be no colleague.
    server.db.sql.prepare("UPDATE users SET tenant_id = 'another-tenant' WHERE name = 'Olga'").run();
    expect((await tessa.http('GET', `/api/members/${olgaId}/contact`)).status).toBe(404);
    server.db.sql.prepare('UPDATE users SET tenant_id = ? WHERE name = ?').run(TENANT, 'Olga');
  });
  it('never to guests, and not to accounts that did not come through Microsoft', async () => {
    const olgaId = (await olga.http('GET', '/api/me')).json.memberId;
    expect((await guest.http('GET', `/api/members/${olgaId}/contact`)).status).toBe(403);
    expect((await dev.http('GET', `/api/members/${olgaId}/contact`)).status).toBe(403);
    expect((await guest.http('GET', '/api/me')).json.user.email).toBe('');
  });
  it('and no address in what the state socket sends, to guests or to members', async () => {
    const frames: string[] = [];
    for (const c of [olga, tessa]) await c.connect();
    await guest.connect();
    olga.act('guest.admit', { memberId: guest.memberId });
    await until(() => guest.mirror.members().length > 1);
    for (const c of [guest, tessa]) frames.push(JSON.stringify(c.mirror.members()));
    expect(guest.byName('Olga')).toBeDefined();
    for (const f of frames) expect(f).not.toContain('@example.test');
  });
});

describe('guests of the tenant and the acct claim', () => {
  it('refuses a Teams token without the claim, says why in the log, and does not count it as a failed attempt', async () => {
    const lines: any[] = [];
    const server = await teamsServer({ teams: null, rateLimits: { ...DEFAULT_RATE_LIMITS, signIn: 2 }, log: true, logStream: { write: line => { lines.push(JSON.parse(line)); } } });
    // More of them than failed sign-ins are allowed: everyone in the company gets this answer until the registration is updated.
    for (let i = 0; i < 4; i++) {
      const res = await trade(server.base, await teamsToken({ acct: undefined }));
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: 'this office is not set up for Teams sign-in yet', code: 'teams_not_set_up' });
    }
    await until(() => lines.filter(l => l.audit === 'signin.refused').length === 4);
    expect(lines.find(l => l.audit === 'signin.refused').reason).toMatch(/not set up for Teams sign-in yet: the token carries no acct claim.*teams-app-entra\.sh/);
    // A guest is refused as a guest, and that does count.
    const guest = await trade(server.base, await teamsToken({ oid: 'oid-guest', acct: 1 }));
    expect(guest.status).toBe(401);
    expect(await guest.json()).toEqual({ error: 'external guest accounts cannot sign in', code: 'guest_account' });
    expect((await trade(server.base, await teamsToken({ acct: 0 }))).status).toBe(200);
    expect((await trade(server.base, await teamsToken({ oid: 'oid-guest', acct: 1 }))).status).toBe(401);
    expect((await trade(server.base, await teamsToken({ acct: 0 }))).status).toBe(429);
    expect(server.db.sql.prepare("SELECT count(*) AS n FROM users WHERE subject = 'oid-guest'").get()).toEqual({ n: 0 });
  });
  it('can be told to take tokens without the claim for the time of the change, warns about it, and marks them in the log', async () => {
    const lines: any[] = [];
    const server = await teamsServer({ teams: null, teamsRequireAcct: false, log: true, logStream: { write: line => { lines.push(JSON.parse(line)); } } });
    expect(startWarnings(server.config, false)).toContainEqual(expect.stringMatching(/TEAMS_REQUIRE_ACCT is 0.*guest/));
    expect((await trade(server.base, await teamsToken({ oid: 'oid-old-token', acct: undefined }))).status).toBe(200);
    expect((await trade(server.base, await teamsToken({ oid: 'oid-new-token', acct: 0 }))).status).toBe(200);
    // A guest is still refused wherever the claim says so.
    expect((await trade(server.base, await teamsToken({ oid: 'oid-guest', acct: 1 }))).status).toBe(401);
    await until(() => lines.filter(l => l.audit === 'signin').length === 2);
    expect(lines.filter(l => l.audit === 'signin').map(l => l.acct)).toEqual(['missing', undefined]);
  });
});

describe('when Microsoft cannot be asked', () => {
  /** A tenant of its own whose description and keys can be switched off. */
  const tenant = async () => {
    const jwk = { ...(await exportJWK(keys.publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };
    const state = { discovery: true, keys: true, asked: 0, at: '' };
    const http = createServer((req, res) => {
      const send = (body: unknown) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(body)); };
      if (req.url?.endsWith('/.well-known/openid-configuration') && state.discovery) {
        return send({ issuer: state.at, authorization_endpoint: `${state.at}/authorize`, token_endpoint: `${state.at}/token`, jwks_uri: `${state.at}/keys`, response_types_supported: ['code'], subject_types_supported: ['pairwise'], id_token_signing_alg_values_supported: ['RS256'] });
      }
      if (req.url?.endsWith('/keys')) { state.asked++; if (state.keys) return send({ keys: [jwk] }); }
      res.statusCode = 503; res.end('down');
    });
    await new Promise<void>(r => http.listen(0, '127.0.0.1', r));
    state.at = `http://127.0.0.1:${(http.address() as any).port}/${TENANT}/v2.0`;
    const token = async (claims: Record<string, unknown> = {}) => {
      const now = Math.floor(Date.now() / 1000);
      return new SignJWT({ tid: TENANT, oid: 'oid-tessa', name: 'Tessa', preferred_username: 'tessa@example.test', scp: 'access_as_user', azp: TEAMS_CLIENTS[0].id, acct: 0, ...claims })
        .setProtectedHeader({ alg: 'RS256', kid: 'k1' }).setIssuer(state.at).setAudience(`api://office.test/${CLIENT}`).setIssuedAt(now - 5).setExpirationTime(now + 300).sign(keys.privateKey);
    };
    return { state, token, close: () => http.close() };
  };
  const unavailable = async (res: Response) => {
    expect(res.status).toBe(503);
    expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(await res.json()).toEqual({ error: expect.any(String), code: 'signin_unavailable', retryAfter: expect.any(Number) });
  };

  it('answers "later" and not "no" while the signing keys cannot be fetched, counts nothing, and leaves sessions alone', async () => {
    const t = await tenant();
    const lines: any[] = [];
    const server = await teamsServer({
      teams: null, entra: { tenantId: TENANT, clientId: CLIENT, clientSecret: SECRET, issuer: t.state.at },
      rateLimits: { ...DEFAULT_RATE_LIMITS, signIn: 2 }, log: true, logStream: { write: line => { lines.push(JSON.parse(line)); } },
    });
    try {
      t.state.keys = false;
      // More of them than failed sign-ins are allowed: an outage is nobody's failed attempt.
      for (let i = 0; i < 4; i++) await unavailable(await trade(server.base, await t.token()));
      // Not every request went out to Microsoft: after a failure the server waits a moment.
      expect(t.state.asked).toBeLessThan(4);
      expect(lines.some(l => l.audit === 'signin.refused')).toBe(false);
      expect(lines.filter(l => l.audit === 'signin.unavailable')[0]).toMatchObject({ level: 50, method: 'teams', reason: expect.stringMatching(/signing keys of the tenant could not be fetched/) });
      // The keys come back: the same person signs in, without having been locked out meanwhile.
      t.state.keys = true;
      // The moment it waits after a failure is over (set by hand, not waited for).
      expect((server.entra as any).pausedUntil).toBeGreaterThan(Date.now());
      (server.entra as any).pausedUntil = 0;
      const res = await trade(server.base, await t.token());
      expect(res.status).toBe(200);
      const key = (await res.json() as any).session.token;
      // What is wrong with a token is still said as before, and still counted.
      const bad = await trade(server.base, await t.token({ tid: 'another-tenant' }));
      expect(bad.status).toBe(401);
      expect((await bad.json() as any).code).toBe('other_tenant');
      expect((await trade(server.base, 'not-a-token')).status).toBe(401);
      expect((await trade(server.base, await t.token())).status).toBe(429);
      // The session that was handed out lives on through all of it.
      expect((await call(server.base, 'GET', '/api/me', { authorization: `Bearer ${key}` })).status).toBe(200);
    } finally { t.close(); }
  }, 20000);
  it('answers the same while the description of the tenant cannot be fetched, and remembers the keys once it has them', async () => {
    const t = await tenant();
    t.state.discovery = false;
    const server = await teamsServer({ entra: { tenantId: TENANT, clientId: CLIENT, clientSecret: SECRET, issuer: t.state.at }, teams: { graphUrl: 'http://127.0.0.1:1/graph', pollMs: 3600_000 } });
    try {
      await unavailable(await trade(server.base, await t.token()));
      t.state.discovery = true;
      expect((server.entra as any).pausedUntil).toBeGreaterThan(Date.now());
      (server.entra as any).pausedUntil = 0;
      const res = await trade(server.base, await t.token());
      expect(res.status).toBe(200);
      const key = (await res.json() as any).session.token;
      t.state.keys = false;
      // The keys are remembered for a while, so the next check does not need Microsoft at all.
      expect((await trade(server.base, await t.token())).status).toBe(200);
      expect((await call(server.base, 'GET', '/api/me', { authorization: `Bearer ${key}` })).status).toBe(200);
    } finally { t.close(); }
  }, 20000);
});

describe('sessions do not pile up', () => {
  let server: Awaited<ReturnType<typeof teamsServer>>;
  beforeAll(async () => { server = await teamsServer({ teams: null }); });
  const rows = (oid: string) => Object.fromEntries((server.db.sql.prepare('SELECT s.kind, count(*) AS n FROM sessions s JOIN users u ON u.id = s.user_id WHERE u.subject = ? GROUP BY s.kind').all(oid) as any[]).map(r => [r.kind, r.n]));

  it('limits trades of a Teams token per person, and keeps a handful of sessions of each kind', async () => {
    // One valid token, replayed. No cookie ever comes back, as from a client that keeps none.
    const token = await teamsToken({ oid: 'oid-replay', name: 'Replay' });
    const statuses: number[] = [], keys: string[] = [];
    for (let i = 0; i < 45; i++) {
      const res = await trade(server.base, token);
      statuses.push(res.status);
      const body = await res.json() as any;
      if (res.status === 200) keys.push(body.session.token); else expect(body).toMatchObject({ code: 'rate_limited', retryAfter: expect.any(Number) });
    }
    expect(statuses).toEqual([...Array(DEFAULT_RATE_LIMITS.teamsTrade).fill(200), ...Array(45 - DEFAULT_RATE_LIMITS.teamsTrade).fill(429)]);
    expect(rows('oid-replay')).toEqual({ bearer: MAX_SESSIONS.bearer, embedded: MAX_SESSIONS.embedded });
    // The newest keys are the ones that live, the oldest are gone.
    const me = (key: string) => call(server.base, 'GET', '/api/me', { authorization: `Bearer ${key}` }).then(r => r.status);
    expect(await me(keys.at(-1)!)).toBe(200);
    expect(await me(keys.at(-MAX_SESSIONS.bearer)!)).toBe(200);
    expect(await me(keys.at(-MAX_SESSIONS.bearer - 1)!)).toBe(401);
    expect(await me(keys[0])).toBe(401);
    // Someone else is not held up by it, and their sessions are theirs.
    expect((await trade(server.base, await teamsToken({ oid: 'oid-other', name: 'Other' }))).status).toBe(200);
    expect(rows('oid-other')).toEqual({ bearer: 1, embedded: 1 });
  });
  it('keeps a handful of sessions of the site per person as well', async () => {
    const userId = (server.db.sql.prepare("SELECT id FROM users WHERE subject = 'oid-other'").get() as any).id;
    const first = server.db.createSession(userId, 60000, 'web');
    for (let i = 0; i < MAX_SESSIONS.web; i++) server.db.createSession(userId, 60000 + i, 'web');
    expect(rows('oid-other')).toEqual({ bearer: 1, embedded: 1, web: MAX_SESSIONS.web });
    expect(server.db.sessionUser(first, 'web')).toBeUndefined();
  });
  it('removes what ran out with the periodic clean-up: sessions of every kind, and invitations', async () => {
    const userId = (server.db.sql.prepare("SELECT id FROM users WHERE subject = 'oid-other'").get() as any).id;
    const memberId = server.db.membershipOfUser(userId)!.id;
    const stays = server.db.createSession(userId, 60000, 'bearer');
    const gone = (['web', 'embedded', 'bearer'] as const).map(kind => hashToken(server.db.createSession(userId, 60000, kind)));
    const kept = hashToken(server.db.createInvite(memberId, 1, 1)), old = hashToken(server.db.createInvite(memberId, 1, 1));
    server.db.sql.prepare(`UPDATE sessions SET expires_at = ? WHERE token_hash IN (${gone.map(() => '?').join()})`).run(Date.now() - 1000, ...gone);
    server.db.sql.prepare('UPDATE invites SET expires_at = ? WHERE token_hash = ?').run(Date.now() - 1000, old);
    server.sweep();
    expect(server.db.sql.prepare(`SELECT count(*) AS n FROM sessions WHERE token_hash IN (${gone.map(() => '?').join()})`).get(...gone)).toEqual({ n: 0 });
    expect(server.db.sessionUser(stays, 'bearer')?.id).toBe(userId);
    expect((server.db.sql.prepare('SELECT token_hash FROM invites').all() as any[]).map(r => r.token_hash)).toEqual([kept]);
  });
});

describe('a database that cannot be written for a while', () => {
  it('fails the one action that needed it, keeps what was not saved, and does not end the office', async () => {
    const lines: any[] = [];
    const server = await startServer({ log: true, logStream: { write: line => { lines.push(JSON.parse(line)); } } });
    servers.push(server);
    const uncaught: Error[] = [];
    const note = (err: unknown) => { uncaught.push(err instanceof Error ? err : new Error(String(err))); };
    process.on('uncaughtException', note);
    process.on('unhandledRejection', note);
    const owner = await (await new TestClient(server.base).devLogin('Dora')).connect();
    const walker = await (await new TestClient(server.base).devLogin('Wim')).connect();
    const runtime = server.runtime as any;
    const row = () => server.db.sql.prepare('SELECT last_x, last_y, status_text, outfit_json FROM memberships WHERE id = ?').get(walker.memberId) as any;
    const outfit = { body: 1, hair: 2, hairColor: 3, top: 4, bottom: 5, hat: 0, glasses: 0, beard: 0, topStyle: 0, bottomStyle: 0, shoes: 0 };
    // A second connection takes the write lock and keeps it, as a backup or the sqlite3 shell would.
    const other = new DatabaseSync(server.config.dbPath);
    other.exec('BEGIN IMMEDIATE');
    const stored = row();
    try {
      // Wim takes a step, so there is a position to save. (After the lock was taken: the timer that
      // saves positions must not get to it first.)
      const free = ([0, 1, 2, 3] as const).find(d => walker.mirror.act('move.step', { dir: d, run: false }) > 0)!;
      await walker.result(walker.step(free));
      // Actions that write: refused for the one who asked, with a word about it, nothing changed for anyone.
      expect(await walker.result(walker.act('outfit.save', { outfit }))).toEqual([false, 'failed']);
      const text = walker.mirror.serverTx();
      walker.ws.send(encode({ type: 'act', tx: text, name: 'presence.setText', args: { text: 'not saved' } }));
      expect(await walker.result(text)).toEqual([false, 'failed']);
      expect(await owner.result(owner.act('member.setRole', { memberId: walker.memberId, role: 'owner' }))).toEqual([false, 'failed']);
      await until(() => walker.events.some(e => e.kind === 'notice' && /could not be saved/.test(e.text)));
      expect(server.runtime.member(walker.memberId)!.statusText).toBe('');
      expect(server.runtime.member(walker.memberId)!.role).toBe('member');
      // Removing a member is all or nothing. Here it is nothing: Wim keeps his connection, his figure and his account.
      expect(await owner.result(owner.act('member.kick', { memberId: walker.memberId }))).toEqual([false, 'failed']);
      expect(walker.bye).toBeNull();
      expect(walker.ws.readyState).toBe(WebSocket.OPEN);
      expect(server.runtime.conns.has(walker.memberId)).toBe(true);
      expect(server.runtime.member(walker.memberId)).toMatchObject({ name: 'Wim', online: true });
      expect(owner.byName('Wim')).toBeTruthy();
      expect(server.db.member(walker.memberId)).toBeTruthy();
      expect(lines.filter(l => l.audit === 'member.kick')).toEqual([]);
      // Actions that do not write go on working.
      expect((await owner.result(owner.act('social.wave', { memberId: walker.memberId })))[0]).toBe(true);
      // The timer that saves positions meets the lock, notes it and keeps what it could not write.
      await until(() => lines.some(l => l.level === 50 && /did not take a write while saving positions/.test(l.msg)), 8000);
      expect(runtime.dirtyPositions.has(walker.memberId)).toBe(true);
      // Wim goes: the others see him leave though his position cannot be written yet.
      walker.close();
      await until(() => !server.runtime.conns.has(walker.memberId));
      const at = { x: server.runtime.member(walker.memberId)!.x, y: server.runtime.member(walker.memberId)!.y };
      clearTimeout(runtime.offlineTimers.get(walker.memberId));
      expect(() => runtime.goOffline(walker.memberId)).not.toThrow();
      expect(server.runtime.member(walker.memberId)!.online).toBe(false);
      expect(runtime.unsaved.get(walker.memberId)?.slice(0, 2)).toEqual([at.x, at.y]);
      expect(row()).toEqual(stored);
      expect([stored.last_x, stored.last_y]).not.toEqual([at.x, at.y]);
      expect(uncaught.map(e => e.message)).toEqual([]);
      expect((await fetch(server.base + '/healthz')).status).toBe(200);
      expect((await fetch(server.base + '/readyz')).status).toBe(503);

      other.exec('ROLLBACK');
      server.readiness.at = 0;
      // The lock is gone: what was kept is written, and actions work again.
      await until(() => row().last_x === at.x && row().last_y === at.y, 8000);
      expect(runtime.unsaved.size).toBe(0);
      expect((await owner.result(owner.act('member.setRole', { memberId: walker.memberId, role: 'owner' })))[0]).toBe(true);
      expect(server.db.member(walker.memberId)!.role).toBe('owner');
      expect((await fetch(server.base + '/readyz')).status).toBe(200);
    } finally {
      try { other.exec('ROLLBACK'); } catch { /* released above */ }
      other.close();
      process.off('uncaughtException', note);
      process.off('unhandledRejection', note);
      owner.close();
    }
    expect(uncaught.map(e => e.message)).toEqual([]);
  }, 60000);
});

describe('the container', () => {
  const entrypoint = join(ROOT, 'deploy/entrypoint.sh');
  /** Starts the container's first program the way Docker does, as whoever runs the tests (not root). */
  const start = (dbPath: string | undefined, cwd = tmpdir()) => {
    const env: Record<string, string> = { PATH: process.env.PATH ?? '' };
    if (dbPath !== undefined) env.DB_PATH = dbPath;
    return spawnSync('sh', [entrypoint, 'echo', 'the server starts'], { encoding: 'utf8', env, cwd, timeout: 10000 });
  };

  it('does not start when DB_PATH would make it hand the root, the program or a folder by chance to another user', () => {
    const elsewhere = mkdtempSync(join(tmpdir(), 'vo-entry-'));
    const refusals: [string, RegExp][] = [
      ['office.sqlite', /absolute path/], ['data/office.sqlite', /absolute path/], ['./office.sqlite', /absolute path/], ['', /Its folder, \/data|absolute path|cannot be written/],
      ['/office.sqlite', /Its folder, \/, is not a folder for data/], ['/app/office.sqlite', /Its folder, \/app, is not a folder for data/],
    ];
    for (const [path, why] of refusals) {
      const run = start(path, elsewhere);
      expect(run.status, path).toBe(1);
      expect(run.stderr, path).toMatch(why);
      expect(run.stdout, path).not.toContain('the server starts');
    }
    for (const path of ['office.sqlite', '/office.sqlite', '/app/office.sqlite']) expect(start(path, elsewhere).stderr).toMatch(new RegExp(`^NOT STARTING: DB_PATH is "${path}"\\. .* for example /data/office\\.sqlite\\.$`, 'm'));
    // A path that only looks like a folder of its own and leads to the root all the same.
    const link = join(elsewhere, 'link');
    symlinkSync('/', link);
    const led = start(join(link, 'office.sqlite'), elsewhere);
    expect(led.status).toBe(1);
    expect(led.stderr).toMatch(/Its folder, \/, is not a folder for data/);
    // Nothing was created or handed over on the way.
    expect(existsSync(join(elsewhere, 'office.sqlite'))).toBe(false);
  });
  it('starts what it was given when the folder of the database is one of its own', () => {
    const dir = mkdtempSync(join(tmpdir(), 'vo-entry-'));
    const run = start(join(dir, 'office.sqlite'));
    expect([run.status, run.stdout.trim(), run.stderr]).toEqual([0, 'the server starts', '']);
    // A folder it cannot write: said in words, not left to the database to fail on.
    const missing = start(join(dir, 'not-there', 'office.sqlite'));
    expect(missing.status).toBe(1);
    expect(missing.stderr).toMatch(/cannot be written by/);
  });
  it('hands over the folder of the database and its files, and nothing below or beside them', () => {
    const script = readFileSync(entrypoint, 'utf8');
    const chowns = script.split('\n').filter(line => /\bchown\b/.test(line) && !line.trim().startsWith('#')).map(line => line.trim());
    expect(chowns).toEqual(['chown node:node "$dir"', 'if [ -f "$file" ]; then chown node:node "$file"; fi']);
    expect(script).not.toMatch(/chown\s+-\w*R/);
    expect(script).toContain('for file in "$db" "$db-wal" "$db-shm"; do');
  });
  it('is one process under the entrypoint, restarted whenever it ends, and given every setting the server insists on', () => {
    const dockerfile = readFileSync(join(ROOT, 'deploy/Dockerfile'), 'utf8');
    expect(dockerfile).toContain('CMD ["node", "--import", "tsx", "src/main.ts"]');
    expect(dockerfile).toMatch(/^WORKDIR \/app\/apps\/server$/m);
    expect(dockerfile).toMatch(/^ENTRYPOINT \["office-entrypoint"\]$/m);
    expect(dockerfile).toContain('COPY deploy/entrypoint.sh /usr/local/bin/office-entrypoint');
    // The file with the names and addresses of people is no part of the image.
    expect(dockerfile).not.toMatch(/^COPY .*seating/m);
    expect(readFileSync(join(ROOT, '.dockerignore'), 'utf8')).toMatch(/^maps\/\*\.seating\.json$/m);
    const railway = JSON.parse(readFileSync(join(ROOT, 'railway.json'), 'utf8'));
    expect(railway.deploy).toMatchObject({ restartPolicyType: 'ALWAYS', healthcheckPath: '/readyz' });
    expect(railway.deploy.restartPolicyMaxRetries).toBeUndefined();
    const compose = readFileSync(join(ROOT, 'deploy/docker-compose.yml'), 'utf8');
    for (const name of ['SESSION_SECRET', 'TEAMS_REQUIRE_ACCT', 'PUBLIC_URL', 'TRUST_PROXY']) expect(compose, name).toMatch(new RegExp(`^\\s+${name}: `, 'm'));
  });
});

describe('the imprint built in from the operator settings', () => {
  const get = async (base: string, path: string) => (await fetch(`${base}${path}`)).text();
  const operator = { name: 'Ana <b>Example</b>', contact: 'ana@example.test', retention: '', terms: '', reviewed: true, address: 'c/o Firma & Co.\\nStreet 1|12345 Town', phone: '+49 40 123' };

  it('names the operator with the address, email, telephone and as the person responsible, escaped, in German and in English', async () => {
    const server = await startServer({ operator });
    servers.push(server);
    const res = await fetch(`${server.base}/imprint?lang=de`);
    expect(res.headers.get('content-security-policy')).toContain("default-src 'none'");
    const de = await res.text();
    expect(de).toContain('<h1>Impressum</h1>');
    expect(de).toContain('Ana &lt;b&gt;Example&lt;/b&gt;<br>c/o Firma &amp; Co.<br>Street 1<br>12345 Town');
    expect(de).not.toContain('<b>Example');
    expect(de).toContain('<a href="mailto:ana@example.test">ana@example.test</a>');
    expect(de).toContain('Telefon: +49 40 123');
    expect(de).toMatch(/Verantwortlich für den Inhalt nach § 18 Abs\. 2 MStV<\/h2>\n<p>Ana &lt;b&gt;Example/);
    expect(de).not.toContain('<mark>');
    expect(de).toContain('<a href="/imprint?lang=de">Impressum</a>');
    expect(await get(server.base, '/terms?lang=de')).toContain('<a href="/imprint?lang=de">Impressum</a>');
    const en = await get(server.base, '/imprint?lang=en');
    expect(en).toContain('<h1>Imprint</h1>');
    expect(en).toContain('Telephone: +49 40 123');
    expect(en).toContain('§ 18 (2) MStV');
    expect(en).toContain('<a href="/imprint?lang=en">Imprint</a>');
  });

  it('shows a gap for what is missing, says no telephone it was not given, and is not linked without an address', async () => {
    const server = await startServer({ operator: { name: '', contact: '', retention: '', terms: '', reviewed: false } });
    servers.push(server);
    const de = await get(server.base, '/imprint?lang=de');
    expect(de).toContain('<mark>[Name: OPERATOR_NAME]</mark>');
    expect(de).toContain('<mark>[Postanschrift: OPERATOR_ADDRESS]</mark>');
    expect(de).toContain('<mark>[E-Mail-Adresse: OPERATOR_CONTACT]</mark>');
    expect(de).not.toContain('Telefon');
    expect(de).not.toContain('class="draft"');
    expect(await get(server.base, '/privacy?lang=de')).not.toContain('Impressum');
  });
});
