/**
 * The office as a place with a time of day, weather outside and a pet: what the server and the
 * pages have to agree on. Nothing here touches the clock, the network or the page; everything is
 * a function of what it is given, so that it runs in a test.
 */
import { CATALOGUE } from './catalogue.ts';
import { DX, DY, isWalkable, type CompiledFloor, type Dir } from './grid.ts';

// ---- the weather ---------------------------------------------------------------------------------

export const WEATHER_KINDS = ['clear', 'cloudy', 'rain', 'snow', 'fog', 'storm'] as const;
export type WeatherKind = (typeof WEATHER_KINDS)[number];

/** The weather outside the office, as every page receives it (`SpaceRecord.weather`). Nothing about where the office is. */
export interface WeatherNow {
  kind: WeatherKind;
  /** Whether the sun is up at the office. */
  isDay: boolean;
  /** Whole degrees Celsius. */
  tempC: number;
}

/**
 * The kind of weather for a symbol of MET Norway's Locationforecast (`symbol_code`, such as
 * `partlycloudy_day` or `heavyrainandthunder`), and whether it says day or night. Null for a symbol
 * that is none of them: then the office shows no weather rather than the wrong one.
 * https://api.met.no/weatherapi/weathericon/2.0/documentation
 */
export function metSymbolOf(code: unknown): { kind: WeatherKind; isDay?: boolean } | null {
  if (typeof code !== 'string' || !/^[a-z_]{2,48}$/.test(code)) return null;
  const [name, part] = code.split('_');
  const isDay = part === 'night' ? false : part === 'day' || part === 'polartwilight' ? true : undefined;
  const kind: WeatherKind | null = name.includes('thunder') ? 'storm'
    : name.includes('snow') ? 'snow'
    : name.includes('rain') || name.includes('sleet') ? 'rain'
    : name === 'fog' ? 'fog'
    : name === 'cloudy' || name === 'partlycloudy' ? 'cloudy'
    : name === 'clearsky' || name === 'fair' ? 'clear'
    : null;
  return kind ? { kind, isDay } : null;
}

/**
 * What MET Norway's Locationforecast (`compact`) answers, read into what pages receive: the hour
 * that is now (the last one that began), its temperature and the symbol of the next hour. Day or
 * night is the sun at the office (`isDaylight`), not the symbol. Null for anything else.
 */
export function metWeatherOf(answer: unknown, place: { lat: number; lon: number; timeZone?: string }, at: number): WeatherNow | null {
  const series = (answer as { properties?: { timeseries?: unknown } } | null)?.properties?.timeseries;
  if (!Array.isArray(series) || !series.length) return null;
  type Step = { time?: string; data?: { instant?: { details?: { air_temperature?: unknown } }; next_1_hours?: { summary?: { symbol_code?: unknown } }; next_6_hours?: { summary?: { symbol_code?: unknown } } } };
  const steps = series as Step[];
  let now = steps[0];
  for (const s of steps) { const t = Date.parse(s?.time ?? ''); if (Number.isFinite(t) && t <= at) now = s; else break; }
  const temp = now?.data?.instant?.details?.air_temperature;
  const symbol = metSymbolOf(now?.data?.next_1_hours?.summary?.symbol_code ?? now?.data?.next_6_hours?.summary?.symbol_code);
  if (!symbol || typeof temp !== 'number' || !Number.isFinite(temp) || Math.abs(temp) > 80) return null;
  // Day or night by the sun at the office, on its clock: the same answer the pet and the light go by. The symbol only says the weather.
  return { kind: symbol.kind, isDay: isDaylight(at, place.lat, place.lon, place.timeZone ?? DEFAULT_TIME_ZONE), tempC: Math.round(temp) || 0 };
}

// ---- the time of day -------------------------------------------------------------------------------

export const DEFAULT_TIME_ZONE = 'Europe/Berlin';
/** Where the office is when nobody said: Berlin. */
export const DEFAULT_PLACE = { lat: 52.52, lon: 13.41, city: 'Berlin' } as const;

