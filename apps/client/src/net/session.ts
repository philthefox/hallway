import { TeamsHostError, isTransient, messageOf, problemOfAnswer, problemOfError, withTimeout, type Problem } from './problem.ts';

/**
 * The session of the page with the office: every request goes through here. Inside Teams it also
 * trades the token Teams gives the page for a session and renews it without anyone noticing.
 * Nothing here touches the page itself, so it runs in a test with a made-up `fetch` and clock.
 */
export interface SessionDeps {
  fetch: (path: string, init: RequestInit) => Promise<Pick<Response, 'status' | 'json' | 'headers'>>;
  /** A token for the person signed in to Teams. */
  teamsToken: () => Promise<string>;
  now?: () => number;
  /** How long Teams may take to hand over a token. */
  tokenTimeoutMs?: number;
  /** How long the office may take to answer a trade. */
  tradeTimeoutMs?: number;
}

export interface Renewal { problem: Problem; detail: string; /** Trying again on its own is over: the person has to be told. */ final: boolean }
export interface Answer<T = any> {
  status: number; json: T;
  /** Seconds the office asks to wait, on a 429. */
  retryAfter?: number;
  /** Set when the answer is a 401 that renewing the session did not cure. */
  renewal?: Renewal;
}
export interface TradeFailure { ok: false; problem: Problem; detail: string; /** Milliseconds until the next trade is made. */ retryIn: number }
export type Trade = { ok: true; json: any } | TradeFailure;
export type Start =
  /** `confirm`: the trade with Teams that still runs behind a session taken up at once (`start` with `who`). */
  | { ok: true; me: any; confirm?: Promise<Trade> }
  | { ok: false; problem: Problem | null; detail: string; /** The answer of `/api/me`, for the sign-in methods it names. Null when there was none. */ answer: any };

/** A key is replaced this long before it runs out. */
export const RENEW_EARLY_MS = 30000;
/** After a failed trade the next one waits: this long at first, twice as long each time, up to the cap. */
export const BACKOFF_START_MS = 2000;
export const BACKOFF_CAP_MS = 60000;
/** After this many failed trades in a row the page stops trying on its own and says so. */
export const MAX_TRADES = 5;
const RATE_LIMIT_DEFAULT_S = 30;
const RATE_LIMIT_CAP_S = 600;

