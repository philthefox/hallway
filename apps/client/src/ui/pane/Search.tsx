import { useT } from '../../i18n/start.ts';
import { useUi } from '../../store.ts';
import { Icon } from '../kit/index.ts';

export const isMac = (): boolean => typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

/**
 * The search at the top left: one field-shaped button that opens the palette, where people and rooms
 * are found and a few commands run. Its name is the word it shows (no `aria-label`, so the two can
 * never differ); where the window is narrow the word is hidden from the eye only.
 */
export function Search() {
  const t = useT();
  const open = useUi(s => s.palette);
  return (
    <button type="button" className="vo-chrome vo-chrome-search" data-testid="search" aria-haspopup="dialog" aria-expanded={open} onClick={() => useUi.getState().set({ palette: true })}>
      <Icon name="search" size={20} />
      <span className="vo-chrome-word">{t('search.label')}</span>
      <span className="vo-chrome-keys" aria-hidden="true"><kbd>{isMac() ? '⌘' : t('key.ctrl')}</kbd><kbd>K</kbd></span>
    </button>
  );
}
