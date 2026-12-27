import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { translate } from '../../i18n/index.ts';
import type { Problem } from '../../net/problem.ts';
import { CrashedPage, EndedPage, GatePage, LanguageRow, LinePage, LobbyCard, NewVersionPage, WorkingPage, endAction, gateBrowser, gateFirst } from './pages.tsx';

const draw = (el: ReactElement): string => renderToStaticMarkup(el);
const count = (page: string, what: string): number => page.split(what).length - 1;
const nothing = () => {};
/** A filled button is the one thing to do on a page: never more than one. */
const filled = (page: string): number => count(page, 'vo-btn--filled');

describe('the pages that are not the office', () => {
  it('say which state they are, with one title each', () => {
    const pages: [string, string][] = [
      ['working', draw(createElement(WorkingPage, { title: 'Opening', text: 'On its way' }))],
      ['ended', draw(createElement(EndedPage, { reason: 'kicked', hosted: false, onAgain: nothing }))],
      ['new-version', draw(createElement(NewVersionPage, { onReload: nothing }))],
      ['crashed', draw(createElement(CrashedPage, { onReload: nothing }))],
      ['teams-gate', draw(createElement(GatePage, { code: 'no-answer', detail: '', onRetry: nothing, onBrowser: nothing }))],
    ];
    for (const [state, page] of pages) {
      expect(page, state).toContain(`data-testid="state" data-state="${state}"`);
      expect(count(page, '<h1'), state).toBe(1);
      expect(filled(page), state).toBeLessThanOrEqual(1);
    }
    expect(draw(createElement(LinePage, { state: 'loading', text: 'Loading' }))).toContain('data-state="loading"');
  });

  it('keep the names an end always had, say why, and offer the one way back there is', () => {
    const reasons: [string, Parameters<typeof translate>[1], Parameters<typeof translate>[1] | null][] = [
      ['kicked', 'ended.kicked', null], ['denied', 'ended.denied', null], ['blocked', 'ended.blocked', null],
      ['replaced', 'ended.replaced', 'ended.useWindow'], ['deleted', 'ended.deleted', 'ended.signIn'], ['', 'ended.closed', 'ended.again'],
    ];
    for (const [reason, text, action] of reasons) {
      const page = draw(createElement(EndedPage, { reason, hosted: false, onAgain: nothing }));
      expect(page, reason).toContain(`role="alert" data-testid="ended" data-reason="${reason}"`);
      expect(page, reason).toContain(translate('en', 'ended.title'));
      expect(page, reason).toContain(translate('en', text));
      expect(filled(page), reason).toBe(action ? 1 : 0);
      if (action) expect(page, reason).toContain(translate('en', action));
    }
    // In the public demo a visit removed is said as such, with the way to a new one; other ends read as anywhere.
    const demo = draw(createElement(EndedPage, { reason: 'deleted', hosted: false, onAgain: nothing, demo: true }));
    expect(demo).toContain(translate('en', 'ended.demo'));
    expect(demo).toContain(translate('en', 'ended.demo.again'));
    expect(draw(createElement(EndedPage, { reason: 'replaced', hosted: false, onAgain: nothing, demo: true }))).toContain(translate('en', 'ended.replaced'));
    // Inside Teams nobody signs in by hand.
    expect(endAction('deleted', true)).toBeNull();
    expect(endAction('replaced', true)).toBe('ended.useWindow');
  });

  it('keep the banner of a newer version and the crash as they were named', () => {
    const banner = draw(createElement(NewVersionPage, { onReload: nothing }));
    expect(banner).toContain('data-testid="banner" data-banner="banner.newVersion"');
    expect(banner).toContain('data-testid="banner-reload"');
    expect(filled(banner)).toBe(1);
    const crash = draw(createElement(CrashedPage, { onReload: nothing }));
    expect(crash).toContain('role="alert" data-testid="crashed"');
    expect(filled(crash)).toBe(1);
  });

  it('name the problem of a gate, with trying again first, and the browser first where the session was not kept', () => {
    const codes: Problem[] = ['no-answer', 'no-token', 'guest-account', 'other-tenant', 'token-rejected', 'no-session', 'unreachable', 'rate-limited', 'disabled', 'blocked', 'not-set-up'];
    for (const code of codes) {
      const page = draw(createElement(GatePage, { code, detail: 'AADSTS1', onRetry: nothing, onBrowser: nothing }));
      expect(page, code).toContain(`data-testid="teams-gate" data-problem="${code}"`);
      expect(page, code).toContain(translate('en', `gate.${code}.title`));
      expect(page, code).toContain('AADSTS1');
      expect(filled(page), code).toBe(1);
      expect(page.includes('data-testid="gate-browser"'), code).toBe(gateBrowser(code));
      const first = page.indexOf('data-testid="gate-retry"') < page.indexOf('data-testid="gate-browser"') || !gateBrowser(code) ? 'retry' : 'browser';
      expect(first, code).toBe(gateFirst(code));
    }
    expect(gateFirst('no-session')).toBe('browser');
  });

  it('tell a waiting guest what is going on, and offer both languages by their own names', () => {
    const lobby = draw(createElement(LobbyCard));
    expect(lobby).toContain('role="status" data-testid="lobby"');
    expect(lobby).toContain(translate('en', 'lobby.title'));
    const langs = draw(createElement(LanguageRow, { lang: 'de', onPick: nothing }));
    expect(langs).toContain('data-testid="lang-de" aria-pressed="true"');
    expect(langs).toContain('data-testid="lang-en" aria-pressed="false"');
    expect(langs).toContain('Deutsch');
    expect(langs).toContain('English');
  });
});
