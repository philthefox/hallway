import { useId, type ReactNode } from 'react';
import { useT } from '../../i18n/start.ts';
import { IconButton } from './Button.tsx';

/**
 * The frame of everything that opens beside or under the map: a header with the way back and the
 * way out, a body that scrolls, a footer for what is done with the whole. The same frame in the
 * pane and in the sheet. The title is a heading that can take the focus, so opening a view can
 * start a screen reader at its name (`data-pane-title`).
 */
export function PaneShell({ title, onClose, onBack, tabs, footer, children, testid }: { title: string; /** Left out where what this frames does not close: the pane docked beside the map. */ onClose?: () => void; onBack?: () => void; tabs?: ReactNode; footer?: ReactNode; children: ReactNode; testid: string }) {
  const t = useT();
  const id = useId();
  return (
    <section className="vo-paneshell" aria-labelledby={id} data-testid={testid}>
      <header className="vo-paneshell-head">
        {onBack && <IconButton icon="back" label={t('kit.back')} onClick={onBack} data-testid="pane-back" />}
        <h2 className="vo-paneshell-title" id={id} tabIndex={-1} data-pane-title>{title}</h2>
        {onClose && <IconButton icon="close" label={t('common.close')} onClick={onClose} data-testid="pane-close" />}
      </header>
      {tabs && <div className="vo-paneshell-tabs">{tabs}</div>}
      <div className="vo-paneshell-body">{children}</div>
      {footer && <footer className="vo-paneshell-foot">{footer}</footer>}
    </section>
  );
}
