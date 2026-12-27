/**
 * The desks of the people, each put together as in the Gather space (DeskKit of the layout): the
 * kind of desk, the chair, the computer, the things on the top and what stands beside it. Drawn in
 * the office's own art, like the desk set of desks.ts: Day colours by palette key, recoloured by
 * `themed()`, the screen by the desk's light ("Licht an": white with a person in front of it,
 * standby while they are elsewhere in the office, dark when they are not there). A desk without a
 * computer keeps a light of its own (the lamp of the desk set, or its candelabra or lava lamp), so
 * it still says whether its person is in.
 *
 * Shape, size and place follow Gather, measured off screenshots of the Gather space (never traced:
 * every pixel here is our own). At 32 px a tile Gather's desk top starts at the top of the desk's
 * tile and is 31 px deep; its apron and legs reach 10 px into the chair's row. Things stand on the
 * top with their height: what stands at the back rises above the rear edge (a monitor 18 px, a big
 * plant 35, a candelabra 15), flat things lie in front. Sizes as in Gather: a laptop 21 x 26, a
 * monitor 21 x 22 with its stand, a mug 12 x 12, a potted plant 16 x 18, a fern 23 x 25, a skull
 * 15 x 16, a rotary phone 20 x 20, a giant spider 32 x 32. What stands in the row behind the desk
 * in Gather (a second screen on its arm, a tall plant, a candelabra) stands at the rear edge; what
 * leans on it or stands beside it (a guitar, a broom, a coffee cart) stands on the floor of the
 * chair's row. Of several things on one third Gather draws the later ones of the export further
 * west; so do we.
 *
 * The sprite is bigger than the 3 x 1 desk of the catalogue: 4 tiles wide (a thing beside the desk
 * may stand east of it), `KIT_RAISE` px higher than other furniture (for what rises above the rear
 * edge) and one row deeper (the chair's row). The desk tile starts at `KIT_Y`. Names of things here
 * start with `kit` so that they never meet the drawings of busy.ts.
 */
import type { DeskChair, DeskItem, DeskKit, DeskSide, DeskTech, DeskTop } from '@vo/shared';
import type { DeskLight } from '../../model/world.ts';
import { DAY } from '../palette.ts';
import { FURNITURE_TOP, ellipse, p, type Ctx } from './sprite.ts';

/** How much higher the sprite of a kit desk starts than other furniture, and its size (see above). */
export const KIT_RAISE = 32;
export const KIT_Y = FURNITURE_TOP + KIT_RAISE;
export const KIT_W = 128;
export const KIT_H = KIT_Y + 64;
/** A chair of a kit sits this much lower than the task chair, clear of the taller front of its desk as in Gather; its canvas is that much taller. */
export const KIT_CHAIR_DROP = 4;

const K = DAY, Y = KIT_Y;
type Screen = 'lit' | 'standby' | 'off';
const screenOf = (light: DeskLight): Screen => (light === 'lit' ? 'lit' : light === 'standby' ? 'standby' : 'off');
const lampOn = (light: DeskLight): boolean => light === 'lit' || light === 'standby';

/** The geometry of a kit desk, in px of the sprite (as Gather's, see above). */
export const KIT = {
  /** Rear edge of the top, front edge of the top, bottom of the apron, the floor under the legs. */
  back: Y, front: Y + 31, apron: Y + 36, floor: Y + 42,
  /** Where things stand: in the row behind, at the back of the top, lying in front, alone on their third. */
  footBehind: Y + 8, footBack: Y + 12, footFront: Y + 27, footAlone: Y + 18,
  /** A screen of the row behind has its foot here; a monitor of the top a little further forward; a laptop's front edge. */
  footScreenBack: Y + 4, footScreen: Y + 12, footLaptop: Y + 27,
} as const;

// ---- the tops ---------------------------------------------------------------------------------

interface TopLook {
  /** Surface, apron, rim light, outline, apron line. */
  c: readonly [string, string, string, string, string];
  legs: 'steel' | 'wood' | 'black' | 'hairpin' | 'cabriole' | 'aframe' | 'panel' | 'low' | 'pedestal';
  round?: boolean;
}
const TOP_LOOKS: Record<DeskTop, TopLook> = {
  office: { c: [K.n8, K.n6, K.n8, K.n4, K.n5], legs: 'steel' },
  simple: { c: [K.w5, K.w4, K.w6, K.w2, K.w3], legs: 'wood' },
  industrial: { c: [K.w3, K.w2, K.w4, K.n1, K.w1], legs: 'black' },
  drafting: { c: [K.w6, K.w5, K.w6, K.w3, K.w4], legs: 'aframe' },
  protractor: { c: [K.w4, K.w3, K.w5, K.w1, K.w2], legs: 'wood' },
  reclaimed: { c: [K.w3, K.w2, K.w4, K.w1, K.w1], legs: 'hairpin' },
  zen: { c: [K.w2, K.w1, K.w3, K.n1, K.w1], legs: 'low' },
  bauhaus: { c: [K.n8, K.n7, K.n8, K.n1, K.n2], legs: 'black' },
  chippendale: { c: [K.k2, K.k1, K.k3, K.n1, K.k1], legs: 'cabriole' },
  executive: { c: [K.w4, K.w3, K.w5, K.w1, K.w2], legs: 'panel' },
  oval: { c: [K.n7, K.n6, K.n8, K.n4, K.n5], legs: 'pedestal', round: true },
};

function paintTop(c: Ctx, top: DeskTop): void {
  const t = TOP_LOOKS[top], [surface, apron, rim, ink, line] = t.c;
  const low = t.legs === 'low' ? 3 : 0;
  const s = (x: number, y: number, w: number, h: number, col: string) => p(c, x, y + low, w, h, col);
  const B = KIT.back, F = KIT.front, D = F - B, A = KIT.apron, G = KIT.floor;
  // Legs and what stands under the top first: the top covers their heads. As tall as Gather's, down to the floor of the chair's row.
  switch (t.legs) {
    case 'steel':
      // A modesty panel between two steel legs, as on Gather's office desk.
      p(c, 2, A, 4, G - A, K.n3); p(c, 90, A, 4, G - A, K.n3); p(c, 3, A, 1, G - A, K.n5); p(c, 91, A, 1, G - A, K.n5);
      p(c, 6, A, 84, 4, ink); p(c, 6, A, 84, 3, K.n6); p(c, 6, A, 84, 1, K.n7);
      break;
    case 'wood': for (const x of [3, 89]) { p(c, x, A, 4, G - A, apron); p(c, x, A, 1, G - A, ink); p(c, x + 3, A, 1, G - A, ink); } p(c, 7, A, 82, 1, ink); break;
    case 'black':
      // A steel frame: a bar under the top, thin legs, a rail between them low down.
      for (const x of [2, 91]) p(c, x, F, 3, G - F, K.n1);
      p(c, 5, G - 4, 86, 2, K.n1); p(c, 5, G - 4, 86, 1, K.n2);
      break;
    case 'hairpin': for (const x of [4, 88]) { p(c, x, A, 1, G - A, K.n1); p(c, x + 3, A, 1, G - A, K.n1); p(c, x, G - 1, 4, 1, K.n1); } break;
    case 'cabriole':
      for (const [x, dir] of [[3, 1], [89, -1]] as const) {
        p(c, x, A, 4, 2, K.k1); p(c, x + (dir > 0 ? 0 : 1), A + 2, 3, 2, K.k1); p(c, x + (dir > 0 ? 1 : 0), A + 4, 3, 1, K.k1); p(c, x + (dir > 0 ? 0 : 1), G - 2, 3, 2, K.y2);
      }
      p(c, 7, A, 82, 2, K.k1); p(c, 7, A, 82, 1, K.y2);
      break;
    case 'aframe': for (const x of [5, 10, 83, 88]) p(c, x, A - 1, 2, G - A + 1, K.w3); p(c, 5, G - 4, 86, 1, K.w3); break;
    case 'panel':
      // Two pedestals of drawers under the top, as Gather's executive desk has them.
      for (const x of [3, 65]) {
        p(c, x, A - 1, 28, G - A + 1, ink); p(c, x + 1, A - 1, 26, G - A - 1, apron); p(c, x + 1, A - 1, 26, 1, rim);
        p(c, x + 1, A + 2, 26, 1, ink); p(c, x + 12, A, 4, 1, K.y3); p(c, x + 12, A + 4, 4, 1, K.y3);
      }
      break;
    case 'pedestal': p(c, 43, A, 10, G - A - 1, K.n3); p(c, 44, A, 2, G - A - 1, K.n5); p(c, 36, G - 2, 24, 2, K.n2); break;
    case 'low': p(c, 4, A, 4, 3, K.n1); p(c, 88, A, 4, 3, K.n1); break;
  }
  // Apron and top: the top as deep as Gather's.
  s(1, F, 94, A - F, ink); s(2, F, 92, A - F - 1, apron); s(2, F + 2, 92, 1, line);
  s(1, B - 1, 94, D + 1, ink); s(2, B, 92, D, surface); s(2, B, 92, 1, rim); s(2, B, 1, D, rim);
  if (t.round) for (const [x, y] of [[1, B - 1], [94, B - 1], [1, A - 1], [94, A - 1], [1, B], [94, B], [2, B - 1], [93, B - 1]]) c.clearRect(x, y + low, 1, 1);
  // What makes each one itself.
  switch (top) {
    case 'drafting': s(4, F - 4, 88, 2, K.n7); for (let x = 8; x < 90; x += 8) s(x, F - 4, 1, 1, K.n4); s(2, F - 1, 92, 1, K.w3); break;
    case 'protractor': ellipse(c, 48, F + 2 + low, 12, 4, ink); ellipse(c, 48, F + 2 + low, 11, 3, apron); s(48, F - 4, 1, 3, line); break;
    case 'reclaimed': for (let x = 14; x < 92; x += 15) s(x, B, 1, D, line); s(30, B + 8, 12, 1, K.w2); s(62, B + 22, 9, 1, K.w2); s(76, B + 12, 1, 1, K.w1); break;
    case 'zen': s(26, B + 10, 44, 18, K.l1); for (let y = 11; y < 28; y += 2) s(26, B + y, 44, 1, K.l2); s(26, B + 10, 44, 1, K.p3); break;
    case 'bauhaus': s(6, F, 18, 4, K.k3); s(72, F, 10, 4, K.y3); s(82, F, 10, 4, K.g2); break;
    case 'chippendale': s(2, F + 1, 92, 1, K.y2); s(44, F + 2, 8, 2, K.y2); s(2, B, 92, 1, K.k4); for (const x of [12, 76]) { s(x, F + 2, 8, 2, K.k1); s(x + 3, F + 2, 2, 1, K.y3); } break;
    case 'executive': s(4, B + 3, 88, 1, K.w3); s(4, F - 3, 88, 1, K.w3); s(6, F + 1, 84, 1, K.w3); break;
    case 'simple': break;
    case 'industrial': s(2, F, 92, 2, K.n1); s(2, F, 92, 1, K.n2); break;
    case 'office': case 'oval': break;
  }
}

