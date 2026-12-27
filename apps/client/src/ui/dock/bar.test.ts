import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { dockControls, type DockControl, type DockFacts } from '../../model/deck.ts';
import { Bar, type BarItem } from './Bar.tsx';

const item = (id: DockControl): BarItem => ({ id, testid: `t-${id}`, label: id, icon: 'more', onClick: () => {}, ...(id === 'busy' ? { pressed: false } : {}), ...(id === 'ich' || id === 'more' ? { menu: true, bare: true } : {}) });
const draw = (facts: DockFacts): string => renderToStaticMarkup(createElement(Bar, { label: 'Actions', items: dockControls(facts).bar.map(item) }));
const count = (html: string, what: RegExp): number => html.match(what)?.length ?? 0;
const rest: DockFacts = { inGroup: false, mayLock: true, seated: false, onSeat: false, freeDesk: false, ownDeskHere: false, hasDesk: true };

describe('the lower part of the dock, drawn', () => {
  it('has four controls at rest', () => {
    const html = draw(rest);
    expect(count(html, /<button /g)).toBe(4);
    expect(html).toContain('data-controls="4"');
    expect(html).toContain('role="toolbar"');
    expect(html).toContain('data-map-tools');
  });
  it('has six in a conversation', () => {
    const html = draw({ ...rest, inGroup: true });
    expect(count(html, /<button /g)).toBe(6);
    expect(html).toContain('data-controls="6"');
    for (const id of ['ich', 'hand', 'busy', 'lock', 'leave', 'more']) expect(html).toContain(`data-control="${id}"`);
  });
  it('is one stop for the Tab key, and no button in it is filled', () => {
    const html = draw({ ...rest, inGroup: true });
    expect(count(html, /tabindex="0"/g)).toBe(1);
    expect(count(html, /tabindex="-1"/g)).toBe(5);
    expect(html).not.toContain('vo-btn--filled');
  });
  it('names every control, says which are switches and which open a menu', () => {
    const html = draw(rest);
    expect(count(html, /aria-label="/g)).toBe(4 + 1);
    expect(count(html, /aria-pressed="false"/g)).toBe(1);
    expect(count(html, /aria-haspopup="true"/g)).toBe(2);
  });
});
