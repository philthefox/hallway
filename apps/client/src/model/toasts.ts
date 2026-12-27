/**
 * The toasts: one on screen at a time, the newest, with "+n" for those that wait behind it. A plain
 * one stays 5 seconds, one with something to do 8, a warning and one that someone waits on (`stays`) until it is closed; the time stands
 * still while the pointer or the focus is on it. This queue, with the time each toast has left, is
 * the one place that knows what is on screen and for how long: the store of the page keeps it
 * (`toasts`), says a toast into it (`toast`), takes one back out of it (`dismissToast`) and lets
 * time pass in it (`passToasts`). No timer runs beside it. Nothing here touches the page, so it
 * runs in a test.
 */

/** Something a toast offers to do ("Rückgängig", "Anzeigen"). `id` is what the tests read as `data-action`. */
export interface ToastAction { id: string; label: string; /** Does what is offered. `false`: it could not be done (nothing was sent), and the toast stays with its offer. */ run: () => void | boolean }
export interface Toast { id: number; text: string; tone: 'info' | 'warn'; /** When it was said, for the list of recent messages. */ at: number; actions?: ToastAction[]; /** Stays until it is answered or taken back, like a warning: someone waits for the answer. */ stays?: boolean }

export const LIFE = { plain: 5000, action: 8000 } as const;
/** A toast offers at most this many things to do (docs/architecture/03-rendering.md). */
export const ACTIONS_MAX = 2;
/** More than this many do not wait: the oldest that only informs gives way, and is found in the list of recent messages. */
export const WAITING_MAX = 6;

/** How long a toast stays once it is the one on screen. Infinity: until it is closed. */
export function lifeOf(toast: Pick<Toast, 'tone' | 'actions' | 'stays'>): number {
  if (toast.tone === 'warn' || toast.stays) return Infinity;
  return toast.actions?.length ? LIFE.action : LIFE.plain;
}

export interface Entry { toast: Toast; /** Milliseconds left on screen. Counts down only while it is the first. */ left: number }
/** The first entry is the one on screen. */
export interface Queue { entries: readonly Entry[] }
export const EMPTY: Queue = { entries: [] };

export const shown = (q: Queue): Toast | null => q.entries[0]?.toast ?? null;
/** How many wait behind the one on screen: the number of "+n". */
export const waiting = (q: Queue): number => Math.max(0, q.entries.length - 1);
/** Whether the one on screen stays until it is closed. */
export const stays = (q: Queue): boolean => !!q.entries[0] && q.entries[0].left === Infinity;

const cut = (toast: Toast): Toast => (toast.actions && toast.actions.length > ACTIONS_MAX ? { ...toast, actions: toast.actions.slice(0, ACTIONS_MAX) } : toast);

/** A plain toast that was on screen this long has been read: it does not come back after a newer one took its place. */
export const SEEN_MS = 2000;
/** A toast that comes back to the screen stays at least this long. */
export const BACK_MS = 2000;

/**
 * A new toast goes on screen at once: what was just said is what the person looks for. The one it
 * takes the place of waits behind it and comes back afterwards with the time it had left, unless it
 * only informed and was read already (`SEEN_MS`). When too many wait, the oldest waiting one that
 * only informs is dropped (never a warning, never one with something to do while a plain one can go
 * instead); `dropped` says which, so they can be counted as not seen.
 */
export function push(q: Queue, toast: Toast): { queue: Queue; dropped: Toast[] } {
  if (q.entries.some(e => e.toast.id === toast.id)) return { queue: q, dropped: [] };
  const t = cut(toast);
  const [first, ...rest] = q.entries;
  const read = first && first.toast.tone !== 'warn' && !first.toast.actions?.length && lifeOf(first.toast) - first.left >= SEEN_MS;
  let entries: Entry[] = [{ toast: t, left: lifeOf(t) }, ...(first && !read ? [first] : []), ...rest];
  const dropped: Toast[] = [];
  while (entries.length - 1 > WAITING_MAX) {
    // Oldest last: the search runs from the end.
    const behind = entries.slice(1).reverse();
    const victim = behind.find(e => e.toast.tone !== 'warn' && !e.toast.actions?.length) ?? behind.find(e => e.toast.tone !== 'warn') ?? behind[0];
    if (!victim) break;
    dropped.push(victim.toast);
    entries = entries.filter(e => e !== victim);
  }
  return { queue: { entries }, dropped };
}

/** The one that comes back to the screen is given the time to be read. */
const back = (entries: readonly Entry[]): Queue => (entries[0] && entries[0].left < BACK_MS ? { entries: [{ ...entries[0], left: BACK_MS }, ...entries.slice(1)] } : { entries });

/** Takes exactly this toast out, wherever it stands: closed, acted on, or taken back by who said it. The others keep their order and their time. */
export function close(q: Queue, id: number): Queue {
  if (!q.entries.some(e => e.toast.id === id)) return q;
  const rest = q.entries.filter(e => e.toast.id !== id);
  return q.entries[0].toast.id === id ? back(rest) : { entries: rest };
}

/**
 * Time passes for the one on screen, unless it is paused (the pointer or the focus is on it) or it
 * stays until closed. When its time is up it leaves and the next one takes its place, with its
 * the time it had left. `expired` is the one that left.
 */
export function tick(q: Queue, ms: number, paused = false): { queue: Queue; expired: Toast | null } {
  const first = q.entries[0];
  if (!first || paused || first.left === Infinity || !(ms > 0)) return { queue: q, expired: null };
  const left = first.left - ms;
  if (left > 0) return { queue: { entries: [{ ...first, left }, ...q.entries.slice(1)] }, expired: null };
  return { queue: back(q.entries.slice(1)), expired: first.toast };
}

/**
 * Whether a toast that left counts as not seen, for the badge on the list of recent messages: one
 * that never reached the screen, and one that offered something nobody took.
 */
export function missed(how: 'dropped' | 'expired' | 'closed' | 'acted', toast: Pick<Toast, 'actions'>): boolean {
  return how === 'dropped' || (how === 'expired' && !!toast.actions?.length);
}
