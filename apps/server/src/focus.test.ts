import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ACTION_BUCKET, SETTLE_MS, STEP_BUCKET } from '@vo/shared';
import { TestClient, sleep, startServer, until } from './testkit.ts';
import { HALL } from './testkit-spots.ts';

/**
 * "Bin konzentriert": a status of the member's own between available and do not disturb. Who walks up asks first and talks
 * once let in; moving does not end it; it ends by hand or when its time is up; Teams is told Busy; nothing of the office
 * nudges the member meanwhile.
 */
const ADA = HALL.at(6, 0), BEN_APART = HALL.at(16, 0), BEN_NEXT = HALL.at(7, 0);
let server: Awaited<ReturnType<typeof startServer>>;
const clients: TestClient[] = [];
const join = async (name: string) => {
  const c = await (await new TestClient(server.base).devLogin(name)).connect();
  clients.push(c);
  return c;
};
const rested = (c: TestClient) => Object.assign(server.runtime.conns.get(c.memberId)!, { stepTokens: STEP_BUCKET.capacity, actTokens: ACTION_BUCKET.capacity });
const statusOf = (id: string) => server.runtime.member(id)!.status;
const rt = () => server.runtime as any;
const regroup = () => rt().recomputeGroups(Date.now() + SETTLE_MS + 1);

beforeAll(async () => { server = await startServer(); });
afterAll(async () => { for (const c of clients) c.close(); await server.close(); });

