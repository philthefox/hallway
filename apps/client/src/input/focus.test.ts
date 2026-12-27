import { describe, expect, it } from 'vitest';
import { ENTER_GUARD_MS, enterPresses } from '../model/deck.ts';
import { MAP_MARK, TOOLS_MARK, ZOOM_MARK, commandOf, clickReturnsToMap, clickedByPointer, closeTarget, escapeActs, escapeGoesTo, lastInputByPointer, lookAfterClick, mapKeysAct, panelCloseTarget, watchInput, noteClicked, noteInput, pointerClick, typingIn, zoomKey, zoomKeysAct } from './focus.ts';

/** An element as the keyboard handler sees it: its tag, and which marks its ancestors (or itself) carry. */
const el = (tagName: string, inside: string[] = [], more: { isContentEditable?: boolean } = {}) => ({ tagName, ...more, closest: (selector: string) => (inside.some(mark => selector.includes(mark)) ? {} : null) });

describe('which keys belong to the map', () => {
  it('acts with the focus on nothing (the page) and on the map', () => {
    expect(mapKeysAct(null)).toBe(true);
    expect(mapKeysAct(el('BODY'))).toBe(true);
    expect(mapKeysAct(el('HTML'))).toBe(true);
    expect(mapKeysAct(el('DIV', ['data-map']))).toBe(true);
    expect(mapKeysAct(el('CANVAS', ['data-map']))).toBe(true);
  });
  it('never acts from a button, a list, a panel, a card, a dialog or a scrollable region', () => {
    // A line of the people list, a button of the bar on the left, the body of the owner's dialog, the heading of the list of rooms.
    for (const e of [el('BUTTON', ['.panel']), el('BUTTON', ['nav']), el('DIV', ['[role="dialog"]']), el('H2', ['.panel']), el('BUTTON'), el('A'), el('DIV')]) expect(mapKeysAct(e)).toBe(false);
  });
  it('never acts while the person types, even in a field that would stand on the map', () => {
    for (const e of [el('INPUT', ['data-map']), el('TEXTAREA', ['data-map']), el('SELECT', ['data-map']), el('DIV', ['data-map'], { isContentEditable: true })]) {
      expect(typingIn(e)).toBe(true);
      expect(mapKeysAct(e)).toBe(false);
    }
    expect(typingIn(el('BUTTON'))).toBe(false);
    expect(typingIn(null)).toBe(false);
  });
  it('lets the keys + - and 0, and only those, act from a button of the zoom control', () => {
    const button = el('BUTTON', ['data-zoom-keys']);
    // The control is not the map: walking, waving and the rest stay with the map.
    expect(mapKeysAct(button)).toBe(false);
    expect(zoomKeysAct(button)).toBe(true);
    expect(zoomKeysAct(el('DIV', ['data-zoom-keys']))).toBe(true);
    // Not from any other button, a panel or a dialog, not from nothing (there the map has the keys anyway), not while typing.
    for (const e of [el('BUTTON'), el('BUTTON', ['.panel']), el('BUTTON', ['nav']), el('DIV', ['[role="dialog"]']), el('BODY'), null, el('INPUT', ['data-zoom-keys'])]) expect(zoomKeysAct(e)).toBe(false);
    expect(['+', '=', '-', '_', '0'].map(zoomKey)).toEqual(['in', 'in', 'out', 'out', 'fit']);
    for (const key of ['ArrowUp', 'ArrowLeft', 'b', 'h', 'z', 'x', 'e', 'l', '?', 'Escape', 'Enter', ' ', '1', '9', 'Tab']) expect(zoomKey(key)).toBeNull();
  });
});

