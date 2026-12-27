/**
 * The stand-in for Microsoft of the server's own tests (apps/server/src/mock-microsoft.ts) as a
 * process of its own, for the browser tests: global-setup.ts starts it next to the offices that run
 * as a Teams app. It does what apps/server/src/mock-microsoft-cli.ts does, and a little more that only
 * the browser tests need: putting an entry into someone's calendar, setting what Teams says about
 * someone, and sending the office a change notification about the call of a meeting as Graph would.
 * Nothing here reaches Microsoft.
 *
 * It lives here, outside the folders the browser tests typecheck, because it imports the server's
 * stand-in and with it half of the server. It prints one line of JSON with its addresses. On the
 * `control` address:
 *   GET  /token?oid&name&email&host  the token Teams would hand the page of a signed-in person
 *   GET  /state                      what the office asked of Microsoft so far, and the presences it set or cleared (`presence`)
 *   POST /event     { organiser, event }                  an entry in the organiser's calendar and in each attendee's; answers it
 *   POST /presence  { oid, availability, activity }       what Teams says about someone from now on
 *   POST /directory [entries as Graph lists them]         who the directory of the tenant lists from now on (`GET /users`)
 *   POST /call      { joinUrl, office, event }            a change notification of the call of that meeting, encrypted for the
 *                                                         office's certificate and signed as Graph's; answers the office's status
 *   GET  /subscriptions                                   the meetings the office listens to, by their resource
 *   POST /lifecycle { joinUrl, office, lifecycleEvent }   a notice about the subscription to the call of that meeting
 *                                                         (`subscriptionRemoved`, `missed`, ...); answers the office's status
 *   GET  /subscription?joinUrl                            the id of the subscription to the call of that meeting, or null
 */
import { createCipheriv, createHmac, constants, publicEncrypt, randomBytes, X509Certificate } from 'node:crypto';
import { createServer } from 'node:http';
import { CLIENT, TENANT, mockMicrosoft } from '../../server/src/mock-microsoft.ts';
import { GRAPH_CHANGE_TRACKING_APP } from '../../server/src/meeting-events.ts';

const ms = await mockMicrosoft();

/** A token as Microsoft hands it along with a change notification: signed by the tenant, for the office's application, issued to Graph change tracking. */
async function validationToken(): Promise<string> {
  // The sign-in of the stand-in signs an ID token for the application with whatever claims are set for the next one.
  ms.state.nextClaims = { oid: 'graph-change-tracking', name: 'Graph', preferred_username: 'graph@example.test', azp: GRAPH_CHANGE_TRACKING_APP };
  try {
    const res = await fetch(`${ms.issuer}/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'grant_type=authorization_code&code=abc' });
    return ((await res.json()) as { id_token: string }).id_token;
  } finally {
    ms.state.nextClaims = {};
    ms.state.people.delete('graph-change-tracking');
  }
}

/** A change notification as Graph sends one for a subscription, encrypted for the certificate it named. */
async function notification(sub: { id: string; body: any }, event: unknown): Promise<unknown> {
  const key = randomBytes(32);
  const cipher = createCipheriv('aes-256-cbc', key, key.subarray(0, 16));
  const data = Buffer.concat([cipher.update(JSON.stringify(event)), cipher.final()]);
  const dataKey = publicEncrypt({ key: new X509Certificate(Buffer.from(sub.body.encryptionCertificate, 'base64')).publicKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha1' }, key);
  return {
    value: [{
      subscriptionId: sub.id, clientState: sub.body.clientState, changeType: 'updated', resource: sub.body.resource, tenantId: TENANT,
      encryptedContent: { data: data.toString('base64'), dataSignature: createHmac('sha256', key).update(data).digest('base64'), dataKey: dataKey.toString('base64'), encryptionCertificateId: sub.body.encryptionCertificateId },
    }],
    validationTokens: [await validationToken()],
  };
}

const resourceOf = (joinUrl: string) => `communications/onlineMeetings(joinWebUrl='${encodeURIComponent(joinUrl)}')/meetingCallEvents`;

const control = createServer(async (req, res) => {
  const url = new URL(req.url!, 'http://x'), q = url.searchParams;
  const send = (body: unknown, status = 200) => { res.statusCode = status; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(body)); };
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : null;
  try {
    if (url.pathname === '/token') return send({ token: await ms.teamsToken({ oid: q.get('oid'), name: q.get('name'), preferred_username: q.get('email') }, q.get('host') ?? undefined) });
    if (url.pathname === '/state') return send({ exchanges: ms.state.exchanges, appTokens: ms.state.appTokens, presence: ms.state.calls.filter(c => /\/presence\/(set|clear)/.test(c.path)).map(c => ({ oid: c.oid, path: c.path, body: c.body })) });
    if (url.pathname === '/directory' && req.method === 'POST') { ms.state.directory = Array.isArray(body) ? body : []; return send({ ok: true }); }
    if (url.pathname === '/event' && req.method === 'POST') return send(ms.addEvent(String(body.organiser), body.event));
    if (url.pathname === '/presence' && req.method === 'POST') {
      if (body.availability) ms.state.presence.set(String(body.oid), { availability: String(body.availability), activity: String(body.activity ?? body.availability) });
      else ms.state.presence.delete(String(body.oid));
      return send({ ok: true });
    }
    if (url.pathname === '/subscriptions') return send({ resources: [...ms.state.subscriptions.values()].map(s => s.body.resource) });
    if (url.pathname === '/call' && req.method === 'POST') {
      const sub = [...ms.state.subscriptions.values()].find(s => s.body.resource === resourceOf(String(body.joinUrl)));
      if (!sub) return send({ error: 'the office does not listen to this meeting' }, 404);
      const r = await fetch(`${body.office}/api/graph/notifications`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(await notification(sub, body.event)) });
      return send({ status: r.status });
    }
    if (url.pathname === '/lifecycle' && req.method === 'POST') {
      // A notice about the subscription itself, as Graph sends one: with its secret, nothing encrypted.
      const sub = [...ms.state.subscriptions.values()].find(s => s.body.resource === resourceOf(String(body.joinUrl)));
      if (!sub) return send({ error: 'the office does not listen to this meeting' }, 404);
      const notice = { value: [{ subscriptionId: sub.id, clientState: sub.body.clientState, lifecycleEvent: String(body.lifecycleEvent), resource: sub.body.resource, tenantId: TENANT, subscriptionExpirationDateTime: sub.body.expirationDateTime }] };
      const r = await fetch(`${body.office}/api/graph/lifecycle`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(notice) });
      return send({ status: r.status, subscription: sub.id });
    }
    if (url.pathname === '/subscription' && req.method === 'GET') {
      const sub = [...ms.state.subscriptions.values()].find(s => s.body.resource === resourceOf(String(q.get('joinUrl'))));
      return send({ id: sub?.id ?? null });
    }
    send({}, 404);
  } catch (err) { send({ error: String(err) }, 500); }
});
await new Promise<void>(r => control.listen(0, '127.0.0.1', r));
console.log(JSON.stringify({ issuer: ms.issuer, graphUrl: ms.graphUrl, control: `http://127.0.0.1:${(control.address() as { port: number }).port}`, tenant: TENANT, client: CLIENT }));

for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, () => { control.close(); void ms.close().then(() => process.exit(0)); setTimeout(() => process.exit(0), 2000).unref(); });
