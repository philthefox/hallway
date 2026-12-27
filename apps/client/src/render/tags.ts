/**
 * Name tags, room names and desk names: text on the map that keeps its size on screen. All of them
 * are drawn once into one shared image, the atlas, and shown as pieces of it; there is no text
 * object per person (docs/architecture/03-rendering.md for the look). A tag is drawn again only
 * when what it says or how it looks changes.
 *
 * The first half is the book-keeping of the atlas and runs in a test. The second half draws, and
 * needs a canvas.
 */
import type { MapTokens } from './tokens.ts';

// ---- the atlas ------------------------------------------------------------------------------------

export interface Slot { x: number; y: number; w: number; h: number }

/** Rows of one height each, filled from the left: where the pieces of the atlas go. */
export class Shelves {
  private rows: { y: number; h: number; x: number }[] = [];
  private bottom = 0;
  constructor(readonly width: number, readonly height: number, readonly gap = 2) {}
  /** A place for a piece, or null when there is none left. Heights are taken in steps of 4, so pieces of about one height share a row. */
  alloc(w: number, h: number): Slot | null {
    const rh = Math.ceil(h / 4) * 4;
    if (w > this.width || rh > this.height) return null;
    let row = this.rows.find(r => r.h === rh && r.x + w <= this.width);
    if (!row) {
      if (this.bottom + rh > this.height) return null;
      row = { y: this.bottom, h: rh, x: 0 };
      this.rows.push(row);
      this.bottom += rh + this.gap;
    }
    const slot = { x: row.x, y: row.y, w, h };
    row.x += w + this.gap;
    return slot;
  }
  reset(): void { this.rows = []; this.bottom = 0; }
}

/**
 * Which piece of the atlas shows which tag. `get` answers from what is there, and has the tag drawn
 * only the first time. When the atlas is full it is emptied as a whole and `generation` goes up:
 * whoever shows a piece sees that and asks again, so what is no longer shown is gone and what is
 * still shown is drawn anew.
 */
export class TagAtlas<S> {
  generation = 1;
  /** How often a tag was drawn, and how often the atlas was emptied because it was full. */
  draws = 0; evictions = 0;
  private slots = new Map<string, Slot>();
  constructor(private shelves: Shelves, private measure: (spec: S) => { w: number; h: number }, private draw: (spec: S, slot: Slot) => void, private wipe: () => void = () => {}) {}
  get size(): number { return this.slots.size; }
  get(key: string, spec: S): Slot {
    const have = this.slots.get(key);
    if (have) return have;
    const { w, h } = this.measure(spec);
    let slot = this.shelves.alloc(w, h);
    if (!slot) {
      this.clear(); this.evictions++;
      slot = this.shelves.alloc(w, h) ?? { x: 0, y: 0, w: Math.min(w, this.shelves.width), h: Math.min(h, this.shelves.height) };
    }
    this.slots.set(key, slot);
    this.draw(spec, slot);
    this.draws++;
    return slot;
  }
  /** Empties the atlas: after a change of theme, of the pixel ratio or of the language everything is drawn anew. */
  clear(): void { this.slots.clear(); this.shelves.reset(); this.wipe(); this.generation++; }
}

// ---- the marks: 5 by 5 cells, drawn 2 px a cell (docs/architecture/03-rendering.md) -------------------------------

export const MARKS = {
  available: ['.###.', '#####', '#####', '#####', '.###.'],
  away: ['.###.', '##..#', '##..#', '##..#', '.###.'],
  dnd: ['.###.', '#####', '#...#', '#####', '.###.'],
  /** Be right back: a cup with steam over it, in the colour of away. */
  brb: ['.#.#.', '####.', '#####', '####.', '.##..'],
  /** "Bin konzentriert": headphones, in the colour of do not disturb. */
  focus: ['.###.', '#...#', '#...#', '##.##', '##.##'],
  offline: ['.###.', '#...#', '#...#', '#...#', '.###.'],
  camera: ['.....', '###.#', '#####', '###.#', '.....'],
  hand: ['#.#.#', '#.#.#', '#####', '.###.', '.###.'],
  lock: ['.###.', '.#.#.', '#####', '##.##', '#####'],
  calendar: ['#.#.#', '#####', '#...#', '#.#.#', '#####'],
  house: ['..#..', '.###.', '#####', '#.#.#', '#.#.#'],
  /** Where someone works today, from Aya: from home (a house with a door), in an office (a tower with windows), not in (a crescent moon). */
  ayaHome: ['..#..', '.###.', '#####', '##.##', '##.##'],
  ayaOffice: ['.###.', '.#.#.', '.###.', '.#.#.', '#####'],
  ayaAway: ['.###.', '##...', '##...', '##...', '.###.'],
  /** A visitor of a meeting, not a colleague: a badge. */
  visitor: ['#####', '#...#', '#.#.#', '#...#', '.###.'],
} as const;
export type MarkName = keyof typeof MARKS;

