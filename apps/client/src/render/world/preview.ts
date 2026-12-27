/**
 * The art sheet: every drawing of the world, in a world of your choice, next to a small scene put
 * together the way the stage will. For whoever paints, not for the people who use the office: the
 * app never loads this file, and `preview.html` is not part of the build.
 *
 * `sheet` and `scene` only draw images onto a canvas, so a script can render them to a file with
 * the software canvas of `soft.ts` as well.
 */
import { CATALOGUE, TILE, compileFloor, type Layout, type Outfit, type PlacedObject } from '@vo/shared';
import type { DeskLight } from '../../model/world.ts';
import { FRAME_H, FRAME_W, LOOKS, avatarSheet, hasFront, variantImage } from '../art.ts';
import { EVENING_FLOOR, EVENING_WALL, MARK, table, type WorldThemeName } from '../palette.ts';
import { BUSY, BUSY_NAMES, busyStrip, type BusyArt } from './busy.ts';
import { CHAIR_IN, deskImages, isQuiet, lampOn, overviewDeskImage, type Fabric } from './desks.ts';
import { floorImage } from './floors.ts';
import { headsetImage } from './headset.ts';
import { lightImage } from './light.ts';
import { MARK_NAMES, freeDeskTicks, hatchImage, markImage, pipImage } from './marks.ts';
import { pawnImage } from './pawns.ts';
import { PLATE_STATES, plateImage } from './plates.ts';
import { chairFabric, planOf } from './rooms.ts';
import { shadowImage } from './shadows.ts';
import { FURNITURE_TOP, canvasOf, hash, p, scaled, type Ctx } from './sprite.ts';
import { doorImage, roomAnchors, wallImages } from './walls.ts';

export const THEMES: readonly WorldThemeName[] = ['day', 'evening', 'plan'];
const LIGHTS: readonly DeskLight[] = ['lit', 'standby', 'quiet', 'free'];
const FABRIC_ROW: readonly Fabric[] = ['n3', 'g1', 'r1', 'y1', 'p2', 'c2', 'v1'];

/** A handful of people who do not look alike. */
export const CAST: readonly Outfit[] = [
  { body: 0, hair: 0, hairColor: 0, top: 0, bottom: 0 }, { body: 1, hair: 2, hairColor: 3, top: 1, bottom: 1 },
  { body: 2, hair: 5, hairColor: 1, top: 2, bottom: 2 }, { body: 3, hair: 7, hairColor: 4, top: 3, bottom: 0 },
  { body: 4, hair: 9, hairColor: 0, top: 4, bottom: 3 }, { body: 2, hair: 3, hairColor: 6, top: 5, bottom: 1 },
].map(o => ({ hat: 0, glasses: 0, beard: 0, topStyle: 0, bottomStyle: 0, shoes: 0, ...o }) as Outfit);

/** The ground a sprite is shown on: the oak of the hall in that world, black on the plan. */
const groundOf = (theme: WorldThemeName): string => (theme === 'evening' ? EVENING_FLOOR.fo2 : theme === 'plan' ? MARK.plan.ground : table(theme).fo2);

