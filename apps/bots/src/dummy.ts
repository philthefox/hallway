/**
 * A dummy colleague to try conversations with. Signs in through the development login, walks up to
 * you and stays next to you wherever you go. Comes back by itself when the connection is lost, for
 * example after a restart of the server. Stop it with Ctrl+C.
 * Usage: pnpm dummy [name of the dummy] [part of your name]
 */
import { encode } from '@vo/shared';
import { TestClient, sleep } from '../../server/src/testkit.ts';

const args = process.argv.slice(2).filter(a => a !== '--');
if (args.includes('--help') || args.includes('-h')) {
  console.log([
    'Usage: pnpm dummy [name] [target]',
    '',
    'Arguments:',
    '  name     Display name for the dummy colleague (default: "Robin (test)")',
    '  target   Case-insensitive substring of the member name to follow (default: "")',
    '',
    'Environment:',
    '  BASE     Base URL of the Hallway server (default: http://127.0.0.1:8787)',
    '',
    'Example:',
    '  BASE=http://127.0.0.1:8787 pnpm dummy "Robin (test)" alex',
  ].join('\n'));
  process.exit(0);
}

const base = process.env.BASE ?? 'http://127.0.0.1:8787';
const name = args[0] ?? 'Robin (test)';
const wanted = (args[1] ?? '').toLowerCase();

/** One stay in the office. Returns the reason it ended. */
async function stay(): Promise<string> {
  const bot = await (await new TestClient(base).devLogin(name)).connect();
  if (bot.bye) return bot.bye;
  let open = true;
  bot.ws.on('close', () => { open = false; });
  console.log(`${name} is in the office`);
  let last = '', beat = 0;
  while (open && !bot.bye) {
    // The server drops connections it has not heard from for a while.
    if (Date.now() - beat > 3000) { bot.ws.send(encode({ type: 'ping', t: Date.now() } as never)); beat = Date.now(); }
    const me = bot.me;
    const target = me && bot.mirror.members().find(m => m.online && !m.waiting && m.id !== me.id && m.name.toLowerCase().includes(wanted) && !/\(test\)/.test(m.name));
    if (me && target) {
      const far = Math.max(Math.abs(target.x - me.x), Math.abs(target.y - me.y)) > 1;
      const spot = `${target.x},${target.y}`;
      // Only once they have stopped: no chasing after every step.
      if (far && spot === last) bot.act('move.toMember', { memberId: target.id });
      last = spot;
    }
    await sleep(1000);
  }
  return bot.bye ?? 'connection closed';
}

for (;;) {
  let reason: string;
  try { reason = await stay(); } catch (err) { reason = err instanceof Error ? err.message : String(err); }
  console.log(`${name} left (${reason}), back in 3 seconds`);
  if (reason === 'kicked' || reason === 'denied') process.exit(1);
  await sleep(3000);
}