// ---- what a tag is, and how large --------------------------------------------------------------------

/**
 * person: the tag of someone else · self: the person's own · more: "+3" · room: the name of a room
 * · line: the booking that runs in a room · desk: the name at the desk of someone who is not there
 * · team: the name of a team's bay · bay: the same in the plan, small and without a plate.
 */
export type TagKind = 'person' | 'self' | 'more' | 'room' | 'line' | 'desk' | 'team' | 'bay';
export interface TagSpec {
  kind: TagKind;
  text: string;
  /** The mark in front of the text (the status of a person), and the marks after it. */
  lead?: MarkName | null;
  trail?: readonly MarkName[];
  /** A second, lighter piece of text after the marks: the state of a room as a word. */
  word?: string;
  /** The small point under a person's tag. Left out while the tag is moved up, where it would point at another tag. */
  tip?: boolean;
  /** The name of a room on two lines: what stands on the second. The marks follow it there. */
  second?: string;
  /** The name of a room set tighter, for a room narrower than its name: one step smaller, the letters a little closer, less air in the plate. */
  tight?: boolean;
}
export const tagKey = (s: TagSpec): string => `${s.kind}|${s.text}|${s.lead ?? ''}|${s.trail?.join('+') ?? ''}|${s.word ?? ''}|${s.tip ? 1 : 0}|${s.second ?? ''}|${s.tight ? 1 : 0}`;

/** Sizes in CSS px. A person's tag is 20 high with a 4 px tip; text 12 px, weight 600. */
export const TAG_H = 20, TAG_TIP = 4, MARK = 10, MARK_GAP = 4;
const LOOK: Record<TagKind, { h: number; size: number; weight: number; mono: boolean; padL: number; padR: number }> = {
  person: { h: TAG_H, size: 12, weight: 600, mono: false, padL: 6, padR: 7 },
  self: { h: TAG_H, size: 12, weight: 600, mono: false, padL: 6, padR: 7 },
  more: { h: TAG_H, size: 12, weight: 600, mono: false, padL: 5, padR: 5 },
  room: { h: 18, size: 11, weight: 600, mono: true, padL: 5, padR: 5 },
  line: { h: 16, size: 11, weight: 600, mono: false, padL: 5, padR: 5 },
  desk: { h: 16, size: 11, weight: 400, mono: true, padL: 4, padR: 4 },
  team: { h: 16, size: 11, weight: 600, mono: false, padL: 5, padR: 5 },
  bay: { h: 10, size: 9, weight: 600, mono: true, padL: 0, padR: 1 },
};
/** The tight setting of a room's name: 10 px instead of 11, the letters three quarters of a px closer, 3 px of air instead of 5. Still whole px in height. */
const TIGHT = { h: 16, size: 10, padL: 3, padR: 3, spacing: -0.75 };
type Look = (typeof LOOK)[TagKind];
const lookOf = (spec: TagSpec): Look => (spec.tight ? { ...LOOK[spec.kind], h: TIGHT.h, size: TIGHT.size, padL: TIGHT.padL, padR: TIGHT.padR } : LOOK[spec.kind]);
/** How far the second line of a name stands under the first. */
const lineStep = (l: Look): number => l.size + 1;
/** One px of nothing around every tag (the keyline of the own one lies in it), so neighbours in the atlas do not bleed. */
export const TAG_PAD = 1;

