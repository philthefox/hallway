/**
 * Who is inside a meeting, piece by piece: the list of a meeting against events in any order, the
 * safety nets, what is stored, what is logged and how refusals are spaced. Graph is a stub and the
 * clock is set by hand, so nothing here waits for time to pass. The way through the server (HTTP,
 * tokens of Microsoft, a mock Graph) is in teams.test.ts.
 */
import { X509Certificate, constants, createCipheriv, createHash, createHmac, publicEncrypt, randomBytes } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Db } from './db.ts';
import { EventsUnavailable, MeetingEvents, STALE_MS, selfSigned, validationUnreachable, withoutLinks } from './meeting-events.ts';

const TENANT = 'tenant-1';
const MINUTE = 60000, HOUR = 60 * MINUTE;
const sha = (text: string) => createHash('sha256').update(text).digest('hex');

interface Call { method: string; path: string; body: any }
type Answer = { status: number; json?: any; retryAfter?: number };

function harness(o: { db?: Db; cert?: string; key?: string; live?: Map<string, string>; startDelayMs?: number } = {}) {
  const db = o.db ?? new Db(':memory:');
  const config: any = {
    publicUrl: 'https://office.test', entra: { tenantId: TENANT, clientId: 'client', clientSecret: 'secret' },
    meetingEvents: { graphBase: 'https://graph.invalid/v1.0', scope: 'x', cert: o.cert ?? null, key: o.key ?? null, checkMs: HOUR, retryMs: 15 * MINUTE, presenceGraceMs: 10 * MINUTE, answerMs: 2000, startDelayMs: o.startDelayMs },
  };
  /** Where each member is shown, as the office was last told. */
  const shown = new Map<string, string | null>();
  const audits: { action: string; [field: string]: unknown }[] = [];
  /** `<member> <meeting>` for figures that stand where a meeting belongs. */
  const standing = new Set<string>();
  const state = { now: Date.now(), memberOf: (oid: string): string | undefined => `m-${oid}`, working: [] as boolean[], entered: [] as string[], refused: [] as string[], visitors: [] as string[], left: [] as string[] };
  const ev: any = new MeetingEvents(config, db, {} as any, {
    audit: (action, fields) => { audits.push({ action, ...fields }); },
    memberOf: oid => state.memberOf(oid),
    setInMeeting: (memberId, meeting) => { shown.set(memberId, meeting); },
    standsAt: (memberId, meeting) => standing.has(`${memberId} ${meeting}`),
    workingChanged: working => { state.working.push(working); },
    entered: meeting => { state.entered.push(meeting); },
    refused: meeting => { state.refused.push(meeting); },
    visitorsChanged: meeting => { state.visitors.push(meeting); },
    left: (memberId, meeting) => { state.left.push(`${memberId} ${meeting}`); },
  });
  ev.now = () => state.now;
  ev.token = async () => 'app-token';
  ev.tokensRefused = async () => '';
  const calls: Call[] = [], atGraph = new Map<string, any>();
  let count = 0;
  /** What Graph answers. Replaced per test for refusals. */
  const graph = { answer: (_call: Call): Answer | null => null };
  ev.graph = async (method: string, path: string, body?: any) => {
    const call = { method, path, body };
    calls.push(call);
    const custom = graph.answer(call);
    if (custom) return { json: null, retryAfter: 0, ...custom };
    if (method === 'POST') { const id = `sub-${++count}`; atGraph.set(id, body); return { status: 201, json: { id, expirationDateTime: body.expirationDateTime }, retryAfter: 0 }; }
    if (method === 'PATCH') return { status: 200, json: { expirationDateTime: body.expirationDateTime }, retryAfter: 0 };
    atGraph.delete(decodeURIComponent(path.slice('/subscriptions/'.length)));
    return { status: 204, json: null, retryAfter: 0 };
  };
  const subOf = (meeting: string): any => [...ev.subs.values()].find((s: any) => s.meeting === meeting);
  /** A change notification as Graph sends one, encrypted for the certificate the subscription named. */
  const note = (sub: { id: string }, event: unknown, body = atGraph.get(sub.id)) => {
    const key = randomBytes(32);
    const cipher = createCipheriv('aes-256-cbc', key, key.subarray(0, 16));
    const data = Buffer.concat([cipher.update(JSON.stringify(event)), cipher.final()]);
    const dataKey = publicEncrypt({ key: new X509Certificate(Buffer.from(body.encryptionCertificate, 'base64')).publicKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha1' }, key);
    return {
      value: [{ subscriptionId: sub.id, clientState: body.clientState, encryptedContent: { data: data.toString('base64'), dataSignature: createHmac('sha256', key).update(data).digest('base64'), dataKey: dataKey.toString('base64'), encryptionCertificateId: body.encryptionCertificateId } }],
      validationTokens: ['checked elsewhere'],
    };
  };
  const watch = async (meeting: string, url: string) => { ev.watch(meeting, url); await ev.queue; return subOf(meeting); };
  /** Sends an event of a meeting, with a time relative to the clock of the test. */
  const tell = (meeting: string, event: unknown) => ev.notifications(note(subOf(meeting), event)) as Promise<'taken' | 'later'>;
  const of = (action: string) => audits.filter(a => a.action === action);
  return { ev, db, shown, audits, of, standing, state, calls, atGraph, graph, subOf, note, watch, tell, posts: () => calls.filter(c => c.method === 'POST') };
}
const person = (participant: string, oid: string, more: Record<string, unknown> = {}) => ({ id: participant, info: { identity: { user: { id: oid, tenantId: TENANT } } }, isInLobby: false, ...more });
const gone = { removedState: { reason: 'Removed' } };
const call = (eventType: string, people: unknown[], at: number) => ({ eventType, eventDateTime: new Date(at).toISOString(), 'participants@delta': people });

describe('who is inside without being a member of the office', () => {
  it('counts other organisations, anonymous and dial-in joiners and people of the tenant who are no members, and nothing else of them', async () => {
    const h = harness();
    h.state.memberOf = oid => (oid === 'ada' ? 'm-ada' : undefined);
    await h.watch('room:1', 'https://teams.test/l/meetup-join/V');
    const t = h.state.now;
    const outsider = { id: 'p-ext', info: { identity: { user: { id: 'ext-oid', tenantId: 'other-tenant', displayName: 'Eve External' } } } };
    const anonymous = { id: 'p-anon', info: { identity: { guest: { displayName: 'Mallory (Gast)', id: 'x' } } } };
    const phone = { id: 'p-pstn', info: { identity: { phone: { id: '+49401234567', displayName: '+49 40 1234567' } } } };
    await h.tell('room:1', call('callStarted', [person('p1', 'ada'), person('p2', 'nonmember'), outsider, anonymous, phone], t));
    expect(h.ev.visitors('room:1')).toBe(4);
    expect(h.state.visitors).toContain('room:1');
    expect(h.ev.heard()).toEqual(['room:1']);
    // One leaves; the lobby does not count.
    await h.tell('room:1', call('rosterUpdated', [{ ...anonymous, removedState: { reason: 'Removed' } }, { id: 'p-lobby', isInLobby: true, info: { identity: {} } }], t + 1000));
    expect(h.ev.visitors('room:1')).toBe(3);
    // Nothing of them in the log.
    expect(JSON.stringify(h.audits)).not.toMatch(/Eve|Mallory|\+49|ext-oid|other-tenant/);
    // The call ends: nobody.
    await h.tell('room:1', call('callEnded', [], t + 2000));
    expect(h.ev.visitors('room:1')).toBe(0);
    // A new call, then the meeting is no longer listened to: nobody.
    await h.tell('room:1', call('callStarted', [outsider], t + 3000));
    expect(h.ev.visitors('room:1')).toBe(1);
    h.ev.unwatch('room:1');
    expect(h.ev.visitors('room:1')).toBe(0);
  });
});

describe('what is stored about a subscription', () => {
  const URL_1 = 'https://teams.test/l/meetup-join/ROOM-ONE';

  it('is a fingerprint of the join link, never the link', async () => {
    const h = harness();
    const sub = await h.watch('room:1', URL_1);
    const rows = h.db.sql.prepare('SELECT * FROM graph_subscriptions').all() as any[];
    expect(rows).toEqual([{ id: sub.id, meeting: 'room:1', join_hash: sha(URL_1), state_hash: expect.stringMatching(/^[0-9a-f]{64}$/), expires_at: expect.any(Number), created_at: h.state.now }]);
    expect(Object.keys(rows[0])).not.toContain('join_url');
    const everything = JSON.stringify(rows) + JSON.stringify(h.db.sql.prepare('SELECT key, value FROM settings').all());
    for (const secret of ['teams.test', 'ROOM-ONE', h.atGraph.get(sub.id).clientState]) expect(everything).not.toContain(secret);
  });

  it('rewrites a table from before, which held the link, and still knows its rooms by the fingerprint', async () => {
    const db = new Db(':memory:');
    db.sql.exec('CREATE TABLE graph_subscriptions (id TEXT PRIMARY KEY, meeting TEXT NOT NULL, join_url TEXT NOT NULL, state_hash TEXT NOT NULL, expires_at INTEGER NOT NULL)');
    const insert = db.sql.prepare('INSERT INTO graph_subscriptions VALUES (?, ?, ?, ?, ?)');
    const later = Date.now() + 40 * HOUR;
    insert.run('old-room', 'room:1', URL_1, 'h1', later);
    insert.run('old-moved', 'room:2', 'https://teams.test/l/meetup-join/REPLACED-SINCE', 'h2', later);
    insert.run('old-group', 'group:g1', 'https://teams.test/l/meetup-join/GROUP', 'h3', later);
    // The certificate these were made for is still the office's: a first harness makes it, the second finds it.
    harness({ db });
    const h = harness({ db });
    expect((db.sql.prepare('PRAGMA table_info(graph_subscriptions)').all() as any[]).map(c => c.name)).toEqual(['id', 'meeting', 'join_hash', 'state_hash', 'expires_at', 'created_at']);
    expect(JSON.stringify(db.sql.prepare('SELECT * FROM graph_subscriptions').all())).not.toContain('teams.test');
    expect(db.sql.prepare("SELECT join_hash FROM graph_subscriptions WHERE id = 'old-room'").get()).toEqual({ join_hash: sha(URL_1) });
    // After a start: the room that still has that link keeps its subscription, the room whose link
    // is another one by now gets a new one, and the group's is deleted at Microsoft by its id alone.
    const URL_2 = 'https://teams.test/l/meetup-join/ROOM-TWO';
    h.ev.start(new Map([['room:1', URL_1], ['room:2', URL_2]]));
    await h.ev.queue;
    expect(h.calls.filter(c => c.method === 'DELETE').map(c => c.path).sort()).toEqual(['/subscriptions/old-group', '/subscriptions/old-moved']);
    expect(h.posts().map(c => c.body.resource)).toEqual([`communications/onlineMeetings(joinWebUrl='${encodeURIComponent(URL_2)}')/meetingCallEvents`]);
    expect(h.subOf('room:1').id).toBe('old-room');
    expect((db.sql.prepare('SELECT meeting FROM graph_subscriptions ORDER BY meeting').all() as any[]).map(r => r.meeting)).toEqual(['room:1', 'room:2']);
    await h.ev.stop();
  });
});

describe('what reaches the log', () => {
  it('never carries a link, plain or encoded, wherever a message of Graph puts it', () => {
    const cases = [
      "Resource 'communications/onlineMeetings(joinWebUrl='https%3A%2F%2Fteams.microsoft.com%2Fl%2Fmeetup-join%2FSECRET')/meetingCallEvents' is not supported",
      'Could not reach https://teams.microsoft.com/l/meetup-join/SECRET?context=%7b%22Tid%22%7d from here',
      'joinWebUrl = \'https://teams.microsoft.com/l/meetup-join/SECRET',
      'echo https%3A%2F%2Fteams.microsoft.com%2Fl%2Fmeetup-join%2FSECRET and https%253A%252F%252Fteams.microsoft.com%252Fl%252FSECRET',
      'msteams://teams.microsoft.com/l/meetup-join/SECRET',
    ];
    for (const text of cases) {
      const clean = withoutLinks(text);
      expect(clean).not.toMatch(/SECRET|teams\.microsoft\.com|meetup-join/);
    }
    expect(withoutLinks('No application access policy found for this app.')).toBe('No application access policy found for this app.');
    expect(withoutLinks("Resource 'x(joinWebUrl='https%3A%2F%2Fa.test%2FS')/y' is not supported")).toBe("Resource 'x(joinWebUrl='[removed]')/y' is not supported");
  });

  it('says what Graph answered to a refused subscription without the join link Graph repeated', async () => {
    const h = harness();
    const url = 'https://teams.microsoft.com/l/meetup-join/SECRET';
    h.graph.answer = c => (c.method === 'POST' ? { status: 400, json: { error: { code: 'BadRequest', message: `Resource '${c.body.resource}' is not supported, see ${url}` } } } : null);
    await h.watch('room:3', url);
    expect(h.of('meeting.events.failed')).toEqual([{ action: 'meeting.events.failed', what: 'subscribe', meeting: 'room:3', status: 400, code: 'BadRequest', detail: "Resource 'communications/onlineMeetings(joinWebUrl='[removed]')/meetingCallEvents' is not supported, see [link]", retryInSeconds: 900 }]);
    expect(JSON.stringify(h.audits)).not.toMatch(/SECRET|teams\.microsoft\.com/);
  });

  it("names Graph's inner error code of a failed subscription, under detail and inner rather than message", async () => {
    const h = harness();
    h.graph.answer = c => (c.method === 'POST' ? { status: 400, json: { error: { code: 'ValidationError', message: 'The request is invalid.', innerError: { code: 'InvalidResource https://x.test/?token=SECRET', date: '2026-12-24' } } } } : null);
    await h.watch('room:40', 'https://teams.microsoft.com/l/meetup-join/SECRET');
    const [line] = h.of('meeting.events.failed');
    expect(line).toMatchObject({ status: 400, code: 'ValidationError', detail: 'The request is invalid.', inner: 'InvalidResource [link]' });
    expect(line).not.toHaveProperty('message');
    expect(JSON.stringify(h.audits)).not.toMatch(/SECRET|teams\.microsoft\.com/);
    const g = harness();
    g.graph.answer = c => (c.method === 'POST' ? { status: 400, json: { error: { code: 'BadRequest', message: 'No.', innererror: { code: 'x'.repeat(150) } } } } : null);
    await g.watch('room:41', 'https://teams.microsoft.com/l/meetup-join/OTHER');
    expect(g.of('meeting.events.failed')[0].inner).toBe('x'.repeat(100));
  });
});

describe('events that arrive late, twice or out of order', () => {
  it('places what it hears about a participant by the time Microsoft gave it, not by when it arrived', async () => {
    const h = harness();
    await h.watch('room:1', 'https://teams.test/r1');
    const t = h.state.now - MINUTE;
    // "Left" overtakes the "joined" from before it.
    expect(await h.tell('room:1', call('rosterUpdated', [person('p1', 'ben', gone)], t + 2000))).toBe('taken');
    await h.tell('room:1', call('rosterUpdated', [person('p1', 'ben')], t + 1000));
    expect(h.shown.get('m-ben')).toBeNull();
    expect(h.ev.occupied('room:1')).toBe(false);
    // The same the other way around: an old "left" does not take out who joined again since.
    await h.tell('room:1', call('rosterUpdated', [person('p1', 'ben')], t + 4000));
    await h.tell('room:1', call('rosterUpdated', [person('p1', 'ben', gone)], t + 3000));
    expect(h.shown.get('m-ben')).toBe('room:1');
    // A notification delivered twice changes nothing.
    await h.tell('room:1', call('rosterUpdated', [person('p1', 'ben', gone)], t + 5000));
    await h.tell('room:1', call('rosterUpdated', [person('p1', 'ben')], t + 4000));
    expect(h.shown.get('m-ben')).toBeNull();
    // Each device for itself: an old event about one does not undo a newer one about the other.
    await h.tell('room:1', call('rosterUpdated', [person('p2', 'ben')], t + 6000));
    await h.tell('room:1', call('rosterUpdated', [person('p1', 'ben', gone)], t + 5500));
    expect(h.shown.get('m-ben')).toBe('room:1');
  });

  it('says that someone is inside whenever Microsoft reports someone in, member of the office or not, and not when they leave', async () => {
    const h = harness();
    await h.watch('group:x', 'https://teams.test/g');
    h.state.memberOf = () => undefined;
    const t = h.state.now - MINUTE;
    await h.tell('group:x', call('rosterUpdated', [person('p1', 'stranger')], t));
    expect(h.state.entered).toEqual(['group:x']);
    await h.tell('group:x', call('rosterUpdated', [person('p1', 'stranger', gone)], t + 1000));
    expect(h.state.entered).toEqual(['group:x']);
  });

  it('lets the start of a call remove only what is older than the start', async () => {
    const h = harness();
    await h.watch('room:1', 'https://teams.test/r1');
    const t = h.state.now - MINUTE;
    // Left over from an earlier call, and the first join of the new one, which overtook its "call started".
    await h.tell('room:1', call('rosterUpdated', [person('p-old', 'ben')], t + 1000));
    await h.tell('room:1', call('rosterUpdated', [person('p-new', 'ada')], t + 5000));
    await h.tell('room:1', call('callStarted', [], t + 4000));
    expect(h.shown.get('m-ada')).toBe('room:1');
    expect(h.shown.get('m-ben')).toBeNull();
  });

  it('does not let a late "call ended" of an earlier call empty a call that started since', async () => {
    const h = harness();
    await h.watch('room:1', 'https://teams.test/r1');
    const t = h.state.now - MINUTE;
    await h.tell('room:1', call('callStarted', [], t + 10000));
    await h.tell('room:1', call('rosterUpdated', [person('p1', 'ben')], t + 11000));
    await h.tell('room:1', call('callEnded', [], t + 9000));
    expect(h.shown.get('m-ben')).toBe('room:1');
    expect(h.ev.occupied('room:1')).toBe(true);
    // The end of this call does, and what arrives about the ended call afterwards is left out.
    await h.tell('room:1', call('callEnded', [], t + 12000));
    expect(h.shown.get('m-ben')).toBeNull();
    expect(h.ev.occupied('room:1')).toBe(false);
    await h.tell('room:1', call('rosterUpdated', [person('p1', 'ben')], t + 11500));
    await h.tell('room:1', call('rosterUpdated', [person('p3', 'ada')], t + 11800));
    expect(h.shown.get('m-ben')).toBeNull();
    expect(h.ev.occupied('room:1')).toBe(false);
    // The next call is taken as it comes.
    await h.tell('room:1', call('rosterUpdated', [person('p4', 'ben')], t + 13000));
    expect(h.shown.get('m-ben')).toBe('room:1');
  });

  it('drops an event that is far older than its subscription, older than Graph delivers, or from the future', async () => {
    const h = harness();
    const sub = await h.watch('room:1', 'https://teams.test/r1');
    // Recorded before the subscription existed, and played again.
    await h.tell('room:1', call('rosterUpdated', [person('p1', 'ben')], sub.created - 6 * MINUTE));
    expect(h.shown.has('m-ben')).toBe(false);
    // The clocks of Microsoft and of the server differ a little: that much is taken.
    await h.tell('room:1', call('rosterUpdated', [person('p1', 'ben')], sub.created - 4 * MINUTE));
    expect(h.shown.get('m-ben')).toBe('room:1');
    // The subscription is a day old by now. Something from six hours ago is not what Graph sends now.
    h.state.now += 24 * HOUR;
    await h.tell('room:1', call('rosterUpdated', [person('p2', 'ada')], h.state.now - 6 * HOUR));
    await h.tell('room:1', call('rosterUpdated', [person('p3', 'ada')], h.state.now + 10 * MINUTE));
    await h.tell('room:1', { eventType: 'rosterUpdated', 'participants@delta': [person('p4', 'ada')] });
    expect(h.shown.has('m-ada')).toBe(false);
    expect(h.of('meeting.events.rejected').map(a => a.why)).toEqual([
      'content: the event is older than its subscription, or than Graph delivers', 'content: the event is older than its subscription, or than Graph delivers',
      'content: the event is from the future', 'content: the event carries no time',
    ]);
    // Four hours late is what Graph itself may do.
    await h.tell('room:1', call('rosterUpdated', [person('p5', 'ada')], h.state.now - 4 * HOUR));
    expect(h.shown.get('m-ada')).toBe('room:1');
  });
});

describe('a notification for a meeting that is over', () => {
  it('changes nothing between the end of the meeting and the removal of its subscription', async () => {
    const h = harness();
    const sub = await h.watch('group:ref-1', 'https://teams.test/g1');
    const body = h.atGraph.get(sub.id);
    // Something else is under way, so the removal has to wait its turn.
    let release!: () => void;
    h.ev.enqueue(() => new Promise<void>(resolve => { release = resolve; }));
    h.ev.unwatch('group:ref-1');
    expect(h.ev.subs.has(sub.id)).toBe(true);
    expect(await h.ev.notifications(h.note(sub, call('rosterUpdated', [person('p9', 'cleo')], h.state.now), body))).toBe('taken');
    expect(h.ev.roster.has('group:ref-1')).toBe(false);
    expect(h.shown.get('m-cleo') ?? null).toBeNull();
    release();
    await h.ev.queue;
    expect(h.ev.subs.has(sub.id)).toBe(false);
    expect(h.ev.roster.has('group:ref-1')).toBe(false);
    expect(h.ev.occupied('group:ref-1')).toBe(false);
  });

  it('changes nothing either when the room got another link in the meantime', async () => {
    const h = harness();
    const old = await h.watch('room:1', 'https://teams.test/first');
    const body = h.atGraph.get(old.id);
    let release!: () => void;
    h.ev.enqueue(() => new Promise<void>(resolve => { release = resolve; }));
    // The link was replaced: the old subscription is still there, and is not the wanted one any more.
    h.ev.unwatch('room:1');
    h.ev.watch('room:1', 'https://teams.test/second');
    await h.ev.notifications(h.note(old, call('rosterUpdated', [person('p1', 'ben')], h.state.now), body));
    expect(h.shown.get('m-ben') ?? null).toBeNull();
    expect(h.ev.occupied('room:1')).toBe(false);
    release();
    await h.ev.queue;
    expect(h.subOf('room:1').id).not.toBe(old.id);
    await h.tell('room:1', call('rosterUpdated', [person('p1', 'ben')], h.state.now));
    expect(h.shown.get('m-ben')).toBe('room:1');
  });
});

describe('the safety nets for an event that never came', () => {
  it('lets the Teams presence hide someone only when nothing else speaks for them, and never empties a meeting by it', async () => {
    const h = harness();
    await h.watch('room:1', 'https://teams.test/r1');
    await h.tell('room:1', call('rosterUpdated', [person('p1', 'dora')], h.state.now));
    const twice = (inCall: boolean) => { h.ev.presence('dora', inCall); h.ev.presence('dora', inCall); };
    // In the call with "do not disturb" set by hand: the presence shows no call. An event named her a moment ago.
    twice(false); twice(false);
    expect(h.shown.get('m-dora')).toBe('room:1');
    // Ten minutes on, still no event, but her figure stands in the room of the meeting.
    h.state.now += 11 * MINUTE;
    h.standing.add('m-dora room:1');
    twice(false); twice(false);
    expect(h.shown.get('m-dora')).toBe('room:1');
    // She walked off, no event for ten minutes, no call on one poll: not enough yet.
    h.standing.clear();
    h.ev.presence('dora', false);
    expect(h.shown.get('m-dora')).toBe('room:1');
    // A poll that shows a call in between starts the count over.
    h.ev.presence('dora', true);
    h.ev.presence('dora', false);
    expect(h.shown.get('m-dora')).toBe('room:1');
    h.ev.presence('dora', false);
    expect(h.shown.get('m-dora')).toBeNull();
    // Whether the meeting is in use is not the presence's to say: the events still list her.
    expect(h.ev.occupied('room:1')).toBe(true);
    // A presence that shows a call brings her back, and so does the next event about her.
    h.ev.presence('dora', true);
    expect(h.shown.get('m-dora')).toBe('room:1');
    h.state.now += 11 * MINUTE;
    twice(false);
    expect(h.shown.get('m-dora')).toBeNull();
    await h.tell('room:1', call('rosterUpdated', [person('p2', 'dora')], h.state.now));
    expect(h.shown.get('m-dora')).toBe('room:1');
    // And that event counts as word about her again: the presence has to wait another ten minutes.
    twice(false);
    expect(h.shown.get('m-dora')).toBe('room:1');
  });

  it('takes out whoever no event has named for four hours', async () => {
    const h = harness();
    await h.watch('room:1', 'https://teams.test/r1');
    await h.tell('room:1', call('rosterUpdated', [person('p1', 'ben')], h.state.now));
    expect(STALE_MS).toBe(4 * HOUR);
    h.state.now += 4 * HOUR - MINUTE;
    await h.ev.maintain();
    expect(h.shown.get('m-ben')).toBe('room:1');
    h.state.now += 2 * MINUTE;
    await h.ev.maintain();
    expect(h.shown.get('m-ben')).toBeNull();
    expect(h.ev.occupied('room:1')).toBe(false);
  });
});

describe('who Microsoft reports leaving, and who the office only forgets', () => {
  it('says a member left when every device of theirs is out, or the call ended', async () => {
    const h = harness();
    await h.watch('room:1', 'https://teams.test/r1');
    const t = h.state.now;
    await h.tell('room:1', call('rosterUpdated', [person('p1', 'ada'), person('p2', 'ada'), person('p3', 'ben')], t));
    // One of two devices out: still inside.
    await h.tell('room:1', call('rosterUpdated', [person('p1', 'ada', gone)], t + 1000));
    expect(h.state.left).toEqual([]);
    // Back to the lobby with the other one: out.
    await h.tell('room:1', call('rosterUpdated', [person('p2', 'ada', { isInLobby: true })], t + 2000));
    expect(h.state.left).toEqual(['m-ada room:1']);
    // Said after the office was told: she is in no meeting by then.
    expect(h.shown.get('m-ada')).toBeNull();
    // Someone who was never inside and is named as out has left nothing.
    await h.tell('room:1', call('rosterUpdated', [person('p9', 'cy', gone)], t + 3000));
    expect(h.state.left).toEqual(['m-ada room:1']);
    // The call ends: whoever was inside left.
    await h.tell('room:1', call('callEnded', [], t + 4000));
    expect(h.state.left).toEqual(['m-ada room:1', 'm-ben room:1']);
  });

  it('says nobody left when it only forgets: a subscription made anew, a link thrown away, nobody named for hours, presence, a new call, listening switched off', async () => {
    const h = harness();
    const join = async (meeting: string, url: string, oid: string) => {
      if (!h.subOf(meeting)) await h.watch(meeting, url);
      await h.tell(meeting, call('rosterUpdated', [person(`p-${oid}`, oid)], h.state.now));
      expect(h.shown.get(`m-${oid}`)).toBe(meeting);
    };
    // Microsoft dropped the subscription: made anew, and who was inside is forgotten until it says again.
    await join('room:1', 'https://teams.test/r1', 'ada');
    const sub = h.subOf('room:1');
    h.ev.lifecycle({ value: [{ subscriptionId: sub.id, clientState: h.atGraph.get(sub.id).clientState, lifecycleEvent: 'subscriptionRemoved' }] });
    await h.ev.queue;
    expect(h.shown.get('m-ada')).toBeNull();
    // The link of a room thrown away.
    await join('room:2', 'https://teams.test/r2', 'ben');
    h.ev.unwatch('room:2');
    await h.ev.queue;
    expect(h.shown.get('m-ben')).toBeNull();
    // Nobody named for four hours.
    await join('room:3', 'https://teams.test/r3', 'cy');
    h.state.now += STALE_MS + MINUTE;
    await h.ev.maintain();
    expect(h.shown.get('m-cy')).toBeNull();
    // Hidden by their presence.
    await join('room:3', 'https://teams.test/r3', 'dora');
    h.state.now += 11 * MINUTE;
    for (let i = 0; i < 4; i++) h.ev.presence('dora', false);
    expect(h.shown.get('m-dora')).toBeNull();
    // A new call starts: what is older is forgotten.
    await join('room:4', 'https://teams.test/r4', 'eve');
    await h.tell('room:4', call('callStarted', [], h.state.now + 1000));
    expect(h.shown.get('m-eve')).toBeNull();
    // Listening switched off: everyone is forgotten.
    await join('room:5', 'https://teams.test/r5', 'fay');
    h.ev.setListening(false);
    await h.ev.queue;
    expect(h.shown.get('m-fay')).toBeNull();
    expect(h.state.left).toEqual([]);
  });
});

describe('a subscription Graph refuses', () => {
  it('holds up only its own meeting, and waits longer each time', async () => {
    const h = harness();
    h.graph.answer = c => (c.method === 'POST' && c.body.resource.includes('refused') ? { status: 403, json: { error: { code: 'Forbidden', message: 'No application access policy found for this app.' } } } : null);
    await h.watch('room:1', 'https://teams.test/refused');
    expect(h.of('meeting.events.failed')).toMatchObject([{ what: 'subscribe', meeting: 'room:1', status: 403, retryInSeconds: 900 }]);
    // Another meeting is subscribed to right away.
    expect(await h.watch('room:2', 'https://teams.test/fine')).toBeTruthy();
    // Looking after the subscriptions does not ask again for the refused one before its time.
    await h.ev.maintain(); await h.ev.maintain();
    h.state.now += 14 * MINUTE;
    await h.ev.maintain();
    expect(h.posts()).toHaveLength(2);
    h.state.now += 2 * MINUTE;
    await h.ev.maintain();
    expect(h.posts()).toHaveLength(3);
    expect(h.of('meeting.events.failed').map(a => a.retryInSeconds)).toEqual([900, 1800]);
    // The office can act as the application all along: that is what `working` says.
    expect(h.ev.working).toBe(true);
    expect(h.state.working).toEqual([]);
    // Once Graph agrees, the meeting is listened to, and a later refusal starts with the short wait again.
    h.graph.answer = () => null;
    h.state.now += 31 * MINUTE;
    await h.ev.maintain();
    expect(h.subOf('room:1')).toBeTruthy();
    expect(h.ev.retry.size).toBe(0);
  });

  it('says that subscriptions are refused until one is granted, once in the log, and hands back the meeting made a moment ago', async () => {
    const h = harness();
    expect(h.ev.subscribing).toBe(true);
    let refuse = true;
    h.graph.answer = c => (c.method === 'POST' && refuse ? { status: 403, json: { error: { code: 'Forbidden', message: 'No application access policy found for this app.' } } } : null);
    await h.watch('group:a', 'https://teams.test/a');
    await h.watch('room:2', 'https://teams.test/b');
    expect(h.ev.subscribing).toBe(false);
    // One line, with the status and Graph's code, for both refusals; the made meetings go back to the caller.
    expect(h.of('meeting.events.refused')).toMatchObject([{ status: 403, code: 'Forbidden', retryInSeconds: 900 }]);
    expect(h.state.refused).toEqual(['group:a', 'room:2']);
    // A later try for a meeting that was not made a moment ago hands nothing back. (Two refusals: the pause doubled.)
    h.state.now += 16 * MINUTE;
    expect(h.ev.subscribing).toBe(false);
    h.state.now += 15 * MINUTE;
    expect(h.ev.subscribing).toBe(true);
    await h.ev.maintain();
    expect(h.state.refused).toEqual(['group:a', 'room:2']);
    expect(h.ev.subscribing).toBe(false);
    expect(h.of('meeting.events.refused')).toHaveLength(1);
    // A throttle is no refusal; a granted subscription says yes again.
    refuse = false;
    h.state.now += 61 * MINUTE;
    await h.ev.maintain();
    expect(h.subOf('room:2')).toBeTruthy();
    expect(h.ev.subscribing).toBe(true);
  });

  it('takes a refused meeting of someone\'s calendar for that meeting alone: the office still prepares its own, one line an hour', async () => {
    const h = harness();
    h.graph.answer = c => (c.method === 'POST' && String(c.body?.resource ?? '').includes('cal') ? { status: 403, json: { error: { code: 'Forbidden', message: 'No application access policy found for this app.' } } } : null);
    await h.watch('cal:0123456789abcdef', 'https://teams.test/cal');
    await h.watch('cal:fedcba9876543210', 'https://teams.test/cal2');
    expect(h.ev.subscribing).toBe(true);
    expect(h.of('meeting.events.refused')).toMatchObject([{ status: 403, code: 'Forbidden', of: 'calendar meeting' }]);
    expect(h.of('meeting.events.failed')).toEqual([]);
    expect(h.state.refused).toEqual([]);
    await h.watch('room:2', 'https://teams.test/b');
    expect(h.subOf('room:2')).toBeTruthy();
  });

  it('waits as long as Graph asks for when it is throttled', async () => {
    const h = harness();
    let throttled = true;
    h.graph.answer = c => (c.method === 'POST' && throttled ? { status: 429, json: { error: { code: 'TooManyRequests', message: 'Slow down.' } }, retryAfter: 120 } : null);
    await h.watch('room:1', 'https://teams.test/r1');
    expect(h.of('meeting.events.failed')).toMatchObject([{ status: 429, retryInSeconds: 120 }]);
    throttled = false;
    h.state.now += 119000;
    await h.ev.maintain();
    expect(h.subOf('room:1')).toBeUndefined();
    h.state.now += 2000;
    await h.ev.maintain();
    expect(h.subOf('room:1')).toBeTruthy();
  });
});

describe('a check of the notification address that did not reach the server', () => {
  // Graph's own words when its check of the notification address timed out (seen after a deploy).
  const timedOut = { status: 400, json: { error: { code: 'ValidationError', message: 'Subscription validation request timed out.' } } };
  afterEach(() => { vi.useRealTimers(); });
  /** Moves the clock of the test and the timers together, then waits for what the timers queued. */
  const pass = async (h: ReturnType<typeof harness>, ms: number) => { h.state.now += ms; vi.advanceTimersByTime(ms); await h.ev.queue; };

  it('is told apart from a refusal by Graph\'s code and words, and narrowly', () => {
    expect(validationUnreachable(timedOut)).toBe(true);
    expect(validationUnreachable({ status: 400, json: { error: { code: 'validationError', message: 'subscription validation request timed out' } } })).toBe(true);
    expect(validationUnreachable({ status: 400, json: { error: { code: 'ValidationError', message: "Subscription validation request failed. HTTP status code is 'BadGateway'." } } })).toBe(true);
    for (const status of ['ServiceUnavailable', 'GatewayTimeout', '503']) expect(validationUnreachable({ status: 400, json: { error: { code: 'ValidationError', message: `Subscription validation request failed. HTTP status code is '${status}'.` } } }), status).toBe(true);
    // Vaguer words are not taken: only the forms Graph is known to use.
    expect(validationUnreachable({ status: 400, json: { error: { code: 'ValidationError', message: 'Subscription validation request failed. The endpoint is not reachable.' } } })).toBe(false);
    expect(validationUnreachable({ status: 400, json: { error: { code: 'ValidationError', message: "Subscription validation request failed. HTTP status code is 'NotFound'." } } })).toBe(false);
    // The check reached the server and got a wrong answer, or something else is invalid: refusals.
    expect(validationUnreachable({ status: 400, json: { error: { code: 'ValidationError', message: 'Subscription validation request failed. Notification endpoint must respond with 200 OK to validation request.' } } })).toBe(false);
    expect(validationUnreachable({ status: 400, json: { error: { code: 'ValidationError', message: 'The request is invalid.' } } })).toBe(false);
    // The same words under another code or status are not this.
    expect(validationUnreachable({ status: 400, json: { error: { code: 'BadRequest', message: 'Subscription validation request timed out.' } } })).toBe(false);
    expect(validationUnreachable({ status: 403, json: { error: { code: 'ValidationError', message: 'Subscription validation request timed out.' } } })).toBe(false);
    expect(validationUnreachable({ status: 400, json: null })).toBe(false);
  });

  it('is no refusal: tried again in half a minute, then twice as long each time, until the wait reaches the normal one', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    const h = harness();
    let reachable = false;
    h.graph.answer = c => (c.method === 'POST' && !reachable ? timedOut : null);
    await h.watch('room:1', 'https://teams.test/r1');
    // Said in the log, and nothing else: subscriptions still count as granted, nothing is handed back.
    expect(h.of('meeting.events.failed')).toEqual([{ action: 'meeting.events.failed', what: 'subscribe', meeting: 'room:1', status: 400, code: 'ValidationError', detail: 'Subscription validation request timed out.', retryInSeconds: 30 }]);
    expect(h.of('meeting.events.refused')).toEqual([]);
    expect(h.state.refused).toEqual([]);
    expect(h.ev.subscribing).toBe(true);
    expect(h.ev.granting).toBeNull();
    // The address is the same for every meeting: another one is not tried meanwhile (each try
    // holds up the queue for the ten seconds Graph waits), but when that time is over.
    await h.watch('room:2', 'https://teams.test/r2');
    expect(h.posts()).toHaveLength(1);
    // The regular look is an hour away here: a look of its own comes after half a minute. The
    // first meeting is tried again; it fails, so the other one waits once more.
    await pass(h, 29000);
    expect(h.posts()).toHaveLength(1);
    await pass(h, 1100);
    expect(h.posts().map(c => c.body.resource.includes('r1'))).toEqual([true, true]);
    for (const wait of [60, 120, 240]) await pass(h, wait * 1000 + 100);
    expect(h.of('meeting.events.failed').map(a => a.retryInSeconds)).toEqual([30, 60, 120, 240, 480]);
    expect(h.ev.granting).toBeNull();
    // Once the wait has grown to the normal one, an address that never leads here counts as a
    // refusal: said once in the log, subscriptions no longer counted on, and the meeting made a
    // moment ago (still fresh, since nothing was granted for it) handed back.
    await pass(h, 480100);
    expect(h.of('meeting.events.failed').map(a => a.retryInSeconds)).toEqual([30, 60, 120, 240, 480, 900]);
    expect(h.of('meeting.events.refused')).toMatchObject([{ status: 400, code: 'ValidationError', retryInSeconds: 900 }]);
    expect(h.ev.granting).toBe(false);
    expect(h.ev.subscribing).toBe(false);
    expect(h.state.refused).toEqual(['room:1']);
    expect(h.posts().every(c => c.body.resource.includes('r1'))).toBe(true);
    // Again after the normal wait, and still at most one line an hour.
    await pass(h, 900100);
    expect(h.of('meeting.events.failed')).toHaveLength(7);
    expect(h.of('meeting.events.refused')).toHaveLength(1);
    // The address leads here now: both meetings subscribed at the next look, nothing left waiting.
    reachable = true;
    h.state.now += 30 * MINUTE;
    await h.ev.maintain();
    expect(h.subOf('room:1')).toBeTruthy();
    expect(h.subOf('room:2')).toBeTruthy();
    expect(h.ev.retry.size).toBe(0);
    expect(h.ev.soon.size).toBe(0);
    expect(h.ev.subscribing).toBe(true);
    // A real refusal after it starts with the normal wait, not where the short ones left off.
    h.graph.answer = c => (c.method === 'POST' ? { status: 403, json: { error: { code: 'Forbidden', message: 'No.' } } } : null);
    h.ev.unwatch('room:2');
    await h.watch('room:2', 'https://teams.test/r2-new');
    expect(h.of('meeting.events.failed').at(-1)).toMatchObject({ meeting: 'room:2', status: 403, retryInSeconds: 900 });
    expect(h.state.refused).toEqual(['room:1', 'room:2']);
    await h.ev.stop();
  });

  it('counts the waits for the address, not per meeting: whichever meeting tries, and after the one that tried is gone, it escalates on schedule', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    const h = harness();
    let reachable = false;
    h.graph.answer = c => (c.method === 'POST' && !reachable ? timedOut : null);
    await h.watch('room:1', 'https://teams.test/r1');
    await h.watch('room:2', 'https://teams.test/r2');
    await h.watch('room:3', 'https://teams.test/r3');
    await pass(h, 30100);
    // Another meeting gets its turn first (timers that end together run in any order): the wait goes on doubling.
    h.state.now += 60100;
    await h.ev.ensure('room:3');
    expect(h.posts().at(-1)!.body.resource).toContain('r3');
    expect(h.of('meeting.events.failed').map(a => a.retryInSeconds)).toEqual([30, 60, 120]);
    // The meeting that tried so far ends its life: the others carry on where it left off.
    h.ev.unwatch('room:1');
    for (const wait of [120, 240]) await pass(h, wait * 1000 + 100);
    expect(h.of('meeting.events.failed').map(a => a.retryInSeconds)).toEqual([30, 60, 120, 240, 480]);
    expect(h.ev.granting).toBeNull();
    await pass(h, 480100);
    expect(h.of('meeting.events.failed').map(a => a.retryInSeconds)).toEqual([30, 60, 120, 240, 480, 900]);
    expect(h.of('meeting.events.refused')).toHaveLength(1);
    expect(h.ev.granting).toBe(false);
    // One try per wait all along, never one per meeting.
    expect(h.posts()).toHaveLength(6);
    // Granted for one: the others that waited for the address are asked at once, not when their waits end.
    reachable = true;
    h.state.now += 15 * MINUTE;
    await h.ev.ensure('room:2');
    expect(h.subOf('room:2')).toBeTruthy();
    vi.advanceTimersByTime(100);
    await h.ev.queue;
    expect(h.subOf('room:3')).toBeTruthy();
    expect(h.ev.retry.size).toBe(0);
    expect(h.ev.soon.size).toBe(0);
    await h.ev.stop();
  });

  it('keeps a meeting made a moment ago fresh: subscribed at the retry it was listened to from the start, and refused later it is handed back', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    const h = harness();
    h.ev.ok = true;
    let answer: Answer | null = timedOut;
    h.graph.answer = c => (c.method === 'POST' ? answer : null);
    await h.watch('group:prepared', 'https://teams.test/p');
    answer = null;
    await pass(h, 30100);
    expect(h.subOf('group:prepared')).toBeTruthy();
    // Nobody can have joined unheard: so an empty meeting may be let go of.
    expect(h.ev.inUse('group:prepared')).toBe('empty');
    // The other way: the check timed out, then Graph refuses for real. The meeting goes back to the caller.
    answer = timedOut;
    await h.watch('group:other', 'https://teams.test/o');
    answer = { status: 403, json: { error: { code: 'Forbidden', message: 'No.' } } };
    await pass(h, 30100);
    expect(h.state.refused).toEqual(['group:other']);
    await h.ev.stop();
  });

  it('a look of its own is cancelled by stop, and by the meeting ending its life', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    const h = harness();
    h.graph.answer = c => (c.method === 'POST' ? timedOut : null);
    await h.watch('room:1', 'https://teams.test/r1');
    await h.watch('room:2', 'https://teams.test/r2');
    expect(h.ev.soon.size).toBe(2);
    h.ev.unwatch('room:2');
    expect(h.ev.soon.size).toBe(1);
    await h.ev.stop();
    expect(h.ev.soon.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('the first subscriptions after a start', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('wait a while (startDelayMs), so that Graph\'s check reaches this server and not a deploy under way', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    const h = harness({ startDelayMs: 20000 });
    h.ev.start(new Map([['room:1', 'https://teams.test/r1']]));
    await h.ev.queue;
    // A meeting made meanwhile waits as well.
    h.ev.watch('group:g', 'https://teams.test/g');
    await h.ev.queue;
    expect(h.calls).toEqual([]);
    h.state.now += 20000;
    vi.advanceTimersByTime(20000);
    await h.ev.queue;
    expect(h.posts().map(c => c.body.notificationUrl)).toEqual(['https://office.test/api/graph/notifications', 'https://office.test/api/graph/notifications']);
    expect(h.subOf('room:1')).toBeTruthy();
    // Made within a minute of the meeting: heard from the start.
    expect(h.subOf('group:g')).toBeTruthy();
    expect(h.ev.wholeFrom.has('group:g')).toBe(true);
    await h.ev.stop();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('are never made when the server stops before the wait is over', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    const h = harness({ startDelayMs: 20000 });
    h.ev.start(new Map([['room:1', 'https://teams.test/r1']]));
    await h.ev.stop();
    vi.advanceTimersByTime(60000);
    await h.ev.queue;
    expect(h.calls).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('the certificate, while the server runs', () => {
  it('replaces its own a month before it runs out and makes the subscriptions anew for it', async () => {
    const h = harness();
    const first = await h.watch('room:1', 'https://teams.test/r1');
    const before = h.ev.certificateId;
    // A year on, nothing happens (the subscription is renewed, which is another matter).
    h.state.now += 365 * 86400000;
    await h.ev.maintain();
    expect(h.ev.certificateId).toBe(before);
    // 29 days before the end of its two years.
    h.state.now += (365 - 29) * 86400000;
    await h.ev.maintain();
    expect(h.ev.certificateId).not.toBe(before);
    expect(h.of('meeting.events.certificate')).toEqual([{ action: 'meeting.events.certificate', replaced: true }]);
    const next = h.subOf('room:1');
    expect(next.id).not.toBe(first.id);
    expect(h.atGraph.has(first.id)).toBe(false);
    expect(h.atGraph.get(next.id).encryptionCertificateId).toBe(h.ev.certificateId);
    // What Graph encrypts for the new certificate is read.
    await h.tell('room:1', call('rosterUpdated', [person('p1', 'ben')], h.state.now));
    expect(h.shown.get('m-ben')).toBe('room:1');
    // The new one is stored: a restart finds it.
    expect(harness({ db: h.db }).ev.certificateId).toBe(h.ev.certificateId);
  });

  it('says once a day that a certificate the operator brought has to be replaced, and goes on using it', async () => {
    // Made 710 days ago, so 20 days are left of it.
    const own = selfSigned(Date.now() - 710 * 86400000);
    const h = harness({ cert: new X509Certificate(own.der).toString(), key: own.key.export({ type: 'pkcs8', format: 'pem' }) as string });
    await h.ev.maintain(); await h.ev.maintain();
    expect(h.of('meeting.events.certificate')).toMatchObject([{ problem: 'the certificate in GRAPH_CERT runs out soon, replace it and GRAPH_KEY', daysLeft: 19 }]);
    expect(h.ev.certificateId).toBe(own.id);
    h.state.now += 25 * HOUR;
    await h.ev.maintain();
    expect(h.of('meeting.events.certificate')).toHaveLength(2);
    h.state.now += 30 * 86400000;
    await h.ev.maintain();
    expect(h.of('meeting.events.certificate')[2]).toMatchObject({ problem: 'the certificate in GRAPH_CERT has run out, replace it and GRAPH_KEY' });
  });
});

describe('what must never take the office down', () => {
  it('survives a database that does not answer while it looks up who an event is about', async () => {
    const h = harness();
    await h.watch('room:1', 'https://teams.test/r1');
    await h.tell('room:1', call('rosterUpdated', [person('p1', 'ben')], h.state.now));
    h.state.memberOf = () => { throw new Error('database is not open'); };
    expect(() => h.ev.showAll()).not.toThrow();
    expect(() => h.ev.presence('ben', false)).not.toThrow();
    expect(await h.tell('room:1', call('rosterUpdated', [person('p2', 'ada')], h.state.now))).toBe('taken');
    await expect(h.ev.maintain()).resolves.toBeUndefined();
    expect(h.of('meeting.events.error').length).toBeGreaterThan(0);
    expect(h.of('meeting.events.error')[0].detail).toBe('database is not open');
    // Once it answers again, the next look sets everyone right.
    h.state.memberOf = oid => `m-${oid}`;
    h.ev.showAll();
    expect(h.shown.get('m-ada')).toBe('room:1');
  });

  it('touches nothing after it was stopped', async () => {
    const h = harness();
    await h.watch('room:1', 'https://teams.test/r1');
    await h.tell('room:1', call('rosterUpdated', [person('p1', 'ben')], h.state.now));
    const sub = h.subOf('room:1'), body = h.atGraph.get(sub.id);
    await h.ev.stop();
    let asked = 0;
    h.state.memberOf = () => { asked++; return undefined; };
    const calls = h.calls.length;
    h.ev.showAll();
    h.ev.presence('ben', false);
    h.ev.watch('room:2', 'https://teams.test/r2');
    await h.ev.queue;
    expect(await h.ev.notifications(h.note(sub, call('rosterUpdated', [person('p2', 'ada')], h.state.now), body))).toBe('taken');
    expect(asked).toBe(0);
    expect(h.calls).toHaveLength(calls);
    expect(h.shown.has('m-ada')).toBe(false);
  });

  it('says "later" and applies nothing when the tokens of a notification could not be checked, or the answer has gone out', async () => {
    const h = harness();
    const sub = await h.watch('room:1', 'https://teams.test/r1');
    const join = () => h.note(sub, call('rosterUpdated', [person('p1', 'ben')], h.state.now));
    h.ev.tokensRefused = async () => { throw new EventsUnavailable('the signing keys of the tenant could not be fetched: timeout'); };
    expect(await h.ev.notifications(join())).toBe('later');
    expect(h.shown.has('m-ben')).toBe(false);
    expect(h.of('meeting.events.unavailable')).toHaveLength(1);
    // Nobody's notification is taken at once, keys or no keys: the answer gives nothing away.
    expect(await h.ev.notifications({ value: [{ subscriptionId: sub.id, clientState: 'wrong' }], validationTokens: ['x'] })).toBe('taken');
    expect(await h.ev.notifications({ value: [{ subscriptionId: 'unknown', clientState: 'x' }] })).toBe('taken');
    expect(h.of('meeting.events.unavailable')).toHaveLength(1);
    // The checks pass, but only after Graph was told to send it again: this delivery must leave no trace.
    const late = new AbortController();
    h.ev.tokensRefused = async () => { late.abort(); return ''; };
    expect(await h.ev.notifications(join(), late.signal)).toBe('later');
    expect(h.shown.has('m-ben')).toBe(false);
    h.ev.tokensRefused = async () => '';
    expect(await h.ev.notifications(join())).toBe('taken');
    expect(h.shown.get('m-ben')).toBe('room:1');
  });
});
