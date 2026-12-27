/**
 * THE SWITCH between the old interface and the redesign (release A), one per work package.
 *
 * While a package has not been merged, its slot of the shell holds the old components (the
 * "legacy fill" of the build plan, 3.9) and the helpers of surfaces.ts drive those. Once it is
 * merged, the same helpers drive the new components by the test ids of the build plan, 3.5, and
 * the tests written for the new components stop being skipped. No spec is edited for that.
 *
 * How a package is found to have landed: global-setup.ts builds the client and looks into the
 * built script for a test id only that package renders (MARKERS). So the switch follows what the
 * tests really run against. `E2E_LANDED` overrides it: a list of packages ("dock,pane"), "all" or
 * "none", for the integrator to try a half-merged tree or to see the old path once more.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export type Package = 'stage' | 'dock' | 'pane' | 'settings';
export const PACKAGES: readonly Package[] = ['stage', 'dock', 'pane', 'settings'];

/** What each package is in the build plan, for the reason a skipped test gives. */
export const PACKAGE_NAME: Record<Package, string> = {
  stage: 'P2 (stage, overview, first visit: lights-on and hints)',
  dock: 'P3 (dock, deck, Ich menu, toasts with actions, zoom control)',
  pane: 'P4 (pane, booking in the pane, Profil, search and palette, cluster)',
  settings: 'P5 (Einstellungen and Verwaltung as the full view, state pages)',
};

/** Test ids only the new component of a package renders. One of them in the built client is enough. */
const MARKERS: Record<Package, readonly string[]> = {
  stage: ['hint-skip', 'data-first'],
  dock: ['dock-ich', 'ich-menu', 'dock-more'],
  pane: ['cluster-people', 'cluster-rooms', 'pane-tab-people', 'people-list'],
  settings: ['full-close'],
};

/** Looks into the built client. Called by global-setup.ts, once. */
export function detectLanded(staticDir: string): Package[] {
  const dir = join(staticDir, 'assets');
  let script = '';
  try { for (const file of readdirSync(dir)) if (file.endsWith('.js')) script += readFileSync(join(dir, file), 'utf8'); } catch { return []; }
  // A test id stands in the script as a string of its own: "dock-ich", 'dock-ich' or `dock-ich`.
  return PACKAGES.filter(p => MARKERS[p].some(id => new RegExp(`["'\`]${id}["'\`]`).test(script)));
}

/** What the run is told, as the environment of the workers: the override, or what was found in the build. */
export function landedSetting(found: Package[]): string {
  const forced = process.env.E2E_LANDED?.trim();
  if (forced === undefined || forced === '') return found.join(',');
  if (forced === 'all') return PACKAGES.join(',');
  if (forced === 'none') return '';
  const asked = forced.split(',').map(s => s.trim()).filter(Boolean);
  const unknown = asked.filter(a => !(PACKAGES as readonly string[]).includes(a));
  if (unknown.length) throw new Error(`E2E_LANDED names ${unknown.join(', ')}; the packages are ${PACKAGES.join(', ')}, or "all" or "none"`);
  return asked.join(',');
}

/** Whether the new components of a package are what the tests run against. Only true inside a test (after global-setup.ts). */
export function landed(pkg: Package): boolean {
  return (process.env.VO_E2E_LANDED ?? '').split(',').includes(pkg);
}

/** The reason a test of the redesign is skipped for now. */
export const awaits = (...pkgs: Package[]): string =>
  `waits for ${pkgs.filter(p => !landed(p)).map(p => PACKAGE_NAME[p]).join(' and ')}: not merged into this tree yet`;
/** The reason a test of the old interface is skipped from then on. `by`: the test that takes its place. */
export const replaced = (pkg: Package, by: string): string =>
  `the old interface it describes went with ${PACKAGE_NAME[pkg]}; replaced by ${by}`;
