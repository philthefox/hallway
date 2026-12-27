import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { drillsIn, isPaneRoot, nextDock, selDeckShown, selMode, selPaneBack, selPaneEscapes, selPaneEscapesFromOutside, useUi, type PaneView } from './store.ts';
import { escapeActs, escapeGoesTo } from './input/focus.ts';
import { clusterPress, docksAt } from './ui/pane/paneModel.ts';

const ui = () => useUi.getState();
const start = useUi.getState();
beforeEach(() => { useUi.setState(start, true); });

describe('the pane and its way back', () => {
  it('opens a view and closes the Profil', () => {
    useUi.setState({ selected: 'm_1' });
    ui().openPane({ kind: 'people' });
    expect(ui()).toMatchObject({ pane: { kind: 'people' }, paneStack: [], selected: null });
  });
  it('keeps the way back when drilling in: the rooms, a room, its booking', () => {
    ui().openPane({ kind: 'rooms' });
    ui().openPane({ kind: 'room', areaId: 3 });
    ui().openPane({ kind: 'book', areaId: 3 });
    expect(ui().pane).toEqual({ kind: 'book', areaId: 3 });
    expect(ui().paneStack).toEqual([{ kind: 'rooms' }, { kind: 'room', areaId: 3 }]);
    ui().backPane();
    expect(ui().pane).toEqual({ kind: 'room', areaId: 3 });
    ui().backPane();
    expect(ui()).toMatchObject({ pane: { kind: 'rooms' }, paneStack: [] });
    ui().backPane();
    expect(ui().pane).toBeNull();
  });
  it('starts anew for a view that is not a level down', () => {
    ui().openPane({ kind: 'rooms' });
    ui().openPane({ kind: 'room', areaId: 3 });
    ui().openPane({ kind: 'people' });
    expect(ui()).toMatchObject({ pane: { kind: 'people' }, paneStack: [] });
    // A room opened from the map, with nothing before it: back closes.
    ui().closePane();
    ui().openPane({ kind: 'room', areaId: 4 });
    expect(ui().paneStack).toEqual([]);
    ui().backPane();
    expect(ui().pane).toBeNull();
  });
  it('knows what is a level down', () => {
    const rooms: PaneView = { kind: 'rooms' }, room: PaneView = { kind: 'room', areaId: 1 }, today: PaneView = { kind: 'today' }, book: PaneView = { kind: 'book', areaId: null };
    expect(drillsIn(rooms, room)).toBe(true);
    expect(drillsIn(today, room)).toBe(true);
    expect(drillsIn(room, book)).toBe(true);
    expect(drillsIn(today, book)).toBe(true);
    expect(drillsIn(null, room)).toBe(false);
    expect(drillsIn({ kind: 'people' }, room)).toBe(false);
    expect(drillsIn(room, rooms)).toBe(false);
    expect(drillsIn(room, { kind: 'room', areaId: 2 })).toBe(false);
  });
  it('closes with everything it kept, and counts when asked to take the focus', () => {
    ui().openPane({ kind: 'rooms' }, { focus: true });
    ui().openPane({ kind: 'room', areaId: 3 });
    expect(ui().paneFocus).toBe(1);
    ui().closePane();
    expect(ui()).toMatchObject({ pane: null, paneStack: [] });
  });
});

describe('the full view', () => {
  it('opens at the person\'s own section unless another is named, over a closed Profil and palette', () => {
    useUi.setState({ selected: 'm_1', palette: true });
    ui().openFull();
    expect(ui()).toMatchObject({ full: 'me', selected: null, palette: false });
    ui().openFull('members');
    expect(ui().full).toBe('members');
    ui().closeFull();
    expect(ui().full).toBeNull();
  });
});