// ---- the computers ----------------------------------------------------------------------------

/** A screen: bezel, face by the light, a few lines of text when lit. */
function screen(c: Ctx, x: number, y: number, w: number, h: number, state: Screen, bezel: string = K.n2): void {
  p(c, x, y, w, h, bezel);
  const face = state === 'lit' ? K.e_screen : state === 'standby' ? K.e_standby : K.n3;
  p(c, x + 1, y + 1, w - 2, h - 2, face);
  if (state === 'lit') for (let j = 3; j < h - 2; j += 2) p(c, x + 3, y + j, Math.max(3, ((j * 7) % (w - 6)) + 2), 1, K.n5);
  else if (state === 'standby') p(c, x + (w >> 1) - 1, y + (h >> 1) - 1, 2, 2, K.e_screen);
  else { p(c, x + w - 4, y + 2, 1, 3, K.n4); p(c, x + w - 5, y + 5, 1, 2, K.n4); }
}
/**
 * A screen turned towards the middle, for two side by side or one on an arm: drawn in perspective, its
 * outer edge 2 px shorter at top and bottom than its inner one, as Gather's.
 */
function angled(c: Ctx, x: number, y: number, w: number, h: number, state: Screen, outer: 'l' | 'r'): void {
  const face = state === 'lit' ? K.e_screen : state === 'standby' ? K.e_standby : K.n3;
  for (let i = 0; i < w; i++) {
    const t = outer === 'l' ? i / (w - 1) : 1 - i / (w - 1), d = Math.round(2 * (1 - t)), top = y + d, bottom = y + h - d;
    p(c, x + i, top, 1, bottom - top, K.n2);
    if (i === 0 || i === w - 1) { p(c, x + i, top, 1, bottom - top, K.n1); continue; }
    p(c, x + i, top + 1, 1, bottom - top - 2, face);
    if (state === 'lit' && i > 2 && i < w - 3) for (const j of [4, 7, 10]) if (y + j < bottom - 2 && y + j > top + 1 && (i + j) % 6 !== 0 && (j !== 10 || i < w / 2 + 2)) p(c, x + i, y + j, 1, 1, K.n5);
  }
  if (state === 'standby') p(c, x + (w >> 1) - 1, y + (h >> 1) - 1, 2, 2, K.e_screen);
  else if (state === 'off') { const gx = outer === 'l' ? x + w - 4 : x + 3; p(c, gx, y + 3, 1, 3, K.n4); p(c, gx - 1, y + 6, 1, 2, K.n4); }
}
const stand = (c: Ctx, cx: number, foot: number, col: string = K.n5) => { p(c, cx - 2, foot - 7, 4, 5, col); p(c, cx - 6, foot - 2, 12, 2, col); p(c, cx - 6, foot - 2, 12, 1, K.n6); };
function keyboard(c: Ctx, cx: number, y: number, w = 20, col: string = K.n7, keys: string = K.n5): void {
  const x = cx - (w >> 1);
  p(c, x, y, w, 5, col); p(c, x, y + 4, w, 1, K.n5);
  for (let j = 1; j < 4; j += 2) for (let i = x + 1; i < x + w - 1; i += 2) p(c, i, y + j, 1, 1, keys);
}
const mouse = (c: Ctx, x: number, y: number) => { p(c, x, y, 3, 5, K.n7); p(c, x + 1, y, 1, 2, K.n5); p(c, x, y + 4, 3, 1, K.n5); };
/** A laptop of 21 x 26 px, centred on `cx`, its front edge at `foot`: the lid standing up behind its keys. */
function laptop(c: Ctx, cx: number, foot: number, state: Screen, lid: string = K.n2, base: string = K.n6): void {
  const x = cx - 10;
  screen(c, x, foot - 26, 21, 14, state, lid);
  p(c, x, foot - 12, 21, 12, base); p(c, x, foot - 12, 21, 1, K.n4);
  p(c, x + 2, foot - 10, 17, 5, K.n7);
  for (let j = 0; j < 5; j += 2) for (let i = x + 3; i < x + 18; i += 2) p(c, i, foot - 10 + j, 1, 1, K.n5);
  p(c, x + 7, foot - 4, 7, 3, K.n7); p(c, x, foot - 1, 21, 1, K.n4);
}
/** Where the computer of a kit stands: the middle of its third, a screen on an arm at the west edge of its tile, as in Gather. */
const techX = (t: { k: DeskTech; at: number }): number => (t.k === 'extra' ? Math.max(11, t.at * 32 + 3) : t.at * 32 + 16);
/** The front edge of a computer: what decides what it covers and what covers it. */
const techFoot = (t: { k: DeskTech; back?: true }): number => {
  const laptopLike = t.k === 'laptop' || t.k === 'rugged' || t.k === 'dock';
  if (t.back) return laptopLike ? KIT.footBack + 4 : KIT.footScreenBack;
  return laptopLike ? KIT.footLaptop : KIT.footScreen + 7;
};

