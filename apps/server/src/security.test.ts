/**
 * What the security review of the office asked for, one finding after the other (S1 to S14), each with what shows it holds.
 * The demo's limits (S2) are in demo.test.ts, the desktop app's PKCE (S7) in sso.test.ts, the silent step after a
 * sign-in (S3) runs in every test of organisation.test.ts, the Content-Security-Policy (S4) in hardening.test.ts and,
 * with Pixi and Teams, in the browser tests.
 */
import { createServer, type Server } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ACTIONS, decode, encode, type ServerMessage } from '@vo/shared';
import { SOCKET_BUDGET, socketSender } from './app.ts';
import { SESSION_SECRET_MIN, loadConfig, startErrors } from './config.ts';
import { mockMicrosoft } from './mock-microsoft.ts';
import { BlockedAddress, TooLarge, guardedFetch, isPrivateAddress } from './net-guard.ts';
import { TestClient, sleep, startServer } from './testkit.ts';

const ROOT = join(import.meta.dirname, '../../..');
const servers: Awaited<ReturnType<typeof startServer>>[] = [];
afterAll(async () => { for (const s of servers) await s.close(); });
const server = async (more: Parameters<typeof startServer>[0] = {}) => { const s = await startServer(more); servers.push(s); return s; };

describe('S1: a connection that floods the state socket', () => {
  it('is closed with 1008 once it sends more than its budget, whatever it sends', async () => {
    const s = await server();
    const c = await new TestClient(s.base).devLogin('Flood Fred').then(x => x.connect());
    const closed = new Promise<number>(r => c.ws.once('close', code => r(code)));
    // Acts that fail count as well as pings.
    for (let i = 0; i < SOCKET_BUDGET.burst + 40; i++) c.ws.send(encode(i % 2 ? { type: 'ping', t: i, lastSeq: 0 } : { type: 'act', tx: i, name: 'no.such.action', args: {} } as never));
    expect(await closed).toBe(1008);
  });
  it('is not closed at the pace a page sends, and gets at most one answer to a ping a second', async () => {
    const s = await server();
    const c = await new TestClient(s.base).devLogin('Calm Cleo').then(x => x.connect());
    let pongs = 0;
    c.ws.on('message', (data: Buffer) => { if (decode<ServerMessage>(data).type === 'ping') pongs++; });
    for (let i = 0; i < 10; i++) c.ws.send(encode({ type: 'ping', t: i, lastSeq: 0 }));
    await sleep(300);
    expect(pongs).toBe(1);
    // A walk at running pace for a while: well inside the budget.
    for (let i = 0; i < 30; i++) { c.step((i % 2 ? 1 : 3) as 1 | 3, true); await sleep(30); }
    await sleep(200);
    expect(c.ws.readyState).toBe(WebSocket.OPEN);
    c.close();
  });
  it('is ended when it does not read what it is sent', () => {
    let sent = 0, terminated = 0;
    const ws = { readyState: 1, OPEN: 1 as const, bufferedAmount: 0, send: () => { sent++; }, terminate: () => { terminated++; } };
    const send = socketSender(ws as never);
    send({ type: 'ping', t: 1, lastSeq: 0 });
    ws.bufferedAmount = SOCKET_BUDGET.maxBuffered + 1;
    send({ type: 'ping', t: 2, lastSeq: 0 });
    expect([sent, terminated]).toEqual([1, 1]);
    expect(SOCKET_BUDGET).toMatchObject({ perSecond: 40, maxBuffered: 1024 * 1024 });
  });
});

