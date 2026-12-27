/**
 * The busy office (docs/architecture/06-aya-busy-office.md): the art of the things that make the office feel alive.
 * A gong, a pipeline wall and its notes, the lead mailbox, paper planes, darts, the foosball score,
 * the coffee steam and the Kaffeekasse, the event pinboard and its posters, the OKR thermometer and
 * fireworks, beetles, the sprint board and its check mark, the streak plant, welcome balloons,
 * birthday cake and garland, the windows by weather and time of day, rain and snow, the office pet,
 * and the Flurfunk sign with its icons.
 *
 * Art only: painted by code like the furniture of art.ts, in Day colours by palette key, recoloured
 * for Evening, Plan and quiet by `themed()`. No data, no behaviour: the stage decides what is shown
 * where and which frame of a state is due (`busyFrameAt`). Text is never painted: numbers and names
 * stand in screen space, in the windows and slots this file exports.
 *
 * Teal is you and violet is a meeting: neither appears here.
 */
import { TILE } from '@vo/shared';
import { DAY, type Key, type WorldThemeName } from '../palette.ts';
import { FURNITURE_TOP, border, canvasOf, contactShadow, ellipse, grid, mirrored, outline, p, rnd, type Ctx } from './sprite.ts';
import { themed } from './themed.ts';

const K = DAY;
const Y = FURNITURE_TOP;

/** One state of a sprite: how many frames, how long each is shown, and whether it starts again. */
export interface BusyState {
  frames: number;
  /** Milliseconds per frame; 0 for a still. Multiples of 01's durations or of the 250 ms world beat. */
  ms: number;
  loop: boolean;
  /** Painted as the mirror of another state (walking left is walking right, mirrored). */
  mirrorOf?: string;
  /** The frame shown under reduced motion, and in the overview. Defaults to 0. */
  still?: number;
}

/**
 * What kind of drawing it is, which decides how it is finished:
 * `object` stands on the floor like furniture (selective outline and contact shadow),
 * `creature` walks (outline, no baked shadow: the stage puts the shared figure shadow under it),
 * `effect` is light and air (no outline: confetti, steam, sparks, fireworks),
 * `overlay` repeats over a surface (rain, snow) or sits in a wall (window panes),
 * `icon` is a 9 x 9 glyph for the ticker and the cards (outline).
 */
export type BusyLayer = 'object' | 'creature' | 'effect' | 'overlay' | 'icon';

export interface BusyArt {
  /** Image size in art pixels. */
  w: number;
  h: number;
  /** For objects: the footprint in tiles. The image is then `tiles * 32` wide and `tiles * 32 + FURNITURE_TOP` high, drawn at `(x * 32, y * 32 - FURNITURE_TOP)` like a catalogue variant. */
  tiles?: readonly [number, number];
  /** The pixel of the image that goes on the target point: the top-left of the footprint for objects, the feet for creatures, the source for effects. */
  anchor: readonly [number, number];
  layer: BusyLayer;
  states: Readonly<Record<string, BusyState>>;
  /** How many looks `look` chooses from (colour of a note, design of a poster, coat of a pet). */
  looks?: number;
  paint(c: Ctx, state: string, frame: number, look: number): void;
}

const still = (): BusyState => ({ frames: 1, ms: 0, loop: false });
const anim = (frames: number, ms: number, loop = true, more: Partial<BusyState> = {}): BusyState => ({ frames, ms, loop, ...more });
const object = (tw: number, th: number): Pick<BusyArt, 'w' | 'h' | 'tiles' | 'anchor' | 'layer'> => ({ w: tw * TILE, h: th * TILE + Y, tiles: [tw, th], anchor: [0, Y], layer: 'object' });

/** A circle line of pixels (art.ts has its own; this one takes a step so dashed rings are cheap). */
function ring(c: Ctx, cx: number, cy: number, r: number, color: string, step = 1): void {
  const n = Math.max(12, Math.round(r * 7));
  for (let a = 0; a < n; a += step) p(c, cx + Math.round(Math.cos(a / n * Math.PI * 2) * r), cy + Math.round(Math.sin(a / n * Math.PI * 2) * r), 1, 1, color);
}
/** Legs or a stand of a board: two posts and feet. */
function easel(c: Ctx, w: number, from: number): void {
  for (const x of [8, w - 10]) { p(c, x, from, 2, Y + 27 - from, K.n3); p(c, x - 3, Y + 26, 8, 2, K.n3); }
}
/** Cork with a stable fleck. */
function cork(c: Ctx, x: number, y: number, w: number, h: number, seed: number): void {
  p(c, x, y, w, h, K.w4);
  for (let i = 0; i < (w * h) / 18; i++) p(c, x + Math.floor(rnd(seed + i * 7) * w), y + Math.floor(rnd(seed + i * 13 + 1) * h), 1, 1, K.w3);
}

// ---- 1 deal gong ------------------------------------------------------------------------------

/** Where the disc hangs, by frame of the strike: it swings one pixel each way and settles. */
const GONG_SWING = [0, 0, -1, 1, 0];
function paintGong(c: Ctx, state: string, f: number): void {
  // A teak stand: two posts, a crossbar with caps, feet.
  for (const x of [4, 26]) { p(c, x, Y - 20, 2, 47, K.w2); p(c, x - 2, Y + 26, 6, 2, K.w1); }
  p(c, 2, Y - 22, 28, 3, K.w2); p(c, 2, Y - 22, 28, 1, K.w3); p(c, 1, Y - 23, 3, 4, K.w1); p(c, 28, Y - 23, 3, 4, K.w1);
  const dx = state === 'strike' ? GONG_SWING[f] : 0, cx = 16 + dx, cy = Y - 3;
  p(c, 12 + dx, Y - 19, 1, 8, K.n4); p(c, 19 + dx, Y - 19, 1, 8, K.n4);
  // The disc: a brass rim, a darker hammered field, the raised boss with its light.
  ellipse(c, cx, cy, 9, 9, K.y2); ellipse(c, cx, cy, 7, 7, K.y3); ring(c, cx, cy, 5, K.y2); ellipse(c, cx, cy, 3, 3, K.y4); p(c, cx - 2, cy - 2, 2, 1, K.y5);
  // The mallet: leaning on the right post at rest, raised, then on the boss.
  if (state === 'idle') { p(c, 23, Y + 6, 1, 20, K.w3); p(c, 21, Y + 3, 4, 4, K.c1); p(c, 22, Y + 3, 2, 1, K.c2); }
  else if (f === 0) { for (let i = 0; i < 9; i++) p(c, 22 + Math.floor(i / 3), Y - 12 + i, 1, 1, K.w3); p(c, 20, Y - 16, 5, 4, K.c1); }
  else { for (let i = 0; i < 7; i++) p(c, cx + 4 + i, Y + 4 + Math.floor(i / 2), 1, 1, K.w3); p(c, cx + 2, cy + 1, 4, 4, K.c1); }
  // The sound: short arcs above the crossbar, wider each frame, gone when it settles.
  if (state === 'strike' && f >= 1 && f <= 3) {
    const r = f + 1;
    for (const s of [-1, 1]) for (let i = 0; i < r; i++) p(c, 16 + s * (6 + i * 2), Y - 26 + Math.abs(i - (r >> 1)), 1, 2, K.y4);
  }
}

/** Confetti over the sales corner: a burst that spreads, flutters and falls. 96 x 64, from the top middle. */
const CONFETTI_COLOURS: readonly string[] = [K.c2, K.y3, K.r2, K.g2, K.p4, K.y4, K.c3];
function paintConfetti(c: Ctx, _state: string, f: number): void {
  for (let i = 0; i < 30; i++) {
    const x0 = 4 + rnd(i * 31 + 1) * 88, spread = Math.min(1, (f + 1) / 3);
    const x = 48 + (x0 - 48) * spread + Math.round(Math.sin(f * 1.3 + i) * 2);
    const y = 2 + (f < 2 ? f * 4 : 8 + (f - 2) * (6 + rnd(i * 17 + 3) * 4)) + rnd(i * 5 + 2) * 8;
    if (y > 61 || (f >= 6 && i % 3 === f % 3)) continue;
    const flat = (f + i) % 2 === 0;
    p(c, x, y, flat ? 2 : 1, flat ? 1 : 2, CONFETTI_COLOURS[i % CONFETTI_COLOURS.length]);
  }
}

