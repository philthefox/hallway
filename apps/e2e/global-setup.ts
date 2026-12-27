import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { detectLanded, landedSetting } from './tests/landed.ts';

const here = fileURLToPath(new URL('./', import.meta.url));
const root = fileURLToPath(new URL('../../', import.meta.url));

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const port = (s.address() as { port: number }).port;
      s.close(() => resolve(port));
    });
  });
}

/**
 * Builds the client into a temporary folder and starts three office servers that serve it, each with a
 * database in the same folder: the office of nearly all tests, with the development login and no
 * Microsoft at all, and two that run as a Teams app against a stand-in for Microsoft on this
 * machine, the second of them also told by Microsoft who is inside which meeting. The environment of each is written out here in full: nothing of the developer's `.env`
 * or shell reaches them, whatever is configured on the machine.
 */
export default async function globalSetup(): Promise<() => Promise<void>> {
  const dir = mkdtempSync(join(tmpdir(), 'vo-e2e-'));
  const staticDir = join(dir, 'client');

  const build = spawnSync(join(root, 'apps/client/node_modules/.bin/vite'), ['build', '--outDir', staticDir, '--emptyOutDir', '--logLevel', 'warn'], {
    cwd: join(root, 'apps/client'), encoding: 'utf8', env: { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: 'production' },
  });
  if (build.status !== 0) {
    rmSync(dir, { recursive: true, force: true });
    throw new Error(`The client did not build:\n${build.stdout}\n${build.stderr}`);
  }

  // Which packages of the redesign are in this build: the helpers and the skipped tests follow it (tests/landed.ts).
  process.env.VO_E2E_LANDED = landedSetting(detectLanded(staticDir));
  console.log(`redesign packages in this build: ${process.env.VO_E2E_LANDED || 'none (the old interface in every slot)'}`);

  // The floor plan names who sits at which desk, and the office lists those people from its first
  // start. The test office gets the same plan with made-up names, so that no picture, trace or
  // report of a test shows a real one.
  const MADE_UP = ['Alma', 'Bruno', 'Carla', 'Dario', 'Edda', 'Falk', 'Greta', 'Henno', 'Ilka', 'Jost', 'Karla', 'Lenz', 'Mira', 'Nilo', 'Oda', 'Pit', 'Runa', 'Sten', 'Tilda', 'Udo', 'Vera', 'Wim', 'Xenia', 'Yuri', 'Zora'];
  const layout = JSON.parse(readFileSync(join(root, 'maps/fixtures/test-office.layout.json'), 'utf8')) as { areas: { owner?: string }[] };
  let seated = 0;
  for (const area of layout.areas) if (area.owner) { area.owner = `${MADE_UP[seated % MADE_UP.length]} Muster${seated >= MADE_UP.length ? ` ${Math.floor(seated / MADE_UP.length) + 1}` : ''}`; seated++; }
  const layoutPath = join(dir, 'layout.json');
  writeFileSync(layoutPath, JSON.stringify(layout));

  let log = '';
  const children: ChildProcess[] = [];
  // A stand-in for MET Norway on this machine: the office asks it for the weather (WEATHER_URL), and
  // it always says the same, cloudy at 4.2 degrees by day, so that the weather chip is the same in every run.
  // Cloudy, not rain: clouds drift every 2 s, so the office at rest keeps to its redraws per second.
  const weatherStub = createHttpServer((_req, res) => {
    const hour = new Date(Math.floor(Date.now() / 3_600_000) * 3_600_000).toISOString();
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ type: 'Feature', properties: { timeseries: [{ time: hour, data: { instant: { details: { air_temperature: 4.2 } }, next_1_hours: { summary: { symbol_code: 'cloudy' } } } }] } }));
  });
  const weatherPort = await freePort();
  await new Promise<void>(resolve => weatherStub.listen(weatherPort, '127.0.0.1', resolve));
  const stop = async () => {
    weatherStub.close();
    await Promise.all(children.map(child => new Promise<void>(resolve => {
      if (child.exitCode !== null || child.signalCode !== null) { resolve(); return; }
      child.once('exit', () => { clearTimeout(timer); resolve(); });
      child.kill('SIGTERM');
      const timer = setTimeout(() => child.kill('SIGKILL'), 5000);
    })));
    rmSync(dir, { recursive: true, force: true });
    try {
      mkdirSync(join(here, 'test-results'), { recursive: true });
      writeFileSync(join(here, 'test-results/server.log'), log);
    } catch { /* the log is a help, not a result */ }
  };
  /** Starts a process of the server package with exactly this environment, and keeps what it writes. */
  const start = (script: string, more: Record<string, string>, onLine?: (line: string) => void): ChildProcess => {
    const child = spawn(process.execPath, ['--import', 'tsx', script], {
      cwd: join(root, 'apps/server'), stdio: ['ignore', 'pipe', 'pipe'],
      env: { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: 'test', ...more },
    });
    children.push(child);
    child.stdout!.on('data', d => { log += d; for (const line of String(d).split('\n')) if (line.trim()) onLine?.(line); });
    child.stderr!.on('data', d => { log += d; });
    return child;
  };
  /** One office on a free port that serves the built client. Ends when it answers. */
  const office = async (name: string, more: Record<string, string>): Promise<string> => {
    const port = await freePort(), base = `http://127.0.0.1:${port}`;
    const server = start('src/main.ts', {
      // The request log of the server, with cookies and tokens blanked by the server itself. Kept for a failed run.
      LOG: '1',
      HOST: '127.0.0.1', PORT: String(port), PUBLIC_URL: base,
      DB_PATH: join(dir, `${name}.sqlite`), STATIC_DIR: staticDir, LAYOUT_PATH: layoutPath,
      // No seating file: desks are not handed out by address in these tests. No rooms file of the checkout either.
      SEATING_PATH: join(dir, 'no-seating.json'), ROOMS_PATH: join(dir, 'no-rooms.json'),
      // Every person in these tests comes from the same address, so the limits per address are off.
      RATE_LIMIT_FACTOR: '0',
      // Someone new arrives on the next tile of a fixed order, next to nobody and nothing: tests that want two people together walk them there.
      ARRIVE_IN_ORDER: '1',
      ...more,
    });
    const deadline = Date.now() + 30_000;
    for (;;) {
      if (server.exitCode !== null) { await stop(); throw new Error(`The ${name} server stopped while starting (exit ${server.exitCode}):\n${log}`); }
      const ok = await fetch(`${base}/healthz`).then(r => r.ok, () => false);
      if (ok) return base;
      if (Date.now() > deadline) { await stop(); throw new Error(`The ${name} server did not answer on ${base} in time:\n${log}`); }
      await new Promise(r => setTimeout(r, 100));
    }
  };

  // The busy office reads Aya every 300 ms here, at any hour, with no budget to speak of: its tests wait for a mocked Aya, not for the clock.
  const base = await office('office', { DEV_LOGIN: '1', BUSY_POLL_MS: '300', BUSY_HOURS: 'always', BUSY_BUDGET: '1000000', WEATHER_URL: `http://127.0.0.1:${weatherPort}/weatherapi/locationforecast/2.0/compact` });

  // A second office that runs as a Teams app, for the tests of the office inside Teams
  // (tests/embedded.ts). Its Microsoft is the stand-in of the server's own tests, as a process of
  // its own on this machine (microsoft/cli.ts): sign-in keys, tokens and Graph all come from there. No development
  // login: inside Teams, Teams says who somebody is. TEAMS_FRAME_HOSTS is left at its default, so
  // the header that says who may frame the office is the one a real deployment sends.
  const microsoft = await new Promise<{ issuer: string; graphUrl: string; control: string; tenant: string; client: string }>((resolve, reject) => {
    const child = start(join(here, 'microsoft/cli.ts'), {}, line => { try { const said = JSON.parse(line); if (said.issuer) resolve(said); } catch { /* not the line with the addresses */ } });
    child.once('exit', code => reject(new Error(`The stand-in for Microsoft stopped while starting (exit ${code}):\n${log}`)));
    setTimeout(() => reject(new Error(`The stand-in for Microsoft did not start in time:\n${log}`)), 30_000).unref();
  }).catch(async err => { await stop(); throw err; });
  const teamsOwner = 'olive.owner@example.test';
  const teamsBase = await office('teams', {
    // No weather in the offices inside Teams: nothing there is about it.
    WEATHER: '0',
    DEV_LOGIN: '0', TEAMS_APP: '1', OWNER_EMAILS: teamsOwner,
    // Said, not left to the default: in this office the organisation decided about Teams for everyone.
    TEAMS_CONSENT: 'organisation',
    ENTRA_TENANT_ID: microsoft.tenant, ENTRA_CLIENT_ID: microsoft.client, ENTRA_CLIENT_SECRET: 'not-a-secret', ENTRA_ISSUER: microsoft.issuer, GRAPH_URL: microsoft.graphUrl,
  });
  // A third one, the same with the reports of Microsoft about who is inside which meeting
  // (TEAMS_MEETING_EVENTS=1): meetings of calendars, rooms taken for them, visitors. The office
  // makes its certificate for those reports itself. Microsoft is the same stand-in, and the test
  // sends what Graph would send (tests/embedded.ts, `toMicrosoft`). Its own owner is the same address.
  const meetingsBase = await office('meetings', {
    WEATHER: '0',
    DEV_LOGIN: '0', TEAMS_APP: '1', OWNER_EMAILS: teamsOwner, TEAMS_CONSENT: 'organisation', TEAMS_MEETING_EVENTS: '1', DIRECTORY_SYNC: '0',
    ENTRA_TENANT_ID: microsoft.tenant, ENTRA_CLIENT_ID: microsoft.client, ENTRA_CLIENT_SECRET: 'not-a-secret', ENTRA_ISSUER: microsoft.issuer, GRAPH_URL: microsoft.graphUrl,
  });
  process.env.VO_E2E_TEAMS_BASE = teamsBase;
  process.env.VO_E2E_MEETINGS_BASE = meetingsBase;
  process.env.VO_E2E_TENANT = microsoft.tenant;
  process.env.VO_E2E_MICROSOFT = microsoft.control;
  process.env.VO_E2E_TEAMS_OWNER = teamsOwner;

  // With the development login, the first person ever to sign in owns the office. That is done here,
  // with a made-up name, so that it is the same account in every run whichever test comes first: the
  // tests about what owners do sign in under this name. The tour is marked as seen for it, so that
  // it does not come up in one test and not in the next.
  const owner = 'Olive Owner';
  const signedIn = await fetch(`${base}/api/auth/dev`, { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ name: owner }) });
  const cookie = (signedIn.headers.getSetCookie?.() ?? []).map(c => c.split(';')[0]).join('; ');
  const me = signedIn.ok ? await fetch(`${base}/api/me`, { headers: { cookie } }).then(r => r.json() as Promise<{ role?: string }>, () => null) : null;
  const marked = me?.role === 'owner' && (await fetch(`${base}/api/me/settings`, { method: 'POST', headers: { 'content-type': 'application/json', origin: base, cookie }, body: JSON.stringify({ tourSeen: true }) })).ok;
  if (!marked) { await stop(); throw new Error(`The owner of the test office could not be set up (sign-in ${signedIn.status}, role ${me?.role}):\n${log}`); }
  process.env.VO_E2E_OWNER = owner;
  // The office pet is out, as in every office: tests that click the floor send it home for themselves
  // (`petAway` in tests/office.ts), and the office is put back after each test. Daylight and weather are on, with the stand-in above.
  // The office as it starts: what owners can change for everyone. Every test leaves it like this
  // (the `officeAsItWas` of tests/office.ts puts it back after each one, also after one that failed).
  const asked = async (path: string) => (await fetch(base + path, { headers: { cookie } })).json();
  // The evening hint of "Feierabend" would come up in every test run after 19:00: off, as the office starts; the test about it switches it on.
  await fetch(`${base}/api/admin/settings`, { method: 'POST', headers: { 'content-type': 'application/json', origin: base, cookie }, body: JSON.stringify({ feierabendHint: false }) });
  process.env.VO_E2E_START = JSON.stringify({ settings: await asked('/api/admin/settings'), rooms: (await asked('/api/admin/rooms') as { rooms: unknown[] }).rooms, ambience: await asked('/api/admin/ambience') });

  // The public demo (DEMO_MODE=1, tests/demo.spec.ts): its own plan, simulated colleagues, made-up feeds, no Microsoft and no network.
  // Sign-ups and visitors per address are many here: every visitor of the tests comes from this machine.
  process.env.VO_E2E_DEMO_BASE = await office('demo', { DEMO_MODE: '1', DEMO_SIGNUPS_PER_HOUR: '1000', DEMO_SIGNUPS_PER_MINUTE: '1000', DEMO_PER_ADDRESS: '1000', LAYOUT_PATH: join(root, 'maps/demo.layout.json') });

  // The workers are started after this and inherit it.
  process.env.VO_E2E_BASE = base;
  return stop;
}
