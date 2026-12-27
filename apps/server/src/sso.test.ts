/** Microsoft sign-in against a mock OpenID provider that issues whatever token a test asks for. */
import { createHash, randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { SignJWT, exportJWK, generateKeyPair } from 'jose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_RATE_LIMITS, TEAMS_CLIENTS, startWarnings } from './config.ts';
import { startServer } from './testkit.ts';

const TENANT = '11111111-2222-3333-4444-555555555555';
const CLIENT = 'office-client-id';

let provider: Server, issuer = '', server: Awaited<ReturnType<typeof startServer>>;
let keys: Awaited<ReturnType<typeof generateKeyPair>>;
/** What the token endpoint returns for the next code. */
let nextClaims: Record<string, unknown> = {};
let nextOptions: { audience?: string; expiresIn?: number; issuer?: string } = {};

beforeAll(async () => {
  keys = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(keys.publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };
  provider = createServer(async (req, res) => {
    const send = (body: unknown) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(body)); };
    if (req.url?.endsWith('/.well-known/openid-configuration')) {
      return send({
        issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/keys`,
        response_types_supported: ['code'], subject_types_supported: ['pairwise'], id_token_signing_alg_values_supported: ['RS256'],
      });
    }
    if (req.url?.endsWith('/keys')) return send({ keys: [jwk] });
    if (req.url?.endsWith('/token')) {
      const now = Math.floor(Date.now() / 1000);
      // `acct: 0`: a member of the tenant, as a registration with the optional claim says it in every ID token.
      const idToken = await new SignJWT({ tid: TENANT, oid: 'object-1', name: 'Mira', preferred_username: 'mira@example.test', acct: 0, ...nextClaims })
        .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
        .setIssuer(nextOptions.issuer ?? issuer).setAudience(nextOptions.audience ?? CLIENT).setSubject('pairwise-subject')
        .setIssuedAt(now - 5).setExpirationTime(now + (nextOptions.expiresIn ?? 300))
        .sign(keys.privateKey);
      return send({ access_token: 'at', token_type: 'Bearer', expires_in: 300, id_token: idToken });
    }
    res.statusCode = 404; res.end();
  });
  await new Promise<void>(r => provider.listen(0, '127.0.0.1', r));
  issuer = `http://127.0.0.1:${(provider.address() as any).port}/${TENANT}/v2.0`;
  server = await startServer({
    devLogin: false, publicUrl: 'http://office.test', ownerEmails: ['boss@example.test'],
    teamsApp: true,
    entra: { tenantId: TENANT, clientId: CLIENT, clientSecret: 'secret', issuer },
  });
});
afterAll(async () => { await server.close(); provider.close(); });

/** Runs the whole flow the way a browser would and returns where it ends. */
async function signIn(claims: Record<string, unknown> = {}, options: typeof nextOptions & { tamperState?: boolean; ownNonce?: boolean } = {}, at: { base: string } = server) {
  const jar = new Map<string, string>();
  const call = async (path: string) => {
    const res = await fetch(at.base + path, { redirect: 'manual', headers: { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') } });
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(';');
      const i = pair.indexOf('=');
      if (pair.slice(i + 1)) jar.set(pair.slice(0, i), pair.slice(i + 1)); else jar.delete(pair.slice(0, i));
    }
    return res;
  };
  const start = await call('/api/auth/start');
  const authorize = new URL(start.headers.get('location')!);
  nextClaims = { nonce: options.ownNonce ? 'replayed-nonce' : authorize.searchParams.get('nonce'), ...claims };
  nextOptions = options;
  const state = options.tamperState ? 'other-state' : authorize.searchParams.get('state');
  const callback = await call(`/api/auth/callback?code=abc&state=${state}`);
  const me = await call('/api/me');
  return { authorize, location: callback.headers.get('location') ?? '', status: callback.status, me: me.status === 200 ? await me.json() as any : null };
}

describe('Microsoft sign-in', () => {
  it('is the only method offered and the development login is gone', async () => {
    const me = await (await fetch(server.base + '/api/me')).json() as any;
    expect(me).toMatchObject({ sso: true, devLogin: false });
    expect((await fetch(server.base + '/api/auth/dev', { method: 'POST' })).status).toBe(404);
  });
  it('sends the browser to the tenant with a code challenge, state and nonce', async () => {
    const { authorize } = await signIn();
    expect(authorize.origin + authorize.pathname).toBe(`${issuer}/authorize`);
    expect(authorize.searchParams.get('redirect_uri')).toBe('http://office.test/api/auth/callback');
    expect(authorize.searchParams.get('scope')).toBe('openid profile email');
    expect(authorize.searchParams.get('code_challenge_method')).toBe('S256');
    expect(authorize.searchParams.get('client_id')).toBe(CLIENT);
  });
  it('signs a member of the tenant in and attaches the desk seeded for them', async () => {
    const r = await signIn();
    expect(r.location).toBe('http://office.test/');
    expect(r.me).toMatchObject({ role: 'member', user: { name: 'Mira', email: 'mira@example.test' } });
    expect(server.runtime.member(r.me.memberId)!.deskId).not.toBeNull();
  });
  it('recognises the same person again by tenant and object id, also after a change of name and address', async () => {
    const first = await signIn();
    const again = await signIn({ name: 'Mira Renamed', preferred_username: 'mira.new@example.test' });
    expect(again.me.memberId).toBe(first.me.memberId);
    expect(again.me.user.name).toBe('Mira Renamed');
  });
  it('makes the addresses in OWNER_EMAILS owners', async () => {
    const r = await signIn({ oid: 'object-boss', name: 'Boss', preferred_username: 'Boss@Example.test' });
    expect(r.me.role).toBe('owner');
  });
  it('takes the sign-in name as the address, before a mail address that differs from it', async () => {
    const r = await signIn({ oid: 'object-alias', name: 'Alia', preferred_username: 'alia@example.test', email: 'alia.alias@mail.example.test' });
    expect(r.me.user).toEqual({ name: 'Alia', email: 'alia@example.test', msName: 'Alia', chosenName: false, teamsUser: { oid: expect.any(String), tid: expect.any(String) } });
    // Without a sign-in name: the one of version 1 tokens, then what else there is.
    expect((await signIn({ oid: 'object-upn', name: 'Udo', preferred_username: undefined, upn: 'udo@example.test', email: 'udo.mail@example.test' })).me.user.email).toBe('udo@example.test');
    expect((await signIn({ oid: 'object-mail', name: 'Mia', preferred_username: undefined, email: 'mia@example.test' })).me.user.email).toBe('mia@example.test');
  });
  it('keeps the name and the address on file when a token comes without them', async () => {
    const first = await signIn({ oid: 'object-bare', name: 'Bea', preferred_username: 'bea@example.test' });
    const bare = await signIn({ oid: 'object-bare', name: undefined, preferred_username: undefined });
    expect(bare.me.memberId).toBe(first.me.memberId);
    expect(bare.me.user).toEqual({ name: 'Bea', email: 'bea@example.test', msName: 'Bea', chosenName: false, teamsUser: { oid: expect.any(String), tid: expect.any(String) } });
    // Someone new without a name is called by the address, and without either is still let in.
    expect((await signIn({ oid: 'object-noname', name: undefined, preferred_username: 'nora@example.test' })).me.user).toEqual({ name: 'nora', email: 'nora@example.test', msName: 'nora', chosenName: false, teamsUser: { oid: expect.any(String), tid: expect.any(String) } });
    expect((await signIn({ oid: 'object-nothing', name: undefined, preferred_username: undefined })).me.user).toEqual({ name: 'Unnamed', email: '', msName: 'Unnamed', chosenName: false, teamsUser: { oid: expect.any(String), tid: expect.any(String) } });
  });
  const refused = async (claims: Record<string, unknown>, options: Parameters<typeof signIn>[1], reason: RegExp) => {
    const r = await signIn({ oid: `object-${Math.random()}`, ...claims }, options);
    expect(r.me).toBeNull();
    expect(decodeURIComponent(r.location) + r.status).toMatch(reason);
  };
  it('refuses an account from another tenant', () => refused({ tid: 'another-tenant' }, {}, /another tenant/));
  it('refuses an external guest account of the tenant', () => refused({ acct: 1 }, {}, /guest accounts/));
  describe('and the acct claim of the ID token', () => {
    /** An office of its own on the same tenant, with its log, so the counts of the tests above stay out of it. */
    const office = async (over: Parameters<typeof startServer>[0] = {}) => {
      const lines: any[] = [];
      const s = await startServer({
        devLogin: false, publicUrl: 'http://office.test', entra: { tenantId: TENANT, clientId: CLIENT, clientSecret: 'secret', issuer },
        rateLimits: { ...DEFAULT_RATE_LIMITS, signIn: 2 }, log: true, logStream: { write: line => { lines.push(JSON.parse(line)); } }, ...over,
      });
      return { s, lines, audits: (kind: string) => lines.filter(l => l.audit === kind) };
    };
    const users = (s: typeof server, subject: string) => s.db.sql.prepare('SELECT count(*) AS n FROM users WHERE subject = ?').get(subject);

    it('refuses a token without it, says so on the sign-in card and in the log, and does not count it as a failed attempt', async () => {
      const { s, audits } = await office();
      try {
        // More of them than failed sign-ins are allowed: everyone gets this answer until the registration is updated.
        for (let i = 0; i < 4; i++) {
          const r = await signIn({ oid: 'object-no-acct', acct: undefined }, {}, s);
          expect(r.me).toBeNull();
          // The page shows what follows `signin=` on the sign-in card.
          expect(r.location).toBe(`http://office.test/?signin=${encodeURIComponent("this office's sign-in is not set up completely")}&code=teams_not_set_up`);
        }
        expect(audits('signin.refused')).toHaveLength(4);
        expect(audits('signin.refused')[0]).toMatchObject({ method: 'entra', reason: expect.stringMatching(/sign-in is not set up completely: the token carries no acct claim.*ID token.*teams-app-entra\.sh/) });
        expect(audits('signin')).toHaveLength(0);
        expect(users(s, 'object-no-acct')).toEqual({ n: 0 });
        // A value nobody documented is no member either.
        for (const acct of [null, 2, 'member']) expect((await signIn({ oid: 'object-no-acct', acct }, {}, s)).me).toBeNull();
        expect(users(s, 'object-no-acct')).toEqual({ n: 0 });
        expect((await signIn({ oid: 'object-member', acct: 0 }, {}, s)).me).toMatchObject({ role: 'member' });
      } finally { await s.close(); }
    });

    it('refuses acct 1 as a guest account, and that does count', async () => {
      const { s, audits } = await office();
      try {
        for (const acct of [1, '1']) {
          const r = await signIn({ oid: 'object-guest', acct }, {}, s);
          expect(r.me).toBeNull();
          expect(decodeURIComponent(r.location)).toMatch(/signin=external guest accounts cannot sign in&code=guest_account$/);
        }
        expect(audits('signin.refused').map(l => l.reason)).toEqual(['external guest accounts cannot sign in', 'external guest accounts cannot sign in']);
        expect(users(s, 'object-guest')).toEqual({ n: 0 });
        // Two failed attempts from this address: the third is told to wait, whoever it is.
        expect((await signIn({ oid: 'object-member', acct: 0 }, {}, s)).status).toBe(429);
      } finally { await s.close(); }
    });

    it('takes acct 0 as a member of the tenant, as a number and as a text', async () => {
      const { s, audits } = await office();
      try {
        for (const acct of [0, '0']) {
          const r = await signIn({ oid: `object-member-${typeof acct}`, acct }, {}, s);
          expect(r.location).toBe('http://office.test/');
          expect(r.me).toMatchObject({ role: 'member' });
        }
        expect(audits('signin').map(l => l.acct)).toEqual([undefined, undefined]);
        expect(startWarnings(s.config, false).join('\n')).not.toMatch(/TEAMS_REQUIRE_ACCT/);
      } finally { await s.close(); }
    });

    it('with TEAMS_REQUIRE_ACCT=0 takes a token without it, marks it in the log, warns at start, and still refuses a guest', async () => {
      const { s, audits } = await office({ teamsRequireAcct: false });
      try {
        // The switch is one for both ways in, so the warning comes without the Teams app too.
        expect(startWarnings(s.config, false)).toContainEqual(expect.stringMatching(/TEAMS_REQUIRE_ACCT is 0.*in the browser and inside Teams.*guest/));
        expect((await signIn({ oid: 'object-old', acct: undefined }, {}, s)).me).toMatchObject({ role: 'member' });
        expect((await signIn({ oid: 'object-new', acct: 0 }, {}, s)).me).toMatchObject({ role: 'member' });
        expect((await signIn({ oid: 'object-guest', acct: 1 }, {}, s)).me).toBeNull();
        expect(audits('signin').map(l => l.acct)).toEqual(['missing', undefined]);
      } finally { await s.close(); }
    });
  });
  it('refuses a token for another application', () => refused({}, { audience: 'someone-else' }, /token rejected/));
  it('refuses a token from another issuer', () => refused({}, { issuer: 'http://evil.test' }, /token rejected/));
  it('refuses a replayed nonce', () => refused({}, { ownNonce: true }, /token rejected/));
  it('refuses an expired token', () => refused({}, { expiresIn: -600 }, /token rejected/));
  it('refuses a callback with a foreign state', () => refused({}, { tamperState: true }, /token rejected/));
  it('refuses a callback without the flow cookie', async () => {
    expect((await fetch(server.base + '/api/auth/callback?code=abc&state=x', { redirect: 'manual' })).status).toBe(400);
  });
  it('hands the desktop wrapper a one-time code instead of a session, traded only with the secret it started with (PKCE)', async () => {
    // A desktop app from before PKCE is told to update, by the office page in the browser it opened.
    for (const old of ['/api/auth/start?desktop=1', '/api/auth/start?desktop=1&challenge=plain-text-verifier']) {
      const outdated = await fetch(server.base + old, { redirect: 'manual' });
      expect(outdated.status).toBe(302);
      expect(outdated.headers.get('location')).toMatch(/^http:\/\/office\.test\/\?signin=.+&code=desktop_outdated$/);
      expect(outdated.headers.getSetCookie().join()).not.toMatch(/vo_signin/);
    }
    const desktopSignIn = async () => {
      const verifier = randomBytes(32).toString('base64url');
      const challenge = createHash('sha256').update(verifier).digest('base64url');
      const start = await fetch(`${server.base}/api/auth/start?desktop=1&challenge=${challenge}`, { redirect: 'manual' });
      const cookie = start.headers.getSetCookie().map(c => c.split(';')[0]).join('; ');
      const authorize = new URL(start.headers.get('location')!);
      nextClaims = { nonce: authorize.searchParams.get('nonce') }; nextOptions = {};
      const callback = await fetch(`${server.base}/api/auth/callback?code=abc&state=${authorize.searchParams.get('state')}`, { redirect: 'manual', headers: { cookie } });
      const target = new URL(callback.headers.get('location')!);
      expect(target.protocol).toBe('virtualoffice:');
      // The browser that only carried the sign-in keeps no session.
      expect(callback.headers.getSetCookie().join()).not.toMatch(/vo_session=[^;]/);
      return { code: target.searchParams.get('code')!, verifier };
    };
    const exchange = (code: string, verifier?: string) => fetch(server.base + '/api/auth/desktop-exchange', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, verifier }) });
    // A program that caught the code, without the secret: refused, and the code is used up.
    const caught = await desktopSignIn();
    expect((await exchange(caught.code)).status).toBe(400);
    expect((await exchange(caught.code, randomBytes(32).toString('base64url'))).status).toBe(400);
    expect((await exchange(caught.code, caught.verifier)).status).toBe(400);
    const own = await desktopSignIn();
    const ok = await exchange(own.code, own.verifier);
    expect(ok.status).toBe(200);
    expect(ok.headers.getSetCookie().join()).toMatch(/vo_session=.+HttpOnly/);
    expect((await exchange(own.code, own.verifier)).status).toBe(400);
  });

  describe('inside Microsoft Teams', () => {
    /** A token the way Teams hands one to the page it embeds. */
    const TEAMS_CLIENT = TEAMS_CLIENTS[0].id;
    const teamsClaims = (claims: Record<string, unknown> = {}) => ({ tid: TENANT, oid: 'object-teams', name: 'Tessa', preferred_username: 'tessa@example.test', scp: 'access_as_user', azp: TEAMS_CLIENT, acct: 0, ...claims });
    const teamsToken = async (claims: Record<string, unknown> = {}, audience = `api://office.test/${CLIENT}`, options: { issuer?: string; expiresIn?: number | null; key?: CryptoKey } = {}) => {
      const now = Math.floor(Date.now() / 1000);
      const jwt = new SignJWT(teamsClaims(claims))
        .setProtectedHeader({ alg: 'RS256', kid: 'k1' }).setIssuer(options.issuer ?? issuer).setAudience(audience).setIssuedAt(now - 5);
      if (options.expiresIn !== null) jwt.setExpirationTime(now + (options.expiresIn ?? 300));
      return jwt.sign(options.key ?? keys.privateKey);
    };
    const refusedWith = async (token: string, reason: RegExp, code = 'token_rejected') => {
      const res = await post(token);
      expect(res.status).toBe(401);
      const body = await res.json() as any;
      expect(body.code).toBe(code);
      expect(body.error).toMatch(reason);
    };
    const me = async (res: Response) => {
      const cookie = res.headers.getSetCookie().find(c => c.startsWith('vo_session_teams='))!.split(';')[0];
      return await (await fetch(server.base + '/api/me', { headers: { cookie } })).json() as any;
    };
    const post = (token: string, headers: Record<string, string> = {}) =>
      fetch(server.base + '/api/auth/teams', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ token }) });

    it('lets Teams, and nobody else, show the office in a frame', async () => {
      const res = await fetch(server.base + '/api/me');
      // Teams only: not Outlook, not the Microsoft 365 app, which can show Teams apps as well.
      expect(res.headers.get('content-security-policy')).toMatch(/; frame-ancestors 'self' https:\/\/teams\.microsoft\.com https:\/\/\*\.teams\.microsoft\.com https:\/\/teams\.cloud\.microsoft$/);
      expect(res.headers.get('x-frame-options')).toBeNull();
    });
    it('signs in with the token Teams gives the page', async () => {
      const res = await post(await teamsToken());
      expect(res.status).toBe(200);
      const cookie = res.headers.getSetCookie().find(c => c.startsWith('vo_session_teams='))!;
      expect(cookie).toMatch(/HttpOnly/);
      const me = await (await fetch(server.base + '/api/me', { headers: { cookie: cookie.split(';')[0] } })).json() as any;
      expect(me.user).toEqual({ name: 'Tessa', email: 'tessa@example.test', msName: 'Tessa', chosenName: false, teamsUser: { oid: expect.any(String), tid: expect.any(String) } });
    });
    it('refuses tokens for another app, another tenant, another purpose, and guests', async () => {
      expect((await post(await teamsToken({}, 'api://elsewhere.test/other-app'))).status).toBe(401);
      expect((await post(await teamsToken({ tid: 'another-tenant' }))).status).toBe(401);
      expect((await post(await teamsToken({ scp: 'User.Read' }))).status).toBe(401);
      expect((await post(await teamsToken({ acct: 1 }))).status).toBe(401);
      expect((await post('not-a-token')).status).toBe(401);
    });
    it('tells members of the tenant from external guests by the acct claim, and takes no token without it', async () => {
      // 0: a member. Microsoft writes numbers, but a text is read the same.
      for (const acct of [0, '0']) expect((await post(await teamsToken({ oid: 'object-member', acct }))).status).toBe(200);
      // 1: an external guest account of the tenant.
      for (const acct of [1, '1']) await refusedWith(await teamsToken({ oid: 'object-guest', acct }), /external guest accounts cannot sign in/, 'guest_account');
      // No claim: the app registration does not put it into access tokens yet. A code of its own,
      // because nothing is wrong with the person, and a guest must not pass as a member meanwhile.
      for (const acct of [undefined, null, 2, 'member']) {
        const res = await post(await teamsToken({ oid: 'object-unknown', acct }));
        expect(res.status).toBe(401);
        expect(await res.json()).toEqual({ error: 'this office is not set up for Teams sign-in yet', code: 'teams_not_set_up' });
      }
      expect(server.db.sql.prepare("SELECT count(*) AS n FROM users WHERE subject IN ('object-guest', 'object-unknown')").get()).toEqual({ n: 0 });
    });
    it('takes a token only from a Microsoft Teams client', async () => {
      // Another application of the tenant that was allowed the scope, and a token that names no application.
      await refusedWith(await teamsToken({ azp: '00000000-aaaa-bbbb-cccc-000000000000' }), /not issued to a Microsoft Teams client/);
      await refusedWith(await teamsToken({ azp: undefined }), /not issued to a Microsoft Teams client/);
      // The clients of Outlook are not on the list: the office is offered in Teams only.
      await refusedWith(await teamsToken({ azp: 'd3590ed6-52b3-4102-aeff-aad2292ab01c' }), /not issued to a Microsoft Teams client/);
      for (const c of TEAMS_CLIENTS) expect((await post(await teamsToken({ azp: c.id.toUpperCase() }))).status).toBe(200);
    });
    it('refuses a token that never runs out, one that ran out, and one from another issuer', async () => {
      await refusedWith(await teamsToken({}, undefined, { expiresIn: null }), /^token rejected$/);
      await refusedWith(await teamsToken({}, undefined, { expiresIn: -600 }), /token rejected/);
      await refusedWith(await teamsToken({}, undefined, { issuer: 'https://login.microsoftonline.com/another-tenant/v2.0' }), /token rejected/);
      await refusedWith(await teamsToken({}, undefined, { issuer: 'https://sts.windows.net/another-tenant/' }), /token rejected/);
    });
    it('refuses a token signed with another key or in another way', async () => {
      const foreign = await generateKeyPair('RS256');
      await refusedWith(await teamsToken({}, undefined, { key: foreign.privateKey }), /token rejected/);
      const now = Math.floor(Date.now() / 1000);
      const claims = { ...teamsClaims(), iss: issuer, aud: `api://office.test/${CLIENT}`, iat: now - 5, exp: now + 300 };
      // Signed with a shared secret (here the public key, as the classic trick goes), and not signed at all.
      const hs256 = await new SignJWT(claims).setProtectedHeader({ alg: 'HS256', kid: 'k1' }).sign(new TextEncoder().encode(JSON.stringify(await exportJWK(keys.publicKey))));
      await refusedWith(hs256, /token rejected/);
      const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');
      await refusedWith(`${b64({ alg: 'none', kid: 'k1' })}.${b64(claims)}.`, /token rejected/);
      const ps256 = await generateKeyPair('PS256');
      await refusedWith(await new SignJWT(claims).setProtectedHeader({ alg: 'PS256', kid: 'k1' }).sign(ps256.privateKey), /token rejected/);
    });
    it('takes a version 1 token of the tenant, which names the client and the user in other claims', async () => {
      const res = await post(await teamsToken(
        { oid: 'object-v1', name: 'Vera', azp: undefined, appid: TEAMS_CLIENT, preferred_username: undefined, upn: 'vera@example.test', ver: '1.0' },
        undefined, { issuer: `https://sts.windows.net/${TENANT}/` }));
      expect(res.status).toBe(200);
      expect((await me(res)).user).toEqual({ name: 'Vera', email: 'vera@example.test', msName: 'Vera', chosenName: false, teamsUser: { oid: expect.any(String), tid: expect.any(String) } });
      await refusedWith(await teamsToken({ azp: undefined, appid: '00000000-aaaa-bbbb-cccc-000000000000' }, undefined, { issuer: `https://sts.windows.net/${TENANT}/` }), /Teams client/);
    });
    it('is the same account with the same address as after the sign-in in the browser', async () => {
      const browser = await signIn({ oid: 'object-both', name: 'Bo', preferred_username: 'bo@example.test', email: 'bo.alias@mail.example.test' });
      const inTeams = await me(await post(await teamsToken({ oid: 'object-both', name: 'Bo', preferred_username: 'bo@example.test', email: 'bo.alias@mail.example.test' })));
      expect(inTeams.memberId).toBe(browser.me.memberId);
      expect(inTeams.user).toEqual(browser.me.user);
      expect(inTeams.user.email).toBe('bo@example.test');
    });
    it('lets someone in whose token has no name, and keeps the name on file', async () => {
      const first = await me(await post(await teamsToken({ oid: 'object-quiet', name: undefined, preferred_username: 'quentin@example.test' })));
      expect(first.user).toEqual({ name: 'quentin', email: 'quentin@example.test', msName: 'quentin', chosenName: false, teamsUser: { oid: expect.any(String), tid: expect.any(String) } });
      await post(await teamsToken({ oid: 'object-quiet', name: 'Quentin Q', preferred_username: 'quentin@example.test' }));
      const bare = await me(await post(await teamsToken({ oid: 'object-quiet', name: undefined, preferred_username: undefined })));
      expect(bare.memberId).toBe(first.memberId);
      expect(bare.user).toEqual({ name: 'Quentin Q', email: 'quentin@example.test', msName: 'Quentin Q', chosenName: false, teamsUser: { oid: expect.any(String), tid: expect.any(String) } });
    });
    it('refuses requests that another site makes with the embedded session', async () => {
      expect((await post(await teamsToken(), { origin: 'https://evil.example' })).status).toBe(403);
      expect((await post(await teamsToken(), { origin: 'http://office.test' })).status).toBe(200);
      // What the browser says about the request counts for more than the name of the page, which a proxy may rewrite.
      expect((await post(await teamsToken(), { origin: 'http://office.test', 'sec-fetch-site': 'cross-site' })).status).toBe(403);
      expect((await post(await teamsToken(), { origin: 'http://office.test', 'sec-fetch-site': 'same-site' })).status).toBe(403);
      expect((await post(await teamsToken(), { origin: 'http://localhost:5173', 'sec-fetch-site': 'same-origin' })).status).toBe(200);
    });
  });
});