describe('where the focus goes after a click', () => {
  /** A button as the click handler sees it: where it stands, what it says about itself, and whether it is still on the page. */
  const button = (inside: string[], attrs: Record<string, string> = {}, isConnected = true) => ({ ...el('BUTTON', inside), isConnected, getAttribute: (name: string) => attrs[name] ?? null });
  const onButton = { dialog: false, focus: el('BUTTON'), focusIsButton: true };
  const onNothing = { dialog: false, focus: el('BODY'), focusIsButton: false };

  it('tells a click with the mouse, a finger or a pen from Enter or the space bar on a button', () => {
    for (const pointerType of ['mouse', 'touch', 'pen']) expect(pointerClick({ pointerType, detail: 1 })).toBe(true);
    expect(pointerClick({ pointerType: '', detail: 0 })).toBe(false);
    // A browser that does not say what clicked: a click by keyboard counts no clicks.
    expect(pointerClick({ detail: 1 })).toBe(true);
    expect(pointerClick({ detail: 0 })).toBe(false);
    expect(pointerClick({})).toBe(false);
  });
  it('hands the focus back to the map after a tool, a zoom button, or a button of the rail that closed a panel', () => {
    // "Do not disturb", "raise hand", "to my desk": pressed or not, they open nothing.
    expect(clickReturnsToMap(button(['data-map-tools'], { 'aria-pressed': 'true' }), onButton)).toBe(true);
    expect(clickReturnsToMap(button(['data-map-tools'], { 'aria-pressed': 'false' }), onButton)).toBe(true);
    expect(clickReturnsToMap(button(['data-map-tools']), onButton)).toBe(true);
    expect(clickReturnsToMap(button(['data-map-tools', 'data-zoom-keys']), onButton)).toBe(true);
    // A tool that went away with its click (standing up where there is no seat any more) left the focus on nothing.
    expect(clickReturnsToMap(button(['data-map-tools'], {}, false), onNothing)).toBe(true);
    // The button of a panel in the rail: pressed again, the panel is closed.
    expect(clickReturnsToMap(button(['data-map-tools'], { 'data-opens-panel': '', 'aria-pressed': 'false' }), onButton)).toBe(true);
    // "The office" in the rail closes whichever panel is open.
    expect(clickReturnsToMap(button(['data-map-tools'], { 'aria-pressed': 'true' }), onButton)).toBe(true);
    // The button that hides a panel, inside it, is gone with the panel.
    expect(clickReturnsToMap(button(['.panel'], {}, false), onNothing)).toBe(true);
  });
  it('leaves the focus where it is when the click opened something, or was not on a bar of the map', () => {
    // A dialog: by what the button says of itself, and by what is on the page afterwards.
    expect(clickReturnsToMap(button(['data-map-tools'], { 'aria-haspopup': 'dialog' }), onButton)).toBe(false);
    expect(clickReturnsToMap(button(['data-map-tools']), { ...onButton, dialog: true })).toBe(false);
    expect(clickReturnsToMap(button(['.panel'], {}, false), { ...onNothing, dialog: true })).toBe(false);
    // A panel that is open now, and the search, which shows the panel and puts the focus into its field.
    expect(clickReturnsToMap(button(['data-map-tools'], { 'data-opens-panel': '', 'aria-pressed': 'true' }), onButton)).toBe(false);
    expect(clickReturnsToMap(button(['data-map-tools'], { 'data-opens-panel': '' }), onButton)).toBe(false);
    // The focus moved on by itself.
    expect(clickReturnsToMap(button(['data-map-tools']), { dialog: false, focus: el('INPUT', ['.panel']), focusIsButton: false })).toBe(false);
    expect(clickReturnsToMap(button(['.panel'], {}, false), { dialog: false, focus: el('BUTTON', ['.panel']), focusIsButton: false })).toBe(false);
    // A line of a list, a button of a panel or of a card: the keys there belong to the list.
    for (const b of [button(['.panel']), button(['[role="dialog"]']), button([]), null, undefined]) expect(clickReturnsToMap(b, onButton)).toBe(false);
  });
  it('gives the focus of a dialog that closes to the map only when the pointer opened and closed it, or the opener is gone', () => {
    expect(closeTarget({ openerThere: true, openedByPointer: true, closedByPointer: true })).toBe('map');
    // A question on top of a dialog or card that stays open: back to the button in it, also with the pointer. The map lies behind it.
    expect(closeTarget({ openerThere: true, openerInDialog: true, openedByPointer: true, closedByPointer: true })).toBe('opener');
    expect(closeTarget({ openerThere: false, openerInDialog: true, openedByPointer: true, closedByPointer: true })).toBe('map');
    // Whoever came with Tab and Enter gets the focus back on the button, however the dialog was closed.
    expect(closeTarget({ openerThere: true, openedByPointer: false, closedByPointer: true })).toBe('opener');
    expect(closeTarget({ openerThere: true, openedByPointer: false, closedByPointer: false })).toBe('opener');
    // Opened with the mouse and closed with Escape: back to the button too.
    expect(closeTarget({ openerThere: true, openedByPointer: true, closedByPointer: false })).toBe('opener');
    for (const openedByPointer of [true, false]) for (const closedByPointer of [true, false]) expect(closeTarget({ openerThere: false, openedByPointer, closedByPointer })).toBe('map');
  });
  it('gives the focus of the pane and of the palette to the map when the pointer closed them, and to the opener when the keyboard did', () => {
    // The close button pressed with the mouse, a press next to the palette: the keys walk again.
    expect(panelCloseTarget({ openerThere: true, closedByPointer: true })).toBe('map');
    // Escape, or Enter on the close button: back to the button of the cluster that opened it.
    expect(panelCloseTarget({ openerThere: true, closedByPointer: false })).toBe('opener');
    // The opener is gone (the cluster steps aside under a narrow pane): the map either way.
    expect(panelCloseTarget({ openerThere: false, closedByPointer: false })).toBe('map');
    expect(panelCloseTarget({ openerThere: false, closedByPointer: true })).toBe('map');
  });
  it('keeps the focus on a button of the cluster while its pane is open, and hands it to the map when that button closed the pane', () => {
    // The cluster says open or closed with `aria-expanded`, the dock with `aria-pressed`.
    expect(clickReturnsToMap(button(['data-map-tools'], { 'data-opens-panel': '', 'aria-expanded': 'true' }), onButton)).toBe(false);
    expect(clickReturnsToMap(button(['data-map-tools'], { 'data-opens-panel': '', 'aria-expanded': 'false' }), onButton)).toBe(true);
    expect(clickReturnsToMap(button(['data-map-tools'], { 'data-opens-panel': '', 'aria-pressed': 'false', 'aria-expanded': 'true' }), onButton)).toBe(true);
  });
  it('remembers what the pointer clicked until a key is pressed', () => {
    const a = {}, b = {};
    noteInput(true); noteClicked(a);
    expect([lastInputByPointer(), clickedByPointer(a), clickedByPointer(b), clickedByPointer(null)]).toEqual([true, true, false, false]);
    noteInput(false);
    expect([lastInputByPointer(), clickedByPointer(a)]).toEqual([false, false]);
  });
});

