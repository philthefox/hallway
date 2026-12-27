import { describe, expect, it } from 'vitest';
import { alone, sections, sectionsKey, sectionsNow, shortName, teamOf, windowOf, type Person, type Team } from './people.ts';
import { announcements, connectionBanner, placesOf, sceneKey, teamsQuestion, tourMark, tourSeen, type Scene } from './places.ts';

const person = (id: string, more: Partial<Person> = {}): Person => ({ id, name: id, role: 'member', online: true, waiting: false, statusText: '', deskId: null, ...more });
const areas = [{ id: 9, name: 'Team hall' }, { id: 10, name: 'Garnet', parent: 9 }, { id: 11, parent: 10 }, { id: 12, parent: 10 }, { id: 30 }];
const label = (t: Team) => (t.kind === 'team' ? t.name : t.kind === 'private' ? 'Einzelbüros' : t.kind === 'noDesk' ? 'Noch ohne Platz' : 'Gäste');
const compare = (a: string, b: string) => a.localeCompare(b, 'de');

describe('the people list', () => {
  it('puts everyone under their team, an office of their own, no desk, or the guests', () => {
    expect(teamOf({ role: 'member', deskId: 11 }, areas)).toEqual({ kind: 'team', name: 'Garnet' });
    expect(teamOf({ role: 'member', deskId: 30 }, areas)).toEqual({ kind: 'private' });
    expect(teamOf({ role: 'member', deskId: null }, areas)).toEqual({ kind: 'noDesk' });
    expect(teamOf({ role: 'guest', deskId: null }, areas)).toEqual({ kind: 'guests' });
    // A desk the floor plan no longer has: an office of their own, not a crash.
    expect(teamOf({ role: 'member', deskId: 999 }, areas)).toEqual({ kind: 'private' });
  });

  it('finds someone who chose their own name by the one from Microsoft too', () => {
    const list = [person('Benny', { msName: 'Benjamin Okafor' }), person('Ada')];
    const found = (query: string) => sections(list, { query, areas, label, compare, presence: { present: 'in', absent: 'out' } }).flatMap(s => s.people.map(p => p.name));
    expect(found('okafor')).toEqual(['Benny']);
    expect(found('benny')).toEqual(['Benny']);
    expect(found('ada')).toEqual(['Ada']);
  });

  it('by team: orders the sections and the people in them, and leaves out who waits in the lobby', () => {
    const list = sections([
      person('Zoe', { deskId: 11 }), person('Ödön', { deskId: 12, online: false }), person('anna', { deskId: 11 }),
      person('Gast', { role: 'guest' }), person('Neu'), person('Chef', { deskId: 30 }), person('Wartend', { role: 'guest', waiting: true }),
    ], { query: '', areas, label, compare, byTeam: true });
    expect(list.map(s => s.label)).toEqual(['Garnet', 'Einzelbüros', 'Noch ohne Platz', 'Gäste']);
    expect(list.every(s => s.kind === 'team')).toBe(true);
    // In first, then by name as German sorts it: "anna" before "Zoe" whatever the case, and who is out last.
    expect(list[0].people.map(p => p.name)).toEqual(['anna', 'Zoe', 'Ödön']);
    expect(list[0].online).toBe(2);
    expect(list.flatMap(s => s.people).some(p => p.name === 'Wartend')).toBe(false);
    // The own line is the first of its team, even when others come before it by name.
    const mine = sections([person('Zoe', { deskId: 11 }), person('anna', { deskId: 11 })], { query: '', areas, label, compare, byTeam: true, selfId: 'Zoe' });
    expect(mine[0].people.map(p => p.name)).toEqual(['Zoe', 'anna']);
  });

  it('by presence: the own line first, then everyone who is in, then everyone who is not, teams kept together', () => {
    const presence = { present: 'Im Büro', absent: 'Nicht da' };
    const list = sections([
      person('Ödön', { deskId: 12, online: false }), person('Zoe', { deskId: 11 }), person('Gast', { role: 'guest' }), person('Neu'),
      person('Chef', { deskId: 30 }), person('anna', { deskId: 11 }), person('Fern', { online: false }), person('Wartend', { role: 'guest', waiting: true }),
    ], { query: '', areas, label, compare, presence, selfId: 'Neu' });
    expect(list.map(s => [s.kind, s.label])).toEqual([['present', 'Im Büro'], ['absent', 'Nicht da']]);
    // Nobody who is in stands below someone who is away. Within: self, then the team, private offices, no desk, guests.
    expect(list[0].people.map(p => p.name)).toEqual(['Neu', 'anna', 'Zoe', 'Chef', 'Gast']);
    expect(list[1].people.map(p => p.name)).toEqual(['Ödön', 'Fern']);
    expect(list[0].online).toBe(5);
    expect(list[1].online).toBe(0);
    // A section nobody is in is left out.
    expect(sections([person('a')], { query: '', areas, label, compare, presence }).map(s => s.kind)).toEqual(['present']);
    expect(sections([person('a', { online: false })], { query: '', areas, label, compare, presence }).map(s => s.kind)).toEqual(['absent']);
  });

  it('searches names, headings and status texts, whatever the case', () => {
    const members = [person('Anna', { deskId: 11, statusText: 'Reviewing the floor plan' }), person('Bo'), person('Cy', { deskId: 30 })];
    const find = (query: string) => sections(members, { query, areas, label, compare }).flatMap(s => s.people.map(p => p.name));
    expect(find('ANN')).toEqual(['Anna']);
    expect(find('  floor ')).toEqual(['Anna']);
    expect(find('garnet')).toEqual(['Anna']);
    expect(find('ohne platz')).toEqual(['Bo']);
    expect(find('nobody is called this')).toEqual([]);
    expect(find('')).toHaveLength(3);
  });

  it('knows when the person is alone, whoever is on the list as offline or waiting', () => {
    expect(alone([person('me')], 'me')).toBe(true);
    expect(alone([person('me'), person('a', { online: false }), person('g', { waiting: true })], 'me')).toBe(true);
    expect(alone([person('me'), person('a')], 'me')).toBe(false);
  });

  it('cuts a very long name for the map, by characters and not in the middle of one', () => {
    expect(shortName('Anna')).toBe('Anna');
    const long = shortName('Maximilian-Alexander von Hohenzollern-Sigmaringen der Dritte');
    expect([...long]).toHaveLength(24);
    expect(long.endsWith('…')).toBe(true);
    expect([...shortName('👩‍💻'.repeat(40), 10)].length).toBeLessThanOrEqual(10);
  });
});

