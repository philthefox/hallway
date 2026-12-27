import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

export type Placement = 'above' | 'below' | 'right' | 'left';
export type Anchor = HTMLElement | { x: number; y: number };
interface Box { left: number; top: number; right: number; bottom: number }

const GAP = 8;

/**
 * Where a popover of this size goes next to its anchor, inside a viewport: on the side asked for
 * when it fits there, on the opposite side when it does not, and pushed back inside the edges
 * either way. Nothing here touches the page, so it runs in a test.
 */
export function placeAnchored(anchor: Box, size: { w: number; h: number }, view: { w: number; h: number }, placement: Placement = 'below', gap = GAP): { x: number; y: number; placement: Placement } {
  const room: Record<Placement, number> = { above: anchor.top, below: view.h - anchor.bottom, left: anchor.left, right: view.w - anchor.right };
  const need = placement === 'above' || placement === 'below' ? size.h + gap : size.w + gap;
  const opposite: Record<Placement, Placement> = { above: 'below', below: 'above', left: 'right', right: 'left' };
  const side = room[placement] >= need || room[opposite[placement]] < room[placement] ? placement : opposite[placement];
  const cx = (anchor.left + anchor.right) / 2, cy = (anchor.top + anchor.bottom) / 2;
  let x = side === 'left' ? anchor.left - gap - size.w : side === 'right' ? anchor.right + gap : cx - size.w / 2;
  let y = side === 'above' ? anchor.top - gap - size.h : side === 'below' ? anchor.bottom + gap : cy - size.h / 2;
  x = Math.max(gap, Math.min(x, view.w - size.w - gap));
  y = Math.max(gap, Math.min(y, view.h - size.h - gap));
  return { x: Math.round(x), y: Math.round(y), placement: side };
}

const boxOf = (a: Anchor): Box => {
  if (a instanceof HTMLElement) { const r = a.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }; }
  return { left: a.x, top: a.y, right: a.x, bottom: a.y };
};

/**
 * Something small that opens next to what asked for it: a menu, a card. It takes the focus, keeps
 * to its anchor, closes with Escape and with a press anywhere else, and hands the focus back to
 * the anchor when the keyboard closed it. Not a dialog: the page behind stays in reach.
 */
export function Popover({ anchor, open, onClose, placement = 'below', label, children, menu = false, testid }: { anchor: Anchor | null; open: boolean; onClose: () => void; placement?: Placement; label: string; children: ReactNode; menu?: boolean; testid?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ x: number; y: number; placement: Placement } | null>(null);
  const shown = open && anchor !== null;
  useLayoutEffect(() => {
    if (!shown) { setAt(null); return; }
    const place = () => {
      const el = ref.current;
      if (!el) return;
      setAt(placeAnchored(boxOf(anchor!), { w: el.offsetWidth, h: el.offsetHeight }, { w: innerWidth, h: innerHeight }, placement));
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [shown, anchor, placement]);
  // The focus goes in once the popover is placed: while it is hidden for measuring a browser refuses it.
  const placed = shown && at !== null;
  useEffect(() => {
    if (!placed) return;
    const el = ref.current;
    if (el && !el.contains(document.activeElement)) (el.querySelector<HTMLElement>('[data-autofocus]') ?? el).focus({ preventScroll: true });
  }, [placed]);
  useEffect(() => {
    if (!shown) return;
    const el = ref.current;
    const down = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (el?.contains(target) || (anchor instanceof HTMLElement && anchor.contains(target))) return;
      onClose();
    };
    document.addEventListener('pointerdown', down, true);
    return () => document.removeEventListener('pointerdown', down, true);
  }, [shown, anchor]);
  if (!shown) return null;
  const key = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    e.stopPropagation(); e.preventDefault();
    onClose();
    if (anchor instanceof HTMLElement) anchor.focus({ preventScroll: true });
  };
  return (
    <div ref={ref} className={`vo-popover${menu ? ' vo-popover--menu' : ''}`} role={menu ? undefined : 'group'} aria-label={menu ? undefined : label} tabIndex={-1} data-testid={testid} data-placement={at?.placement}
      style={at ? { left: at.x, top: at.y } : { left: 0, top: 0, visibility: 'hidden' }} onKeyDown={key}>
      {children}
    </div>
  );
}
