/**
 * The floor of a whole office as one image (docs/architecture/03-rendering.md): eight materials by zone, the
 * team bays as carpets with a bound edge, an inlay line in the team's hue and its moon, light rugs
 * under the named places, thresholds in the doorways, the quay around the building.
 *
 * Painted once by day, by key. Evening is that image recoloured; Plan is a drawing of its own
 * (black ground, the bays as outlines). What lies on the floor as light or shade (the shadow under
 * a wall, the patch under a window) is laid over the finished image, because it is no pigment.
 */
import { TILE, type CompiledFloor, type Layout, type LayoutArea } from '@vo/shared';
import { DAY, EVENING_FLOOR, PLAN_GROUND, PLAN_LINE, dayTo, shadowAlpha, type Key, type WorldThemeName } from '../palette.ts';
import { FABRICS } from './desks.ts';
import { OUTDOOR, OUTDOOR_NEAR, SLOTS, planOf, type Plan, type Style } from './rooms.ts';
import { border as border0, canvasOf, ellipse as ellipse0, hash, p as p0, type Ctx } from './sprite.ts';

const K = DAY, T = TILE;

// The painters name Day colours. While another world is painted, every colour goes through its table on the way to the canvas.
let world: Map<string, string> | null = null;
const seen = (hex: string): string => world?.get(hex) ?? hex;
const p = (c: Ctx, x: number, y: number, w: number, h: number, color: string): void => p0(c, x, y, w, h, seen(color));
const border = (c: Ctx, x: number, y: number, w: number, h: number, t: number, color: string): void => border0(c, x, y, w, h, t, seen(color));
const ellipse = (c: Ctx, cx: number, cy: number, rx: number, ry: number, color: string): void => ellipse0(c, cx, cy, rx, ry, seen(color));

/** Fills clipped to one tile, in map pixels: a pattern is written once for the whole map and cut per tile. */
type Put = (x: number, y: number, w: number, h: number, key: Key) => void;
const clipTo = (c: Ctx, tx: number, ty: number): Put => (x, y, w, h, key) => {
  const x0 = Math.max(x, tx * T), y0 = Math.max(y, ty * T), x1 = Math.min(x + w, tx * T + T), y1 = Math.min(y + h, ty * T + T);
  if (x1 > x0 && y1 > y0) p(c, x0, y0, x1 - x0, y1 - y0, K[key]);
};

// Terrazzo: nine places a chip may lie in a tile, and how large it is.
const CHIPS: readonly (readonly [number, number, number, number])[] = [[3, 4, 2, 1], [11, 2, 1, 1], [20, 6, 1, 2], [27, 3, 2, 1], [6, 14, 1, 1], [15, 17, 2, 2], [25, 15, 1, 1], [9, 26, 2, 1], [22, 27, 1, 2]];
const CHIP_KEYS: readonly Key[] = ['s1', 'k5', 'g3'];

function paintTile(put: Put, s: Style, tx: number, ty: number): void {
  const X = tx * T, Y = ty * T;
  put(X, Y, T, T, s.base);
  switch (s.floor) {
    case 'planks':
      // Boards 64 x 8 running east to west, each row shifted by 21; one board in seven lighter, a knot on one in twenty.
      for (let j = 0; j < 4; j++) {
        const row = ty * 4 + j, y = Y + j * 8, shift = (row * 21) % 64;
        for (let b = Math.floor((X + shift) / 64); b * 64 - shift < X + T; b++) {
          const bx = b * 64 - shift, id = hash(b, row);
          if (id % 7 === 0) put(bx, y, 64, 8, 'fo3');
          if (id % 20 === 3) put(bx + 20 + (id >>> 8) % 24, y + 3, 2, 2, 'fo1');
          put(bx, y, 1, 8, s.joint);
        }
        put(X, y + 7, T, 1, s.joint);
      }
      break;
    case 'concrete': {
      // Slabs 64 x 64, three flecks on each.
      if (X % 64 === 0) put(X, Y, 1, T, s.joint);
      if (Y % 64 === 0) put(X, Y, T, 1, s.joint);
      const sx = Math.floor(X / 64), sy = Math.floor(Y / 64);
      for (let i = 0; i < 3; i++) { const h = hash(sx * 3 + i, sy); put(sx * 64 + 4 + h % 56, sy * 64 + 4 + (h >>> 8) % 56, 1, 1, 'n8'); }
      break;
    }
    case 'terrazzo':
      for (let i = 0; i < CHIPS.length; i++) {
        const h = hash(tx * 9 + i, ty);
        if (h % 3 === 0) continue;
        const [x, y, w, hh] = CHIPS[i];
        put(X + x, Y + y, w, hh, CHIP_KEYS[(h >>> 4) % 3]);
      }
      break;
    case 'herringbone':
      // Blocks 16 x 8 at right angles, period 16 x 16: two lying, then two standing.
      for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) {
        const x = X + i * 16, y = Y + j * 16;
        if ((i + j) % 2 === 0) { put(x, y, 16, 8, 'fo3'); put(x, y + 7, 16, 1, s.joint); put(x, y + 15, 16, 1, s.joint); put(x + 15, y, 1, 16, s.joint); }
        else { put(x + 8, y, 8, 16, 'fo3'); put(x + 7, y, 1, 16, s.joint); put(x + 15, y, 1, 16, s.joint); put(x, y + 15, 16, 1, s.joint); }
      }
      break;
    case 'carpet':
      put(X + T - 1, Y, 1, T, s.joint); put(X, Y + T - 1, T, 1, s.joint);
      break;
    case 'cobbles':
      // Cobbles 16 x 8 in half bond.
      for (let j = 0; j < 4; j++) {
        const y = Y + j * 8, shift = (ty * 4 + j) % 2 ? 8 : 0;
        put(X, y + 7, T, 1, s.joint);
        for (let x = X - shift; x < X + T; x += 16) put(x, y, 1, 8, s.joint);
      }
      break;
    case 'lawn':
      // A tuft of three blades on one tile in twelve.
      if (hash(tx, ty) % 12 === 0) { const x = X + 6 + hash(ty, tx) % 18, y = Y + 8 + (hash(tx, ty) >>> 6) % 14; put(x, y, 1, 4, s.joint); put(x + 2, y - 1, 1, 5, s.joint); put(x + 4, y + 1, 1, 3, s.joint); }
      break;
  }
}

