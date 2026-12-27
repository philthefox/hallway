import { useEffect, useRef, useState } from 'react';
import { comeBack, goFeierabend } from '../../input/feierabend.ts';
import { compareNames } from '../../i18n/index.ts';
import { useT } from '../../i18n/start.ts';
import { controls } from '../../input/controls.ts';
import { lastInputByPointer, panelCloseTarget } from '../../input/focus.ts';
import { paletteItems, stepOption, type PaletteItem } from '../../model/palette.ts';
import { office } from '../../net/office.ts';
import { useUi } from '../../store.ts';
import { RealMark, mapRooms } from '../common/rooms.tsx';
import { Icon, type IconName } from '../kit/index.ts';
import { whereIs } from '../people.tsx';
import { announce, stage } from '../shell/index.ts';
import { openProfil } from './People.tsx';
import { RoomStateMark, lockedRooms, stateOfRoom, walkToRoom } from './shared.tsx';
import { useBookings, usePeople } from './watch.ts';

const ICON: Record<PaletteItem['action'], IconName> = { person: 'people', go: 'door', book: 'calendar', settings: 'settings', manage: 'manage', overview: 'fit', shortcuts: 'keyboard', brb: 'clock', feierabend: 'sunset', back: 'door' };

/** Does what an entry of the palette stands for. */
function run(item: PaletteItem): void {
  const ui = useUi.getState();
  ui.set({ palette: false });
  if (item.action === 'person' && item.memberId) {
    // Go to someone who is in: walk over, and show who it is. Someone who is not in is shown.
    const m = office.mirror.member(item.memberId);
    if (m?.online && !m.waiting) office.act('move.toMember', { memberId: m.id });
    openProfil(item.memberId);
  } else if (item.action === 'go' && typeof item.areaId === 'number') {
    walkToRoom(item.areaId, mapRooms().find(r => r.id === item.areaId)?.name ?? '');
  } else if (item.action === 'book') ui.openPane({ kind: 'book', areaId: item.areaId ?? null });
  else if (item.action === 'settings') ui.openFull('me');
  else if (item.action === 'manage') ui.openFull('members');
  else if (item.action === 'overview') stage()?.goOverview();
  else if (item.action === 'shortcuts') ui.set({ dialog: 'shortcuts' });
  else if (item.action === 'brb') controls.shortcut('brb');
  else if (item.action === 'feierabend') goFeierabend();
  else if (item.action === 'back') comeBack();
}

/**
 * The command palette: a field and what it finds. Three kinds only: people (go to), rooms (go to,
 * book) and a few commands. Ctrl/⌘ K opens and closes it (input/controls.ts decides when, like every
 * key of the office); Escape and a press elsewhere close it.
 */
export function Palette() {
  const open = useUi(s => s.palette);
  return open ? <Open /> : null;
}