export interface TagBox { w: number; h: number; /** Where the pieces start, in CSS px from the left of the plate. */ textX: number; wordX: number; trailX: number; plateH: number }
/** The size of a tag in CSS px, from the widths of its texts. */
export function tagBox(spec: TagSpec, textW: number, wordW = 0, secondW = 0): TagBox {
  const l = lookOf(spec);
  let x = l.padL;
  if (spec.lead) x += MARK + MARK_GAP;
  const textX = x;
  if (spec.second !== undefined) {
    // Two lines: the marks stand after the second, and the plate is as wide as the wider line.
    const trailW = spec.trail?.length ? spec.trail.length * (MARK + MARK_GAP) : 0;
    const trailX = textX + Math.ceil(secondW) + (trailW ? MARK_GAP : 0);
    const plateH = l.h + lineStep(l);
    return { w: Math.max(textX + Math.ceil(textW), trailX + trailW - (trailW ? MARK_GAP : 0)) + l.padR + 2 * TAG_PAD, h: plateH + 2 * TAG_PAD, textX, wordX: 0, trailX, plateH };
  }
  x += Math.ceil(textW);
  const trailX = x + (spec.trail?.length ? MARK_GAP : 0);
  x = trailX + (spec.trail?.length ?? 0) * (MARK + MARK_GAP) - (spec.trail?.length ? MARK_GAP : 0);
  const wordX = x + (spec.word ? 6 : 0);
  x = wordX + (spec.word ? Math.ceil(wordW) : 0);
  return { w: x + l.padR + 2 * TAG_PAD, h: l.h + (spec.tip ? TAG_TIP : 0) + 2 * TAG_PAD, textX, wordX, trailX, plateH: l.h };
}

// ---- drawing (needs a canvas) -------------------------------------------------------------------------

type Ctx = CanvasRenderingContext2D;
/** A font of the canvas: weight, size in px, family. Put together, not written out, so that no word of it is mistaken for text. */
const font = (weight: number, size: number, family: string): string => [String(weight), [size, 'px'].join(''), family].join(' ');
const fontOf = (spec: TagSpec, tok: MapTokens): string => { const l = lookOf(spec); return font(l.weight, l.size, l.mono ? tok.fontMono : tok.fontSans); };
const wordFont = (spec: TagSpec, tok: MapTokens): string => font(400, lookOf(spec).size, lookOf(spec).mono ? tok.fontMono : tok.fontSans);
/** The distance between letters, where the canvas can set it (a browser that cannot measures and draws the name a little wider, and the fit is decided by what was measured). */
const space = (c: Ctx, spec: TagSpec): void => { if ('letterSpacing' in c) (c as Ctx & { letterSpacing: string }).letterSpacing = [spec.tight ? TIGHT.spacing : 0, 'px'].join(''); };

export function measureTag(c: Ctx, spec: TagSpec, tok: MapTokens): TagBox {
  c.font = fontOf(spec, tok);
  space(c, spec);
  // The last letter carries no distance to a next one.
  const wide = (text: string): number => (text ? c.measureText(text).width - (spec.tight && 'letterSpacing' in c ? TIGHT.spacing : 0) : 0);
  const textW = wide(spec.text), secondW = spec.second !== undefined ? wide(spec.second) : 0;
  let wordW = 0;
  if (spec.word) { c.font = wordFont(spec, tok); wordW = c.measureText(spec.word).width; }
  if (spec.tight) (c as Ctx & { letterSpacing?: string }).letterSpacing = [0, 'px'].join('');
  return tagBox(spec, textW, wordW, secondW);
}

/** A plate with corners cut by one step of `cut`. */
function plate(c: Ctx, x: number, y: number, w: number, h: number, cut: number, col: string): void {
  c.fillStyle = col;
  c.fillRect(x + cut, y, w - 2 * cut, h);
  c.fillRect(x, y + cut, w, h - 2 * cut);
}
function unplate(c: Ctx, x: number, y: number, w: number, h: number, cut: number): void {
  c.clearRect(x + cut, y, w - 2 * cut, h);
  c.clearRect(x, y + cut, w, h - 2 * cut);
}
function mark(c: Ctx, name: MarkName, x: number, y: number, col: string): void {
  c.fillStyle = col;
  MARKS[name].forEach((row, j) => { for (let i = 0; i < 5; i++) if (row[i] === '#') c.fillRect(x + i * 2, y + j * 2, 2, 2); });
}
const markColour = (name: MarkName, tok: MapTokens, plain: string): string =>
  name === 'available' ? tok.available.css : name === 'away' || name === 'brb' ? tok.away.css : name === 'dnd' || name === 'focus' ? tok.dnd.css : name === 'offline' ? tok.offline.css : name === 'camera' ? tok.inMeeting.css : plain;

