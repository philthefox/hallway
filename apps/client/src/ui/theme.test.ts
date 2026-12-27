import { afterEach, describe, expect, it, vi } from 'vitest';
import { useUi } from '../store.ts';
import { resetMotion } from './kit/motion.ts';
import { chooseTheme, currentHost, currentTheme, onTheme, resolveTheme, startTheme, themeChoice, type ThemeName } from './theme.ts';

const system = { dark: false, moreContrast: false, forcedColors: false };

describe('which theme applies', () => {
  it('follows the system in a browser: light, dark, and contrast for "more contrast"', () => {
    expect(resolveTheme({ host: 'web', ...system })).toBe('light');
    expect(resolveTheme({ host: 'web', ...system, dark: true })).toBe('dark');
    expect(resolveTheme({ host: 'web', ...system, dark: true, moreContrast: true })).toBe('contrast');
  });
  it('takes the choice of the person in a browser over the system', () => {
    expect(resolveTheme({ host: 'web', choice: 'dark', ...system })).toBe('dark');
    expect(resolveTheme({ host: 'web', choice: 'light', ...system, dark: true, moreContrast: true })).toBe('light');
    expect(resolveTheme({ host: 'web', choice: 'contrast', ...system })).toBe('contrast');
    expect(resolveTheme({ host: 'web', choice: 'system', ...system, dark: true })).toBe('dark');
  });
  it('is contrast under forced colours, whatever was chosen in the page', () => {
    expect(resolveTheme({ host: 'web', ...system, forcedColors: true })).toBe('contrast');
    expect(resolveTheme({ host: 'web', choice: 'light', ...system, forcedColors: true })).toBe('contrast');
    expect(resolveTheme({ host: 'teams', teams: null, ...system, forcedColors: true })).toBe('contrast');
  });
  it('is the theme Teams names inside Teams, and the system\'s until Teams answered', () => {
    for (const teams of ['light', 'dark', 'contrast'] as ThemeName[]) expect(resolveTheme({ host: 'teams', teams, ...system, dark: teams === 'light' })).toBe(teams);
    expect(resolveTheme({ host: 'teams', teams: null, ...system, dark: true })).toBe('dark');
    // A choice made in a browser does not reach into Teams.
    expect(resolveTheme({ host: 'teams', teams: 'light', choice: 'dark', ...system })).toBe('light');
    expect(resolveTheme({ host: 'teams', teams: null, choice: 'dark', ...system })).toBe('light');
  });
});

describe('the theme on the page', () => {
  afterEach(() => { vi.unstubAllGlobals(); resetMotion(); });
  /** A page with a root element, the system's settings and somewhere to keep things: enough for theme.ts. */
  function page(asks: Record<string, boolean> = {}) {
    const dataset: Record<string, string> = {};
    const memory = () => { const data = new Map<string, string>(); return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); } }; };
    vi.stubGlobal('document', { documentElement: { dataset } });
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: Object.entries(asks).some(([k, on]) => on && q.includes(k)), addEventListener: () => {} }));
    vi.stubGlobal('localStorage', memory());
    vi.stubGlobal('sessionStorage', memory());
    resetMotion();
    return dataset;
  }

  it('names the theme on the root element in a browser, names no host, and tells the store', () => {
    const root = page({ dark: true });
    startTheme({ inTeams: false });
    expect(root.theme).toBe('dark');
    expect(root.host).toBeUndefined();
    expect(currentTheme()).toBe('dark');
    expect(currentHost()).toBe('web');
    expect(useUi.getState()).toMatchObject({ theme: 'dark', host: 'web' });
  });
  it('switches when the person chooses, keeps the choice, and tells who listens once per change', () => {
    const root = page();
    startTheme({ inTeams: false });
    const heard: ThemeName[] = [];
    const off = onTheme(theme => heard.push(theme));
    chooseTheme('contrast');
    chooseTheme('contrast');
    expect(root.theme).toBe('contrast');
    expect(themeChoice()).toBe('contrast');
    expect(localStorage.getItem('vo.theme.choice')).toBe('contrast');
    chooseTheme('system');
    expect(root.theme).toBe('light');
    off();
    chooseTheme('dark');
    expect(heard).toEqual(['contrast', 'light']);
    expect(useUi.getState().theme).toBe('dark');
  });
  it('writes "reduced" as the motion when the system asks for less of it', () => {
    const root = page({ 'reduced-motion': true });
    startTheme({ inTeams: false });
    expect(root.motion).toBe('reduced');
  });
  it('names Teams as the host inside Teams and follows the theme Teams names, also while it changes', () => {
    const root = page({ dark: true });
    let teams: (theme: ThemeName) => void = () => {};
    startTheme({ inTeams: true, watchTeamsTheme: apply => { teams = apply; } });
    expect(root.host).toBe('teams');
    expect(root.theme).toBe('dark');
    teams('light');
    expect(root.theme).toBe('light');
    teams('contrast');
    expect(root.theme).toBe('contrast');
    expect(useUi.getState()).toMatchObject({ theme: 'contrast', host: 'teams' });
    // Kept for the next load of this tab, where Teams answers after the first paint.
    expect(sessionStorage.getItem('vo.theme')).toBe('contrast');
  });
});
