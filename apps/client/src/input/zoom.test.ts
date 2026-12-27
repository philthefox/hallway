import { describe, expect, it } from 'vitest';
import { DEFAULT_ZOOM, FLOOR_ZOOM, MAX_ZOOM, MIN_ZOOM, NOTCH_ZOOM, ZOOM_STOPS, clampZoom, fitZoom, plainWheel, readPinch, readWheel, restStops, restZoom, settleZoom, stepZoom, SETTLE_MEANT, zoomAbout, type WheelLike, type WheelMemory } from './zoom.ts';

const wheel = (over: Partial<WheelLike>): WheelLike => ({ deltaX: 0, deltaY: 0, deltaMode: 0, ctrlKey: false, metaKey: false, timeStamp: 1000, ...over });
const fresh = (): WheelMemory => ({ at: -1e9, pad: false });
const factorOf = (ev: Partial<WheelLike>, memory = fresh()): number => {
  const r = readWheel(wheel(ev), memory);
  if (r.kind !== 'zoom') throw new Error(`expected a zoom, got ${JSON.stringify(r)}`);
  return r.factor;
};

describe('the limits of the zoom', () => {
  it('keeps a zoom between the smallest and the largest', () => {
    expect(clampZoom(0.01)).toBe(MIN_ZOOM);
    expect(clampZoom(99)).toBe(MAX_ZOOM);
    expect(clampZoom(1.7)).toBe(1.7);
    expect(clampZoom(NaN)).toBe(DEFAULT_ZOOM);
  });

  it('steps from stop to stop and ends at the limits', () => {
    expect(stepZoom(2, 1)).toBe(3);
    expect(stepZoom(2, -1)).toBe(1);
    // From between two stops to the next one, not past it.
    expect(stepZoom(1.7, 1)).toBe(2);
    expect(stepZoom(1.7, -1)).toBe(1);
    expect(stepZoom(MAX_ZOOM, 1)).toBe(MAX_ZOOM);
    expect(stepZoom(MIN_ZOOM, -1)).toBe(MIN_ZOOM);
    // Below the lowest stop there is one more step: down to where the whole office is in view.
    expect(stepZoom(1, -1, 0.34)).toBe(0.34);
    // A zoom that the easing left a hair beside a stop counts as on it.
    expect(stepZoom(2.004, 1)).toBe(3);
    expect(stepZoom(1.996, -1)).toBe(1);
    let z = MIN_ZOOM;
    for (let i = 0; i < ZOOM_STOPS.length + 2; i++) z = stepZoom(z, 1);
    expect(z).toBe(MAX_ZOOM);
    // On another screen the stops are another list.
    expect(stepZoom(1, 1, 0.3, restStops(2))).toBe(1.5);
  });

  it('rests where one px of the art is a whole number of device px and a tile at least 24 CSS px', () => {
    const tiles = (dpr: number) => restStops(dpr).map(z => Math.round(z * 32 * 10) / 10);
    expect(tiles(1)).toEqual([32, 64, 96, 128]);
    expect(tiles(1.25)).toEqual([25.6, 51.2, 76.8, 102.4]);
    expect(tiles(1.5)).toEqual([42.7, 64, 85.3, 128]);
    expect(tiles(2)).toEqual([32, 48, 64, 96, 128]);
    expect(tiles(3)).toEqual([32, 42.7, 64, 85.3]);
    for (const dpr of [1, 1.25, 1.5, 2, 3]) {
      for (const z of restStops(dpr)) {
        expect(Math.abs(z * dpr - Math.round(z * dpr)), `dpr ${dpr} zoom ${z}`).toBeLessThan(1e-9);
        expect(z * 32).toBeGreaterThanOrEqual(24);
        expect(z).toBeLessThanOrEqual(MAX_ZOOM);
      }
    }
    expect(ZOOM_STOPS).toEqual(restStops(1));
  });

  it('snaps a free zoom to the nearest resting stop', () => {
    expect(restZoom(2, 1)).toBe(2);
    expect(restZoom(2.3, 1)).toBe(2);
    expect(restZoom(2.6, 1)).toBe(3);
    expect(restZoom(1.9, 1.25)).toBe(1.6);
    expect(restZoom(2, 1.5)).toBe(2);
    expect(restZoom(1.2, 2)).toBe(1);
    expect(restZoom(1.3, 2)).toBe(1.5);
    expect(restZoom(0.2, 1)).toBe(1);
    expect(restZoom(99, 3)).toBe(8 / 3);
    expect(restZoom(NaN, 1)).toBe(DEFAULT_ZOOM);
  });

  it('settles on the overview or on a stop of the detail level, never in between', () => {
    // An overview at 11 px a tile on a plain screen: the first detail stop is 32 px.
    const over = 11 / 32;
    expect(settleZoom(0.4, over, 1)).toEqual({ level: 'overview', zoom: over });
    expect(settleZoom(0.55, over, 1)).toEqual({ level: 'overview', zoom: over });
    expect(settleZoom(0.7, over, 1)).toEqual({ level: 'detail', zoom: 1 });
    expect(settleZoom(2.4, over, 1)).toEqual({ level: 'detail', zoom: 2 });
    // A small office whose overview is larger than the lowest stop: the detail level begins above it.
    expect(settleZoom(1.2, 1.1, 1)).toEqual({ level: 'overview', zoom: 1.1 });
    expect(settleZoom(1.9, 1.1, 1)).toEqual({ level: 'detail', zoom: 2 });
  });

  it('does not fall back to where it came from after one notch of a mouse wheel', () => {
    const over = 11 / 32;
    // Without knowing where the zoom came from, a notch from 200 per cent is nearest to 200 per cent again.
    expect(settleZoom(2 * NOTCH_ZOOM, over, 1)).toEqual({ level: 'detail', zoom: 2 });
    // One notch in goes one stop in, one notch out one stop out: as the buttons and the keys do.
    expect(settleZoom(2 * NOTCH_ZOOM, over, 1, 2)).toEqual({ level: 'detail', zoom: 3 });
    expect(settleZoom(3 / NOTCH_ZOOM, over, 1, 3)).toEqual({ level: 'detail', zoom: 2 });
    expect(settleZoom(2 / NOTCH_ZOOM, over, 1, 2)).toEqual({ level: 'detail', zoom: 1 });
    // On a sharp screen the stops lie closer: one notch still moves one stop.
    expect(settleZoom(2 * NOTCH_ZOOM, over, 2, 2)).toEqual({ level: 'detail', zoom: 3 });
    expect(settleZoom(2 / NOTCH_ZOOM, over, 2, 2)).toEqual({ level: 'detail', zoom: 1.5 });
    // Out of the lowest stop of the detail level is the overview, and in from the overview is that stop.
    expect(settleZoom(1 / NOTCH_ZOOM, over, 1, 1)).toEqual({ level: 'overview', zoom: over });
    expect(settleZoom(over * NOTCH_ZOOM, over, 1, over)).toEqual({ level: 'detail', zoom: 1 });
    // At the ends there is nowhere further to go.
    expect(settleZoom(MAX_ZOOM, over, 1, MAX_ZOOM)).toEqual({ level: 'detail', zoom: MAX_ZOOM });
    expect(settleZoom(over, over, 1, over)).toEqual({ level: 'overview', zoom: over });
    // A movement that reached another stop by itself rests there, and two notches are not three stops.
    expect(settleZoom(2 * NOTCH_ZOOM * NOTCH_ZOOM, over, 1, 2)).toEqual({ level: 'detail', zoom: 3 });
    expect(settleZoom(1.1, over, 1, 2)).toEqual({ level: 'detail', zoom: 1 });
    // A tremble of the fingers is no movement: the zoom stays where it rested.
    expect(SETTLE_MEANT).toBeLessThan(NOTCH_ZOOM);
    expect(settleZoom(2 * 1.04, over, 1, 2)).toEqual({ level: 'detail', zoom: 2 });
    expect(settleZoom(2 / 1.04, over, 1, 2)).toEqual({ level: 'detail', zoom: 2 });
  });

  it('fits a map into the view within the limits', () => {
    expect(fitZoom(1000, 500, 1000, 1000)).toBe(1);
    expect(fitZoom(1000, 500, 2000, 600)).toBe(1.2);
    // With air around it the map is a little smaller.
    expect(fitZoom(1000, 500, 1100, 1000, 50)).toBe(1);
    // A very large office still fits: the lower limit of fitting is far below the one of zooming by hand.
    expect(fitZoom(100000, 100000, 800, 600)).toBe(FLOOR_ZOOM);
    expect(fitZoom(4000, 3000, 800, 600)).toBe(0.2);
    expect(fitZoom(10, 10, 800, 600)).toBe(MAX_ZOOM);
    expect(fitZoom(0, 0, 800, 600)).toBe(DEFAULT_ZOOM);
  });
});