describe('S3: connecting Teams is started by the office\'s own pages only', () => {
  let ms: Awaited<ReturnType<typeof mockMicrosoft>>;
  beforeAll(async () => { ms = await mockMicrosoft(); });
  afterAll(async () => { await ms.close(); });

  it('refuses a request another site sent, and lets one of the office\'s pages through, in a tab or in the Teams frame', async () => {
    const s = await server(ms.settings({ teamsApp: true, publicUrl: 'http://office.test' }));
    const ada = await ms.signIn(s.base, { oid: 'oid-s3', name: 'Ada', preferred_username: 'ada@example.test' });
    const go = (headers: Record<string, string>) => fetch(`${s.base}/api/teams/connect`, { redirect: 'manual', headers: { cookie: ada.cookie, ...headers } });
    for (const headers of [{ 'sec-fetch-site': 'cross-site' }, { 'sec-fetch-site': 'same-site' }, { referer: 'https://evil.example/' }, { origin: 'https://evil.example' }, {}] as Record<string, string>[]) {
      const r = await go(headers);
      expect(r.status, JSON.stringify(headers)).toBe(403);
      expect(await r.json()).toMatchObject({ code: 'cross_site' });
    }
    // From the office: a link in its page, the address typed in, a browser too old for Sec-Fetch-Site, and the page inside Teams (a frame of the office's own origin).
    for (const headers of [{ 'sec-fetch-site': 'same-origin' }, { 'sec-fetch-site': 'none' }, { referer: 'http://office.test/' }, { 'sec-fetch-site': 'same-origin', 'sec-fetch-dest': 'iframe' }] as Record<string, string>[]) {
      const r = await go(headers);
      expect(r.status, JSON.stringify(headers)).toBe(302);
      expect(r.headers.get('location'), JSON.stringify(headers)).toContain('/authorize');
    }
  });
  it('takes the silent step after a sign-in only with the one-time key that sign-in gave', async () => {
    const s = await server(ms.settings({ teamsConsent: 'organisation', publicUrl: 'http://office.test' }));
    const ben = await ms.signIn(s.base, { oid: 'oid-s3b', name: 'Ben', preferred_username: 'ben@example.test' });
    // The flow of mock-microsoft.ts followed the key, as a browser does, and Ben is connected.
    expect((await ben.http('GET', '/api/me')).json).toMatchObject({ teams: { connected: true } });
    // Without the key, or with a made-up one, the step does nothing: back to the office, no trip to Microsoft.
    for (const query of ['silent=1', 'silent=1&key=made-up-key-000000000000']) {
      const r = await fetch(`${s.base}/api/teams/connect?${query}`, { redirect: 'manual', headers: { cookie: ben.cookie, 'sec-fetch-site': 'cross-site' } });
      expect([r.status, r.headers.get('location')]).toEqual([302, 'http://office.test/']);
    }
  });
});

describe('S6: what breaks inside is not told to the client', () => {
  it('answers 500 with a code and nothing of the error, and keeps the status of what the framework refused', async () => {
    const s = await server({ ownerEmails: ['owner@example.test'] });
    const owner = new TestClient(s.base);
    await owner.http('POST', '/api/auth/dev', { name: 'Owner Olga', email: 'owner@example.test' });
    s.db.allMembers = () => { throw new Error('SQLITE_CORRUPT at /data/office.sqlite: secret detail'); };
    const broken = await fetch(`${s.base}/api/admin/members`, { headers: { cookie: owner.cookie, 'sec-fetch-site': 'same-origin' } });
    expect(broken.status).toBe(500);
    const text = await broken.text();
    expect(JSON.parse(text)).toEqual({ error: 'internal', code: 'internal' });
    expect(text).not.toMatch(/secret|SQLITE|stack/);
    const notJson = await fetch(`${s.base}/api/me/settings`, { method: 'POST', headers: { cookie: owner.cookie, 'content-type': 'application/json' }, body: '{not json' });
    expect([notJson.status, await notJson.json()]).toEqual([400, { error: 'bad_request', code: 'bad_request' }]);
  });
});

describe('S8: a new session ends the one the browser still carried', () => {
  it('at a sign-in, and when a guest accepts an invitation', async () => {
    const s = await server();
    const a = await new TestClient(s.base).devLogin('Session Sam');
    const old = a.cookie;
    await a.devLogin('Session Sam');
    expect(a.cookie).not.toBe(old);
    const stale = new TestClient(s.base); stale.cookie = old;
    expect((await stale.http('GET', '/api/me')).status).toBe(401);
    expect((await a.http('GET', '/api/me')).status).toBe(200);
    // A guest who accepts in a browser that still held a session: that session ends.
    const host = await new TestClient(s.base).devLogin('Host Hana');
    const invite = (await host.http('POST', '/api/invites', {})).json;
    const guest = new TestClient(s.base); guest.cookie = a.cookie;
    const before = guest.cookie;
    expect((await guest.http('POST', '/api/invites/accept', { token: new URL(invite.url).searchParams.get('invite'), name: 'Guest Gil' })).status).toBe(200);
    const was = new TestClient(s.base); was.cookie = before;
    expect((await was.http('GET', '/api/me')).status).toBe(401);
  });
});

