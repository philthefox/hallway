import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import { Mirror, PING_MS, PROTOCOL_VERSION, compileFloor, decode, encode, type Layout, type ServerEvent, type ServerMessage } from '@vo/shared';
import { createApp } from './app.ts';
import { TEST_LAYOUT_PATH, loadConfig, type Config } from './config.ts';

/** Refusals without a `code` that servers of this test file sent, until someone takes them (test-guard.ts does, after every test). */
const uncoded: string[] = ((globalThis as any).__voUncodedAnswers ??= []);
export function takeUncodedAnswers(): string[] { return uncoded.splice(0); }

export async function startServer(overrides: Partial<Config> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'vo-test-'));
  // `teamsConsent: 'personal'`: the test files from before the organisation could decide about Teams
  // for everyone are about each person deciding for themselves, and stay so. The files about the
  // default of a real server (organisation.test.ts, bookings.test.ts) say `organisation` themselves.
  // `roomsPath`: no test reads a rooms file of the checkout.
  // `weather: null`: no test asks MET Norway; ambience.test.ts points the office at a stand-in. `petTickMs: 0`: the office pet
  // stays where it was let out, so that no test hears its steps (pet.test.ts moves it by hand).
  // `arriveInOrder`: everyone new arrives on the next tile of a fixed order (arrival.ts), the same in every run. Where the office
  // itself puts people (by chance, next to nobody) is tested on its own with `arriveInOrder: false` (arrival.test.ts).
  const config = loadConfig({ port: 0, host: '127.0.0.1', dbPath: join(dir, 'test.sqlite'), devLogin: true, entra: null, meetingEvents: null, directory: null, ownerEmails: [], publicUrl: 'http://localhost', teamsConsent: 'personal', roomsPath: join(dir, 'no-rooms.json'), arriveInOrder: true, weather: null, petTickMs: 0, layoutPath: TEST_LAYOUT_PATH, ...overrides });
  const server = await createApp(config);
  // Every answer that is a refusal and JSON has to carry a `code`: the page chooses its words by
  // it. codes.test.ts reads the source for that; this looks at what every test file really got
  // back, whichever route and whichever branch it came from. What is found fails the test it
  // happened in (test-guard.ts).
  server.app.addHook('onSend', async (req, reply, payload) => {
    // `/readyz` is asked by a machine, which goes by the status: its 503 is a state, not a refusal to a person.
    if (req.url === '/readyz') return payload;
    if (reply.statusCode < 400 || typeof payload !== 'string' || !String(reply.getHeader('content-type') ?? '').includes('json')) return payload;
    let body: any = null;
    try { body = JSON.parse(payload); } catch { /* said to be JSON and is not: reported below */ }
    if (!body || typeof body.code !== 'string' || !body.code) uncoded.push(`${req.method} ${String(req.url).split('?')[0]} answered ${reply.statusCode} without a code: ${payload.slice(0, 200)}`);
    return payload;
  });
  const port = await server.listen();
  return { ...server, port, base: `http://127.0.0.1:${port}`, config };
}

/** A headless client: signs in, opens the state socket and mirrors the state. */
export class TestClient {
  cookie = '';
  /** A session key sent in the `Authorization` header instead of a cookie, the way the page inside Teams does. */
  bearer = '';
  ws!: WebSocket;
  mirror: Mirror;
  memberId = '';
  events: ServerEvent[] = [];
  bye: string | null = null;
  /** What the server suggested with its goodbye: how long to wait before coming back. */
  byeRetryInMs: number | undefined;
  /** Sent with the first word on the state socket when set: whether the page is in front of the person. */
  visible: boolean | undefined;
  /** What the server said this person may do, each time it said so. */
  permissions: string[][] = [];
  acks = new Map<number, [boolean, string?]>();
  lastSeq = 0;
  gaps = 0;
  private floor: ReturnType<typeof compileFloor> | null = null;

  constructor(readonly base: string) {
    this.mirror = new Mirror(() => (this.floor ? { floor: this.floor } : null));
  }

