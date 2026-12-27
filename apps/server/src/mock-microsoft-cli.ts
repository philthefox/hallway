/**
 * The stand-in for Microsoft (mock-microsoft.ts) as a process of its own, for the browser tests:
 * apps/e2e/global-setup.ts starts it next to an office that runs as a Teams app. Nothing of the
 * server imports this file, and nothing here reaches Microsoft.
 *
 * It prints one line of JSON with its addresses. On the `control` address, `GET /token` mints the
 * token Teams would hand the page of a signed-in person, and `GET /state` tells what the office
 * asked of Microsoft so far. The keys are made at start and known to nobody else.
 */
import { createServer } from 'node:http';
import { CLIENT, TENANT, mockMicrosoft } from './mock-microsoft.ts';

const ms = await mockMicrosoft();
const control = createServer(async (req, res) => {
  const url = new URL(req.url!, 'http://x'), q = url.searchParams;
  const send = (body: unknown, status = 200) => { res.statusCode = status; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(body)); };
  try {
    if (url.pathname === '/token') return send({ token: await ms.teamsToken({ oid: q.get('oid'), name: q.get('name'), preferred_username: q.get('email') }, q.get('host') ?? undefined) });
    if (url.pathname === '/state') return send({ exchanges: ms.state.exchanges, appTokens: ms.state.appTokens });
    send({}, 404);
  } catch (err) { send({ error: String(err) }, 500); }
});
await new Promise<void>(r => control.listen(0, '127.0.0.1', r));
console.log(JSON.stringify({ issuer: ms.issuer, graphUrl: ms.graphUrl, control: `http://127.0.0.1:${(control.address() as { port: number }).port}`, tenant: TENANT, client: CLIENT }));

for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, () => { control.close(); void ms.close().then(() => process.exit(0)); setTimeout(() => process.exit(0), 2000).unref(); });
