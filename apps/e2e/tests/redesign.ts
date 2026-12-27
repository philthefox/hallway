/**
 * What only the redesign has (release A), by the test ids of the build plan, 3.5. Used by the specs
 * written for it, each of which is skipped by the switch of landed.ts until its package is merged.
 * What both interfaces have in some form is in surfaces.ts.
 *
 * Hooks marked NEEDED are not in the contract yet; they are listed in P6's report for the owner.
 */
import { expect, type Locator, type Page } from '@playwright/test';
import { awaits, landed, type Package } from './landed.ts';
import { openIchMenu, openMoreMenu, pageOf, type Scope } from './surfaces.ts';

/** For `test.skip(...)`: a test of the redesign waits for these packages. */
export const needs = (...pkgs: Package[]): [() => boolean, string] => [() => !pkgs.every(landed), awaits(...pkgs)];
/** The same inside the body of a test, for one that needs a package more than its file does: `test.skip(...missing('stage'))`. */
export const missing = (...pkgs: Package[]): [boolean, string] => [!pkgs.every(landed), awaits(...pkgs)];

// ---- dock, deck, menus ----------------------------------------------------------------------------------
export const dock = (s: Scope) => s.getByTestId('dock');
/** How many controls the dock holds, as it says itself (`data-controls`). */
export const dockControls = async (s: Scope) => Number(await dock(s).getAttribute('data-controls'));
/** The conversation as the dock's upper deck. */
export const deck = (s: Scope) => s.getByTestId('conversation');
export const ich = (s: Scope) => s.getByTestId('dock-ich');
export const ichMenu = (s: Scope) => s.getByTestId('ich-menu');
export const more = (s: Scope) => s.getByTestId('dock-more');
export const moreMenu = (s: Scope) => s.getByTestId('more-menu');
export const mode = (s: Scope) => s.getByTestId('mode');
export const openIch = openIchMenu;
export const openMore = openMoreMenu;

/**
 * The filled (blue) buttons that can be seen right now. The rule of the design: at most one in any
 * state.
 * The kit's Button says its variant as `data-variant`.
 */
export async function filledButtons(s: Scope, within?: Locator): Promise<string[]> {
  const all = (within ?? s.locator('body')).locator('[data-variant="filled"]');
  const seen: string[] = [];
  for (const b of await all.all()) if (await b.isVisible()) seen.push((await b.getAttribute('data-testid')) ?? (await b.textContent())?.trim() ?? '?');
  return seen;
}

// ---- cluster, search, palette, pane ------------------------------------------------------------------------
export const cluster = (s: Scope) => s.getByTestId('cluster');
export const search = (s: Scope) => s.getByTestId('search');
export const palette = (s: Scope) => s.getByTestId('palette');
export const paletteItems = (s: Scope, kind?: 'person' | 'room' | 'command') => s.locator(`[data-testid="palette-item"]${kind ? `[data-kind="${kind}"]` : ''}`);
export const pane = (s: Scope) => s.getByTestId('pane');
export const paneView = (s: Scope) => pane(s).getAttribute('data-view');
/** How the pane lies: `beside` the map from 1024 px, as an `overlay` from 640, as a `sheet` below. */
export const paneLayout = (s: Scope) => pane(s).getAttribute('data-layout');
export const sheetHandle = (s: Scope) => s.getByTestId('sheet-handle');
export const fullSection = (s: Scope) => s.getByTestId('full').getAttribute('data-section');

// ---- booking ---------------------------------------------------------------------------------------------------
/** "Jetzt buchen · bis HH:MM": carries the real end as `data-until` (milliseconds, or an ISO time). */
export const bookNow = (within: Locator | Scope) => within.getByTestId('book-now');
export { bookPick } from './surfaces.ts';

// ---- first visit -----------------------------------------------------------------------------------------------
/** `lights`, `hints` or `done`, as the map says. */
export const firstStage = (s: Scope) => s.getByTestId('map').getAttribute('data-first');
export const hint = (s: Scope, which?: 'move' | 'talk' | 'find') => s.locator(`[data-testid="hint"]${which ? `[data-hint="${which}"]` : ''}`);
export const hintSkip = (s: Scope) => s.getByTestId('hint-skip');

// ---- the map: level of detail, and the probe -------------------------------------------------------------------
/**
 * The counters the stage keeps when the page is opened with `?probe=1`:
 * `window.__voProbe = { frames, redraws, tags }`. NEEDED FROM P2 beyond that, for what the
 * acceptance list measures: `texts` (Pixi Text objects alive, must not grow with people),
 * `self` (where the own figure is on the page, CSS px) and `world` (`day|evening|plan`).
 */
export interface Probe {
  frames: number; redraws: number; tags: number; texts?: number; self?: { x: number; y: number } | null; world?: 'day' | 'evening' | 'plan';
  /** The tile the person stands on, as the page has it (its own prediction included), and where the corner of the map lies on the page. */
  at?: { x: number; y: number; seated?: boolean; dir?: number } | null; origin?: { x: number; y: number }; zoom?: number;
  /** The name plates of the rooms that are drawn, by the id of the room's area, with where they lie on the page (CSS px). */
  plates?: { id: number; x: number; y: number; w: number; h: number }[];
  /** The marks after the name on each figure's tag, by member id (tags.ts `MARKS`). */
  marks?: Record<string, string[]>;
}
export const probe = (s: Scope): Promise<Probe | null> => s.evaluate(() => { const p = (window as unknown as { __voProbe?: Probe }).__voProbe; return p ? { ...p } : null; });
/** Redraws of the map per second over a stretch of time in which nothing is asked of it. */
export async function redrawsPerSecond(page: Page, ms = 3000): Promise<number> {
  const before = (await probe(page))!.redraws;
  await page.waitForTimeout(ms);
  return ((await probe(page))!.redraws - before) / (ms / 1000);
}

/** The middle of what the chrome leaves free of the map: the insets are on the map area as `--vo-inset-*`. */
export async function clearCentre(s: Scope): Promise<{ x: number; y: number }> {
  return s.getByTestId('map').evaluate(el => {
    const box = el.getBoundingClientRect(), style = getComputedStyle(el);
    const inset = (side: string) => parseFloat(style.getPropertyValue(`--vo-inset-${side}`)) || 0;
    const left = box.left + inset('left'), right = box.right - inset('right'), top = box.top + inset('top'), bottom = box.bottom - inset('bottom');
    return { x: (left + right) / 2, y: (top + bottom) / 2 };
  });
}

/** Every control a person can press in the map area at rest: what the acceptance list counts (at most 11 at 1280 px). */
export async function controlsAtRest(s: Scope): Promise<{ dock: number; search: number; cluster: number; zoom: number; total: number }> {
  const count = async (within: Locator) => { let n = 0; for (const b of await within.getByRole('button').all()) if (await b.isVisible()) n++; return n; };
  const d = await dockControls(s), q = await search(s).isVisible() ? 1 : 0, c = await count(cluster(s)), z = await count(s.getByTestId('zoom'));
  return { dock: d, search: q, cluster: c, zoom: z, total: d + q + c + z };
}

export { pageOf };