describe('S9: the address of Aya cannot lead into the server\'s own network', () => {
  let stand: Server, port = 0;
  beforeAll(async () => {
    stand = createServer((req, res) => {
      if (req.url === '/big') { res.writeHead(200, { 'content-type': 'application/json' }); res.end('['.padEnd(20000, ' ') + ']'); return; }
      res.writeHead(200, { 'content-type': 'application/json' }); res.end('[]');
    });
    await new Promise<void>(r => stand.listen(0, '127.0.0.1', r));
    port = (stand.address() as { port: number }).port;
  });
  afterAll(() => new Promise<void>(r => stand.close(() => r())));

  it('knows the private, loopback, link-local, ULA and CGNAT ranges', () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', '::', 'fc00::1', 'fd12:3456::1', 'fe80::1', '::ffff:10.0.0.1', '::ffff:7f00:1', '2002:7f00:1::1', '2001:0:4136:e378::1', 'not an address'])
      expect(isPrivateAddress(ip), ip).toBe(true);
    for (const ip of ['8.8.8.8', '1.1.1.1', '172.32.0.1', '100.128.0.1', '2606:4700:4700::1111']) expect(isPrivateAddress(ip), ip).toBe(false);
  });
  it('refuses such an address written as numbers and by a name that resolves to it, and reads public answers only up to a size', async () => {
    const strict = guardedFetch({ allowPrivate: false, maxBytes: 1000 });
    await expect(strict(`http://127.0.0.1:${port}/`)).rejects.toBeInstanceOf(BlockedAddress);
    await expect(strict(`http://[::1]:${port}/`)).rejects.toBeInstanceOf(BlockedAddress);
    await expect(strict(`http://localhost:${port}/`)).rejects.toBeInstanceOf(BlockedAddress);
    await expect(strict('http://169.254.169.254/latest/meta-data/')).rejects.toBeInstanceOf(BlockedAddress);
    const open = guardedFetch({ allowPrivate: true, maxBytes: 1000 });
    const ok = await open(`http://127.0.0.1:${port}/`, { headers: { accept: 'application/json' } });
    expect([ok.status, await ok.json()]).toEqual([200, []]);
    await expect(open(`http://127.0.0.1:${port}/big`)).rejects.toBeInstanceOf(TooLarge);
  });
  it('in production: the connection test fails without saying what answered', async () => {
    const s = await server({ ownerEmails: ['owner@example.test'], ayaPlainHttp: true, ayaPrivateHosts: false, ayaTestGapMs: 0 });
    const owner = new TestClient(s.base);
    await owner.http('POST', '/api/auth/dev', { name: 'Owner Olga', email: 'owner@example.test' });
    await owner.http('POST', '/api/admin/aya', { enabled: true });
    const made = await owner.http('POST', '/api/admin/aya/connections', { label: 'Inside', baseUrl: `http://127.0.0.1:${port}`, peopleWorkspace: 'ws', features: { presence: { on: true, workspace: 'ws' } }, key: 'k' });
    const id = made.json.connections[0].id;
    const test = (await owner.http('POST', `/api/admin/aya/connections/${id}/test`)).json;
    expect(test).toMatchObject({ ok: false, problem: 'network' });
    expect(test.status).toBeUndefined();
    expect(loadConfig({}).ayaPrivateHosts).toBe(process.env.NODE_ENV !== 'production');
  });
});

