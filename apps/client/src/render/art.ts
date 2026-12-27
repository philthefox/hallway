/**
 * The graphics of people and furniture, painted by code as pixel art: one logical pixel per canvas
 * pixel, hard edges. Avatars are painted into one sheet per outfit, furniture into one image per
 * variant; the floor, the walls and the marks live under render/world/.
 *
 * Every painter draws with the Day colours of render/palette.ts, by key. Evening, Plan and the quiet
 * variant are the same sprite recoloured (render/colourise.ts); nothing here knows the theme.
 * What a person wears is their choice and not a pigment of the world: those colours are literals of
 * the people tables and go through the Evening formula as they are.
 */
import { CATALOGUE, TILE, type DeskChair, type DeskKit, type Dir, type Outfit } from '@vo/shared';
import type { DeskLight } from '../model/world.ts';
import { BOTTOM_TONES, DAY, HAIR_TONES, SHOE_TONES, SKIN_TONES, TOP_TONES, mix, type WorldThemeName } from './palette.ts';
import { FABRICS, deskImages, paintChair, type Fabric } from './world/desks.ts';
import { KIT_CHAIR_DROP, paintKitChair } from './world/desk-kits.ts';
import { FURNITURE_TOP, border, canvasOf, contactShadow, ellipse, mirrored, outline, p, rnd, tone, type Ctx } from './world/sprite.ts';
import { themed } from './world/themed.ts';
import { BUSY, busyImage, restState, type BusyName } from './world/busy.ts';

const isBusy = (id: string): id is BusyName => Object.prototype.hasOwnProperty.call(BUSY, id) && id in CATALOGUE;
/** An empty image of a variant's size: the part in front of a person, for a piece that has none. */
const blank = (id: string): HTMLCanvasElement => canvasOf(CATALOGUE[id].w * TILE, CATALOGUE[id].h * TILE + FURNITURE_TOP).canvas;

export { floorImage } from './world/floors.ts';
export { FURNITURE_TOP } from './world/sprite.ts';

const K = DAY;

/** The base colour of each choice, for the swatches of the outfit dialog. The lists are as long as what an outfit may store today. */
export const SKIN = SKIN_TONES.slice(0, 5).map(t => t[0]);
export const HAIR = HAIR_TONES.slice(0, 9).map(t => t[1]);
export const TOPS = TOP_TONES.map(t => t[1]);
export const BOTTOMS = BOTTOM_TONES.map(t => t[1]);
export const SHOES = [...SHOE_TONES];
export const HAIR_NAMES = ['Short', 'None', 'Long', 'Bun', 'Spiky', 'Bob', 'Ponytail', 'Curly', 'Mohawk', 'Afro', 'Pigtails', 'Side sweep'];
export const TOP_NAMES = ['T-shirt', 'Hoodie', 'Shirt', 'Blazer', 'Striped'];
export const BOTTOM_NAMES = ['Trousers', 'Shorts', 'Skirt'];
export const HAT_NAMES = ['None', 'Cap', 'Beanie', 'Top hat', 'Headphones', 'Crown', 'Party hat'];
export const GLASSES_NAMES = ['None', 'Glasses', 'Shades'];
export const BEARD_NAMES = ['None', 'Stubble', 'Beard'];
const HAT_COLORS = ['#5b6ee1', '#d95763'];

/** Sprites are painted at one canvas pixel per logical pixel and scaled without smoothing. */
export const SHEET_SCALE = 1;
export const FRAME_W = 32, FRAME_H = 64;
/** Columns: idle, walk 1 to 4, sitting. Rows: down, left, right, up. */
export const SHEET_COLS = 6;
export const COL_IDLE = 0, COL_WALK = 1, COL_SIT = 5;
/** Where the head sits inside a frame, for portraits. */
export const HEAD_BOX = { x: 4, y: 19, size: 24 };

// ---- avatars ---------------------------------------------------------------------------------

