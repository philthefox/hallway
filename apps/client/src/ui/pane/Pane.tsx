import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useT } from '../../i18n/start.ts';
import { controls } from '../../input/controls.ts';
import { lastInputByPointer, panelCloseTarget } from '../../input/focus.ts';
import { office } from '../../net/office.ts';
import { selPaneEscapes, useOffice, useUi, type PaneView } from '../../store.ts';
import { SegmentedControl } from '../kit/index.ts';
import { measureMapSize, setInset, useMapSize } from '../shell/index.ts';
import { Booking } from './Booking.tsx';
import { Cluster } from './Cluster.tsx';
import { ScrollMemory, detentKey, docksAt, paneBox, paneFocusMove, sheetBox, tabOf, viewKey, type Detent, type PaneBox } from './paneModel.ts';
import { People } from './People.tsx';
import { Room } from './Room.tsx';
import { Rooms } from './Rooms.tsx';
import { Today } from './Today.tsx';
import { BusyItemView, BusyView } from '../busy/BusyPane.tsx';

/** What a view of the pane gets from the pane: the tabs to put under its header, and where the pane stands. */
export interface ViewProps { tabs: ReactNode; box: PaneBox; detent: Detent }

const memory = new ScrollMemory();
/** The last request for the focus that was answered: an older one does not pull the focus in when the pane opens again. */
let answered = 0;

/** The size of the map area, measured on the page: the pane follows every pixel of it, not only the breakpoints. */
function useMapBox(ref: React.RefObject<HTMLElement | null>): { w: number; h: number } {
  const [box, setBox] = useState(() => ({ w: typeof innerWidth === 'number' ? innerWidth : 1280, h: typeof innerHeight === 'number' ? innerHeight : 800 }));
  useLayoutEffect(() => {
    const map = ref.current?.closest<HTMLElement>('.vo-map');
    if (!map) return;
    const measure = () => setBox(b => (b.w === map.clientWidth && b.h === map.clientHeight ? b : { w: map.clientWidth, h: map.clientHeight }));
    measure();
    if (typeof ResizeObserver !== 'function') return;
    const seen = new ResizeObserver(measure);
    seen.observe(map);
    return () => seen.disconnect();
  }, []);
  return box;
}

/** The three views of the first level, as tabs. The calendar is absent for guests and where the office switched it off. */
function Tabs({ view }: { view: PaneView }) {
  const t = useT();
  const calendar = useOffice(() => office.shown().calendar);
  const at = tabOf(view);
  if (!at) return null;
  return (
    <SegmentedControl
      label={t('pane.tabs')} value={at} onChange={kind => useUi.getState().openPane({ kind })}
      options={[
        { value: 'people' as const, label: t('rail.people'), testid: 'pane-tab-people' },
        { value: 'rooms' as const, label: t('pane.rooms'), testid: 'pane-tab-rooms' },
        ...(calendar ? [{ value: 'today' as const, label: t('cal.today'), testid: 'pane-tab-today' }] : []),
      ]}
    />
  );
}

/**
 * The one pane: people, rooms with the details of a room one level down, the day, and booking.
 * Beside the map from 1024 px of map area, over it from 640, a sheet from the bottom below. It
 * tells the camera how much it covers, so the subject of the map stays in the middle of what is
 * left. It is also the office without the map, for a keyboard and a screen reader: a region named
 * "Räume und Personen" that holds everything the map shows.
 */
export function Pane() {
  const view = useUi(s => s.pane);
  // The office can switch the calendar off for everyone while it is open: the view goes with it.
  const calendar = useOffice(() => (office.space ? office.shown().calendar : true));
  const bookings = useOffice(() => (office.space ? office.shown().bookings : true));
  useEffect(() => {
    // Docked, the pane does not close: it shows the people, which every office has.
    if ((view?.kind === 'today' && !calendar) || (view?.kind === 'book' && !bookings)) { const ui = useUi.getState(); if (ui.paneDocked) ui.openPane({ kind: 'people' }); else ui.closePane(); }
  }, [view, calendar, bookings]);
  // From 1024 px of map area the pane stands beside the map and is always there (people at the start); below, it opens when asked for.
  // Before the page is painted, so the camera knows what the pane covers before the map comes up.
  const size = useMapSize();
  // Read from the page, not from the guess made from the window before the map area was bound: no frame docked that undocks at the first report of the observer.
  useLayoutEffect(() => { useUi.getState().dockPane(docksAt(measureMapSize())); }, [size]);
  // The anchor stays on the page while the pane is closed: it is where the size of the map area is read.
  return view ? <Open view={view} /> : null;
}

