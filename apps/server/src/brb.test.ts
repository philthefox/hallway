import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ACTION_BUCKET, OFFLINE_GRACE_MS, SETTLE_MS, STEP_BUCKET } from '@vo/shared';
import { TestClient, sleep, startServer, until } from './testkit.ts';
import { HALL } from './testkit-spots.ts';

// Where Ada stands: free floor of the team hall, with four free tiles to the west of her for a walk the office takes.
const ADA = HALL.at(6, 0), BEN_APART = HALL.at(16, 0), BEN_NEXT = HALL.at(7, 0);

/** "Be right back": a status of the member's own, set with G, kept apart from conversations, ended by walking or a meeting. */
let server: Awaited<ReturnType<typeof startServer>>;
const clients: TestClient[] = [];
const join = async (name: string) => {
  const c = await (await new TestClient(server.base).devLogin(name)).connect();
  clients.push(c);
  return c;
};
const rested = (c: TestClient) => Object.assign(server.runtime.conns.get(c.memberId)!, { stepTokens: STEP_BUCKET.capacity, actTokens: ACTION_BUCKET.capacity });
const statusOf = (id: string) => server.runtime.member(id)!.status;
const regroup = () => (server.runtime as any).recomputeGroups(Date.now() + SETTLE_MS + 1);

beforeAll(async () => { server = await startServer(); });
afterAll(async () => { for (const c of clients) c.close(); await server.close(); });