describe('toasts', () => {
  const ids = () => ui().toasts.entries.map(e => e.toast.text);
  it('keeps one queue: the newest on screen, the others behind it, and all of them in the list of recent messages', () => {
    for (let i = 0; i < 4; i++) ui().toast(`t${i}`, 'warn');
    expect(ids()).toEqual(['t3', 't2', 't1', 't0']);
    expect(ui().log.map(x => x.text)).toEqual(['t0', 't1', 't2', 't3']);
  });
  it('carry at most two things to do, and none unless given', () => {
    const run = () => {};
    const id = ui().toast('gone', 'info', { actions: [{ id: 'undo', label: 'Undo', run }, { id: 'show', label: 'Show', run }, { id: 'more', label: 'More', run }] });
    expect(ui().toasts.entries.find(e => e.toast.id === id)?.toast.actions?.map(a => a.id)).toEqual(['undo', 'show']);
    expect(ui().log.find(x => x.id === id)?.actions?.map(a => a.id)).toEqual(['undo', 'show']);
    const plain = ui().toast('plain');
    expect(ui().toasts.entries.find(e => e.toast.id === plain)?.toast).not.toHaveProperty('actions');
  });
  it('run no clock of their own: a toast stays until time is passed to the queue, and then lives its full time', () => {
    vi.useFakeTimers();
    try {
      ui().toast('plain');
      vi.advanceTimersByTime(60_000);
      expect(ids()).toEqual(['plain']);
      ui().passToasts(4999);
      expect(ids()).toEqual(['plain']);
      ui().passToasts(1);
      expect(ids()).toEqual([]);
    } finally { vi.useRealTimers(); }
  });
  it('an undo toast lives eight seconds, and not while the pointer or the focus holds it', () => {
    ui().toast('"North Star" is being booked, until 14:30.', 'info', { actions: [{ id: 'undo', label: 'Undo', run() {} }] });
    ui().passToasts(7999);
    ui().passToasts(60_000, true);
    expect(ui().toasts.entries).toHaveLength(1);
    ui().passToasts(1);
    expect(ui().toasts.entries).toHaveLength(0);
    // It offered something nobody took: that counts as not seen.
    expect(ui().unseen).toBe(1);
  });
  it('taking one back removes exactly that one, on screen or waiting, and says nothing of it as unseen', () => {
    const first = ui().toast('first', 'info', { actions: [{ id: 'undo', label: 'Undo', run() {} }] }), second = ui().toast('second', 'warn'), third = ui().toast('third');
    expect(new Set([first, second, third]).size).toBe(3);
    ui().dismissToast(first);
    expect(ids()).toEqual(['third', 'second']);
    ui().dismissToast(third);
    expect(ids()).toEqual(['second']);
    const before = ui().toasts;
    ui().dismissToast(first);
    expect(ui().toasts).toBe(before);
    expect(ui().unseen).toBe(0);
    expect(ui().log.map(x => x.text)).toEqual(['first', 'second', 'third']);
  });
  it('counts as unseen a toast that had to give way before it reached the screen again', () => {
    for (let i = 0; i < 9; i++) ui().toast(`t${i}`);
    // Each one is on screen for no time at all before the next: none was read, so they wait, and more than six do not.
    expect(ui().toasts.entries.length).toBe(7);
    expect(ui().unseen).toBe(2);
  });
});

describe('what the map is being used for', () => {
  it('is nothing while walking, and following when the office says so', () => {
    expect(selMode(ui())).toBeNull();
    expect(selMode(ui(), 'm_2')).toEqual({ kind: 'follow', id: 'm_2' });
  });
  it('is choosing a desk or a room before following', () => {
    useUi.setState({ picking: { memberId: 'm_1', name: 'Ada' } });
    expect(selMode(ui(), 'm_2')).toEqual({ kind: 'pickDesk', forMember: 'm_1' });
    useUi.setState({ picking: null, picker: { rooms: new Map([[3, { free: true }]]), chosen: null } });
    expect(selMode(ui(), 'm_2')).toEqual({ kind: 'pickRoom' });
  });
  it('takes a room chosen on the map only while the picker is on and offers it', () => {
    ui().pickRoom(3);
    expect(ui().picker).toBeNull();
    useUi.setState({ picker: { rooms: new Map([[3, { free: true }]]), chosen: null } });
    ui().pickRoom(9);
    expect(ui().picker?.chosen).toBeNull();
    ui().pickRoom(3);
    expect(ui().picker?.chosen).toBe(3);
  });
});

