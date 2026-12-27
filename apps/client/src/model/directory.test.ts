import { afterEach, describe, expect, it } from 'vitest';
import { setLanguage } from '../i18n/index.ts';
import { lastLine, triedLine } from './directory.ts';

const at = Date.UTC(2026, 11, 25, 9, 30);
const result = (more: Record<string, unknown> = {}) => ({ at, ok: true, problem: null, listed: 40, added: 3, claimed: 1, renamed: 2, gone: 1, removed: 1, leftOut: 0, ...more });

describe('the line about the last reading of the directory', () => {
  afterEach(() => setLanguage('en'));
  it('says what it found, desks taken over counted as new and leavers together', () => {
    setLanguage('en');
    expect(lastLine(null)).toBe('Not read yet.');
    expect(lastLine(result())).toMatch(/^Last read .+: 40 people, 4 new, 2 renamed, 2 no longer listed\.$/);
    setLanguage('de');
    expect(lastLine(result())).toMatch(/^Zuletzt gelesen .+: 40 Personen, 4 neu, 2 umbenannt, 2 nicht mehr aufgeführt\.$/);
  });
  it('says why it found nothing, and what is missing when Microsoft refuses', () => {
    setLanguage('en');
    expect(lastLine(result({ ok: false, problem: 'not_allowed' }))).toContain('User.Read.All');
    expect(lastLine(result({ problem: 'too_many_gone' }))).toContain('nobody was taken away');
    // A problem a newer office knows and this page does not: the counts, as far as there are any.
    expect(lastLine(result({ problem: 'something_new' }))).toMatch(/^Last read/);
  });
  it('says what a Probelauf would do, and why it could not read', () => {
    setLanguage('en');
    expect(triedLine(result())).toBe('Try-out: 40 people, 3 new, 1 taking over a desk, 0 getting their desk in place of its placeholder, 2 renamed, 2 would go. Nothing was changed.');
    expect(triedLine(result({ ok: false, problem: 'partial' }))).toContain('only part of the directory');
    setLanguage('de');
    expect(triedLine(result())).toBe('Probelauf: 40 Personen, 3 neu, 1 übernehmen einen Schreibtisch, 0 bekommen ihren Schreibtisch statt des Platzhalters, 2 umbenannt, 2 fielen weg. Geändert wurde nichts.');
  });
});
