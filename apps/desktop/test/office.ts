/**
 * An office on this machine for the desktop app's tests, with Microsoft sign-in and no development
 * login, as a real deployment has it: the server of the checkout (apps/server/src/main.ts) with a
 * temporary database, the client built into a temporary folder, and the stand-in for Microsoft of
 * the server's tests (apps/server/src/mock-microsoft-cli.ts), whose sign-in page signs anyone in
 * at once. Nothing reaches Microsoft, and nothing of `.env` or the shell reaches the server.
 *
 * Used by playwright.config.ts (global setup), and on its own for trying an installed build by hand:
 *   node --import tsx apps/desktop/test/office.ts        prints the address, runs until Ctrl-C
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../../', import.meta.url));

const freePort = () => new Promise<number>((resolve, reject) => {
  const s = createServer();
  s.once('error', reject);
  s.listen(0, '127.0.0.1', () => { const { port } = s.address() as { port: number }; s.close(() => resolve(port)); });
});

export interface Office { base: string; stop(): Promise<void>; log(): string }

export async function startOffice(opts: { port?: number; staticDir?: string; echo?: boolean } = {}): Promise<Office> {
  const dir = mkdtempSync(join(tmpdir(), 'hallway-desktop-'));
  let staticDir = opts.staticDir;
  if (!staticDir) {
    staticDir = join(dir, 'client');
    const build = spawnSync(join(root, 'apps/client/node_modules/.bin/vite'), ['build', '--outDir', staticDir, '--emptyOutDir', '--logLevel', 'warn'], {
      cwd: join(root, 'apps/client'), encoding: 'utf8', env: { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: 'production' },
    });
    if (build.status !== 0) throw new Error(`the client did not build:\n${build.stdout}\n${build.stderr}`);
  }
  let log = '';
  const children: ChildProcess[] = [];
  const run = (script: string, env: Record<string, string>, onLine?: (line: string) => void) => {
    const child = spawn(process.execPath, ['--import', 'tsx', script], { cwd: join(root, 'apps/server'), stdio: ['ignore', 'pipe', 'pipe'], env: { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: 'test', ...env } });
    children.push(child);
    child.stdout!.on('data', d => { log += d; if (opts.echo) process.stdout.write(d); for (const line of String(d).split('\n')) if (line.trim()) onLine?.(line); });
    child.stderr!.on('data', d => { log += d; if (opts.echo) process.stderr.write(d); });
    return child;
  };
  const stop = async () => {
    await Promise.all(children.map(c => new Promise<void>(r => { if (c.exitCode !== null || c.signalCode !== null) return r(); c.once('exit', () => r()); c.kill('SIGTERM'); setTimeout(() => c.kill('SIGKILL'), 5000).unref(); })));
    rmSync(dir, { recursive: true, force: true });
  };
  try {
    const ms = await new Promise<{ issuer: string; graphUrl: string; tenant: string; client: string }>((resolve, reject) => {
      const child = run('src/mock-microsoft-cli.ts', {}, line => { try { const said = JSON.parse(line); if (said.issuer) resolve(said); } catch { /* not that line */ } });
      child.once('exit', code => reject(new Error(`the stand-in for Microsoft stopped (exit ${code}):\n${log}`)));
      setTimeout(() => reject(new Error(`the stand-in for Microsoft did not start:\n${log}`)), 30_000).unref();
    });
    const port = opts.port ?? await freePort(), base = `http://127.0.0.1:${port}`;
    const server = run('src/main.ts', {
      HOST: '127.0.0.1', PORT: String(port), PUBLIC_URL: base, DB_PATH: join(dir, 'office.sqlite'), STATIC_DIR: staticDir,
      SEATING_PATH: join(dir, 'no-seating.json'), ROOMS_PATH: join(dir, 'no-rooms.json'), RATE_LIMIT_FACTOR: '0', WEATHER: '0', LOG: '1',
      DEV_LOGIN: '0', ENTRA_TENANT_ID: ms.tenant, ENTRA_CLIENT_ID: ms.client, ENTRA_CLIENT_SECRET: 'not-a-secret', ENTRA_ISSUER: ms.issuer, GRAPH_URL: ms.graphUrl,
      DIRECTORY_SYNC: '0',
    });
    const deadline = Date.now() + 30_000;
    for (;;) {
      if (server.exitCode !== null) throw new Error(`the office stopped while starting (exit ${server.exitCode}):\n${log}`);
      if (await fetch(`${base}/healthz`).then(r => r.ok, () => false)) break;
      if (Date.now() > deadline) throw new Error(`the office did not answer on ${base}:\n${log}`);
      await new Promise(r => setTimeout(r, 100));
    }
    return { base, stop, log: () => log };
  } catch (err) { await stop(); throw err; }
}

/**
 * What the system browser does between the app's `openExternal` and the link back: it follows the
 * redirects of the sign-in (office → Microsoft → office) with its own cookies, and ends at
 * virtualoffice://auth?code=…, which it hands to the operating system. Returns that link.
 */
export async function browserSignIn(startUrl: string): Promise<string> {
  const jar = new Map<string, string>();
  let url = startUrl;
  for (let hop = 0; hop < 10; hop++) {
    if (url.startsWith('virtualoffice:')) return url;
    const res = await fetch(url, { redirect: 'manual', headers: { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') } });
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(';'), i = pair.indexOf('=');
      if (pair.slice(i + 1)) jar.set(pair.slice(0, i), pair.slice(i + 1)); else jar.delete(pair.slice(0, i));
    }
    const next = res.headers.get('location');
    if (!next) throw new Error(`the sign-in stopped at ${url} with ${res.status}: ${await res.text()}`);
    url = new URL(next, url).href;
  }
  throw new Error('too many redirects');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const port = process.env.PORT ? Number(process.env.PORT) : undefined;
  // The server's log (requests, sign-ins) goes to the terminal.
  const office = await startOffice({ port, echo: true });
  console.log(`office with Microsoft sign-in (stand-in) at ${office.base}`);
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => { void office.stop().then(() => process.exit(0)); });
}
