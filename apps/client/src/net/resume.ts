import { TIMEOUT_MS } from '@vo/shared';
import { isTransient, type Problem } from './problem.ts';

/**
 * What the page does when Teams shows it again after it was suspended (net/teamsHost.ts). Nothing
 * here touches the page, so it runs in a test.
 *
 * - `nothing`: the page is over (signed out, removed, a newer version waits): it stays as it is.
 * - `boot`: the page never got into the office (it stood at the gate): it starts again.
 * - `reconnect`: the connection was lost while hidden, or has been silent for longer than a live one
 *   ever is: it is opened again at once, without the wait that follows a lost connection otherwise.
 *   The office kept the person where they were meanwhile (server `holdOf`), so nothing is announced.
 * - `check`: the connection is alive. The session is only looked at, behind the page.
 */
export type ResumeStep = 'nothing' | 'boot' | 'reconnect' | 'check';

export function resumeStep(s: { running: boolean; phase: string; open: boolean; silentMs: number }): ResumeStep {
  if (!s.running || s.phase === 'ended') return 'nothing';
  if (s.phase === 'loading' || s.phase === 'signin') return 'boot';
  if (!s.open || s.silentMs > TIMEOUT_MS) return 'reconnect';
  return 'check';
}

/** After so many trades in a row in which Teams handed over no token, a session taken up at once is given up (`confirmFinal`). */
export const NO_TOKEN_TRIES = 3;
/**
 * Whether a failed trade behind a session taken up at once (net/session.ts, `quick`) ends that
 * session: a refusal does at once, a hiccup never, and Teams handing over no token at the
 * `NO_TOKEN_TRIES`-th time in a row.
 */
export function confirmFinal(problem: Problem, tries: number): boolean {
  if (problem === 'no-token') return tries >= NO_TOKEN_TRIES;
  return !isTransient(problem);
}
