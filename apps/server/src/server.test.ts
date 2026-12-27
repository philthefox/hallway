import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ACTION_BUCKET, RUN_STEP_MS, SETTLE_MS, STEP_BUCKET } from '@vo/shared';
import { CEDAR, HALL, againstWestWall, doorOf } from './testkit-spots.ts';
import { TestClient, startServer, until } from './testkit.ts';

let server: Awaited<ReturnType<typeof startServer>>;
const clients: TestClient[] = [];
const join = async (name: string) => {
  const c = await (await new TestClient(server.base).devLogin(name)).connect();
  clients.push(c);
  return c;
};

beforeAll(async () => { server = await startServer(); });
afterAll(async () => { for (const c of clients) c.close(); await server.close(); });

/** Gives a client everything it may do in a row again, as if it had done nothing for a while. */
const rested = (c: TestClient) => Object.assign(server.runtime.conns.get(c.memberId)!, { stepTokens: STEP_BUCKET.capacity, actTokens: ACTION_BUCKET.capacity });
/** Waits until a client has been sent everything that happened before this call. */
const caughtUp = async (c: TestClient) => {
  const from = clients.find(o => o !== c && o.ws?.readyState === 1)!;
  const waves = c.events.filter(e => e.kind === 'wave').length;
  rested(from);
  await from.result(from.act('social.wave', { memberId: c.memberId }));
  await until(() => c.events.filter(e => e.kind === 'wave').length > waves);
};
/** Whether a client sees two people in one group. */
const together = (c: TestClient, a: string, b: string) => [...c.mirror.confirmed.table('group').values()].some(g => g.memberIds.includes(a) && g.memberIds.includes(b));

describe('sign-in and handshake', () => {
  it('refuses everything without a session', async () => {
    const c = new TestClient(server.base);
    expect((await c.http('GET', '/api/me')).status).toBe(401);
    expect((await c.http('GET', '/api/layout')).status).toBe(401);
    expect((await c.http('POST', '/api/socket-token')).status).toBe(401);
  });
  it('attaches a seeded desk on first sign-in and seats the owner there', async () => {
    const mira = await join('Mira');
    expect(mira.me.deskId).not.toBeNull();
    expect(mira.me.seated).toBe(true);
    expect(mira.me.online).toBe(true);
    // 21 seeded desk owners are visible, offline, at their desks.
    expect(mira.mirror.members().filter(m => !m.online && m.deskId != null).length).toBe(20);
  });
  it('gives the first real user the owner role', async () => {
    expect((await new TestClient(server.base).devLogin('Mira')).cookie).not.toBe('');
    const me = await clients[0].http('GET', '/api/me');
    expect(me.json.role).toBe('owner');
  });
  it('accepts a socket token once only', async () => {
    const c = await new TestClient(server.base).devLogin('Token Tester');
    const { json } = await c.http('POST', '/api/socket-token');
    const { WebSocket } = await import('ws');
    const { encode, decode, PROTOCOL_VERSION } = await import('@vo/shared');
    const open = (version = PROTOCOL_VERSION) => new Promise<string>(resolve => {
      const ws = new WebSocket(server.base.replace('http', 'ws') + '/ws');
      ws.on('open', () => ws.send(encode({ type: 'hello', token: json.token, spaceId: 'main', clientVersion: version })));
      ws.on('message', (d: Buffer) => { const m = decode<any>(d); resolve(m.type === 'bye' ? `bye:${m.reason}` : m.type); ws.close(); });
    });
    expect(await open(PROTOCOL_VERSION + 1)).toBe('bye:version');
    expect(await open()).toBe('welcome');
    expect(await open()).toBe('bye:auth');
  });
});

