import { useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { TOOLS_MARK } from '../../input/focus.ts';
import { Badge, Icon, type IconName } from '../kit/index.ts';

/** One control of the lower part of the dock, with its words already said. */
export interface BarItem {
  id: string;
  testid: string;
  /** The visible word, and the name. */
  label: string;
  /** Said on hover: what it does, and its key. */
  hint?: string;
  icon?: IconName;
  /** What stands in place of an icon: the person's portrait. */
  face?: ReactNode;
  /** For a switch: whether it is on. */
  pressed?: boolean;
  /** It opens a menu, and whether that is open. */
  menu?: boolean;
  open?: boolean;
  /** The word is not shown at any width, only the icon or the face. */
  bare?: boolean;
  danger?: boolean;
  badge?: number;
  /** A line after it: the person stands apart from what they can do. */
  rule?: boolean;
  onClick: (e: MouseEvent<HTMLButtonElement>) => void;
  anchor?: (el: HTMLButtonElement | null) => void;
}

/**
 * The lower part of the dock: a toolbar. One stop for the Tab key; the arrow keys, Home and End
 * move inside. Each control shows its icon and its word; under 640 px the icon alone (dock.css),
 * with the word as its name and on hover. Only what it is given: it asks neither the office nor
 * the catalogue, so it can be drawn in a test.
 */
export function Bar({ label, items }: { label: string; items: BarItem[] }) {
  const [stop, setStop] = useState(items[0]?.id ?? '');
  const at = items.some(i => i.id === stop) ? stop : items[0]?.id;
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!step && e.key !== 'Home' && e.key !== 'End') return;
    const all = [...e.currentTarget.querySelectorAll<HTMLElement>('.vo-dock-item')];
    const from = all.indexOf(document.activeElement as HTMLElement);
    if (from < 0) return;
    e.preventDefault();
    all[e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : (from + step + all.length) % all.length]?.focus();
  };
  return (
    <div className="vo-dock-bar" role="toolbar" aria-label={label} data-testid="dock" data-controls={items.length} {...{ [TOOLS_MARK]: '' }} onKeyDown={key}>
      {items.map(item => (
        <span key={item.id} className={`vo-dock-slot${item.rule ? ' vo-dock-slot--rule' : ''}`}>
          <button
            type="button" ref={item.anchor} className={`vo-dock-item${item.bare ? ' vo-dock-item--bare' : ''}${item.danger ? ' vo-dock-item--danger' : ''}`}
            data-testid={item.testid} data-control={item.id} title={item.hint ?? item.label} aria-label={item.label} aria-pressed={item.pressed}
            aria-haspopup={item.menu ? 'true' : undefined} aria-expanded={item.menu ? !!item.open : undefined}
            tabIndex={item.id === at ? 0 : -1} onFocus={() => setStop(item.id)} onClick={item.onClick}
          >
            {item.face ?? (item.icon && <Icon name={item.icon} />)}
            {!item.bare && <span className="vo-dock-label">{item.label}</span>}
            {item.badge !== undefined && <Badge n={item.badge} />}
          </button>
        </span>
      ))}
    </div>
  );
}
