import type { Page } from '@playwright/test';
import { expect, roomDetails, showWholeOffice, signIn, test, petAway } from './office.ts';
import { paneView, probe } from './redesign.ts';

// Clicks here mean the floor: the office pet stays at home (office.ts, `petAway`).
test.beforeEach(async ({ baseURL }) => { await petAway(baseURL!); });

/**
 * A single click on the map looks and never walks: a room shows its details, a person their card,
 * the open floor closes what was open. A double click (a double tap) walks there, and with Shift
 * held the figure runs. Read through the probe of the stage (`?probe=1`): the tile the person stands
 * on and where the corner of the map lies on the page.
 */

const TILE = 32;
interface Area { id: number; kind: string; x: number; y: number; w: number; h: number; name?: string }
type Tile = { x: number; y: number };

const layoutOf = (page: Page) => page.evaluate(async () => (await (await fetch('/api/layout')).json()) as { areas: Area[] });
const inRoom = (areas: Area[], t: Tile) => areas.some(a => a.kind === 'room' && t.x >= a.x && t.y >= a.y && t.x < a.x + a.w && t.y < a.y + a.h);
const at = async (page: Page): Promise<Tile | null> => (await probe(page))?.at ?? null;
const same = (a: Tile | null, b: Tile | null) => !!a && !!b && a.x === b.x && a.y === b.y;

/** Waits until the figure stands and the map no longer moves (the camera follows the figure), and says where the figure stands. */
async function settled(page: Page): Promise<Tile> {
  let last = '';
  await expect.poll(async () => {
    const p = await probe(page);
    const now = JSON.stringify([p?.at, p?.origin, p?.zoom]);
    const still = !!p?.at && !!p.origin && now === last;
    last = now;
    return still;
  }, { message: 'the figure stands and the map has come to rest', intervals: [300], timeout: 15_000 }).toBe(true);
  return (await at(page))!;
}

/** Where the middle of a tile lies on the page, and whether the map is what is there (no list or bar over it). */
async function pointOf(page: Page, t: Tile): Promise<{ x: number; y: number; free: boolean }> {
  const p = (await probe(page))!;
  const x = p.origin!.x + (t.x + 0.5) * TILE * p.zoom!, y = p.origin!.y + (t.y + 0.5) * TILE * p.zoom!;
  const free = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.tagName === 'CANVAS', [x, y] as const);
  return { x, y, free };
}

/**
 * Finds a tile on the open floor a few tiles away that can be walked to, by walking there with a double click.
 * Ends standing on it. `far`: how many tiles away at least.
 */
async function walkSomewhere(page: Page, areas: Area[], far: number): Promise<{ from: Tile; to: Tile }> {
  const from = await settled(page);
  const offsets = [[far, 0], [-far, 0], [0, far], [0, -far], [far, 1], [-far, 1], [far, -1], [-far, -1], [1, far], [1, -far]];
  for (const [dx, dy] of offsets) {
    const to = { x: from.x + dx, y: from.y + dy };
    if (inRoom(areas, to)) continue;
    const pt = await pointOf(page, to);
    if (!pt.free) continue;
    await page.mouse.dblclick(pt.x, pt.y);
    const arrived = await expect.poll(() => at(page), { timeout: 4000 }).toEqual(to).then(() => true, () => false);
    if (arrived) return { from, to };
    // Nobody can stand there (a wall, furniture): it did not move. The next one.
    expect(await at(page), 'a double click on a tile that cannot be reached walks nowhere').toEqual(from);
  }
  throw new Error('no tile on the open floor around the person could be walked to');
}

/** How long a walk to a tile takes, from the first step to standing on it, in ms. Measured on the page, frame by frame. */
function walkTime(page: Page, from: Tile, to: Tile): Promise<number> {
  return page.evaluate(([from, to]) => new Promise<number>((resolve, reject) => {
    let t0 = 0;
    const give = setTimeout(() => reject(new Error('did not arrive')), 10_000);
    const tick = () => {
      const a = (window as unknown as { __voProbe?: { at?: { x: number; y: number } | null } }).__voProbe?.at;
      if (a && !t0 && (a.x !== from.x || a.y !== from.y)) t0 = performance.now();
      if (a && t0 && a.x === to.x && a.y === to.y) { clearTimeout(give); resolve(performance.now() - t0); return; }
      requestAnimationFrame(tick);
    };
    tick();
  }), [from, to] as const);
}

