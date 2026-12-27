/**
 * A click on the map looks (a person, a room), a double click walks. The two are told apart here,
 * by the pointer itself rather than the browser's `dblclick`: that one never comes from a finger
 * on a canvas that keeps the touches to itself, and it comes only after both clicks have been seen
 * as single ones anyway.
 *
 * Nothing waits for a second click: the first one acts at once (it opens a room, selects a person,
 * closes what was open), and the second one, if it comes, walks on top of that. What the first
 * click opened stays open, so nothing opens and closes again in between.
 */

/** The longest pause between the two clicks of a double click, in ms: what systems set by default. */
export const DOUBLE_TAP_MS = 500;
/** How far apart the two clicks may land, in CSS px. A finger is less precise than a mouse. */
export const DOUBLE_TAP_PX = { mouse: 8, touch: 24 } as const;

export interface Tap<T> {
  /** When the button or the finger came up (`performance.now()`). */
  at: number;
  /** Where, in CSS px of the window. */
  x: number; y: number;
  touch: boolean;
  /** What the first click was on: the second one acts on that, should the map have moved in between. */
  what: T;
}

export type TapResult<T> = { count: 1 } | { count: 2; first: Tap<T> };

/** Counts the clicks of one pointer on the map. A third click is a single one again. */
export class Taps<T> {
  private first: Tap<T> | null = null;

  tap(t: Tap<T>): TapResult<T> {
    const f = this.first;
    if (f && t.at >= f.at && t.at - f.at <= DOUBLE_TAP_MS && Math.hypot(t.x - f.x, t.y - f.y) <= (f.touch || t.touch ? DOUBLE_TAP_PX.touch : DOUBLE_TAP_PX.mouse)) {
      this.first = null;
      return { count: 2, first: f };
    }
    this.first = t;
    return { count: 1 };
  }

  /** What came before does not begin a double click: the map was dragged, or a click chose something in a picker. */
  reset(): void { this.first = null; }
}

/** What a click on the map hit: a person (not the person themselves), the room the tile lies in, the tile. */
export interface MapHit { member: string | null; room: number | null; tx: number; ty: number }

/** A single click looks: a person's card, a room's details, or, on the open floor, nothing open any more. Never a step. */
export type LookAct = { kind: 'person'; id: string } | { kind: 'room'; areaId: number } | { kind: 'nothing' };
export function lookAct(h: MapHit): LookAct {
  if (h.member) return { kind: 'person', id: h.member };
  if (h.room !== null) return { kind: 'room', areaId: h.room };
  return { kind: 'nothing' };
}

/** A double click walks: up to a person, or to the tile (into the room, where the tile itself cannot be stood on: a wall, its name in the plan). */
export type WalkAct = { kind: 'person'; id: string } | { kind: 'tile'; x: number; y: number; room: number | null };
export function walkAct(h: MapHit): WalkAct {
  return h.member ? { kind: 'person', id: h.member } : { kind: 'tile', x: h.tx, y: h.ty, room: h.room };
}
