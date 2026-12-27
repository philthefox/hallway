/**
 * Where the organisation decided about Microsoft Teams for everyone (TEAMS_CONSENT=organisation,
 * which an operator has to say): nobody is asked, nobody switches it off for themselves, presence
 * is read for every member from one place, and the owners switch each use for the whole office.
 * Also here: rooms without a limit, what a guest gets of the floor plan, and desks over HTTP.
 * Microsoft is a stand-in (mock-microsoft.ts).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { OFFICE_SWITCHES } from '@vo/shared';
import { mockMicrosoft } from './mock-microsoft.ts';
import { TestClient, startServer, until } from './testkit.ts';
import { UNCONFIRMED_POLLS } from './teams.ts';

const ADA = { oid: 'oid-a', name: 'Ada', preferred_username: 'ada@example.test' };
const BEN = { oid: 'oid-b', name: 'Ben', preferred_username: 'ben@example.test' };
const CLEO = { oid: 'oid-c', name: 'Cleo', preferred_username: 'cleo@example.test' };
const OLGA = { oid: 'oid-o', name: 'Olga', preferred_username: 'olga@example.test' };

let ms: Awaited<ReturnType<typeof mockMicrosoft>>;
let server: Awaited<ReturnType<typeof startServer>>;
let olga: TestClient, ada: TestClient, ben: TestClient;
const logged: any[] = [];
const notes = (action: string) => logged.filter(l => l.audit === action);
const entries = async () => (await olga.http('GET', '/api/admin/audit')).json.entries as any[];
const members = async () => (await olga.http('GET', '/api/admin/members')).json.members as any[];
const presenceCalls = () => ms.state.calls.filter(c => c.path === '/me/presence');
const space = (c: TestClient) => c.mirror.confirmed.get('space', 'main')!;
const guestOf = async (inviter: TestClient, name: string, connect = true) => {
  const made = (await inviter.http('POST', '/api/invites', {})).json;
  const guest = new TestClient(server.base);
  expect((await guest.http('POST', '/api/invites/accept', { token: new URL(made.url).searchParams.get('invite'), name })).status).toBe(200);
  return connect ? guest.connect() : guest;
};

beforeAll(async () => {
  ms = await mockMicrosoft();
  server = await startServer(ms.settings({
    teamsConsent: 'organisation', ownerEmails: ['olga@example.test'], teams: { graphUrl: ms.graphUrl, pollMs: 3600000, appRetryMs: 3600000 },
    log: true, logStream: { write: (line: string) => { logged.push(JSON.parse(line)); } },
  }));
  olga = await (await ms.signIn(server.base, OLGA)).connect();
  ada = await (await ms.signIn(server.base, ADA)).connect();
});
afterAll(async () => {
  for (const c of [olga, ada, ben]) c?.close();
  await server.close();
  await ms.close();
});

describe('the organisation decided for everyone', () => {
  it('is what a server does only when it is told so, in exactly that word: anything else does not start', async () => {
    const before = process.env.TEAMS_CONSENT;
    const { loadConfig, startErrors } = await import('./config.ts');
    const read = (v?: string) => { if (v === undefined) delete process.env.TEAMS_CONSENT; else process.env.TEAMS_CONSENT = v; const c = loadConfig(); return [c.teamsConsent, startErrors(c, false).length, startErrors(c, true).filter(e => e.startsWith('TEAMS_CONSENT')).length]; };
    try {
      expect([read(), read(''), read('organisation'), read('personal'), read(' personal ')]).toEqual([['personal', 0, 0], ['personal', 0, 0], ['organisation', 0, 0], ['personal', 0, 0], ['personal', 0, 0]]);
      // A word that is neither: the server names it and does not start, in production or not.
      for (const wrong of ['Organisation', 'organization', 'PERSONAL', 'yes', '1']) expect(read(wrong), wrong).toEqual(['personal', 1, 1]);
      process.env.TEAMS_CONSENT = 'organization';
      expect(startErrors(loadConfig(), false)[0]).toMatch(/^TEAMS_CONSENT is "organization"\. It takes exactly one of two words: personal .* or organisation/);
    } finally { if (before === undefined) delete process.env.TEAMS_CONSENT; else process.env.TEAMS_CONSENT = before; }
  });

  it('connects whoever signs in in the browser, without a question, in a step of its own', async () => {
    // Two trips to Microsoft: the sign-in, and one that may show nothing and asks for the Graph scopes.
    expect(ms.state.authorizes.slice(0, 2)).toMatchObject([{ prompt: null }, { prompt: 'none', scope: expect.stringContaining('Calendars.ReadWrite') }]);
    expect(ms.state.authorizes[0].scope).not.toContain('Presence');
    expect((await ada.http('GET', '/api/me')).json).toMatchObject({ teams: { available: true, connected: true, consent: 'organisation' }, teamsChoice: 'on' });
    expect(server.teams!.isConnected(server.db.member(ada.memberId)!.user_id)).toBe(true);
    // Connected by the office at the sign-in: that is in the log of the operator, and not in the
    // record owners read, where it would say when each person signed in.
    expect((await entries()).filter(e => e.action === 'teams.connect' || e.action === 'signin')).toEqual([]);
    expect(notes('teams.connect').length).toBe(2);
    expect(notes('teams.connect').every(l => /as the organisation decided/.test(l.why))).toBe(true);
    // The answer nobody gave is not written down as theirs.
    expect(server.db.getUser(server.db.member(ada.memberId)!.user_id)!.teams_choice).toBe('unset');
  });

  it('never leaves a browser on an answer made for a page when that step cannot be taken', async () => {
    const stranger = await fetch(`${server.base}/api/teams/connect?silent=1`, { redirect: 'manual' });
    expect([stranger.status, stranger.headers.get('location')]).toEqual([302, 'http://office.test/']);
    const dev = await new TestClient(server.base).devLogin('Dev Person');
    const noMicrosoft = await fetch(`${server.base}/api/teams/connect?silent=1`, { redirect: 'manual', headers: { cookie: dev.cookie } });
    expect([noMicrosoft.status, noMicrosoft.headers.get('location')]).toEqual([302, 'http://office.test/']);
    // Asked for by a page, it answers as before.
    expect((await new TestClient(server.base).http('GET', '/api/teams/connect')).status).toBe(401);
    expect(await dev.http('GET', '/api/teams/connect')).toMatchObject({ status: 403, json: { code: 'teams_unavailable' } });
  });

  it('lets nobody switch it off for themselves', async () => {
    for (const path of ['/api/teams/disconnect', '/api/teams/decline']) {
      expect(await ada.http('POST', path)).toMatchObject({ status: 409, json: { code: 'organisation_decides' } });
    }
    expect((await ada.http('GET', '/api/me')).json.teams.connected).toBe(true);
    // A guest has no Teams here, and is told that, not this.
    const guest = await guestOf(olga, 'Gina');
    expect((await guest.http('GET', '/api/me')).json).toMatchObject({ teams: { available: false, connected: false }, teamsChoice: 'unset' });
    expect((await guest.http('POST', '/api/teams/disconnect')).status).toBe(403);
    guest.close();
    await olga.http('DELETE', `/api/guests/${guest.memberId}`);
  });

  it('signs someone in whom Microsoft will not connect silently, and writes down once why', async () => {
    ms.state.consent = 'missing';
    const first = await ms.signIn(server.base, BEN);
    expect(first.location).toBe('http://office.test/');
    expect((await first.http('GET', '/api/me')).json).toMatchObject({ user: { name: 'Ben' }, teams: { available: true, connected: false, consent: 'organisation' }, teamsChoice: 'on' });
    // Signing in again a moment later does not go to Microsoft a second time for it, and adds no line.
    const trips = ms.state.authorizes.length;
    ben = await (await ms.signIn(server.base, BEN)).connect();
    expect(ms.state.authorizes.length).toBe(trips + 1);
    // Once, in the log of the operator. It is nothing Ben did, so the record owners read has no line of it under his name:
    // they see the reason in the list of members.
    expect((await entries()).filter(e => e.action === 'teams.connect.failed')).toEqual([]);
    expect(notes('teams.connect.failed')).toMatchObject([{ why: 'consent_required' }]);
    expect((await members()).find(m => m.id === ben.memberId)).toMatchObject({ teamsConnected: false, teamsProblem: 'consent_required' });
    expect((await members()).find(m => m.id === ada.memberId)).toMatchObject({ teamsConnected: true, teamsProblem: null });
    ms.state.consent = 'ok';
  });

  it('connects whoever opens the office inside Teams on behalf of them, and says why when that is refused', async () => {
    const before = ms.state.exchanges.length;
    const cleo = await ms.trade(server.base, CLEO);
    expect(cleo.status).toBe(200);
    const userId = server.db.findUser('entra', server.config.entra!.tenantId, 'oid-c')!.id;
    await until(() => server.teams!.isConnected(userId));
    expect(ms.state.exchanges.slice(before)).toEqual(['oid-c']);
    expect((await cleo.client.http('GET', '/api/me')).json).toMatchObject({ teams: { connected: true, consent: 'organisation' }, teamsChoice: 'on' });
    expect(await cleo.client.http('POST', '/api/teams/disconnect')).toMatchObject({ status: 409, json: { code: 'organisation_decides' } });

    ms.state.exchange = 'no consent';
    const dora = await ms.trade(server.base, { oid: 'oid-d', name: 'Dora', preferred_username: 'dora@example.test' });
    expect(dora.status).toBe(200);
    const doraId = server.db.findUser('entra', server.config.entra!.tenantId, 'oid-d')!.id;
    await until(() => server.teams!.problemOf(doraId) !== null);
    expect(server.teams!.isConnected(doraId)).toBe(false);
    expect(notes('teams.connect.failed').filter(l => l.userId === doraId)).toHaveLength(1);
    // The next opening of the tab does not ask Microsoft again right away.
    const asked = ms.state.exchanges.length;
    await ms.trade(server.base, { oid: 'oid-d', name: 'Dora', preferred_username: 'dora@example.test' });
    while ((server.teams as any).jobs.size) await Promise.allSettled([...(server.teams as any).jobs]);
    expect(ms.state.exchanges.length).toBe(asked);
    ms.state.exchange = 'ok';
  });
});

describe('presence, read for everyone as the application', () => {
  it('asks once for all members who signed in with Microsoft: connected or not, in the office or not, and never a guest', async () => {
    const guest = await guestOf(olga, 'Gabi');
    // Nobody is talking to anybody here, so the office sets no presence in Teams of its own: in a conversation what Teams
    // says about Ada would only be the echo of that, and never her note (arrivals: testkit.ts, arrival.ts).
    expect([olga, ada, ben, guest].map(c => (server.runtime.groupOf(c.memberId)?.memberIds.length ?? 1) > 1)).toEqual([false, false, false, false]);
    expect([olga, ada, ben].map(c => server.teams!.lastApplied(c.memberId))).toEqual([null, null, null]);
    ms.state.presence.set('oid-a', { availability: 'Busy', activity: 'InACall' });
    ms.state.presence.set('oid-c', { availability: 'DoNotDisturb', activity: 'Presenting' });
    ms.state.presence.set('oid-b', { availability: 'Away', activity: 'Away' });
    ms.state.presenceBatches.length = 0; ms.state.calls.length = 0;
    await server.teams!.poll();
    expect(ms.state.presenceBatches).toHaveLength(1);
    expect([...ms.state.presenceBatches[0]].sort()).toEqual(['oid-a', 'oid-b', 'oid-c', 'oid-d', 'oid-o']);
    // One request as the application, and none in the name of a person.
    expect(ms.state.calls.filter(c => c.path === '/communications/getPresencesByUserId').map(c => c.oid)).toEqual(['app']);
    expect(presenceCalls()).toEqual([]);
    // Ada is here and in a call. Ben is here and not connected. Cleo never opened the map, and is shown all the same.
    await until(() => olga.byName('Ada')?.teamsNote === 'call' && olga.byName('Ben')?.teamsNote === 'away' && olga.byName('Cleo')?.teamsNote === 'presenting');
    expect(olga.byName('Cleo')).toMatchObject({ online: false });
    expect(olga.byName('Ada')).toMatchObject({ status: 'busy' });
    // Someone who is not here is not made busy here: the note is all they carry.
    expect(olga.byName('Cleo')!.status).not.toBe('busy');
    // A guest is told none of it.
    expect(guest.byName('Ada')?.teamsNote ?? '').toBe('');
    guest.close();
    await olga.http('DELETE', `/api/guests/${guest.memberId}`);
  });

  it('asks in batches of at most 650 people', async () => {
    const { Teams } = await import('./teams.ts');
    const { Db } = await import('./db.ts');
    const db = new Db(':memory:');
    for (let i = 0; i < 1400; i++) db.createMembership(db.createUser({ provider: 'entra', tenant_id: server.config.entra!.tenantId, subject: `many-${i}`, email: `m${i}@example.test`, name: `M ${i}` }).id, 'member', null);
    const runtime: any = { members: () => [], switchOn: () => true, teamsForAll: false, onSwitch: null, setTeamsPresence: () => {}, noteAvailability: () => {}, settlePresence: () => {}, member: () => undefined, memberOfUser: () => undefined };
    const teams: any = new Teams(server.config, db, runtime, {} as any, { byMailbox: () => new Map() } as any);
    teams.appToken = (server.teams as any).appToken;
    ms.state.presenceBatches.length = 0;
    expect(await teams.pollAsApp()).toBe(true);
    expect(ms.state.presenceBatches.map(b => b.length)).toEqual([650, 650, 100]);
    expect(new Set(ms.state.presenceBatches.flat()).size).toBe(1400);
  });

  it('falls back to asking per person when Graph refuses the application, says so once, and not in the record owners read', async () => {
    ms.state.appPresence = 'refused';
    ms.state.calls.length = 0;
    const before = (await entries()).length;
    await server.teams!.poll();
    await server.teams!.poll();
    // Refused once, then not asked again for a while. In between everyone who is here and connected is asked for themselves.
    expect(ms.state.calls.filter(c => c.path === '/communications/getPresencesByUserId')).toHaveLength(1);
    expect(notes('teams.presence.app_refused')).toHaveLength(1);
    expect(notes('teams.presence.app_refused')[0]).toMatchObject({ status: 403 });
    expect(JSON.stringify(notes('teams.presence.app_refused')[0])).not.toMatch(/https?:|secret/);
    expect([...new Set(presenceCalls().map(c => c.oid))].sort()).toEqual(['oid-a', 'oid-o']);
    // What was known about people who are not here is not left standing: nobody reads it any more.
    await until(() => (olga.byName('Cleo')?.teamsNote ?? '') === '');
    expect(olga.byName('Ada')?.teamsNote).toBe('call');
    // A technical line is the operator's: the log has it, the activity log does not.
    expect((await entries()).length).toBe(before);
    expect((await entries()).some(e => /^teams\.(presence|poll|meeting\.kept)/.test(e.action))).toBe(false);
    ms.state.appPresence = 'ok';
    (server.teams as any).appOffUntil = 0;
    await server.teams!.poll();
    await until(() => olga.byName('Cleo')?.teamsNote === 'presenting');
  });
});

describe('what Teams said that is no longer confirmed', () => {
  it('lets go of a plain activity too (available, busy, off work), not only of a note', async () => {
    const cleo = olga.byName('Cleo')!.id, teams = server.teams as any;
    server.runtime.setTeamsPresence(cleo, 'Available', 'Available');
    const m = server.runtime.member(cleo)!;
    expect([m.teamsNote, m.teamsActivity]).toEqual(['', 'Available']);
    for (let i = 1; i < UNCONFIRMED_POLLS; i++) teams.expireNotes(new Set());
    expect(server.runtime.member(cleo)!.teamsActivity).toBe('Available');
    teams.expireNotes(new Set());
    expect(server.runtime.member(cleo)!.teamsActivity).toBe('');
    await server.teams!.poll();
    await until(() => olga.byName('Cleo')?.teamsNote === 'presenting');
  });
});

describe('presence when Microsoft does not answer as it should', () => {
  const teams = () => server.teams as any;
  const asApp = () => ms.state.calls.filter(c => c.path === '/communications/getPresencesByUserId');
  const reset = () => { ms.state.appPresenceFails = null; ms.state.ownPresenceFails = null; ms.state.presenceMissing.clear(); teams().appOffUntil = 0; teams().throttledUntil = 0; teams().now = Date.now; };

  it('reads per person when the request as the application gets no answer at all, and nothing is thrown', async () => {
    ms.state.appPresenceFails = 'no answer';
    ms.state.calls.length = 0;
    const before = notes('teams.poll.failed').length;
    await server.teams!.poll();
    expect(notes('teams.poll.failed').slice(before)).toMatchObject([{ status: 0, retryInSeconds: 60 }]);
    expect([...new Set(presenceCalls().map(c => c.oid))].sort()).toEqual(['oid-a', 'oid-o']);
    expect(olga.byName('Ada')?.teamsNote).toBe('call');
    reset();
    await server.teams!.poll();
    await until(() => olga.byName('Cleo')?.teamsNote === 'presenting');
  });

  it('asks nobody while Microsoft says it is asked too often: not as the application, and not per person instead', async () => {
    ms.state.appPresenceFails = { status: 429, retryAfter: 120 };
    ms.state.calls.length = 0;
    await server.teams!.poll();
    await server.teams!.poll();
    await server.teams!.poll();
    expect(asApp()).toHaveLength(1);
    expect(presenceCalls()).toEqual([]);
    expect(notes('teams.presence.throttled').at(-1)).toMatchObject({ how: 'as the application', retryInSeconds: 120 });
    // Once the time Microsoft named is over, it is asked again, from one place as before.
    ms.state.appPresenceFails = null;
    teams().now = () => Date.now() + 121000;
    await server.teams!.poll();
    expect(asApp()).toHaveLength(2);
    expect(presenceCalls()).toEqual([]);
    reset();
    // The same where presence is read per person.
    ms.state.appPresence = 'refused'; ms.state.ownPresenceFails = { status: 429, retryAfter: 30 };
    ms.state.calls.length = 0;
    await server.teams!.poll();
    const asked = presenceCalls().length;
    expect(asked).toBeGreaterThan(0);
    await server.teams!.poll();
    expect(presenceCalls()).toHaveLength(asked);
    expect(notes('teams.presence.throttled').at(-1)).toMatchObject({ how: 'per person', retryInSeconds: 30 });
    ms.state.appPresence = 'ok';
    reset();
    await server.teams!.poll();
    await until(() => olga.byName('Cleo')?.teamsNote === 'presenting' && olga.byName('Ada')?.teamsNote === 'call');
  });

  it('stops showing what Teams said about someone after three polls that did not confirm it', async () => {
    // Cleo is left out of the answers: twice that changes nothing, the third time her note goes.
    ms.state.presenceMissing.add('oid-c');
    await server.teams!.poll(); await server.teams!.poll();
    expect(server.runtime.member(olga.byName('Cleo')!.id)!.teamsNote).toBe('presenting');
    await server.teams!.poll();
    await until(() => (olga.byName('Cleo')?.teamsNote ?? '') === '');
    // Ada was answered for each time.
    expect(olga.byName('Ada')?.teamsNote).toBe('call');
    ms.state.presenceMissing.clear();
    await server.teams!.poll();
    await until(() => olga.byName('Cleo')?.teamsNote === 'presenting');
    // Polls that fail altogether: Ada is here and "in a call". After the third nobody says so any more, and she is not kept busy by it.
    ms.state.appPresenceFails = { status: 503 }; ms.state.ownPresenceFails = { status: 503 };
    for (let n = 0; n < 2; n++) { teams().appOffUntil = 0; await server.teams!.poll(); }
    expect(server.runtime.member(ada.memberId)).toMatchObject({ teamsNote: 'call', status: 'busy' });
    teams().appOffUntil = 0;
    await server.teams!.poll();
    await until(() => (olga.byName('Ada')?.teamsNote ?? '') === '' && olga.byName('Ada')?.status !== 'busy');
    reset();
    await server.teams!.poll();
    await until(() => olga.byName('Ada')?.teamsNote === 'call');
  });

  it('does not ask for someone who is blocked', async () => {
    // Dora opened the office inside Teams once. Blocked, the office stops asking Microsoft about her.
    const dora = server.db.membershipOfUser(server.db.findUser('entra', server.config.entra!.tenantId, 'oid-d')!.id)!.id;
    expect((await olga.http('POST', `/api/admin/members/${dora}/block`)).status).toBe(200);
    ms.state.presenceBatches.length = 0;
    await server.teams!.poll();
    expect([...ms.state.presenceBatches[0]].sort()).toEqual(['oid-a', 'oid-b', 'oid-c', 'oid-o']);
    const blockId = (await members()).find(m => m.id === dora)!.blockId;
    expect((await olga.http('DELETE', `/api/admin/blocks/${blockId}`)).status).toBe(200);
    ms.state.presenceBatches.length = 0;
    await server.teams!.poll();
    expect(ms.state.presenceBatches[0]).toContain('oid-d');
  });
});

describe('a page that broke', () => {
  it('may say so, signed in or not: one line for the operator, without links, and none in the record owners read', async () => {
    const before = (await entries()).length;
    const send = (body: unknown) => fetch(`${server.base}/api/client-error`, { method: 'POST', headers: { 'content-type': 'application/json', origin: server.config.publicUrl }, body: JSON.stringify(body) });
    const res = await send({ kind: 'render', message: 'Cannot read properties of undefined (reading "x") at https://office.test/?invite=secret-token', stack: 'TypeError: boom\n    at Rooms (index-abc.js:10:5)\n    at https://office.test/assets/index-abc.js?token=secret-token:1:2', build: 'abc123', user: 'ada@example.test', url: 'https://office.test/?to=room:3' });
    expect(res.status).toBe(204);
    const line = notes('client.error').at(-1)!;
    expect(line).toMatchObject({ kind: 'render', detail: expect.stringContaining('Cannot read properties'), stack: expect.stringContaining('at Rooms (index-abc.js:10:5)'), build: 'abc123' });
    // Only what was asked for is written, and no link survives: not in the message and not in the stack.
    expect(Object.keys(line).filter(k => !['level', 'time', 'pid', 'hostname', 'msg', 'audit'].includes(k)).sort()).toEqual(['build', 'detail', 'kind', 'stack']);
    expect(JSON.stringify(line)).not.toMatch(/https?:|secret-token|ada@|invite=/);
    expect((await entries()).length).toBe(before);
    // Long texts are cut, and something that is no report is refused with a code.
    expect((await send({ message: 'x'.repeat(5000), stack: 'y'.repeat(50000) })).status).toBe(413);
    expect((await send({ message: 'x'.repeat(2000), stack: 'y'.repeat(4000) })).status).toBe(204);
    expect(notes('client.error').at(-1)).toMatchObject({ kind: 'error', detail: 'x'.repeat(300), stack: 'y'.repeat(1200) });
    const bad = await send({ stack: 'no message' });
    expect([bad.status, await bad.json()]).toEqual([400, { code: 'bad_request' }]);
  });

  it('is limited per address', async () => {
    const small = await startServer(ms.settings({ rateLimits: { ...(await import('./config.ts')).DEFAULT_RATE_LIMITS, clientError: 2 } }));
    try {
      const send = () => fetch(`${small.base}/api/client-error`, { method: 'POST', headers: { 'content-type': 'application/json', origin: small.config.publicUrl }, body: JSON.stringify({ message: 'boom' }) });
      expect([(await send()).status, (await send()).status]).toEqual([204, 204]);
      const third = await send();
      expect([third.status, (await third.json()).code]).toEqual([429, 'rate_limited']);
    } finally { await small.close(); }
  });
});

describe('what the owners switch for the whole office', () => {
  const set = (body: Record<string, unknown>) => olga.http('POST', '/api/admin/settings', body);
  const day = '/api/teams/calendar?from=2026-12-21T00:00:00.000Z&to=2026-12-22T00:00:00.000Z';

  it('is on at first, on every page, and only owners change it', async () => {
    const all = Object.fromEntries(OFFICE_SWITCHES.map(name => [name, true]));
    expect((await olga.http('GET', '/api/admin/settings')).json).toEqual(all);
    expect(space(ada)).toMatchObject(all);
    expect(await ada.http('POST', '/api/admin/settings', { teamsPresence: false })).toEqual({ status: 403, json: { code: 'not_allowed' } });
    expect(await set({})).toEqual({ status: 400, json: { code: 'bad_request' } });
    expect(await set({ teamsPresence: 'off' })).toEqual({ status: 400, json: { code: 'bad_request' } });
    expect(await set({ somethingElse: true })).toEqual({ status: 400, json: { code: 'bad_request' } });
    expect((await olga.http('GET', '/api/admin/settings')).json).toEqual(all);
  });

  it('teamsPresence: off empties every note at once and nothing is read, on reads again', async () => {
    expect(olga.byName('Ada')?.teamsNote).toBe('call');
    expect(await set({ teamsPresence: false })).toMatchObject({ status: 200, json: { ok: true, teamsPresence: false, teamsCalendar: true } });
    await until(() => space(ada).teamsPresence === false && [...olga.mirror.members()].every(m => !m.teamsNote && !m.teams));
    expect(olga.byName('Ada')!.status).not.toBe('busy');
    ms.state.calls.length = 0;
    await server.teams!.poll();
    expect(ms.state.calls.filter(c => /presence/i.test(c.path))).toEqual([]);
    expect((await entries()).find(e => e.action === 'space.teamsPresence')).toMatchObject({ actor: { memberId: olga.memberId, name: 'Olga' }, target: 'off' });
    await set({ teamsPresence: true });
    await server.teams!.poll();
    await until(() => olga.byName('Ada')?.teamsNote === 'call');
  });

  it('teamsCalendar and teamsMeetings: off refuses with a code, for everyone', async () => {
    expect((await ada.http('GET', day)).status).toBe(200);
    await set({ teamsCalendar: false, teamsMeetings: false });
    expect(await ada.http('GET', day)).toMatchObject({ status: 409, json: { code: 'switched_off' } });
    expect(await ada.http('GET', '/api/bookings')).toMatchObject({ status: 409, json: { code: 'switched_off' } });
    expect(await ada.http('POST', '/api/teams/meeting')).toMatchObject({ status: 409, json: { code: 'switched_off' } });
    await until(() => space(ada).teamsCalendar === false && space(ada).teamsMeetings === false);
    const audit = await entries();
    expect(audit.filter(e => e.action === 'space.teamsCalendar' || e.action === 'space.teamsMeetings').map(e => e.target)).toEqual(['off', 'off']);
    // Saying what already holds changes nothing and writes nothing.
    await set({ teamsCalendar: false });
    expect((await entries()).length).toBe(audit.length);
    await set({ teamsCalendar: true, teamsMeetings: true });
    expect((await ada.http('GET', day)).status).toBe(200);
  });

  it('meetingDisplay and teamsNotifications: off is what every page is told, and it is kept over a restart', async () => {
    await set({ meetingDisplay: false, teamsNotifications: false });
    await until(() => space(ada).meetingDisplay === false && space(ada).teamsNotifications === false);
    expect((await ada.http('GET', '/api/me')).json).toMatchObject({ meetingEvents: false, notifications: { available: false } });
    const again = await startServer(ms.settings({ teamsConsent: 'organisation', ownerEmails: ['olga@example.test'], dbPath: server.config.dbPath, teams: null }));
    try {
      expect(again.runtime.switchOn('meetingDisplay')).toBe(false);
      expect(again.runtime.switchOn('teamsNotifications')).toBe(false);
      expect(again.runtime.switchOn('teamsPresence')).toBe(true);
    } finally { await again.close(); }
    await set({ meetingDisplay: true, teamsNotifications: true });
  });
});

describe('rooms have no limit', () => {
  it('gives no page a capacity to show, and marks the room that exists as a real one', async () => {
    const layout = (await ada.http('GET', '/api/layout')).json;
    expect(layout.areas.length).toBe(server.runtime.floor.areas.length);
    expect(layout.areas.filter((a: any) => 'capacity' in a)).toEqual([]);
    expect(layout.areas.filter((a: any) => a.real).map((a: any) => a.name)).toEqual(['Konferenzraum Nord']);
    expect(layout.areas.find((a: any) => a.name === 'Konferenzraum Nord')).toMatchObject({ kind: 'room', walled: true });
    // The version every page compares is the one of what is served.
    expect(space(ada).layoutVersion).toBe((await fetch(`${server.base}/api/layout`, { headers: { cookie: ada.cookie } })).headers.get('etag'));
  });
});

describe('the office has no name of its own', () => {
  it('tells no page a name, neither with the floor plan nor on the space record', async () => {
    expect('floor' in (await ada.http('GET', '/api/layout')).json).toBe(false);
    expect('name' in space(ada)).toBe(false);
  });
});

describe('what a guest gets of the floor plan', () => {
  it('has no name at a desk, admitted or still waiting, while a member sees who sits where', async () => {
    const named = (layout: any) => layout.areas.filter((a: any) => a.kind === 'desk' && a.owner);
    const forMember = (await ada.http('GET', '/api/layout')).json;
    expect(named(forMember).length).toBeGreaterThan(10);
    const guest = await guestOf(olga, 'Gero', false);
    const forGuest = await guest.http('GET', '/api/layout');
    expect(forGuest.status).toBe(200);
    expect(named(forGuest.json)).toEqual([]);
    const text = JSON.stringify(forGuest.json);
    for (const desk of named(forMember)) {
      const owner = desk.owner as Record<string, unknown> | string;
      for (const word of typeof owner === 'string' ? [owner] : Object.values(owner).filter(v => typeof v === 'string' && v.length > 2)) expect(text).not.toContain(word as string);
    }
    expect(text).not.toMatch(/[A-Za-z0-9._-]+@[A-Za-z0-9.-]+\.[a-z]{2,}/);
    // The same floor otherwise: walls, rooms and furniture.
    expect(forGuest.json.areas.length).toBe(forMember.areas.length);
    expect(forGuest.json.objects).toEqual(forMember.objects);
    expect(await new TestClient(server.base).http('GET', '/api/layout')).toMatchObject({ status: 401 });
    await olga.http('DELETE', `/api/guests/${(await guest.http('GET', '/api/me')).json.memberId}`);
  });
});

describe('desks over HTTP', () => {
  const desks = () => server.runtime.floor.areas.filter(a => a.kind === 'desk').map(a => a.id);
  const freeDesk = () => { const taken = new Set([...server.runtime.members()].map(m => m.deskId)); return desks().find(d => !taken.has(d))!; };
  const actions = async () => (await entries()).filter(e => e.action.startsWith('desk.')).map(e => `${e.action} ${e.target}`);

  it('takes and gives back a free desk, with a code for every no, and writes both down', async () => {
    const desk = freeDesk(), other = desks().find(d => d !== desk && ![...server.runtime.members()].some(m => m.deskId === d))!;
    expect(await ada.http('POST', `/api/desks/${desk}/claim`)).toEqual({ status: 200, json: { ok: true } });
    await until(() => olga.byName('Ada')?.deskId === desk);
    expect(await ben.http('POST', `/api/desks/${desk}/claim`)).toEqual({ status: 409, json: { code: 'desk_taken' } });
    expect(await ben.http('POST', `/api/desks/${desk}/release`)).toEqual({ status: 409, json: { code: 'no_desk' } });
    expect(await ben.http('POST', '/api/desks/3/claim')).toEqual({ status: 404, json: { code: 'not_found' } });
    // With a desk of his own, somebody else's is still not his to give back.
    expect(await ben.http('POST', `/api/desks/${other}/claim`)).toEqual({ status: 200, json: { ok: true } });
    expect(await ben.http('POST', `/api/desks/${desk}/release`)).toEqual({ status: 409, json: { code: 'not_yours' } });
    expect(await ben.http('POST', `/api/desks/${other}/release`)).toEqual({ status: 200, json: { ok: true } });
    expect(await new TestClient(server.base).http('POST', `/api/desks/${other}/claim`)).toMatchObject({ status: 401 });
    expect(await ada.http('POST', `/api/desks/${desk}/release`)).toEqual({ status: 200, json: { ok: true } });
    await until(() => olga.byName('Ada')?.deskId === null);
    expect((await actions()).slice(0, 4).sort()).toEqual([`desk.claim ${desk}`, `desk.claim ${other}`, `desk.release ${desk}`, `desk.release ${other}`].sort());
  });

  it('is given out and taken away by owners only, and a guest gets none', async () => {
    const desk = freeDesk();
    expect(await ada.http('POST', `/api/desks/${desk}/assign`, { memberId: ben.memberId })).toEqual({ status: 403, json: { code: 'not_allowed' } });
    expect(await olga.http('POST', `/api/desks/${desk}/assign`, {})).toEqual({ status: 400, json: { code: 'bad_request' } });
    expect(await olga.http('POST', `/api/desks/${desk}/assign`, { memberId: 'nobody' })).toEqual({ status: 404, json: { code: 'not_found' } });
    expect(await olga.http('POST', `/api/desks/${desk}/assign`, { memberId: ben.memberId })).toEqual({ status: 200, json: { ok: true } });
    await until(() => ada.byName('Ben')?.deskId === desk);
    // An owner who takes a desk for themselves is written down like any other assignment.
    const own = freeDesk();
    expect(await olga.http('POST', `/api/desks/${own}/assign`, { memberId: olga.memberId })).toEqual({ status: 200, json: { ok: true } });
    expect((await actions()).slice(0, 2).sort()).toEqual([`desk.assign ${desk}:${ben.memberId}`, `desk.assign ${own}:${olga.memberId}`].sort());
    expect(await ada.http('POST', `/api/desks/${desk}/unassign`)).toEqual({ status: 403, json: { code: 'not_allowed' } });
    expect(await olga.http('POST', `/api/desks/${desk}/unassign`)).toEqual({ status: 200, json: { ok: true } });
    expect(await olga.http('POST', `/api/desks/${own}/unassign`)).toEqual({ status: 200, json: { ok: true } });
    await until(() => ada.byName('Ben')?.deskId === null);
    const guest = await guestOf(olga, 'Gundi');
    expect((await olga.http('POST', `/api/desks/${desk}/assign`, { memberId: guest.memberId })).status).toBeGreaterThanOrEqual(400);
    expect((await guest.http('POST', `/api/desks/${desk}/claim`)).status).toBe(403);
    expect((await guest.http('GET', '/api/desks')).status).toBe(403);
    guest.close();
    await olga.http('DELETE', `/api/guests/${guest.memberId}`);
  });

  it('is not for the taking while the owners say so: claim_off', async () => {
    await olga.http('POST', '/api/admin/settings', { deskClaim: false });
    expect(await ada.http('POST', `/api/desks/${freeDesk()}/claim`)).toEqual({ status: 409, json: { code: 'claim_off' } });
    await olga.http('POST', '/api/admin/settings', { deskClaim: true });
  });
});
