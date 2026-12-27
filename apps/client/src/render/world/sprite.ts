/**
 * The tools every painter of the world shares: a canvas of whole pixels, rectangles and rows from
 * palette keys, the selective outline and the contact shadow (docs/architecture/03-rendering.md).
 * Painters draw with Day colours only; `render/colourise.ts` makes the other worlds from the result.
 */
import { DAY, RAMPS, hexToRgb, type Key } from '../palette.ts';

export type Ctx = CanvasRenderingContext2D;

/** Extra room above the footprint of a piece of furniture, for parts that stand up. */
export const FURNITURE_TOP = 28;

export function canvasOf(w: number, h: number): Ctx {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w)); canvas.height = Math.max(1, Math.round(h));
  const c = canvas.getContext('2d', { willReadFrequently: true })!;
  c.imageSmoothingEnabled = false;
  return c;
}
/** One filled rectangle of whole pixels. */
export function p(c: Ctx, x: number, y: number, w: number, h: number, color: string): void {
  if (w <= 0 || h <= 0) return;
  c.fillStyle = color;
  c.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
}
/** A filled ellipse made of pixel rows. */
export function ellipse(c: Ctx, cx: number, cy: number, rx: number, ry: number, color: string): void {
  for (let yy = -ry; yy <= ry; yy++) {
    const half = Math.round(rx * Math.sqrt(1 - (yy / ry) ** 2));
    p(c, cx - half, cy + yy, half * 2, 1, color);
  }
}
/** A frame of thickness `t`. */
export function border(c: Ctx, x: number, y: number, w: number, h: number, t: number, color: string): void {
  p(c, x, y, w, t, color); p(c, x, y + h - t, w, t, color); p(c, x, y, t, h, color); p(c, x + w - t, y, t, h, color);
}
/** Paints a block of rows: one letter per pixel, looked up in `map`; a letter that is not in it stays empty. */
export function grid(c: Ctx, x: number, y: number, rows: readonly string[], map: Readonly<Record<string, string>>): void {
  for (let j = 0; j < rows.length; j++) {
    const row = rows[j];
    for (let i = 0; i < row.length; i++) { const color = map[row[i]]; if (color) p(c, x + i, y + j, 1, 1, color); }
  }
}
/** A stable pseudo-random number in [0, 1) for a seed. */
export const rnd = (seed: number): number => {
  let h = Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
/** A stable whole number for two whole numbers. */
export const hash = (a: number, b: number): number => {
  let h = (Math.imul(a, 374761393) + Math.imul(b, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
};

// ---- keys behind colours ---------------------------------------------------------------------

const pack = (r: number, g: number, b: number): number => (r << 16) | (g << 8) | b;
const BY_RGB = new Map<number, Key>((Object.keys(DAY) as Key[]).map(k => { const [r, g, b] = hexToRgb(DAY[k]); return [pack(r, g, b), k]; }));
/** The key a Day colour belongs to, if it is one. */
export const keyOfRgb = (r: number, g: number, b: number): Key | undefined => BY_RGB.get(pack(r, g, b));
export const keyOfHex = (hex: string): Key | undefined => { const [r, g, b] = hexToRgb(hex); return keyOfRgb(r, g, b); };

const RAMP_OF = new Map<Key, readonly Key[]>();
for (const ramp of RAMPS) for (const k of ramp) RAMP_OF.set(k, ramp);
/**
 * A tone of the same material: `steps` along its ramp, darker below zero. Replaces the old
 * `shade(hex, factor)`, which multiplied RGB and so never shifted the hue. A colour that is not a
 * pigment (what a person wears) is still multiplied.
 */
export function tone(hex: string, steps: number): string {
  const key = keyOfHex(hex), ramp = key && RAMP_OF.get(key);
  if (!key || !ramp) {
    const f = steps < 0 ? 0.8 ** -steps : 1.15 ** steps;
    const [r, g, b] = hexToRgb(hex).map(v => Math.max(0, Math.min(255, Math.round(v * f))));
    return '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('');
  }
  return DAY[ramp[Math.max(0, Math.min(ramp.length - 1, ramp.indexOf(key) + steps))]];
}

/** The outline of a material: its dark key, and the lighter one for edges that face the light (top and west). */
const OUTLINES: Partial<Record<Key, readonly [Key, Key]>> = {};
const outlines = (keys: readonly Key[], dark: Key, light: Key): void => { for (const k of keys) OUTLINES[k] = [dark, light]; };
outlines(['n0', 'n1', 'n2'], 'n1', 'n2');
outlines(['n3', 'n4', 'n5', 'n6', 'n7', 'n8', 'e_standby', 'glass', 'canal', 'rugB', 'bay1', 'cviolet'], 'n3', 'n4');
outlines(['k1', 'k2', 'k3', 'k4', 'k5', 'rugH'], 'k1', 'k2');
outlines(['w1', 'w2', 'w3', 'w4', 'w5', 'w6', 'fo1', 'fo2', 'fo3', 'bay4'], 'w1', 'w2');
outlines(['s1', 's2', 's3'], 'n4', 'n5');
outlines(['y1', 'y2', 'y3', 'y4', 'y5', 'e_screen', 'e_lamp', 'e_window'], 'y1', 'y2');
outlines(['p1', 'p2', 'p3', 'p4', 'l1', 'l2', 'bay3', 'cgreen'], 'p1', 'p2');
outlines(['c1', 'c2', 'c3'], 'c1', 'c1');
outlines(['v1', 'v2', 'v3'], 'v1', 'v1');
outlines(['r1', 'r2', 'r3', 'bay2'], 'r1', 'r1');
outlines(['g1', 'g2', 'g3', 'g4'], 'g1', 'g2');
outlines(['a1', 'a2', 'a3'], 'a1', 'a1');

/** The alpha a contact shadow is painted with. `colourise` knows a shadow by it: nothing else in a sprite is translucent. */
export const SHADOW_ALPHA = 46;

/**
 * Draws a one pixel outline around everything painted so far.
 * `ink`: one colour all round, which only people get. Otherwise the outline takes the dark key of
 * the material it borders, and the lighter one where the material lies below or east of it, so the
 * edges that face the light from the north-west stay soft.
 */
export function outline(c: Ctx, ink?: string): void {
  const w = c.canvas.width, h = c.canvas.height;
  const img = c.getImageData(0, 0, w, h), d = img.data;
  const solid = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) solid[i] = d[i * 4 + 3] === 255 ? 1 : 0;
  const one = ink ? hexToRgb(ink) : null;
  const put = (i: number, rgb: readonly number[]) => { d[i * 4] = rgb[0]; d[i * 4 + 1] = rgb[1]; d[i * 4 + 2] = rgb[2]; d[i * 4 + 3] = 255; };
  const cache = new Map<Key, [readonly number[], readonly number[]]>();
  const of = (i: number, lit: boolean): readonly number[] => {
    const key = keyOfRgb(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]);
    const pair = key && OUTLINES[key];
    if (!key || !pair) return hexToRgb(DAY.n2);
    let rgb = cache.get(key);
    if (!rgb) { rgb = [hexToRgb(DAY[pair[0]]), hexToRgb(DAY[pair[1]])]; cache.set(key, rgb); }
    return rgb[lit ? 1 : 0];
  };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (solid[i]) continue;
    const below = y < h - 1 && solid[i + w], right = x < w - 1 && solid[i + 1], above = y > 0 && solid[i - w], left = x > 0 && solid[i - 1];
    if (!below && !right && !above && !left) continue;
    if (one) put(i, one);
    // The outline pixel sits on the lit side when the material is below it or east of it.
    else if (above) put(i, of(i - w, false));
    else if (left) put(i, of(i - 1, false));
    else if (below) put(i, of(i + w, true));
    else put(i, of(i + 1, true));
  }
  c.putImageData(img, 0, 0);
}