describe('the dock and the zoom control next to the map', () => {
  const button = (inside: string[], attrs: Record<string, string> = {}, isConnected = true) => ({ ...el('BUTTON', inside), isConnected, getAttribute: (name: string) => attrs[name] ?? null });
  const onButton = { dialog: false, focus: el('BUTTON'), focusIsButton: true };
  const onNothing = { dialog: false, focus: el('BODY'), focusIsButton: false };

  it('carry the marks the handlers look for', () => {
    expect([MAP_MARK, TOOLS_MARK, ZOOM_MARK]).toEqual(['data-map', 'data-map-tools', 'data-zoom-keys']);
  });
  it('hand the focus back to the map after a pointer click on a tool of the dock, the button of the deck, or a zoom button', () => {
    // The dock carries the mark as a whole, so the deck's button stands inside it too.
    expect(clickReturnsToMap(button([TOOLS_MARK], { 'aria-pressed': 'true' }), onButton)).toBe(true);
    expect(clickReturnsToMap(button([TOOLS_MARK], { 'data-action': 'talk' }), onButton)).toBe(true);
    expect(clickReturnsToMap(button([TOOLS_MARK, ZOOM_MARK], { 'aria-pressed': 'false' }), onButton)).toBe(true);
    // A line of a menu of the dock is gone once it was chosen.
    expect(clickReturnsToMap(button([TOOLS_MARK], { role: 'menuitem' }, false), onNothing)).toBe(true);
  });
  it('leave the focus on the buttons that open a menu, and in what a menu opened', () => {
    expect(clickReturnsToMap(button([TOOLS_MARK], { 'aria-haspopup': 'true' }), onButton)).toBe(false);
    expect(clickReturnsToMap(button([TOOLS_MARK], { 'aria-haspopup': 'menu' }), onButton)).toBe(false);
    expect(clickReturnsToMap(button([TOOLS_MARK], { role: 'menuitem' }, false), { ...onNothing, dialog: true })).toBe(false);
  });
  it('let + - and 0 act from the zoom control, and nothing else of the map', () => {
    const zoom = el('BUTTON', [ZOOM_MARK, TOOLS_MARK]);
    expect(commandOf({ key: '+', code: 'BracketRight' }, zoom)).toEqual({ kind: 'zoomIn' });
    expect(commandOf({ key: '-', code: 'Slash' }, zoom)).toEqual({ kind: 'zoomOut' });
    expect(commandOf({ key: '0', code: 'Digit0' }, zoom)).toEqual({ kind: 'overview' });
    expect(commandOf({ key: 'b', code: 'KeyB' }, zoom)).toBeNull();
    expect(commandOf({ key: 'ArrowUp', code: 'ArrowUp' }, zoom)).toBeNull();
    // From a tool of the dock not even those: the keys there belong to the bar.
    expect(commandOf({ key: '+', code: 'BracketRight' }, el('BUTTON', [TOOLS_MARK]))).toBeNull();
    expect(commandOf({ key: 'Escape', code: 'Escape' }, el('BUTTON', [TOOLS_MARK]))).toEqual({ kind: 'toMap' });
  });
});

