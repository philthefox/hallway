import { useSyncExternalStore } from 'react';

/**
 * The breakpoints of the map area, for scripts. Style sheets use container queries on the map area
 * with the same numbers (`@container map (max-width: 639px)`); scripts ask here. Nobody reads the
 * width of the window.
 *   xs: under 640, the pane is a sheet · sm: 640 to 1023, the pane lies over the map
 *   md: from 1024, the pane stands beside the map · lg: from 1440, wider pane and dock
 */
export const BP = { sheet: 640, beside: 1024, wide: 1440 } as const;
export type MapSize = 'xs' | 'sm' | 'md' | 'lg';

export function sizeOf(width: number): MapSize {
  return width < BP.sheet ? 'xs' : width < BP.beside ? 'sm' : width < BP.wide ? 'md' : 'lg';
}

/**
 * The width of the map area before it is on the page, read synchronously: the map area takes the
 * whole width of the app, so the width of the element the app is drawn into is its width. Null
 * where there is no page to read (a test).
 */
export function pageWidth(): number | null {
  if (typeof document === 'undefined' || typeof document.querySelector !== 'function') return null;
  const el = document.querySelector<HTMLElement>('main.vo-map') ?? document.querySelector<HTMLElement>('#root');
  return el && el.clientWidth > 0 ? el.clientWidth : null;
}

let width = pageWidth() ?? (typeof innerWidth === 'number' ? innerWidth : BP.beside);
let size: MapSize = sizeOf(width);
const listeners = new Set<() => void>();
let observer: ResizeObserver | null = null;
let bound: HTMLElement | null = null;

function measured(el: HTMLElement, w: number): void {
  width = w;
  const next = sizeOf(w);
  if (el.dataset.size !== next) el.dataset.size = next;
  if (next === size) return;
  size = next;
  for (const fn of [...listeners]) fn();
}

/** The map area, to be watched. Called by the shell when the area is on the page and when it goes. Also writes `data-size` on it. */
export function bindMapSize(el: HTMLElement | null): void {
  observer?.disconnect();
  observer = null;
  bound = el;
  if (!el) return;
  measured(el, el.clientWidth);
  if (typeof ResizeObserver !== 'function') return;
  observer = new ResizeObserver(entries => { const box = entries[entries.length - 1]; if (box) measured(el, box.contentRect.width); });
  observer.observe(el);
}

/**
 * The size of the map area read from the page now, for a decision that cannot wait for the first
 * report of the observer: whether the pane is docked, taken in a layout effect of the pane, which
 * runs before the shell has bound the map area (a child's effects come before its parent's ref).
 * Until then the size is a guess from the window, which in Teams is wider than the map area.
 * Binds the map area if nobody has yet; listeners hear of a change at once, before the paint.
 */
export function measureMapSize(): MapSize {
  if (bound?.isConnected) measured(bound, bound.clientWidth);
  else if (typeof document !== 'undefined') { const el = document.querySelector<HTMLElement>('main.vo-map'); if (el) bindMapSize(el); }
  return size;
}

/** The size of the map area right now, outside a component. */
export const mapSize = (): MapSize => size;
/**
 * THE definition of "narrow" for scripts: the map area is under 640 px wide, so the pane
 * is a sheet and covers the map. Not a query on the window.
 */
export const isNarrow = (): boolean => size === 'xs';
/** Its width in CSS px. */
export const mapWidth = (): number => width;

const subscribe = (fn: () => void): (() => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
/** The size of the map area. The component is drawn again when it crosses a breakpoint, not with every pixel. */
export function useMapSize(): MapSize { return useSyncExternalStore(subscribe, mapSize, mapSize); }
