/**
 * The desk set and "Licht an" (docs/architecture/03-rendering.md). A desk says whether its owner is
 * there: the screen is warm white with a person in front of it, on standby while they are elsewhere
 * in the office, dark when they are not there; the lamp is on while they are in. Where nobody is,
 * the whole set sinks into the quiet palette and the chair is pushed in.
 *
 * No blue: a lit screen is the lightest, warmest thing on the map, by day and in the evening.
 */
import { TILE, type DeskKit } from '@vo/shared';
import type { DeskLight } from '../../model/world.ts';
import { DAY, EVENING, MARK, PLAN_FILL, PLAN_INK, PLAN_LINE, mix, table, type Key, type WorldThemeName } from '../palette.ts';
import { FURNITURE_TOP, canvasOf, contactShadow, grid, outline, p, type Ctx } from './sprite.ts';
import { themed } from './themed.ts';
import { KIT_H, KIT_RAISE, KIT_W, KIT_Y, kitScreenSpot, paintKitDesk } from './desk-kits.ts';

const K = DAY, Y = FURNITURE_TOP;

/** What a chair or a sofa is covered with: shade, base, light. The team's slot colour in a bay, steel grey elsewhere. */
export const FABRICS = {
  n3: ['n2', 'n3', 'n4'], n4: ['n3', 'n4', 'n5'], g1: ['n2', 'g1', 'g2'], r1: ['k1', 'r1', 'r2'], p2: ['p1', 'p2', 'p3'],
  y1: ['w1', 'y1', 'y2'], v1: ['n1', 'v1', 'v2'], k3: ['k2', 'k3', 'k4'], c2: ['c1', 'c2', 'c3'], w3: ['w2', 'w3', 'w4'],
} as const satisfies Record<string, readonly [Key, Key, Key]>;
export type Fabric = keyof typeof FABRICS;

export type ScreenState = 'lit' | 'standby' | 'off';
/** What the screen shows for a desk light: white only with a person in front of it. */
export const screenOf = (light: DeskLight): ScreenState => (light === 'lit' ? 'lit' : light === 'standby' ? 'standby' : 'off');
/** The lamp is on while the owner is in the office. */
export const lampOn = (light: DeskLight): boolean => light === 'lit' || light === 'standby';
/** The quiet palette: nobody there today, or nobody's desk. */
export const isQuiet = (light: DeskLight): boolean => light === 'quiet' || light === 'free';

// Monitor, 16 x 11 with its stand. y: lit screen, l: a line of text, s: standby, k: off, g: a glint, o: bezel, t: stand.
const MONITOR: Record<ScreenState, readonly string[]> = {
  lit: ['oooooooooooooooo', 'oyyyyyyyyyyyyyyo', 'oyllllyylllllyyo', 'oyyyyyyyyyyyyyyo', 'oylllyyyllyyyyyo', 'oylllllyyyyyyyyo', 'oyllyyyylllyyyyo', 'oyyyyyyyyyyyyyyo', 'oooooooooooooooo', '.....ottttto....', '....ottttttto...'],
  standby: ['oooooooooooooooo', 'osssssssssssssso', 'osssssssssssssso', 'osssssssssssssso', 'ossssssyysssssso', 'ossssssyysssssso', 'osssssssssssssso', 'osssssssssssssso', 'oooooooooooooooo', '.....ottttto....', '....ottttttto...'],
  off: ['oooooooooooooooo', 'okkkkkkkkkkkkgko', 'okkkkkkkkkkkgkko', 'okkkkkkkkkkgkkko', 'okkkkkkkkkkkkkko', 'okkkkkkkkkkkkkko', 'okkkkkkkkkkkkkko', 'okkkkkkkkkkkkkko', 'oooooooooooooooo', '.....ottttto....', '....ottttttto...'],
};
// Laptop, 14 x 9: the lid, then the base lying on the desk.
const LAPTOP: Record<ScreenState, readonly string[]> = {
  lit: ['oooooooooooooo', 'oyyyyyyyyyyyyo', 'oyllllyyllllyo', 'oyyyyyyyyyyyyo', 'oylllllyyyyyyo', 'oyyyyyyyyyyyyo', 'oooooooooooooo', 'tttttttttttttt', '.tttttttttttt.'],
  standby: ['oooooooooooooo', 'osssssssssssso', 'osssssssssssso', 'osssssyyssssso', 'osssssyyssssso', 'osssssssssssso', 'oooooooooooooo', 'tttttttttttttt', '.tttttttttttt.'],
  off: ['oooooooooooooo', 'okkkkkkkkkkgko', 'okkkkkkkkkgkko', 'okkkkkkkkkkkko', 'okkkkkkkkkkkko', 'okkkkkkkkkkkko', 'oooooooooooooo', 'tttttttttttttt', '.tttttttttttt.'],
};
const SCREEN_KEYS = { o: K.n2, y: K.e_screen, l: K.n5, s: K.e_standby, k: K.n3, g: K.n4, t: K.n5 };

