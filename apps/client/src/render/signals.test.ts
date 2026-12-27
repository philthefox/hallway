import { describe, expect, it } from 'vitest';
import { bracketRects, dashRects, groupBox, grow, steppedPath } from './signals.ts';

const area = (rs: { w: number; h: number }[]): number => rs.reduce((n, r) => n + r.w * r.h, 0);

describe('the signals on the map, as rectangles on the px grid', () => {
  it('draws four corner brackets inside the box', () => {
    const b = { x: 10, y: 20, w: 40, h: 30 }, rs = bracketRects(b, 6, 2);
    expect(rs).toHaveLength(8);
    for (const r of rs) {
      expect(r.x).toBeGreaterThanOrEqual(b.x); expect(r.y).toBeGreaterThanOrEqual(b.y);
      expect(r.x + r.w).toBeLessThanOrEqual(b.x + b.w); expect(r.y + r.h).toBeLessThanOrEqual(b.y + b.h);
    }
    expect(rs).toContainEqual({ x: 10, y: 20, w: 6, h: 2 });
    expect(rs).toContainEqual({ x: 48, y: 44, w: 2, h: 6 });
  });
  it('shortens the arms of a bracket around something small', () => {
    expect(bracketRects({ x: 0, y: 0, w: 8, h: 8 }, 6, 1).every(r => r.w <= 4 && r.h <= 4)).toBe(true);
  });
  it('grows a box on every side', () => { expect(grow({ x: 5, y: 5, w: 10, h: 10 }, 2)).toEqual({ x: 3, y: 3, w: 14, h: 14 }); });
  it('walks around a box with stepped corners: closed, and only straight pieces', () => {
    const p = steppedPath({ x: 0, y: 0, w: 64, h: 48 }, 4);
    expect(p[0]).toEqual(p[p.length - 1]);
    for (let i = 1; i < p.length; i++) expect(p[i][0] === p[i - 1][0] || p[i][1] === p[i - 1][1]).toBe(true);
    for (const [x, y] of p) { expect(x).toBeGreaterThanOrEqual(0); expect(x).toBeLessThanOrEqual(64); expect(y).toBeGreaterThanOrEqual(0); expect(y).toBeLessThanOrEqual(48); }
  });
  it('draws a solid line of the whole length, and dashes of half of it', () => {
    const path = [[0, 0], [80, 0]] as const;
    expect(area(dashRects(path, 2, 4, 0))).toBe(160);
    expect(area(dashRects(path, 2, 4, 4))).toBe(80);
    expect(dashRects(path, 2, 4, 4)[0]).toEqual({ x: 0, y: 0, w: 4, h: 2 });
  });
  it('makes the dashes walk with the phase, and carries the pattern around a corner', () => {
    const path = [[0, 0], [10, 0], [10, 10]] as const;
    expect(dashRects(path, 1, 4, 4, 1)[0]).toEqual({ x: 0, y: 0, w: 3, h: 1 });
    expect(dashRects(path, 1, 4, 4, -1)[0]).toEqual({ x: 1, y: 0, w: 4, h: 1 });
    // 8..10 is drawn on the first piece, so the dash goes on for 2 px after the corner.
    expect(dashRects(path, 1, 4, 4)).toContainEqual({ x: 9, y: 0, w: 1, h: 2 });
    expect(area(dashRects(path, 1, 4, 4))).toBe(12);
  });
  it('keeps the line inside the shape it runs around', () => {
    const b = { x: 0, y: 0, w: 64, h: 48 };
    for (const r of dashRects(steppedPath(b, 4), 2, 4, 4)) {
      expect(r.x).toBeGreaterThanOrEqual(0); expect(r.y).toBeGreaterThanOrEqual(0);
      expect(r.x + r.w).toBeLessThanOrEqual(64); expect(r.y + r.h).toBeLessThanOrEqual(48);
    }
  });
  it('boxes the people of a conversation, and nobody is no box', () => {
    expect(groupBox([], 32)).toBeNull();
    expect(groupBox([{ x: 64, y: 64 }, { x: 96, y: 64 }], 32)).toEqual({ x: 58, y: 50, w: 76, h: 52 });
  });
});