describe('what a wheel event asks for', () => {
  it('reads a pinch (control key, small steps) as a zoom by its size', () => {
    const out = factorOf({ ctrlKey: true, deltaY: -5, wheelDeltaY: 120 });
    expect(out).toBeCloseTo(Math.exp(0.06), 6);
    // The same movement back undoes it.
    expect(out * factorOf({ ctrlKey: true, deltaY: 5, wheelDeltaY: -120 })).toBeCloseTo(1, 9);
    // Fingers that spread by half, as Chromium reports them: 100 × ln(1.5) pixels over 20 events.
    let z = 1;
    for (let i = 0; i < 20; i++) z *= factorOf({ ctrlKey: true, deltaY: -100 * Math.log(1.5) / 20 });
    expect(z).toBeGreaterThan(1.5);
    expect(z).toBeLessThan(1.8);
  });

  it('limits what one event zooms: a mouse wheel with the control key sends 100 pixels at once', () => {
    const one = factorOf({ ctrlKey: true, deltaY: -100, wheelDeltaY: 120 });
    expect(one).toBeGreaterThan(1.1);
    expect(one).toBeLessThan(1.5);
    expect(one * factorOf({ ctrlKey: true, deltaY: 100, wheelDeltaY: -120 })).toBeCloseTo(1, 9);
    // Counted in lines, as Firefox does.
    expect(factorOf({ ctrlKey: true, deltaY: -3, deltaMode: 1 })).toBeCloseTo(one, 9);
  });

  it('takes the command key like the control key', () => {
    expect(factorOf({ metaKey: true, deltaY: -5 })).toBeCloseTo(factorOf({ ctrlKey: true, deltaY: -5 }), 9);
  });

  it('reads a mouse wheel as one step a notch, whatever its size', () => {
    expect(factorOf({ deltaY: -100, wheelDeltaY: 120 })).toBe(NOTCH_ZOOM);
    expect(factorOf({ deltaY: 100, wheelDeltaY: -120 })).toBe(1 / NOTCH_ZOOM);
    expect(factorOf({ deltaY: 300, wheelDeltaY: -360 })).toBe(1 / NOTCH_ZOOM);
    // Lines (Firefox) and pages.
    expect(factorOf({ deltaY: -3, deltaMode: 1 })).toBe(NOTCH_ZOOM);
    expect(factorOf({ deltaY: 1, deltaMode: 2 })).toBe(1 / NOTCH_ZOOM);
  });

  it('reads two fingers on a trackpad as moving the map', () => {
    expect(readWheel(wheel({ deltaX: 3, deltaY: -7, wheelDeltaY: 21 }), fresh())).toEqual({ kind: 'pan', dx: 3, dy: -7 });
    // Sideways only: a wheel has no such event.
    expect(readWheel(wheel({ deltaX: 40, deltaY: 0, wheelDeltaY: 0 }), fresh())).toEqual({ kind: 'pan', dx: 40, dy: 0 });
    // A browser without the old count of notches: pixels are two fingers.
    expect(readWheel(wheel({ deltaY: 12 }), fresh())).toEqual({ kind: 'pan', dx: 0, dy: 12 });
  });

  it('does not take a trackpad event for a wheel in the middle of a movement', () => {
    const memory = fresh();
    expect(readWheel(wheel({ deltaY: 13, wheelDeltaY: -39, timeStamp: 1000 }), memory).kind).toBe('pan');
    // 40 pixels straight down is three times 120 in the old count: alone it would look like a notch.
    expect(readWheel(wheel({ deltaY: 40, wheelDeltaY: -120, timeStamp: 1016 }), memory)).toEqual({ kind: 'pan', dx: 0, dy: 40 });
    expect(readWheel(wheel({ deltaY: 38, wheelDeltaY: -114, timeStamp: 1032 }), memory).kind).toBe('pan');
    // After a pause the same event is a notch of a wheel again.
    expect(readWheel(wheel({ deltaY: 40, wheelDeltaY: -120, timeStamp: 2000 }), memory).kind).toBe('zoom');
    // And notches that follow each other closely stay notches.
    expect(readWheel(wheel({ deltaY: 40, wheelDeltaY: -120, timeStamp: 2030 }), memory).kind).toBe('zoom');
  });
});