/**
 * The contact shadow: what stands on the floor (rows from `from` down), shifted east and south,
 * hard-edged, in ink at 18 %. It only falls where the sprite is empty.
 */
export function contactShadow(c: Ctx, from: number, dx = 2, dy = 2): void {
  const w = c.canvas.width, h = c.canvas.height;
  const img = c.getImageData(0, 0, w, h), d = img.data;
  const [r, g, b] = hexToRgb(DAY.n1);
  const solid = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) solid[i] = d[i * 4 + 3] === 255 ? 1 : 0;
  for (let y = Math.max(from + dy, 0); y < h; y++) for (let x = dx; x < w; x++) {
    const i = y * w + x;
    if (solid[i] || !solid[i - dy * w - dx]) continue;
    d[i * 4] = r; d[i * 4 + 1] = g; d[i * 4 + 2] = b; d[i * 4 + 3] = SHADOW_ALPHA;
  }
  c.putImageData(img, 0, 0);
}

/** A copy of a canvas, mirrored left to right. */
export function mirrored(src: HTMLCanvasElement): HTMLCanvasElement {
  const w = src.width, h = src.height;
  const from = src.getContext('2d')!.getImageData(0, 0, w, h), out = canvasOf(w, h), to = out.createImageData(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const a = (y * w + x) * 4, b = (y * w + (w - 1 - x)) * 4;
    to.data[b] = from.data[a]; to.data[b + 1] = from.data[a + 1]; to.data[b + 2] = from.data[a + 2]; to.data[b + 3] = from.data[a + 3];
  }
  out.putImageData(to, 0, 0);
  return out.canvas;
}
/** A copy of a canvas, each pixel `k` times as large. */
export function scaled(src: HTMLCanvasElement, k: number): HTMLCanvasElement {
  if (k === 1) return src;
  const w = src.width, h = src.height;
  const from = src.getContext('2d')!.getImageData(0, 0, w, h), out = canvasOf(w * k, h * k), to = out.createImageData(w * k, h * k);
  for (let y = 0; y < h * k; y++) for (let x = 0; x < w * k; x++) {
    const a = (Math.floor(y / k) * w + Math.floor(x / k)) * 4, b = (y * w * k + x) * 4;
    to.data[b] = from.data[a]; to.data[b + 1] = from.data[a + 1]; to.data[b + 2] = from.data[a + 2]; to.data[b + 3] = from.data[a + 3];
  }
  out.putImageData(to, 0, 0);
  return out.canvas;
}

