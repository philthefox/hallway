/**
 * Load test: headless clients that walk around at random.
 * Usage: pnpm --filter @vo/bots load -- [count=50] [seconds=30] [base=http://127.0.0.1:8787]
 * With METRICS_TOKEN set to the token of the server, its numbers (`GET /metrics`) are printed at the end.
 */
import { WebSocket } from 'ws';
import { Mirror, PROTOCOL_VERSION, STEP_MS, compileFloor, decode, encode, findPath, type Dir, type Layout, type ServerMessage } from '@vo/shared';

const args = process.argv.slice(2).filter(a => a !== '--');
if (args.includes('--help') || args.includes('-h')) {
  console.log([
    'Usage: pnpm load -- [count] [seconds] [base]',
    '',
    'Arguments:',
    '  count    Number of headless bots to start (default: 50)',
    '  seconds  Duration to run the load test, in seconds (default: 30)',
    '  base     Base URL of the Hallway server (default: http://127.0.0.1:8787)',
    '',
    'Environment:',
    '  METRICS_TOKEN  Bearer token sent to GET /metrics at the end of the run (optional)',
    '',
    'Example:',
    '  METRICS_TOKEN=your-token pnpm load -- 20 15 http://127.0.0.1:8787',
  ].join('\n'));
  process.exit(0);
}

const count = Number(args[0] ?? 50), seconds = Number(args[1] ?? 30), base = args[2] ?? 'http://127.0.0.1:8787';
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const stats = { deltas: 0, bytes: 0, steps: 0, gaps: 0, rollbacks: 0, acked: 0, refused: 0 };

/**
 * The numbers the server keeps about itself, flush times among them. The route answers only to
 * the server's METRICS_TOKEN and does not exist without one, so what is missing is said, not printed.
 */
async function serverNumbers(): Promise<string> {
  const token = process.env.METRICS_TOKEN;
  const no = (why: string) => `server metrics    not available: ${why}`;
  try {
    const r = await fetch(`${base}/metrics`, { headers: token ? { authorization: `Bearer ${token}` } : {} });
    if (r.status === 200) return (await r.text()).trim();
    if (r.status === 404) return no('the server has no METRICS_TOKEN set, so it does not offer them.');
    if (r.status === 401) return no(token ? 'the server did not take the METRICS_TOKEN of this shell. It has to be the one the server was started with.' : 'set METRICS_TOKEN to the token of the server and run this again.');
    return no(`GET /metrics answered ${r.status}.`);
  } catch (err) { return no(`the server did not answer (${err instanceof Error ? err.message : String(err)}).`); }
}

async function bot(i: number): Promise<() => void> {
  const login = await fetch(`${base}/api/auth/dev`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: `Bot ${i}` }) });
  const cookie = (login.headers.getSetCookie()[0] ?? '').split(';')[0];
  const get = (path: string, method = 'GET') => fetch(base + path, { method, headers: { cookie } }).then(r => r.json());
  const floor = compileFloor(await get('/api/layout') as Layout);
  const { token } = await get('/api/socket-token', 'POST') as { token: string };
  const mirror = new Mirror(() => ({ floor }));
  const ws = new WebSocket(base.replace('http', 'ws') + '/ws');
  let seq = 0, live = false, path: Dir[] = [];
  ws.on('open', () => ws.send(encode({ type: 'hello', token, spaceId: 'main', clientVersion: PROTOCOL_VERSION })));
  ws.on('message', (data: Buffer) => {
    const msg = decode<ServerMessage>(data);
    if (msg.type === 'welcome') mirror.selfId = msg.memberId;
    else if (msg.type === 'snapshot') { mirror.reset(); mirror.loadSnapshot(msg.records); seq = msg.seq; live = true; }
    else if (msg.type === 'delta') {
      stats.deltas++; stats.bytes += data.length;
      if (msg.seq !== seq + 1) stats.gaps++;
      seq = msg.seq;
      mirror.applyDelta(msg.patches, msg.acks);
      for (const a of msg.acks) if (a[1]) stats.acked++; else stats.refused++;
    }
  });
  const timer = setInterval(() => {
    const me = mirror.member(mirror.selfId);
    if (!live || !me) return;
    if (!path.length) {
      // Pick a random walkable target somewhere on the floor.
      for (let tries = 0; tries < 5 && !path.length; tries++) {
        const tx = Math.floor(Math.random() * floor.width), ty = Math.floor(Math.random() * floor.height);
        path = findPath(floor, me.x, me.y, tx, ty, 8000) ?? [];
      }
      if (Math.random() < 0.3) path = [];   // stand still for a moment now and then
    }
    const dir = path.shift();
    if (dir === undefined) return;
    const a = { dir, run: false };
    ws.send(encode({ type: 'act', tx: mirror.act('move.step', a), name: 'move.step', args: a }));
    stats.steps++;
  }, STEP_MS + Math.random() * 20);
  return () => { clearInterval(timer); stats.rollbacks += mirror.rollbacks; ws.close(); };
}

console.log(`starting ${count} bots against ${base} for ${seconds} s`);
const stops: (() => void)[] = [];
for (let i = 0; i < count; i++) { stops.push(await bot(i)); await sleep(20); }
await sleep(seconds * 1000);
const metrics = await serverNumbers();
for (const stop of stops) stop();
const perBotSecond = (n: number) => (n / count / seconds).toFixed(1);
console.log(`steps sent        ${stats.steps} (${perBotSecond(stats.steps)} per bot and second)`);
console.log(`steps refused     ${stats.refused}`);
console.log(`deltas received   ${stats.deltas} (${perBotSecond(stats.deltas)} per bot and second)`);
console.log(`bytes per delta   ${(stats.bytes / Math.max(1, stats.deltas)).toFixed(0)}`);
console.log(`download per bot  ${(stats.bytes / count / seconds / 1024).toFixed(1)} KiB/s`);
console.log(`sequence gaps     ${stats.gaps}`);
console.log(`rollbacks         ${stats.rollbacks}`);
console.log(metrics);
await sleep(200);
process.exit(0);