/** Paints an avatar facing down, right or up. Left is the mirror of right. */
function paintAvatar(c: Ctx, o: Outfit, dir: 0 | 2 | 3, col: number): void {
  const sk = SKIN_TONES[o.body] ?? SKIN_TONES[0], skin = sk[0], skinD = sk[1];
  // Every tone gets the same amount of modelling: a blush on the lighter ones, a light on the darker ones.
  const blush = o.body >= 4 ? mix(skin, '#ffffff', 0.12) : mix(skinD, K.k4, 0.5);
  const tp = TOP_TONES[o.top] ?? TOP_TONES[0], top = tp[1], topD = tp[0];
  const bt = BOTTOM_TONES[o.bottom] ?? BOTTOM_TONES[0], bottom = bt[1], bottomD = bt[0];
  const hr = HAIR_TONES[o.hairColor] ?? HAIR_TONES[0], hair = hr[1], hairD = hr[0], hairL = hr[2];
  // Not the ink itself: the outline is recoloured as one, and eyes are not part of it.
  const EYE = o.body >= 4 ? K.n0 : '#1b2031', SHOE = SHOE_TONES[o.shoes ?? 0] ?? SHOE_TONES[0];
  const topStyle = o.topStyle ?? 0, bottomStyle = o.bottomStyle ?? 0;
  // Shorts end above the knee, a skirt leaves the legs bare.
  const cloth = bottomStyle === 1 ? 3 : bottomStyle === 2 ? 0 : 99;
  const sit = col === COL_SIT;
  const walk = col >= COL_WALK && col < COL_SIT ? col - COL_WALK : -1;
  const stride = walk === 0 ? 1 : walk === 2 ? -1 : 0;
  const oy = (sit ? 3 : 0) + (walk === 1 || walk === 3 ? -1 : 0);
  const side = dir === 2, back = dir === 3, front = dir === 0;
  const H = 27 + oy, T = 40 + oy, L = 50 + oy;
  const style = o.hair, hat = o.hat ?? 0, glasses = o.glasses ?? 0, beard = o.beard ?? 0;

  // Hair that hangs behind the head.
  if (!back) {
    if (style === 2) p(c, side ? 8 : 8, H + 3, side ? 8 : 16, 16, hairD);
    if (style === 5) p(c, 8, H + 3, side ? 8 : 16, 11, hairD);
    if (style === 6 && side) p(c, 6, H + 4, 3, 11, hairD);
  }

  // Legs and shoes.
  const len = sit ? 4 : 7;
  const leg = (x: number, short: number, color: string, shoeW: number) => {
    p(c, x, L, 4, len - short, color === bottomD ? skinD : skin);
    p(c, x, L, 4, Math.min(cloth, len - short), color);
    p(c, x, L + len - short, shoeW, 3, SHOE);
  };
  if (side) {
    if (stride) leg(14 - stride * 2, stride > 0 ? 0 : 2, bottomD, 5);
    leg(14 + stride * 2, stride > 0 ? 2 : 0, bottom, 5);
  } else {
    leg(12, stride > 0 ? 2 : 0, bottom, 4);
    leg(16, stride < 0 ? 2 : 0, bottomD, 4);
  }

  // Arms and body.
  if (side) {
    p(c, 12, T, 8, 10, top); p(c, 12, T + 9, 8, 1, topD);
    p(c, 14 + stride * 2, T + 1, 3, 7, topD); p(c, 14 + stride * 2, T + 8, 3, 2, skin);
  } else {
    p(c, 9, T + 1 + stride, 2, 7, topD); p(c, 9, T + 8 + stride, 2, 2, skin);
    p(c, 21, T + 1 - stride, 2, 7, topD); p(c, 21, T + 8 - stride, 2, 2, skin);
    p(c, 11, T, 10, 10, top); p(c, 11, T + 9, 10, 1, topD);
    if (front && topStyle !== 1) p(c, 14, T, 4, 1, skin);
  }
  if (bottomStyle === 2) { if (side) p(c, 11, L - 1, 10, sit ? 4 : 5, bottom); else { p(c, 11, L - 1, 10, 3, bottom); p(c, 10, L + 1, 12, sit ? 2 : 3, bottom); } }
  // What the top looks like.
  const tx = side ? 12 : 11, tw = side ? 8 : 10;
  if (topStyle === 1) {
    p(c, tx, T - 1, tw, 2, topD);
    if (front) { p(c, 13, T + 6, 6, 3, topD); p(c, 14, T + 1, 1, 3, '#f4f4f4'); p(c, 17, T + 1, 1, 3, '#f4f4f4'); }
  } else if (topStyle === 2) {
    if (front) { p(c, 13, T, 6, 2, '#f4f4f4'); p(c, 15, T, 2, 1, skin); for (const y of [3, 5, 7]) p(c, 15, T + y, 1, 1, topD); }
    else p(c, tx, T, tw, 1, '#f4f4f4');
  } else if (topStyle === 3) {
    if (front) { p(c, 14, T, 4, 7, '#f4f4f4'); p(c, 15, T + 1, 2, 5, '#d9534f'); p(c, 13, T, 1, 7, topD); p(c, 18, T, 1, 7, topD); }
    else if (side) p(c, 18, T, 2, 6, '#f4f4f4');
  } else if (topStyle === 4) {
    for (const y of [2, 5, 8]) p(c, tx, T + y, tw, 1, '#f4f4f4');
  }

  // Head.
  p(c, 11, H, 10, 1, skin); p(c, 10, H + 1, 12, 1, skin); p(c, 9, H + 2, 14, 9, skin); p(c, 10, H + 11, 12, 1, skin); p(c, 11, H + 12, 10, 1, skin);
  if (front) {
    p(c, 8, H + 6, 1, 3, skinD); p(c, 23, H + 6, 1, 3, skinD);
    p(c, 12, H + 6, 2, 3, EYE); p(c, 18, H + 6, 2, 3, EYE);
    p(c, 11, H + 9, 2, 1, blush); p(c, 19, H + 9, 2, 1, blush);
    if (beard === 1) p(c, 10, H + 9, 12, 3, skinD);
    if (beard === 2) { p(c, 9, H + 8, 14, 3, hair); p(c, 10, H + 11, 12, 1, hair); p(c, 11, H + 12, 10, 1, hair); p(c, 12, H + 8, 8, 1, skin); }
    p(c, 15, H + 10, 2, 1, beard === 2 ? skin : skinD);
  } else if (side) {
    p(c, 13, H + 6, 2, 3, skinD);
    p(c, 19, H + 6, 2, 3, EYE);
    p(c, 20, H + 9, 2, 1, blush);
    if (beard === 1) p(c, 16, H + 9, 7, 3, skinD);
    if (beard === 2) { p(c, 15, H + 9, 8, 2, hair); p(c, 15, H + 11, 7, 1, hair); p(c, 15, H + 12, 6, 1, hair); }
  }

  // Hair on the head.
  if (style === 8) {
    // A strip along the middle, the sides are shaved.
    if (side) p(c, 9, H - 5, 13, 6, hair); else p(c, 14, H - 5, 4, back ? 16 : 8, hair);
  } else if (style !== 1) {
    p(c, 11, H - 1, 10, 1, hair); p(c, 10, H, 12, 1, hair);
    if (back) {
      p(c, 9, H + 1, 14, 9, hair); p(c, 10, H + 10, 12, 1, hair); p(c, 12, H + 2, 6, 1, hairL);
    } else {
      p(c, 9, H + 1, 14, 3, hair); p(c, 12, H + 1, 5, 1, hairL);
      if (side) { p(c, 9, H + 4, 4, 6, hair); p(c, 19, H + 4, 4, 1, hair); }
      else { p(c, 9, H + 4, 2, 3, hair); p(c, 21, H + 4, 2, 3, hair); p(c, 11, H + 4, 4, 1, hair); }
    }
    if (style === 2) {
      if (back) p(c, 8, H + 3, 16, 15, hair); else if (side) p(c, 8, H + 3, 5, 14, hair); else { p(c, 8, H + 3, 2, 13, hair); p(c, 22, H + 3, 2, 13, hair); }
    }
    if (style === 3) p(c, side ? 10 : 13, H - 5, 6, 4, hair);
    if (style === 4) for (const x of [10, 13, 16, 19]) p(c, x, H - 3, 2, 3, hair);
    if (style === 5) {
      if (back) p(c, 8, H + 3, 16, 10, hair); else if (side) p(c, 8, H + 3, 5, 10, hair); else { p(c, 8, H + 3, 2, 9, hair); p(c, 22, H + 3, 2, 9, hair); }
    }
    if (style === 6) {
      if (back) p(c, 14, H + 8, 4, 10, hairD); else if (!side) p(c, 23, H + 3, 2, 9, hairD);
    }
    if (style === 7) {
      p(c, 8, H - 2, 16, 5, hair);
      for (const x of [8, 11, 14, 17, 20, 22]) p(c, x, H - 3, 2, 1, hair);
      p(c, 7, H + 1, 2, 6, hair); p(c, 23, H + 1, 2, 6, hair);
      if (back) p(c, 8, H + 3, 16, 8, hair);
    }
    if (style === 9) {
      p(c, 8, H - 6, 16, 1, hair); p(c, 7, H - 5, 18, 4, hair); p(c, 6, H - 2, 20, 6, hair); p(c, 6, H + 4, 3, 4, hair); p(c, 23, H + 4, 3, 4, hair);
      if (back) p(c, 7, H + 2, 18, 8, hair);
      p(c, 10, H - 4, 4, 1, hairL);
    }
    if (style === 10) {
      if (side) { p(c, 8, H + 5, 4, 10, hair); p(c, 8, H + 5, 4, 1, '#f29db5'); }
      else { p(c, 6, H + 4, 3, 10, hair); p(c, 23, H + 4, 3, 10, hair); p(c, 6, H + 4, 3, 1, '#f29db5'); p(c, 23, H + 4, 3, 1, '#f29db5'); }
    }
    if (style === 11 && !back) {
      if (side) p(c, 17, H + 4, 6, 2, hair); else { p(c, 9, H + 4, 10, 1, hair); p(c, 9, H + 5, 7, 1, hair); p(c, 9, H + 6, 4, 1, hair); }
    }
  }

  // Hat.
  if (hat === 3) {
    p(c, 10, H - 10, 12, 9, '#2b2d3a'); p(c, 10, H - 4, 12, 2, '#d9534f'); p(c, 7, H - 1, 18, 2, '#2b2d3a');
  } else if (hat === 4) {
    p(c, 9, H - 2, 14, 2, '#3b3f52');
    if (side) p(c, 12, H + 3, 5, 7, '#3b3f52'); else { p(c, 7, H + 3, 3, 7, '#3b3f52'); p(c, 22, H + 3, 3, 7, '#3b3f52'); }
  } else if (hat === 5) {
    p(c, 10, H - 3, 12, 3, '#f0c24b'); for (const x of [10, 15, 20]) p(c, x, H - 6, 2, 3, '#f0c24b'); p(c, 15, H - 2, 2, 1, '#d9534f'); p(c, 11, H - 2, 1, 1, '#4fa3e3'); p(c, 20, H - 2, 1, 1, '#4fa3e3');
  } else if (hat === 6) {
    for (let r = 0; r < 10; r++) { const w = 1 + Math.floor(r * 0.6); p(c, 16 - w, H - 10 + r, w * 2, 1, r % 3 === 1 ? '#f0c24b' : '#f29db5'); }
    p(c, 15, H - 12, 2, 2, '#f4f4f4');
  } else if (hat) {
    const hc = HAT_COLORS[hat - 1] ?? HAT_COLORS[0], hd = tone(hc, -1);
    p(c, 10, H - 2, 12, 1, hc); p(c, 9, H - 1, 14, 4, hc); p(c, 11, H - 1, 4, 1, tone(hc, 1));
    if (hat === 1) {
      p(c, 9, H + 3, 14, 1, hd);
      if (front) p(c, 8, H + 4, 16, 1, hd);
      if (side) p(c, 20, H + 3, 6, 2, hd);
    } else {
      p(c, 9, H + 3, 14, 2, tone(hc, 1));
      p(c, 14, H - 5, 4, 3, '#f4f4f4');
    }
  }

  // Glasses.
  if (glasses && !back) {
    const G = '#3b3b4f';
    const lens = (x: number) => {
      if (glasses === 2) { p(c, x, H + 5, 4, 4, G); p(c, x + 1, H + 6, 1, 1, '#8a8aa5'); }
      else { p(c, x, H + 5, 4, 1, G); p(c, x, H + 9, 4, 1, G); p(c, x - 1, H + 6, 1, 3, G); p(c, x + 4, H + 6, 1, 3, G); }
    };
    if (side) { lens(18); p(c, 12, H + 6, 5, 1, G); }
    else { lens(11); lens(17); p(c, 15, H + 6, 2, 1, G); }
  }
}

export const outfitKey = (o: Outfit): string => `${o.body}.${o.hair}.${o.hairColor}.${o.top}.${o.bottom}.${o.hat ?? 0}.${o.glasses ?? 0}.${o.beard ?? 0}.${o.topStyle ?? 0}.${o.bottomStyle ?? 0}.${o.shoes ?? 0}`;

/**
 * The sheet for an outfit in a world. Painted once per outfit by day and kept; the evening sheet is
 * that one through the people formula, the plan sheet has a white outline. `quiet` is a person who
 * is away: the same figure from the quiet palette.
 */
export function avatarSheet(outfit: Outfit, theme: WorldThemeName = 'day', o: { quiet?: boolean } = {}): HTMLCanvasElement {
  return themed('avatar.' + outfitKey(outfit), theme, { people: true, quiet: o.quiet }, () => {
    const sheet = canvasOf(FRAME_W * SHEET_COLS, FRAME_H * 4);
    for (let dir = 0; dir < 4; dir++) for (let col = 0; col < SHEET_COLS; col++) {
      const frame = canvasOf(FRAME_W, FRAME_H);
      paintAvatar(frame, outfit, dir === 1 ? 2 : (dir as 0 | 2 | 3), col);
      // Only people get the ink: the darkest line on the map.
      outline(frame, K.n1);
      sheet.drawImage(dir === 1 ? mirrored(frame.canvas) : frame.canvas, col * FRAME_W, dir * FRAME_H);
    }
    return sheet.canvas;
  });
}

// ---- furniture -------------------------------------------------------------------------------

const Y = FURNITURE_TOP;

function mug(c: Ctx, x: number, y: number): void { p(c, x, y, 5, 6, K.n8); p(c, x + 1, y + 1, 3, 1, K.w2); p(c, x + 5, y + 2, 1, 2, K.n8); }
function pot(c: Ctx, x: number, yb: number): void {
  p(c, x, yb - 6, 7, 6, K.k4); p(c, x, yb - 6, 7, 1, K.k5); p(c, x - 2, yb - 12, 11, 6, K.p2); p(c, x, yb - 16, 7, 5, K.p3); p(c, x + 2, yb - 18, 3, 3, K.p4);
}

/** A meeting table: an inlay line instead of a second surface, and the conference puck so the top is never empty. */
function table(c: Ctx, w: number, h: number): void {
  p(c, 6, Y + h - 6, 5, 5, K.w2); p(c, w - 11, Y + h - 6, 5, 5, K.w2);
  p(c, 3, Y + 3, w - 6, h - 15, K.w4); p(c, 3, Y + 3, w - 6, 1, K.w5); p(c, 3, Y + 3, 1, h - 15, K.w5);
  p(c, 3, Y + h - 12, w - 6, 7, K.w3); p(c, 3, Y + h - 8, w - 6, 1, K.w2);
  const x0 = 8, y0 = Y + 8, x1 = w - 9, y1 = Y + h - 17;
  p(c, x0 + 1, y0, x1 - x0 - 1, 1, K.w5); p(c, x0 + 1, y1, x1 - x0 - 1, 1, K.w5); p(c, x0, y0 + 1, 1, y1 - y0 - 1, K.w5); p(c, x1, y0 + 1, 1, y1 - y0 - 1, K.w5);
  const cx = w >> 1, cy = Y + ((h - 12) >> 1);
  p(c, cx - 4, cy - 2, 8, 5, K.n1); p(c, cx - 3, cy - 2, 6, 4, K.n2); p(c, cx - 1, cy - 1, 2, 1, K.n4);
  if (w >= 128) { p(c, cx + 18, cy - 4, 13, 9, K.n3); p(c, cx + 19, cy - 4, 11, 8, K.n6); p(c, cx + 19, cy - 4, 11, 1, K.n7); p(c, cx + 23, cy - 1, 3, 2, K.n5); }
}

