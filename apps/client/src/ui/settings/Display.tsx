import { useState } from 'react';
import { useT } from '../../i18n/start.ts';
import { RadioRow } from '../kit/choices.tsx';
import { office } from '../../net/office.ts';
import { BusyBirthday, BusySounds } from './Busy.tsx';
import { THEME_CHOICES, chooseTheme, themeChoice, type ThemeChoice } from '../theme.ts';

/** How the office looks on this device: as the system says, or one of the three themes. Kept in the browser (`vo.theme.choice`). */
export function Display() {
  const t = useT();
  const [choice, setChoice] = useState<ThemeChoice>(themeChoice());
  const pick = (next: ThemeChoice) => { setChoice(next); chooseTheme(next); };
  return (
    <>
      <p className="vo-set-note">{t('display.text')}</p>
      <RadioRow
        label={t('full.display')} value={choice} onChange={pick}
        options={THEME_CHOICES.map(name => ({ value: name, label: t(`display.theme.${name}`), hint: t(`display.theme.${name}.text`), testid: `theme-${name}` }))}
      />
      {office.me?.role !== 'guest' && <BusySounds />}
      {office.me?.role !== 'guest' && <BusyBirthday />}
    </>
  );
}
