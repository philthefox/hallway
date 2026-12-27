/**
 * What the dock does with the toasts and its two dialogs. The queue of toasts, with its timing and
 * the count of those not seen, is kept by the store of the page (`toasts`, `unseen`); nothing is
 * kept here a second time. This module imports nothing that needs a browser, so it runs in a test.
 */
import { t as say } from '../../i18n/index.ts';
import { shown } from '../../model/toasts.ts';
import { useUi } from '../../store.ts';

/** Opens one of the two dialogs of the dock. They are dialogs of the page like every other (`dialog` of the store, shown by ui/settings/Dialogs.tsx). */
export function openDialog(dialog: 'shortcuts' | 'messages'): void { useUi.getState().set({ dialog }); }

/** A toast leaves the screen because the person closed it or did what it offered. */
export function leave(id: number): void { useUi.getState().dismissToast(id); }

/**
 * The person presses what a toast offers: what it offered is done, and the toast leaves, exactly
 * that one. Where it could not be done (the action answers `false`: there was no connection to
 * send it on) the toast stays with its offer, so that it can be pressed again when the connection
 * is back; nothing new is said for it but that it was not sent. False when the toast or the offer
 * is not there any more (it was taken back meanwhile), and when it could not be done.
 */
export function press(id: number, actionId: string): boolean {
  const action = useUi.getState().toasts.entries.find(e => e.toast.id === id)?.toast.actions?.find(a => a.id === actionId);
  if (!action) return false;
  if (action.run() === false) return false;
  leave(id);
  return true;
}

// ---- what other people do, said as a toast that offers the answer --------------

/** Sends a command to the office (`office.act`). False when there is no connection to send it on. Handed in, so that this needs no office. */
export type Send = (name: 'social.wave' | 'social.admit' | 'move.toMember' | 'group.unlock' | 'guest.admit' | 'guest.deny', args?: Record<string, unknown>) => boolean;
/** Says so when a command was not sent, and answers whether it was: the answer of the action, by which the toast stays or leaves (`press`). */
const orNotSent = (sent: boolean): boolean => { if (!sent) useUi.getState().toast(say('toast.notSent'), 'warn'); return sent; };

/** Someone waves at the person: "Bo winkt dir zu", with "Zurückwinken" and "Hingehen". Returns the id of the toast. */
export function saidWave(from: { id: string; name: string }, send: Send): number {
  return useUi.getState().toast(say('toast.wave', { name: from.name }), 'info', { actions: [
    { id: 'wave-back', label: say('toast.act.waveBack'), run: () => orNotSent(send('social.wave', { memberId: from.id })) },
    { id: 'walk', label: say('toast.act.walk'), run: () => orNotSent(send('move.toMember', { memberId: from.id })) },
  ] });
}

/**
 * Someone knocks at the locked conversation: "Cy klopft an". Whoever is in it and may unlock it is
 * offered to (`mayUnlock`); the office cannot let in one person alone yet, so the offer is
 * "Entsperren" and says so (open question 1). Everyone else only reads it.
 */
export function saidKnock(from: { name: string }, mayUnlock: boolean, send: Send): number {
  return useUi.getState().toast(say('toast.knock', { name: from.name }), 'info', mayUnlock ? { actions: [
    { id: 'unlock', label: say('toast.act.unlock'), run: () => orNotSent(send('group.unlock')) },
  ] } : undefined);
}

/**
 * Someone walked up to the person while they are focused ("Bin konzentriert"): "Cy möchte kurz mit dir sprechen", with
 * "Annehmen", which lets them in (`social.admit`); the two talk then. Not answering leaves them standing apart.
 */
export function saidAsk(from: { id: string; name: string }, send: Send): number {
  return useUi.getState().toast(say('toast.ask', { name: from.name }), 'info', { actions: [
    { id: 'admit', label: say('toast.act.accept'), run: () => orNotSent(send('social.admit', { memberId: from.id })) },
  ] });
}
/** The person walked up to someone focused: they are told that they asked, and that the other decides. */
export function saidAsked(to: { name: string }): number {
  return useUi.getState().toast(say('toast.asked', { name: to.name }));
}

