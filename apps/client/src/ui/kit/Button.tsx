import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { Icon, type IconName } from './icons.tsx';

type Native = ButtonHTMLAttributes<HTMLButtonElement>;

/** A small number on a control: how many of something wait. Nothing at zero. */
export function Badge({ n, tone = 'alert' }: { n: number; tone?: 'alert' | 'neutral' }) {
  if (!(n > 0)) return null;
  return <span className={`vo-badge${tone === 'neutral' ? ' vo-badge--neutral' : ''}`}>{n > 99 ? '99+' : n}</span>;
}

/** What a control is called, shown on hover and focus. The control inside carries the name itself: the tooltip is for the eye. */
export function Tooltip({ text, children }: { text: string; children: ReactNode }) {
  return <span className="vo-tip">{children}<span className="vo-tooltip" aria-hidden="true">{text}</span></span>;
}

export interface ButtonProps extends Native {
  variant?: 'filled' | 'quiet' | 'outline' | 'danger';
  size?: 'm' | 's';
  icon?: IconName;
  /** Working on it: the label stays, the button says so and takes no second press. */
  busy?: boolean;
}

/** A button with words. `type` is "button" unless said otherwise, so a button in a form never sends it by accident. */
export function Button({ variant = 'outline', size = 'm', icon, busy = false, className, children, type = 'button', disabled, onClick, ...rest }: ButtonProps) {
  const cls = ['vo-btn', variant !== 'outline' && `vo-btn--${variant}`, size === 's' && 'vo-btn--s', busy && 'is-busy', className].filter(Boolean).join(' ');
  return (
    <button {...rest} type={type} className={cls} data-variant={variant} disabled={disabled} aria-busy={busy || undefined} aria-disabled={busy || undefined} onClick={busy ? e => e.preventDefault() : onClick}>
      {icon && <Icon name={icon} size={size === 's' ? 16 : 20} />}
      {children}
    </button>
  );
}

export interface IconButtonProps extends Omit<Native, 'children' | 'aria-label'> {
  icon: IconName;
  /** The accessible name, and the tooltip. */
  label: string;
  /** For a switch: whether it is on. Left out for a plain command. */
  pressed?: boolean;
  badge?: number;
}

/** A button that is only an icon. It always has a name, and shows it on hover and focus. */
export function IconButton({ icon, label, pressed, badge, className, type = 'button', ...rest }: IconButtonProps) {
  return (
    <Tooltip text={label}>
      <button {...rest} type={type} className={`vo-iconbtn${className ? ` ${className}` : ''}`} aria-label={label} aria-pressed={pressed}>
        <Icon name={icon} />
        {badge !== undefined && <Badge n={badge} />}
      </button>
    </Tooltip>
  );
}
