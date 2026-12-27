/**
 * The office as a place, end to end over the server: the weather read from a stand-in of
 * MET Norway's Locationforecast, the switches that turn the ambience and the pet off, the settings of owners, and the
 * pet on the record (petting, and that it is in nobody's conversation).
 */
import { createServer, type Server } from 'node:http';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_TIME_ZONE, isDaylight } from '@vo/shared';
import { MET_URL, WEATHER_DEFAULTS, WeatherWatch, fetchWeather, nextWait, weatherAgent, weatherUrl } from './weather.ts';
import { TestClient, sleep, startServer, until } from './testkit.ts';

/** An answer of MET Norway's `compact` forecast: this hour, its temperature and the symbol of the next hour. */
const met = (symbol: string, temp: number, at = Date.now()) => ({
  type: 'Feature', properties: { meta: { units: { air_temperature: 'celsius' } }, timeseries: [
    { time: new Date(Math.floor(at / 3_600_000) * 3_600_000).toISOString(), data: { instant: { details: { air_temperature: temp } }, next_1_hours: { summary: { symbol_code: symbol } } } },
    { time: new Date(Math.floor(at / 3_600_000) * 3_600_000 + 3_600_000).toISOString(), data: { instant: { details: { air_temperature: 99 } }, next_1_hours: { summary: { symbol_code: 'fog' } } } },
  ] },
});

