/** The Teams integration against a mock Microsoft sign-in and a mock Microsoft Graph. */
import { X509Certificate, constants, createCipheriv, createHash, createHmac, publicEncrypt, randomBytes } from 'node:crypto';
import { writeFileSync, readFileSync, mkdtempSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { createServer, request as httpRequest, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join as joinPath } from 'node:path';
import { SignJWT, exportJWK, generateKeyPair } from 'jose';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { encode } from '@vo/shared';
import { DEFAULT_RATE_LIMITS, TEAMS_CLIENTS } from './config.ts';
import { GRAPH_CHANGE_TRACKING_APP, selfSigned } from './meeting-events.ts';
import { ABSENT_MEETING_MS } from './runtime.ts';
import { GROUP_GRACE_MS } from './teams.ts';
import { HALL, WILLOW, ZELKOVA, doorOf } from './testkit-spots.ts';
import { TestClient, sleep, startServer, until } from './testkit.ts';
import { MOVING_MS } from './home-walks.ts';
/** Long enough after a step by hand for the office to walk a figure again. */
const MOVING_WAIT = MOVING_MS + 200;

const TENANT = '11111111-2222-3333-4444-555555555555';
const CLIENT = 'office-client-id';

let microsoft: Server, issuer = '', graphUrl = '';
let server: Awaited<ReturnType<typeof startServer>>;
/** What the token endpoint puts into the next ID token. */
let nextClaims: Record<string, unknown> = {};
const revoked = new Set<string>();
const presence = new Map<string, { availability: string; activity: string }>();
const calls: { method: string; path: string; body: any; oid: string }[] = [];
let meetings = 0;
/** What the office asked for when it created each meeting, by the id the mock gave it, and which of them it deleted again, as whom. */
const meetingBodies = new Map<string, any>();
const deletedMeetings: { id: string; oid: string }[] = [];
const meetingIdOf = (url: string) => `mid-${url.slice(url.lastIndexOf('-') + 1)}`;
const wasDeleted = (url: string) => deletedMeetings.some(d => d.id === meetingIdOf(url));
/** What Graph does with a request for a new meeting. `held`: it answers once the test lets it. */
let meetingAnswer: 'ok' | 'refused' | 'unauthorized' | 'hang up' | 'held' = 'ok';
let releaseMeeting: () => void = () => {};
/** Whether the tenant's signing keys can be fetched, and whether the application gets a token. */
let keysAnswer: 'ok' | 'down' | 'held' = 'ok', appTokenAnswer: 'ok' | 'refused' = 'ok';
let releaseKeys: () => void = () => {};
/** Holds the answer to a presence request until the test lets it go. */
let presenceGate: Promise<void> | null = null;
let authorizeScope = '';
/** What the server writes to its log. */
const logged: any[] = [];
let log = '';

const written = (oid: string, suffix: string) => calls.filter(c => c.oid === oid && c.path.endsWith(suffix));

let keys: Awaited<ReturnType<typeof generateKeyPair>>;
/** Subscriptions to change notifications that the mock Graph holds, as the office asked for them. */
interface MockSubscription { id: string; body: any }
const subscriptions = new Map<string, MockSubscription>();
let subscriptionCount = 0;
/** What Graph answers to a new subscription. */
let subscribeAnswer: 'ok' | 'no policy' | 'echo' = 'ok';
/** What the application itself (not a person) asked the token endpoint for. */
const appTokenScopes: string[] = [];
const subscriptionOf = (url: string) => [...subscriptions.values()].find(s => s.body.resource === `communications/onlineMeetings(joinWebUrl='${encodeURIComponent(url)}')/meetingCallEvents`);
const subscriptionCalls = (method: string) => calls.filter(c => c.method === method && c.path.startsWith('/subscriptions'));
let onBehalf: { assertion: string | null; scope: string | null } | null = null;
/** Every exchange on behalf of a user that reached Microsoft, by object id. */
const exchanges: string[] = [];
/** What Microsoft answers to such an exchange, and how long it takes. */
let exchangeAnswer: 'ok' | 'no consent' | 'broken' = 'ok', exchangeDelay = 0;

beforeAll(async () => {
  keys = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(keys.publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };
  microsoft = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const text = Buffer.concat(chunks).toString();
    const send = (body: unknown, status = 200) => { res.statusCode = status; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(body)); };
    const url = new URL(req.url!, 'http://x');

    // ---- sign-in ----
    if (url.pathname.endsWith('/.well-known/openid-configuration')) {
      return send({
        issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/keys`,
        response_types_supported: ['code'], subject_types_supported: ['pairwise'], id_token_signing_alg_values_supported: ['RS256'],
      });
    }
    if (url.pathname.endsWith('/keys')) {
      if (keysAnswer === 'down') return send({ error: 'unavailable' }, 503);
      if (keysAnswer === 'held') await new Promise<void>(r => { releaseKeys = r; });
      return send({ keys: [jwk] });
    }
    if (url.pathname.endsWith('/token')) {
      const form = new URLSearchParams(text);
      if (form.get('grant_type') === 'client_credentials') {
        if (form.get('client_id') !== CLIENT || appTokenAnswer === 'refused') return send({ error: 'invalid_client', error_description: 'AADSTS7000215: Invalid client secret provided.' }, 401);
        appTokenScopes.push(form.get('scope') ?? '');
        return send({ access_token: 'at|app', token_type: 'Bearer', expires_in: 3600 });
      }
      if (form.get('grant_type') === 'refresh_token') {
        const [, oid, n] = form.get('refresh_token')!.split('|');
        if (revoked.has(oid)) return send({ error: 'invalid_grant', error_description: 'revoked' }, 400);
        return send({ access_token: `at|${oid}`, token_type: 'Bearer', expires_in: 30, refresh_token: `rt|${oid}|${Number(n) + 1}` });
      }
      if (form.get('grant_type') === 'urn:ietf:params:oauth:grant-type:jwt-bearer') {
        onBehalf = { assertion: form.get('assertion'), scope: form.get('scope') };
        if (form.get('requested_token_use') !== 'on_behalf_of') return send({ error: 'invalid_request' }, 400);
        const oid = JSON.parse(Buffer.from(form.get('assertion')!.split('.')[1], 'base64url').toString()).oid;
        exchanges.push(oid);
        if (exchangeDelay) await sleep(exchangeDelay);
        if (exchangeAnswer === 'no consent') return send({ error: 'invalid_grant', error_description: 'AADSTS65001: The user or administrator has not consented to use the application.' }, 400);
        if (exchangeAnswer === 'broken') return send({ error: 'server_error' }, 500);
        return send({ access_token: `at|${oid}`, token_type: 'Bearer', expires_in: 30, refresh_token: `rt|${oid}|1` });
      }
      const now = Math.floor(Date.now() / 1000);
      const claims = { tid: TENANT, oid: 'oid-a', name: 'Ada', preferred_username: 'ada@example.test', acct: 0, ...nextClaims };
      const idToken = await new SignJWT(claims).setProtectedHeader({ alg: 'RS256', kid: 'k1' })
        .setIssuer(issuer).setAudience(CLIENT).setSubject(`sub-${claims.oid}`).setIssuedAt(now - 5).setExpirationTime(now + 300).sign(keys.privateKey);
      return send({ access_token: `at|${claims.oid}`, token_type: 'Bearer', expires_in: 30, id_token: idToken, refresh_token: `rt|${claims.oid}|1` });
    }

    // ---- Graph ----
    if (url.pathname.startsWith('/graph/')) {
      const oid = String(req.headers.authorization ?? '').replace('Bearer at|', '');
      const path = url.pathname.slice('/graph'.length);
      calls.push({ method: req.method!, path, body: text ? JSON.parse(text) : null, oid });
      if (path === '/me/presence') {
        if (presenceGate) await presenceGate;
        return send(presence.get(oid) ?? { availability: 'Available', activity: 'Available' });
      }
      if (path === '/me/calendarView') {
        return send({ value: [
          { subject: 'Daily', start: { dateTime: '2026-12-21T08:00:00.0000000', timeZone: 'UTC' }, end: { dateTime: '2026-12-21T08:15:00.0000000', timeZone: 'UTC' }, isAllDay: false, onlineMeeting: { joinUrl: 'https://teams.example.test/l/daily' }, location: { displayName: 'Teams' } },
          { subject: 'Cancelled', start: { dateTime: '2026-12-21T09:00:00.0000000' }, end: { dateTime: '2026-12-21T10:00:00.0000000' }, isCancelled: true },
          { subject: 'Odd link', start: { dateTime: '2026-12-21T11:00:00.0000000' }, end: { dateTime: '2026-12-21T12:00:00.0000000' }, onlineMeeting: { joinUrl: 'javascript:alert(1)' } },
        ] });
      }
      if (path === '/me/onlineMeetings') {
        if (meetingAnswer === 'refused') return send({ error: { code: 'Forbidden', message: 'Online meetings are not allowed for this user.' } }, 403);
        if (meetingAnswer === 'unauthorized') return send({ error: { code: 'InvalidAuthenticationToken', message: 'Access token has expired or is not yet valid.' } }, 401);
        if (meetingAnswer === 'hang up') return void req.socket.destroy();
        if (meetingAnswer === 'held') await new Promise<void>(r => { releaseMeeting = r; });
        const id = `mid-${++meetings}`;
        meetingBodies.set(id, JSON.parse(text));
        return send({ id, joinWebUrl: `https://teams.example.test/l/meeting-${meetings}` }, 201);
      }
      if (path.startsWith('/me/onlineMeetings/') && req.method === 'DELETE') {
        deletedMeetings.push({ id: decodeURIComponent(path.slice('/me/onlineMeetings/'.length)), oid });
        res.statusCode = 204; return res.end();
      }
      if (path.startsWith('/subscriptions')) {
        // Subscriptions belong to the application, not to a person.
        if (oid !== 'app') return send({ error: { code: 'InvalidAuthenticationToken', message: 'Access token is not an application token.' } }, 401);
        const body = text ? JSON.parse(text) : null, id = decodeURIComponent(path.slice('/subscriptions/'.length));
        if (req.method === 'POST') {
          if (subscribeAnswer === 'no policy') return send({ error: { code: 'Forbidden', message: 'No application access policy found for this app.' } }, 403);
          // Graph repeats what it was asked for, and that carries the join link.
          if (subscribeAnswer === 'echo') return send({ error: { code: 'BadRequest', message: `Resource '${body.resource}' is not supported. See ${decodeURIComponent(/joinWebUrl='([^']*)'/.exec(body.resource)![1])}` } }, 400);
          const sub = { id: `sub-${++subscriptionCount}`, body };
          subscriptions.set(sub.id, sub);
          return send({ id: sub.id, expirationDateTime: body.expirationDateTime }, 201);
        }
        const sub = subscriptions.get(id);
        if (!sub) return send({ error: { code: 'ResourceNotFound', message: 'The object was not found.' } }, 404);
        if (req.method === 'PATCH') { sub.body.expirationDateTime = body.expirationDateTime; return send({ id, expirationDateTime: body.expirationDateTime }); }
        if (req.method === 'DELETE') { subscriptions.delete(id); res.statusCode = 204; return res.end(); }
      }
      return send({});
    }
    res.statusCode = 404; res.end();
  });
  await new Promise<void>(r => microsoft.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${(microsoft.address() as any).port}`;
  issuer = `${origin}/${TENANT}/v2.0`;
  graphUrl = `${origin}/graph`;
  server = await startServer({
    devLogin: true, publicUrl: 'http://office.test', teamsApp: true, ownerEmails: ['ada@example.test'],
    rateLimits: { ...DEFAULT_RATE_LIMITS, meeting: 1000, teamsConnect: 1000 },
    entra: { tenantId: TENANT, clientId: CLIENT, clientSecret: 'secret', issuer },
    teams: { graphUrl, pollMs: 100 },
    log: true, logStream: { write: line => { log += line; logged.push(JSON.parse(line)); } },
  });
});
afterAll(async () => { await server.close(); microsoft.close(); });

/** Runs a redirect flow of the office the way a browser would and returns where it ends. */
async function flow(client: TestClient, start: string, callback: string, claims: Record<string, unknown>): Promise<string> {
  const jar = new Map<string, string>();
  if (client.cookie) jar.set('vo_session', client.cookie.split('=')[1]);
  const call = async (path: string) => {
    // As a browser that follows a link of the office's page says (the guard against other sites, app.ts `ownNavigation`).
    const res = await fetch(server.base + path, { redirect: 'manual', headers: { 'sec-fetch-site': 'same-origin', cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') } });
    for (const c of res.headers.getSetCookie()) {
      const pair = c.split(';')[0], i = pair.indexOf('=');
      if (pair.slice(i + 1)) jar.set(pair.slice(0, i), pair.slice(i + 1)); else jar.delete(pair.slice(0, i));
    }
    return res;
  };
  const authorize = new URL((await call(start)).headers.get('location')!);
  authorizeScope = authorize.searchParams.get('scope') ?? '';
  nextClaims = { nonce: authorize.searchParams.get('nonce'), ...claims };
  const done = await call(`${callback}?code=abc&state=${authorize.searchParams.get('state')}`);
  if (jar.has('vo_session')) client.cookie = `vo_session=${jar.get('vo_session')}`;
  return decodeURIComponent(done.headers.get('location') ?? '');
}
/** Presence polls from start to end after this call. (One under way when it is called may have read what was before.) */
const polled = async (n = 2) => { for (let i = 0; i <= n; i++) await server.teams!.poll(); };
/** What the office does about Teams without making anyone wait for it has been done. */
const idle = async () => { const jobs = (server.teams as any).jobs as Set<Promise<void>>; while (jobs.size) await Promise.allSettled([...jobs]); };
const signIn = async (claims: Record<string, unknown>) => {
  const client = new TestClient(server.base);
  await flow(client, '/api/auth/start', '/api/auth/callback', claims);
  return client;
};
const connectTeams = (client: TestClient, claims: Record<string, unknown>) => flow(client, '/api/teams/connect', '/api/teams/callback', claims);
/** The token Teams hands the page it embeds, and the trade of it for a session. */
const teamsToken = async (claims: Record<string, unknown>) => {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({ tid: TENANT, scp: 'access_as_user', azp: TEAMS_CLIENTS[0].id, acct: 0, ...claims })
    .setProtectedHeader({ alg: 'RS256', kid: 'k1' }).setIssuer(issuer).setAudience(`api://office.test/${CLIENT}`).setIssuedAt(now - 5).setExpirationTime(now + 300).sign(keys.privateKey);
};
const trade = async (claims: Record<string, unknown>) => {
  const token = await teamsToken(claims);
  const res = await fetch(server.base + '/api/auth/teams', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token }) });
  const body = await res.json() as any;
  const client = new TestClient(server.base);
  client.bearer = body.session?.token ?? '';
  return { body, client, token };
};
const choiceInDb = (oid: string) => (server.db.sql.prepare('SELECT teams_choice FROM users WHERE subject = ?').get(oid) as any)?.teams_choice;
const tokensOf = (oid: string) => (server.db.sql.prepare('SELECT count(*) AS n FROM graph_tokens g JOIN users u ON u.id = g.user_id WHERE u.subject = ?').get(oid) as any).n;
const roomLinks = () => (server.db.sql.prepare("SELECT key, value FROM settings WHERE key LIKE 'teams.meeting.room.%'").all() as any[]).map(r => ({ key: r.key as string, ...JSON.parse(r.value) }));
const setBusy = (c: TestClient, busy: boolean) => {
  const tx = c.mirror.act('presence.setBusy', { busy });
  c.ws.send(encode({ type: 'act', tx, name: 'presence.setBusy', args: { busy } }));
};
const setBrb = (c: TestClient, brb: boolean) => {
  const tx = c.mirror.act('presence.setBrb', { brb });
  c.ws.send(encode({ type: 'act', tx, name: 'presence.setBrb', args: { brb } }));
};

const setFocus = (c: TestClient, focus: boolean) => {
  const tx = c.mirror.act('presence.setFocus', { focus });
  c.ws.send(encode({ type: 'act', tx, name: 'presence.setFocus', args: { focus } }));
};

