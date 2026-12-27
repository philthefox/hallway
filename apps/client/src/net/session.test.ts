import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TeamsHostError } from './problem.ts';
import { BACKOFF_START_MS, MAX_TRADES, createSession, type SessionDeps } from './session.ts';

interface Call { method: string; path: string; key: string | null; body: any }
type Reply = { status: number; json?: any; headers?: Record<string, string> };

/** An office made up for the test: answers by path, and remembers what it was asked. */
function fakeOffice(answer: (call: Call) => Reply | Promise<Reply>) {
  const calls: Call[] = [];
  const fetch: SessionDeps['fetch'] = async (path, init) => {
    const auth = (init.headers as Record<string, string>).authorization ?? null;
    const call: Call = { method: init.method ?? 'GET', path, key: auth ? auth.replace('Bearer ', '') : null, body: init.body ? JSON.parse(String(init.body)) : null };
    calls.push(call);
    const r = await answer(call);
    return { status: r.status, json: async () => r.json ?? null, headers: new Headers(r.headers ?? {}) };
  };
  return { calls, fetch, trades: () => calls.filter(c => c.path === '/api/auth/teams') };
}
const granted = (token: string, expiresIn = 900): Reply => ({ status: 200, json: { ok: true, teamsConnected: false, teamsChoice: 'unset', session: { token, expiresIn } } });