/** Time passes for the toast on screen. */
export function pass(ms: number, paused: boolean): void { useUi.getState().passToasts(ms, paused); }

/**
 * A room declined a booking of the person: a warning that stays, and where the booking was made
 * here and the office says when it was (`slot`), the offer to choose another room. That opens the
 * booking form for the same time with no room chosen, so the declined one is not chosen again by
 * itself. A booking made in Outlook is changed there: no offer.
 */
export function saidDeclined(room: string, slot: { start: number; end: number } | null, subject = ''): number {
  return useUi.getState().toast(say('toast.booking.declined', { room }), 'warn', slot ? { actions: [
    { id: 'other-room', label: say('toast.act.otherRoom'), run: () => useUi.getState().openPane({ kind: 'book', areaId: null, start: slot.start, end: slot.end, ...(subject ? { subject } : {}) }, { focus: true }) },
  ] } : undefined);
}

/** The guests this page has said to be waiting, and the toast of each. A guest stays in it while they wait, also after the person closed the toast: nobody is said twice. */
const waitingSaid = new Map<string, number>();
/**
 * The guests in the waiting area, as the office lists them now. Whoever may admit guests gets one
 * toast per guest, "Maria wartet im Wartebereich" with "Einlassen" and "Ablehnen", which stays
 * until it is answered. A guest who is no longer on the list (someone answered, here or elsewhere,
 * or the guest left) has their toast taken back, on every page, since every page is told the list.
 * The same list again says nothing again. Whoever may not admit gets none, and loses those they
 * had when the right is taken from them. Called whenever the list or the right changed.
 */
export function waitingNow(guests: readonly { id: string; name: string }[], mayAdmit: boolean, send: Send): void {
  const { toast, dismissToast } = useUi.getState();
  const there = new Set(mayAdmit ? guests.map(g => g.id) : []);
  for (const [id, said] of [...waitingSaid]) if (!there.has(id)) { dismissToast(said); waitingSaid.delete(id); }
  if (!mayAdmit) return;
  for (const g of guests) {
    if (waitingSaid.has(g.id)) continue;
    waitingSaid.set(g.id, toast(say('toast.guestWaits', { name: g.name }), 'info', { stays: true, actions: [
      { id: 'admit', label: say('toast.act.admit'), run: () => orNotSent(send('guest.admit', { memberId: g.id })) },
      { id: 'decline', label: say('toast.act.decline'), run: () => orNotSent(send('guest.deny', { memberId: g.id })) },
    ] }));
  }
}

/** The last toast that was read out. Kept for the life of the page: following again does not say anything twice. */
let said = 0;
let stop: (() => void) | null = null;
/**
 * Follows what is said, from the first time the toasts are on the page: every toast is read out
 * the moment it is said, whether or not it is the one on screen, and something that went wrong
 * interrupts. Whoever opens the list of recent messages has seen them. Returns how to stop.
 * `announce` is the page's (ui/shell): handed in, so that this needs no page.
 */
export function follow(announce: (text: string, tone: 'polite' | 'assertive') => void): () => void {
  stop?.();
  const read = () => {
    // Everything that was said is in the list of recent messages, oldest first; what waits in the queue from before is among it.
    for (const toast of useUi.getState().log) {
      if (toast.id <= said) continue;
      said = toast.id;
      announce(toast.text, toast.tone === 'warn' ? 'assertive' : 'polite');
    }
  };
  read();
  const off = useUi.subscribe((s, prev) => {
    if (s.log !== prev.log) read();
    if (s.dialog === 'messages' && prev.dialog !== 'messages' && s.unseen !== 0) useUi.setState({ unseen: 0 });
  });
  const mine = () => { off(); if (stop === mine) stop = null; };
  stop = mine;
  return mine;
}

export { shown };