describe('G, be right back', () => {
  const map = el('DIV', [MAP_MARK]);
  it('is a single key of the map, by what is printed on it, and nothing while typing or held', () => {
    expect(commandOf({ key: 'g', code: 'KeyG' }, map)).toEqual({ kind: 'brb' });
    expect(commandOf({ key: 'G', code: 'KeyG', shiftKey: true }, map)).toEqual({ kind: 'brb' });
    expect(commandOf({ key: 'g', code: 'KeyG' }, el('BODY'))).toEqual({ kind: 'brb' });
    // C for "konzentriert": focusing, on the map only, not while typing.
    expect(commandOf({ key: 'c', code: 'KeyC' }, map)).toEqual({ kind: 'focus' });
    expect(commandOf({ key: 'c', code: 'KeyC' }, el('INPUT'))).toBeNull();
    expect(commandOf({ key: 'g', code: 'KeyG' }, el('INPUT'))).toBeNull();
    expect(commandOf({ key: 'g', code: 'KeyG' }, el('BUTTON', [TOOLS_MARK]))).toBeNull();
    expect(commandOf({ key: 'g', code: 'KeyG', repeat: true }, map)).toBeNull();
    expect(commandOf({ key: 'g', code: 'KeyG', metaKey: true }, map)).toBeNull();
    expect(commandOf({ key: 'g', code: 'KeyG' }, map, true)).toBeNull();
  });
  it('takes no key of walking, and no other key takes it', () => {
    for (const [key, code] of [['w', 'KeyW'], ['a', 'KeyA'], ['s', 'KeyS'], ['d', 'KeyD'], ['b', 'KeyB'], ['h', 'KeyH']]) expect(commandOf({ key, code }, map)).not.toEqual({ kind: 'brb' });
  });
});

describe('F, Feierabend', () => {
  const map = el('DIV', [MAP_MARK]);
  it('is a single key of the map, and nothing while typing, with a modifier or held', () => {
    expect(commandOf({ key: 'f', code: 'KeyF' }, map)).toEqual({ kind: 'feierabend' });
    expect(commandOf({ key: 'F', code: 'KeyF', shiftKey: true }, map)).toEqual({ kind: 'feierabend' });
    expect(commandOf({ key: 'f', code: 'KeyF' }, el('INPUT'))).toBeNull();
    expect(commandOf({ key: 'f', code: 'KeyF', repeat: true }, map)).toBeNull();
    expect(commandOf({ key: 'f', code: 'KeyF', ctrlKey: true }, map)).toBeNull();
    expect(commandOf({ key: 'f', code: 'KeyF', metaKey: true }, map)).toBeNull();
    expect(commandOf({ key: 'f', code: 'KeyF' }, map, true)).toBeNull();
  });
  it('takes no other key', () => {
    for (const [key, code] of [['w', 'KeyW'], ['a', 'KeyA'], ['s', 'KeyS'], ['d', 'KeyD'], ['b', 'KeyB'], ['g', 'KeyG'], ['h', 'KeyH'], ['z', 'KeyZ'], ['x', 'KeyX'], ['e', 'KeyE'], ['l', 'KeyL']]) expect(commandOf({ key, code }, map)).not.toEqual({ kind: 'feierabend' });
  });
});