// ---- 2 pipeline wall --------------------------------------------------------------------------

/** The colours of the deal stages, left to right; the last is "won". Notes take the colour of their column. */
export const STAGE_COLOURS: readonly Key[] = ['n6', 'y4', 'c3', 'r3', 'g3', 'p4'];
const PIPE_TOP = Y - 26, PIPE_H = 36;
/**
 * The columns of the pipeline board in image pixels, for `cols` stages (4 to 6): where the header
 * strip is and where notes go. Notes are 8 x 7 and stack every 6 px; four fit, more show as "+n" in screen space.
 */
export function pipelineColumns(cols: number): { x: number; y: number; w: number; h: number }[] {
  const n = Math.max(4, Math.min(6, Math.round(cols))), inner = 96 - 10, w = Math.floor(inner / n);
  return Array.from({ length: n }, (_, i) => ({ x: 5 + i * w, y: PIPE_TOP + 7, w, h: PIPE_H - 10 }));
}
function paintPipelineBoard(c: Ctx, state: string): void {
  const n = Number(state.slice(5)) || 5;
  easel(c, 96, PIPE_TOP + PIPE_H);
  p(c, 2, PIPE_TOP, 92, PIPE_H, K.w2); p(c, 2, PIPE_TOP, 92, 1, K.w3);
  cork(c, 4, PIPE_TOP + 2, 88, PIPE_H - 4, 11);
  pipelineColumns(n).forEach((col, i) => {
    const hue = K[STAGE_COLOURS[i === n - 1 ? 5 : i]];
    p(c, col.x + 1, PIPE_TOP + 3, col.w - 2, 3, hue);
    if (i > 0) p(c, col.x, PIPE_TOP + 7, 1, PIPE_H - 10, K.w3);
    if (i === n - 1) { p(c, col.x + (col.w >> 1) - 1, PIPE_TOP + 3, 3, 3, K.y3); p(c, col.x + (col.w >> 1), PIPE_TOP + 2, 1, 5, K.y3); }
  });
  p(c, 4, PIPE_TOP + PIPE_H - 2, 88, 2, K.n6);
}
function paintNote(c: Ctx, state: string, f: number, look: number): void {
  const hue = K[STAGE_COLOURS[look % STAGE_COLOURS.length]], dy = state === 'lift' ? 0 : 1;
  if (state === 'lift') p(c, 1, 7, 7, 1, K.w3);
  p(c, 1, dy, 7, 6, hue); p(c, 2, dy + 3, 5, 1, K.n5); p(c, 2, dy + 5, 3, 1, K.n5); p(c, 4, dy, 1, 1, K.c1);
  if (state === 'won') p(c, f ? 7 : 0, f ? dy : dy + 5, 1, 1, K.y5);
}

// ---- 3 lead mailbox ---------------------------------------------------------------------------

function paintMailbox(c: Ctx, state: string, f: number): void {
  p(c, 15, Y + 2, 2, 25, K.w2); p(c, 11, Y + 26, 10, 2, K.w1);
  // A brass letterbox with a slot, a name plate and a coral flag.
  p(c, 7, Y - 12, 18, 15, K.y2); p(c, 7, Y - 12, 18, 2, K.y3); p(c, 7, Y + 1, 18, 2, K.y1);
  p(c, 10, Y - 7, 12, 2, K.n1); p(c, 11, Y - 3, 10, 3, K.n8);
  const count = state === 'one' ? 1 : state === 'two' ? 2 : state === 'many' ? 3 : state === 'drop' && f === 4 ? 1 : 0;
  for (let i = 0; i < count; i++) p(c, 11 + i * 3, Y - 10 + (i % 2), 5, 3, K.n8);
  const up = count > 0;
  if (up) { p(c, 26, Y - 14, 1, 13, K.n3); p(c, 27, Y - 14, 4, 4, K.c2); }
  else { p(c, 25, Y - 3, 6, 2, K.c2); }
  if (state === 'drop' && f < 4) {
    // A letter with a stamp drops in: three steps of fall, then half in the slot.
    const ly = [Y - 27, Y - 22, Y - 16, Y - 10][f];
    p(c, 13, ly, 7, f === 3 ? 3 : 5, K.n8); p(c, 18, ly + 1, 1, 1, K.c2);
  }
}

// ---- 4 paper plane ----------------------------------------------------------------------------

const PLANE = [
  '#.............',
  '###...........',
  '.#####........',
  '..########....',
  '...##########o',
  '..#######oooo.',
  '.####ooo......',
  '##oo..........',
  'o.............',
];
const PLANE_LAND = ['.......', '..####o', '####oo.', 'oo.....'];
function paintPlane(c: Ctx, state: string, f: number): void {
  const map = { '#': K.n8, o: K.n6 };
  if (state === 'land') {
    if (f === 0) grid(c, 0, 1, PLANE, map);
    else if (f === 1) grid(c, 2, 4, PLANE.slice(2, 8).map(r => r.slice(0, 12)), map);
    else grid(c, 4, 6, PLANE_LAND, map);
    return;
  }
  grid(c, 0, 1 + [0, -1, 0, 1][f], PLANE, map);
}

// ---- 5 darts and 6 foosball -------------------------------------------------------------------

/** A dart in flight (right to left is the mirror), and stuck: shaft, barrel, a coral flight. */
function paintDart(c: Ctx, state: string, f: number): void {
  if (state === 'stuck') { p(c, 2, 1, 1, 1, K.n4); p(c, 3, 2, 2, 1, K.n3); p(c, 5, 3, 1, 1, K.n3); p(c, 6, 3, 2, 2, K.c2); return; }
  p(c, 9, 2, 1, 1, K.n4); p(c, 6, 2, 3, 1, K.n3); p(c, 3, 2, 3, 1, K.n5);
  if (f === 0) { p(c, 0, 1, 3, 1, K.c2); p(c, 0, 3, 3, 1, K.c2); } else { p(c, 0, 0, 3, 1, K.c2); p(c, 0, 4, 3, 1, K.c2); }
}
/**
 * Darts in the catalogue's dartboard, image for image: the same 32 x 60 canvas, drawn over it.
 * `d1`..`d3` darts in the board, `thud` the board answering a hit.
 */
