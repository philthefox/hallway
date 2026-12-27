/** Demo: three visitors walk up to a spot and stay. Usage: tsx src/visitors.ts <x> <y> <seconds> */
import { TestClient, sleep } from '../../server/src/testkit.ts';
const base = (process.env.BASE ?? 'http://127.0.0.1:8787');
const [x, y, secs] = process.argv.slice(2).map(Number);
const mira = await (await new TestClient(base).devLogin('Mira')).connect();
const theo = await (await new TestClient(base).devLogin('Theo')).connect();
const ida = await (await new TestClient(base).devLogin('Ida')).connect();
await mira.walkTo(x + 1, y); await ida.walkTo(x, y + 1); await theo.walkTo(x + 4, y + 1);
mira.ws.send((await import('@vo/shared')).encode({ type: 'act', tx: mira.mirror.act('social.raiseHand', { raised: true }), name: 'social.raiseHand', args: { raised: true } }));
console.log('in place');
await sleep(secs * 1000);
process.exit(0);
