/**
 * The lights of the first visit ("Licht an", docs/architecture/03-rendering.md) as a
 * timeline, apart from the stage so that it runs in a test: the dark plan, six beats in which the
 * desks of the people who are there switch on, the lit building, the camera's way to the person's
 * own figure. The stage asks every frame where the timeline stands and shows that.
 */

/** The desks come on in six beats of 100 ms. */
export const BEATS = 6, BEAT_MS = 100;
/** How long the dark plan stands before the first beat, and the lit one before the camera leaves. */
export const DARK_MS = 500, LIT_MS = 350;

export type LightsPhase = 'dark' | 'beats' | 'lit' | 'travel' | 'done';
export interface LightsStep {
  phase: LightsPhase;
  /** How many of the order are on. */
  on: number;
  /** How far the camera is on its way, 0 to 1 (not eased). */
  travel: number;
}

/**
 * Where the opening stands `elapsed` ms after it began, for `n` people. With reduced motion there
 * is no sequence: everything is lit at once and the camera does not travel.
 */
export function lightsAt(elapsed: number, n: number, o: { reduced?: boolean; travelMs: number }): LightsStep {
  if (o.reduced) return { phase: 'done', on: n, travel: 0 };
  if (elapsed < DARK_MS) return { phase: 'dark', on: 0, travel: 0 };
  const beat = Math.floor((elapsed - DARK_MS) / BEAT_MS);
  if (beat < BEATS) return { phase: 'beats', on: Math.min(n, (beat + 1) * Math.max(1, Math.ceil(n / BEATS))), travel: 0 };
  const lit = DARK_MS + BEATS * BEAT_MS;
  if (elapsed < lit + LIT_MS) return { phase: 'lit', on: n, travel: 0 };
  const t = o.travelMs > 0 ? (elapsed - lit - LIT_MS) / o.travelMs : 1;
  return t >= 1 ? { phase: 'done', on: n, travel: 1 } : { phase: 'travel', on: n, travel: t };
}

/** The whole length of the opening, for whoever waits for it. */
export const lightsLength = (travelMs: number): number => DARK_MS + BEATS * BEAT_MS + LIT_MS + travelMs;