describe('a long list', () => {
  const heights = (n: number) => Array.from({ length: n }, (_, i) => (i % 11 === 0 ? 34 : 44));
  it('is drawn whole while it is short', () => {
    expect(windowOf(heights(40), 500, 600)).toEqual({ start: 0, end: 40, before: 0, after: 0 });
  });
  it('draws only the lines in view and a few around them, and keeps the height of the whole', () => {
    const h = heights(300), total = h.reduce((a, b) => a + b, 0);
    for (const top of [0, 137, 4000, total - 600, total + 5000, -200]) {
      const w = windowOf(h, top, 600, { overscan: 5 });
      const drawn = h.slice(w.start, w.end).reduce((a, b) => a + b, 0);
      expect(w.before + drawn + w.after, `scrolled to ${top}`).toBe(total);
      expect(w.end - w.start, `scrolled to ${top}`).toBeLessThan(40);
      // Everything in view is among the lines drawn.
      const clamped = Math.max(0, Math.min(top, total - 600));
      expect(w.before, `scrolled to ${top}`).toBeLessThanOrEqual(clamped);
      expect(w.before + drawn, `scrolled to ${top}`).toBeGreaterThanOrEqual(Math.min(total, clamped + 600));
    }
  });
  it('stays quick for a thousand people', () => {
    const h = heights(1100), start = performance.now();
    for (let top = 0; top < 40000; top += 97) windowOf(h, top, 700);
    expect(performance.now() - start).toBeLessThan(200);
  });
});

