import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { HINT_GAP, firstDue, firstWithMap, hintDone, hintPlace, hintSteps, lightsOrder, placeHint, type Box } from './firstVisit.ts';

describe('the first visit', () => {
  it('gives a guest two hints and everyone else three, in a fixed order', () => {
    expect(hintSteps(true)).toEqual(['move', 'talk']);
    expect(hintSteps(false)).toEqual(['move', 'talk', 'find']);
  });
  it('waits for the lobby, a dialog and the question about Teams, and comes once', () => {
    const base = { seen: false, waiting: false, dialog: false, teamsQuestion: false };
    expect(firstDue(base)).toBe(true);
    for (const k of ['seen', 'waiting', 'dialog', 'teamsQuestion'] as const) expect(firstDue({ ...base, [k]: true })).toBe(false);
  });
  it('lights the desks across the office from the left, the person\'s own last, and only of people who are in', () => {
    const members = [
      { id: 'me', online: true, x: 2, y: 2 }, { id: 'b', online: true, x: 30, y: 1 }, { id: 'a', online: true, x: 5, y: 9 },
      { id: 'off', online: false, x: 1, y: 1 }, { id: 'lobby', online: true, waiting: true, x: 0, y: 0 }, { id: 'c', online: true, x: 5, y: 3 },
    ];
    expect(lightsOrder(members, 'me')).toEqual(['c', 'a', 'b', 'me']);
    expect(lightsOrder([], 'me')).toEqual([]);
  });
  it('knows when a hint is done: walked, talking, searched', () => {
    const w = { from: { x: 3, y: 3 }, at: { x: 3, y: 3 }, talking: false, searched: false };
    expect(hintDone('move', w)).toBe(false);
    expect(hintDone('move', { ...w, at: { x: 4, y: 3 } })).toBe(true);
    expect(hintDone('move', { ...w, from: null })).toBe(false);
    expect(hintDone('talk', w)).toBe(false);
    expect(hintDone('talk', { ...w, talking: true })).toBe(true);
    expect(hintDone('find', { ...w, talking: true })).toBe(false);
    expect(hintDone('find', { ...w, searched: true })).toBe(true);
  });
});

describe('where a hint goes', () => {
  const bounds: Box = { x: 0, y: 64, w: 1280, h: 640 }, size = { w: 280, h: 72 };
  const hits = (p: { x: number; y: number }, r: Box): boolean => p.x < r.x + r.w && p.x + size.w > r.x && p.y < r.y + r.h && p.y + size.h > r.y;
  it('stands above what it is about, centred, at its distance', () => {
    const anchor = { x: 600, y: 400, w: 60, h: 90 };
    expect(placeHint({ size, anchor, bounds, avoid: [] })).toEqual({ x: 490, y: 400 - HINT_GAP - 72, side: 'above', covers: 0 });
  });
  it('goes below when there is no room above, and stays inside the clear area at the edges', () => {
    const p = placeHint({ size, anchor: { x: 10, y: 70, w: 60, h: 90 }, bounds, avoid: [] });
    expect(p).toMatchObject({ x: 0, y: 70 + 90 + HINT_GAP, side: 'below' });
  });
  it('never covers the person\'s own tag or a lit desk while there is any other place', () => {
    const anchor = { x: 600, y: 400, w: 60, h: 90 };
    const desks = [{ x: 480, y: 300, w: 300, h: 80 }, { x: 480, y: 510, w: 300, h: 80 }];
    const p = placeHint({ size, anchor, bounds, avoid: desks });
    expect(p.covers).toBe(0);
    for (const r of [anchor, ...desks]) expect(hits(p, r)).toBe(false);
  });
  it('holds for any figure, any desks and any window in which a free place exists', () => {
    const box = fc.record({ x: fc.integer({ min: 0, max: 1200 }), y: fc.integer({ min: 64, max: 640 }), w: fc.integer({ min: 20, max: 160 }), h: fc.integer({ min: 20, max: 120 }) });
    fc.assert(fc.property(box, fc.array(box, { maxLength: 12 }), (anchor, avoid) => {
      const p = placeHint({ size, anchor, bounds, avoid });
      expect(p.x).toBeGreaterThanOrEqual(bounds.x); expect(p.y).toBeGreaterThanOrEqual(bounds.y);
      expect(p.x + size.w).toBeLessThanOrEqual(bounds.x + bounds.w); expect(p.y + size.h).toBeLessThanOrEqual(bounds.y + bounds.h);
      const covered = [anchor, ...avoid].some(r => hits(p, r));
      expect(covered).toBe(p.covers > 0);
      // Thirteen small boxes cannot cover every place of a 1280 by 640 area for a hint this size.
      expect(p.covers).toBe(0);
    }), { numRuns: 300 });
  });
  it('without anything to point at sits at the bottom middle of the clear area', () => {
    const p = placeHint({ size, anchor: null, bounds, avoid: [] });
    expect(p).toMatchObject({ x: 500, y: 64 + 640 - 72 - HINT_GAP, side: 'free', covers: 0 });
  });
  it('still answers in a window smaller than itself, and says what it covers there', () => {
    const p = placeHint({ size, anchor: { x: 10, y: 10, w: 40, h: 40 }, bounds: { x: 0, y: 0, w: 200, h: 60 }, avoid: [] });
    expect(p).toMatchObject({ x: 0, y: 0, side: 'free' });
    expect(p.covers).toBeGreaterThan(0);
  });
});