describe('Microsoft Teams', () => {
  const ADA = { oid: 'oid-a', name: 'Ada', preferred_username: 'ada@example.test' };
  const BEN = { oid: 'oid-b', name: 'Ben', preferred_username: 'ben@example.test' };
  let ada: TestClient, ben: TestClient;

  beforeAll(async () => {
    ada = await signIn(ADA);
    ben = await signIn(BEN);
  });
  afterAll(() => { ada.ws?.close(); ben.ws?.close(); });

  it('is offered to people who signed in with Microsoft, and to nobody else', async () => {
    expect((await ada.http('GET', '/api/me')).json).toMatchObject({ teams: { available: true, connected: false }, teamsChoice: 'unset' });
    expect((await ada.http('GET', '/api/teams/status')).json).toMatchObject({ connected: false, choice: 'unset' });
    const dev = await new TestClient(server.base).devLogin('Dev Person');
    expect((await dev.http('GET', '/api/me')).json.teams).toEqual({ available: false, connected: false, consent: 'personal' });
    expect((await dev.http('GET', '/api/teams/connect')).status).toBe(403);
    expect((await new TestClient(server.base).http('POST', '/api/teams/meeting')).status).toBe(401);
  });

  it('asks for sign-in with the plain scopes only', async () => {
    await signIn({ oid: 'oid-c', name: 'Cy' });
    expect(authorizeScope).toBe('openid profile email');
  });

  it('refuses to connect a different Microsoft account', async () => {
    expect(await connectTeams(ada, BEN)).toMatch(/different Microsoft account/);
    // The page reads the code, not the words.
    expect(await connectTeams(ada, BEN)).toMatch(/&code=different_account$/);
    expect((await ada.http('GET', '/api/me')).json.teams.connected).toBe(false);
  });

  it('connects with the Graph scopes and keeps the refresh token encrypted', async () => {
    expect(await connectTeams(ada, ADA)).toBe('http://office.test/?teams=connected&code=connected');
    expect(authorizeScope.split(' ')).toEqual(expect.arrayContaining(['offline_access', 'Presence.Read', 'Presence.ReadWrite', 'Calendars.Read', 'OnlineMeetings.ReadWrite']));
    expect((await ada.http('GET', '/api/me')).json).toMatchObject({ teams: { connected: true }, teamsChoice: 'on' });
    expect((await ada.http('GET', '/api/teams/status')).json).toMatchObject({ connected: true, choice: 'on' });
    const rows = server.db.sql.prepare('SELECT refresh FROM graph_tokens').all() as { refresh: string }[];
    expect(rows).toHaveLength(1);
    expect(rows[0].refresh).not.toContain('rt|');
    expect(Buffer.from(rows[0].refresh, 'base64').toString('latin1')).not.toContain('oid-a');
  });

  it('sets a member to do not disturb while they are in a Teams call, and back afterwards', async () => {
    await ada.connect(); await ben.connect();
    await ada.walkTo(...HALL.at(0, 0)); await ben.walkTo(...HALL.at(10, 0));
    presence.set('oid-a', { availability: 'Busy', activity: 'InACall' });
    await until(() => ben.byName('Ada')?.status === 'busy');
    expect(ben.byName('Ada')!.teams).toBe('In a Teams call');
    expect(ben.byName('Ada')!.teamsNote).toBe('call');
    // Their own do-not-disturb is not written back to Teams as if they had chosen it here.
    await polled();
    expect(written('oid-a', '/setUserPreferredPresence')).toHaveLength(0);
    presence.set('oid-a', { availability: 'Available', activity: 'Available' });
    await until(() => ben.byName('Ada')?.status === 'active');
    expect(ben.byName('Ada')!.teams).toBe('');
    expect(ben.byName('Ada')!.teamsNote).toBe('');
  });

  it('shows away and offline in Teams next to the name without making the member busy', async () => {
    for (const [availability, activity, label, code] of [['Away', 'Away', 'Away in Teams', 'away'], ['BeRightBack', 'BeRightBack', 'Be right back', 'brb'], ['Offline', 'OffWork', 'Offline in Teams', 'offline']]) {
      presence.set('oid-a', { availability, activity });
      await until(() => ben.byName('Ada')?.teams === label);
      // The code a page chooses its words by travels with the old text.
      expect(ben.byName('Ada')!.teamsNote).toBe(code);
      expect(ben.byName('Ada')!.status).not.toBe('busy');
    }
    await polled();
    expect(written('oid-a', '/setUserPreferredPresence')).toHaveLength(0);
    presence.set('oid-a', { availability: 'Available', activity: 'Available' });
    await until(() => ben.byName('Ada')?.teams === '');
  });

  it('shows do not disturb chosen in the office in Teams, and takes it back', async () => {
    setBusy(ada, true);
    await until(() => written('oid-a', '/setUserPreferredPresence').length === 1, 4000);
    expect(written('oid-a', '/setUserPreferredPresence')[0]).toMatchObject({ method: 'POST', path: '/users/oid-a/presence/setUserPreferredPresence', body: { availability: 'DoNotDisturb' } });
    // Teams now echoes what the office wrote. That must not come back as a Teams state.
    presence.set('oid-a', { availability: 'DoNotDisturb', activity: 'DoNotDisturb' });
    await polled();
    expect(server.runtime.member(ada.memberId)!.teams).toBe('');
    expect(ada.me.teams).toBe('');
    setBusy(ada, false);
    presence.set('oid-a', { availability: 'Available', activity: 'Available' });
    await until(() => written('oid-a', '/clearUserPreferredPresence').length === 1, 4000);
    expect(ada.me.status).toBe('active');
  });

  it('shows "be right back" chosen in the office in Teams, swaps it with do not disturb, and takes it back when the member walks', async () => {
    const preferred = () => written('oid-a', '/setUserPreferredPresence').length, cleared = () => written('oid-a', '/clearUserPreferredPresence').length;
    const [set0, clear0] = [preferred(), cleared()];
    setBrb(ada, true);
    await until(() => preferred() === set0 + 1, 4000);
    expect(written('oid-a', '/setUserPreferredPresence').at(-1)).toMatchObject({ method: 'POST', path: '/users/oid-a/presence/setUserPreferredPresence', body: { availability: 'BeRightBack', activity: 'BeRightBack', expirationDuration: 'PT1H' } });
    await until(() => ben.byName('Ada')?.status === 'brb');
    // Teams echoes it: that is no Teams note, and does not turn into anything else here.
    presence.set('oid-a', { availability: 'BeRightBack', activity: 'BeRightBack' });
    await polled();
    expect(server.runtime.member(ada.memberId)!.teamsNote).toBe('');
    expect(server.runtime.member(ada.memberId)!.status).toBe('brb');
    // Do not disturb replaces it as the preferred presence, without clearing in between, and back again.
    setBusy(ada, true);
    await until(() => preferred() === set0 + 2, 4000);
    expect(written('oid-a', '/setUserPreferredPresence').at(-1)!.body).toMatchObject({ availability: 'DoNotDisturb' });
    setBrb(ada, true);
    await until(() => preferred() === set0 + 3, 4000);
    expect(written('oid-a', '/setUserPreferredPresence').at(-1)!.body).toMatchObject({ availability: 'BeRightBack' });
    expect(cleared()).toBe(clear0);
    // A step: back, here and in Teams.
    await ada.result(ada.step(0));
    expect(ada.me.status).toBe('active');
    await until(() => cleared() === clear0 + 1, 4000);
    presence.set('oid-a', { availability: 'Available', activity: 'Available' });
    await ada.result(ada.step(3));
    expect([ada.me.x, ada.me.y]).toEqual(HALL.at(0, 0));
  });

  it('shows "Bin konzentriert" as Busy in Teams, keeps it through the echo, and takes it back when ended; walking does not end it', async () => {
    const preferred = () => written('oid-a', '/setUserPreferredPresence').length, cleared = () => written('oid-a', '/clearUserPreferredPresence').length;
    const [set0, clear0] = [preferred(), cleared()];
    setFocus(ada, true);
    await until(() => preferred() === set0 + 1, 4000);
    expect(written('oid-a', '/setUserPreferredPresence').at(-1)!.body).toEqual({ availability: 'Busy', activity: 'Busy', expirationDuration: 'PT1H' });
    // Teams echoes Busy: that is not do not disturb here.
    presence.set('oid-a', { availability: 'Busy', activity: 'Busy' });
    await polled();
    expect(server.runtime.member(ada.memberId)!.status).toBe('focus');
    await ada.result(ada.step(0));
    expect(ada.me.status).toBe('focus');
    setFocus(ada, false);
    await until(() => cleared() === clear0 + 1, 4000);
    presence.set('oid-a', { availability: 'Available', activity: 'Available' });
    await ada.result(ada.step(3));
    expect([ada.me.x, ada.me.y]).toEqual(HALL.at(0, 0));
  });

  it('shows a conversation in the office as a call in Teams, for the one who connected Teams', async () => {
    await ben.walkTo(...HALL.at(1, 0));
    await until(() => written('oid-a', '/setPresence').length === 1, 4000);
    expect(written('oid-a', '/setPresence')[0].body).toMatchObject({ sessionId: CLIENT, availability: 'Busy', activity: 'InACall' });
    expect(calls.filter(c => c.oid === 'oid-b')).toHaveLength(0);
  });

  it('creates one Teams meeting per conversation and hands everyone the same link', async () => {
    const group = server.runtime.groupOf(ada.memberId)!;
    expect(group).toMatchObject({ meeting: false, roomId: null });
    // Ben has not connected Teams and nobody created a meeting yet.
    expect(await ben.http('POST', '/api/teams/meeting')).toMatchObject({ status: 409, json: { code: 'connect_required' } });
    // The meeting is named at Microsoft in the language its organiser chose for the office.
    expect((await ada.http('POST', '/api/me/settings', { lang: 'de' })).json).toEqual({ ok: true, lang: 'de' });
    const first = await ada.http('POST', '/api/teams/meeting');
    expect((await ada.http('POST', '/api/me/settings', { lang: null })).json).toEqual({ ok: true, lang: null });
    expect(first.json).toEqual({ url: 'https://teams.example.test/l/meeting-1', scope: 'group', id: group.id, created: true });
    // Said out loud, not left to what the organiser has set for themselves: no attendance report,
    // no recording by itself, and only people of the organisation walk past the lobby.
    expect(meetingBodies.get('mid-1')).toMatchObject({ subject: 'Gespräch in Hallway', allowAttendanceReport: false, recordAutomatically: false, lobbyBypassSettings: { scope: 'organization' } });
    await until(() => ben.events.some(e => e.kind === 'meeting'));
    // The others hear that there is a meeting, and everyone sees it on the group. The link is asked for.
    expect(ben.events.find(e => e.kind === 'meeting')).toEqual({ kind: 'meeting', from: ada.memberId, scope: 'group', id: group.id });
    await until(() => ben.mirror.confirmed.get('group', group.id)?.meeting === true);
    expect((await ben.http('POST', '/api/teams/meeting')).json).toEqual({ url: first.json.url, scope: 'group', id: group.id, created: false });
    expect((await ada.http('POST', '/api/teams/meeting')).json.created).toBe(false);
    expect(meetings).toBe(1);
    // Nothing all clients receive carries the link.
    expect(JSON.stringify([...ben.mirror.confirmed.tables].map(([type, table]) => [type, [...table.values()]]))).not.toContain('teams.example.test');
    expect(JSON.stringify(ben.events)).not.toContain('teams.example.test');
  });

  it('gives a guest who stands in the group the same link, and nobody who does not', async () => {
    const invite = (await ada.http('POST', '/api/invites', {})).json.url as string;
    const guest = new TestClient(server.base);
    expect((await guest.http('POST', '/api/invites/accept', { token: new URL(invite).searchParams.get('invite'), name: 'Gus' })).status).toBe(200);
    await guest.connect();
    // Not let in yet: not in the office.
    expect(await guest.http('POST', '/api/teams/meeting')).toMatchObject({ status: 403, json: { code: 'not_admitted' } });
    await ada.result(ada.act('guest.admit', { memberId: guest.memberId }));
    await until(() => !guest.me.waiting);
    expect(await guest.http('POST', '/api/teams/meeting')).toMatchObject({ status: 409, json: { code: 'nobody_here' } });
    await guest.walkTo(...HALL.at(0, 1));
    await until(() => server.runtime.groupOf(guest.memberId)?.id === server.runtime.groupOf(ada.memberId)!.id);
    expect((await guest.http('POST', '/api/teams/meeting')).json).toMatchObject({ url: 'https://teams.example.test/l/meeting-1', scope: 'group', created: false });
    // A guest sees that the group has a meeting, as everyone does.
    expect(guest.mirror.confirmed.get('group', server.runtime.groupOf(ada.memberId)!.id)?.meeting).toBe(true);
    await guest.walkTo(...HALL.at(6, 1));
    await until(() => !server.runtime.groupOf(guest.memberId));
    expect(await guest.http('POST', '/api/teams/meeting')).toMatchObject({ status: 409, json: { code: 'nobody_here' } });
    guest.close();
  });

  it('ends the call in Teams when the conversation ends, and keeps the meeting five minutes for the same people', async () => {
    const before = server.runtime.groupOf(ada.memberId)!.id;
    await ben.walkTo(...HALL.at(10, 0));
    await until(() => written('oid-a', '/clearPresence').length === 1, 4000);
    expect(await ada.http('POST', '/api/teams/meeting')).toMatchObject({ status: 409, json: { code: 'nobody_here' } });
    // People shift about while they talk. Standing together again is a new group, and the same meeting.
    await ben.walkTo(...HALL.at(1, 0));
    await until(() => !!server.runtime.groupOf(ada.memberId));
    const again = server.runtime.groupOf(ada.memberId)!;
    expect(again.id).not.toBe(before);
    await until(() => ben.mirror.confirmed.get('group', again.id)?.meeting === true);
    expect((await ben.http('POST', '/api/teams/meeting')).json).toEqual({ url: 'https://teams.example.test/l/meeting-1', scope: 'group', id: again.id, created: false });
    expect(meetings).toBe(1);
    expect(deletedMeetings).toEqual([]);
    // Apart for longer than five minutes, the meeting is over for the office: it forgets the link.
    // It does not delete the meeting at Microsoft. This office is not told who is inside its
    // meetings, and the two may still be talking in that call.
    await ben.walkTo(...HALL.at(10, 0));
    await until(() => !server.runtime.groupOf(ada.memberId));
    const teams = server.teams as any;
    teams.expireGroupMeetings(Date.now() + GROUP_GRACE_MS - 1000);
    expect(teams.groupMeetings.size).toBe(1);
    const kept = logged.filter(l => l.audit === 'teams.meeting.kept').length;
    teams.expireGroupMeetings(Date.now() + GROUP_GRACE_MS + 1000);
    expect(teams.groupMeetings.size).toBe(0);
    await idle();
    expect(deletedMeetings).toEqual([]);
    expect(logged.filter(l => l.audit === 'teams.meeting.kept').slice(kept)).toMatchObject([{ place: 'group', reason: expect.stringMatching(/not told who is inside.*stays at Microsoft/) }]);
    await ben.walkTo(...HALL.at(1, 0));
    await until(() => !!server.runtime.groupOf(ada.memberId));
    expect(server.runtime.groupOf(ada.memberId)!.meeting).toBe(false);
    expect(await ben.http('POST', '/api/teams/meeting')).toMatchObject({ status: 409, json: { code: 'connect_required' } });
    await ben.walkTo(...HALL.at(10, 0));
    await until(() => !server.runtime.groupOf(ada.memberId));
  });

  it("returns today's calendar without cancelled events and without unsafe links", async () => {
    const from = '2026-12-21T00:00:00.000Z', to = '2026-12-22T00:00:00.000Z';
    const r = await ada.http('GET', `/api/teams/calendar?from=${from}&to=${to}`);
    expect(r.json.events).toEqual([
      { subject: 'Daily', start: '2026-12-21T08:00:00Z', end: '2026-12-21T08:15:00Z', allDay: false, joinUrl: 'https://teams.example.test/l/daily', location: 'Teams', roomAreaId: null },
      { subject: 'Odd link', start: '2026-12-21T11:00:00Z', end: '2026-12-21T12:00:00Z', allDay: false, joinUrl: null, location: '', roomAreaId: null },
    ]);
    expect((await ada.http('GET', `/api/teams/calendar?from=${from}&to=2027-01-05T00:00:00.000Z`)).status).toBe(400);
    expect((await ben.http('GET', `/api/teams/calendar?from=${from}&to=${to}`)).status).toBe(409);
  });

  it('gives everyone in a room the same standing meeting, under the old address too', async () => {
    const before = meetings;
    // Alone on the open floor there is nothing to join.
    expect(await ada.http('POST', '/api/teams/zone')).toMatchObject({ status: 409, json: { code: 'nobody_here' } });
    await ben.walkTo(...WILLOW.at(0, 0)); await ada.walkTo(...WILLOW.at(2, 0));
    const room = server.runtime.placeOf(ada.memberId)! as { scope: 'room'; id: number };
    expect(room).toMatchObject({ scope: 'room', name: 'Willow', key: `room:${room.id}` });
    expect(ada.mirror.confirmed.get('space', 'main')!.meetingRooms).toEqual([]);
    // Ben has not connected Teams and nobody opened the meeting yet.
    expect(await ben.http('POST', '/api/teams/meeting')).toMatchObject({ status: 409, json: { code: 'connect_required' } });
    const [a, b] = await Promise.all([ada.http('POST', '/api/teams/meeting'), ada.http('POST', '/api/teams/zone')]);
    expect(a.json).toMatchObject({ scope: 'room', id: room.id, zone: 'Willow' });
    expect(a.json.url).toBe(b.json.url);
    expect(meetings).toBe(before + 1);
    expect((await ben.http('POST', '/api/teams/zone')).json).toEqual({ url: a.json.url, scope: 'room', id: room.id, created: false, zone: 'Willow' });
    // Everyone can see that the room has a meeting: on the space, and on the group of the people in it.
    await until(() => ben.mirror.confirmed.get('space', 'main')!.meetingRooms.includes(room.id));
    expect(ben.mirror.confirmed.get('group', server.runtime.groupOf(ben.memberId)!.id)).toMatchObject({ roomId: room.id, meeting: true });
  });

  it('has a standing meeting in every walled room, also for someone alone in it', async () => {
    const before = meetings;
    await ada.walkTo(...ZELKOVA.at(0, 0));
    const room = server.runtime.placeOf(ada.memberId)! as { scope: 'room'; id: number };
    expect(room).toMatchObject({ scope: 'room', name: 'Zelkova' });
    expect(server.runtime.groupOf(ada.memberId)).toBeUndefined();
    const first = await ada.http('POST', '/api/teams/meeting');
    expect(first.json).toMatchObject({ scope: 'room', id: room.id, created: true });
    expect(meetingBodies.get(meetingIdOf(first.json.url))).toMatchObject({ subject: 'Zelkova (Hallway)', allowAttendanceReport: false, recordAutomatically: false, lobbyBypassSettings: { scope: 'organization' } });
    expect((await ada.http('POST', '/api/teams/meeting')).json).toMatchObject({ url: first.json.url, created: false });
    expect(meetings).toBe(before + 1);
    await until(() => ben.mirror.confirmed.get('space', 'main')!.meetingRooms.includes(room.id));
    await ada.walkTo(...WILLOW.at(2, 0));
  });

  it('disconnects when Microsoft revokes the grant', async () => {
    revoked.add('oid-a');
    // The next look at her presence needs a new token, and Microsoft gives none.
    await polled();
    expect((await ada.http('GET', '/api/me')).json.teams.connected).toBe(false);
    expect(server.db.sql.prepare('SELECT count(*) AS n FROM graph_tokens').get()).toEqual({ n: 0 });
    revoked.delete('oid-a');
    // The meetings of the rooms were Ada's. With her connection their links are gone, for everyone to see.
    expect(roomLinks()).toEqual([]);
    await until(() => ben.mirror.confirmed.get('space', 'main')!.meetingRooms.length === 0);
    // Her open page is told, and nobody else's.
    await until(() => ada.events.some(e => e.kind === 'teams'));
    expect(ada.events.filter(e => e.kind === 'teams')).toEqual([{ kind: 'teams', connected: false }]);
    expect(ben.events.filter(e => e.kind === 'teams')).toEqual([]);
    // The meetings cannot be deleted at Microsoft any more, in her name: the log says so, once per room.
    const failed = logged.filter(l => l.audit === 'teams.meeting.delete_failed');
    expect(failed.map(l => l.reason)).toEqual(Array(2).fill("the organiser's Teams connection is gone, the meeting stays at Microsoft"));
    expect(deletedMeetings).toEqual([]);
    // She still wants Teams connected: that was her choice, and Microsoft ending the grant is not a no.
    expect(choiceInDb('oid-a')).toBe('on');
  });

  it('disconnects on request and forgets the token', async () => {
    expect(await connectTeams(ada, ADA)).toMatch(/teams=connected/);
    expect((await ada.http('POST', '/api/teams/disconnect')).status).toBe(200);
    expect((await ada.http('GET', '/api/me')).json).toMatchObject({ teams: { connected: false }, teamsChoice: 'off' });
    expect(server.db.sql.prepare('SELECT count(*) AS n FROM graph_tokens').get()).toEqual({ n: 0 });
  });

  describe('inside Teams, connecting is asked for', () => {
    const CLEO = { oid: 'oid-c', name: 'Cleo', preferred_username: 'cleo@example.test' };
    const connectEmbedded = async (client: TestClient, claims: Record<string, unknown>) => client.http('POST', '/api/teams/connect-embedded', { token: await teamsToken(claims) });

    it('does not connect someone who opens the office inside Teams', async () => {
      const { body, client } = await trade(CLEO);
      expect(body).toEqual({ ok: true, memberId: expect.any(String), teamsConnected: false, teamsChoice: 'unset', session: { token: expect.any(String), expiresIn: 3600 } });
      await idle();
      expect(exchanges).toEqual([]);
      expect(tokensOf('oid-c')).toBe(0);
      expect((await client.http('GET', '/api/me')).json).toMatchObject({ teams: { available: true, connected: false }, teamsChoice: 'unset' });
    });

    it('connects when they ask for it, with the token Teams gave the page, and remembers the yes', async () => {
      const { client } = await trade(CLEO);
      const token = await teamsToken(CLEO);
      expect((await client.http('POST', '/api/teams/connect-embedded', { token })).json).toEqual({ connected: true });
      expect(onBehalf).toEqual({ assertion: token, scope: 'offline_access Presence.Read Presence.ReadWrite Calendars.Read Calendars.ReadWrite OnlineMeetings.ReadWrite' });
      expect(exchanges).toEqual(['oid-c']);
      expect(choiceInDb('oid-c')).toBe('on');
      expect((await client.http('GET', '/api/teams/status')).json).toMatchObject({ connected: true, choice: 'on' });
      // The next time they open the office the answer says so, and Microsoft is not asked again.
      expect((await trade(CLEO)).body).toMatchObject({ teamsConnected: true, teamsChoice: 'on' });
      expect(exchanges).toHaveLength(1);
    });

    it('takes that token only for the person who is signed in, and only from them', async () => {
      const { client } = await trade(CLEO);
      const other = await connectEmbedded(client, { oid: 'oid-b', name: 'Ben' });
      expect(other).toMatchObject({ status: 400, json: { code: 'different_account' } });
      expect((await client.http('POST', '/api/teams/connect-embedded', { token: 'not-a-token' }))).toMatchObject({ status: 400, json: { code: 'token_rejected' } });
      expect((await connectEmbedded(new TestClient(server.base), CLEO))).toMatchObject({ status: 401, json: { code: 'not_signed_in' } });
      const dev = await new TestClient(server.base).devLogin('Dev Person');
      expect((await connectEmbedded(dev, CLEO))).toMatchObject({ status: 403, json: { code: 'teams_unavailable' } });
      expect(exchanges).toHaveLength(1);
    });

    it('keeps a disconnect: the next time the office is opened inside Teams nothing connects', async () => {
      const { client } = await trade(CLEO);
      expect((await client.http('POST', '/api/teams/disconnect')).status).toBe(200);
      expect(choiceInDb('oid-c')).toBe('off');
      for (let i = 0; i < 3; i++) expect((await trade(CLEO)).body).toMatchObject({ teamsConnected: false, teamsChoice: 'off' });
      await idle();
      expect(exchanges).toHaveLength(1);
      expect(tokensOf('oid-c')).toBe(0);
    });

    it('keeps a "no, thanks" the same way, and ends a connection that was there', async () => {
      const dana = { oid: 'oid-d', name: 'Dana', preferred_username: 'dana@example.test' };
      const { client } = await trade(dana);
      expect((await client.http('POST', '/api/teams/decline')).json).toEqual({ choice: 'off' });
      expect((await trade(dana)).body).toMatchObject({ teamsConnected: false, teamsChoice: 'off' });
      // Saying yes later is possible, and a no after that disconnects.
      expect((await connectEmbedded(client, dana)).json).toEqual({ connected: true });
      expect(tokensOf('oid-d')).toBe(1);
      expect((await client.http('POST', '/api/teams/decline')).json).toEqual({ choice: 'off' });
      expect(tokensOf('oid-d')).toBe(0);
      expect((await client.http('GET', '/api/teams/status')).json).toMatchObject({ connected: false, choice: 'off' });
      await idle();
      expect(exchanges.filter(o => o === 'oid-d')).toHaveLength(1);
    });

    it('says when the organisation has not agreed, or Microsoft does not answer, and stores no yes', async () => {
      const eve = { oid: 'oid-e', name: 'Eve', preferred_username: 'eve@example.test' };
      const { client } = await trade(eve);
      exchangeAnswer = 'no consent';
      expect(await connectEmbedded(client, eve)).toMatchObject({ status: 409, json: { code: 'consent_required', error: expect.any(String) } });
      exchangeAnswer = 'broken';
      expect(await connectEmbedded(client, eve)).toMatchObject({ status: 502, json: { code: 'teams_unavailable' } });
      exchangeAnswer = 'ok';
      expect(choiceInDb('oid-e')).toBe('unset');
      expect(tokensOf('oid-e')).toBe(0);
    });

    it('takes up a connection that was asked for and got lost, without making the sign-in wait', async () => {
      const { client } = await trade(CLEO);
      expect((await connectEmbedded(client, CLEO)).json).toEqual({ connected: true });
      // Microsoft ends the grant. The yes stays.
      revoked.add('oid-c');
      await client.connect();
      await until(() => tokensOf('oid-c') === 0, 6000);
      revoked.delete('oid-c');
      client.close();
      const before = exchanges.length;
      exchangeDelay = 400;
      const started = Date.now();
      const again = await trade(CLEO);
      expect(Date.now() - started).toBeLessThan(300);
      expect(again.body).toMatchObject({ teamsConnected: false, teamsChoice: 'on' });
      exchangeDelay = 0;
      await until(() => tokensOf('oid-c') === 1);
      expect(exchanges).toHaveLength(before + 1);
      expect((await trade(CLEO)).body).toMatchObject({ teamsConnected: true, teamsChoice: 'on' });
    });

    it('does not ask Microsoft at every sign-in once it said that consent is missing', async () => {
      const { client } = await trade(CLEO);
      revoked.add('oid-c');
      await client.connect();
      await until(() => tokensOf('oid-c') === 0, 6000);
      revoked.delete('oid-c');
      client.close();
      exchangeAnswer = 'no consent';
      const before = exchanges.length;
      for (let i = 0; i < 4; i++) { expect((await trade(CLEO)).body).toMatchObject({ teamsConnected: false, teamsChoice: 'on' }); await idle(); }
      expect(exchanges).toHaveLength(before + 1);
      // Asking by hand always asks Microsoft, and a yes there ends the pause.
      expect((await connectEmbedded(client, CLEO)).status).toBe(409);
      exchangeAnswer = 'ok';
      expect((await connectEmbedded(client, CLEO)).json).toEqual({ connected: true });
      expect(exchanges).toHaveLength(before + 3);
    });
  });

  it('does nothing about who is inside a meeting unless that is switched on', async () => {
    expect((await ada.http('GET', '/api/me')).json.meetingEvents).toBe(false);
    expect(server.teams!.events).toBeNull();
    expect(calls.filter(c => c.path.startsWith('/subscriptions'))).toEqual([]);
    expect(appTokenScopes).toEqual([]);
    for (const kind of ['notifications', 'lifecycle']) {
      expect((await fetch(`${server.base}/api/graph/${kind}?validationToken=hello`, { method: 'POST' })).status).toBe(404);
      expect((await fetch(`${server.base}/api/graph/${kind}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"value":[]}' })).status).toBe(404);
    }
    expect((server.db.sql.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name = 'graph_subscriptions'").get() as any).n).toBe(0);
    expect(ben.mirror.members().every(m => m.inMeeting === null)).toBe(true);
  });

  it('notes in the log who connected and disconnected Teams and who created a meeting, without links or tokens', async () => {
    const audits = (action: string) => logged.filter(l => l.audit === action);
    const adaUser = (server.db.sql.prepare("SELECT id FROM users WHERE subject = 'oid-a'").get() as any).id;
    expect(audits('signin').filter(l => l.method === 'entra').length).toBeGreaterThanOrEqual(3);
    expect(audits('signin').some(l => l.method === 'teams')).toBe(true);
    expect(audits('teams.connect').filter(l => l.userId === adaUser && l.why === 'asked for in the settings')).toHaveLength(2);
    expect(audits('teams.connect').some(l => l.why === 'asked for inside Teams')).toBe(true);
    expect(audits('teams.connect').some(l => l.why === 'again, on behalf of the user, inside Teams')).toBe(true);
    expect(audits('teams.disconnect').filter(l => l.userId === adaUser).map(l => l.why)).toEqual(['Microsoft revoked the grant', 'asked for in the settings']);
    expect(audits('teams.disconnect').some(l => l.why === 'declined')).toBe(true);
    expect(audits('meeting.create').map(l => [l.memberId, l.where])).toEqual([[ada.memberId, 'conversation'], [ada.memberId, 'room Willow'], [ada.memberId, 'room Zelkova']]);
    for (const secret of ['teams.example.test/l/', 'rt|', 'at|', 'eyJ']) expect(log).not.toContain(secret);
    // The table owners read keeps what someone asked for. What only says that a person was here
    // and when is not in it: no sign-in, no meeting opened to talk, no connection the office made by itself.
    expect(server.db.sql.prepare("SELECT DISTINCT action FROM audit WHERE action IN ('signin', 'signin.refused', 'signout', 'meeting.create', 'export')").all()).toEqual([]);
    const kept = (server.db.sql.prepare("SELECT detail FROM audit WHERE action = 'teams.connect'").all() as { detail: string }[]).map(r => JSON.parse(r.detail).why);
    expect(kept.length).toBeGreaterThanOrEqual(3);
    expect(kept.every(why => /^asked for/.test(why))).toBe(true);
    // A disconnect is in the table when the person asked for it or said no. One that happened to them
    // (Microsoft revoked the grant) is in the log of the operator only.
    const ended = (server.db.sql.prepare("SELECT detail FROM audit WHERE action = 'teams.disconnect'").all() as { detail: string }[]).map(r => JSON.parse(r.detail).why);
    expect(ended.length).toBeGreaterThanOrEqual(2);
    expect(ended.every(why => /^(asked for|declined)/.test(why)), ended.join(' | ')).toBe(true);
    expect(audits('teams.disconnect').some(l => l.why === 'Microsoft revoked the grant')).toBe(true);
  });
});

describe('be right back and a conversation, in Teams', () => {
  const DORA = { oid: 'oid-dora', name: 'Dora', preferred_username: 'dora@example.test' };
  let dora: TestClient, emil: TestClient;
  beforeAll(async () => {
    dora = await signIn(DORA);
    emil = await signIn({ oid: 'oid-emil', name: 'Emil', preferred_username: 'emil@example.test' });
    await connectTeams(dora, DORA);
    await dora.connect(); await emil.connect();
    // The far end of the team hall, away from Ada and Ben. They walk there at the same time.
    await Promise.all([dora.walkTo(...HALL.at(19, 2)), emil.walkTo(...HALL.at(20, 2))]);
    await until(() => written('oid-dora', '/setPresence').length === 1, 8000);
  });
  afterAll(() => { dora.ws?.close(); emil.ws?.close(); });

  it('leaving a conversation for "be right back" ends the call in Teams before it sets BeRightBack, and renews only what is still wanted', async () => {
    const n = (suffix: string) => written('oid-dora', suffix).length;
    const [clear0, pref0, call0] = [n('/clearPresence'), n('/setUserPreferredPresence'), n('/setPresence')];
    setBrb(dora, true);
    await until(() => n('/setUserPreferredPresence') === pref0 + 1, 4000);
    expect(n('/clearPresence')).toBe(clear0 + 1);
    const order = calls.filter(c => c.oid === 'oid-dora').map(c => c.path.split('/').at(-1));
    expect(order.lastIndexOf('clearPresence')).toBeLessThan(order.lastIndexOf('setUserPreferredPresence'));
    expect(written('oid-dora', '/setUserPreferredPresence').at(-1)!.body).toMatchObject({ availability: 'BeRightBack' });
    // The timer of renewals: written again while it holds (once the office counts it as set).
    await until(() => server.teams!.lastApplied(dora.memberId) === 'brb', 4000);
    server.teams!.renew('brb');
    await until(() => n('/setUserPreferredPresence') === pref0 + 2, 4000);
    await idle();
    // A renewal queued for what no longer holds renews nothing.
    (server.teams as any).enqueue(dora.memberId, 'dnd', true);
    server.teams!.renew('call');
    await new Promise(r => setTimeout(r, 300));
    expect(n('/setUserPreferredPresence')).toBe(pref0 + 2);
    expect(n('/setPresence')).toBe(call0);
    // Back: the conversation forms again, and with it the call in Teams.
    setBrb(dora, false);
    await until(() => n('/setPresence') === call0 + 1, 8000);
    expect(server.runtime.groupOf(dora.memberId)?.memberIds).toContain(emil.memberId);
  });
});

describe('the meeting link of a room', () => {
  const ADA = { oid: 'oid-a', name: 'Ada', preferred_username: 'ada@example.test' };
  let ada: TestClient, ben: TestClient, zone = 0;
  const age = (hours: number) => {
    for (const l of roomLinks()) server.db.setSetting(l.key, JSON.stringify({ url: l.url, at: Date.now() - hours * 3600000, by: l.by, meeting: l.meeting }));
    // Nor was it handed to anyone in the last minutes (HELD_MS).
    (server.teams as any).handedAt.clear();
  };
  const ask = async (c: TestClient) => (await c.http('POST', '/api/teams/zone'));

  beforeAll(async () => {
    // Ada is owner (OWNER_EMAILS) and connects Teams. Ben does not.
    ada = await signIn(ADA);
    ben = await signIn({ oid: 'oid-b', name: 'Ben', preferred_username: 'ben@example.test' });
    expect(await connectTeams(ada, ADA)).toMatch(/teams=connected/);
    await ada.connect(); await ben.connect();
    await ben.walkTo(...WILLOW.at(0, 0)); await ada.walkTo(...WILLOW.at(2, 0));
    zone = server.runtime.placeOf(ada.memberId)!.id as number;
  });
  afterAll(() => { ada.ws?.close(); ben.ws?.close(); });

  it('is the same for everyone during a day, and notes who opened the meeting', async () => {
    const first = await ask(ada);
    expect(first.json).toMatchObject({ created: true, zone: 'Willow' });
    expect((await ask(ben)).json).toEqual({ url: first.json.url, scope: 'room', id: zone, created: false, zone: 'Willow' });
    age(23);
    expect((await ask(ben)).json.url).toBe(first.json.url);
    const adaUser = (server.db.sql.prepare("SELECT id FROM users WHERE subject = 'oid-a'").get() as any).id;
    // With the id of the meeting at Microsoft, to delete it there when the link is dropped.
    expect(roomLinks()).toEqual([{ key: `teams.meeting.room.${zone}`, url: first.json.url, at: expect.any(Number), by: adaUser, meeting: meetingIdOf(first.json.url) }]);
  });

  it('is not swapped after a day while someone who was given it still stands in the room', async () => {
    const url = roomLinks()[0].url;
    age(25);
    expect((await ask(ben)).json).toEqual({ url, scope: 'room', id: zone, created: false, zone: 'Willow' });
    expect((await ask(ada)).json).toEqual({ url, scope: 'room', id: zone, created: false, zone: 'Willow' });
  });

  it('is replaced after a day once they have left', async () => {
    const old = roomLinks()[0].url;
    await ada.walkTo(...HALL.at(0, 0));
    // Ben is alone with a link from yesterday, and nobody was handed it in the last minutes. He has not connected Teams, so nobody can open a new meeting yet.
    (server.teams as any).handedAt.clear();
    expect((await ask(ben)).status).toBe(409);
    expect(roomLinks()).toEqual([]);
    // The office forgot the link. The meeting behind it stays at Microsoft: without word from
    // Microsoft about who is inside, nobody can say that it is empty, and the log says that it was kept.
    await idle();
    expect(wasDeleted(old)).toBe(false);
    expect(logged.filter(l => l.audit === 'teams.meeting.kept').at(-1)).toMatchObject({ place: `room:${zone}`, reason: expect.stringMatching(/stays at Microsoft/) });
    await ada.walkTo(...WILLOW.at(2, 0));
    const fresh = await ask(ada);
    expect(fresh.json.created).toBe(true);
    expect(fresh.json.url).not.toBe(old);
    expect((await ask(ben)).json.url).toBe(fresh.json.url);
  });

  it('stays while anyone else stands in the room, when the server no longer knows who was given it', async () => {
    const url = roomLinks()[0].url;
    age(48);
    // As after a restart.
    (server.teams as any).handed.clear();
    expect((await ask(ben)).json.url).toBe(url);
    await ada.walkTo(...HALL.at(0, 0));
    (server.teams as any).handed.clear();
    (server.teams as any).handedAt.clear();
    expect((await ask(ben)).status).toBe(409);
    await ada.walkTo(...WILLOW.at(2, 0));
  });

  it('can be reset by an owner, and by nobody else', async () => {
    const first = (await ask(ada)).json.url;
    expect((await ben.http('POST', '/api/teams/zone/reset', { areaId: zone })).status).toBe(403);
    expect((await new TestClient(server.base).http('POST', '/api/teams/zone/reset', { areaId: zone }))).toMatchObject({ status: 401, json: { code: 'not_signed_in' } });
    expect((await ada.http('POST', '/api/teams/zone/reset', { areaId: 987654 })).status).toBe(400);
    expect((await ada.http('POST', '/api/teams/zone/reset', {})).status).toBe(400);
    expect(roomLinks()).toHaveLength(1);
    expect((await ada.http('POST', '/api/teams/zone/reset', { areaId: zone })).json).toEqual({ ok: true, cleared: true });
    expect(roomLinks()).toEqual([]);
    await until(() => wasDeleted(first));
    expect((await ada.http('POST', '/api/teams/zone/reset', { areaId: zone })).json).toEqual({ ok: true, cleared: false });
    expect((await ask(ben)).status).toBe(409);
    const next = await ask(ada);
    expect(next.json.created).toBe(true);
    expect(next.json.url).not.toBe(first);
    expect(logged.filter(l => l.audit === 'meeting.reset').map(l => [l.memberId, l.areaId, l.cleared])).toEqual([[ada.memberId, zone, true], [ada.memberId, zone, false]]);
  });

  it('is gone when the one who opened the meeting disconnects Teams', async () => {
    expect(roomLinks()).toHaveLength(1);
    const url = roomLinks()[0].url;
    expect((await ada.http('POST', '/api/teams/disconnect')).status).toBe(200);
    expect(roomLinks()).toEqual([]);
    // Deleted at Microsoft with the last token the office had for her, before it forgot the connection.
    await until(() => wasDeleted(url));
    expect((await ask(ben)).status).toBe(409);
  });

  it('is gone when the one who opened the meeting is removed from the office', async () => {
    expect(await connectTeams(ada, ADA)).toMatch(/teams=connected/);
    expect((await ask(ada)).json.created).toBe(true);
    const adaUser = roomLinks()[0].by;
    expect(server.db.sql.prepare('SELECT count(*) AS n FROM graph_tokens WHERE user_id = ?').get(adaUser)).toEqual({ n: 1 });
    const url = roomLinks()[0].url, failures = logged.filter(l => l.audit === 'teams.meeting.delete_failed').length;
    server.runtime.kick(ada.memberId);
    expect(roomLinks()).toEqual([]);
    // Her account is gone and with it the way to act for her: the meeting stays at Microsoft, and the log says so.
    await until(() => logged.filter(l => l.audit === 'teams.meeting.delete_failed').length === failures + 1);
    expect(logged.filter(l => l.audit === 'teams.meeting.delete_failed').at(-1)).toMatchObject({ place: `room:${zone}`, reason: "the organiser's Teams connection is gone, the meeting stays at Microsoft" });
    expect(wasDeleted(url)).toBe(false);
    expect(server.db.sql.prepare('SELECT count(*) AS n FROM graph_tokens WHERE user_id = ?').get(adaUser)).toEqual({ n: 0 });
    expect(server.teams!.isConnected(adaUser)).toBe(false);
    expect((await ask(ben)).status).toBe(409);
  });
});

describe('who is given the link, and what the office says when it is not', () => {
  const FAY = { oid: 'oid-f', name: 'Fay', preferred_username: 'fay@example.test' };
  const GIL = { oid: 'oid-g', name: 'Gil', preferred_username: 'gil@example.test' };
  const HAL = { oid: 'oid-h', name: 'Hal', preferred_username: 'hal@example.test' };
  const ZONE = 900;
  let first: typeof server, quiet: typeof server;
  let fay: TestClient, gil: TestClient, hal: TestClient;
  const lines: any[] = [];
  let text = '';
  const audits = (action: string) => lines.filter(l => l.audit === action);
  const ask = (c: TestClient) => c.http('POST', '/api/teams/meeting');
  const teamsEvents = (c: TestClient) => c.events.filter(e => e.kind === 'teams');
  const connected = async (c: TestClient) => (await c.http('GET', '/api/me')).json.teams.connected as boolean;
  const flag = (c: TestClient) => quiet.runtime.groupOf(c.memberId)?.meeting;
  /** Throws the link of a room away, so that the next request asks Microsoft for a new meeting. */
  const reset = async (areaId: number) => {
    const gone = deletedMeetings.length;
    const res = await fay.http('POST', '/api/teams/zone/reset', { areaId });
    expect(res.status).toBe(200);
    // The meeting behind the link is deleted at Microsoft without anyone waiting. Here it is waited for,
    // so that what a test does to the connection next meets no request that is still under way.
    if (res.json.cleared) await until(() => deletedMeetings.length > gone);
  };
  /**
   * Fay connects Teams (again). Connecting starts a look at her presence that nobody waits for:
   * the tests that follow are about what a request of hers finds out, so that look has to be over.
   */
  const connectFay = async () => {
    expect(await connectTeams(fay, FAY)).toMatch(/teams=connected/);
    await (quiet.teams as any).polling;
    if (fay.ws) await until(() => teamsEvents(fay).at(-1)?.connected === true);
  };
  /** Sends something to a client that arrives after everything sent before it. */
  const caughtUp = async (c: TestClient) => {
    const waves = c.events.filter(e => e.kind === 'wave').length;
    const from = c === fay ? gil : fay;
    await from.result(from.act('social.wave', { memberId: c.memberId }));
    await until(() => c.events.filter(e => e.kind === 'wave').length > waves);
  };

  beforeAll(async () => {
    first = server;
    // The floor plan of the office, with one meeting zone without walls on the open floor added.
    const layout = JSON.parse(readFileSync(first.config.layoutPath, 'utf8'));
    layout.areas.push({ id: ZONE, kind: 'open', label: 'zone', name: 'Standup corner', teams: true, x: HALL.x - 2, y: HALL.y - 2, w: 5, h: 4, parent: 9 });
    const layoutPath = joinPath(mkdtempSync(joinPath(tmpdir(), 'vo-layout-')), 'layout.json');
    writeFileSync(layoutPath, JSON.stringify(layout));
    server = quiet = await startServer({
      devLogin: true, publicUrl: 'http://office.test', teamsApp: true, ownerEmails: ['fay@example.test'], layoutPath,
      rateLimits: { ...DEFAULT_RATE_LIMITS, meeting: 1000 },
      entra: { tenantId: TENANT, clientId: CLIENT, clientSecret: 'secret', issuer },
      // No polling by the clock: what the office learns about a connection here, it learns from the request at hand.
      teams: { graphUrl, pollMs: 3600000 },
      log: true, logStream: { write: (line: string) => { text += line; lines.push(JSON.parse(line)); } },
    });
    fay = await signIn(FAY); gil = await signIn(GIL); hal = await signIn(HAL);
    await connectFay();
    await fay.connect(); await gil.connect(); await hal.connect();
  });
  afterAll(async () => {
    for (const c of [fay, gil, hal]) c.ws?.close();
    await quiet.close();
    server = first;
  });

  it('flags a meeting on a group by the same rule that hands the link out, also in a meeting zone without walls', async () => {
    // Just below the zone, on the open floor: a conversation with a meeting of its own.
    await fay.walkTo(...HALL.at(0, 2)); await gil.walkTo(...HALL.at(1, 2));
    await until(() => !!quiet.runtime.groupOf(fay.memberId));
    const group = quiet.runtime.groupOf(fay.memberId)!;
    expect(quiet.runtime.placeOf(fay.memberId)).toMatchObject({ scope: 'group', id: group.id });
    const own = (await ask(fay)).json;
    expect(own).toMatchObject({ scope: 'group', id: group.id, created: true });
    expect(flag(gil)).toBe(true);
    // They step into the zone, one after the other, and stay the same conversation.
    await fay.walk([3]); await gil.walk([3]);
    await until(() => quiet.runtime.placeOf(gil.memberId)?.key === `room:${ZONE}`);
    expect(quiet.runtime.groupOf(fay.memberId)).toMatchObject({ id: group.id, roomId: null });
    expect(quiet.runtime.placeOf(fay.memberId)).toMatchObject({ scope: 'room', id: ZONE, name: 'Standup corner' });
    // Here they are offered the meeting of the zone, which nobody has started. The flag says the same.
    await until(() => flag(gil) === false);
    expect(await ask(gil)).toMatchObject({ status: 409, json: { code: 'connect_required' } });
    const zone = (await ask(fay)).json;
    expect(zone).toMatchObject({ scope: 'room', id: ZONE, zone: 'Standup corner', created: true });
    expect(zone.url).not.toBe(own.url);
    await until(() => gil.mirror.confirmed.get('group', group.id)?.meeting === true);
    expect((await ask(gil)).json).toMatchObject({ url: zone.url, created: false });
    // The conversation's own meeting leads nowhere in here. It waits its five minutes and is forgotten.
    // At Microsoft it stays: nobody here knows whether someone still sits in it.
    const teams = quiet.teams as any;
    expect([...teams.groupMeetings.values()]).toMatchObject([{ url: own.url, groupId: null }]);
    teams.expireGroupMeetings(Date.now() + GROUP_GRACE_MS + 1000);
    expect(teams.groupMeetings.size).toBe(0);
    await idle();
    expect(wasDeleted(own.url)).toBe(false);
    expect(flag(gil)).toBe(true);
    await reset(ZONE);
  });

  it('keeps the meeting of a room to a locked conversation in it', async () => {
    // Fay and Gil talk in the Zelkova and lock their conversation.
    await fay.walkTo(...ZELKOVA.at(0, 0)); await gil.walkTo(...ZELKOVA.at(1, 0));
    await until(() => quiet.runtime.groupOf(fay.memberId)?.memberIds.length === 2);
    const library = quiet.runtime.placeOf(fay.memberId)! as { scope: 'room'; id: number; key: string };
    expect(library).toMatchObject({ scope: 'room', name: 'Zelkova' });
    expect((await fay.result(fay.act('group.lock')))[0]).toBe(true);
    // Hal walks in. He stands in the room, and is not part of the conversation.
    await hal.walkTo(...ZELKOVA.at(0, 1));
    expect(quiet.runtime.placeOf(hal.memberId)).toMatchObject({ key: library.key });
    expect(quiet.runtime.groupOf(hal.memberId)).toBeUndefined();
    expect(quiet.runtime.lockedOut(hal.memberId)).toBe(quiet.runtime.groupOf(fay.memberId)!.id);
    // No link for him, whether the meeting exists yet or not, and the answer does not say which.
    const refusal = { status: 409, json: { code: 'locked', error: 'This conversation is locked. Knock and wait to be let in.' } };
    expect(await ask(hal)).toMatchObject(refusal);
    const before = meetings;
    const started = await ask(fay);
    expect(started.json).toMatchObject({ scope: 'room', id: library.id, created: true });
    expect((await ask(gil)).json).toMatchObject({ url: started.json.url, created: false });
    expect(await ask(hal)).toMatchObject(refusal);
    expect(meetings).toBe(before + 1);
    expect(JSON.stringify(await ask(hal))).not.toContain('teams.example.test');
    // Gil is told that the meeting was started. Hal is not.
    await until(() => gil.events.some(e => e.kind === 'meeting' && e.scope === 'room' && e.id === library.id));
    await caughtUp(hal);
    expect(hal.events.filter(e => e.kind === 'meeting' && e.scope === 'room' && e.id === library.id)).toEqual([]);
    // He knocks, they unlock, and now he is one of the people in the room.
    const knocks = gil.events.filter(e => e.kind === 'knock').length;
    expect((await hal.result(hal.act('group.knock', { groupId: quiet.runtime.lockedOut(hal.memberId) })))[0]).toBe(true);
    await until(() => gil.events.filter(e => e.kind === 'knock').length === knocks + 1);
    expect((await fay.result(fay.act('group.unlock')))[0]).toBe(true);
    await until(() => quiet.runtime.lockedOut(hal.memberId) === null);
    expect((await ask(hal)).json).toMatchObject({ url: started.json.url, created: false });
  });

  it('still gives someone alone in a room its standing link', async () => {
    const url = (await ask(hal)).json.url;
    await fay.walkTo(...HALL.at(10, 0)); await gil.walkTo(...HALL.at(11, 0));
    await until(() => !quiet.runtime.groupOf(hal.memberId));
    expect(quiet.runtime.lockedOut(hal.memberId)).toBeNull();
    expect((await ask(hal)).json).toMatchObject({ url, scope: 'room', created: false });
    // A lock out on the open floor is about that conversation only.
    await until(() => !!quiet.runtime.groupOf(fay.memberId));
    expect((await fay.result(fay.act('group.lock')))[0]).toBe(true);
    expect((await ask(hal)).json).toMatchObject({ url, created: false });
    expect((await fay.result(fay.act('group.unlock')))[0]).toBe(true);
  });

  it('deletes at Microsoft the meeting of a conversation that ended before Microsoft had created it', async () => {
    expect(quiet.runtime.groupOf(fay.memberId)!.memberIds.sort()).toEqual([fay.memberId, gil.memberId].sort());
    const before = meetings, asked = calls.filter(c => c.path === '/me/onlineMeetings').length;
    meetingAnswer = 'held';
    const asking = ask(fay);
    await until(() => calls.filter(c => c.path === '/me/onlineMeetings').length === asked + 1);
    // Gil walks off while Microsoft is still at it.
    await gil.walkTo(...HALL.at(20, 2));
    await until(() => !quiet.runtime.groupOf(fay.memberId));
    meetingAnswer = 'ok';
    releaseMeeting();
    expect(await asking).toMatchObject({ status: 409, json: { code: 'nobody_here' } });
    expect(meetings).toBe(before + 1);
    // Nobody will ever be given that link. The meeting goes again.
    await until(() => deletedMeetings.some(d => d.id === `mid-${meetings}`));
    expect(deletedMeetings.at(-1)).toEqual({ id: `mid-${meetings}`, oid: 'oid-f' });
    expect((quiet.teams as any).groupMeetings.size).toBe(0);
  });

  it('says that Microsoft did not create the meeting when it refuses or cannot be reached', async () => {
    await fay.walkTo(...ZELKOVA.at(0, 0));
    const library = quiet.runtime.placeOf(fay.memberId)!.id as number;
    await reset(library);
    meetingAnswer = 'refused';
    expect(await ask(fay)).toEqual({ status: 502, json: { error: 'Microsoft did not create the meeting', code: 'meeting_failed' } });
    // The connection breaks off in the middle of the request.
    meetingAnswer = 'hang up';
    expect(await ask(fay)).toEqual({ status: 502, json: { error: 'Microsoft did not create the meeting', code: 'meeting_failed' } });
    meetingAnswer = 'ok';
    // Neither is about her connection: that is as it was, and the next try works.
    expect(await connected(fay)).toBe(true);
    expect(teamsEvents(fay)).toEqual([]);
    expect((await ask(fay)).json).toMatchObject({ created: true });
  });

  it('says to connect again when Microsoft Graph no longer takes a connection the office believed in, and tells the page', async () => {
    const library = quiet.runtime.placeOf(fay.memberId)!.id as number;
    await reset(library);
    const asked = calls.filter(c => c.path === '/me/onlineMeetings').length;
    meetingAnswer = 'unauthorized';
    expect(await ask(fay)).toEqual({ status: 409, json: { error: 'Microsoft Teams has to be connected again.', code: 'reconnect_required' } });
    meetingAnswer = 'ok';
    // Asked twice: once with the token it had, once with a new one.
    expect(calls.filter(c => c.path === '/me/onlineMeetings')).toHaveLength(asked + 2);
    // She is not connected any more, here as there, and her open page hears it without asking. Nobody else's does.
    expect(await connected(fay)).toBe(false);
    expect(tokensOf('oid-f')).toBe(0);
    await until(() => teamsEvents(fay).length === 1);
    expect(teamsEvents(fay)).toEqual([{ kind: 'teams', connected: false }]);
    expect(audits('teams.disconnect').at(-1)).toMatchObject({ why: 'Microsoft Graph refused the connection' });
    await caughtUp(gil);
    expect(teamsEvents(gil)).toEqual([]);
    // From here on she is like anyone who has not connected Teams.
    expect(await ask(fay)).toMatchObject({ status: 409, json: { code: 'connect_required' } });
    // Connecting again is told to the page too.
    await connectFay();
    expect(teamsEvents(fay)).toHaveLength(2);
    expect(teamsEvents(fay)[1]).toEqual({ kind: 'teams', connected: true });
    expect((await ask(fay)).json).toMatchObject({ created: true });
  });

  it('says the same when Microsoft has revoked the grant and the office finds out by this request', async () => {
    const library = quiet.runtime.placeOf(fay.memberId)!.id as number;
    await reset(library);
    const told = teamsEvents(fay).length;
    revoked.add('oid-f');
    expect(await ask(fay)).toMatchObject({ status: 409, json: { code: 'reconnect_required' } });
    revoked.delete('oid-f');
    expect(await connected(fay)).toBe(false);
    await until(() => teamsEvents(fay).length === told + 1);
    expect(teamsEvents(fay).at(-1)).toEqual({ kind: 'teams', connected: false });
    expect(audits('teams.disconnect').at(-1)).toMatchObject({ why: 'Microsoft revoked the grant' });
    await connectFay();
  });

  it('treats a stored connection it cannot read any more like one Microsoft revoked', async () => {
    const told = teamsEvents(fay).length;
    expect(tokensOf('oid-f')).toBe(1);
    // As after the client secret was replaced: what is stored was encrypted with a key that is gone.
    quiet.db.sql.prepare('UPDATE graph_tokens SET refresh = ?').run(randomBytes(80).toString('base64'));
    const calendar = await fay.http('GET', '/api/teams/calendar?from=2026-12-21T00:00:00.000Z&to=2026-12-22T00:00:00.000Z');
    expect(calendar.status).toBe(409);
    expect(tokensOf('oid-f')).toBe(0);
    expect(await connected(fay)).toBe(false);
    await until(() => teamsEvents(fay).length === told + 1);
    expect(teamsEvents(fay).at(-1)).toEqual({ kind: 'teams', connected: false });
    expect(audits('teams.disconnect').at(-1)).toMatchObject({ why: 'the stored connection cannot be read: the client secret was replaced' });
    // She still wants Teams connected, and can connect again.
    expect(choiceInDb('oid-f')).toBe('on');
    await connectFay();
    expect(text).not.toMatch(/teams\.example\.test\/l\/|rt\||at\|/);
  });

  it('forgets at start the connections a new client secret can no longer read', async () => {
    expect(tokensOf('oid-f')).toBe(1);
    const fayUser = (quiet.db.sql.prepare("SELECT id FROM users WHERE subject = 'oid-f'").get() as any).id;
    const seen: any[] = [];
    const rotated = await startServer({
      dbPath: quiet.config.dbPath, publicUrl: 'http://office.test', entra: { tenantId: TENANT, clientId: CLIENT, clientSecret: 'a-new-secret', issuer },
      teams: { graphUrl, pollMs: 3600000 }, log: true, logStream: { write: (line: string) => { seen.push(JSON.parse(line)); } },
    });
    try {
      expect(rotated.teams!.isConnected(fayUser)).toBe(false);
      expect(rotated.db.sql.prepare('SELECT count(*) AS n FROM graph_tokens').get()).toEqual({ n: 0 });
      expect(seen.filter(l => l.audit === 'teams.disconnect')).toMatchObject([{ userId: fayUser, why: 'the stored connection cannot be read: the client secret was replaced' }]);
    } finally { await rotated.close(); }
  });
});

describe('a database that cannot be written for a while, with Teams connected', () => {
  const JAN = { oid: 'oid-j', name: 'Jan', preferred_username: 'jan@example.test' };
  const KIM = { oid: 'oid-k', name: 'Kim', preferred_username: 'kim@example.test' };

  it('removes a member wholly or not at all, and neither a request for a meeting nor the poll ends the office', async () => {
    const first = server;
    const lines: any[] = [];
    const s = server = await startServer({
      devLogin: true, publicUrl: 'http://office.test', teamsApp: true, ownerEmails: ['kim@example.test'],
      rateLimits: { ...DEFAULT_RATE_LIMITS, meeting: 1000 },
      entra: { tenantId: TENANT, clientId: CLIENT, clientSecret: 'secret', issuer }, teams: { graphUrl, pollMs: 3600000 },
      log: true, logStream: { write: (line: string) => { lines.push(JSON.parse(line)); } },
    });
    const audits = (action: string) => lines.filter(l => l.audit === action);
    let other: DatabaseSync | null = null;
    try {
      const jan = await signIn(JAN), kim = await signIn(KIM);
      expect(await connectTeams(jan, JAN)).toMatch(/teams=connected/);
      expect(await connectTeams(kim, KIM)).toMatch(/teams=connected/);
      await (s.teams as any).polling;
      await jan.connect(); await kim.connect();
      // Jan opens the meeting of the Zelkova. Kim stands in the Willow. They walk there at the same time.
      await Promise.all([jan.walkTo(...ZELKOVA.at(0, 0)), kim.walkTo(...WILLOW.at(2, 0))]);
      const url = (await jan.http('POST', '/api/teams/meeting')).json.url;
      const janUser = s.db.member(jan.memberId)!.user_id;
      const links = () => s.db.settingsWith('teams.meeting.room.').length;
      expect(links()).toBe(1);

      // A second connection takes the write lock and keeps it, as a backup or the sqlite3 shell would.
      other = new DatabaseSync(s.config.dbPath);
      other.exec('BEGIN IMMEDIATE');
      // Kim removes Jan. It cannot be written, so none of it happens: Jan stays a member, online and
      // connected, with his Teams connection and the meeting he opened. Not half of that.
      expect(await kim.result(kim.act('member.kick', { memberId: jan.memberId }))).toEqual([false, 'failed']);
      expect(s.runtime.member(jan.memberId)).toMatchObject({ name: 'Jan', online: true });
      expect(s.runtime.conns.has(jan.memberId)).toBe(true);
      expect(jan.bye).toBeNull();
      expect(s.teams!.isConnected(janUser)).toBe(true);
      expect(tokensOf('oid-j')).toBe(1);
      expect(links()).toBe(1);
      expect((await jan.http('POST', '/api/teams/meeting')).json).toMatchObject({ url, created: false });
      expect(wasDeleted(url)).toBe(false);
      expect(audits('member.kick')).toEqual([]);
      expect(audits('teams.disconnect')).toEqual([]);
      // Kim asks for the meeting of the Willow. Microsoft creates it, the office cannot keep the link:
      // she gets a refusal and no link, and the meeting nobody can reach is deleted again.
      // (She has a token for Microsoft at hand, as in a real office, where they last an hour.)
      const before = meetings;
      (s.teams as any).access.set(s.db.member(kim.memberId)!.user_id, { token: 'at|oid-k', expires: Date.now() + 3600000 });
      const refused = await kim.http('POST', '/api/teams/meeting');
      expect(refused).toEqual({ status: 502, json: { error: 'Microsoft did not create the meeting', code: 'meeting_failed' } });
      expect(meetings).toBe(before + 1);
      expect(audits('teams.meeting.not_kept')).toMatchObject([{ place: 'room:40' }]);
      await until(() => deletedMeetings.some(d => d.id === `mid-${before + 1}`));
      expect(links()).toBe(1);
      expect(s.runtime.groupOf(kim.memberId)).toBeUndefined();
      // The poll goes on reading presence, and ends without an error.
      await expect(s.teams!.poll()).resolves.toBeUndefined();
      expect((await fetch(s.base + '/healthz')).status).toBe(200);

      other.exec('ROLLBACK');
      // The lock is gone: now he is removed, with everything.
      expect((await kim.result(kim.act('member.kick', { memberId: jan.memberId })))[0]).toBe(true);
      await until(() => jan.bye === 'kicked');
      expect(s.runtime.member(jan.memberId)).toBeUndefined();
      expect(s.db.member(jan.memberId)).toBeUndefined();
      expect(s.teams!.isConnected(janUser)).toBe(false);
      expect(tokensOf('oid-j')).toBe(0);
      expect(links()).toBe(0);
      expect(audits('member.kick')).toHaveLength(1);
      expect((await kim.http('POST', '/api/teams/meeting')).json).toMatchObject({ scope: 'room', created: true });
      kim.ws?.close();
    } finally {
      try { other?.exec('ROLLBACK'); } catch { /* released above */ }
      other?.close();
      await s.close();
      server = first;
    }
    // Every write that meets the held database waits a second and a half, and the walks take their time: more than the usual limit allows for.
  }, 40000);
});

describe('closing the office while Microsoft is being asked', () => {
  const IVY = { oid: 'oid-i', name: 'Ivy', preferred_username: 'ivy@example.test' };

  it('waits for a poll that is under way, and nothing touches the database afterwards', async () => {
    const first = server;
    const lines: any[] = [];
    const s = server = await startServer({
      devLogin: true, publicUrl: 'https://office.test', teamsApp: true,
      entra: { tenantId: TENANT, clientId: CLIENT, clientSecret: 'secret', issuer }, teams: { graphUrl, pollMs: 3600000 },
      meetingEvents: { graphBase: graphUrl, scope: 'https://graph.test/.default', cert: null, key: null, checkMs: 3600000, retryMs: 900000, presenceGraceMs: 600000, answerMs: 2000 },
      log: true, logStream: { write: (line: string) => { lines.push(JSON.parse(line)); } },
    });
    let closed = false;
    try {
      const ivy = await signIn(IVY);
      expect(await connectTeams(ivy, IVY)).toMatch(/teams=connected/);
      await ivy.connect();
      // The poll that connecting started is over. Someone is on the list of a meeting, so that every poll ends by looking them up.
      await (s.teams as any).polling;
      await ivy.walkTo(...ZELKOVA.at(0, 0));
      const url = (await ivy.http('POST', '/api/teams/meeting')).json.url;
      await until(() => !!subscriptionOf(url));
      const events = s.teams!.events as any;
      events.roster.set(`room:${s.runtime.placeOf(ivy.memberId)!.id}`, new Map([['oid-i', { devices: new Map([['p1', { at: Date.now(), in: true }]]), touched: Date.now(), hidden: false }]]));
      // Microsoft takes its time with the next presence request.
      let answer!: () => void;
      presenceGate = new Promise<void>(resolve => { answer = resolve; });
      const asked = written('oid-i', '/me/presence').length;
      const poll = s.teams!.poll();
      await until(() => written('oid-i', '/me/presence').length === asked + 1);
      const closing = s.close().then(() => { closed = true; });
      // Closing has started and is not through: it waits for the poll, and so does closing the database.
      for (let i = 0; i < 20; i++) await new Promise(resolve => setImmediate(resolve));
      expect(closed).toBe(false);
      expect(() => s.db.sql.prepare('SELECT 1').get()).not.toThrow();
      presenceGate = null;
      answer();
      await closing;
      // The poll ended without an error, though the database is closed by now.
      await expect(poll).resolves.toBeUndefined();
      expect(() => s.db.sql.prepare('SELECT 1').get()).toThrow();
      // And nothing runs after the end: no request to Microsoft, no look into the database.
      const before = calls.length;
      await expect(s.teams!.poll()).resolves.toBeUndefined();
      expect(() => events.showAll()).not.toThrow();
      expect(() => (s.teams as any).expireGroupMeetings()).not.toThrow();
      expect(calls).toHaveLength(before);
      expect(lines.filter(l => l.audit === 'teams.poll.failed' || l.audit === 'meeting.events.error')).toEqual([]);
      ivy.ws?.close();
    } finally {
      presenceGate = null;
      if (!closed) await s.close().catch(() => {});
      server = first;
    }
  });
});

describe('who is inside a meeting, as Microsoft reports it', () => {
  const ADA = { oid: 'oid-a', name: 'Ada', preferred_username: 'ada@example.test' };
  const BEN = { oid: 'oid-b', name: 'Ben', preferred_username: 'ben@example.test' };
  const CLEO = { oid: 'oid-c', name: 'Cleo', preferred_username: 'cleo@example.test' };
  let first: typeof server, live: typeof server;
  let ada: TestClient, ben: TestClient, cleo: TestClient, guest: TestClient;
  let boardroom = 0, roomUrl = '';
  const liveLogged: any[] = [];
  let liveLog = '';
  const settings = (more: Record<string, unknown> = {}) => ({
    devLogin: true, publicUrl: 'https://office.test', teamsApp: true, ownerEmails: ['ada@example.test'],
    rateLimits: { ...DEFAULT_RATE_LIMITS, meeting: 1000 },
    entra: { tenantId: TENANT, clientId: CLIENT, clientSecret: 'secret', issuer },
    teams: { graphUrl, pollMs: 100 },
    // Nothing runs by the clock in these tests: looking after subscriptions is called by hand.
    // And nothing waits for time to pass: the clocks of `events()` and of the office are set by hand.
    meetingEvents: { graphBase: graphUrl, scope: 'https://graph.test/.default', cert: null, key: null, checkMs: 3600000, retryMs: 15 * 60000, presenceGraceMs: 10 * 60000, answerMs: 2000 },
    log: true, logStream: { write: (line: string) => { liveLog += line; liveLogged.push(JSON.parse(line)); } },
    ...more,
  });
  const events = () => live.teams!.events as any;
  const audits = (action: string) => liveLogged.filter(l => l.audit === action);
  const inMeeting = (c: TestClient) => live.runtime.member(c.memberId)!.inMeeting;

  /** A call event the way Graph describes one, and a person in it. */
  const callEvent = (eventType: string, people: unknown[] = [], at = new Date()) =>
    ({ '@odata.type': '#microsoft.graph.callEvent', eventType, eventDateTime: at.toISOString(), 'participants@delta': people });
  const person = (participant: string, oid: string, more: Record<string, unknown> = {}) =>
    ({ id: participant, info: { identity: { user: { id: oid, displayName: oid, tenantId: TENANT } } }, isInLobby: false, ...more });
  type Tokens = 'microsoft' | 'forged' | 'other app' | 'wrong audience' | 'expired' | 'wrong issuer';
  const tokenFor = async (how: Tokens) => {
    const now = Math.floor(Date.now() / 1000);
    const key = how === 'forged' ? (await generateKeyPair('RS256')).privateKey : keys.privateKey;
    return new SignJWT({ tid: TENANT, azp: how === 'other app' ? TEAMS_CLIENTS[0].id : GRAPH_CHANGE_TRACKING_APP })
      .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
      .setIssuer(how === 'wrong issuer' ? issuer.replace(TENANT, 'another-tenant') : issuer)
      .setAudience(how === 'wrong audience' ? 'another-application' : CLIENT)
      .setIssuedAt(how === 'expired' ? now - 7200 : now - 5).setExpirationTime(how === 'expired' ? now - 3600 : now + 300).sign(key);
  };
  /** A change notification as Graph sends it: the event encrypted for the certificate of the subscription, signed, with Microsoft's tokens. */
  const notification = async (sub: MockSubscription, event: unknown, o: { clientState?: string; id?: string; tamper?: boolean; tokens?: 'none' | Exclude<Tokens, 'microsoft'> } = {}) => {
    const key = randomBytes(32);
    const cipher = createCipheriv('aes-256-cbc', key, key.subarray(0, 16));
    const data = Buffer.concat([cipher.update(JSON.stringify(event), 'utf8'), cipher.final()]);
    const signature = createHmac('sha256', key).update(data).digest();
    if (o.tamper) data[data.length - 1] ^= 1;
    const dataKey = publicEncrypt({ key: new X509Certificate(Buffer.from(sub.body.encryptionCertificate, 'base64')).publicKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha1' }, key);
    return {
      value: [{
        subscriptionId: o.id ?? sub.id, changeType: 'updated', clientState: o.clientState ?? sub.body.clientState, resource: sub.body.resource, tenantId: TENANT,
        encryptedContent: { data: data.toString('base64'), dataSignature: signature.toString('base64'), dataKey: dataKey.toString('base64'), encryptionCertificateId: sub.body.encryptionCertificateId, encryptionCertificateThumbprint: 'unused' },
      }],
      validationTokens: o.tokens === 'none' ? [] : [await tokenFor(o.tokens ?? 'microsoft')],
    };
  };
  const post = (kind: 'notifications' | 'lifecycle', body: unknown, headers: Record<string, string> = {}) =>
    fetch(`${live.base}/api/graph/${kind}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  /** Sends a notification. Whatever it is, the answer is the same: taken, and nothing said. */
  const send = async (sub: MockSubscription, event: unknown, o: Parameters<typeof notification>[2] = {}) => {
    const r = await post('notifications', await notification(sub, event, o));
    expect([r.status, await r.text()]).toEqual([202, '']);
  };
  const lifecycle = async (sub: MockSubscription, lifecycleEvent: string, clientState = sub.body.clientState) => {
    const r = await post('lifecycle', { value: [{ subscriptionId: sub.id, clientState, lifecycleEvent, resource: sub.body.resource, tenantId: TENANT }] });
    expect([r.status, await r.text()]).toEqual([202, '']);
  };
  /**
   * A notification is worked through before it is answered, so nothing has to settle after `send`.
   * What Microsoft says about a subscription itself is queued: this waits for that queue.
   */
  const settle = () => events().queue as Promise<void>;
  /** Sets the clocks of the office forward, or back to the real time. */
  const clock = (ahead = 0) => { events().now = live.teams!.now = ahead ? () => Date.now() + ahead : Date.now; };
  /** Presence polls that started after the call: the one under way at the call does not count. */
  const polls = async (n = 3) => { for (let i = 0; i <= n; i++) await live.teams!.poll(); };
  /** A request that announces more than the office reads. What the office answers, without the body ever being sent. */
  const announce = (path: string, bytes: number) => new Promise<number>((resolve, reject) => {
    const req = httpRequest(`${live.base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'content-length': String(bytes) } });
    req.on('response', res => { res.resume(); resolve(res.statusCode ?? 0); req.destroy(); });
    req.on('error', reject);
    req.write('{"value":"');
  });

  let appTokensBefore = 0;
  beforeAll(async () => {
    first = server;
    appTokensBefore = appTokenScopes.length;
    server = live = await startServer(settings());
    ada = await signIn(ADA); ben = await signIn(BEN); cleo = await signIn(CLEO);
    // These tests are about who is shown inside: nobody walks back to the desk on hanging up (home-walks.test.ts), so figures stay where the tests put them.
    live.runtime.setSwitch(ada.memberId, 'meetingWalk', false);
    expect(await connectTeams(ada, ADA)).toMatch(/teams=connected/);
    expect(await connectTeams(cleo, CLEO)).toMatch(/teams=connected/);
    await ada.connect(); await ben.connect(); await cleo.connect();
    const invite = (await ada.http('POST', '/api/invites', {})).json.url as string;
    guest = new TestClient(live.base);
    await guest.http('POST', '/api/invites/accept', { token: new URL(invite).searchParams.get('invite'), name: 'Gus' });
    await guest.connect();
    await ada.result(ada.act('guest.admit', { memberId: guest.memberId }));
    await Promise.all([ben.walkTo(...WILLOW.at(0, 0)), ada.walkTo(...WILLOW.at(2, 0))]);
    boardroom = live.runtime.placeOf(ada.memberId)!.id as number;
  });
  // A test that fails with the clock set forward must not take the ones after it along.
  afterEach(() => { if (live.teams) clock(); });
  afterAll(async () => {
    for (const c of [ada, ben, cleo, guest]) c.ws?.close();
    await live.close();
    server = first;
  });

  it('says that it is on, and answers the greeting of Microsoft with the token it sent', async () => {
    expect((await ada.http('GET', '/api/me')).json.meetingEvents).toBe(true);
    for (const kind of ['notifications', 'lifecycle']) {
      // Graph sends no body and calls it text. Nobody is signed in.
      const r = await fetch(`${live.base}/api/graph/${kind}?validationToken=${encodeURIComponent('Validation: Testing <b>client</b> reachability 123')}`, { method: 'POST', headers: { 'content-type': 'text/plain; charset=utf-8' } });
      expect(r.status).toBe(200);
      expect(r.headers.get('content-type')).toMatch(/^text\/plain/);
      expect(r.headers.get('x-content-type-options')).toBe('nosniff');
      expect(await r.text()).toBe('Validation: Testing <b>client</b> reachability 123');
      // An empty request of any kind is taken and dropped.
      expect((await fetch(`${live.base}/api/graph/${kind}`, { method: 'POST', headers: { 'content-type': 'application/json' } })).status).toBe(202);
      expect((await fetch(`${live.base}/api/graph/${kind}`, { method: 'POST', headers: { 'content-type': 'application/xml' }, body: '<x/>' })).status).toBe(202);
      expect((await fetch(`${live.base}/api/graph/${kind}`, { method: 'GET' })).status).toBe(404);
      // More than Graph ever sends is not read: the announced size is enough to be refused.
      expect(await announce(`/api/graph/${kind}`, 520 * 1024)).toBe(413);
      // Just under the limit is read, and taken like anything that is nobody's.
      expect((await post(kind as 'lifecycle', { value: 'x'.repeat(500 * 1024) })).status).toBe(202);
      // A page of another site cannot post here: the browser says where the request comes from.
      expect((await post(kind as 'lifecycle', { value: [] }, { 'sec-fetch-site': 'cross-site' })).status).toBe(403);
    }
  });

  it('subscribes to the call events of a meeting it created, as the application, with a certificate of its own', async () => {
    roomUrl = (await ada.http('POST', '/api/teams/meeting')).json.url;
    await until(() => !!subscriptionOf(roomUrl));
    const sub = subscriptionOf(roomUrl)!;
    expect(sub.body).toMatchObject({
      changeType: 'updated', includeResourceData: true,
      notificationUrl: 'https://office.test/api/graph/notifications', lifecycleNotificationUrl: 'https://office.test/api/graph/lifecycle',
      encryptionCertificateId: events().certificateId,
    });
    // Under three days, and well under the 4,230 minutes Graph allows.
    const minutes = (Date.parse(sub.body.expirationDateTime) - Date.now()) / 60000;
    expect(minutes).toBeGreaterThan(2000); expect(minutes).toBeLessThan(4000);
    expect(sub.body.clientState.length).toBeGreaterThanOrEqual(32);
    // One token for the application, asked for once and kept.
    expect(appTokenScopes.slice(appTokensBefore)).toEqual(['https://graph.test/.default']);
    expect(subscriptionCalls('POST').every(c => c.oid === 'app')).toBe(true);
    // The certificate is one Node reads, signed by its own key, and valid now.
    const cert = new X509Certificate(Buffer.from(sub.body.encryptionCertificate, 'base64'));
    expect(cert.verify(cert.publicKey)).toBe(true);
    expect(new Date(cert.validFrom).getTime()).toBeLessThan(Date.now());
    expect(new Date(cert.validTo).getTime()).toBeGreaterThan(Date.now() + 365 * 86400000);
    // What is stored: the subscription with a fingerprint of its secret, and the private key encrypted.
    const rows = live.db.sql.prepare('SELECT * FROM graph_subscriptions').all() as any[];
    expect(rows).toEqual([{ id: sub.id, meeting: `room:${boardroom}`, join_hash: createHash('sha256').update(roomUrl).digest('hex'), state_hash: expect.stringMatching(/^[0-9a-f]{64}$/), expires_at: expect.any(Number), created_at: expect.any(Number) }]);
    // The link of a room is stored once, with the room. Not a second time with the subscription.
    expect(JSON.stringify(rows)).not.toContain('teams.example.test');
    const stored = JSON.stringify(live.db.sql.prepare('SELECT key, value FROM settings').all()) + JSON.stringify(rows);
    for (const secret of [sub.body.clientState, 'PRIVATE KEY']) { expect(stored).not.toContain(secret); expect(liveLog).not.toContain(secret); }
    expect(audits('meeting.events.subscribed').map(l => l.meeting)).toEqual([`room:${boardroom}`]);
    expect((await ada.http('GET', '/api/me')).json.meetingEvents).toBe(true);
  });

  it('shows the members who joined, to members and not to guests, and takes them out when they leave', async () => {
    const sub = subscriptionOf(roomUrl)!, key = `room:${boardroom}`;
    await send(sub, callEvent('callStarted'));
    // Waiting in the lobby is not in the meeting.
    await send(sub, callEvent('rosterUpdated', [person('p-ben-1', 'oid-b', { isInLobby: true })]));
    expect(inMeeting(ben)).toBeNull();
    await send(sub, callEvent('rosterUpdated', [person('p-ben-1', 'oid-b')]));
    await until(() => ada.byName('Ben')?.inMeeting === key);
    // Guests are not told who sits in which meeting: not in what they are sent as it changes,
    // not in what a guest gets when connecting, and their page is told that the office does not know.
    // (The wave reaches the guest after everything sent before it.)
    await ada.result(ada.act('social.wave', { memberId: guest.memberId }));
    await until(() => guest.events.some(e => e.kind === 'wave'));
    expect(guest.byName('Ben')).toMatchObject({ name: 'Ben', inMeeting: null });
    const second = new TestClient(live.base);
    second.cookie = guest.cookie;
    await second.connect();
    expect(second.mirror.members().filter(m => m.inMeeting)).toEqual([]);
    second.close();
    expect((await guest.http('GET', '/api/me')).json.meetingEvents).toBe(false);
    expect(JSON.stringify(guest.mirror.members())).not.toMatch(/teams\.example\.test|example\.test|room:/);
    expect(events().occupied(key)).toBe(true);
    // A second device of the same person, then the first one leaves: still in.
    await send(sub, callEvent('rosterUpdated', [person('p-ben-2', 'oid-b')]));
    await send(sub, callEvent('rosterUpdated', [person('p-ben-1', 'oid-b', { removedState: { reason: 'Removed' } })]));
    expect(inMeeting(ben)).toBe(key);
    await send(sub, callEvent('rosterUpdated', [person('p-ben-2', 'oid-b', { removedState: { reason: 'Removed' } })]));
    await until(() => ada.byName('Ben')?.inMeeting === null);
    // Back to the lobby is out as well.
    await send(sub, callEvent('rosterUpdated', [person('p-ben-3', 'oid-b')]));
    await until(() => inMeeting(ben) === key);
    await send(sub, callEvent('rosterUpdated', [person('p-ben-3', 'oid-b', { isInLobby: true })]));
    await until(() => inMeeting(ben) === null);
    // People the office does not know, and people of other organisations, are nobody here.
    await send(sub, callEvent('rosterUpdated', [person('p-x', 'oid-nobody'), { id: 'p-phone', info: { identity: { phone: { id: '+49' } } }, isInLobby: false }, { ...person('p-y', 'oid-b'), info: { identity: { user: { id: 'oid-b', tenantId: 'another-tenant' } } } }]));
    expect([...live.runtime.members()].filter(m => m.inMeeting)).toEqual([]);
  });

  it('walks who hangs up from the room back to their desk at once, and nobody the office only forgot, nor who walked out by hand', async () => {
    const sub = subscriptionOf(roomUrl)!, key = `room:${boardroom}`;
    const [desk, seat] = [...live.runtime.floor.deskSeats].find(([id]) => ![...live.runtime.members()].some(m => m.deskId === id))!;
    expect((await ben.result(ben.act('desk.claim', { areaId: desk })))[0]).toBe(true);
    live.runtime.setSwitch(ada.memberId, 'meetingWalk', true);
    try {
      await send(sub, callEvent('callStarted'));
      await send(sub, callEvent('rosterUpdated', [person('p-ben-w', 'oid-b')]));
      await until(() => inMeeting(ben) === key);
      // Three seconds standing still: no step of his own is that recent.
      await sleep(MOVING_WAIT);
      // The office forgetting who is inside (a subscription made anew, a link thrown away, nobody named for hours) is no hanging up: he stays.
      live.runtime.setInMeeting(ben.memberId, null);
      await sleep(300);
      expect(live.runtime.placeOf(ben.memberId)?.key).toBe(key);
      expect((live.runtime as any).autoWalk.has(ben.memberId)).toBe(false);
      events().showAll();
      expect(inMeeting(ben)).toBe(key);
      await send(sub, callEvent('rosterUpdated', [person('p-ben-w', 'oid-b', { removedState: { reason: 'Removed' } })]));
      await until(() => inMeeting(ben) === null);
      // On his way, by the office's own path, to the seat of his desk, to sit down there (the desk lies far off: he is not waited for).
      expect((live.runtime as any).autoWalk.get(ben.memberId)).toMatchObject({ goal: `${seat[0]},${seat[1]}`, sit: true });
      await until(() => live.runtime.placeOf(ben.memberId)?.key !== key);
      // He is still on his way, a step every STEP_MS. `walkTo` reckons its path from where his page
      // shows him, which may be a step behind the server, and the server may take one more step
      // before his first one arrives: the path back would start from the wrong tile. A step of his
      // own ends the walk; once its answer is back, his page knows where he stands and nobody moves him.
      await ben.result(ben.step(0));
      expect((live.runtime as any).autoWalk.has(ben.memberId)).toBe(false);
      expect([ben.me.x, ben.me.y]).toEqual([live.runtime.member(ben.memberId)!.x, live.runtime.member(ben.memberId)!.y]);
      // Back into the room by hand, into the meeting, and out of the room by hand while still in it: hanging up then walks him nowhere.
      await ben.walkTo(...WILLOW.at(0, 0));
      await send(sub, callEvent('rosterUpdated', [person('p-ben-x', 'oid-b')]));
      await until(() => inMeeting(ben) === key);
      // Just out of the door: a walk of a few steps.
      const door = live.runtime.freeTileNear(...doorOf('Willow').outside)!;
      expect(live.runtime.roomIdAt(door.x, door.y)).toBeNull();
      await ben.walkTo(door.x, door.y);
      const out = (({ x, y }) => ({ x, y }))(live.runtime.member(ben.memberId)!);
      expect(live.runtime.placeOf(ben.memberId)?.key).not.toBe(key);
      await sleep(MOVING_WAIT);
      await send(sub, callEvent('rosterUpdated', [person('p-ben-x', 'oid-b', { removedState: { reason: 'Removed' } })]));
      await until(() => inMeeting(ben) === null);
      await sleep(300);
      expect(live.runtime.member(ben.memberId)).toMatchObject(out);
    } finally {
      live.runtime.setSwitch(ada.memberId, 'meetingWalk', false);
      await ben.result(ben.act('desk.release', { areaId: desk }));
      await ben.walkTo(...WILLOW.at(0, 0));
    }
  });

  it('walks back from a room held for a meeting of a calendar only on a leave Microsoft reported, not when the office forgets who is inside', async () => {
    const teams = live.teams as any, walks = teams.walks;
    const calls: string[] = [];
    const left = walks.left, entered = walks.entered;
    walks.left = (id: string, ref: string) => { calls.push(`left ${ref}`); return false; };
    walks.entered = (id: string, ref: string) => { calls.push(`entered ${ref}`); };
    try {
      const ref = 'cal:0123456789abcdef';
      // Shown inside and out again without a word from Microsoft about a leave (a subscription made anew, listening switched off): nobody is walked back.
      live.runtime.setInMeeting(ben.memberId, ref);
      live.runtime.setInMeeting(ben.memberId, null);
      expect(calls).toEqual([`entered ${ref}`]);
      // A leave Microsoft reported: walked back from there.
      live.runtime.setInMeeting(ben.memberId, ref);
      live.runtime.setInMeeting(ben.memberId, null);
      teams.reportedLeft(ben.memberId, ref);
      expect(calls).toEqual([`entered ${ref}`, `entered ${ref}`, `left ${ref}`]);
    } finally {
      walks.left = left;
      walks.entered = entered;
    }
  });

  it('empties the meeting when the call ends, and ignores what arrives late about the ended call', async () => {
    const sub = subscriptionOf(roomUrl)!, key = `room:${boardroom}`;
    const before = new Date(Date.now() - 5000);
    await send(sub, callEvent('rosterUpdated', [person('p-ben-4', 'oid-b'), person('p-ada-1', 'oid-a')]));
    await until(() => inMeeting(ben) === key && inMeeting(ada) === key);
    await send(sub, callEvent('callEnded'));
    await until(() => inMeeting(ben) === null && inMeeting(ada) === null);
    expect(events().occupied(key)).toBe(false);
    await send(sub, callEvent('rosterUpdated', [person('p-ben-4', 'oid-b')], before));
    expect(inMeeting(ben)).toBeNull();
  });

  it('places events by the time Microsoft gave them, whatever order they arrive in', async () => {
    const sub = subscriptionOf(roomUrl)!, key = `room:${boardroom}`;
    // The call of the test before ended just now. This one is about times before that, so that end is forgotten here.
    events().floor.delete(key);
    const at = (seconds: number) => new Date(Date.now() - 20000 + seconds * 1000);
    // Ben joined and left again. The "left" arrives first.
    await send(sub, callEvent('rosterUpdated', [person('p-ben-o1', 'oid-b', { removedState: { reason: 'Removed' } })], at(2)));
    await send(sub, callEvent('rosterUpdated', [person('p-ben-o1', 'oid-b')], at(1)));
    expect(inMeeting(ben)).toBeNull();
    // A new call: its first join overtakes "call started", and the end of the call before arrives last.
    await send(sub, callEvent('rosterUpdated', [person('p-ben-o2', 'oid-b')], at(6)));
    await send(sub, callEvent('callStarted', [], at(5)));
    await send(sub, callEvent('callEnded', [], at(3)));
    expect(inMeeting(ben)).toBe(key);
    expect(events().occupied(key)).toBe(true);
    await send(sub, callEvent('callEnded', [], at(8)));
    expect(inMeeting(ben)).toBeNull();
    // Something recorded long before the subscription existed, played again: dropped, and noted.
    const rejected = audits('meeting.events.rejected').length;
    await send(sub, callEvent('rosterUpdated', [person('p-ben-o3', 'oid-b')], new Date(Date.now() - 6 * 3600000)));
    expect(inMeeting(ben)).toBeNull();
    expect(audits('meeting.events.rejected').slice(rejected).map(l => l.why)).toEqual(['content: the event is older than its subscription, or than Graph delivers']);
  });

  it('does nothing for a subscription it does not know or a wrong secret, and gives nothing away', async () => {
    const sub = subscriptionOf(roomUrl)!;
    const join = callEvent('rosterUpdated', [person('p-ben-5', 'oid-b')]);
    const rejected = audits('meeting.events.rejected').length;
    await send(sub, join, { clientState: 'not-the-secret' });
    await send(sub, join, { id: 'sub-that-does-not-exist' });
    await send(sub, join, { clientState: '' });
    for (const body of [{}, { value: 'x' }, { value: [null, 7, {}] }, []]) expect((await post('notifications', body)).status).toBe(202);
    expect(inMeeting(ben)).toBeNull();
    // Not even a line in the log: anyone can send these.
    expect(audits('meeting.events.rejected')).toHaveLength(rejected);
  });

  it('drops content whose signature does not match, and notifications without tokens of Microsoft for this office', async () => {
    const sub = subscriptionOf(roomUrl)!;
    const join = callEvent('rosterUpdated', [person('p-ben-6', 'oid-b')]);
    const rejected = audits('meeting.events.rejected').length;
    await send(sub, join, { tamper: true });
    await send(sub, join, { tokens: 'none' });
    await send(sub, join, { tokens: 'forged' });
    await send(sub, join, { tokens: 'other app' });
    // Signed by Microsoft, but for another application, by another tenant, or an hour ago.
    await send(sub, join, { tokens: 'wrong audience' });
    await send(sub, join, { tokens: 'wrong issuer' });
    await send(sub, join, { tokens: 'expired' });
    // Encrypted for a certificate that is not the office's.
    const other = selfSigned();
    await send({ id: sub.id, body: { ...sub.body, encryptionCertificate: other.der.toString('base64') } }, join);
    await send({ id: sub.id, body: { ...sub.body, encryptionCertificateId: 'another-certificate' } }, join);
    expect(inMeeting(ben)).toBeNull();
    const why = audits('meeting.events.rejected').slice(rejected).map(l => String(l.why));
    expect(why.map(w => w.split(':')[0])).toEqual(['content', ...Array(6).fill('validation token'), 'content', 'content']);
    expect(why.slice(3, 7)).toEqual([
      'validation token: not issued to Microsoft Graph change tracking',
      expect.stringMatching(/"aud" claim/), expect.stringMatching(/"iss" claim/), expect.stringMatching(/"exp" claim/),
    ]);
    // And the real thing still goes through.
    await send(sub, join);
    await until(() => inMeeting(ben) === `room:${boardroom}`);
    await send(sub, callEvent('callEnded'));
    await until(() => inMeeting(ben) === null);
  });

  it('checks a notification before it answers, and asks Graph to send it again when the checks cannot be made', async () => {
    const sub = subscriptionOf(roomUrl)!, key = `room:${boardroom}`;
    const join = () => notification(sub, callEvent('rosterUpdated', [person('p-ben-k', 'oid-b')]));
    // Taken means done: by the time Graph has its 202, Ben is in.
    expect((await post('notifications', await join())).status).toBe(202);
    expect(inMeeting(ben)).toBe(key);
    await send(sub, callEvent('rosterUpdated', [person('p-ben-k', 'oid-b', { removedState: { reason: 'Removed' } })]));
    expect(inMeeting(ben)).toBeNull();

    // Microsoft's signing keys cannot be fetched (they are fetched anew, as after a start).
    events().keys = null;
    keysAnswer = 'down';
    const unavailable = await post('notifications', await join());
    expect([unavailable.status, unavailable.headers.get('retry-after'), await unavailable.text()]).toEqual([503, '10', '']);
    expect(inMeeting(ben)).toBeNull();
    expect(audits('meeting.events.unavailable')).toHaveLength(1);
    // What is nobody's gets its 202 all the same, at once: the answer says nothing about which subscriptions exist.
    await send(sub, callEvent('rosterUpdated', [person('p-ben-k', 'oid-b')]), { clientState: 'not-the-secret' });
    await send(sub, callEvent('rosterUpdated', [person('p-ben-k', 'oid-b')]), { id: 'sub-that-does-not-exist' });
    expect(audits('meeting.events.unavailable')).toHaveLength(1);

    // The keys take longer than Graph waits. The answer goes out in time, as "send it again", and
    // when the keys do arrive afterwards this delivery is not applied behind Graph's back.
    events().keys = null;
    keysAnswer = 'held';
    live.config.meetingEvents!.answerMs = 150;
    const original = events().notifications.bind(events());
    let working: Promise<string> = Promise.resolve('');
    events().notifications = (...args: unknown[]) => (working = original(...args));
    const started = Date.now();
    const slow = await post('notifications', await join());
    expect(slow.status).toBe(503);
    expect(Date.now() - started).toBeLessThan(1400);
    keysAnswer = 'ok';
    releaseKeys();
    expect(await working).toBe('later');
    expect(inMeeting(ben)).toBeNull();
    delete events().notifications;
    live.config.meetingEvents!.answerMs = 2000;

    // Graph sends it again, the keys are there: now it counts.
    expect((await post('notifications', await join())).status).toBe(202);
    expect(inMeeting(ben)).toBe(key);
    await send(sub, callEvent('callEnded'));
    expect(inMeeting(ben)).toBeNull();
  });

  it('renews a subscription before it runs out, and replaces one Microsoft no longer knows', async () => {
    const sub = subscriptionOf(roomUrl)!;
    const row = () => live.db.sql.prepare('SELECT id, expires_at FROM graph_subscriptions WHERE meeting = ?').get(`room:${boardroom}`) as any;
    // Plenty of time left: nothing to do.
    await events().maintain();
    expect(subscriptionCalls('PATCH')).toHaveLength(0);
    events().subs.get(sub.id).expires = Date.now() + 3600000;
    await events().maintain();
    expect(subscriptionCalls('PATCH').map(c => c.path)).toEqual([`/subscriptions/${sub.id}`]);
    expect(Date.parse(subscriptionCalls('PATCH')[0].body.expirationDateTime)).toBeGreaterThan(Date.now() + 40 * 3600000);
    expect(row().expires_at).toBeGreaterThan(Date.now() + 40 * 3600000);
    // Microsoft lost it: the next renewal finds out and subscribes anew. Who was in is not known any more.
    await send(sub, callEvent('rosterUpdated', [person('p-ben-7', 'oid-b')]));
    await until(() => inMeeting(ben) === `room:${boardroom}`);
    subscriptions.delete(sub.id);
    events().subs.get(sub.id).expires = Date.now() + 3600000;
    await events().maintain();
    const next = subscriptionOf(roomUrl)!;
    expect(next.id).not.toBe(sub.id);
    expect(row().id).toBe(next.id);
    expect(inMeeting(ben)).toBeNull();
    // The old one is nobody's any more.
    await send(sub, callEvent('rosterUpdated', [person('p-ben-8', 'oid-b')]));
    expect(inMeeting(ben)).toBeNull();
  });

  it('follows what Microsoft says about a subscription: renew it, or start it over', async () => {
    let sub = subscriptionOf(roomUrl)!;
    const patches = subscriptionCalls('PATCH').length;
    await lifecycle(sub, 'reauthorizationRequired', 'not-the-secret');
    await settle();
    expect(subscriptionCalls('PATCH')).toHaveLength(patches);
    await lifecycle(sub, 'reauthorizationRequired');
    await until(() => subscriptionCalls('PATCH').length === patches + 1);
    expect(subscriptionOf(roomUrl)!.id).toBe(sub.id);
    for (const event of ['subscriptionRemoved', 'missed']) {
      await send(sub, callEvent('rosterUpdated', [person('p-ben-9', 'oid-b')]));
      await until(() => inMeeting(ben) === `room:${boardroom}`);
      await lifecycle(sub, event);
      await until(() => !!subscriptionOf(roomUrl) && subscriptionOf(roomUrl)!.id !== sub.id);
      // The server must know the new one too, not only Microsoft, before anything is sent to it.
      const fresh = subscriptionOf(roomUrl)!.id;
      await until(() => !!live.db.sql.prepare('SELECT 1 FROM graph_subscriptions WHERE id = ?').get(fresh) && !subscriptions.has(sub.id));
      // The old one is deleted at Microsoft, events were missed: nobody is known to be in.
      expect(subscriptions.has(sub.id)).toBe(false);
      expect(inMeeting(ben)).toBeNull();
      sub = subscriptionOf(roomUrl)!;
    }
    expect(audits('meeting.events.lifecycle').map(l => l.event)).toEqual(['reauthorizationRequired', 'subscriptionRemoved', 'missed']);
    await until(() => (live.db.sql.prepare('SELECT count(*) AS n FROM graph_subscriptions').get() as any).n === 1);
  });

  it('takes a connected member out by their Teams presence only when nothing else speaks for them being in the call', async () => {
    // Cleo is alone in a room, so the office does not set her presence itself and can believe what it reads.
    await cleo.walkTo(...ZELKOVA.at(0, 0));
    const library = live.runtime.placeOf(cleo.memberId)!;
    presence.set('oid-c', { availability: 'Busy', activity: 'InACall' });
    const url = (await cleo.http('POST', '/api/teams/meeting')).json.url;
    await until(() => !!subscriptionOf(url));
    await send(subscriptionOf(url)!, callEvent('rosterUpdated', [person('p-cleo-1', 'oid-c')]));
    expect(inMeeting(cleo)).toBe(library.key);
    // In a call, poll after poll: she stays.
    await polls();
    expect(inMeeting(cleo)).toBe(library.key);
    // She sets herself to "do not disturb" in Teams, which shows no call. Microsoft named her a moment ago: she stays.
    presence.set('oid-c', { availability: 'DoNotDisturb', activity: 'DoNotDisturb' });
    await polls();
    expect(inMeeting(cleo)).toBe(library.key);
    // Ten minutes without an event about her. Her figure still stands in the room of the meeting: she stays.
    clock(11 * 60000);
    await polls();
    expect(inMeeting(cleo)).toBe(library.key);
    // She walks out, the event that she left never came, and Teams shows her free: now she is taken out.
    presence.set('oid-c', { availability: 'Available', activity: 'Available' });
    await cleo.walkTo(...HALL.at(15, 0));
    expect(live.runtime.placeOf(cleo.memberId)).toBeNull();
    // Had she stood next to someone on the way, the office would have shown that as a call in Teams and
    // would not believe her presence for a moment after. That is not what this is about: the moment is over.
    const teams = live.teams as any;
    await until(() => !teams.applied.has(cleo.memberId));
    teams.quietUntil.delete(cleo.memberId);
    await polls();
    expect(inMeeting(cleo)).toBeNull();
    // That is about her and not about the meeting: whether it is in use, only the events say.
    expect(events().occupied(library.key)).toBe(true);
    // Word from Microsoft about her counts for more, and brings her back.
    await send(subscriptionOf(url)!, callEvent('rosterUpdated', [person('p-cleo-2', 'oid-c')], new Date(Date.now() + 11 * 60000)));
    expect(inMeeting(cleo)).toBe(library.key);
    await send(subscriptionOf(url)!, callEvent('callEnded', [], new Date(Date.now() + 11 * 60000 + 1000)));
    expect(inMeeting(cleo)).toBeNull();
    expect(events().occupied(library.key)).toBe(false);
    clock();
  });

  it('takes out, after four hours, whoever no event has named since', async () => {
    const sub = subscriptionOf(roomUrl)!, key = `room:${boardroom}`;
    await send(sub, callEvent('rosterUpdated', [person('p-ben-10', 'oid-b')]));
    expect(inMeeting(ben)).toBe(key);
    clock(3.9 * 3600000);
    await events().maintain();
    expect(inMeeting(ben)).toBe(key);
    clock(4.1 * 3600000);
    await events().maintain();
    expect(inMeeting(ben)).toBeNull();
    clock();
  });

  it('keeps the meeting working when Graph refuses the subscription, says so once without the link, and holds up no other meeting', async () => {
    // Graph repeats the resource in what it answers, and the resource carries the join link.
    subscribeAnswer = 'echo';
    const posts = subscriptionCalls('POST').length;
    // Ada resets the Willow and opens a new meeting there: the meeting is there, the subscription is not.
    expect((await ada.http('POST', '/api/teams/zone/reset', { areaId: boardroom })).json).toEqual({ ok: true, cleared: true });
    await until(() => !subscriptionOf(roomUrl));
    const fresh = await ada.http('POST', '/api/teams/meeting');
    expect(fresh).toMatchObject({ status: 200, json: { scope: 'room', id: boardroom, created: true } });
    roomUrl = fresh.json.url;
    await until(() => audits('meeting.events.failed').length === 1);
    expect(audits('meeting.events.failed')[0]).toMatchObject({
      what: 'subscribe', meeting: `room:${boardroom}`, status: 400, code: 'BadRequest', retryInSeconds: 900,
      detail: "Resource 'communications/onlineMeetings(joinWebUrl='[removed]')/meetingCallEvents' is not supported. See [link]",
    });
    expect(liveLog).not.toContain('teams.example.test');
    // The office can still act as the application, which is what the page is told. One refusal does not switch that off.
    expect((await ada.http('GET', '/api/me')).json.meetingEvents).toBe(true);
    expect((await ben.http('POST', '/api/teams/meeting')).json.url).toBe(roomUrl);
    // Asking again, and looking after the subscriptions, does not ask Graph again right away.
    await events().maintain(); await events().maintain();
    expect(subscriptionCalls('POST')).toHaveLength(posts + 1);
    expect(audits('meeting.events.failed')).toHaveLength(1);
    // Another meeting is not held up by it: the Library gets a new link, and its subscription at once.
    subscribeAnswer = 'ok';
    expect((await ada.http('POST', '/api/teams/zone/reset', { areaId: live.runtime.placeOf(cleo.memberId)?.id ?? 41 })).json.ok).toBe(true);
    await cleo.walkTo(...ZELKOVA.at(0, 0));
    const library = (await cleo.http('POST', '/api/teams/meeting')).json;
    expect(library.created).toBe(true);
    await until(() => !!subscriptionOf(library.url));
    expect(subscriptionOf(roomUrl)).toBeUndefined();
    // A quarter of an hour later the refused one is tried again, and now Graph agrees.
    clock(16 * 60000);
    await events().maintain();
    expect(subscriptionOf(roomUrl)).toBeTruthy();
    clock();
    expect(liveLog).not.toContain('teams.example.test');
  });

  it('says that it is off while the office gets no token as the application, tells the open pages, and pauses everything', async () => {
    const seen = (c: TestClient) => c.events.filter(e => e.kind === 'teams' && 'meetingEvents' in e);
    expect(seen(ada)).toEqual([]);
    // The token in use runs out, and Microsoft gives no new one: the client secret ran out, say.
    events().app = null;
    appTokenAnswer = 'refused';
    const posts = subscriptionCalls('POST').length, failed = audits('meeting.events.failed').length;
    await events().maintain();
    expect(audits('meeting.events.failed').slice(failed)).toMatchObject([{ what: 'token', code: 'no_application_token', retryInSeconds: 900 }]);
    expect((await ada.http('GET', '/api/me')).json.meetingEvents).toBe(false);
    await until(() => seen(ada).length === 1 && seen(ben).length === 1);
    expect(seen(ada)).toEqual([{ kind: 'teams', meetingEvents: false }]);
    // Guests are told nothing about it: for them it was never on.
    expect(seen(guest)).toEqual([]);
    // Nothing is asked of Microsoft while that lasts, however often the subscriptions are looked after.
    const tokens = appTokenScopes.length;
    await events().maintain(); await events().maintain();
    expect(appTokenScopes).toHaveLength(tokens);
    expect(subscriptionCalls('POST')).toHaveLength(posts);
    expect(audits('meeting.events.failed')).toHaveLength(failed + 1);
    // Meetings work all the same.
    expect((await ben.http('POST', '/api/teams/meeting')).json.url).toBe(roomUrl);
    // Later Microsoft gives a token again: on, and said.
    appTokenAnswer = 'ok';
    clock(16 * 60000);
    await events().maintain();
    clock();
    expect((await ada.http('GET', '/api/me')).json.meetingEvents).toBe(true);
    await until(() => seen(ada).length === 2);
    expect(seen(ada)[1]).toEqual({ kind: 'teams', meetingEvents: true });
  });

  it('keeps listening to the meeting of a group for five minutes after the group dissolved, for the same people', async () => {
    await ada.walkTo(...HALL.at(0, 0)); await ben.walkTo(...HALL.at(1, 0));
    await until(() => !!live.runtime.groupOf(ada.memberId));
    const group = live.runtime.groupOf(ada.memberId)!;
    const url = (await ada.http('POST', '/api/teams/meeting')).json.url;
    await until(() => !!subscriptionOf(url));
    const sub = subscriptionOf(url)!;
    // Listened to under a name made up for this meeting, not under the id of the group: ids of
    // groups start over with every restart, and a subscription from before must not fit a group of after.
    const stored = live.db.sql.prepare("SELECT meeting FROM graph_subscriptions WHERE meeting LIKE 'group:%'").all() as any[];
    expect(stored).toEqual([{ meeting: expect.stringMatching(/^group:[\w-]{12}$/) }]);
    expect(stored[0].meeting).not.toBe(`group:${group.id}`);
    await send(sub, callEvent('rosterUpdated', [person('p-ben-11', 'oid-b')]));
    await until(() => ada.byName('Ben')?.inMeeting === `group:${group.id}`);
    // Ben steps aside. The group is gone, the meeting waits: nobody is shown in a group that does not exist.
    await ben.walkTo(...HALL.at(10, 0));
    await until(() => !live.runtime.groupOf(ada.memberId));
    await until(() => ada.byName('Ben')?.inMeeting === null);
    expect(subscriptions.has(sub.id)).toBe(true);
    expect(wasDeleted(url)).toBe(false);
    // He comes back: a new group, the same meeting, and he is still in it.
    await ben.walkTo(...HALL.at(1, 0));
    await until(() => !!live.runtime.groupOf(ada.memberId));
    const again = live.runtime.groupOf(ada.memberId)!;
    expect(again.id).not.toBe(group.id);
    expect((await ben.http('POST', '/api/teams/meeting')).json).toEqual({ url, scope: 'group', id: again.id, created: false });
    await until(() => ada.byName('Ben')?.inMeeting === `group:${again.id}`);
    // Apart for more than five minutes, and Microsoft still reports Ben inside the call: the meeting
    // is offered to nobody any more, but it is neither deleted nor let go of. He may be talking in it.
    await ben.walkTo(...HALL.at(10, 0));
    await until(() => !live.runtime.groupOf(ada.memberId));
    const teams = live.teams as any;
    expect(events().inUse(stored[0].meeting)).toBe('occupied');
    teams.expireGroupMeetings(Date.now() + GROUP_GRACE_MS + 1000);
    await idle();
    expect(teams.groupMeetings.size).toBe(1);
    expect(subscriptions.has(sub.id)).toBe(true);
    expect(wasDeleted(url)).toBe(false);
    // The call ends. Now Microsoft's own word is that nobody is inside: the subscription and the
    // meeting are deleted there, as its organiser.
    await send(sub, callEvent('callEnded'));
    expect(events().inUse(stored[0].meeting)).toBe('empty');
    teams.expireGroupMeetings(Date.now() + GROUP_GRACE_MS + 1000);
    await until(() => !subscriptions.has(sub.id) && wasDeleted(url));
    expect(deletedMeetings.at(-1)).toEqual({ id: meetingIdOf(url), oid: 'oid-a' });
    expect(subscriptionCalls('DELETE').some(c => c.path === `/subscriptions/${sub.id}`)).toBe(true);
    expect(inMeeting(ben)).toBeNull();
    expect((live.db.sql.prepare("SELECT count(*) AS n FROM graph_subscriptions WHERE meeting LIKE 'group:%'").get() as any).n).toBe(0);
    // A late notification for it is nobody's.
    await send(sub, callEvent('rosterUpdated', [person('p-ben-12', 'oid-b')]));
    expect(inMeeting(ben)).toBeNull();
  });

  it('does not let a notification that arrives while a subscription is being removed bring a dead meeting back', async () => {
    const sub = subscriptionOf(roomUrl)!, key = `room:${boardroom}`;
    // Something else is under way at Microsoft, so the removal has to wait its turn.
    let release!: () => void;
    events().enqueue(() => new Promise<void>(resolve => { release = resolve; }));
    try {
      expect((await ada.http('POST', '/api/teams/zone/reset', { areaId: boardroom })).json.cleared).toBe(true);
      // The subscription still exists, here and at Microsoft, and what it sends carries the right secret.
      expect(events().subs.has(sub.id) && subscriptions.has(sub.id)).toBe(true);
      await send(sub, callEvent('rosterUpdated', [person('p-ben-r', 'oid-b')]));
      expect(inMeeting(ben)).toBeNull();
      expect(events().occupied(key)).toBe(false);
      expect(events().roster.has(key)).toBe(false);
    } finally { release(); }
    await until(() => !subscriptions.has(sub.id));
    expect(events().roster.has(key)).toBe(false);
    await ada.walkTo(...WILLOW.at(2, 0));
    roomUrl = (await ada.http('POST', '/api/teams/meeting')).json.url;
    await until(() => !!subscriptionOf(roomUrl));
  });

  it('ends listening to the meeting of a room when its link is thrown away', async () => {
    const sub = subscriptionOf(roomUrl)!;
    await send(sub, callEvent('rosterUpdated', [person('p-ben-13', 'oid-b')]));
    await until(() => inMeeting(ben) === `room:${boardroom}`);
    expect((await ada.http('POST', '/api/teams/zone/reset', { areaId: boardroom })).json.cleared).toBe(true);
    await until(() => !subscriptions.has(sub.id));
    expect(inMeeting(ben)).toBeNull();
    await ada.walkTo(...WILLOW.at(2, 0));
    roomUrl = (await ada.http('POST', '/api/teams/meeting')).json.url;
    await until(() => !!subscriptionOf(roomUrl));
  });

  it('does not let a failure while showing who is in become an error nobody caught', async () => {
    const sub = subscriptionOf(roomUrl)!;
    await send(sub, callEvent('rosterUpdated', [person('p-ben-f', 'oid-b')]));
    // The database stops answering, as it does once it is closed or while it is damaged.
    const findUser = live.db.findUser;
    live.db.findUser = () => { throw new Error('database is not open'); };
    const errors = audits('meeting.events.error').length;
    try {
      // The poll ends by showing everyone again, which asks the database who is who.
      await expect(live.teams!.poll()).resolves.toBeUndefined();
      await expect(live.teams!.poll()).resolves.toBeUndefined();
    } finally { live.db.findUser = findUser; }
    expect(audits('meeting.events.error').length).toBeGreaterThan(errors);
    expect(audits('meeting.events.error').at(-1)).toMatchObject({ detail: 'database is not open' });
    // And when the poll itself breaks, that is a line in the log, not the end of the process.
    const teams = live.teams as any, pollOnce = teams.pollOnce;
    teams.pollOnce = async () => { throw new Error('boom at https://graph.example.test/me/presence'); };
    try { await teams.polling; await expect(teams.poll()).resolves.toBeUndefined(); } finally { teams.pollOnce = pollOnce; }
    expect(audits('teams.poll.failed').at(-1)).toMatchObject({ detail: 'boom at [link]' });
    await send(sub, callEvent('callEnded'));
  });

  it('does not replace the link of a room after a day while Microsoft reports someone inside the meeting', async () => {
    const sub = subscriptionOf(roomUrl)!;
    await ada.walkTo(...HALL.at(0, 0));
    await send(sub, callEvent('rosterUpdated', [person('p-ada-2', 'oid-a')]));
    await until(() => inMeeting(ada) === `room:${boardroom}`);
    const saved = JSON.parse(live.db.setting(`teams.meeting.room.${boardroom}`)!);
    live.db.setSetting(`teams.meeting.room.${boardroom}`, JSON.stringify({ ...saved, at: Date.now() - 30 * 3600000 }));
    (live.teams as any).handedAt.clear();
    // Nobody stands in the room but Cleo, who asks. Ada sits in the meeting from elsewhere.
    await cleo.walkTo(...WILLOW.at(0, 0));
    expect((await cleo.http('POST', '/api/teams/meeting')).json).toMatchObject({ url: roomUrl, created: false });
    await send(sub, callEvent('callEnded'));
    await until(() => inMeeting(ada) === null);
    // Cleo was handed it a moment ago; that is a while back now.
    (live.teams as any).handedAt.clear();
    const next = await cleo.http('POST', '/api/teams/meeting');
    expect(next.json.created).toBe(true);
    expect(next.json.url).not.toBe(roomUrl);
    await until(() => !subscriptions.has(sub.id) && !!subscriptionOf(next.json.url));
    // Microsoft said that the call ended, and nobody joined since: the old meeting is deleted there too.
    await until(() => wasDeleted(roomUrl));
    roomUrl = next.json.url;
  });

  it('does not delete a meeting it has not heard everything about, and forgets its link all the same', async () => {
    const key = `room:${boardroom}`;
    await until(() => events().inUse(key) === 'empty');
    // What a restart leaves behind: the subscription is still there, but what happened in the
    // meeting while the office was away is not known. Someone may have joined in that time.
    (events() as any).wholeFrom.delete(key);
    expect(events().inUse(key)).toBe('unknown');
    const saved = JSON.parse(live.db.setting(`teams.meeting.room.${boardroom}`)!);
    live.db.setSetting(`teams.meeting.room.${boardroom}`, JSON.stringify({ ...saved, at: Date.now() - 30 * 3600000 }));
    (live.teams as any).handedAt.clear();
    const next = await cleo.http('POST', '/api/teams/meeting');
    expect(next.json.created).toBe(true);
    expect(next.json.url).not.toBe(roomUrl);
    await until(() => !!subscriptionOf(next.json.url));
    await idle();
    expect(wasDeleted(roomUrl)).toBe(false);
    expect(liveLogged.filter(l => l.audit === 'teams.meeting.kept').at(-1)).toMatchObject({ place: key, reason: expect.stringMatching(/not known to be empty.*stays at Microsoft/) });
    roomUrl = next.json.url;
  });

  it('meetingDisplay off: nobody is shown inside a meeting and Microsoft is told to stop reporting, and on it is asked again', async () => {
    const sub = subscriptionOf(roomUrl)!, key = `room:${boardroom}`;
    await send(sub, callEvent('callStarted'));
    await send(sub, callEvent('rosterUpdated', [person('p-ben-off', 'oid-b')]));
    await until(() => inMeeting(ben) === key);
    const gone = subscriptionCalls('DELETE').length;
    expect((await ada.http('POST', '/api/admin/settings', { meetingDisplay: false })).status).toBe(200);
    // Nobody is shown inside any more, at once, and the subscription is deleted at Microsoft and here.
    expect(inMeeting(ben)).toBeNull();
    await until(() => !subscriptions.has(sub.id));
    expect(subscriptionCalls('DELETE').slice(gone).map(c => c.path)).toContain(`/subscriptions/${sub.id}`);
    expect((live.db.sql.prepare('SELECT count(*) AS n FROM graph_subscriptions').get() as any).n).toBe(0);
    // Nothing is known about who is inside, and looking after the subscriptions asks for none while it is off.
    expect(events().occupied(key)).toBe(false);
    const posts = subscriptionCalls('POST').length;
    await events().maintain();
    expect(subscriptionCalls('POST')).toHaveLength(posts);
    // Switched on again: the meetings that are alive are subscribed to anew.
    expect((await ada.http('POST', '/api/admin/settings', { meetingDisplay: true })).status).toBe(200);
    await until(() => !!subscriptionOf(roomUrl));
    expect(subscriptionCalls('POST').length).toBeGreaterThan(posts);
    expect(inMeeting(ben)).toBeNull();
    const again = subscriptionOf(roomUrl)!;
    await send(again, callEvent('rosterUpdated', [person('p-ben-on', 'oid-b')]));
    await until(() => inMeeting(ben) === key);
    await send(again, callEvent('callEnded'));
    await until(() => inMeeting(ben) === null);
  });

  it('takes up its subscriptions after a restart: rooms stay, groups go, and nobody is known to be in', async () => {
    // A group with a meeting, and someone in the meeting of the room, at the moment the server stops.
    await ada.walkTo(...HALL.at(0, 0)); await ben.walkTo(...HALL.at(1, 0));
    await until(() => !!live.runtime.groupOf(ada.memberId));
    const groupUrl = (await ada.http('POST', '/api/teams/meeting')).json.url;
    await until(() => !!subscriptionOf(groupUrl));
    const groupSub = subscriptionOf(groupUrl)!, roomSub = subscriptionOf(roomUrl)!;
    await send(roomSub, callEvent('rosterUpdated', [person('p-ben-14', 'oid-b')]));
    await until(() => inMeeting(ben) === `room:${boardroom}`);
    const benId = ben.memberId, certificate = events().certificateId, posts = subscriptionCalls('POST').length;
    for (const c of [ada, ben, cleo, guest]) c.ws?.close();
    await live.close();
    // Stopping deletes nothing at Microsoft.
    expect(subscriptions.has(groupSub.id) && subscriptions.has(roomSub.id)).toBe(true);

    server = live = await startServer(settings({ dbPath: live.config.dbPath, rateLimits: { ...DEFAULT_RATE_LIMITS, graphHook: 6 } }));
    await until(() => !subscriptions.has(groupSub.id));
    expect(subscriptions.has(roomSub.id)).toBe(true);
    expect(subscriptionCalls('POST')).toHaveLength(posts);
    const kept = live.db.sql.prepare('SELECT id, meeting FROM graph_subscriptions').all() as any[];
    expect(kept).toContainEqual({ id: roomSub.id, meeting: `room:${boardroom}` });
    expect(kept.filter(r => !r.meeting.startsWith('room:'))).toEqual([]);
    // The same certificate, so what Microsoft sends for the old subscription can still be read.
    expect(events().certificateId).toBe(certificate);
    expect(live.runtime.store.get('space', 'main')!.meetingRooms).toContain(boardroom);
    expect([...live.runtime.members()].filter(m => m.inMeeting)).toEqual([]);
    // What the subscription of the group still sends is nobody's: not even the group that has its id now.
    await send(groupSub, callEvent('rosterUpdated', [person('p-ada-15', 'oid-a')]));
    expect([...live.runtime.members()].filter(m => m.inMeeting)).toEqual([]);
    // Ben is in the meeting of the room, Microsoft says. A restart took nobody out of the office
    // (runtime `restorePresent`): he is still in it, held without a page, so it shows.
    expect(live.runtime.member(benId)!.online).toBe(true);
    await send(roomSub, callEvent('rosterUpdated', [person('p-ben-15', 'oid-b')]));
    expect(events().occupied(`room:${boardroom}`)).toBe(true);
    await live.teams!.poll();
    expect(live.runtime.member(benId)!.inMeeting).toBe(`room:${boardroom}`);
    // He opens the office: it still shows.
    const back = new TestClient(live.base);
    back.cookie = ben.cookie;
    await back.connect();
    await live.teams!.poll();
    expect(live.runtime.member(benId)!.inMeeting).toBe(`room:${boardroom}`);
    // He closes the page and stays in the call. For a quarter of an hour that is still shown, then no longer,
    // and nothing sets it again while he is away.
    back.close();
    await until(() => !live.runtime.conns.has(benId));
    const runtime = live.runtime as any;
    clearTimeout(runtime.offlineTimers.get(benId));
    runtime.goOffline(benId);
    expect(live.runtime.member(benId)).toMatchObject({ online: false, inMeeting: `room:${boardroom}` });
    runtime.clearMeetingsOfAbsent(Date.now() + ABSENT_MEETING_MS - 1000);
    expect(live.runtime.member(benId)!.inMeeting).toBe(`room:${boardroom}`);
    runtime.clearMeetingsOfAbsent(Date.now() + ABSENT_MEETING_MS + 1000);
    expect(live.runtime.member(benId)!.inMeeting).toBeNull();
    await send(roomSub, callEvent('rosterUpdated', [person('p-ben-16', 'oid-b')]));
    await live.teams!.poll();
    expect(live.runtime.member(benId)!.inMeeting).toBeNull();
    // And the address is limited per address like everything else that is open to the world.
    let last = 0;
    for (let i = 0; i < 8; i++) last = (await post('notifications', { value: [] })).status;
    expect(last).toBe(429);
    expect((await fetch(`${live.base}/api/graph/notifications?validationToken=x`, { method: 'POST' })).status).toBe(429);
  });
});

describe('a meeting prepared in the background', () => {
  const MIA = { oid: 'oid-mia', name: 'Mia', preferred_username: 'mia@example.test' };
  const NOA = { oid: 'oid-noa', name: 'Noa', preferred_username: 'noa@example.test' };
  const OLE = { oid: 'oid-ole', name: 'Ole', preferred_username: 'ole@example.test' };
  const PIA = { oid: 'oid-pia', name: 'Pia', preferred_username: 'pia@example.test' };
  const LIMIT = 10;
  let first: typeof server, own: typeof server;
  let mia: TestClient, noa: TestClient, ole: TestClient, pia: TestClient;
  const lines: any[] = [];
  const prepare = (c: TestClient) => c.http('POST', '/api/teams/meeting/prepare');
  const press = (c: TestClient) => c.http('POST', '/api/teams/meeting');
  /** The page says it opened a link it kept, for the place it kept it for. */
  const report = (c: TestClient, key: string, url: string) => c.http('POST', '/api/teams/meeting', { opened: { key, url } });
  /** The office listens to that meeting, and has heard everything about it since. */
  const listened = async (url: string) => { await until(() => !!subscriptionOf(url)); await (own.teams!.events as any).queue; };
  const told = (c: TestClient) => c.events.filter(e => e.kind === 'meeting').length;
  const created = () => lines.filter(l => l.audit === 'meeting.create');
  const linkOf = (areaId: number) => JSON.parse(own.db.setting(`teams.meeting.room.${areaId}`) ?? 'null');
  /** Sends something to a client that arrives after everything sent before it. */
  const caughtUp = async (c: TestClient) => {
    const waves = c.events.filter(e => e.kind === 'wave').length;
    const from = c === mia ? noa : mia;
    await from.result(from.act('social.wave', { memberId: c.memberId }));
    await until(() => c.events.filter(e => e.kind === 'wave').length > waves);
  };

  beforeAll(async () => {
    first = server;
    server = own = await startServer({
      devLogin: true, publicUrl: 'https://office.test', teamsApp: true, ownerEmails: ['mia@example.test'],
      // Small enough to run into within a test, per member and minute.
      rateLimits: { ...DEFAULT_RATE_LIMITS, meeting: LIMIT },
      entra: { tenantId: TENANT, clientId: CLIENT, clientSecret: 'secret', issuer },
      teams: { graphUrl, pollMs: 3600000 },
      // Preparing needs the reports of who is inside: without them a prepared meeting could never be deleted.
      meetingEvents: { graphBase: graphUrl, scope: 'https://graph.test/.default', cert: null, key: null, checkMs: 3600000, retryMs: 15 * 60000, presenceGraceMs: 10 * 60000, answerMs: 2000 },
      log: true, logStream: { write: (line: string) => { lines.push(JSON.parse(line)); } },
    });
    mia = await signIn(MIA); noa = await signIn(NOA); ole = await signIn(OLE); pia = await signIn(PIA);
    // Figures stay where these tests put them: nobody walks back to the desk on hanging up (home-walks.test.ts).
    own.runtime.setSwitch(mia.memberId, 'meetingWalk', false);
    expect(await connectTeams(mia, MIA)).toMatch(/teams=connected/);
    await (own.teams as any).polling;
    await mia.connect(); await noa.connect(); await ole.connect(); await pia.connect();
  });
  afterAll(async () => {
    for (const c of [mia, noa, ole, pia]) c.ws?.close();
    await own.close();
    server = first;
  });

  it('makes the meeting of a conversation once, for everyone in it, and tells nobody', async () => {
    await mia.walkTo(...HALL.at(0, 0)); await noa.walkTo(...HALL.at(1, 0));
    await until(() => !!own.runtime.groupOf(mia.memberId) && own.runtime.groupOf(mia.memberId)?.id === own.runtime.groupOf(noa.memberId)?.id);
    const group = own.runtime.groupOf(mia.memberId)!;
    const before = meetings, heard = told(noa);
    const r = await prepare(mia);
    expect(r.status).toBe(200);
    expect(r.json).toEqual({ url: `https://teams.example.test/l/meeting-${before + 1}`, scope: 'group', id: group.id });
    expect(meetings).toBe(before + 1);
    // Asked again, and by Noa, who has not connected Teams: the same link, and nothing more asked of Microsoft.
    expect((await prepare(mia)).json.url).toBe(r.json.url);
    expect((await prepare(noa)).json.url).toBe(r.json.url);
    expect(meetings).toBe(before + 1);
    // Nobody sees anything of it: no flag on the group, no notice, no line in the log.
    await caughtUp(noa);
    expect(own.runtime.groupOf(mia.memberId)!.meeting).toBe(false);
    expect(noa.mirror.confirmed.get('group', group.id)?.meeting).toBe(false);
    expect(told(noa)).toBe(heard);
    expect(created()).toEqual([]);
    expect(JSON.stringify(noa.events)).not.toContain('teams.example.test');
  });

  it('opens it for everyone at the press: the flag, the notice and the line in the log come then', async () => {
    const group = own.runtime.groupOf(mia.memberId)!;
    const before = meetings, heard = told(mia);
    // Noa presses: Noa has no Teams of their own, and needs none, since the meeting is there.
    const r = await press(noa);
    expect(r.json).toMatchObject({ scope: 'group', id: group.id, created: true, url: 'https://teams.example.test/l/meeting-' + before });
    expect(meetings).toBe(before);
    await until(() => told(mia) > heard);
    expect(mia.events.filter(e => e.kind === 'meeting').at(-1)).toEqual({ kind: 'meeting', from: noa.memberId, scope: 'group', id: group.id });
    await until(() => mia.mirror.confirmed.get('group', group.id)?.meeting === true);
    expect(created().map(l => [l.memberId, l.where])).toEqual([[noa.memberId, 'conversation']]);
    // The next press opens what is open: nobody is told twice.
    expect((await press(mia)).json).toMatchObject({ url: r.json.url, created: false });
    expect(created()).toHaveLength(1);
    // Preparing an open meeting changes nothing either.
    expect((await prepare(mia)).json.url).toBe(r.json.url);
    expect(own.runtime.groupOf(mia.memberId)!.meeting).toBe(true);
  });

  it('leaves no trace of a conversation that ended before anyone pressed, and tells only who held the link that it is gone', async () => {
    await noa.walkTo(...HALL.at(10, 0));
    await until(() => !own.runtime.groupOf(mia.memberId));
    // The open meeting of before waits for its people as always. Drop it, so that this test starts clean.
    const teams = own.teams as any;
    await idle();
    teams.expireGroupMeetings(Date.now() + GROUP_GRACE_MS + 1000);
    await until(() => mia.events.some(e => e.kind === 'meetingGone'));
    expect(mia.events.filter(e => e.kind === 'meetingGone')).toEqual([{ kind: 'meetingGone', key: expect.stringMatching(/^group:/), unopened: false }]);
    const kept = lines.filter(l => l.audit === 'teams.meeting.kept').length;
    await mia.walkTo(...HALL.at(9, 0));
    await until(() => !!own.runtime.groupOf(mia.memberId));
    const key = `group:${own.runtime.groupOf(mia.memberId)!.id}`;
    const url = (await prepare(mia)).json.url as string;
    expect(url).toMatch(/meeting-/);
    // Listened to from the moment it was made.
    await listened(url);
    const heard = told(noa), goneForNoa = noa.events.filter(e => e.kind === 'meetingGone').length;
    await mia.walkTo(...HALL.at(0, 0));
    await until(() => !own.runtime.groupOf(mia.memberId));
    expect(teams.groupMeetings.size).toBe(1);
    teams.expireGroupMeetings(Date.now() + GROUP_GRACE_MS + 1000);
    expect(teams.groupMeetings.size).toBe(0);
    await idle();
    // Microsoft has said nothing about anyone inside since the office began to listen: it is
    // known to be empty, and goes at Microsoft too. Without that word it would stay (group-meetings.test.ts).
    await until(() => wasDeleted(url));
    expect(lines.filter(l => l.audit === 'teams.meeting.kept')).toHaveLength(kept);
    // Mia, who held the link, is told it is gone (no link in it). Noa, who never asked, hears nothing.
    await until(() => mia.events.filter(e => e.kind === 'meetingGone').length === 2);
    expect(mia.events.filter(e => e.kind === 'meetingGone').at(-1)).toEqual({ kind: 'meetingGone', key, unopened: true });
    await caughtUp(noa);
    expect(noa.events.filter(e => e.kind === 'meetingGone')).toHaveLength(goneForNoa);
    expect(told(noa)).toBe(heard);
    expect(created()).toHaveLength(1);
  });

  it('makes the meeting of a room without showing it, and shows it at the press', async () => {
    await mia.walkTo(...WILLOW.at(2, 0)); await noa.walkTo(...WILLOW.at(0, 0));
    const room = own.runtime.placeOf(mia.memberId)! as { scope: 'room'; id: number };
    expect(room).toMatchObject({ scope: 'room', name: 'Willow' });
    const heard = told(noa);
    const r = await prepare(mia);
    expect(r.json).toMatchObject({ scope: 'room', id: room.id, zone: 'Willow' });
    expect(linkOf(room.id)).toMatchObject({ url: r.json.url, prepared: true });
    await caughtUp(noa);
    expect(noa.mirror.confirmed.get('space', 'main')!.meetingRooms).not.toContain(room.id);
    expect(told(noa)).toBe(heard);
    // Mia's page opened the link and says so. A report for another place, or for another link, opens nothing.
    expect(await report(mia, 'group:elsewhere', r.json.url)).toMatchObject({ status: 409, json: { code: 'stale_report' } });
    expect(await report(mia, `room:${room.id}`, 'https://teams.example.test/l/not-this-one')).toMatchObject({ status: 409, json: { code: 'stale_report' } });
    expect(linkOf(room.id).prepared).toBe(true);
    expect(told(noa)).toBe(heard);
    expect((await report(mia, `room:${room.id}`, r.json.url)).json).toMatchObject({ url: r.json.url, created: true });
    await until(() => noa.mirror.confirmed.get('space', 'main')!.meetingRooms.includes(room.id));
    expect(linkOf(room.id).prepared).toBeUndefined();
    await until(() => told(noa) > heard);
    expect(created().at(-1)).toMatchObject({ memberId: mia.memberId, where: 'room Willow' });
  });

  it('does not let a late report open the meeting of a place the person walked to since', async () => {
    // Ole stands alone in a room nobody has a meeting for; his page reports opening the meeting of the room before.
    await ole.walkTo(...ZELKOVA.at(0, 0));
    const zelkova = own.runtime.placeOf(ole.memberId)! as { scope: 'room'; id: number };
    const before = meetings;
    expect(await report(ole, 'room:40', 'https://teams.example.test/l/meeting-1')).toMatchObject({ status: 409, json: { code: 'stale_report' } });
    expect(meetings).toBe(before);
    expect(linkOf(zelkova.id)).toBeNull();
    expect(own.runtime.switchOn('teamsMeetings')).toBe(true);
  });

  it('prepares nothing while the office does not hear who is inside its meetings', async () => {
    const events = own.teams!.events as any;
    events.ok = false;
    try { expect(await prepare(mia)).toMatchObject({ status: 200, json: { url: null, code: 'no_events' } }); } finally { events.ok = true; }
    // Nor while Microsoft refuses subscriptions, until the pause after the refusal is over.
    events.granting = false; events.refusal = { at: Date.now() + 60000, wait: 60000 };
    try { expect(await prepare(mia)).toMatchObject({ status: 200, json: { url: null, code: 'no_events' } }); } finally { events.refusal = { at: 0, wait: 0 }; }
    expect(events.subscribing).toBe(true);
  });

  it('answers what stands in the way with no link instead of an error, and gives guests nothing', async () => {
    expect((await new TestClient(own.base).http('POST', '/api/teams/meeting/prepare')).status).toBe(401);
    await ole.walkTo(...HALL.at(20, 2));
    expect(await prepare(ole)).toMatchObject({ status: 200, json: { url: null, code: 'nobody_here' } });
    const invite = (await mia.http('POST', '/api/invites', {})).json.url as string;
    const guest = new TestClient(own.base);
    expect((await guest.http('POST', '/api/invites/accept', { token: new URL(invite).searchParams.get('invite'), name: 'Gus' })).status).toBe(200);
    expect(await prepare(guest)).toMatchObject({ status: 200, json: { url: null, code: 'not_admitted' } });
    await guest.connect();
    await mia.result(mia.act('guest.admit', { memberId: guest.memberId }));
    await until(() => !guest.me.waiting);
    expect(await prepare(guest)).toMatchObject({ status: 200, json: { url: null, code: 'guest' } });
    guest.close();
  });

  it('keeps to the limit on asking for meetings without ever making the button wait', async () => {
    // Pia stands in the room whose meeting is open. So many preparations a minute, then no more.
    await pia.walkTo(...WILLOW.at(1, 1));
    expect(own.runtime.placeOf(pia.memberId)).toMatchObject({ scope: 'room', name: 'Willow' });
    for (let i = 0; i < LIMIT; i++) expect((await prepare(pia)).json.url, `preparation ${i}`).toMatch(/^https:/);
    expect(await prepare(pia)).toMatchObject({ status: 200, json: { url: null, code: 'rate_limited' } });
    // The button has a limit of its own, and preparing used none of it.
    for (let i = 0; i < LIMIT; i++) expect((await press(pia)).status, `press ${i}`).toBe(200);
    expect((await press(pia)).status).toBe(429);
  });

  it('prepares nothing while the button has to wait', async () => {
    // Ole has no Teams and nobody opened a meeting where he stands: refused, and counted (with the report of before).
    await ole.walkTo(...ZELKOVA.at(0, 0));
    for (let i = 0; i < LIMIT - 1; i++) expect((await press(ole)).status).toBe(409);
    expect((await press(ole)).status).toBe(429);
    expect(await prepare(ole)).toMatchObject({ status: 200, json: { url: null, code: 'rate_limited' } });
  });
});

describe('the certificate the office makes for itself', () => {
  it('is a version 3 certificate around a 2048 bit RSA key, with a fresh serial number each time', () => {
    const a = selfSigned(), b = selfSigned();
    const cert = new X509Certificate(a.der);
    expect(cert.subject).toBe('CN=virtual-office');
    expect(cert.issuer).toBe('CN=virtual-office');
    expect(cert.publicKey.asymmetricKeyDetails).toMatchObject({ modulusLength: 2048 });
    expect(cert.checkPrivateKey(a.key)).toBe(true);
    expect(cert.verify(new X509Certificate(b.der).publicKey)).toBe(false);
    expect(cert.serialNumber).not.toBe(new X509Certificate(b.der).serialNumber);
    expect(a.id).not.toBe(b.id);
  });

  it('is replaced by GRAPH_CERT and GRAPH_KEY when an operator brings their own, and then nothing of it is stored', async () => {
    const own = selfSigned();
    const pem = new X509Certificate(own.der).toString(), key = own.key.export({ type: 'pkcs8', format: 'pem' }) as string;
    // Once as the text itself, once as one line of base64, the way it fits into an environment variable.
    for (const [cert, secret] of [[pem, key], [Buffer.from(pem).toString('base64'), Buffer.from(key).toString('base64')], [own.der.toString('base64'), Buffer.from(key).toString('base64')]]) {
      const s = await startServer({
        publicUrl: 'https://office.test', entra: { tenantId: TENANT, clientId: CLIENT, clientSecret: 'secret', issuer }, teams: { graphUrl, pollMs: 100000 },
        meetingEvents: { graphBase: graphUrl, scope: 'x', cert, key: secret, checkMs: 3600000, retryMs: 1000, presenceGraceMs: 0, answerMs: 2000 },
      });
      expect(s.teams!.events!.certificateId).toBe(own.id);
      expect(JSON.stringify(s.db.sql.prepare('SELECT value FROM settings').all())).not.toMatch(/PRIVATE KEY|"key"/);
      await s.close();
    }
  });
});
