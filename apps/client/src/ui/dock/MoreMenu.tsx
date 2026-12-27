import { useT } from '../../i18n/start.ts';
import { Menu, Popover, type IconName, type MenuItem } from '../kit/index.ts';
import { focusMap, stage } from '../shell/index.ts';
import { openDialog } from './state.ts';

export interface MoreItem { id: string; testid: string; label: string; icon: IconName; danger?: boolean; run: () => void }

/**
 * "More": what has no place of its own on the bar. Whatever else applies to the seat or desk the
 * person stands at, the whole office in view (the zoom control is not there under 640 px), and the
 * list of recent messages.
 */
export function MoreMenu({ anchor, open, onClose, extra, unread }: { anchor: HTMLElement | null; open: boolean; onClose: () => void; extra: MoreItem[]; unread: number }) {
  const t = useT();
  // What only acts on the office hands the focus back to the map; what opens a dialog leaves it there.
  const act = (fn: () => void) => () => { onClose(); fn(); focusMap(); };
  // The entry leads to the whole office and never back: chosen while that is the view already, it is marked as the view one has and does nothing.
  const overview = stage()?.lod() === 'overview';
  const items: MenuItem[] = [
    ...extra.map(x => ({ id: x.id, label: x.label, icon: x.icon, danger: x.danger, testid: x.testid, onSelect: act(x.run) })),
    { id: 'overview', label: t('dock.more.overview'), icon: 'fit', testid: 'more-overview', checked: overview, onSelect: act(() => { if (!overview) stage()?.goOverview(); }) },
    { id: 'messages', label: unread > 0 ? t('dock.more.messages.new', { count: unread }) : t('dock.more.messages'), icon: 'chat', testid: 'messages', onSelect: () => { onClose(); openDialog('messages'); } },
  ];
  if (!open) return null;
  return (
    <Popover anchor={anchor} open={open} onClose={onClose} placement="above" label={t('dock.more')} menu testid="more-menu">
      <Menu items={items} label={t('dock.more')} />
    </Popover>
  );
}
