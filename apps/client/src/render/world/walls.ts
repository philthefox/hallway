/**
 * The walls of a whole office as two images (docs/architecture/03-rendering.md).
 *
 * `face`: every wall that runs east to west, seen from the south: its cap (6 px) and its face.
 * Inner walls are 18 px high, so a person in the row behind shows down to the shoulders; outer north
 * walls are 24 px of clinker with the steel windows. The face of an inner wall belongs to the room
 * south of it and is that room's flag. The stage draws this image in slices: the slice of the wall
 * line `y` is the rows from `y * 32 - 24` up to `y * 32`, sorted by depth at `y * 32`.
 *
 * `cap`: every wall that runs north to south, which is its cap only, 8 px wide, drawn over
 * everything. Where the two meet the caps join into one shape.
 *
 * Both are as large as the map, painted by day and by key; Evening is the recolour, Plan is the
 * same geometry in white lines on black.
 */
import { TILE, type Layout, type LayoutArea } from '@vo/shared';
import { DAY, EVENING_WALL, PLAN_GROUND, PLAN_INK, dayTo, type WorldThemeName } from '../palette.ts';
import { planOf, type Gap, type Plan, type Style } from './rooms.ts';
import { border as border0, canvasOf, hash, p as p0, tone, type Ctx } from './sprite.ts';
import { themed } from './themed.ts';

const K = DAY, T = TILE;

// The painters name Day colours. While another world is painted, every colour goes through its table on the way to the canvas.
let world: Map<string, string> | null = null;
const seen = (hex: string): string => world?.get(hex) ?? hex;
const p = (c: Ctx, x: number, y: number, w: number, h: number, color: string): void => p0(c, x, y, w, h, seen(color));
const border = (c: Ctx, x: number, y: number, w: number, h: number, t: number, color: string): void => border0(c, x, y, w, h, t, seen(color));
/** Heights: an inner wall, an outer north wall, and the cap on top of both. */
export const WALL_H = 18, WALL_OUTER_H = 24, CAP_H = 6;
/** The room's name frame on its north wall face, and the door plate: sizes in art pixels. */
export const NAME_FRAME = { w: 28, h: 9 }, PLATE = 11;

export interface WallImages { cap: HTMLCanvasElement; face: HTMLCanvasElement }

/** Clinker: courses of 4 px, bricks of 8, one brick in nine lighter. In map pixels, so a wall never restarts its bond. */
function clinker(c: Ctx, x: number, y: number, w: number, h: number): void {
  p(c, x, y, w, h, K.k3);
  for (let yy = y; yy < y + h; yy++) {
    const course = Math.floor(yy / 4);
    if (yy % 4 === 3) { p(c, x, yy, w, 1, K.k2); continue; }
    for (let xx = x; xx < x + w; xx++) {
      const sx = xx + (course % 2 ? 4 : 0);
      if (sx % 8 === 7) p(c, xx, yy, 1, 1, K.k2);
      else if (hash(Math.floor(sx / 8), course) % 9 === 0) p(c, xx, yy, 1, 1, K.k4);
    }
  }
}

/** One tile of a wall face, dressed as its room is. `y0` is the first row under the cap, `h` the rows of the face. */
function dress(c: Ctx, s: Style | null, x: number, y0: number, h: number): void {
  if (!s || s.wall === 'clinker') { clinker(c, x, y0, T, h); p(c, x, y0 + h - 1, T, 1, K.k1); return; }
  const face = K[s.face];
  p(c, x, y0, T, h, face);
  switch (s.wall) {
    case 'wainscot': p(c, x, y0 + h - 6, T, 5, K.w4); p(c, x, y0 + h - 6, T, 1, K.w5); break;
    case 'panel': p(c, x, y0, 1, h, K.w1); p(c, x + 16, y0, 1, h, K.w1); p(c, x + 1, y0 + 1, 15, 1, K.w3); p(c, x + 17, y0 + 1, 15, 1, K.w3); break;
    case 'rail': p(c, x, y0 + 3, T, 1, K.p2); break;
    case 'loop': p(c, x, y0 + 7, T, 1, K.c2); break;
    case 'acoustic':
      // Panels 10 x 10 with a dark gap between them.
      p(c, x, y0, T, h, K.n1);
      for (let gx = Math.floor(x / 12) * 12; gx < x + T; gx += 12) { const a = Math.max(gx + 1, x), b = Math.min(gx + 11, x + T); if (b > a) p(c, a, y0 + 1, b - a, 10, face); }
      break;
    default: break;
  }
  p(c, x, y0 + h - 1, T, 1, tone(face, -1));
}

