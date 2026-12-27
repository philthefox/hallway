import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { useT } from '../i18n/start.ts';
import { clickedByPointer, closeTarget, lastInputByPointer } from '../input/focus.ts';
import { Button } from './kit/Button.tsx';

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Where the focus goes when what had it before a dialog is gone, or was nothing: the map, where the keys act (or, without a map, the way to the list). */
function home(): HTMLElement | null { return document.querySelector<HTMLElement>('[data-focus-home]'); }

/** Where the focus was before the dialog that is closing right now, for the one that opens in its place. */
let handoff: HTMLElement | null = null;
/** Whether a dialog that just closed is handing the focus back right now: nothing else takes it in that moment. */
export const handingOff = (): boolean => !!handoff;

/**
 * What every dialog and card that opens over the office does with the keyboard: the focus moves
 * into it when it opens and back to where it was when it closes, Tab stays inside, and Escape
 * closes it. The key handler goes on the element itself and keeps Escape from reaching the map,
 * where it would step out of a conversation as well.
 */
export function useDialog(ref: RefObject<HTMLElement | null>, onClose: () => void): (e: KeyboardEvent) => void {
  // What had the focus when this was first drawn: the button that asked. Kept for a question on top
  // of a dialog, where that button is put out of reach in the same breath and may have lost the focus by the time the effect runs.
  const drawn = useRef<HTMLElement | null | undefined>(undefined);
  if (drawn.current === undefined) drawn.current = typeof document !== 'undefined' && document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
  // Whether the button that asked was clicked with the pointer: asked now, before a key is pressed inside.
  const byPointer = useRef<boolean | undefined>(undefined);
  if (byPointer.current === undefined) byPointer.current = clickedByPointer(drawn.current);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const active = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
    // One dialog opened from another (the catalogue from the settings): the focus goes back to where the first one took it from.
    const before = active ?? handoff ?? (drawn.current?.isConnected ? drawn.current : null);
    // The element itself takes the focus, so a screen reader starts with its name. `data-autofocus` marks a field to type in at once.
    (el.querySelector<HTMLElement>('[data-autofocus]') ?? el).focus({ preventScroll: true });
    return () => {
      // Only when the focus is still inside (or lost with it): a click elsewhere has already put it where the person wants it.
      const at = document.activeElement;
      if (at && at !== document.body && !el.contains(at)) return;
      // Opened and closed with the pointer: the focus goes to the map, where the keys walk. With the keyboard it goes back to what asked.
      const back = closeTarget({ openerThere: !!before?.isConnected, openerInDialog: !!before?.closest('[role="dialog"], [role="alertdialog"]'), openedByPointer: !!byPointer.current && before === drawn.current, closedByPointer: lastInputByPointer() }) === 'opener' ? before! : home();
      handoff = back;
      // After this render: by then the next dialog, if one opens in the same breath, has taken the focus and keeps it.
      queueMicrotask(() => {
        handoff = null;
        if (document.activeElement === document.body || !document.activeElement) back?.focus({ preventScroll: true });
      });
    };
  }, []);

  return e => {
    if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); onClose(); return; }
    if (e.key !== 'Tab') return;
    const el = ref.current;
    if (!el) return;
    const stops = [...el.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(x => x.offsetParent !== null || x === document.activeElement);
    if (!stops.length) { e.preventDefault(); return; }
    const first = stops[0], last = stops[stops.length - 1], at = document.activeElement;
    if (e.shiftKey && (at === first || at === el)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && at === last) { e.preventDefault(); first.focus(); }
  };
}

/**
 * A dialog over the whole office: the rest is behind a veil and out of reach until it closes.
 * `covered` says that a question lies on top of it (`Confirm`): it stays where it is, with its list
 * and where that was scrolled to, but is out of reach of the keyboard and does not take the focus
 * back, until the question is answered.
 */
export function Modal({ title, className = '', onClose, children, footer, covered = false, small = false }: { title: string; className?: string; onClose: () => void; children: ReactNode; footer?: ReactNode; covered?: boolean; small?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const id = useId();
  const keys = useDialog(ref, onClose);
  const under = useRef(covered);
  under.current = covered;
  // A button that had the focus and is gone after it was pressed (the one that makes an invitation)
  // leaves the focus on nothing: it comes back to the dialog, so Escape and Tab keep working. Not
  // while a question on top has it, and not in the moment that question hands it back (`handoff`).
  const keep = () => { const el = ref.current; if (el && !under.current && !handoff && !el.contains(document.activeElement)) el.focus({ preventScroll: true }); };
  useEffect(keep);
  // The same when a part of the dialog changes on its own: a line of a list that goes away with the button in it.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const seen = new MutationObserver(keep);
    seen.observe(el, { childList: true, subtree: true });
    return () => seen.disconnect();
  }, []);
  return (
    <div className="vo-scrim" inert={covered} onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={ref} className={`vo-dialog${small ? ' vo-dialog--s' : ''}${className ? ` ${className}` : ''}`} role="dialog" aria-modal="true" aria-labelledby={id} tabIndex={-1} onKeyDown={keys}>
        <h2 className="vo-dialog-title" id={id}>{title}</h2>
        {children}
        {footer && <footer className="vo-dialog-foot">{footer}</footer>}
      </div>
    </div>
  );
}

/**
 * A question before something that cannot be taken back, or that changes what someone may do: what
 * happens, said in full, with the way out first. It lies on top of what asked (a dialog, a card),
 * which stays as it was underneath; when it closes, the focus is back on the button that asked.
 */
export function Confirm({ title, action, danger, onYes, onNo, children }: { title: string; action: string; danger?: boolean; onYes: () => void; onNo: () => void; children: ReactNode }) {
  const t = useT();
  return (
    <Modal
      title={title} small onClose={onNo}
      footer={<>
        <Button data-testid="confirm-no" onClick={onNo}>{t('common.cancel')}</Button>
        <Button variant={danger ? 'danger' : 'filled'} className={danger ? 'vo-btn--filled' : undefined} data-testid="confirm-yes" onClick={onYes}>{action}</Button>
      </>}
    >
      {children}
    </Modal>
  );
}