/** Every drawing, in rows: furniture, desks by light, chairs by fabric, people, pawns, plates and marks. */
export function sheet(theme: WorldThemeName): HTMLCanvasElement {
  const ids = Object.keys(CATALOGUE);
  const W = 1280, c = canvasOf(W, 6000);
  p(c, 0, 0, W, 6000, groundOf(theme));
  let x = 8, y = 8, rowH = 0;
  const put = (img: HTMLCanvasElement, k = 1): void => {
    const w = img.width * k, h = img.height * k;
    if (x + w > W - 8) { x = 8; y += rowH + 8; rowH = 0; }
    c.drawImage(img, 0, 0, img.width, img.height, x, y, w, h);
    x += w + 8; rowH = Math.max(rowH, h);
  };
  const row = (): void => { x = 8; y += rowH + 16; rowH = 0; };

  for (const light of LIGHTS) for (let look = 0; look < 12; look += 1) if (look % 4 === LIGHTS.indexOf(light) || look < 3) put(deskImages('desk', look, light, theme).back);
  for (const light of LIGHTS) put(deskImages('standing-desk', 0, light, theme).back);
  row();
  for (const fabric of FABRIC_ROW) for (const id of ['chair-down', 'chair-left', 'chair-right', 'chair-up']) put(variantImage(id, 'base', 0, theme, { fabric }));
  for (const quiet of [false, true]) for (const id of ['chair-down', 'chair-up']) put(variantImage(id, 'base', 0, theme, { quiet }));
  row();
  for (const id of ids) {
    if (id === 'desk' || id === 'standing-desk' || id.startsWith('chair-')) continue;
    for (let look = 0; look < Math.min(LOOKS[id] ?? 1, 4); look++) put(variantImage(id, 'base', look, theme));
  }
  row();
  for (const outfit of CAST) put(avatarSheet(outfit, theme));
  put(avatarSheet(CAST[0], theme, { quiet: true }));
  row();
  for (const dir of [0, 1, 2, 3] as const) {
    const f = canvasOf(FRAME_W, FRAME_H);
    f.drawImage(avatarSheet(CAST[1], theme), 0, dir * FRAME_H, FRAME_W, FRAME_H, 0, 0, FRAME_W, FRAME_H);
    f.drawImage(headsetImage(dir, theme), 0, 0);
    put(f.canvas, 2);
  }
  for (const outfit of CAST) put(pawnImage(outfit, theme, { scale: 4 }));
  put(pawnImage(CAST[0], theme, { self: true, scale: 4 })); put(pawnImage(CAST[1], theme, { away: true, scale: 4 }));
  for (const outfit of CAST.slice(0, 3)) put(pawnImage(outfit, theme));
  put(pawnImage(CAST[0], theme, { self: true })); put(pawnImage(CAST[1], theme, { away: true }));
  for (const light of LIGHTS) put(overviewDeskImage(light, theme, { tile: 16, seated: light === 'lit' }));
  row();
  for (const state of PLATE_STATES) put(plateImage(state, theme), 4);
  for (const state of PLATE_STATES) put(plateImage(state, theme));
  for (const name of MARK_NAMES) put(markImage(name, theme, { cell: 6 }));
  for (const name of MARK_NAMES) put(markImage(name, theme));
  put(pipImage('dnd', theme), 4); put(pipImage('hand', theme), 4);
  row();
  put(doorImage(theme), 2); put(shadowImage('figure'), 4); put(shadowImage('desk')); put(shadowImage('plant'), 2); put(shadowImage('table'));
  put(hatchImage(theme), 4); put(freeDeskTicks(theme));
  row();
  // The busy office (docs/architecture/06-aya-busy-office.md): every state of every sprite as a strip of its frames, the small ones at twice the size.
  for (const name of BUSY_NAMES) {
    const art: BusyArt = BUSY[name], k = art.w <= 16 ? 2 : 1;
    for (const state of Object.keys(art.states)) for (let look = 0; look < (art.looks ?? 1); look++) put(busyStrip(name, state, theme, { look }), k);
    row();
  }

  const out = canvasOf(W, y + 8);
  out.drawImage(c.canvas, 0, 0);
  return out.canvas;
}

export interface SceneOptions {
  /** The part of the map to show, in tiles. The whole map without it. */
  crop?: { x: number; y: number; w: number; h: number };
  /** Nobody in: every desk quiet. */
  empty?: boolean;
}

/** The light of a desk in the scene, decided by its id: a few people in, most desks quiet. */
const sceneLight = (o: PlacedObject, empty?: boolean): DeskLight => (empty ? 'quiet' : (['lit', 'quiet', 'standby', 'lit', 'quiet', 'free', 'lit', 'quiet'] as const)[hash(o.id, 7) % 8]);

