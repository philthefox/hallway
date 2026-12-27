/**
 * The office as a place (design: "busy office", 14 and 15): where it is and in which time zone, the
 * weather outside, and the office pet. Owners set the place and the pet (`/api/admin/ambience`);
 * whether any of it shows are two switches of the office, `ambience` and `officePet`, both on by
 * default. Kept in the settings table under `ambience.*` and `pet.*`.
 */
import {
  DEFAULT_PET, DEFAULT_PLACE, DEFAULT_TIME_ZONE, PET_KINDS, cleanPetName, isDaylight, isTimeZone, sunTimes,
  type OfficeSwitch, type PetKind,
} from '@vo/shared';
import type { Db } from './db.ts';
import { PetKeeper } from './pet.ts';
import type { SpaceRuntime } from './runtime.ts';
import { WeatherWatch, type WeatherOptions, type WeatherResult } from './weather.ts';

export interface AmbienceSettings {
  timeZone: string;
  lat: number;
  lon: number;
  /** The name of the place, as owners wrote it: shown next to the weather. */
  city: string;
  petKind: PetKind;
  petName: string;
}
export const AMBIENCE_DEFAULTS: AmbienceSettings = { timeZone: DEFAULT_TIME_ZONE, lat: DEFAULT_PLACE.lat, lon: DEFAULT_PLACE.lon, city: DEFAULT_PLACE.city, petKind: DEFAULT_PET.kind, petName: DEFAULT_PET.name };
const KEYS: Record<keyof AmbienceSettings, string> = { timeZone: 'ambience.timeZone', lat: 'ambience.lat', lon: 'ambience.lon', city: 'ambience.city', petKind: 'pet.kind', petName: 'pet.name' };
export const CITY_MAX = 40;

/** What an owner sent, checked: the settings it changes, or null when anything in it is not right. Unknown fields are refused. */
export function readAmbience(body: unknown): Partial<AmbienceSettings> | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const b = body as Record<string, unknown>, out: Partial<AmbienceSettings> = {};
  for (const key of Object.keys(b)) if (!(key in KEYS)) return null;
  if (b.timeZone !== undefined) { if (!isTimeZone(b.timeZone)) return null; out.timeZone = b.timeZone; }
  const coord = (v: unknown, max: number) => (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= max ? Math.round(v * 100) / 100 : null);
  if (b.lat !== undefined) { const v = coord(b.lat, 90); if (v === null) return null; out.lat = v; }
  if (b.lon !== undefined) { const v = coord(b.lon, 180); if (v === null) return null; out.lon = v; }
  if (b.city !== undefined) {
    if (typeof b.city !== 'string') return null;
    // eslint-disable-next-line no-control-regex
    out.city = b.city.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, CITY_MAX).trim();
  }
  if (b.petKind !== undefined) { if (!PET_KINDS.includes(b.petKind as PetKind)) return null; out.petKind = b.petKind as PetKind; }
  if (b.petName !== undefined) { const name = cleanPetName(b.petName); if (!name) return null; out.petName = name; }
  return Object.keys(out).length ? out : null;
}

export interface AmbienceOptions {
  /** Null: the weather is never read (WEATHER=0, and in tests unless asked for). */
  weather: WeatherOptions | null;
  /** Every attempt to read the weather; `changed` when it went from working to not or back. */
  onWeatherResult?: (r: WeatherResult, changed: boolean) => void;
  /** For tests: the chance of the pet, how often it is moved on (0: only by hand), and the clock of its walk. */
  petRng?: () => number;
  petTickMs?: number;
  fetchFn?: typeof fetch;
}

export class Ambience {
  readonly pet: PetKeeper;
  readonly weather: WeatherWatch | null;