function paintTech(c: Ctx, k: DeskTech, cx: number, back: boolean, state: Screen): void {
  // A screen of the row behind stands on the rear edge and has no keyboard of its own.
  const foot = back ? KIT.footScreenBack : KIT.footScreen, kb = foot + 2;
  switch (k) {
    case 'monitor': screen(c, cx - 11, foot - 22, 22, 15, state); stand(c, cx, foot); if (!back) { keyboard(c, cx, kb); mouse(c, cx + 13, kb); } break;
    case 'extra': {
      // One screen on its own arm, turned towards the middle of the desk.
      angled(c, cx - 10, foot - 22, 21, 15, state, cx < 48 ? 'l' : 'r'); p(c, cx - 1, foot - 7, 3, 5, K.n5); p(c, cx - 5, foot - 2, 11, 2, K.n5); p(c, cx - 5, foot - 2, 11, 1, K.n6);
      break;
    }
    case 'dual':
      angled(c, cx - 20, foot - 20, 20, 15, state, 'l'); angled(c, cx, foot - 20, 20, 15, state, 'r');
      p(c, cx - 2, foot - 5, 4, 3, K.n5); p(c, cx - 7, foot - 2, 14, 2, K.n5); p(c, cx - 7, foot - 2, 14, 1, K.n6);
      if (!back) { keyboard(c, cx, kb); mouse(c, cx + 13, kb); }
      break;
    case 'imac':
      // Silver all round, the chin under the screen.
      screen(c, cx - 11, foot - 24, 22, 15, state, K.n7); p(c, cx - 11, foot - 9, 22, 4, K.n7); p(c, cx - 11, foot - 9, 22, 1, K.n6); p(c, cx - 1, foot - 7, 2, 1, K.n5);
      p(c, cx - 2, foot - 5, 4, 3, K.n6); p(c, cx - 5, foot - 2, 10, 2, K.n6);
      if (!back) { keyboard(c, cx, kb, 20, K.n8, K.n6); mouse(c, cx + 13, kb); }
      break;
    case 'gamer': {
      screen(c, cx - 15, foot - 22, 23, 15, state, K.n1); stand(c, cx - 3, foot, K.n2);
      // The tower beside it, with its coloured light strip.
      p(c, cx + 10, foot - 26, 9, 26, K.n1); p(c, cx + 11, foot - 25, 7, 24, K.n2);
      p(c, cx + 12, foot - 24, 1, 21, state === 'off' ? K.n3 : K.c2); ellipse(c, cx + 15, foot - 20, 2, 2, K.n3); ellipse(c, cx + 15, foot - 11, 2, 2, K.n3);
      if (!back) { keyboard(c, cx - 4, kb, 20, K.n1, state === 'off' ? K.n3 : K.r2); mouse(c, cx + 8, kb); }
      break;
    }
    case 'dev':
      // A screen turned on its side for code, and the wide one.
      screen(c, cx - 20, foot - 25, 12, 19, state); p(c, cx - 16, foot - 6, 3, 4, K.n5); p(c, cx - 19, foot - 2, 9, 2, K.n5);
      screen(c, cx - 6, foot - 21, 22, 14, state); stand(c, cx + 5, foot);
      if (!back) { keyboard(c, cx, kb); mouse(c, cx + 13, kb); }
      break;
    case 'musician':
      screen(c, cx - 10, foot - 21, 20, 14, state); stand(c, cx, foot);
      for (const x of [cx - 20, cx + 14]) { p(c, x, foot - 14, 7, 13, K.n1); ellipse(c, x + 3, foot - 9, 2, 2, K.n3); p(c, x + 2, foot - 4, 2, 1, K.n3); }
      if (!back) {
        // The keys of a small synthesiser in front.
        p(c, cx - 14, kb, 28, 8, K.n1); p(c, cx - 13, kb + 3, 26, 4, K.n8);
        for (let i = cx - 11; i < cx + 12; i += 3) p(c, i, kb + 3, 1, 2, K.n1);
        p(c, cx - 12, kb + 1, 3, 1, K.c2); p(c, cx - 8, kb + 1, 2, 1, K.y3);
      }
      break;
    case 'retro':
      // A beige box of the nineties: the deep case of a tube screen, its face set in, the drive in the chin.
      p(c, cx - 11, foot - 22, 22, 20, K.w5); p(c, cx - 11, foot - 22, 22, 1, K.w6); p(c, cx + 8, foot - 21, 3, 19, K.w4);
      screen(c, cx - 8, foot - 20, 15, 12, state, K.n2); p(c, cx - 7, foot - 6, 8, 1, K.w3); p(c, cx + 4, foot - 6, 2, 1, K.p3);
      p(c, cx - 9, foot - 2, 18, 2, K.w4);
      if (!back) { keyboard(c, cx, kb, 20, K.w5, K.w3); mouse(c, cx + 13, kb); }
      break;
    case 'laptop': laptop(c, cx, back ? KIT.footBack + 4 : KIT.footLaptop, state); if (!back) mouse(c, cx + 13, KIT.footLaptop - 7); break;
    case 'dock': {
      // Up on a stand, the lid above its keys.
      const f = back ? KIT.footBack + 4 : KIT.footLaptop;
      p(c, cx - 7, f - 8, 2, 8, K.n5); p(c, cx + 5, f - 8, 2, 8, K.n5); p(c, cx - 9, f - 1, 18, 1, K.n4);
      laptop(c, cx, f - 6, state, K.n2, K.n6);
      if (!back) mouse(c, cx + 13, f - 7);
      break;
    }
    case 'rugged': {
      const f = back ? KIT.footBack + 4 : KIT.footLaptop;
      laptop(c, cx, f, state, K.n1, K.n3);
      for (const [x, y] of [[cx - 11, f - 27], [cx + 8, f - 27], [cx - 11, f - 3], [cx + 8, f - 3]]) p(c, x, y, 4, 3, K.y2);
      break;
    }
  }
}

/** The middle of the main screen of a kit, where the sticky note of "Feierabend" goes; none without a computer. */
export function kitScreenSpot(kit: DeskKit): { x: number; y: number } | null {
  const t = kit.tech.find(x => !x.back) ?? kit.tech[0];
  if (!t) return null;
  const cx = techX(t), foot = t.back ? KIT.footScreenBack : KIT.footScreen;
  switch (t.k) {
    case 'laptop': case 'rugged': return { x: cx + 1, y: (t.back ? KIT.footBack + 4 : KIT.footLaptop) - 23 };
    case 'dock': return { x: cx + 1, y: (t.back ? KIT.footBack + 4 : KIT.footLaptop) - 29 };
    case 'dual': return { x: cx + 4, y: foot - 17 };
    case 'extra': return { x: cx + 1, y: foot - 19 };
    case 'gamer': return { x: cx - 2, y: foot - 19 };
    case 'dev': return { x: cx + 4, y: foot - 18 };
    default: return { x: cx + 2, y: foot - 19 };
  }
}

// ---- the things on the top ------------------------------------------------------------------

type Painter = (c: Ctx, x: number, y: number, on: boolean) => void;
/** A line of 1 px from one point to another. */
function line(c: Ctx, x0: number, y0: number, x1: number, y1: number, col: string, w = 1): void {
  const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
  for (let i = 0; i <= n; i++) p(c, Math.round(x0 + ((x1 - x0) * i) / n), Math.round(y0 + ((y1 - y0) * i) / n), w, w, col);
}
/** A flame of a candle, or its wick when it is out. */
const flame = (c: Ctx, x: number, y: number, on: boolean) => { if (on) { p(c, x, y - 3, 2, 3, K.c2); p(c, x, y - 2, 1, 2, K.y5); p(c, x + 1, y - 4, 1, 1, K.c2); } else p(c, x, y - 1, 1, 1, K.n1); };