describe('movement', () => {
  it('shows a step to everyone, with sequence numbers without gaps', async () => {
    const a = await join('Walker A');
    const b = await join('Walker B');
    const [tx, ty] = HALL.at(4, 2);
    await a.walkTo(tx, ty);
    await until(() => b.byName('Walker A')?.x === tx && b.byName('Walker A')?.y === ty);
    expect(a.gaps + b.gaps).toBe(0);
    expect(a.mirror.rollbacks).toBe(0);
  });
  it('does not let anyone through a wall, and that is no error', async () => {
    const a = clients.find(c => c.me.name === 'Walker A')!;
    const wall = againstWestWall('Lobby');
    await a.walkTo(...wall);
    const tx = a.step(1);
    expect(await a.result(tx)).toEqual([true, undefined]);
    expect([a.me.x, a.me.y, a.me.dir]).toEqual([...wall, 1]);
  });
  it('refuses steps faster than running speed and rolls the client back', async () => {
    const a = clients.find(c => c.me.name === 'Walker A')!;
    rested(a);
    const txs = Array.from({ length: 30 }, () => a.step(2));
    const results = await Promise.all(txs.map(t => a.result(t)));
    const refused = results.filter(r => !r[0]);
    expect(refused.length).toBeGreaterThan(15);
    expect(refused[0][1]).toBe('rate');
    // Every step has its answer by now, so nothing is predicted any more.
    expect(a.me.x).toBe(a.mirror.confirmed.get('member', a.memberId)!.x);
    expect(a.me.x).toBe(server.runtime.member(a.memberId)!.x);
  });
  it('takes running steps at running pace, twice as fast as walking, and shows the others who runs', async () => {
    const a = clients.find(c => c.me.name === 'Walker A')!;
    const b = clients.find(c => c.me.name === 'Walker B')!;
    rested(a);
    await new Promise(r => setTimeout(r, 300));
    await a.walkTo(...againstWestWall('Lobby'));
    rested(a);
    // Shift held: a step every RUN_STEP_MS, longer than the bucket holds, and none refused.
    const txs: number[] = [];
    for (const d of [2, 0, 1, 3, 2, 0, 1, 3, 2, 0, 1, 3, 2, 0, 1, 3] as const) { txs.push(a.step(d, true)); await new Promise(r => setTimeout(r, RUN_STEP_MS + 2)); }
    expect((await Promise.all(txs.map(t => a.result(t)))).filter(r => !r[0])).toEqual([]);
    await until(() => b.mirror.confirmed.get('member', a.memberId)?.running === true);
    // Walking again: the others see that too.
    await a.result(a.step(2));
    await until(() => b.mirror.confirmed.get('member', a.memberId)?.running === false);
  });
  it('walks up to someone running when asked to run, about twice as fast as walking', async () => {
    const a = clients.find(c => c.me.name === 'Walker A')!;
    const b = clients.find(c => c.me.name === 'Walker B')!;
    const timed = async (run: boolean, from: [number, number]) => {
      rested(a); rested(b);
      await a.walkTo(...from); await b.walkTo(...HALL.at(10, 2));
      const t0 = Date.now();
      let ran = false;
      expect(await a.result(a.act('move.toMember', { memberId: b.memberId, run }))).toEqual([true, undefined]);
      await until(() => { ran ||= server.runtime.member(a.memberId)!.running; const [bx, by] = HALL.at(10, 2); return Math.abs(a.me.x - bx) + Math.abs(a.me.y - by) === 1; }, 10_000);
      return { ms: Date.now() - t0, ran };
    };
    const walked = await timed(false, HALL.at(2, 2));
    const ran = await timed(true, HALL.at(2, 2));
    expect(walked.ran).toBe(false);
    expect(ran.ran).toBe(true);
    expect(ran.ms, `ran ${ran.ms} ms, walked ${walked.ms} ms`).toBeLessThan(walked.ms * 0.7);
  });
  it('ignores malformed and unknown actions', async () => {
    const a = clients.find(c => c.me.name === 'Walker A')!;
    rested(a);
    expect(await a.result(a.act('move.step', { dir: 9 }))).toEqual([false, 'args']);
    expect(await a.result(a.act('constructor', {}))).toEqual([false, 'unknown']);
    // The office carried sound of its own once, with a setting for it. That action is gone.
    expect(await clients[0].result(clients[0].act('space.setSettings', { ambient: 'wide' }))).toEqual([false, 'unknown']);
  });
});

