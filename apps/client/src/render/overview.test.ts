import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { compileFloor, type Layout } from '@vo/shared';
import layoutJson from '../../../../maps/fixtures/test-office.layout.json';
import { DAY } from './palette.ts';
import { LOD_LOOK, OVERVIEW_SLACK, PLAN_PAD, lodAt, paintPlan, planFace, planGround, planModel, planSize, type PlanCanvas, type PlanModel, type PlanPiece, type PlanState } from './overview.ts';
import { pieceImage, pieceLight } from './pieces.ts';
import { deskImages } from './world/desks.ts';
import { installSoftCanvas, pixelsOf } from './world/soft.ts';
import { shrunk } from './world/sprite.ts';
import { forgetSprites } from './world/themed.ts';

// The furniture of the plan is the sprites of the detail level: they are painted on the canvas of soft.ts.
let undo: () => void;
beforeAll(() => { undo = installSoftCanvas(); });
afterAll(() => { forgetSprites(); undo(); });

describe('the level of detail', () => {
  it('is the overview below 24 px a tile, near below 64, close from there', () => {
    expect(lodAt(23.9, 10)).toBe('overview');
    expect(lodAt(24, 10)).toBe('near');
    expect(lodAt(63.9, 10)).toBe('near');
    expect(lodAt(64, 10)).toBe('close');
  });
  it('is the overview at the zoom at which the office fits, however large its tiles are there', () => {
    expect(lodAt(40, 40)).toBe('overview');
    expect(lodAt(40 * OVERVIEW_SLACK, 40)).toBe('overview');
    expect(lodAt(48, 40)).toBe('near');
  });
  it('shows the plan or the detailed world, never both', () => {
    for (const look of Object.values(LOD_LOOK)) expect(look.plan).toBe(!look.detail);
    expect(LOD_LOOK.overview).toMatchObject({ plan: true, tags: 'own', roomWord: true, bookingLine: false });
    expect(LOD_LOOK.near.tags).toBe('all');
    expect(LOD_LOOK.close.deskNames).toBe('always');
  });
});

type Op = { x: number; y: number; w: number; h: number; fill: string; alpha: number; img?: HTMLCanvasElement };
/** A canvas that only writes down what is painted on it. An image is written down with the fill `image`. */
function recorder(): PlanCanvas & { rects: Op[] } {
  const rects: Op[] = [];
  const c = {
    fillStyle: '' as string | CanvasGradient | CanvasPattern, globalAlpha: 1, rects,
    fillRect(x: number, y: number, w: number, h: number) { rects.push({ x, y, w, h, fill: String(c.fillStyle), alpha: c.globalAlpha }); },
    clearRect() { rects.length = 0; },
    drawImage(img: HTMLCanvasElement, x: number, y: number) { rects.push({ x, y, w: img.width, h: img.height, fill: 'image', alpha: c.globalAlpha, img }); },
  };
  return c;
}
/** A desk of the detail level in the plan of the tests: the desk area `desk`, the placed object `id`. */
const deskPiece = (id: number, desk: number, x: number, y: number): PlanPiece => ({ id, v: 'desk', x, y, w: 3, h: 1, layer: 'base', kind: 'desk', desk, tucks: false, top: y * 32 - 28, z: (y + 1) * 32 - 6 });
const model: PlanModel = {
  w: 20, h: 12,
  zones: [{ id: 1, x: 0, y: 0, w: 20, h: 12, floor: 'fo2', room: false, flag: null }, { id: 2, x: 12, y: 0, w: 8, h: 6, floor: 's3', room: true, flag: 'g1' }, { id: 3, x: 12, y: 6, w: 8, h: 6, floor: 's3', room: true, flag: 'p2' }],
  wallsH: [{ x: 0, y: 0, len: 20, outer: true }, { x: 12, y: 6, len: 8, outer: false }], wallsV: [{ x: 0, y: 0, len: 12, outer: true }, { x: 12, y: 0, len: 12, outer: false }],
  desks: [{ id: 10, x: 2, y: 2, w: 2, h: 1, floor: 'bay1' }, { id: 11, x: 6, y: 2, w: 2, h: 1, floor: 'bay1' }],
  tables: [{ x: 14, y: 2, w: 4, h: 2 }],
  pieces: [deskPiece(100, 10, 2, 2), deskPiece(101, 11, 6, 2)],
};
const state = (over: Partial<PlanState> = {}): PlanState => ({ lights: new Map(), veil: 0, picker: null, ...over });
const paint = (theme: 'day' | 'evening' | 'plan', s: PlanState, T = 12, u = 1) => { const c = recorder(); paintPlan(c, model, T, u, theme, s); return c.rects; };
const inside = (r: { x: number; y: number; w: number; h: number }, tx: number, ty: number, tw: number, th: number, T = 12): boolean =>
  r.x >= (tx + PLAN_PAD) * T && r.y >= (ty + PLAN_PAD) * T && r.x + r.w <= (tx + tw + PLAN_PAD) * T && r.y + r.h <= (ty + th + PLAN_PAD) * T;

