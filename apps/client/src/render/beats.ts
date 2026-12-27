/**
 * Arriving and leaving, in three beats of the world clock (4 Hz; docs/architecture/03-rendering.md): the desk
 * says it before the figure does. Apart from the stage so that it runs in a test.
 *
 *   arriving   beat 0: the lamp          beat 1: screen and desk set     beat 2: the figure
 *   leaving    beat 0: the figure gone   beat 1: screen off              beat 2: lamp off, desk quiet
 */

/** How much of a desk is on: nothing, the lamp, everything. */
export type DeskStage = 0 | 1 | 2;
export interface Presence { figure: boolean; desk: DeskStage }

/** What shows `beats` beats after someone came (`online`) or went. `null` beats: it happened before anyone looked, so it is settled. */
export function presenceAt(online: boolean, beats: number | null): Presence {
  if (beats === null || beats >= 2) return { figure: online, desk: online ? 2 : 0 };
  if (online) return { figure: false, desk: beats < 1 ? 1 : 2 };
  return { figure: false, desk: beats < 1 ? 2 : 1 };
}

/** Who is online, and since which beat, for one map. */
export class Beats {
  private seen = new Map<string, { online: boolean; at: number | null }>();
  /** Tells whether someone is online at this beat of the clock. The first word about a person is taken as settled. True when it changed. */
  note(id: string, online: boolean, clock: number): boolean {
    const was = this.seen.get(id);
    if (!was) { this.seen.set(id, { online, at: null }); return false; }
    if (was.online === online) return false;
    was.online = online; was.at = clock;
    return true;
  }
  /** What shows of this person now. With reduced motion the end state at once. */
  of(id: string, clock: number, reduced = false): Presence {
    const s = this.seen.get(id);
    if (!s) return { figure: false, desk: 0 };
    return presenceAt(s.online, reduced || s.at === null ? null : clock - s.at);
  }
  /** Whether anyone is still between two states, so the next beat changes the picture. */
  running(clock: number): boolean {
    for (const s of this.seen.values()) if (s.at !== null && clock - s.at < 2) return true;
    return false;
  }
  /** Forgets everyone who is not on the list any more. */
  keep(ids: ReadonlySet<string>): void { for (const id of this.seen.keys()) if (!ids.has(id)) this.seen.delete(id); }
}
