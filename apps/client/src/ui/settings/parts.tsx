import { createContext, useContext, useSyncExternalStore, type ReactNode } from 'react';

/** A question before something that changes the office for someone: asked by a section, shown by the full view on top of itself. */
export interface Sure { title: string; text: ReactNode; action: string; danger?: boolean; run: () => void }
export const AskContext = createContext<(q: Sure) => void>(() => {});
export const useSure = (): ((q: Sure) => void) => useContext(AskContext);

/** Under this width the full view is one page at a time, and under the second one the lines of a list stack. (Outside the map area: window queries.) */
export const ONE_PAGE = '(max-width: 819px)';
export const STACKED = '(max-width: 639px)';

/** Whether a media query holds right now, drawn again when that changes. */
export function useMedia(query: string): boolean {
  return useSyncExternalStore(
    fn => { const m = matchMedia(query); m.addEventListener('change', fn); return () => m.removeEventListener('change', fn); },
    () => matchMedia(query).matches,
    () => false,
  );
}

/** A part of a section under a small head. */
export function Block({ title, id, children }: { title: string; id?: string; children: ReactNode }) {
  return (
    <section className="vo-set-block">
      <h4 className="vo-set-head" id={id}>{title}</h4>
      {children}
    </section>
  );
}

/** One setting: what it is on the left, the control on the right (below it where the window is narrow). */
export function Line({ title, text, textId, children }: { title?: string; text?: ReactNode; textId?: string; children?: ReactNode }) {
  return (
    <div className="vo-set-line">
      <div className="vo-set-line-text">
        {title && <span className="vo-set-line-title">{title}</span>}
        {text && <span className="vo-set-line-hint" id={textId}>{text}</span>}
      </div>
      {children && <div className="vo-set-line-control">{children}</div>}
    </div>
  );
}

/** A word on a line of a list: a role, a state. */
export function Tag({ tone, testid, children }: { tone?: 'warn'; testid?: string; children: ReactNode }) {
  return <span className={`vo-set-tag${tone ? ` vo-set-tag--${tone}` : ''}`} data-testid={testid}>{children}</span>;
}
