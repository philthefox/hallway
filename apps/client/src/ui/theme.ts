import { ui } from '../store.ts';
import { startMotion } from './kit/motion.ts';

/**
 * The colours of everything: three themes (light, dark, contrast) and two hosts (the browser,
 * Microsoft Teams). The root element always names its theme (`data-theme`), also outside Teams,
 * and names Teams as its host (`data-host="teams"`); the tokens and the world on the map follow
 * those two attributes (design/tokens.css). `data-motion` is kept by ui/kit/motion.ts.
 *
 * Inside Teams the theme is the one Teams names, also while it changes. In a browser it is the
 * person's own choice ("Darstellung" in the settings, kept in this browser), or the system's:
 * contrast for forced colours and for "more contrast", else dark or light.
 */
export type ThemeName = 'light' | 'dark' | 'contrast';
export type HostName = 'web' | 'teams';
/** What a person can choose in a browser. */
export type ThemeChoice = 'system' | ThemeName;
export const THEMES: readonly ThemeName[] = ['light', 'dark', 'contrast'];
export const THEME_CHOICES: readonly ThemeChoice[] = ['system', 'light', 'dark', 'contrast'];

const isTheme = (v: unknown): v is ThemeName => v === 'light' || v === 'dark' || v === 'contrast';

/** Which theme applies. Nothing here touches the page, so it runs in a test. */
export function resolveTheme(i: { host: HostName; teams?: ThemeName | null; choice?: ThemeChoice | null; dark: boolean; moreContrast: boolean; forcedColors: boolean }): ThemeName {
  // Inside Teams, Teams decides. Before it answered, the system's setting stands in.
  if (i.host === 'teams' && i.teams) return i.teams;
  // Colours forced by the system win over a choice made in the page: the page could not paint its own anyway.
  if (i.forcedColors) return 'contrast';
  if (i.host === 'web' && i.choice && i.choice !== 'system') return i.choice;
  if (i.moreContrast) return 'contrast';
  return i.dark ? 'dark' : 'light';
}

/** The theme of last time inside Teams (Teams answers after the first paint), and the choice made in a browser. */
const LAST_KEY = 'vo.theme', CHOICE_KEY = 'vo.theme.choice';
const QUERIES = { dark: '(prefers-color-scheme: dark)', moreContrast: '(prefers-contrast: more)', forcedColors: '(forced-colors: active)' } as const;

const state: { host: HostName; teams: ThemeName | null; choice: ThemeChoice; theme: ThemeName; started: boolean } = { host: 'web', teams: null, choice: 'system', theme: 'light', started: false };
const listeners = new Set<(theme: ThemeName) => void>();
const asks = (q: string): boolean => typeof matchMedia === 'function' && matchMedia(q).matches;
const kept = (store: 'session' | 'local', key: string): string | null => { try { return (store === 'session' ? sessionStorage : localStorage).getItem(key); } catch { return null; } };
const keep = (store: 'session' | 'local', key: string, value: string): void => { try { (store === 'session' ? sessionStorage : localStorage).setItem(key, value); } catch { /* storage is off */ } };

function apply(): void {
  const theme = resolveTheme({ host: state.host, teams: state.teams, choice: state.choice, dark: asks(QUERIES.dark), moreContrast: asks(QUERIES.moreContrast), forcedColors: asks(QUERIES.forcedColors) });
  const changed = theme !== state.theme || !state.started;
  state.theme = theme;
  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    root.dataset.theme = theme;
    if (state.host === 'teams') root.dataset.host = 'teams'; else delete root.dataset.host;
  }
  if (ui().theme !== theme || ui().host !== state.host) ui().set({ theme, host: state.host });
  if (changed && state.started) for (const fn of [...listeners]) fn(theme);
}

/**
 * Sets `data-theme`, `data-host` and `data-motion` on the root element and keeps them right from
 * then on. Called once, before the first paint. Who says whether the page runs inside Teams, and
 * how to follow its theme, is handed in (net/teamsHost.ts), so this file runs in a test.
 */
export function startTheme(env: { inTeams: boolean; watchTeamsTheme?: (apply: (theme: ThemeName) => void) => unknown } = { inTeams: false }): void {
  startMotion();
  state.host = env.inTeams ? 'teams' : 'web';
  if (env.inTeams) {
    const last = kept('session', LAST_KEY);
    if (isTheme(last)) state.teams = last;
    void env.watchTeamsTheme?.(theme => { state.teams = theme; keep('session', LAST_KEY, theme); apply(); });
  } else {
    const choice = kept('local', CHOICE_KEY);
    state.choice = isTheme(choice) ? choice : 'system';
  }
  apply();
  state.started = true;
  if (typeof matchMedia === 'function') for (const q of Object.values(QUERIES)) matchMedia(q).addEventListener('change', apply);
}

/** The theme on the page right now. */
export const currentTheme = (): ThemeName => state.theme;
export const currentHost = (): HostName => state.host;

/** Calls back whenever the theme changed (the stage repaints the world then). Returns how to stop. */
export function onTheme(fn: (theme: ThemeName) => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** What the person chose in this browser. Inside Teams there is no choice: Teams names the theme. */
export const themeChoice = (): ThemeChoice => state.choice;
export function chooseTheme(choice: ThemeChoice): void {
  state.choice = choice;
  keep('local', CHOICE_KEY, choice);
  apply();
}