function paintBoardDarts(c: Ctx, state: string, f: number): void {
  const n = state === 'd1' ? 1 : state === 'd2' ? 2 : state === 'd3' || state === 'thud' ? 3 : 0;
  const spots: readonly [number, number, string][] = [[17, Y - 9, K.c2], [12, Y - 5, K.y3], [20, Y - 3, K.g2]];
  for (let i = 0; i < n; i++) { const [x, y, col] = spots[i]; p(c, x, y, 1, 1, K.n3); p(c, x + 1, y + 1, 1, 2, K.n3); p(c, x + 1, y + 3, 2, 2, col); }
  if (state === 'thud') { const r = 14 + f; for (const s of [-1, 1]) { p(c, 16 + s * r, Y - 9, 1, 2, K.n5); p(c, 16 + s * (r - 1), Y - 13, 1, 1, K.n5); p(c, 16 + s * (r - 1), Y - 3, 1, 1, K.n5); } }
}
/** A chalk slate for a game's leaderboard. The names and numbers stand in screen space in `SCOREBOARD_LINES`. */
export const SCOREBOARD_LINES: readonly { x: number; y: number; w: number }[] = [{ x: 8, y: Y - 15, w: 18 }, { x: 8, y: Y - 10, w: 18 }, { x: 8, y: Y - 5, w: 18 }];
function paintScoreboard(c: Ctx, state: string, f: number, look: number): void {
  p(c, 15, Y + 4, 2, 23, K.w2); p(c, 10, Y + 26, 12, 2, K.w1);
  p(c, 3, Y - 24, 26, 29, K.w2); p(c, 3, Y - 24, 26, 1, K.w3); p(c, 5, Y - 22, 22, 25, K.n2);
  // Header: a dart or a ball, by look.
  if (look === 0) { p(c, 12, Y - 20, 6, 1, K.n6); p(c, 18, Y - 21, 2, 3, K.c2); }
  else { ellipse(c, 15, Y - 19, 2, 2, K.n8); p(c, 15, Y - 19, 1, 1, K.n3); }
  p(c, 7, Y - 15, 2, 2, K.y3);
  for (const [i, len] of [[0, 16], [1, 12], [2, 9]] as const) p(c, 10, Y - 15 + i * 5, len, 1, K.n6);
  p(c, 5, Y + 3, 22, 1, K.w3); p(c, 20, Y + 2, 4, 1, K.n8);
  if (state === 'update') for (let i = 0; i < 3; i++) p(c, 20 + i * 2 - f, Y - 14 - f * 2 + i, 1, 1, K.n7);
}
/** The bead counter on the end of the foosball table: coral beads left, petrol beads right. 24 x 8. */
function paintFoosScore(c: Ctx, state: string, f: number): void {
  p(c, 1, 3, 22, 1, K.w2); p(c, 0, 1, 1, 5, K.w1); p(c, 23, 1, 1, 5, K.w1);
  const slide = state === 'goal' ? [0, 2, 4][f] : 4;
  for (let i = 0; i < 3; i++) { p(c, 2 + i * 3, 2, 2, 3, K.c2); p(c, 19 - i * 3, 2, 2, 3, K.g1); }
  p(c, 6 + slide, 2, 2, 3, K.c2);
  if (state === 'goal' && f === 2) { p(c, 11, 0, 2, 1, K.y4); p(c, 10, 6, 1, 1, K.y4); p(c, 14, 6, 1, 1, K.y4); }
}
/** The crown over the leader of a game the players chose to play. 9 x 7. */
function paintCrown(c: Ctx, _state: string, f: number): void {
  grid(c, 0, 0, ['#...#...#', '##.###.##', '#########', '#########', '#########'], { '#': K.y3 });
  p(c, 0, 5, 9, 1, K.y2); p(c, 4, 3, 1, 1, K.c2);
  p(c, f ? 6 : 2, 2, 1, 1, K.y5);
}

// ---- 7 coffee ---------------------------------------------------------------------------------

/** Steam, opaque pixels in two whites: three frames that rise and lean. `puff` is the bigger cloud of a booking. */
function paintSteam(c: Ctx, state: string, f: number): void {
  if (state === 'puff') {
    const rise = f * 3;
    for (let i = 0; i < 4; i++) { const r = 2 + ((i + f) % 3); ellipse(c, 6 + ((i * 3) % 5) - 2, 18 - rise - i * 4, r, Math.max(1, r - 1), i % 2 ? K.n7 : K.n8); }
    return;
  }
  for (let i = 0; i < 3; i++) {
    const y = 10 - ((f + i) % 3) * 4, x = 3 + ((f + i) % 2);
    p(c, x, y, 1, 2, K.n8); p(c, x + 1, y - 1, 1, 1, K.n7);
  }
}
/** The Kaffeekasse: a glass jar with coins in four levels, and a coin dropping in. 10 x 12. */
const JAR_LEVEL: Record<string, number> = { empty: 0, low: 2, half: 4, full: 7, clink: 2 };
function paintJar(c: Ctx, state: string, f: number): void {
  p(c, 1, 3, 8, 9, K.glass); p(c, 2, 1, 6, 2, K.n5); p(c, 1, 3, 1, 9, K.g4);
  const lvl = JAR_LEVEL[state] ?? 0;
  for (let i = 0; i < lvl; i++) p(c, 2 + ((i * 3) % 6), 10 - Math.floor(i / 2), 2, 1, i % 2 ? K.y2 : K.y3);
  p(c, 3, 6, 4, 2, K.w5);
  if (state === 'clink') { if (f < 2) p(c, 4, f === 0 ? 0 : 2, 2, 1, K.y3); else p(c, 4, 9, 2, 1, K.y4); }
}

// ---- 8 event pinboard -------------------------------------------------------------------------

/** Where the posters go on the event board, image pixels: three slots of 14 x 18. */
export const EVENT_SLOTS: readonly { x: number; y: number }[] = [{ x: 5, y: Y - 22 }, { x: 25, y: Y - 22 }, { x: 45, y: Y - 22 }];
function paintEventBoard(c: Ctx): void {
  easel(c, 64, Y + 2);
  p(c, 2, Y - 26, 60, 28, K.w2); p(c, 2, Y - 26, 60, 1, K.w3); cork(c, 4, Y - 24, 56, 24, 23);
  for (const s of EVENT_SLOTS) p(c, s.x + 1, s.y + 1, 14, 18, K.w3);
}
/** An event poster, 15 x 19 with its shadow: a picture by look (lanterns, microphone, ball, Franzbrötchen), a date band, a pin. */
function paintPoster(c: Ctx, state: string, f: number, look: number): void {
  const bg = [K.g1, K.n2, K.p2, K.y4][look % 4];
  p(c, 0, 0, 14, 18, bg); p(c, 0, 13, 14, 5, K.n8); p(c, 2, 15, 7, 1, K.n4);
  if (look % 4 === 0) { p(c, 1, 3, 12, 1, K.n6); for (const [x, col] of [[2, K.c2], [6, K.y3], [10, K.r2]] as const) { p(c, x, 4, 3, 4, col); p(c, x + 1, 8, 1, 1, K.y1); } }
  else if (look % 4 === 1) { ellipse(c, 7, 5, 2, 2, K.n5); p(c, 6, 7, 3, 4, K.n4); p(c, 4, 11, 7, 1, K.n5); p(c, 6, 4, 1, 1, K.n8); }
  else if (look % 4 === 2) { ellipse(c, 7, 7, 4, 4, K.n8); p(c, 6, 6, 3, 3, K.n2); p(c, 3, 7, 1, 1, K.n2); p(c, 10, 7, 1, 1, K.n2); }
  else { ellipse(c, 7, 7, 5, 4, K.w3); ring(c, 7, 7, 2, K.w1); p(c, 7, 7, 1, 1, K.w1); p(c, 5, 4, 3, 1, K.w5); }
  p(c, 6, 0, 2, 2, K.c1);
  if (state === 'new') p(c, f ? 7 : 6, 0, 1, 1, K.y5);
}

// ---- 9 OKR thermometer ------------------------------------------------------------------------

/** One thermometer per company objective. `l0`..`l10` fill in tenths; `goal` is 100 % with a blinking star. */
function paintThermometer(c: Ctx, state: string, f: number): void {
  p(c, 9, Y + 22, 14, 5, K.w2); p(c, 9, Y + 22, 14, 1, K.w3);
  p(c, 13, Y - 22, 6, 42, K.n6); p(c, 14, Y - 21, 4, 40, K.n8); ellipse(c, 16, Y + 19, 5, 4, K.n6);
  ellipse(c, 16, Y + 19, 4, 3, K.c2); p(c, 15, Y + 18, 1, 1, K.c3);
  for (let i = 0; i <= 10; i++) p(c, i % 5 === 0 ? 9 : 10, Y + 14 - i * 3.4, i % 5 === 0 ? 3 : 2, 1, K.n4);
  const level = state === 'goal' ? 10 : Number(state.slice(1)) || 0, top = Math.round(Y + 15 - level * 3.4);
  p(c, 15, top, 2, Y + 17 - top, K.c2); p(c, 15, top, 1, Y + 17 - top, K.c3);
  const star = state === 'goal' && f === 1 ? K.y5 : K.y3;
  grid(c, 13, Y - 28, ['..#..', '#####', '.###.', '##.##'], { '#': star });
}
/** Small fireworks over the thermometer at a key result reached. 48 x 48, from the bottom middle. */
const SPARK: readonly string[] = [K.y4, K.c3, K.r2, K.g3, K.y3];
function paintFireworks(c: Ctx, _state: string, f: number): void {
  if (f < 2) { p(c, 24, 44 - f * 12, 1, 3, K.y4); p(c, 24, 47 - f * 12, 1, 1, K.y2); return; }
  const r = [0, 0, 3, 7, 11, 14, 16, 17][f];
  for (let i = 0; i < 12; i++) {
    if (f >= 6 && (i + f) % 2) continue;
    const a = i / 12 * Math.PI * 2, x = 24 + Math.round(Math.cos(a) * r), y = 20 + Math.round(Math.sin(a) * r * 0.9) + (f >= 5 ? f - 4 : 0);
    p(c, x, y, f === 2 ? 1 : 2, f === 2 ? 1 : 2, SPARK[i % SPARK.length]);
    if (f >= 3 && f <= 4) p(c, 24 + Math.round(Math.cos(a) * r * 0.6), 20 + Math.round(Math.sin(a) * r * 0.55), 1, 1, K.y5);
  }
}

