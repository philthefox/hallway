/**
 * The Teams meeting of a conversation or a room, asked for ahead. A browser opens a new tab only
 * while a click is being handled, and asking the office for the link takes longer than that. So
 * when the person has stood still with someone (or in a room) for a second, the page asks the
 * office to prepare the meeting (`POST /api/teams/meeting/prepare`) and keeps the link. The press
 * then opens it on the spot, and only afterwards tells the office, which is when the others hear
 * of it (ui/dock/Deck.tsx, `talk`).
 *
 * Preparing is invisible: the office tells nobody and shows nothing. It is one meeting per room or
 * group, the same the button would open, so asking again costs Microsoft nothing. Whatever goes
 * wrong is not said: the button then asks as it always did.
 *
 * Nothing here touches the page or the office, so it runs in a test with a clock of its own.
 */
import type { MeetingAnswer } from './talk.ts';

/** How long the person stands still before the meeting is prepared. */
export const STILL_MS = 2000;
/**
 * How long a kept link is used without asking again. The office keeps a group's meeting while the
 * group lasts and a room's for a day, and says when it lets one go (`gone`); this bounds what a
 * missed word could cost.
 */
export const KEEP_MS = 10 * 60000;
/**
 * After the office let go of a meeting prepared here that nobody opened, the same place (the same
 * room, the same people) is not prepared again for this long: people who stand together at the
 * coffee corner without talking do not make and drop a meeting every few minutes.
 */
export const COOL_MS = 10 * 60000;

export type Ready = Extract<MeetingAnswer, { ok: true }>;

export interface PrepClock {
  now(): number;
  later(fn: () => void, ms: number): unknown;
  cancel(timer: unknown): void;
}
const realClock: PrepClock = { now: () => Date.now(), later: (fn, ms) => setTimeout(fn, ms), cancel: t => clearTimeout(t as ReturnType<typeof setTimeout>) };

export class MeetingPrep {
  private links = new Map<string, { ready: Ready; at: number }>();
  /** The place behind each key prepared here (`stand`, `place`), and when a place's prepared meeting was let go unopened. */
  private placeOf = new Map<string, string>();
  private cool = new Map<string, number>();
  private timer: unknown = null;
  /** Where the person stands, and on which spot: a step to another spot is moving. Empty: nothing to prepare. */
  private standing = '';
  private asking = new Set<string>();

  /** `ask`: the office, asked to prepare the meeting of where the person stands now. Null when it did not. */
  constructor(private ask: () => Promise<MeetingAnswer | null>, private clock: PrepClock = realClock) {}

  /**
   * Where the person stands now: whose meeting it would be (`key`, "room:<id>" or "group:<id>"),
   * the spot (anything that changes with every step), and whether preparing is possible there at
   * all. `place` names the place beyond the key, which for a group changes whenever it forms anew:
   * its people. Called whenever any of it may have changed. `STILL_MS` after the last change, with
   * nothing changed since, the meeting is prepared, unless a link for that place is at hand already
   * or the place cools down (`COOL_MS`).
   */
  stand(key: string | null, spot: string, may: boolean, place: string = key ?? ''): void {
    const now = may && key ? `${key} ${spot}` : '';
    if (now === this.standing) return;
    this.standing = now;
    if (this.timer !== null) { this.clock.cancel(this.timer); this.timer = null; }
    if (!now || !key || this.link(key)) return;
    const cooled = this.cool.get(place);
    if (cooled !== undefined && this.clock.now() - cooled < COOL_MS) return;
    this.timer = this.clock.later(() => { this.timer = null; this.placeOf.set(key, place); void this.prepare(key); }, STILL_MS);
  }

  /**
   * The office let go of the meeting it handed out under `key`. Its link is forgotten; one that was
   * only prepared makes its place cool down.
   */
  gone(key: string, unopened: boolean): void {
    this.links.delete(key);
    const place = this.placeOf.get(key);
    if (unopened && place !== undefined) this.cool.set(place, this.clock.now());
  }

  /** Forgets every link: the connection to the office started over (ids of groups may be new), or the person signed out. */
  clear(): void { this.links.clear(); this.placeOf.clear(); }

  private async prepare(key: string): Promise<void> {
    if (this.asking.has(key)) return;
    this.asking.add(key);
    try {
      const answer = await this.ask().catch(() => null);
      // The office says whose meeting it is: where the person stood when it answered. A booked
      // meeting it handed out (the person is invited) is the booking's, not the room's: kept, it
      // would be opened under the room's key after the booking is over.
      if (answer?.ok && !answer.booking) this.keep(answer.key || key, answer);
    } finally { this.asking.delete(key); }
  }

