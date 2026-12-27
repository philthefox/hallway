import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CallPairs, callKindOf } from './call-pairs.ts';
import { TestClient, startServer, sleep, until } from './testkit.ts';

const S = 1000;

describe('two who started a Teams call at the same moment', () => {
  it('pairs two who switch to a call within the window, and nobody else', () => {
    const p = new CallPairs(15 * S);
    expect([...p.observe('a', 'call', 0, true)]).toEqual(['a']);
    expect(p.state('a')).toEqual({ since: 0, with: null });
    expect([...p.observe('b', 'call', 15 * S, true)].sort()).toEqual(['a', 'b']);
    expect(p.state('a')).toEqual({ since: 0, with: 'b' });
    expect(p.state('b')).toEqual({ since: 15 * S, with: 'a' });
    // Still on the call at the next poll: nothing changes, and the moment stays the first one.
    expect(p.observe('a', 'call', 30 * S, true).size).toBe(0);
    expect(p.state('a')).toEqual({ since: 0, with: 'b' });
  });

  it('pairs nobody when three switch within the window, also when the third comes after a pair', () => {
    const p = new CallPairs(15 * S);
    p.observe('a', 'call', 0, true);
    p.observe('b', 'call', 5 * S, true);
    expect(p.state('a')?.with).toBe('b');
    const changed = p.observe('c', 'call', 10 * S, true);
    expect([...changed].sort()).toEqual(['a', 'b', 'c']);
    for (const id of ['a', 'b', 'c']) expect(p.state(id)?.with).toBeNull();
    // A fourth within the window of only one of them pairs with nobody either.
    p.observe('d', 'call', 24 * S, true);
    expect(p.state('d')?.with).toBeNull();
  });

  it('pairs nobody 16 seconds apart', () => {
    const p = new CallPairs(15 * S);
    p.observe('a', 'call', 0, true);
    p.observe('b', 'call', 16 * S, true);
    expect(p.state('a')).toEqual({ since: 0, with: null });
    expect(p.state('b')).toEqual({ since: 16 * S, with: null });
  });

  it('ends the pair when either leaves the call, and both stay on their own call', () => {
    const p = new CallPairs(15 * S);
    p.observe('a', 'call', 0, true);
    p.observe('b', 'call', 2 * S, true);
    expect([...p.observe('b', null, 60 * S, true)].sort()).toEqual(['a', 'b']);
    expect(p.state('b')).toBeNull();
    expect(p.state('a')).toEqual({ since: 0, with: null });
    // Back on a call later: a new moment, and the other is long since on theirs.
    p.observe('b', 'call', 120 * S, true);
    expect(p.state('b')).toEqual({ since: 120 * S, with: null });
  });

  it('never pairs a conference call or someone in a meeting the office knows, and ends a pair for either', () => {
    const p = new CallPairs(15 * S);
    p.observe('a', 'conference', 0, true);
    p.observe('b', 'call', 1 * S, true);
    expect(p.state('a')).toEqual({ since: 0, with: null });
    expect(p.state('b')?.with).toBeNull();
    p.observe('c', 'call', 2 * S, false);
    expect(p.state('c')?.with).toBeNull();
    const q = new CallPairs(15 * S);
    q.observe('a', 'call', 0, true);
    q.observe('b', 'call', 1 * S, true);
    expect(q.state('a')?.with).toBe('b');
    // Microsoft reports a in a meeting of the office: the call is that meeting.
    q.observe('a', 'call', 20 * S, false);
    expect(q.state('a')?.with).toBeNull();
    expect(q.state('b')?.with).toBeNull();
    expect(callKindOf('InACall')).toBe('call');
    expect(callKindOf('InAConferenceCall')).toBe('conference');
    expect(callKindOf('InAMeeting')).toBeNull();
  });
});

