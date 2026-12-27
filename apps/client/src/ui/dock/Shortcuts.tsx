import { useT } from '../../i18n/start.ts';
import { office } from '../../net/office.ts';
import { Button } from '../kit/index.ts';
import { Modal } from '../Modal.tsx';

/**
 * Every key of the office, in five groups: walking, the person, the conversation, the view,
 * finding. The first lines say where the keys act, because that is what trips people up.
 */
export function Shortcuts({ close }: { close: () => void }) {
  const t = useT();
  const mac = /Mac|iPhone|iPad/.test(navigator.platform);
  const mod = mac ? t('key.cmd') : t('key.ctrl');
  const groups: { title: string; rows: [string[], string][] }[] = [
    { title: t('keys.group.walk'), rows: [[[t('key.arrows'), 'W', 'A', 'S', 'D'], t('keys.walk')], [[t('key.shift')], t('keys.run')], [['Z'], t('keys.desk')], [['X', 'E'], t('keys.wave')]] },
    { title: t('keys.group.you'), rows: [[['B'], t('keys.busy')], [['G'], t('keys.brb')], [['C'], t('keys.focusMode')], [['F'], t('keys.feierabend')], [[t('key.esc')], t('keys.leave')], [[t('key.esc')], t('keys.toMap')]] },
    { title: t('keys.group.talk'), rows: [[[t('keys.enter.key')], t('keys.enter')], [['H'], t('keys.hand')]] },
    { title: t('keys.group.view'), rows: [[['+', '-'], t('keys.zoom')], [['0'], t('keys.zoomFit')]] },
    { title: t('keys.group.find'), rows: [[[mod, 'K'], t('keys.search')], [['/'], t('keys.search')], [['L'], t('keys.list')], [['?'], t('keys.help')]] },
  ];
  return (
    <Modal title={t('keys.title')} className="vo-dock-dialog vo-dock-dialog--keys" onClose={close} footer={<Button data-testid="dialog-done" onClick={close}>{t('common.done')}</Button>}>
      <p className="vo-dock-lead" data-testid="keys-focus">{t('keys.focus')}</p>
      <p className="vo-dock-lead">{t('keys.intro')}</p>
      <div className="vo-dock-keys">
        {groups.map(g => (
          <section key={g.title} className="vo-dock-keygroup">
            <h3>{g.title}</h3>
            <dl>
              {g.rows.map(([keys, what], i) => (
                <div key={i} className="vo-dock-keyrow">
                  <dt>{keys.map(k => <kbd key={k} className="vo-dock-key">{k}</kbd>)}</dt>
                  <dd>{what}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
      <p className="vo-dock-fine">{t('keys.mouse')}</p>
      {/* Inside Teams a pinch never reaches the page, so two fingers zoom there and the map is dragged. */}
      <p className="vo-dock-fine" data-testid="keys-trackpad" data-hosted={office.inTeams}>{office.inTeams ? t('keys.trackpadTeams') : t('keys.trackpad', { key: mod })}</p>
    </Modal>
  );
}
