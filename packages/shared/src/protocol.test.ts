import { describe, expect, it } from 'vitest';
import { decode, encode, type ServerMessage } from './index.ts';

describe('protocol', () => {
  it('round-trips messages through msgpack', () => {
    const delta: ServerMessage = {
      type: 'delta', seq: 7,
      patches: [['set', 'member', 'a', 'x', 4], ['add', 'group', 'g1', { id: 'g1', memberIds: ['a', 'b'], locked: false, roomId: null, meeting: false }], ['remove', 'group', 'g0']],
      acks: [[3, true], [4, false, 'rate']],
      events: [{ kind: 'wave', from: 'b' }, { kind: 'teams', connected: false }],
    };
    expect(decode(encode(delta))).toEqual(delta);
    expect(encode({ type: 'act', tx: 1, name: 'move.step', args: { dir: 2, run: false } }).length).toBeLessThan(60);
  });
});