/** Each thing drawn with its foot at `y` (its lowest row is `y - 1`) and its left at `x`, at Gather's size. */
const ITEM: Record<DeskItem, Painter> = {
  plant: (c, x, y) => {
    p(c, x + 3, y - 7, 10, 7, K.k3); p(c, x + 3, y - 7, 10, 2, K.k4); p(c, x + 4, y - 1, 8, 1, K.k2); p(c, x + 4, y - 5, 1, 3, K.k4);
    ellipse(c, x + 8, y - 10, 7, 3, K.p2); ellipse(c, x + 5, y - 13, 3, 3, K.p3); ellipse(c, x + 11, y - 13, 3, 3, K.p3);
    p(c, x + 7, y - 18, 2, 6, K.p3); p(c, x, y - 10, 3, 2, K.p3); p(c, x + 13, y - 10, 3, 2, K.p3);
    p(c, x + 7, y - 18, 1, 2, K.p4); p(c, x + 4, y - 15, 1, 2, K.p4); p(c, x + 10, y - 15, 1, 2, K.p4); p(c, x + 3, y - 8, 10, 1, K.p1);
  },
  fern: (c, x, y) => {
    p(c, x + 6, y - 8, 11, 8, K.n2); p(c, x + 6, y - 8, 11, 2, K.n3); p(c, x + 7, y - 1, 9, 1, K.n1);
    ellipse(c, x + 11, y - 12, 10, 4, K.p2); ellipse(c, x + 5, y - 15, 5, 4, K.p3); ellipse(c, x + 17, y - 15, 5, 4, K.p3);
    ellipse(c, x + 11, y - 18, 6, 4, K.p3); ellipse(c, x + 7, y - 21, 3, 3, K.p2); ellipse(c, x + 15, y - 21, 3, 3, K.p2); p(c, x + 11, y - 25, 2, 4, K.p3);
    p(c, x, y - 12, 3, 1, K.p3); p(c, x + 20, y - 12, 3, 1, K.p3); p(c, x + 11, y - 21, 1, 9, K.p1);
    p(c, x + 4, y - 17, 2, 1, K.p4); p(c, x + 16, y - 17, 2, 1, K.p4); p(c, x + 9, y - 20, 2, 1, K.p4); p(c, x + 14, y - 23, 1, 1, K.p4);
  },
  bigplant: (c, x, y) => {
    // A bird of paradise: long paddle leaves fanning out of a pale pot on thin stems.
    const leaf = (bx: number, by: number, tx: number, ty: number, r: number, col: string) => {
      line(c, x + 18, y - 9, x + bx, y - by, K.p1);
      const n = Math.max(Math.abs(tx - bx), Math.abs(ty - by));
      for (let i = 0; i <= n; i++) {
        const t = i / n, w = Math.max(1, Math.round(r * Math.sin(Math.PI * Math.min(1, t * 1.15)))), cx = x + bx + (tx - bx) * t, cy = y - by - (ty - by) * t;
        ellipse(c, Math.round(cx), Math.round(cy), w, w, col);
      }
      line(c, x + bx, y - by, x + tx, y - ty, K.p1);
      line(c, x + bx + (tx > bx ? 0 : -1), y - by - 2, x + Math.round((bx + tx) / 2), y - Math.round((by + ty) / 2) - 2, K.p4);
    };
    leaf(16, 24, 9, 43, 4, K.p2); leaf(20, 24, 27, 43, 4, K.p2);
    leaf(14, 18, 2, 31, 4, K.p3); leaf(22, 18, 35, 30, 4, K.p3);
    leaf(15, 13, 3, 16, 3, K.p2); leaf(21, 13, 33, 17, 3, K.p2);
    p(c, x + 12, y - 9, 13, 9, K.n6); p(c, x + 12, y - 9, 13, 2, K.n8); p(c, x + 22, y - 7, 2, 6, K.n5); p(c, x + 13, y - 1, 11, 1, K.n4);
  },
  cactus: (c, x, y) => {
    p(c, x + 2, y - 5, 6, 5, K.k3); p(c, x + 1, y - 5, 8, 1, K.k4); p(c, x + 3, y - 1, 4, 1, K.k2);
    p(c, x + 3, y - 13, 4, 8, K.p3); p(c, x + 4, y - 13, 1, 8, K.p4); p(c, x, y - 11, 2, 4, K.p3); p(c, x + 1, y - 8, 2, 1, K.p3);
    p(c, x + 7, y - 12, 2, 4, K.p3); p(c, x + 7, y - 9, 1, 1, K.p3); p(c, x + 4, y - 14, 2, 1, K.r2);
  },
  bonsai: (c, x, y) => {
    p(c, x, y - 4, 20, 4, K.n2); p(c, x + 1, y - 4, 18, 1, K.n3); p(c, x + 2, y - 1, 16, 1, K.n1);
    p(c, x + 9, y - 10, 2, 6, K.w1); p(c, x + 7, y - 9, 2, 2, K.w1); p(c, x + 11, y - 12, 2, 2, K.w1);
    ellipse(c, x + 6, y - 12, 5, 3, K.p2); ellipse(c, x + 14, y - 14, 5, 3, K.p2); ellipse(c, x + 10, y - 15, 3, 2, K.p3);
    p(c, x + 4, y - 14, 3, 1, K.p3); p(c, x + 12, y - 16, 3, 1, K.p3); p(c, x + 10, y - 17, 2, 1, K.p4);
  },
  blossom: (c, x, y) => {
    p(c, x + 4, y - 9, 6, 9, K.n8); p(c, x + 8, y - 9, 2, 9, K.n6); p(c, x + 4, y - 9, 6, 1, K.n6);
    p(c, x + 7, y - 16, 1, 7, K.p2); p(c, x + 3, y - 13, 4, 2, K.p3); p(c, x + 8, y - 12, 4, 2, K.p3);
    ellipse(c, x + 4, y - 18, 3, 3, K.r2); ellipse(c, x + 10, y - 17, 3, 3, K.r3); ellipse(c, x + 7, y - 20, 2, 2, K.r3);
    p(c, x + 4, y - 18, 1, 1, K.y4); p(c, x + 10, y - 17, 1, 1, K.y4);
  },
  terrarium: (c, x, y) => {
    p(c, x + 1, y - 14, 14, 14, K.g3); p(c, x + 2, y - 13, 12, 12, K.g4); p(c, x + 5, y - 16, 6, 2, K.n5);
    p(c, x + 2, y - 5, 12, 4, K.w2); p(c, x + 2, y - 5, 12, 1, K.w3); p(c, x + 4, y - 10, 2, 5, K.p3); p(c, x + 8, y - 9, 3, 4, K.p2); p(c, x + 10, y - 11, 2, 2, K.p3);
    p(c, x + 3, y - 12, 1, 4, K.n8);
  },
  mug: (c, x, y) => {
    p(c, x, y - 12, 9, 12, K.n5); p(c, x + 1, y - 11, 7, 11, K.n8); p(c, x + 1, y - 11, 7, 2, K.w1); p(c, x + 7, y - 9, 1, 9, K.n6);
    p(c, x + 9, y - 9, 2, 1, K.n5); p(c, x + 11, y - 8, 1, 4, K.n5); p(c, x + 9, y - 4, 2, 1, K.n5);
  },
  goblet: (c, x, y) => {
    p(c, x + 1, y - 2, 6, 2, K.n2); p(c, x + 3, y - 6, 2, 4, K.n3);
    p(c, x, y - 15, 8, 9, K.n2); p(c, x + 1, y - 14, 6, 7, K.n3); p(c, x + 1, y - 14, 6, 1, K.n4); p(c, x + 2, y - 12, 1, 4, K.n5);
  },
  tea: (c, x, y) => {
    p(c, x, y - 2, 13, 2, K.n6); p(c, x + 1, y - 2, 11, 1, K.n7);
    p(c, x + 2, y - 8, 8, 6, K.n8); p(c, x + 8, y - 8, 2, 6, K.n6); p(c, x + 3, y - 8, 6, 2, K.y2); p(c, x + 10, y - 7, 2, 1, K.n6); p(c, x + 11, y - 6, 1, 2, K.n6);
  },
  coffee: (c, x, y) => {
    p(c, x, y - 13, 8, 13, K.n6); p(c, x + 1, y - 12, 6, 11, K.w2); p(c, x + 1, y - 12, 6, 3, K.w5); p(c, x + 1, y - 7, 1, 5, K.w3);
    p(c, x, y - 14, 8, 2, K.n2); p(c, x + 5, y - 17, 1, 4, K.c2);
  },
  flask: (c, x, y) => {
    p(c, x + 1, y - 12, 6, 12, K.g1); p(c, x + 2, y - 11, 1, 10, K.g2); p(c, x + 5, y - 11, 1, 10, K.n1);
    p(c, x + 2, y - 15, 4, 3, K.n2); p(c, x + 3, y - 15, 2, 1, K.n3); p(c, x + 1, y - 8, 6, 3, K.n8);
  },
  cans: (c, x, y) => { p(c, x, y - 14, 8, 14, K.c2); p(c, x, y - 14, 8, 2, K.n6); p(c, x + 1, y - 9, 6, 3, K.n8); p(c, x + 1, y - 13, 1, 12, K.c3); p(c, x + 6, y - 12, 1, 11, K.c1); },
  bottles: (c, x, y) => { p(c, x, y - 11, 7, 11, K.w2); p(c, x + 2, y - 17, 3, 6, K.w2); p(c, x + 2, y - 18, 3, 1, K.y2); p(c, x, y - 8, 7, 4, K.y4); p(c, x + 1, y - 10, 1, 9, K.w3); },
  snack: (c, x, y) => {
    ellipse(c, x + 11, y - 4, 11, 3, K.n6); ellipse(c, x + 11, y - 4, 10, 2, K.n8);
    p(c, x + 3, y - 14, 8, 9, K.w3); p(c, x + 4, y - 13, 6, 7, K.w5); p(c, x + 4, y - 9, 6, 1, K.p3); p(c, x + 4, y - 8, 6, 1, K.k3);
    p(c, x + 12, y - 12, 8, 8, K.w3); p(c, x + 13, y - 11, 6, 6, K.w5); p(c, x + 13, y - 8, 6, 1, K.p3); p(c, x + 13, y - 7, 6, 1, K.k3);
  },
  cake: (c, x, y) => {
    p(c, x, y - 3, 22, 3, K.n7); p(c, x, y - 1, 22, 1, K.n5);
    p(c, x + 1, y - 12, 20, 9, K.w5); p(c, x + 1, y - 12, 20, 4, K.r3); p(c, x + 1, y - 8, 20, 1, K.r2);
    for (const dx of [4, 10, 16]) { p(c, x + dx, y - 13, 2, 2, K.k3); p(c, x + dx, y - 13, 1, 1, K.k5); }
  },
  headphones: (c, x, y) => {
    // Lying on the top: the band in an arch, the two cups at its ends.
    line(c, x + 3, y - 8, x + 5, y - 15, K.n1, 2); line(c, x + 5, y - 16, x + 14, y - 16, K.n1, 2); line(c, x + 14, y - 15, x + 16, y - 8, K.n1, 2);
    p(c, x + 6, y - 18, 8, 1, K.n1); p(c, x + 6, y - 17, 8, 1, K.n3);
    for (const cx of [3, 16]) { ellipse(c, x + cx, y - 4, 3, 4, K.n1); ellipse(c, x + cx, y - 4, 2, 3, K.n2); p(c, x + cx, y - 5, 1, 2, K.c2); }
  },
  book: (c, x, y) => {
    // Closed, lying on the top: its cover, a pale band, the pages along the front.
    p(c, x, y - 16, 14, 16, K.k2); p(c, x + 2, y - 16, 12, 14, K.k3); p(c, x + 2, y - 16, 12, 1, K.k4);
    p(c, x + 4, y - 7, 8, 2, K.n8); p(c, x + 4, y - 12, 8, 1, K.k4); p(c, x + 1, y - 2, 13, 2, K.n7);
  },
  openbook: (c, x, y) => {
    p(c, x, y - 13, 26, 13, K.k2); p(c, x + 1, y - 13, 11, 11, K.n8); p(c, x + 14, y - 13, 11, 11, K.n8); p(c, x + 12, y - 13, 2, 12, K.n6);
    for (let j = 9; j < 19; j += 2) { p(c, x + 3, y - 20 + j, 7, 1, K.n6); p(c, x + 16, y - 20 + j, 7, 1, K.n6); }
    p(c, x, y - 2, 26, 2, K.k3);
  },
  notebook: (c, x, y) => {
    p(c, x + 1, y - 16, 15, 16, K.g1); p(c, x + 2, y - 15, 13, 14, K.g2); p(c, x + 1, y - 16, 15, 1, K.g3);
    for (let j = 14; j > 1; j -= 3) p(c, x, y - j, 2, 1, K.n5);
    p(c, x + 5, y - 12, 7, 3, K.n8); p(c, x + 2, y - 2, 13, 1, K.g1);
  },
  papers: (c, x, y) => {
    p(c, x + 2, y - 12, 16, 12, K.n6); p(c, x, y - 14, 16, 12, K.n5); p(c, x + 1, y - 13, 14, 10, K.n8);
    for (let j = 11; j > 4; j -= 2) p(c, x + 3, y - j, j % 4 ? 10 : 7, 1, K.n6); p(c, x + 3, y - 12, 5, 1, K.n4);
  },
  phone: (c, x, y) => {
    // A rotary phone: the case with its dial, the handset across the top.
    p(c, x + 2, y - 11, 16, 11, K.n1); p(c, x + 3, y - 10, 14, 9, K.n2); ellipse(c, x + 10, y - 6, 4, 3, K.c2); ellipse(c, x + 10, y - 6, 2, 1, K.n2); p(c, x + 10, y - 6, 1, 1, K.n8);
    p(c, x, y - 17, 20, 5, K.n1); p(c, x + 1, y - 17, 18, 1, K.n3);
    p(c, x, y - 20, 5, 4, K.c2); p(c, x + 15, y - 20, 5, 4, K.c2); p(c, x + 1, y - 20, 3, 1, K.c3); p(c, x + 16, y - 20, 3, 1, K.c3);
  },
  tablet: (c, x, y) => {
    p(c, x, y - 12, 14, 12, K.n1); p(c, x + 1, y - 11, 12, 10, K.n3); p(c, x + 2, y - 10, 4, 1, K.n4);
    p(c, x + 15, y - 10, 5, 9, K.n1); p(c, x + 16, y - 9, 3, 7, K.n3);
  },
  lava: (c, x, y, on) => {
    p(c, x + 1, y - 5, 10, 5, K.n3); p(c, x, y - 1, 12, 1, K.n2); p(c, x + 2, y - 5, 8, 1, K.n4);
    p(c, x + 3, y - 19, 6, 14, on ? K.c3 : K.c1); p(c, x + 4, y - 21, 4, 2, on ? K.c3 : K.c1); p(c, x + 4, y - 16, 3, 3, K.c2); p(c, x + 5, y - 10, 3, 2, K.c2); p(c, x + 4, y - 7, 2, 1, K.c2);
    p(c, x + 4, y - 24, 4, 3, K.n3);
  },
  candelabra: (c, x, y, on) => {
    // Three candles on a gilt stand.
    p(c, x + 9, y - 3, 10, 3, K.y2); p(c, x + 10, y - 4, 8, 1, K.y3); p(c, x + 13, y - 13, 3, 10, K.y3); p(c, x + 14, y - 13, 1, 10, K.y4);
    p(c, x + 3, y - 14, 23, 2, K.y3); p(c, x + 3, y - 14, 23, 1, K.y4); p(c, x + 3, y - 17, 3, 3, K.y3); p(c, x + 23, y - 17, 3, 3, K.y3);
    p(c, x, y - 18, 8, 2, K.y2); p(c, x + 11, y - 20, 7, 2, K.y2); p(c, x + 21, y - 18, 7, 2, K.y2); p(c, x + 13, y - 18, 3, 4, K.y3);
    for (const [cx, top] of [[3, 22], [13, 24], [23, 22]] as const) { p(c, x + cx, y - top, 3, top - 18 + (cx === 13 ? -2 : 0), K.n8); p(c, x + cx + 2, y - top, 1, 4, K.n6); flame(c, x + cx + 1, y - top, on); }
  },
  candle: (c, x, y, on) => {
    // One candle on a gilt candlestick.
    p(c, x + 1, y - 3, 8, 3, K.y2); p(c, x + 2, y - 4, 6, 1, K.y3); p(c, x + 4, y - 12, 2, 8, K.y3); p(c, x + 3, y - 9, 4, 2, K.y2);
    p(c, x + 2, y - 14, 6, 2, K.y2); p(c, x + 3, y - 20, 4, 6, K.n8); p(c, x + 6, y - 20, 1, 6, K.n6); flame(c, x + 4, y - 20, on);
  },
  headstone: (c, x, y) => {
    // A big gravestone with a rounded top, a skull in relief and a plaque.
    p(c, x, y - 4, 27, 4, K.n1); p(c, x + 1, y - 4, 25, 1, K.n3);
    p(c, x + 7, y - 28, 13, 2, K.n2); p(c, x + 4, y - 26, 19, 2, K.n2); p(c, x + 2, y - 24, 23, 20, K.n2);
    p(c, x + 8, y - 27, 11, 1, K.n3); p(c, x + 5, y - 25, 17, 1, K.n3); p(c, x + 4, y - 23, 19, 18, K.n3); p(c, x + 22, y - 23, 1, 18, K.n2);
    ellipse(c, x + 13, y - 19, 3, 3, K.n4); p(c, x + 12, y - 19, 1, 1, K.n2); p(c, x + 14, y - 19, 1, 1, K.n2); p(c, x + 12, y - 16, 3, 1, K.n4);
    p(c, x + 7, y - 13, 13, 7, K.n2); p(c, x + 8, y - 12, 11, 5, K.n4); for (const j of [11, 9]) p(c, x + 9, y - j, 9, 1, K.n2);
  },
  pizza: (c, x, y) => {
    // An open box: the lid standing up behind, the pizza in the bottom.
    p(c, x, y - 45, 30, 31, K.w3); p(c, x + 1, y - 44, 28, 29, K.w4); p(c, x + 3, y - 42, 24, 25, K.w5); p(c, x + 9, y - 34, 12, 8, K.w3); p(c, x + 11, y - 32, 8, 4, K.k3);
    p(c, x, y - 15, 30, 15, K.w3); p(c, x + 1, y - 14, 28, 13, K.w5);
    ellipse(c, x + 15, y - 8, 12, 5, K.w2); ellipse(c, x + 15, y - 8, 11, 4, K.y3);
    for (const [dx, dy] of [[8, -9], [14, -6], [20, -10], [11, -11], [19, -6], [15, -10]]) p(c, x + dx, y + dy, 2, 2, K.k3);
  },
  soup: (c, x, y) => {
    // A bowl of tomato soup with its spoon.
    p(c, x + 1, y - 9, 19, 7, K.n8); p(c, x + 3, y - 2, 15, 2, K.n6); p(c, x, y - 10, 21, 2, K.n6); p(c, x + 16, y - 8, 3, 5, K.n6);
    ellipse(c, x + 10, y - 11, 9, 2, K.k3); p(c, x + 6, y - 12, 3, 1, K.k4);
    line(c, x + 13, y - 11, x + 18, y - 16, K.n5); p(c, x + 18, y - 17, 2, 2, K.n5);
  },
  nutcracker: (c, x, y) => {
    p(c, x + 1, y - 2, 8, 2, K.n2); p(c, x + 2, y - 6, 2, 4, K.n1); p(c, x + 6, y - 6, 2, 4, K.n1); p(c, x + 2, y - 9, 6, 3, K.n8);
    p(c, x + 1, y - 15, 8, 6, K.k3); p(c, x + 4, y - 14, 2, 1, K.y3); p(c, x + 4, y - 12, 2, 1, K.y3); p(c, x, y - 14, 1, 4, K.k3); p(c, x + 9, y - 14, 1, 4, K.k3);
    p(c, x + 2, y - 18, 6, 3, K.w5); p(c, x + 3, y - 17, 1, 1, K.n1); p(c, x + 6, y - 17, 1, 1, K.n1); p(c, x + 3, y - 16, 4, 1, K.n8);
    p(c, x + 2, y - 22, 6, 4, K.n1); p(c, x + 2, y - 19, 6, 1, K.y3);
  },
  ball: (c, x, y) => {
    ellipse(c, x + 5, y - 5, 5, 5, K.n8); p(c, x + 4, y - 7, 3, 3, K.n1); p(c, x + 1, y - 4, 2, 2, K.n1); p(c, x + 7, y - 3, 2, 2, K.n1); p(c, x + 3, y - 1, 3, 1, K.n6);
  },
  robotarm: (c, x, y) => {
    // An industrial arm on its base, its claw reaching over the top.
    p(c, x + 1, y - 6, 16, 6, K.n1); p(c, x + 2, y - 6, 14, 2, K.n3); ellipse(c, x + 9, y - 8, 5, 3, K.n2);
    line(c, x + 7, y - 9, x + 13, y - 28, K.y3, 4); line(c, x + 8, y - 9, x + 14, y - 28, K.y4, 1);
    ellipse(c, x + 14, y - 29, 3, 3, K.n2); p(c, x + 14, y - 30, 1, 1, K.n4);
    line(c, x + 15, y - 31, x + 26, y - 36, K.y3, 3); ellipse(c, x + 27, y - 35, 2, 2, K.n2);
    line(c, x + 26, y - 33, x + 24, y - 26, K.n1, 2); line(c, x + 28, y - 33, x + 29, y - 26, K.n1, 2);
  },
  tombstone: (c, x, y) => {
    p(c, x, y - 4, 18, 4, K.n1); p(c, x + 1, y - 4, 16, 1, K.n3);
    p(c, x + 2, y - 14, 14, 10, K.n2); p(c, x + 3, y - 13, 12, 8, K.n3);
    p(c, x + 7, y - 22, 4, 9, K.n2); p(c, x + 3, y - 19, 12, 4, K.n2); p(c, x + 8, y - 21, 2, 7, K.n3); p(c, x + 4, y - 18, 10, 2, K.n3);
    p(c, x + 6, y - 10, 6, 1, K.n2); p(c, x + 6, y - 8, 4, 1, K.n2);
  },
  skull: (c, x, y) => {
    ellipse(c, x + 7, y - 11, 7, 6, K.n8); p(c, x, y - 12, 15, 3, K.n8); p(c, x + 4, y - 5, 7, 4, K.n8); p(c, x + 4, y - 1, 7, 1, K.n6); p(c, x + 12, y - 13, 2, 7, K.n6);
    p(c, x + 3, y - 11, 3, 3, K.n1); p(c, x + 9, y - 11, 3, 3, K.n1); p(c, x + 7, y - 7, 1, 2, K.n2);
    for (const dx of [5, 7, 9]) p(c, x + dx, y - 3, 1, 1, K.n4);
  },
  spider: (c, x, y) => {
    // A giant toy spider: eight legs bent at the knee, a round body with a red mark.
    const legs: [number, number, number, number, number, number][] = [[11, 22, 5, 30, 1, 21], [10, 18, 3, 22, 0, 12], [11, 14, 4, 11, 2, 3], [13, 11, 8, 6, 7, 0]];
    for (const [bx, by, kx, ky, tx, ty] of legs) for (const m of [false, true]) {
      const X = (v: number) => x + (m ? 31 - v : v);
      line(c, X(bx), y - by, X(kx), y - ky, K.n1, 2); line(c, X(kx), y - ky, X(tx), y - ty, K.n1, 2);
    }
    ellipse(c, x + 15, y - 20, 7, 6, K.n1); ellipse(c, x + 15, y - 21, 6, 5, K.n2); ellipse(c, x + 13, y - 23, 2, 1, K.n3); p(c, x + 14, y - 20, 3, 3, K.r2);
    ellipse(c, x + 15, y - 11, 4, 3, K.n1); ellipse(c, x + 15, y - 11, 3, 2, K.n2); p(c, x + 13, y - 12, 1, 1, K.r3); p(c, x + 17, y - 12, 1, 1, K.r3);
  },
  deer: (c, x, y) => {
    p(c, x + 1, y - 3, 8, 3, K.n3); p(c, x + 2, y - 3, 6, 1, K.n4);
    p(c, x + 2, y - 6, 1, 3, K.n4); p(c, x + 6, y - 6, 1, 3, K.n4); p(c, x + 2, y - 9, 6, 3, K.n5); p(c, x + 6, y - 12, 2, 3, K.n5); p(c, x + 6, y - 13, 3, 2, K.n5);
    p(c, x + 5, y - 17, 1, 4, K.n4); p(c, x + 8, y - 17, 1, 4, K.n4); p(c, x + 4, y - 16, 1, 1, K.n4); p(c, x + 9, y - 16, 1, 1, K.n4); p(c, x + 3, y - 17, 1, 1, K.n4);
  },
  duck: (c, x, y) => {
    ellipse(c, x + 5, y - 3, 5, 3, K.y3); ellipse(c, x + 8, y - 8, 3, 3, K.y3); p(c, x + 10, y - 8, 2, 2, K.c2); p(c, x + 8, y - 9, 1, 1, K.n1);
    p(c, x + 2, y - 4, 4, 1, K.y2); p(c, x + 1, y - 1, 8, 1, K.y2);
  },
  camera: (c, x, y) => {
    p(c, x + 6, y - 16, 2, 10, K.n2); p(c, x + 2, y - 6, 2, 6, K.n2); p(c, x + 10, y - 6, 2, 6, K.n2); p(c, x + 4, y - 8, 6, 2, K.n2);
    p(c, x + 1, y - 26, 12, 9, K.n1); p(c, x + 2, y - 25, 10, 7, K.n2); ellipse(c, x + 7, y - 22, 3, 3, K.n3); p(c, x + 7, y - 22, 1, 1, K.g3); p(c, x + 11, y - 25, 1, 1, K.c2);
  },
  mic: (c, x, y) => {
    p(c, x + 1, y - 3, 8, 3, K.n2); p(c, x + 1, y - 3, 8, 1, K.n3); p(c, x + 4, y - 10, 2, 7, K.n3);
    ellipse(c, x + 5, y - 15, 4, 5, K.n2); for (let j = 18; j > 11; j -= 2) p(c, x + 3, y - j, 4, 1, K.n4);
  },
  teddy: (c, x, y) => {
    ellipse(c, x + 9, y - 6, 6, 5, K.w3); ellipse(c, x + 9, y - 14, 5, 5, K.w3); ellipse(c, x + 4, y - 18, 2, 2, K.w3); ellipse(c, x + 14, y - 18, 2, 2, K.w3);
    ellipse(c, x + 9, y - 12, 2, 1, K.w5); p(c, x + 7, y - 15, 1, 1, K.n1); p(c, x + 11, y - 15, 1, 1, K.n1); p(c, x + 9, y - 13, 1, 1, K.n1);
    p(c, x + 4, y - 3, 3, 3, K.w4); p(c, x + 12, y - 3, 3, 3, K.w4); p(c, x + 7, y - 9, 5, 1, K.c2);
  },
  figurine: (c, x, y) => {
    p(c, x + 2, y - 4, 11, 4, K.n4); p(c, x + 2, y - 4, 11, 1, K.n5);
    p(c, x + 3, y - 10, 9, 6, K.s2); ellipse(c, x + 7, y - 13, 3, 3, K.s2); p(c, x + 6, y - 16, 2, 1, K.s2); p(c, x + 5, y - 14, 1, 2, K.s3); p(c, x + 4, y - 9, 1, 4, K.s3);
  },
  orb: (c, x, y) => {
    p(c, x + 3, y - 5, 8, 5, K.y2); p(c, x + 2, y - 1, 10, 1, K.y1); p(c, x + 4, y - 5, 6, 1, K.y3);
    ellipse(c, x + 7, y - 13, 7, 7, K.v2); ellipse(c, x + 7, y - 13, 4, 4, K.v3); p(c, x + 4, y - 17, 2, 1, K.n8); p(c, x + 9, y - 11, 1, 1, K.n8);
  },
  printer3d: (c, x, y) => {
    p(c, x, y - 26, 26, 26, K.n1); p(c, x + 2, y - 24, 22, 19, K.n3); p(c, x + 2, y - 24, 22, 1, K.n4);
    p(c, x + 10, y - 23, 6, 3, K.n6); p(c, x + 12, y - 20, 2, 2, K.n5); p(c, x + 8, y - 11, 10, 6, K.c2); p(c, x + 8, y - 11, 10, 1, K.c3);
    p(c, x + 2, y - 5, 22, 2, K.n2); p(c, x, y - 3, 26, 3, K.n2);
  },
  apple: (c, x, y) => { ellipse(c, x + 5, y - 5, 5, 5, K.k3); p(c, x + 10, y - 7, 1, 4, K.k3); p(c, x + 2, y - 8, 2, 2, K.k5); p(c, x + 5, y - 12, 1, 3, K.w1); p(c, x + 6, y - 12, 3, 2, K.p3); p(c, x + 8, y - 4, 1, 3, K.k2); },
  inbox: (c, x, y) => {
    p(c, x + 2, y - 10, 14, 5, K.n8); p(c, x + 3, y - 9, 10, 1, K.n6);
    p(c, x, y - 6, 18, 6, K.n2); p(c, x + 1, y - 6, 16, 1, K.n4); p(c, x + 1, y - 3, 16, 1, K.n3);
  },
};
/** How wide each thing is, to set them side by side. */
export const KIT_ITEM_WIDTH: Record<DeskItem, number> = {
  plant: 16, cactus: 10, bonsai: 20, blossom: 14, terrarium: 16, mug: 12, tea: 13, coffee: 8, flask: 8, cans: 8, bottles: 7,
  snack: 22, cake: 22, headphones: 19, book: 14, notebook: 16, papers: 18, phone: 20, tablet: 20, lava: 12, duck: 12, camera: 14,
  mic: 10, teddy: 18, figurine: 15, orb: 14, printer3d: 26, apple: 11, inbox: 18, fern: 23, bigplant: 37, candelabra: 28,
  tombstone: 18, skull: 15, spider: 32, deer: 10, goblet: 8, openbook: 26, candle: 10,
  pizza: 30, soup: 21, headstone: 27, nutcracker: 10, ball: 10, robotarm: 30,
};
/** What lies at the front of the top: flat things and small ones; the rest stands at the back, rising above the rear edge. */
const FRONT_ROW = new Set<DeskItem>(['headphones', 'book', 'openbook', 'notebook', 'papers', 'tablet', 'snack', 'cake', 'duck', 'orb', 'apple', 'skull', 'deer', 'flask', 'ball']);
/** Where a thing of the row behind has its foot, below `KIT.footBehind`: the big plant further back, an open pizza box on the top. */
const BEHIND_FOOT: Partial<Record<DeskItem, number>> = { bigplant: -2, pizza: 10, robotarm: 2 };
/** Things that give a desk without a computer its light. */
const LIGHTS = new Set<DeskItem>(['candelabra', 'candle', 'lava']);

