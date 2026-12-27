/** The public demo on the page (model/demo.ts, net/words.ts): the outfits to pick from, the first check of a name, and the words for a refusal. */
import { cleanName } from '@vo/shared';
import { describe, expect, it } from 'vitest';
import { demoProblemOf, demoWaitMinutes } from '../net/words.ts';
import { translate } from '../i18n/index.ts';
import { lineText } from './busy.ts';
import { DEMO_NAME_MAX, DEMO_OUTFITS, demoNameOf, fictional, setDemo } from './demo.ts';

describe('the demo on the page', () => {
  it('offers outfits that differ from each other', () => {
    expect(DEMO_OUTFITS.length).toBeGreaterThanOrEqual(4);
    expect(new Set(DEMO_OUTFITS.map(o => JSON.stringify(o))).size).toBe(DEMO_OUTFITS.length);
  });

  it('checks a name the way the office does before asking it: its rules, a shorter length, a letter in it', () => {
    expect(demoNameOf('  Ada   L. ')).toBe('Ada L.');
    expect(demoNameOf('x'.repeat(DEMO_NAME_MAX))).toBe('x'.repeat(DEMO_NAME_MAX));
    for (const bad of ['', '  ', 'x'.repeat(DEMO_NAME_MAX + 1), '1234', 'A\u202Eda', 'Ada\nB']) expect(demoNameOf(bad), JSON.stringify(bad)).toBeNull();
    // Whatever passes here passes the office's own rules.
    expect(cleanName(demoNameOf('Zoë Ng'))).toBe('Zoë Ng');
  });

  it('turns every refusal of the demo into a sentence of its own', () => {
    expect(demoProblemOf(400, { code: 'bad_name' })).toBe('demoName');
    expect(demoProblemOf(400, { code: 'name_blocked' })).toBe('demoBlocked');
    expect(demoProblemOf(409, { code: 'name_taken' })).toBe('demoTaken');
    expect(demoProblemOf(503, { code: 'demo_full' })).toBe('demoFull');
    expect(demoProblemOf(429, { code: 'address_full' })).toBe('demoAddress');
    expect(demoProblemOf(429, { code: 'rate_limited' })).toBe('rate');
    // With the wait the office names, the card says it in minutes.
    expect(demoProblemOf(429, { code: 'rate_limited', retryAfter: 1800 })).toBe('demoRate');
    expect(demoProblemOf(429, { code: 'rate_limited' }, 40)).toBe('demoRate');
    expect([demoWaitMinutes({ retryAfter: 1800 }), demoWaitMinutes({ retryAfter: 61 }), demoWaitMinutes({ retryAfter: 5 }), demoWaitMinutes({}, 3600), demoWaitMinutes({})]).toEqual([30, 2, 1, 60, 0]);
    expect(translate('en', 'signin.error.demoRate', { count: 1 })).toBe('Too many sign-ins to the demo just now. Please try again in 1 minute.');
    expect(translate('de', 'signin.error.demoRate', { count: 30 })).toBe('Gerade gab es zu viele Anmeldungen zur Demo. Versuch es bitte in 30 Minuten noch einmal.');
    expect(demoProblemOf(500, null)).toBe('generic');
  });

  it('speaks what the colleagues and the feeds of the demo write in the language of the reader, and nothing outside the demo', () => {
    const de = (key: Parameters<typeof translate>[1]) => translate('de', key);
    setDemo(false);
    expect(fictional('Getting a coffee', de)).toBe('Getting a coffee');
    setDemo(true);
    try {
      expect(fictional('Getting a coffee', de)).toBe('Holt sich einen Kaffee');
      expect(fictional('Focus time', de)).toBe('Fokuszeit');
      expect(fictional('Games corner', de)).toBe('Spielecke');
      expect(fictional('Booth 2', de)).toBe('Kabine 2');
      expect(fictional('Globex renewal', de)).toBe('Globex Verlängerung');
      // A visitor's own words, and names, stay as they are.
      expect(fictional('Lunch, back at 2', de)).toBe('Lunch, back at 2');
      expect(fictional('Ava Lindqvist', de)).toBe('Ava Lindqvist');
      const line = { id: 'l1', kind: 'taskDone', icon: 'task', at: 0, params: { task: 'Fix flaky test' }, text: '' } as never;
      expect(lineText(line, (k, p) => translate('de', k, p))).toContain('Wackeligen Test reparieren');
    } finally { setDemo(false); }
  });
});