describe('the office as a list', () => {
  const rooms = [{ id: 40, name: 'Willow', capacity: 8 }, { id: 3, name: 'Cedar' }, { id: 41, name: 'Zelkova' }];
  const m = (id: string, roomId: number | null, place = '') => ({ id, name: id, roomId, place });
  it('lists every room by name with who is in it, the person first, and the others elsewhere', () => {
    const p = placesOf({ rooms, members: [m('Zoe', 40), m('me', 40), m('Anna', 40), m('Bo', null, 'Lobby'), m('Cy', 77)], selfId: 'me', meeting: id => id === 40, locked: new Set([41]), compare });
    expect(p.rooms.map(r => r.name)).toEqual(['Cedar', 'Willow', 'Zelkova']);
    expect(p.rooms[1].people.map(x => x.id)).toEqual(['me', 'Anna', 'Zoe']);
    expect(p.rooms[1]).toMatchObject({ meeting: true, locked: false, here: true });
    // Rooms have no limit: what a floor plan still says about one is not passed on.
    expect(p.rooms[1]).not.toHaveProperty('capacity');
    expect(p.rooms[2]).toMatchObject({ meeting: false, locked: true, here: false, people: [] });
    // Someone in an office of their own (an area that is no room to meet in) is listed with the others outside.
    expect(p.elsewhere.map(x => x.id)).toEqual(['Bo', 'Cy']);
    expect(p.total).toBe(5);
  });
});

describe('what is said aloud', () => {
  const scene = (room: Scene['room'], group: Scene['group'] = null, inRoom = 0): Scene => ({ room, group, inRoom });
  const board = { id: 40, name: 'Willow' }, loop = { id: 3, name: 'Cedar' };
  const anna = { id: 'a', name: 'Anna' }, bo = { id: 'b', name: 'Bo' }, cy = { id: 'c', name: 'Cy' }, di = { id: 'd', name: 'Di' };
  it('says nothing when the page has just opened, and nothing when nothing changed', () => {
    expect(announcements(null, scene(board, [anna], 1))).toEqual([]);
    expect(announcements(scene(board, [anna], 1), scene(board, [anna], 3))).toEqual([]);
  });
  it('says where the person arrived and how many are there, and when they left for the open floor', () => {
    expect(announcements(scene(null), scene(board, null, 2))).toEqual([{ kind: 'room', room: 'Willow', others: 2 }]);
    expect(announcements(scene(board), scene(loop))).toEqual([{ kind: 'room', room: 'Cedar', others: 0 }]);
    expect(announcements(scene(board), scene(null))).toEqual([{ kind: 'leftRoom', room: 'Willow' }]);
  });
  it('says who the person talks to, who joins, who leaves, and when it is over', () => {
    expect(announcements(scene(null), scene(null, [anna, bo]))).toEqual([{ kind: 'talking', names: ['Anna', 'Bo'] }]);
    expect(announcements(scene(null, [anna]), scene(null, [anna, bo]))).toEqual([{ kind: 'joined', name: 'Bo' }]);
    expect(announcements(scene(null, [anna, bo]), scene(null, [anna]))).toEqual([{ kind: 'left', name: 'Bo' }]);
    expect(announcements(scene(null, [anna]), scene(null))).toEqual([{ kind: 'alone' }]);
    // Two conversations became one: everyone once, not name by name.
    expect(announcements(scene(null, [anna]), scene(null, [anna, bo, cy, di]))).toEqual([{ kind: 'talking', names: ['Anna', 'Bo', 'Cy', 'Di'] }]);
    // Walking into a room and into a conversation at once says both.
    expect(announcements(scene(null), scene(board, [anna], 1))).toEqual([{ kind: 'room', room: 'Willow', others: 1 }, { kind: 'talking', names: ['Anna'] }]);
  });
  it('tells scenes apart by room and by who is in the conversation, not by how many stand in the room', () => {
    expect(sceneKey(scene(board, [anna, bo], 2))).toBe(sceneKey(scene(board, [bo, anna], 5)));
    expect(sceneKey(scene(board, [anna]))).not.toBe(sceneKey(scene(board, [bo])));
    expect(sceneKey(scene(board))).not.toBe(sceneKey(scene(board, [])));
  });
});

