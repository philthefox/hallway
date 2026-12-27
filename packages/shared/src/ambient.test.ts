import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  cleanPetName, compileFloor, sunTimes, zoneOffset, indoors, isTimeZone, isWalkable, officeHour, petSpots, metSymbolOf, metWeatherOf, isDaylight, windowTiles,
  type Layout,
} from './index.ts';

describe('day and night at the office', () => {
  it('is the office clock between sunrise and sunset there, also where they wrap past midnight on that clock', () => {
    // Berlin in December: day at noon, night at 20:00.
    expect(isDaylight(Date.UTC(2026, 11, 25, 11), 52.52, 13.41, 'Europe/Berlin')).toBe(true);
    expect(isDaylight(Date.UTC(2026, 11, 25, 19), 52.52, 13.41, 'Europe/Berlin')).toBe(false);
    // On the equator at 170° west, kept on UTC: the sun is up from about 5:20 to 17:20 local, 16:20 to 4:20 on the UTC clock.
    expect(isDaylight(Date.UTC(2026, 11, 25, 23), 0, -170, 'UTC')).toBe(true);
    expect(isDaylight(Date.UTC(2026, 11, 25, 2), 0, -170, 'UTC')).toBe(true);
    expect(isDaylight(Date.UTC(2026, 11, 25, 10), 0, -170, 'UTC')).toBe(false);
    // Polar night and midnight sun.
    expect(isDaylight(Date.UTC(2026, 11, 21, 12), 78, 15, 'UTC')).toBe(false);
    expect(isDaylight(Date.UTC(2026, 5, 21, 0), 78, 15, 'UTC')).toBe(true);
  });
});

describe('the weather of MET Norway', () => {
  it('maps the symbols onto the six kinds the office shows, with day and night where the symbol says it', () => {
    const cases: [string, string, boolean | undefined][] = [
      ['clearsky_day', 'clear', true], ['fair_night', 'clear', false], ['partlycloudy_polartwilight', 'cloudy', true], ['cloudy', 'cloudy', undefined],
      ['fog', 'fog', undefined], ['lightrain', 'rain', undefined], ['heavyrainshowers_day', 'rain', true], ['sleet', 'rain', undefined],
      ['snow', 'snow', undefined], ['lightsnowshowers_night', 'snow', false], ['rainandthunder', 'storm', undefined], ['heavysnowshowersandthunder_day', 'storm', true],
    ];
    for (const [code, kind, isDay] of cases) expect(metSymbolOf(code), code).toEqual(isDay === undefined ? { kind, isDay: undefined } : { kind, isDay });
    for (const code of ['unicorns', '', 3, null, 'CLEARSKY_DAY', 'x'.repeat(60)]) expect(metSymbolOf(code), String(code)).toBeNull();
  });

  it('reads the hour that is now from the answer: its temperature and the symbol of the next hour', () => {
    const at = Date.UTC(2026, 11, 25, 12, 20);
    const answer = { properties: { timeseries: [
      { time: '2026-12-25T11:00:00Z', data: { instant: { details: { air_temperature: 1 } }, next_1_hours: { summary: { symbol_code: 'fog' } } } },
      { time: '2026-12-25T12:00:00Z', data: { instant: { details: { air_temperature: 4.6 } }, next_1_hours: { summary: { symbol_code: 'rain' } } } },
      { time: '2026-12-25T13:00:00Z', data: { instant: { details: { air_temperature: 9 } }, next_6_hours: { summary: { symbol_code: 'clearsky_night' } } } },
    ] } };
    // Noon in Berlin in December: the sun is up.
    expect(metWeatherOf(answer, { lat: 52.52, lon: 13.41 }, at)).toEqual({ kind: 'rain', isDay: true, tempC: 5 });
    // At 20:00 UTC the sun is down, and the last hour that began is the 13:00 one.
    expect(metWeatherOf(answer, { lat: 52.52, lon: 13.41 }, Date.UTC(2026, 11, 25, 20))).toStrictEqual({ kind: 'clear', isDay: false, tempC: 9 });
    for (const bad of [null, {}, { properties: {} }, { properties: { timeseries: [] } }, { properties: { timeseries: [{ time: 'x', data: { instant: { details: { air_temperature: 'warm' } }, next_1_hours: { summary: { symbol_code: 'rain' } } } }] } }]) {
      expect(metWeatherOf(bad, { lat: 1, lon: 2 }, at), JSON.stringify(bad)).toBeNull();
    }
  });
});