/** A piece of the office the way the stage will put it together: floor, light, furniture and people by depth, walls, plates. */
export function scene(layout: Layout, theme: WorldThemeName, o: SceneOptions = {}): HTMLCanvasElement {
  const floor = compileFloor(layout), plan = planOf(layout, floor);
  const full = canvasOf(layout.width * TILE, layout.height * TILE);
  full.drawImage(floorImage(layout, floor, theme), 0, 0);

  const desks = floor.objects.filter(q => q.v === 'desk' || q.v === 'standing-desk');
  const lights = new Map(desks.map(d => [d.id, sceneLight(d, o.empty)]));
  const pool = lightImage(layout, floor, { theme, on: desks.filter(d => lampOn(lights.get(d.id)!)).map(d => d.id) });
  if (pool.width > 1) full.drawImage(pool, 0, 0, pool.width, pool.height, 0, 0, pool.width * 2, pool.height * 2);

  // Everything that stands, by the depth of its foot.
  const things: { depth: number; draw: () => void }[] = [];
  const walls = wallImages(layout, theme);
  for (let y = 1; y < layout.height; y++) things.push({ depth: y * TILE, draw: () => full.drawImage(walls.face, 0, y * TILE - 24, walls.face.width, 24, 0, y * TILE - 24, walls.face.width, 24) });
  const shadow = shadowImage('figure');
  const person = (i: number, tx: number, ty: number, dir: number, sit: boolean, headset: boolean): void => {
    const outfit = CAST[i % CAST.length], px = tx * TILE, py = ty * TILE - TILE;
    things.push({ depth: (ty + 1) * TILE - 3, draw: () => {
      if (theme !== 'plan') full.drawImage(shadow, px + 10, py + 58);
      full.drawImage(avatarSheet(outfit, theme), (sit ? 5 : 0) * FRAME_W, dir * FRAME_H, FRAME_W, FRAME_H, px, py, FRAME_W, FRAME_H);
      if (headset) full.drawImage(headsetImage(dir as 0 | 1 | 2 | 3, theme), px, py + (sit ? 3 : 0));
    } });
  };
  let cast = 0;
  for (const q of floor.objects) {
    const v = CATALOGUE[q.v];
    if (!v) continue;
    const x = q.x * TILE, y = q.y * TILE - FURNITURE_TOP;
    if (q.v === 'desk' || q.v === 'standing-desk') {
      const img = deskImages(q.v, q.id, lights.get(q.id)!, theme, q.kit);
      things.push({ depth: (q.y + 1) * TILE, draw: () => full.drawImage(img.back, x, y - img.raise) });
      continue;
    }
    // A chair belongs to the desk right above it: pushed in and quiet when nobody is there.
    const desk = q.v === 'chair-up' ? desks.find(d => d.y === q.y - 1 && q.x >= d.x && q.x < d.x + 3) : undefined;
    const light = desk ? lights.get(desk.id)! : undefined;
    const quiet = light ? isQuiet(light) : false, dy = quiet ? CHAIR_IN : 0;
    const opt = { fabric: chairFabric(layout, q.x, q.y), quiet, chair: desk?.kit?.chair };
    const look = (q.id >>> 0) % (LOOKS[q.v] ?? 4);
    const depth = v.flat ? 0 : (q.y + v.h) * TILE - 6;
    things.push({ depth, draw: () => full.drawImage(variantImage(q.v, 'base', look, theme, opt), x, y + dy) });
    if (hasFront(q.v)) things.push({ depth: (q.y + 1) * TILE - 2, draw: () => full.drawImage(variantImage(q.v, 'front', look, theme, opt), x, y + dy) });
    if (light === 'lit') person(cast++, q.x, q.y, 3, true, cast % 3 === 0);
  }
  // A few people on their feet, where the floor is free.
  if (!o.empty) {
    for (let i = 0, placed = 0; i < 4000 && placed < 14; i++) {
      const tx = hash(i, 3) % layout.width, ty = hash(i, 5) % layout.height, k = ty * layout.width + tx;
      if (floor.blocked[k] || !plan.ground[k] || floor.seats.has(k)) continue;
      person(cast++, tx, ty, hash(i, 9) % 4, false, false); placed++;
    }
  }
  things.sort((a, b) => a.depth - b.depth);
  for (const t of things) t.draw();
  full.drawImage(walls.cap, 0, 0);

  // On the walls: the plates beside the doors, one closed door, and a mark at each name frame.
  roomAnchors(layout).forEach((r, i) => {
    const state = PLATE_STATES[i % PLATE_STATES.length];
    if (r.plate) full.drawImage(plateImage(state, theme), r.plate.x, r.plate.y);
    const door = r.doors.find(d => d.horizontal);
    if (state === 'locked' && door) for (let dx = 0; dx < door.w; dx += TILE) full.drawImage(doorImage(theme), door.x + dx, door.y);
  });

  if (!o.crop) return full.canvas;
  const { x, y, w, h } = o.crop, out = canvasOf(w * TILE, h * TILE);
  p(out, 0, 0, w * TILE, h * TILE, MARK[theme].ground);
  out.drawImage(full.canvas, x * TILE, y * TILE, w * TILE, h * TILE, 0, 0, w * TILE, h * TILE);
  return out.canvas;
}

