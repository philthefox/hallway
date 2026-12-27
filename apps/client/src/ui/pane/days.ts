/**
 * The days of the calendar as they were read, shared by everyone on the page who shows them: the
 * chip of the cluster (wherever it is mounted) and the view "Heute".
 *
 * The rule: for one day there is never more than one request out. Whoever asks for a day while it
 * is being read gets the same answer as the one who asked first. A caller may also say how old an
 * answer it accepts (`maxAge`): a day read successfully less than that ago is handed out again
 * without asking the office. A failed read is not kept; the next ask reads anew.
 */
export const FRESH_MS = 60_000;

export interface DayCache<R> {
  /** The day under `key`: the answer still fresh enough, else the request already out, else a new one. */
  load(key: string, maxAge?: number): Promise<R>;
  /** Forgets every answer kept (not the requests out). */
  clear(): void;
}

export function dayCache<R>(fetchDay: (key: string) => Promise<R>, keep: (r: R) => boolean, now: () => number = Date.now): DayCache<R> {
  const flying = new Map<string, Promise<R>>();
  const kept = new Map<string, { at: number; r: R }>();
  return {
    load(key, maxAge = 0) {
      const had = kept.get(key);
      // Without an age nothing kept is handed out, also when the clock has not moved since (a page whose clock stands still).
      if (had && maxAge > 0 && now() - had.at <= maxAge) return Promise.resolve(had.r);
      const out = flying.get(key);
      if (out) return out;
      const p = fetchDay(key).then(
        r => { if (flying.get(key) === p) { flying.delete(key); if (keep(r)) kept.set(key, { at: now(), r }); } return r; },
        (err: unknown) => { if (flying.get(key) === p) flying.delete(key); throw err; },
      );
      flying.set(key, p);
      return p;
    },
    clear() { kept.clear(); },
  };
}
