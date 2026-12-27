import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { colourise, hexOfPixel, indexise, unmapped } from './colourise.ts';
import { DAY, EVENING, KEYS, PLAN_FILL, PLAN_INK, PLAN_LINE, eveningOfPeople, hexToRgb, table } from './palette.ts';
import { installSoftCanvas, pixelsOf } from './world/soft.ts';
import { SHADOW_ALPHA, canvasOf, contactShadow, p } from './world/sprite.ts';

let undo: () => void;
beforeAll(() => { undo = installSoftCanvas(); });
afterAll(() => undo());

/** One pixel of every key in a row, then a literal that is no key. */
function swatch(): HTMLCanvasElement {
  const c = canvasOf(KEYS.length + 1, 1);
  KEYS.forEach((k, i) => p(c, i, 0, 1, 1, DAY[k]));
  p(c, KEYS.length, 0, 1, 1, '#123456');
  return c.canvas;
}

describe('one drawing, three worlds', () => {
  it('reads the key behind every pixel', () => {
    const { index, rest } = indexise(pixelsOf(swatch()));
    KEYS.forEach((_, i) => expect(index[i]).toBe(i + 1));
    expect(index[KEYS.length]).toBe(0);
    expect(rest[KEYS.length]).toBe(0x123456);
    expect(unmapped(pixelsOf(swatch()))).toEqual(['#123456']);
  });
  it('goes from Day to the index and back to Day without changing a byte', () => {
    const src = swatch(), img = pixelsOf(src), { index, alpha, rest } = indexise(img);
    const back = new Uint8ClampedArray(img.data.length);
    for (let i = 0; i < index.length; i++) {
      const [r, g, b] = index[i] ? hexToRgb(DAY[KEYS[index[i] - 1]]) : [rest[i] >> 16, (rest[i] >> 8) & 255, rest[i] & 255];
      back.set([r, g, b, alpha[i]], i * 4);
    }
    expect([...back]).toEqual([...img.data]);
    expect(colourise(src, 'day')).toBe(src);
  });
  it('writes the evening from the evening table, and leaves the source alone', () => {
    const src = swatch(), before = [...pixelsOf(src).data];
    const d = pixelsOf(colourise(src, 'evening')).data;
    KEYS.forEach((k, i) => expect(hexOfPixel(d, i)).toBe(EVENING[k]));
    expect([...pixelsOf(src).data]).toEqual(before);
  });
  it('writes the quiet variant from the quiet table', () => {
    const d = pixelsOf(colourise(swatch(), 'day', { quiet: true })).data, t = table('day', true);
    KEYS.forEach((k, i) => expect(hexOfPixel(d, i)).toBe(t[k]));
    expect(hexOfPixel(d, KEYS.indexOf('e_screen'))).toBe(DAY.e_screen);
  });
  it('draws the plan as a white outline around a dark fill, with what gives light in white', () => {
    const c = canvasOf(7, 7);
    p(c, 1, 1, 5, 5, DAY.w4); p(c, 3, 3, 1, 1, DAY.e_screen);
    const d = pixelsOf(colourise(c.canvas, 'plan')).data;
    expect(hexOfPixel(d, 1 * 7 + 1)).toBe(PLAN_INK);
    expect(hexOfPixel(d, 2 * 7 + 2)).toBe(PLAN_FILL);
    expect(hexOfPixel(d, 3 * 7 + 3)).toBe(PLAN_INK);
    const q = pixelsOf(colourise(c.canvas, 'plan', { quiet: true })).data;
    expect(hexOfPixel(q, 1 * 7 + 1)).toBe(PLAN_LINE);
    expect(q[(2 * 7 + 2) * 4 + 3]).toBe(0);
  });
  it('knows a contact shadow by its alpha: deeper in the evening, gone on the plan', () => {
    const c = canvasOf(8, 8);
    p(c, 1, 1, 4, 4, DAY.w4); contactShadow(c, 0);
    const at = (5 * 8 + 5) * 4 + 3;
    expect(pixelsOf(c.canvas).data[at]).toBe(SHADOW_ALPHA);
    expect(pixelsOf(colourise(c.canvas, 'evening')).data[at]).toBe(Math.round(SHADOW_ALPHA * 0.32 / 0.18));
    expect(pixelsOf(colourise(c.canvas, 'plan')).data[at]).toBe(0);
  });
  it('is gentler with people, whose colours are no keys', () => {
    const c = canvasOf(2, 1);
    p(c, 0, 0, 1, 1, '#f6d8c0'); p(c, 1, 0, 1, 1, DAY.n1);
    const d = pixelsOf(colourise(c.canvas, 'evening', { people: true })).data;
    expect(hexOfPixel(d, 0)).toBe(eveningOfPeople('#f6d8c0'));
    expect(hexOfPixel(d, 1)).toBe(DAY.n0);
    expect(hexOfPixel(pixelsOf(colourise(c.canvas, 'plan', { people: true })).data, 0)).toBe('#f6d8c0');
  });
});
