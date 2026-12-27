import { useEffect, useRef } from 'react';
import { useT } from '../../i18n/start.ts';
import { shown, stays, waiting } from '../../model/toasts.ts';
import { Button, Icon } from '../kit/index.ts';
import { office } from '../../net/office.ts';
import { useOffice, useUi } from '../../store.ts';
import { announce, focusMap } from '../shell/index.ts';
import { useBannerHeight } from './banner.ts';
import { follow, leave, openDialog, pass, press, waitingNow } from './state.ts';

/** How often the time of the toast on screen is counted down. */
const STEP_MS = 250;

/**
 * What is said in passing: one toast at a time, the newest, with "+n" for those that wait behind
 * it. A toast can offer up to two things to do. A plain one leaves after 5 seconds, one with
 * something to do after 8, a warning when it is closed; the time stands still while the pointer or
 * the focus is on it. Every toast is read out the moment it is said (ui/dock/state.ts), so the box
 * itself is no live region. It is a region with a name, a landmark of its own: it stands outside
 * the others, over the dialogs too. All of them stay in the list of recent messages.
 */
export function Toasts() {
  const t = useT();
  const queue = useUi(s => s.toasts);
  const toast = shown(queue), more = waiting(queue);
  const paused = useRef(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => follow(announce), []);
  // Who waits to be let in, for those who may let them in: one toast each, taken back when the guest is off the list (ui/dock/state.ts).
  const mayAdmit = useUi(s => s.permissions.includes('admin.guests'));
  const waitingList = useOffice(() => JSON.stringify(office.mirror.members().filter(m => m.waiting && m.id !== office.selfId).map(m => ({ id: m.id, name: m.name }))));
  useEffect(() => { waitingNow(JSON.parse(waitingList) as { id: string; name: string }[], mayAdmit, (name, args) => office.act(name, args)); }, [waitingList, mayAdmit]);
  // Under the connection banner, however many lines that has: its height is measured, not assumed.
  const banner = useBannerHeight();
  const id = toast?.id ?? null;
  useEffect(() => {
    if (id === null) return;
    paused.current = !!box.current?.matches(':hover, :focus-within');
    let last = performance.now();
    const timer = setInterval(() => { const now = performance.now(); pass(now - last, paused.current); last = now; }, STEP_MS);
    return () => clearInterval(timer);
  }, [id]);
  if (!toast) return null;
  const warn = toast.tone === 'warn';
  // The focus was in the toast that goes: it returns to the map instead of falling on nothing.
  const done = (fn: () => void) => { const inside = !!box.current?.contains(document.activeElement); fn(); if (inside) focusMap(); };
  const hold = () => { paused.current = !!box.current?.matches(':hover, :focus-within'); };
  return (
    <div
      ref={box} key={toast.id} className={`vo-toast${warn ? ' vo-toast--warn' : ''}`} role="region" aria-label={t('app.live')} style={banner > 0 ? { top: `calc(${banner}px + var(--vo-space-xs))` } : undefined}
      onPointerEnter={() => { paused.current = true; }} onPointerLeave={hold} onFocus={() => { paused.current = true; }} onBlur={() => queueMicrotask(hold)}
      onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); done(() => leave(toast.id)); } }}
    >
      <span className="vo-toast-icon"><Icon name={warn ? 'warning' : 'info'} /></span>
      <p className="vo-toast-text" data-testid="toast" data-tone={toast.tone}>{toast.text}</p>
      {(toast.actions?.length || more > 0 || stays(queue)) && (
        <span className="vo-toast-actions">
          {toast.actions?.map(a => (
            <Button key={a.id} variant="quiet" size="s" data-testid="toast-action" data-action={a.id} onClick={() => done(() => { press(toast.id, a.id); })}>{a.label}</Button>
          ))}
          {more > 0 && (
            <Button variant="quiet" size="s" className="vo-toast-more" data-testid="toast-more" aria-haspopup="dialog" aria-label={t('toast.more.label', { count: more })} onClick={() => openDialog('messages')}>{t('toast.more', { count: more })}</Button>
          )}
          {stays(queue) && (
            <button type="button" className="vo-toast-close" data-testid="toast-close" title={t('common.close')} aria-label={t('common.close')} onClick={() => done(() => leave(toast.id))}><Icon name="close" size={16} /></button>
          )}
        </span>
      )}
    </div>
  );
}