function paint(layout: Layout, plan: Plan, lines: boolean, into: Map<string, string> | null = null): { face: Ctx; cap: Ctx } {
  world = into;
  const W = layout.width, H = layout.height, f = plan.floor;
  const face = canvasOf(W * T, H * T), cap = canvasOf(W * T, H * T);
  const inside = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < W && y < H && plan.ground[y * W + x] !== 0;
  const wallN = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < W && y < H && f.wallN[y * W + x] === 1;
  const wallW = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < W && y < H && f.wallW[y * W + x] === 1;
  const outerN = (x: number, y: number): boolean => inside(x, y) && !inside(x, y - 1);
  const heightAt = (x: number, y: number): number => (wallN(x, y) && outerN(x, y) ? WALL_OUTER_H : WALL_H);
  const white = PLAN_INK, black = PLAN_GROUND;

  // The south end of a wall that runs north to south: its face, 8 px wide. First, so a wall that meets it lies over it.
  for (let y = 1; y <= H; y++) for (let x = 0; x < W; x++) {
    if (!wallW(x, y - 1) || wallW(x, y)) continue;
    const X = x * T - 4, Y = y * T - WALL_H;
    if (lines) { p(face, X, Y, 8, WALL_H, white); p(face, X + 1, Y, 6, WALL_H - 1, black); continue; }
    const outer = inside(x, y - 1) !== inside(x - 1, y - 1);
    if (outer) clinker(face, X, Y, 8, WALL_H); else p(face, X, Y, 8, WALL_H, K.n6);
    p(face, X, Y, 1, WALL_H, outer ? K.k2 : K.n5); p(face, X + 7, Y, 1, WALL_H, outer ? K.k2 : K.n5); p(face, X, y * T - 1, 8, 1, outer ? K.k1 : K.n4);
  }

  // Walls that run east to west.
  for (let y = 1; y < H; y++) for (let x = 0; x < W; x++) {
    if (!wallN(x, y)) continue;
    const h = heightAt(x, y), X = x * T, top = y * T - h;
    const outer = inside(x, y) !== inside(x, y - 1);
    if (lines) {
      p(face, X, top, T, h, white); p(face, X, top + CAP_H, T, h - CAP_H - 1, black);
      if (!wallN(x - 1, y)) p(face, X, top, 1, h, white);
      if (!wallN(x + 1, y)) p(face, X + T - 1, top, 1, h, white);
      continue;
    }
    const style = outer ? null : plan.style[y * W + x];
    dress(face, style, X, top + CAP_H, h - CAP_H);
    p(face, X, top, T, CAP_H, outer ? K.k4 : K.n8); p(face, X, top, T, 1, outer ? K.k5 : K.n6);
    if (outer && h === WALL_OUTER_H && x % 2 === 0) {
      // A steel window: three panes, a glint in the first.
      p(face, X + 2, top + CAP_H + 2, 28, 14, K.n3);
      for (let i = 0; i < 3; i++) p(face, X + 3 + i * 9, top + CAP_H + 3, 8, 12, K.glass);
      p(face, X + 4, top + CAP_H + 9, 2, 2, K.g4); p(face, X + 6, top + CAP_H + 7, 2, 2, K.g4); p(face, X + 8, top + CAP_H + 5, 2, 2, K.g4);
    }
    // Jambs: where the wall ends, a post in the dark tone of the face.
    const post = outer || !style ? K.k1 : tone(tone(K[style.face], -1), -1);
    if (!wallN(x - 1, y)) p(face, X, top + CAP_H, 3, h - CAP_H, post);
    if (!wallN(x + 1, y)) p(face, X + T - 3, top + CAP_H, 3, h - CAP_H, post);
  }

  // What hangs on the north wall of a room: the frame its name stands in, and the room's own things.
  for (const a of layout.areas) {
    const frame = nameFrame(a, plan);
    if (frame) {
      if (lines) { border(face, frame.x, frame.y, frame.w, frame.h, 1, white); continue; }
      p(face, frame.x, frame.y, frame.w, frame.h, K.n1); p(face, frame.x + 1, frame.y + 1, frame.w - 2, frame.h - 2, K.n8);
    }
    if (lines || a.kind !== 'room' || !a.walled || a.y < 1) continue;
    const style = plan.style[a.y * W + a.x], Y = a.y * T - WALL_H + CAP_H, x0 = a.x * T, w = a.w * T;
    const free = (x: number, ww: number): boolean => { for (let t = Math.floor(x / T); t <= Math.floor((x + ww - 1) / T); t++) if (!wallN(t, a.y) || outerN(t, a.y)) return false; return !frame || x + ww < frame.x || x > frame.x + frame.w; };
    if (style?.wall === 'screens') {
      // Three wall screens: a line, bars, a number. Dark: they light up in the scene, not in the wall.
      [0.56, 0.72, 0.88].forEach((at, i) => {
        const x = x0 + Math.round(w * at) - 7;
        if (!free(x, 14)) return;
        p(face, x, Y + 1, 14, 9, K.n3); p(face, x + 1, Y + 2, 12, 7, K.n1);
        if (i === 0) for (let k = 0; k < 5; k++) p(face, x + 2 + k * 2, Y + 7 - (k * 3) % 4, 2, 1, K.n4);
        else if (i === 1) for (let k = 0; k < 4; k++) p(face, x + 2 + k * 3, Y + 7 - ((k * 5) % 4), 2, 1 + ((k * 5) % 4), K.n4);
        else { p(face, x + 4, Y + 3, 2, 5, K.n4); p(face, x + 8, Y + 3, 3, 1, K.n4); p(face, x + 8, Y + 5, 3, 1, K.n4); p(face, x + 8, Y + 7, 3, 1, K.n4); }
      });
    } else if (style?.wall === 'loop') {
      // The line loops once.
      const x = x0 + Math.round(w * 0.7);
      if (free(x - 5, 11)) { p(face, x - 5, Y + 7, 11, 1, K[style.face]); border(face, x - 4, Y + 2, 9, 7, 1, K.c2); p(face, x - 5, Y + 7, 2, 1, K.c2); p(face, x + 4, Y + 7, 2, 1, K.c2); }
    } else if (style?.wall === 'board') {
      // Chalk on the blackboard.
      const x = x0 + Math.round(w * 0.62);
      if (free(x, 30)) { p(face, x, Y + 3, 9, 1, K.n7); p(face, x + 2, Y + 5, 12, 1, K.n7); p(face, x + 18, Y + 2, 1, 7, K.n7); p(face, x + 18, Y + 8, 10, 1, K.n7); p(face, x + 21, Y + 6, 2, 1, K.n7); p(face, x + 24, Y + 4, 2, 1, K.n7); }
    } else if (style?.real) {
      // The house plate of the room that exists: enamel, two letters as a pixel mark.
      const x = frame ? frame.x + frame.w + 6 : x0 + 12;
      if (free(x, 11)) {
        p(face, x, Y + 1, 11, 9, K.n8); p(face, x + 1, Y + 2, 9, 7, K.n1);
        for (const dx of [2, 6]) { p(face, x + dx, Y + 3, 1, 5, K.n8); p(face, x + dx + 2, Y + 3, 1, 5, K.n8); p(face, x + dx + 1, Y + 5, 1, 1, K.n8); }
      }
    }
  }

  // Open door leaves: edge-on against the west jamb, or lying along the cap.
  for (const g of plan.gaps) {
    if (g.horizontal) {
      const x = g.from * T, y = g.line * T - 16;
      if (lines) border(face, x, y, 4, 16, 1, white);
      else { p(face, x, y, 4, 16, K.w2); p(face, x + 1, y + 1, 2, 14, K.w4); p(face, x + 2, y + 8, 1, 2, K.y3); }
    } else {
      const x = g.line * T - 2, y = g.from * T - WALL_H + CAP_H;
      if (lines) border(cap, x, y, 4, 28, 1, white);
      else { p(cap, x, y, 4, 28, K.w2); p(cap, x + 1, y + 1, 2, 26, K.w4); p(cap, x + 1, y + 24, 2, 1, K.y3); }
    }
  }

  // Walls that run north to south: the cap, 8 px wide, lifted by the height of the wall.
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (!wallW(x, y)) continue;
    const X = x * T - 4;
    // It starts where the cap of the wall above it starts, which is higher on an outer north wall.
    const lift = !wallW(x, y - 1) && (heightAt(x, y) === WALL_OUTER_H || heightAt(x - 1, y) === WALL_OUTER_H) ? WALL_OUTER_H : WALL_H;
    const top = y * T - lift, bottom = (y + 1) * T - WALL_H;
    const outer = inside(x, y) !== inside(x - 1, y);
    if (lines) { p(cap, X, top, 8, bottom - top, white); continue; }
    const glass = outer && y % 4 < 2 && wallW(x, y - 1) && wallW(x, y + 1);
    p(cap, X, top, 8, bottom - top, glass ? K.glass : outer ? K.k4 : K.n8);
    if (glass) for (let yy = Math.ceil(top / 16) * 16; yy < bottom; yy += 16) p(cap, X, yy, 8, 1, K.n3);
    // The edges on both sides; none where a cap that runs east to west joins it.
    const edge = glass ? K.n3 : outer ? K.k3 : K.n6;
    const joinTop = y * T - WALL_H + CAP_H;
    for (const [dx, joined] of [[0, wallN(x - 1, y)], [7, wallN(x, y)]] as const) {
      if (joined && !outer) { p(cap, X + dx, top, 1, Math.max(0, y * T - WALL_H - top), edge); p(cap, X + dx, joinTop, 1, bottom - joinTop, edge); }
      else p(cap, X + dx, top, 1, bottom - top, edge);
    }
    if (!wallW(x, y - 1) && !wallN(x, y) && !wallN(x - 1, y)) p(cap, X, top, 8, 1, edge);
  }
  world = null;
  return { face, cap };
}

