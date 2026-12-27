import { describe, expect, it } from 'vitest';
import { MAP_MARK, ZOOM_MARK, commandOf, paletteKey, walkDir, type Command, type KeyLike } from './focus.ts';

/**
 * The key map of the office. `controls.ts` listens on the window and does what a key asks for; which
 * key asks for what, from where, is `commandOf` (input/focus.ts), which touches no page and no
 * office and so runs here.
 */
const el = (tagName: string, inside: string[] = [], more: { isContentEditable?: boolean } = {}) => ({ tagName, ...more, closest: (selector: string) => (inside.some(mark => selector.includes(mark)) ? {} : null) });
const map = el('DIV', [MAP_MARK]);
const key = (k: string, code = '', more: Partial<KeyLike> = {}): KeyLike => ({ key: k, code, ...more });
const kind = (e: KeyLike, at: unknown = map, under = false): Command['kind'] | null => commandOf(e, at as never, under)?.kind ?? null;

describe('the key map', () => {
  it('walks with the arrows and with W A S D, by where the keys sit', () => {
    const dirs: [string, number][] = [['ArrowDown', 0], ['KeyS', 0], ['ArrowLeft', 1], ['KeyA', 1], ['ArrowRight', 2], ['KeyD', 2], ['ArrowUp', 3], ['KeyW', 3]];
    for (const [code, dir] of dirs) {
      expect(commandOf(key(code.startsWith('Arrow') ? code : code.slice(3).toLowerCase(), code), map)).toEqual({ kind: 'walk', dir });
      expect(walkDir(code)).toBe(dir);
    }
    expect(walkDir('KeyB')).toBeUndefined();
    // Shift runs: the key still walks. Held down it walks on.
    expect(kind(key('ArrowUp', 'ArrowUp', { shiftKey: true }))).toBe('walk');
    expect(kind(key('ArrowUp', 'ArrowUp', { repeat: true }))).toBe('walk');
  });

  it('knows the single letters, by what is printed on the key', () => {
    const letters: [string, Command['kind']][] = [['b', 'busy'], ['h', 'hand'], ['z', 'toDesk'], ['x', 'interact'], ['e', 'interact'], ['l', 'list'], ['?', 'keys'], ['/', 'palette'], ['Escape', 'escape'], ['+', 'zoomIn'], ['=', 'zoomIn'], ['-', 'zoomOut'], ['0', 'overview']];
    for (const [k, what] of letters) expect(kind(key(k)), k).toBe(what);
    // Capitals too (caps lock), and on a German keyboard Z sits where Y is printed elsewhere.
    expect(kind(key('B', 'KeyB', { shiftKey: true }))).toBe('busy');
    expect(kind(key('z', 'KeyY'))).toBe('toDesk');
    expect(kind(key('y', 'KeyZ'))).toBeNull();
    expect(kind(key('q', 'KeyQ'))).toBeNull();
    expect(kind(key('Tab', 'Tab'))).toBeNull();
  });

  it('does a single letter once, however long the key is held', () => {
    for (const k of ['b', 'h', 'l', '/', '+', '0', 'Escape', 'Enter']) expect(kind(key(k, '', { repeat: true })), k).toBeNull();
  });

  it('acts with the focus on nothing as on the map, except for Enter', () => {
    for (const at of [null, el('BODY'), el('HTML')]) {
      expect(kind(key('b'), at)).toBe('busy');
      expect(kind(key('ArrowLeft', 'ArrowLeft'), at)).toBe('walk');
      expect(kind(key('Enter', 'Enter'), at)).toBeNull();
    }
    expect(kind(key('Enter', 'Enter'))).toBe('enter');
  });
});

describe('keys while the person types', () => {
  const fields = [el('INPUT'), el('TEXTAREA'), el('SELECT'), el('DIV', [], { isContentEditable: true }), el('INPUT', [MAP_MARK])];
  it('are no commands: not the letters, not the arrows, not Escape, not the zoom', () => {
    for (const at of fields) {
      for (const e of [key('b', 'KeyB'), key('h', 'KeyH'), key('l', 'KeyL'), key('/', 'Slash'), key('?'), key('a', 'KeyA'), key('ArrowLeft', 'ArrowLeft'), key('Escape', 'Escape'), key('+'), key('0', 'Digit0'), key('Enter', 'Enter')]) {
        expect(commandOf(e, at), e.key).toBeNull();
      }
    }
  });
  it('are none from a list, a button or a panel either, where only Escape leads back to the map', () => {
    for (const at of [el('BUTTON'), el('LI'), el('DIV', ['.panel'])]) {
      expect(kind(key('b'), at)).toBeNull();
      expect(kind(key('ArrowDown', 'ArrowDown'), at)).toBeNull();
      expect(kind(key('/'), at)).toBeNull();
      expect(kind(key('Escape', 'Escape'), at)).toBe('toMap');
      expect(kind(key('Escape', 'Escape', { repeat: true }), at)).toBeNull();
    }
  });
  it('are none under a dialog or a view that lies over the office', () => {
    for (const e of [key('b'), key('ArrowUp', 'ArrowUp'), key('Escape', 'Escape'), key('k', 'KeyK', { ctrlKey: true }), key('/'), key('Enter', 'Enter')]) expect(commandOf(e, map, true)).toBeNull();
  });
});

