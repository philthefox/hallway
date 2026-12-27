/**
 * Which keys belong to the map. A key pressed with the focus in a list, a panel, a card, a dialog
 * or a group of buttons belongs to what is focused there: arrows scroll the list, a letter is not a
 * command. Nothing here touches the page, so it runs in a test.
 */

/** Marks the map on the page (the element around the canvas, which takes the focus). */
export const MAP_MARK = 'data-map';

/** Marks the zoom control next to the map (the group around its three buttons). */
export const ZOOM_MARK = 'data-zoom-keys';

/** What of an element this needs: enough of a DOM element, and easy to make up in a test. */
export interface FocusLike { tagName?: string; isContentEditable?: boolean; closest?(selector: string): unknown }

/** Whether the person is typing: no key is a command then, with or without a modifier held. */
export function typingIn(el: FocusLike | null | undefined): boolean {
  const tag = el?.tagName?.toUpperCase() ?? '';
  return !!el && (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || !!el.isContentEditable);
}

/**
 * Whether the keys of the map (walking, waving, the status, the zoom, stepping out of a
 * conversation) act for a key pressed on this element: only with the focus on the map itself, or
 * on nothing at all, which is the page (`body`). Never from a button, a list or anything else that
 * can hold the focus: there the keys are that element's. (One exception: `zoomKeysAct`.)
 */
export function mapKeysAct(el: FocusLike | null | undefined): boolean {
  if (!el) return true;
  const tag = el.tagName?.toUpperCase() ?? '';
  if (tag === 'BODY' || tag === 'HTML') return true;
  return !typingIn(el) && !!el.closest?.(`[${MAP_MARK}]`);
}

/** What a key does to the zoom of the map: a step in, a step out, the whole office in view. Null for every other key. */
export function zoomKey(key: string): 'in' | 'out' | 'fit' | null {
  if (key === '+' || key === '=') return 'in';
  if (key === '-' || key === '_') return 'out';
  if (key === '0') return 'fit';
  return null;
}

/**
 * The one exception to `mapKeysAct`: with the focus on a button of the zoom control, the three keys
 * of the zoom (+, - and 0) act as they do on the map. Whoever walked to those buttons with Tab
 * expects them to. No other key of the map acts from there.
 */
export function zoomKeysAct(el: FocusLike | null | undefined): boolean {
  return !!el && !typingIn(el) && !!el.closest?.(`[${ZOOM_MARK}]`);
}

// ---- what a key does -----------------------------------------------------------------------------

/** Walking: down, left, right, up, as the office counts directions. */
const KEY_DIR: Record<string, 0 | 1 | 2 | 3> = { ArrowDown: 0, KeyS: 0, ArrowLeft: 1, KeyA: 1, ArrowRight: 2, KeyD: 2, ArrowUp: 3, KeyW: 3 };
/** The direction a key walks in, by where the key sits (W A S D are in the same place on every keyboard). Undefined for every other key. */
export const walkDir = (code: string): 0 | 1 | 2 | 3 | undefined => KEY_DIR[code];

/** What a key asks for. `toMap` is Escape from a list or a bar: the focus goes back to the map. */
export type Command =
  | { kind: 'walk'; dir: 0 | 1 | 2 | 3 }
  | { kind: 'busy' | 'brb' | 'focus' | 'hand' | 'toDesk' | 'interact' | 'list' | 'keys' | 'palette' | 'escape' | 'toMap' | 'enter' | 'zoomIn' | 'zoomOut' | 'overview' | 'feierabend' };

/** What of a key event this needs. */
export interface KeyLike { key: string; code: string; metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean; shiftKey?: boolean; repeat?: boolean }

/**
 * The key map of the office, in one place. `at` is what has the focus, `under` says that a dialog
 * or a view lies over the office.
 *  - While the person types, and under a dialog, no key is a command.
 *  - Ctrl or ⌘ with K opens the search from anywhere (also from a field); no other key with a modifier means anything here.
 *  - With the focus on the map or on nothing: walking, the single letters, the zoom, Escape.
 *    Enter presses the button of the deck only with the focus on the map itself.
 *  - On a button of the zoom control: + - and 0, and nothing else of the map.
 *  - Anywhere else: Escape leads back to the map, and every other key belongs to what has the focus.
 * A key that is held repeats: that walks on (the caller decides how) and does nothing else.
 */
export function commandOf(e: KeyLike, at: FocusLike | null | undefined, under: boolean | (() => boolean) = false): Command | null {
  if (under === true) return null;
  const command = commandAt(e, at);
  // Whether something lies over the office may have to be looked for on the page: asked only for a key that would do something.
  return command && typeof under === 'function' && under() ? null : command;
}