/** Whether the runtime knows a time zone by this name (`Europe/Berlin`). */
export function isTimeZone(tz: unknown): tz is string {
  if (typeof tz !== 'string' || !tz || tz.length > 64) return false;
  try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true; } catch { return false; }
}

/** The hour of the day at the office, with minutes as the fraction (13.5 is half past one). An unknown zone counts as Berlin. */
export function officeHour(at: number, tz: string): number {
  const zone = isTimeZone(tz) ? tz : DEFAULT_TIME_ZONE;
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(at));
  const n = (type: string) => Number(parts.find(p => p.type === type)?.value ?? 0);
  return (n('hour') % 24) + n('minute') / 60;
}

/** How many hours the clock of a time zone is ahead of UTC at a moment (2 in Berlin in summer). */
export function zoneOffset(at: number, tz: string): number {
  const zone = isTimeZone(tz) ? tz : DEFAULT_TIME_ZONE;
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(at));
  const n = (type: string) => Number(parts.find(p => p.type === type)?.value ?? 0);
  const local = Date.UTC(n('year'), n('month') - 1, n('day'), n('hour') % 24, n('minute'));
  return Math.round((local - Math.floor(at / 60_000) * 60_000) / 900_000) / 4;
}

/**
 * Sunrise and sunset on the day of `at` at a place, as hours of the office clock (7.25 is a
 * quarter past seven). From the sun's declination; good to a few minutes, which is all the light
 * of a map needs, and no network. Near the poles, where the sun does not set or rise, the day is
 * all day (rise 0, set 24) or all night (rise 12, set 12).
 */
export function sunTimes(at: number, lat: number, lon: number, tz: string): { rise: number; set: number } {
  const day = Math.floor((at - Date.UTC(new Date(at).getUTCFullYear(), 0, 0)) / 86_400_000);
  const decl = -23.44 * Math.cos((2 * Math.PI / 365) * (day + 10)) * Math.PI / 180;
  // The sun's centre 0.83 degrees under the horizon: refraction and its radius.
  const cosH = (Math.sin(-0.83 * Math.PI / 180) - Math.sin(lat * Math.PI / 180) * Math.sin(decl)) / (Math.cos(lat * Math.PI / 180) * Math.cos(decl));
  if (cosH <= -1) return { rise: 0, set: 24 };
  if (cosH >= 1) return { rise: 12, set: 12 };
  const half = Math.acos(cosH) * 180 / Math.PI / 15;
  // Solar noon on the office clock: 12 at the meridian of the zone, moved by the longitude (and the equation of time, a quarter of an hour at most, left out).
  const noon = 12 + zoneOffset(at, tz) - lon / 15;
  const round = (h: number) => Math.round(h * 100) / 100;
  return { rise: round(noon - half), set: round(noon + half) };
}

/**
 * Whether the sun is up at the office: its clock between sunrise and sunset there. The one source of
 * day and night, for the pet, the light of the pages and the weather icon. The hours wrap: where the
 * zone is far from the place, sunrise or sunset may fall before 0 or after 24 on its clock.
 */
export function isDaylight(at: number, lat: number, lon: number, tz: string): boolean {
  const sun = sunTimes(at, lat, lon, tz);
  if (sun.set - sun.rise >= 24) return true;
  if (sun.set <= sun.rise) return false;
  const h = officeHour(at, tz), wrap = (x: number) => ((x % 24) + 24) % 24;
  const rise = wrap(sun.rise), set = wrap(sun.set);
  return rise < set ? h >= rise && h < set : h >= rise || h < set;
}

// ---- windows, and the pet's places -----------------------------------------------------------------

/** Whether a tile is indoors: inside a walled area, a room or the lobby. The same rule the pages paint the ground by. */
export function indoors(f: CompiledFloor, x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= f.width || y >= f.height) return false;
  return f.areas.some(a => (a.walled || a.kind === 'room' || a.kind === 'spawn') && x >= a.x && y >= a.y && x < a.x + a.w && y < a.y + a.h);
}

