import { formatTime } from '../../i18n/index.ts';
import { useT } from '../../i18n/start.ts';
import { OPENS_PANEL_MARK, TOOLS_MARK } from '../../input/focus.ts';
import { office } from '../../net/office.ts';
import { useOffice, useUi, type PaneView } from '../../store.ts';
import { Icon, Portrait } from '../kit/index.ts';
import { useMapSize } from '../shell/index.ts';
import { clusterPress } from './paneModel.ts';
import { sortEvents, useToday } from './Today.tsx';
import { usePeople } from './watch.ts';

/** The faces shown in the pile at most. */
const FACES = 3;

/**
 * The cluster at the top right: who is in (a pile of faces and "n da"), the rooms, and the next
 * entry of the calendar. Where the pane is docked beside the map they are its view switch; below
 * that width they open the pane at their view and close it again. The calendar chip never joins.
 * Absent while the pane covers this corner. The shell mounts it at the top right (`place` map)
 * only while the pane is not docked, so that the day is fetched once; the docked pane mounts the same at its top
 * (`place` pane), in the place of its own tabs, also above a view one level down.
 */
export function Cluster({ place = 'map' }: { place?: 'map' | 'pane' }) {
  usePeople();
  const t = useT();
  const pane = useUi(s => s.pane);
  const docked = useUi(s => s.paneDocked);
  const size = useMapSize();
  const teams = useUi(s => s.teams);
  const calendar = useOffice(() => office.shown().calendar);
  const waiting = useOffice(() => office.mirror.members().filter(m => m.waiting && m.id !== office.selfId).length);
  const canAdmit = useUi(s => s.permissions.includes('admin.guests'));
  const events = useToday(calendar && teams.connected);
  // Under 1024 px of map the open pane lies over this corner: the cluster steps aside, the pane has its own way out.
  if (pane && (size === 'xs' || size === 'sm')) return null;
  // Docked, the cluster is the row at the top of the pane and the only view switch: nothing of it floats on the map.
  if (docked !== (place === 'pane')) return null;

  const present = office.mirror.members().filter(m => m.online && !m.waiting);
  const faces = [...present.filter(m => m.id !== office.selfId), ...present.filter(m => m.id === office.selfId)].slice(0, FACES);
  const now = Date.now();
  const next = events ? sortEvents(events).find(e => !e.allDay && +new Date(e.end) > now) : undefined;
  const toggle = (kind: 'people' | 'rooms' | 'today') => { const ui = useUi.getState(), does = clusterPress(kind, { docked: ui.paneDocked, shown: ui.pane?.kind ?? null }); if (does === 'close') ui.closePane(); else if (does === 'open') ui.openPane({ kind } as PaneView); };
  const on = (kind: string) => pane?.kind === kind;
  const tools = { [TOOLS_MARK]: '' };
  // Docked, a button says which view is shown (pressed) and opens nothing: after a click the focus goes back to the map, like from the dock.
  // Where the pane opens when asked for, a button says whether it is open (expanded) and keeps the focus while it is.
  const state = (is: boolean) => (docked ? { 'aria-pressed': is } : { 'aria-expanded': is, [OPENS_PANEL_MARK]: '' });
  const guests = canAdmit && waiting > 0;
  const inPane = place === 'pane';
  const nextSays = next ? `${formatTime(next.start)} ${next.subject || t('cal.noTitle')}` : undefined;
  return (
    <div className={inPane ? 'vo-pane-switch' : 'vo-chrome vo-chrome-cluster'} role="toolbar" aria-label={t('cluster.label')} data-testid="cluster" {...tools}>
      <button type="button" className={`vo-chrome-item${on('people') ? ' is-on' : ''}`} data-testid="cluster-people" {...state(on('people'))} aria-controls="vo-pane" aria-label={guests ? t('cluster.people.waiting', { count: present.length, waiting }) : t('cluster.people', { count: present.length })} onClick={() => toggle('people')}>
        <span className="vo-pile" aria-hidden="true">{faces.map(m => <Portrait key={m.id} outfit={m.outfit} size={inPane ? 20 : 24} />)}</span>
        {/* In the narrow row of the pane the number alone, never cut: the word ("da") is in the name of the button. */}
        <span data-testid="cluster-count" data-text={inPane ? present.length : undefined}>{inPane ? present.length : t('cluster.count', { count: present.length })}</span>
        {guests && <span className="vo-chrome-badge" aria-hidden="true">{waiting}</span>}
      </button>
      <button type="button" className={`vo-chrome-item${on('rooms') || on('room') ? ' is-on' : ''}`} data-testid="cluster-rooms" {...state(on('rooms') || on('room'))} aria-controls="vo-pane" onClick={() => toggle('rooms')}>
        <Icon name="door" size={20} /><span className="vo-chrome-word" data-text={inPane ? t('pane.rooms') : undefined}>{t('pane.rooms')}</span>
      </button>
      {calendar && (
        <button type="button" className={`vo-chrome-item${on('today') ? ' is-on' : ''}`} data-testid="cluster-today" {...state(on('today'))} aria-controls="vo-pane" aria-label={next ? t('cluster.today.next', { time: formatTime(next.start), subject: next.subject || t('cal.noTitle') }) : undefined} title={nextSays} onClick={() => toggle('today')}>
          <Icon name="calendar" size={20} />
          <span className="vo-chrome-word">{next ? <><b>{formatTime(next.start)}</b> <span className="vo-chrome-subject">{next.subject || t('cal.noTitle')}</span></> : t('cal.today')}</span>
        </button>
      )}
    </div>
  );
}