function couch(c: Ctx, w: number, color: string, accent?: string): void {
  const dark = tone(color, -1), light = tone(color, 1);
  p(c, 3, Y - 8, w - 6, 14, dark); p(c, 5, Y - 6, w - 10, 2, color);
  const seats = Math.max(1, Math.round((w - 16) / 26)), sw = (w - 16) / seats;
  for (let i = 0; i < seats; i++) { p(c, 8 + i * sw, Y + 6, sw - 1, 14, light); p(c, 8 + i * sw, Y + 18, sw - 1, 2, color); }
  p(c, 1, Y, 7, 26, color); p(c, w - 8, Y, 7, 26, color); p(c, 1, Y, 7, 2, light); p(c, w - 8, Y, 7, 2, light);
  p(c, 8, Y + 20, w - 16, 6, dark);
  p(c, 3, Y + 26, 3, 3, K.w1); p(c, w - 6, Y + 26, 3, 3, K.w1);
  // One cushion in the accent: the only strong colour on it.
  if (accent) { p(c, 10, Y - 3, 11, 10, accent); p(c, 10, Y - 3, 11, 1, tone(accent, 1)); p(c, 10, Y + 6, 11, 1, tone(accent, -1)); }
}

/** A couch seen from behind: the seat is the base, the backrest covers whoever sits on it. */
function couchBack(c: Ctx, w: number, layer: 'base' | 'front'): void {
  const color = K.n4, dark = tone(color, -1), light = tone(color, 1);
  if (layer === 'front') { p(c, 3, Y + 10, w - 6, 16, dark); p(c, 5, Y + 12, w - 10, 2, color); p(c, 3, Y + 24, w - 6, 2, tone(dark, -1)); return; }
  p(c, 1, Y + 2, 7, 26, color); p(c, w - 8, Y + 2, 7, 26, color); p(c, 1, Y + 2, 7, 2, light); p(c, w - 8, Y + 2, 7, 2, light);
  p(c, 8, Y + 2, w - 16, 12, light); p(c, 8, Y + 14, w - 16, 4, color);
  p(c, 3, Y + 26, 3, 3, K.w1); p(c, w - 6, Y + 26, 3, 3, K.w1);
}

function plant(c: Ctx, seed: number): void {
  const g1 = K.p3, g2 = K.p3, g3 = K.p4;
  p(c, 12, Y + 27, 8, 2, K.w3); p(c, 10, Y + 16, 12, 11, K.n7); p(c, 10, Y + 16, 12, 2, K.n8); p(c, 10, Y + 25, 12, 2, K.n6);
  p(c, 15, Y + 4, 2, 12, K.p2);
  for (const [x, y, w, h, col] of [[7, 2, 8, 10, g1], [17, 0, 8, 12, g1], [12, -10, 8, 14, g2], [4, 8, 7, 6, g2], [21, 8, 7, 6, g2], [14, -14, 4, 5, g3], [9, 4, 2, 5, g3], [20, 3, 2, 5, g3]] as const) p(c, x, Y + y, w, h, col);
  if (seed % 3 === 1) { p(c, 13, Y - 16, 6, 5, K.y3); p(c, 15, Y - 14, 2, 2, K.y1); }
  if (seed % 3 === 2) { p(c, 8, Y + 1, 3, 3, K.r2); p(c, 21, Y - 2, 3, 3, K.r2); p(c, 15, Y - 12, 3, 3, K.r2); }
}

// ---- more furniture --------------------------------------------------------------------------

const G1 = K.p3, G2 = K.p3, G3 = K.p4, IRON = K.n2, STEEL = K.n5, WOOD_D = K.w2, WOOD_L = K.w4, WHITE = K.n8;

/** A circle line of pixels. */
function ring(c: Ctx, cx: number, cy: number, r: number, color: string): void {
  for (let a = 0; a < 64; a++) p(c, cx + Math.round(Math.cos(a / 64 * Math.PI * 2) * r), cy + Math.round(Math.sin(a / 64 * Math.PI * 2) * r), 1, 1, color);
}
/** A triangle of pixel rows with its tip at the top. */
function tri(c: Ctx, cx: number, top: number, height: number, half: number, color: string): void {
  for (let r = 0; r < height; r++) { const w = Math.max(1, Math.round(half * (r + 1) / height)); p(c, cx - w, top + r, w * 2, 1, color); }
}
function woodChair(c: Ctx, dir: Dir, layer: 'base' | 'front'): void {
  const col = K.w4, dark = tone(col, -1);
  const back = (y: number) => { p(c, 7, y, 18, 14, dark); p(c, 9, y + 2, 14, 4, col); p(c, 9, y + 8, 14, 4, col); };
  if (layer === 'front') { if (dir === 3) back(Y + 4); return; }
  for (const x of [8, 22]) p(c, x, Y + 22, 2, 7, dark);
  if (dir === 0) back(Y - 4);
  if (dir === 1) p(c, 22, Y - 4, 3, 26, dark);
  if (dir === 2) p(c, 7, Y - 4, 3, 26, dark);
  p(c, 7, Y + 10, 18, 11, col); p(c, 7, Y + 20, 18, 2, dark); p(c, 9, Y + 12, 14, 1, tone(col, 1));
}
function counterBase(c: Ctx, w: number): void {
  p(c, 2, Y + 14, w - 4, 14, K.w3); p(c, 2, Y, w - 4, 14, WHITE); p(c, 2, Y, w - 4, 1, K.n8);
  p(c, w / 2, Y + 16, 1, 11, WOOD_D); p(c, w / 4 - 2, Y + 20, 4, 1, WOOD_D); p(c, w * 3 / 4 - 2, Y + 20, 4, 1, WOOD_D);
}

