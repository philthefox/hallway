import { formatTime } from '../../i18n/index.ts';
import { useT } from '../../i18n/start.ts';
import { useUi } from '../../store.ts';
import { Button, Icon } from '../kit/index.ts';
import { Modal } from '../Modal.tsx';

/** What was said in passing, to read again: a message leaves the screen after a few seconds. Newest first. */
export function Messages({ close }: { close: () => void }) {
  const t = useT();
  const log = useUi(s => s.log);
  return (
    <Modal title={t('toasts.log')} className="vo-dock-dialog" onClose={close} footer={<Button data-testid="dialog-done" onClick={close}>{t('common.done')}</Button>}>
      {log.length === 0
        ? <p className="vo-dock-empty" data-testid="messages-empty">{t('toasts.log.empty')}</p>
        : (
          <ol className="vo-dock-log" data-testid="messages-log">
            {[...log].reverse().map(m => (
              <li key={m.id} className={`vo-dock-said${m.tone === 'warn' ? ' vo-dock-said--warn' : ''}`}>
                <Icon name={m.tone === 'warn' ? 'warning' : 'info'} size={16} />
                <time dateTime={new Date(m.at).toISOString()}>{formatTime(m.at)}</time>
                <span>{m.text}</span>
              </li>
            ))}
          </ol>
        )}
    </Modal>
  );
}
