/**
 * One drawing, three worlds. A sprite is painted once with Day colours; `indexise` reads which
 * palette key stands behind every pixel, and `colourise` writes the same pixels with another table:
 * Evening, Plan, or the quiet variant of either (docs/architecture/03-rendering.md).
 *
 * A colour that is no key takes the Evening formula as it is found: that is what people wear, which
 * is their choice and not a pigment of the world. A translucent pixel is a contact shadow, and
 * nothing else in a sprite is translucent.
 */
import {
  DAY, EVENING_RIM, KEYS, PLAN_FILL, PLAN_INK, PLAN_LINE, eveningOf, eveningOfPeople, hexToRgb, inkOf, isEmissive, luminance, quietOf, rgbToHex, shadowAlpha, table,
  type WorldThemeName,
} from './palette.ts';
import { canvasOf } from './world/sprite.ts';

const pack = (r: number, g: number, b: number): number => (r << 16) | (g << 8) | b;
/** Day colour to the number of its key, counted from 1. */
const INDEX = new Map<number, number>(KEYS.map((k, i) => { const [r, g, b] = hexToRgb(DAY[k]); return [pack(r, g, b), i + 1]; }));

/**
 * Which key every pixel is. `index` holds the number of the key counted from 1 (the order of
 * `KEYS`), 0 where the colour is no key; `alpha` is kept as painted; `rest` holds the colour itself
 * (0xRRGGBB) where it is no key, so the formula can still be applied to it.
 */
export function indexise(img: { data: Uint8ClampedArray; width: number; height: number }): { index: Uint8Array; alpha: Uint8Array; rest: Uint32Array } {
  const n = img.width * img.height, d = img.data;
  const index = new Uint8Array(n), alpha = new Uint8Array(n), rest = new Uint32Array(n);
  let last = -1, lastIndex = 0;
  for (let i = 0; i < n; i++) {
    const a = d[i * 4 + 3];
    alpha[i] = a;
    if (!a) continue;
    const rgb = pack(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]);
    if (rgb !== last) { last = rgb; lastIndex = INDEX.get(rgb) ?? 0; }
    index[i] = lastIndex;
    if (!lastIndex) rest[i] = rgb;
  }
  return { index, alpha, rest };
}

/** The colours of a sprite that are no key, each once. Translucent pixels (shadows) do not count. */
export function unmapped(img: { data: Uint8ClampedArray; width: number; height: number }): string[] {
  const { index, alpha, rest } = indexise(img), found = new Set<number>();
  for (let i = 0; i < index.length; i++) if (alpha[i] === 255 && !index[i]) found.add(rest[i]);
  return [...found].map(v => '#' + v.toString(16).padStart(6, '0'));
}

/** 256 x the luma under which an edge pixel gets the Evening rim. */
const RIM_BELOW = 256 * 62;

export interface ColouriseOptions {
  /** The quiet palette: where nobody is. In Plan, the outline in grey and nothing else. */
  quiet?: boolean;
  /** A figure: the gentler Evening formula for every colour, one ink all round, Day colours in Plan. */
  people?: boolean;
  /** Something that lies on the floor (a rug). In Plan it is its outline only. */
  flat?: boolean;
  /** Evening: an edge pixel that would be as dark as the floor is drawn in a lighter line, so the silhouette stays. */
  rim?: boolean;
}

/**
 * The sprite in the colours of a world. By day and not quiet, this is the sprite itself.
 * The answer is a new canvas of the same size; the source is not changed.
 */
