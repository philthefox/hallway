import { useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { TOOLS_MARK } from '../../input/focus.ts';
import { Badge, Icon, type IconName } from '../kit/index.ts';

/** One control of the lower part of the dock, with its words already said. */
export interface BarItem {
  id: string;
  testid: string;
  /** The name, and the first part of the tooltip. */
  label: string;
  /** Its key, the second part of the tooltip: "Gleich zurück · G". */
  keys?: string;
  icon?: IconName;
  /** What stands in place of an icon: the person's portrait. */
  face?: ReactNode;
  /** For a switch: whether it is on. */
  pressed?: boolean;
  /** It opens a menu, and whether that is open. */
  menu?: boolean;
  open?: boolean;
  danger?: boolean;
  badge?: number;
  /** A line after it: the person stands apart from what they can do. */
  rule?: boolean;
  onClick: (e: MouseEvent<HTMLButtonElement>) => void;
  anchor?: (el: HTMLButtonElement | null) => void;
}

/** What a control of the bar says on hover and on keyboard focus. */
export const tipOf = (item: Pick<BarItem, 'label' | 'keys'>): string => (item.keys ? `${item.label} · ${item.keys}` : item.label);

/** How long the pointer rests on a control before its tooltip shows; moving on to the next one shows it at once. */
export const TIP_DELAY_MS = 150;
/** Air between the tooltip and the edge of the window (the Teams side pane is one). */
const TIP_EDGE_PX = 8;

/**
 * The lower part of the dock: a toolbar of square icon buttons. One stop for the Tab key; the arrow
 * keys, Home and End move inside. Each control is named by `aria-label`; its words and its key show
 * in one tooltip above the bar, on hover and on keyboard focus, kept inside the window. Only what it
 * is given: it asks neither the office nor the catalogue, so it can be drawn in a test.
 */
export function Bar({ label, items }: { label: string; items: BarItem[] }) {
  const [stop, setStop] = useState(items[0]?.id ?? '');
  const at = items.some(i => i.id === stop) ? stop : items[0]?.id;
  const bar = useRef<HTMLDivElement>(null), tipEl = useRef<HTMLSpanElement>(null);
  const [tip, setTip] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const show = (id: string, now: boolean) => {
    clearTimeout(timer.current);
    if (now || tip) setTip(id); else timer.current = setTimeout(() => setTip(id), TIP_DELAY_MS);
  };
  const hide = () => { clearTimeout(timer.current); setTip(null); };
  useLayoutEffect(() => () => clearTimeout(timer.current), []);
  const shown = items.find(i => i.id === tip && !i.open);
  // Over the middle of its control, moved in where that would reach past the window.
  useLayoutEffect(() => {
    const el = tipEl.current, box = bar.current, button = box?.querySelector<HTMLElement>(`[data-control="${shown?.id}"]`);
    if (!el || !box || !button) return;
    const b = button.getBoundingClientRect(), o = box.getBoundingClientRect(), w = el.offsetWidth;
    const left = Math.min(Math.max(b.left + b.width / 2 - w / 2, TIP_EDGE_PX), window.innerWidth - TIP_EDGE_PX - w);
    el.style.left = `${left - o.left}px`;
  });
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape' && tip) { hide(); return; }
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!step && e.key !== 'Home' && e.key !== 'End') return;
    const all = [...e.currentTarget.querySelectorAll<HTMLElement>('.vo-dock-item')];
    const from = all.indexOf(document.activeElement as HTMLElement);
    if (from < 0) return;
    e.preventDefault();
    all[e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : (from + step + all.length) % all.length]?.focus();
  };
  return (
    <div ref={bar} className="vo-dock-bar" role="toolbar" aria-label={label} data-testid="dock" data-controls={items.length} {...{ [TOOLS_MARK]: '' }} onKeyDown={key} onPointerLeave={hide}>
      {items.map(item => (
        <span key={item.id} className={`vo-dock-slot${item.rule ? ' vo-dock-slot--rule' : ''}`}>
          <button
            type="button" ref={item.anchor} className={`vo-dock-item${item.face ? ' vo-dock-item--face' : ''}${item.danger ? ' vo-dock-item--danger' : ''}`}
            data-testid={item.testid} data-control={item.id} aria-label={item.label} aria-pressed={item.pressed}
            aria-haspopup={item.menu ? 'true' : undefined} aria-expanded={item.menu ? !!item.open : undefined}
            tabIndex={item.id === at ? 0 : -1}
            onFocus={e => { setStop(item.id); if (e.currentTarget.matches(':focus-visible')) show(item.id, true); }}
            onBlur={hide} onPointerEnter={() => show(item.id, false)} onClick={item.onClick}
          >
            {item.face ?? (item.icon && <Icon name={item.icon} />)}
            {item.badge !== undefined && <Badge n={item.badge} />}
          </button>
        </span>
      ))}
      {shown && <span ref={tipEl} className="vo-dock-tip" data-testid="dock-tip" aria-hidden="true">{shown.label}{shown.keys && <>{' '}<span className="vo-dock-tip-dot">·</span>{' '}<kbd className="vo-dock-tip-key">{shown.keys}</kbd></>}</span>}
    </div>
  );
}