/** A carpet tile pattern over a rectangle of tiles. */
function carpet(c: Ctx, a: LayoutArea, base: Key, joint: Key): void {
  for (let ty = a.y; ty < a.y + a.h; ty++) for (let tx = a.x; tx < a.x + a.w; tx++) {
    p(c, tx * T, ty * T, T, T, K[base]); p(c, tx * T + T - 1, ty * T, 1, T, K[joint]); p(c, tx * T, ty * T + T - 1, T, 1, K[joint]);
  }
}
/** A line `t` wide, `inset` inside a rectangle, with stepped corners: the corner pixels are left out. */
function inlay(c: Ctx, x: number, y: number, w: number, h: number, inset: number, t: number, color: string): void {
  const x0 = x + inset, y0 = y + inset, ww = w - inset * 2, hh = h - inset * 2;
  p(c, x0 + t, y0, ww - t * 2, t, color); p(c, x0 + t, y0 + hh - t, ww - t * 2, t, color);
  p(c, x0, y0 + t, t, hh - t * 2, color); p(c, x0 + ww - t, y0 + t, t, hh - t * 2, color);
}

/** The moon of a team, 11 x 11: the moons this office is named after by their name, phases for every other team. */
export function paintMoon(c: Ctx, x: number, y: number, name: string, slot: number, ink: string, ground: string, light: string): void {
  const cx = x + 5, cy = y + 5;
  ellipse(c, cx, cy, 5, 5, ink);
  if (/garnet/i.test(name)) { p(c, x + 1, y + 3, 9, 1, light); p(c, x + 1, y + 7, 9, 1, light); p(c, x + 6, y + 5, 2, 1, light); }
  else if (/opal/i.test(name)) ellipse(c, cx + 3, cy - 1, 4, 4, ground);
  else if (/lapis/i.test(name)) { p(c, x + 3, y + 2, 2, 2, light); p(c, x + 6, y + 5, 3, 2, light); p(c, x + 3, y + 7, 1, 1, light); }
  else if (slot % 2) p(c, x + 5, y, 6, 11, ground);
  else ellipse(c, cx, cy, 2, 2, light);
}

function paintFloor(layout: Layout, plan: Plan, into: Map<string, string> | null): Ctx {
  const W = layout.width, H = layout.height;
  const c = canvasOf(W * T, H * T);
  world = into;
  for (let ty = 0; ty < H; ty++) for (let tx = 0; tx < W; tx++) {
    const i = ty * W + tx;
    paintTile(clipTo(c, tx, ty), plan.style[i] ?? (plan.near[i] ? OUTDOOR_NEAR : OUTDOOR), tx, ty);
  }
  // The quay edge, where the paving meets the canal.
  border(c, 0, 0, W * T, H * T, 8, K.s1); border(c, 0, 0, W * T, H * T, 2, K.n4);

  // Team bays: a carpet with a bound edge, the inlay line in the team's hue, the moon top left.
  for (const { area: a, slot } of plan.bays) {
    const s = SLOTS[slot], hue = K[FABRICS[s.hue][1]];
    const x = a.x * T, y = a.y * T, w = a.w * T, h = a.h * T;
    carpet(c, a, s.base, s.joint);
    border(c, x, y, w, h, 2, K[s.light]); p(c, x, y + h - 1, w, 1, K.n5); p(c, x + w - 1, y, 1, h, K.n5);
    inlay(c, x, y, w, h, 5, 2, hue);
    paintMoon(c, x + 11, y + 11, a.name ?? '', slot, hue, K[s.base], K[s.light]);
  }
  // Named places: a light rug with a border and a second line three pixels inside.
  for (const a of plan.zones) {
    const under = plan.style[a.y * W + a.x];
    const [base, edge]: [Key, Key] = under?.floor === 'terrazzo' ? ['rugH', 'k5'] : under?.base === 'n7' ? ['rugB', 'n5'] : ['n7', 'n6'];
    const x = a.x * T + 2, y = a.y * T + 2, w = a.w * T - 4, h = a.h * T - 4;
    p(c, x, y, w, h, K[edge]); p(c, x + 1, y + 1, w - 2, h - 2, K[base]); border(c, x + 4, y + 4, w - 8, h - 8, 1, K[edge]);
  }
  // Thresholds: a strip on the wall line, wood with a light, brass for a room that exists.
  for (const g of plan.gaps) {
    const beside = g.horizontal ? [g.line * W + g.from, (g.line - 1) * W + g.from] : [g.from * W + g.line, g.from * W + g.line - 1];
    const brass = beside.some(i => plan.style[i]?.real);
    const [wood, light] = brass ? [K.y2, K.y4] : [K.w3, K.w5];
    const len = (g.to - g.from) * T;
    if (g.horizontal) { p(c, g.from * T, g.line * T - 2, len, 4, wood); p(c, g.from * T, g.line * T - 2, len, 1, light); }
    else { p(c, g.line * T - 2, g.from * T, 4, len, wood); p(c, g.line * T - 2, g.from * T, 1, len, light); }
  }
  world = null;
  return c;
}