test('a single click on the map never walks, a double click walks there', async ({ page, who }) => {
  await signIn(page, who('Dina'), { query: '?probe=1' });
  const { areas } = await layoutOf(page);
  const { from, to } = await walkSomewhere(page, areas, 3);
  await settled(page);

  // One click where the person came from: nothing happens, also a while later.
  const back = await pointOf(page, from);
  await page.mouse.click(back.x, back.y);
  await page.waitForTimeout(1200);
  expect(await at(page), 'a single click does not walk').toEqual(to);
  // Two clicks in a row on the same spot as a double click: there.
  await page.mouse.dblclick(back.x, back.y);
  await expect.poll(() => at(page)).toEqual(from);
  // A double click selects no text on the page.
  expect(await page.evaluate(() => String(getSelection() ?? ''))).toBe('');
});

test('a single click in a room shows its details without walking, a click on the open floor closes them, a double click walks into it', async ({ page, who }) => {
  await signIn(page, who('Rhea'), { query: '?probe=1' });
  const { areas } = await layoutOf(page);
  // The whole office in view: where the person arrives no room may be on screen close up.
  await showWholeOffice(page);
  const me = await settled(page);
  expect(inRoom(areas, me), 'the person arrives on the open floor').toBe(false);
  const plates = (await probe(page))?.plates ?? [];

  // A room on screen, clicked inside, away from its name.
  let room: Area | undefined, inside = { x: 0, y: 0 };
  for (const a of areas.filter(a => a.kind === 'room')) {
    for (const t of [{ x: a.x + Math.floor(a.w / 2), y: a.y + Math.floor(a.h / 2) }, { x: a.x + 1, y: a.y + a.h - 2 }, { x: a.x + a.w - 2, y: a.y + a.h - 2 }]) {
      const pt = await pointOf(page, t);
      const onName = plates.some(p => pt.x >= p.x - 8 && pt.x <= p.x + p.w + 8 && pt.y >= p.y - 8 && pt.y <= p.y + p.h + 8);
      if (pt.free && !onName) { room = a; inside = pt; break; }
    }
    if (room) break;
  }
  expect(room, 'a room on screen').toBeDefined();
  await page.mouse.click(inside.x, inside.y);
  await expect(roomDetails(page).getByTestId('room-detail')).toHaveAttribute('data-room', String(room!.id));
  await page.waitForTimeout(800);
  expect(await at(page), 'a click on a room does not walk').toEqual(me);
  // Clicked again a while later: the details stay.
  await page.mouse.click(inside.x, inside.y);
  await page.waitForTimeout(600);
  await expect(roomDetails(page).getByTestId('room-detail')).toHaveAttribute('data-room', String(room!.id));

  // A click on the open floor (where the person stands: the own figure is nothing to click) closes them. Still nobody walks.
  const floor = await pointOf(page, me);
  await page.mouse.click(floor.x, floor.y);
  await expect.poll(() => paneView(page)).not.toBe('room');
  expect(await at(page)).toEqual(me);

  // A double click into the room: the details open with the first click and stay open while the figure walks; nothing opens and closes in between.
  await page.evaluate(() => {
    const seen: string[] = [];
    (window as unknown as { __views: string[] }).__views = seen;
    const tick = () => {
      const v = document.querySelector<HTMLElement>('[data-testid="pane"]')?.dataset.view ?? 'none';
      if (seen.at(-1) !== v) seen.push(v);
      requestAnimationFrame(tick);
    };
    tick();
  });
  const before = await paneView(page) ?? 'none';
  await page.mouse.dblclick(inside.x, inside.y);
  await expect.poll(async () => inRoom(areas, (await at(page))!), { message: 'the figure walked into the room', timeout: 15_000 }).toBe(true);
  await expect(roomDetails(page).getByTestId('room-detail')).toHaveAttribute('data-room', String(room!.id));
  expect(await page.evaluate(() => (window as unknown as { __views: string[] }).__views)).toEqual([before, 'room']);
});

test('with Shift held, a double click runs there, about twice as fast as walking', async ({ page, who }) => {
  await signIn(page, who('Sven'), { query: '?probe=1' });
  const { areas } = await layoutOf(page);
  // A walk of six tiles and back the same way: the same number of steps both times.
  const { from, to } = await walkSomewhere(page, areas, 6);
  await settled(page);

  let pt = await pointOf(page, from);
  let took = walkTime(page, to, from);
  await page.mouse.dblclick(pt.x, pt.y);
  const walked = await took;
  await settled(page);

  pt = await pointOf(page, to);
  took = walkTime(page, from, to);
  await page.keyboard.down('Shift');
  await page.mouse.dblclick(pt.x, pt.y);
  const ran = await took;
  await page.keyboard.up('Shift');
  expect(await at(page)).toEqual(to);
  expect(ran, `running took ${Math.round(ran)} ms, walking ${Math.round(walked)} ms`).toBeLessThan(walked * 0.75);
});

