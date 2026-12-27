import { useLang, useT } from '../../i18n/start.ts';
import { useUi } from '../../store.ts';
import { Button } from '../kit/Button.tsx';
import { Block, Line } from './parts.tsx';
import { replayFirstVisit } from './replay.ts';

/** The first visit once more, the keys, the catalogue, and the two legal pages. */
export function Help() {
  const t = useT();
  const lang = useLang();
  const { set } = useUi.getState();
  return (
    <>
      {/* The first visit plays on the map: the full view steps aside for it. */}
      <Line text={t('settings.tour.text')}><Button data-testid="replay-tour" onClick={replayFirstVisit}>{t('settings.tour')}</Button></Line>
      <Line text={t('settings.keys.text')}><Button icon="keyboard" data-testid="open-shortcuts" aria-haspopup="dialog" onClick={() => set({ dialog: 'shortcuts' })}>{t('settings.keys')}</Button></Line>
      <Block title={t('settings.catalogue')}>
        <Line text={t('settings.catalogue.text')}><Button data-testid="open-catalogue" aria-haspopup="dialog" onClick={() => set({ dialog: 'catalogue' })}>{t('settings.catalogue.open')}</Button></Line>
      </Block>
      <p className="vo-set-links">
        <a href={`/privacy?lang=${lang}`} target="_blank" rel="noopener noreferrer">{t('settings.privacy')}</a>
        <a href={`/terms?lang=${lang}`} target="_blank" rel="noopener noreferrer">{t('settings.terms')}</a>
      </p>
    </>
  );
}