  constructor(private db: Db, private runtime: SpaceRuntime, o: AmbienceOptions) {
    const settings = () => this.settings();
    this.weather = o.weather ? new WeatherWatch(o.weather, () => ({ lat: settings().lat, lon: settings().lon, timeZone: settings().timeZone }), w => runtime.setWeather(w), o.onWeatherResult, o.fetchFn) : null;
    this.pet = new PetKeeper({
      floor: runtime.floor,
      world: {
        // Only who is there and free is visited: not on do-not-disturb, away or right back, not in a meeting or a call.
        people: () => [...runtime.members()].filter(m => m.online && !m.waiting).map(m => ({ id: m.id, x: m.x, y: m.y, free: m.status === 'active' && !m.inMeeting && !m.teamsCall })),
        closedRooms: () => runtime.runningMeetingRooms(),
        // The sun at the office decides, as for the light of the pages and the weather icon; worked out once a minute, not on every tick.
        isDay: () => this.isDay(),
      },
      showPet: rec => runtime.setPet(rec),
      updatePet: fields => runtime.updatePet(fields),
      position: id => runtime.member(id),
    }, o.petRng, o.petTickMs);
    runtime.onPetPat = id => this.pet.pat(id);
    runtime.switchWatchers.push((name, on) => this.switched(name, on));
    this.place();
  }

  /** Tells pages the time zone, the place and today's sunrise and sunset there. Again every hour: the days get longer and shorter. */
  private place(): void {
    const s = this.settings();
    this.runtime.setPlace(s.timeZone, s.city, sunTimes(Date.now(), s.lat, s.lon, s.timeZone));
  }
  private sunTimer: NodeJS.Timeout | null = null;

  private dayCache: { minute: number; day: boolean } | null = null;
  /** Whether the sun is up at the office (`isDaylight`), worked out once a minute (and again when an owner moves the office): the pet asks ten times a second. */
  isDay(now = Date.now()): boolean {
    const minute = Math.floor(now / 60000);
    if (this.dayCache?.minute !== minute) { const s = this.settings(); this.dayCache = { minute, day: isDaylight(now, s.lat, s.lon, s.timeZone) }; }
    return this.dayCache.day;
  }

  settings(): AmbienceSettings {
    const raw = (key: keyof AmbienceSettings) => this.db.setting(KEYS[key]);
    const num = (key: 'lat' | 'lon') => { const v = Number(raw(key)); return raw(key) !== undefined && Number.isFinite(v) ? v : AMBIENCE_DEFAULTS[key]; };
    const tz = raw('timeZone'), kind = raw('petKind') as PetKind | undefined, city = raw('city'), name = raw('petName');
    return {
      timeZone: tz && isTimeZone(tz) ? tz : AMBIENCE_DEFAULTS.timeZone,
      lat: num('lat'), lon: num('lon'),
      city: city ?? AMBIENCE_DEFAULTS.city,
      petKind: kind && PET_KINDS.includes(kind) ? kind : AMBIENCE_DEFAULTS.petKind,
      petName: (name && cleanPetName(name)) || AMBIENCE_DEFAULTS.petName,
    };
  }

  /** Saves what an owner changed, in one step (throws what the database throws), and makes it hold at once. */
  update(change: Partial<AmbienceSettings>): AmbienceSettings {
    const before = this.settings();
    this.db.tx(() => { for (const [key, value] of Object.entries(change)) this.db.setSetting(KEYS[key as keyof AmbienceSettings], String(value)); });
    this.dayCache = null;
    const s = this.settings();
    this.place();
    if (s.lat !== before.lat || s.lon !== before.lon) this.weather?.refresh();
    if (s.petKind !== before.petKind || s.petName !== before.petName) this.pet.rename(s.petKind, s.petName);
    return s;
  }

  /** Starts what the switches have on. */
  start(): void {
    if (!this.sunTimer) { this.sunTimer = setInterval(() => this.place(), 3_600_000); this.sunTimer.unref?.(); }
    if (this.runtime.switchOn('ambience')) this.weather?.start();
    if (this.runtime.switchOn('officePet')) { const s = this.settings(); this.pet.start(s.petKind, s.petName); }
  }

  stop(): void {
    if (this.sunTimer) clearInterval(this.sunTimer);
    this.sunTimer = null;
    this.weather?.stop();
    this.pet.stop();
  }

  private switched(name: OfficeSwitch, on: boolean): void {
    if (name === 'ambience') { if (on) this.weather?.start(); else this.weather?.stop(); }
    if (name === 'officePet') { if (on) { const s = this.settings(); this.pet.start(s.petKind, s.petName); } else this.pet.stop(); }
  }
}