// ---- 10 beetles -------------------------------------------------------------------------------

/** A round beetle, friendly, 10 x 8. Shell by look: petrol, oak, green. Two leg frames; `vanish` is a puff. */
function paintBeetle(c: Ctx, state: string, f: number, look: number): void {
  // 15 x 12, a shell with spots: it has to be seen at the foot of a desk.
  if (state === 'vanish') {
    if (f === 0) { ellipse(c, 7, 6, 4, 3, K.n7); p(c, 6, 5, 3, 2, K.n8); }
    else if (f === 1) ring(c, 7, 6, 4, K.n7, 2);
    else for (const [x, y] of [[1, 1], [12, 1], [1, 9], [12, 9]]) p(c, x, y, 2, 1, K.n7);
    return;
  }
  const shell = [K.g1, K.w2, K.p2][look % 3], light = [K.g2, K.w3, K.p3][look % 3];
  if (state === 'walk-up' || state === 'walk-down') {
    for (const y of f ? [2, 5, 8] : [3, 6, 9]) { p(c, 3, y, 1, 1, K.n1); p(c, 11, y + (f ? 1 : -1), 1, 1, K.n1); }
    ellipse(c, 7, 6, 3, 4, shell); p(c, 7, 2, 1, 8, K.n1); p(c, 5, 4, 1, 2, light); p(c, 5, 7, 1, 1, K.n1); p(c, 9, 5, 1, 1, K.n1);
    p(c, 6, state === 'walk-up' ? 0 : 10, 3, 2, K.n1);
    return;
  }
  for (const x of f ? [3, 7, 11] : [4, 8, 12]) p(c, x, 10, 1, 1, K.n1);
  for (const x of f ? [4, 8] : [3, 7]) p(c, x, 9, 1, 1, K.n1);
  ellipse(c, 6, 6, 5, 3, shell); p(c, 3, 4, 3, 1, light); p(c, 4, 6, 1, 1, K.n1); p(c, 8, 5, 1, 1, K.n1); p(c, 7, 7, 1, 1, K.n1);
  p(c, 11, 4, 3, 4, K.n1); p(c, 13, 5, 1, 1, K.n8); p(c, 13, 2, 1, 2, K.n2); p(c, 14, 1, 1, 1, K.n2);
}

// ---- 11 sprint board --------------------------------------------------------------------------

/** The sprint board: a whiteboard in three columns (to do, doing, done) and a progress bar. States by the share done. */
const SPRINT_DONE: Record<string, number> = { p0: 0, p25: 0.25, p50: 0.5, p75: 0.75, p100: 1 };
function paintSprintBoard(c: Ctx, state: string): void {
  easel(c, 64, Y + 4);
  p(c, 2, Y - 26, 60, 31, K.n5); p(c, 4, Y - 24, 56, 27, K.n8);
  for (const x of [22, 41]) p(c, x, Y - 22, 1, 20, K.n6);
  for (let i = 0; i < 3; i++) p(c, 7 + i * 19, Y - 22, 10, 1, K.n4);
  const done = SPRINT_DONE[state] ?? 0, cards = 8, inDone = Math.round(cards * done), inDoing = Math.min(cards - inDone, done === 1 ? 0 : 2);
  const hues = [K.y4, K.r3, K.p4];
  for (let i = 0; i < cards; i++) {
    const col = i < inDone ? 2 : i < inDone + inDoing ? 1 : 0, k = col === 2 ? i : col === 1 ? i - inDone : i - inDone - inDoing;
    p(c, 6 + col * 19 + (k % 2) * 8, Y - 19 + Math.floor(k / 2) * 5, 6, 4, hues[i % 3]);
  }
  p(c, 6, Y, 52, 2, K.n6); p(c, 6, Y, Math.round(52 * done), 2, K.p3);
}
/** The check mark that pops above a person who finished a task. 11 x 13: grows in, rises two pixels. */
function paintCheck(c: Ctx, _state: string, f: number): void {
  const dy = 2 - Math.max(0, f - 2);
  if (f === 0) { p(c, 4, dy + 4, 3, 3, K.p3); return; }
  const r = f === 1 ? 3 : 4;
  ellipse(c, 5, dy + 5, r, r, K.p3);
  grid(c, 2, dy + 3, r === 4 ? ['......#', '.....#.', '#...#..', '.#.#...', '..#....'] : ['.....', '....#', '#.##.', '.#...'], { '#': K.n8 });
}

// ---- 12 streak plant --------------------------------------------------------------------------

/** The plant on a desk that grows with a time-tracking streak: `s0` seed to `s5` in flower. 14 x 18. */
function paintStreakPlant(c: Ctx, state: string): void {
  const s = Number(state.slice(1)) || 0;
  p(c, 3, 12, 8, 5, K.k4); p(c, 2, 11, 10, 2, K.k3); p(c, 3, 11, 8, 1, K.w2);
  if (s === 0) { p(c, 6, 10, 2, 1, K.w1); return; }
  const h = [0, 2, 4, 6, 8, 9][s];
  p(c, 7, 11 - h, 1, h, K.p2);
  if (s >= 1) { p(c, 5, 11 - h, 2, 1, K.p3); p(c, 8, 10 - h, 2, 1, K.p3); }
  if (s >= 3) { p(c, 4, 8, 3, 2, K.p3); p(c, 8, 7, 3, 2, K.p3); }
  if (s >= 4) { p(c, 3, 5, 3, 2, K.p4); p(c, 9, 4, 3, 2, K.p4); p(c, 5, 3, 2, 2, K.p3); }
  if (s >= 5) { p(c, 6, 0, 3, 3, K.r2); p(c, 7, 1, 1, 1, K.y4); p(c, 2, 4, 2, 2, K.y3); }
}

// ---- 13 welcome balloons and birthdays --------------------------------------------------------