describe('the plan of the overview', () => {
  it('is as large as the office with room for the outer walls', () => {
    expect(planSize(model, 12)).toEqual({ w: 22 * 12, h: 14 * 12 });
  });
  it('paints on whole px and never outside its canvas', () => {
    for (const theme of ['day', 'evening', 'plan'] as const) {
      for (const r of paint(theme, state({ lights: new Map([[10, 'lit']]), veil: 1, picker: new Map([[2, 'free'], [3, 'taken']]) }), 13, 2)) {
        expect(Number.isInteger(r.x) && Number.isInteger(r.y) && Number.isInteger(r.w) && Number.isInteger(r.h)).toBe(true);
        expect(r.w).toBeGreaterThan(0); expect(r.h).toBeGreaterThan(0);
      }
    }
  });
  it('paints the desk of someone who is here last, as the detail level draws a lit desk, and a desk nobody is at as a quiet one', () => {
    const rects = paint('day', state({ lights: new Map([[10, 'lit']]) }));
    const last = rects[rects.length - 1], k = 12 / 32;
    expect(last.img).toBe(shrunk(deskImages('desk', 100, 'lit', 'day').back, k));
    expect(inside(last, 2, 1, 3, 3)).toBe(true);
    expect(rects.find(r => r.img && inside(r, 6, 1, 3, 3))!.img).toBe(shrunk(deskImages('desk', 101, 'quiet', 'day').back, k));
  });
  it('changes exactly the lit desk when someone comes', () => {
    const off = paint('evening', state()), on = paint('evening', state({ lights: new Map([[11, 'lit']]) }));
    const at = (rects: Op[], tx: number) => rects.find(r => r.img && inside(r, tx, 1, 3, 3))!.img;
    expect(at(on, 6)).not.toBe(at(off, 6));
    expect(at(on, 2)).toBe(at(off, 2));
  });
  it('lays the veil of the unlit building over its floor only, under the lit desks', () => {
    const lit = paint('evening', state({ lights: new Map([[10, 'lit']]) })), dark = paint('evening', state({ lights: new Map([[10, 'lit']]), veil: 1 }));
    const veil = dark.filter(r => r.alpha < 1 && r.h === 12 && r.w === 20 * 12);
    expect(veil).toHaveLength(12);
    for (const r of veil) expect(inside(r, 0, 0, 20, 12)).toBe(true);
    const lastVeil = dark.lastIndexOf(veil[veil.length - 1]);
    expect(dark.slice(lastVeil + 1).length).toBeGreaterThan(0);
    expect(dark.slice(lastVeil + 1).every(r => inside(r, 0, 1, 6, 4))).toBe(true);
    expect(dark.length).toBe(lit.length + 12);
  });
  it('as room picker: a taken room is hatched, a free one is not', () => {
    const rects = paint('day', state({ picker: new Map([[2, 'free'], [3, 'taken']]) })), plain = paint('day', state());
    // The hatch: dots of one px that the plan without a picker does not have.
    const dots = (ty: number): number => rects.filter(r => r.w === 1 && r.h === 1 && inside(r, 12, ty, 8, 6)).length - plain.filter(r => r.w === 1 && r.h === 1 && inside(r, 12, ty, 8, 6)).length;
    expect(dots(6)).toBeGreaterThan(20);
    expect(dots(0)).toBe(0);
    // What cannot be had steps back under a veil; the free room keeps its colours.
    const veils = rects.filter(r => r.alpha < 1 && r.w === 8 * 12 && r.h === 6 * 12);
    expect(veils.some(r => inside(r, 12, 6, 8, 6))).toBe(true);
    expect(veils.some(r => inside(r, 12, 0, 8, 6))).toBe(false);
  });
  it('in the plan theme uses only black, white and greys', () => {
    for (const r of paint('plan', state({ lights: new Map([[10, 'lit'], [11, 'standby']]), picker: new Map([[2, 'free'], [3, 'taken']]) }))) {
      if (r.img) { const d = pixelsOf(r.img).data; for (let i = 0; i < d.length; i += 4) if (d[i + 3] && !(d[i] === d[i + 1] && d[i + 1] === d[i + 2])) expect.fail(`a coloured px in a piece of furniture: ${d[i]},${d[i + 1]},${d[i + 2]}`); continue; }
      const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(r.fill);
      expect(m, r.fill).not.toBeNull();
      expect(m![1] === m![2] && m![2] === m![3], r.fill).toBe(true);
    }
  });
});

