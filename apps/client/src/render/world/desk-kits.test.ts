import { readFileSync } from 'node:fs';
import { DESK_CHAIRS, DESK_ITEMS, DESK_SIDES, DESK_TECH, DESK_TOPS, type DeskKit, type Layout } from '@vo/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { variantImage } from '../art.ts';
import { DAY, type WorldThemeName } from '../palette.ts';
import { deskImages, kitKey, stickyNoteImage } from './desks.ts';
import { KIT, KIT_CHAIR_DROP, KIT_H, KIT_ITEM_WIDTH, KIT_RAISE, KIT_W, KIT_Y, kitItemPlaces, kitScreenSpot } from './desk-kits.ts';
import { FURNITURE_TOP } from './sprite.ts';
import { installSoftCanvas, pixelsOf } from './soft.ts';
import { forgetSprites } from './themed.ts';

let undo: () => void;
beforeAll(() => { undo = installSoftCanvas(); });
afterAll(() => { forgetSprites(); undo(); });

const THEMES: readonly WorldThemeName[] = ['day', 'evening', 'plan'];
const same = (a: HTMLCanvasElement, b: HTMLCanvasElement): boolean => { const x = pixelsOf(a).data, y = pixelsOf(b).data; return x.length === y.length && x.every((v, i) => v === y[i]); };
const colours = (canvas: HTMLCanvasElement): Set<string> => {
  const d = pixelsOf(canvas).data, out = new Set<string>();
  for (let i = 0; i < d.length; i += 4) if (d[i + 3] === 255) out.add('#' + [d[i], d[i + 1], d[i + 2]].map(v => v.toString(16).padStart(2, '0')).join(''));
  return out;
};
const layout = JSON.parse(readFileSync(new URL('../../../../../maps/fixtures/test-office.layout.json', import.meta.url), 'utf8')) as Layout;

