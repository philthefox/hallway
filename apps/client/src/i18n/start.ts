/**
 * The language on the page: which one is in use, where the choice is kept, and what follows it
 * (`<html lang>`, the title of the tab). Components read sentences through `useT()`, which draws
 * them again when the language changes, so switching needs no reload.
 */
import { useSyncExternalStore } from 'react';
import { language, onLanguage, pickLanguage, setLanguage, t, type Lang } from './index.ts';

const CHOICE_KEY = 'vo.lang';
/** The same key as `LANG_MINE_KEY` in net/target.ts, which clears it at sign-out. */
const MINE_KEY = 'vo.lang.mine';
/** What Teams said last time, for the tab: Teams answers after the first paint. */
const TEAMS_KEY = 'vo.teamsLocale';

const read = (store: () => Storage, key: string): string | null => { try { return store().getItem(key); } catch { return null; } };
const write = (store: () => Storage, key: string, value: string | null): void => {
  try { if (value === null) store().removeItem(key); else store().setItem(key, value); } catch { /* storage is off */ }
};

let teamsLocale: string | null = null;

/** What the person chose in the settings: a language, or null to follow Teams and the browser. */
export const chosenLanguage = (): Lang | null => { const v = read(() => localStorage, CHOICE_KEY); return v === 'de' || v === 'en' ? v : null; };
/** The language the office would speak without a choice. */
export const automaticLanguage = (): Lang => pickLanguage({ teams: teamsLocale, browser: navigator.language });

function apply(): void {
  const tags = [...(teamsLocale ? [teamsLocale] : []), ...(navigator.languages ?? [navigator.language])];
  setLanguage(pickLanguage({ chosen: chosenLanguage(), teams: teamsLocale, browser: navigator.language }), tags);
}

/**
 * `mine` says whose choice it is: the person's in front of the page (the default), or the one the
 * office kept for the account, which is not a choice made here and is never handed up again.
 */
export function chooseLanguage(choice: Lang | null, mine = true): void {
  write(() => localStorage, CHOICE_KEY, choice);
  if (mine) write(() => localStorage, MINE_KEY, choice ? '1' : null);
  apply();
}
/** Whether the choice kept in this browser was made since the last sign-out, and so by the person signing in now. */
export const choiceIsMine = (): boolean => read(() => localStorage, MINE_KEY) === '1';

/** The title of the tab: always the product, in the language of the page. The office has no name of its own to show. */
function title(): void { document.title = t('app.title'); }

/** Called once before the first paint. `teams` asks Teams for its language, inside Teams only. */
export function startLanguage(teams?: () => Promise<string | null>): void {
  onLanguage(() => { document.documentElement.lang = language(); title(); });
  if (teams) teamsLocale = read(() => sessionStorage, TEAMS_KEY);
  apply();
  document.documentElement.lang = language();
  title();
  void teams?.().then(tag => {
    if (!tag) return;
    teamsLocale = tag;
    write(() => sessionStorage, TEAMS_KEY, tag);
    apply();
  }, () => { /* Teams did not answer: the browser's language stays */ });
}

/** `t` for a component: reading it this way draws the component again when the language changes. */
export function useT(): typeof t {
  useSyncExternalStore(onLanguage, language);
  return t;
}
export const useLang = (): Lang => useSyncExternalStore(onLanguage, language);