describe('Enter on the map', () => {
  const enter = { key: 'Enter', code: 'Enter' };
  it('is a command only with the focus on the map itself', () => {
    expect(commandOf(enter, el('DIV', [MAP_MARK]))).toEqual({ kind: 'enter' });
    // The focus on nothing (after a dialog closed), on a button of the dock, in a field.
    expect(commandOf(enter, el('BODY'))).toBeNull();
    expect(commandOf(enter, null)).toBeNull();
    expect(commandOf(enter, el('BUTTON', [TOOLS_MARK]))).toBeNull();
    expect(commandOf(enter, el('INPUT', [MAP_MARK]))).toBeNull();
    expect(commandOf({ ...enter, repeat: true }, el('DIV', [MAP_MARK]))).toBeNull();
    expect(commandOf(enter, el('DIV', [MAP_MARK]), true)).toBeNull();
  });
  it('presses the filled button of the deck, and not within half a second of its appearing or changing', () => {
    expect(ENTER_GUARD_MS).toBe(500);
    expect(enterPresses({ primary: true, since: 2000, now: 2499 })).toBe(false);
    expect(enterPresses({ primary: true, since: 2000, now: 2500 })).toBe(true);
    expect(enterPresses({ primary: false, since: 2000, now: 9000 })).toBe(false);
  });
});

describe('Escape with the focus somewhere else', () => {
  const esc = { key: 'Escape', code: 'Escape' };
  const yes = () => true, no = () => false;
  it('goes to what lies on top, wherever the focus is: a modal (palette, dialog, question) before the pane', () => {
    for (const focus of [null, el('BODY'), el('DIV', ['data-map']), el('BUTTON', ['data-map-tools'])]) {
      expect(escapeGoesTo(esc, { focus, modal: yes, pane: true })).toBe('modal');
      expect(escapeGoesTo(esc, { focus, modal: yes, pane: false })).toBe('modal');
      expect(escapeGoesTo(esc, { focus, modal: no, pane: true })).toBe('pane');
    }
  });
  it('is a key of the map when nothing lies on top: a card, the conversation, the hints', () => {
    expect(escapeGoesTo(esc, { focus: el('BODY'), modal: no, pane: false })).toBeNull();
    expect(commandOf(esc, el('BODY'))).toEqual({ kind: 'escape' });
    expect(commandOf(esc, el('BUTTON', ['data-map-tools']))).toEqual({ kind: 'toMap' });
  });
  it('is left to a field someone types in, and is no other key', () => {
    expect(escapeGoesTo(esc, { focus: el('INPUT'), modal: no, pane: true })).toBeNull();
    expect(escapeGoesTo({ ...esc, shiftKey: true }, { focus: el('BODY'), modal: yes, pane: true })).toBeNull();
    expect(escapeGoesTo({ ...esc, repeat: true }, { focus: el('BODY'), modal: yes, pane: true })).toBeNull();
  });
  it('looks through the page only for Escape', () => {
    let asked = 0;
    const modal = () => { asked++; return false; };
    for (const e of [{ key: 'w', code: 'KeyW' }, { key: 'ArrowLeft', code: 'ArrowLeft', repeat: true }, { key: 'Enter', code: 'Enter' }]) expect(escapeGoesTo(e, { focus: el('BODY'), modal, pane: true })).toBeNull();
    expect(asked).toBe(0);
    expect(escapeGoesTo(esc, { focus: el('BODY'), modal, pane: true })).toBe('pane');
    expect(asked).toBe(1);
  });
});

