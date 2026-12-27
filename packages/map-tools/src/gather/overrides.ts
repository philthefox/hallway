/**
 * What the import of a Gather floor plan (import.ts) is told by hand: which area of the export
 * becomes which area of the office, under which id; small corrections of the geometry; what of
 * Gather's catalogue is drawn as which piece of the office's own furniture; and what the office has
 * that Gather does not. All coordinates here are tiles of the export, as Gather counts them; the
 * import moves everything by CROP at the end.
 *
 * The space-specific part below (CROP, AREAS, OWNERS, EXTRA_*) is a neutral example: fill it in for
 * your own export. The furniture rules further down (RULES) map Gather's public catalogue and work
 * for any space.
 *
 * Ids are what a running office holds on to: desks, room mailboxes, bookings, meeting links and
 * subscriptions ("room:<id>") are kept by them. An area keeps its id for as long as it exists;
 * a new area takes a number no area ever had (the next after the largest below).
 */
import type { AreaKind, AreaRole, Doorway, PlacedObject } from '@vo/shared';

/** The part of the export that becomes the office, in tiles of the export. Example values: set them for your space. */
export const CROP = { x: 0, y: 0, w: 60, h: 40 };

/** Picks an area of the export: by its name, by its top left tile, or both. */
export interface Match { name?: string; at?: [number, number] }

export interface AreaPlan {
  id: number;
  match: Match;
  kind?: AreaKind;
  label?: 'team' | 'zone';
  /** The name in the office. Without it the name of the export, without a leading emoji. */
  name?: string;
  formerNames?: string[];
  teams?: boolean;
  real?: boolean;
  /** What the place is for (kitchen, games, sales, ...). Team bays are left to the owner. */
  role?: AreaRole;
  /** How many the room is for. Without it: as many seats as stand in it. */
  capacity?: number;
  /** Replaces parts of the area's rectangle (tiles of the export). */
  rect?: Partial<{ x: number; y: number; w: number; h: number }>;
  /**
   * A team: the ids its desks get, in reading order (top row first, left to right). A desk is kept
   * by its id (who has it, in the database and in OWNERS), and it carries the look of its Gather
   * desk (kits.ts).
   */
  desks?: number[];
}

/**
 * Every area of the export, and the id it has in the office. Example entries: an area of the export
 * that matches none of them stops the import until it is listed here.
 */
export const AREAS: AreaPlan[] = [
  { id: 1, match: { name: 'Lobby' }, kind: 'spawn', role: 'entrance' },
  { id: 2, match: { name: 'Meeting Room' }, formerNames: ['Blue Room'] },
  { id: 3, match: { name: '👥 Team A' }, desks: [4, 5, 6, 7] },
  { id: 8, match: { at: [30, 4] }, name: 'Kitchen', role: 'kitchen' },
];

/** Who sits at which desk of a fresh office (seeded once; a running office keeps its own assignments). Example: `{ 4: 'Ada' }`. */
export const OWNERS: Record<number, string | null> = {};

/** Areas the office has and Gather does not, in tiles of the export. */
export interface ExtraArea {
  id: number; kind: AreaKind; label?: 'zone'; name: string; capacity?: number; real?: boolean; role?: AreaRole; parent?: number;
  x: number; y: number; w: number; h: number; walled?: boolean; doorways?: Doorway[];
  /** The furniture of the export stays in it (a zone drawn round what is there); without it the area is furnished here only. */
  keepExport?: boolean;
}
/**
 * Areas added by hand, for example a real meeting room that is not part of the Gather space:
 * `{ id: 9, kind: 'room', name: 'Conference Room', capacity: 10, real: true, x: 40, y: 20, w: 8, h: 8, walled: true, doorways: [{ side: 'N', at: 43 }] }`.
 */
export const EXTRA_AREAS: ExtraArea[] = [];
/** Tiles that the export's furniture leaves free (tiles of the export). */
export const KEEP_FREE: { x: number; y: number; w: number; h: number }[] = [];
/** Doorways added to areas of the export (by office id). */
export const EXTRA_DOORWAYS: Record<number, Doorway[]> = {};

/**
 * Placed by hand after everything else, on tiles left free. An object's id is the seed of how it
 * looks: what is added here takes the next ids, and nothing drawn before changes its looks.
 */
export const LATE_OBJECTS: Omit<PlacedObject, 'id'>[] = [];

