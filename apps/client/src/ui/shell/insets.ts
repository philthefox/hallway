import type { Insets } from '../../render/contract.ts';
import { BP } from './breakpoints.ts';
import { stageRef } from './stageRef.ts';

/**
 * How much of the map area chrome covers. The canvas fills the map area and never changes size:
 * the parts of the page that cover some of it say how much, and the stage centres its subject in
 * what is left. The same numbers stand on `.vo-map` as `--vo-inset-*`, for the
 * chrome that travels with an edge (the zoom next to the pane, the mode line above the dock).
 */
export type InsetSource = 'top' | 'pane' | 'sheet' | 'dock';

/** The top row of chrome: fixed. */
export const TOP_INSET = 64;
/** The air kept between the dock and what the camera centres. */
export const DOCK_AIR = 24;
/** The map that stays visible next to a pane is never narrower than this. */
export const MIN_MAP = 320;

/** What each source reported, in CSS px: the top row's height, the pane's width, the sheet's height, the dock's height. */
export type Reported = Record<InsetSource, number>;
const start = (): Reported => ({ top: TOP_INSET, pane: 0, sheet: 0, dock: 0 });
let reported = start();
let host: HTMLElement | null = null;

/** The insets that follow from what was reported: the pane covers the right, the larger of dock (with its air) and sheet the bottom. */
export function insetsOf(r: Reported): Insets {
  const px = (n: number) => (Number.isFinite(n) && n > 0 ? Math.round(n) : 0);
  return { top: px(r.top), right: px(r.pane), bottom: Math.max(r.dock > 0 ? px(r.dock) + DOCK_AIR : 0, px(r.sheet)), left: 0 };
}

/**
 * What a pane of this width reports in a map area of this width: its width when it stands beside
 * or over the map from 640 on, and nothing when the map left over would be under 320 px. Then the
 * pane takes the full width instead (`paneTakesAll`). Under 640 the pane is a sheet and reports through `sheet`.
 */
export function paneInset(mapWidth: number, paneWidth: number): number {
  return mapWidth >= BP.sheet && mapWidth - paneWidth >= MIN_MAP ? paneWidth : 0;
}
export const paneTakesAll = (mapWidth: number, paneWidth: number): boolean => mapWidth >= BP.sheet && mapWidth - paneWidth < MIN_MAP;

function apply(animate: boolean): void {
  const i = insetsOf(reported);
  stageRef.current?.setInsets(i, { animate });
  if (!host) return;
  // On the map area, and on the shell around it: the strip of the toasts stands beside the map area and centres itself in the same clear width.
  for (const el of [host, host.closest?.<HTMLElement>('.vo-shell')]) if (el) for (const side of ['top', 'right', 'bottom', 'left'] as const) el.style.setProperty(`--vo-inset-${side}`, `${i[side]}px`);
}

/** Reports how much one part covers right now; 0 when it is gone. Nothing happens when the number did not change. */
export function setInset(source: InsetSource, px: number): void {
  const value = Number.isFinite(px) && px > 0 ? px : 0;
  if (reported[source] === value) return;
  reported = { ...reported, [source]: value };
  apply(true);
}

export const currentInsets = (): Insets => insetsOf(reported);

/** The map area, for the `--vo-inset-*`. Called by the shell when the area is on the page and when it goes. */
export function bindInsets(el: HTMLElement | null): void {
  host = el;
  if (!el) reported = start(); else apply(false);
}

/** The map came up: it is told where things stand, without a glide. Called by `MapArea`. */
export function syncInsets(): void { apply(false); }