describe('the keys of the search', () => {
  it('Ctrl K and ⌘ K open it from anywhere, also from a field', () => {
    for (const at of [map, null, el('BODY'), el('INPUT'), el('BUTTON'), el('BUTTON', [ZOOM_MARK])]) {
      expect(kind(key('k', 'KeyK', { ctrlKey: true }), at)).toBe('palette');
      expect(kind(key('k', 'KeyK', { metaKey: true }), at)).toBe('palette');
      expect(kind(key('K', 'KeyK', { metaKey: true }), at)).toBe('palette');
    }
    expect(kind(key('k', 'KeyK', { ctrlKey: true, repeat: true }))).toBeNull();
  });
  it('the slash opens it from the map only', () => {
    expect(kind(key('/', 'Slash'))).toBe('palette');
    expect(kind(key('/', 'Slash'), el('INPUT'))).toBeNull();
    expect(kind(key('/', 'Slash'), el('BUTTON'))).toBeNull();
  });
  it('no other key with Ctrl, ⌘ or Alt means anything here: the browser keeps its own', () => {
    for (const more of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }]) {
      for (const k of ['b', 'l', '+', '-', '0', 'Escape']) expect(kind(key(k, '', more)), k).toBeNull();
      expect(kind(key('ArrowLeft', 'ArrowLeft', more))).toBeNull();
    }
    expect(kind(key('k', 'KeyK', { ctrlKey: true, shiftKey: true }))).toBeNull();
    expect(kind(key('k', 'KeyK', { ctrlKey: true, altKey: true }))).toBeNull();
    expect(kind(key('k', 'KeyK'))).toBeNull();
  });
});

/** Ctrl or ⌘ with K has one handler (controls.ts), and `paletteKey` is what it decides by. */
describe('the key of the palette', () => {
  const rest = { palette: false, dialog: null, full: null, modal: () => false };
  const ctrlK = key('k', 'KeyK', { ctrlKey: true }), cmdK = key('K', 'KeyK', { metaKey: true });

  it('toggles at rest: opens, and closes when open', () => {
    expect(paletteKey(ctrlK, rest)).toBe('open');
    expect(paletteKey(cmdK, rest)).toBe('open');
    expect(paletteKey(ctrlK, { ...rest, palette: true })).toBe('close');
    expect(paletteKey(cmdK, { ...rest, palette: true })).toBe('close');
  });

  it('is refused under a dialog', () => {
    expect(paletteKey(ctrlK, { ...rest, dialog: { kind: 'confirm' } })).toBeNull();
    expect(paletteKey(ctrlK, { ...rest, modal: () => true })).toBeNull();
  });

  it('is refused under the full view', () => {
    expect(paletteKey(ctrlK, { ...rest, full: { kind: 'settings' } })).toBeNull();
    expect(paletteKey(cmdK, { ...rest, full: { kind: 'settings' } })).toBeNull();
  });

  it('closes when open, whatever lies over the office by then', () => {
    expect(paletteKey(ctrlK, { palette: true, dialog: { kind: 'confirm' }, full: { kind: 'settings' }, modal: () => true })).toBe('close');
  });

  it('looks through the page only for its own key at rest: not for a key of someone walking, and not to close', () => {
    let asked = 0;
    const at = { ...rest, modal: () => { asked++; return false; } };
    for (const e of [key('w', 'KeyW'), key('ArrowLeft', 'ArrowLeft', { repeat: true }), key('k', 'KeyK'), key('j', 'KeyJ', { ctrlKey: true }), key('k', 'KeyK', { ctrlKey: true, repeat: true })]) expect(paletteKey(e, at)).toBeNull();
    expect(paletteKey(ctrlK, { ...at, palette: true })).toBe('close');
    expect(paletteKey(ctrlK, { ...at, dialog: { kind: 'confirm' } })).toBeNull();
    expect(asked).toBe(0);
    expect(paletteKey(ctrlK, at)).toBe('open');
    expect(asked).toBe(1);
  });

  it('is no other key, and not a key that is held', () => {
    expect(paletteKey(key('k', 'KeyK'), rest)).toBeNull();
    expect(paletteKey(key('j', 'KeyJ', { ctrlKey: true }), rest)).toBeNull();
    expect(paletteKey(key('k', 'KeyK', { ctrlKey: true, altKey: true }), rest)).toBeNull();
    expect(paletteKey(key('k', 'KeyK', { ctrlKey: true, shiftKey: true }), rest)).toBeNull();
    expect(paletteKey(key('k', 'KeyK', { ctrlKey: true, repeat: true }), rest)).toBeNull();
    expect(paletteKey(key('k', 'KeyK', { ctrlKey: true, repeat: true }), { ...rest, palette: true })).toBeNull();
  });
});
