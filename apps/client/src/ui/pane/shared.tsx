import { formatTime, say } from '../../i18n/index.ts';
import { useT } from '../../i18n/start.ts';
import { controls } from '../../input/controls.ts';
import { AHEAD_DAYS, MIN_MINUTES, conflicts, quickSlot } from '../../model/bookings.ts';
import { roomStateOf, type RoomState } from '../../model/places.ts';
import { office } from '../../net/office.ts';
import type { BookingProblem } from '../../net/words.ts';
import { selDeckShown, selPaneBack, useUi } from '../../store.ts';
import { Icon, type IconName } from '../kit/index.ts';
import { stage } from '../shell/index.ts';

/** What several views of the pane do and say about rooms and bookings. */
type T = ReturnType<typeof useT>;

/**
 * Whether a button of the pane may be the filled one. The page shows one filled button at a time:
 * while the deck of the dock is up, its button is that one, and the pane's stand back.
 */
export function useLead(): 'filled' | 'outline' {
  return useUi(s => (selDeckShown(s) ? 'outline' : 'filled'));
}

/** Walks into a room, the way a click on the map does, and says so; says it when there is no way. */
export function walkToRoom(areaId: number, name: string): boolean {
  const { toast } = useUi.getState();
  if (!controls.walkToArea(areaId)) { toast(say('toast.link.noWay'), 'warn'); return false; }
  toast(say('places.going', { room: name }));
  return true;
}

/** Brings something on the map into the middle of what the pane leaves clear. */
export const lookAt = (target: Parameters<NonNullable<ReturnType<typeof stage>>['focusOn']>[0]): void => { stage()?.focusOn(target, { zoom: 'keep' }); };

/** The sentence for why a booking or a cancellation did not work. */
export function problemText(t: T, p: BookingProblem): string {
  // The office says who it has no address of. Someone who left in the meantime is not named: the general sentence is said then.
  const unreachable = p.problem === 'no_address' && p.memberId ? office.mirror.member(p.memberId)?.name : '';
  if (unreachable) return t('book.error.no_address.named', { name: unreachable });
  if (p.problem === 'room_taken') return p.taken ? t('book.error.room_taken.at', { start: formatTime(p.taken.start), end: formatTime(p.taken.end) }) : t('book.error.room_taken');
  if (p.problem === 'offline') return t('common.noAnswer');
  if (p.problem === 'generic') return t('common.code', { text: t('book.error.generic'), code: p.code });
  if (p.problem === 'too_short') return t('book.error.too_short', { minutes: p.limit ?? MIN_MINUTES });
  if (p.problem === 'too_far') return t('book.error.too_far', { days: p.limit ?? AHEAD_DAYS });
  if (p.problem === 'too_many_attendees') return p.perHour ? t('book.error.too_many_attendees.hour', { max: p.limit ?? 200 }) : t('book.error.too_many_attendees', { max: p.limit ?? 30 });
  // Where each person connects Teams themselves, that is what is missing. Where the organisation decides, signing in again connects it.
  if ((p.problem === 'connect_required' || p.problem === 'reconnect_required') && useUi.getState().consent === 'personal') return t('book.error.connect_required.personal');
  return t(`book.error.${p.problem}`);
}

// ---- the state of a room ---------------------------------------------------------------------------

/** The rooms in which a locked conversation takes place. */
export function lockedRooms(): Set<number> {
  const locked = new Set<number>();
  for (const g of office.groups) {
    if (!g.locked) continue;
    for (const id of g.memberIds) { const room = office.roomOf(office.mirror.member(id)); if (room) locked.add(room.id); }
  }
  return locked;
}

/** The state of a room right now, as its door plate shows it. What is booked counts only where bookings are shown. */
export function stateOfRoom(areaId: number, now: number, locked: ReadonlySet<number>): { state: RoomState; time?: number } {
  const shown = office.shown();
  return roomStateOf({ locked: locked.has(areaId), meeting: office.roomMeeting(areaId), bookings: shown.bookings ? office.bookings(areaId) : [], now });
}

const STATE_ICON: Record<RoomState, IconName | null> = { free: null, soon: 'calendar', booked: 'calendar', live: 'meet', locked: 'lock' };

/** The state of a room as a mark and a word: never by colour alone. Nothing for a free room unless `free` asks for the word. */
export function RoomStateMark({ state, time, free = false }: { state: RoomState; time?: number; free?: boolean }) {
  const t = useT();
  if (state === 'free' && !free) return null;
  const icon = STATE_ICON[state];
  const word = state === 'soon' ? t('room.state.soon', { time: formatTime(time ?? 0) }) : state === 'booked' ? t('room.state.booked', { time: formatTime(time ?? 0) }) : t(`room.state.${state}`);
  return <span className={`vo-roomstate vo-roomstate--${state}`} data-testid="room-state" data-state={state}>{icon && <Icon name={icon} size={16} />}{word}</span>;
}

// ---- "Jetzt buchen" --------------------------------------------------------------------------------

/**
 * Whether a room can be booked at once, and until when that booking would last: bookings are on,
 * the room is not known to be unlinked, and nothing is booked in it for the slot of now.
 * Null when it cannot.
 */
export function quickFor(areaId: number, now: number): { start: number; end: number } | null {
  if (!office.shown().bookings || office.roomLinked(areaId) === false) return null;
  const slot = quickSlot(now);
  return conflicts(office.bookings(areaId), slot.start, slot.end).length ? null : slot;
}

/**
 * "Jetzt buchen": the room only, from now to the next half hour that is at least a quarter of an
 * hour away, under the room's name, nobody invited. Said with a way to take it back: that cancels
 * the booking at once (the office has no hold in this release, so the room's mailbox sees both).
 */
/** The rooms a quick booking is on its way for: a second press while Microsoft answers books nothing. */
const quickOnWay = new Set<number>();

export async function bookNow(room: { id: number; name: string }): Promise<boolean> {
  if (quickOnWay.has(room.id)) return false;
  quickOnWay.add(room.id);
  try { return await bookNowOnce(room); } finally { quickOnWay.delete(room.id); }
}

async function bookNowOnce(room: { id: number; name: string }): Promise<boolean> {
  const { toast, dismissToast } = useUi.getState();
  const slot = quickSlot(Date.now());
  const r = await office.book(room.id, { start: new Date(slot.start).toISOString(), end: new Date(slot.end).toISOString(), subject: room.name, attendees: [] });
  if (!r.ok) { toast(problemText(say as T, r), 'warn'); return false; }
  const bookingId = r.id;
  const undo = async () => {
    dismissToast(said);
    const back = await office.cancelBooking(room.id, bookingId);
    toast(back.ok ? say('book.now.undone', { room: room.name }) : problemText(say as T, back), back.ok ? 'info' : 'warn');
  };
  // Without the id of the booking there is nothing to take back from here: it is cancelled in the details of the room, like any other.
  const said: number = toast(say('book.now.done', { room: room.name, time: formatTime(slot.end) }), 'info', bookingId ? { actions: [{ id: 'undo', label: say('book.now.undo'), run: () => void undo() }] } : undefined);
  return true;
}

/**
 * The way out and the way back of a view of the pane. A docked pane (beside the map, always there)
 * has no way out; a view in it that was opened from elsewhere (a room from the map, the booking
 * form from the deck) goes back to the first level.
 */
export function usePaneWays(): { onClose?: () => void; onBack?: () => void } {
  const docked = useUi(s => s.paneDocked), back = useUi(selPaneBack);
  return { ...(docked ? {} : { onClose: () => useUi.getState().closePane() }), ...(back ? { onBack: () => useUi.getState().backPane() } : {}) };
}
