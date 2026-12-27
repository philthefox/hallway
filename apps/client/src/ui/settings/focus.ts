import { useEffect, useRef, type RefObject } from 'react';

/** What had the focus last inside the view: its test id, which of the controls with that id it was, counted from the top, and whether it stood in the section. */
export interface Held { id: string | null; ordinal: number; inSection: boolean }
/** A place the focus can go to. */
export interface Stop { id: string | null; inSection: boolean }

/**
 * Where the focus goes when the control that had it is gone (a line of a list was removed with the
 * button that was pressed on it): to the control of the same kind on the line that moved up into
 * its place, or on the last line when it was the last one. -1 when no control of that kind is
 * left: the section itself then takes the focus.
 */
export function heir(held: Held, stops: readonly Stop[]): number {
  if (held.id === null || !held.inSection) return -1;
  const same = stops.map((s, i) => ({ s, i })).filter(x => x.s.id === held.id && x.s.inSection);
  if (!same.length) return -1;
  return same[Math.min(Math.max(0, held.ordinal), same.length - 1)].i;
}

/**
 * What to do about the control that had the focus last, after the page under it changed:
 *  - `heir`: it is gone, and nothing has the focus: its neighbour takes it;
 *  - `wait`: it is still there but switched off while its action runs (the browser takes the focus off a disabled control without a word);
 *  - `back`: it was waited for and can be pressed again, and nothing else took the focus meanwhile: it gets it back;
 *  - `none`: the focus is where the person put it.
 */
export function verdict(i: { connected: boolean; disabled: boolean; waiting: boolean; lost: boolean }): 'heir' | 'wait' | 'back' | 'none' {
  if (!i.connected) return i.lost ? 'heir' : 'none';
  if (i.disabled) return 'wait';
  return i.waiting && i.lost ? 'back' : 'none';
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
const lost = (): boolean => !document.activeElement || document.activeElement === document.body;

/**
 * Keeps the focus inside the full view, whatever an action does to the page under it:
 *  - a control that is removed while it has the focus hands it to its neighbour (`heir`), or to the section;
 *  - a control that is switched off while its action runs gets the focus back when it can be pressed again (`verdict`);
 *  - Escape closes the view also when the focus is on nothing, and Tab then leads back into the view.
 * Paused while a question or a dialog lies on top: that one holds the focus. When it goes and its
 * opener is gone with it, the focus comes back to the view the same way.
 */
export function useKeptFocus(view: RefObject<HTMLElement | null>, section: RefObject<HTMLElement | null>, paused: boolean, close: () => void): void {
  const held = useRef<Held | null>(null);
  const last = useRef<HTMLElement | null>(null);
  const waiting = useRef(false);
  const state = useRef({ paused, close });
  state.current = { paused, close };
  const rescue = useRef(() => {});
  useEffect(() => {
    const el = view.current;
    if (!el || typeof MutationObserver === 'undefined') return;
    const stops = () => [...el.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(x => x.offsetParent !== null);
    const inSection = (x: Element) => !!section.current?.contains(x) && x !== section.current;
    const idOf = (x: HTMLElement) => x.dataset.testid ?? null;
    const onFocus = (e: FocusEvent) => {
      const at = e.target as HTMLElement;
      if (!(at instanceof HTMLElement) || at === el) return;
      const id = idOf(at), within = inSection(at);
      const same = id === null ? [] : stops().filter(x => idOf(x) === id && inSection(x) === within);
      held.current = { id, ordinal: Math.max(0, same.indexOf(at)), inSection: within };
      last.current = at;
      waiting.current = false;
    };
    rescue.current = () => {
      if (state.current.paused || !lost() || !el.isConnected) return;
      const all = stops();
      const i = held.current ? heir(held.current, all.map(x => ({ id: idOf(x), inSection: inSection(x) }))) : -1;
      const to = i >= 0 ? all[i] : section.current?.offsetParent ? section.current : el;
      to?.focus({ preventScroll: i < 0 });
    };
    // A line that goes takes the focus with it, and so does a button that is switched off while it works: the browser then has the focus on the body, and says so nowhere.
    const changed = () => {
      const at = last.current;
      if (!at || state.current.paused) return;
      const disabled = at.matches(':disabled') || at.getAttribute('aria-disabled') === 'true';
      // The browser takes the focus off a disabled control a moment later: until then it still counts as having it.
      const gone = lost() || document.activeElement === at;
      switch (verdict({ connected: at.isConnected && el.contains(at), disabled, waiting: waiting.current, lost: gone })) {
        case 'heir': last.current = null; waiting.current = false; rescue.current(); break;
        case 'wait': if (gone) waiting.current = true; break;
        case 'back': waiting.current = false; at.focus({ preventScroll: true }); break;
        case 'none': if (!lost()) waiting.current = false; break;
      }
    };
    const seen = new MutationObserver(changed);
    seen.observe(el, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled', 'aria-disabled'] });
    const onKey = (e: KeyboardEvent) => {
      if (state.current.paused || e.defaultPrevented) return;
      const at = document.activeElement;
      if (e.key === 'Escape' && (lost() || !at?.closest('[role="dialog"], [role="alertdialog"]'))) { e.preventDefault(); e.stopPropagation(); state.current.close(); }
      else if (e.key === 'Tab' && lost()) { e.preventDefault(); rescue.current(); }
    };
    el.addEventListener('focusin', onFocus);
    document.addEventListener('keydown', onKey, true);
    return () => { seen.disconnect(); el.removeEventListener('focusin', onFocus); document.removeEventListener('keydown', onKey, true); };
  }, []);
  // What lay on top is gone: when its opener went with it (the member who was removed), nothing has the focus now.
  useEffect(() => {
    if (paused) return;
    const later = setTimeout(() => rescue.current(), 0);
    return () => clearTimeout(later);
  }, [paused]);
}
