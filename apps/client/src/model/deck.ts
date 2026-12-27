/**
 * The deck: the upper part of the dock, which rises when the person stands with someone or in a
 * room to meet in. This decides what it shows, from what `conversationCard()` (net/talk.ts) says
 * about the place: one title, at most one line, and at most one button, which is the one filled
 * button on screen when there is something to do. Also here: which controls the lower part of the
 * dock holds. Nothing touches the page or the office, so all of it runs in a test.
 *
 * The words are named by their key in the catalogue and said by the component.
 */
import { formatTime, type MessageKey } from '../i18n/index.ts';
import type { CardView } from '../net/talk.ts';

/** A sentence of the catalogue and what is filled into it. */
export interface Say { key: MessageKey; params?: Record<string, string | number> }

/**
 * Every state of the deck. The first group follows a conversation or a room with others in it, the
 * second what stood in the way of the meeting, the last the room the person stands in alone or
 * while a booking runs. `lobby` and `nobody` are two things the office can answer that the design
 * table does not list; they are states of their own so that none is lost.
 */
export type DeckCode = 'start' | 'join' | 'opened' | 'inside' | 'locked' | 'connect' | 'reconnect'
  | 'colleague' | 'wait' | 'microsoft' | 'failed' | 'blocked' | 'unavailable' | 'off' | 'demo' | 'lobby' | 'nobody'
  | 'room-free' | 'room-booked-invited' | 'room-booked-uninvited';

/** What the room adds to the card: the booking that runs, seen from the person. */
export interface DeckRoom {
  /** A booked meeting runs here and the person organises it or is invited: the button joins that one. */
  booked: { subject: string; end: number } | null;
  /** A booked meeting runs here and the person is not invited: the button opens the room's own meeting. `subject` is empty where it may not be told. */
  uninvited: { subject: string; end: number | null } | null;
  /** A booking runs here that has no Teams meeting to join: it is named, and the room keeps its own meeting. */
  running?: { subject: string; end: number } | null;
  /** What runs is a Teams meeting of someone's calendar that holds the room: who is not invited gets no button at all. */
  scheduled?: boolean;
}

/** What else the deck needs to know, all of it optional. */
export interface DeckFacts {
  /** The names of the others here, in the order of `view.others`. */
  names: readonly string[];
  /** The names of the others Microsoft reports inside the meeting. */
  insideNames: readonly string[];
  /** The link is being fetched. */
  busy: boolean;
  /** Seconds left to wait, and how many there were when the wait began. */
  wait: number; waitTotal: number;
  /** The person knocked a moment ago: `knockLeft` of `KNOCK_MS` milliseconds are left before the next knock. */
  knockLeft: number;
  /** The office runs inside Teams (the meeting opens there, not in a new tab). */
  inTeams: boolean;
}

/** How long "knocked" stands on the deck before the button comes back. */
export const KNOCK_MS = 8000;
/** The parts of the wait ring. */
export const RING = 8;
/** How long after the deck appeared or its button changed the Enter key of the map does not press it. */
export const ENTER_GUARD_MS = 500;

export interface DeckAction {
  /** What the button says it does. */
  id: 'talk' | 'join' | 'again' | 'retry' | 'knock' | 'connect';
  /** What pressing does: ask for the meeting, knock, or connect Teams. */
  does: 'talk' | 'knock' | 'connect';
  /** `data-action` of the button: what `conversationCard()` called the action, or `connect`. */
  data: string;
  label: Say;
  /** The name for a screen reader where the label alone says too little. It contains the label. */
  name: Say | null;
  /** Said with the button, on hover and to a screen reader. */
  note: Say | null;
  disabled: boolean;
  busy: boolean;
  /** How many of the `RING` parts of the wait ring are left. Null: no ring. */
  ring: number | null;
}

export interface Deck {
  code: DeckCode;
  scope: CardView['scope'];
  title: Say;
  /** At most one line under the title. */
  line: Say | null;
  /** Which kind of line it is, for the page: the booking that runs, the wait that counts down, or neither. */
  lineKind: 'booking' | 'wait' | 'plain';
  /** The long explanation of today's card: the tooltip of the line, and what a screen reader hears. */
  hint: Say | null;
  /** The hint is news of something that went wrong: said at once when it appears. */
  alert: boolean;
  /** Said about a booking the person is not invited to, in full, wherever the deck is in that room. */
  uninvited: Say | null;
  /** The one filled button, when there is something to do. */
  primary: DeckAction | null;
  /** The button when nothing is asked of the person, or when it cannot be pressed. Never more than one, and none next to a primary. */
  quiet: DeckAction[];
  /** What the menu of a room offers. Empty for a conversation outside a room. */
  more: ('book' | 'details' | 'copy')[];
}