describe('the first visit where the map cannot be drawn', () => {
  it('does not start without a map', () => {
    const base = { seen: false, waiting: false, dialog: false, teamsQuestion: false };
    expect(firstDue({ ...base, noMap: false })).toBe(true);
    expect(firstDue({ ...base, noMap: true })).toBe(false);
  });
  it('plays on a map that is up, waits for one that may come, and is put off where there is none', () => {
    expect(firstWithMap({ up: true, failed: false, triesLeft: 80 })).toBe('play');
    expect(firstWithMap({ up: false, failed: false, triesLeft: 3 })).toBe('wait');
    // It never came up: put off, not shown as hints over nothing.
    expect(firstWithMap({ up: false, failed: false, triesLeft: 0 })).toBe('defer');
    // No WebGL, or the graphics context is gone for good: at once, whatever else is true.
    expect(firstWithMap({ up: false, failed: true, triesLeft: 80 })).toBe('defer');
    expect(firstWithMap({ up: true, failed: true, triesLeft: 80 })).toBe('defer');
  });
});

describe('a hint without a place', () => {
  const size = { w: 280, h: 72 }, area: Box = { x: 0, y: 0, w: 1200, h: 800 }, bounds: Box = { x: 8, y: 72, w: 1184, h: 640 };
  it('is not shown when it has no target: never in a corner of the map area', () => {
    expect(hintPlace({ size, anchor: null, bounds, area, avoid: [] })).toBeNull();
    expect(hintPlace({ size, anchor: { x: 0, y: 0, w: 0, h: 0 }, bounds, area, avoid: [] })).toBeNull();
  });
  it('is not shown while its target is not on screen, and is again when it comes back', () => {
    expect(hintPlace({ size, anchor: { x: -200, y: 300, w: 60, h: 90 }, bounds, area, avoid: [] })).toBeNull();
    expect(hintPlace({ size, anchor: { x: 500, y: 900, w: 60, h: 90 }, bounds, area, avoid: [] })).toBeNull();
    const p = hintPlace({ size, anchor: { x: 500, y: 400, w: 60, h: 90 }, bounds, area, avoid: [] });
    expect(p).toEqual(placeHint({ size, anchor: { x: 500, y: 400, w: 60, h: 90 }, bounds, avoid: [] }));
  });
  it('stands next to a target in the chrome above the clear part (the search field)', () => {
    const search = { x: 12, y: 12, w: 196, h: 40 };
    const p = hintPlace({ size, anchor: search, bounds, area, avoid: [] });
    expect(p).not.toBeNull();
    expect(p!.y).toBeGreaterThanOrEqual(bounds.y);
  });
  it('is not shown in a map area with no clear part', () => {
    expect(hintPlace({ size, anchor: { x: 10, y: 10, w: 40, h: 40 }, bounds: { x: 8, y: 72, w: 0, h: 0 }, area, avoid: [] })).toBeNull();
  });
});