describe('S10: the status text', () => {
  const parse = (text: string) => ACTIONS['presence.setText'].parse({ text })?.text;
  it('loses control and invisible characters, the marks that turn writing among them, and is cut by code points', () => {
    expect(parse('a\u202Eb\u200Bc\u0007d\u2066e')).toBe('abcde');
    expect(parse('  two\n\nlines  ')).toBe('two lines');
    // 79 letters and two emoji: cut after the first emoji, never in the middle of one.
    const cut = parse('a'.repeat(79) + '😀😀')!;
    expect([...cut].length).toBe(80);
    expect(cut.endsWith('😀')).toBe(true);
    // An emoji of several parts keeps its joiners.
    expect(parse('👩‍👩‍👧 home')).toBe('👩‍👩‍👧 home');
  });
});

describe('S11: request bodies', () => {
  it('are refused above 64 KB unless a route says otherwise', async () => {
    const s = await server();
    const a = await new TestClient(s.base).devLogin('Big Body');
    const big = await fetch(`${s.base}/api/me/settings`, { method: 'POST', headers: { cookie: a.cookie, 'content-type': 'application/json' }, body: JSON.stringify({ x: 'y'.repeat(70 * 1024) }) });
    expect([big.status, await big.json()]).toEqual([413, { error: 'too_large', code: 'too_large' }]);
  });
});

/** msgpack by hand: a short string, and `{ type: 'act', tx: 1, name: 'x', args: <bytes> }`. */
const str = (s: string) => [0xa0 | s.length, ...Buffer.from(s)];
const act = (args: number[]) => Uint8Array.from([0x84, ...str('type'), ...str('act'), ...str('tx'), 1, ...str('name'), ...str('x'), ...str('args'), ...args]);

describe('S12: messages on the socket', () => {
  it('are plain data: no extension types, no records, no prototype set through __proto__', () => {
    expect(decode(encode({ type: 'ping', t: 1, lastSeq: 2 }))).toEqual({ type: 'ping', t: 1, lastSeq: 2 });
    // A timestamp extension (a Date), and an object whose only key is __proto__.
    expect(() => decode(act([0xd6, 0xff, 0, 0, 0, 1]))).toThrow();
    // msgpackr may leave such a key out or the check refuses it: either way nothing gets a prototype from a message.
    let proto: unknown = null;
    try { proto = decode<{ args: object }>(act([0x81, ...str('__proto__'), 0x81, ...str('admin'), 0xc3])).args; } catch { /* refused */ }
    if (proto) { expect(Object.getPrototypeOf(proto)).toBe(Object.prototype); expect((proto as Record<string, unknown>).admin).toBeUndefined(); }
    expect(({} as Record<string, unknown>).admin).toBeUndefined();
    expect(decode(act([0x81, ...str('text'), ...str('hi')]))).toEqual({ type: 'act', tx: 1, name: 'x', args: { text: 'hi' } });
  });
  it('a connection that sends one that is not is closed', async () => {
    const s = await server();
    const c = await new TestClient(s.base).devLogin('Odd Otto').then(x => x.connect());
    const closed = new Promise<void>(r => c.ws.once('close', () => r()));
    c.ws.send(act([0x81, ...str('text'), 0xd6, 0xff, 0, 0, 0, 1]));
    await closed;
  });
});