// ---- beside the desk --------------------------------------------------------------------------

/**
 * What stands beside the desk, on the floor of the chair's row: its foot, and its left edge for each
 * column of the export (0 to 2 under the desk, 1 the chair's, 3 east of it), as in Gather.
 */
const SIDE: Record<DeskSide, { foot: number; x: readonly [number, number, number, number]; paint: (c: Ctx, x: number, y: number) => void }> = {
  guitar: { foot: Y + 52, x: [8, 85, 85, 98], paint: (c, x, y) => {
    // Leaning on the desk: the neck up and a little east.
    p(c, x + 6, y - 32, 3, 3, K.n1); for (let j = 0; j < 15; j++) p(c, x + 5 + (j < 7 ? 1 : 0), y - 29 + j, 2, 1, K.w1);
    ellipse(c, x + 6, y - 7, 6, 6, K.w2); ellipse(c, x + 6, y - 7, 5, 5, K.w3); ellipse(c, x + 6, y - 15, 4, 4, K.w2); ellipse(c, x + 6, y - 15, 3, 3, K.w3);
    ellipse(c, x + 6, y - 11, 1, 1, K.n1); p(c, x + 6, y - 27, 1, 21, K.n7); p(c, x + 4, y - 5, 5, 1, K.w1); p(c, x + 2, y - 9, 1, 3, K.w4);
  } },
  broom: { foot: Y + 62, x: [8, 75, 75, 98], paint: (c, x, y) => {
    line(c, x + 3, y - 31, x + 9, y - 13, K.w2, 2); p(c, x + 3, y - 31, 1, 1, K.w3);
    p(c, x + 7, y - 13, 6, 2, K.k2); p(c, x + 8, y - 13, 4, 1, K.k4);
    for (let j = 0; j < 11; j++) { const w = 6 + Math.round(j * 0.9); p(c, x + 10 - (w >> 1), y - 11 + j, w, 1, K.y3); }
    for (const dx of [-3, 0, 3, 6]) p(c, x + 9 + dx, y - 6, 1, 6, K.y2);
  } },
  coffeecart: { foot: Y + 62, x: [8, 73, 73, 100], paint: (c, x, y) => {
    // A dark cabinet with an open shelf, a copper kettle in it (round belly, spout to the west, handle to the east), two small lights at its foot.
    p(c, x, y - 32, 19, 32, K.n1); p(c, x + 1, y - 31, 17, 10, K.n2); p(c, x + 1, y - 31, 17, 1, K.n3);
    p(c, x + 1, y - 20, 17, 14, K.n1); p(c, x + 2, y - 19, 15, 12, K.n1);
    ellipse(c, x + 10, y - 11, 5, 4, K.c1); ellipse(c, x + 10, y - 12, 4, 3, K.c2); p(c, x + 7, y - 14, 2, 1, K.c3);
    p(c, x + 8, y - 16, 4, 1, K.c1); p(c, x + 9, y - 17, 2, 1, K.n4);
    line(c, x + 5, y - 11, x + 3, y - 14, K.c1, 2); p(c, x + 15, y - 14, 1, 5, K.n4); p(c, x + 13, y - 15, 2, 1, K.n4); p(c, x + 13, y - 9, 2, 1, K.n4);
    p(c, x + 5, y - 7, 10, 1, K.n2);
    p(c, x + 1, y - 5, 17, 4, K.n2); p(c, x + 11, y - 3, 2, 1, K.p3); p(c, x + 14, y - 3, 2, 1, K.k3);
  } },
  ham: { foot: Y + 62, x: [0, 0, 64, 96], paint: (c, x, y) => {
    // A roast on its platter.
    ellipse(c, x + 16, y - 6, 15, 5, K.n6); ellipse(c, x + 16, y - 7, 14, 4, K.n8);
    ellipse(c, x + 19, y - 13, 10, 8, K.w1); ellipse(c, x + 19, y - 14, 9, 7, K.w2); ellipse(c, x + 24, y - 14, 4, 5, K.r3); ellipse(c, x + 24, y - 14, 2, 3, K.r2);
    p(c, x + 13, y - 19, 6, 1, K.w3); p(c, x + 2, y - 14, 8, 3, K.n8); ellipse(c, x + 2, y - 13, 2, 2, K.n8);
  } },
  beer: { foot: Y + 62, x: [8, 30, 62, 86], paint: (c, x, y) => {
    // A bottle standing on the floor.
    {
      const bx = x, by = y;
      p(c, bx, by - 12, 6, 12, K.w1); p(c, bx + 1, by - 11, 1, 10, K.w3); p(c, bx + 1, by - 17, 4, 5, K.w1); p(c, bx + 1, by - 18, 4, 1, K.y3); p(c, bx, by - 8, 6, 3, K.n8);
    }
  } },
  cake: { foot: Y + 56, x: [2, 62, 62, 98], paint: (c, x, y) => {
    p(c, x, y - 3, 15, 3, K.n7); p(c, x, y - 1, 15, 1, K.n5);
    p(c, x + 2, y - 12, 11, 9, K.n8); p(c, x + 2, y - 12, 11, 3, K.r3); p(c, x + 2, y - 7, 11, 1, K.r3); p(c, x + 6, y - 14, 2, 2, K.k3);
  } },
  lunchbag: { foot: Y + 63, x: [14, 79, 79, 104], paint: (c, x, y) => {
    p(c, x + 1, y - 15, 13, 15, K.w4); p(c, x + 1, y - 15, 13, 1, K.w5); p(c, x + 11, y - 14, 2, 14, K.w3);
    p(c, x, y - 18, 15, 4, K.w3); p(c, x + 1, y - 18, 13, 1, K.w5); p(c, x + 4, y - 9, 5, 1, K.w3);
  } },
  sidetable: { foot: Y + 60, x: [2, 68, 68, 100], paint: (c, x, y) => {
    ellipse(c, x + 11, y - 18, 11, 4, K.w1); ellipse(c, x + 11, y - 19, 10, 3, K.w3);
    for (const lx of [3, 18]) line(c, x + lx + 1, y - 15, x + lx, y - 1, K.w1, 2);
    line(c, x + 11, y - 15, x + 11, y - 2, K.w1, 2); ellipse(c, x + 15, y - 20, 2, 1, K.n8);
  } },
};