const PAINT: Record<string, (c: Ctx, w: number, h: number, seed: number) => void> = {
  partition: c => {
    p(c, 6, Y + 26, 6, 2, K.n5); p(c, 52, Y + 26, 6, 2, K.n5);
    p(c, 2, Y - 14, 60, 40, K.n5); p(c, 2, Y - 14, 60, 2, K.n5);
    p(c, 10, Y - 8, 8, 8, K.y3); p(c, 24, Y - 4, 8, 8, K.r2); p(c, 40, Y - 9, 12, 8, K.n8); p(c, 42, Y - 7, 8, 1, STEEL); p(c, 42, Y - 5, 6, 1, STEEL);
    p(c, 12, Y + 8, 14, 10, K.n8); p(c, 14, Y + 12, 4, 4, K.g2); p(c, 19, Y + 10, 4, 6, K.g2); p(c, 36, Y + 6, 8, 8, K.p4);
  },
  stool: c => { p(c, 10, Y + 15, 2, 12, WOOD_D); p(c, 20, Y + 15, 2, 12, WOOD_D); p(c, 10, Y + 21, 12, 1, WOOD_D); p(c, 8, Y + 8, 16, 6, WOOD_L); p(c, 8, Y + 13, 16, 2, WOOD_D); },
  beanbag: (c, _w, _h, seed) => {
    const col = [K.v2, K.y3, K.g1, K.c2][seed % 4];
    ellipse(c, 16, Y + 17, 13, 10, tone(col, -1)); ellipse(c, 16, Y + 15, 12, 9, col); ellipse(c, 15, Y + 11, 8, 5, tone(col, 1));
  },
  'couch-2': (c, w) => couch(c, w, K.g1),
  bench: c => {
    p(c, 6, Y + 18, 4, 9, WOOD_D); p(c, 54, Y + 18, 4, 9, WOOD_D);
    p(c, 2, Y + 8, 60, 10, WOOD_L); p(c, 2, Y + 11, 60, 1, WOOD_D); p(c, 2, Y + 14, 60, 1, WOOD_D); p(c, 2, Y + 17, 60, 2, WOOD_D);
  },
  'table-round': c => {
    p(c, 28, Y + 40, 8, 16, WOOD_D); p(c, 20, Y + 55, 24, 4, WOOD_D);
    ellipse(c, 32, Y + 26, 27, 20, tone(K.w4, -1)); ellipse(c, 32, Y + 23, 27, 19, K.w4); ellipse(c, 32, Y + 22, 21, 14, tone(K.w4, 1));
  },
  'coffee-table': c => {
    p(c, 9, Y + 22, 3, 6, WOOD_D); p(c, 52, Y + 22, 3, 6, WOOD_D);
    p(c, 6, Y + 8, 52, 12, K.w3); p(c, 6, Y + 8, 52, 1, WOOD_L); p(c, 6, Y + 20, 52, 3, WOOD_D);
    p(c, 14, Y + 10, 11, 7, K.c2); p(c, 16, Y + 12, 7, 1, K.n8); mug(c, 40, Y + 9);
  },
  'bar-table': c => { ellipse(c, 16, Y + 27, 8, 2, K.n3); p(c, 15, Y + 8, 2, 19, K.n3); ellipse(c, 16, Y + 6, 13, 6, K.n6); ellipse(c, 16, Y + 4, 13, 6, WHITE); },
  flipchart: c => {
    p(c, 8, Y + 4, 2, 24, K.n3); p(c, 22, Y + 4, 2, 24, K.n3); p(c, 15, Y + 10, 2, 16, K.n3);
    p(c, 5, Y - 24, 22, 30, K.n8); p(c, 5, Y - 24, 22, 3, K.n3);
    p(c, 8, Y - 17, 14, 2, K.c2); for (const y of [-12, -8, -4]) p(c, 8, Y + y, 10 + (y & 4), 1, K.n4);
    p(c, 9, Y - 1, 4, 3, K.p3); p(c, 15, Y - 1, 4, 3, K.g1); p(c, 21, Y - 1, 3, 3, K.y3);
  },
  'projector-screen': c => {
    p(c, 8, Y + 6, 2, 22, K.n3); p(c, 86, Y + 6, 2, 22, K.n3); p(c, 4, Y + 27, 10, 2, K.n3); p(c, 82, Y + 27, 10, 2, K.n3);
    p(c, 5, Y - 22, 86, 34, K.n8); p(c, 2, Y - 26, 92, 4, K.n3);
    p(c, 5, Y + 10, 86, 2, K.n6); p(c, 46, Y + 12, 4, 3, K.n3);
  },
  tv: c => {
    p(c, 6, Y + 8, 52, 18, K.w2); p(c, 6, Y + 8, 52, 2, WOOD_L); p(c, 31, Y + 11, 1, 14, K.w2); p(c, 22, Y + 17, 4, 1, K.w2); p(c, 38, Y + 17, 4, 1, K.w2);
    p(c, 28, Y + 4, 8, 4, IRON); p(c, 8, Y - 26, 48, 30, K.n2); p(c, 10, Y - 24, 44, 26, K.n3);
    // Off: a dark panel with one glint. Nobody watches television on the map.
    p(c, 12, Y - 22, 9, 1, K.n4); p(c, 12, Y - 21, 1, 5, K.n4); p(c, 51, Y + 2, 2, 1, K.e_standby);
  },
  podium: c => {
    p(c, 7, Y - 6, 18, 34, K.w3); p(c, 7, Y - 6, 3, 34, K.w3); p(c, 5, Y - 10, 22, 5, WOOD_L);
    p(c, 15, Y - 18, 2, 8, IRON); p(c, 14, Y - 22, 4, 4, K.n2); p(c, 12, Y + 4, 8, 8, K.y3); p(c, 14, Y + 6, 4, 4, K.c2);
  },
  speaker: c => {
    p(c, 8, Y - 8, 16, 36, K.n2); p(c, 8, Y - 8, 16, 2, K.n2);
    ellipse(c, 16, Y + 1, 5, 5, K.n3); ellipse(c, 16, Y + 1, 2, 2, K.n2); ellipse(c, 16, Y + 16, 6, 6, K.n3); ellipse(c, 16, Y + 16, 3, 3, K.n2);
  },
  'filing-cabinet': c => {
    p(c, 5, Y - 10, 22, 38, STEEL);
    for (let i = 0; i < 3; i++) { p(c, 7, Y - 8 + i * 12, 18, 10, K.n6); p(c, 13, Y - 4 + i * 12, 6, 2, K.n4); p(c, 9, Y - 6 + i * 12, 5, 2, K.n8); }
  },
  locker: (c, _w, _h, seed) => {
    const col = [K.g2, K.p3, K.w4, K.v3][seed % 4];
    p(c, 3, Y - 20, 58, 48, tone(col, -1));
    for (let i = 0; i < 4; i++) {
      p(c, 5 + i * 14, Y - 18, 12, 44, col);
      for (const y of [-14, -12, -10]) p(c, 7 + i * 14, Y + y, 8, 1, tone(col, -1));
      p(c, 14 + i * 14, Y + 4, 2, 4, K.n8);
    }
  },
  sideboard: c => {
    p(c, 3, Y + 2, 58, 24, K.w3); p(c, 3, Y, 58, 4, WHITE); p(c, 6, Y + 7, 25, 16, K.w3); p(c, 33, Y + 7, 25, 16, K.w3);
    p(c, 27, Y + 14, 2, 3, K.w2); p(c, 35, Y + 14, 2, 3, K.w2); p(c, 6, Y + 26, 3, 3, K.w2); p(c, 55, Y + 26, 3, 3, K.w2);
    p(c, 40, Y - 12, 12, 12, WHITE); p(c, 42, Y - 10, 8, 8, K.g3); p(c, 43, Y - 6, 6, 4, G2); pot(c, 12, Y + 1);
  },
  printer: c => {
    p(c, 6, Y + 12, 20, 16, WOOD_D); p(c, 8, Y + 15, 16, 10, K.w3);
    p(c, 9, Y - 10, 14, 7, K.n8); p(c, 4, Y - 4, 24, 16, K.n7); p(c, 4, Y - 4, 24, 4, K.n6);
    p(c, 8, Y + 6, 16, 2, K.n3); p(c, 10, Y + 7, 12, 3, K.n8); p(c, 23, Y + 1, 2, 2, K.p3); p(c, 6, Y + 1, 6, 2, K.n5);
  },
  'server-rack': c => {
    p(c, 5, Y - 24, 22, 52, IRON); p(c, 5, Y - 24, 22, 2, K.n3);
    for (let i = 0; i < 7; i++) {
      p(c, 8, Y - 20 + i * 6, 16, 4, K.n2); p(c, 9, Y - 19 + i * 6, 2, 2, i % 2 ? G3 : K.g2); p(c, 12, Y - 19 + i * 6, 2, 2, i % 3 ? G3 : K.y3); p(c, 17, Y - 19 + i * 6, 6, 1, K.n3);
    }
  },
  'coat-rack': c => {
    p(c, 9, Y + 25, 14, 3, WOOD_D); p(c, 15, Y - 22, 2, 47, WOOD_D); p(c, 9, Y - 22, 14, 2, WOOD_D); p(c, 9, Y - 24, 2, 3, WOOD_D); p(c, 21, Y - 24, 2, 3, WOOD_D);
    p(c, 7, Y - 19, 8, 20, K.g1); p(c, 7, Y - 19, 8, 2, K.g1); p(c, 18, Y - 20, 8, 5, K.y3); p(c, 17, Y - 16, 10, 2, K.y2);
  },
  boxes: c => {
    const b = K.w4, d = K.w3;
    p(c, 3, Y + 10, 15, 18, b); p(c, 3, Y + 10, 15, 2, d); p(c, 9, Y + 10, 3, 6, K.fo2);
    p(c, 16, Y + 6, 13, 22, b); p(c, 16, Y + 6, 13, 2, d); p(c, 21, Y + 6, 3, 7, K.fo2);
    p(c, 8, Y - 4, 14, 14, tone(b, 1)); p(c, 8, Y - 4, 14, 2, d); p(c, 13, Y - 4, 3, 6, K.fo2); p(c, 10, Y + 4, 5, 3, K.n8);
  },
  counter: (c, w) => {
    counterBase(c, w);
    p(c, 6, Y - 14, 24, 16, K.n3); p(c, 8, Y - 12, 15, 12, K.n2); p(c, 10, Y - 10, 11, 8, K.n3); p(c, 25, Y - 12, 3, 2, G3); p(c, 25, Y - 8, 3, 2, K.n6); p(c, 25, Y - 5, 3, 2, K.n6);
    ellipse(c, 47, Y + 5, 9, 4, K.n6); p(c, 41, Y - 1, 4, 4, K.c2); p(c, 46, Y - 3, 4, 5, K.y3); p(c, 50, Y, 4, 4, G2);
  },
  sink: (c, w) => {
    counterBase(c, w);
    p(c, 18, Y + 3, 28, 9, STEEL); p(c, 20, Y + 5, 24, 5, K.g3); p(c, 31, Y - 8, 2, 11, K.n4); p(c, 31, Y - 8, 8, 2, K.n4); p(c, 37, Y - 6, 2, 3, K.n4);
    p(c, 52, Y - 5, 5, 9, K.r2); p(c, 53, Y - 8, 3, 3, K.n8); p(c, 6, Y + 3, 8, 6, K.y3); p(c, 6, Y + 3, 8, 2, K.p3);
  },
  fridge: c => {
    p(c, 5, Y - 26, 22, 54, K.n7); p(c, 5, Y - 26, 22, 2, K.n8); p(c, 5, Y - 5, 22, 1, STEEL);
    p(c, 23, Y - 20, 2, 11, K.n5); p(c, 23, Y, 2, 13, K.n5);
    p(c, 9, Y - 20, 3, 3, K.c2); p(c, 14, Y - 16, 3, 3, K.y3); p(c, 9, Y + 2, 7, 8, K.y5); p(c, 10, Y + 4, 5, 1, STEEL); p(c, 10, Y + 6, 4, 1, STEEL);
  },
  'water-cooler': c => {
    p(c, 9, Y + 2, 14, 26, K.n7); p(c, 9, Y + 10, 14, 2, K.n6); p(c, 12, Y + 13, 2, 3, K.g2); p(c, 18, Y + 13, 2, 3, K.c2); p(c, 11, Y + 18, 10, 3, K.n6);
    p(c, 13, Y - 1, 6, 3, K.g2); p(c, 10, Y - 20, 12, 20, K.g3); p(c, 11, Y - 22, 10, 2, K.g3); p(c, 12, Y - 18, 3, 14, K.g4);
  },
  vending: (c, _w, _h, seed) => {
    const col = [K.c2, K.g1, K.p3, K.y3][seed % 4];
    p(c, 3, Y - 27, 26, 55, col); p(c, 3, Y - 27, 26, 3, tone(col, -1)); p(c, 6, Y - 22, 14, 30, K.g3);
    for (let r = 0; r < 4; r++) for (let k = 0; k < 3; k++) p(c, 7 + k * 4, Y - 20 + r * 7, 3, 5, [K.y3, K.c2, K.p3, K.v2, K.n8][(r * 3 + k + seed) % 5]);
    for (let r = 0; r < 4; r++) p(c, 6, Y - 15 + r * 7, 14, 1, K.g3);
    p(c, 22, Y - 20, 5, 14, WHITE); p(c, 23, Y - 18, 3, 3, K.n3); p(c, 23, Y - 13, 3, 1, K.n3); p(c, 23, Y - 11, 3, 1, K.n3); p(c, 6, Y + 13, 18, 9, K.n2); p(c, 8, Y + 15, 14, 2, K.n3);
  },
  'snack-table': c => {
    p(c, 3, Y + 18, 58, 9, K.n7); p(c, 3, Y + 2, 58, 16, K.n8); for (let x = 5; x < 60; x += 6) p(c, x, Y + 24, 3, 3, K.r2);
    ellipse(c, 19, Y + 9, 11, 5, WHITE); for (const [x, y] of [[13, 7], [18, 5], [23, 8], [17, 10]]) { p(c, x, Y + y, 4, 3, K.w3); p(c, x + 1, Y + y + 1, 2, 1, K.y4); }
    p(c, 38, Y - 6, 16, 14, K.r2); p(c, 38, Y - 6, 16, 3, K.n8); p(c, 38, Y + 1, 16, 2, K.r2); p(c, 45, Y - 9, 3, 3, K.c2); mug(c, 30, Y + 8);
  },
  bins: c => {
    [K.g1, K.p3, K.n3].forEach((col, i) => {
      p(c, 4 + i * 19, Y + 2, 17, 26, col); p(c, 3 + i * 19, Y, 19, 4, tone(col, -1)); p(c, 10 + i * 19, Y + 11, 5, 5, K.n8); p(c, 11 + i * 19, Y + 12, 3, 3, col);
    });
  },
  foosball: c => {
    for (const x of [8, 51]) { p(c, x, Y + 50, 5, 12, K.n2); }
    p(c, 4, Y + 2, 56, 50, K.w1); p(c, 4, Y + 46, 56, 6, K.w1); p(c, 8, Y + 6, 48, 38, K.p3); p(c, 8, Y + 24, 48, 1, K.n8); ring(c, 32, Y + 24, 6, K.n8);
    for (let i = 0; i < 4; i++) {
      const y = Y + 10 + i * 10;
      p(c, 1, y, 62, 1, K.n6); p(c, 0, y - 1, 3, 3, K.n2); p(c, 61, y - 1, 3, 3, K.n2);
      for (let k = 0; k < 3; k++) p(c, 15 + k * 15 + (i % 2) * 3, y - 2, 4, 5, i % 2 ? K.c2 : K.g1);
    }
  },
  pingpong: c => {
    for (const x of [10, 82]) p(c, x, Y + 50, 4, 12, IRON);
    p(c, 2, Y + 6, 92, 44, K.g1); border(c, 2, Y + 6, 92, 44, 1, K.g4); p(c, 2, Y + 27, 92, 1, K.g4); p(c, 2, Y + 50, 92, 3, K.g1);
    p(c, 47, Y + 1, 2, 51, WHITE); p(c, 47, Y + 1, 2, 3, IRON);
    p(c, 14, Y + 15, 8, 8, K.c2); p(c, 17, Y + 23, 2, 5, K.w3); p(c, 70, Y + 34, 8, 8, K.n2); p(c, 73, Y + 42, 2, 5, K.w3); p(c, 60, Y + 20, 3, 3, K.n8);
  },
  arcade: (c, _w, _h, seed) => {
    const col = [K.v1, K.k2, K.p2, K.y1][seed % 4];
    p(c, 5, Y - 26, 22, 54, col); p(c, 5, Y - 26, 22, 5, K.y3); p(c, 8, Y - 25, 16, 3, K.c2);
    p(c, 8, Y - 18, 16, 13, K.n1); p(c, 10, Y - 16, 12, 9, K.p1); p(c, 12, Y - 14, 2, 2, G3); p(c, 17, Y - 12, 3, 2, K.y3); p(c, 14, Y - 9, 5, 1, K.g4);
    p(c, 5, Y - 3, 22, 7, tone(col, 2)); p(c, 10, Y - 6, 2, 5, K.c2); p(c, 9, Y - 7, 4, 2, K.c2); p(c, 17, Y - 1, 2, 2, K.y3); p(c, 21, Y - 1, 2, 2, K.g2);
    p(c, 13, Y + 12, 6, 7, K.n1); p(c, 15, Y + 14, 2, 3, K.y3);
  },
  dartboard: c => {
    p(c, 9, Y + 26, 14, 2, WOOD_D); p(c, 15, Y + 6, 2, 21, WOOD_D);
    ellipse(c, 16, Y - 7, 13, 13, K.n1); ellipse(c, 16, Y - 7, 11, 11, K.s3); ellipse(c, 16, Y - 7, 8, 8, K.n1); ellipse(c, 16, Y - 7, 6, 6, K.s3);
    ellipse(c, 16, Y - 7, 3, 3, G2); ellipse(c, 16, Y - 7, 1, 1, K.c2); p(c, 15, Y - 20, 2, 26, K.c2); p(c, 3, Y - 8, 26, 2, K.c2); ellipse(c, 16, Y - 7, 3, 3, G2); ellipse(c, 16, Y - 7, 1, 1, K.c2);
    p(c, 19, Y - 12, 6, 1, K.y3); p(c, 24, Y - 13, 2, 3, K.g2);
  },
  piano: c => {
    p(c, 4, Y - 20, 56, 46, K.w1); p(c, 4, Y - 20, 56, 3, K.w1); p(c, 6, Y + 4, 52, 10, K.n1);
    p(c, 8, Y + 6, 48, 6, K.n8); for (let i = 0; i < 12; i++) { p(c, 8 + i * 4, Y + 6, 1, 6, K.n6); if (i % 7 !== 2 && i % 7 !== 6) p(c, 10 + i * 4, Y + 6, 2, 4, K.n1); }
    p(c, 22, Y - 12, 20, 12, K.n8); for (const y of [-9, -6, -3]) p(c, 24, Y + y, 16, 1, K.n4); p(c, 27, Y - 8, 2, 2, K.n1); p(c, 34, Y - 5, 2, 2, K.n1);
    p(c, 8, Y + 26, 4, 3, K.n1); p(c, 52, Y + 26, 4, 3, K.n1);
  },
  guitar: c => {
    p(c, 10, Y + 25, 12, 3, K.n3); p(c, 15, Y - 20, 2, 28, K.w1); p(c, 14, Y - 25, 4, 6, K.w1); p(c, 13, Y - 23, 1, 1, STEEL); p(c, 18, Y - 21, 1, 1, STEEL);
    ellipse(c, 16, Y + 15, 9, 9, K.y2); ellipse(c, 16, Y + 6, 6, 5, K.y2); ellipse(c, 16, Y + 12, 3, 3, K.w1); p(c, 13, Y + 19, 6, 2, K.w1); p(c, 16, Y - 18, 1, 38, K.fo2);
  },
  aquarium: c => {
    p(c, 4, Y + 12, 56, 16, K.w1); p(c, 4, Y + 12, 56, 2, K.w2); p(c, 4, Y - 20, 56, 32, K.g3); p(c, 4, Y - 20, 56, 3, IRON); p(c, 6, Y - 15, 3, 20, K.g4);
    p(c, 6, Y + 7, 52, 4, K.fo2); p(c, 12, Y - 5, 2, 12, G1); p(c, 15, Y - 1, 2, 8, G2); p(c, 46, Y - 9, 2, 16, G2); p(c, 50, Y - 3, 2, 10, G1); ellipse(c, 32, Y + 5, 5, 3, STEEL);
    for (const [x, y, col] of [[20, -9, K.y3], [36, -2, K.c2], [28, -13, K.y3]] as const) { p(c, x, Y + y, 6, 3, col); p(c, x - 2, Y + y - 1, 2, 5, col); p(c, x + 4, Y + y, 1, 1, K.n1); }
    p(c, 42, Y - 12, 1, 1, K.n8); p(c, 43, Y - 15, 2, 2, K.n8); p(c, 24, Y - 3, 1, 1, K.n8);
  },
  'plant-tall': c => {
    p(c, 10, Y + 18, 12, 10, K.k4); p(c, 10, Y + 18, 12, 2, K.k5); p(c, 15, Y - 8, 2, 26, K.w2);
    for (const [x, y, w, h, col] of [[3, -16, 26, 4, G1], [1, -12, 8, 5, G2], [23, -12, 8, 5, G2], [7, -22, 18, 6, G2], [11, -27, 10, 5, G3], [0, -7, 5, 7, G1], [27, -7, 5, 7, G1], [9, -12, 4, 9, G1], [19, -12, 4, 9, G1]] as const) p(c, x, Y + y, w, h, col);
  },
  cactus: c => {
    p(c, 10, Y + 18, 12, 10, K.k4); p(c, 10, Y + 18, 12, 2, K.k5); p(c, 13, Y - 8, 6, 26, K.p3); p(c, 14, Y - 9, 4, 1, K.p3);
    p(c, 7, Y + 2, 6, 4, K.p3); p(c, 7, Y - 5, 3, 8, K.p3); p(c, 19, Y + 7, 6, 4, K.p3); p(c, 22, Y, 3, 8, K.p3);
    for (const [x, y] of [[15, -4], [15, 4], [15, 12], [8, -2], [23, 3]]) p(c, x, Y + y, 1, 2, K.n8); p(c, 14, Y - 12, 4, 3, K.r2);
  },
  flowers: (c, _w, _h, seed) => {
    const vase = [K.g3, K.y3, K.n8, K.v3][seed % 4];
    p(c, 11, Y + 14, 10, 14, vase); p(c, 12, Y + 12, 8, 2, vase); p(c, 11, Y + 14, 2, 14, tone(vase, 1));
    p(c, 11, Y, 2, 13, G1); p(c, 15, Y - 5, 2, 18, G1); p(c, 19, Y - 1, 2, 14, G1);
    for (const [x, y, col] of [[8, -5, K.y3], [17, -7, K.r2], [12, -11, K.c2]] as const) { p(c, x, Y + y, 7, 7, col); p(c, x + 2, Y + y + 2, 3, 3, K.y5); }
  },
  // Pieces the Gather floor plan needed (maps/gather), in the same hand: simple, so the designer can refine them.
  'shelf-side': (c, _w, h, seed) => {
    // A bookshelf against a side wall, seen from the south: its narrow side, the spines in a column.
    p(c, 4, Y - 18, 24, h + 16, K.w2); p(c, 6, Y - 16, 20, h + 12, K.w3); p(c, 4, Y - 18, 24, 2, tone(K.w3, 1));
    for (let i = 0; i < Math.floor((h + 8) / 7); i++) p(c, 9, Y - 13 + i * 7, 14, 5, [K.c2, K.g1, K.y3, K.n8, K.p3, K.v2][(i + seed) % 6]);
  },
  'pool-table': (c, w, h) => {
    for (const [x, y] of [[6, h - 6], [w - 10, h - 6]]) p(c, x, Y + y, 4, 6, WOOD_D);
    p(c, 2, Y + 2, w - 4, h - 8, K.w2); p(c, 6, Y + 6, w - 12, h - 16, K.p2); border(c, 6, Y + 6, w - 12, h - 16, 1, tone(K.p2, -1));
    for (const [x, y] of [[5, 5], [w - 9, 5], [5, (h >> 1) - 4], [w - 9, (h >> 1) - 4], [5, h - 15], [w - 9, h - 15]]) p(c, x, Y + y, 4, 4, K.n1);
    for (const [x, y, col] of [[24, 30, WHITE], [30, 52, K.y3], [36, 56, K.c2], [27, 58, K.g1], [33, 62, K.r2]] as const) p(c, x, Y + y, 4, 4, col);
    p(c, 14, Y + 20, 1, 38, K.w4);
  },
  'planter-side': (c, _w, h, seed) => {
    p(c, 6, Y + 2, 20, h - 4, K.n6); p(c, 6, Y + 2, 20, 2, K.n7); p(c, 6, Y + h - 4, 20, 2, STEEL); p(c, 8, Y, 16, 3, K.w2);
    for (let y = 2; y < h - 8; y += 4) { const w2 = 8 + Math.floor(rnd(seed * 89 + y) * 8); p(c, 16 - (w2 >> 1), Y + y - 6, w2, 7, [G1, G2, G3][(y / 4) % 3 | 0]); }
  },
  'koi-pond': (c, w, h) => {
    const cx = w / 2, cy = Y + h / 2;
    ellipse(c, cx, cy, w / 2 - 3, h / 2 - 4, K.s2); ellipse(c, cx, cy, w / 2 - 8, h / 2 - 9, K.g3); ellipse(c, cx - 5, cy - 4, w / 2 - 22, h / 2 - 22, K.g4);
    for (const [x, y, col] of [[30, -6, K.c2], [56, 8, K.n8], [44, 16, K.y3]] as const) { p(c, x, cy + y, 8, 3, col); p(c, x - 3, cy + y - 1, 3, 5, col); }
    for (const [x, y] of [[22, 12], [62, -14]]) { p(c, x, cy + y, 8, 5, K.p3); p(c, x + 3, cy + y + 1, 2, 2, K.r2); }
  },
  reception: (c, w) => {
    // A long counter with a front panel: where guests are greeted, and the bell stands (docs/architecture/06-aya-busy-office.md).
    p(c, 2, Y - 2, w - 4, 30, K.w3); p(c, 2, Y - 6, w - 4, 6, K.n8); p(c, 2, Y - 6, w - 4, 1, WHITE); p(c, 2, Y, w - 4, 1, K.n6);
    for (let x = 8; x < w - 8; x += 16) p(c, x, Y + 6, 10, 18, tone(K.w3, 1));
    p(c, 10, Y - 13, 16, 8, K.n3); p(c, 12, Y - 11, 12, 5, K.e_screen); p(c, w - 28, Y - 10, 10, 4, K.n8);
  },
  planter: (c, w, _h, seed) => {
    p(c, 2, Y + 12, w - 4, 16, K.n6); p(c, 2, Y + 12, w - 4, 2, K.n7); p(c, 2, Y + 26, w - 4, 2, STEEL); p(c, 4, Y + 10, w - 8, 3, K.w2);
    for (let x = 4; x < w - 6; x += 3) { const hgt = 10 + Math.floor(rnd(seed * 97 + x) * 13); p(c, x, Y + 11 - hgt, 3, hgt, [G1, G2, G1, G3][(x / 3) % 4 | 0]); }
  },
  // Three rings, all light: marks must hold on everything walkable.
  'rug-round': c => { ellipse(c, 48, Y + 48, 45, 45, K.n6); ellipse(c, 48, Y + 48, 44, 44, K.n7); ellipse(c, 48, Y + 48, 36, 36, K.n6); ellipse(c, 48, Y + 48, 35, 35, K.n7); ellipse(c, 48, Y + 48, 22, 22, K.n6); ellipse(c, 48, Y + 48, 21, 21, K.n7); },
  // A runner with five cross stripes at each end.
  'rug-long': (c, w, h) => {
    p(c, 2, Y + 2, w - 4, h - 4, K.k5); p(c, 3, Y + 3, w - 6, h - 6, K.rugH); border(c, 6, Y + 6, w - 12, h - 12, 1, K.k5);
    for (let i = 0; i < 5; i++) { p(c, 10 + i * 4, Y + 8, 2, h - 16, K.k4); p(c, w - 12 - i * 4, Y + 8, 2, h - 16, K.k4); }
  },
  // A linen drum shade on a brass pole. It is always on: its shade gives light.
  'lamp-floor': c => { ellipse(c, 16, Y + 26, 7, 2, K.y1); p(c, 15, Y - 14, 2, 40, K.y2); p(c, 16, Y - 14, 1, 40, K.y1); p(c, 9, Y - 27, 14, 14, K.y1); p(c, 10, Y - 26, 12, 12, K.e_screen); p(c, 19, Y - 26, 3, 12, K.e_lamp); p(c, 10, Y - 15, 12, 1, K.e_lamp); },
  globe: c => {
    p(c, 10, Y + 24, 12, 4, WOOD_D); p(c, 15, Y + 14, 2, 10, WOOD_D); ring(c, 16, Y + 4, 13, K.w3);
    ellipse(c, 16, Y + 4, 11, 11, K.g2); p(c, 9, Y - 2, 7, 5, G2); p(c, 11, Y + 3, 4, 5, G2); p(c, 19, Y + 1, 6, 4, G2); p(c, 18, Y + 8, 4, 4, G2); p(c, 12, Y - 5, 3, 2, K.g4);
  },
  cat: (c, _w, _h, seed) => {
    const col = [K.w4, K.n3, K.s3, K.w1][seed % 4], d = tone(col, -1);
    ellipse(c, 15, Y + 21, 10, 6, col); p(c, 22, Y + 16, 7, 7, col); p(c, 22, Y + 13, 2, 3, d); p(c, 27, Y + 13, 2, 3, d); p(c, 24, Y + 19, 1, 1, K.n1); p(c, 27, Y + 19, 1, 1, K.n1);
    p(c, 3, Y + 19, 4, 2, d); p(c, 2, Y + 15, 2, 5, d); p(c, 10, Y + 17, 6, 1, d);
  },
  dog: (c, _w, _h, seed) => {
    const col = [K.w3, K.s3, K.w2, K.y4][seed % 4], d = tone(col, -1);
    p(c, 6, Y + 14, 16, 9, col); p(c, 7, Y + 23, 3, 5, col); p(c, 18, Y + 23, 3, 5, col); p(c, 3, Y + 11, 3, 5, d);
    p(c, 19, Y + 6, 9, 9, col); p(c, 19, Y + 5, 3, 6, d); p(c, 26, Y + 12, 4, 3, col); p(c, 29, Y + 12, 1, 1, K.n1); p(c, 24, Y + 9, 1, 2, K.n1); p(c, 20, Y + 14, 6, 2, K.c2);
  },
  fountain: c => {
    ellipse(c, 32, Y + 40, 30, 20, STEEL); ellipse(c, 32, Y + 38, 30, 19, K.n6); ellipse(c, 32, Y + 37, 25, 15, K.g3); ellipse(c, 30, Y + 35, 16, 8, K.g3);
    p(c, 29, Y + 10, 6, 28, K.n7); p(c, 29, Y + 10, 2, 28, K.n8); ellipse(c, 32, Y + 11, 13, 4, K.n6); ellipse(c, 32, Y + 10, 10, 2, K.g3);
    p(c, 31, Y - 6, 2, 16, K.g4); p(c, 26, Y - 1, 2, 9, K.g4); p(c, 36, Y - 1, 2, 9, K.g4); p(c, 28, Y - 4, 2, 3, K.g4); p(c, 34, Y - 4, 2, 3, K.g4);
  },
  tree: (c, _w, _h, seed) => {
    const [a, b, d] = [[K.r2, K.r3, K.r2], [K.p3, K.p4, K.p3], [K.y3, K.y4, K.y3], [K.c2, K.c3, K.k4]][seed % 4];
    ellipse(c, 32, Y + 59, 13, 3, K.l1); p(c, 27, Y + 30, 10, 29, WOOD_D); p(c, 27, Y + 30, 3, 29, K.w3); p(c, 24, Y + 56, 16, 3, WOOD_D);
    ellipse(c, 32, Y + 16, 30, 22, d); ellipse(c, 32, Y + 12, 30, 21, a); ellipse(c, 20, Y + 4, 15, 11, b); ellipse(c, 44, Y + 8, 13, 9, b); ellipse(c, 30, Y + 20, 12, 6, b);
    for (const [x, y] of [[12, 16], [50, 20], [34, -2], [24, 26], [42, 28]]) p(c, x, Y + y, 2, 2, d);
  },
  cherry: c => {
    // In full bloom: a crown of pink clouds, lit from the top left, the trunk forking under it.
    ellipse(c, 32, Y + 59, 15, 3, K.l1); p(c, 26, Y + 30, 12, 29, WOOD_D); p(c, 26, Y + 30, 4, 29, K.w3); p(c, 22, Y + 55, 20, 4, WOOD_D);
    for (const [x, y, rx, ry] of [[32, 18, 31, 16], [14, 10, 13, 11], [50, 12, 13, 11], [32, 2, 18, 12], [22, 22, 12, 7], [44, 22, 12, 7]]) ellipse(c, x, Y + y, rx, ry, K.r2);
    for (const [x, y, rx, ry] of [[14, 7, 10, 8], [48, 9, 10, 8], [30, 0, 14, 9], [24, 16, 9, 5], [42, 17, 8, 5]]) ellipse(c, x, Y + y, rx, ry, K.r3);
    for (const [x, y] of [[8, 14], [20, 6], [38, 4], [54, 16], [26, 24], [44, 26], [34, 12], [16, 20]]) p(c, x, Y + y, 2, 2, K.k3);
    for (const [x, y] of [[18, 40], [44, 46], [12, 52], [50, 56]]) p(c, x, Y + y, 2, 1, K.r3);
  },
  pine: c => {
    ellipse(c, 32, Y + 59, 11, 3, K.l1); p(c, 29, Y + 44, 6, 15, WOOD_D);
    tri(c, 32, Y + 20, 28, 24, K.p2); tri(c, 32, Y + 4, 26, 19, G1); tri(c, 32, Y - 14, 24, 14, G2);
    for (const [x, y] of [[26, 0], [36, 12], [22, 26], [40, 34], [30, 40]]) p(c, x, Y + y, 3, 1, G3);
  },
  bush: (c, _w, _h, seed) => {
    ellipse(c, 16, Y + 18, 14, 10, G1); ellipse(c, 12, Y + 13, 8, 6, G2); ellipse(c, 21, Y + 15, 6, 5, G2); p(c, 10, Y + 10, 4, 2, G3);
    if (seed % 2) for (const [x, y] of [[8, 16], [18, 12], [23, 20], [13, 22]]) p(c, x, Y + y, 2, 2, K.c2);
  },
  rock: c => { ellipse(c, 16, Y + 20, 13, 8, K.n5); ellipse(c, 15, Y + 18, 12, 7, STEEL); ellipse(c, 12, Y + 15, 7, 3, K.n6); p(c, 20, Y + 20, 5, 1, K.n5); },
  flowerbed: (c, w, _h, seed) => {
    ellipse(c, w / 2, Y + 18, w / 2 - 3, 10, K.w2); ellipse(c, w / 2, Y + 17, w / 2 - 6, 7, K.w2);
    for (let i = 0; i < 12; i++) {
      const x = 8 + Math.floor(rnd(seed * 13 + i) * (w - 20)), y = Y + 9 + Math.floor(rnd(seed * 29 + i) * 12);
      p(c, x + 1, y + 3, 1, 4, G1); p(c, x, y, 3, 3, [K.r2, K.y3, K.c2, K.n8, K.v3][i % 5]); p(c, x + 1, y + 1, 1, 1, K.y5);
    }
  },
  'park-bench': c => {
    p(c, 6, Y + 16, 3, 11, IRON); p(c, 55, Y + 16, 3, 11, IRON); p(c, 3, Y - 6, 3, 24, IRON); p(c, 58, Y - 6, 3, 24, IRON);
    for (const y of [-5, 0, 5]) p(c, 3, Y + y, 58, 4, K.w3); p(c, 3, Y + 10, 58, 8, WOOD_L); p(c, 3, Y + 13, 58, 1, WOOD_D); p(c, 3, Y + 17, 58, 2, WOOD_D);
  },
  'picnic-table': c => {
    for (const y of [10, 74]) { p(c, 4, Y + y, 88, 8, WOOD_L); p(c, 4, Y + y + 7, 88, 2, WOOD_D); p(c, 10, Y + y + 9, 4, 6, WOOD_D); p(c, 82, Y + y + 9, 4, 6, WOOD_D); }
    p(c, 10, Y + 56, 5, 8, WOOD_D); p(c, 81, Y + 56, 5, 8, WOOD_D);
    p(c, 2, Y + 34, 92, 20, K.w4); for (const y of [39, 44, 49]) p(c, 2, Y + y, 92, 1, WOOD_L); p(c, 2, Y + 54, 92, 3, WOOD_D);
    p(c, 20, Y + 37, 14, 10, K.c2); p(c, 22, Y + 39, 10, 6, K.n8); mug(c, 60, Y + 38); mug(c, 72, Y + 44);
  },
  'street-lamp': c => { p(c, 11, Y + 24, 10, 4, IRON); p(c, 15, Y - 19, 2, 44, IRON); p(c, 9, Y - 28, 14, 2, IRON); p(c, 10, Y - 26, 12, 8, K.e_lamp); p(c, 12, Y - 24, 8, 4, K.e_screen); p(c, 11, Y - 18, 10, 2, IRON); },
  'bike-rack': c => {
    p(c, 4, Y + 24, 56, 3, K.n4); for (const x of [8, 54]) p(c, x, Y + 10, 2, 15, K.n4);
    for (const x of [20, 44]) { ring(c, x, Y + 16, 9, K.n2); ring(c, x, Y + 16, 8, K.n2); p(c, x - 1, Y + 15, 2, 2, STEEL); }
    for (let i = 0; i < 12; i++) { p(c, 20 + i, Y + 16 - i, 2, 2, K.c2); p(c, 32 + i, Y + 4 + i, 2, 2, K.c2); }
    p(c, 28, Y + 4, 10, 2, K.c2); p(c, 26, Y + 1, 8, 3, K.n2); p(c, 40, Y - 2, 2, 7, K.c2); p(c, 37, Y - 3, 8, 2, K.n2);
  },
  mailbox: c => { p(c, 15, Y + 4, 2, 24, WOOD_D); p(c, 11, Y + 26, 10, 2, WOOD_D); p(c, 9, Y - 12, 14, 2, K.g1); p(c, 8, Y - 10, 16, 14, K.g1); p(c, 8, Y - 10, 16, 2, K.g2); p(c, 11, Y - 4, 10, 2, K.n2); p(c, 24, Y - 10, 2, 9, K.c2); p(c, 24, Y - 10, 5, 4, K.c2); },
  campfire: c => {
    for (const [x, y] of [[5, 22], [10, 26], [18, 27], [24, 22], [8, 18], [22, 17]]) p(c, x, Y + y, 4, 3, STEEL);
    p(c, 8, Y + 20, 16, 4, K.w2); p(c, 11, Y + 17, 10, 4, K.w2); tri(c, 16, Y - 2, 20, 7, K.c2); tri(c, 16, Y + 5, 13, 5, K.y3); tri(c, 16, Y + 10, 8, 3, K.w6);
  },
  'fir-tree': c => {
    p(c, 11, Y + 21, 10, 7, K.k3); p(c, 11, Y + 21, 10, 2, K.c2); p(c, 14, Y + 16, 4, 6, WOOD_D);
    tri(c, 16, Y + 2, 16, 13, K.p2); tri(c, 16, Y - 10, 16, 11, G1); tri(c, 16, Y - 22, 15, 8, G2);
    for (const [x, y, col] of [[13, -12, K.c2], [19, -4, K.y3], [10, 2, K.g2], [20, 10, K.c2], [14, 12, K.y3], [8, 14, K.r2], [23, 15, K.g2]] as const) p(c, x, Y + y, 2, 2, col);
    p(c, 14, Y - 27, 4, 4, K.y3); p(c, 15, Y - 28, 2, 6, K.y3); p(c, 13, Y - 26, 6, 2, K.y3);
  },
  gifts: c => {
    p(c, 14, Y + 6, 14, 22, K.g1); p(c, 20, Y + 6, 2, 22, K.y3); p(c, 14, Y + 14, 14, 2, K.y3); p(c, 18, Y + 3, 3, 3, K.y3); p(c, 22, Y + 3, 3, 3, K.y3);
    p(c, 3, Y + 14, 13, 14, K.c2); p(c, 8, Y + 14, 2, 14, K.n8); p(c, 3, Y + 20, 13, 2, K.n8); p(c, 6, Y + 11, 3, 3, K.n8); p(c, 10, Y + 11, 3, 3, K.n8);
  },
  pumpkin: c => { ellipse(c, 16, Y + 19, 12, 9, K.c2); ellipse(c, 16, Y + 19, 6, 9, K.c3); p(c, 15, Y + 6, 3, 5, G1); p(c, 17, Y + 5, 4, 2, G1); p(c, 10, Y + 16, 3, 3, K.n1); p(c, 19, Y + 16, 3, 3, K.n1); p(c, 11, Y + 22, 10, 2, K.n1); p(c, 13, Y + 21, 2, 1, K.c2); p(c, 17, Y + 23, 2, 1, K.c2); },
  snowman: c => {
    ellipse(c, 16, Y + 19, 10, 9, K.n8); ellipse(c, 16, Y + 4, 7, 7, K.n8); ellipse(c, 16, Y + 21, 10, 7, K.n7); ellipse(c, 16, Y + 18, 9, 7, K.n8);
    p(c, 10, Y - 6, 12, 2, K.n2); p(c, 12, Y - 13, 8, 7, K.n2); p(c, 12, Y - 8, 8, 2, K.c2);
    p(c, 13, Y + 2, 2, 2, K.n1); p(c, 18, Y + 2, 2, 2, K.n1); p(c, 16, Y + 5, 5, 2, K.y3); p(c, 10, Y + 10, 12, 2, K.c2); p(c, 19, Y + 12, 3, 5, K.c2);
    for (const y of [15, 20, 25]) p(c, 15, Y + y, 2, 2, K.n1); p(c, 3, Y + 12, 5, 1, WOOD_D); p(c, 24, Y + 12, 5, 1, WOOD_D);
  },
};

