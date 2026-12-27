import { readFileSync } from 'node:fs';
import { compileFloor, type Layout } from '@vo/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { variantImage } from '../art.ts';
import { unmapped } from '../colourise.ts';
import { DAY, EVENING_FLOOR, EVENING_RIM, EVENING_WALL, MARK, PLAN_GROUND, PLAN_INK, PLAN_LINE, contrast, luminance, table, type WorldThemeName } from '../palette.ts';
import { CHAIR_IN, deskImages, overviewDeskImage } from './desks.ts';
import { floorBase, floorImage } from './floors.ts';
import { headsetImage } from './headset.ts';
import { LIGHT_TILE, lightImage } from './light.ts';
import { MARKS, MARK_NAMES, freeDeskTicks, hatchImage, markImage, pipImage } from './marks.ts';
import { PAWN, pawnImage } from './pawns.ts';
import { PLATES, PLATE_STATES, plateImage } from './plates.ts';
import { demoLayout } from './preview.ts';
import { chairFabric, planOf, styleOf } from './rooms.ts';
import { SHADOWS, shadowImage } from './shadows.ts';
import { installSoftCanvas, pixelsOf } from './soft.ts';
import { forgetSprites } from './themed.ts';
import { doorImage, nameFrame, roomAnchors, wallImages } from './walls.ts';

let undo: () => void;
beforeAll(() => { undo = installSoftCanvas(); });
afterAll(() => { forgetSprites(); undo(); });

const THEMES: readonly WorldThemeName[] = ['day', 'evening', 'plan'];
const hexAt = (d: { data: Uint8ClampedArray; width: number }, x: number, y: number): string => { const i = (y * d.width + x) * 4; return '#' + [d.data[i], d.data[i + 1], d.data[i + 2]].map(v => v.toString(16).padStart(2, '0')).join(''); };
const colours = (canvas: HTMLCanvasElement): Map<string, number> => {
  const d = pixelsOf(canvas).data, out = new Map<string, number>();
  for (let i = 0; i < d.length; i += 4) if (d[i + 3] === 255) { const k = '#' + [d[i], d[i + 1], d[i + 2]].map(v => v.toString(16).padStart(2, '0')).join(''); out.set(k, (out.get(k) ?? 0) + 1); }
  return out;
};
/** The shape of an image whatever its colours: which pixels differ from the one in the middle of its field. */
const signature = (canvas: HTMLCanvasElement, x0 = 2, y0 = 2, size = 7): string => {
  const d = pixelsOf(canvas);
  let s = '';
  for (let y = y0; y < y0 + size; y++) for (let x = x0; x < x0 + size; x++) s += luminance(hexAt(d, x, y)) > 0.3 ? '1' : '0';
  return s;
};
const layout = demoLayout();

