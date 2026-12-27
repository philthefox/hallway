import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useT } from '../../i18n/start.ts';
import { office } from '../../net/office.ts';
import { useOffice, useUi } from '../../store.ts';
import { Menu, Popover, Portrait, PresenceMark, Sheet, type Detent, type MenuItem } from '../kit/index.ts';
import { useMapSize } from '../shell/index.ts';
import { controls } from '../../input/controls.ts';
import { roleLabel } from '../people.tsx';
import { openDialog } from './state.ts';
import { goFeierabend } from '../../input/feierabend.ts';
import { FOCUS_MINUTES } from '@vo/shared';

/**
 * The person's own menu, behind their portrait at the start of the dock: who they are and how they
 * are, the line about what they are working on, and the ways to what is theirs: their look, the
 * settings, the shortcuts, and for whoever runs the office its administration and the invitations.
 * A popover above the button; where the map area is narrow (under 640 px) a half sheet from the
 * bottom.
 */
export function IchMenu({ anchor, open, onClose, onCover }: { anchor: HTMLElement | null; open: boolean; onClose: () => void; /** How much of the map area's bottom the menu covers as a sheet, in px; 0 when it is gone or a popover. */ onCover?: (px: number) => void }) {
  const t = useT();
  const permissions = useUi(s => s.permissions);
  const me = useOffice(() => office.me!);
  const inMeeting = useOffice(() => !!office.me?.inMeeting && office.shown().meetingMarks);
  const [text, setText] = useState<string | null>(null);
  /** What was last sent: Enter and then leaving the field says it once. */
  const sent = useRef<string | null>(null);
  const send = () => { if (text !== null && text !== me.statusText && text !== sent.current) { office.act('presence.setText', { text }); sent.current = text; } };
  const save = () => { send(); setText(null); };
  const narrow = useMapSize() === 'xs';
  const go = (fn: () => void) => () => { save(); onClose(); fn(); };
  const full = useUi.getState().openFull;
  const brb = me.status === 'brb';
  const focus = me.status === 'focus';
  const talking = useOffice(() => !!office.myGroup());
  const out = useUi(s => s.out);
  const items: MenuItem[] = [
    // Next to how the person is: stepping away for a moment, and back. A switch: its name stays, whether it is on is said by its check.
    ...(permissions.includes('presence') ? [{ id: 'brb', label: t('dock.ich.brb'), icon: 'clock' as const, checked: brb, toggle: true, testid: 'ich-brb', onSelect: go(() => controls.shortcut('brb')) }] : []),
    // Focusing: until ended (also C and the bar), or, while it is off, for a while; the office ends it when the time is up.
    ...(permissions.includes('presence') ? [
      { id: 'focus', label: t('dock.ich.focus'), icon: 'focus' as const, checked: focus, toggle: true, keys: 'C', testid: 'ich-focus', onSelect: go(() => controls.shortcut('focus')) },
      ...(focus ? [] : FOCUS_MINUTES.map(minutes => ({ id: `focus-${minutes}`, label: t('dock.ich.focusFor', { minutes }), icon: 'clock' as const, testid: `ich-focus-${minutes}`, onSelect: go(() => { office.act('presence.setFocus', { focus: true, minutes }); }) }))),
    ] : []),
    // Leaving for the day: an action, not a switch; once chosen, the self card takes over (docs/architecture/08-presence-end-of-day.md).
    ...(permissions.includes('presence') && me.role !== 'guest' && !out ? [{
      id: 'feierabend', label: t('dock.ich.feierabend'), icon: 'sunset' as const, keys: 'F', testid: 'ich-feierabend',
      note: inMeeting ? t('dock.ich.feierabend.meeting') : talking ? t('dock.ich.feierabend.talk') : undefined,
      onSelect: go(() => goFeierabend()),
    }] : []),
    ...(permissions.includes('outfit') ? [{ id: 'outfit', label: t('dock.ich.outfit'), icon: 'outfit' as const, testid: 'open-outfit', onSelect: go(() => full('look')) }] : []),
    { id: 'settings', label: t('dock.ich.settings'), icon: 'settings', testid: 'open-settings', onSelect: go(() => full()) },
    { id: 'keys', label: t('keys.title'), icon: 'keyboard', testid: 'open-shortcuts', onSelect: go(() => openDialog('shortcuts')) },
    ...(permissions.includes('admin.guests') ? [{ id: 'invite', label: t('dock.ich.invite'), icon: 'guest' as const, testid: 'open-invite', onSelect: go(() => full('invites')) }] : []),
    ...(permissions.includes('admin.members') ? [{ id: 'manage', label: t('dock.ich.manage'), icon: 'manage' as const, testid: 'open-manage', onSelect: go(() => full('members')) }] : []),
  ];
  if (!open) return null;
  const close = () => { save(); onClose(); };
  const body = (
    <>
      <div className="vo-dock-me">
        <Portrait outfit={me.outfit} size={40} />
        <div className="vo-dock-who">
          <strong className="vo-dock-myname">{me.name}</strong>
          <span className="vo-dock-mystate"><PresenceMark status={me.status} meeting={inMeeting} label />{t('dock.ich.sep')}{roleLabel(me.role)}</span>
        </div>
      </div>
      <input
        className="vo-input vo-dock-note" placeholder={t('dock.ich.note')} aria-label={t('dock.ich.note.label')} maxLength={80} data-testid="status-text"
        value={text ?? me.statusText} onChange={e => setText(e.target.value)} onBlur={save}
        // Enter says it and the focus stays in the field: the menu is still open, and Escape puts it away with the focus on its button.
        onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); send(); } }}
      />
      <Menu items={items} label={t('dock.ich.label')} />
    </>
  );
  if (narrow) return <IchSheet anchor={anchor} label={t('dock.ich.label')} onClose={close} onCover={onCover}>{body}</IchSheet>;
  return <Popover anchor={anchor} open={open} onClose={close} placement="above" label={t('dock.ich.label')} testid="ich-menu">{body}</Popover>;
}