// ---- the lamp ---------------------------------------------------------------------------------

/** The lamp of the desk set, for a desk without a computer or a light of its own: on while its person is in. */
function lamp(c: Ctx, x: number, on: boolean): void {
  const L = Y + 1;
  if (on) { p(c, x - 4, L + 9, 16, 4, K.e_screen); p(c, x - 2, L + 8, 12, 1, K.e_screen); p(c, x - 2, L + 13, 12, 1, K.e_screen); }
  p(c, x, L + 9, 7, 2, K.y1); p(c, x + 1, L + 9, 5, 1, K.y2); p(c, x + 3, L + 2, 1, 7, K.y2); p(c, x + 4, L + 2, 1, 7, K.y1);
  p(c, x - 1, L - 4, 9, 1, K.y1); p(c, x - 2, L - 3, 11, 5, K.y1); p(c, x - 1, L - 3, 9, 4, on ? K.e_lamp : K.s2); p(c, x, L - 4, 7, 1, on ? K.e_lamp : K.s1);
  if (on) { p(c, x + 2, L - 2, 3, 2, K.e_screen); p(c, x - 1, L + 1, 9, 1, K.e_screen); } else p(c, x - 1, L, 9, 1, K.s1);
}

export interface KitPlace { k: DeskItem; x: number; y: number; row: 'behind' | 'back' | 'front' }