let clock = 0;
const now = () => clock;
beforeEach(() => { clock = 1_000_000; vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('signing in when the page starts', () => {
  it('inside Teams trades the Teams token first and never trusts a session that was already there', async () => {
    // The cookie of person A is still in this Teams client: without a key the office says "A".
    const office = fakeOffice(c => {
      if (c.path === '/api/auth/teams') return granted('key-of-b');
      if (c.path === '/api/me') return { status: 200, json: { memberId: c.key === 'key-of-b' ? 'b' : 'a' } };
      return { status: 404 };
    });
    const session = createSession({ fetch: office.fetch, now, teamsToken: async () => 'teams-token-of-b' });
    const found = await session.start({ teams: true });
    expect(office.calls.map(c => `${c.method} ${c.path}`)).toEqual(['POST /api/auth/teams', 'GET /api/me']);
    expect(office.calls[0]).toMatchObject({ key: null, body: { token: 'teams-token-of-b' } });
    expect(office.calls[1].key).toBe('key-of-b');
    expect(found).toEqual({ ok: true, me: { memberId: 'b' } });
    expect(session.renewable).toBe(true);
  });

  it('inside Teams a refused token is not papered over by the session of somebody else', async () => {
    const office = fakeOffice(c => (c.path === '/api/auth/teams'
      ? { status: 401, json: { error: 'whatever the words are', code: 'token_rejected' } }
      : { status: 200, json: { memberId: 'a', devLogin: true } }));
    const session = createSession({ fetch: office.fetch, now, teamsToken: async () => 't' });
    const found = await session.start({ teams: true });
    expect(found).toMatchObject({ ok: false, problem: 'token-rejected', answer: { devLogin: true } });
    expect(session.renewable).toBe(false);
  });

  it('outside Teams asks who is signed in and trades nothing', async () => {
    const teamsToken = vi.fn(async () => 't');
    const office = fakeOffice(() => ({ status: 401, json: { code: 'not_signed_in', sso: true } }));
    const session = createSession({ fetch: office.fetch, now, teamsToken });
    expect(await session.start({ teams: false })).toEqual({ ok: false, problem: null, detail: '', answer: { code: 'not_signed_in', sso: true } });
    expect(teamsToken).not.toHaveBeenCalled();
    expect(office.calls).toHaveLength(1);
  });

  it('says which problem it is: no answer from Teams, no token, office down, switched off, session not kept', async () => {
    const start = async (teamsToken: () => Promise<string>, answer: (c: Call) => Reply | Promise<Reply>) => {
      const found = await createSession({ fetch: fakeOffice(answer).fetch, now, teamsToken }).start({ teams: true });
      return found.ok ? 'ok' : found.problem;
    };
    const ok = async () => 't';
    expect(await start(async () => { throw new TeamsHostError('no-answer', 'x'); }, () => ({ status: 200 }))).toBe('no-answer');
    expect(await start(async () => { throw new TeamsHostError('no-token', 'x'); }, () => ({ status: 200 }))).toBe('no-token');
    expect(await start(ok, () => { throw new TypeError('Failed to fetch'); })).toBe('unreachable');
    expect(await start(ok, () => ({ status: 502 }))).toBe('unreachable');
    expect(await start(ok, () => ({ status: 404, json: { code: 'teams_app_disabled' } }))).toBe('disabled');
    expect(await start(ok, () => ({ status: 429, json: { code: 'rate_limited', retryAfter: 20 } }))).toBe('rate-limited');
    expect(await start(ok, c => (c.path === '/api/auth/teams' ? granted('k') : { status: 401, json: { code: 'not_signed_in' } }))).toBe('no-session');
  });
});

describe('trading and renewing', () => {
  it('calls at the same time share one trade', async () => {
    let signedIn = false;
    const office = fakeOffice(async c => {
      if (c.path === '/api/auth/teams') { await new Promise(r => setTimeout(r, 50)); signedIn = true; return granted('k2'); }
      return c.key === 'k2' && signedIn ? { status: 200, json: { path: c.path } } : { status: 401, json: { code: 'not_signed_in' } };
    });
    const teamsToken = vi.fn(async () => 't');
    const session = createSession({ fetch: office.fetch, now, teamsToken });
    // Signed in through Teams once, then the office forgets the key.
    office.calls.length = 0;
    const first = session.start({ teams: true });
    await vi.advanceTimersByTimeAsync(50);
    await first;
    signedIn = false;
    const all = Promise.all([session.api('GET', '/api/a'), session.api('GET', '/api/b'), session.api('POST', '/api/c', { x: 1 })]);
    await vi.advanceTimersByTimeAsync(50);
    const answers = await all;
    expect(answers.map(a => a.status)).toEqual([200, 200, 200]);
    expect(office.trades()).toHaveLength(2); // one at the start, one for all three
    expect(teamsToken).toHaveBeenCalledTimes(2);
  });

  it('a token request that never settles times out, and later calls recover', async () => {
    let hang = true;
    const office = fakeOffice(c => (c.path === '/api/auth/teams' ? granted('k') : { status: 200, json: {} }));
    const session = createSession({ fetch: office.fetch, now, tokenTimeoutMs: 5000, teamsToken: () => (hang ? new Promise<string>(() => {}) : Promise.resolve('t')) });
    const a = session.trade(), b = session.trade();
    expect(a).toBe(b);
    await vi.advanceTimersByTimeAsync(5000);
    expect(await a).toMatchObject({ ok: false, problem: 'no-token' });
    expect(office.calls).toHaveLength(0);
    // Teams is back. A person pressing "Try again" does not wait for the page's own back-off.
    hang = false;
    expect(await session.trade(true)).toMatchObject({ ok: true });
    // And without anyone pressing anything, the next try comes once the wait is over.
    hang = true;
    const c = session.trade(true);
    await vi.advanceTimersByTimeAsync(5000);
    expect((await c).ok).toBe(false);
    hang = false;
    expect(await session.trade()).toMatchObject({ ok: false, problem: 'no-token' }); // still waiting: no new trade
    clock += BACKOFF_START_MS;
    expect(await session.trade()).toMatchObject({ ok: true });
  });

  it('a 429 on renewal keeps the old key, waits as long as the office asks, and is not "signed out"', async () => {
    let limit = false;
    const office = fakeOffice(c => {
      if (c.path === '/api/auth/teams') return limit ? { status: 429, json: { code: 'rate_limited' }, headers: { 'retry-after': '40' } } : granted(`k${office.trades().length}`, 900);
      return c.key ? { status: 200, json: { key: c.key } } : { status: 401, json: { code: 'not_signed_in' } };
    });
    const session = createSession({ fetch: office.fetch, now, teamsToken: async () => 't' });
    await session.start({ teams: true });
    expect(office.trades()).toHaveLength(1);

    // 20 seconds before the key runs out it is renewed, and the office says "too many".
    limit = true;
    clock += 880_000;
    const r1 = await session.api('GET', '/api/x');
    expect(office.trades()).toHaveLength(2);
    expect(office.trades()[1].key).toBeNull(); // the trade itself goes without the old key
    expect(r1).toMatchObject({ status: 200, json: { key: 'k1' } }); // everything else still with it
    expect(r1.renewal).toBeUndefined();

    // More requests inside the wait start no further trades.
    clock += 10_000;
    await session.api('GET', '/api/y'); await session.api('GET', '/api/z');
    expect(office.trades()).toHaveLength(2);

    // The key has run out now and the wait has not: not signed in, but only for the moment.
    clock += 15_000;
    const r2 = await session.api('GET', '/api/x');
    expect(r2.status).toBe(401);
    expect(r2.renewal).toMatchObject({ problem: 'rate-limited', final: false });
    expect(office.trades()).toHaveLength(2);
    // Not even a click on "Try again" goes around a wait the office asked for.
    expect(await session.trade(true)).toMatchObject({ ok: false, problem: 'rate-limited' });
    expect(office.trades()).toHaveLength(2);

    // 40 seconds after the 429 the next request renews and goes through.
    clock += 15_000;
    limit = false;
    const r3 = await session.api('GET', '/api/x');
    expect(office.trades()).toHaveLength(3);
    expect(r3).toMatchObject({ status: 200, json: { key: 'k3' } });
  });

  it('backs off between failed renewals and gives up after a few, until a person asks again', async () => {
    let down = false;
    const office = fakeOffice(c => {
      if (c.path === '/api/auth/teams') return down ? { status: 503 } : granted('k', 60);
      return { status: 401, json: { code: 'not_signed_in' } };
    });
    const session = createSession({ fetch: office.fetch, now, teamsToken: async () => 't' });
    await session.trade();
    down = true;
    const finals: boolean[] = [];
    for (let i = 0; i < MAX_TRADES; i++) {
      const r = await session.api('POST', '/api/socket-token');
      expect(r.renewal?.problem).toBe('unreachable');
      finals.push(r.renewal!.final);
      // Asked again at once: no new trade.
      const before = office.trades().length;
      await session.api('POST', '/api/socket-token');
      expect(office.trades()).toHaveLength(before);
      clock += 120_000;
    }
    expect(finals).toEqual([false, false, false, false, true]);
    expect(office.trades()).toHaveLength(1 + MAX_TRADES);
    down = false;
    expect(await session.trade(true)).toMatchObject({ ok: true });
  });

  it('a clear no from the office after a fresh Teams token is final, and the old key goes', async () => {
    let refuse = false;
    const office = fakeOffice(c => {
      if (c.path === '/api/auth/teams') return refuse ? { status: 401, json: { code: 'token_rejected' } } : granted('k', 900);
      return c.key && !refuse ? { status: 200 } : { status: 401, json: { code: 'not_signed_in' } };
    });
    const session = createSession({ fetch: office.fetch, now, teamsToken: async () => 't' });
    await session.start({ teams: true });
    refuse = true;
    const r = await session.api('POST', '/api/socket-token');
    expect(r.renewal).toMatchObject({ problem: 'token-rejected', final: true });
    office.calls.length = 0;
    clock += 120_000;
    await session.api('GET', '/api/x');
    expect(office.calls[0].key).toBeNull();
  });

  it('an office whose registration lacks the acct claim is a final no at the start, an office that cannot ask Microsoft is not', async () => {
    let code = 'teams_not_set_up';
    const office = fakeOffice(c => {
      if (c.path === '/api/auth/teams') return code === 'teams_not_set_up' ? { status: 401, json: { code } } : { status: 503, json: { code, retryAfter: 2 }, headers: { 'retry-after': '2' } };
      return { status: 401, json: { code: 'not_signed_in', devLogin: false, sso: true } };
    });
    const session = createSession({ fetch: office.fetch, now, teamsToken: async () => 't' });
    expect(await session.start({ teams: true })).toMatchObject({ ok: false, problem: 'not-set-up', detail: 'teams_not_set_up' });
    expect(session.renewable).toBe(false);
    code = 'signin_unavailable';
    clock += 120_000;
    expect(await session.trade(true)).toMatchObject({ ok: false, problem: 'unreachable' });
  });

  it('a trade that worked and a request that is still refused means the session did not hold', async () => {
    const office = fakeOffice(c => (c.path === '/api/auth/teams' ? granted('k') : { status: 401, json: { code: 'not_signed_in' } }));
    const session = createSession({ fetch: office.fetch, now, teamsToken: async () => 't' });
    await session.trade();
    expect((await session.api('POST', '/api/socket-token')).renewal).toEqual({ problem: 'no-session', detail: '', final: true });
  });

  it('never renews for the sign-in addresses themselves, nor for a session Teams did not vouch for', async () => {
    const teamsToken = vi.fn(async () => 't');
    const office = fakeOffice(() => ({ status: 401, json: { code: 'not_signed_in' } }));
    const session = createSession({ fetch: office.fetch, now, teamsToken });
    expect((await session.api('GET', '/api/me')).renewal).toBeUndefined();
    expect(teamsToken).not.toHaveBeenCalled();
  });
});

describe('a request that takes long', () => {
  it('is given no time limit by the page: a booking waits for the office as long as the office waits for Microsoft', async () => {
    const inits: RequestInit[] = [];
    const fetch: SessionDeps['fetch'] = async (_path, init) => { inits.push(init as RequestInit); return { status: 201, json: async () => ({ ok: true, booking: { id: 'b1' } }), headers: new Headers() }; };
    const session = createSession({ fetch, now: () => 0, teamsToken: async () => 't' });
    expect(await session.api('POST', '/api/rooms/5/bookings', { start: 'a', end: 'b' })).toMatchObject({ status: 201, json: { booking: { id: 'b1' } } });
    expect(inits).toHaveLength(1);
    expect(inits[0].signal ?? null).toBeNull();
  });
});