/**
 * The menu as a sheet from the bottom of the map area, at half its height. It stands in the layer
 * of the map area, not in the dock, which is only as large as its bar. Like the popover it takes
 * the focus, closes with Escape and with a press anywhere else, and hands the focus back to the
 * button when the keyboard closed it.
 */
function IchSheet({ anchor, label, onClose, onCover, children }: { anchor: HTMLElement | null; label: string; onClose: () => void; onCover?: (px: number) => void; children: ReactNode }) {
  const [detent, setDetent] = useState<Detent>('half');
  const ref = useRef<HTMLDivElement>(null);
  const closeNow = useRef(onClose);
  closeNow.current = onClose;
  const host = anchor?.closest<HTMLElement>('.vo-layer') ?? null;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (!el.contains(document.activeElement)) (el.querySelector<HTMLElement>('[data-autofocus]') ?? el).focus({ preventScroll: true });
    const down = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (el.contains(target) || anchor?.contains(target)) return;
      closeNow.current();
    };
    document.addEventListener('pointerdown', down, true);
    return () => document.removeEventListener('pointerdown', down, true);
  }, [host, anchor]);
  // The dock is told how much the sheet covers, and tells the map: the camera keeps the person's figure in what is left above it.
  // At full height nothing is left, so no more than half is said: the picture stays where it was at half.
  const cover = useRef(onCover);
  cover.current = onCover;
  useEffect(() => {
    const el = ref.current;
    if (!el || !host) return;
    const tell = () => cover.current?.(Math.min(el.offsetHeight, Math.round(host.clientHeight / 2)));
    tell();
    const seen = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(tell);
    seen?.observe(el);
    return () => { seen?.disconnect(); cover.current?.(0); };
  }, [host]);
  if (!host) return null;
  // Closed from inside (Escape, the handle): the focus was in the sheet and goes back to the button.
  const back = () => { const inside = !!ref.current?.contains(document.activeElement); onClose(); if (inside) anchor?.focus({ preventScroll: true }); };
  return createPortal(
    <div ref={ref} className={`vo-dock-sheet vo-dock-sheet--${detent}`} tabIndex={-1} data-testid="ich-menu">
      <Sheet open detent={detent} onDetent={setDetent} onClose={back} label={label}>
        <div className="vo-dock-sheetbody">{children}</div>
      </Sheet>
    </div>,
    host,
  );
}
