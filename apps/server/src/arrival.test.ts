import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FLUSH_MS, SETTLE_MS, compileFloor, isWalkable, type Layout } from '@vo/shared';
import { CLEAR_OF_PEOPLE, CLEAR_OF_SEATS, SEEN_REFRESH_MS, calmTiles, nextArrivalTile } from './arrival.ts';
import { loadConfig } from './config.ts';
import { Db } from './db.ts';
import { SpaceRuntime, makeConn } from './runtime.ts';
import { TestClient, startServer, until } from './testkit.ts';

const layout = JSON.parse(readFileSync(new URL('../../../maps/fixtures/test-office.layout.json', import.meta.url), 'utf8')) as Layout;
const floor = compileFloor(layout);
const apart = (a: [number, number], b: [number, number]) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]));

describe('arrivals in a fixed order, for tests', () => {
  it('knows tiles of the lobby that are next to no chair and no desk', () => {
    const calm = calmTiles(floor);
    const seats = [...floor.seats.keys()].map(i => [i % floor.width, Math.floor(i / floor.width)] as [number, number]).concat([...floor.deskSeats.values()]);
    expect(calm.length).toBeGreaterThanOrEqual(12);
    for (const t of calm) {
      expect(floor.spawnTiles).toContainEqual(t);
      for (const s of seats) expect(apart(t, s)).toBeGreaterThanOrEqual(CLEAR_OF_SEATS);
    }
  });

  it('gives the same tiles in every run, and nobody arrives next to somebody who is there', () => {
    const calm = calmTiles(floor);
    const run = () => { const taken: [number, number][] = []; for (let i = 0; i < 6; i++) taken.push(nextArrivalTile(calm, taken)!); return taken; };
    const first = run();
    expect(run()).toEqual(first);
    // Six at once, which is more than any browser test has in the lobby: each three tiles or more from every other.
    for (const a of first) for (const b of first) if (a !== b) expect(apart(a, b)).toBeGreaterThanOrEqual(CLEAR_OF_PEOPLE);
    // Alone in the office: the first calm tile. With one person there: as far from them as the lobby allows, which is far more than a few steps.
    expect(first[0]).toEqual(calm[0]);
    expect(apart(first[0]!, first[1]!)).toBeGreaterThanOrEqual(6);
  });

  it('takes the tile farthest from everybody, the first of several, and none without a calm tile', () => {
    const calm: [number, number][] = [[0, 0], [1, 0], [2, 0]];
    expect(nextArrivalTile(calm, [])).toEqual([0, 0]);
    expect(nextArrivalTile(calm, [[0, 0]])).toEqual([2, 0]);
    expect(nextArrivalTile(calm, [[0, 0], [2, 0]])).toEqual([1, 0]);
    expect(nextArrivalTile([], [])).toBeNull();
  });

  it('is off unless ARRIVE_IN_ORDER=1 says so, and never on in production', () => {
    const before = { order: process.env.ARRIVE_IN_ORDER, node: process.env.NODE_ENV };
    try {
      delete process.env.ARRIVE_IN_ORDER;
      expect(loadConfig().arriveInOrder).toBe(false);
      process.env.ARRIVE_IN_ORDER = '1';
      process.env.NODE_ENV = 'test';
      expect(loadConfig().arriveInOrder).toBe(true);
      process.env.NODE_ENV = 'production';
      expect(loadConfig().arriveInOrder).toBe(false);
    } finally {
      if (before.order === undefined) delete process.env.ARRIVE_IN_ORDER; else process.env.ARRIVE_IN_ORDER = before.order;
      if (before.node === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = before.node;
    }
  });
});

/**
 * The office itself (`arriveInOrder` off, as in production): standing next to someone is a conversation
 * (groups.ts), and the office tells Teams "in a call" for it. Nobody gets that by opening the office,
 * coming back to it, or being let in: chance decides where in the lobby, never next to somebody.
 * `Math.random` is held still, so that before this rule everyone arrived on one and the same tile.
 */
describe('arrivals in the office itself', () => {
  afterEach(() => { vi.restoreAllMocks(); });
  /** Groups are made on the server's ticks: a few of them, after nobody moved for longer than a step settles. */
  const ticks = () => new Promise(r => setTimeout(r, SETTLE_MS + 4 * FLUSH_MS));
  const start = async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    return startServer({ arriveInOrder: false });
  };
  const person = async (server: Awaited<ReturnType<typeof startServer>>, name: string) => { const c = new TestClient(server.base); await c.devLogin(name); return c; };
  const inGroup = (server: Awaited<ReturnType<typeof startServer>>, id: string) => (server.runtime.groupOf(id)?.memberIds.length ?? 1) > 1;

  it('puts three who arrive one after another in the lobby, next to none of the others', async () => {
    const server = await start();
    const clients: TestClient[] = [];
    try {
      for (const name of ['Ada', 'Ben', 'Cleo']) clients.push(await (await person(server, name)).connect());
      await ticks();
      expect(clients.map(c => inGroup(server, c.memberId))).toEqual([false, false, false]);
      const at = clients.map(c => server.runtime.member(c.memberId)!).map(m => [m.x, m.y] as [number, number]);
      for (const t of at) expect(floor.spawnTiles).toContainEqual(t);
      for (const a of at) for (const b of at) if (a !== b) expect(apart(a, b)).toBeGreaterThanOrEqual(2);
    } finally { for (const c of clients) c.ws?.close(); await server.close(); }
  });

  /** A walkable tile next to a figure (left, right, above or below). */
  const nextTo = (m: { x: number; y: number }, clearOf: { x: number; y: number }[] = []) => ([[1, 0], [-1, 0], [0, 1], [0, -1]] as const)
    .map(([dx, dy]) => [m.x + dx, m.y + dy] as [number, number]).find(([x, y]) => isWalkable(floor, x, y) && clearOf.every(o => apart([x, y], [o.x, o.y]) >= 2))!;
  const teleport = (server: Awaited<ReturnType<typeof startServer>>, id: string, [x, y]: [number, number]) => { (server.runtime as any).set('member', id, 'x', x); (server.runtime as any).set('member', id, 'y', y); };
  /** Closes a page and has the office take its person for gone at once (a closed page alone holds them: runtime `holdOf`). */
  const leave = async (server: Awaited<ReturnType<typeof startServer>>, c: TestClient) => {
    const rt = server.runtime as any;
    c.ws.close();
    await until(() => !server.runtime.conns.has(c.memberId));
    clearTimeout(rt.offlineTimers.get(c.memberId));
    rt.goOffline(c.memberId);
    expect(server.runtime.member(c.memberId)!.online).toBe(false);
  };
  const at = (server: Awaited<ReturnType<typeof startServer>>, id: string) => { const m = server.runtime.member(id)!; return [m.x, m.y] as [number, number]; };
  const idOf = async (c: TestClient) => (await c.http('GET', '/api/me')).json.memberId as string;
  const setSeen = (server: Awaited<ReturnType<typeof startServer>>, id: string, at: number) => server.db.sql.prepare('UPDATE memberships SET last_seen_at = ? WHERE id = ?').run(at, id);

  it('brings two who were talking back into their conversation after a connection that dropped for longer than the grace', async () => {
    const server = await start();
    let ada = await (await person(server, 'Ada')).connect();
    let ben = await (await person(server, 'Ben')).connect();
    try {
      teleport(server, ben.memberId, nextTo(server.runtime.member(ada.memberId)!));
      await ticks();
      expect([inGroup(server, ada.memberId), inGroup(server, ben.memberId)]).toEqual([true, true]);
      await leave(server, ada); await leave(server, ben);
      ada = await (await person(server, 'Ada')).connect();
      ben = await (await person(server, 'Ben')).connect();
      await ticks();
      expect([inGroup(server, ada.memberId), inGroup(server, ben.memberId)]).toEqual([true, true]);
    } finally { ada.ws?.close(); ben.ws?.close(); await server.close(); }
  });

  it('brings everyone back into their conversation after a restart on the same database', async () => {
    let server = await start();
    let ada = await (await person(server, 'Ada')).connect();
    let ben = await (await person(server, 'Ben')).connect();
    try {
      teleport(server, ben.memberId, nextTo(server.runtime.member(ada.memberId)!));
      await ticks();
      expect(inGroup(server, ben.memberId)).toBe(true);
      // Standing still for long: what the database says of when they were last seen is what the end of the server writes.
      setSeen(server, ada.memberId, Date.now() - 60 * 60000); setSeen(server, ben.memberId, Date.now() - 60 * 60000);
      const dbPath = server.config.dbPath;
      ada.ws.close(); ben.ws.close();
      await server.close();
      server = await startServer({ arriveInOrder: false, dbPath });
      ada = await (await person(server, 'Ada')).connect();
      ben = await (await person(server, 'Ben')).connect();
      await ticks();
      expect([inGroup(server, ada.memberId), inGroup(server, ben.memberId)]).toEqual([true, true]);
    } finally { ada.ws?.close(); ben.ws?.close(); await server.close(); }
  });

  it('brings someone back briefly next to whoever stands on their very tile now, never on top of them', async () => {
    const server = await start();
    const ada = await (await person(server, 'Ada')).connect();
    const ben = await person(server, 'Ben');
    try {
      // Ben left a moment ago on the tile Ada stands on now.
      const a = at(server, ada.memberId);
      server.db.savePosition(await idOf(ben), a[0], a[1], 0);
      await ben.connect();
      await ticks();
      expect(at(server, ben.memberId)).not.toEqual(a);
      expect(apart(at(server, ben.memberId), a)).toBe(1);
      expect([inGroup(server, ada.memberId), inGroup(server, ben.memberId)]).toEqual([true, true]);
    } finally { ada.ws?.close(); ben.ws?.close(); await server.close(); }
  });

  it('writes down someone who stands still now and then, so that when they were last seen holds after a crash', () => {
    vi.useFakeTimers({ now: 1_000_000, toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
    const db = new Db(':memory:');
    const runtime = new SpaceRuntime(db, layout, 'test');
    try {
      const id = db.createMembership(db.createUser({ provider: 'dev', tenant_id: '', subject: 'still', email: '', name: 'Still' }).id, 'member', null).id;
      runtime.start();
      const conn = makeConn(id, () => {}, () => {});
      expect(runtime.attach(conn)).toBe(true);
      // The page is there all along: it says so every second, as a page does.
      const wait = (ms: number) => { for (let t = 0; t < ms; t += 1000) { conn.lastSeen = Date.now(); vi.advanceTimersByTime(1000); } };
      wait(5000);
      const first = db.member(id)!.last_seen_at;
      expect(first).toBeGreaterThan(0);
      // Standing still: nothing to write for most of a minute,
      wait(SEEN_REFRESH_MS - 10000);
      expect(db.member(id)!.last_seen_at).toBe(first);
      expect(runtime.member(id)!.online).toBe(true);
      // and then written down all the same.
      wait(10000);
      expect(db.member(id)!.last_seen_at).toBeGreaterThanOrEqual(first + SEEN_REFRESH_MS - 5000);
    } finally { runtime.stop(); db.close(); vi.useRealTimers(); }
  });

  it('brings someone who was away for long back near where they left, but next to nobody who stands there now', async () => {
    const server = await start();
    const ada = await (await person(server, 'Ada')).connect();
    const ben = await person(server, 'Ben'), cleo = await person(server, 'Cleo');
    try {
      const a = server.runtime.member(ada.memberId)!;
      const next = nextTo(a);
      // Ben left the office an hour ago on the tile next to where Ada stands now.
      const benId = await idOf(ben);
      server.db.savePosition(benId, next[0], next[1], 0);
      setSeen(server, benId, Date.now() - 60 * 60000);
      await ben.connect();
      await ticks();
      const b = server.runtime.member(ben.memberId)!;
      expect(inGroup(server, ben.memberId)).toBe(false);
      expect(apart([b.x, b.y], [a.x, a.y])).toBeGreaterThanOrEqual(2);
      // Not sent off to the lobby: a few steps from there.
      expect(apart([b.x, b.y], next)).toBeLessThanOrEqual(3);
      // Nobody near: back on the very tile, however long ago.
      const cleoId = await idOf(cleo);
      const far = floor.spawnTiles.find(t => apart(t, [a.x, a.y]) >= 4 && apart(t, [b.x, b.y]) >= 4)!;
      server.db.savePosition(cleoId, far[0], far[1], 0);
      setSeen(server, cleoId, Date.now() - 60 * 60000);
      await cleo.connect();
      expect([server.runtime.member(cleoId)!.x, server.runtime.member(cleoId)!.y]).toEqual(far);
    } finally { for (const c of [ada, ben, cleo]) c.ws?.close(); await server.close(); }
  });

  const atTheDoor = async (server: Awaited<ReturnType<typeof startServer>>, inviter: TestClient, name: string) => {
    const invite = (await inviter.http('POST', '/api/invites', {})).json.url as string;
    const guest = new TestClient(server.base);
    await guest.http('POST', '/api/invites/accept', { token: new URL(invite).searchParams.get('invite'), name });
    return guest.connect();
  };

  it('lets a guest in where they stand when nobody is near, right after they arrived', async () => {
    const server = await start();
    const ada = await (await person(server, 'Ada')).connect();
    const gus = await atTheDoor(server, ada, 'Gus');
    try {
      const before = at(server, gus.memberId);
      await ada.result(ada.act('guest.admit', { memberId: gus.memberId }));
      expect(at(server, gus.memberId)).toEqual(before);
    } finally { ada.ws?.close(); gus.ws?.close(); await server.close(); }
  });

  it('lets a guest in on a tile next to nobody when somebody else stands next to them at the door', async () => {
    const server = await start();
    const ada = await (await person(server, 'Ada')).connect();
    const ben = await (await person(server, 'Ben')).connect();
    const gus = await atTheDoor(server, ada, 'Gus');
    try {
      // Ben stands right next to Gus at the door (and not next to Ada); Ada lets Gus in from where she is.
      const next = nextTo(server.runtime.member(gus.memberId)!, [server.runtime.member(ada.memberId)!]);
      teleport(server, ben.memberId, next);
      await ada.result(ada.act('guest.admit', { memberId: gus.memberId }));
      await ticks();
      expect([inGroup(server, gus.memberId), inGroup(server, ben.memberId)]).toEqual([false, false]);
      expect(apart(at(server, gus.memberId), next)).toBeGreaterThanOrEqual(2);
    } finally { for (const c of [ada, ben, gus]) c.ws?.close(); await server.close(); }
  });

  it('lets a guest in where they stand when the one who lets them in came to the door for it: into that conversation', async () => {
    const server = await start();
    const ada = await (await person(server, 'Ada')).connect();
    const gus = await atTheDoor(server, ada, 'Gus');
    try {
      const before = at(server, gus.memberId);
      teleport(server, ada.memberId, nextTo(server.runtime.member(gus.memberId)!));
      await ada.result(ada.act('guest.admit', { memberId: gus.memberId }));
      await ticks();
      expect(at(server, gus.memberId)).toEqual(before);
      expect([inGroup(server, gus.memberId), inGroup(server, ada.memberId)]).toEqual([true, true]);
    } finally { ada.ws?.close(); gus.ws?.close(); await server.close(); }
  });
});