describe('whether something lies over the office, asked only when a key would do something', () => {
  const map = el('DIV', ['data-map']);
  it('is not asked for a key that means nothing there, and decides for one that does', () => {
    let asked = 0;
    const under = (answer: boolean) => () => { asked++; return answer; };
    // A letter typed into a field, a letter on a button, a key with a modifier, a key that repeats on a button.
    expect(commandOf({ key: 'b', code: 'KeyB' }, el('INPUT'), under(true))).toBeNull();
    expect(commandOf({ key: 'b', code: 'KeyB' }, el('BUTTON'), under(true))).toBeNull();
    expect(commandOf({ key: 'b', code: 'KeyB', ctrlKey: true }, map, under(true))).toBeNull();
    expect(commandOf({ key: 'q', code: 'KeyQ' }, map, under(true))).toBeNull();
    expect(asked).toBe(0);
    expect(commandOf({ key: 'w', code: 'KeyW' }, map, under(false))).toEqual({ kind: 'walk', dir: 3 });
    expect(commandOf({ key: 'w', code: 'KeyW' }, map, under(true))).toBeNull();
    expect(asked).toBe(2);
    // Told outright, as before.
    expect(commandOf({ key: 'w', code: 'KeyW' }, map, true)).toBeNull();
    expect(commandOf({ key: 'w', code: 'KeyW' }, map, false)).toEqual({ kind: 'walk', dir: 3 });
  });
});

describe('Escape as a key of the map', () => {
  const esc = { key: 'Escape', code: 'Escape' };
  it('does one thing: the card, else the conversation, and a hint only when there is neither', () => {
    expect(escapeActs({ card: true, talking: true, hint: true })).toBe('card');
    expect(escapeActs({ card: false, talking: true, hint: true })).toBe('leave');
    expect(escapeActs({ card: false, talking: false, hint: true })).toBe('hint');
    expect(escapeActs({ card: false, talking: false, hint: false })).toBeNull();
  });
  it('never reaches a hint while the palette, a dialog or the pane is open: those take the key first', () => {
    const body = el('BODY');
    // What lies on top takes it (`escapeGoesTo`), and the key of the map is not asked at all.
    expect(escapeGoesTo(esc, { focus: body, modal: () => true, pane: false })).toBe('modal');
    expect(escapeGoesTo(esc, { focus: body, modal: () => false, pane: true })).toBe('pane');
    // And with something modal on the page no key is a command of the map (the palette is `aria-modal`).
    expect(commandOf(esc, body, () => true)).toBeNull();
    // Only with nothing above is it a key of the map, and then it does one of the things above.
    expect(escapeGoesTo(esc, { focus: body, modal: () => false, pane: false })).toBeNull();
    expect(commandOf(esc, body, () => false)).toEqual({ kind: 'escape' });
  });
});