/** Where the name frame of a room hangs: left of the middle of its north wall, on tiles that carry wall. Null for a room without one. */
export function nameFrame(a: LayoutArea, plan: Plan): { x: number; y: number; w: number; h: number } | null {
  if ((a.kind !== 'room' && a.kind !== 'spawn') || !a.walled || a.y < 1) return null;
  const W = plan.floor.width, f = plan.floor;
  const solid = (x: number): boolean => { for (let t = Math.floor(x / T); t <= Math.floor((x + NAME_FRAME.w - 1) / T); t++) if (t < a.x || t >= a.x + a.w || !f.wallN[a.y * W + t]) return false; return true; };
  const want = a.x * T + Math.round(a.w * T * 0.3) - NAME_FRAME.w / 2;
  for (let d = 0; d < a.w * T; d += 4) for (const x of [want - d, want + d]) {
    if (x >= a.x * T + 5 && x + NAME_FRAME.w <= (a.x + a.w) * T - 5 && solid(x)) return { x, y: a.y * T - 11, w: NAME_FRAME.w, h: NAME_FRAME.h };
  }
  return null;
}

const kept = new WeakMap<Layout, { day: WallImages; made: Partial<Record<WorldThemeName, WallImages>> }>();

/** The walls of the office in a world. Every world is painted once, from its own table, and kept. */
export function wallImages(layout: Layout, theme: WorldThemeName = 'day'): WallImages {
  let k = kept.get(layout);
  if (!k) { const d = paint(layout, planOf(layout), false); k = { day: { face: d.face.canvas, cap: d.cap.canvas }, made: {} }; kept.set(layout, k); }
  if (theme === 'day') return k.day;
  let made = k.made[theme];
  if (!made) {
    const d = theme === 'plan' ? paint(layout, planOf(layout), true) : paint(layout, planOf(layout), false, dayTo(EVENING_WALL));
    made = { face: d.face.canvas, cap: d.cap.canvas };
    k.made[theme] = made;
  }
  return made;
}

