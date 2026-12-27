/**
 * "Feierabend" from the page (docs/architecture/08-presence-end-of-day.md): leaving for the day, its undo within ten seconds, and
 * coming back the same day. The office decides; the page says what it did and keeps the toast.
 */
import { DEFAULT_TIME_ZONE, FEIERABEND_UNDO_MS, entranceDoor, officeFriday } from '@vo/shared';
import { t } from '../i18n/index.ts';
import { office } from '../net/office.ts';
import { ui } from '../store.ts';
import { reducedMotion } from '../ui/kit/motion.ts';
import { announce } from '../ui/shell/Announcer.tsx';
import { atDoor } from '../model/feierabend.ts';

const zone = () => office.space?.timeZone || DEFAULT_TIME_ZONE;
/** Whether it is Friday at the office: then it is "Schönes Wochenende". */
export const friday = (): boolean => officeFriday(zone());

/** The tile of the entrance door of this floor plan, if it has one. */
export function doorTile(): [number, number] | null { return office.layout ? entranceDoor(office.layout.areas) : null; }
/** Whether the person stands at the entrance door: there `E` asks "Feierabend machen?". */
export function standsAtDoor(): boolean { const me = office.me; return !!me && me.online && atDoor(me, doorTile()); }

/**
 * Leaves the office for the day ("Feierabend machen"): the figure walks out through the door,
 * others see "Feierabend". A toast says so and offers to undo it for ten seconds (also Ctrl or ⌘ with Z).
 */
export function goFeierabend(): boolean {
  const me = office.me;
  if (!me || !me.online || me.role === 'guest' || ui().out) return false;
  // Less motion asked for: no walk out, the end state at once (docs/architecture/08-presence-end-of-day.md).
  if (!office.act('presence.feierabend', { still: reducedMotion() })) { ui().toast(t('toast.notSent'), 'warn'); return false; }
  const old = ui().undo;
  if (old) ui().dismissToast(old.toast);
  const id = ui().toast(t(friday() ? 'feierabend.toast.friday' : 'feierabend.toast'), 'info', { stays: true, actions: [{ id: 'undo', label: t('feierabend.undo'), run: () => undoFeierabend() }] });
  ui().set({ undo: { until: Date.now() + FEIERABEND_UNDO_MS, toast: id }, doorAsk: false, eveningHint: false, selected: null, outLook: false });
  setTimeout(() => { const u = ui().undo; if (u?.toast === id) { ui().dismissToast(id); ui().set({ undo: null }); } }, FEIERABEND_UNDO_MS);
  announce(t('feierabend.said'));
  return true;
}

/** "Rückgängig": back on the tile, in the status of before, while the ten seconds last. False when there is nothing to undo. */
export function undoFeierabend(): boolean {
  const u = ui().undo;
  if (!u || Date.now() > u.until) return false;
  ui().dismissToast(u.toast);
  ui().set({ undo: null });
  if (!office.act('presence.undo')) { ui().toast(t('toast.notSent'), 'warn'); return false; }
  ui().set({ out: null, outLook: false });
  announce(t('feierabend.saidBack'));
  return true;
}

/** "Ich bin wieder da": in again, at the desk or where one stood a moment ago (the office's rules of placement). */
export function comeBack(): boolean {
  if (!ui().out) return false;
  const u = ui().undo;
  if (u) { ui().dismissToast(u.toast); ui().set({ undo: null }); }
  if (!office.act('presence.back')) { ui().toast(t('toast.notSent'), 'warn'); return false; }
  ui().set({ out: null, outLook: false });
  announce(t('feierabend.saidBack'));
  return true;
}

/** `F`: out for the day, or, when out already, back again. */
export function toggleFeierabend(): void { if (ui().out) comeBack(); else goFeierabend(); }

/**
 * What the office said and what it shows, followed: the event `out` makes the page look on (the self
 * card); the person's record in the office again, with nothing about Feierabend, ends that.
 */
export function bindFeierabend(): () => void {
  const offEvent = office.onEvent(e => {
    if (e.kind === 'out') ui().set({ out: e.reason, ...(e.reason === 'hand' ? {} : { outLook: false }), doorAsk: false, eveningHint: false });
  });
  const offChange = office.onChange(() => {
    const me = office.me;
    if (ui().out && me?.online && !me.off) ui().set({ out: null, outLook: false });
  });
  return () => { offEvent(); offChange(); };
}
