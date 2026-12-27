/**
 * Whether the person asked their system for less motion. The single source for scripts (the stage,
 * the camera, anything that eases by hand); the style sheet reads the same answer as
 * `<html data-motion="reduced">`, which this file keeps in step with the media query.
 * No setting of its own in release A.
 */
const QUERY = '(prefers-reduced-motion: reduce)';

let query: MediaQueryList | null | undefined;
const listeners = new Set<(reduced: boolean) => void>();

function mirror(reduced: boolean): void {
  if (typeof document === 'undefined') return;
  if (reduced) document.documentElement.dataset.motion = 'reduced'; else delete document.documentElement.dataset.motion;
}

/** Asks the system once and listens from then on. Safe where there is no page (a test): nothing is reduced there. */
function watch(): MediaQueryList | null {
  if (query !== undefined) return query;
  query = typeof matchMedia === 'function' ? matchMedia(QUERY) : null;
  if (query) {
    mirror(query.matches);
    query.addEventListener('change', e => { mirror(e.matches); for (const fn of [...listeners]) fn(e.matches); });
  }
  return query;
}

/** Asked whenever something is about to move: the setting can change while the page is open. */
export function reducedMotion(): boolean { return !!watch()?.matches; }

/** Calls back when the setting changes. Returns how to stop. */
export function onReducedMotion(fn: (reduced: boolean) => void): () => void {
  watch();
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** Writes `data-motion` before the first paint. Called once when the page starts (ui/theme.ts). */
export function startMotion(): void { watch(); }

/** For tests: forget what was asked, so the next call asks again. */
export function resetMotion(): void { query = undefined; listeners.clear(); }
