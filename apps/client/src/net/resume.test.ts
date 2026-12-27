import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TIMEOUT_MS } from '@vo/shared';
import { idleAway } from '../input/idle.ts';
import { NO_TOKEN_TRIES, confirmFinal, resumeStep } from './resume.ts';
import { createSession, sameTeamsUser, type SessionDeps } from './session.ts';
import { FOLLOWED_KEY, createLinkTarget, type Store } from './target.ts';

describe('coming back from suspension in Teams', () => {
  const live = { running: true, phase: 'live', open: true, silentMs: 1000 };
  it('looks at the session behind the page when the connection is alive', () => {
    expect(resumeStep(live)).toBe('check');
  });
  it('opens a connection that was lost or has gone silent again at once', () => {
    expect(resumeStep({ ...live, open: false })).toBe('reconnect');
    expect(resumeStep({ ...live, phase: 'reconnecting', open: false })).toBe('reconnect');
    expect(resumeStep({ ...live, silentMs: TIMEOUT_MS + 1 })).toBe('reconnect');
  });
  it('starts again from the gate, and leaves a page that is over as it is', () => {
    expect(resumeStep({ ...live, phase: 'signin', open: false })).toBe('boot');
    expect(resumeStep({ ...live, phase: 'loading', open: false })).toBe('boot');
    expect(resumeStep({ ...live, running: false })).toBe('nothing');
    expect(resumeStep({ ...live, phase: 'ended' })).toBe('nothing');
  });
});

describe('a deep link opened while the page was suspended', () => {
  function memory(): Store { const d = new Map<string, string>(); return { getItem: k => d.get(k) ?? null, setItem: (k, v) => { d.set(k, v); }, removeItem: k => { d.delete(k); } }; }
  it('is followed after the resume, and the one already followed is not followed again', async () => {
    let sub: string | null = 'room:3';
    const store = memory();
    const link = createLinkTarget({ search: '?inTeams=1', store, subPage: async () => sub });
    expect(await link.peek()).toEqual({ kind: 'room', id: '3' });
    link.done();
    expect(store.getItem(FOLLOWED_KEY)).toBe('room:3');
    // Resumed with the same deep link: nothing to follow.
    link.again();
    expect(await link.peek()).toBeNull();
    // Resumed with a new one.
    sub = 'member:m_9';
    link.again();
    expect(await link.peek()).toEqual({ kind: 'member', id: 'm_9' });
  });
  it('after a resume only Teams counts, not the address the page was opened with', async () => {
    const link = createLinkTarget({ search: '?to=room:7', store: memory(), subPage: async () => null });
    expect(await link.peek()).toEqual({ kind: 'room', id: '7' });
    link.done();
    link.again();
    expect(await link.peek()).toBeNull();
  });
});

describe('idle is no status, except where the whole machine is measured', () => {
  it('only the desktop app tells', () => {
    expect(idleAway(-1)).toBeNull();
    expect(idleAway(10)).toBe(false);
    expect(idleAway(6 * 60)).toBe(true);
  });
});

