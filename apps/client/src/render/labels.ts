/**
 * Name labels of people who stand close would lie on top of each other: the neighbour's plate cuts
 * the name off and can hide the mark of a meeting. This decides which labels move up to make room.
 * Nothing here touches the stage, so it runs in a test.
 */

/** A label in pixels of the screen: the middle of its plate, and how wide the plate is. */
export interface LabelBox { x: number; y: number; w: number }

/** The height of a plate, and the room kept between two of them. */
export const LABEL_H = 20, LABEL_GAP = 2;
/** How far one step up is: a plate and the room above it. */
export const LABEL_STEP = LABEL_H + LABEL_GAP;
/** A label moves up at most this many steps. In a crowd denser than that, labels overlap again. */
export const LABEL_MAX_STEPS = 4;

/** Something on the map a name label must not cover: the name of a room with its marks. In pixels of the screen, from its left upper corner. */
export interface Obstacle { x: number; y: number; w: number; h: number }

/** How wide a column is that the labels are sorted into, in pixels of the screen: about a label. */
const COLUMN = 128;
/** The columns, kept between calls so that placing the labels makes no garbage. */
const columns: number[][] = [];

/**
 * How many steps each label moves up so that none covers another, nor the name of a room
 * (`obstacles`). The boxes come in order of who goes first: a label is only ever moved out of the
 * way of the ones before it, so the first (the person's own) stays above its avatar unless a room's
 * name is there. The order must not change from frame to frame, or labels would swap places while
 * nobody moves.
 *
 * A label is compared only with the labels near it: each one placed is put into a column of the
 * map, and the next looks into the few columns it could touch. Comparing everyone with everyone
 * grows with the square of the people; this grows with the people and how close they stand.
 */
export function stackLabels(boxes: readonly LabelBox[], steps: number[] = [], obstacles: readonly Obstacle[] = []): number[] {
  const n = boxes.length;
  steps.length = n;
  const reach = LABEL_MAX_STEPS * LABEL_STEP + LABEL_H + LABEL_GAP;
  let left = Infinity, right = -Infinity, widest = 0;
  for (let i = 0; i < n; i++) { const b = boxes[i]; if (b.x < left) left = b.x; if (b.x > right) right = b.x; if (b.w > widest) widest = b.w; }
  const count = n ? Math.floor((right - left) / COLUMN) + 1 : 0;
  for (let c = 0; c < count; c++) { const col = columns[c] ??= []; col.length = 0; }
  // Everyone within a few columns (a crowd in one spot): the columns would not narrow anything down, so each is compared with all before it.
  const crowd = count <= 4;
  const near: number[] = [], inWay: Obstacle[] = [];
  for (let i = 0; i < n; i++) {
    const b = boxes[i];
    steps[i] = 0;
    near.length = 0; inWay.length = 0;
    // The ones before it that stand in its column or the next, and not further up or down than a label can move.
    const half = (b.w + widest) / 2 + LABEL_GAP;
    const c0 = Math.max(0, Math.floor((b.x - half - left) / COLUMN)), c1 = Math.min(count - 1, Math.floor((b.x + half - left) / COLUMN));
    if (crowd) {
      for (let j = 0; j < i; j++) {
        const p = boxes[j];
        if (Math.abs(p.x - b.x) * 2 < p.w + b.w + 2 * LABEL_GAP && Math.abs(p.y - b.y) < reach) near.push(j);
      }
    } else for (let c = c0; c <= c1; c++) {
      const col = columns[c];
      for (let k = 0; k < col.length; k++) {
        const j = col[k], p = boxes[j];
        if (Math.abs(p.x - b.x) * 2 < p.w + b.w + 2 * LABEL_GAP && Math.abs(p.y - b.y) < reach) near.push(j);
      }
    }
    for (let k = 0; k < obstacles.length; k++) {
      const o = obstacles[k];
      if (Math.abs(o.x + o.w / 2 - b.x) * 2 < o.w + b.w + 2 * LABEL_GAP && o.y < b.y + LABEL_H && o.y + o.h > b.y - reach) inWay.push(o);
    }
    if (near.length || inWay.length) {
      for (let step = 0; step <= LABEL_MAX_STEPS; step++) {
        const y = b.y - step * LABEL_STEP;
        let free = true;
        for (let k = 0; free && k < near.length; k++) {
          const j = near[k];
          if (Math.abs(boxes[j].y - steps[j] * LABEL_STEP - y) < LABEL_H + LABEL_GAP) free = false;
        }
        for (let k = 0; free && k < inWay.length; k++) {
          const o = inWay[k];
          if (Math.abs(o.y + o.h / 2 - y) * 2 < o.h + LABEL_H + 2 * LABEL_GAP) free = false;
        }
        if (free) { steps[i] = step; break; }
      }
    }
    if (!crowd) columns[Math.floor((b.x - left) / COLUMN)].push(i);
  }
  return steps;
}