function commandAt(e: KeyLike, at: FocusLike | null | undefined): Command | null {
  if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') return e.repeat ? null : { kind: 'palette' };
  if (typingIn(at) || e.metaKey || e.ctrlKey || e.altKey) return null;
  const zoom = (): Command | null => { const z = zoomKey(e.key); return z === 'in' ? { kind: 'zoomIn' } : z === 'out' ? { kind: 'zoomOut' } : z === 'fit' ? { kind: 'overview' } : null; };
  if (!mapKeysAct(at)) {
    if (e.repeat) return null;
    if (zoomKeysAct(at)) { const z = zoom(); if (z) return z; }
    return e.key === 'Escape' && !e.shiftKey ? { kind: 'toMap' } : null;
  }
  const dir = KEY_DIR[e.code];
  if (dir !== undefined) return { kind: 'walk', dir };
  if (e.repeat) return null;
  // Letters are taken by what is printed on the key, not by where it sits: on a German keyboard Z and Y swap places.
  switch (e.key.length === 1 ? e.key.toLowerCase() : e.key) {
    case 'b': return { kind: 'busy' };
    // G for "gleich zurück": be right back, and back again.
    case 'g': return { kind: 'brb' };
    // C for "concentrated", "konzentriert": focusing, and not any more.
    case 'c': return { kind: 'focus' };
    case 'h': return { kind: 'hand' };
    // F for "Feierabend" (finished): leaving the office for the day, and back again the same day (docs/architecture/08-presence-end-of-day.md).
    case 'f': return { kind: 'feierabend' };
    case 'z': return { kind: 'toDesk' };
    case 'x': case 'e': return { kind: 'interact' };
    case 'l': return { kind: 'list' };
    case '?': return { kind: 'keys' };
    case '/': return { kind: 'palette' };
    case 'Escape': return { kind: 'escape' };
    // Not from the page as a whole: after a dialog closed the focus may rest on nothing, and Enter there must not start a meeting.
    case 'Enter': return at?.closest?.(`[${MAP_MARK}]`) ? { kind: 'enter' } : null;
    default: return zoom();
  }
}

/**
 * What Ctrl or ⌘ with K does to the palette: it opens it, and closes it again. Not under a dialog
 * or the full view: the page behind them is out of reach, and the palette would pull the focus
 * out of them. `modal` answers whether something else on the page is a modal dialog (the tour), told
 * without the palette itself, which is one too. Null for every other key and for a key that is held.
 */
export function paletteKey(e: KeyLike, at: { palette: boolean; dialog: unknown; full: unknown; modal?: () => boolean }): 'open' | 'close' | null {
  if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'k' || e.repeat) return null;
  if (at.palette) return 'close';
  // Asked last and only for this key: looking through the page is not for every key of someone walking.
  return at.dialog || at.full || at.modal?.() ? null : 'open';
}

/**
 * Where Escape goes when nothing that has the focus took it: to what lies on top, wherever the
 * focus is (on the page itself after a click on nothing, on the map, on a button of the dock).
 * A modal on the page first (the palette, a dialog, a question on top of one), then the pane,
 * where the pane takes Escape from outside (`pane`: one opened when asked for; a docked pane
 * takes Escape only from inside, `selPaneEscapesFromOutside`).
 * Null when neither is there: then Escape is a key of the map like before (a card, the
 * conversation, the hints), or leads back to the map. Never from a field someone types in, whose
 * Escape is its own. `modal` is asked only for this key.
 */
export function escapeGoesTo(e: KeyLike, at: { focus: FocusLike | null | undefined; modal: () => boolean; pane: boolean }): 'modal' | 'pane' | null {
  if (e.key !== 'Escape' || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.repeat || typingIn(at.focus)) return null;
  return at.modal() ? 'modal' : at.pane ? 'pane' : null;
}

// ---- the focus after a click ---------------------------------------------------------------------

/** Marks the bars next to the map whose buttons act on the office and open nothing: the dock with its deck, the zoom. */
export const TOOLS_MARK = 'data-map-tools';
/** Marks a button of such a bar that shows a panel (or hides it again): the focus stays on it while the panel is open. */
export const OPENS_PANEL_MARK = 'data-opens-panel';

/** What of a clicked element this needs. */
export interface ClickedLike extends FocusLike { getAttribute?(name: string): string | null; isConnected?: boolean }

/**
 * Whether a click came from a mouse, a finger or a pen, and not from Enter or the space bar on a
 * focused button. Browsers say so in `pointerType`; where that is missing, a click by keyboard
 * carries no count of clicks.
 */
export function pointerClick(e: { pointerType?: string; detail?: number }): boolean {
  if (typeof e.pointerType === 'string') return e.pointerType !== '';
  return (e.detail ?? 0) > 0;
}

/**
 * Whether the focus goes back to the map after a click with the pointer, looked at once the click
 * has done its work. A click leaves the focus on the button, and there the keys of the map do not
 * act: whoever uses the mouse for "do not disturb" and the arrows to walk would stand still. So a
 * button of the bars around the map hands the focus back, unless it opened something (a dialog, a
 * menu, a panel) or the focus has moved on by itself. The same when what was clicked is gone (the
 * button that hides a panel) and the focus was left on nothing. Never for a click by keyboard:
 * that is asked with `pointerClick` before, and the focus of whoever walks with Tab stays put.
 */