describe('the first visit and the deck', () => {
  it('starts over when asked, over a closed full view', () => {
    useUi.setState({ full: 'help', hint: 2 });
    ui().replayFirst();
    expect(ui()).toMatchObject({ first: 'lights', hint: 0, full: null, dialog: null });
  });
  it('says whether the deck is up as the dock wrote it', () => {
    expect(selDeckShown(ui())).toBe(false);
    useUi.setState({ deckShown: true });
    expect(selDeckShown(ui())).toBe(true);
  });
});

describe('the pane docked beside the map', () => {
  it('docks from 1024 px of map area and opens when asked for below', () => {
    expect((['xs', 'sm', 'md', 'lg'] as const).map(docksAt)).toEqual([false, false, true, true]);
  });

  it('is there from the moment the map area is wide enough, with the people, and nothing closes it', () => {
    expect(ui()).toMatchObject({ pane: null, paneDocked: false });
    ui().dockPane(true);
    expect(ui()).toMatchObject({ pane: { kind: 'people' }, paneStack: [], paneDocked: true });
    ui().closePane();
    expect(ui().pane).toEqual({ kind: 'people' });
    ui().backPane();
    expect(ui().pane).toEqual({ kind: 'people' });
  });

  it('switches its view with the cluster: the shown one does nothing, another shows its view', () => {
    expect(clusterPress('people', { docked: true, shown: 'people' })).toBeNull();
    expect(clusterPress('rooms', { docked: true, shown: 'people' })).toBe('open');
    // From the details of a room, "rooms" leads back to the list.
    expect(clusterPress('rooms', { docked: true, shown: 'room' })).toBe('open');
    // Where the pane opens when asked for, the buttons open it and close it again, as before.
    expect(clusterPress('people', { docked: false, shown: null })).toBe('open');
    expect(clusterPress('people', { docked: false, shown: 'people' })).toBe('close');
    expect(clusterPress('today', { docked: false, shown: 'people' })).toBe('open');
  });

  it('goes back to the first level that was shown last, from a view opened from elsewhere and after closing', () => {
    ui().dockPane(true);
    ui().openPane({ kind: 'rooms' });
    // A room clicked on the map while the people are shown is no level down from them: still there is a way back.
    ui().openPane({ kind: 'people' });
    ui().openPane({ kind: 'room', areaId: 3 });
    expect(ui().paneStack).toEqual([]);
    expect(selPaneBack(ui())).toBe(true);
    ui().backPane();
    expect(ui().pane).toEqual({ kind: 'people' });
    expect(selPaneBack(ui())).toBe(false);
    ui().openPane({ kind: 'rooms' });
    ui().openPane({ kind: 'book', areaId: null });
    ui().closePane();
    expect(ui()).toMatchObject({ pane: { kind: 'rooms' }, paneStack: [] });
    expect(isPaneRoot(ui().pane)).toBe(true);
  });

  it('docked: from the map or the page itself Escape passes the pane by at any level and goes on to a Profil, the conversation, a hint', () => {
    const body = { tagName: 'BODY' }, map = { tagName: 'CANVAS' }, esc = { key: 'Escape', code: 'Escape' }, none = () => false;
    const goes = (focus: object) => escapeGoesTo(esc, { focus, modal: none, pane: selPaneEscapesFromOutside(ui()) });
    ui().dockPane(true);
    expect(goes(body)).toBeNull();
    // One level down, too: the key is not the pane's from outside.
    ui().openPane({ kind: 'rooms' });
    ui().openPane({ kind: 'room', areaId: 3 });
    expect(goes(body)).toBeNull();
    expect(goes(map)).toBeNull();
    ui().openPane({ kind: 'book', areaId: 3 });
    expect(goes(map)).toBeNull();
    // So it is a key of the map: the Profil first, then the conversation, then the hint.
    expect(escapeActs({ card: true, talking: true, hint: true })).toBe('card');
    expect(escapeActs({ card: false, talking: true, hint: true })).toBe('leave');
    expect(escapeActs({ card: false, talking: false, hint: true })).toBe('hint');
    // A modal over the office still comes first.
    expect(escapeGoesTo(esc, { focus: body, modal: () => true, pane: selPaneEscapesFromOutside(ui()) })).toBe('modal');
  });

  it('docked: with the focus inside, Escape goes one level up, and at the first level it is left to lead to the map', () => {
    ui().dockPane(true);
    // At the first level the pane does not take the key: it goes on to the map (`toMap`).
    expect(selPaneEscapes(ui())).toBe(false);
    ui().openPane({ kind: 'rooms' });
    ui().openPane({ kind: 'room', areaId: 3 });
    expect(selPaneEscapes(ui())).toBe(true);
    ui().backPane();
    expect(ui().pane).toEqual({ kind: 'rooms' });
    expect(selPaneEscapes(ui())).toBe(false);
    // Also from a view that was opened from elsewhere.
    ui().openPane({ kind: 'book', areaId: null });
    expect(selPaneEscapes(ui())).toBe(true);
    ui().backPane();
    expect(ui().pane).toEqual({ kind: 'rooms' });
  });

  it('opened when asked for: Escape from the map goes to the pane as before', () => {
    const body = { tagName: 'BODY' }, esc = { key: 'Escape', code: 'Escape' };
    ui().openPane({ kind: 'rooms' });
    ui().openPane({ kind: 'room', areaId: 3 });
    expect(escapeGoesTo(esc, { focus: body, modal: () => false, pane: selPaneEscapesFromOutside(ui()) })).toBe('pane');
    ui().closePane();
    expect(escapeGoesTo(esc, { focus: body, modal: () => false, pane: selPaneEscapesFromOutside(ui()) })).toBeNull();
  });

  it('takes Escape as before where it opens when asked for: it closes from its first level', () => {
    ui().openPane({ kind: 'people' });
    expect(selPaneEscapes(ui())).toBe(true);
    ui().backPane();
    expect(ui().pane).toBeNull();
    expect(selPaneEscapes(ui())).toBe(false);
  });
});

