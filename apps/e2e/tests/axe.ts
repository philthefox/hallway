/**
 * How the tests ask axe, and what counts as a finding. Used by accessibility.spec.ts (the screens
 * every release has) and accessibility-redesign.spec.ts (the surfaces of the redesign).
 */
import { appendFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type TestInfo } from '@playwright/test';

/**
 * What axe could not decide by itself and leaves to a person ("incomplete"), by rule, by the reason
 * axe gives and by the place it is about. Each entry here was looked at; anything not listed fails
 * the test, so that a new open question is looked at too instead of being dropped.
 *
 * Most of what axe leaves open is the contrast of text in the panels and cards that lie over the
 * map: it does not work out a background where elements overlap. Those are not on this list. The
 * test measures them itself (`measured`), and a contrast that is too low fails like a finding.
 */
const LOOKED_AT: { rule: string; reason: string; target: RegExp; why: string }[] = [
  { rule: 'color-contrast', reason: 'emptyValue', target: /(^|[\s>])(input|\.status-input|\.panel-search)[^\s>]*$/, why: 'a field with nothing typed into it has no text to measure; its placeholder is not judged by this rule' },
  { rule: 'color-contrast', reason: 'elmPartiallyObscuring', target: /^#switch-\w+$/, why: 'a switch of "Manage the office": a checkbox drawn as a switch, with no text of its own (the sentence next to it is measured)' },
];
/**
 * Findings that are known and reported to the package that owns the place. They are bugs of the
 * product, not of the tests: each has one test of its own in accessibility-redesign.spec.ts,
 * marked `fixme`, and is left out of the count on every other screen so that those keep finding
 * what is new. An entry goes when its bug is fixed. `check(…, { known: 'count' })` counts them too:
 * that is how the test of each finding asks.
 */
/** `screen`: only on the screens whose name matches (the names the tests give to `check`); without it, everywhere. */
export interface Known { id: string; rule: string; target: RegExp; screen?: RegExp; owner: 'stage' | 'dock' | 'pane' | 'settings' | 'shell'; what: string }
export const KNOWN: Known[] = [
];

/** Reasons for which the contrast is measured here instead: axe names the element and the colours can be read off the page. */
const MEASURED = ['bgOverlap', 'nonBmp', 'shortTextContent', 'elmPartiallyObscuring', 'elmPartiallyObscured', 'imgNode', 'pseudoContent'];
/** How many open questions of axe the tests of this file met, for the line at the end of the run. */
const open = { screens: 0, places: 0, measured: 0, listed: 0 };

/**
 * The contrast of the text of each element against what lies behind it: the nearest background
 * without transparency among its ancestors, with everything half transparent above it laid on top.
 * `ratio` is null where that cannot be told (a picture or the map itself behind the text, or an
 * element without text). `gone`: the element is no longer on the page, because the office moved on.
 * `need` is what WCAG asks at level AA: 4.5, or 3 for large text.
 */
async function measured(page: Page, targets: string[]): Promise<{ target: string; ratio: number | null; need: number; gone?: boolean }[]> {
  return page.evaluate(selectors => {
    const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
    /** Any colour CSS knows, as red, green, blue (0 to 255) and alpha (0 to 1). */
    const rgba = (colour: string): [number, number, number, number] => {
      ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = '#000'; ctx.fillStyle = colour; ctx.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
      return [r, g, b, a / 255];
    };
    const over = (top: [number, number, number, number], under: [number, number, number]): [number, number, number] => [0, 1, 2].map(i => top[i] * top[3] + under[i] * (1 - top[3])) as [number, number, number];
    const luminance = (c: [number, number, number]) => { const [r, g, b] = c.map(v => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    return selectors.map(target => {
      const el = document.querySelector(target);
      if (!el) return { target, ratio: null, need: 4.5, gone: true };
      if (!(el.textContent ?? '').trim()) return { target, ratio: null, need: 4.5 };
      const style = getComputedStyle(el), size = parseFloat(style.fontSize), bold = Number(style.fontWeight) >= 700;
      const need = size >= 24 || (bold && size >= 18.66) ? 3 : 4.5;
      const layers: [number, number, number, number][] = [];
      let base: [number, number, number] | null = null, opacity = 1;
      for (let at: Element | null = el; at; at = at.parentElement) {
        const s = getComputedStyle(at);
        opacity *= Number(s.opacity);
        if (s.backgroundImage !== 'none') break;
        const bg = rgba(s.backgroundColor);
        if (bg[3] >= 0.999) { base = [bg[0], bg[1], bg[2]]; break; }
        if (bg[3] > 0) layers.push(bg);
      }
      if (!base) return { target, ratio: null, need };
      let behind = base;
      for (const layer of layers.reverse()) behind = over(layer, behind);
      const text = rgba(style.color);
      const shown = over([text[0], text[1], text[2], text[3] * opacity], behind);
      const a = luminance(shown), b = luminance(behind);
      return { target, ratio: Math.round(((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)) * 100) / 100, need };
    });
  }, targets);
}

/**
 * Every finding of axe counts, whatever its weight: the list has to be empty. The rules are the
 * ones axe runs by default (WCAG 2.0 to 2.2, levels A and AA, and its best practices). What axe
 * leaves open is not dropped: it is counted and attached to the test, the contrasts among it are
 * measured here, and the rest has to be on the list above.
 */
export async function check(page: Page, testInfo: TestInfo, screen: string, options: { known?: 'count' } = {}): Promise<void> {
  // The office is alive: a count or a name axe pointed at may have changed by the time it is measured. Then once more.
  // What is judged is the screen at rest, not half way through fading in or changing its colours with the theme.
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 80)))));
  await page.waitForFunction(() => document.getAnimations().every(a => a.playState !== 'running' || !Number.isFinite(a.effect?.getComputedTiming().endTime as number)), null, { timeout: 5000 }).catch(() => {});
  let violations: Awaited<ReturnType<AxeBuilder['analyze']>>['violations'] = [], undecided: { rule: string; target: string; reason: string }[] = [], toMeasure: typeof undecided = [], contrasts: Awaited<ReturnType<typeof measured>> = [];
  for (let attempt = 0; attempt < 4; attempt++) {
    const result = await new AxeBuilder({ page }).analyze();
    violations = result.violations;
    undecided = result.incomplete.flatMap(i => i.nodes.map(n => ({ rule: i.id, target: n.target.join(' '), reason: String([...n.any, ...n.all, ...n.none].map(c => (c.data as { messageKey?: string } | null)?.messageKey).find(Boolean) ?? '') })));
    toMeasure = undecided.filter(u => u.rule === 'color-contrast' && MEASURED.includes(u.reason));
    contrasts = await measured(page, toMeasure.map(u => u.target));
    if (!contrasts.some(c => c.gone)) break;
  }
  // What is on the list of known findings is not counted again on every screen: it is noted on the test, and one test of its own (fixme) stands for each.
  const isKnown = (rule: string, target: string) => options.known === 'count' ? undefined : KNOWN.find(k => k.rule === rule && k.target.test(target) && (!k.screen || k.screen.test(screen)));
  const known = new Set<string>();
  const fresh = violations.map(v => ({ ...v, nodes: v.nodes.filter(n => { const k = isKnown(v.id, n.target.join(' ')); if (k) known.add(k.id); return !k; }) })).filter(v => v.nodes.length > 0);
  const lines = fresh.map(v => `${v.impact ?? 'unknown'}: ${v.id} (${v.help}), ${v.nodes.length} ${v.nodes.length === 1 ? 'place' : 'places'}: ${v.nodes.map(n => n.target.join(' ')).slice(0, 5).join(', ')}`);
  const tooLow = contrasts.filter(c => c.ratio !== null && c.ratio < c.need).filter(c => { const k = isKnown('color-contrast', c.target); if (k) known.add(k.id); return !k; }).map(c => `contrast ${c.ratio} where ${c.need} is needed: ${c.target}`);
  for (const id of known) testInfo.annotations.push({ type: 'known finding', description: `${id} on ${screen}` });
  const untold = new Set(contrasts.filter(c => c.ratio === null).map(c => c.target));
  const rest = undecided.filter(u => !toMeasure.includes(u) || untold.has(u.target));
  const unknown = rest.filter(u => !LOOKED_AT.some(a => a.rule === u.rule && a.reason === u.reason && a.target.test(u.target))).map(u => `${u.rule} [${u.reason}]: ${u.target}`);
  open.screens++; open.places += undecided.length; open.measured += contrasts.length - untold.size; open.listed += rest.length - unknown.length;
  const report = [
    `left open by axe: ${undecided.length}; contrast measured here: ${contrasts.length - untold.size}; on the list of what was looked at: ${rest.length - unknown.length}; new: ${unknown.length}`,
    ...contrasts.map(c => `  measured ${c.ratio ?? 'not possible'} (needs ${c.need}): ${c.target}`), ...rest.map(u => `  ${u.rule} [${u.reason}]: ${u.target}`),
  ].join('\n');
  await testInfo.attach(`accessibility of ${screen}`, { body: lines.join('\n') || 'no findings', contentType: 'text/plain' });
  await testInfo.attach(`left open by axe on ${screen}: ${undecided.length}`, { body: report, contentType: 'text/plain' });
  if (process.env.E2E_A11Y_REPORT) console.log(`\n[${screen}]\n${lines.join('\n') || 'no findings'}\n${report}`);
  if (process.env.E2E_A11Y_COLLECT) {
    // To take stock: every finding of every screen into one file, and the test goes on.
    const all = [...fresh.flatMap(v => v.nodes.map(n => `${v.id}\t${v.impact}\t${n.target.join(' ')}\t${n.failureSummary?.replace(/\s+/g, ' ').slice(0, 260)}`)), ...tooLow.map(l => `contrast-measured\t-\t${l}\t`), ...unknown.map(l => `undecided\t-\t${l}\t`)];
    appendFileSync(process.env.E2E_A11Y_COLLECT, all.map(l => `${l}\t${screen}\n`).join(''));
    return;
  }
  expect(lines, `accessibility findings on ${screen}`).toEqual([]);
  expect(tooLow, `text that axe could not judge and that has too little contrast on ${screen}`).toEqual([]);
  expect(unknown, `what axe could not decide on ${screen} and nobody has looked at (LOOKED_AT in axe.ts)`).toEqual([]);
}
/** For the line at the end of a file's run. */
export const summary = (): string => `accessibility: axe left ${open.places} places open on ${open.screens} screens; the contrast of ${open.measured} was measured by the test, ${open.listed} are on the list of what was looked at`;

/** The same screen in the light and in the dark theme. */
export async function checkBoth(page: Page, testInfo: TestInfo, screen: string): Promise<void> {
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await check(page, testInfo, `${screen}, ${colorScheme}`);
  }
}

