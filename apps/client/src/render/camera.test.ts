import { describe, expect, it } from 'vitest';
import { CLEAR_MIN, NO_INSETS, OVERVIEW_MIN_TILE, clampCam, clearArea, easeOut, mixInsets, overlap, overviewTile, overviewWidth, sameInsets, snap, travel, worldOffset } from './camera.ts';

describe('the clear area: what chrome leaves of the map', () => {
  it('is the whole map area without insets, and its middle is the middle', () => {
    expect(clearArea(1280, 800, NO_INSETS)).toEqual({ x: 0, y: 0, w: 1280, h: 800, cx: 640, cy: 400 });
  });
  it('moves its middle away from a pane and a bar', () => {
    const c = clearArea(1280, 800, { top: 64, right: 360, bottom: 96, left: 0 });
    expect(c).toMatchObject({ x: 0, y: 64, w: 920, h: 640, cx: 460, cy: 384 });
  });
  it('never gets smaller than its least size, however much chrome says it covers', () => {
    const c = clearArea(390, 700, { top: 0, right: 300, bottom: 0, left: 300 });
    expect(c.w).toBe(CLEAR_MIN);
    expect(c.x + c.w).toBeLessThanOrEqual(390);
    expect(clearArea(40, 40, { top: 100, right: 0, bottom: 0, left: 0 }).h).toBe(40);
  });
});

describe('where the world lands on the screen', () => {
  const clear = clearArea(1000, 600, { top: 0, right: 200, bottom: 0, left: 0 });
  it('puts the point of the camera in the middle of the clear area, on whole device px', () => {
    expect(worldOffset({ x: 100, y: 50 }, 2, clear, 1)).toEqual({ x: 200, y: 200 });
    const off = worldOffset({ x: 100.3, y: 50.7 }, 1.5, clear, 2);
    expect(off.x * 2).toBe(Math.round(off.x * 2));
    expect(off.y * 2).toBe(Math.round(off.y * 2));
  });
  it('snaps to the grid of the device', () => {
    expect(snap(10.4, 1)).toBe(10);
    expect(snap(10.3, 2)).toBe(10.5);
    expect(snap(10.3, 3)).toBeCloseTo(10 + 1 / 3);
  });
});

describe('keeping the office in the clear area', () => {
  const clear = { x: 0, y: 0, w: 800, h: 600 };
  it('centres a map that fits', () => {
    expect(clampCam({ x: 5, y: 900 }, 0.5, 1000, 800, clear, 96)).toEqual({ x: 500, y: 400 });
  });
  it('lets a larger map be moved until the margin shows beyond its edge, and no further', () => {
    expect(clampCam({ x: -500, y: 5000 }, 2, 2000, 1500, clear, 96)).toEqual({ x: 200 - 96, y: 1500 + 96 - 150 });
    expect(clampCam({ x: 900, y: 700 }, 2, 2000, 1500, clear, 96)).toEqual({ x: 900, y: 700 });
  });
});

