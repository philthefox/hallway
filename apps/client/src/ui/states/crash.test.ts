import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { translate } from '../../i18n/index.ts';
import { Crashed, ErrorBoundary } from './Crash.tsx';

describe('an error while the page is drawn', () => {
  it('turns the page into a sentence and a way on, instead of leaving it white', () => {
    expect(ErrorBoundary.getDerivedStateFromError()).toEqual({ failed: true });
    const boundary = new ErrorBoundary({ children: createElement('p', null, 'the office') });
    expect(renderToStaticMarkup(boundary.render() as never)).toBe('<p>the office</p>');
    boundary.state = { failed: true };
    const page = renderToStaticMarkup(boundary.render() as never);
    expect(page).toContain('role="alert"');
    expect(page).not.toContain('the office');
  });
  it('says what happened and offers to reload', () => {
    const page = renderToStaticMarkup(createElement(Crashed));
    for (const key of ['app.crashed.title', 'app.crashed.text', 'app.crashed.reload'] as const) expect(page).toContain(translate('en', key));
    expect(page).toContain('<button');
  });
});
