/**
 * The decisions of the stage that need no canvas, apart from it so that they run in a test: how the
 * opening goes from the dark plan to its end, where a zoom by hand comes to rest, what a figure
 * that moved makes the map do again, what a beat of the world clock draws, what a change of theme
 * rebuilds, how large the atlas of the tags is, and what happens when the graphics context is lost.
 */
import { settleZoom } from '../input/zoom.ts';
import type { WorldThemeName } from './contract.ts';

// ---- the opening ------------------------------------------------------------------------------------

/**
 * Where the opening stands. `armed`: the dark plan is up; `started`: its sequence runs; `cut`: the
 * person ended the dark plan (a key, a click, another view) before the sequence had begun.
 */
export interface OpeningState { armed: boolean; started: boolean; cut: boolean }
export const NO_OPENING: OpeningState = { armed: false, started: false, cut: false };
/**
 * arm: the map comes up dark · play: the sequence is asked for · cut: the person ends it · end: it
 * ran to its end · expire: the dark plan waited and nobody began the sequence · replay: the first
 * visit is asked for again, or is over.
 */
export type OpeningEvent = 'arm' | 'play' | 'cut' | 'end' | 'expire' | 'replay';
export interface OpeningStep {
  state: OpeningState;
  /** `play` only: the sequence begins now. False when it was cut on the dark plan a moment ago: it ends once, and nothing plays after it. */
  plays: boolean;
  /** There was an opening on the map, and it is gone now. */
  ended: boolean;
}
export function openingStep(s: OpeningState, e: OpeningEvent): OpeningStep {
  switch (e) {
    case 'arm': return { state: { armed: true, started: false, cut: false }, plays: false, ended: false };
    case 'play':
      // A cut is told once: to whoever comes to begin the sequence that was cut.
      if (!s.armed && s.cut) return { state: { ...NO_OPENING }, plays: false, ended: false };
      return { state: { armed: true, started: true, cut: false }, plays: true, ended: false };
    case 'cut': return s.armed ? { state: { armed: false, started: false, cut: !s.started }, plays: false, ended: true } : { state: s, plays: false, ended: false };
    case 'end':
    case 'expire': return { state: { ...NO_OPENING }, plays: false, ended: s.armed };
    // What was cut in an earlier first visit says nothing about this one.
    case 'replay': return { state: { ...s, cut: false }, plays: false, ended: false };
  }
}

// ---- the two views ----------------------------------------------------------------------------------

export type ViewMode = 'over' | 'near';
/**
 * Where a zoom set by hand comes to rest (`settleZoom`), as the stage needs it: the view it is
 * then in, the zoom, and whether it came into the overview just now (the plan is then centred).
 */
export function settleView(zoom: number, overZoom: number, dpr: number, from: number, mode: ViewMode): { mode: ViewMode; zoom: number; entered: boolean } {
  const to = settleZoom(zoom, overZoom, dpr, from);
  return to.level === 'overview' ? { mode: 'over', zoom: overZoom, entered: mode !== 'over' } : { mode: 'near', zoom: to.zoom, entered: false };
}

// ---- what has to be done again ------------------------------------------------------------------------

/** Whether a point of the screen is in the window, or within `mx`, `my` of it. */
export const nearScreen = (x: number, y: number, w: number, h: number, mx: number, my: number): boolean => x > -mx && x < w + mx && y > -my && y < h + my;

/**
 * What a figure that moved makes the map do again. One that is out of sight and carries no signal
 * (the outline of a conversation, the brackets of a selection) costs nothing: nothing is drawn.
 * One in sight is drawn and moves its tag; only one that carries a signal moves the signals.
 */
export function moverDirt(m: { onScreen: boolean; marked: boolean }): { draw: boolean; hud: boolean; overlay: boolean } {
  return { draw: m.onScreen || m.marked, hud: m.onScreen, overlay: m.marked };
}

/**
 * Whether a beat of the world clock changes the picture by itself: only while the dashes of the
 * person's own open conversation walk. Everything else the clock drives (a lamp coming on, the
 * state of a room) is looked at on the beat and drawn when it changed.
 */
export function beatDraws(s: { dashes: boolean; frozen: boolean; still: boolean }): boolean { return s.dashes && !s.frozen && !s.still; }

/** What a change of theme rebuilds: the static world only when it is another world and there is one. The tags always, their colours are the theme's. */
export function themeWork(was: WorldThemeName, now: WorldThemeName, built: boolean): { statics: boolean; tags: true } {
  return { statics: built && was !== now, tags: true };
}

/**
 * The side of the atlas of the tags, in device px. A tag takes the square of the pixel ratio in
 * area, so a screen of ratio 3 gets four times the atlas of one of ratio 2 instead of filling it
 * and emptying it over and over.
 */
export const atlasSize = (dpr: number): number => (dpr > 2 ? 4096 : 2048);
/** How often the labels are laid out in one frame at most: once more when the atlas was emptied during the first pass. */
export const LAYOUT_PASSES = 2;

// ---- a lost graphics context ----------------------------------------------------------------------------

/** How long a lost context is waited for, in time the page is visible, before this map is given up. */
export const CONTEXT_WAIT_MS = 4000;
/**
 * A graphics context that was lost (the driver reset, the laptop slept, the tab was in the
 * background too long): the browser may give it back. If it does in time the map is built again,
 * if not it has failed. Only time in which the page is visible counts: a hidden tab gets nothing
 * back, and a context that returns when the person does is in time however long they were away.
 */
export class ContextWatch {
  lost = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  /** What is left of the wait, and since when it runs (0: it stands still, the page is hidden). */
  private left = 0;
  private since = 0;
  private shown = true;
  constructor(private on: { restore: () => void; fail: () => void }, private wait = CONTEXT_WAIT_MS, private now: () => number = () => Date.now()) {}
  lose(): void {
    this.lost = true;
    this.left = this.wait;
    this.run();
  }
  restore(): void {
    if (!this.lost) return;
    this.stop();
    this.on.restore();
  }
  /** The page was hidden or shown again (page visibility). Told at the start too, when the map comes up in a hidden tab. */
  visible(shown: boolean): void {
    if (shown === this.shown) return;
    this.shown = shown;
    if (!this.lost || this.left <= 0) return;
    if (shown) { this.run(); return; }
    if (this.timer !== null) { clearTimeout(this.timer); this.timer = null; this.left = Math.max(1, this.left - (this.now() - this.since)); }
  }
  stop(): void { this.lost = false; this.left = 0; this.halt(); }
  private halt(): void { if (this.timer !== null) { clearTimeout(this.timer); this.timer = null; } }
  private run(): void {
    this.halt();
    if (!this.shown) return;
    this.since = this.now();
    this.timer = setTimeout(() => { this.timer = null; this.left = 0; if (this.lost) this.on.fail(); }, this.left);
  }
}

/**
 * What follows when a map has lost its graphics context for good: a fresh map is tried in its
 * place, once (a new canvas gets a new context where the old one is beyond repair), and only when
 * that one is lost too, or does not come up, the office goes on as a list.
 */
export class MapRetries {
  private used = 0;
  constructor(private max = 1) {}
  next(): 'fresh' | 'list' { if (this.used >= this.max) return 'list'; this.used++; return 'fresh'; }
}

/**
 * What a figure that looks different now (another outfit, away, another frame of its walk) makes
 * the map do again. In sight it is drawn; in the plan its picture is the pawn, which is made with
 * the labels, so those are laid out again.
 */
export function figureDirt(f: { onScreen: boolean; overview: boolean }): { draw: boolean; hud: boolean } {
  return { draw: f.onScreen, hud: f.onScreen && f.overview };
}