/**
 * The overview the way the stage will draw it, at `tile` px per tile: flat floors would be the
 * stage's own plan painter; here the detail floor is shrunk, which is enough to judge whether the
 * people and the lit desks can be counted.
 */
export function overview(layout: Layout, theme: WorldThemeName, tile = 12, scale = 1): HTMLCanvasElement {
  const floor = compileFloor(layout), plan = planOf(layout, floor), t = tile * scale;
  const c = canvasOf(layout.width * t, layout.height * t), tb = theme === 'evening' ? EVENING_FLOOR : table(theme);
  p(c, 0, 0, c.canvas.width, c.canvas.height, MARK[theme].ground);
  const W = layout.width;
  for (let y = 0; y < layout.height; y++) for (let x = 0; x < W; x++) {
    const s = plan.style[y * W + x];
    p(c, x * t, y * t, t, t, theme === 'plan' ? tb.canal : s ? tb[s.base] : plan.near[y * W + x] ? tb.s2 : tb.l2);
  }
  for (const b of plan.bays) p(c, b.area.x * t, b.area.y * t, b.area.w * t, b.area.h * t, theme === 'plan' ? tb.canal : tb[(['bay1', 'bay2', 'bay4', 'bay3'] as const)[b.slot]]);
  const line = theme === 'plan' ? '#ffffff' : theme === 'evening' ? EVENING_WALL.n8 : tb.n8, edge = theme === 'plan' ? '#ffffff' : theme === 'evening' ? EVENING_WALL.n5 : tb.n4;
  for (let y = 0; y < layout.height; y++) for (let x = 0; x < W; x++) {
    if (floor.wallN[y * W + x]) { p(c, x * t, y * t - scale, t, 2 * scale, line); p(c, x * t, y * t + scale, t, scale, edge); }
    if (floor.wallW[y * W + x]) { p(c, x * t - scale, y * t, 2 * scale, t, line); }
  }
  const desks = floor.objects.filter(q => q.v === 'desk');
  let cast = 0;
  for (const d of desks) {
    const light = sceneLight(d), img = overviewDeskImage(light, theme, { tile: t, seated: light === 'lit' });
    c.drawImage(img, d.x * t, d.y * t);
    if (light === 'lit') { const pawn = pawnImage(CAST[cast++ % CAST.length], theme, { scale, self: cast === 1 }); c.drawImage(pawn, Math.round((d.x + 1.5) * t - pawn.width / 2), Math.round((d.y + 1.5) * t - pawn.height / 2)); }
  }
  for (let i = 0, placed = 0; i < 4000 && placed < 9; i++) {
    const tx = hash(i, 3) % layout.width, ty = hash(i, 5) % layout.height, k = ty * W + tx;
    if (floor.blocked[k] || !plan.ground[k] || floor.seats.has(k)) continue;
    const pawn = pawnImage(CAST[cast++ % CAST.length], theme, { scale, away: placed % 4 === 3 });
    c.drawImage(pawn, Math.round((tx + 0.5) * t - pawn.width / 2), Math.round((ty + 0.5) * t - pawn.height / 2)); placed++;
  }
  return c.canvas;
}