/**
 * Where the things of a kit stand: left x and foot y of each. Exported for the tests, which hold
 * the sizes and places against Gather's. Of the things on one third the later ones of the export
 * stand further west, as Gather draws them; things at the back rise above the rear edge, flat ones
 * lie in front. Beside a computer they keep to its corners: at the back to its west, in front to
 * its east.
 */
export function kitItemPlaces(kit: DeskKit): KitPlace[] {
  const out: KitPlace[] = [];
  const W = KIT_ITEM_WIDTH;
  /** A row of things set side by side round `cx`, squeezed together where they are wider than a third and a bit. */
  const row = (items: DeskItem[], cx: number, y: number, r: KitPlace['row']) => {
    if (!items.length) return;
    const total = items.reduce((n, k) => n + W[k], 0), room = 38, gap = total + items.length - 1 <= room ? 1 : -Math.ceil((total - room) / Math.max(1, items.length - 1));
    let x = Math.round(cx - (total + gap * (items.length - 1)) / 2);
    items.forEach((k, i) => { out.push({ k, x: Math.max(0, x), y: y + (i % 2 ? 2 : 0), row: r }); x += W[k] + gap; });
  };
  // The row behind the desk: at the rear edge, the big plant a little further back.
  for (let s = 0; s < 3; s++) {
    const items = kit.items.filter(i => i.back && i.at === s).map(i => i.k).reverse();
    for (const k of items) out.push({ k, x: Math.max(0, s * 32 + 16 - (W[k] >> 1) + (k === 'candelabra' ? 2 : k === 'robotarm' ? 8 : 0)), y: KIT.footBehind + (BEHIND_FOOT[k] ?? 4), row: 'behind' });
  }
  const computers = new Set(kit.tech.filter(t => !t.back).map(t => t.at as number));
  if (!kit.tech.some(t => !t.back) && !kit.items.some(i => LIGHTS.has(i.k))) computers.add(lampThird(kit));
  for (let s = 0; s < 3; s++) {
    const items = kit.items.filter(i => !i.back && i.at === s).map(i => i.k).reverse(), x0 = s * 32;
    if (!items.length) continue;
    const back = items.filter(k => !FRONT_ROW.has(k) && k !== 'spider'), front = items.filter(k => FRONT_ROW.has(k));
    for (const k of items.filter(k => k === 'spider')) out.push({ k, x: Math.max(0, x0 + 2), y: KIT.front + 7, row: 'front' });
    if (computers.has(s)) {
      // Beside the computer: the standing things at its back west, the flat ones in front east.
      back.forEach((k, i) => out.push({ k, x: Math.max(0, i % 2 ? x0 + 29 : x0 + 3 - W[k]), y: KIT.footBack, row: 'back' }));
      front.forEach((k, i) => out.push({ k, x: Math.max(0, i % 2 ? x0 + 3 - (W[k] >> 1) : x0 + 30 - (W[k] >> 1)), y: KIT.footFront + 2, row: 'front' }));
    } else if (back.length + front.length === 1) {
      const k = back[0] ?? front[0];
      out.push({ k, x: Math.max(0, x0 + 16 - (W[k] >> 1)), y: back.length ? KIT.footAlone : KIT.footFront, row: back.length ? 'back' : 'front' });
    } else {
      // A thing at the back and one in front stand a little apart, as Gather has a notebook before a plant.
      const apart = back.length === 1 && front.length === 1 ? 6 : 0;
      row(back, x0 + 16 - apart, KIT.footBack, 'back');
      row(front, x0 + 16 + apart, KIT.footFront, 'front');
    }
  }
  return out;
}
/** The third that carries the lamp of a desk without a computer: the one with the fewest things. */
const lampThird = (kit: DeskKit): number => [0, 1, 2].sort((a, b) => kit.items.filter(i => !i.back && i.at === a).length - kit.items.filter(i => !i.back && i.at === b).length)[0];