/** Three balloons on strings, tied to a weight: they bob in two frames. 18 x 30. No teal, no violet. */
function paintBalloons(c: Ctx, _state: string, f: number): void {
  const b: readonly [number, number, string][] = [[4, 5, K.c2], [13, 4, K.y3], [9, 1, K.r2]];
  b.forEach(([x, y, col], i) => {
    const dy = (i + f) % 2;
    for (let j = y + 6 + dy; j < 26; j++) p(c, x + Math.round((9 - x) * (j - y - 6) / (26 - y - 6)), j, 1, 1, K.n4);
    ellipse(c, x, y + 3 + dy, 3, 4, col); p(c, x - 1, y + 1 + dy, 1, 2, K.n8); p(c, x, y + 8 + dy, 1, 1, col);
  });
  p(c, 7, 26, 5, 3, K.w2); p(c, 7, 26, 5, 1, K.w3);
}
/** A cake with one candle (never a number: no year, no age), the flame in two frames. 12 x 13. */
function paintCake(c: Ctx, _state: string, f: number): void {
  // 18 x 18, as big as the other things on a desk now (desk-kits.ts).
  p(c, 0, 15, 18, 3, K.n7); p(c, 0, 17, 18, 1, K.n5);
  p(c, 2, 8, 14, 7, K.w5); p(c, 14, 8, 2, 7, K.w4); p(c, 2, 8, 14, 3, K.r3); p(c, 4, 11, 1, 1, K.r3); p(c, 9, 11, 1, 2, K.r3); p(c, 13, 11, 1, 1, K.r3); p(c, 2, 13, 14, 1, K.r2);
  p(c, 4, 7, 2, 2, K.k3); p(c, 12, 7, 2, 2, K.k3);
  p(c, 8, 3, 2, 5, K.n8); p(c, 8, 4, 2, 1, K.c2); p(c, 8, 6, 2, 1, K.c2);
  p(c, 8 + f, 0, 1, 2, K.y4); p(c, 8, 1, 2, 1, K.y3);
}
/** Bunting over a desk: pennants in plain palette colours on a string, swaying. 64 x 8. */
function paintGarland(c: Ctx, _state: string, f: number): void {
  const cols = [K.c2, K.y3, K.r2, K.g2, K.p4];
  for (let x = 0; x < 64; x++) p(c, x, 1 + Math.round(Math.sin((x / 63) * Math.PI) * 2), 1, 1, K.n4);
  for (let i = 0; i < 9; i++) {
    const x = 3 + i * 7, y = 2 + Math.round(Math.sin(((x + 2) / 63) * Math.PI) * 2), sway = (i + f) % 2;
    grid(c, x + sway * (i % 2), y, ['####', '.##.', '.#..'], { '#': cols[i % 5] });
  }
}

// ---- 14 windows and weather ------------------------------------------------------------------

export const PHASES = ['morning', 'midday', 'evening', 'night'] as const;
export type Phase = typeof PHASES[number];
export const WEATHERS = ['sun', 'clouds', 'rain', 'snow'] as const;
export type Weather = typeof WEATHERS[number];

/**
 * The time-of-day light laid over the whole office in the Day world: one flat colour with an alpha
 * (normal blend, one sprite over floor and furniture, under tags). The Evening and Plan worlds get
 * none: there the theme chose the light. Hours are local to the office (Berlin), sunrise and sunset
 * come from the stage's month table.
 */
export const DAYLIGHT: Readonly<Record<Phase, { tint: string; alpha: number }>> = {
  morning: { tint: K.y4, alpha: 0.07 },
  midday: { tint: K.n8, alpha: 0 },
  evening: { tint: K.c3, alpha: 0.1 },
  night: { tint: K.g1, alpha: 0.14 },
};
/** Weather dims the Day light too: a second, cool layer. */
export const WEATHER_TINT: Readonly<Record<Weather, { tint: string; alpha: number }>> = {
  sun: { tint: K.n8, alpha: 0 }, clouds: { tint: K.n5, alpha: 0.05 }, rain: { tint: K.g1, alpha: 0.07 }, snow: { tint: K.n8, alpha: 0.05 },
};
/** Which phase an hour (0 to 24, fractions allowed) is in, for a day with this sunrise and sunset. */
export function phaseOf(hour: number, sunrise: number, sunset: number): Phase {
  if (hour < sunrise || hour >= sunset + 0.75) return 'night';
  if (hour < sunrise + 3) return 'morning';
  if (hour >= sunset - 1.5) return 'evening';
  return 'midday';
}
const SKY: Record<Phase, readonly [string, string]> = { morning: [K.g4, K.y5], midday: [K.g3, K.g4], evening: [K.c3, K.y4], night: [K.g1, K.n2] };
/** The three panes of the steel window of an outer north wall (walls.ts), 26 x 12, by weather and phase. Drawn over the panes at `(+3, CAP_H + 3)` of each window. */
function paintWindow(c: Ctx, state: string, f: number): void {
  const [weather, phase] = state.split('-') as [Weather, Phase];
  const [sky, low] = SKY[phase] ?? SKY.midday, dark = phase === 'night';
  for (let i = 0; i < 3; i++) {
    const x = i * 9;
    p(c, x, 0, 8, 12, sky); p(c, x, 8, 8, 4, weather === 'sun' || weather === 'snow' ? low : sky);
    if (weather === 'snow') p(c, x, 10, 8, 2, K.n8);
  }
  if (weather === 'sun' && !dark) { const sx = phase === 'morning' ? 3 : phase === 'evening' ? 22 : 12, sy = phase === 'midday' ? 2 : 6; ellipse(c, sx, sy, 2, 2, phase === 'evening' ? K.c2 : K.y4); }
  if (weather === 'sun' && dark) { p(c, 13, 2, 2, 2, K.n7); p(c, 4, 4, 1, 1, K.n6); p(c, 22, 3, 1, 1, K.n6); }
  if (weather === 'clouds' || weather === 'rain') {
    const cloud = dark ? K.n3 : weather === 'rain' ? K.n5 : K.n7, dx = f;
    for (const [x, y, w] of [[1, 2, 6], [10, 4, 7], [19, 1, 6]] as const) { p(c, x + dx, y, w, 2, cloud); p(c, x + dx + 1, y - 1, w - 3, 1, cloud); }
  }
  if (weather === 'rain') for (let i = 0; i < 9; i++) p(c, ((i * 3 + f) % 8) + Math.floor(i / 3) * 9, 5 + ((i * 5 + f * 3) % 6), 1, 2, K.g2);
  if (weather === 'snow') for (let i = 0; i < 9; i++) p(c, ((i * 5 + f) % 8) + Math.floor(i / 3) * 9, (i * 4 + f * 2) % 10, 1, 1, K.n8);
  for (let i = 0; i < 3; i++) p(c, i * 9 + 8, 0, 1, 12, K.n3);
}
/** Rain over the courtyard and the quay: a 32 x 32 tile to repeat, four frames. */
function paintRain(c: Ctx, _state: string, f: number): void {
  for (let i = 0; i < 7; i++) { const x = (i * 9 + 3) % 32, y = (i * 13 + f * 8) % 32; p(c, x, y, 1, 3, K.g3); p(c, x, (y + 3) % 32, 1, 1, K.g4); }
}
/** Snow: a 32 x 32 tile to repeat, four frames, slower and drifting. */
function paintSnow(c: Ctx, _state: string, f: number): void {
  for (let i = 0; i < 6; i++) { const x = (i * 11 + 2 + (f % 2) * ((i % 2) * 2 - 1)) % 32, y = (i * 7 + f * 2) % 32; p(c, x, y, i % 3 ? 1 : 2, i % 3 ? 1 : 2, K.n8); }
}

// ---- 15 office pet ----------------------------------------------------------------------------

const COATS: Record<'cat' | 'dog', readonly [Key, Key][]> = {
  cat: [['w4', 'w3'], ['n4', 'n3'], ['n8', 'n6']],
  dog: [['w3', 'w2'], ['y4', 'w4'], ['w2', 'w1']],
};
/**
 * The office pet in 24 x 20, feet at (12, 19). Side views face right (left is the mirror), the down
 * view faces you, the up view walks away. Poses: idle (tail), walk (four leg frames), sit, sleep
 * (curled, with a small z), stretch.
 */
