import { describe, expect, it } from 'vitest';
import { ART_WEATHER, LIGHT_MAX, lightLayers, petFrameAt, windowState } from './art.ts';
import { HEARTS_MS, heartsAt, lightBetween, lightFor, petAt, petPose, phaseAt } from './model.ts';

const BERLIN = { timeZone: 'Europe/Berlin' };
/** A moment at a local hour in Berlin on a day of the year (UTC+1 in winter, +2 in summer). */
const at = (month: number, hour: number) => Date.UTC(2026, month, 15, hour - (month >= 3 && month <= 9 ? 2 : 1), 0);

describe('the phase of the day at the office', () => {
  it('follows sunrise and sunset in Berlin: a short winter day, a long summer one', () => {
    expect(phaseAt(at(0, 7), BERLIN)).toBe('night');
    expect(phaseAt(at(0, 10), BERLIN)).toBe('morning');
    expect(phaseAt(at(0, 15.5), BERLIN)).toBe('evening');
    expect(phaseAt(at(0, 18), BERLIN)).toBe('night');
    expect(phaseAt(at(5, 6), BERLIN)).toBe('morning');
    expect(phaseAt(at(5, 13), BERLIN)).toBe('midday');
    expect(phaseAt(at(5, 21), BERLIN)).toBe('evening');
  });

  it('goes by the clock of the office and the sun it sends, and by Berlin where it sends none', () => {
    expect(phaseAt(at(5, 13), { timeZone: 'Europe/Berlin' })).toBe('midday');
    // 13:00 in Berlin is 07:00 in New York.
    expect(phaseAt(at(5, 13), { timeZone: 'America/New_York', sun: { rise: 5.5, set: 20.5 } })).toBe('morning');
    // Sunset past midnight on the office clock (a zone far from the place): 23:00 is still day, 3:00 too, 10:00 night.
    const far = { timeZone: 'UTC', sun: { rise: 16.3, set: 28.3 } };
    expect(phaseAt(Date.UTC(2026, 11, 25, 23), far)).not.toBe('night');
    expect(phaseAt(Date.UTC(2026, 11, 25, 3), far)).not.toBe('night');
    expect(phaseAt(Date.UTC(2026, 11, 25, 10), far)).toBe('night');
    // The sun the office sends wins.
    expect(phaseAt(at(5, 13), { timeZone: 'Europe/Berlin', sun: { rise: 12.5, set: 20 } })).toBe('morning');
  });
});

describe('the light over the map', () => {
  it('lays the tint of the phase over the Day world only, nothing at midday', () => {
    expect([...lightFor('midday', null, 'day')]).toEqual([]);
    expect(lightFor('night', null, 'day').size).toBe(1);
    for (const theme of ['evening', 'plan'] as const) expect(lightFor('night', 'rain', theme).size).toBe(0);
  });

  it('adds the weather as a second layer, never more than 0.2 together', () => {
    expect(lightLayers('midday', 'rain')).toHaveLength(1);
    for (const phase of ['morning', 'midday', 'evening', 'night'] as const) for (const kind of ['clear', 'cloudy', 'rain', 'snow', 'fog', 'storm'] as const) {
      expect(lightLayers(phase, kind).reduce((n, l) => n + l.alpha, 0)).toBeLessThanOrEqual(LIGHT_MAX + 1e-9);
    }
  });

  it('changes in three steps over 750 ms, in one under reduced motion', () => {
    const from = new Map([['#a', 0.12]]), to = new Map([['#b', 0.06]]);
    expect(lightBetween(from, to, 0, false)).toEqual(new Map([['#a', 0.08], ['#b', 0.02]]));
    expect(lightBetween(from, to, 300, false)).toEqual(new Map([['#a', 0.04], ['#b', 0.04]]));
    expect(lightBetween(from, to, 800, false)).toEqual(to);
    expect(lightBetween(from, to, 0, true)).toEqual(to);
  });
});

describe('the weather in the art', () => {
  it('shows fog as clouds and a storm as rain, in the window state of the phase', () => {
    expect(ART_WEATHER.fog).toBe('clouds');
    expect(ART_WEATHER.storm).toBe('rain');
    expect(windowState('clear', 'evening')).toBe('sun-evening');
  });
});

describe('the pet as it is drawn', () => {
  it('walks in the direction it goes, sits with company, sleeps in the sun and in its bed', () => {
    expect(petPose({ activity: 'wander', moving: true, dir: 2 }, false)).toBe('walk-right');
    expect(petPose({ activity: 'wander', moving: false, dir: 1 }, true)).toBe('walk-left');
    expect(petPose({ activity: 'visit', moving: false, dir: 0 }, false)).toBe('sit');
    expect(petPose({ activity: 'nap', moving: false, dir: 0 }, false)).toBe('sleep');
    expect(petPose({ activity: 'bed', moving: false, dir: 0 }, false)).toBe('sleep');
    expect(petPose({ activity: 'bowl', moving: false, dir: 0 }, false)).toBe('idle');
  });

  it('keeps to its still frame under reduced motion', () => {
    expect(petFrameAt('dog', 'walk-down', 375, false)).toBe(3);
    expect(petFrameAt('dog', 'walk-down', 375, true)).toBe(0);
    expect(petFrameAt('cat', 'sleep', 1500, true)).toBe(0);
  });

  it('walks a tile a second in eight steps on the 125 ms beat, and jumps where it is far or motion is reduced', () => {
    const walk = { from: { x: 0, y: 0 }, to: { x: 32, y: 0 }, at: 1000 };
    expect(petAt(walk, 1000, false)).toEqual({ x: 0, y: 0, walking: true, beat: 0 });
    expect(petAt(walk, 1124, false)).toEqual({ x: 0, y: 0, walking: true, beat: 0 });
    expect(petAt(walk, 1125, false)).toEqual({ x: 4, y: 0, walking: true, beat: 1 });
    expect(petAt(walk, 1500, false)).toEqual({ x: 16, y: 0, walking: true, beat: 4 });
    expect(petAt(walk, 2000, false)).toMatchObject({ x: 32, y: 0, walking: false });
    expect(petAt(walk, 1100, true)).toMatchObject({ x: 32, y: 0, walking: false });
    expect(petAt({ ...walk, to: { x: 320, y: 0 } }, 1100, false)).toMatchObject({ x: 320, walking: false });
  });

  it('shows three hearts that rise in whole pixels and fade, one still heart with reduced motion, nothing after', () => {
    const early = heartsAt(100, false), late = heartsAt(1000, false);
    expect(early).toHaveLength(1);
    expect(late).toHaveLength(3);
    expect(late[0].dy).toBeLessThan(early[0].dy);
    for (const h of late) { expect(Number.isInteger(h.dx)).toBe(true); expect(Number.isInteger(h.dy)).toBe(true); }
    expect(heartsAt(500, true)).toEqual([{ dx: 0, dy: -4, alpha: 1 }]);
    expect(heartsAt(HEARTS_MS, false)).toEqual([]);
    expect(heartsAt(-1, false)).toEqual([]);
  });
});
