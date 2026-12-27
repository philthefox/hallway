/**
 * Who is on a Teams call, and a guess about two of them: from their Teams presence alone. There is
 * no bot and nothing is asked of Microsoft for it: the office reads presence anyway (teams.ts).
 *
 * A member whose activity is `InACall` or `InAConferenceCall` is on a call since the office first
 * saw it. When two members switch to `InACall` (a call of two, not a meeting and not a conference)
 * within the window of each other, and neither is in a meeting the office knows, they are paired:
 * each is shown as having started at the same time as the other. That is a fact about the time,
 * never a claim about who talks with whom. Three or more within the window: nobody is paired. The
 * pair ends when either leaves `InACall`.
 *
 * The window is 15 seconds where presence arrives as it changes. Presence is polled here, so the
 * moment of a switch is only known to within one poll: the window is the poll interval plus 15
 * seconds (teams.ts sets it).
 *
 * Nothing of it is stored: it lives in memory and is gone with a restart.
 */

/** How close two switches to a call must be where presence arrives as it changes. */
export const PAIR_WINDOW_MS = 15000;

export type CallKind = 'call' | 'conference';
/** `crowded`: switched within the window of more than one other: pairs with nobody for this call. */
interface Call { since: number; kind: CallKind; with: string | null; crowded?: boolean }

/** What the activity Microsoft names means here: a call of two, a call of several, or no call. */
export function callKindOf(activity: string): CallKind | null {
  return activity === 'InACall' ? 'call' : activity === 'InAConferenceCall' ? 'conference' : null;
}

export class CallPairs {
  private calls = new Map<string, Call>();
  constructor(public windowMs = PAIR_WINDOW_MS) {}

  /** Since when a member is on a call, and who started one at the same time. Null when on none. */
  state(id: string): { since: number; with: string | null } | null {
    const c = this.calls.get(id);
    return c ? { since: c.since, with: c.with } : null;
  }

  /**
   * What presence says about a member now. `pairable`: they are in no meeting the office knows of.
   * Returns everyone whose state changed (the member, and a partner they gained or lost).
   */
  observe(id: string, kind: CallKind | null, at: number, pairable: boolean): Set<string> {
    const changed = new Set<string>();
    const had = this.calls.get(id);
    if (!kind) {
      if (!had) return changed;
      this.unpair(id, changed);
      this.calls.delete(id);
      changed.add(id);
      return changed;
    }
    if (had) {
      // Still on the call: only a change of its kind, or a meeting the office learnt of, ends a pair.
      if (had.kind !== kind) { had.kind = kind; changed.add(id); }
      if (had.with && (kind !== 'call' || !pairable)) this.unpair(id, changed);
      return changed;
    }
    this.calls.set(id, { since: at, kind, with: null });
    changed.add(id);
    if (kind !== 'call' || !pairable) return changed;
    const near = [...this.calls].filter(([other, c]) => other !== id && c.kind === 'call' && Math.abs(c.since - at) <= this.windowMs);
    if (near.length === 1 && !near[0][1].with && !near[0][1].crowded) {
      const [other, c] = near[0];
      c.with = id;
      this.calls.get(id)!.with = other;
      changed.add(other);
    } else if (near.length) {
      // Three or more switched within the window: which two belong together cannot be told, so none
      // do, and none of them pairs with whoever comes after for this call either.
      for (const [other, c] of near) { this.unpair(other, changed); c.crowded = true; }
      this.calls.get(id)!.crowded = true;
    }
    return changed;
  }

  /** What kind of call a member is on, as presence said last. */
  kind(id: string): CallKind | null { return this.calls.get(id)?.kind ?? null; }

  /** Everyone off a call at once (a switch went off). Returns who was on one. */
  clear(): Set<string> {
    const ids = new Set(this.calls.keys());
    this.calls.clear();
    return ids;
  }

  private unpair(id: string, changed: Set<string>): void {
    const c = this.calls.get(id);
    if (!c?.with) return;
    const partner = this.calls.get(c.with);
    if (partner?.with === id) { partner.with = null; changed.add(c.with); }
    c.with = null;
    changed.add(id);
  }
}