describe('a reload inside Teams takes up the session it still holds', () => {
  interface Call { method: string; path: string; key: string | null }
  let clock = 0;
  beforeEach(() => { clock = 1_000_000; });
  afterEach(() => { vi.restoreAllMocks(); });
  const now = () => clock;
  function office(me: (key: string | null) => { status: number; json?: any }, trade: () => { status: number; json?: any }) {
    const calls: Call[] = [];
    const fetch: SessionDeps['fetch'] = async (path, init) => {
      const auth = (init.headers as Record<string, string>).authorization ?? null;
      const key = auth ? auth.replace('Bearer ', '') : null;
      calls.push({ method: init.method ?? 'GET', path, key });
      const r = path === '/api/me' ? me(key) : path === '/api/auth/teams' ? trade() : { status: 404 };
      return { status: r.status, json: async () => r.json ?? null, headers: new Headers() };
    };
    return { calls, fetch };
  }
  const ada = { oid: 'OID-ADA', tid: 'tenant' };
  const adaMe = { status: 200, json: { memberId: 'a', user: { teamsUser: { oid: 'oid-ada', tid: 'TENANT' } } } };
  const granted = (memberId: string) => ({ status: 200, json: { ok: true, memberId, session: { token: `key-${memberId}`, expiresIn: 3600 } } });

  it('at once, when it is the person Teams shows the page to, and Teams vouches behind it', async () => {
    let tradeDone!: () => void;
    const traded = new Promise<void>(r => { tradeDone = r; });
    const o = office(() => adaMe, () => granted('a'));
    const session = createSession({ fetch: o.fetch, now, teamsToken: () => traded.then(() => 'teams-token') });
    const found = await session.start({ teams: true, who: Promise.resolve(ada) });
    // The office is open before Teams handed over a token.
    expect(found).toMatchObject({ ok: true, me: { memberId: 'a' } });
    expect(o.calls.map(c => `${c.method} ${c.path}`)).toEqual(['GET /api/me']);
    expect(session.renewable).toBe(true);
    tradeDone();
    const t = await (found as { confirm: Promise<any> }).confirm;
    expect(t).toMatchObject({ ok: true, json: { memberId: 'a' } });
    expect(o.calls.map(c => c.path)).toEqual(['/api/me', '/api/auth/teams']);
  });

  it('not when the session is somebody else\'s: then Teams is asked first, as always', async () => {
    const o = office(key => (key === 'key-b' ? { status: 200, json: { memberId: 'b' } } : adaMe), () => granted('b'));
    const session = createSession({ fetch: o.fetch, now, teamsToken: async () => 'teams-token-of-b' });
    const found = await session.start({ teams: true, who: Promise.resolve({ oid: 'oid-ben', tid: 'tenant' }) });
    expect(found).toEqual({ ok: true, me: { memberId: 'b' } });
    expect(o.calls.map(c => `${c.method} ${c.path} ${c.key}`)).toEqual(['GET /api/me null', 'POST /api/auth/teams null', 'GET /api/me key-b']);
  });

  it('not without a session (no cookie in this frame), and not when Teams does not say who it is', async () => {
    for (const [me, who] of [[{ status: 401, json: { code: 'not_signed_in' } }, ada], [adaMe, null]] as const) {
      const o = office(key => (key ? adaMe : me), () => granted('a'));
      const session = createSession({ fetch: o.fetch, now, teamsToken: async () => 't' });
      const found = await session.start({ teams: true, who: Promise.resolve(who) });
      expect(found).toMatchObject({ ok: true, me: { memberId: 'a' } });
      expect((found as { confirm?: unknown }).confirm).toBeUndefined();
      expect(o.calls.map(c => c.path)).toEqual(['/api/me', '/api/auth/teams', '/api/me']);
    }
  });

  it('compares the ids of Microsoft without case, and nothing that is missing', () => {
    expect(sameTeamsUser({ oid: 'A', tid: 'T' }, { oid: 'a', tid: 't' })).toBe(true);
    expect(sameTeamsUser({ oid: 'a', tid: 'T2' }, { oid: 'a', tid: 't' })).toBe(false);
    expect(sameTeamsUser({ oid: '', tid: '' }, { oid: '', tid: '' })).toBe(false);
    expect(sameTeamsUser(null, { oid: 'a', tid: 't' })).toBe(false);
    expect(sameTeamsUser({ oid: 'a', tid: 't' }, null)).toBe(false);
    expect(sameTeamsUser({ oid: 1, tid: 't' }, { oid: '1', tid: 't' })).toBe(false);
  });
});

describe('the trade behind a session taken up at once', () => {
  it('ends the session at a refusal, never at a hiccup, and when Teams hands over no token time after time', () => {
    expect(confirmFinal('token-rejected', 1)).toBe(true);
    expect(confirmFinal('no-session', 1)).toBe(true);
    for (let i = 1; i < 20; i++) { expect(confirmFinal('unreachable', i)).toBe(false); expect(confirmFinal('rate-limited', i)).toBe(false); expect(confirmFinal('no-answer', i)).toBe(false); }
    for (let i = 1; i < NO_TOKEN_TRIES; i++) expect(confirmFinal('no-token', i)).toBe(false);
    expect(confirmFinal('no-token', NO_TOKEN_TRIES)).toBe(true);
  });
});
