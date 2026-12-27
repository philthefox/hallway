import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  DAY, EMISSIVE_KEYS, EVENING, EVENING_FLOOR, EVENING_RIM, EVENING_WALL, KEYS, MARK, PIGMENTS, PIGMENT_KEYS, PLAN, contrast, eveningOf, eveningOfPeople, quiet, quietOf, table, toLab, worldThemeFor,
  type MarkColours, type WorldThemeName,
} from './palette.ts';

describe('the palette of the world', () => {
  it('has 53 pigments, and every table knows every key', () => {
    expect(PIGMENT_KEYS).toHaveLength(53);
    for (const t of [DAY, EVENING, PLAN, table('day', true), table('evening', true), table('plan', true)]) {
      expect(Object.keys(t).sort()).toEqual([...KEYS].sort());
      for (const k of KEYS) expect(t[k]).toMatch(/^#[0-9a-f]{6}$/);
    }
  });
  it('has no colour twice by day, so a pixel says which key it is', () => {
    expect(new Set(KEYS.map(k => DAY[k])).size).toBe(KEYS.length);
  });
  it('makes the evening by the formula: the values worked out by hand in the art direction', () => {
    expect(eveningOf('#e3d3b3')).toBe('#52514d');
    expect(eveningOf('#e2e6ed')).toBe('#4b566b');
    expect(eveningOf('#f6f7f9')).toBe('#525c6d');
    expect(eveningOf('#cd9e64')).toBe('#533e2b');
    expect(eveningOf('#a64c3b')).toBe('#501d23');
    expect(eveningOf('#1b2030')).toBe('#0d1630');
    expect(EVENING.fo2).toBe('#52514d');
    expect(EVENING.n7).toBe('#4b566b');
    expect(EVENING.w4).toBe('#533e2b');
  });
  it('authors the evening of floors and walls: floors clearly darker, wall caps two steps of value above every floor', () => {
    const floors = ['fo1', 'fo2', 'fo3', 'n6', 'n7', 'n8', 's1', 's2', 's3', 'l1', 'l2', 'bay1', 'bay2', 'bay3', 'bay4', 'cgreen', 'cviolet', 'rugB', 'rugH'] as const;
    for (const k of floors) {
      expect(toLab(EVENING_FLOOR[k])[0], k).toBeLessThan(toLab(EVENING[k])[0] - 0.08);
      expect(toLab(EVENING_WALL.n8)[0] - toLab(EVENING_FLOOR[k])[0], k).toBeGreaterThan(0.3);
      expect(contrast(EVENING_WALL.n8, EVENING_FLOOR[k]), k).toBeGreaterThanOrEqual(3);
      expect(contrast(EVENING_RIM, EVENING_FLOOR[k]), k).toBeGreaterThanOrEqual(1.7);
      expect(contrast(DAY.e_screen, EVENING_FLOOR[k]), k).toBeGreaterThanOrEqual(10);
    }
    // Wood stays warm, concrete goes cool.
    expect(toLab(EVENING_FLOOR.fo2)[2]).toBeGreaterThan(0);
    expect(toLab(EVENING_FLOOR.n7)[2]).toBeLessThan(0);
    // The clinker cap is quieter than by day, and room faces keep their hue.
    expect(toLab(EVENING_WALL.k4)[0]).toBeLessThan(toLab(EVENING_WALL.n8)[0] - 0.25);
    for (const k of ['g1', 'p2', 'v1', 'w2'] as const) expect(Math.hypot(toLab(EVENING_WALL[k])[1], toLab(EVENING_WALL[k])[2]), k).toBeGreaterThan(0.04);
    for (const k of EMISSIVE_KEYS) { expect(EVENING_FLOOR[k]).toBe(DAY[k]); expect(EVENING_WALL[k]).toBe(DAY[k]); }
  });
  it('is gentler with people', () => {
    expect(eveningOfPeople('#f6d8c0')).toBe('#c1aca0');
    expect(eveningOfPeople('#5c3826')).toBe('#664941');
  });
  it('keeps what gives light: no pigment looks the same by day, and evening and quiet leave it alone', () => {
    const pigments = new Set<string>(Object.values(PIGMENTS));
    for (const k of EMISSIVE_KEYS) {
      expect(pigments.has(DAY[k])).toBe(false);
      expect(EVENING[k]).toBe(DAY[k]);
      expect(quiet(DAY)[k]).toBe(DAY[k]);
      expect(table('evening', true)[k]).toBe(DAY[k]);
    }
  });
  it('mixes the quiet palette towards the middle grey', () => {
    expect(quietOf(DAY.n5)).toBe(DAY.n5);
    expect(quiet(DAY).w4).toBe(quietOf(DAY.w4));
    expect(contrast(quiet(DAY).w4, DAY.n5)).toBeLessThan(contrast(DAY.w4, DAY.n5));
  });
  it('keeps a lit screen the lightest thing in every world', () => {
    for (const theme of ['day', 'evening'] as const) {
      const t = table(theme);
      for (const k of PIGMENT_KEYS) expect(contrast(t.e_screen, '#000000')).toBeGreaterThanOrEqual(contrast(t[k], '#000000') - 0.6);
    }
    expect(PLAN.e_screen).toBe('#ffffff');
  });
  it('picks the world that goes with a theme of the page', () => {
    expect(worldThemeFor('light')).toBe('day');
    expect(worldThemeFor('dark')).toBe('evening');
    expect(worldThemeFor('contrast')).toBe('plan');
  });
});

describe('the token colours the marks are painted with', () => {
  const css = readFileSync(new URL('../ui/styles/tokens.css', import.meta.url), 'utf8');
  const block = (theme: string): string => { const i = css.indexOf(`[data-theme='${theme}'] {`); expect(i).toBeGreaterThan(0); return css.slice(i, css.indexOf('\n}', i)); };
  const token = (text: string, name: string): string => { const m = new RegExp(`--vo-${name}:\\s*(#[0-9a-fA-F]{6})`).exec(text); expect(m, name).not.toBeNull(); return m![1].toLowerCase(); };
  const names: Record<keyof MarkColours, string> = {
    key: 'map-mark-key', blank: 'map-mark-blank', available: 'color-presence-available', away: 'color-presence-away', dnd: 'color-presence-dnd',
    offline: 'color-presence-offline', meeting: 'color-presence-meeting', meetingFill: 'color-meeting-fill',
    doorOuter: 'map-door-frame-outer', doorInner: 'map-door-frame-inner', doorFree: 'map-door-free', doorSoon: 'map-door-soon', doorMeeting: 'map-door-meeting',
    doorLocked: 'map-door-locked', doorGlyph: 'map-door-glyph', signal: 'map-signal', signalKey: 'map-signal-key', ground: 'map-ground',
  };
  const worlds: [WorldThemeName, string][] = [['day', 'light'], ['evening', 'dark'], ['plan', 'contrast']];
  for (const [world, theme] of worlds) {
    it(`are the tokens of the ${theme} theme`, () => {
      const text = block(theme);
      for (const k of Object.keys(names) as (keyof MarkColours)[]) expect(MARK[world][k], `${world}.${k}`).toBe(token(text, names[k]));
    });
  }
});