/** The three tops: oak, white laminate, dark linoleum. Surface, apron, rim light, outline, apron line. */
const TOPS: readonly (readonly [string, string, string, string, string])[] = [
  [K.w4, K.w3, K.w5, K.w1, K.w2], [K.n8, K.n6, K.n8, K.n4, K.n5], [K.n3, K.n2, K.n4, K.n1, K.n1],
];

/** How many looks a desk has: 3 tops x 3 screens x 4 props would be 36; the catalogue keeps 12, picked by the object's id. */
export const DESK_LOOKS = 12;

/** The desk set on its 3 x 1 footprint: top, apron, legs, screen, keyboard, the lamp of "Licht an" and one prop. */
export function paintDesk(c: Ctx, look: number, light: DeskLight): void {
  const top = TOPS[look % 3], kind = (look >> 2) % 3, prop = look % 4;
  const screen = screenOf(light), on = lampOn(light);
  p(c, 2, Y + 26, 3, 4, K.n3); p(c, 91, Y + 26, 3, 4, K.n3);                                   // legs
  p(c, 1, Y + 20, 94, 6, top[3]); p(c, 2, Y + 20, 92, 5, top[1]); p(c, 2, Y + 23, 92, 1, top[4]); // apron
  p(c, 1, Y + 3, 94, 18, top[3]); p(c, 1, Y + 3, 93, 1, top[4]); p(c, 1, Y + 3, 1, 17, top[4]);   // outline of the top
  p(c, 2, Y + 4, 92, 16, top[0]); p(c, 2, Y + 4, 92, 1, top[2]); p(c, 2, Y + 4, 1, 16, top[2]);   // surface, rim light north and west
  // The lamp, left: brass, a linen shade. On, it lays a warm pool on the top.
  if (on) { p(c, 4, Y + 9, 16, 4, K.e_screen); p(c, 6, Y + 8, 12, 1, K.e_screen); p(c, 6, Y + 13, 12, 1, K.e_screen); }
  p(c, 8, Y + 9, 7, 2, K.y1); p(c, 9, Y + 9, 5, 1, K.y2); p(c, 11, Y + 2, 1, 7, K.y2); p(c, 12, Y + 2, 1, 7, K.y1);
  p(c, 7, Y - 4, 9, 1, K.y1); p(c, 6, Y - 3, 11, 5, K.y1); p(c, 7, Y - 3, 9, 4, on ? K.e_lamp : K.s2); p(c, 8, Y - 4, 7, 1, on ? K.e_lamp : K.s1);
  if (on) { p(c, 10, Y - 2, 3, 2, K.e_screen); p(c, 7, Y + 1, 9, 1, K.e_screen); } else p(c, 7, Y, 9, 1, K.s1);
  // One prop, right.
  const X = 78;
  if (prop === 0) { p(c, X, Y + 3, 6, 7, K.n4); p(c, X + 1, Y + 4, 4, 5, K.n8); p(c, X + 1, Y + 4, 1, 5, K.n7); p(c, X + 6, Y + 5, 2, 1, K.n4); p(c, X + 7, Y + 6, 1, 2, K.n4); p(c, X + 6, Y + 8, 2, 1, K.n4); p(c, X + 1, Y + 3, 4, 1, K.w1); }
  if (prop === 1) { p(c, X, Y + 5, 8, 6, K.k1); p(c, X + 1, Y + 5, 6, 5, K.k4); p(c, X + 1, Y + 5, 6, 1, K.k5); p(c, X + 1, Y, 2, 5, K.p2); p(c, X + 4, Y - 2, 2, 7, K.p3); p(c, X + 6, Y + 1, 2, 4, K.p2); p(c, X + 4, Y - 2, 1, 1, K.p4); p(c, X, Y + 1, 1, 1, K.p3); p(c, X + 2, Y - 1, 1, 3, K.p4); p(c, X - 1, Y + 2, 2, 2, K.p3); }
  if (prop === 2) { p(c, X - 2, Y + 7, 13, 3, K.w1); p(c, X - 1, Y + 7, 11, 2, K.k3); p(c, X - 1, Y + 7, 11, 1, K.k4); p(c, X - 3, Y + 4, 13, 3, K.n3); p(c, X - 2, Y + 4, 11, 2, K.n6); p(c, X - 1, Y + 1, 11, 3, K.w1); p(c, X, Y + 1, 9, 2, K.w5); p(c, X + 7, Y + 1, 1, 2, K.n8); }
  if (prop === 3) { p(c, X - 1, Y + 4, 10, 7, K.n3); p(c, X, Y + 5, 8, 5, K.n8); p(c, X, Y + 5, 1, 5, K.c2); p(c, X + 2, Y + 7, 5, 1, K.n6); p(c, X + 10, Y + 3, 1, 7, K.y2); p(c, X + 10, Y + 10, 1, 1, K.n2); }
  // Screens stand on the rear of the top. Keyboard and mouse in front of them.
  if (kind === 1) { grid(c, 31, Y - 6, MONITOR[screen], SCREEN_KEYS); grid(c, 49, Y - 6, MONITOR[screen], SCREEN_KEYS); }
  else if (kind === 2) grid(c, 41, Y - 1, LAPTOP[screen], SCREEN_KEYS);
  else grid(c, 40, Y - 6, MONITOR[screen], SCREEN_KEYS);
  if (kind !== 2) { p(c, 41, Y + 13, 14, 4, K.n7); p(c, 41, Y + 15, 14, 1, K.n6); }
  p(c, 58, Y + 13, 3, 4, K.n7); p(c, 59, Y + 13, 1, 1, K.n6);
}