/**
 * The labels of one map from frame to frame. Placing them is only done again when something that
 * decides it changed: a label moved or got another width, one came or went, or the names of the
 * rooms did. While everyone stands still, a frame costs a comparison a label and nothing else.
 */
export class LabelStack {
  readonly boxes: LabelBox[] = [];
  readonly steps: number[] = [];
  /** How often the labels were placed anew. */
  runs = 0;
  private obstacles: readonly Obstacle[] = [];
  private dirty = true;
  /** The label at a place in the order, where it is now. */
  set(i: number, x: number, y: number, w: number): void {
    const b = this.boxes[i] ??= { x: NaN, y: NaN, w: NaN };
    if (b.x !== x || b.y !== y || b.w !== w) { b.x = x; b.y = y; b.w = w; this.dirty = true; }
  }
  /** The names of the rooms, where they are on screen now. Only other ones than before place the labels again. */
  avoid(obstacles: readonly Obstacle[]): void {
    const was = this.obstacles;
    if (was.length === obstacles.length && was.every((o, i) => { const n = obstacles[i]; return o.x === n.x && o.y === n.y && o.w === n.w && o.h === n.h; })) return;
    // A copy: the caller fills the same list anew every time.
    this.obstacles = obstacles.map(o => ({ x: o.x, y: o.y, w: o.w, h: o.h }));
    this.dirty = true;
  }
  /** After every label of the frame was set: places them if need be. Says whether it did. */
  place(count: number): boolean {
    if (this.boxes.length !== count) { this.boxes.length = count; this.dirty = true; }
    if (!this.dirty) return false;
    this.dirty = false;
    this.runs++;
    stackLabels(this.boxes, this.steps, this.obstacles);
    return true;
  }
}

// ---- tags that would cover each other become one ------------------------------------

/** How much of the narrower tag another may cover before the two are folded into one. */
export const FOLD_SHARE = 1 / 3;
/**
 * Folds tags that lie on top of each other: where two overlap by more than a third of the narrower
 * one, the later one disappears into the earlier, which then says "+n". Tags that are kept (the
 * person's own, their conversation's, whoever is pointed at or selected) never disappear, and go
 * first so that others fold into them. Less overlap than that is left to the stack, which pushes
 * tags apart. `lead[i]` is the tag `i` went into (itself while it shows), `more[i]` how many went into `i`.
 */
export function collapseLabels(boxes: readonly LabelBox[], keep: readonly boolean[]): { lead: number[]; more: number[] } {
  const n = boxes.length, lead: number[] = new Array(n), more: number[] = new Array(n).fill(0), shown: number[] = [];
  const covers = (a: LabelBox, b: LabelBox): boolean => {
    if (Math.abs(a.y - b.y) >= LABEL_H) return false;
    const over = Math.min(a.x + a.w / 2, b.x + b.w / 2) - Math.max(a.x - a.w / 2, b.x - b.w / 2);
    return over > Math.min(a.w, b.w) * FOLD_SHARE;
  };
  for (let i = 0; i < n; i++) if (keep[i]) { lead[i] = i; shown.push(i); }
  for (let i = 0; i < n; i++) {
    if (keep[i]) continue;
    let into = -1;
    for (const j of shown) if (covers(boxes[i], boxes[j])) { into = j; break; }
    if (into < 0) { lead[i] = i; shown.push(i); } else { lead[i] = into; more[into]++; }
  }
  return { lead, more };
}
