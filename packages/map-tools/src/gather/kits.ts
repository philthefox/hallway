/**
 * The desks of the people as they are in the Gather space: which desk, which chair, which computer
 * and what stands on the top, read from the items of the export that stand on each desk. Drawn in
 * the office's own art (apps/client/src/render/world/desk-kits.ts); only the choice is Gather's.
 */
import type { DeskChair, DeskItem, DeskKit, DeskSide, DeskTech, DeskTop } from '@vo/shared';
import type { GatherArea, GatherObject } from './parse.ts';
import { LEFT_OUT } from './overrides.ts';

const TOPS: Record<string, DeskTop> = {
  'Office Desk': 'office', 'Simple Desk': 'simple', 'Industrial Desk': 'industrial', 'Drafting Table': 'drafting',
  'Protractor Desk': 'protractor', 'Reclaimed Wood Desk': 'reclaimed', 'Zen Desk': 'zen', 'Bauhaus Desk': 'bauhaus',
  'Chippendale Desk': 'chippendale', 'Modern Executive Desk': 'executive', 'Oval Desk': 'oval',
};
const CHAIRS: Record<string, DeskChair> = {
  'Aeron Chair': 'aeron', 'Gamer Chair': 'gamer', 'Space Chair': 'space', 'Jacobsen Egg Chair': 'egg', 'Wabi Sabi Chair': 'wabi',
  'Antique Parlor Chair': 'parlor', 'Antique Couch': 'parlor', 'Beanbag Chair': 'beanbag', 'Eames Lounger': 'lounger',
  'Mid Century Accent Chair': 'accent', 'Director Chair': 'director', 'Z Chair': 'zigzag', 'Chippendale Chair': 'chippendale',
};
const TECH: Record<string, DeskTech> = {
  'Dual Monitor Comptuer': 'dual', 'Dual Monitor Computer': 'dual', iMac: 'imac', 'Gamer Computer': 'gamer', 'Software Dev Computer': 'dev',
  'Musician Computer': 'musician', 'Laptop Computer': 'laptop', 'Laptop Dock': 'dock', 'Rugged Laptop': 'rugged',
  'Extra Monitor': 'extra', 'Desktop Computer (Modern)': 'monitor', 'Retro Computer (90s)': 'retro', 'Retro Computer (Macintosh)': 'retro',
};
/**
 * What stands on the top, as Gather has it: the things of a season too (a skull, a candelabra, the
 * giant spider), each in our own drawing. Left out (`null`): what is no desk thing at 32 px.
 */
const ITEMS: Record<string, DeskItem | null> = {
  'Small potted Hosta': 'plant', 'Potted Grass': 'plant', 'Potted Fern': 'fern', 'Potted Pothos': 'plant', Sprout: 'plant',
  'Sconce planter': 'plant', 'Large Hosta': 'fern', 'Tiny Cactus': 'cactus', 'Bonsai Tree': 'bonsai', 'Blossom Plant': 'blossom',
  Terrarium: 'terrarium', 'Mug (Wide)': 'mug', 'Unity Cup': 'goblet', 'Pumpkin Spice Late': 'mug', 'Hot Apple Cider': 'mug',
  Teacup: 'tea', 'Teapot (Zen)': 'tea', 'Iced Coffee': 'coffee', 'French Press': 'coffee', 'Coffee Pot': 'coffee',
  Hydroflask: 'flask', 'Energy Drink': 'cans', 'Beer (Bottle)': 'bottles', Panini: 'snack', Ham: 'snack',
  'Brown Paper Lunch Bag': 'snack', 'Box of Donuts': 'snack', 'Sheet Cake': 'cake', Headphones: 'headphones',
  'Book (Closed)': 'book', 'Book (Open)': 'openbook', 'Notebook (Closed)': 'notebook', 'Notebook (Open)': 'openbook', 'Inkpen Notes': 'notebook',
  'Document (Single)': 'papers', 'Document (Stack)': 'papers', 'Rotary Phone (Table)': 'phone', 'Tablet and Phone': 'tablet',
  'Lava Lamp': 'lava', 'Rubber Ducky': 'duck', 'Camera On Tripod': 'camera', 'Microphone (Desktop)': 'mic', 'Teddy Bear': 'teddy',
  'Deer Statuette': 'deer', 'Marble Bust (Female)': 'figurine', 'Japanese Vase (Edo)': 'figurine', 'Crystal Ball': 'orb',
  '3D Printer (Open)': 'printer3d', Apple: 'apple',
  Skull: 'skull', "Gravestone (Death's Head)": 'headstone', 'Gravestone (Cross)': 'tombstone', 'Giant Spider': 'spider',
  'Candlestick (Table)': 'candle', 'Candelabra (Table)': 'candelabra', Pizza: 'pizza', 'Tomato Bisque': 'soup', Nutcracker: 'nutcracker',
  'Soccer Ball': 'ball', 'Microphone (Studio Arm)': 'mic', 'Industrial Robot (Claw)': 'robotarm',
  // Behind the desk, at its rear edge: the tray of letters, a tall plant whose pot stands on the desk's row.
  Inbox: 'inbox', 'Bird of Paradise (Green)': 'bigplant', 'Bird of Paradise (Blooming)': 'bigplant',
  'Plant Barrier': null, 'Votive Candles': null, Stocking: null, Snowman: null, Scarecrow: null, 'Witch Broom': null,
};
/** What leans on a desk or stands beside it on the chair's row. */
const SIDES: Record<string, DeskSide> = {
  Guitar: 'guitar', 'Witch Broom': 'broom', 'Coffee Pot': 'coffeecart', Ham: 'ham', 'Beer (Bottle)': 'beer', 'Sheet Cake': 'cake',
  'Brown Paper Lunch Bag': 'lunchbag', 'Mid Century Side Table': 'sidetable',
};
/** The most things one third of the top carries, besides the computer, as full as Gather's. */
const PER_THIRD = 4;