const never = (x: never): never => { throw new Error(`no deck for ${String(x)}`); };

/** Which state the deck is in. Every notice of the card has a state; what is left is decided by how far the meeting has come and by the room. */
export function codeOf(view: CardView, room: DeckRoom | null = null): DeckCode {
  switch (view.notice) {
    case 'off': case 'demo': case 'locked': case 'unavailable': case 'wait': case 'lobby': case 'nobody':
    case 'microsoft': case 'failed': case 'blocked': case 'connect': case 'reconnect': case 'colleague':
      return view.notice;
    case null: break;
    default: return never(view.notice);
  }
  if (view.state === 'inside' || view.state === 'opened') return view.state;
  if (view.scope === 'room') {
    if (room?.booked) return 'room-booked-invited';
    if (room?.uninvited) return 'room-booked-uninvited';
    if (view.others.length === 0 && view.state === 'start') return 'room-free';
  }
  return view.state;
}

/** "Conversation with Bo", "with Bo and Cy", "with Bo and 3 others"; a room by its name, with how many are in it. */
export function titleOf(view: CardView, code: DeckCode, names: readonly string[]): Say {
  if (code === 'locked') return { key: 'talk.title.locked' };
  if (view.scope === 'room') {
    if (!view.roomName) return { key: 'talk.title.room' };
    return view.others.length ? { key: 'talk.title.roomCount', params: { room: view.roomName, count: view.others.length + 1 } } : { key: 'talk.title.named', params: { room: view.roomName } };
  }
  const known = names.filter(Boolean);
  if (known.length === 0) return { key: 'talk.title' };
  if (known.length === 1) return { key: 'talk.with.one', params: { name: known[0] } };
  if (known.length === 2) return { key: 'talk.with.two', params: { a: known[0], b: known[1] } };
  return { key: 'talk.with.more', params: { a: known[0], count: known.length - 1 } };
}

/**
 * The label of the button that opens the meeting, by how far the meeting has come. Starting and
 * joining both say "Sprechen": the line above says whether someone is in already. The name a
 * screen reader hears starts with the label and says where (WCAG 2.5.3).
 */
function byState(view: CardView, booked = false): Pick<DeckAction, 'id' | 'label' | 'name'> {
  if (view.state === 'start') return { id: 'talk', label: { key: 'talk.action.talk' }, name: { key: booked ? 'talk.action.booked' : 'talk.action.talk.name' } };
  if (view.state === 'join') return { id: 'join', label: { key: 'talk.action.join.short' }, name: { key: booked ? 'talk.action.booked' : 'talk.action.join' } };
  return { id: 'again', label: { key: 'talk.action.again' }, name: null };
}

const FACTS: DeckFacts = { names: [], insideNames: [], busy: false, wait: 0, waitTotal: 0, knockLeft: 0, inTeams: false };

/**
 * The deck for where the person stands, or null when there is none. Built on `conversationCard()`,
 * which is not changed: `view` is its answer.
 */
