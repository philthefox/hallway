import { chooseLanguage, useLang } from '../../i18n/start.ts';
import { LanguageRow } from './pages.tsx';

/** The two languages, each by its own name: on the pages a person sees before the settings are in reach. */
export function Languages() {
  const lang = useLang();
  return <LanguageRow lang={lang} onPick={l => chooseLanguage(l)} />;
}
