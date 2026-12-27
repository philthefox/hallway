import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { dockControls, type DockControl, type DockFacts } from '../../model/deck.ts';
import { Bar, tipOf, type BarItem } from './Bar.tsx';

const item = (id: DockControl): BarItem => ({ id, testid: `t-${id}`, label: `Label ${id}`, keys: id === 'brb' ? 'G' : undefined, icon: 'more', onClick: () => {}, ...(id === 'busy' || id === 'brb' || id === 'focus' ? { pressed: false } : {}), ...(id === 'ich' || id === 'more' ? { menu: true } : {}) });
const draw = (facts: DockFacts): string => renderToStaticMarkup(createElement(Bar, { label: 'Actions', items: dockControls(facts).bar.map(item) }));
const count = (html: string, what: RegExp): number => html.match(what)?.length ?? 0;
const rest: DockFacts = { inGroup: false, mayLock: true, freeDesk: false, ownDeskHere: false, hasDesk: true, feierabend: true };

describe('the lower part of the dock, drawn', () => {
  it('has seven controls at rest: the person, be right back, focusing, do not disturb, Feierabend, the desk, more', () => {
    const html = draw(rest);
    expect(count(html, /<button /g)).toBe(7);
    expect(html).toContain('data-controls="7"');
    for (const id of ['ich', 'brb', 'focus', 'busy', 'feierabend', 'place', 'more']) expect(html).toContain(`data-control="${id}"`);
    expect(html).toContain('role="toolbar"');
    expect(html).toContain('data-map-tools');
  });
  it('has six in a conversation', () => {
    const html = draw({ ...rest, inGroup: true });
    expect(count(html, /<button /g)).toBe(6);
    expect(html).toContain('data-controls="6"');
    for (const id of ['ich', 'hand', 'busy', 'lock', 'leave', 'more']) expect(html).toContain(`data-control="${id}"`);
  });
  it('shows icons only: no word on any button, each named, and no tooltip until one is pointed at or reached by keyboard', () => {
    const html = draw(rest);
    for (const id of ['brb', 'focus', 'busy', 'feierabend', 'place', 'more']) expect(html).toContain(`aria-label="Label ${id}"`);
    expect(html).not.toMatch(/>Label /);
    expect(html).not.toContain('title=');
    expect(html).not.toContain('dock-tip');
  });
  it('says in its tooltip the word and the key', () => {
    expect(tipOf({ label: 'Gleich zurück', keys: 'G' })).toBe('Gleich zurück · G');
    expect(tipOf({ label: 'Mehr' })).toBe('Mehr');
  });
  it('is one stop for the Tab key, and no button in it is filled', () => {
    const html = draw({ ...rest, inGroup: true });
    expect(count(html, /tabindex="0"/g)).toBe(1);
    expect(count(html, /tabindex="-1"/g)).toBe(5);
    expect(html).not.toContain('vo-btn--filled');
  });
  it('names every control, says which are switches and which open a menu', () => {
    const html = draw(rest);
    expect(count(html, /aria-label="/g)).toBe(7 + 1);
    expect(count(html, /aria-pressed="false"/g)).toBe(3);
    expect(count(html, /aria-haspopup="true"/g)).toBe(2);
  });
});