describe('the desks of the people, as in the Gather space', () => {
  it('gives every desk of the office a kit, read from the export', () => {
    const desks = layout.objects!.filter(o => o.v === 'desk');
    expect(desks.length).toBe(26);
    expect(desks.every(d => d.kit && DESK_TOPS.includes(d.kit.top) && DESK_CHAIRS.includes(d.kit.chair))).toBe(true);
    // No two people have the same desk.
    expect(new Set(desks.map(d => kitKey(d.kit!) + d.kit!.chair)).size).toBeGreaterThan(20);
  });

  it('paints every top, computer, thing and what stands beside it, on the taller canvas of a kit desk, in every world', () => {
    const kits: DeskKit[] = [
      ...DESK_TOPS.map((top): DeskKit => ({ top, chair: 'task', tech: [], items: [] })),
      ...DESK_TECH.map((k, i): DeskKit => ({ top: 'office', chair: 'task', tech: [{ k, at: (i % 2) as 0 | 1 }], items: [] })),
      ...DESK_ITEMS.map((k, i): DeskKit => ({ top: 'simple', chair: 'task', tech: [{ k: 'laptop', at: 1 }], items: [{ k, at: (i % 2 ? 0 : 2) as 0 | 2 }] })),
      ...DESK_SIDES.map((k, i): DeskKit => ({ top: 'office', chair: 'task', tech: [], items: [], side: [{ k, at: (i % 2 ? 0 : 2) as 0 | 2 }] })),
    ];
    for (const kit of kits) for (const theme of THEMES) {
      const d = deskImages('desk', 1, 'lit', theme, kit);
      expect([d.back.width, d.back.height, d.raise]).toEqual([KIT_W, KIT_H, KIT_RAISE]);
    }
    // The desk tile starts where it starts on other furniture, only lower on the taller canvas.
    expect(KIT_Y).toBe(FURNITURE_TOP + KIT_RAISE);
    // A desk without a kit keeps the canvas of its catalogue variant.
    expect(deskImages('desk', 1, 'lit', 'day').raise).toBe(0);
  });

  it('still says whether its person is in: the screen, or the lamp of a desk without a computer', () => {
    for (const kit of [{ top: 'industrial', chair: 'aeron', tech: [{ k: 'dual', at: 1, w: 2 }], items: [{ k: 'mug', at: 0 }] }, { top: 'drafting', chair: 'space', tech: [], items: [{ k: 'cactus', at: 0 }, { k: 'tea', at: 2 }] }] as DeskKit[]) {
      const lit = deskImages('desk', 1, 'lit', 'day', kit).back, standby = deskImages('desk', 1, 'standby', 'day', kit).back, quiet = deskImages('desk', 1, 'quiet', 'day', kit).back;
      expect(same(lit, standby) && kit.tech.length > 0).toBe(false);
      expect(same(lit, quiet)).toBe(false);
      expect(colours(lit).has(DAY.e_screen)).toBe(true);
      expect(colours(quiet).has(DAY.e_screen)).toBe(false);
    }
  });

  it('paints every chair of a kit, its seat and the backrest that covers the person', () => {
    for (const chair of DESK_CHAIRS) for (const layer of ['base', 'front'] as const) {
      const img = variantImage('chair-up', layer, 0, 'day', { chair, fabric: 'g1' });
      // A chair of a kit sits a little lower, clear of its desk's taller front: its canvas is taller by as much.
      expect([img.width, img.height]).toEqual([32, 60 + (chair === 'task' ? 0 : KIT_CHAIR_DROP)]);
    }
    expect(same(variantImage('chair-up', 'front', 0, 'day', { chair: 'gamer' }), variantImage('chair-up', 'front', 0, 'day', { chair: 'aeron' }))).toBe(false);
  });

  /** The rows and columns that hold a pixel of any colour, in a part of a canvas. */
  const extent = (canvas: HTMLCanvasElement, x0: number, x1: number, y0: number, y1: number, only?: (rgb: string) => boolean) => {
    const d = pixelsOf(canvas), xs: number[] = [], ys: number[] = [];
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const i = (y * d.width + x) * 4;
      if (d.data[i + 3] !== 255) continue;
      const rgb = '#' + [d.data[i], d.data[i + 1], d.data[i + 2]].map(v => v.toString(16).padStart(2, '0')).join('');
      if (only && !only(rgb)) continue;
      xs.push(x); ys.push(y);
    }
    return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs) + 1, h: Math.max(...ys) - Math.min(...ys) + 1 };
  };

  it('makes the desk as Gather\'s: its top starts at its tile and is 31 px deep, apron and legs reach 10 px into the chair\'s row', () => {
    expect(KIT.back).toBe(KIT_Y);
    expect(KIT.front - KIT.back).toBe(31);
    expect(KIT.floor - KIT.front).toBeGreaterThanOrEqual(10);
    expect(KIT.floor - KIT.front).toBeLessThanOrEqual(12);
    // The legs really are drawn down there, for every kind of desk.
    for (const top of DESK_TOPS) {
      const img = deskImages('desk', 1, 'lit', 'day', { top, chair: 'task', tech: [], items: [] }).back;
      expect(extent(img, 0, 96, 0, KIT_H).y + extent(img, 0, 96, 0, KIT_H).h).toBeGreaterThanOrEqual(KIT.floor - 6);
    }
  });

  /** The box of what a thing adds to a desk with only a laptop, alone on the east third. */
  const added = (k: DeskKit['items'][number]['k']) => {
    // A laptop on the west third, so that no lamp moves about.
    const plain: DeskKit = { top: 'simple', chair: 'task', tech: [{ k: 'laptop', at: 0 }], items: [] };
    const img = deskImages('desk', 1, 'lit', 'day', { ...plain, items: [{ k, at: 2 }, ...plain.items] }).back, bare = deskImages('desk', 1, 'lit', 'day', plain).back;
    const a = pixelsOf(img).data, b = pixelsOf(bare).data, xs: number[] = [], ys: number[] = [];
    for (let y = 0; y < img.height; y++) for (let x = 56; x < KIT_W; x++) { const i = (y * img.width + x) * 4; if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2] || a[i + 3] !== b[i + 3]) { xs.push(x); ys.push(y); } }
    return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs) + 1, h: Math.max(...ys) - Math.min(...ys) + 1 };
  };

  it('draws the things at Gather\'s size, measured off the Gather space, standing ones rising above the rear edge', () => {
    // At 32 px a tile, within 2 px (the outline of the sprite adds up to one on each side).
    const GATHER: [DeskKit['items'][number]['k'], number, number][] = [
      ['mug', 12, 12], ['plant', 16, 18], ['fern', 23, 25], ['lava', 12, 24], ['candelabra', 28, 27], ['tombstone', 18, 22], ['phone', 20, 20],
      ['skull', 15, 16], ['orb', 14, 19], ['book', 14, 16], ['notebook', 16, 16], ['headphones', 19, 18], ['apple', 11, 12],
    ];
    const off: string[] = [];
    for (const [k, w, h] of GATHER) {
      const box = added(k);
      if (KIT_ITEM_WIDTH[k] !== w || box.w < w || box.w > w + 2 || box.h < h || box.h > h + 3 || Math.abs(box.x + box.w / 2 - 80) > 1.5) off.push(`${k} ${box.w}x${box.h} at ${box.x + box.w / 2}`);
    }
    expect(off).toEqual([]);
    for (const [k, w, h] of GATHER) {
      expect(KIT_ITEM_WIDTH[k]).toBe(w);
      const box = added(k);
      expect(box.w, k).toBeGreaterThanOrEqual(w); expect(box.w, k).toBeLessThanOrEqual(w + 2);
      expect(box.h, k).toBeGreaterThanOrEqual(h); expect(box.h, k).toBeLessThanOrEqual(h + 3);
      // Alone on its third: centred on it, as in Gather.
      expect(Math.abs(box.x + box.w / 2 - 80), k).toBeLessThanOrEqual(1.5);
    }
    // What stands rises above the rear edge of the top, as in Gather.
    for (const k of ['fern', 'lava', 'candelabra', 'tombstone'] as const) expect(added(k).y, k).toBeLessThan(KIT.back);
  });

  it('puts a laptop of 21 x 26 px in the middle of its tile, its lid starting at the rear edge', () => {
    const kit: DeskKit = { top: 'office', chair: 'task', tech: [{ k: 'laptop', at: 1 }], items: [] };
    const img = deskImages('desk', 1, 'lit', 'day', kit).back;
    const lit = extent(img, 32, 64, 0, KIT.footLaptop - 12, rgb => rgb === DAY.e_screen);
    // The lit lid: 19 px of face inside its bezel, its top 1 px under the top of the lid.
    expect(lit.w).toBe(19);
    expect(lit.y).toBe(KIT.footLaptop - 25);
    expect(Math.abs(lit.x + lit.w / 2 - 48)).toBeLessThanOrEqual(1);
  });

  it('sets the things of a third as Gather does: the later ones of the export to the west, standing ones at the back, flat ones in front, beside a computer at its corners', () => {
    const kit: DeskKit = { top: 'office', chair: 'task', tech: [{ k: 'laptop', at: 1 }], items: [{ k: 'flask', at: 2 }, { k: 'fern', at: 2 }, { k: 'lava', at: 2 }, { k: 'headphones', at: 2 }, { k: 'notebook', at: 0 }, { k: 'plant', at: 0 }, { k: 'mug', at: 1 }] };
    const at = Object.fromEntries(kitItemPlaces(kit).map(q => [q.k, q]));
    // As on the industrial desk of the Lapis room: the lava lamp west of the fern at the back, the headphones west of the flask in front.
    expect(at.lava.x).toBeLessThan(at.fern.x);
    expect(at.headphones.x).toBeLessThan(at.flask.x);
    expect(at.lava.y).toBeLessThan(at.headphones.y);
    expect(at.notebook.y).toBeGreaterThan(at.plant.y);
    expect(at.notebook.x).toBeGreaterThan(at.plant.x);
    // Beside the laptop: the mug at its back, west.
    expect(at.mug.x + KIT_ITEM_WIDTH.mug).toBeLessThanOrEqual(38);
    expect(at.mug.y).toBe(KIT.footBack);
    for (const q of Object.values(at)) { expect(q.x).toBeGreaterThanOrEqual(0); expect(q.x + KIT_ITEM_WIDTH[q.k]).toBeLessThanOrEqual(KIT_W); }
  });

  it('brings every thing Gather has at the desks of the Lapis room, and what stands beside them', () => {
    const kitAt = (x: number, y: number) => layout.objects!.find(o => o.v === 'desk' && o.x === x && o.y === y)!.kit!;
    const things = (k: DeskKit) => [...k.items.map(i => i.k), ...(k.side ?? []).map(s => s.k)].sort();
    expect(things(kitAt(56, 38))).toEqual(['bigplant', 'mug', 'spider']);
    expect(things(kitAt(60, 38))).toEqual(['bigplant', 'fern', 'flask', 'guitar', 'headphones', 'lava', 'mug', 'notebook', 'plant']);
    expect(things(kitAt(56, 41))).toEqual(['apple', 'book', 'broom', 'candelabra', 'deer', 'goblet', 'orb', 'phone', 'skull', 'tombstone']);
    expect(things(kitAt(60, 41))).toEqual(['coffeecart', 'mug', 'mug', 'mug', 'plant', 'snack']);
    expect(things(kitAt(56, 44))).toEqual(['beer', 'beer', 'beer', 'beer', 'beer', 'bottles', 'bottles', 'cake', 'flask', 'ham', 'headstone', 'lunchbag', 'mug', 'mug', 'pizza', 'soup']);
    expect(things(kitAt(60, 44))).toEqual(['beer', 'candle', 'headstone', 'openbook', 'skull']);
    // The pizza box stands in the row behind, open, as in Gather; the cherry tree beside the desk of 52,41 comes in as furniture.
    expect(kitAt(56, 44).items.find(i => i.k === 'pizza')?.back).toBe(true);
    expect(layout.objects!.some(o => o.v === 'cherry' && o.x === 51 && o.y === 39)).toBe(true);
  });

  it('draws what stands beside the desk on the floor of the chair\'s row, east of the desk or west', () => {
    const kit = (at: 0 | 2): DeskKit => ({ top: 'office', chair: 'task', tech: [{ k: 'laptop', at: 1 }], items: [], side: [{ k: 'broom', at }] });
    const east = extent(deskImages('desk', 1, 'lit', 'day', kit(2)).back, 64, KIT_W, KIT.floor, KIT_H);
    const west = extent(deskImages('desk', 1, 'lit', 'day', kit(0)).back, 0, 32, KIT.floor, KIT_H);
    expect(east.y + east.h).toBeGreaterThan(KIT_Y + 50);
    expect(west.y + west.h).toBeGreaterThan(KIT_Y + 50);
    // West of the chair it stands clear of the desk's leg, not on it.
    expect(extent(deskImages('desk', 1, 'lit', 'day', kit(0)).back, 0, 32, KIT.floor + 2, KIT_H).x).toBeGreaterThanOrEqual(8);
  });

  it('keeps what stands behind the desk in Gather: screens on their arms at the rear edge, two on one tile as a pair', () => {
    const desks = layout.objects!.filter(o => o.v === 'desk' && o.kit);
    const backs = desks.flatMap(d => d.kit!.tech.filter(t => t.back));
    expect(backs.length).toBeGreaterThanOrEqual(4);
    expect(backs.some(t => t.k === 'dual')).toBe(true);
    // Nothing of the row behind is anything but a thing of a desk.
    for (const d of desks) for (const it of d.kit!.items.filter(i => i.back)) expect(DESK_ITEMS).toContain(it.k);
    const kit: DeskKit = { top: 'office', chair: 'task', tech: [{ k: 'laptop', at: 1 }, { k: 'extra', at: 1, back: true }, { k: 'extra', at: 2, back: true }], items: [] };
    const img = deskImages('desk', 1, 'lit', 'day', kit).back;
    const top = extent(img, 0, 96, 0, KIT.back, rgb => rgb === DAY.e_screen);
    // Their screens rise 18 px above the rear edge of the top, as Gather's; an extra screen stands at the west edge of its tile.
    expect(top.y).toBeLessThanOrEqual(KIT.back - 16);
    expect(top.y).toBeGreaterThanOrEqual(KIT.back - 19);
    expect(top.x).toBeLessThan(32);
  });

  it('puts the sticky note of "Feierabend" on the screen of the kit', () => {
    const kit: DeskKit = { top: 'office', chair: 'task', tech: [{ k: 'dual', at: 1, w: 2 }], items: [] };
    const spot = kitScreenSpot(kit)!;
    const note = extent(stickyNoteImage('desk', 'day', kit), 0, KIT_W, 0, KIT_H);
    expect([note.x, note.y]).toEqual([spot.x, spot.y]);
    // Under the note there is screen, not desk top.
    const px = (k: DeskKit) => { const d = pixelsOf(deskImages('desk', 1, 'quiet', 'day', k).back), i = ((spot.y + 1) * d.width + spot.x + 1) * 4; return [...d.data.slice(i, i + 4)].join(); };
    expect(px(kit)).not.toBe(px({ ...kit, tech: [] }));
  });
});

