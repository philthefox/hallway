import { TILE } from '@vo/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { unmapped } from '../colourise.ts';
import { DAY, PLAN_FILL, PLAN_INK, PLAN_LINE, type WorldThemeName } from '../palette.ts';
import { BUSY, BUSY_NAMES, DAYLIGHT, EVENT_SLOTS, PHASES, STAGE_COLOURS, TICKER_ICONS, TICKER_WINDOW, WEATHERS, busyFrameAt, busyImage, busyStrip, phaseOf, pipelineColumns, restState, type BusyArt } from './busy.ts';
import { installSoftCanvas, pixelsOf } from './soft.ts';
import { FURNITURE_TOP } from './sprite.ts';
import { forgetSprites } from './themed.ts';

let undo: () => void;
beforeAll(() => { undo = installSoftCanvas(); });
afterAll(() => { forgetSprites(); undo(); });

const THEMES: readonly WorldThemeName[] = ['day', 'evening', 'plan'];
const opaque = (canvas: HTMLCanvasElement): number => { const d = pixelsOf(canvas).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] === 255) n++; return n; };
const hexes = (canvas: HTMLCanvasElement): Set<string> => {
  const d = pixelsOf(canvas).data, out = new Set<string>();
  for (let i = 0; i < d.length; i += 4) if (d[i + 3] === 255) out.add('#' + [d[i], d[i + 1], d[i + 2]].map(v => v.toString(16).padStart(2, '0')).join(''));
  return out;
};
const same = (a: HTMLCanvasElement, b: HTMLCanvasElement): boolean => { const x = pixelsOf(a).data, y = pixelsOf(b).data; return x.length === y.length && x.every((v, i) => v === y[i]); };
const every = function* (): Generator<[string, BusyArt, string, number, number]> {
  for (const name of BUSY_NAMES) {
    const art: BusyArt = BUSY[name];
    for (const [state, s] of Object.entries(art.states)) for (let f = 0; f < s.frames; f++) for (let look = 0; look < (art.looks ?? 1); look++) yield [name, art, state, f, look];
  }
};