describe('the plan of the real office', () => {
  const layout = layoutJson as unknown as Layout, real = planModel(layout, compileFloor(layout));
  const hull = real.hull!;
  const draw = (theme: 'day' | 'evening' | 'plan', s: PlanState, T = 13, u = 1) => { const c = recorder(); paintPlan(c, real, T, u, theme, s); return c.rects; };
  const owner = real.desks[0];

  it('is fitted to the building, not to the map around it', () => {
    expect(hull.w).toBeLessThan(real.w); expect(hull.h).toBeLessThan(real.h);
    for (const z of real.zones) { expect(z.x >= hull.x && z.y >= hull.y && z.x + z.w <= hull.x + hull.w && z.y + z.h <= hull.y + hull.h, String(z.id)).toBe(true); }
  });
  it('draws nothing of the building outside it: what lies outdoors is land, with the things that stand on it', () => {
    const land = real.land!;
    for (const z of real.zones) for (let y = z.y; y < z.y + z.h; y++) for (let x = z.x; x < z.x + z.w; x++) expect(land[y * real.w + x]).toBe(0);
    const outdoors = real.pieces!.filter(o => land[o.y * real.w + o.x] !== 0).map(o => o.v);
    expect(outdoors).toContain('tree'); expect(outdoors).toContain('koi-pond');
    expect(outdoors).not.toContain('chair-up');
  });
  it('knows every room by a zone with its material and its flag, every bay by its rug', () => {
    const rooms = layout.areas.filter(a => a.kind === 'room');
    for (const a of rooms) { const z = real.zones.find(q => q.id === a.id)!; expect(z.room && !!z.flag && !!z.material, a.name).toBe(true); }
    expect(real.zones.filter(z => z.kind === 'bay').map(z => z.hue)).toHaveLength(layout.areas.filter(a => a.label === 'team').length);
    expect(real.zones.find(z => z.real)).toBeTruthy();
    expect(real.doors!.some(d => d.brass)).toBe(true);
    for (const a of rooms) expect(real.doors!.some(d => d.room === a.id), a.name).toBe(true);
  });
  it('gives every desk its chair, and no chair twice', () => {
    for (const d of real.desks) expect(d.seat, String(d.id)).toBeTruthy();
    for (const d of real.desks) expect(real.pieces!.filter(o => o.layer === 'base' && o.x === d.seat!.x && o.y === d.seat!.y), String(d.id)).toHaveLength(1);
  });
  it('paints on whole px in every world and size, with water all around', () => {
    for (const theme of ['day', 'evening', 'plan'] as const) for (const [T, u] of [[6, 1], [13, 1], [17, 1], [26, 2], [48, 2]]) {
      const size = planSize(real, T, { x: 3, y: 2 });
      const rects = (() => { const c = recorder(); paintPlan(c, real, T, u, theme, state({ lights: new Map([[owner.id, 'lit']]), picker: new Map([[40, 'taken']]), pad: { x: 3, y: 2 } })); return c.rects; })();
      expect(rects[0]).toMatchObject({ x: 0, y: 0, w: size.w, h: size.h, fill: planGround(theme) });
      // Tens of thousands of rectangles: the one at fault is written out, not every one that is right.
      for (const r of rects) {
        if (!(Number.isInteger(r.x) && Number.isInteger(r.y) && Number.isInteger(r.w) && Number.isInteger(r.h))) expect.fail(`not on whole px: ${JSON.stringify(r)}`);
        if (!(r.w > 0 && r.h > 0 && r.x >= 0 && r.y >= 0 && r.x + r.w <= size.w && r.y + r.h <= size.h)) expect.fail(`outside the canvas: ${JSON.stringify(r)}`);
      }
    }
  });
  it('draws every piece of furniture with the image the detail level shows for it in its light, at the size of the plan, the lit desk last', () => {
    for (const theme of ['day', 'evening', 'plan'] as const) {
      const T = 13, lights = new Map([[owner.id, 'lit' as const]]), drawn = draw(theme, state({ lights }), T).filter(r => r.img);
      expect(drawn).toHaveLength(real.pieces!.length);
      const order = [...real.pieces!.filter(pc => pc.desk !== owner.id), ...real.pieces!.filter(pc => pc.desk === owner.id)];
      order.forEach((pc, i) => { if (drawn[i].img !== shrunk(pieceImage(pc, pieceLight(pc, lights), theme).image, T / 32)) expect.fail(`${pc.v} ${pc.id} in ${theme}`); });
    }
  });
  it('leaves out the dog and the cat while the office pet is out, as the detail level does', () => {
    const pets = real.pieces!.filter(pc => pc.v === 'dog' || pc.v === 'cat').length;
    expect(pets).toBeGreaterThan(0);
    expect(draw('day', state()).filter(r => r.img).length - draw('day', state({ petOut: true })).filter(r => r.img).length).toBe(pets);
  });
  it('lays warm light on the floor around a lit desk: three steps, stronger in the Evening', () => {
    const pools = (theme: 'day' | 'evening') => { const on = draw(theme, state({ lights: new Map([[owner.id, 'lit']]) })), off = draw(theme, state()); return on.filter(r => r.alpha < 1 && (r.fill === DAY.y5 || r.fill === DAY.y4) && !off.some(o => o.x === r.x && o.y === r.y && o.w === r.w && o.fill === r.fill)); };
    const day = pools('day'), eve = pools('evening');
    expect(new Set(day.map(r => r.alpha)).size).toBe(3); expect(new Set(eve.map(r => r.alpha)).size).toBe(3);
    // On the dark floor the same step of light is a larger step of value than on the light one.
    expect(eve.every(r => r.fill === DAY.y4)).toBe(true); expect(day.every(r => r.fill === DAY.y5)).toBe(true);
  });
  it('keeps the face of a north wall high enough to carry the colour of its room', () => {
    expect(planFace(6, false)).toBeGreaterThanOrEqual(5); expect(planFace(48, false)).toBe(14); expect(planFace(48, true)).toBe(20);
  });
  it('has calmer water than the canal of the detail level, near black in the Evening', () => {
    const lum = (hex: string): number => { const n = parseInt(hex.slice(1), 16); return 0.2126 * (n >> 16) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255); };
    expect(lum(planGround('day'))).toBeLessThan(lum(DAY.canal) * 0.8);
    expect(lum(planGround('evening'))).toBeLessThan(20);
    expect(planGround('plan')).toBe('#000000');
  });
});