export function deckOf(view: CardView | null, room: DeckRoom | null = null, facts: Partial<DeckFacts> = {}): Deck | null {
  if (!view) return null;
  const f = { ...FACTS, ...facts };
  const inRoom = view.scope === 'room' ? room : null;
  const code = codeOf(view, inRoom);
  const base = { does: 'talk' as const, data: view.action ?? 'talk', note: null, disabled: false, busy: f.busy, ring: null };
  const state = (): DeckAction => ({ ...base, ...byState(view, code === 'room-booked-invited') });
  const retry = (): DeckAction => ({ ...base, id: 'retry', label: { key: 'talk.action.retry' }, name: null });
  const booking: Say | null = inRoom?.booked ? { key: 'talk.booking.now', params: { subject: inRoom.booked.subject, time: formatTime(inRoom.booked.end) } } : null;

  let line: Say | null = null, lineKind: Deck['lineKind'] = 'plain', hint: Say | null = null, alert = false, primary: DeckAction | null = null, quiet: DeckAction[] = [];
  switch (code) {
    case 'start':
      hint = { key: view.scope === 'room' ? 'talk.status.room' : 'talk.status.group' };
      primary = state();
      break;
    case 'join':
      line = f.insideNames.length === 1 ? { key: 'talk.line.joined.one', params: { name: f.insideNames[0] } }
        : f.insideNames.length > 1 ? { key: 'talk.line.joined.many', params: { count: f.insideNames.length } } : { key: 'talk.status.join' };
      primary = state();
      break;
    case 'opened':
      line = booking ?? { key: 'talk.line.opened' };
      hint = { key: f.inTeams ? 'talk.status.openedTeams' : 'talk.status.openedTab' };
      quiet = [state()];
      break;
    case 'inside':
      line = booking ?? (view.inside !== null && view.inside > 1 ? { key: 'talk.line.inside.count', params: { count: view.inside } } : { key: 'talk.line.inside' });
      hint = { key: 'talk.status.inside' };
      quiet = [state()];
      break;
    case 'locked': {
      const knocked = f.knockLeft > 0;
      line = { key: knocked ? 'toast.knocked' : 'talk.line.locked' };
      hint = { key: 'talk.notice.locked' }; alert = true;
      // Nothing to knock at when the office refused before the page saw which conversation is locked.
      if (!view.knockAt) break;
      const knock: DeckAction = { ...base, id: 'knock', does: 'knock', data: 'knock', busy: false, label: { key: knocked ? 'talk.action.knocked' : 'talk.action.knock' }, name: null };
      if (knocked) quiet = [{ ...knock, disabled: true, ring: Math.max(1, Math.ceil((f.knockLeft / KNOCK_MS) * RING)) }]; else primary = knock;
      break;
    }
    case 'connect': case 'reconnect':
      line = { key: 'talk.line.connect' };
      hint = { key: `talk.notice.${code}` }; alert = true;
      primary = { ...base, id: 'connect', does: 'connect', data: 'connect', label: { key: 'talk.action.connect' }, name: null };
      break;
    case 'colleague':
      line = { key: 'talk.line.colleague' };
      hint = { key: 'talk.notice.colleague' }; alert = true;
      quiet = [{ ...base, id: 'join', label: { key: 'talk.action.join.short' }, name: { key: 'talk.action.join' }, disabled: true, busy: false }];
      break;
    case 'wait':
      line = { key: 'talk.line.wait', params: { count: f.wait } }; lineKind = 'wait';
      // What is said aloud is the sentence as it stood when the wait began: a number that changes every second is not read out every second.
      hint = { key: 'talk.notice.wait', params: { count: Math.max(f.wait, f.waitTotal) } }; alert = true;
      quiet = [{ ...state(), disabled: true, busy: false, ring: f.waitTotal > 0 ? Math.max(1, Math.min(RING, Math.ceil((f.wait / f.waitTotal) * RING))) : RING }];
      break;
    case 'microsoft': case 'failed': case 'blocked':
      line = { key: `talk.line.${code}` };
      hint = { key: `talk.notice.${code}` }; alert = true;
      primary = retry();
      break;
    case 'unavailable':
      line = { key: 'talk.line.unavailable' };
      hint = { key: 'talk.notice.unavailable' }; alert = true;
      // Nothing is asked of the person, but the way to try once more stays: the office may have been connected since.
      quiet = [retry()];
      break;
    case 'off':
      line = { key: 'talk.notice.off' };
      break;
    case 'demo':
      // The demo has no Teams: the card shows what is there, the button what an office of one's own would do, and that it does nothing here.
      line = { key: 'talk.notice.demo' };
      hint = { key: 'talk.notice.demo.hint' };
      quiet = [{ ...state(), disabled: true, busy: false, note: { key: 'talk.notice.demo' } }];
      break;
    case 'lobby': case 'nobody':
      line = { key: `talk.line.${code}` };
      hint = { key: `talk.notice.${code}` }; alert = true;
      primary = state();
      break;
    case 'room-free':
      line = { key: 'talk.count', params: { count: 1 } };
      hint = { key: 'talk.status.room' };
      quiet = [state()];
      break;
    case 'room-booked-invited':
      line = booking; hint = { key: 'talk.status.booked' };
      primary = state();
      break;
    case 'room-booked-uninvited':
      quiet = room?.scheduled ? [] : [{ ...state(), note: { key: 'talk.note.openMeeting' } }];
      break;
    default: never(code);
  }
  // A booking without a meeting of its own is named where the deck has nothing more pressing to say.
  if (inRoom?.running && !inRoom.booked && !inRoom.uninvited && (code === 'start' || code === 'room-free')) {
    line = { key: 'talk.booking.now', params: { subject: inRoom.running.subject, time: formatTime(inRoom.running.end) } }; lineKind = 'booking';
  }
  if (line === booking && booking) lineKind = 'booking';

  // A booking the person is not invited to is said wherever the deck stands in that room, except where talking is off altogether.
  const other = inRoom?.uninvited && code !== 'off' && code !== 'demo' ? inRoom.uninvited : null;
  const uninvited: Say | null = other ? (other.subject ? { key: 'talk.booking.uninvited', params: { subject: other.subject } } : { key: 'talk.booking.uninvited.plain' }) : null;
  if (other && code === 'room-booked-uninvited') line = other.end !== null ? { key: 'talk.line.uninvited', params: { time: formatTime(other.end) } } : { key: 'talk.line.uninvited.plain' };

  return {
    code, scope: view.scope, title: titleOf(view, code, f.names), line, lineKind, hint, alert, uninvited, primary, quiet,
    more: view.roomId != null ? ['book', 'details', 'copy'] : [],
  };
}

