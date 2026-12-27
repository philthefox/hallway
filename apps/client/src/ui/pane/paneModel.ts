/**
 * The pane without the page: where it stands and how wide it is, what the camera is told, which
 * tab a view belongs to, where a view was scrolled to, the heights of the sheet, and what a line
 * of a list says about its place in it. Nothing here touches the page or the office, so it runs in a test.
 */
import type { PaneView } from '../../store.ts';
import { BP } from '../shell/breakpoints.ts';

/** The least of the map that stays next to a pane. The breakpoints are those of the shell (`BP`). */
const MIN_MAP = 320;
/** The widths of the pane (the tokens `--vo-pane-width*`). */
export const PANE_W = 320, PANE_W_WIDE = 360, PANE_W_BOOKING = 440;

/**
 * Where the focus goes when the pane shows another view. `inside`: the focus is in the pane now;
 * `body`: it is on the page itself; `wasInside`: it was in the pane before the change. A view
 * changed from inside (Enter on a row, the back arrow, Escape, a submit) takes the focused element
 * away with the old view and leaves the focus on the page itself: that counts as inside, when it
 * was done with the keyboard (`byPointer`: the last input was the pointer, whose click leaves the
 * focus on the page itself, where the keys of the map act, as after a click on the dock). Whoever
 * is in the pane goes on at the name of the new view ('title'); on a button of the view switch at
 * the top the focus stays, as on a tab. Outside the pane it stays where it is ('stay'), and a
 * docked pane never takes it by itself; where the pane opens when asked for, a focus on the page
 * itself goes to the new view as before.
 */
export function paneFocusMove(at: { moved: boolean; docked: boolean; inside: boolean; body: boolean; wasInside: boolean; onSwitch: boolean; byPointer: boolean }): 'title' | 'stay' {
  if (!at.moved) return 'stay';
  const inside = at.inside || (at.body && at.wasInside && !at.byPointer);
  if (!inside && !at.body) return 'stay';
  if (at.docked && !inside) return 'stay';
  if (at.onSwitch) return 'stay';
  return 'title';
}

/** Whether the pane is docked at this size of the map area: beside the map and always there, from 1024 px (`BP.beside`). Below it opens when asked for. */
export const docksAt = (size: 'xs' | 'sm' | 'md' | 'lg'): boolean => size === 'md' || size === 'lg';

/**
 * What a button of the cluster does. Docked, the three are the view switch of the pane: the one
 * whose view is shown does nothing, another shows its view. Where the pane opens when asked for,
 * they open it and close it again.
 */
export function clusterPress(kind: 'people' | 'rooms' | 'today', at: { docked: boolean; shown: string | null }): 'open' | 'close' | null {
  if (at.shown !== kind) return 'open';
  return at.docked ? null : 'close';
}

export type PaneLayout = 'beside' | 'overlay' | 'sheet';
export type Detent = 'half' | 'full';

export interface PaneBox {
  layout: PaneLayout;
  /** The width in CSS px. In a sheet, and where the pane takes the whole width, that of the map area. */
  width: number;
  /** The pane covers the whole map area: no map next to it, so no map as picker. */
  full: boolean;
  /** What the camera is told the pane covers on the right (`setInset('pane')`). */
  inset: number;
}

/**
 * Where the pane stands in a map area of this width: beside the map from 1024, over it from 640,
 * a sheet from the bottom below. 320 wide, 360 from 1440, 440 for booking. A pane that would leave
 * less than 320 px of map takes the whole width and reports nothing to the camera.
 */
export function paneBox(mapWidth: number, view: PaneView): PaneBox {
  if (mapWidth < BP.sheet) return { layout: 'sheet', width: mapWidth, full: false, inset: 0 };
  const wanted = view.kind === 'book' ? PANE_W_BOOKING : mapWidth >= BP.wide ? PANE_W_WIDE : PANE_W;
  const layout: PaneLayout = mapWidth >= BP.beside ? 'beside' : 'overlay';
  if (mapWidth - wanted < MIN_MAP) return { layout, width: mapWidth, full: true, inset: 0 };
  return { layout, width: wanted, full: false, inset: wanted };
}

/** How high the sheet is in a map area of this height, and what the camera is told it covers: the half sheet its height, the full one nothing (the map is covered). */
export function sheetBox(mapHeight: number, detent: Detent): { height: number; inset: number } {
  const half = Math.round(mapHeight / 2);
  return detent === 'half' ? { height: half, inset: half } : { height: Math.max(half, mapHeight - 16), inset: 0 };
}

/** What a key on the handle of the sheet does: up makes it full, down makes it half, and closes it from half. */
export function detentKey(detent: Detent, key: string): Detent | 'close' | null {
  if (key === 'ArrowUp') return 'full';
  if (key === 'ArrowDown') return detent === 'full' ? 'half' : 'close';
  return null;
}

/** The tab a view stands under. Null for the views one level down, which have a way back instead. */
export const tabOf = (v: PaneView): 'people' | 'rooms' | 'today' | null => (v.kind === 'people' || v.kind === 'rooms' || v.kind === 'today' ? v.kind : null);

/** A view by a name of its own: two rooms are two views. */
export const viewKey = (v: PaneView): string => (v.kind === 'room' ? `room:${v.areaId}` : v.kind === 'busy' ? `busy:${v.what}` : v.kind === 'busyItem' ? `busyItem:${v.item.conn}:${v.item.feed}:${v.item.id}` : v.kind);

/**
 * Where each view of the pane was scrolled to. Going one level down keeps the place of the list
 * above, and coming back finds it again; opening a view anew starts at its top.
 */
export class ScrollMemory {
  private tops = new Map<string, number>();
  /** The list was scrolled. */
  keep(v: PaneView, top: number): void { this.tops.set(viewKey(v), top); }
  /**
   * The pane shows another view: where it starts. `stack` is what lies under it now. Coming back
   * (the stack got shorter) returns to the kept place; everything else starts at the top, and
   * forgets the places of views that are no longer under it.
   */
  enter(v: PaneView, stack: readonly PaneView[], before: readonly PaneView[]): number {
    const back = stack.length < before.length;
    const alive = new Set([...stack.map(viewKey), ...(back ? [viewKey(v)] : [])]);
    for (const key of [...this.tops.keys()]) if (!alive.has(key)) this.tops.delete(key);
    return back ? this.tops.get(viewKey(v)) ?? 0 : 0;
  }
  clear(): void { this.tops.clear(); }
}

/** What a line of a list says of itself: that it is one, how long the list is, and where it stands in it (counted from 1). Only the lines in view are on the page, so each has to say. */
export const lineOf = (at: number, of: number): { role: 'listitem'; 'aria-setsize': number; 'aria-posinset': number } => ({ role: 'listitem', 'aria-setsize': of, 'aria-posinset': at });
/** What a list says of itself: that it is one, and its name. */
export const listOf = (label: string): { role: 'list'; 'aria-label': string } => ({ role: 'list', 'aria-label': label });
