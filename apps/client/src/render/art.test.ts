import { CATALOGUE, compileFloor, type Layout, type Outfit } from '@vo/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FRAME_H, FRAME_W, FURNITURE_TOP, HAIR, HEAD_BOX, LOOKS, SHEET_COLS, SKIN, avatarSheet, floorImage, hasFront, variantImage } from './art.ts';
import { unmapped } from './colourise.ts';
import { DAY, PLAN_FILL, PLAN_INK, PLAN_LINE } from './palette.ts';
import { demoLayout } from './world/preview.ts';
import { installSoftCanvas, pixelsOf } from './world/soft.ts';
import { forgetSprites } from './world/themed.ts';
import { readFileSync } from 'node:fs';

let undo: () => void;
beforeAll(() => { undo = installSoftCanvas(); });
afterAll(() => { forgetSprites(); undo(); });

const THEMES = ['day', 'evening', 'plan'] as const;
const colours = (canvas: HTMLCanvasElement): Set<string> => {
  const d = pixelsOf(canvas).data, out = new Set<string>();
  for (let i = 0; i < d.length; i += 4) if (d[i + 3] === 255) out.add('#' + [d[i], d[i + 1], d[i + 2]].map(v => v.toString(16).padStart(2, '0')).join(''));
  return out;
};
const outfit: Outfit = { body: 1, hair: 2, hairColor: 3, top: 1, bottom: 0, hat: 0, glasses: 1, beard: 0, topStyle: 2, bottomStyle: 0, shoes: 0 };

describe('the furniture', () => {
  it('paints every variant of the catalogue in every world, in every look', () => {
    for (const id of Object.keys(CATALOGUE)) for (const theme of THEMES) for (let look = 0; look < (LOOKS[id] ?? 1); look++) {
      const img = variantImage(id, 'base', look, theme);
      expect(img.width, id).toBe(CATALOGUE[id].w * 32);
      expect(img.height, id).toBe(CATALOGUE[id].h * 32 + FURNITURE_TOP);
      expect(colours(img).size, `${id} in ${theme}`).toBeGreaterThan(0);
      if (hasFront(id)) expect(variantImage(id, 'front', look, theme).width).toBe(img.width);
    }
  });
  it('uses no colour that is not a key of the palette', () => {
    const strays: string[] = [];
    for (const id of Object.keys(CATALOGUE)) for (let look = 0; look < (LOOKS[id] ?? 1); look++) for (const layer of ['base', 'front'] as const) {
      for (const hex of unmapped(pixelsOf(variantImage(id, layer, look, 'day')))) strays.push(`${id}:${hex}`);
    }
    expect(strays).toEqual([]);
  });
  it('keeps a sprite: the same image the second time, the Day image untouched by a recolour', () => {
    const day = variantImage('plant', 'base', 1, 'day'), before = [...pixelsOf(day).data];
    expect(variantImage('plant', 'base', 1, 'evening')).toBe(variantImage('plant', 'base', 1, 'evening'));
    expect(variantImage('plant', 'base', 1, 'evening')).not.toBe(day);
    expect([...pixelsOf(day).data]).toEqual(before);
  });
  it('draws the plan in three tones only, and quiet things as a grey outline', () => {
    const plan = new Set([PLAN_FILL, PLAN_INK, PLAN_LINE]);
    for (const id of ['couch', 'shelf', 'table-l', 'plant', 'coffee']) for (const c of colours(variantImage(id, 'base', 0, 'plan'))) expect(plan.has(c), `${id} ${c}`).toBe(true);
    expect([...colours(variantImage('couch', 'base', 0, 'plan', { quiet: true }))]).toEqual([PLAN_LINE]);
    expect([...colours(variantImage('rug', 'base', 0, 'plan'))]).toEqual([PLAN_LINE]);
  });
  it('gives a chair the fabric it is asked for', () => {
    expect(colours(variantImage('chair-down', 'base', 0, 'day', { fabric: 'r1' })).has(DAY.r1)).toBe(true);
    expect(colours(variantImage('chair-down', 'base', 0, 'day', { fabric: 'g1' })).has(DAY.r1)).toBe(false);
  });
  it('throws a contact shadow, and none from the part that covers a person', () => {
    const translucent = (c: HTMLCanvasElement): number => { const d = pixelsOf(c).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 0 && d[i] < 255) n++; return n; };
    expect(translucent(variantImage('shelf', 'base', 0, 'day'))).toBeGreaterThan(0);
    expect(translucent(variantImage('rug', 'base', 0, 'day'))).toBe(0);
    expect(translucent(variantImage('chair-up', 'front', 0, 'day'))).toBe(0);
    expect(translucent(variantImage('shelf', 'base', 0, 'plan'))).toBe(0);
  });
});

describe('the figures', () => {
  it('paints a sheet of six columns and four rows in every world', () => {
    for (const theme of THEMES) {
      const sheet = avatarSheet(outfit, theme);
      expect(sheet.width).toBe(FRAME_W * SHEET_COLS);
      expect(sheet.height).toBe(FRAME_H * 4);
    }
    expect(avatarSheet(outfit, 'day')).toBe(avatarSheet({ ...outfit }, 'day'));
  });
  it('paints every skin tone and every hair the outfit dialog offers', () => {
    for (let body = 0; body < SKIN.length; body++) for (let hairColor = 0; hairColor < HAIR.length; hairColor += 4) for (let hair = 0; hair < 12; hair += 5) {
      expect(colours(avatarSheet({ ...outfit, body, hair, hairColor })).size).toBeGreaterThan(4);
    }
  });
  it('outlines people in the ink, by day and at night, and in white on the plan', () => {
    expect(colours(avatarSheet(outfit, 'day')).has(DAY.n1)).toBe(true);
    expect(colours(avatarSheet(outfit, 'evening')).has(DAY.n0)).toBe(true);
    expect(colours(avatarSheet(outfit, 'plan')).has(PLAN_INK)).toBe(true);
  });
  it('mirrors the row that looks left from the row that looks right', () => {
    const d = pixelsOf(avatarSheet(outfit, 'day')), W = d.width;
    for (let y = 0; y < FRAME_H; y++) for (let x = 0; x < FRAME_W; x++) {
      const left = ((FRAME_H + y) * W + x) * 4, right = ((2 * FRAME_H + y) * W + (FRAME_W - 1 - x)) * 4;
      expect(d.data[left + 3]).toBe(d.data[right + 3]);
    }
  });
  it('keeps the head where the portraits look for it', () => {
    expect(HEAD_BOX).toEqual({ x: 4, y: 19, size: 24 });
    const d = pixelsOf(avatarSheet(outfit, 'day'));
    let inside = 0;
    for (let y = HEAD_BOX.y; y < HEAD_BOX.y + HEAD_BOX.size; y++) for (let x = HEAD_BOX.x; x < HEAD_BOX.x + HEAD_BOX.size; x++) if (d.data[(y * d.width + x) * 4 + 3]) inside++;
    expect(inside).toBeGreaterThan(150);
  });
});

describe('the floor', () => {
  const layout: Layout = demoLayout();
  it('is as large as the map in every world, and the same image the second time', () => {
    const floor = compileFloor(layout);
    for (const theme of THEMES) {
      const img = floorImage(layout, floor, theme);
      expect([img.width, img.height]).toEqual([layout.width * 32, layout.height * 32]);
      expect(floorImage(layout, floor, theme)).toBe(img);
    }
  });
});

