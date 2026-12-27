/**
 * Why signing in did not work, as a code. The screens choose their words from the code, so nothing
 * here or on the server has to be recognised by its wording. No browser is needed for this file.
 */
export type Problem =
  /** Teams does not answer the page at all. */
  | 'no-answer'
  /** Teams answers, but hands over no token for the person. */
  | 'no-token'
  /** The office looked at the token of Teams and said no. */
  | 'token-rejected'
  /** Signed in, and the very next request was not: the session did not hold. */
  | 'no-session'
  /** The office itself gives no answer, or a broken one. */
  | 'unreachable'
  /** Too many sign-ins from this network. */
  | 'rate-limited'
  /** The office is not switched on as a Teams app. */
  | 'disabled'
  /** The app registration at Microsoft does not say yet whether an account is a guest, so the office lets nobody in through Teams. */
  | 'not-set-up'
  /** An owner blocked this account. */
  | 'blocked'
  /** The account is a guest in the organisation's Microsoft directory: those come in with an invitation. */
  | 'guest-account'
  /** The account belongs to another organisation. */
  | 'other-tenant';

/** What the Teams library failed at. Thrown by teamsHost, so nobody has to read the message. */
export class TeamsHostError extends Error {
  constructor(readonly code: 'no-answer' | 'no-token', message: string) { super(message); this.name = 'TeamsHostError'; }
}

/**
 * A problem that may be gone the next time: worth trying again without asking the person. The
 * others are final until someone changes something: the person, or whoever runs the office.
 */
export const isTransient = (p: Problem): boolean => p === 'no-answer' || p === 'no-token' || p === 'unreachable' || p === 'rate-limited';

/** The problem behind an answer of the office that is not a success: from its `code`, else from the status. */
export function problemOfAnswer(status: number, code?: unknown): Problem {
  switch (code) {
    case 'rate_limited': return 'rate-limited';
    case 'teams_app_disabled': return 'disabled';
    case 'token_rejected': return 'token-rejected';
    case 'not_signed_in': return 'no-session';
    // The office took the page for a stranger. Nothing the person can wait out.
    case 'cross_site': return 'token-rejected';
    // Nothing is wrong with the person or their token. Trying again changes nothing until the registration is updated.
    case 'teams_not_set_up': return 'not-set-up';
    case 'blocked': return 'blocked';
    case 'guest_account': return 'guest-account';
    case 'other_tenant': return 'other-tenant';
    // The office could not ask Microsoft (503). It says "later", not "no".
    case 'signin_unavailable': return 'unreachable';
  }
  if (status === 429) return 'rate-limited';
  // An office without the Teams app does not know the address at all.
  if (status === 404) return 'disabled';
  if (status === 0 || status >= 500) return 'unreachable';
  return 'token-rejected';
}

/** The problem behind something thrown on the way to a token. */
export const problemOfError = (err: unknown): Problem => (err instanceof TeamsHostError ? err.code : 'no-token');

export const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** Settles like the promise, or fails with `late()` when it takes longer than `ms`. The timer never outlives it. */
export function withTimeout<T>(promise: Promise<T>, ms: number, late: () => Error): Promise<T> {
  return new Promise<T>((yes, no) => {
    const timer = setTimeout(() => no(late()), ms);
    promise.then(v => { clearTimeout(timer); yes(v); }, e => { clearTimeout(timer); no(e); });
  });
}

/**
 * What the answer to "which work address has this colleague" says. `keep` tells whether it may be
 * remembered: a yes and a plain "none known" may, a refusal for now or no answer may not.
 */
export function contactAnswer(status: number, json: any): { email: string | null; keep: boolean } {
  if (status === 200) return { email: typeof json?.email === 'string' && json.email ? json.email : null, keep: true };
  return { email: null, keep: status === 404 };
}