/** Paints a furniture variant. `front` is the part that must cover a person, if there is one. */
function paintVariant(c: Ctx, id: string, layer: 'base' | 'front', seed: number, fabric: Fabric): void {
  const v = CATALOGUE[id];
  const w = v.w * TILE, h = v.h * TILE;
  const dirOf = (): Dir => (id.endsWith('down') ? 0 : id.endsWith('left') ? 1 : id.endsWith('right') ? 2 : 3);
  if (id.startsWith('wood-chair-')) return woodChair(c, dirOf(), layer);
  if (id.startsWith('chair-')) return paintChair(c, dirOf(), layer, fabric);
  if (id === 'couch-back') return couchBack(c, w, layer);
  if (layer === 'front') return;
  switch (id) {
    case 'table-s': case 'table-m': case 'table-l': case 'table-3x1': case 'table-1x3': case 'table-3x2': case 'table-2x3': case 'table-3x3': table(c, w, h); break;
    case 'couch': couch(c, w, K.n4, K.c2); break;
    case 'armchair': couch(c, w, K.g1); break;
    case 'plant': plant(c, seed); break;
    case 'shelf': {
      const t = K.w3;
      p(c, 2, Y - 18, w - 4, 46, t); p(c, 2, Y - 18, w - 4, 2, tone(t, 1));
      for (let row = 0; row < 2; row++) {
        const sy = Y - 14 + row * 21;
        p(c, 5, sy, w - 10, 17, K.w2);
        for (let i = 0; i < 9; i++) {
          const bh = 10 + Math.floor(rnd(seed * 31 + row * 9 + i) * 6);
          p(c, 6 + i * 6, sy + 17 - bh, 5, bh, [K.c2, K.g1, K.y3, K.n8, K.p3, K.v2][(i + row * 2 + seed) % 6]);
        }
      }
      break;
    }
    case 'whiteboard':
      p(c, 9, Y + 12, 3, 17, K.n3); p(c, w - 12, Y + 12, 3, 17, K.n3); p(c, 6, Y + 27, 9, 2, K.n3); p(c, w - 15, Y + 27, 9, 2, K.n3);
      p(c, 4, Y - 24, w - 8, 40, K.n5); p(c, 6, Y - 22, w - 12, 35, K.n8); p(c, 6, Y + 13, w - 12, 1, K.n6);
      // What is drawn on it, in petrol, coral and green: boxes with arrows, a burn-down line, or sticky notes. No bar chart.
      if (seed % 3 === 0) { for (const x of [10, 27, 44]) { border(c, x, Y - 12, 10, 8, 1, K.g1); } p(c, 20, Y - 8, 7, 1, K.c2); p(c, 37, Y - 8, 7, 1, K.c2); p(c, 14, Y, 26, 1, K.p2); p(c, 14, Y + 4, 18, 1, K.p2); }
      else if (seed % 3 === 1) { p(c, 11, Y - 16, 1, 24, K.g1); p(c, 11, Y + 8, 40, 1, K.g1); for (let i = 0; i < 9; i++) p(c, 13 + i * 4, Y - 14 + i * 2 + (i % 3 === 1 ? 2 : 0), 4, 1, K.c2); }
      else for (let r = 0; r < 3; r++) for (let k = 0; k < 3; k++) p(c, 14 + k * 12, Y - 16 + r * 9, 8, 6, [K.y4, K.r3, K.p4][(r + k) % 3]);
      break;
    case 'coffee':
      p(c, 2, Y + 16, w - 4, 12, K.w3); p(c, 2, Y + 2, w - 4, 14, K.n8); p(c, 2, Y + 2, w - 4, 1, K.n8);
      p(c, 31, Y + 18, 1, 9, K.w2); p(c, 14, Y + 21, 4, 1, K.w2); p(c, 46, Y + 21, 4, 1, K.w2);
      p(c, 7, Y - 20, 20, 24, K.n2); p(c, 10, Y - 17, 14, 6, K.n4); p(c, 13, Y - 7, 8, 9, K.n1); p(c, 15, Y - 3, 4, 5, K.n8); p(c, 23, Y - 9, 2, 2, K.c2);
      for (const x of [36, 44, 52]) mug(c, x, Y - 3);
      break;
    case 'pond': {
      const cx = w / 2, cy = Y + h / 2;
      ellipse(c, cx, cy, w / 2 - 3, h / 2 - 4, K.s2); ellipse(c, cx, cy - 1, w / 2 - 6, h / 2 - 7, K.s2);
      ellipse(c, cx, cy, w / 2 - 12, h / 2 - 11, K.g3); ellipse(c, cx - 6, cy - 3, w / 2 - 30, h / 2 - 20, K.g3);
      for (const [x, y, len] of [[40, -12, 12], [120, 10, 16], [84, 18, 10], [140, -16, 8]]) p(c, x, cy + y, len, 1, K.g4);
      for (const [x, y, col] of [[52, 4, K.c2], [108, -10, K.n8], [138, 12, K.y3], [84, 2, K.c2]] as const) {
        p(c, x, cy + y, 8, 3, col); p(c, x - 3, cy + y - 1, 3, 5, col); p(c, x + 6, cy + y, 1, 1, K.n1);
      }
      for (const [x, y] of [[66, -16], [126, 20], [36, 12]]) { p(c, x, cy + y, 8, 5, K.p3); p(c, x + 3, cy + y + 1, 2, 2, K.r2); }
      break;
    }
    case 'rug': {
      // Flat and light: a border in its shade tone, a second line three pixels inside.
      const [base, edge] = seed % 2 ? [K.rugH, K.k5] : [K.rugB, K.n5];
      p(c, 2, Y + 2, w - 4, h - 4, edge); p(c, 3, Y + 3, w - 6, h - 6, base); border(c, 6, Y + 6, w - 12, h - 12, 1, edge);
      break;
    }
    default: PAINT[id]?.(c, w, h, seed);
  }
}

