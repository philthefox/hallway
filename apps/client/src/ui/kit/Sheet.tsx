import { useRef, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { useT } from '../../i18n/start.ts';

export type Detent = 'half' | 'full';

/** How far the handle has to travel, in px, before a drag counts as one. Less is a press. */
export const DRAG_MIN = 24;

/**
 * What a drag of the handle means: up from half is the full height, down from full is half, down
 * from half closes. Nothing for a drag too short to be meant. `dy` is px, down is positive.
 */
export function dragResult(detent: Detent, dy: number): Detent | 'close' | null {
  if (Math.abs(dy) < DRAG_MIN) return null;
  if (dy < 0) return detent === 'half' ? 'full' : null;
  return detent === 'full' ? 'half' : 'close';
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * The pane where the map area is narrow: it comes from the bottom, to half the height or to all of
 * it. The handle is a button: pressing it changes the height, so do the arrow keys on it, and it
 * can be dragged up and down. Escape closes. At full height nothing else is in reach behind it, so
 * Tab stays inside; at half height the map and the dock are still there and Tab moves on to them.
 */
export function Sheet({ open, detent, onDetent, onClose, label, children }: { open: boolean; detent: Detent; onDetent: (d: Detent) => void; onClose: () => void; label: string; children: ReactNode }) {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  /** Where a drag started, and whether it went far enough to swallow the click that follows it. */
  const drag = useRef<{ y: number; moved: boolean } | null>(null);
  if (!open) return null;
  const key = (e: KeyboardEvent) => {
    if (e.key === 'Escape') { e.stopPropagation(); onClose(); return; }
    if (e.key !== 'Tab' || detent !== 'full') return;
    const el = ref.current;
    if (!el) return;
    const stops = [...el.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(x => x.offsetParent !== null || x === document.activeElement);
    if (!stops.length) { e.preventDefault(); return; }
    const first = stops[0], last = stops[stops.length - 1], at = document.activeElement;
    if (e.shiftKey && at === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && at === last) { e.preventDefault(); first.focus(); }
  };
  const handleKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowUp') { e.preventDefault(); onDetent('full'); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); if (detent === 'full') onDetent('half'); else onClose(); }
  };
  const down = (e: PointerEvent<HTMLButtonElement>) => {
    drag.current = { y: e.clientY, moved: false };
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* a pointer that cannot be captured still clicks */ }
  };
  const move = (e: PointerEvent<HTMLButtonElement>) => {
    const from = drag.current, el = ref.current;
    if (!from || !el) return;
    const dy = e.clientY - from.y;
    if (Math.abs(dy) >= 4) from.moved = true;
    // The sheet follows the finger while it is dragged: only downwards from full, both ways from half.
    if (from.moved) el.style.transform = `translateY(${Math.max(detent === 'full' ? 0 : -DRAG_MIN * 2, dy)}px)`;
  };
  const up = (e: PointerEvent<HTMLButtonElement>) => {
    const from = drag.current, el = ref.current;
    if (el) el.style.transform = '';
    if (!from) return;
    const result = from.moved ? dragResult(detent, e.clientY - from.y) : null;
    // A drag is not a press: the click that the browser sends after it is ignored (see `click`).
    if (!from.moved) drag.current = null;
    // Released outside the handle, no click follows: the mark must not swallow the next press.
    else setTimeout(() => { if (drag.current === from) drag.current = null; }, 80);
    if (result === 'close') onClose(); else if (result) onDetent(result);
  };
  const click = () => {
    if (drag.current?.moved) { drag.current = null; return; }
    drag.current = null;
    onDetent(detent === 'half' ? 'full' : 'half');
  };
  return (
    <div ref={ref} className={`vo-sheet vo-sheet--${detent}`} role={detent === 'full' ? 'dialog' : 'region'} aria-modal={detent === 'full' ? true : undefined} aria-label={label} data-testid="sheet" data-detent={detent} onKeyDown={key}>
      <button type="button" className="vo-sheet-handle" data-testid="sheet-handle" aria-label={detent === 'half' ? t('kit.sheet.full') : t('kit.sheet.half')} aria-expanded={detent === 'full'}
        onClick={click} onKeyDown={handleKey} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { drag.current = null; if (ref.current) ref.current.style.transform = ''; }} />
      <div className="vo-sheet-body">{children}</div>
    </div>
  );
}
