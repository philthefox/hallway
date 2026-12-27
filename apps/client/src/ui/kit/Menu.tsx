import { useId, useRef, type KeyboardEvent } from 'react';
import { Icon, type IconName } from './icons.tsx';

export interface MenuItem {
  id: string;
  label: string;
  icon?: IconName;
  /** For a choice among several: whether this one is on. Left out for a plain command. */
  checked?: boolean;
  /** With `checked`: a switch that is on or off by itself (`menuitemcheckbox`), not one choice among several. */
  toggle?: boolean;
  danger?: boolean;
  disabled?: boolean;
  onSelect: () => void;
  testid?: string;
  /** A second line in the quiet type, what choosing it also does; it describes the item. */
  note?: string;
  /** The key that does the same (`aria-keyshortcuts`). */
  keys?: string;
}

/** Which item the arrow keys go to next: around the ends, past what is switched off. -1 when nothing can be chosen. */
export function nextItem(items: readonly Pick<MenuItem, 'disabled'>[], from: number, step: 1 | -1): number {
  for (let i = 1; i <= items.length; i++) {
    const at = (((from + step * i) % items.length) + items.length) % items.length;
    if (!items[at].disabled) return at;
  }
  return -1;
}

/**
 * A list of commands. One stop for the Tab key; the arrow keys, Home and End move inside, a letter
 * goes to the next item that starts with it. Usually inside a `Popover` with `menu`.
 */
export function Menu({ items, label }: { items: MenuItem[]; label: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const uid = useId();
  const first = nextItem(items, -1, 1);
  const focus = (i: number) => { if (i >= 0) ref.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]')[i]?.focus(); };
  const key = (e: KeyboardEvent) => {
    const all = [...(ref.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? [])];
    const at = all.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); focus(nextItem(items, at, 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); focus(nextItem(items, at < 0 ? 0 : at, -1)); }
    else if (e.key === 'Home') { e.preventDefault(); focus(nextItem(items, -1, 1)); }
    else if (e.key === 'End') { e.preventDefault(); focus(nextItem(items, 0, -1)); }
    else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const letter = e.key.toLocaleLowerCase();
      for (let i = 1; i <= items.length; i++) {
        const j = (Math.max(at, 0) + i) % items.length;
        if (!items[j].disabled && items[j].label.toLocaleLowerCase().startsWith(letter)) { focus(j); break; }
      }
    }
  };
  return (
    <div ref={ref} className="vo-menu" role="menu" aria-label={label} onKeyDown={key}>
      {items.map((item, i) => (
        <button key={item.id} type="button" className={`vo-menuitem${item.danger ? ' vo-menuitem--danger' : ''}`} role={item.checked === undefined ? 'menuitem' : item.toggle ? 'menuitemcheckbox' : 'menuitemradio'} aria-checked={item.checked}
          aria-disabled={item.disabled || undefined} tabIndex={i === first ? 0 : -1} data-testid={item.testid} data-autofocus={i === first ? '' : undefined}
          aria-keyshortcuts={item.keys} aria-describedby={item.note ? `${uid}-${item.id}-note` : undefined}
          onClick={() => { if (!item.disabled) item.onSelect(); }}>
          {item.icon && <Icon name={item.icon} />}
          {item.note ? <span className="vo-menuitem-text">{item.label}<span className="vo-menuitem-note" id={`${uid}-${item.id}-note`}>{item.note}</span></span> : item.label}
          {item.checked && <span className="vo-menuitem-check"><Icon name="check" size={16} /></span>}
        </button>
      ))}
    </div>
  );
}