function paintPet(species: 'cat' | 'dog') {
  return (c: Ctx, state: string, f: number, look: number): void => {
    const [ck, dk] = COATS[species][look % 3], col = K[ck], d = K[dk], dog = species === 'dog';
    const eye = K.n1, nose = dog ? K.n1 : K.r2;
    if (state === 'walk-down' || state === 'walk-up') {
      const front = state === 'walk-down';
      for (const [x, i] of [[8, 0], [14, 1]] as const) p(c, x, 15, 2, (f + i) % 2 ? 3 : 4, d);
      ellipse(c, 12, 13, 5, 4, col);
      // Seen from behind the head sits low and the tail stands over the back; from the front, the face.
      const hy = front ? 4 : 6;
      p(c, 8, hy, 9, 7, col);
      if (dog) { p(c, 7, hy, 2, 5, d); p(c, 16, hy, 2, 5, d); } else { p(c, 8, hy - 2, 2, 2, col); p(c, 15, hy - 2, 2, 2, col); p(c, 9, hy - 1, 1, 1, d); p(c, 15, hy - 1, 1, 1, d); }
      if (!front) { p(c, 8, hy + 5, 9, 1, d); p(c, 12 + (f % 2 ? 1 : -1), 13, 2, 6, d); return; }
      p(c, 10, 7, 1, 1, eye); p(c, 14, 7, 1, 1, eye); p(c, 12, 9, 1, 1, nose);
      if (dog) p(c, 11, 10, 3, 1, d);
      return;
    }
    const head = (hx: number, hy: number, closed = false): void => {
      p(c, hx, hy, 6, 5, col);
      if (dog) { p(c, hx + 5, hy + 2, 3, 3, col); p(c, hx + 7, hy + 2, 1, 1, nose); p(c, hx, hy, 2, 4, d); }
      else { p(c, hx, hy - 2, 2, 2, col); p(c, hx + 4, hy - 2, 2, 2, col); p(c, hx + 6, hy + 3, 1, 1, nose); }
      if (closed) p(c, hx + 3, hy + 2, 2, 1, d); else p(c, hx + 4, hy + 1, 1, 2, eye);
    };
    if (state === 'sleep') {
      ellipse(c, 11, 15, 8, 4, col); p(c, 4, 17, 14, 1, d); head(14, 11, true); p(c, 3, 13, 2, 4, d);
      if (f === 1) grid(c, 19, 3, ['###', '.#.', '###'], { '#': K.n4 }); else grid(c, 18, 6, ['##', '##'], { '#': K.n5 });
      return;
    }
    if (state === 'sit') {
      ellipse(c, 11, 13, 5, 5, col); p(c, 8, 17, 7, 2, col); p(c, 13, 15, 2, 4, d); p(c, 4, 18, 8, 1, d);
      head(10, 4); return;
    }
    // Standing side view: idle, walking, stretching.
    const bow = state === 'stretch' && f < 2;
    ellipse(c, 11, bow ? 13 : 12, 7, 4, col);
    const legs = state === 'walk-right' ? [[0, 1, 0, -1], [1, 0, -1, 0], [0, -1, 0, 1], [-1, 0, 1, 0]][f] : [0, 0, 0, 0];
    [6, 9, 13, 16].forEach((x, i) => p(c, x + legs[i], 15, 2, 4, i % 2 ? d : col));
    if (bow) { p(c, 17, 17, 5 + f, 2, col); head(16 + f, 11 + f); }
    else head(16, 4 + (state === 'walk-right' && f % 2 ? 1 : 0));
    // The tail: up and curved for the cat, a short wag for the dog.
    const wag = state === 'idle' ? f : state === 'walk-right' ? f % 2 : 0;
    if (dog) { p(c, 3, 8 + wag, 2, 2, d); p(c, 2, 6 + wag * 2, 2, 2, d); }
    else { p(c, 3, 10, 2, 2, d); p(c, 2, 6, 2, 4, d); p(c, 2 + wag, 4, 2, 2, d); }
  };
}

// ---- 16 Flurfunk --------------------------------------------------------------------------------

/** The text window of the Flurfunk sign, image pixels: the stage scrolls the news there, in screen space. */
export const TICKER_WINDOW = { x: 12, y: Y - 22, w: 104, h: 12 } as const;
function paintTickerFrame(c: Ctx, state: string, f: number): void {
  // A brass-framed board on two brackets, a dark window for the scrolling line, a lamp at the left.
  p(c, 20, Y - 6, 2, 6, K.n3); p(c, 106, Y - 6, 2, 6, K.n3);
  p(c, 2, Y - 26, 124, 20, K.y2); p(c, 2, Y - 26, 124, 1, K.y3); p(c, 2, Y - 7, 124, 1, K.y1);
  p(c, TICKER_WINDOW.x - 1, TICKER_WINDOW.y - 1, TICKER_WINDOW.w + 2, TICKER_WINDOW.h + 2, K.n1);
  p(c, TICKER_WINDOW.x, TICKER_WINDOW.y, TICKER_WINDOW.w, TICKER_WINDOW.h, K.n2);
  ellipse(c, 7, Y - 16, 2, 2, state === 'new' && f === 0 ? K.e_lamp : K.y1);
  border(c, 118, Y - 20, 5, 7, 1, K.y1);
}
/** The icon of each kind of news, 9 x 9, for the ticker line and for the cards. */
export const TICKER_ICONS = ['deal', 'lead', 'campaign', 'darts', 'foosball', 'coffee', 'event', 'okr', 'bug', 'task', 'streak', 'welcome', 'birthday', 'org', 'signup'] as const;
export type TickerIcon = typeof TICKER_ICONS[number];
const ICON_ROWS: Record<TickerIcon, { rows: readonly string[]; map: Record<string, string> }> = {
  deal: { rows: ['#.......#', '#########', '#.......#', '#..ooo..#', '#.ooooo.#', '#.ooxoo.#', '#.ooooo.#', '#..ooo..#', '##.....##'], map: { '#': K.w2, o: K.y3, x: K.y4 } },
  lead: { rows: ['.........', '#########', '##.....##', '#.#...#.#', '#..#.#..#', '#...#...#', '#.......#', '#########', '.........'], map: { '#': K.n4 } },
  campaign: { rows: ['........#', '......###', '....####.', '..######.', '#######o.', '..####o..', '...##o...', '...#.....', '.........'], map: { '#': K.n6, o: K.n4 } },
  darts: { rows: ['..#####..', '.#ooooo#.', '#oo###oo#', '#o#xxx#o#', '#o#x+x#o#', '#o#xxx#o#', '#oo###oo#', '.#ooooo#.', '..#####..'], map: { '#': K.n1, o: K.s3, x: K.p3, '+': K.c2 } },
  foosball: { rows: ['..#####..', '.##ooo##.', '##o#o#o##', '#ooo#ooo#', '#o#ooo#o#', '#ooo#ooo#', '##o#o#o##', '.##ooo##.', '..#####..'], map: { '#': K.n3, o: K.n8 } },
  coffee: { rows: ['..o.o....', '.o.o.....', '.........', '#######..', '#.....###', '#.....#.#', '#.....###', '.#####...', '#######..'], map: { '#': K.w2, o: K.n5, '.': '' } },
  event: { rows: ['...oo....', '#########', '#.......#', '#.##.##.#', '#.......#', '#.##.##.#', '#.......#', '#########', '.........'], map: { '#': K.g1, o: K.c1 } },
  okr: { rows: ['...#.#...', '...#o#...', '...#o#...', '...#o#...', '...#o#...', '..#ooo#..', '.#ooooo#.', '.#ooooo#.', '..#####..'], map: { '#': K.n4, o: K.c2 } },
  bug: { rows: ['.#.....#.', '..#####..', '.#ooooo#.', '#oo#o#oo#', '.#o#o#o#.', '#oo#o#oo#', '.#ooooo#.', '..#####..', '.#.....#.'], map: { '#': K.n2, o: K.g1 } },
  task: { rows: ['..#####..', '.#ooooo#.', '#ooooooo#', '#ooooo+o#', '#o+ooo+o#', '#oo+o+oo#', '#ooo+ooo#', '.#ooooo#.', '..#####..'], map: { '#': K.p2, o: K.p3, '+': K.n8 } },
  streak: { rows: ['....##...', '...#oo#..', '..#oo#...', '.#oo#....', '.##.#.##.', '....#....', '..#####..', '..#xxx#..', '...###...'], map: { '#': K.p2, o: K.p3, x: K.k4 } },
  welcome: { rows: ['..###....', '.#ooo#...', '#ooooo#..', '#ooooo#..', '.#ooo#...', '..#o#....', '...#.....', '....#....', '...#.....'], map: { '#': K.c1, o: K.c2 } },
  org: { rows: ['....#....', '...#o#...', '...#o#...', '..#oxo#..', '..#ooo#..', '.##ooo##.', '.#.#o#.#.', '...yyy...', '....y....'], map: { '#': K.c1, o: K.n8, x: K.g2, y: K.y3 } },
  signup: { rows: ['....#....', '...###...', '.........', '...ooo...', '..ooooo..', '.ooooooo.', '.ooooooo.', '#########', '.........'], map: { '#': K.w2, o: K.y3 } },
  birthday: { rows: ['....x....', '....#....', '..#####..', '.#ooooo#.', '#xxxxxxx#', '#ooooooo#', '#ooooooo#', '#########', '.........'], map: { '#': K.w2, o: K.w5, x: K.r2 } },
};
function paintIcon(c: Ctx, state: string): void {
  const icon = ICON_ROWS[state as TickerIcon] ?? ICON_ROWS.deal;
  grid(c, 0, 0, icon.rows, icon.map);
}

