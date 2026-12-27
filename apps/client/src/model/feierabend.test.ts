import { describe, expect, it } from 'vitest';
import { atDoor, hintDue, isUndoKey, outBody, peopleKind } from './feierabend.ts';
import { sections } from './people.ts';
import { FEIERABEND_WORDS, paletteItems } from './palette.ts';

const TZ = 'Europe/Berlin';
/** 19:30 office time on a Monday in winter. */
const EVENING = Date.parse('2026-12-28T18:30:00Z');
const base = { now: EVENING, timeZone: TZ, from: '18:00', on: true, seen: null, in: true, visible: true, talking: false, meeting: false, typing: false };

describe('the evening hint', () => {
  it('shows an hour after the threshold, once a day', () => {
    expect(hintDue(base)).toBe(true);
    expect(hintDue({ ...base, seen: '2026-12-28' })).toBe(false);
    expect(hintDue({ ...base, seen: '2026-12-27' })).toBe(true);
    // 18:30 is not yet an hour after 18:00; 19:00 is.
    expect(hintDue({ ...base, now: Date.parse('2026-12-28T17:30:00Z') })).toBe(false);
    expect(hintDue({ ...base, now: Date.parse('2026-12-28T18:00:00Z') })).toBe(true);
    // The owners' threshold counts.
    expect(hintDue({ ...base, from: '19:00' })).toBe(false);
  });
  it('never in a conversation, a meeting or a call, while typing, with the page away, while out, or switched off', () => {
    for (const k of ['talking', 'meeting', 'typing'] as const) expect(hintDue({ ...base, [k]: true })).toBe(false);
    for (const k of ['visible', 'in', 'on'] as const) expect(hintDue({ ...base, [k]: false })).toBe(false);
  });
  it('not after midnight, before the night reset', () => {
    expect(hintDue({ ...base, now: Date.parse('2026-12-29T00:30:00Z') })).toBe(false);
  });
});

describe('the self card and the keys', () => {
  it('says why the person is out', () => {
    expect(outBody('hand')).toBe('feierabend.card.body');
    expect(outBody('teams')).toBe('feierabend.card.auto.teams');
    expect(outBody('away')).toBe('feierabend.card.auto.away');
  });
  it('undoes with Ctrl or ⌘ and Z only', () => {
    expect(isUndoKey({ key: 'z', ctrlKey: true })).toBe(true);
    expect(isUndoKey({ key: 'Z', metaKey: true })).toBe(true);
    expect(isUndoKey({ key: 'z' })).toBe(false);
    expect(isUndoKey({ key: 'z', ctrlKey: true, shiftKey: true })).toBe(false);
    expect(isUndoKey({ key: 'z', ctrlKey: true, repeat: true })).toBe(false);
  });
  it('asks at the door on its tile and right in front of it', () => {
    expect(atDoor({ x: 34, y: 60 }, [34, 60])).toBe(true);
    expect(atDoor({ x: 34, y: 59 }, [34, 60])).toBe(true);
    expect(atDoor({ x: 35, y: 59 }, [34, 60])).toBe(false);
    expect(atDoor({ x: 34, y: 60 }, null)).toBe(false);
  });
});

describe('Personen with "Feierabend"', () => {
  const p = (id: string, name: string, online: boolean, off: 'feierabend' | null = null) => ({ id, name, role: 'member', online, waiting: false, statusText: '', deskId: null, off });
  const members = [p('a', 'Ada', false, 'feierabend'), p('b', 'Ben', true), p('c', 'Cem', false), p('d', 'Dora', false, 'feierabend')];
  const o = { query: '', areas: [], label: () => '', compare: (a: string, b: string) => a.localeCompare(b) };
  it('stands in the office, Feierabend, not in; in that order, only while not empty', () => {
    const got = sections(members, { ...o, presence: { present: 'Im Büro', absent: 'Nicht da', feierabend: 'Feierabend' } });
    expect(got.map(s => [s.kind, s.people.map(m => m.name)])).toEqual([['present', ['Ben']], ['feierabend', ['Ada', 'Dora']], ['absent', ['Cem']]]);
    expect(sections([p('b', 'Ben', true)], { ...o, presence: { present: 'Im Büro', absent: 'Nicht da', feierabend: 'Feierabend' } }).map(s => s.kind)).toEqual(['present']);
  });
  it('without the heading, who left for the day stands under not in', () => {
    expect(sections(members, { ...o, presence: { present: 'x', absent: 'y' } }).map(s => s.kind)).toEqual(['present', 'absent']);
  });
  it('knows each kind', () => {
    expect(members.map(peopleKind)).toEqual(['feierabend', 'present', 'absent', 'feierabend']);
  });
});

describe('the palette', () => {
  const input = { people: [], rooms: [], selfId: 'me', booking: false, owner: false, compare: (a: string, b: string) => a.localeCompare(b),
    words: { book: 'Raum buchen', bookRoom: (r: string) => r, settings: 'Einstellungen', manage: 'Verwaltung', overview: 'Übersicht', shortcuts: 'Tastenkürzel', feierabend: { label: 'Feierabend machen', action: 'feierabend' as const } } };
  it('finds "Feierabend machen" by its other words', () => {
    for (const q of ['gehen', 'tschüss', 'done', 'leave', 'schluss']) expect(paletteItems(q, input).map(i => i.action), q).toContain('feierabend');
    expect(FEIERABEND_WORDS).toContain('sign off');
  });
  it('offers "Ich bin wieder da" while out, and not "Feierabend machen"', () => {
    const got = paletteItems('', { ...input, words: { ...input.words, feierabend: { label: 'Ich bin wieder da', action: 'back' as const } } }).map(i => i.action);
    expect(got).toContain('back');
    expect(got).not.toContain('feierabend');
  });
});
