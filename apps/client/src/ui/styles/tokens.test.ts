import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * The style sheets of the redesign take every colour, layer and size from tokens.css. This reads
 * them all and says so when one names a token that does not exist, or writes a colour or a layer
 * by hand. There is no other sheet: the one of the old UI is gone.
 */
const ui = fileURLToPath(new URL('..', import.meta.url));
const strip = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, '');
const sheets = (readdirSync(ui, { recursive: true }) as string[]).map(f => f.replaceAll('\\', '/')).filter(f => f.endsWith('.css')).sort()
  .map(file => ({ file, css: strip(readFileSync(`${ui}/${file}`, 'utf8')) }));
const tokens = sheets.find(s => s.file === 'styles/tokens.css')!;
const others = sheets.filter(s => s !== tokens);
const defined = new Set([...tokens.css.matchAll(/(--vo-[\w-]+)\s*:/g)].map(m => m[1]));

describe('the style sheets of the redesign', () => {
  it('are all read, and all reach the page through index.css', () => {
    expect(sheets.map(s => s.file)).toEqual(expect.arrayContaining(['styles/tokens.css', 'styles/base.css', 'styles/kit.css', 'shell/shell.css', 'dock/dock.css', 'pane/pane.css', 'settings/settings.css', 'states/states.css', 'hints/hints.css']));
    const index = readFileSync(`${ui}/styles/index.css`, 'utf8');
    const imported = [...index.matchAll(/@import\s+['"]([^'"]+)['"]/g)].map(m => new URL(m[1], 'file:///ui/styles/').pathname.replace('/ui/', ''));
    expect(sheets.map(s => s.file).filter(f => f !== 'styles/index.css' && !imported.includes(f)), 'sheets index.css does not import').toEqual([]);
    expect(imported[0]).toBe('styles/tokens.css');
    // The sheet of the old UI is gone, and nothing reads the classes it had.
    expect(imported.filter(f => !f.includes('/'))).toEqual([]);
  });
  it('define a good number of tokens, for three themes and for Teams', () => {
    expect(defined.size).toBeGreaterThan(150);
    for (const selector of ["[data-theme='dark']", "[data-theme='contrast']", "[data-host='teams']", "[data-motion='reduced']"]) expect(tokens.css, selector).toContain(selector);
  });
  it('use no token that tokens.css does not define', () => {
    const missing = sheets.flatMap(s => [...s.css.matchAll(/var\(\s*(--vo-[\w-]+)/g)].filter(m => !defined.has(m[1])).map(m => `${s.file}: ${m[1]}`));
    expect([...new Set(missing)]).toEqual([]);
  });
  it('set no token of their own outside tokens.css, except the ones that follow the size of the map area', () => {
    // Set where a container query can set them (shell.css): the gutter and the sizes of controls.
    const own = others.flatMap(s => [...s.css.matchAll(/(?:^|[;{\s])(--vo-[\w-]+)\s*:/g)].filter(m => !defined.has(m[1])).map(m => `${s.file}: ${m[1]}`));
    expect(own).toEqual([]);
  });
  it('write no colour by hand outside tokens.css', () => {
    const found = others.flatMap(s => [...s.css.matchAll(/#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?|oklch|oklab|color-mix)\(/g)].map(m => `${s.file}: ${m[0]}`));
    expect(found).toEqual([]);
  });
  it('write no layer by hand outside tokens.css: a layer token, or `auto` to take one back', () => {
    const found = others.flatMap(s => [...s.css.matchAll(/z-index\s*:\s*([^;}]+)/g)].filter(m => !/^(auto|var\(--vo-layer-[\w-]+\))$/.test(m[1].trim())).map(m => `${s.file}: z-index: ${m[1].trim()}`));
    expect(found).toEqual([]);
  });
  it('name every class of their own with the prefix of the redesign', () => {
    // `.vo-{block}-{part}--{variant}` and `.is-{state}`. The classes of the old sheet stay out of the new ones.
    const LEGACY_HOOKS = new Set(['app']);
    const found = others.filter(s => s.file !== 'styles/index.css').flatMap(s => [...s.css.replace(/url\([^)]*\)|'[^']*'|"[^"]*"/g, '').matchAll(/\.(-?[a-zA-Z_][\w-]*)/g)]
      .filter(m => !/^vo-[a-z0-9]+(-[a-z0-9]+)*(--[a-z0-9]+(-[a-z0-9]+)*)?$/.test(m[1]) && !/^is-[a-z]+(-[a-z]+)*$/.test(m[1]) && !LEGACY_HOOKS.has(m[1])).map(m => `${s.file}: .${m[1]}`));
    expect([...new Set(found)]).toEqual([]);
  });
});