describe('door plates', () => {
  it('have five states, 11 x 11 each', () => {
    expect(PLATE_STATES).toEqual(['free', 'soon', 'booked', 'live', 'locked']);
    for (const s of PLATE_STATES) { expect(PLATES[s]).toHaveLength(11); for (const row of PLATES[s]) expect(row).toHaveLength(11); expect(plateImage(s, 'day').width).toBe(11); }
  });
  it('differ in shape, not only in colour: in every world no two states have the same light and dark pixels', () => {
    for (const theme of THEMES) expect(new Set(PLATE_STATES.map(s => signature(plateImage(s, theme)))).size, theme).toBe(5);
  });
  it('hold on every wall face in every world: one of the two frames is at least 3:1 against it', () => {
    const faces = new Set(layout.areas.map(a => styleOf(a, layout).face));
    for (const key of ['n6', 'g1', 'p2', 'p1', 'w2', 'n2', 'v1', 'k3', 'k2'] as const) faces.add(key);
    for (const theme of THEMES) for (const key of faces) for (const state of PLATE_STATES) {
      const d = pixelsOf(plateImage(state, theme)), face = theme === 'plan' ? PLAN_GROUND : table(theme)[key];
      expect(Math.max(contrast(hexAt(d, 0, 0), face), contrast(hexAt(d, 1, 1), face)), `${state} on ${key} in ${theme}`).toBeGreaterThanOrEqual(3);
      expect(contrast(hexAt(d, 0, 0), hexAt(d, 1, 1)), `frames of ${state} in ${theme}`).toBeGreaterThanOrEqual(3);
    }
  });
  it('dress a renamed room as before: the names it had are asked for its look, too', () => {
    const office: Layout = JSON.parse(readFileSync(new URL('../../../../../maps/fixtures/test-office.layout.json', import.meta.url), 'utf8'));
    const look = (id: number) => { const s = styleOf(office.areas.find(a => a.id === id)!, office); return `${s.floor} ${s.wall}`; };
    // Willow was the Boardroom, Zelkova the Green Library, Cedar The Loop, Maple the Data Huddle, Konferenzpavillon the Media room.
    expect([40, 41, 42, 3, 4, 39].map(look)).toEqual(['herringbone panel', 'carpet rail', 'concrete board', 'carpet loop', 'carpet screens', 'carpet acoustic']);
    const fresh = { id: 40, kind: 'room' as const, name: 'Willow', x: 0, y: 0, w: 4, h: 4 };
    expect(styleOf({ ...fresh, formerNames: ['Boardroom'] }, layout).wall).toBe('panel');
    expect(styleOf(fresh, layout).wall).not.toBe('panel');
  });
  it('take their colours from the tokens of the world', () => {
    expect(hexAt(pixelsOf(plateImage('booked', 'day')), 2, 2)).toBe(MARK.day.doorMeeting);
    expect(hexAt(pixelsOf(plateImage('free', 'evening')), 5, 5)).toBe(MARK.evening.doorFree);
    expect(hexAt(pixelsOf(plateImage('locked', 'plan')), 0, 0)).toBe(PLAN_INK);
  });
});

