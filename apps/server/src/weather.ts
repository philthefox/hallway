/**
 * The weather outside the office, read from MET Norway's Locationforecast (api.met.no; free, also
 * for commercial use, data under CC BY 4.0, which the page credits). Nothing about anybody is sent:
 * only the place of the office, rounded to two decimals, and a User-Agent that names Hallway and
 * the address of this office, as their terms ask. It is read at most every half hour, and not
 * before the answer before said it would change (`Expires`), and asked with `If-Modified-Since`.
 * A request that fails or takes too long leaves the office without weather after a while, never with
 * an error in front of anyone; the next try waits longer each time, up to an hour.
 */
import { metWeatherOf, type WeatherNow } from '@vo/shared';

/** Where the office is; its time zone only decides day or night (`isDaylight`), it is never sent. */
export interface WeatherPlace { lat: number; lon: number; timeZone?: string }
export interface WeatherOptions {
  /** The forecast endpoint (WEATHER_URL), MET Norway's `compact` unless a test points elsewhere. */
  url: string;
  /** The shortest time between two requests. */
  everyMs: number;
  timeoutMs: number;
  /** The longest wait after failures. */
  maxBackoffMs: number;
  /** How long the last weather that was read stays shown while the requests after it fail. */
  staleMs: number;
  /** Who asks, as MET Norway wants to know: `Hallway/<version> +<PUBLIC_URL>`. */
  userAgent: string;
  /** How often the hour that is now is read again from the last answer (default half an hour). */
  rereadMs?: number;
}
export const MET_URL = 'https://api.met.no/weatherapi/locationforecast/2.0/compact';
export const WEATHER_DEFAULTS: WeatherOptions = { url: MET_URL, everyMs: 30 * 60000, timeoutMs: 8000, maxBackoffMs: 60 * 60000, staleMs: 90 * 60000, userAgent: 'Hallway/dev' };
/** The User-Agent for the office at this address (no person, no secret). */
export const weatherAgent = (version: string, publicUrl: string): string => `Hallway/${version || 'dev'} +${publicUrl}`;

/** What one attempt came to: the weather, or why there is none. `detail` is short and holds no address. `expires`: when MET says the answer changes. */
export type WeatherResult = { ok: true; weather: WeatherNow; detail: string; expires?: number; answer?: unknown } | { ok: false; detail: string };

/** What the last answer was, to ask whether anything changed since (`If-Modified-Since`). */
export interface WeatherCache { key: string; lastModified: string; answer: unknown }

/** The address of one request: the place, rounded to two decimals as MET asks. Nothing else. */
export function weatherUrl(base: string, place: WeatherPlace): string {
  const u = new URL(base);
  u.searchParams.set('lat', place.lat.toFixed(2));
  u.searchParams.set('lon', place.lon.toFixed(2));
  return u.toString();
}