export function colourise(src: HTMLCanvasElement, theme: WorldThemeName, o: ColouriseOptions = {}): HTMLCanvasElement {
  if (theme === 'day' && !o.quiet) return src;
  const w = src.width, h = src.height;
  const img = src.getContext('2d')!.getImageData(0, 0, w, h);
  const { index, alpha, rest } = indexise(img);
  const out = canvasOf(w, h), to = out.createImageData(w, h), d = to.data;
  const plan = theme === 'plan', evening = theme === 'evening';

  // What each key becomes.
  const t = table(theme, o.quiet);
  const dayInk = pack(...hexToRgb(DAY.n1)), ink = hexToRgb(inkOf(theme));
  const lut = new Uint8Array((KEYS.length + 1) * 3);
  KEYS.forEach((k, i) => {
    let hex = t[k];
    if (o.people) hex = personColour(DAY[k], theme, o.quiet);
    const [r, g, b] = hexToRgb(hex);
    lut[(i + 1) * 3] = r; lut[(i + 1) * 3 + 1] = g; lut[(i + 1) * 3 + 2] = b;
  });
  const others = new Map<number, number>();
  const other = (rgb: number): number => {
    let v = others.get(rgb);
    if (v === undefined) {
      const hex = '#' + rgb.toString(16).padStart(6, '0');
      const made = o.people ? personColour(hex, theme, o.quiet) : plan ? (luminance(hex) < 0.02 ? PLAN_LINE : PLAN_FILL) : evening ? eveningOf(o.quiet ? quietOf(hex) : hex) : quietOf(hex);
      v = pack(...hexToRgb(made));
      others.set(rgb, v);
    }
    return v;
  };

  const shade = Math.round(shadowAlpha(theme) / shadowAlpha('day') * 1000) / 1000;
  const solid = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < w && y < h && alpha[y * w + x] === 255;
  const white = hexToRgb(PLAN_INK), line = hexToRgb(PLAN_LINE), rim = o.rim && evening ? hexToRgb(EVENING_RIM) : null;
  const set = (q: number, rgb: readonly number[], a = 255) => { d[q] = rgb[0]; d[q + 1] = rgb[1]; d[q + 2] = rgb[2]; d[q + 3] = a; };

  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, q = i * 4, a = alpha[i];
    if (!a) continue;
    if (a < 255) {
      // A contact shadow: ink of the world, darker in the evening, none on a plan.
      const sa = Math.min(255, Math.round(a * shade));
      if (sa) set(q, ink, sa);
      continue;
    }
    const k = index[i];
    if (o.people) {
      // One ink all round a person: the darkest line on the map, white on a plan.
      if (!k && rest[i] === dayInk || k && KEYS[k - 1] === 'n1') { set(q, ink); continue; }
    } else if (plan) {
      // A drawing: white outline, dark fill, grey inner lines, white where something gives light.
      const edge = !(solid(x - 1, y) && solid(x + 1, y) && solid(x, y - 1) && solid(x, y + 1));
      if (o.quiet || o.flat) { if (edge) set(q, line); continue; }
      if (edge || (k && isEmissive(KEYS[k - 1]))) { set(q, white); continue; }
    }
    if (k) { d[q] = lut[k * 3]; d[q + 1] = lut[k * 3 + 1]; d[q + 2] = lut[k * 3 + 2]; d[q + 3] = 255; }
    else { const v = other(rest[i]); d[q] = v >> 16; d[q + 1] = (v >> 8) & 255; d[q + 2] = v & 255; d[q + 3] = 255; }
    // Rec. 709 luma of the written pixel, cheap: under about a fifth it is as dark as an Evening floor.
    if (rim && d[q] * 54 + d[q + 1] * 183 + d[q + 2] * 19 < RIM_BELOW && !(solid(x - 1, y) && solid(x + 1, y) && solid(x, y - 1) && solid(x, y + 1))) set(q, rim);
  }
  out.putImageData(to, 0, 0);
  return out.canvas;
}

/** What a colour on a person becomes: unchanged by day and on a plan, the gentler formula in the evening; quiet when they are away. */
function personColour(hex: string, theme: WorldThemeName, quiet?: boolean): string {
  const base = quiet ? quietOf(hex) : hex;
  return theme === 'evening' ? eveningOfPeople(base) : base;
}

/** For tests and the preview: a hex colour as the canvas holds it. */
export const hexOfPixel = (d: Uint8ClampedArray, i: number): string => rgbToHex([d[i * 4], d[i * 4 + 1], d[i * 4 + 2]]);
