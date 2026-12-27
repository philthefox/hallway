import { describe, expect, it } from 'vitest';
import { paletteItems, rankOf, stepOption, type PaletteInput } from './palette.ts';

const input = (more: Partial<PaletteInput> = {}): PaletteInput => ({
  people: [{ id: 'me', name: 'Me Myself', online: true, where: '' }, { id: 'a', name: 'Ada Lovelace', online: true, where: 'Library' }, { id: 'b', name: 'Bob Adams', online: false, where: '' }, { id: 'c', name: 'Clara Brandt', online: true, where: '' }],
  rooms: [{ id: 1, name: 'Aquarium', meta: '', bookable: true }, { id: 2, name: 'Bibliothek', meta: '', bookable: false }],
  selfId: 'me', booking: true, owner: false,
  words: { book: 'Book room', bookRoom: r => `Book room: ${r}`, settings: 'Settings', manage: 'Manage the office', overview: 'Show the whole office', shortcuts: 'Keyboard shortcuts' },
  compare: (x, y) => x.localeCompare(y),
  ...more,
});

describe('the command palette', () => {
  it('ranks a name: its beginning, the beginning of a word, anywhere, not at all', () => {
    expect(rankOf('Ada Lovelace', 'ada')).toBe(0);
    expect(rankOf('Ada Lovelace', 'love')).toBe(1);
    expect(rankOf('Ada Lovelace', 'lace')).toBe(2);
    expect(rankOf('Ada Lovelace', 'x')).toBe(-1);
    expect(rankOf('Raum „Aquarium“', 'aqua')).toBe(1);
  });
  it('lists exactly three kinds, in the order people, rooms, commands', () => {
    const kinds = paletteItems('a', input({ owner: true })).map(i => i.kind);
    expect(new Set(kinds)).toEqual(new Set(['person', 'room', 'command']));
    expect(kinds.join()).toBe([...kinds].sort((x, y) => ['person', 'room', 'command'].indexOf(x) - ['person', 'room', 'command'].indexOf(y)).join());
  });
  it('puts the better match first, then who is in, and never lists the person themselves', () => {
    const found = paletteItems('ad', input()).filter(i => i.kind === 'person').map(i => i.memberId);
    expect(found).toEqual(['a', 'b']);
    expect(paletteItems('m', input()).some(i => i.memberId === 'me')).toBe(false);
  });
  it('finds someone who chose their own name by the one from Microsoft too, by the better of the two', () => {
    const people = [...input().people, { id: 'd', name: 'Dee', msName: 'Dorothea Zimmermann', online: true, where: '' }];
    expect(paletteItems('zimmer', input({ people })).filter(i => i.kind === 'person').map(i => [i.memberId, i.label])).toEqual([['d', 'Dee']]);
    expect(paletteItems('dee', input({ people })).filter(i => i.kind === 'person').map(i => i.memberId)).toEqual(['d']);
  });
  it('offers a room to go to, and to book where it can be booked', () => {
    expect(paletteItems('aqua', input()).filter(i => i.kind === 'room').map(i => [i.action, i.areaId])).toEqual([['go', 1], ['book', 1]]);
    expect(paletteItems('bib', input()).filter(i => i.kind === 'room').map(i => [i.action, i.areaId])).toEqual([['go', 2]]);
    expect(paletteItems('aqua', input({ booking: false })).filter(i => i.kind === 'room').map(i => i.action)).toEqual(['go']);
  });
  it('offers "be right back" first among the commands where it is given, found by its words', () => {
    const words = { ...input().words, brb: 'Be right back' };
    expect(paletteItems('', input({ words })).filter(i => i.kind === 'command').map(i => i.action)).toEqual(['brb', 'overview', 'settings', 'shortcuts']);
    expect(paletteItems('right', input({ words })).map(i => [i.action, i.label])).toEqual([['brb', 'Be right back']]);
    expect(paletteItems('right', input({ words })).map(i => i.checked)).toEqual([false]);
    expect(paletteItems('right', input({ words, brbOn: true })).map(i => i.checked)).toEqual([true]);
    expect(paletteItems('', input()).every(i => i.checked === undefined)).toBe(true);
  });
  it('without a search: who is in, "book a room" and the commands', () => {
    const items = paletteItems('', input());
    expect(items.filter(i => i.kind === 'person').map(i => i.memberId)).toEqual(['a', 'c']);
    expect(items.filter(i => i.kind === 'room').map(i => [i.action, i.areaId])).toEqual([['book', null]]);
    expect(items.filter(i => i.kind === 'command').map(i => i.action)).toEqual(['overview', 'settings', 'shortcuts']);
  });
  it('shows "manage" to whoever looks after the office, and to nobody else', () => {
    expect(paletteItems('manage', input()).map(i => i.action)).toEqual([]);
    expect(paletteItems('manage', input({ owner: true })).map(i => i.action)).toEqual(['manage']);
  });
  it('gives every entry an id of its own, and shows at most `max` of a kind', () => {
    const many = input({ people: Array.from({ length: 20 }, (_, n) => ({ id: `p${n}`, name: `Person ${n}`, online: true, where: '' })) });
    const items = paletteItems('person', many);
    expect(items.filter(i => i.kind === 'person')).toHaveLength(6);
    expect(new Set(items.map(i => i.id)).size).toBe(items.length);
  });
  it('steps through the options around the ends', () => {
    expect(stepOption(3, 0, 1)).toBe(1);
    expect(stepOption(3, 2, 1)).toBe(0);
    expect(stepOption(3, 0, -1)).toBe(2);
    expect(stepOption(0, 0, 1)).toBe(-1);
    expect(stepOption(3, -1, 1)).toBe(0);
  });
});
