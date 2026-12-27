import type { ReactNode } from 'react';
import { Icon, type IconName } from './icons.tsx';

export type BannerTone = 'info' | 'warn' | 'danger' | 'success';
const ICON: Record<BannerTone, IconName> = { info: 'info', warn: 'warning', danger: 'error', success: 'check-circle' };

/** A line that stays while something is the case: the connection is away, a setting needs a look. Where it should be read out, the region around it says so. */
export function Banner({ tone, children, action }: { tone: BannerTone; children: ReactNode; action?: ReactNode }) {
  return (
    <div className={`vo-banner${tone === 'info' ? '' : ` vo-banner--${tone}`}`} data-tone={tone}>
      <Icon name={ICON[tone]} />
      <span className="vo-banner-text">{children}</span>
      {action}
    </div>
  );
}

/**
 * The frame of a page that is not the office: a mark, what is the case, what to know, what to do,
 * and under a line what stands on every such page (the two languages). The page says which state it
 * is (`data-testid="state"`, `data-state`); the column keeps the name the state always had
 * (`testid`) and `data` as `data-*`, for what a test reads (the reason of an end). `role` is for
 * what a screen reader should be told at once: "alert" for an end, "status" for a wait.
 */
export function StateShell({ title, body, actions, mark, testid, data, state, role, foot }: { title: string; body: ReactNode; actions?: ReactNode; mark?: ReactNode; testid: string; data?: Record<string, string>; state?: string; role?: 'alert' | 'status'; foot?: ReactNode }) {
  const attrs = Object.fromEntries(Object.entries(data ?? {}).map(([k, v]) => [`data-${k}`, v]));
  return (
    <main className="vo-state" data-testid="state" data-state={state ?? testid}>
      <div className="vo-state-column" role={role} data-testid={testid} {...attrs}>
        {mark && <div className="vo-state-mark">{mark}</div>}
        <h1 className="vo-state-title">{title}</h1>
        <div className="vo-state-body">{body}</div>
        {actions && <div className="vo-state-actions">{actions}</div>}
        {foot && <div className="vo-state-foot">{foot}</div>}
      </div>
    </main>
  );
}