/** A standing desk: the same top, higher, on two steel columns. */
export function paintStandingDesk(c: Ctx, light: DeskLight): void {
  const screen = screenOf(light);
  p(c, 8, Y + 8, 3, 19, K.n3); p(c, 53, Y + 8, 3, 19, K.n3); p(c, 5, Y + 27, 9, 2, K.n2); p(c, 50, Y + 27, 9, 2, K.n2);
  p(c, 2, Y - 5, 60, 14, K.n4); p(c, 3, Y - 4, 58, 10, K.n8); p(c, 3, Y + 6, 58, 3, K.n6); p(c, 3, Y + 7, 58, 1, K.n5);
  grid(c, 24, Y - 15, MONITOR[screen], SCREEN_KEYS);
  p(c, 22, Y - 1, 14, 4, K.n7); p(c, 22, Y + 1, 14, 1, K.n6);
  p(c, 48, Y - 3, 6, 7, K.n4); p(c, 49, Y - 2, 4, 5, K.n8); p(c, 49, Y - 3, 4, 1, K.w1);
}

/** A task chair on one tile. `front` is the part that covers the person sitting on it (the backrest, seen from behind). */
export function paintChair(c: Ctx, dir: 0 | 1 | 2 | 3, layer: 'base' | 'front', fabric: Fabric = 'n3'): void {
  const [d, b, l] = FABRICS[fabric].map(k => K[k]);
  const ox = 4, oy = Y + 4;
  const f = (x: number, y: number, w: number, h: number, col: string) => p(c, ox + x, oy + y, w, h, col);
  if (layer === 'front') {
    if (dir !== 3) return;
    f(5, 1, 14, 13, d); f(6, 0, 12, 1, d); f(6, 1, 12, 12, b); f(6, 1, 12, 1, l); f(6, 1, 1, 11, l); f(17, 2, 1, 11, d); f(8, 4, 8, 1, d); f(8, 9, 8, 1, d);
    return;
  }
  // Five-star base and gas spring.
  f(3, 21, 18, 3, K.n2); f(3, 21, 18, 1, K.n3); f(3, 24, 2, 2, K.n1); f(11, 24, 2, 2, K.n1); f(19, 24, 2, 2, K.n1); f(11, 17, 2, 4, K.n3);
  if (dir === 3) { f(5, 13, 14, 5, d); f(6, 13, 12, 4, b); }
  else if (dir === 0) { f(5, 0, 14, 10, d); f(6, 0, 12, 9, b); f(6, 0, 12, 1, l); f(8, 3, 8, 1, d); f(4, 9, 16, 9, d); f(5, 9, 14, 6, l); f(5, 15, 14, 2, b); }
  else {
    // In profile. Facing west (1) the backrest stands on the east side.
    const west = dir === 1;
    f(west ? 16 : 4, 0, 5, 16, d); f(west ? 17 : 5, 1, 3, 14, b); f(west ? 17 : 5, 1, 3, 1, l);
    f(4, 12, 17, 6, d); f(5, 12, 15, 3, l); f(5, 15, 15, 2, b);
  }
}

