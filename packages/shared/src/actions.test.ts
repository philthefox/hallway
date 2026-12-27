import { describe, expect, it } from 'vitest';
import { ACTIONS, DEFAULT_OUTFIT, compileFloor, keepsApart, type Layout, type MemberRecord, type Status } from './index.ts';

const floor = compileFloor({ floor: 't', width: 6, height: 4, areas: [{ id: 1, kind: 'spawn', x: 0, y: 0, w: 6, h: 4 }] } as Layout);
const ctx = { floor };
const mk = (status: Status, x = 2, y = 2): MemberRecord => ({
  id: 'm', name: 'm', role: 'member', online: true, status, statusText: '', x, y, dir: 0, running: false, seated: false,
  deskId: null, outfit: DEFAULT_OUTFIT, handRaised: false, following: null, teams: '', waiting: false, inMeeting: null,
});
const statusAfter = (patches: readonly unknown[][]) => patches.find(p => p[3] === 'status')?.[4];

describe('be right back', () => {
  it('is set and taken back, and parses only a yes or a no', () => {
    const a = ACTIONS['presence.setBrb'];
    expect(a.permission).toBe('presence');
    expect(a.parse({ brb: true })).toEqual({ brb: true });
    expect(a.parse({ brb: 'yes' })).toBeNull();
    expect(a.parse(null)).toBeNull();
    expect(statusAfter(a.predict(ctx, mk('active'), { brb: true }))).toBe('brb');
    expect(statusAfter(a.predict(ctx, mk('brb'), { brb: false }))).toBe('active');
    expect(a.predict(ctx, mk('brb'), { brb: true })).toEqual([]);
  });
  it('and do not disturb exclude each other: setting one ends the other, taking one back leaves the other', () => {
    expect(statusAfter(ACTIONS['presence.setBrb'].predict(ctx, mk('busy'), { brb: true }))).toBe('brb');
    expect(statusAfter(ACTIONS['presence.setBusy'].predict(ctx, mk('brb'), { busy: true }))).toBe('busy');
    expect(ACTIONS['presence.setBrb'].predict(ctx, mk('busy'), { brb: false })).toEqual([]);
    expect(ACTIONS['presence.setBrb'].predict(ctx, mk('away'), { brb: false })).toEqual([]);
  });
  it('is not ended by the step itself: only the office knows whether a step was taken by hand (runtime.ts)', () => {
    expect(statusAfter(ACTIONS['move.step'].predict(ctx, mk('brb'), { dir: 2, run: false }))).toBeUndefined();
  });
  it('keeps conversations from forming, like do not disturb', () => {
    expect((['active', 'away', 'busy', 'brb', 'offline'] as const).filter(s => keepsApart({ status: s }))).toEqual(['busy', 'brb']);
  });
});