describe('conversations', () => {
  it('forms a group once two people stand next to each other', async () => {
    const a = clients.find(c => c.me.name === 'Walker A')!;
    const b = clients.find(c => c.me.name === 'Walker B')!;
    await a.walkTo(...HALL.at(10, 0)); await b.walkTo(...HALL.at(11, 0));
    await until(() => together(a, a.memberId, b.memberId));
    const group = [...a.mirror.confirmed.table('group').values()].find(g => g.memberIds.includes(a.memberId))!;
    expect(group.memberIds.sort()).toEqual([a.memberId, b.memberId].sort());
  });
  it('tells everyone about the group, and keeps no records of pairs any more', async () => {
    const mira = clients[0];
    await until(() => mira.mirror.confirmed.table('group').size === 1);
    expect((mira.mirror.confirmed as any).table('connection').size).toBe(0);
    expect('ambient' in mira.mirror.confirmed.get('space', 'main')!).toBe(false);
  });
  it('keeps a third person out of a locked group and lets them knock', async () => {
    const a = clients.find(c => c.me.name === 'Walker A')!;
    const b = clients.find(c => c.me.name === 'Walker B')!;
    expect((await a.result(a.act('group.lock')))[0]).toBe(true);
    expect(server.runtime.groupOf(a.memberId)!.locked).toBe(true);
    const c = await join('Walker C');
    await c.walkTo(...HALL.at(12, 0));
    // Groups are worked out again as they would be once everyone has stood still long enough.
    (server.runtime as any).recomputeGroups(Date.now() + SETTLE_MS + 1);
    expect(server.runtime.groupOf(c.memberId)).toBeUndefined();
    expect(server.runtime.groupOf(a.memberId)!.memberIds.sort()).toEqual([a.memberId, b.memberId].sort());
    await caughtUp(c);
    expect(together(c, a.memberId, c.memberId)).toBe(false);
    expect(together(c, b.memberId, c.memberId)).toBe(false);
    const group = [...c.mirror.confirmed.table('group').values()][0];
    expect(group.locked).toBe(true);
    await c.result(c.act('group.knock', { groupId: group.id }));
    await until(() => b.events.some(e => e.kind === 'knock' && e.from === c.memberId));
    await a.result(a.act('group.unlock'));
    await until(() => together(c, a.memberId, c.memberId));
  });
  it('leaves a busy person alone', async () => {
    const c = clients.find(x => x.me.name === 'Walker C')!;
    const tx = c.mirror.act('presence.setBusy', { busy: true });
    c.ws.send((await import('@vo/shared')).encode({ type: 'act', tx, name: 'presence.setBusy', args: { busy: true } }));
    const a = clients.find(x => x.me.name === 'Walker A')!;
    await until(() => !together(c, a.memberId, c.memberId));
    expect(c.me.status).toBe('busy');
  });
  it('puts everyone in a room into one group and nobody from outside', async () => {
    const a = clients.find(c => c.me.name === 'Walker A')!;
    const b = clients.find(c => c.me.name === 'Walker B')!;
    await a.walkTo(...CEDAR.at(2, 1)); await b.walkTo(...CEDAR.at(4, 0));
    await until(() => together(a, a.memberId, b.memberId));
    const group = [...a.mirror.confirmed.table('group').values()].find(g => g.memberIds.includes(a.memberId))!;
    expect(group.roomId).not.toBeNull();
  });
  it('lets a third person into a room: rooms have no limit', async () => {
    // Walker A and B are in Cedar. What `capacity` the floor plan gives a room refuses nobody (in the plan before, Cedar held two).
    const d = await join('Walker D');
    const door = doorOf('Cedar');
    await d.walkTo(...door.outside);
    await d.result(d.step(door.dir));
    expect([d.me.x, d.me.y]).toEqual(door.inside);
    const a = clients.find(c => c.me.name === 'Walker A')!;
    await until(() => together(d, a.memberId, d.memberId));
    expect([...d.mirror.confirmed.table('group').values()].find(g => g.memberIds.includes(d.memberId))!.memberIds.length).toBe(3);
    expect(d.events.some(e => e.kind === 'notice')).toBe(false);
    // Back out, to where the walks after this one start from.
    await d.result(d.step(door.out));
    expect([d.me.x, d.me.y]).toEqual(door.outside);
  });
  it('lets a follower walk after the leader', async () => {
    const a = clients.find(c => c.me.name === 'Walker A')!;
    const d = clients.find(c => c.me.name === 'Walker D')!;
    await a.walkTo(...HALL.at(4, 0)); await d.walkTo(...HALL.at(2, 0));
    expect((await d.result(d.act('social.follow', { memberId: a.memberId })))[0]).toBe(true);
    const [lx, ly] = HALL.at(10, 2);
    await a.walkTo(lx, ly);
    await until(() => Math.hypot(d.me.x - lx, d.me.y - ly) < 1.5, 6000);
    expect(d.me.following).toBe(a.memberId);
    d.step(0);
    await until(() => d.me.following === null);
  });
});

