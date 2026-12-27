/**
 * Whether what a view shows has changed, without drawing the view to find out. The office says
 * "something changed" up to sixty times a second while anyone walks (`tick`). A record is another
 * object whenever something about it changed, so only those are looked at again, and of those only
 * what a view shows counts (`shown`): a step inside a room changes a record and nothing on a list.
 * Nothing here touches the page or the office, so it runs in a test.
 */
export class Watch<K, R> {
  private seen = new Map<K, { record: R; shown: string }>();
  private n = 0;
  /** How often `shown` was worked out: what a walking tick must keep small. */
  looked = 0;
  constructor(private shown: (record: R, key: K) => string) {}
  /** A number that is another one exactly when a record came, went, or shows something else than before. */
  version(records: Iterable<readonly [K, R]>): number {
    let count = 0, changed = false;
    for (const [key, record] of records) {
      count++;
      const before = this.seen.get(key);
      if (before && before.record === record) continue;
      this.looked++;
      const shown = this.shown(record, key);
      if (!before || before.shown !== shown) changed = true;
      this.seen.set(key, { record, shown });
    }
    if (count !== this.seen.size) {
      // Someone or something went: what is no longer there is forgotten.
      const alive = new Set<K>();
      for (const [key] of records) alive.add(key);
      for (const key of [...this.seen.keys()]) if (!alive.has(key)) this.seen.delete(key);
      changed = true;
    }
    if (changed) this.n++;
    return this.n;
  }
}

/** A value worked out once per tick, however many views ask for it. */
export function oncePer<T>(tick: () => number, work: () => T): () => T {
  let at: number | null = null, value!: T;
  return () => { const now = tick(); if (at !== now) { value = work(); at = now; } return value; };
}

/** What of a person a list shows: everything but where exactly they stand and which way they look. The place they are in is added by the caller. */
export function personShown(m: object): string {
  return JSON.stringify(m, (key, value) => (key === 'x' || key === 'y' || key === 'dir' || key === 'running' ? undefined : value));
}

/**
 * What a list shows of a visitor figure of a meeting: only the room it is counted in ("+2 Gäste").
 * Its steps and its look are for the map. Coming and going is seen by `Watch` itself.
 */
export function visitorShown(v: { roomId: number | null }): string { return String(v.roomId); }

/**
 * What the office shows because of its switches and of who decides about Teams (`Shown`), as a
 * text that is another one exactly when any of it changed: connecting Teams, the organisation
 * deciding, the office being told who is in its meetings. That is kept in the page, not in the
 * office, so no tick tells of it.
 */
export function shownVersion(shown: object): string { return JSON.stringify(shown); }