/**
 * A small office of its own, so the page needs no server. The names are what the signatures of the
 * rooms are chosen by and are drawn nowhere: a hall with two bays, a street, a lobby and five rooms.
 */
export function demoLayout(): Layout {
  const areas: Layout['areas'] = [
    { id: 1, kind: 'spawn', name: 'lobby', x: 2, y: 12, w: 8, h: 8, walled: true, doorways: [{ side: 'E', at: 15 }, { side: 'N', at: 5 }] },
    { id: 2, kind: 'open', name: 'hall', x: 10, y: 2, w: 28, h: 10, walled: true, doorways: [{ side: 'S', at: 20 }] },
    { id: 3, kind: 'open', label: 'team', name: 'garnet', x: 12, y: 3, w: 11, h: 8, parent: 2 },
    { id: 4, kind: 'open', label: 'team', name: 'lapis', x: 25, y: 3, w: 11, h: 8, parent: 2 },
    { id: 5, kind: 'open', name: 'street', x: 10, y: 12, w: 28, h: 5, walled: true, doorways: [{ side: 'W', at: 15 }, { side: 'N', at: 20 }, { side: 'S', at: 13 }, { side: 'S', at: 21 }, { side: 'S', at: 28 }, { side: 'S', at: 34 }] },
    { id: 6, kind: 'room', name: 'blue', x: 10, y: 17, w: 8, h: 6, walled: true, doorways: [{ side: 'N', at: 13 }] },
    { id: 7, kind: 'room', name: 'boardroom', x: 18, y: 17, w: 8, h: 6, walled: true, doorways: [{ side: 'N', at: 21 }] },
    { id: 8, kind: 'room', name: 'library', x: 26, y: 17, w: 6, h: 6, walled: true, doorways: [{ side: 'N', at: 28 }] },
    { id: 9, kind: 'room', name: 'konferenzraum', real: true, x: 32, y: 17, w: 6, h: 6, walled: true, doorways: [{ side: 'N', at: 34 }] },
    { id: 10, kind: 'room', name: 'loop', x: 2, y: 6, w: 8, h: 6, walled: true, doorways: [{ side: 'S', at: 5 }] },
  ];
  const objects: PlacedObject[] = [];
  let id = 100;
  const add = (v: string, x: number, y: number): void => { objects.push({ id: id++, v, x, y }); };
  for (const bx of [13, 26]) for (const dy of [4, 7]) for (const dx of [0, 4]) { add('desk', bx + dx, dy); add('chair-up', bx + dx + 1, dy + 1); }
  add('table-m', 12, 19); add('chair-down', 13, 18); add('chair-up', 13, 21); add('table-l', 19, 19); add('couch', 3, 14); add('plant', 8, 13);
  add('shelf', 27, 18); add('armchair', 28, 21); add('table-m', 33, 19); add('lamp-floor', 36, 13); add('coffee', 30, 13); add('whiteboard', 22, 13); add('armchair', 4, 8); add('rug-round', 5, 8);
  return { floor: 'preview', width: 40, height: 25, areas, objects };
}

/** The page: the scene and the sheet in the three worlds, and how long each took to paint. */
function mount(root: HTMLElement): void {
  const layout = demoLayout();
  for (const theme of THEMES) {
    const t0 = performance.now();
    const pictures = [scene(layout, theme), overview(layout, theme, 12, Math.max(1, Math.round(devicePixelRatio))), sheet(theme)];
    const took = Math.round(performance.now() - t0);
    const block = document.createElement('section');
    block.dataset.theme = theme; block.dataset.ms = String(took);
    block.style.background = MARK[theme].ground;
    for (const picture of pictures) block.append(picture);
    root.append(block);
  }
}

const root = typeof document !== 'undefined' && typeof document.getElementById === 'function' ? document.getElementById('sheet') : null;
if (root) mount(root);