describe('desks and presence', () => {
  it('walks the owner back to the desk and sits down', async () => {
    const mira = clients[0];
    await mira.walk([0, 0]);
    expect(mira.me.seated).toBe(false);
    const seat = server.runtime.floor.deskSeats.get(mira.me.deskId!)!;
    await mira.result(mira.act('move.toDesk'));
    await until(() => mira.me.x === seat[0] && mira.me.y === seat[1] && mira.me.seated, 3000);
  });
  it('lets a member claim a free desk but not a taken one', async () => {
    const a = clients.find(c => c.me.name === 'Walker A')!;
    const desks = server.runtime.floor.areas.filter(x => x.kind === 'desk');
    const taken = new Set([...server.runtime.members()].map(m => m.deskId));
    const free = desks.find(d => !taken.has(d.id))!;
    expect((await a.result(a.act('desk.claim', { areaId: clients[0].me.deskId })))[0]).toBe(false);
    expect((await a.result(a.act('desk.claim', { areaId: free.id })))[0]).toBe(true);
    await until(() => a.me.deskId === free.id);
  });
  it('saves an outfit and rejects a broken one', async () => {
    const a = clients.find(c => c.me.name === 'Walker A')!;
    expect((await a.result(a.act('outfit.save', { outfit: { body: 99, hair: 0, hairColor: 0, top: 0, bottom: 0 } })))[0]).toBe(false);
    expect((await a.result(a.act('outfit.save', { outfit: { body: 2, hair: 3, hairColor: 1, top: 4, bottom: 2 } })))[0]).toBe(true);
    await until(() => clients[0].byName('Walker A')?.outfit.hair === 3);
  });
  it('checks permissions on the server', async () => {
    const a = clients.find(c => c.me.name === 'Walker A')!;
    expect(await a.result(a.act('member.setRole', { memberId: clients[0].memberId, role: 'member' }))).toEqual([false, 'denied']);
    expect(await a.result(a.act('member.kick', { memberId: clients[0].memberId }))).toEqual([false, 'denied']);
    const owner = clients[0];
    expect((await owner.result(owner.act('member.setRole', { memberId: a.memberId, role: 'member' })))[0]).toBe(true);
  });
});

describe('guests', () => {
  it('admits an invited guest, who sees only who is online and never a desk', async () => {
    const owner = clients[0];
    const walker = clients.find(c => c.me.name === 'Walker A')!;
    expect((await walker.http('POST', '/api/invites')).status).toBe(200);
    const invite = await owner.http('POST', '/api/invites', { hours: 1 });
    const token = new URL(invite.json.url).searchParams.get('invite')!;

    const guest = new TestClient(server.base);
    expect((await guest.http('POST', '/api/invites/accept', { token: 'wrong', name: 'Visitor' })).status).toBe(403);
    expect((await guest.http('POST', '/api/invites/accept', { token, name: 'Visitor' })).status).toBe(200);
    expect((await new TestClient(server.base).http('POST', '/api/invites/accept', { token, name: 'Second' })).status).toBe(403);
    await guest.connect();
    clients.push(guest);

    // Waiting: the guest sees nobody and cannot move.
    expect(guest.me.waiting).toBe(true);
    expect(guest.mirror.members().length).toBe(1);
    expect(await guest.result(guest.act('move.step', { dir: 0 }))).toEqual([false, 'denied']);
    await until(() => owner.byName('Visitor')?.waiting === true);

    await owner.result(owner.act('guest.admit', { memberId: guest.memberId }));
    await until(() => guest.me.waiting === false && guest.mirror.members().length > 1);
    const seen = guest.mirror.members();
    expect(seen.every(m => m.online)).toBe(true);
    expect(seen.filter(m => m.id !== guest.memberId).every(m => m.deskId === null)).toBe(true);
    expect(await guest.result(guest.act('outfit.save', { outfit: {} }))).toEqual([false, 'denied']);
    await guest.walk([0]);
  });
  it('removes a kicked guest and ends the session', async () => {
    const owner = clients[0];
    const guest = clients[clients.length - 1];
    await owner.result(owner.act('member.kick', { memberId: guest.memberId }));
    await until(() => guest.bye === 'kicked');
    await until(() => !owner.byName('Visitor'));
    expect((await guest.http('GET', '/api/me')).status).toBe(401);
  });
});

describe('reconnect', () => {
  it('keeps the member online through a quick reconnect and restores the position', async () => {
    const b = clients.find(c => c.me.name === 'Walker B')!;
    const observer = clients[0];
    const at = [b.me.x, b.me.y];
    b.close();
    // The server has noticed that the connection is gone, and the observer has been sent all there was to send.
    await until(() => !server.runtime.conns.has(b.memberId));
    await caughtUp(observer);
    expect(observer.byName('Walker B')!.online).toBe(true);
    expect(server.runtime.member(b.memberId)!.online).toBe(true);
    await b.connect();
    expect([b.me.x, b.me.y]).toEqual(at);
    expect(b.lastSeq).toBeGreaterThanOrEqual(0);
  });
  it('replaces an older connection of the same member', async () => {
    const b = clients.find(c => c.me.name === 'Walker B')!;
    const second = await (await new TestClient(server.base).devLogin('Walker B')).connect();
    clients.push(second);
    await until(() => b.bye === 'replaced');
    expect(second.memberId).toBe(b.memberId);
  });
});