function Open() {
  usePeople();
  useBookings();
  const t = useT();
  const permissions = useUi(s => s.permissions);
  const [query, setQuery] = useState('');
  const [at, setAt] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const close = () => useUi.getState().set({ palette: false });
  // The focus goes back to what opened the palette or to the map, when nothing else took it.
  const opener = useRef<HTMLElement | null>(document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null);
  useEffect(() => {
    const down = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node | null)) close(); };
    document.addEventListener('pointerdown', down, true);
    return () => {
      document.removeEventListener('pointerdown', down, true);
      // Closed with the pointer: the keys walk again. Closed with the keyboard: back to what opened it (`panelCloseTarget`, the rule of a dialog and the pane).
      const byPointer = lastInputByPointer();
      queueMicrotask(() => {
        if (document.activeElement && document.activeElement !== document.body) return;
        if (panelCloseTarget({ openerThere: !!opener.current?.isConnected, closedByPointer: byPointer }) === 'opener') opener.current!.focus({ preventScroll: true }); else controls.focusMap();
      });
    };
  }, []);

  const now = Date.now(), locked = lockedRooms(), shown = office.shown();
  const states = new Map(mapRooms().map(r => [r.id, stateOfRoom(r.id, now, locked)]));
  const items = paletteItems(query, {
    people: office.mirror.members().filter(m => !m.waiting).map(m => ({ id: m.id, name: m.name, msName: m.msName, online: m.online, where: m.online ? whereIs(m) : t('card.offline') })),
    rooms: mapRooms().map(r => ({ id: r.id, name: r.name, meta: '', bookable: office.roomLinked(r.id) !== false })),
    selfId: office.selfId, booking: shown.bookings, owner: permissions.includes('admin.members'),
    words: { book: t('book.action'), bookRoom: room => t('book.action.label', { room }), settings: t('settings.title'), manage: t('manage.title'), overview: t('palette.overview'), shortcuts: t('palette.shortcuts'),
      ...(permissions.includes('presence') ? { brb: t('palette.brb') } : {}),
      ...(permissions.includes('presence') && office.me?.role !== 'guest' ? { feierabend: useUi.getState().out ? { label: t('palette.back'), action: 'back' as const } : { label: t('palette.feierabend'), action: 'feierabend' as const } } : {}) },
    brbOn: office.me?.status === 'brb',
    compare: compareNames,
  });
  const on = Math.min(at, items.length - 1);
  const count = items.length;
  useEffect(() => { if (query.trim()) announce(count ? t('palette.found', { count }) : t('palette.none', { query: query.trim() }), 'polite'); }, [query, count]);
  useEffect(() => { document.getElementById(`vo-palette-${items[on]?.id}`)?.scrollIntoView({ block: 'nearest' }); }, [on, query]);
  const key = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setAt(stepOption(count, on, 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setAt(stepOption(count, on, -1)); }
    else if (e.key === 'Home' && count) { e.preventDefault(); setAt(0); }
    else if (e.key === 'End' && count) { e.preventDefault(); setAt(count - 1); }
    else if (e.key === 'Enter' && items[on]) { e.preventDefault(); run(items[on]); }
    else if (e.key === 'Tab') { e.preventDefault(); }
  };
  const realRooms = new Set(mapRooms().filter(r => r.real).map(r => r.id));
  const heads: Record<PaletteItem['kind'], string> = { person: t('people.title'), room: t('pane.rooms'), command: t('palette.commands') };
  return (
    <div ref={root} className="vo-palette" role="dialog" aria-modal="true" aria-label={t('palette.label')} data-testid="palette" onKeyDown={key}>
      <div className="vo-palette-field">
        <Icon name="search" size={20} />
        <input
          autoFocus className="vo-palette-input" type="text" role="combobox" aria-expanded="true" aria-controls="vo-palette-list" aria-autocomplete="list" aria-activedescendant={items[on] ? `vo-palette-${items[on].id}` : undefined}
          aria-label={t('palette.label')} placeholder={t('palette.placeholder')} autoComplete="off" spellCheck={false} data-testid="palette-input" value={query} onChange={e => { setQuery(e.target.value); setAt(0); }}
        />
      </div>
      <div className="vo-palette-list" id="vo-palette-list" role="listbox" aria-label={t('palette.results')}>
        {items.map((item, i) => {
          const state = item.action === 'go' && typeof item.areaId === 'number' ? states.get(item.areaId) : undefined;
          // A room that exists on site carries its mark here as on the map: "Konferenzraum Nord" next to "Konferenzpavillon".
          const real = item.kind === 'room' && typeof item.areaId === 'number' && realRooms.has(item.areaId);
          return (
            <div key={item.id} role="presentation">
              {(i === 0 || items[i - 1].kind !== item.kind) && <div className="vo-palette-head" role="presentation">{heads[item.kind]}</div>}
              {/* Chosen with the pointer without taking the focus out of the field. */}
              <div id={`vo-palette-${item.id}`} className={`vo-palette-item${i === on ? ' is-active' : ''}`} role="option" aria-selected={i === on} aria-checked={item.checked} data-testid="palette-item" data-kind={item.kind} data-action={item.action} onPointerMove={() => { if (i !== on) setAt(i); }} onPointerDown={e => e.preventDefault()} onClick={() => run(item)}>
                <Icon name={ICON[item.action]} size={20} />
                <span className="vo-palette-text"><span>{item.label}{real && <> <RealMark label /></>}</span>{item.meta && <small>{item.meta}</small>}</span>
                {item.checked && <Icon name="check" size={16} />}
                {state && <RoomStateMark {...state} />}
                <span className="vo-palette-verb" aria-hidden="true">{(item.action === 'person' && item.online) || item.action === 'go' ? t('places.go') : ''}</span>
              </div>
            </div>
          );
        })}
        {count === 0 && <p className="vo-palette-none" data-testid="palette-empty">{t('palette.none', { query: query.trim() })}</p>}
      </div>
    </div>
  );
}
