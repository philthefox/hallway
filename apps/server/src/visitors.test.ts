/**
 * Visitor figures: people Microsoft reports inside a meeting who are not members of the office,
 * shown as figures with a random look and no name, where the meeting is. teams.ts on a real office
 * floor, with a stand-in for Microsoft's reports.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { VisitorRecord } from '@vo/shared';
import { TestClient, startServer, until } from './testkit.ts';
import { Teams } from './teams.ts';

describe('visitor figures of meetings', () => {
  let server: Awaited<ReturnType<typeof startServer>>;
  let teams: any;
  let ada: TestClient, gus: TestClient;
  const counts = new Map<string, number>();
  let roomA = 0, roomB = 0;
  beforeAll(async () => {
    server = await startServer();
    ada = await (await new TestClient(server.base).devLogin('Ada')).connect();
    const invite = (await ada.http('POST', '/api/invites', {})).json.url as string;
    gus = new TestClient(server.base);
    await gus.http('POST', '/api/invites/accept', { token: new URL(invite).searchParams.get('invite'), name: 'Gus' });
    await gus.connect();
    await ada.result(ada.act('guest.admit', { memberId: gus.memberId }));
    teams = new Teams({ ...server.config, entra: { tenantId: 't', clientId: 'c', clientSecret: 's' }, teams: { graphUrl: 'https://graph.invalid', pollMs: 3600000 }, meetingEvents: null } as any, server.db, server.runtime, {} as any, server.rooms);
    teams.events = { visitors: (ref: string) => counts.get(ref) ?? 0, heard: () => [...counts.keys()], occupied: () => true };
    const rooms = server.runtime.rooms().filter(r => r.kind === 'room' && r.walled && server.runtime.tilesOfRoom(r.id).length > 3);
    roomA = rooms[0].id; roomB = rooms[1].id;
  });
  afterAll(async () => { ada.ws?.close(); gus.ws?.close(); await server.close(); });
  const records = () => [...server.runtime['store'].table('visitor').values()] as VisitorRecord[];
  const mirrored = (c: TestClient) => [...((c.mirror.confirmed as any).tables.get('visitor')?.values() ?? [])] as VisitorRecord[];
  const set = (ref: string, n: number) => { counts.set(ref, n); teams.updateVisitors(ref); };

  it('shows the visitors of a room\'s meeting in its room, numbered, with nothing about the person, to members only', async () => {
    set(`room:${roomA}`, 2);
    const list = records();
    expect(list).toHaveLength(2);
    expect(list.map(v => v.n)).toEqual([1, 2]);
    for (const v of list) {
      expect(Object.keys(v).sort()).toEqual(['dir', 'id', 'n', 'outfit', 'roomId', 'seated', 'x', 'y']);
      expect(v.roomId).toBe(roomA);
      expect(server.runtime.roomIdAt(v.x, v.y)).toBe(roomA);
    }
    // On different places.
    expect(new Set(list.map(v => `${v.x},${v.y}`)).size).toBe(2);
    await until(() => mirrored(ada).length === 2);
    expect(mirrored(gus)).toEqual([]);
    // A guest who connects now: none in the snapshot either.
    const again = new TestClient(server.base); again.cookie = gus.cookie; await again.connect();
    expect(mirrored(again)).toEqual([]);
    again.ws?.close();
  });

  it('keeps each figure as it is while the meeting lasts, and gives another meeting other figures', () => {
    const before = records();
    set(`room:${roomA}`, 3);
    const after = records();
    expect(after.slice(0, 2)).toEqual(before);
    expect(after[2].n).toBe(3);
    set(`room:${roomB}`, 3);
    const other = records().filter(v => v.roomId === roomB);
    expect(other).toHaveLength(3);
    expect(other.map(v => v.id).some(id => after.some(a => a.id === id))).toBe(false);
    // The looks are not those of the other meeting.
    expect(JSON.stringify(other.map(v => v.outfit))).not.toBe(JSON.stringify(after.map(v => v.outfit)));
    set(`room:${roomB}`, 0);
  });

  it('takes figures away as people leave and when the meeting ends', () => {
    set(`room:${roomA}`, 1);
    expect(records()).toHaveLength(1);
    expect(records()[0].n).toBe(1);
    set(`room:${roomA}`, 0);
    expect(records()).toEqual([]);
  });

  it('shows none for a private meeting of a calendar, nor for one that holds no room; in the room of one that does', () => {
    const meeting = (priv: boolean) => ({ private: priv, end: Date.now() + 3600000 });
    teams.calendarMeetings = { meetings: new Map([['cal:open', meeting(false)], ['cal:private', meeting(true)], ['cal:nowhere', meeting(false)]]) };
    teams.walks = { roomOf: (ref: string) => (ref === 'cal:nowhere' ? null : roomB) };
    set('cal:private', 2);
    set('cal:nowhere', 2);
    expect(records()).toEqual([]);
    set('cal:open', 2);
    expect(records().map(v => v.roomId)).toEqual([roomB, roomB]);
    counts.clear();
    teams.updateAllVisitors();
    expect(records()).toEqual([]);
  });

  it('moves a visitor figure a member now stands on to the next free place, keeping its number and look', async () => {
    set(`room:${roomA}`, 2);
    const [first, second] = records();
    await ada.walkTo(first.x, first.y);
    teams.updateVisitors(`room:${roomA}`);
    const after = records();
    expect(after[0]).toMatchObject({ id: first.id, n: 1, outfit: first.outfit });
    expect([after[0].x, after[0].y]).not.toEqual([first.x, first.y]);
    expect(after[1]).toEqual(second);
    expect(new Set(after.map(v => `${v.x},${v.y}`)).size).toBe(2);
    set(`room:${roomA}`, 0);
  });

  it('shows the visitors of a group\'s meeting next to the group, and none next to a locked conversation', () => {
    const me = server.runtime.member(ada.memberId)!;
    const group: any = { id: 'g1', memberIds: [ada.memberId], roomId: null, locked: false };
    const groups = server.runtime.groups.bind(server.runtime);
    (server.runtime as any).groups = () => [group].values();
    teams.groupMeetings.set('group:m1', { ref: 'group:m1', url: 'https://teams.test/g', by: 'u', graphId: '', groupId: 'g1', members: [ada.memberId], goneAt: 0 });
    try {
      set('group:m1', 2);
      const near = records();
      expect(near).toHaveLength(2);
      for (const v of near) { expect(v.roomId).toBeNull(); expect(Math.abs(v.x - me.x) + Math.abs(v.y - me.y)).toBeLessThanOrEqual(4); }
      group.locked = true;
      teams.updateVisitors('group:m1');
      expect(records()).toEqual([]);
    } finally {
      (server.runtime as any).groups = groups;
      teams.groupMeetings.delete('group:m1');
      set('group:m1', 0);
    }
  });

  it('shows none while the display of who is inside a meeting is off', async () => {
    set(`room:${roomA}`, 2);
    expect(records()).toHaveLength(2);
    expect((await ada.http('POST', '/api/admin/settings', { meetingDisplay: false })).status).toBe(200);
    teams.updateAllVisitors();
    expect(records()).toEqual([]);
    await until(() => mirrored(ada).length === 0);
    expect((await ada.http('POST', '/api/admin/settings', { meetingDisplay: true })).status).toBe(200);
    set(`room:${roomA}`, 0);
  });
});