describe('zooming about a point', () => {
  it('keeps the world point under the anchor where it is', () => {
    const cam = { x: 500, y: 300 }, from = 2, to = 3, ax = 200, ay = -120;
    // The world point under the anchor before: the middle plus the offset in world units.
    const world = { x: cam.x + ax / from, y: cam.y + ay / from };
    const next = zoomAbout(cam, from, to, ax, ay);
    expect(next.x + ax / to).toBeCloseTo(world.x, 9);
    expect(next.y + ay / to).toBeCloseTo(world.y, 9);
  });

  it('leaves the camera alone when the anchor is the middle, and comes back when the zoom does', () => {
    expect(zoomAbout({ x: 10, y: 20 }, 1, 4, 0, 0)).toEqual({ x: 10, y: 20 });
    const there = zoomAbout({ x: 10, y: 20 }, 1, 2.5, 80, 60), back = zoomAbout(there, 2.5, 1, 80, 60);
    expect(back.x).toBeCloseTo(10, 9);
    expect(back.y).toBeCloseTo(20, 9);
  });

  it('gets to the same place in many small steps as in one', () => {
    let cam = { x: 0, y: 0 }, z = 1;
    for (let i = 0; i < 50; i++) { const next = z * 1.02; cam = zoomAbout(cam, z, next, 300, 100); z = next; }
    const once = zoomAbout({ x: 0, y: 0 }, 1, z, 300, 100);
    expect(cam.x).toBeCloseTo(once.x, 6);
    expect(cam.y).toBeCloseTo(once.y, 6);
  });
});