describe('focusing', () => {
  let ada: TestClient, ben: TestClient;
  beforeAll(async () => {
    ada = await join('Ada Focus');
    ben = await join('Ben Focus');
    await Promise.all([ada.walkTo(...ADA), ben.walkTo(...BEN_APART)]);
  });

  it('is set and ended by the member, everyone sees it, and the page saying idle does not overwrite it', async () => {
    expect((await ada.result(ada.act('presence.setFocus', { focus: true })))[0]).toBe(true);
    expect(statusOf(ada.memberId)).toBe('focus');
    await until(() => ben.byName('Ada Focus')?.status === 'focus');
    await ada.result(ada.act('presence.report', { state: 'away' }));
    expect(statusOf(ada.memberId)).toBe('focus');
    expect((await ada.result(ada.act('presence.setFocus', { focus: true, minutes: 45 })))[0]).toBe(false);
    await ada.result(ada.act('presence.setFocus', { focus: false }));
    expect(statusOf(ada.memberId)).toBe('active');
  });

  it('is not ended by walking', async () => {
    rested(ada);
    await ada.result(ada.act('presence.setFocus', { focus: true }));
    await ada.walk([0, 3]);
    expect(statusOf(ada.memberId)).toBe('focus');
  });

  it('who walks up asks first: no conversation, a request to the one focused, a word to the one who asked; once let in they talk', async () => {
    rested(ben);
    await ben.walkTo(...BEN_NEXT);
    await sleep(SETTLE_MS + 50);
    regroup();
    expect(server.runtime.groupOf(ada.memberId)).toBeUndefined();
    await until(() => ada.events.some(e => e.kind === 'ask' && e.from === ben.memberId));
    await until(() => ben.events.some(e => e.kind === 'asked' && e.to === ada.memberId));
    // Standing there asks once, not with every look at the groups.
    regroup(); regroup();
    await sleep(100);
    expect(ada.events.filter(e => e.kind === 'ask').length).toBe(1);
    // Only someone focused lets in.
    rested(ben);
    expect((await ben.result(ben.act('social.admit', { memberId: ada.memberId })))[0]).toBe(false);
    rested(ada);
    expect((await ada.result(ada.act('social.admit', { memberId: ben.memberId })))[0]).toBe(true);
    regroup();
    expect(server.runtime.groupOf(ada.memberId)?.memberIds).toContain(ben.memberId);
    // Still focusing, and still talking while it lasts.
    expect(statusOf(ada.memberId)).toBe('focus');
    rt().admits.clear();
    regroup();
    expect(server.runtime.groupOf(ada.memberId)?.memberIds).toContain(ben.memberId);
    rested(ben);
    await ben.walkTo(...BEN_APART);
    regroup();
    expect(server.runtime.groupOf(ada.memberId)).toBeUndefined();
  });

  it('someone focused who walks up to others talks at once', async () => {
    rested(ada);
    const [bx, by] = BEN_APART;
    await ada.walkTo(bx - 1, by);
    await sleep(SETTLE_MS + 50);
    regroup();
    expect(server.runtime.groupOf(ada.memberId)?.memberIds).toContain(ben.memberId);
    rested(ada);
    await ada.walkTo(...ADA);
    regroup();
  });

  it('tells Teams Busy, and nothing of the office nudges the member meanwhile', async () => {
    const wants = new Map<string, string | null>();
    const nudged: string[][] = [];
    server.runtime.onTeamsWant = (who, want) => { wants.set(who, want); };
    server.runtime.onNudge = (_k, _from, to) => { nudged.push(to); };
    // Told afresh: what the office wanted written before is forgotten, so that it is said again.
    rt().teamsWants.clear();
    rt().trackTeamsWants();
    expect(wants.get(ada.memberId)).toBe('focus');
    rested(ben);
    await ben.result(ben.act('social.wave', { memberId: ada.memberId }));
    // The wave reaches the page, quietly; Teams is not asked to tell anybody.
    await until(() => ada.events.some(e => e.kind === 'wave'));
    expect(nudged.flat()).not.toContain(ada.memberId);
  });

  it('ends by itself when the time chosen with it is up, and the member is told', async () => {
    rested(ada);
    await ada.result(ada.act('presence.setFocus', { focus: true, minutes: 30 }));
    expect(rt().focusUntil.get(ada.memberId)).toBeGreaterThan(Date.now() + 29 * 60_000);
    rt().focusUntil.set(ada.memberId, Date.now() - 1);
    await until(() => statusOf(ada.memberId) === 'active');
    await until(() => ada.events.some(e => e.kind === 'notice' && e.code === 'focus_over'));
    rt().trackTeamsWants();
  });

  it('lets in only who asked: no admit without a request, and a grant once given the other way round opens nothing', async () => {
    // Ben, focused, would let Ada in without her having asked: refused.
    rested(ben);
    await ben.result(ben.act('presence.setFocus', { focus: true }));
    rested(ben);
    expect((await ben.result(ben.act('social.admit', { memberId: ada.memberId })))[0]).toBe(false);
    // Ada did ask Ben a minute ago and Ben accepted: a grant from Ben to Ada.
    rt().asked.set(`${ada.memberId}>${ben.memberId}`, Date.now());
    rested(ben);
    expect((await ben.result(ben.act('social.admit', { memberId: ada.memberId })))[0]).toBe(true);
    // Then Ben stops focusing and Ada starts; Ben walks up to Ada: his own grant does not let him in.
    rested(ben);
    await ben.result(ben.act('presence.setFocus', { focus: false }));
    rested(ada);
    await ada.result(ada.act('presence.setFocus', { focus: true }));
    rested(ben);
    await ben.walkTo(...BEN_NEXT);
    await sleep(SETTLE_MS + 50);
    regroup();
    expect(server.runtime.groupOf(ada.memberId)).toBeUndefined();
    await until(() => ada.events.some(e => e.kind === 'ask' && e.from === ben.memberId));
    rested(ben);
    await ben.walkTo(...BEN_APART);
    regroup();
    rt().admits.clear(); rt().asked.clear();
  });

  it('keeps its time across a deploy: the timer runs on, and a time that ran out meanwhile ends it', async () => {
    rested(ada);
    await ada.result(ada.act('presence.setFocus', { focus: true, minutes: 60 }));
    const until60 = rt().focusUntil.get(ada.memberId) as number;
    rt().persistPresent(true);
    const saved = JSON.parse(rt().db.setting('runtime.present') ?? '{}');
    expect(saved.until?.[ada.memberId]).toBe(until60);
    // As after a restart: the member not yet back, the timer forgotten, then what was written down is read.
    const restart = (state: object) => {
      rt().db.setSetting('runtime.present', JSON.stringify(state));
      rt().focusUntil.clear();
      rt().set('member', ada.memberId, 'online', false);
      rt().restorePresent();
    };
    restart(saved);
    expect(statusOf(ada.memberId)).toBe('focus');
    expect(rt().focusUntil.get(ada.memberId)).toBe(until60);
    restart({ ...saved, at: Date.now(), until: { [ada.memberId]: Date.now() - 1000 } });
    expect(statusOf(ada.memberId)).toBe('active');
    expect(rt().focusUntil.has(ada.memberId)).toBe(false);
    // Focusing with no time chosen comes back as it was, with no timer.
    restart({ ...saved, at: Date.now(), until: {} });
    expect(statusOf(ada.memberId)).toBe('focus');
    expect(rt().focusUntil.has(ada.memberId)).toBe(false);
  });

  it('a Teams call while focusing is busy for its length, and focusing again after it while its time lasts', async () => {
    const wants: (string | null)[] = [];
    server.runtime.onTeamsWant = (who, want) => { if (who === ada.memberId) wants.push(want); };
    rested(ada);
    await ada.result(ada.act('presence.setFocus', { focus: true, minutes: 30 }));
    rt().trackTeamsWants();
    server.runtime.setTeamsPresence(ada.memberId, 'Busy', 'InACall');
    expect(statusOf(ada.memberId)).toBe('busy');
    // The call is Teams' own: the office writes no preferred presence over it meanwhile.
    rt().trackTeamsWants();
    expect(wants.at(-1)).toBeNull();
    // Written down as focusing all the same, timer and all.
    rt().persistPresent(true);
    expect(JSON.parse(rt().db.setting('runtime.present') ?? '{}').status?.[ada.memberId]).toBe('focus');
    rt().runFocusTimers(Date.now());
    expect(rt().focusUntil.has(ada.memberId)).toBe(true);
    server.runtime.setTeamsPresence(ada.memberId, 'Busy', 'Busy');
    expect(statusOf(ada.memberId)).toBe('focus');
    rt().trackTeamsWants();
    expect(wants.at(-1)).toBe('focus');
    // A time that runs out during a call: available after it.
    server.runtime.setTeamsPresence(ada.memberId, 'Busy', 'InAMeeting');
    expect(statusOf(ada.memberId)).toBe('busy');
    rt().runFocusTimers(Date.now() + 31 * 60_000);
    expect(statusOf(ada.memberId)).toBe('busy');
    server.runtime.setTeamsPresence(ada.memberId, 'Available', 'Available');
    expect(statusOf(ada.memberId)).toBe('active');
    // Focusing with no time: back to it after any call.
    rested(ada);
    await ada.result(ada.act('presence.setFocus', { focus: true }));
    server.runtime.setTeamsPresence(ada.memberId, 'Busy', 'InACall');
    server.runtime.setTeamsPresence(ada.memberId, 'Available', 'Available');
    expect(statusOf(ada.memberId)).toBe('focus');
    server.runtime.onTeamsWant = () => {};
  });

  it('ends with "Feierabend", and comes back after a reload', async () => {
    rested(ada);
    await ada.result(ada.act('presence.setFocus', { focus: true }));
    rt().persistPresent(true);
    // Written down with who is in, so that a deploy keeps it (restorePresent).
    expect(JSON.parse(rt().db.setting('runtime.present') ?? '{}').status?.[ada.memberId]).toBe('focus');
    await ada.result(ada.act('presence.feierabend', { still: true }));
    await until(() => !server.runtime.member(ada.memberId)!.online);
    expect(statusOf(ada.memberId)).not.toBe('focus');
  });
});