/** What `variantImage` may be told beyond the look. */
export interface VariantOptions {
  /** The quiet palette: where nobody is. */
  quiet?: boolean;
  /** What a chair is covered with: the team's slot colour in a bay, the room's accent in a room. */
  fabric?: Fabric;
  /** The light of a desk. Without it a desk shows standby. */
  light?: DeskLight;
  /** The kit of a desk (desk-kits.ts): how the desk is put together, as in the Gather space. */
  kit?: DeskKit;
  /** The kind of a chair at a desk, from the desk's kit. The task chair without it. */
  chair?: DeskChair;
}

/**
 * The image of a furniture variant in a world. `seed` picks one of its looks, so no two desks are
 * the same. Painted once by day, recoloured for the other worlds, kept.
 */
export function variantImage(id: string, layer: 'base' | 'front' = 'base', seed = 0, theme: WorldThemeName = 'day', o: VariantOptions = {}): HTMLCanvasElement {
  if ((id === 'desk' || id === 'standing-desk') && layer === 'base') return deskImages(id, seed, o.light ?? (o.quiet ? 'quiet' : 'standby'), theme, o.kit).back;
  // A chair of a desk's kit, facing the desk.
  if (id === 'chair-up' && o.chair && o.chair !== 'task') {
    const style = o.chair, fabric = o.fabric ?? 'n3', v = CATALOGUE[id];
    return themed(`${id}:${layer}:kit-${style}:${fabric}`, theme, { quiet: o.quiet }, () => {
      const c = canvasOf(v.w * TILE, v.h * TILE + FURNITURE_TOP + KIT_CHAIR_DROP);
      paintKitChair(c, style, layer, FABRICS[fabric].map(k => DAY[k]) as unknown as readonly [string, string, string]);
      outline(c);
      if (layer === 'base') contactShadow(c, FURNITURE_TOP);
      return c.canvas;
    });
  }
  // The office's own life (docs/architecture/06-aya-busy-office.md): its boards are drawn by busy.ts, at rest, as the stage shows them until something happens.
  if (isBusy(id)) return layer === 'base' ? busyImage(id, restState(id), 0, theme, { quiet: o.quiet }) : blank(id);
  const v = CATALOGUE[id];
  const chair = id.startsWith('chair-'), fabric = o.fabric ?? 'n3';
  const look = chair ? 0 : seed % 4;
  return themed(`${id}:${layer}:${look}:${chair ? fabric : ''}`, theme, { quiet: o.quiet, flat: v.flat }, () => {
    const c = canvasOf(v.w * TILE, v.h * TILE + FURNITURE_TOP);
    paintVariant(c, id, layer, look, fabric);
    if (!v.flat) {
      outline(c);
      // What rises high above its footprint throws a longer shadow. The part that covers a person throws none.
      if (layer === 'base') { const tall = rises(c) >= 24; contactShadow(c, FURNITURE_TOP, tall ? 4 : 2, tall ? 3 : 2); }
    }
    return c.canvas;
  });
}
/** How many rows a painted sprite rises above its footprint. */
function rises(c: Ctx): number {
  const w = c.canvas.width, d = c.getImageData(0, 0, w, FURNITURE_TOP).data;
  for (let i = 0; i < d.length; i += 4) if (d[i + 3]) return FURNITURE_TOP - Math.floor(i / 4 / w);
  return 0;
}
/** How many different looks a variant has. The placed object's id picks one. */
export const LOOKS: Record<string, number> = {
  desk: 12, plant: 3, shelf: 4, beanbag: 4, locker: 4, vending: 4, arcade: 4, flowers: 4, cat: 4, dog: 4, tree: 4, bush: 2,
  planter: 4, flowerbed: 4, whiteboard: 3, rug: 2,
};
export const hasFront = (id: string): boolean => id === 'chair-up' || id === 'wood-chair-up' || id === 'couch-back';