export function createSession(deps: SessionDeps) {
  const now = deps.now ?? Date.now;
  const tokenTimeoutMs = deps.tokenTimeoutMs ?? 15000;
  const tradeTimeoutMs = deps.tradeTimeoutMs ?? 20000;
  /**
   * Inside Teams the session may not survive as a cookie: some Teams clients do not send the cookie
   * of an embedded page back. The server therefore also hands the session out as a key. It is kept
   * here, in memory only, and sent in a header. It never goes into an address or into storage.
   */
  let bearer: { token: string; expires: number } | null = null;
  /** Once signed in through Teams, a session that ran out is renewed without anyone noticing. */
  let renewable = false;
  let trading: Promise<Trade> | null = null;
  let failures = 0;
  let blockedUntil = 0;
  /** The wait was asked for by the office, not chosen by the page. */
  let limited = false;
  let last: TradeFailure | null = null;

  async function send(method: string, path: string, body?: unknown, opts: { key?: boolean; timeoutMs?: number } = {}): Promise<Answer> {
    // A key that ran out is of no use, and the office would judge the request by it alone.
    const key = opts.key !== false && bearer && bearer.expires > now() ? bearer.token : null;
    const res = await deps.fetch(path, {
      method, credentials: 'same-origin',
      headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(key ? { authorization: `Bearer ${key}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      ...(opts.timeoutMs && typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function' ? { signal: AbortSignal.timeout(opts.timeoutMs) } : {}),
    });
    let json: any = null;
    try { json = await res.json(); } catch { /* empty body */ }
    const answer: Answer = { status: res.status, json };
    if (res.status === 429) answer.retryAfter = Number(json?.retryAfter) || Number(res.headers?.get('retry-after')) || 0;
    return answer;
  }

  /** A fresh token from Teams. Fails after a while when Teams never answers, so nothing waits for ever. */
  function teamsToken(): Promise<string> {
    return withTimeout(
      Promise.resolve().then(() => deps.teamsToken()), tokenTimeoutMs,
      () => new TeamsHostError('no-token', 'Teams did not hand over a token in time'),
    );
  }

  function failed(problem: Problem, detail: string, retryAfter = 0): TradeFailure {
    failures++;
    limited = problem === 'rate-limited';
    const retryIn = limited
      ? Math.min(RATE_LIMIT_CAP_S, Math.max(1, retryAfter || RATE_LIMIT_DEFAULT_S)) * 1000
      : Math.min(BACKOFF_CAP_MS, BACKOFF_START_MS * 2 ** (failures - 1));
    blockedUntil = now() + retryIn;
    last = { ok: false, problem, detail, retryIn };
    return last;
  }

  async function runTrade(): Promise<Trade> {
    let token: string;
    try { token = await teamsToken(); } catch (err) { return failed(problemOfError(err), messageOf(err)); }
    let r: Answer;
    // The key in hand does not go along: the office would judge the request by it. It is kept for
    // everything else until the new one has arrived.
    try { r = await send('POST', '/api/auth/teams', { token }, { key: false, timeoutMs: tradeTimeoutMs }); } catch (err) { return failed('unreachable', messageOf(err)); }
    if (r.status === 200) {
      const s = r.json?.session;
      if (s && typeof s.token === 'string') bearer = { token: s.token, expires: now() + (Number(s.expiresIn) || 60) * 1000 };
      failures = 0; blockedUntil = 0; limited = false; last = null;
      renewable = true;
      return { ok: true, json: r.json };
    }
    const problem = problemOfAnswer(r.status, r.json?.code);
    // Teams vouched with a fresh token and the office said no: the old key must not outlive that.
    if (!isTransient(problem)) bearer = null;
    return failed(problem, String(r.json?.code ?? r.json?.error ?? r.status), r.retryAfter);
  }

  /**
   * Trades the token Teams gives the page for a session of the office. Calls at the same time share
   * one trade. After a failure the next trade waits, so a row of requests does not start a row of
   * trades. `force` is a person asking: the page's own wait is skipped, one the office set is not.
   */
  function trade(force = false): Promise<Trade> {
    if (trading) return trading;
    const wait = blockedUntil - now();
    if (wait > 0 && last && (!force || limited)) return Promise.resolve({ ...last, retryIn: wait });
    if (force) failures = 0;
    const run = runTrade().finally(() => { if (trading === run) trading = null; });
    trading = run;
    return run;
  }

  async function api<T = any>(method: string, path: string, body?: unknown): Promise<Answer<T>> {
    // A key that is about to run out is replaced before it is used. If that fails, the old one serves as long as it lasts.
    if (renewable && bearer && bearer.expires - RENEW_EARLY_MS < now()) await trade();
    let r = await send(method, path, body);
    // Signed out in the middle of things: inside Teams, Teams vouches for the person again.
    if (r.status === 401 && renewable && !path.startsWith('/api/auth/')) {
      const t = await trade();
      if (t.ok) {
        r = await send(method, path, body);
        if (r.status === 401) r.renewal = { problem: 'no-session', detail: '', final: true };
      } else {
        r.renewal = { problem: t.problem, detail: t.detail, final: !isTransient(t.problem) || failures >= MAX_TRADES };
      }
    }
    return r;
  }

  /**
   * Finds out who is in front of the page when it starts. Inside Teams, Teams is the authority: its
   * token is traded before any session is trusted, so a cookie left by the person who used this
   * Teams client before never decides who somebody is. Elsewhere the session of the browser counts.
   */
  /**
   * Inside Teams, after a reload: the session the page still holds (the cookie inside Teams) is taken
   * up at once when it is the one of the person Teams shows the page to (`who`, from the context of
   * Teams). The trade with Teams still happens, behind it (`confirm`): it renews the session and, when
   * Teams names somebody else after all, ends the other's session on the server. Null: no such
   * session here (no cookie, a browser that keeps none in a frame, another person), and the page
   * trades first as always.
   */
  async function quick(who: Promise<{ oid: string; tid: string } | null>): Promise<Start | null> {
    let r: Answer, person: { oid: string; tid: string } | null;
    try { [r, person] = await Promise.all([send('GET', '/api/me', undefined, { key: false, timeoutMs: tradeTimeoutMs }), who]); } catch { return null; }
    if (!sameTeamsUser(r.status === 200 ? r.json?.user?.teamsUser : null, person)) return null;
    renewable = true;
    return { ok: true, me: r.json, confirm: trade(true) };
  }

  async function start(opts: { teams: boolean; who?: Promise<{ oid: string; tid: string } | null> }): Promise<Start> {
    if (opts.teams && opts.who) {
      const fast = await quick(opts.who);
      if (fast) return fast;
    }
    if (opts.teams) {
      const t = await trade(true);
      if (!t.ok) {
        // Asked only for the sign-in methods the office names. Whoever it says is signed in is not believed.
        let answer: any = null;
        try { answer = (await send('GET', '/api/me', undefined, { key: false, timeoutMs: tradeTimeoutMs })).json; } catch { /* no answer */ }
        return { ok: false, problem: t.problem, detail: t.detail, answer };
      }
    }
    let r: Answer;
    try { r = await send('GET', '/api/me'); } catch (err) { return { ok: false, problem: 'unreachable', detail: messageOf(err), answer: null }; }
    if (r.status === 200) return { ok: true, me: r.json };
    if (r.status >= 500) return { ok: false, problem: 'unreachable', detail: String(r.status), answer: r.json };
    // Inside Teams the trade just worked, and the request after it is not signed in.
    return { ok: false, problem: opts.teams ? 'no-session' : null, detail: '', answer: r.json };
  }

  return {
    api, trade, start, teamsToken,
    /** Whether the session is one Teams vouched for, to be renewed through Teams. */
    get renewable(): boolean { return renewable; },
    /** Signing out: the key goes, and nothing is renewed any more. */
    forget(): void { bearer = null; renewable = false; failures = 0; blockedUntil = 0; limited = false; last = null; },
  };
}

export type Session = ReturnType<typeof createSession>;

/** Whether the account a session belongs to (`/api/me`, `user.teamsUser`) is the one Teams shows the page to. Ids of Microsoft compare without case. */
export function sameTeamsUser(held: { oid?: unknown; tid?: unknown } | null | undefined, shown: { oid: string; tid: string } | null | undefined): boolean {
  if (!held || !shown || typeof held.oid !== 'string' || typeof held.tid !== 'string' || !held.oid || !held.tid || !shown.oid || !shown.tid) return false;
  return held.oid.toLowerCase() === shown.oid.toLowerCase() && held.tid.toLowerCase() === shown.tid.toLowerCase();
}