/** `since` of a button that is not on screen yet: no moment is half a second after it. */
export const NOT_SHOWN = Number.POSITIVE_INFINITY;

/**
 * Whether the Enter key of the map presses the deck's button: only the filled one, and not for a
 * moment after the deck appeared or its button changed, so that a key meant for something else
 * cannot start a meeting.
 */
export function enterPresses(q: { primary: boolean; since: number; now: number }): boolean {
  return q.primary && Number.isFinite(q.since) && q.now - q.since >= ENTER_GUARD_MS;
}

// ---- the lower part of the dock ------------------------------------------------------------------

export type DockControl = 'ich' | 'hand' | 'brb' | 'focus' | 'busy' | 'feierabend' | 'place' | 'lock' | 'leave' | 'more';
export type PlaceAction = 'take' | 'toDesk' | 'release';

export interface DockFacts {
  /** The person is part of a conversation. */
  inGroup: boolean;
  /** They may lock it. */
  mayLock: boolean;
  /** They stand at a free desk and may take it. */
  freeDesk: boolean;
  /** They stand at their own desk. */
  ownDeskHere: boolean;
  /** They have a desk. */
  hasDesk: boolean;
  /** They may set their own status ("be right back", focusing). Left out: they may. */
  presence?: boolean;
  /** They may leave for the day ("Feierabend"): members and owners, not guests. Left out: they may not. */
  feierabend?: boolean;
  /** They are out for the day by hand: the bar offers the way back. */
  out?: boolean;
  /** The map area is too narrow for every control on the bar (the Teams side pane): the desk goes under "more". */
  narrow?: boolean;
}

/** Everything about desks that applies right now, most pressing first. Sitting and standing up are no buttons: a figure that stops on a chair sits, a step stands it up. */
export function placeActions(f: DockFacts): PlaceAction[] {
  const all: PlaceAction[] = [];
  if (f.freeDesk) all.push('take');
  if (f.hasDesk) all.push('toDesk');
  if (f.ownDeskHere) all.push('release');
  return all;
}

/**
 * What the lower part of the dock holds. At rest: the person, how they are ("be right back", focusing, "do not disturb"),
 * "Feierabend", one thing about desks, more; where the map area is narrow the desk goes under "more". In a conversation: the
 * person, raise hand, "do not disturb", lock, leave, more (the rest of how one is stays in the Ich menu). Out for the day: the
 * person, the way back, more. What got no place is in the menu of "more". Giving a desk up is never the one thing on the bar:
 * it is too easily pressed there.
 */
export function dockControls(f: DockFacts): { bar: DockControl[]; place: PlaceAction | null; more: PlaceAction[] } {
  const all = placeActions(f);
  if (f.out) return { bar: ['ich', 'feierabend', 'more'], place: null, more: all };
  if (f.inGroup) return { bar: ['ich', 'hand', 'busy', ...(f.mayLock ? ['lock' as const] : []), 'leave', 'more'], place: null, more: all };
  const place = f.narrow ? null : all.find(a => a !== 'release') ?? null;
  const status: DockControl[] = f.presence === false ? ['busy'] : ['brb', 'focus', 'busy'];
  return { bar: ['ich', ...status, ...(f.feierabend ? ['feierabend' as const] : []), ...(place ? ['place' as const] : []), 'more'], place, more: all.filter(a => a !== place) };
}

/**
 * Under this width of the map area (CSS px) the bar shows no desk control of its own: the Teams side pane is about 320 px wide,
 * and there the bar's icon buttons are 44 px for a finger, which leaves room for six of them.
 */
export const DOCK_NARROW_PX = 480;

/**
 * What the dock reports as its height to the map, in px: its own, or what the Ich menu covers
 * while it is a sheet over it, less the air the map adds above the dock by itself (so that the
 * map keeps clear exactly the sheet).
 */
export function dockInset(dockHeight: number, covered: number, air: number): number {
  return Math.max(dockHeight, covered > 0 ? covered - air : 0);
}
