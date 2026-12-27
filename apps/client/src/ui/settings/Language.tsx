import { useState } from 'react';
import { automaticLanguage, chooseLanguage, chosenLanguage, useT } from '../../i18n/start.ts';
import { office } from '../../net/office.ts';
import { useUi } from '../../store.ts';
import { RadioRow } from '../kit/choices.tsx';

type Choice = 'auto' | 'de' | 'en';

/** The language of the office on this device: the one Teams or the browser asks for, or one chosen here. Three radio rows. */
export function Language() {
  const t = useT();
  const [choice, setChoice] = useState(chosenLanguage());
  const pick = (v: string) => {
    const next = v === 'de' || v === 'en' ? v : null;
    setChoice(next);
    chooseLanguage(next);
    void office.rememberForMember({ lang: next }).then(kept => { if (!kept) useUi.getState().toast(t('toast.saveFailed'), 'warn'); });
  };
  return (
    <>
      <p className="vo-set-note" id="settings-language-text">{t('settings.language.text')}</p>
      <div data-testid="language" data-value={choice ?? 'auto'}>
        <RadioRow<Choice>
          label={t('settings.language')} value={choice ?? 'auto'} onChange={pick}
          // Each language by its own name, whatever the page speaks right now.
          options={[
            { value: 'auto', label: t('settings.language.auto', { language: t(`lang.${automaticLanguage()}`) }), testid: 'language-auto' },
            { value: 'de', label: t('lang.de'), testid: 'language-de' },
            { value: 'en', label: t('lang.en'), testid: 'language-en' },
          ]}
        />
      </div>
    </>
  );
}