/** A closed door leaf for one tile of a doorway, 32 x 16, to stand on the wall line: two inset panels and a handle. */
export function doorImage(theme: WorldThemeName = 'day'): HTMLCanvasElement {
  return themed('door', theme, {}, () => {
    const c = canvasOf(T, 16);
    p(c, 0, 0, T, 16, K.w1); p(c, 1, 1, T - 2, 14, K.w4);
    p(c, 3, 3, 11, 10, K.w3); p(c, 18, 3, 11, 10, K.w3); p(c, 3, 3, 11, 1, K.w2); p(c, 18, 3, 11, 1, K.w2);
    p(c, 15, 7, 2, 3, K.y3);
    return c.canvas;
  });
}

export interface RoomAnchors {
  areaId: number;
  /** The name frame on the north wall face, in map pixels. */
  name: { x: number; y: number; w: number; h: number } | null;
  /** Where the door plate hangs (its top left corner), beside the first door. */
  plate: { x: number; y: number } | null;
  /** The doorways, as the rectangle a closed leaf fills (east to west walls) or the strip on the wall line (north to south walls). */
  doors: { x: number; y: number; w: number; h: number; horizontal: boolean }[];
}

/** Where the stage hangs what it draws itself on the walls of each room: the name, the door plate, closed doors. */
export function roomAnchors(layout: Layout): RoomAnchors[] {
  const plan = planOf(layout);
  return layout.areas.filter(a => (a.kind === 'room' || a.kind === 'spawn') && a.walled).map(a => {
    const gaps: Gap[] = plan.gapsOf.get(a.id) ?? [];
    const first = gaps.find(g => g.horizontal) ?? gaps[0];
    const plate = !first ? null
      : first.horizontal ? { x: first.to * T + 7, y: first.line * T - WALL_H + CAP_H - 1 }
      : { x: first.line * T - 5, y: first.from * T - WALL_H + CAP_H - 1 };
    return {
      areaId: a.id, name: nameFrame(a, plan), plate,
      doors: gaps.map(g => (g.horizontal
        ? { x: g.from * T, y: g.line * T - 16, w: (g.to - g.from) * T, h: 16, horizontal: true }
        : { x: g.line * T - 4, y: g.from * T - WALL_H, w: 8, h: (g.to - g.from) * T, horizontal: false })),
    };
  });
}