function Open({ view }: { view: PaneView }) {
  const t = useT();
  const root = useRef<HTMLElement>(null);
  const map = useMapBox(root);
  const stack = useUi(s => s.paneStack);
  const paneFocus = useUi(s => s.paneFocus);
  const docked = useUi(s => s.paneDocked);
  const [detent, setDetent] = useState<Detent>('half');
  const box = paneBox(map.w, view);
  const sheet = box.layout === 'sheet' ? sheetBox(map.h, detent) : null;
  const key = viewKey(view);

  // What the camera is told: the width beside or over the map, the height of the half sheet.
  useLayoutEffect(() => { setInset('pane', box.inset); setInset('sheet', sheet?.inset ?? 0); }, [box.inset, sheet?.inset]);
  useEffect(() => () => { setInset('pane', 0); setInset('sheet', 0); memory.clear(); }, []);

  // Whether the keyboard focus was in the pane before the view changed. A view changed from inside takes the
  // focused element away with it, and the focus falls to the page itself before the new view is laid out.
  const wasInside = useRef(false);
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    wasInside.current = el.contains(document.activeElement);
    // The focus coming to rest somewhere tells; a press of the pointer elsewhere also does, as it can leave the focus on the page itself.
    // The focus leaving to nothing does not: an element taken off the page (or made disabled), the window losing the focus.
    const moved = (e: Event) => { wasInside.current = el.contains(e.target as Node); };
    document.addEventListener('focusin', moved);
    document.addEventListener('pointerdown', moved, true);
    return () => { document.removeEventListener('focusin', moved); document.removeEventListener('pointerdown', moved, true); };
  }, []);

  // Each view starts at its top; coming back from one level down finds the list where it was left.
  const before = useRef<{ key: string; stack: readonly PaneView[] }>({ key: '', stack: [] });
  useLayoutEffect(() => {
    const body = root.current?.querySelector<HTMLElement>('.vo-paneshell-body');
    const top = memory.enter(view, stack, before.current.stack);
    const moved = before.current.key !== '' && before.current.key !== key;
    before.current = { key, stack };
    if (body) body.scrollTop = top;
    // Whoever was in the pane with the keyboard goes on at the name of the new view; a docked pane never takes the focus by itself.
    const at = document.activeElement;
    const does = paneFocusMove({
      moved, docked: useUi.getState().paneDocked, inside: !!at && root.current?.contains(at) === true, body: !at || at === document.body,
      wasInside: wasInside.current, onSwitch: !!at?.closest?.('[data-testid="cluster"]'), byPointer: lastInputByPointer(),
    });
    if (does === 'title') root.current?.querySelector<HTMLElement>('[data-pane-title]')?.focus({ preventScroll: true });
  }, [key]);
  // Asked for from the keyboard (the skip link, the key L): the focus goes to the name of the view, and the list follows.
  useEffect(() => { if (paneFocus !== answered) { answered = paneFocus; root.current?.querySelector<HTMLElement>('[data-pane-title]')?.focus({ preventScroll: true }); } }, [paneFocus]);
  // Closed while the focus was inside: it goes back to what opened the pane, or to the map.
  const opener = useRef<HTMLElement | null>(typeof document !== 'undefined' && document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null);
  useEffect(() => {
    const el = root.current;
    return () => {
      const at = document.activeElement;
      if (at && at !== document.body && !el?.contains(at)) return;
      const byPointer = lastInputByPointer();
      queueMicrotask(() => {
        if (document.activeElement && document.activeElement !== document.body) return;
        // Closed with the pointer: the keys walk again. Closed with the keyboard: back to what opened it (`panelCloseTarget`, the rule of a dialog).
        if (panelCloseTarget({ openerThere: !!opener.current?.isConnected, closedByPointer: byPointer }) === 'opener') opener.current!.focus({ preventScroll: true }); else controls.focusMap();
      });
    };
  }, []);

  const onScroll = (e: React.UIEvent) => { const el = e.target as HTMLElement; if (el.classList?.contains('vo-paneshell-body')) memory.keep(view, el.scrollTop); };
  // Docked, the cluster at the top of the pane is the view switch: the tabs of the views are left out.
  const props: ViewProps = { tabs: docked ? undefined : <Tabs view={view} />, box, detent };
  const body = view.kind === 'people' ? <People {...props} />
    : view.kind === 'rooms' ? <Rooms {...props} />
    : view.kind === 'room' ? <Room key={view.areaId} areaId={view.areaId} fromMap={view.fromMap} {...props} />
    : view.kind === 'today' ? <Today {...props} />
    : view.kind === 'busy' ? <BusyView what={view.what} {...props} />
    : view.kind === 'busyItem' ? <BusyItemView key={viewKey(view)} item={view.item} line={view.line} {...props} />
    : <Booking view={view} {...props} />;
  const handle = (e: React.KeyboardEvent) => {
    const to = detentKey(detent, e.key);
    if (!to) return;
    e.preventDefault();
    if (to === 'close') useUi.getState().closePane(); else setDetent(to);
  };
  return (
    <section
      ref={root} id="vo-pane" className={`vo-pane vo-pane--${box.layout}${box.full ? ' is-full' : ''}`} aria-label={t('places.title')}
      data-testid="pane" data-view={view.kind} data-layout={box.layout} data-docked={docked ? '' : undefined} data-detent={sheet ? detent : undefined}
      style={sheet ? { height: sheet.height } : box.full ? undefined : { width: box.width }} onScrollCapture={onScroll}
      // Escape goes one level up, and closes the pane from its first level. A field that still has something to clear, and a question on top, take the key first.
      // A docked pane at its first level leaves the key alone: it leads back to the map. From the map a docked pane is passed by at any level (a card, the conversation, a hint).
      onKeyDown={e => { if (e.key !== 'Escape' || e.defaultPrevented || !selPaneEscapes(useUi.getState())) return; e.stopPropagation(); e.preventDefault(); useUi.getState().backPane(); }}
    >
      {sheet && <button type="button" className="vo-pane-handle" data-testid="sheet-handle" aria-label={detent === 'half' ? t('kit.sheet.full') : t('kit.sheet.half')} aria-expanded={detent === 'full'} onClick={() => setDetent(detent === 'half' ? 'full' : 'half')} onKeyDown={handle} />}
      {docked && <Cluster place="pane" />}
      {body}
    </section>
  );
}