/** Furniture of the extra areas, in tiles of the export, for example `{ v: 'table-l', x: 42, y: 23 }`. */
export const EXTRA_OBJECTS: Omit<PlacedObject, 'id'>[] = [];

// ---- furniture ---------------------------------------------------------------------------------

/**
 * How a piece of Gather's catalogue is drawn here. `v`: the pieces of the office's own catalogue to
 * try, in order, the first that has room wins; `{dir}` stands for the way the piece faces (up,
 * down, left, right); `@size` for the table of the office with the same size. `at`: `top` puts the
 * piece where the item's top left tile is (tables, couches), `base` (the default) stands it on the
 * item's lowest row, in the middle (a tall plant, a tree). `where`: only in these areas of the office
 * (or areas inside them). `outdoor`: may also stand where no area is.
 */
export interface Rule { v: string[]; at?: 'top' | 'base'; where?: number[]; outdoor?: boolean; /** Placed before everything else round it. */ first?: boolean; /** Moves to try, in tiles, when the place itself is taken. */ shift?: [number, number][] }
const r = (v: string | string[], o: Omit<Rule, 'v'> = {}): Rule => ({ v: Array.isArray(v) ? v : [v], ...o });
const top = (v: string | string[], o: Omit<Rule, 'v'> = {}): Rule => r(v, { at: 'top', ...o });

/** Left out on purpose: what hangs on a wall, stands on a table or is eaten, decoration of a season, and props without a piece of their own. */
export const LEFT_OUT = [
  // On a wall.
  'Window (Modern)', 'Wall Clock (Minimal Face)', 'Bulletin Board', 'String Lights (Mulit-color)', 'Fire Extinguisher', 'Wall Cabinet',
  'Hanging Pothos', 'Sconce planter', 'Moss Wall', 'Plant Wall', 'Floating Bookshelf', 'Map of Japan', 'World Map', 'Hudson River Landscape',
  'Skyline Photo', 'Leaf Print', 'Shibori Print', 'Botanical Illustration', 'National Park Poster', 'Earth Poster', 'Hip Wall Art',
  'Silhouette Paintings', 'Framed Butterflies (Small)', 'Framed Diploma',
  // On a desk or a table.
  'Laptop Computer', 'Inkpen Notes', 'Notebook (Open)', 'Notebook (Closed)', 'Notebook Closed', 'Document (Stack)', 'Document (Single)',
  'Book (Open)', 'Book (Closed)', 'Blueprint', 'Inbox', 'Dual Monitor Comptuer', 'Gamer Computer', 'Retro Computer (Macintosh)', 'Retro Computer (90s)',
  'Musician Computer', 'Software Dev Computer', 'Hardware Dev Computer', 'Digital Artist Computer', 'Desktop Computer (Modern)', 'iMac',
  'Extra Monitor', 'Laptop Dock', 'Tablet and Phone', 'Tablet Stand', 'Rugged Laptop', 'Microphone (Desktop)', 'Microphone (Studio Arm)',
  'Headphones', 'Rotary Phone (Table)', 'Camera On Tripod', 'Tiny Cactus', 'Bonsai Tree', 'Lava Lamp', 'Terrarium', 'Crystal Ball',
  'Votive Candles', 'Candlestick (Table)', 'Candelabra (Table)', 'Deer Statuette', 'Moose Statuette', 'Marble Bust (Male)', 'Marble Bust (Female)',
  'Modern Vase', 'Japanese Vase (Edo)', 'Rubber Ducky', 'Teddy Bear', 'Sprout', 'Potted Grass', 'Pick and Place Machine', 'Github Dock', 'Gong',
  // Eaten or drunk.
  'Lemonade', 'To-go Cup', 'Brown Paper Lunch Bag', 'Hot Cross Buns', 'Sufganiyot', 'Oranges', 'Pumpkin Pie', 'Box of Donuts', 'Sheet Cake',
  'Panini', 'Ham', 'Tomato Bisque', 'Pizza', 'Apple', 'Beer (Can)', 'Beer (Bottle)', 'Energy Drink', 'Iced Coffee', 'Boba Tea', 'Chai (Cutting Chai)',
  'Teapot (Zen)', 'Teacup', 'Tea Bowl', 'Mug (Tall)', 'Mug (Wide)', 'Coffee Pot', 'French Press', 'Pumpkin Spice Late', 'Hot Apple Cider',
  'Whiskey Set', 'Unity Cup', 'Hydroflask',
  // Of a season, or a joke.
  'Christmas Wreath', 'Stocking', 'Nutcracker', 'Snowman', 'North Pole Sign', 'Scarecrow', 'Pumpkin (Small)', 'Giant Spider', 'Skull',
  "Gravestone (Death's Head)", 'Gravestone (Cross)', 'Witch Broom', 'Model Skeleton', 'Cross', 'Lawn Flamingo',
  'Soccer Ball', 'Baseball', 'Basketball', 'Baseball Bat', 'Tennis Racket', 'Cricket Ball',
];