describe('two fingers on a touch screen', () => {
  it('zooms by how far the fingers spread, about the point between them', () => {
    const r = readPinch({ x: 100, y: 100 }, { x: 200, y: 100 }, { x: 50, y: 100 }, { x: 250, y: 100 });
    expect(r).toEqual({ factor: 2, x: 150, y: 100, dx: 0, dy: 0 });
  });

  it('moves the map when both fingers move the same way', () => {
    const r = readPinch({ x: 100, y: 100 }, { x: 200, y: 100 }, { x: 110, y: 130 }, { x: 210, y: 130 });
    expect(r.factor).toBe(1);
    expect([r.dx, r.dy]).toEqual([10, 30]);
  });

  it('does not zoom on fingers that touch', () => {
    expect(readPinch({ x: 100, y: 100 }, { x: 100, y: 100 }, { x: 90, y: 100 }, { x: 110, y: 100 }).factor).toBe(1);
  });
});

describe('showing the whole office', () => {
  it('keeps to that limit when clamping and stepping', () => {
    expect(clampZoom(0.2)).toBe(MIN_ZOOM);
    expect(clampZoom(0.2, 0.2)).toBe(0.2);
    expect(clampZoom(0.05, 0.2)).toBe(0.2);
    // Stepping out from the lowest stop reaches the limit of this office, and stops there.
    expect(stepZoom(MIN_ZOOM, -1)).toBe(MIN_ZOOM);
    expect(stepZoom(MIN_ZOOM, -1, 0.2)).toBe(0.2);
    expect(stepZoom(0.2, -1, 0.2)).toBe(0.2);
    // And back in from below the stops, onto the first of them.
    expect(stepZoom(0.2, 1, 0.2)).toBe(ZOOM_STOPS[0]);
  });
});