describe('what the person last used, noted for every key and every press', () => {
  /** A window as far as this goes: listeners by type and phase, and an event that a component on the page may stop before it bubbles. */
  const page = () => {
    const listeners: { type: string; fn: () => void; capture: boolean }[] = [];
    return {
      listeners,
      addEventListener: (type: string, fn: () => void, capture: boolean) => { listeners.push({ type, fn, capture }); },
      removeEventListener: (type: string, fn: () => void, capture: boolean) => { const i = listeners.findIndex(l => l.type === type && l.fn === fn && l.capture === capture); if (i >= 0) listeners.splice(i, 1); },
      /** Capture on the window runs first; `stopped` says that something on the page stopped the event, so nothing that bubbles to the window runs. */
      fire(type: string, stopped = false) { for (const l of [...listeners]) if (l.type === type && (l.capture || !stopped)) l.fn(); },
    };
  };
  const closed = (openerThere = true) => panelCloseTarget({ openerThere, closedByPointer: lastInputByPointer() });

  it('listens in the capture phase, so that a key someone stops is noted all the same', () => {
    const win = page(), stop = watchInput(win);
    expect(win.listeners.map(l => [l.type, l.capture])).toEqual([['keydown', true], ['pointerdown', true]]);
    win.fire('pointerdown');
    expect(lastInputByPointer()).toBe(true);
    // Escape inside the pane: the pane takes the key and stops it.
    win.fire('keydown', true);
    expect(lastInputByPointer()).toBe(false);
    win.fire('pointerdown', true);
    expect(lastInputByPointer()).toBe(true);
    stop();
    expect(win.listeners).toEqual([]);
    win.fire('keydown');
    expect(lastInputByPointer()).toBe(true);
  });

  it('forgets what the pointer clicked once a key is pressed, also a key that was stopped', () => {
    const win = page(), stop = watchInput(win), button = {};
    win.fire('pointerdown'); noteClicked(button);
    expect(clickedByPointer(button)).toBe(true);
    win.fire('keydown', true);
    expect(clickedByPointer(button)).toBe(false);
    stop();
  });

  it('gives the focus of the pane and of the palette to the opener or the map by how they were closed', () => {
    const win = page(), stop = watchInput(win);
    // Opened by a click on the cluster, a row focused, closed with Escape, which the pane (and the palette) stops: back to the opener.
    win.fire('pointerdown'); win.fire('keydown', true);
    expect(closed()).toBe('opener');
    // Opened by the pointer and closed by the pointer: the map.
    win.fire('pointerdown'); win.fire('pointerdown', true);
    expect(closed()).toBe('map');
    // Opened by a key (L, Ctrl+K) and closed by the pointer: the map.
    win.fire('keydown'); win.fire('pointerdown', true);
    expect(closed()).toBe('map');
    // Opened by a key and closed by a key: the opener, and the map when the opener is gone.
    win.fire('keydown'); win.fire('keydown', true);
    expect(closed()).toBe('opener');
    expect(closed(false)).toBe('map');
    stop();
  });

  it('gives the focus of a dialog back to its opener when Escape closed it, which the dialog stops too', () => {
    const win = page(), stop = watchInput(win);
    win.fire('pointerdown'); win.fire('keydown', true);
    expect(closeTarget({ openerThere: true, openedByPointer: true, closedByPointer: lastInputByPointer() })).toBe('opener');
    win.fire('pointerdown'); win.fire('pointerdown');
    expect(closeTarget({ openerThere: true, openedByPointer: true, closedByPointer: lastInputByPointer() })).toBe('map');
    stop();
  });
});

describe('the look at the focus after a click, and a key that came first', () => {
  /** A timer by hand: what was put off runs when the test says so. */
  const timer = () => { const waiting: (() => void)[] = []; return { schedule: (fn: () => void) => { waiting.push(fn); }, fire: () => { for (const fn of waiting.splice(0)) fn(); } }; };

  it('looks when nothing came in between, as before', () => {
    const t = timer();
    let looked = 0;
    noteInput(true);
    lookAfterClick(t.schedule, () => { looked++; });
    expect(looked).toBe(0);
    t.fire();
    expect(looked).toBe(1);
    // A press of the pointer in between is no key: the look still comes.
    lookAfterClick(t.schedule, () => { looked++; });
    noteInput(true);
    t.fire();
    expect(looked).toBe(2);
  });

  it('leaves the focus untouched when a key came after the click and before the timer: Escape right after opening the pane', () => {
    const t = timer();
    let looked = 0;
    noteInput(true);
    lookAfterClick(t.schedule, () => { looked++; });
    noteInput(false);
    t.fire();
    expect(looked).toBe(0);
    // The next click is looked at again: the key before it does not count against it.
    noteInput(true);
    lookAfterClick(t.schedule, () => { looked++; });
    t.fire();
    expect(looked).toBe(1);
  });

  it('counts a key that a pane or a dialog stopped, since the note is taken before anyone can stop it', () => {
    const t = timer(), listeners: { type: string; fn: () => void }[] = [];
    const stop = watchInput({ addEventListener: (type, fn) => { listeners.push({ type, fn }); }, removeEventListener: () => {} });
    let looked = 0;
    listeners.find(l => l.type === 'pointerdown')!.fn();
    lookAfterClick(t.schedule, () => { looked++; });
    listeners.find(l => l.type === 'keydown')!.fn();
    t.fire();
    expect(looked).toBe(0);
    stop();
  });
});