describe('the map area crossing the width from which the pane is docked', () => {
  it('growing docks the pane with what was open, else with the last first-level view', () => {
    expect(nextDock({ pane: null, paneStack: [], paneHome: 'people' }, true)).toEqual({ paneDocked: true, pane: { kind: 'people' }, paneStack: [] });
    expect(nextDock({ pane: null, paneStack: [], paneHome: 'rooms' }, true)).toEqual({ paneDocked: true, pane: { kind: 'rooms' }, paneStack: [] });
    const open = { pane: { kind: 'room', areaId: 3 } as PaneView, paneStack: [{ kind: 'rooms' } as PaneView], paneHome: 'rooms' as const };
    expect(nextDock(open, true)).toEqual({ paneDocked: true, pane: open.pane, paneStack: open.paneStack });
  });

  it('shrinking closes the pane, but keeps a booking form open over the map', () => {
    expect(nextDock({ pane: { kind: 'people' }, paneStack: [], paneHome: 'people' }, false)).toEqual({ paneDocked: false, pane: null, paneStack: [] });
    expect(nextDock({ pane: { kind: 'room', areaId: 3 }, paneStack: [{ kind: 'rooms' }], paneHome: 'rooms' }, false)).toEqual({ paneDocked: false, pane: null, paneStack: [] });
    const form = { pane: { kind: 'book', areaId: 3, subject: 'Review' } as PaneView, paneStack: [{ kind: 'rooms' } as PaneView], paneHome: 'rooms' as const };
    expect(nextDock(form, false)).toEqual({ paneDocked: false, pane: form.pane, paneStack: form.paneStack });
  });

  it('through the store: shrink, grow, and the view comes back', () => {
    ui().dockPane(true);
    ui().openPane({ kind: 'rooms' });
    ui().dockPane(false);
    expect(ui()).toMatchObject({ pane: null, paneDocked: false });
    // On demand now: it closes for good.
    ui().openPane({ kind: 'today' });
    ui().closePane();
    expect(ui().pane).toBeNull();
    ui().dockPane(true);
    expect(ui()).toMatchObject({ pane: { kind: 'today' }, paneDocked: true });
    // Told the same again, nothing changes.
    const before = ui().pane;
    ui().dockPane(true);
    expect(ui().pane).toBe(before);
  });
});
