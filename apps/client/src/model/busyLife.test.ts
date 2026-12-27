/**
 * The life of the office on the page without the page (round two): the words of its ticker lines in
 * both languages, the levels of the thermometers and the sprint board, the coffee machine's sound
 * gap, and where its things stand in the floor plan (the plan's own, else by role, else by what stands there).
 */
import { describe, expect, it } from 'vitest';
import { TILE, compileFloor, placeBeetles, type BusyLine, type Layout } from '@vo/shared';
import layoutJson from '../../../../maps/fixtures/test-office.layout.json';
import { translate } from '../i18n/index.ts';
import { SoundGate, itemKind, lineText, okrLevel, sprintLevel } from './busy.ts';
import { resolveLifeSites, resolveSites } from './busySites.ts';

const line = (kind: string, params: Record<string, string | number>, more: Partial<BusyLine> = {}): BusyLine => ({ id: kind, kind, icon: 'darts', feature: 'darts', at: 0, params, text: 'fallback', ...more });
const de = (l: BusyLine) => lineText(l, (k, p) => translate('de', k, p));
const en = (l: BusyLine) => lineText(l, (k, p) => translate('en', k, p));

describe('the words of the life of the office', () => {
  it('follow the templates in both languages', () => {
    expect(de(line('darts', {}))).toBe('Darts: ein Spiel wurde eingetragen');
    expect(en(line('foosball', { score: '10:6' }))).toBe('Foosball: a match ended 10:6');
    expect(de(line('foosball', { score: '' }))).toBe('Kicker: ein Spiel wurde eingetragen');
    expect(de(line('event', { title: 'Sommerfest', date: '' }))).toBe('Neues Event: Sommerfest');
    expect(en(line('event', { title: 'Summer party', date: '2027-07-02T16:00:00Z' }))).toMatch(/^New event: Summer party on .+/);
    expect(de(line('okr', { kr: 'ARR verdoppeln' }))).toBe('Key Result erreicht: ARR verdoppeln');
    expect(de(line('bugFixed', { title: 'Login hakt' }))).toBe('Bug behoben: Login hakt');
    expect(en(line('sprintHalf', { name: 'Sprint 12' }))).toBe('Sprint Sprint 12: halfway there');
    expect(de(line('sprintDone', { name: 'Dezember' }))).toBe('Sprint Dezember ist fertig');
    expect(de(line('streak', { days: 1 }))).toBe('Die Teampflanze ist gewachsen: 1 Tag in Folge');
    expect(en(line('streak', { days: 12 }))).toBe('The team plant grew: 12 days in a row');
    expect(de(line('welcome', { name: 'Bo' }))).toBe('Willkommen im Team, Bo');
    // The birthday line of the brief, word for word, never with a year or an age.
    expect(de(line('birthday', { name: 'Ada' }))).toBe('Heute hat Ada Geburtstag 🎂');
    expect(en(line('birthday', { name: 'Ada' }))).toBe("It's Ada's birthday today 🎂");
  });
  it('name the kind of every feed on its card', () => {
    for (const feed of ['darts', 'foosball', 'events', 'okr', 'bugs', 'sprints', 'tasks', 'people'] as const) expect(translate('de', itemKind({ id: 'x', conn: 'c', feed, title: 't', at: '' }))).not.toMatch(/^busy\./);
    expect(translate('de', 'busy.card.birthday')).toBe('Hat heute Geburtstag');
  });
});

describe('levels', () => {
  it('a thermometer shows its progress in tenths, never below 0 or above 10', () => {
    expect([0, 4, 5, 44, 96, 100, 140, -3].map(okrLevel)).toEqual([0, 0, 1, 4, 10, 10, 10, 0]);
  });
  it('the sprint board in quarters, rounded down, like the server', () => {
    expect([[0, 0], [1, 4], [2, 4], [5, 7], [7, 7], [3, 10]].map(([d, t]) => sprintLevel(d, t))).toEqual([0, 25, 50, 50, 100, 25]);
  });
});

describe('the coffee machine', () => {
  it('breathes at most every ten minutes, and only where the person switched sounds on', () => {
    const gate = new SoundGate(), o = (now: number) => ({ now, lineAt: now, on: true, visible: true, quiet: false });
    expect(gate.allowed('coffee', { ...o(0), on: false })).toBe(false);
    expect(gate.allowed('coffee', o(0))).toBe(true);
    expect(gate.allowed('coffee', o(300_000))).toBe(false);
    expect(gate.allowed('coffee', o(600_000))).toBe(true);
    // A dart within ten seconds of another busy sound waits.
    expect(gate.allowed('thud', o(605_000))).toBe(false);
    expect(gate.allowed('thud', o(611_000))).toBe(true);
  });
});