function paintPlan(layout: Layout, plan: Plan): Ctx {
  const c = canvasOf(layout.width * T, layout.height * T);
  p(c, 0, 0, layout.width * T, layout.height * T, PLAN_GROUND);
  for (const { area: a, slot } of plan.bays) {
    border(c, a.x * T, a.y * T, a.w * T, a.h * T, 1, PLAN_LINE);
    paintMoon(c, a.x * T + 11, a.y * T + 11, a.name ?? '', slot, PLAN_LINE, PLAN_GROUND, PLAN_GROUND);
  }
  return c;
}

/** The light of the dusk sky through a window. */
const DUSK = '#9fc0ea';

/** Shade and light that lie on the floor: under walls, east of walls, under the north windows by day. */
function overlays(c: Ctx, layout: Layout, plan: Plan, theme: WorldThemeName): void {
  const W = layout.width, H = layout.height, f = plan.floor;
  const k = shadowAlpha(theme) / shadowAlpha('day');
  const inside = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < W && y < H && plan.ground[y * W + x] !== 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x;
    if (f.wallN[i]) { c.globalAlpha = 0.14 * k; p(c, x * T, y * T, T, 3, K.n1); }
    if (f.wallW[i]) { c.globalAlpha = 0.1 * k; p(c, x * T + 4, y * T, 4, T, K.n1); }
    // A window sits in every second tile of an outer north wall and lays a patch on the floor, stepped, leaning east:
    // daylight by day, a faint cool one from the dusk sky in the evening.
    if (f.wallN[i] && x % 2 === 0 && inside(x, y) && !inside(x, y - 1)) {
      const day = theme === 'day', color = day ? K.n8 : DUSK;
      for (let row = 0; row < 40; row += 4) {
        const sx = x * T + 2 + row / 4;
        c.globalAlpha = day ? 0.16 : 0.07; p(c, sx, y * T + 3 + row, 28, 4, color);
        if (row >= 4 && row < 36) { c.globalAlpha = day ? 0.2 : 0.08; p(c, sx + 4, y * T + 3 + row, 20, 4, color); }
      }
    }
  }
  c.globalAlpha = 1;
}

const kept = new WeakMap<Layout, { day: HTMLCanvasElement; made: Partial<Record<WorldThemeName, HTMLCanvasElement>> }>();

/** The Day floor by key and nothing over it: what the tests read. */
export function floorBase(layout: Layout, floor?: CompiledFloor): HTMLCanvasElement {
  let k = kept.get(layout);
  if (!k) { k = { day: paintFloor(layout, planOf(layout, floor), null).canvas, made: {} }; kept.set(layout, k); }
  return k.day;
}

/**
 * The floor of the office in a world. Every world is painted once and kept, so going back to a
 * world costs nothing; the Evening is painted from its own table and not recoloured, which is the
 * cheaper way for an image as large as the map.
 */
export function floorImage(layout: Layout, floor: CompiledFloor, theme: WorldThemeName = 'day'): HTMLCanvasElement {
  const base = floorBase(layout, floor), k = kept.get(layout)!;
  let canvas = k.made[theme];
  if (canvas) return canvas;
  const plan = planOf(layout, floor);
  let c: Ctx;
  if (theme === 'plan') c = paintPlan(layout, plan);
  else {
    if (theme === 'day') { c = canvasOf(base.width, base.height); c.drawImage(base, 0, 0); }
    else c = paintFloor(layout, plan, dayTo(EVENING_FLOOR));
    overlays(c, layout, plan, theme);
  }
  canvas = c.canvas;
  k.made[theme] = canvas;
  return canvas;
}