describe('the tile of the overview', () => {
  it('is the largest whole number of device px at which the office fits the clear area', () => {
    const clear = { x: 0, y: 0, w: 1280, h: 736 };
    const T = overviewTile(80, 50, clear, 1);
    expect(T).toBe(14);
    expect(T * 80).toBeLessThanOrEqual(1280);
    expect(T * 50).toBeLessThanOrEqual(736);
    expect(overviewTile(80, 50, clear, 2)).toBe(28);
  });
  it('fits the width and the height in a narrow window too: small, never cut off', () => {
    const clear = { x: 0, y: 0, w: 390, h: 600 };
    expect(overviewTile(80, 50, clear, 2)).toBe(9);
    // The real office (a map of 76 by 56 tiles, its building 68 by 43) in the narrow windows the design names, on a plain screen and a sharp one.
    for (const [w, h] of [[380, 640], [320, 568], [390, 844], [639, 400]] as const) for (const dpr of [1, 2, 3]) {
      const c = { x: 0, y: 64, w, h: h - 146 }, tilesW = overviewWidth(68, 76, w), T = overviewTile(tilesW, 44, c, dpr, { air: 8 });
      // Narrow: the whole map from edge to edge, the garden and the quay too.
      expect(tilesW).toBe(76);
      expect(T * 76 / dpr, `${w} by ${h} at ${dpr}`).toBeLessThanOrEqual(c.w);
      expect(T * 44 / dpr, `${w} by ${h} at ${dpr}`).toBeLessThanOrEqual(c.h);
      // Also as the zoom is said in whole per cent (which a test of the page reads): still within the window.
      expect(76 * 32 * Math.round(T / (32 * dpr) * 100) / 100, `${w} by ${h} at ${dpr}, in per cent`).toBeLessThanOrEqual(w + 1);
      // And as large as that allows: one device px more a tile would not fit.
      expect((T + 1) * 76 / dpr > c.w - 8 || (T + 1) * 44 / dpr > c.h - 8).toBe(true);
    }
    // A wide map area fits the building and lets the garden lie under the chrome.
    expect(overviewWidth(68, 76, 640)).toBe(69);
    expect(overviewWidth(68, 76, 1280)).toBe(69);
  });
  it('is centred in what the chrome leaves, with the pane closed and with it open', () => {
    // A 16:9 window: the height decides the size, and the width has room to spare on both sides.
    for (const right of [0, 320, 360]) {
      const c = clearArea(1280, 720, { top: 64, right, bottom: 82, left: 0 }), T = overviewTile(69, 44, c, 1, { air: 8 }), z = T / 32;
      const cam = clampCam({ x: 40, y: 2000 }, z, 69 * 32, 44 * 32, c, 0), off = worldOffset(cam, z, c, 1);
      const left = off.x - c.x, rightGap = c.x + c.w - (off.x + 69 * T), top = off.y - c.y, bottom = c.y + c.h - (off.y + 44 * T);
      expect(Math.abs(left - rightGap), `pane ${right}: left and right`).toBeLessThanOrEqual(1);
      expect(Math.abs(top - bottom), `pane ${right}: top and bottom`).toBeLessThanOrEqual(1);
      expect(left).toBeGreaterThanOrEqual(0);
    }
  });
  it('has a least size and may be given a largest', () => {
    expect(overviewTile(4000, 3000, { x: 0, y: 0, w: 300, h: 300 }, 1)).toBe(OVERVIEW_MIN_TILE);
    expect(overviewTile(4, 4, { x: 0, y: 0, w: 1000, h: 1000 }, 1, { max: 64 })).toBe(64);
    expect(overviewTile(0, 0, { x: 0, y: 0, w: 1000, h: 1000 }, 1)).toBe(OVERVIEW_MIN_TILE);
  });
});

describe('insets on their way and a camera that travels', () => {
  it('mixes insets and tells equal ones', () => {
    const a = { top: 0, right: 0, bottom: 0, left: 0 }, b = { top: 64, right: 360, bottom: 96, left: 8 };
    expect(mixInsets(a, b, 0.5)).toEqual({ top: 32, right: 180, bottom: 48, left: 4 });
    expect(sameInsets(mixInsets(a, b, 1), b)).toBe(true);
    expect(sameInsets(a, b)).toBe(false);
  });
  it('eases out: fast at first, there at the end, never beyond', () => {
    expect(easeOut(0)).toBe(0);
    expect(easeOut(1)).toBe(1);
    expect(easeOut(2)).toBe(1);
    expect(easeOut(0.5)).toBeGreaterThan(0.5);
  });
  it('starts and ends exactly on its shots', () => {
    const from = { x: 100, y: 100, zoom: 0.4 }, to = { x: 900, y: 300, zoom: 2 };
    expect(travel(from, to, 0)).toEqual(from);
    expect(travel(from, to, 1)).toEqual(to);
  });
  it('zooming in, the place is ahead of the zoom, and both only ever go forward', () => {
    const from = { x: 0, y: 0, zoom: 0.5 }, to = { x: 1000, y: 0, zoom: 2 };
    let last = travel(from, to, 0);
    for (let i = 1; i <= 20; i++) {
      const s = travel(from, to, i / 20);
      expect(s.x).toBeGreaterThanOrEqual(last.x);
      expect(s.zoom).toBeGreaterThanOrEqual(last.zoom);
      last = s;
    }
    const mid = travel(from, to, 0.5);
    expect(mid.zoom).toBeCloseTo(1);
    expect(mid.x / 1000).toBeGreaterThan(0.5);
  });
  it('says by how much two rectangles overlap', () => {
    expect(overlap({ x: 0, y: 0, w: 10, h: 10 }, { x: 5, y: 5, w: 10, h: 10 })).toBe(25);
    expect(overlap({ x: 0, y: 0, w: 10, h: 10 }, { x: 10, y: 0, w: 10, h: 10 })).toBe(0);
  });
});