export function clickReturnsToMap(button: ClickedLike | null | undefined, after: { dialog: boolean; focus: FocusLike | null | undefined; focusIsButton: boolean }): boolean {
  if (!button || after.dialog || typingIn(button)) return false;
  const tag = after.focus?.tagName?.toUpperCase() ?? '';
  const onNothing = !after.focus || tag === 'BODY' || tag === 'HTML';
  // Gone with what it closed: only when that left the focus on nothing.
  if (button.isConnected === false) return onNothing;
  if (!button.closest?.(`[${TOOLS_MARK}]`)) return false;
  if (button.getAttribute?.('aria-haspopup')) return false;
  const opens = button.getAttribute?.(OPENS_PANEL_MARK);
  // Whether its panel is open now: said as pressed (the dock) or as expanded (the cluster, whose buttons open the pane).
  const open = button.getAttribute?.('aria-pressed') ?? button.getAttribute?.('aria-expanded');
  if (opens !== null && opens !== undefined && open !== 'false') return false;
  // The focus went somewhere else by itself (the search field): it stays there.
  return onNothing || after.focusIsButton;
}

/**
 * Where the focus goes when a dialog closes: back to what opened it, as a dialog does, or to the
 * map. To the map when the opener is gone, and when both the opening and the closing were done
 * with the pointer: then nobody is walking the page with Tab, and the keys should walk again.
 * The pane and the palette ask the same with `openedByPointer: true`: they lie next to the map,
 * and closing them with the pointer alone hands the keys back to it.
 */
export function closeTarget(q: { openerThere: boolean; openedByPointer: boolean; closedByPointer: boolean; openerInDialog?: boolean }): 'opener' | 'map' {
  if (!q.openerThere) return 'map';
  // A question on top of a dialog or a card that stays: the focus belongs back into that one, and the map is not what the person is at.
  if (q.openerInDialog) return 'opener';
  return q.openedByPointer && q.closedByPointer ? 'map' : 'opener';
}

/**
 * The same for the pane and the palette, which lie next to the map and are not dialogs over it:
 * closed with the pointer (the close button, a press elsewhere), the focus goes to the map and the
 * keys walk again; closed with the keyboard (Escape, Enter on the close button), it goes back to
 * what opened them. However they were opened.
 */
export const panelCloseTarget = (q: { openerThere: boolean; closedByPointer: boolean }): 'opener' | 'map' => closeTarget({ ...q, openedByPointer: true });

/** What the person last used, and what they last clicked with the pointer. Kept here so that dialogs can ask. */
const last = { pointer: false, clicked: null as unknown, keys: 0 };
export const noteInput = (pointer: boolean): void => { last.pointer = pointer; if (!pointer) { last.clicked = null; last.keys++; } };
export const noteClicked = (el: unknown): void => { last.clicked = el; };
export const lastInputByPointer = (): boolean => last.pointer;
/**
 * The look at the focus that follows a click with the pointer, once the click has done its work
 * (`clickReturnsToMap`): put off with `schedule`, and dropped when any key came in between. A key
 * right after the click (Escape 14 ms later, from a macro or assistive technology) has put the
 * focus where it belongs, and the late look would move it to the map behind the person's back.
 */
export function lookAfterClick(schedule: (fn: () => void) => void, look: () => void): void {
  const keys = last.keys;
  schedule(() => { if (last.keys === keys) look(); });
}

/**
 * Takes the note of every key and every press of the pointer on the page, in the one place that
 * does: in the capture phase on the window, which runs before anything on the page can take the
 * event or stop it. A pane, a dialog or a menu that keeps Escape to itself would otherwise leave
 * the note at "pointer" from the click that opened it, and the focus would go to the map instead
 * of back to its opener. Returns how to stop.
 */
export function watchInput(win: { addEventListener(type: string, fn: () => void, capture: boolean): void; removeEventListener(type: string, fn: () => void, capture: boolean): void }): () => void {
  const key = () => noteInput(false), pointer = () => noteInput(true);
  win.addEventListener('keydown', key, true);
  win.addEventListener('pointerdown', pointer, true);
  return () => { win.removeEventListener('keydown', key, true); win.removeEventListener('pointerdown', pointer, true); };
}
/** Whether this element is the one the pointer clicked last, with no key pressed since. */
export const clickedByPointer = (el: unknown): boolean => !!el && last.clicked === el;

/**
 * What Escape does as a key of the map, when nothing above it took it (the palette, a dialog and
 * the pane come first, `escapeGoesTo`): an open card closes, else the conversation is left, and
 * only when there is neither a hint of the first visit is skipped. One key, one thing.
 */
export function escapeActs(s: { card: boolean; talking: boolean; hint: boolean }): 'card' | 'leave' | 'hint' | null {
  return s.card ? 'card' : s.talking ? 'leave' : s.hint ? 'hint' : null;
}