describe('the clock and the sun at the office', () => {
  it('knows sunrise and sunset in Berlin through the year, on the office clock', () => {
    // Berlin: about 08:15 and 15:55 at midwinter (UTC+1), about 04:45 and 21:35 at midsummer (UTC+2).
    const winter = sunTimes(Date.UTC(2026, 11, 21, 12), 52.52, 13.41, 'Europe/Berlin');
    expect(winter.rise).toBeGreaterThan(8.0); expect(winter.rise).toBeLessThan(8.5);
    expect(winter.set).toBeGreaterThan(15.6); expect(winter.set).toBeLessThan(16.2);
    const summer = sunTimes(Date.UTC(2026, 5, 21, 12), 52.52, 13.41, 'Europe/Berlin');
    expect(summer.rise).toBeGreaterThan(4.5); expect(summer.rise).toBeLessThan(5.0);
    expect(summer.set).toBeGreaterThan(21.3); expect(summer.set).toBeLessThan(21.8);
  });

  it('has the sun up all day or never near the poles', () => {
    expect(sunTimes(Date.UTC(2026, 5, 21, 12), 78, 15, 'Europe/Oslo')).toEqual({ rise: 0, set: 24 });
    expect(sunTimes(Date.UTC(2026, 11, 21, 12), 78, 15, 'Europe/Oslo')).toEqual({ rise: 12, set: 12 });
  });

  it('knows how far a zone is ahead of UTC', () => {
    expect(zoneOffset(Date.UTC(2026, 0, 1), 'Europe/Berlin')).toBe(1);
    expect(zoneOffset(Date.UTC(2026, 6, 1), 'Europe/Berlin')).toBe(2);
    expect(zoneOffset(Date.UTC(2026, 0, 1), 'Asia/Kolkata')).toBe(5.5);
    expect(zoneOffset(Date.UTC(2026, 0, 1), 'America/New_York')).toBe(-5);
  });

  it('goes by the time zone of the office', () => {
    const noonUtc = Date.UTC(2026, 11, 25, 12, 30);
    expect(officeHour(noonUtc, 'Europe/Berlin')).toBe(13.5);
    expect(officeHour(noonUtc, 'America/New_York')).toBe(7.5);
    expect(officeHour(noonUtc, 'Asia/Kolkata')).toBe(18);
    // Summer time.
    expect(officeHour(Date.UTC(2026, 6, 1, 12, 0), 'Europe/Berlin')).toBe(14);
    // A zone nobody knows counts as Berlin.
    expect(officeHour(noonUtc, 'Mars/Olympus')).toBe(13.5);
    expect(isTimeZone('Europe/Berlin')).toBe(true);
    for (const bad of ['Mars/Olympus', '', 3, null, 'x'.repeat(80)]) expect(isTimeZone(bad)).toBe(false);
  });
});

describe('windows and the places of the pet', () => {
  const layout = JSON.parse(readFileSync(new URL('../../../maps/fixtures/test-office.layout.json', import.meta.url), 'utf8')) as Layout;
  const floor = compileFloor(layout);

  it('finds the windows in the outer north walls of the office', () => {
    const windows = windowTiles(floor);
    expect(windows.length).toBeGreaterThan(5);
    for (const [x, y] of windows) {
      expect(x % 2).toBe(0);
      expect(floor.wallN[y * floor.width + x]).toBe(1);
      expect(indoors(floor, x, y)).toBe(true);
      expect(indoors(floor, x, y - 1)).toBe(false);
    }
  });

  it('puts the bed and the bowl of the pet on walkable tiles that are no seats', () => {
    const { bed, bowl } = petSpots(floor);
    for (const [x, y] of [bed, bowl]) {
      expect(isWalkable(floor, x, y)).toBe(true);
      expect(floor.seats.has(y * floor.width + x)).toBe(false);
    }
    expect(bed).not.toEqual(bowl);
  });

  it('finds places on a plan without any of the things it looks for', () => {
    const bare = compileFloor({ width: 6, height: 6, areas: [{ id: 1, kind: 'spawn', x: 0, y: 0, w: 6, h: 6 }] });
    const { bed, bowl } = petSpots(bare);
    expect(isWalkable(bare, ...bed)).toBe(true);
    expect(isWalkable(bare, ...bowl)).toBe(true);
    expect(windowTiles(bare)).toEqual([]);
  });

  it('takes a name for the pet as owners may give it', () => {
    expect(cleanPetName('  Bit  ')).toBe('Bit');
    expect(cleanPetName('Kek\u0007s')).toBe('Keks');
    expect(cleanPetName('x'.repeat(40))).toHaveLength(24);
    for (const bad of ['', '   ', 3, null, '\u0001']) expect(cleanPetName(bad)).toBeNull();
  });
});