  async http(method: string, path: string, body?: unknown): Promise<{ status: number; json: any }> {
    const res = await fetch(this.base + path, {
      method, redirect: 'manual',
      // As the office's own page: a browser says `Sec-Fetch-Site: same-origin` for it (the guards against other sites, app.ts).
      headers: { 'sec-fetch-site': 'same-origin', ...(body ? { 'content-type': 'application/json' } : {}), ...(this.cookie ? { cookie: this.cookie } : {}), ...(this.bearer ? { authorization: `Bearer ${this.bearer}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const set = res.headers.getSetCookie?.() ?? [];
    for (const c of set) if (c.startsWith('vo_session=')) this.cookie = c.split(';')[0];
    let json: any = null;
    try { json = await res.json(); } catch { /* no body */ }
    return { status: res.status, json };
  }

  async devLogin(name: string): Promise<this> {
    const r = await this.http('POST', '/api/auth/dev', { name });
    if (r.status !== 200) throw new Error(`dev login failed: ${r.status}`);
    return this;
  }

  async connect(): Promise<this> {
    const layout = (await this.http('GET', '/api/layout')).json as Layout;
    this.floor = compileFloor(layout);
    const { json } = await this.http('POST', '/api/socket-token');
    this.ws = new WebSocket(this.base.replace('http', 'ws') + '/ws');
    await new Promise<void>((resolve, reject) => {
      this.ws.on('open', () => this.ws.send(encode({ type: 'hello', token: json.token, spaceId: 'main', clientVersion: PROTOCOL_VERSION, ...(this.visible === undefined ? {} : { visible: this.visible }) })));
      this.ws.on('error', reject);
      this.ws.on('message', (data: Buffer) => {
        const msg = decode<ServerMessage>(data);
        if (msg.type === 'welcome') { this.memberId = msg.memberId; this.mirror.selfId = msg.memberId; this.permissions.push(msg.permissions); }
        else if (msg.type === 'snapshot') { this.mirror.reset(); this.mirror.loadSnapshot(msg.records); this.lastSeq = msg.seq; resolve(); }
        else if (msg.type === 'delta') {
          if (msg.seq !== this.lastSeq + 1) this.gaps++;
          this.lastSeq = msg.seq;
          this.mirror.applyDelta(msg.patches, msg.acks);
          for (const [tx, ok, err] of msg.acks) this.acks.set(tx, [ok, err]);
          this.events.push(...(msg.events ?? []));
        } else if (msg.type === 'bye') { this.bye = msg.reason; this.byeRetryInMs = msg.retryInMs; resolve(); }
      });
    });
    // As a page does (PING_MS): a client that stands still while the test walks others across the floor is not timed out.
    const ping = setInterval(() => { if (this.ws.readyState === WebSocket.OPEN) this.ws.send(encode({ type: 'ping', t: Date.now(), lastSeq: this.lastSeq })); else clearInterval(ping); }, PING_MS);
    ping.unref?.();
    return this;
  }

  get me() { return this.mirror.member(this.memberId)!; }
  byName(name: string) { return this.mirror.members().find(m => m.name === name); }

  step(dir: 0 | 1 | 2 | 3, run = false): number {
    const args = { dir, run };
    const tx = this.mirror.act('move.step', args);
    this.ws.send(encode({ type: 'act', tx, name: 'move.step', args }));
    return tx;
  }
  act(name: string, args: unknown = {}): number {
    const tx = this.mirror.serverTx();
    this.ws.send(encode({ type: 'act', tx, name, args }));
    return tx;
  }
  async result(tx: number): Promise<[boolean, string?]> {
    await until(() => this.acks.has(tx));
    return this.acks.get(tx)!;
  }
  /** Walks a list of steps at walking pace and waits for the acknowledgements. */
  async walk(dirs: (0 | 1 | 2 | 3)[]): Promise<void> {
    let last = 0;
    for (const d of dirs) { last = this.step(d); await sleep(145); }
    if (last) await this.result(last);
  }
  /** Walks to a tile along the shortest path. */
  async walkTo(x: number, y: number): Promise<void> {
    const { findPath } = await import('@vo/shared');
    const path = findPath(this.floor!, this.me.x, this.me.y, x, y, 20000);
    if (!path) throw new Error(`no path to ${x},${y}`);
    let last = 0;
    for (const d of path) { last = this.step(d, true); await sleep(75); }
    if (last) await this.result(last);
    if (this.me.x !== x || this.me.y !== y) throw new Error(`ended at ${this.me.x},${this.me.y} instead of ${x},${y}`);
  }
  /** Tells the server whether the page is in front of the person, as the page does when that changes. */
  show(visible: boolean): void { this.ws.send(encode({ type: 'visible', visible })); }
  close(): void { this.ws?.close(); }
}

export const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
/**
 * Waits for something the test cannot be called for. The time is how long a machine that is busy
 * with other test files may take, not how long it usually takes: it ends as soon as `cond` holds.
 */
export async function until(cond: () => boolean, ms = 10000): Promise<void> {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error('condition not met in time');
    await sleep(15);
  }
}
