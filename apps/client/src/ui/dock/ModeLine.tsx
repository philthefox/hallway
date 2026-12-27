import { useEffect, useRef } from 'react';
import { useT } from '../../i18n/start.ts';
import { office } from '../../net/office.ts';
import { selMode, useOffice, useUi } from '../../store.ts';
import { Button, Icon } from '../kit/index.ts';
import { focusMap } from '../shell/index.ts';
import { useBannerHeight } from './banner.ts';

/**
 * The mode line: one short sentence while the map is used for something besides walking, and the
 * way out of it. Choosing a desk for someone, choosing a room while booking, following a person.
 * Below the top row; under 640 px directly above the dock (the shell places it).
 */
export function ModeLine() {
  const t = useT();
  const picking = useUi(s => s.picking);
  const picker = useUi(s => s.picker);
  const allowed = useUi(s => s.permissions.includes('admin.members'));
  const following = useOffice(() => office.me?.following ?? null);
  const leader = useOffice(() => { const id = office.me?.following; return id ? office.mirror.member(id)?.name ?? '' : ''; });
  const mode = selMode({ picking, picker }, following);
  const line = useRef<HTMLDivElement>(null);
  // At the top (from 640 px on) the connection banner stands first: the line moves down by its height. Above the dock it has no `top` to move by.
  const banner = useBannerHeight();
  // Whoever stops being an owner in the middle of it has nothing to choose any more.
  useEffect(() => { if (picking && !allowed) useUi.getState().set({ picking: null }); }, [picking, allowed]);
  const kind = mode?.kind ?? null;
  // Choosing a desk came out of the list of desks, and goes back there. A room is chosen for the form that asked, which is still open.
  const back = () => {
    if (kind === 'pickDesk') { useUi.getState().set({ picking: null }); useUi.getState().openFull('desks'); }
    else if (kind === 'pickRoom') useUi.getState().set({ picker: null });
  };
  useEffect(() => {
    if (kind !== 'pickDesk') return;
    line.current?.querySelector<HTMLElement>('button')?.focus({ preventScroll: true });
    // Escape leaves the mode before it means anything else.
    const down = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); back(); } };
    window.addEventListener('keydown', down, true);
    return () => window.removeEventListener('keydown', down, true);
  }, [kind]);
  if (!mode) return null;
  return (
    <div ref={line} className="vo-modeline" role="status" data-testid="mode" data-mode={mode.kind} style={banner > 0 ? { top: `calc(${banner}px + var(--vo-space-xs))` } : undefined}>
      <Icon name={mode.kind === 'follow' ? 'follow' : mode.kind === 'pickRoom' ? 'door' : 'desk'} size={16} />
      {mode.kind === 'pickDesk' && <span className="vo-modeline-text" data-testid="picking">{t('pick.text', { name: picking?.name ?? '' })}</span>}
      {mode.kind === 'pickRoom' && <span className="vo-modeline-text">{t('mode.pickRoom')}</span>}
      {mode.kind === 'follow' && <span className="vo-modeline-text">{leader ? t('mode.follow', { name: leader }) : t('tools.following')}</span>}
      {mode.kind === 'follow'
        ? <Button variant="quiet" size="s" data-testid="tool-following" onClick={e => { office.act('social.unfollow'); if (e.detail > 0) focusMap(); }}>{t('tools.following.hint')}</Button>
        : <Button variant="quiet" size="s" data-testid="picking-cancel" onClick={back}>{t('common.cancel')}</Button>}
    </div>
  );
}
