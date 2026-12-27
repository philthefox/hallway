import { describe, expect, it } from 'vitest';
import { BEATS, BEAT_MS, DARK_MS, LIT_MS, lightsAt, lightsLength } from './firstOpen.ts';
import { Beats, presenceAt } from './beats.ts';

describe('the lights of the first visit', () => {
  const ids = (n: number): string[] => Array.from({ length: n }, (_, i) => `m${i}`);
  it('starts dark with every desk off', () => {
    expect(lightsAt(0, 20, { travelMs: 600 })).toEqual({ phase: 'dark', on: 0, travel: 0 });
    expect(lightsAt(DARK_MS - 1, 20, { travelMs: 600 }).on).toBe(0);
  });
  it('switches desks on beat by beat and never off again', () => {
    let last = 0;
    for (let ms = 0; ms <= lightsLength(600); ms += 10) {
      const s = lightsAt(ms, 20, { travelMs: 600 });
      expect(s.on).toBeGreaterThanOrEqual(last);
      last = s.on;
    }
    expect(lightsAt(DARK_MS, 20, { travelMs: 600 })).toMatchObject({ phase: 'beats', on: 4 });
    expect(lightsAt(DARK_MS + 5 * BEAT_MS, 20, { travelMs: 600 })).toMatchObject({ phase: 'beats', on: 20 });
  });
  it('is fully lit before the camera leaves, then travels, then is done', () => {
    const lit = DARK_MS + BEATS * BEAT_MS;
    expect(lightsAt(lit, 7, { travelMs: 600 })).toEqual({ phase: 'lit', on: 7, travel: 0 });
    expect(lightsAt(lit + LIT_MS + 300, 7, { travelMs: 600 })).toEqual({ phase: 'travel', on: 7, travel: 0.5 });
    expect(lightsAt(lightsLength(600), 7, { travelMs: 600 })).toEqual({ phase: 'done', on: 7, travel: 1 });
  });
  it('lasts under two seconds with the camera time of the tokens', () => {
    expect(lightsLength(480)).toBeLessThan(2000);
  });
  it('is no sequence with reduced motion: lit at once, and the camera stays', () => {
    expect(lightsAt(0, 9, { reduced: true, travelMs: 600 })).toEqual({ phase: 'done', on: 9, travel: 0 });
  });
  it('is done at once where the camera takes no time', () => {
    expect(lightsAt(DARK_MS + BEATS * BEAT_MS + LIT_MS, 3, { travelMs: 0 }).phase).toBe('done');
  });
});

describe('arriving and leaving, in beats of the world clock', () => {
  it('arriving: the desk goes to standby, then lit, then the figure is there', () => {
    expect(presenceAt(true, 0)).toEqual({ figure: false, desk: 1 });
    expect(presenceAt(true, 1)).toEqual({ figure: false, desk: 2 });
    expect(presenceAt(true, 2)).toEqual({ figure: true, desk: 2 });
  });
  it('leaving: the figure goes first, the desk goes to standby, then off', () => {
    expect(presenceAt(false, 0)).toEqual({ figure: false, desk: 2 });
    expect(presenceAt(false, 1)).toEqual({ figure: false, desk: 1 });
    expect(presenceAt(false, 2)).toEqual({ figure: false, desk: 0 });
  });
  it('takes the first word about a person as settled: nobody arrives when the page opens', () => {
    const b = new Beats();
    expect(b.note('a', true, 10)).toBe(false);
    expect(b.of('a', 10)).toEqual({ figure: true, desk: 2 });
    expect(b.note('z', false, 10)).toBe(false);
    expect(b.of('z', 10)).toEqual({ figure: false, desk: 0 });
    expect(b.running(10)).toBe(false);
  });
  it('plays the beats from the moment someone comes or goes', () => {
    const b = new Beats();
    b.note('a', false, 0);
    expect(b.note('a', true, 4)).toBe(true);
    expect(b.of('a', 4)).toEqual({ figure: false, desk: 1 });
    expect(b.running(5)).toBe(true);
    expect(b.of('a', 6)).toEqual({ figure: true, desk: 2 });
    expect(b.running(6)).toBe(false);
    expect(b.note('a', false, 20)).toBe(true);
    expect(b.of('a', 21)).toEqual({ figure: false, desk: 1 });
  });
  it('shows the end state at once with reduced motion', () => {
    const b = new Beats();
    b.note('a', false, 0); b.note('a', true, 4);
    expect(b.of('a', 4, true)).toEqual({ figure: true, desk: 2 });
  });
  it('forgets who is gone from the list, and knows nothing of strangers', () => {
    const b = new Beats();
    b.note('a', true, 0); b.note('b', true, 0);
    b.keep(new Set(['b']));
    expect(b.of('a', 1)).toEqual({ figure: false, desk: 0 });
    expect(b.of('b', 1).figure).toBe(true);
  });
});