test.describe('on a touch screen', () => {
  test.use({ hasTouch: true });

  test('one tap does not walk, a double tap does', async ({ page, who }) => {
    await signIn(page, who('Tove'), { query: '?probe=1' });
    const { areas } = await layoutOf(page);
    // Found and walked to with the mouse; back with the finger.
    const { from, to } = await walkSomewhere(page, areas, 3);
    await settled(page);
    const back = await pointOf(page, from);
    await page.touchscreen.tap(back.x, back.y);
    await page.waitForTimeout(1200);
    expect(await at(page), 'a single tap does not walk').toEqual(to);
    await page.touchscreen.tap(back.x, back.y);
    await page.touchscreen.tap(back.x, back.y);
    await expect.poll(() => at(page)).toEqual(from);
  });
});

/**
 * Where the pane is not docked (under 1024 px) what a click opens lies over the map: the pane on the right, a sheet from the
 * bottom on a phone. The second click of a double click would land on it. There a single click waits for a moment before it
 * opens anything, and a double click only walks.
 */
async function overTheMap(page: Page, who: (n: string) => string, region: (pt: { x: number; y: number }) => boolean, twice: (x: number, y: number) => Promise<void>, once: (x: number, y: number) => Promise<void>): Promise<void> {
  await signIn(page, who('Nils'), { query: '?probe=1' });
  const { areas } = await layoutOf(page);
  await showWholeOffice(page);
  const me = await settled(page);
  await expect(page.getByTestId('pane')).toHaveCount(0);

  // A room where the pane or the sheet would open, if there is one on screen; else any room on screen.
  const spots: { room: Area; tile: Tile; pt: { x: number; y: number } }[] = [];
  for (const a of areas.filter(a => a.kind === 'room')) {
    for (let y = a.y + 1; y < a.y + a.h - 1; y++) for (let x = a.x + 1; x < a.x + a.w - 1; x++) {
      const pt = await pointOf(page, { x, y });
      if (pt.free && (x !== me.x || y !== me.y)) spots.push({ room: a, tile: { x, y }, pt });
    }
    if (spots.some(s => region(s.pt))) break;
  }
  const spot = spots.find(s => region(s.pt)) ?? spots[0];
  expect(spot, 'a room on screen').toBeDefined();
  expect(region(spot.pt), 'a room where the pane or the sheet opens').toBe(true);

  // Everything the pane shows from here on, frame by frame.
  await page.evaluate(() => {
    const seen: string[] = [];
    (window as unknown as { __views: string[] }).__views = seen;
    const tick = () => {
      const v = document.querySelector<HTMLElement>('[data-testid="pane"]')?.dataset.view ?? 'none';
      if (seen.at(-1) !== v) seen.push(v);
      requestAnimationFrame(tick);
    };
    tick();
  });
  await twice(spot.pt.x, spot.pt.y);
  await expect.poll(async () => inRoom(areas, (await at(page))!), { message: 'the figure walked into the room', timeout: 15_000 }).toBe(true);
  // Nothing opened in between, so the second click pressed nothing in it.
  expect(await page.evaluate(() => (window as unknown as { __views: string[] }).__views), 'what the pane showed during the double click').toEqual(['none']);
  await expect(page.getByTestId('member-card')).toHaveCount(0);

  // One click on the room: the details open, a moment later.
  await settled(page);
  const pt = await pointOf(page, spot.tile);
  await once(pt.x, pt.y);
  await page.waitForTimeout(150);
  await expect(page.getByTestId('pane'), 'still waiting for a second click').toHaveCount(0);
  await expect(roomDetails(page).getByTestId('room-detail')).toHaveAttribute('data-room', String(spot.room.id));
}

test.describe('at 1000 by 800, where the pane opens over the map', () => {
  test.use({ viewport: { width: 1000, height: 800 } });
  test('a double click on a room under where the pane opens walks, and one click opens the details a moment later', async ({ page, who }) => {
    await overTheMap(page, who, pt => pt.x > 1000 - 420, (x, y) => page.mouse.dblclick(x, y), (x, y) => page.mouse.click(x, y));
  });
});

test.describe('on a phone, where a sheet comes up from the bottom', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });
  test('a double tap on a room under where the sheet opens walks, and one tap opens the details a moment later', async ({ page, who }) => {
    const tap = (x: number, y: number) => page.touchscreen.tap(x, y);
    await overTheMap(page, who, pt => pt.y > 844 * 0.45, async (x, y) => { await tap(x, y); await tap(x, y); }, tap);
  });
});