/** A stand-in for MET Norway: answers what the test says, and keeps what it was asked and with which headers. */
async function standIn() {
  const asked: URL[] = [];
  const headers: Record<string, string | string[] | undefined>[] = [];
  let answer: { status: number; body: unknown; delayMs?: number; headers?: Record<string, string> } = { status: 200, body: met('rainshowers_day', 4.4) };
  const server: Server = createServer((req, res) => {
    asked.push(new URL(req.url ?? '/', 'http://x'));
    headers.push(req.headers);
    const { status, body, delayMs } = answer;
    setTimeout(() => { res.writeHead(status, { 'content-type': 'application/json', ...answer.headers }); res.end(status === 304 ? undefined : typeof body === 'string' ? body : JSON.stringify(body)); }, delayMs ?? 0);
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  return {
    url: `http://127.0.0.1:${port}/weatherapi/locationforecast/2.0/compact`, asked, headers,
    answer: (a: typeof answer) => { answer = a; },
    close: () => new Promise<void>(resolve => { server.closeAllConnections(); server.close(() => resolve()); }),
  };
}

describe('reading the weather', () => {
  let stub: Awaited<ReturnType<typeof standIn>>;
  beforeAll(async () => { stub = await standIn(); });
  afterAll(async () => { await stub.close(); });

  it('asks MET Norway for the place, rounded to two decimals, and nothing else', () => {
    const u = new URL(weatherUrl(MET_URL, { lat: 52.5203, lon: 13.4103 }));
    expect(u.origin + u.pathname).toBe('https://api.met.no/weatherapi/locationforecast/2.0/compact');
    expect(Object.fromEntries(u.searchParams)).toEqual({ lat: '52.52', lon: '13.41' });
    expect(weatherAgent('abc1234', 'https://office.example.com')).toBe('Hallway/abc1234 +https://office.example.com');
  });

  it('says who asks, and asks whether anything changed since the last answer', async () => {
    const o = { url: stub.url, timeoutMs: 2000, userAgent: 'Hallway/test +https://office.example.com' };
    const cache = { current: null };
    stub.answer({ status: 200, body: met('cloudy', 2), headers: { 'last-modified': 'Fri, 25 Dec 2026 10:00:00 GMT', expires: new Date(Date.now() + 40 * 60000).toUTCString() } });
    const first = await fetchWeather(o, { lat: 1, lon: 2 }, cache);
    expect(first).toMatchObject({ ok: true, weather: { kind: 'cloudy', tempC: 2 } });
    expect(stub.headers.at(-1)!['user-agent']).toBe('Hallway/test +https://office.example.com');
    stub.answer({ status: 304, body: '', headers: {} });
    const second = await fetchWeather(o, { lat: 1, lon: 2 }, cache);
    expect(stub.headers.at(-1)!['if-modified-since']).toBe('Fri, 25 Dec 2026 10:00:00 GMT');
    expect(second).toMatchObject({ ok: true, weather: { kind: 'cloudy', tempC: 2 } });
    // Not before it expires, and never more often than every half hour.
    const now = Date.now();
    expect(nextWait(WEATHER_DEFAULTS, 0, now + 40 * 60000, now)).toBe(40 * 60000);
    expect(nextWait(WEATHER_DEFAULTS, 0, now + 60000, now)).toBe(30 * 60000);
  });

  it('reads an answer, and says why there is none for a refusal, nonsense, or no answer in time', async () => {
    const o = { url: stub.url, timeoutMs: 2000, userAgent: 'Hallway/test' };
    // Day or night is the sun at the place on its clock, not the symbol ("_night"): asked at midnight there, it is night.
    const midnight = Date.UTC(2026, 11, 25, 23, 30);
    stub.answer({ status: 200, body: met('lightsnowshowers_night', -2.6, midnight) });
    expect(await fetchWeather(o, { lat: 1, lon: 2, timeZone: 'Europe/Berlin' }, { current: null }, fetch, midnight)).toMatchObject({ ok: true, weather: { kind: 'snow', isDay: false, tempC: -3 }, detail: 'snow -3°C night' });
    stub.answer({ status: 503, body: { reason: 'busy' } });
    expect(await fetchWeather(o, { lat: 1, lon: 2 })).toEqual({ ok: false, detail: 'status 503' });
    stub.answer({ status: 200, body: 'not json' });
    expect((await fetchWeather(o, { lat: 1, lon: 2 })).ok).toBe(false);
    stub.answer({ status: 200, body: met('unicorns', 3) });
    expect(await fetchWeather(o, { lat: 1, lon: 2 })).toEqual({ ok: false, detail: 'unreadable answer' });
    stub.answer({ status: 200, body: {}, delayMs: 400 });
    expect(await fetchWeather({ ...o, timeoutMs: 100 }, { lat: 1, lon: 2 })).toEqual({ ok: false, detail: 'timeout after 100 ms' });
    expect((await fetchWeather({ ...o, url: 'http://127.0.0.1:1/nothing' }, { lat: 1, lon: 2 })).ok).toBe(false);
  });

  it('waits half an hour after a success, and longer after each failure, up to an hour', () => {
    expect(nextWait(WEATHER_DEFAULTS, 0)).toBe(30 * 60000);
    expect([1, 2, 3, 4, 5, 6, 7, 8].map(n => nextWait(WEATHER_DEFAULTS, n) / 60000)).toEqual([1, 2, 4, 8, 16, 32, 60, 60]);
  });

  it('keeps the last weather for a while when a request fails, and shows none after a failure from the start', async () => {
    const shown: unknown[] = [];
    const results: [boolean, boolean][] = [];
    const watch = new WeatherWatch({ ...WEATHER_DEFAULTS, url: stub.url, timeoutMs: 1000 }, () => ({ lat: 1, lon: 2 }), w => shown.push(w), (r, changed) => results.push([r.ok, changed]));
    stub.answer({ status: 500, body: {} });
    watch.start();
    await until(() => results.length === 1);
    expect(shown).toEqual([null]);
    stub.answer({ status: 200, body: met('clearsky_day', 20) });
    await watch.attempt();
    stub.answer({ status: 500, body: {} });
    await watch.attempt();
    expect(shown).toEqual([null, { kind: 'clear', isDay: isDaylight(Date.now(), 1, 2, DEFAULT_TIME_ZONE), tempC: 20 }]);
    expect(results).toEqual([[false, true], [true, true], [false, true]]);
    watch.stop();
    expect(shown.at(-1)).toBeNull();
  });
});

describe('the hour that is now', () => {
  it('is read again from the last answer every half hour, without asking MET Norway again', async () => {
    const stub = await standIn();
    try {
      const hour = Math.floor(Date.now() / 3_600_000) * 3_600_000;
      const body = { properties: { timeseries: [
        { time: new Date(hour).toISOString(), data: { instant: { details: { air_temperature: 3 } }, next_1_hours: { summary: { symbol_code: 'cloudy' } } } },
        { time: new Date(hour + 3_600_000).toISOString(), data: { instant: { details: { air_temperature: 7 } }, next_1_hours: { summary: { symbol_code: 'rain' } } } },
      ] } };
      stub.answer({ status: 200, body });
      const shown: unknown[] = [];
      const watch = new WeatherWatch({ ...WEATHER_DEFAULTS, url: stub.url, timeoutMs: 1000, staleMs: 3 * 3_600_000 }, () => ({ lat: 1, lon: 2, timeZone: 'UTC' }), w => shown.push(w));
      watch.start();
      await until(() => shown.length === 1);
      expect(shown[0]).toMatchObject({ kind: 'cloudy', tempC: 3 });
      const asked = stub.asked.length;
      watch.reread(hour + 3_600_000 + 60000);
      expect(shown[1]).toMatchObject({ kind: 'rain', tempC: 7 });
      expect(stub.asked.length).toBe(asked);
      watch.stop();
    } finally { await stub.close(); }
  });
});

describe('the ambience and the pet in the office', () => {
  let stub: Awaited<ReturnType<typeof standIn>>;
  let server: Awaited<ReturnType<typeof startServer>>;
  let olga: TestClient, ada: TestClient;
  beforeAll(async () => {
    stub = await standIn();
    server = await startServer({ weather: { ...WEATHER_DEFAULTS, url: stub.url, timeoutMs: 2000 } });
    olga = await new TestClient(server.base).devLogin('Olga');
    await olga.connect();
    ada = await new TestClient(server.base).devLogin('Ada');
    await ada.connect();
  });
  afterAll(async () => { olga?.close(); ada?.close(); await server?.close(); await stub.close(); });
  afterEach(async () => {
    // As the office starts: both on.
    await olga.http('POST', '/api/admin/settings', { ambience: true, officePet: true });
  });
  const space = (c: TestClient) => c.mirror.confirmed.get('space', 'main')!;
  const pet = (c: TestClient) => c.mirror.confirmed.get('pet', 'pet');

  it('tells every page the weather outside, the time zone and the place, both on by default', async () => {
    await until(() => !!space(ada).weather);
    expect(space(ada)).toMatchObject({ ambience: true, officePet: true, timeZone: 'Europe/Berlin', city: 'Berlin', weather: { kind: 'rain', isDay: isDaylight(Date.now(), 52.52, 13.41, 'Europe/Berlin'), tempC: 4 } });
    // Asked for Berlin, with nothing about anybody.
    expect(Object.fromEntries(stub.asked[0].searchParams)).toEqual({ lat: '52.52', lon: '13.41' });
    // The record of the office says it once.
    const audit = (await olga.http('GET', '/api/admin/audit')).json.entries as { action: string; detail: Record<string, unknown> }[];
    expect(audit.filter(e => e.action === 'weather.ok')).toEqual([expect.objectContaining({ detail: { detail: isDaylight(Date.now(), 52.52, 13.41, 'Europe/Berlin') ? 'rain 4°C' : 'rain 4°C night' } })]);
  });

  it('shows no weather and asks nobody while the ambience is switched off, and reads it again at once when switched on', async () => {
    await until(() => !!space(ada).weather);
    expect((await olga.http('POST', '/api/admin/settings', { ambience: false })).status).toBe(200);
    await until(() => space(ada).weather === null && space(ada).ambience === false);
    const before = stub.asked.length;
    await server.ambience.weather!.attempt();
    await sleep(100);
    expect(space(ada).weather).toBeNull();
    // Nothing is scheduled while it is off.
    expect(server.ambience.weather!.active).toBe(false);
    expect(stub.asked.length).toBe(before + 1);
    await olga.http('POST', '/api/admin/settings', { ambience: true });
    await until(() => !!space(ada).weather && stub.asked.length > before + 1);
  });

  it('shows no weather when MET Norway fails, says so once in the record, and no error reaches anyone', async () => {
    stub.answer({ status: 500, body: { error: true } });
    await olga.http('POST', '/api/admin/ambience', { lat: 48.14, lon: 11.58, city: 'München' });
    await until(() => space(ada).weather === null && space(ada).city === 'München');
    expect(stub.asked.at(-1)!.searchParams.get('lat')).toBe('48.14');
    const audit = (await olga.http('GET', '/api/admin/audit')).json.entries as { action: string; detail: Record<string, unknown> }[];
    expect(audit.find(e => e.action === 'weather.failed')).toMatchObject({ detail: { detail: 'status 500' } });
    expect(ada.events.filter(e => e.kind === 'notice')).toEqual([]);
    stub.answer({ status: 200, body: met('partlycloudy_day', 1) });
    await server.ambience.weather!.attempt();
    await until(() => space(ada).weather?.kind === 'cloudy');
  });

  it('takes the place, the time zone and the pet from owners, checked, and from nobody else', async () => {
    expect((await ada.http('GET', '/api/admin/ambience')).status).toBe(403);
    expect((await ada.http('POST', '/api/admin/ambience', { city: 'X' })).status).toBe(403);
    for (const bad of [{}, { timeZone: 'Mars/Olympus' }, { lat: 91 }, { lon: '9' }, { petKind: 'parrot' }, { petName: '   ' }, { city: 3 }, { colour: 'red' }]) {
      expect((await olga.http('POST', '/api/admin/ambience', bad)).json, JSON.stringify(bad)).toEqual({ code: 'bad_request' });
    }
    const r = await olga.http('POST', '/api/admin/ambience', { timeZone: 'America/New_York', petKind: 'cat', petName: '  Mia ' });
    expect(r.json).toMatchObject({ ok: true, timeZone: 'America/New_York', petKind: 'cat', petName: 'Mia' });
    await until(() => space(ada).timeZone === 'America/New_York' && pet(ada)?.kind === 'cat' && pet(ada)?.name === 'Mia');
    expect((await olga.http('GET', '/api/admin/ambience')).json).toMatchObject({ timeZone: 'America/New_York', petKind: 'cat', petName: 'Mia' });
    const audit = (await olga.http('GET', '/api/admin/audit')).json.entries as { action: string; actor: { name: string } | null }[];
    expect(audit.find(e => e.action === 'ambience.update')?.actor?.name).toBe('Olga');
    await olga.http('POST', '/api/admin/ambience', { timeZone: 'Europe/Berlin', petKind: 'dog', petName: 'Bit', lat: 52.52, lon: 13.41, city: 'Berlin' });
    await until(() => pet(ada)?.kind === 'dog' && pet(olga)?.name === 'Bit');
  });

  it('has a pet that everyone sees, and that walks about when it is moved on', async () => {
    // Day, whatever the hour: at night the pet sleeps in its bed.
    server.ambience.isDay = () => true;
    await until(() => !!pet(ada) && !!pet(olga));
    expect(pet(ada)).toMatchObject({ id: 'pet', kind: 'dog', name: 'Bit', pats: expect.any(Number) });
    const from = { x: pet(ada)!.x, y: pet(ada)!.y };
    // The test office moves it by hand only (`petTickMs: 0`).
    const now = Date.now();
    let t = now;
    server.ambience.pet.now = () => t;
    for (let i = 0; i < 6000 && pet(ada)!.x === from.x && pet(ada)!.y === from.y; i++) { t += 100; server.ambience.pet.tick(); if (i % 200 === 0) await sleep(5); }
    await until(() => pet(ada)!.x !== from.x || pet(ada)!.y !== from.y);
    server.ambience.pet.now = Date.now;
  });

  it('is in nobody conversation, however close it comes', async () => {
    await until(() => !!pet(ada));
    // Put next to Ada: she stays alone.
    const s = server.ambience.pet.state!;
    s.path = []; s.restUntil = Number.MAX_SAFE_INTEGER;
    const me = ada.me;
    const spot = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dy]) => [me.x + dx, me.y + dy]).find(([x, y]) => server.runtime.floor.blocked[y * server.runtime.floor.width + x] === 0)!;
    s.x = spot[0]; s.y = spot[1];
    server.runtime.updatePet({ x: spot[0], y: spot[1] });
    await until(() => pet(ada)!.x === spot[0] && pet(ada)!.y === spot[1]);
    await sleep(400);
    expect([...server.runtime.groups()].filter(g => g.memberIds.includes(ada.memberId) && g.memberIds.length > 1)).toEqual([]);
    expect(ada.mirror.confirmed.table('group').size).toBe([...server.runtime.groups()].length);
    for (const g of server.runtime.groups()) expect(g.memberIds).not.toContain('pet');
  });

  it('shows hearts to everyone when petted, not more often than allowed', async () => {
    server.ambience.isDay = () => true;
    await until(() => !!pet(ada));
    const before = pet(olga)!.pats;
    expect(await ada.result(ada.act('pet.pat'))).toEqual([true, undefined]);
    await until(() => pet(olga)!.pats === before + 1);
    expect((await ada.result(ada.act('pet.pat')))[0]).toBe(false);
    await sleep(800);
    expect((await olga.result(olga.act('pet.pat')))[0]).toBe(true);
    await until(() => pet(ada)!.pats === before + 2);
  });

  it('takes the pet away for everyone when switched off, refuses petting then, and lets it out again', async () => {
    await until(() => !!pet(ada));
    expect((await olga.http('POST', '/api/admin/settings', { officePet: false })).json).toMatchObject({ ok: true, officePet: false });
    await until(() => !pet(ada) && !pet(olga) && space(ada).officePet === false);
    expect((await ada.result(ada.act('pet.pat')))[0]).toBe(false);
    // A page that connects now gets none.
    const late = await new TestClient(server.base).devLogin('Late');
    await late.connect();
    expect(pet(late)).toBeUndefined();
    await olga.http('POST', '/api/admin/settings', { officePet: true });
    await until(() => !!pet(late) && !!pet(ada));
    late.close();
  });
});