describe('two fingers on a trackpad, inside Teams and outside', () => {
  const pad = (deltaY: number, deltaX = 0, timeStamp = 0): WheelLike => ({ deltaX, deltaY, deltaMode: 0, ctrlKey: false, metaKey: false, timeStamp, wheelDeltaY: -deltaY * 3 + 1 });
  it('zooms by the plain wheel only where the office is hosted inside Teams', () => {
    expect(plainWheel(true)).toBe('zoom');
    expect(plainWheel(false)).toBe('pan');
  });
  it('moves the map outside Teams, as before', () => {
    expect(readWheel(pad(12, 3), { at: -1e9, pad: false })).toEqual({ kind: 'pan', dx: 3, dy: 12 });
    expect(readWheel(pad(12, 3), { at: -1e9, pad: false }, 800, 'pan')).toEqual({ kind: 'pan', dx: 3, dy: 12 });
  });
  it('zooms inside Teams: fingers up zooms in, down zooms out, gently and with a limit', () => {
    const inward = readWheel(pad(-10), { at: -1e9, pad: false }, 800, 'zoom');
    const out = readWheel(pad(10), { at: -1e9, pad: false }, 800, 'zoom');
    expect(inward.kind).toBe('zoom');
    expect(inward.kind === 'zoom' && inward.factor).toBeGreaterThan(1);
    expect(out.kind === 'zoom' && out.factor).toBeLessThan(1);
    expect((inward.kind === 'zoom' ? inward.factor : 0) * (out.kind === 'zoom' ? out.factor : 0)).toBeCloseTo(1, 9);
    // A flick is one large event: it does not throw the map across all stops.
    const flick = readWheel(pad(-900), { at: -1e9, pad: false }, 800, 'zoom');
    expect(flick.kind === 'zoom' && flick.factor).toBeLessThan(1.3);
  });
  it('does not move or zoom on a sideways slide there: the map is dragged', () => {
    expect(readWheel(pad(2, 30), { at: -1e9, pad: false }, 800, 'zoom')).toEqual({ kind: 'pan', dx: 0, dy: 0 });
    expect(readWheel(pad(0, 30), { at: -1e9, pad: false }, 800, 'zoom')).toEqual({ kind: 'pan', dx: 0, dy: 0 });
  });
  it('leaves a pinch and a mouse wheel as they are in both', () => {
    for (const plain of ['pan', 'zoom'] as const) {
      const pinch = readWheel({ ...pad(-5), ctrlKey: true }, { at: -1e9, pad: false }, 800, plain);
      expect(pinch.kind === 'zoom' && pinch.factor).toBeGreaterThan(1);
      const notch = readWheel({ deltaX: 0, deltaY: 100, deltaMode: 0, ctrlKey: false, metaKey: false, timeStamp: 0, wheelDeltaY: -120 }, { at: -1e9, pad: false }, 800, plain);
      expect(notch).toEqual({ kind: 'zoom', factor: 1 / NOTCH_ZOOM });
    }
  });
});
