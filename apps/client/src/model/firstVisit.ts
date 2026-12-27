/**
 * The first visit, apart from the page so that it runs in a test: when it is due, in which order
 * the lights go on, which hints a person gets, when one of them is done, and where a hint is put
 * so that it covers neither the person's own name nor a lit desk (and, package P2).
 */

export type HintStep = 'move' | 'talk' | 'find';
/** A guest gets the two things a guest can do: walk, and talk. Everyone else finds people and rooms too. */
export const hintSteps = (guest: boolean): HintStep[] => (guest ? ['move', 'talk'] : ['move', 'talk', 'find']);

/**
 * Whether the first visit may start now. It waits for the lobby, for a dialog that is open and for
 * the question whether to connect Teams: those go first, and the lights follow.
 */
export function firstDue(i: { seen: boolean; waiting: boolean; dialog: boolean; teamsQuestion: boolean; noMap?: boolean }): boolean {
  return !i.seen && !i.waiting && !i.dialog && !i.teamsQuestion && !i.noMap;
}

/**
 * What becomes of a first visit that is asked for, by what there is of the map. The lights and the
 * hints are about the map: where it cannot be drawn there are none, and the visit is put off, not
 * marked as seen, so the person still gets it once when a map is there after a reload.
 *   play: the map is up · wait: it may still come up · defer: there is none, or it never came
 */
export function firstWithMap(m: { up: boolean; failed: boolean; triesLeft: number }): 'play' | 'wait' | 'defer' {
  if (m.failed) return 'defer';
  if (m.up) return 'play';
  return m.triesLeft > 0 ? 'wait' : 'defer';
}

/**
 * The order the desks come on in: across the office from the left, the person's own last, so the
 * light arrives where the camera goes next. Only people who are in.
 */
export function lightsOrder(members: readonly { id: string; online: boolean; waiting?: boolean; x: number; y: number }[], selfId: string): string[] {
  const here = members.filter(m => m.online && !m.waiting);
  return [...here].sort((a, b) => Number(a.id === selfId) - Number(b.id === selfId) || a.x - b.x || a.y - b.y || (a.id < b.id ? -1 : 1)).map(m => m.id);
}

/** What a hint watches to know that the person did what it says. */
export interface HintWatch {
  /** Where the person stood when the hint came up, and stands now. */
  from: { x: number; y: number } | null; at: { x: number; y: number } | null;
  /** In a conversation, or the deck of one is showing. */
  talking: boolean;
  /** The search was opened or typed into since the hint came up. */
  searched: boolean;
}
export function hintDone(step: HintStep, w: HintWatch): boolean {
  if (step === 'move') return !!w.from && !!w.at && (w.from.x !== w.at.x || w.from.y !== w.at.y);
  if (step === 'talk') return w.talking;
  return w.searched;
}

// ---- where a hint goes --------------------------------------------------------------------------------

export interface Box { x: number; y: number; w: number; h: number }
export type HintSide = 'above' | 'below' | 'right' | 'left' | 'free';
export interface HintPlace { x: number; y: number; side: HintSide; /** How much of what must stay visible it covers, in px². 0 wherever there was a way. */ covers: number }

const overlap = (a: Box, b: Box): number => {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
};
const within = (b: Box, bounds: Box): boolean => b.x >= bounds.x && b.y >= bounds.y && b.x + b.w <= bounds.x + bounds.w && b.y + b.h <= bounds.y + bounds.h;

/** The distance a hint keeps from what it is about. */
export const HINT_GAP = 12;

/**
 * Puts a hint of `size` next to `anchor` inside `bounds` (the clear part of the map area), all in px
 * from the origin of the map area. It tries above, below, right and left of the anchor, then the
 * same further away and along the edges of the bounds, and takes the first place that covers nothing
 * of `avoid` (the person's own name tag and figure, every lit desk). The anchor is avoided too.
 * Only where there is no such place at all does it take the one that covers least.
 */
export function placeHint(i: { size: { w: number; h: number }; anchor: Box | null; bounds: Box; avoid: readonly Box[]; gap?: number }): HintPlace {
  const { size, bounds } = i, gap = i.gap ?? HINT_GAP;
  const avoid = i.anchor ? [i.anchor, ...i.avoid] : [...i.avoid];
  const clampX = (x: number): number => Math.round(Math.max(bounds.x, Math.min(bounds.x + bounds.w - size.w, x)));
  const clampY = (y: number): number => Math.round(Math.max(bounds.y, Math.min(bounds.y + bounds.h - size.h, y)));
  const tries: { x: number; y: number; side: HintSide }[] = [];
  const a = i.anchor;
  if (a) {
    const cx = a.x + a.w / 2 - size.w / 2, cy = a.y + a.h / 2 - size.h / 2;
    for (const far of [0, 24, 56, 96, 144]) {
      tries.push({ x: clampX(cx), y: a.y - gap - far - size.h, side: 'above' }, { x: clampX(cx), y: a.y + a.h + gap + far, side: 'below' });
      tries.push({ x: a.x + a.w + gap + far, y: clampY(cy), side: 'right' }, { x: a.x - gap - far - size.w, y: clampY(cy), side: 'left' });
    }
  }
  // Anywhere along a grid of the bounds, from the bottom middle outwards: the last resort before covering something.
  const mx = bounds.x + (bounds.w - size.w) / 2, stepX = Math.max(24, size.w / 3), stepY = Math.max(24, size.h / 2);
  for (let y = bounds.y + bounds.h - size.h - gap; y >= bounds.y; y -= stepY) {
    for (let k = 0; k * stepX <= bounds.w; k++) {
      tries.push({ x: mx + k * stepX, y, side: 'free' });
      if (k) tries.push({ x: mx - k * stepX, y, side: 'free' });
    }
  }
  let best: HintPlace | null = null;
  for (const t of tries) {
    const box = { x: Math.round(t.x), y: Math.round(t.y), w: size.w, h: size.h };
    if (!within(box, bounds)) continue;
    const covers = avoid.reduce((n, r) => n + overlap(box, r), 0);
    if (covers === 0) return { x: box.x, y: box.y, side: t.side, covers: 0 };
    if (!best || covers < best.covers) best = { x: box.x, y: box.y, side: t.side, covers };
  }
  // Bounds smaller than the hint: its top left corner, so the words begin on screen.
  return best ?? { x: Math.round(bounds.x), y: Math.round(bounds.y), side: 'free', covers: avoid.reduce((n, r) => n + overlap({ x: bounds.x, y: bounds.y, w: size.w, h: size.h }, r), 0) };
}

/**
 * Where a hint stands, or null when it is not shown: a hint is next to what it is about, so
 * without a target (no map, no such control), or with a target that is not in the map area right
 * now (`area`, the whole of it: the search field stands in the chrome above the clear part), there
 * is no hint. It never falls back to a corner.
 */
export function hintPlace(i: { size: { w: number; h: number }; anchor: Box | null; bounds: Box; area: Box; avoid: readonly Box[]; gap?: number }): HintPlace | null {
  const a = i.anchor;
  if (!a || !(a.w > 0 && a.h > 0) || !(i.bounds.w > 0 && i.bounds.h > 0)) return null;
  if (overlap(a, i.area) <= 0) return null;
  return placeHint(i);
}