/** The whole desk of a kit for a light, on a canvas of `KIT_W` x `KIT_H`. */
export function paintKitDesk(c: Ctx, kit: DeskKit, light: DeskLight): void {
  const state = screenOf(light), on = lampOn(light);
  paintTop(c, kit.top);
  const places = kitItemPlaces(kit);
  // The row behind first: its screens, then its things.
  for (const t of kit.tech.filter(x => x.back)) paintTech(c, t.k, techX(t), true, state);
  for (const pl of places.filter(q => q.row === 'behind')) ITEM[pl.k](c, pl.x, pl.y, on);
  const front = kit.tech.filter(x => !x.back);
  // With a person in, the screens lay a warm pool on the top.
  if (on) for (const t of front) p(c, techX(t) - 14, techFoot(t) - 12, 28, 3, K.e_screen);
  // Without a computer or a light of its own the lamp says it, in the third with the fewest things.
  if (!front.length && !kit.items.some(i => LIGHTS.has(i.k))) lamp(c, lampThird(kit) * 32 + 12, on);
  // The rest from back to front, so that what stands nearer covers what stands behind it.
  const things: { y: number; draw: () => void }[] = [
    ...places.filter(q => q.row !== 'behind').map(q => ({ y: q.y, draw: () => ITEM[q.k](c, q.x, q.y, on) })),
    ...front.map(t => ({ y: techFoot(t), draw: () => paintTech(c, t.k, techX(t), false, state) })),
  ];
  for (const t of things.sort((a, b) => a.y - b.y)) t.draw();
  // Beside the desk, on the floor of the chair's row, from back to front.
  // The same thing twice in one column (two bottles) stands a little further back and west the second time.
  const seen = new Map<string, number>();
  const sides = (kit.side ?? []).map(sd => { const n = seen.get(`${sd.k}:${sd.at}`) ?? 0; seen.set(`${sd.k}:${sd.at}`, n + 1); return { ...sd, n }; });
  for (const sd of sides.sort((a, b) => SIDE[a.k].foot - 12 * a.n - (SIDE[b.k].foot - 12 * b.n))) SIDE[sd.k].paint(c, SIDE[sd.k].x[sd.at] - 7 * sd.n, SIDE[sd.k].foot - 12 * sd.n);
}

// ---- the chairs -------------------------------------------------------------------------------

/**
 * A chair of a kit facing north, at a desk, as `paintChair` draws the task chair: `front` is the
 * backrest that covers the person sitting on it, `base` the seat and what it stands on. `cover` is
 * the fabric: shade, base, light.
 */
export function paintKitChair(c: Ctx, style: DeskChair, layer: 'base' | 'front', cover: readonly [string, string, string]): void {
  const [d, b, l] = cover, ox = 4, oy = FURNITURE_TOP + 4 + KIT_CHAIR_DROP;
  const f = (x: number, y: number, w: number, h: number, col: string) => p(c, ox + x, oy + y, w, h, col);
  const star = () => { f(3, 21, 18, 3, K.n2); f(3, 21, 18, 1, K.n3); f(3, 24, 2, 2, K.n1); f(11, 24, 2, 2, K.n1); f(19, 24, 2, 2, K.n1); f(11, 17, 2, 4, K.n3); };
  const pedestal = (col: string = K.n3) => { f(11, 17, 2, 6, col); f(5, 23, 14, 2, col); f(5, 23, 14, 1, K.n7); };
  const woodLegs = (col: string, splay = false) => { f(splay ? 3 : 4, 17, 2, 8, col); f(splay ? 19 : 18, 17, 2, 8, col); };
  const seat = (col: string, lit: string) => { f(5, 13, 14, 5, col); f(6, 13, 12, 4, lit); };
  if (layer === 'front') {
    switch (style) {
      case 'task': f(5, 1, 14, 13, d); f(6, 0, 12, 1, d); f(6, 1, 12, 12, b); f(6, 1, 12, 1, l); f(6, 1, 1, 11, l); f(17, 2, 1, 11, d); f(8, 4, 8, 1, d); f(8, 9, 8, 1, d); break;
      case 'aeron': f(5, 0, 14, 14, K.n1); f(6, 1, 12, 12, K.n2); for (let y = 2; y < 13; y += 2) f(6, y, 12, 1, K.n3); f(5, 0, 14, 1, d); break;
      case 'gamer': f(4, -6, 16, 20, K.n1); f(5, -5, 14, 18, K.n2); f(5, -5, 3, 18, b); f(16, -5, 3, 18, b); f(8, -4, 8, 4, d); f(9, -3, 6, 2, l); break;
      case 'space': ellipse(c, ox + 12, oy + 6, 9, 7, K.n6); ellipse(c, ox + 12, oy + 6, 8, 6, K.n8); f(6, 2, 4, 1, K.s3); break;
      case 'egg': ellipse(c, ox + 12, oy + 4, 11, 10, d); ellipse(c, ox + 12, oy + 4, 10, 9, b); f(5, -3, 8, 1, l); f(3, 0, 1, 6, l); break;
      case 'wabi': f(5, 4, 14, 2, K.w3); f(5, 8, 14, 2, K.w3); f(4, 2, 2, 12, K.w2); f(18, 2, 2, 12, K.w2); break;
      case 'parlor': f(4, 0, 16, 14, K.k1); ellipse(c, ox + 12, oy + 6, 6, 5, b); f(9, 3, 3, 1, l); f(11, -1, 2, 1, K.y2); break;
      case 'beanbag': break;
      case 'lounger': f(4, 0, 16, 7, K.w2); f(5, 1, 14, 5, K.n1); f(4, 7, 16, 7, K.w2); f(5, 8, 14, 5, K.n1); f(6, 2, 5, 1, K.n3); f(6, 9, 5, 1, K.n3); break;
      case 'accent': f(4, 1, 16, 13, K.w2); f(5, 2, 14, 11, b); f(5, 2, 14, 1, l); f(7, 6, 10, 1, d); break;
      case 'director': f(4, -1, 2, 15, K.w3); f(18, -1, 2, 15, K.w3); f(6, 1, 12, 6, b); f(6, 1, 12, 1, l); f(6, 6, 12, 1, d); break;
      case 'zigzag': f(6, 0, 12, 4, K.w3); f(6, 4, 12, 10, K.w4); f(6, 0, 12, 1, K.w5); f(6, 4, 12, 1, K.w2); break;
      case 'chippendale': f(4, 0, 16, 2, K.k1); f(4, 0, 2, 14, K.k1); f(18, 0, 2, 14, K.k1); f(10, 2, 4, 12, K.k2); f(11, 5, 2, 2, K.k4); f(8, 9, 8, 1, K.k1); break;
    }
    return;
  }
  switch (style) {
    case 'task': case 'aeron': case 'gamer': star(); seat(style === 'aeron' ? K.n1 : d, style === 'aeron' ? K.n2 : b); break;
    case 'space': case 'egg': pedestal(style === 'space' ? K.n6 : K.n3); seat(style === 'space' ? K.n6 : d, style === 'space' ? K.n8 : b); break;
    case 'lounger': pedestal(K.n2); seat(K.n1, K.n2); break;
    case 'wabi': case 'zigzag': woodLegs(K.w2); seat(K.w2, K.w3); break;
    case 'parlor': case 'chippendale': woodLegs(K.k1, true); seat(K.k1, style === 'parlor' ? b : K.k2); break;
    case 'accent': woodLegs(K.w2, true); seat(d, b); break;
    case 'director': f(4, 17, 16, 2, K.w3); f(5, 19, 2, 6, K.w3); f(17, 19, 2, 6, K.w3); f(7, 21, 10, 1, K.w2); seat(d, b); break;
    case 'beanbag': ellipse(c, ox + 12, oy + 15, 11, 9, d); ellipse(c, ox + 12, oy + 14, 10, 8, b); f(6, 9, 6, 2, l); break;
  }
}