// ---- 18 rocket and 19 sign-up bell ------------------------------------------------------------

/** The launch pad in the garden: a concrete disc with hazard stripes and a steel gantry on the left. Two tiles. */
function paintLaunchPad(c: Ctx, state: string, f: number): void {
  ellipse(c, 36, Y + 20, 24, 7, K.n5); ellipse(c, 36, Y + 19, 23, 6, K.n6); ellipse(c, 36, Y + 18, 14, 3, K.n7);
  for (let i = 0; i < 6; i++) p(c, 18 + i * 6, Y + 25, 3, 1, i % 2 ? K.n2 : K.y3);
  // The gantry: two rails with braces, an arm that swings away before a launch.
  p(c, 6, Y - 24, 2, 50, K.n3); p(c, 12, Y - 24, 2, 50, K.n3);
  for (let y = Y - 22; y < Y + 24; y += 6) { p(c, 8, y, 4, 1, K.n4); p(c, 8 + ((y >> 1) & 2), y + 3, 2, 1, K.n4); }
  p(c, 4, Y + 24, 12, 3, K.n2);
  const armOut = state === 'ready' || (state === 'clear' && f === 0);
  if (armOut) p(c, 14, Y - 6, 14, 2, K.n3); else p(c, 14, Y - 14, 2, 8, K.n3);
  p(c, 6, Y - 26, 8, 2, K.c2);
}
/** The rocket, 13 x 26, its base at (6, 25): white body, coral nose and fins, a round window. `ignite` lights it, `fly` is the flame in flight. */
function paintRocket(c: Ctx, state: string, f: number): void {
  const flame = state === 'ready' ? 0 : state === 'ignite' ? f + 1 : 3 + (f % 2);
  p(c, 4, 4, 5, 14, K.n8); p(c, 3, 7, 7, 11, K.n8); p(c, 8, 7, 2, 11, K.n6);
  grid(c, 3, 0, ['..#..', '.###.', '#####', '#####'], { '#': K.c2 });
  ellipse(c, 6, 9, 2, 2, K.n3); p(c, 5, 8, 2, 2, K.g3); p(c, 5, 8, 1, 1, K.g4);
  p(c, 1, 15, 2, 5, K.c1); p(c, 10, 15, 2, 5, K.c1); p(c, 3, 18, 7, 2, K.n5); p(c, 5, 13, 3, 1, K.c2);
  if (flame) {
    const len = [0, 2, 3, 5, 6][flame];
    p(c, 4, 20, 5, Math.min(2, len), K.y4); if (len > 2) p(c, 5, 22, 3, len - 2, K.y3); if (len > 4) p(c, 6, 24, 1, 2, K.c2);
    if (state === 'fly' && f % 2) p(c, 4, 22, 1, 1, K.y4);
  }
}
/** The smoke of a launch at the pad: a cloud that billows out and thins. 40 x 20, from the bottom middle. */
function paintLaunchSmoke(c: Ctx, _state: string, f: number): void {
  const spread = [4, 8, 12, 15, 17, 18][f], thin = f >= 4;
  for (let i = 0; i < 7; i++) {
    if (thin && (i + f) % 2) continue;
    const x = 20 + Math.round((i - 3) / 3 * spread), r = 2 + ((i + f) % 3), y = 16 - (i % 2) * 3 - (f >> 1);
    ellipse(c, x, y, r, Math.max(1, r - 1), i % 2 ? K.n7 : K.n8);
  }
}
/** One puff of the trail the rocket leaves, 7 x 7: drop one every 150 ms, at most six; each shrinks away. */
function paintTrailPuff(c: Ctx, _state: string, f: number): void {
  const r = 3 - f;
  if (r > 0) ellipse(c, 3, 3, r, r, f ? K.n7 : K.n8); else p(c, 3, 3, 1, 1, K.n7);
}
/** The brass bell on the reception desk, 13 x 11, its foot at (6, 10). `ding`: the knob goes down, the dome rings. */
function paintBell(c: Ctx, state: string, f: number): void {
  // 19 x 16: big enough to read on its counter at the zoom people work at.
  const down = state === 'ding' && f === 0 ? 1 : 0;
  p(c, 1, 13, 17, 3, K.w2); p(c, 1, 13, 17, 1, K.w3); p(c, 2, 15, 15, 1, K.w1);
  ellipse(c, 9, 10, 7, 4, K.y3); p(c, 2, 11, 15, 2, K.y2); p(c, 2, 12, 15, 1, K.y1); p(c, 5, 7, 3, 1, K.y4); p(c, 4, 8, 2, 1, K.y5);
  p(c, 9, 3 + down, 1, 3 - down, K.n3); p(c, 8, 1 + down, 3, 2, K.n4); p(c, 8, 1 + down, 3, 1, K.n5);
  if (state === 'ding' && f >= 1 && f <= 2) for (const s of [-1, 1]) { const x = 9 + s * (7 + f); p(c, x, 4, 1, 3, K.y4); p(c, x - s, 2, 1, 1, K.y4); }
  if (state === 'ding' && f === 1) p(c, 5, 8, 1, 1, K.y5);
}

// ---- the catalogue ----------------------------------------------------------------------------

const range = (prefix: string, n: number): Record<string, BusyState> => Object.fromEntries(Array.from({ length: n }, (_, i) => [`${prefix}${i}`, still()]));
const walks = (frames: number, ms: number): Record<string, BusyState> => ({
  'walk-right': anim(frames, ms), 'walk-left': anim(frames, ms, true, { mirrorOf: 'walk-right' }), 'walk-down': anim(frames, ms), 'walk-up': anim(frames, ms),
});
const petStates: Record<string, BusyState> = {
  idle: anim(2, 500), ...walks(4, 125), sit: still(), sleep: anim(2, 1000), stretch: anim(3, 250, false, { still: 0 }),
};
const windowStates: Record<string, BusyState> = Object.fromEntries(WEATHERS.flatMap(w => PHASES.map(ph => [`${w}-${ph}`, w === 'rain' || w === 'snow' || w === 'clouds' ? anim(2, w === 'clouds' ? 2000 : 500) : still()])));