/** One request, with a time limit. Never throws. Keeps what it needs for the next one in `cache`. */
export async function fetchWeather(o: Pick<WeatherOptions, 'url' | 'timeoutMs' | 'userAgent'>, place: WeatherPlace, cache: { current: WeatherCache | null } = { current: null }, fetchFn: typeof fetch = fetch, now = Date.now()): Promise<WeatherResult> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), o.timeoutMs);
  const url = weatherUrl(o.url, place), cached = cache.current?.key === url ? cache.current : null;
  try {
    const headers: Record<string, string> = { accept: 'application/json', 'user-agent': o.userAgent };
    if (cached?.lastModified) headers['if-modified-since'] = cached.lastModified;
    const res = await fetchFn(url, { signal: ctl.signal, headers });
    const expiresAt = Date.parse(res.headers.get('expires') ?? '');
    const expires = Number.isFinite(expiresAt) ? expiresAt : undefined;
    let answer: unknown;
    if (res.status === 304 && cached) answer = cached.answer;
    else if (res.ok) {
      answer = await res.json();
      const lastModified = res.headers.get('last-modified');
      cache.current = lastModified ? { key: url, lastModified, answer } : null;
    } else return { ok: false, detail: `status ${res.status}` };
    const weather = metWeatherOf(answer, place, now);
    return weather ? { ok: true, weather, expires, answer, detail: `${weather.kind} ${weather.tempC}°C${weather.isDay ? '' : ' night'}${res.status === 304 ? ' (unchanged)' : ''}` } : { ok: false, detail: 'unreadable answer' };
  } catch (err) {
    return { ok: false, detail: ctl.signal.aborted ? `timeout after ${o.timeoutMs} ms` : String((err as Error)?.message ?? err).slice(0, 120) };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The wait before the next try. After a success: at least `everyMs`, and not before the answer
 * expires (at most two hours away). After failures: from a minute, doubling, at most `maxBackoffMs`.
 */
export function nextWait(o: Pick<WeatherOptions, 'everyMs' | 'maxBackoffMs'>, failures: number, expires?: number, now = Date.now()): number {
  if (failures > 0) return Math.min(o.maxBackoffMs, 60000 * 2 ** (failures - 1));
  const untilExpires = expires !== undefined ? Math.min(2 * 3_600_000, expires - now) : 0;
  return Math.max(o.everyMs, untilExpires);
}

/**
 * Reads the weather now and then while it is wanted. `place()` is asked before every request, so
 * that a new place counts at the next one (`refresh` asks at once). `onWeather` hears the weather,
 * or null when there is none to show; `onResult` every attempt, for the record.
 */
export class WeatherWatch {
  private timer: NodeJS.Timeout | null = null;
  private failures = 0;
  private running = false;
  private generation = 0;
  private goodAt = -Infinity;
  private cache: { current: WeatherCache | null } = { current: null };
  /** The last answer that could be read: the hour that is now is taken from it again every half hour (`reread`), between requests. */
  private lastAnswer: unknown = null;
  private rereadTimer: NodeJS.Timeout | null = null;
  /** What the last attempt came to: the record gets a line only when this changes (see app.ts). */
  lastOk: boolean | null = null;

  constructor(
    private o: WeatherOptions,
    private place: () => WeatherPlace,
    private onWeather: (w: WeatherNow | null) => void,
    private onResult: (r: WeatherResult, changed: boolean) => void = () => {},
    private fetchFn: typeof fetch = fetch,
  ) {}

  get active(): boolean { return this.running; }

  /** Starts reading: at once, then every half hour or when the answer expires. Calling it again changes nothing. */
  start(): void {
    if (this.running) return;
    this.running = true;
    this.failures = 0;
    this.goodAt = -Infinity;
    this.schedule(0);
    this.rereadTimer = setInterval(() => this.reread(), this.o.rereadMs ?? 30 * 60000);
    this.rereadTimer.unref?.();
  }

  /**
   * The forecast holds the coming hours: the hour that is now, its temperature and day or night, are
   * read from the last answer again, without asking MET Norway (which is asked only when the answer expires).
   */
  reread(now = Date.now()): void {
    if (!this.running || this.lastAnswer === null || Date.now() - this.goodAt > this.o.staleMs) return;
    const w = metWeatherOf(this.lastAnswer, this.place(), now);
    if (w) this.onWeather(w);
  }

  /** Stops, and the office shows no weather. A request under way is forgotten when it comes back. */
  stop(): void {
    this.running = false;
    this.generation++;
    if (this.rereadTimer) clearInterval(this.rereadTimer);
    this.rereadTimer = null;
    this.lastAnswer = null;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.onWeather(null);
  }

  /** Reads again at once (the place changed). */
  refresh(): void {
    if (!this.running) return;
    this.failures = 0;
    // Another place: what was read for the old one is not shown for the new one.
    this.goodAt = -Infinity;
    this.lastAnswer = null;
    this.schedule(0);
  }

  private schedule(ms: number): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.attempt(), ms);
    this.timer.unref?.();
  }

  /** One attempt; for tests too. */
  async attempt(): Promise<WeatherResult> {
    const gen = ++this.generation;
    const r = await fetchWeather(this.o, this.place(), this.cache, this.fetchFn);
    if (gen !== this.generation || !this.running) return r;
    const changed = this.lastOk !== r.ok;
    this.lastOk = r.ok;
    // A failure leaves the weather that was read last for a while: one request lost on the way does not make the windows blink.
    if (r.ok) { this.failures = 0; this.goodAt = Date.now(); this.lastAnswer = r.answer ?? null; this.onWeather(r.weather); } else { this.failures++; if (Date.now() - this.goodAt > this.o.staleMs) this.onWeather(null); }
    try { this.onResult(r, changed); } catch { /* the weather is shown all the same */ }
    this.schedule(nextWait(this.o, this.failures, r.ok ? r.expires : undefined));
    return r;
  }
}