describe('the busy office art', () => {
  it('paints every frame of every state of every sprite, at its size, in every world', () => {
    for (const [name, art, state, f, look] of every()) for (const theme of THEMES) {
      const img = busyImage(name as keyof typeof BUSY, state, f, theme, { look });
      expect([img.width, img.height], `${name} ${state} ${f}`).toEqual([art.w, art.h]);
      expect(opaque(img), `${name} ${state} ${f} ${look} in ${theme}`).toBeGreaterThan(0);
    }
  });
  it('sizes objects by tiles, so they drop into any floor plan like a catalogue variant', () => {
    for (const name of BUSY_NAMES) {
      const art: BusyArt = BUSY[name];
      if (!art.tiles) continue;
      expect(art.w, name).toBe(art.tiles[0] * TILE);
      expect(art.h, name).toBe(art.tiles[1] * TILE + FURNITURE_TOP);
      expect(art.anchor, name).toEqual([0, FURNITURE_TOP]);
    }
  });
  it('uses no colour that is not a key of the palette, and no teal: teal is you', () => {
    const strays: string[] = [], teal = new Set([DAY.a1, DAY.a2, DAY.a3]);
    for (const [name, , state, f, look] of every()) {
      const img = busyImage(name as keyof typeof BUSY, state, f, 'day', { look });
      for (const hex of unmapped(pixelsOf(img))) strays.push(`${name}:${state}:${hex}`);
      for (const hex of hexes(img)) if (teal.has(hex)) strays.push(`${name}:${state}:teal`);
    }
    expect(strays).toEqual([]);
  });
  it('moves in every animated state: no two neighbouring frames are the same picture', () => {
    for (const name of BUSY_NAMES) for (const [state, s] of Object.entries((BUSY[name] as BusyArt).states)) {
      for (let f = 1; f < s.frames; f++) expect(same(busyImage(name, state, f - 1), busyImage(name, state, f)), `${name} ${state} ${f}`).toBe(false);
    }
  });
  it('tells its states apart where they stand for data', () => {
    const distinct = (name: keyof typeof BUSY, states: readonly string[]): void => {
      for (let i = 1; i < states.length; i++) expect(same(busyImage(name, states[i - 1]), busyImage(name, states[i])), `${name} ${states[i]}`).toBe(false);
    };
    distinct('lead-mailbox', ['empty', 'one', 'two', 'many']);
    distinct('okr-thermometer', Array.from({ length: 11 }, (_, i) => `l${i}`));
    distinct('sprint-board', ['p0', 'p25', 'p50', 'p75', 'p100']);
    distinct('streak-plant', ['s0', 's1', 's2', 's3', 's4', 's5']);
    distinct('coffee-jar', ['empty', 'low', 'half', 'full']);
    distinct('pipeline-board', ['cols-4', 'cols-5', 'cols-6']);
    distinct('ticker-icon', TICKER_ICONS);
    for (const w of WEATHERS) distinct('window', PHASES.map(ph => `${w}-${ph}`));
    for (let look = 1; look < STAGE_COLOURS.length; look++) expect(same(busyImage('pipeline-note', 'rest', 0, 'day', { look }), busyImage('pipeline-note', 'rest', 0, 'day', { look: look - 1 }))).toBe(false);
  });
  it('mirrors what walks left from what walks right', () => {
    const r = pixelsOf(busyImage('pet-cat', 'walk-right', 1)), l = pixelsOf(busyImage('pet-cat', 'walk-left', 1)), w = r.width;
    for (let y = 0; y < r.height; y++) for (let x = 0; x < w; x++) expect(l.data[(y * w + (w - 1 - x)) * 4 + 3]).toBe(r.data[(y * w + x) * 4 + 3]);
  });
  it('draws the plan in its three tones, and keeps a sprite once painted', () => {
    const plan = new Set([PLAN_FILL, PLAN_INK, PLAN_LINE]);
    for (const name of ['gong', 'pipeline-board', 'okr-thermometer', 'pet-dog'] as const) for (const c of hexes(busyImage(name, restState(name), 0, 'plan'))) expect(plan.has(c), `${name} ${c}`).toBe(true);
    expect(busyImage('gong', 'strike', 2, 'evening')).toBe(busyImage('gong', 'strike', 2, 'evening'));
    expect(busyImage('gong')).not.toBe(busyImage('gong', 'idle', 0, 'evening'));
  });
  it('lays a strip of all frames side by side', () => {
    const strip = busyStrip('confetti', 'burst');
    expect([strip.width, strip.height]).toEqual([96 * 8, 64]);
  });
  it('says which frame is due, holds a still under reduced motion and ends a state that does not loop', () => {
    expect(busyFrameAt('steam', 'loop', 0)).toBe(0);
    expect(busyFrameAt('steam', 'loop', 800)).toBe(0);
    expect(busyFrameAt('steam', 'loop', 260)).toBe(1);
    expect(busyFrameAt('gong', 'strike', 450)).toBe(4);
    expect(busyFrameAt('gong', 'strike', 500)).toBe(-1);
    expect(busyFrameAt('check-pop', 'pop', 0, true)).toBe(2);
    expect(busyFrameAt('lead-mailbox', 'drop', 0, true)).toBe(4);
  });
  it('gives the stage the windows and slots where screen-space text goes, inside the image', () => {
    const tick = BUSY['ticker-frame'];
    expect(TICKER_WINDOW.x + TICKER_WINDOW.w).toBeLessThanOrEqual(tick.w);
    for (const s of EVENT_SLOTS) expect(s.x + 15).toBeLessThanOrEqual(BUSY['event-board'].w);
    for (const n of [4, 5, 6]) { const cols = pipelineColumns(n); expect(cols).toHaveLength(n); expect(cols[n - 1].x + cols[n - 1].w).toBeLessThanOrEqual(96); }
  });
  it('knows the phase of the day, and only the Day world is tinted', () => {
    expect(phaseOf(3, 8, 16)).toBe('night');
    expect(phaseOf(9, 8, 16)).toBe('morning');
    expect(phaseOf(12, 8, 16)).toBe('midday');
    expect(phaseOf(15, 8, 16)).toBe('evening');
    expect(phaseOf(16.5, 8, 16)).toBe('evening');
    expect(phaseOf(17, 8, 16)).toBe('night');
    expect(DAYLIGHT.midday.alpha).toBe(0);
    for (const ph of PHASES) expect(DAYLIGHT[ph].alpha).toBeLessThanOrEqual(0.15);
  });
});