/**
 * Draws a tag with its upper left corner at `x`, `y` of the canvas, `scale` device px to the CSS
 * px. The context is left as it was found.
 */
export function paintTag(c: Ctx, spec: TagSpec, x: number, y: number, scale: number, tok: MapTokens): void {
  const b = measureTag(c, spec, tok), l = lookOf(spec), two = spec.second !== undefined;
  const w = b.w - 2 * TAG_PAD, h = b.plateH;
  // The first line of a name on two lines, and the second.
  const line1 = two ? l.h / 2 : h / 2, line2 = l.h / 2 + lineStep(l);
  c.save();
  c.setTransform(scale, 0, 0, scale, x, y);
  c.clearRect(0, 0, b.w, b.h);
  c.translate(TAG_PAD, TAG_PAD);
  const self = spec.kind === 'self', person = self || spec.kind === 'person' || spec.kind === 'more';
  let text = tok.tagText.css, marks = tok.markKey.css;
  if (self) {
    // Filled in the colour of "you", with a light keyline all round so it holds on every floor.
    plate(c, -1, -1, w + 2, h + 2, 3, tok.selfKey.css);
    if (spec.tip) { c.fillStyle = tok.selfKey.css; c.fillRect(w / 2 - 5, h, 10, 3); c.fillRect(w / 2 - 3, h + 2, 6, 3); }
    plate(c, 0, 0, w, h, 2, tok.selfBg.css);
    if (spec.tip) { c.fillStyle = tok.selfBg.css; c.fillRect(w / 2 - 4, h, 8, 2); c.fillRect(w / 2 - 2, h + 2, 4, 2); }
    text = tok.selfText.css; marks = tok.selfText.css;
  } else if (spec.kind === 'line') {
    plate(c, 0, 0, w, h, 2, tok.meetingFill.css);
    text = tok.onMeeting.css; marks = tok.onMeeting.css;
  } else if (spec.kind === 'bay') {
    // No plate: the name lies on the rug like a mark on a plan, in the muted ink.
    text = tok.tagBorder.css;
  } else {
    // A light plate with a border of one px; the border follows the cut corners.
    const border = person || spec.kind === 'room';
    if (border) {
      plate(c, 0, 0, w, h, 2, tok.tagBorder.css);
      if (spec.tip) { c.fillStyle = tok.tagBorder.css; c.fillRect(w / 2 - 4, h, 8, 2); c.fillRect(w / 2 - 2, h + 2, 4, 2); }
      unplate(c, 1, 1, w - 2, h - 2, 2);
      plate(c, 1, 1, w - 2, h - 2, 2, tok.tagBg.css);
    } else plate(c, 0, 0, w, h, 2, tok.tagBg.css);
    if (spec.kind === 'desk') text = tok.tagBorder.css;
  }
  const my = two ? Math.round(line2 - MARK / 2) : Math.round((h - MARK) / 2);
  if (spec.lead) mark(c, spec.lead, l.padL, my, self ? marks : markColour(spec.lead, tok, marks));
  c.font = fontOf(spec, tok);
  space(c, spec);
  c.textBaseline = 'middle';
  c.fillStyle = text;
  c.fillText(spec.text, b.textX, line1 + 0.5);
  if (two) c.fillText(spec.second!, b.textX, line2 + 0.5);
  // On a room's plate a mark without a colour of its own is written in the ink of the name.
  spec.trail?.forEach((name, i) => mark(c, name, b.trailX + i * (MARK + MARK_GAP), my, self || spec.kind === 'line' ? marks : markColour(name, tok, spec.kind === 'room' ? text : marks)));
  if (spec.word) { c.font = wordFont(spec, tok); c.globalAlpha = 0.85; c.fillStyle = text; c.fillText(spec.word, b.wordX, h / 2 + 0.5); }
  c.restore();
}
