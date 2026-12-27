/**
 * The pages that are not the office, as plain drawings of what they are handed: no hooks, nothing
 * from the office, so each of them can be drawn in a test. The components next to this file read
 * the store and the office and hand it on. Sentences come from `say`, in the language in use: the
 * component that draws a page here listens for a change of language itself (`useT`).
 */
import type { ReactNode } from 'react';
import { say, type Lang, type MessageKey } from '../../i18n/index.ts';
import type { Problem } from '../../net/problem.ts';
import { StateShell } from '../kit/Banner.tsx';
import { Button } from '../kit/Button.tsx';

/** The outline of the h of Hallway on its 32-unit grid: the arch is an open doorway (art/logo/symbol.svg). */
export const BRAND_H = 'M6 4 H12 V8.83 A10 10 0 0 1 26 18 V28 H20 V18 A4 4 0 0 0 12 18 V28 H6 Z';

/** The mark of the office, as on the tab: the h on its tile, coloured by the theme (tokens `--vo-color-brand-*`). Own artwork. */
export function Mark({ working = false }: { working?: boolean }) {
  return (
    <svg className={`vo-state-brand${working ? ' is-working' : ''}`} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <rect className="vo-state-brand-tile" width="32" height="32" rx="7" />
      <path className="vo-state-brand-glyph" d={BRAND_H} />
    </svg>
  );
}

/** The two languages, each by its own name: on the pages a person sees before the settings are in reach. */
export function LanguageRow({ lang, onPick }: { lang: Lang; onPick: (l: Lang) => void }) {
  return (
    <div className="vo-state-langs" role="group" aria-label={say('lang.label')}>
      {(['de', 'en'] as const).map(l => <button key={l} type="button" className="vo-state-lang" lang={l} data-testid={`lang-${l}`} aria-pressed={lang === l} onClick={() => onPick(l)}>{say(`lang.${l}`)}</button>)}
    </div>
  );
}

/** A wait with a name: what is happening, and a sentence about it. */
export function WorkingPage({ title, text }: { title: string; text: string }) {
  return <StateShell state="working" testid="working" role="status" mark={<Mark working />} title={title} body={<p>{text}</p>} />;
}

/** A wait that needs one line only. */
export function LinePage({ state, text }: { state: string; text: string }) {
  return <main className="vo-state" role="status" data-testid="state" data-state={state}><p className="vo-state-line"><Mark working />{text}</p></main>;
}

const END_TEXT: Record<string, MessageKey> = { kicked: 'ended.kicked', denied: 'ended.denied', replaced: 'ended.replaced', blocked: 'ended.blocked', deleted: 'ended.deleted' };
/** What the one button of an end does: take this window, connect again, sign in again. None where nothing here can help. */
export function endAction(reason: string, hosted: boolean): MessageKey | null {
  if (reason === 'replaced') return 'ended.useWindow';
  if (reason === 'kicked' || reason === 'denied' || reason === 'blocked') return null;
  // Inside Teams nobody signs in by hand: a deleted account has no way on from here.
  if (reason === 'deleted') return hosted ? null : 'ended.signIn';
  return 'ended.again';
}

/**
 * The session is over: why, and the way back where there is one. `demo`: the office is the public
 * demo, where a visit that ends is removed with everything of it: said so, with the way to a new one.
 */
export function EndedPage({ reason, hosted, onAgain, demo = false }: { reason: string; hosted: boolean; onAgain: () => void; demo?: boolean }) {
  const visitOver = demo && reason === 'deleted';
  const action = visitOver ? 'ended.demo.again' : endAction(reason, hosted);
  return (
    <StateShell
      state="ended" testid="ended" role="alert" data={{ reason }} mark={<Mark />}
      title={say('ended.title')} body={<p>{say(visitOver ? 'ended.demo' : END_TEXT[reason] ?? 'ended.closed')}</p>}
      actions={action && <Button variant="filled" data-testid="ended-action" onClick={onAgain}>{say(action)}</Button>}
    />
  );
}

/** A newer office and a page that did not load itself anew (it just did, and was handed the old page again): said, with the way on. */
export function NewVersionPage({ onReload }: { onReload: () => void }) {
  return (
    <StateShell
      state="new-version" testid="banner" role="alert" data={{ banner: 'banner.newVersion' }} mark={<Mark />}
      title={say('banner.newVersion.title')} body={<p>{say('banner.newVersion')}</p>}
      actions={<Button variant="filled" data-testid="banner-reload" onClick={onReload}>{say('app.crashed.reload')}</Button>}
    />
  );
}

/** What stands on the page after an error nobody caught: what happened, in a sentence, and the way on. */
export function CrashedPage({ onReload }: { onReload: () => void }) {
  return (
    <StateShell
      state="crashed" testid="crashed" role="alert" mark={<Mark />}
      title={say('app.crashed.title')} body={<p>{say('app.crashed.text')}</p>}
      actions={<Button variant="filled" onClick={onReload}>{say('app.crashed.reload')}</Button>}
    />
  );
}

/** Which of the two ways on is the first one for a problem inside Teams: where the browser did not keep the session, the browser is. */
export const gateFirst = (code: Problem): 'retry' | 'browser' => (code === 'no-session' ? 'browser' : 'retry');
/** Whether opening the office in a browser can help at all. */
export const gateBrowser = (code: Problem): boolean => code === 'no-session' || code === 'no-answer';

/**
 * Inside Teams, signing in did not work: what happened, and the ways on. `children` is what only a
 * development office has (signing in by name); `foot` the languages.
 */
export function GatePage({ code, detail, onRetry, onBrowser, children, foot }: { code: Problem; detail: string; onRetry: () => void; onBrowser: () => void; children?: ReactNode; foot?: ReactNode }) {
  const retry = (first: boolean) => <Button key="retry" variant={first ? 'filled' : 'outline'} data-testid="gate-retry" onClick={onRetry}>{say('common.tryAgain')}</Button>;
  const browser = (first: boolean) => <Button key="browser" variant={first ? 'filled' : 'outline'} icon="external" data-testid="gate-browser" onClick={onBrowser}>{say('gate.openBrowser')}</Button>;
  const actions = gateFirst(code) === 'browser' ? [browser(true), retry(false)] : [retry(true), ...(gateBrowser(code) ? [browser(false)] : [])];
  return (
    <StateShell
      state="teams-gate" testid="teams-gate" data={{ problem: code }} mark={<Mark />} foot={foot}
      title={say(`gate.${code}.title`)}
      body={<>
        <div role="alert" className="vo-state-said">
          <p>{say(`gate.${code}.text`)}</p>
          {detail && <p className="vo-state-detail">{say('signin.detail', { detail })}</p>}
        </div>
        <div className="vo-state-actions">{actions}</div>
        {children}
      </>}
    />
  );
}

/** The Wartebereich: a guest who has not been let in yet sees the office behind a veil. */
export function LobbyCard() {
  return (
    <div className="vo-veil">
      <div className="vo-veil-card" role="status" data-testid="lobby">
        <Mark working />
        <h2 className="vo-veil-title">{say('lobby.title')}</h2>
        <p>{say('lobby.text')}</p>
      </div>
    </div>
  );
}