/** A short key of a kit for the cache of images: the same kit is painted once. */
export const kitKey = (k: DeskKit): string =>
  `${k.top}/${k.tech.map(t => `${t.k}${t.at}${t.w ?? 1}${t.back ? 'b' : ''}`).join('.')}/${k.items.map(i => `${i.k}${i.at}${i.back ? 'b' : ''}`).join('.')}/${(k.side ?? []).map(x => `${x.k}${x.at}`).join('.')}`;

/** How far a chair is pushed under its desk when nobody is there, in px of the map (north is negative). */
export const CHAIR_IN = -6;

export interface DeskImages {
  /** The desk with its screen, lamp and prop, on the canvas of its catalogue variant (footprint plus `FURNITURE_TOP` above); a desk of a kit on the bigger canvas of desk-kits.ts. */
  back: HTMLCanvasElement;
  /** How much higher than other furniture the canvas starts: `KIT_RAISE` for a desk of a kit, else 0. */
  raise: number;
  /** Nothing of a desk covers a person today. */
  front?: HTMLCanvasElement;
  /** Where the desk's chair goes for this light: pushed in by `chairDy` when nobody is there. */
  chairDx: number;
  chairDy: number;
  /** Whether the chair, too, is drawn from the quiet palette. */
  quiet: boolean;
}

/**
 * The images of a desk for a light. `variant` is `desk` or `standing-desk`; `seed` picks the look,
 * as `variantImage` does. The quiet states come from the quiet palette of the world.
 */
export function deskImages(variant: string, seed: number, light: DeskLight, theme: WorldThemeName = 'day', kit?: DeskKit): DeskImages {
  const standing = variant === 'standing-desk';
  const look = standing ? 0 : seed % DESK_LOOKS, quiet = isQuiet(light);
  // Quiet and free look the same, and so do lit and standby but for the screen.
  const state = quiet ? 'off' : light;
  // A desk put together as in the Gather space (desk-kits.ts) is drawn from its kit; the others by their look.
  const own = !standing && kit ? kitKey(kit) : '';
  const back = themed(`${standing ? 'standing-desk' : 'desk'}:${own || look}:${state}`, theme, { quiet }, () => {
    const c = own ? canvasOf(KIT_W, KIT_H) : canvasOf((standing ? 2 : 3) * TILE, TILE + FURNITURE_TOP);
    if (standing) paintStandingDesk(c, quiet ? 'quiet' : light); else if (own) paintKitDesk(c, kit!, quiet ? 'quiet' : light); else paintDesk(c, look, quiet ? 'quiet' : light);
    outline(c);
    contactShadow(c, own ? KIT_Y : FURNITURE_TOP);
    return c.canvas;
  });
  return { back, raise: own ? KIT_RAISE : 0, chairDx: 0, chairDy: quiet ? CHAIR_IN : 0, quiet };
}

/**
 * The desk as the overview draws it: one block with its screen, lamp and chair, at the size it is
 * shown (`tile` device px per tile), so it is crisp at every window size. The canvas covers the
 * desk's 3 x 2 tiles. A lit desk is the brightest, warmest thing on the plan in every world; a quiet
 * one is a muted block with the chair pushed in.
 */