describe('be right back', () => {
  let ada: TestClient, ben: TestClient;
  beforeAll(async () => {
    ada = await join('Ada Brb');
    ben = await join('Ben Brb');
    await Promise.all([ada.walkTo(...ADA), ben.walkTo(...BEN_APART)]);
  });

  it('is set and taken back by the member, and everyone sees it', async () => {
    expect((await ada.result(ada.act('presence.setBrb', { brb: true })))[0]).toBe(true);
    expect(statusOf(ada.memberId)).toBe('brb');
    await until(() => ben.byName('Ada Brb')?.status === 'brb');
    expect((await ada.result(ada.act('presence.setBrb', { brb: false })))[0]).toBe(true);
    await until(() => ben.byName('Ada Brb')?.status === 'active');
    expect((await ada.result(ada.act('presence.setBrb', { brb: 'yes' })))[0]).toBe(false);
  });

  it('and do not disturb exclude each other', async () => {
    rested(ada);
    await ada.result(ada.act('presence.setBusy', { busy: true }));
    await ada.result(ada.act('presence.setBrb', { brb: true }));
    expect(statusOf(ada.memberId)).toBe('brb');
    await ada.result(ada.act('presence.setBusy', { busy: true }));
    expect(statusOf(ada.memberId)).toBe('busy');
    // Taking back "be right back" leaves do not disturb alone.
    await ada.result(ada.act('presence.setBrb', { brb: false }));
    expect(statusOf(ada.memberId)).toBe('busy');
    await ada.result(ada.act('presence.setBusy', { busy: false }));
    expect(statusOf(ada.memberId)).toBe('active');
  });

  it('is not ended by the page saying the person is idle or back at the keyboard', async () => {
    rested(ada);
    await ada.result(ada.act('presence.setBrb', { brb: true }));
    await ada.result(ada.act('presence.report', { state: 'away' }));
    expect(statusOf(ada.memberId)).toBe('brb');
    await ada.result(ada.act('presence.report', { state: 'active' }));
    expect(statusOf(ada.memberId)).toBe('brb');
  });

  it('starts no conversation with whoever walks up, but a wave still arrives', async () => {
    await ben.walkTo(...BEN_NEXT);
    regroup();
    expect(server.runtime.groupOf(ada.memberId)).toBeUndefined();
    rested(ben);
    expect((await ben.result(ben.act('social.wave', { memberId: ada.memberId })))[0]).toBe(true);
    await until(() => ada.events.some(e => e.kind === 'wave' && e.from === ben.memberId));
    expect(statusOf(ada.memberId)).toBe('brb');
  });

  it('ends with the first step onto another tile, and then the conversation forms', async () => {
    rested(ada);
    await ada.result(ada.step(0));
    expect(statusOf(ada.memberId)).toBe('active');
    await until(() => ben.byName('Ada Brb')?.status === 'active');
    await ada.result(ada.step(3));
    regroup();
    expect(server.runtime.groupOf(ada.memberId)?.memberIds).toContain(ben.memberId);
  });

  it('is kept through a walk the office takes for the member, and through a walk to the desk started before it', async () => {
    rested(ada);
    const start = { x: ada.me.x, y: ada.me.y };
    // A walk home, as after a Teams call (home-walks.ts): G on the way changes nothing about the walk, and the walk nothing about G.
    expect(server.runtime.walkMember(ada.memberId, start.x - 4, start.y, false)).toBe(true);
    await ada.result(ada.act('presence.setBrb', { brb: true }));
    await until(() => server.runtime.member(ada.memberId)!.x === start.x - 4);
    expect(statusOf(ada.memberId)).toBe('brb');
    // Z: setting off clears it; G after that keeps the walk going, and the walk keeps G.
    await ada.result(ada.act('presence.setBrb', { brb: false }));
    // A free desk near by, given to Ada as an owner would.
    const taken = new Set([...server.runtime.members()].map(m => m.deskId));
    const here = server.runtime.member(ada.memberId)!;
    const seat = [...server.runtime.floor.deskSeats].filter(([id]) => !taken.has(id)).sort(([, a], [, b]) => Math.hypot(a[0] - here.x, a[1] - here.y) - Math.hypot(b[0] - here.x, b[1] - here.y))[0];
    expect(server.runtime.assignDeskTo(ada.memberId, seat[0], ada.memberId)).toBeNull();
    expect((await ada.result(ada.act('move.toDesk')))[0]).toBe(true);
    await ada.result(ada.act('presence.setBrb', { brb: true }));
    expect((server.runtime as any).autoWalk.has(ada.memberId)).toBe(true);
    await until(() => !(server.runtime as any).autoWalk.has(ada.memberId), 20000);
    expect(server.runtime.member(ada.memberId)!.seated).toBe(true);
    expect(statusOf(ada.memberId)).toBe('brb');
    // Walking back by hand: the first step that goes somewhere ends it.
    await ada.result(ada.act('presence.setBrb', { brb: true }));
    for (const dir of [0, 1, 2, 3] as const) {
      rested(ada);
      // A turn first, as a page does on a short tap: that is no step, and changes nothing.
      await ada.result(ada.act('move.face', { dir }));
      await ada.result(ada.step(dir));
      if (statusOf(ada.memberId) !== 'brb') break;
    }
    expect(statusOf(ada.memberId)).toBe('active');
    await ada.walkTo(...ADA);
    await ben.walkTo(...BEN_NEXT);
    regroup();
  });

  it('starting to walk to someone or after someone by hand ends it; set while following, the following stops where it is', async () => {
    rested(ada);
    await ada.result(ada.act('presence.setBrb', { brb: true }));
    await ada.result(ada.act('move.toMember', { memberId: ben.memberId }));
    expect(statusOf(ada.memberId)).toBe('active');
    rested(ada);
    await ada.result(ada.act('presence.setBrb', { brb: true }));
    await ada.result(ada.act('social.follow', { memberId: ben.memberId }));
    expect(statusOf(ada.memberId)).toBe('active');
    expect(server.runtime.member(ada.memberId)!.following).toBe(ben.memberId);
    rested(ada);
    await ada.result(ada.act('presence.setBrb', { brb: true }));
    await until(() => server.runtime.member(ada.memberId)!.following === null);
    expect((server.runtime as any).autoWalk.has(ada.memberId)).toBe(false);
    expect(statusOf(ada.memberId)).toBe('brb');
    await ada.result(ada.act('presence.setBrb', { brb: false }));
    await ada.walkTo(...ADA);
    regroup();
  });

  it('takes a member out of the conversation they stood in, like do not disturb', async () => {
    rested(ada);
    await ada.result(ada.act('presence.setBrb', { brb: true }));
    regroup();
    expect(server.runtime.groupOf(ada.memberId)).toBeUndefined();
  });

  it('ends when Microsoft reports the member inside a Teams meeting', async () => {
    expect(statusOf(ada.memberId)).toBe('brb');
    server.runtime.setInMeeting(ada.memberId, 'room:1');
    expect(server.runtime.member(ada.memberId)!.inMeeting).toBe('room:1');
    expect(statusOf(ada.memberId)).toBe('active');
    server.runtime.setInMeeting(ada.memberId, null);
  });

  // A connection that drops and comes back (a laptop that slept a moment) keeps it, as it keeps do not disturb. After the grace
  // of being offline the member is offline, and comes back available.
  it('is kept through a connection that drops for a moment, like do not disturb', async () => {
    rested(ada);
    await ada.result(ada.act('presence.setBrb', { brb: true }));
    ada.close();
    const again = await (await new TestClient(server.base).devLogin('Ada Brb')).connect();
    clients.push(again);
    expect(again.me.status).toBe('brb');
  });

  it('is kept while the page is closed; gone once the person leaves (here: signs out), and back as available', async () => {
    const again = clients.at(-1)!;
    rested(again);
    expect(again.me.status).toBe('brb');
    again.close();
    await until(() => !server.runtime.conns.has(again.memberId));
    await sleep(OFFLINE_GRACE_MS / 2);
    expect(statusOf(again.memberId)).toBe('brb');
    server.runtime.signOut(again.memberId);
    await until(() => statusOf(again.memberId) === 'offline', OFFLINE_GRACE_MS + 5000);
    const back = await (await new TestClient(server.base).devLogin('Ada Brb')).connect();
    clients.push(back);
    expect(back.me.status).toBe('active');
  }, OFFLINE_GRACE_MS + 15000);
});
