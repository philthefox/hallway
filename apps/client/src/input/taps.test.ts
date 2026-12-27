import { describe, expect, it } from 'vitest';
import { DOUBLE_TAP_MS, DOUBLE_TAP_PX, Taps, lookAct, walkAct, type Tap } from './taps.ts';

const tap = (at: number, x = 100, y = 100, touch = false, what = 'a'): Tap<string> => ({ at, x, y, touch, what });

describe('single and double clicks on the map', () => {
  it('counts a second click soon after and close by as a double click, on what the first one hit', () => {
    const taps = new Taps<string>();
    expect(taps.tap(tap(0, 100, 100, false, 'first'))).toEqual({ count: 1 });
    const r = taps.tap(tap(DOUBLE_TAP_MS, 100 + DOUBLE_TAP_PX.mouse, 100, false, 'second'));
    expect(r.count).toBe(2);
    expect(r.count === 2 && r.first.what).toBe('first');
  });

  it('starts again after a double click: a third click is a single one', () => {
    const taps = new Taps<string>();
    taps.tap(tap(0)); taps.tap(tap(100));
    expect(taps.tap(tap(200)).count).toBe(1);
    expect(taps.tap(tap(300)).count).toBe(2);
  });

  it('takes two clicks too far apart in time or space as two single ones', () => {
    const taps = new Taps<string>();
    taps.tap(tap(0));
    expect(taps.tap(tap(DOUBLE_TAP_MS + 1)).count).toBe(1);
    expect(taps.tap(tap(DOUBLE_TAP_MS + 100, 100 + DOUBLE_TAP_PX.mouse + 1, 100)).count).toBe(1);
  });

  it('gives a finger more room than a mouse', () => {
    const taps = new Taps<string>();
    taps.tap(tap(0, 100, 100, true));
    expect(taps.tap(tap(200, 100 + DOUBLE_TAP_PX.touch - 1, 100, true)).count).toBe(2);
  });

  it('forgets the first click when told to (the map was dragged, a picker took the click)', () => {
    const taps = new Taps<string>();
    taps.tap(tap(0));
    taps.reset();
    expect(taps.tap(tap(100)).count).toBe(1);
  });

  it('does not count a clock that went backwards', () => {
    const taps = new Taps<string>();
    taps.tap(tap(1000));
    expect(taps.tap(tap(900)).count).toBe(1);
  });
});

describe('what a click does', () => {
  it('looks with one click: a person before the room they stand in, a room, else closes what was open', () => {
    expect(lookAct({ member: 'm1', room: 3, tx: 1, ty: 1 })).toEqual({ kind: 'person', id: 'm1' });
    expect(lookAct({ member: null, room: 3, tx: 1, ty: 1 })).toEqual({ kind: 'room', areaId: 3 });
    expect(lookAct({ member: null, room: null, tx: 1, ty: 1 })).toEqual({ kind: 'nothing' });
  });

  it('walks with two: up to a person, else to the tile', () => {
    expect(walkAct({ member: 'm1', room: 3, tx: 1, ty: 2 })).toEqual({ kind: 'person', id: 'm1' });
    expect(walkAct({ member: null, room: 3, tx: 1, ty: 2 })).toEqual({ kind: 'tile', x: 1, y: 2, room: 3 });
    expect(walkAct({ member: null, room: null, tx: 4, ty: 5 })).toEqual({ kind: 'tile', x: 4, y: 5, room: null });
  });
});