export function overviewDeskImage(light: DeskLight, theme: WorldThemeName, o: { tile: number; fabric?: Fabric; seated?: boolean } = { tile: 24 }): HTMLCanvasElement {
  const tile = Math.max(4, Math.round(o.tile)), u = tile / 24, fine = u >= 0.7;
  const c = canvasOf(tile * 3, tile * 2);
  const f = (ux: number, uy: number, uw: number, uh: number, col: string) => {
    const a = Math.round(ux * u), b = Math.round(uy * u);
    p(c, a, b, Math.max(1, Math.round((ux + uw) * u) - a), Math.max(1, Math.round((uy + uh) * u) - b), col);
  };
  const quiet = isQuiet(light), on = !quiet, screen = screenOf(light), plan = theme === 'plan';
  const t = table(theme === 'plan' ? 'day' : theme, quiet);
  const ink = plan ? PLAN_INK : theme === 'evening' ? EVENING.n0 : DAY.n1;
  const [fd, fb, fl] = FABRICS[o.fabric ?? 'n3'].map(k => t[k]);
  const chair = (dy: number) => {
    if (plan) { f(30, 30 + dy, 12, 12, on ? PLAN_INK : PLAN_LINE); f(31, 31 + dy, 10, 10, on ? PLAN_FILL : MARK.plan.ground); return; }
    f(30, 30 + dy, 12, 12, fd); f(31, 31 + dy, 10, 10, fb); if (fine) f(31, 31 + dy, 10, 1, fl);
    f(29, 41 + dy, 14, 4, fd); f(30, 42 + dy, 12, 2, fb);
  };
  if (!on) chair(-9);
  if (plan) {
    const line = on ? PLAN_INK : PLAN_LINE, w = on ? 2 : 1;
    f(1, 5, 70, 17, line); f(1 + w, 5 + w, 70 - 2 * w, 17 - 2 * w, on ? PLAN_FILL : MARK.plan.ground);
    if (on) { f(21, 1, 30, 14, PLAN_INK); if (screen !== 'lit') { f(22, 2, 28, 12, PLAN_FILL); f(32, 6, 8, 4, PLAN_INK); } }
  } else {
    // The block: a lit desk has an ink edge and a warm top; a quiet one is close to the floor.
    f(1, 5, 70, 17, on ? ink : t.w1);
    f(2, 6, 68, 11, on ? mix(DAY.w5, DAY.y5, 0.55) : mix(t.w4, t.n6, 0.35));
    f(2, 17, 68, 4, on ? DAY.w4 : mix(t.w3, t.n5, 0.35));
    if (fine && on) f(2, 6, 68, 1, DAY.y5);
    if (fine) { f(46, 12, 12, 3, t.n7); f(60, 12, 3, 3, t.n6); }
    if (on) { f(5, 7, 9, 9, DAY.y4); f(7, 9, 5, 5, DAY.y5); f(4, 9, 1, 5, DAY.y4); f(14, 9, 1, 5, DAY.y4); }
    else { f(7, 9, 5, 5, t.y1); f(8, 10, 3, 3, t.s2); }
    if (on) {
      f(21, 1, 30, 14, ink);
      f(22, 2, 28, 12, screen === 'lit' ? DAY.y5 : DAY.n4);
      if (screen === 'lit') { if (fine) { f(25, 5, 12, 1, DAY.y4); f(25, 8, 18, 1, DAY.y4); f(25, 11, 9, 1, DAY.y4); } }
      else f(32, 6, 8, 4, DAY.y5);
      f(33, 15, 6, 2, DAY.n2);
    } else { f(23, 3, 26, 11, t.n2); f(24, 4, 24, 9, t.n3); f(33, 14, 6, 2, t.n2); }
  }
  if (on) chair(o.seated ? 2 : -2);
  return c.canvas;
}

/**
 * The sticky note of "Feierabend" (docs/architecture/08-presence-end-of-day.md): was here today, gone for the day. 4 x 4 px of
 * the art on the screen of a quiet desk, drawn on a canvas the size of the desk's so it stands
 * exactly where the desk does. From the quiet palette, so the desk still counts as empty.
 * Its own pixels, no text in them: what it says is the desk's tooltip.
 */
const NOTE = ['yyyy', 'ynny', 'yyyy', 'yyd.'];
export function stickyNoteImage(variant: string, theme: WorldThemeName = 'day', kit?: DeskKit): HTMLCanvasElement {
  const standing = variant === 'standing-desk';
  // A desk of a kit has its screen where its computer stands (desk-kits.ts); without one, on the lamp's foot.
  const spot = !standing && kit ? kitScreenSpot(kit) ?? { x: 46, y: KIT_Y + 13 } : null;
  return themed(`desk-note:${standing ? 's' : spot ? `k${spot.x},${spot.y}` : 'd'}`, theme, { quiet: true }, () => {
    const c = spot ? canvasOf(KIT_W, KIT_H) : canvasOf((standing ? 2 : 3) * TILE, TILE + FURNITURE_TOP);
    // On the screen, its right half: the single monitor, the second of two, the laptop's lid, the standing desk's monitor.
    if (standing) grid(c, 34, Y - 13, NOTE, { y: K.y4, n: K.y2, d: K.y3 });
    else if (spot) grid(c, spot.x, spot.y, NOTE, { y: K.y4, n: K.y2, d: K.y3 });
    else grid(c, 50, Y - 1, NOTE, { y: K.y4, n: K.y2, d: K.y3 });
    return c.canvas;
  });
}