/** Names of the export that no table here knows, to be told by the import. */
export const unknownKitItems = new Map<string, number>();

/**
 * The kit of a desk of the export: its desk item, the seat in front of (or behind) it, and the items
 * on its top row. Null where the area has no desk.
 */
export function kitOf(area: GatherArea, objects: readonly GatherObject[]): DeskKit | null {
  const inArea = objects.filter(o => o.x >= area.x && o.y >= area.y && o.x < area.x + area.w && o.y < area.y + area.h);
  const desk = inArea.find(o => o.desk && TOPS[o.name]);
  if (!desk) return null;
  const seat = inArea.find(o => o.seat && Math.abs(o.y - desk.y) === 1 && o.x >= desk.x && o.x < desk.x + 3 && CHAIRS[o.name])
    ?? inArea.find(o => o.seat && Math.abs(o.y - desk.y) === 1 && o.x >= desk.x && o.x < desk.x + 3);
  const kit: DeskKit = { top: TOPS[desk.name], chair: seat ? CHAIRS[seat.name] ?? 'task' : 'task', tech: [], items: [] };
  const at = (o: GatherObject) => Math.max(0, Math.min(2, o.x - desk.x)) as 0 | 1 | 2;
  const over = (o: GatherObject) => o !== desk && !o.seat && !o.desk && o.x >= desk.x && o.x < desk.x + 3;
  // The top row of the desk, then the row behind it: what stands there in Gather stands at the rear
  // edge of the top (a second screen on its arm, a tall plant). Only where no other desk is, and not
  // in an office, where the import places what stands round the desk itself. Only what the import
  // leaves out (LEFT_OUT: things of a desk top), so nothing stands twice.
  const onTop = inArea.filter(o => over(o) && o.y === desk.y).sort((p, q) => p.x - q.x);
  // Another desk right behind this one: what stands between them belongs to that one.
  const deskBehind = objects.some(o => o.desk && o !== desk && o.y === desk.y - 1 && o.x < desk.x + 3 && o.x + Math.max(1, o.w) > desk.x);
  // What the import does not place itself: a thing of a desk top (LEFT_OUT), or one whose foot is on the desk's row.
  const dropped = (o: GatherObject) => LEFT_OUT.includes(o.name) || o.y + o.h - 1 >= desk.y;
  const behind = area.walled || deskBehind ? []
    : objects.filter(o => over(o) && o.y === desk.y - 1 && dropped(o)).sort((p, q) => p.x - q.x);
  for (const [o, back] of [...onTop.map(o => [o, false] as const), ...behind.map(o => [o, true] as const)]) {
    const tech = TECH[o.name];
    const row = (t: { back?: true }) => !!t.back === back;
    if (tech) {
      // Two extra screens on one tile of the row behind stand as a pair, turned towards each other.
      const twin = back && tech === 'extra' ? kit.tech.find(t => t.back && t.k === 'extra' && t.at === at(o)) : undefined;
      if (twin) { twin.k = 'dual'; continue; }
      const w = o.w >= 2 && at(o) < 2 ? 2 : 1;
      if (!kit.tech.some(t => row(t) && (t.at === at(o) || (t.w === 2 && t.at + 1 === at(o)) || (w === 2 && t.at === at(o) + 1)))) {
        kit.tech.push({ k: tech, at: at(o), ...(w === 2 ? { w } : {}), ...(back ? { back: true as const } : {}) });
      }
      continue;
    }
    if (!(o.name in ITEMS)) { if (!back) unknownKitItems.set(o.name, (unknownKitItems.get(o.name) ?? 0) + 1); continue; }
    const item = ITEMS[o.name];
    if (!item || kit.items.filter(i => i.k === item && i.at === at(o) && row(i)).length >= 2) continue;
    if (kit.items.filter(i => i.at === at(o) && row(i)).length >= (back ? 1 : PER_THIRD)) continue;
    kit.items.push({ k: item, at: at(o), ...(back ? { back: true as const } : {}) });
  }
  // Beside the desk, on the chair's row: what leans on it or stands next to the chair. Only what the
  // import leaves out (a thing that sits on something, one in the desk's area, a thing of a season).
  const side = area.walled ? [] : objects.filter(o => SIDES[o.name] && o.y === desk.y + 1 && o.x >= desk.x - 1 && o.x <= desk.x + 3
    && (o.w === 0 || o.h === 0 || LEFT_OUT.includes(o.name) || (o.x >= area.x && o.x < area.x + area.w && o.y < area.y + area.h)));
  for (const o of side) {
    const at = Math.max(0, Math.min(3, o.x - desk.x)) as 0 | 1 | 2 | 3;
    // Up to two of a kind in one column (bottles stand in pairs), one of a big thing.
    if ((kit.side ??= []).filter(x => x.at === at && x.k === SIDES[o.name]).length < (SIDES[o.name] === 'beer' ? 2 : 1)) kit.side.push({ k: SIDES[o.name], at });
  }
  return kit;
}