const CHAIR = r('chair-{dir}'), WOOD_CHAIR = r('wood-chair-{dir}', { outdoor: true });
const ARMCHAIR: Record<string, Rule> = { Down: r('armchair'), Up: CHAIR, Left: CHAIR, Right: CHAIR };
const SIZED_TABLE = top('@size', { outdoor: true });

/** By Gather name, or by `name@orientation` where the orientation matters. Null: left out. */
export const RULES: Record<string, Rule | Record<string, Rule> | null> = {
  ...Object.fromEntries(LEFT_OUT.map(n => [n, null])),
  // Seating.
  'Simple Chair': WOOD_CHAIR, 'Wooden Swivel Chair': WOOD_CHAIR, 'Adirondack Chair': WOOD_CHAIR, 'Lawn Chair': WOOD_CHAIR, 'Wabi Sabi Chair': WOOD_CHAIR,
  'Z Chair': CHAIR, 'Space Chair': CHAIR, 'Eames Lounger': CHAIR, 'PP501 Chair': CHAIR, 'Industrial Swivel Chair': CHAIR, 'Aeron Chair': CHAIR,
  'Gamer Chair': CHAIR, 'Director Chair': CHAIR, 'Jacobsen Egg Chair': CHAIR, 'Mid Century Accent Chair': CHAIR, 'Chippendale Chair': CHAIR,
  'Antique Parlor Chair': CHAIR,
  'Knoll Armchair': ARMCHAIR, 'LeCorbusier Armchair': ARMCHAIR, 'Outdoor Couch (Segment)': ARMCHAIR, 'Outdoor Couch (Corner)': ARMCHAIR,
  'Beanbag Chair': r('beanbag'),
  'Knoll Couch': { Down: top('couch'), Up: top('couch-back') },
  'Antique Couch': { Up: top('couch-back'), Down: top('couch-2') },
  'Mid Century Leather Couch': { Down: top('couch-2'), Right: top('chair-right'), Left: top('chair-left') },
  'Cushion Bench': top('bench', { outdoor: true }),
  // Tables. A meeting table of three tables in a row is one long table here.
  'Simple Table 3x3': top(['table-l', 'table-3x3']),
  'Heavy Table 2x3': SIZED_TABLE, 'Simple Table 2x3': SIZED_TABLE, 'Heavy Table 1x3': SIZED_TABLE, 'Conference Table 1x3': SIZED_TABLE,
  'Simple Table 1x3': SIZED_TABLE, 'Chippendale Table 1x3': SIZED_TABLE,
  'Round Table': top('bar-table', { outdoor: true }), 'Small Fancy Round Table': top('bar-table'), 'Small Fancy Round Table (Marble)': top('bar-table'),
  'Square Table': top('bar-table'), 'Mid Century Side Table': top('bar-table'), 'Tree Trunk Coffee Table': top('bar-table'),
  'Simple Coffee Table': top('coffee-table'),
  // Desks that are no desk of a person (those are drawn by the import): a reception, workbenches.
  'Oval Desk': top(['reception', 'table-3x1']), 'Industrial Desk': top('table-3x1'), 'Simple Desk': top('table-3x1', { outdoor: true }),
  'Office Desk': top('table-3x1'), 'Drafting Table': top('table-3x1'), 'Protractor Desk': top('table-3x1'), 'Reclaimed Wood Desk': top('table-3x1'),
  'Modern Executive Desk': top('table-3x1'), 'Chippendale Desk': top('table-3x1'), 'Zen Desk': top('table-3x1'), 'Bauhaus Desk': top('table-3x1'),
  // Kitchen.
  'Kitchen Cabinet (Large)': { Down: top('counter'), Left: r('fridge'), Right: r('fridge') },
  'Kitchen Cabinet (Small)': top(['counter', 'fridge']),
  'Kitchen Shelf': { Down: r('sink'), Right: r('fridge'), Left: r('fridge') },
  'Espresso Machine': { Down: top('coffee') }, 'Coffee Urn': top('coffee'), 'Mini Fridge': r('fridge'),
  'Vending Machine': r('vending', { outdoor: true }), 'Water Cooler': r('water-cooler', { outdoor: true }),
  'Recycling Bins': top('bins', { outdoor: true }), 'Office Printer Copier': r('printer'),
  // Storage.
  'Bookcase (Tall)': r('shelf'), 'Cubicle Shelves': { Down: r('shelf'), Left: top('shelf-side'), Right: top('shelf-side') },
  'Filing Cabinet': r('filing-cabinet'), 'Office Cabinet': r('filing-cabinet'), 'Portfolio Drawers': top('sideboard'), 'Plant Shelf': r(['shelf', 'plant']),
  // Meeting.
  'Lectern (Modern)': r('podium'), 'Poster Easel': r('flipchart'), 'Whiteboard': r('whiteboard'), 'Whiteboard (Non-interactive)': r('whiteboard'),
  'Whiteboard (Wall-mounted)': r('whiteboard'), 'Television Screen (Wall)': r('tv'), 'Record Player (Mid Century)': r('speaker'),
  // Leisure.
  'Pool Table': top('pool-table'), 'Foosball Table': top('foosball'), 'Large Fishtank': top('aquarium'), 'Guitar': r('guitar'), 'Draw Battle': r('arcade'),
  // A workshop.
  'Industrial Robot (Tool)': r('server-rack'), 'Industrial Robot (Claw)': r('server-rack'), 'CNC Machine': r('server-rack'), '3D Printer (Open)': r('printer'),
  // Plants.
  ...Object.fromEntries(['Monstera', 'Fiddle-leaf Fig', 'Ficus', 'Snake Plant', 'Peace Lilly', 'Potted Pothos', 'Small potted Hosta', 'Lucky Bamboo',
    'Ceramic Planter', 'Potted Fern', 'Plant Barrier'].map(n => [n, r('plant')])),
  'Bird of Paradise (Blooming)': r('plant-tall'), 'Bird of Paradise (Green)': r('plant-tall'), 'Potted Palm': r('plant-tall'),
  ...Object.fromEntries(['Sunflower', 'Blossom Plant', 'Potted Marigolds', 'Vase of Lillies', 'Echinacea'].map(n => [n, r('flowers')])),
  ...Object.fromEntries(['Hosta', 'Large Hosta', 'Fern', 'Rose Bush', 'Planter Box'].map(n => [n, r('bush', { outdoor: true })])),
  // The planters frame a corner: the long sides first, then the short ones fill what is left between them.
  'Long Rectangular Planter': {
    Left: top('planter-side', { outdoor: true, first: true }), Right: top('planter-side', { outdoor: true, first: true }),
    Down: top(['planter', 'flowerbed'], { outdoor: true, shift: [[0, 0], [1, 0], [-1, 0]] }),
  },
  // Its crown spreads over what stands in front of it: where its own place is taken (a desk), a row further back.
  'Cherry Blossom Tree': r(['cherry', 'tree', 'plant-tall'], { shift: [[0, 0], [0, -1], [-1, 0], [-1, -1]] }),
  'Maple Tree': r('tree', { outdoor: true }), 'Weeping Willow': r('tree', { outdoor: true }), 'Birch Tree': r('pine', { outdoor: true }),
  // Lamps and the rest.
  'Globe': r('globe'),
  'Arc Lamp': r('lamp-floor'), 'Molecular Lamp': r('lamp-floor'), 'Panton Flowerpot Lamp': r('lamp-floor'), 'Candelabra (Floor)': r('lamp-floor'),
  'Koi Pond': top('koi-pond', { outdoor: true, first: true }), 'Waterfall': top('fountain', { outdoor: true }), 'Bike Rack': top('bike-rack', { outdoor: true }),
  'Hot Dog Cart': r('snack-table', { outdoor: true }), 'Piragua Cart': r('snack-table', { outdoor: true }),
  // Of the season: the tree and the presents in the lobby only.
  'Christmas Tree': r('fir-tree', { where: [1] }), 'Presents': r('gifts', { where: [1] }),
};