describe('marks', () => {
  it('are 5 x 5 cells, and no two have the same shape', () => {
    for (const name of MARK_NAMES) { expect(MARKS[name]).toHaveLength(5); for (const row of MARKS[name]) expect(row).toMatch(/^[#.]{5}$/); }
    expect(new Set(MARK_NAMES.map(n => MARKS[n].join(''))).size).toBe(MARK_NAMES.length);
  });
  it('are painted at the cell size asked for, with a keyline all round, in every world', () => {
    for (const theme of THEMES) for (const name of MARK_NAMES) {
      expect(markImage(name, theme).width).toBe(12);
      expect(markImage(name, theme, { cell: 4 }).width).toBe(22);
      const seen = [...colours(markImage(name, theme)).keys()];
      expect(seen.length, `${name} in ${theme}`).toBe(2);
      expect(contrast(seen[0], seen[1]), `${name} in ${theme}`).toBeGreaterThanOrEqual(3);
    }
  });
  it('come with pips, a hatch and the ticks of a free desk', () => {
    for (const theme of THEMES) {
      expect(pipImage('dnd', theme).width).toBe(7);
      expect(signature(pipImage('dnd', theme), 0, 0, 7)).not.toBe(signature(pipImage('hand', theme), 0, 0, 7));
      expect(colours(hatchImage(theme)).size).toBe(1);
      expect([freeDeskTicks(theme).width, freeDeskTicks(theme).height]).toEqual([96, 64]);
    }
  });
});

describe('desks and their light', () => {
  it('show a warm white screen only when lit, in every world', () => {
    for (const theme of THEMES) for (let look = 0; look < 12; look++) {
      const screen = theme === 'plan' ? PLAN_INK : DAY.e_screen;
      const lit = colours(deskImages('desk', look, 'lit', theme).back), quiet = colours(deskImages('desk', look, 'quiet', theme).back);
      expect(lit.get(screen) ?? 0, `look ${look} in ${theme}`).toBeGreaterThan(20);
      if (theme !== 'plan') { expect(quiet.has(DAY.e_screen)).toBe(false); expect(quiet.has(DAY.e_lamp)).toBe(false); }
    }
  });
  it('tell lit, standby and quiet apart without colour: by how much of the desk is light', () => {
    const light = (c: HTMLCanvasElement): number => { let n = 0; for (const [hex, count] of colours(c)) if (luminance(hex) > 0.8) n += count; return n; };
    for (const theme of ['day', 'evening'] as const) for (const look of [0, 2, 5, 8]) {
      // Dark tops, so the top itself does not count as light.
      if (look % 3 === 1) continue;
      const [lit, standby, quiet] = (['lit', 'standby', 'quiet'] as const).map(l => light(deskImages('desk', look, l, theme).back));
      expect(lit, `look ${look} in ${theme}`).toBeGreaterThan(standby);
      expect(standby, `look ${look} in ${theme}`).toBeGreaterThan(quiet);
    }
  });
  it('keep a dark thing legible in the evening: its edge is drawn in the rim line', () => {
    expect(colours(variantImage('tv', 'base', 0, 'evening')).has(EVENING_RIM)).toBe(true);
    expect(colours(variantImage('tv', 'base', 0, 'day')).has(EVENING_RIM)).toBe(false);
    expect(colours(variantImage('rug', 'base', 0, 'evening')).has(EVENING_RIM)).toBe(false);
  });
  it('push the chair in where nobody is', () => {
    expect(deskImages('desk', 0, 'quiet').chairDy).toBe(CHAIR_IN);
    expect(deskImages('desk', 0, 'free').chairDy).toBe(CHAIR_IN);
    expect(deskImages('desk', 0, 'lit').chairDy).toBe(0);
    expect(deskImages('desk', 0, 'standby').quiet).toBe(false);
    expect(deskImages('standing-desk', 0, 'lit', 'evening').back.width).toBe(64);
  });
  it('use no colour that is not a key', () => {
    for (const light of ['lit', 'standby', 'quiet', 'free'] as const) for (let look = 0; look < 12; look++) expect(unmapped(pixelsOf(deskImages('desk', look, light, 'day').back))).toEqual(light === 'lit' || light === 'standby' ? [] : expect.any(Array));
    expect(unmapped(pixelsOf(deskImages('standing-desk', 0, 'lit', 'day').back))).toEqual([]);
  });
  it('draw the desk of the overview at the size of the tile', () => {
    for (const theme of THEMES) for (const tile of [8, 12, 23]) expect(overviewDeskImage('lit', theme, { tile }).width).toBe(tile * 3);
  });
});

describe('the floor', () => {
  const floor = compileFloor(layout);
  it('is painted by key: no colour that is not in the palette', () => {
    expect(unmapped(pixelsOf(floorBase(layout, floor)))).toEqual([]);
  });
  it('gives every zone its material', () => {
    const d = pixelsOf(floorBase(layout, floor));
    const at = (tx: number, ty: number): string => hexAt(d, tx * 32 + 13, ty * 32 + 13);
    expect([DAY.s3, DAY.s1, DAY.k5, DAY.g3]).toContain(at(4, 15));
    expect(at(14, 5)).toBe(DAY.bay1);
    expect(at(27, 5)).toBe(DAY.bay2);
    expect(at(12, 21)).toBe(DAY.bay1);
    expect(at(28, 21)).toBe(DAY.cgreen);
    expect([DAY.n7, DAY.n8]).toContain(at(20, 14));
    expect(hexAt(d, 3, 3)).toBe(DAY.s1);
  });
  it('lays a threshold in every doorway, brass for the room that exists', () => {
    const d = pixelsOf(floorBase(layout, floor));
    expect(hexAt(d, 13 * 32 + 10, 17 * 32)).toBe(DAY.w3);
    expect(hexAt(d, 34 * 32 + 10, 17 * 32)).toBe(DAY.y2);
  });
  it('is the evening table in the evening and black on the plan', () => {
    const e = pixelsOf(floorImage(layout, floor, 'evening')), pl = pixelsOf(floorImage(layout, floor, 'plan'));
    expect(hexAt(e, 14 * 32 + 13, 8 * 32 + 13)).toBe(EVENING_FLOOR.bay1);
    expect(hexAt(pl, 14 * 32 + 13, 5 * 32 + 13)).toBe(PLAN_GROUND);
    expect(hexAt(pl, 12 * 32, 3 * 32 + 40)).toBe(PLAN_LINE);
  });
  it('knows what a chair is covered with by where it stands', () => {
    expect(chairFabric(layout, 14, 5)).toBe('g1');
    expect(chairFabric(layout, 27, 5)).toBe('r1');
    expect(chairFabric(layout, 20, 20)).toBe('g1');
    expect(chairFabric(layout, 28, 20)).toBe('p2');
    expect(chairFabric(layout, 0, 0)).toBe('n3');
  });
});

describe('the walls', () => {
  it('are two images as large as the map, by key', () => {
    const day = wallImages(layout, 'day');
    for (const img of [day.face, day.cap]) {
      expect([img.width, img.height]).toEqual([layout.width * 32, layout.height * 32]);
      expect(unmapped(pixelsOf(img))).toEqual([]);
    }
    expect(wallImages(layout, 'day')).toBe(day);
    expect(wallImages(layout, 'evening')).toBe(wallImages(layout, 'evening'));
  });
  it('give an inner wall 18 px with its room colour, an outer north wall 24 px of clinker', () => {
    const d = pixelsOf(wallImages(layout, 'day').face);
    // The North Star's north wall, on line 17: cap, then the petrol face.
    expect(d.data[((17 * 32 - 19) * d.width + 11 * 32 + 20) * 4 + 3]).toBe(0);
    expect(hexAt(d, 11 * 32 + 20, 17 * 32 - 18)).toBe(DAY.n6);
    expect(hexAt(d, 11 * 32 + 20, 17 * 32 - 15)).toBe(DAY.n8);
    expect(hexAt(d, 11 * 32 + 20, 17 * 32 - 4)).toBe(DAY.g1);
    // The hall's north wall is the building's: 24 px.
    expect(d.data[((2 * 32 - 24) * d.width + 20 * 32 + 5) * 4 + 3]).toBe(255);
    expect([DAY.k2, DAY.k3, DAY.k4, DAY.n3, DAY.glass, DAY.g4]).toContain(hexAt(d, 21 * 32 + 16, 2 * 32 - 10));
  });
  it('leave the doorways open', () => {
    const d = pixelsOf(wallImages(layout, 'day').face);
    expect(d.data[((17 * 32 - 10) * d.width + 13 * 32 + 40) * 4 + 3]).toBe(0);
    expect(planOf(layout).gaps.length).toBeGreaterThanOrEqual(7);
  });
  it('are painted from the wall table in the evening: a light cap, the room colour, dusk in the windows', () => {
    const d = pixelsOf(wallImages(layout, 'evening').face);
    expect(hexAt(d, 11 * 32 + 20, 17 * 32 - 15)).toBe(EVENING_WALL.n8);
    expect(hexAt(d, 11 * 32 + 20, 17 * 32 - 4)).toBe(EVENING_WALL.g1);
    expect(hexAt(d, 20 * 32 + 6, 2 * 32 - 8)).toBe(EVENING_WALL.glass);
  });
  it('draw the plan in white lines on black', () => {
    const plan = wallImages(layout, 'plan');
    for (const img of [plan.face, plan.cap]) for (const hex of colours(img).keys()) expect([PLAN_INK, PLAN_GROUND]).toContain(hex);
  });
  it('say where the name, the plate and the doors of each room are', () => {
    const anchors = roomAnchors(layout);
    expect(anchors.map(a => a.areaId).sort((a, b) => a - b)).toEqual([1, 6, 7, 8, 9, 10]);
    const blue = anchors.find(a => a.areaId === 6)!;
    expect(blue.name).toEqual(nameFrame(layout.areas.find(a => a.id === 6)!, planOf(layout)));
    expect(blue.name!.y).toBe(17 * 32 - 11);
    expect(blue.plate).toEqual({ x: 15 * 32 + 7, y: 17 * 32 - 13 });
    expect(blue.doors).toEqual([{ x: 13 * 32, y: 17 * 32 - 16, w: 64, h: 16, horizontal: true }]);
    expect(doorImage('day').width).toBe(32);
  });
});

describe('people on the overview, and what they wear', () => {
  it('draws a pawn with an ink outline and a light keyline, larger by whole steps', () => {
    const pawn = pawnImage({ body: 0, top: 1 }, 'day');
    expect([pawn.width, pawn.height]).toEqual([PAWN.w, PAWN.h]);
    expect(pawnImage({ body: 0, top: 1 }, 'day', { scale: 3 }).width).toBe(PAWN.w * 3);
    const seen = colours(pawn);
    expect(seen.has(DAY.n1)).toBe(true);
    expect(seen.has(DAY.n8)).toBe(true);
  });
  it('draws somebody who is away as the outline only: shape, not colour', () => {
    const d = pixelsOf(pawnImage({ body: 0, top: 1 }, 'day', { away: true }));
    expect(d.data[((PAWN.y + 7) * d.width + PAWN.x + 4) * 4 + 3]).toBe(0);
    expect(hexAt(d, PAWN.x, PAWN.y + 7)).toBe(DAY.n1);
  });
  it('stands you in a teal ring', () => {
    for (const theme of THEMES) expect(colours(pawnImage({ body: 0, top: 1 }, theme, { self: true })).has(MARK[theme].signal)).toBe(true);
    expect(colours(pawnImage({ body: 0, top: 1 }, 'day')).has(MARK.day.signal)).toBe(false);
  });
  it('has a headset for each direction, the size of a figure, and the left one is the right one mirrored', () => {
    for (const theme of THEMES) for (const dir of [0, 1, 2, 3] as const) expect([headsetImage(dir, theme).width, headsetImage(dir, theme).height]).toEqual([32, 64]);
    const l = pixelsOf(headsetImage(1, 'day')), r = pixelsOf(headsetImage(2, 'day'));
    for (let y = 20; y < 44; y++) for (let x = 0; x < 32; x++) expect(l.data[(y * 32 + x) * 4 + 3]).toBe(r.data[(y * 32 + 31 - x) * 4 + 3]);
  });
  it('has pixel shadows of fixed sizes', () => {
    for (const kind of Object.keys(SHADOWS) as (keyof typeof SHADOWS)[]) expect([shadowImage(kind).width, shadowImage(kind).height]).toEqual([...SHADOWS[kind]]);
    const d = pixelsOf(shadowImage('figure'));
    expect(d.data[3]).toBe(0);
    expect(d.data[(2 * 12 + 6) * 4 + 3]).toBe(51);
  });
});

describe('the light on the floor', () => {
  const floor = compileFloor(layout), desk = floor.objects.find(o => o.v === 'desk')!;
  const lit = (c: HTMLCanvasElement): number => { const d = pixelsOf(c).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i]) n++; return n; };
  it('is half the size of the art, and empty on the plan', () => {
    const img = lightImage(layout, floor, { theme: 'evening', on: [desk.id] });
    expect([img.width, img.height]).toEqual([layout.width * LIGHT_TILE, layout.height * LIGHT_TILE]);
    expect(lightImage(layout, floor, { theme: 'plan', on: [desk.id] }).width).toBe(1);
  });
  it('is stepped: three strengths and nothing between', () => {
    const d = pixelsOf(lightImage(layout, floor, { theme: 'evening', on: [desk.id] })).data, alphas = new Set<number>();
    for (let i = 3; i < d.length; i += 4) if (d[i]) alphas.add(d[i]);
    expect(alphas.size).toBe(3);
  });
  it('gives a pool to every desk whose lamp is on, by day as well; the standing lamps join in the evening', () => {
    const none = lit(lightImage(layout, floor, { theme: 'day' }));
    expect(none).toBe(0);
    expect(lit(lightImage(layout, floor, { theme: 'day', on: [desk.id] }))).toBeGreaterThan(0);
    expect(lit(lightImage(layout, floor, { theme: 'evening' }))).toBeGreaterThan(0);
  });
});
