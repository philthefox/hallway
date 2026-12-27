import { describe, expect, it } from 'vitest';
import type { PaneView } from '../../store.ts';
import { PANE_W, PANE_W_BOOKING, PANE_W_WIDE, ScrollMemory, detentKey, lineOf, listOf, paneBox, paneFocusMove, sheetBox, tabOf, viewKey } from './paneModel.ts';

const people: PaneView = { kind: 'people' }, rooms: PaneView = { kind: 'rooms' }, room = (areaId: number): PaneView => ({ kind: 'room', areaId }), book: PaneView = { kind: 'book', areaId: null };

describe('where the pane stands', () => {
  it('beside the map from 1024, over it from 640, a sheet below', () => {
    expect(paneBox(1280, people).layout).toBe('beside');
    expect(paneBox(1024, people).layout).toBe('beside');
    expect(paneBox(1023, people).layout).toBe('overlay');
    expect(paneBox(640, people).layout).toBe('overlay');
    expect(paneBox(639, people).layout).toBe('sheet');
  });
  it('is 320 wide, 360 from 1440, 440 for booking, and tells the camera so', () => {
    expect(paneBox(1280, people)).toEqual({ layout: 'beside', width: PANE_W, full: false, inset: 320 });
    expect(paneBox(1440, rooms)).toEqual({ layout: 'beside', width: PANE_W_WIDE, full: false, inset: 360 });
    expect(paneBox(1440, book)).toEqual({ layout: 'beside', width: PANE_W_BOOKING, full: false, inset: 440 });
    expect(paneBox(800, room(3))).toEqual({ layout: 'overlay', width: 320, full: false, inset: 320 });
  });
  it('takes the whole width, and reports nothing, where less than 320 px of map would be left', () => {
    expect(paneBox(760, book)).toEqual({ layout: 'overlay', width: 440, full: false, inset: 440 });
    expect(paneBox(759, book)).toEqual({ layout: 'overlay', width: 759, full: true, inset: 0 });
    expect(paneBox(640, people)).toEqual({ layout: 'overlay', width: 320, full: false, inset: 320 });
  });
  it('as a sheet reports no width; the half sheet reports its height, the full one nothing', () => {
    expect(paneBox(380, people)).toEqual({ layout: 'sheet', width: 380, full: false, inset: 0 });
    expect(sheetBox(700, 'half')).toEqual({ height: 350, inset: 350 });
    expect(sheetBox(700, 'full')).toEqual({ height: 684, inset: 0 });
  });
  it('moves the sheet with the arrow keys on its handle', () => {
    expect(detentKey('half', 'ArrowUp')).toBe('full');
    expect(detentKey('full', 'ArrowDown')).toBe('half');
    expect(detentKey('half', 'ArrowDown')).toBe('close');
    expect(detentKey('half', 'Enter')).toBeNull();
  });
});

describe('the views of the pane', () => {
  it('stand under a tab on the first level only', () => {
    expect(tabOf(people)).toBe('people');
    expect(tabOf({ kind: 'today' })).toBe('today');
    expect(tabOf(room(1))).toBeNull();
    expect(tabOf(book)).toBeNull();
  });
  it('have a name of their own: two rooms are two views', () => { expect(viewKey(room(1))).not.toBe(viewKey(room(2))); expect(viewKey(rooms)).toBe('rooms'); });
});

describe('where a view was scrolled to', () => {
  it('is found again on the way back, and forgotten when the view is opened anew', () => {
    const m = new ScrollMemory();
    expect(m.enter(rooms, [], [])).toBe(0);
    m.keep(rooms, 420);
    // One level down: the details start at their top.
    expect(m.enter(room(1), [rooms], [])).toBe(0);
    m.keep(room(1), 80);
    // Back: the list is where it was left.
    expect(m.enter(rooms, [], [rooms])).toBe(420);
    // The same room again: from its top.
    expect(m.enter(room(1), [rooms], [])).toBe(0);
  });
  it('keeps the places of everything still under the view, two levels down', () => {
    const m = new ScrollMemory();
    m.enter(rooms, [], []); m.keep(rooms, 300);
    m.enter(room(1), [rooms], []); m.keep(room(1), 120);
    m.enter(book, [rooms, room(1)], [rooms]);
    expect(m.enter(room(1), [rooms], [rooms, room(1)])).toBe(120);
    expect(m.enter(rooms, [], [rooms])).toBe(300);
  });
  it('starts another tab at its top and forgets the one before', () => {
    const m = new ScrollMemory();
    m.enter(rooms, [], []); m.keep(rooms, 300);
    expect(m.enter(people, [], [])).toBe(0);
    expect(m.enter(rooms, [], [])).toBe(0);
  });
});

describe('a list that is drawn in part', () => {
  it('says of every line where it stands and how long the list is', () => {
    expect(lineOf(41, 300)).toEqual({ role: 'listitem', 'aria-setsize': 300, 'aria-posinset': 41 });
    expect(listOf('Im Büro')).toEqual({ role: 'list', 'aria-label': 'Im Büro' });
  });
});

describe('where the focus goes when the pane shows another view', () => {
  const at = (o: Partial<Parameters<typeof paneFocusMove>[0]>) => paneFocusMove({ moved: true, docked: true, inside: false, body: false, wasInside: false, onSwitch: false, byPointer: false, ...o });
  it('docked: whoever was inside goes on at the title, also when the focused element went with the old view', () => {
    // Enter on a room row, the back arrow, Escape, "Raum buchen" in the toolbar, submit or cancel of the form: the element is gone, the focus fell to the page.
    expect(at({ body: true, wasInside: true })).toBe('title');
    // Still on an element of the pane that stays (a row of the list that stays): to the title as well.
    expect(at({ inside: true, wasInside: true })).toBe('title');
  });
  it('docked: never takes the focus by itself', () => {
    // On the map, or on a button of the dock: it stays there.
    expect(at({})).toBe('stay');
    expect(at({ wasInside: true })).toBe('stay');
    // On the page itself, but it was not in the pane (a click on nothing, then a room clicked on the map).
    expect(at({ body: true })).toBe('stay');
  });
  it('docked: a click with the pointer inside that takes the clicked element away leaves the focus on the page itself, where the keys of the map act', () => {
    expect(at({ body: true, wasInside: true, byPointer: true })).toBe('stay');
    // Where the focus is still on an element of the pane, it goes on at the title as before.
    expect(at({ inside: true, wasInside: true, byPointer: true })).toBe('title');
  });
  it('stays on a button of the view switch, as on a tab', () => {
    expect(at({ inside: true, wasInside: true, onSwitch: true })).toBe('stay');
    expect(at({ inside: true, onSwitch: true, docked: false })).toBe('stay');
  });
  it('opened when asked for: as before, from the page itself or from inside to the title, from elsewhere nowhere', () => {
    expect(at({ docked: false, body: true })).toBe('title');
    expect(at({ docked: false, body: true, wasInside: true })).toBe('title');
    expect(at({ docked: false, body: true, wasInside: true, byPointer: true })).toBe('title');
    expect(at({ docked: false, inside: true })).toBe('title');
    expect(at({ docked: false })).toBe('stay');
  });
  it('does nothing when the view did not change', () => {
    expect(at({ moved: false, body: true, wasInside: true })).toBe('stay');
    expect(at({ moved: false, docked: false, body: true })).toBe('stay');
  });
});