describe('Teams calls in the office', () => {
  let server: Awaited<ReturnType<typeof startServer>>;
  let ada: TestClient, ben: TestClient, gus: TestClient;
  let now = 1_000_000;
  beforeAll(async () => {
    server = await startServer();
    server.runtime.now = () => now;
    ada = new TestClient(server.base); await ada.devLogin('Ada'); await ada.connect();
    ben = new TestClient(server.base); await ben.devLogin('Ben'); await ben.connect();
    const invite = (await ada.http('POST', '/api/invites', {})).json.url as string;
    gus = new TestClient(server.base);
    await gus.http('POST', '/api/invites/accept', { token: new URL(invite).searchParams.get('invite'), name: 'Gus' });
    await gus.connect();
    await ada.result(ada.act('guest.admit', { memberId: gus.memberId }));
  });
  afterAll(async () => { for (const c of [ada, ben, gus]) c.ws?.close(); await server.close(); });

  const callOf = (c: TestClient, id: string) => c.mirror.member(id)?.teamsCall ?? null;

  it('shows who is on a call and who started one at the same time, to members and never to guests', async () => {
    server.runtime.setTeamsPresence(ada.memberId, 'Busy', 'InACall');
    now += 10 * S;
    server.runtime.setTeamsPresence(ben.memberId, 'Busy', 'InACall');
    await until(() => callOf(ben, ada.memberId)?.with === ben.memberId);
    expect(callOf(ben, ada.memberId)).toEqual({ since: new Date(1_000_000).toISOString(), with: ben.memberId });
    await until(() => callOf(ada, ben.memberId)?.with === ada.memberId);
    // A guest sees neither, but the guest's own record would say it.
    await until(() => !!gus.mirror.member(ada.memberId));
    expect(callOf(gus, ada.memberId)).toBeNull();
    server.runtime.setTeamsPresence(ben.memberId, 'Available', 'Available');
    await until(() => callOf(ada, ben.memberId) === null && callOf(ada, ada.memberId)?.with === null);
  });

  it('tells each member the raw activity of their own presence, and nobody else, also not on a reconnect', async () => {
    server.runtime.setTeamsPresence(ben.memberId, 'Busy', 'Busy');
    await until(() => ben.mirror.member(ben.memberId)?.teamsActivity === 'Busy');
    server.runtime.setTeamsPresence(ada.memberId, 'Busy', 'InAConferenceCall');
    await until(() => ada.mirror.member(ada.memberId)?.teamsActivity === 'InAConferenceCall');
    await sleep(200);
    for (const [c, other] of [[ada, ben], [ben, ada], [gus, ada], [gus, ben]] as const) expect(c.mirror.member(other.memberId)?.teamsActivity ?? '').toBe('');
    // In a snapshot too.
    const snapshot = (memberId: string) => (server.runtime as any).snapshotFor({ memberId }).member as { id: string; teamsActivity?: string }[];
    expect(snapshot(ben.memberId).map(m => [m.id, m.teamsActivity])).toEqual(expect.arrayContaining([[ben.memberId, 'Busy'], [ada.memberId, '']]));
    expect(snapshot(gus.memberId).filter(m => m.id !== gus.memberId).every(m => !m.teamsActivity)).toBe(true);
    // Blank while the office sets the presence itself: Teams only echoes it then.
    server.runtime.blankTeamsActivity(ben.memberId);
    await until(() => ben.mirror.member(ben.memberId)?.teamsActivity === '');
    server.runtime.setTeamsPresence(ben.memberId, 'Busy', 'Busy');
    await until(() => ben.mirror.member(ben.memberId)?.teamsActivity === 'Busy');
    // Nothing that is no activity is passed on.
    server.runtime.setTeamsPresence(ben.memberId, 'Busy', 'https://evil.example/x');
    await until(() => ben.mirror.member(ben.memberId)?.teamsActivity === '');
  });

  it('shows nothing while an owner has calls switched off', async () => {
    expect((await ada.http('POST', '/api/admin/settings', { callGuess: false })).status).toBe(200);
    await until(() => callOf(ben, ada.memberId) === null);
    server.runtime.setTeamsPresence(ben.memberId, 'Busy', 'InAConferenceCall');
    expect(server.runtime.member(ben.memberId)!.teamsCall).toBeNull();
    expect((await ada.http('POST', '/api/admin/settings', { callGuess: true })).status).toBe(200);
    server.runtime.setTeamsPresence(ben.memberId, 'Busy', 'InAConferenceCall');
    await until(() => !!callOf(ada, ben.memberId));
  });
});