describe('where the life of the office stands', () => {
  const layout = layoutJson as unknown as Layout, floor = compileFloor(layout);
  const at = (v: string) => layout.objects!.filter(o => o.v === v).map(o => ({ x: o.x, y: o.y }));
  it('follows the Gather office, which places every thing itself; the furniture draws their rest', () => {
    const l = resolveSites(layout, floor).life;
    expect(l.dartboard).toMatchObject({ ...at('dartboard')[0], drawn: true });
    expect(l.scoreboard).toMatchObject({ ...at('scoreboard')[0], drawn: true });
    expect(l.eventBoard).toMatchObject({ ...at('event-board')[0], drawn: true });
    // The sprint board on the Street's wall, for everyone.
    expect(l.sprint).toMatchObject({ ...at('sprint-board')[0], drawn: true, areaId: layout.areas.find(a => a.role === 'hallway')!.id });
    expect(l.okr.map(o => ({ x: o.x, y: o.y }))).toEqual(at('okr-thermometer').slice(0, 3));
    expect(l.foosball).toMatchObject(at('foosball')[0]);
    // The kitchen by its role, its coffee bar in it.
    const kitchen = layout.areas.find(a => a.id === l.kitchenId)!;
    expect(kitchen.role).toBe('kitchen');
    expect(at('coffee').some(c => c.x === l.coffee?.x && c.y === l.coffee?.y)).toBe(true);
    expect(l.plant).not.toBeNull();
    expect(l.bugCorner).not.toBeNull();
    // Every desk area has a place for beetles, balloons and a cake, inside it.
    const desks = layout.areas.filter(a => a.kind === 'desk');
    expect(l.desks.size).toBe(desks.length);
    for (const a of desks) { const d = l.desks.get(a.id)!; expect(d.x >= a.x * TILE && d.x <= (a.x + a.w) * TILE && d.y >= a.y * TILE && d.y <= (a.y + a.h) * TILE, `desk ${a.id}`).toBe(true); }
  });
  it('without roles and without the things of the plan: games by the dartboard, kitchen by the coffee bar, the rest by the north walls', () => {
    const life = new Set(['scoreboard', 'event-board', 'okr-thermometer', 'sprint-board']);
    const bare: Layout = { ...layout, areas: layout.areas.map(({ role: _r, ...a }) => a), objects: layout.objects!.filter(o => !life.has(o.v)) };
    const { sites, life: l } = resolveSites(bare, compileFloor(bare));
    expect(l.kitchenId).not.toBeNull();
    for (const s of [l.scoreboard, l.eventBoard, l.sprint, l.plant]) expect(s).toMatchObject({ drawn: false });
    expect(l.okr).toHaveLength(3);
    // No two things on one tile, and none on a tile the first round took.
    const tiles = new Set<string>();
    const put = (x: number, y: number, w: number) => { for (let i = 0; i < w; i++) { const k = `${x + i},${y}`; expect(tiles.has(k), k).toBe(false); tiles.add(k); } };
    for (const s of Object.values(sites)) if (s && !s.px && !s.fromLayout) put(s.x, s.y, 1);
    for (const s of [l.scoreboard, l.eventBoard, l.sprint, l.plant, ...l.okr]) if (s) put(s.x, s.y, s.w);
  });
  it('a sprint board the plan put in a room goes on the hallway\'s wall, on no furniture', () => {
    const inRoom: Layout = { ...layout, objects: [...layout.objects!.filter(o => o.v !== 'sprint-board'), { id: 9003, v: 'sprint-board', x: 58, y: 16 }] };
    const floor2 = compileFloor(inRoom), l = resolveLifeSites(inRoom, floor2);
    const hall = inRoom.areas.find(a => a.role === 'hallway')!;
    expect(l.sprint).toMatchObject({ drawn: false, areaId: hall.id });
    for (const o of inRoom.objects!) expect(o.y === l.sprint!.y && o.x >= l.sprint!.x && o.x < l.sprint!.x + 2, `${o.v} at ${o.x},${o.y}`).toBe(false);
  });
  it('takes the things of the plan wherever it puts them', () => {
    const placed: Layout = { ...layout, objects: [...layout.objects!.filter(o => o.v !== 'okr-thermometer' && o.v !== 'sprint-board'), { id: 9001, v: 'sprint-board', x: 20, y: 22 }, { id: 9002, v: 'okr-thermometer', x: 22, y: 22 }] };
    const l = resolveLifeSites(placed, compileFloor(placed));
    expect(l.sprint).toMatchObject({ x: 20, y: 22 });
    expect(l.okr[0]).toMatchObject({ x: 22, y: 22 });
    expect(l.okr).toHaveLength(3);
  });
});

describe('beetles', () => {
  it('crawl at the assignee\'s desk, two at most there, the rest in the corner; eight in all', () => {
    const bugs = Array.from({ length: 11 }, (_, i) => ({ id: `b${i}`, memberId: i < 3 ? 'ada' : i === 3 ? 'nodesk' : undefined }));
    const { shown, more } = placeBeetles(bugs, m => (m === 'ada' ? 11 : null));
    expect(shown.map(s => s.desk)).toEqual([11, 11, null, null, null, null, null, null]);
    expect(more).toBe(3);
  });
});
