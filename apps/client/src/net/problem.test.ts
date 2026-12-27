import { describe, expect, it, vi } from 'vitest';
import { TeamsHostError, contactAnswer, isTransient, problemOfAnswer, problemOfError, withTimeout } from './problem.ts';

describe('problem codes', () => {
  it('come from the code of the answer, whatever the words and the status are', () => {
    expect(problemOfAnswer(429, 'rate_limited')).toBe('rate-limited');
    expect(problemOfAnswer(404, 'teams_app_disabled')).toBe('disabled');
    expect(problemOfAnswer(401, 'token_rejected')).toBe('token-rejected');
    expect(problemOfAnswer(401, 'not_signed_in')).toBe('no-session');
    expect(problemOfAnswer(403, 'cross_site')).toBe('token-rejected');
    expect(problemOfAnswer(400, 'rate_limited')).toBe('rate-limited');
    expect(problemOfAnswer(401, 'teams_not_set_up')).toBe('not-set-up');
    // Accounts the office does not take through Teams, each said in its own words.
    expect(problemOfAnswer(401, 'guest_account')).toBe('guest-account');
    expect(problemOfAnswer(401, 'other_tenant')).toBe('other-tenant');
    expect(problemOfAnswer(503, 'signin_unavailable')).toBe('unreachable');
  });

  it('take a registration without the acct claim for final, and Microsoft not answering for passing', () => {
    // Refused with 401 like a bad token, but it is the office that has to change, not the person.
    expect(isTransient(problemOfAnswer(401, 'teams_not_set_up'))).toBe(false);
    expect(problemOfAnswer(401, 'teams_not_set_up')).not.toBe(problemOfAnswer(401, 'token_rejected'));
    // By the code, and by the status alone when a proxy in front answered instead of the office.
    expect(isTransient(problemOfAnswer(503, 'signin_unavailable'))).toBe(true);
    expect(isTransient(problemOfAnswer(200, 'signin_unavailable'))).toBe(true);
    expect(isTransient(problemOfAnswer(503))).toBe(true);
  });

  it('fall back to the status for an office that sends no code', () => {
    expect(problemOfAnswer(429)).toBe('rate-limited');
    expect(problemOfAnswer(404)).toBe('disabled');
    expect(problemOfAnswer(401)).toBe('token-rejected');
    expect(problemOfAnswer(400, 'something_new')).toBe('token-rejected');
    expect(problemOfAnswer(500)).toBe('unreachable');
    expect(problemOfAnswer(503, undefined)).toBe('unreachable');
    expect(problemOfAnswer(0)).toBe('unreachable');
  });

  it('come from the kind of error Teams threw, not from its message', () => {
    expect(problemOfError(new TeamsHostError('no-answer', 'did not say who you are'))).toBe('no-answer');
    expect(problemOfError(new TeamsHostError('no-token', 'Teams did not answer'))).toBe('no-token');
    expect(problemOfError(new Error('Teams did not answer'))).toBe('no-token');
    expect(problemOfError('CancelledByUser')).toBe('no-token');
  });

  it('tell what may pass on its own from what needs a person', () => {
    expect((['no-answer', 'no-token', 'unreachable', 'rate-limited'] as const).every(isTransient)).toBe(true);
    expect((['token-rejected', 'no-session', 'disabled', 'not-set-up'] as const).some(isTransient)).toBe(false);
  });
});

describe('withTimeout', () => {
  it('fails a promise that never settles and passes one that does', async () => {
    vi.useFakeTimers();
    try {
      const late = withTimeout(new Promise(() => {}), 1000, () => new TeamsHostError('no-token', 'late'));
      const seen = late.catch(e => e);
      await vi.advanceTimersByTimeAsync(1000);
      expect(await seen).toBeInstanceOf(TeamsHostError);
      await expect(withTimeout(Promise.resolve(7), 1000, () => new Error('late'))).resolves.toBe(7);
      await expect(withTimeout(Promise.reject(new Error('own')), 1000, () => new Error('late'))).rejects.toThrow('own');
      expect(vi.getTimerCount()).toBe(0);
    } finally { vi.useRealTimers(); }
  });
});

describe('the work address of a colleague', () => {
  it('is remembered for a yes and for "none known", and asked again after anything else', () => {
    expect(contactAnswer(200, { email: 'a@example.com' })).toEqual({ email: 'a@example.com', keep: true });
    expect(contactAnswer(200, { email: '' })).toEqual({ email: null, keep: true });
    expect(contactAnswer(404, { error: 'no address known' })).toEqual({ email: null, keep: true });
    for (const status of [401, 403, 429, 500, 502]) expect(contactAnswer(status, null)).toEqual({ email: null, keep: false });
  });
});