describe('the first visit', () => {
  it('takes the question about Teams to be open only inside Teams, for a member who has not answered', () => {
    const open = { inTeams: true, guest: false, teams: { available: true, connected: false, choice: 'unset' } };
    expect(teamsQuestion(open)).toBe(true);
    expect(teamsQuestion({ ...open, inTeams: false })).toBe(false);
    expect(teamsQuestion({ ...open, guest: true })).toBe(false);
    for (const teams of [{ available: false, connected: false, choice: 'unset' }, { available: true, connected: true, choice: 'on' }, { available: true, connected: false, choice: 'off' }]) expect(teamsQuestion({ ...open, teams })).toBe(false);
  });
  it('remembers who has seen it, per person, and survives what else may be in storage', () => {
    let list: string | null = null;
    expect(tourSeen(list, 'm1')).toBe(false);
    list = tourMark(list, 'm1'); list = tourMark(list, 'm2'); list = tourMark(list, 'm1');
    expect(tourSeen(list, 'm1')).toBe(true);
    expect(tourSeen(list, 'm2')).toBe(true);
    expect(tourSeen(list, 'm3')).toBe(false);
    expect(JSON.parse(list)).toEqual(['m2', 'm1']);
    for (const junk of ['not json', '{"a":1}', '[1,null]', '']) {
      expect(tourSeen(junk, 'm1')).toBe(false);
      expect(tourSeen(tourMark(junk, 'm1'), 'm1')).toBe(true);
    }
    // The list does not grow for ever on a shared computer.
    for (let i = 0; i < 100; i++) list = tourMark(list, `x${i}`);
    expect(JSON.parse(list)).toHaveLength(30);
  });
});

describe('the banner about the connection', () => {
  it('says nothing while all is well, and why while it is not', () => {
    expect(connectionBanner({ phase: 'live', restarting: true, online: false })).toBeNull();
    expect(connectionBanner({ phase: 'reconnecting', restarting: false, online: true })).toBe('banner.reconnecting');
    expect(connectionBanner({ phase: 'reconnecting', restarting: true, online: true })).toBe('banner.restarting');
    // The device itself has no connection: that is the news, whatever the office said before.
    expect(connectionBanner({ phase: 'reconnecting', restarting: true, online: false })).toBe('banner.offline');
  });
});

describe('the people list while people walk', () => {
  type Walker = Person & { x: number };
  const walker = (id: string, more: Partial<Walker> = {}): Walker => ({ ...person(id), x: 0, ...more });
  const opts = { query: '', areas: [], label: () => 'Team', compare: (a: string, b: string) => a.localeCompare(b), presence: { present: 'In', absent: 'Out' } };

  it('is not sorted again for a step: what decides the order stays the same, and the lines carry the records of now', () => {
    const before = [walker('Bo'), walker('Ada'), walker('Cy', { online: false })];
    const list = sections(before, opts);
    const after = [walker('Bo', { x: 5 }), before[1], before[2]];
    expect(sectionsKey(after, '')).toBe(sectionsKey(before, ''));
    const now = sectionsNow(list, id => after.find(m => m.id === id));
    expect(now).toEqual(sections(after, opts));
    // Whoever did not change is the same object as before, so their line is left alone.
    expect(now[0].people[0]).toBe(before[1]);
    expect(now[0].people[1]).toBe(after[0]);
    expect(now[0].people[1].x).toBe(5);
  });
  it('is sorted again when someone comes, goes, is renamed, changes role or desk, or comes online', () => {
    const base = [walker('Ada'), walker('Bo')], key = sectionsKey(base, '');
    for (const changed of [
      [...base, walker('Cy')], [base[0]], [walker('Ada', { name: 'Zed' }), base[1]], [walker('Ada', { role: 'guest' }), base[1]],
      [walker('Ada', { deskId: 4 }), base[1]], [walker('Ada', { online: false }), base[1]], [walker('Ada', { waiting: true }), base[1]],
    ]) expect(sectionsKey(changed, '')).not.toBe(key);
  });
  it('follows the status text only while something is searched for, which looks at it', () => {
    const a = [walker('Ada', { statusText: 'lunch' })], b = [walker('Ada', { statusText: 'back' })];
    expect(sectionsKey(a, '')).toBe(sectionsKey(b, ''));
    expect(sectionsKey(a, 'lu')).not.toBe(sectionsKey(b, 'lu'));
  });
  it('does not mix up two people whose names and ids could run into each other', () => {
    expect(sectionsKey([walker('a', { name: 'b' }), walker('c')], '')).not.toBe(sectionsKey([walker('a'), walker('b', { name: 'c' })], ''));
  });
  it('leaves out someone who is gone, should the list be asked for with records that no longer have them', () => {
    const list = sections([walker('Ada'), walker('Bo')], opts);
    expect(sectionsNow(list, id => (id === 'Ada' ? walker('Ada') : undefined))[0].people.map(p => p.id)).toEqual(['Ada']);
  });
});