/**
 * The windows of the office: in every second tile of an outer north wall, the tile below it named
 * (`x`, `y`). Where the pages paint the steel windows and the patch of daylight under them, and
 * where the pet likes to nap by day.
 */
export function windowTiles(f: CompiledFloor): [number, number][] {
  const out: [number, number][] = [];
  for (let y = 1; y < f.height; y++) for (let x = 0; x < f.width; x += 2) {
    if (f.wallN[y * f.width + x] === 1 && indoors(f, x, y) && !indoors(f, x, y - 1)) out.push([x, y]);
  }
  return out;
}

/** The places of the pet: its bed and its bowl, each a walkable tile. Next to the office dog or cat of the plan, at the water cooler; else somewhere walkable. */
export interface PetSpots { bed: [number, number]; bowl: [number, number] }

export function petSpots(f: CompiledFloor): PetSpots {
  const near = (kinds: string[]): [number, number] | null => {
    for (const kind of kinds) for (const o of f.objects) {
      if (o.v !== kind || !CATALOGUE[o.v]) continue;
      const v = CATALOGUE[o.v];
      // A free tile around the thing, the one below it first: where one sees it.
      const around: [number, number][] = [];
      for (let dx = 0; dx < v.w; dx++) around.push([o.x + dx, o.y + v.h]);
      for (let dy = 0; dy < v.h; dy++) around.push([o.x - 1, o.y + dy], [o.x + v.w, o.y + dy]);
      for (const [x, y] of around) if (isWalkable(f, x, y) && !f.seats.has(y * f.width + x)) return [x, y];
    }
    return null;
  };
  const any = (): [number, number] => {
    const lobby = f.spawnTiles[Math.floor(f.spawnTiles.length / 2)];
    if (lobby) return lobby;
    for (let i = 0; i < f.width * f.height; i++) if (!f.blocked[i]) return [i % f.width, Math.floor(i / f.width)];
    return [0, 0];
  };
  const bed = near(['dog', 'cat', 'beanbag', 'rug-round']) ?? any();
  let bowl = near(['water-cooler', 'fridge', 'sink', 'coffee']) ?? any();
  if (bowl[0] === bed[0] && bowl[1] === bed[1]) {
    const next = ([0, 1, 2, 3] as Dir[]).map(d => [bed[0] + DX[d], bed[1] + DY[d]] as [number, number]).find(([x, y]) => isWalkable(f, x, y));
    if (next) bowl = next;
  }
  return { bed, bowl };
}

// ---- the pet ---------------------------------------------------------------------------------------

export const PET_KINDS = ['dog', 'cat'] as const;
export type PetKind = (typeof PET_KINDS)[number];
/** What the pet is doing: walking about, keeping someone company, napping in the sun, lying in its bed, at its bowl. */
export const PET_ACTIVITIES = ['wander', 'visit', 'nap', 'bed', 'bowl'] as const;
export type PetActivity = (typeof PET_ACTIVITIES)[number];
export const PET_NAME_MAX = 24;
export const DEFAULT_PET = { kind: 'dog' as PetKind, name: 'Bit' };

/**
 * The office pet, one for the whole office (record id `pet`), while the owners have it switched on.
 * Nobody steers it: the server walks it. It is no member, stands in nobody's way and belongs to no
 * conversation.
 */
export interface PetRecord {
  id: 'pet';
  kind: PetKind;
  name: string;
  x: number; y: number; dir: Dir;
  activity: PetActivity;
  /** On its way somewhere (false: sitting, lying, sleeping). */
  moving: boolean;
  /** The member it keeps company while `activity` is `visit`, else null. */
  with: string | null;
  /** How often it has been petted since the server started: every page plays the hearts when this goes up. */
  pats: number;
}

/** A name for the pet as owners may give it: trimmed, without control characters, at most PET_NAME_MAX long. Null for none. */
export function cleanPetName(name: unknown): string | null {
  if (typeof name !== 'string') return null;
  // eslint-disable-next-line no-control-regex
  const clean = name.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, PET_NAME_MAX).trim();
  return clean || null;
}