const shrinks = new WeakMap<HTMLCanvasElement, Map<number, HTMLCanvasElement>>();
/**
 * A copy of a sprite at `k` times its size, for the overview. Smaller: every pixel is the average of
 * what of the sprite it covers, weighted by how much of it, so the colours stay the sprite's own and
 * nothing thin falls out. Larger: the nearest pixel, as the detail level scales. Kept per size.
 */
export function shrunk(src: HTMLCanvasElement, k: number): HTMLCanvasElement {
  const key = Math.round(k * 4096);
  let sizes = shrinks.get(src);
  const kept = sizes?.get(key);
  if (kept) return kept;
  const w = src.width, h = src.height, W = Math.max(1, Math.round(w * k)), H = Math.max(1, Math.round(h * k));
  const from = src.getContext('2d')!.getImageData(0, 0, w, h).data, out = canvasOf(W, H), to = out.createImageData(W, H);
  // How much of each column (row) of the sprite falls into each column (row) of the copy.
  const spans = (n: number, m: number): { from: number; to: number; wt: number[] }[] => Array.from({ length: m }, (_, i) => {
    const a = i * n / m, b = (i + 1) * n / m, lo = Math.floor(a), hi = Math.min(n, Math.ceil(b)), wt: number[] = [];
    for (let j = lo; j < hi; j++) wt.push(Math.min(b, j + 1) - Math.max(a, j));
    return { from: lo, to: hi, wt };
  });
  if (k >= 1) {
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const a = (Math.min(h - 1, Math.floor(y * h / H)) * w + Math.min(w - 1, Math.floor(x * w / W))) * 4, b = (y * W + x) * 4;
      to.data[b] = from[a]; to.data[b + 1] = from[a + 1]; to.data[b + 2] = from[a + 2]; to.data[b + 3] = from[a + 3];
    }
  } else {
    const xs = spans(w, W), ys = spans(h, H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const sx = xs[x], sy = ys[y];
      let r = 0, g = 0, bl = 0, al = 0, area = 0;
      for (let j = sy.from; j < sy.to; j++) for (let i = sx.from; i < sx.to; i++) {
        const wt = sy.wt[j - sy.from] * sx.wt[i - sx.from], a = (j * w + i) * 4, al1 = from[a + 3] * wt;
        r += from[a] * al1; g += from[a + 1] * al1; bl += from[a + 2] * al1; al += al1; area += wt;
      }
      const b = (y * W + x) * 4;
      if (al > 0) { to.data[b] = Math.round(r / al); to.data[b + 1] = Math.round(g / al); to.data[b + 2] = Math.round(bl / al); to.data[b + 3] = Math.round(al / area); }
    }
  }
  out.putImageData(to, 0, 0);
  if (!sizes) { sizes = new Map(); shrinks.set(src, sizes); }
  sizes.set(key, out.canvas);
  return out.canvas;
}
