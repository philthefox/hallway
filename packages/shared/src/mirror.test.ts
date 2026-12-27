import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { ACTIONS, DEFAULT_OUTFIT, Mirror, RecordStore, compileFloor, type Ack, type Layout, type MemberRecord, type Patch } from './index.ts';

const layout: Layout = {
  floor: 't', width: 10, height: 10,
  areas: [
    { id: 1, kind: 'spawn', x: 0, y: 0, w: 10, h: 10 },
    { id: 2, kind: 'room', x: 4, y: 4, w: 4, h: 4, walled: true, doorways: [{ side: 'N', at: 5 }] },
  ],
};
const floor = compileFloor(layout);
const me: MemberRecord = {
  id: 'me', name: 'me', role: 'member', online: true, status: 'active', statusText: '', x: 2, y: 2, dir: 0, running: false, seated: false,
  deskId: null, outfit: DEFAULT_OUTFIT, handRaised: false, following: null, teams: '', waiting: false, inMeeting: null,
};

type Op = { kind: 'act'; dir: 0 | 1 | 2 | 3; face: boolean } | { kind: 'deliver' } | { kind: 'push'; dir: 0 | 1 | 2 | 3 };

describe('optimistic actions', () => {
  it('moves the own avatar at once and keeps it there when the server agrees', () => {
    const mirror = new Mirror(() => ({ floor }));
    mirror.selfId = 'me';
    mirror.loadSnapshot({ member: [me] });
    const tx = mirror.act('move.step', { dir: 2, run: false });
    expect(mirror.member('me')!.x).toBe(3);
    expect(mirror.confirmed.get('member', 'me')!.x).toBe(2);
    mirror.applyDelta([['set', 'member', 'me', 'dir', 2], ['set', 'member', 'me', 'x', 3]], [[tx, true]]);
    expect(mirror.member('me')!.x).toBe(3);
    expect(mirror.pendingCount).toBe(0);
    expect(mirror.rollbacks).toBe(0);
  });

  it('rolls back a step that the server refused', () => {
    const mirror = new Mirror(() => ({ floor }));
    mirror.selfId = 'me';
    mirror.loadSnapshot({ member: [me] });
    const tx = mirror.act('move.step', { dir: 2, run: false });
    mirror.applyDelta([], [[tx, false, 'rate']]);
    expect(mirror.member('me')!.x).toBe(2);
    expect(mirror.rollbacks).toBe(1);
  });

  it('converges on the server state for any order of actions, deliveries and server moves', () => {
    const op = fc.oneof(
      fc.record({ kind: fc.constant('act' as const), dir: fc.constantFrom<0 | 1 | 2 | 3>(0, 1, 2, 3), face: fc.boolean() }),
      fc.record({ kind: fc.constant('deliver' as const) }),
      fc.record({ kind: fc.constant('push' as const), dir: fc.constantFrom<0 | 1 | 2 | 3>(0, 1, 2, 3) }),
    );
    fc.assert(fc.property(fc.array(op, { maxLength: 60 }), (ops: Op[]) => {
      const server = new RecordStore();
      server.apply(['add', 'member', 'me', me]);
      const mirror = new Mirror(() => ({ floor }));
      mirror.selfId = 'me';
      mirror.loadSnapshot({ member: [me] });
      const inFlight: { tx: number; name: 'move.step' | 'move.face'; args: any }[] = [];
      let outPatches: Patch[] = [], outAcks: Ack[] = [];
      const serverRun = (name: 'move.step' | 'move.face', args: any) => {
        const patches = ACTIONS[name].predict({ floor }, server.get('member', 'me')!, args);
        for (const p of patches) server.apply(p);
        outPatches.push(...patches);
      };
      const deliver = () => {
        const next = inFlight.shift();
        if (next) { serverRun(next.name, next.args); outAcks.push([next.tx, true]); }
        mirror.applyDelta(outPatches, outAcks);
        outPatches = []; outAcks = [];
      };
      for (const o of ops) {
        if (o.kind === 'act') {
          const name = o.face ? 'move.face' : 'move.step';
          const args = o.face ? { dir: o.dir } : { dir: o.dir, run: false };
          inFlight.push({ tx: mirror.act(name, args), name, args });
        } else if (o.kind === 'push') {
          // The server moves the avatar on its own, as following or walking to a desk does.
          serverRun('move.step', { dir: o.dir, run: false });
        } else deliver();
      }
      while (inFlight.length) deliver();
      deliver();
      expect(mirror.pendingCount).toBe(0);
      expect(mirror.member('me')).toEqual(server.get('member', 'me'));
    }), { numRuns: 300 });
  });
});