  /** The prepared link of a place, while it is fresh. */
  link(key: string): Ready | null {
    const kept = this.links.get(key);
    if (!kept) return null;
    if (this.clock.now() - kept.at >= KEEP_MS) { this.links.delete(key); return null; }
    return kept.ready;
  }

  /** Keeps a link the office handed out, prepared or not: the next press there opens it at once. */
  keep(key: string, ready: Ready): void {
    if (key) this.links.set(key, { ready, at: this.clock.now() });
  }

  forget(key: string): void { this.links.delete(key); }

  /** A timer is running: the person stands still and the second is not over. For tests. */
  get waiting(): boolean { return this.timer !== null; }
}

/**
 * The press: the prepared link of the place, opened at once with `open`, before anything is
 * awaited, so that it happens inside the click (or the key press) and the browser lets the tab
 * open. Null when nothing is prepared there, or when a booked meeting is the person's to join
 * (its link comes from the office at the press).
 */
export function openPrepared(prep: MeetingPrep, key: string, booked: boolean, open: (url: string) => Promise<boolean>): { ready: Ready; shown: Promise<boolean> } | null {
  const ready = booked ? null : prep.link(key);
  return ready ? { ready, shown: open(ready.url) } : null;
}

/**
 * Whether a booked meeting runs in the room, so that the room's meeting is that one and nothing is
 * prepared there: any booking with a Teams meeting that runs now (`running`, the bookings of the
 * room that run at this moment, those the room declined left out), which a meeting of a calendar
 * holding the room also is, whether the person is invited or not. Any of them, not one picked: the
 * office refuses to prepare (`booked`) exactly when one of them has a Teams meeting, whichever of
 * two overlapping bookings it names at a press, and the page names the one that began first.
 * `running` is null only where the page was not sent the bookings of the room: then what the office
 * answered at the last press counts, that it handed out a booked meeting (`toldBooked`), or that one
 * runs the person is not invited to (`toldUninvited`). An empty list is an answer: nothing runs,
 * whatever was told before (the booking was cancelled, or ended early).
 */
export function bookedMeetingRuns(running: readonly { online: boolean }[] | null, toldBooked: boolean, toldUninvited: boolean): boolean {
  return running ? running.some(b => b.online) : toldBooked || toldUninvited;
}

/** How long to wait before telling the office again that a prepared meeting was opened, attempt by attempt. */
export const REPORT_RETRY_MS = [2000, 5000, 10000, 20000, 30000];

/** How the report ended: the last answer, whether it came from a retry, and whether it was given up because the office stopped or someone else signed in. */
export interface Reported { answer: MeetingAnswer; retried: boolean; stopped: boolean }

/**
 * Tells the office that the person opened a prepared meeting: that is when the others hear of it.
 * Done whether or not the deck is still there. `ask` names the place and the link that were opened,
 * so a late report cannot open the meeting of a place the person walked to since: the office
 * refuses it (409). When the office did not answer, or asked to wait, it is said again a few times
 * (`REPORT_RETRY_MS`, or the wait the office named), then given up; and as soon as `still` says
 * no (the office stopped, or another member is signed in now). A refusal ends it.
 */
export async function reportOpened(ask: () => Promise<MeetingAnswer>, still: () => boolean = () => true, sleep: (ms: number) => Promise<void> = ms => new Promise(r => setTimeout(r, ms))): Promise<Reported> {
  let answer = await ask(), retried = false;
  for (const pause of REPORT_RETRY_MS) {
    if (answer.ok || (answer.problem !== 'offline' && answer.problem !== 'rate_limited')) break;
    await sleep(answer.problem === 'rate_limited' ? Math.max(pause, answer.wait * 1000) : pause);
    if (!still()) return { answer, retried, stopped: true };
    answer = await ask();
    retried = true;
  }
  return { answer, retried, stopped: false };
}

/**
 * The rest of a press on a prepared link: resolves as soon as the tab is open (or did not open),
 * so the button takes the next press then. The report goes on in the background (`report`), and
 * how it ended is handed to `then`.
 */
export async function pressPrepared(shown: Promise<boolean>, report: () => Promise<Reported>, then: (r: Reported) => void): Promise<boolean> {
  const open = await shown;
  if (open) void report().then(then, () => {});
  return open;
}