describe('an office that is told not to read the weather', () => {
  it('asks nobody and starts with no weather, the pet out', async () => {
    const server = await startServer({ weather: null });
    try {
      const c = await new TestClient(server.base).devLogin('Olga');
      await c.connect();
      expect(c.mirror.confirmed.get('space', 'main')!.weather).toBeNull();
      expect(server.ambience.weather).toBeNull();
      expect(c.mirror.confirmed.get('pet', 'pet')).toMatchObject({ kind: 'dog', name: 'Bit' });
      c.close();
    } finally { await server.close(); }
  });

  it('lets no pet out and asks for no weather where the owners switched both off before the start', async () => {
    const stub = await standIn();
    const first = await startServer({ weather: { ...WEATHER_DEFAULTS, url: stub.url } });
    const dbPath = first.config.dbPath;
    const owner = await new TestClient(first.base).devLogin('Olga');
    await owner.http('POST', '/api/admin/settings', { ambience: false, officePet: false });
    await first.close();
    const before = stub.asked.length;
    const again = await startServer({ dbPath, weather: { ...WEATHER_DEFAULTS, url: stub.url } });
    try {
      const c = await new TestClient(again.base).devLogin('Olga');
      await c.connect();
      await sleep(200);
      expect(c.mirror.confirmed.get('pet', 'pet')).toBeUndefined();
      expect(c.mirror.confirmed.get('space', 'main')!.weather).toBeNull();
      expect(stub.asked.length).toBe(before);
      c.close();
    } finally { await again.close(); await stub.close(); }
  });
});
