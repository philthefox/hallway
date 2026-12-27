import { CATALOGUE, DESK_CHAIRS, DESK_ITEMS, DESK_SIDES, DESK_TECH, DESK_TOPS, compileFloor, type DeskKit, type Layout } from '@vo/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import layoutJson from '../../../../maps/fixtures/test-office.layout.json';
import { LOOKS, hasFront, variantImage } from './art.ts';
import type { WorldThemeName } from './palette.ts';
import { pieceImage, pieceLight, piecesOf } from './pieces.ts';
import { deskImages } from './world/desks.ts';
import { installSoftCanvas, pixelsOf } from './world/soft.ts';
import { shrunk } from './world/sprite.ts';
import { forgetSprites } from './world/themed.ts';

let undo: () => void;
beforeAll(() => { undo = installSoftCanvas(); });
afterAll(() => { forgetSprites(); undo(); });

const THEMES: readonly WorldThemeName[] = ['day', 'evening', 'plan'];
/** The colour of an image as the eye sees it from afar: the mean of its pixels, weighted by how opaque each is; and how much of it is covered. */
function meanOf(img: HTMLCanvasElement): { rgb: [number, number, number]; cover: number } {
  const d = pixelsOf(img).data;
  let r = 0, g = 0, b = 0, a = 0;
  for (let i = 0; i < d.length; i += 4) { const w = d[i + 3]; r += d[i] * w; g += d[i + 1] * w; b += d[i + 2] * w; a += w; }
  return { rgb: a ? [r / a, g / a, b / a] : [0, 0, 0], cover: a / 255 / (img.width * img.height) };
}
/** Shrunk to the tile of an overview (6 to 24 px for 32), an image keeps its colour and how much of its box it fills. */
function expectFaithful(img: HTMLCanvasElement, what: string): void {
  const was = meanOf(img);
  for (const k of [6 / 32, 15 / 32, 24 / 32]) {
    const now = meanOf(shrunk(img, k));
    for (let c = 0; c < 3; c++) if (Math.abs(now.rgb[c] - was.rgb[c]) > 1.5) expect.fail(`${what} at ${k}: colour ${now.rgb.map(Math.round)} instead of ${was.rgb.map(Math.round)}`);
    if (Math.abs(now.cover - was.cover) > 0.03) expect.fail(`${what} at ${k}: covers ${now.cover.toFixed(3)} instead of ${was.cover.toFixed(3)}`);
  }
}

describe('the furniture of the overview', () => {
  it('keeps the colour of every piece of the catalogue, in every look and world, at the size of the overview', () => {
    for (const id of Object.keys(CATALOGUE)) for (const theme of THEMES) for (let look = 0; look < (LOOKS[id] ?? 1); look++) {
      expectFaithful(variantImage(id, 'base', look, theme), `${id} look ${look} in ${theme}`);
      if (hasFront(id)) expectFaithful(variantImage(id, 'front', look, theme), `${id} (front) in ${theme}`);
    }
  });

  it('keeps the colour of every desk kit: every top, computer, thing on it, thing beside it and chair', () => {
    const kits: DeskKit[] = [
      ...DESK_TOPS.map((top): DeskKit => ({ top, chair: 'task', tech: [], items: [] })),
      ...DESK_TECH.map((k): DeskKit => ({ top: 'office', chair: 'task', tech: [{ k, at: 1 }], items: [] })),
      ...DESK_ITEMS.map((k): DeskKit => ({ top: 'simple', chair: 'task', tech: [], items: [{ k, at: 0 }] })),
      ...DESK_SIDES.map((k): DeskKit => ({ top: 'office', chair: 'task', tech: [], items: [], side: [{ k, at: 0 }] })),
    ];
    for (const theme of THEMES) {
      for (const kit of kits) for (const light of ['lit', 'quiet'] as const) expectFaithful(deskImages('desk', 1, light, theme, kit).back, `kit ${JSON.stringify(kit)} ${light} in ${theme}`);
      for (const chair of DESK_CHAIRS) expectFaithful(variantImage('chair-up', 'base', 0, theme, { chair, fabric: 'g1' }), `kit chair ${chair} in ${theme}`);
    }
  });

  it('shrinks to whole px of the size asked for, and keeps each size it made', () => {
    const img = variantImage('couch', 'base', 0, 'day');
    const small = shrunk(img, 15 / 32);
    expect(small.width).toBe(Math.round(img.width * 15 / 32)); expect(small.height).toBe(Math.round(img.height * 15 / 32));
    expect(shrunk(img, 15 / 32)).toBe(small);
    expect(shrunk(img, 1).width).toBe(img.width);
  });
});

describe('the pieces of the real office', () => {
  const layout = layoutJson as unknown as Layout, floor = compileFloor(layout), pieces = piecesOf(layout, floor);

  it('are every placed object of the floor, with the part in front of a person where it has one', () => {
    const known = floor.objects.filter(o => CATALOGUE[o.v]);
    expect(pieces.filter(p => p.layer === 'base')).toHaveLength(known.length);
    expect(pieces.filter(p => p.layer === 'front')).toHaveLength(known.filter(o => hasFront(o.v)).length);
  });
  it('give the desk of a person its kit and the chair at it the chair of that kit, pushed in while nobody is there', () => {
    const desks = pieces.filter(p => p.kind === 'desk' && p.v === 'desk');
    expect(desks.length).toBeGreaterThan(0);
    for (const d of desks) {
      expect(d.kit, String(d.id)).toBeTruthy();
      expect(d.desk, String(d.id)).toBeDefined();
      const chair = pieces.find(p => p.v === 'chair-up' && p.layer === 'base' && p.y === d.y + 1 && p.x >= d.x && p.x < d.x + 3);
      expect(chair?.chair, String(d.id)).toBe(d.kit!.chair);
      expect(chair?.tucks).toBe(true);
      expect(pieceImage(chair!, 'quiet', 'day').dy).toBeLessThan(0);
      expect(pieceImage(chair!, 'lit', 'day').dy).toBe(0);
    }
  });
  it('light what stands at a desk with the desk, and everything else as by day', () => {
    const desk = pieces.find(p => p.desk !== undefined)!, thing = pieces.find(p => p.desk === undefined && p.kind === 'thing')!;
    expect(pieceLight(desk, new Map([[desk.desk!, 'lit']]))).toBe('lit');
    expect(pieceLight(desk, new Map())).toBe('quiet');
    expect(pieceLight(thing, new Map([[desk.desk!, 'quiet']]))).toBe('lit');
  });
});