export const BUSY = {
  gong: { ...object(1, 1), states: { idle: still(), strike: anim(5, 100, false) }, paint: paintGong },
  confetti: { w: 96, h: 64, anchor: [48, 0], layer: 'effect', states: { burst: anim(8, 100, false) }, paint: paintConfetti },
  'pipeline-board': { ...object(3, 1), states: { 'cols-4': still(), 'cols-5': still(), 'cols-6': still() }, paint: paintPipelineBoard },
  'pipeline-note': { w: 9, h: 8, anchor: [0, 0], layer: 'object', looks: STAGE_COLOURS.length, states: { rest: still(), lift: still(), won: anim(2, 500) }, paint: paintNote },
  'lead-mailbox': { ...object(1, 1), states: { empty: still(), one: still(), two: still(), many: still(), drop: anim(5, 100, false, { still: 4 }) }, paint: paintMailbox },
  'paper-plane': { w: 14, h: 11, anchor: [7, 5], layer: 'effect', states: { 'fly-right': anim(4, 125), 'fly-left': anim(4, 125, true, { mirrorOf: 'fly-right' }), land: anim(3, 150, false, { still: 2 }) }, paint: paintPlane },
  dart: { w: 10, h: 6, anchor: [9, 2], layer: 'effect', states: { fly: anim(2, 50), 'fly-left': anim(2, 50, true, { mirrorOf: 'fly' }), stuck: still() }, paint: paintDart },
  'dartboard-darts': { w: 32, h: 32 + Y, anchor: [0, Y], layer: 'effect', states: { d1: still(), d2: still(), d3: still(), thud: anim(2, 100, false) }, paint: paintBoardDarts },
  scoreboard: { ...object(1, 1), looks: 2, states: { idle: still(), update: anim(3, 150, false) }, paint: paintScoreboard },
  'foosball-score': { w: 24, h: 8, anchor: [12, 7], layer: 'effect', states: { idle: still(), goal: anim(3, 150, false, { still: 2 }) }, paint: paintFoosScore },
  'leader-crown': { w: 11, h: 8, anchor: [5, 7], layer: 'icon', states: { idle: anim(2, 500) }, paint: paintCrown },
  steam: { w: 8, h: 22, anchor: [4, 21], layer: 'effect', states: { loop: anim(3, 250), puff: anim(6, 150, false) }, paint: paintSteam },
  'coffee-jar': { w: 11, h: 13, anchor: [5, 12], layer: 'object', states: { empty: still(), low: still(), half: still(), full: still(), clink: anim(3, 100, false, { still: 2 }) }, paint: paintJar },
  'event-board': { ...object(2, 1), states: { idle: still() }, paint: paintEventBoard },
  'event-poster': { w: 15, h: 19, anchor: [0, 0], layer: 'object', looks: 4, states: { rest: still(), new: anim(2, 500) }, paint: paintPoster },
  'okr-thermometer': { ...object(1, 1), states: { ...range('l', 11), goal: anim(2, 250) }, paint: paintThermometer },
  fireworks: { w: 48, h: 48, anchor: [24, 47], layer: 'effect', states: { burst: anim(8, 100, false) }, paint: paintFireworks },
  beetle: { w: 15, h: 12, anchor: [7, 11], layer: 'creature', looks: 3, states: { ...walks(2, 250), vanish: anim(3, 100, false) }, paint: paintBeetle },
  'sprint-board': { ...object(2, 1), states: { p0: still(), p25: still(), p50: still(), p75: still(), p100: still() }, paint: paintSprintBoard },
  'check-pop': { w: 12, h: 13, anchor: [5, 12], layer: 'effect', states: { pop: anim(5, 100, false, { still: 2 }) }, paint: paintCheck },
  'streak-plant': { w: 15, h: 18, anchor: [7, 17], layer: 'object', states: range('s', 6), paint: paintStreakPlant },
  balloons: { w: 19, h: 30, anchor: [9, 29], layer: 'object', states: { bob: anim(2, 500) }, paint: paintBalloons },
  'birthday-cake': { w: 18, h: 18, anchor: [9, 17], layer: 'object', states: { flame: anim(2, 250) }, paint: paintCake },
  garland: { w: 64, h: 10, anchor: [0, 0], layer: 'effect', states: { sway: anim(2, 500) }, paint: paintGarland },
  window: { w: 26, h: 12, anchor: [0, 0], layer: 'overlay', states: windowStates, paint: paintWindow },
  rain: { w: 32, h: 32, anchor: [0, 0], layer: 'overlay', states: { fall: anim(4, 125) }, paint: paintRain },
  snow: { w: 32, h: 32, anchor: [0, 0], layer: 'overlay', states: { fall: anim(4, 500) }, paint: paintSnow },
  'pet-cat': { w: 25, h: 21, anchor: [12, 19], layer: 'creature', looks: 3, states: petStates, paint: paintPet('cat') },
  'pet-dog': { w: 25, h: 21, anchor: [12, 19], layer: 'creature', looks: 3, states: petStates, paint: paintPet('dog') },
  'launch-pad': { ...object(2, 1), states: { ready: still(), clear: anim(2, 250, false, { still: 1 }) }, paint: paintLaunchPad },
  rocket: { w: 13, h: 27, anchor: [6, 25], layer: 'object', states: { ready: still(), ignite: anim(3, 150, false, { still: 0 }), fly: anim(2, 100) }, paint: paintRocket },
  'launch-smoke': { w: 40, h: 20, anchor: [20, 19], layer: 'effect', states: { billow: anim(6, 150, false) }, paint: paintLaunchSmoke },
  'trail-puff': { w: 7, h: 7, anchor: [3, 3], layer: 'effect', states: { fade: anim(4, 150, false) }, paint: paintTrailPuff },
  'reception-bell': { w: 19, h: 16, anchor: [9, 15], layer: 'object', states: { idle: still(), ding: anim(4, 100, false) }, paint: paintBell },
  'ticker-frame': { ...object(4, 1), states: { idle: still(), new: anim(2, 250, false) }, paint: paintTickerFrame },
  'ticker-icon': { w: 10, h: 10, anchor: [0, 0], layer: 'icon', states: Object.fromEntries(TICKER_ICONS.map(i => [i, still()])), paint: paintIcon },
} satisfies Record<string, BusyArt>;

export type BusyName = keyof typeof BUSY;
export const BUSY_NAMES = Object.keys(BUSY) as BusyName[];

/** The first state of a sprite: what it shows when nothing is going on. */
export const restState = (name: BusyName): string => Object.keys(BUSY[name].states)[0];

export interface BusyOptions {
  /** Which look, for sprites that have several. */
  look?: number;
  /** The quiet palette: where nobody is. */
  quiet?: boolean;
}

/**
 * One frame of a busy sprite in a world. Painted once in Day colours, recoloured for the other
 * worlds and kept, like the furniture. A state that is not known falls back to the rest state, a
 * frame past the end to the last frame.
 */
export function busyImage(name: BusyName, state: string = restState(name), frame = 0, theme: WorldThemeName = 'day', o: BusyOptions = {}): HTMLCanvasElement {
  const art: BusyArt = BUSY[name];
  const st = art.states[state] ? state : restState(name), s = art.states[st];
  const f = Math.max(0, Math.min(s.frames - 1, Math.floor(frame))), look = art.looks ? ((o.look ?? 0) % art.looks + art.looks) % art.looks : 0;
  // Air, light and weather take the gentler Evening formula of people, so steam and snow stay light after
  // dark, and no rim. In Plan they keep their Day colours; the stage shows none of them there (06, section 2).
  const air = art.layer === 'effect' || art.layer === 'overlay';
  return themed(['busy', name, st, f, look].join(':'), theme, { quiet: o.quiet, people: air }, () => {
    if (s.mirrorOf) return mirrored(busyImage(name, s.mirrorOf, f, 'day', { look }));
    const c = canvasOf(art.w, art.h);
    art.paint(c, st, f, look);
    if (art.layer === 'object' || art.layer === 'creature' || art.layer === 'icon') outline(c);
    if (art.layer === 'object' && art.tiles) contactShadow(c, Y, 2, 2);
    return c.canvas;
  });
}

/** Every frame of a state side by side, for a sprite sheet or the art sheet. */
export function busyStrip(name: BusyName, state: string = restState(name), theme: WorldThemeName = 'day', o: BusyOptions = {}): HTMLCanvasElement {
  const art: BusyArt = BUSY[name], n = art.states[state]?.frames ?? 1, c = canvasOf(art.w * n, art.h);
  for (let f = 0; f < n; f++) c.drawImage(busyImage(name, state, f, theme, o), f * art.w, 0);
  return c.canvas;
}

/**
 * The frame of a state that is due `ms` after it started; under reduced motion its still frame.
 * Returns -1 once a state that does not loop has played out (the stage takes the sprite away or
 * goes back to the rest state).
 */
export function busyFrameAt(name: BusyName, state: string, ms: number, reducedMotion = false): number {
  const s: BusyState | undefined = (BUSY[name] as BusyArt).states[state];
  if (!s) return 0;
  if (reducedMotion || !s.ms) return s.still ?? 0;
  const f = Math.floor(ms / s.ms);
  if (s.loop) return f % s.frames;
  return f < s.frames ? f : -1;
}