describe('S13: the image', () => {
  const dockerfile = readFileSync(join(ROOT, 'deploy/Dockerfile'), 'utf8');
  it('pins its base images by digest, runs without the dependencies for development, and keeps files to their owner', () => {
    const froms = dockerfile.split('\n').filter(l => l.startsWith('FROM '));
    expect(froms.length).toBe(3);
    for (const from of froms) expect(from).toMatch(/^FROM node:24-slim@sha256:[0-9a-f]{64}( AS \w+)?$/);
    expect(dockerfile).toContain('RUN pnpm install --frozen-lockfile --prod --filter @vo/server...');
    expect(dockerfile).toContain('COPY --from=prune /app /app');
    expect(dockerfile).not.toMatch(/COPY --from=build \/app \/app\b/);
    expect(readFileSync(join(ROOT, 'deploy/docker-compose.yml'), 'utf8')).toMatch(/image: caddy:2@sha256:[0-9a-f]{64}/);
    expect(readFileSync(join(ROOT, 'deploy/entrypoint.sh'), 'utf8')).toMatch(/^umask 077$/m);
    const ignored = readFileSync(join(ROOT, '.dockerignore'), 'utf8').split('\n').map(l => l.trim());
    for (const line of ['**/.env', '**/.env.*', '!**/.env.example']) expect(ignored, line).toContain(line);
    // tsx loads the sources in production: it is a dependency of the server, not only of development.
    expect(JSON.parse(readFileSync(join(ROOT, 'apps/server/package.json'), 'utf8')).dependencies.tsx).toBeTruthy();
  });
  it('starts with what the pruned runtime stage can reach from its working directory', () => {
    // A production crash once: CMD said `--import tsx` from /app, where the pruned install (`--prod --filter @vo/server...`)
    // has no tsx: only the workspace packages in that filter get their node_modules, the root package does not.
    // Node resolves `--import` and the script from the working directory, so both have to be found from the last WORKDIR,
    // looking in node_modules of that folder and the ones above it, as installed by the prune stage.
    const runtime = dockerfile.slice(dockerfile.lastIndexOf('\nFROM '));
    const workdir = [...runtime.matchAll(/^WORKDIR (\S+)$/gm)].pop()![1];
    const cmd = JSON.parse(/^CMD (.+)$/m.exec(runtime)![1]) as string[];
    const local = (p: string) => join(ROOT, p.replace(/^\/app\/?/, ''));
    const dir = local(workdir);
    // Installed by the prune stage: the packages its filter names and what they depend on in the workspace.
    const pruned = /--prod --filter (\S+)\.\.\./.exec(dockerfile)![1];
    const installed = new Set<string>();
    const add = (name: string) => {
      if (installed.has(name)) return;
      installed.add(name);
      const folder = name === '@vo/server' ? 'apps/server' : name === '@vo/shared' ? 'packages/shared' : null;
      if (!folder) return;
      const pkg = JSON.parse(readFileSync(join(ROOT, folder, 'package.json'), 'utf8'));
      for (const [dep, version] of Object.entries(pkg.dependencies ?? {})) if (String(version).startsWith('workspace:')) add(dep);
    };
    add(pruned);
    const reachable = (spec: string) => {
      for (let d = dir; d.startsWith(ROOT); d = join(d, '..')) {
        let pkg: { name?: string; dependencies?: Record<string, string> } | null = null;
        try { pkg = JSON.parse(readFileSync(join(d, 'package.json'), 'utf8')); } catch { /* no package here */ }
        if (pkg?.name && installed.has(pkg.name) && pkg.dependencies?.[spec]) return true;
        if (d === ROOT) break;
      }
      return false;
    };
    const imported = cmd[cmd.indexOf('--import') + 1];
    expect(cmd[0]).toBe('node');
    expect(reachable(imported), `${imported} from ${workdir}`).toBe(true);
    expect(existsSync(join(dir, cmd[cmd.length - 1])), cmd[cmd.length - 1]).toBe(true);
  });
});

describe('S14: production settings and copies of the database', () => {
  it('a SESSION_SECRET shorter than 32 characters stops a production server, with a message that says what to do', () => {
    const base = loadConfig({ publicUrl: 'https://office.example.test' });
    const short = startErrors({ ...base, sessionSecret: 'too-short' }, true);
    expect(short.join('\n')).toMatch(new RegExp(`SESSION_SECRET is 9 characters long; at least ${SESSION_SECRET_MIN} are needed in production\\. Make a new one with openssl rand -hex 32`));
    expect(startErrors({ ...base, sessionSecret: 'x'.repeat(32) }, true).filter(e => e.startsWith('SESSION_SECRET'))).toEqual([]);
    expect(startErrors({ ...base, sessionSecret: 'too-short' }, false).filter(e => e.startsWith('SESSION_SECRET'))).toEqual([]);
  });
  it('names the copy as a parameter of VACUUM INTO, never inside the statement', () => {
    for (const file of ['directory.ts', 'layout-migration.ts', 'backup.ts']) {
      const source = readFileSync(join(import.meta.dirname, file), 'utf8');
      expect(source, file).not.toMatch(/VACUUM INTO '/);
      expect(source, file).toContain("prepare('VACUUM INTO ?')");
    }
  });
});
