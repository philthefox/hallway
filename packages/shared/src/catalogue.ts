import type { Dir } from './grid.ts';

/**
 * Furniture catalogue. The drawing itself lives in the client. Here is what both sides need:
 * which tiles a piece blocks and where people can sit.
 */
export type Category = 'Desks' | 'Seating' | 'Tables' | 'Meeting' | 'Storage' | 'Kitchen' | 'Leisure' | 'Plants' | 'Decor' | 'Outdoor' | 'Seasonal' | 'Office life';

export interface Variant {
  id: string;
  name: string;
  category: Category;
  /** Size in tiles. */
  w: number;
  h: number;
  /** Blocked tiles relative to the position. Defaults to the whole rectangle. */
  footprint?: [number, number][];
  /** Seat tiles relative to the position, with the direction a seated person faces. Walkable. */
  seats?: [number, number, Dir][];
  /** Pixel row inside the drawing where the piece touches the floor, counted from its top. */
  fold: number;
  /** Lies on the floor, never blocks, and is drawn below everything else (rugs). */
  flat?: boolean;
}

type Extra = Partial<Pick<Variant, 'footprint' | 'seats' | 'flat'>>;
const list: Variant[] = [];
function add(category: Category, id: string, name: string, w: number, h: number, extra: Extra = {}): void {
  list.push({ id, name, category, w, h, fold: h * 32, ...extra });
}
/** One seat on its own tile, nothing blocked. */
const seat = (dir: Dir): Extra => ({ footprint: [], seats: [[0, 0, dir]] });
/** A row of seats, all facing the same way. */
const row = (n: number, dir: Dir): Extra => ({ footprint: [], seats: Array.from({ length: n }, (_, i) => [i, 0, dir] as [number, number, Dir]) });

add('Desks', 'desk', 'Desk', 3, 1);
add('Desks', 'standing-desk', 'Standing desk', 2, 1);
add('Desks', 'partition', 'Partition with notes', 2, 1);
add('Desks', 'reception', 'Reception counter', 3, 1);

add('Seating', 'chair-up', 'Office chair, facing away', 1, 1, seat(3));
add('Seating', 'chair-down', 'Office chair, facing front', 1, 1, seat(0));
add('Seating', 'chair-left', 'Office chair, facing left', 1, 1, seat(1));
add('Seating', 'chair-right', 'Office chair, facing right', 1, 1, seat(2));
add('Seating', 'wood-chair-up', 'Wooden chair, facing away', 1, 1, seat(3));
add('Seating', 'wood-chair-down', 'Wooden chair, facing front', 1, 1, seat(0));
add('Seating', 'wood-chair-left', 'Wooden chair, facing left', 1, 1, seat(1));
add('Seating', 'wood-chair-right', 'Wooden chair, facing right', 1, 1, seat(2));
add('Seating', 'stool', 'Stool', 1, 1, seat(0));
add('Seating', 'beanbag', 'Beanbag', 1, 1, seat(0));
add('Seating', 'armchair', 'Armchair', 1, 1, seat(0));
add('Seating', 'couch-2', 'Couch for two', 2, 1, row(2, 0));
add('Seating', 'couch', 'Couch for three', 3, 1, row(3, 0));
add('Seating', 'couch-back', 'Couch for three, facing away', 3, 1, row(3, 3));
add('Seating', 'bench', 'Bench', 2, 1, row(2, 0));

add('Tables', 'table-s', 'Small table', 2, 2);
add('Tables', 'table-m', 'Table', 4, 2);
add('Tables', 'table-l', 'Conference table', 8, 3);
add('Tables', 'table-round', 'Round table', 2, 2);
add('Tables', 'coffee-table', 'Coffee table', 2, 1);
add('Tables', 'bar-table', 'Bar table', 1, 1);
// Tables of the sizes the rooms of the Gather office have (maps/gather): long, narrow and square.
add('Tables', 'table-3x1', 'Narrow table', 3, 1);
add('Tables', 'table-1x3', 'Narrow table, lengthwise', 1, 3);
add('Tables', 'table-3x2', 'Table for six', 3, 2);
add('Tables', 'table-2x3', 'Table for six, lengthwise', 2, 3);
add('Tables', 'table-3x3', 'Square table', 3, 3);

add('Meeting', 'whiteboard', 'Whiteboard', 2, 1);
add('Meeting', 'flipchart', 'Flipchart', 1, 1);
add('Meeting', 'projector-screen', 'Projector screen', 3, 1);
add('Meeting', 'tv', 'Screen on a sideboard', 2, 1);
add('Meeting', 'podium', 'Podium', 1, 1);
add('Meeting', 'speaker', 'Loudspeaker', 1, 1);

add('Storage', 'shelf', 'Bookshelf', 2, 1);
add('Storage', 'shelf-side', 'Bookshelf along a wall', 1, 3);
add('Storage', 'filing-cabinet', 'Filing cabinet', 1, 1);
add('Storage', 'locker', 'Lockers', 2, 1);
add('Storage', 'sideboard', 'Sideboard', 2, 1);
add('Storage', 'printer', 'Printer', 1, 1);
add('Storage', 'server-rack', 'Server rack', 1, 1);
add('Storage', 'coat-rack', 'Coat rack', 1, 1);
add('Storage', 'boxes', 'Moving boxes', 1, 1);

add('Kitchen', 'coffee', 'Coffee bar', 2, 1);
add('Kitchen', 'counter', 'Counter with microwave', 2, 1);
add('Kitchen', 'sink', 'Sink', 2, 1);
add('Kitchen', 'fridge', 'Fridge', 1, 1);
add('Kitchen', 'water-cooler', 'Water cooler', 1, 1);
add('Kitchen', 'vending', 'Vending machine', 1, 1);
add('Kitchen', 'snack-table', 'Snack table', 2, 1);
add('Kitchen', 'bins', 'Recycling bins', 2, 1);

add('Leisure', 'foosball', 'Table football', 2, 2);
add('Leisure', 'pingpong', 'Table tennis', 3, 2);
add('Leisure', 'pool-table', 'Pool table', 2, 3);
add('Leisure', 'arcade', 'Arcade cabinet', 1, 1);
add('Leisure', 'dartboard', 'Dartboard', 1, 1);
add('Leisure', 'piano', 'Piano', 2, 1);
add('Leisure', 'guitar', 'Guitar', 1, 1);
add('Leisure', 'aquarium', 'Aquarium', 2, 1);

add('Plants', 'plant', 'Potted plant', 1, 1);
add('Plants', 'plant-tall', 'Palm', 1, 1);
add('Plants', 'cactus', 'Cactus', 1, 1);
add('Plants', 'flowers', 'Flowers', 1, 1);
add('Plants', 'planter', 'Planter', 3, 1);
add('Plants', 'planter-side', 'Planter, lengthwise', 1, 3);

add('Decor', 'rug', 'Rug', 4, 3, { flat: true, footprint: [] });
add('Decor', 'rug-round', 'Round rug', 3, 3, { flat: true, footprint: [] });
add('Decor', 'rug-long', 'Runner', 6, 2, { flat: true, footprint: [] });
add('Decor', 'lamp-floor', 'Floor lamp', 1, 1);
add('Decor', 'globe', 'Globe', 1, 1);
add('Decor', 'cat', 'Office cat', 1, 1, { footprint: [] });
add('Decor', 'dog', 'Office dog', 1, 1, { footprint: [] });

add('Outdoor', 'pond', 'Pond', 6, 3);
add('Outdoor', 'koi-pond', 'Koi pond', 3, 3);
add('Outdoor', 'fountain', 'Fountain', 2, 2);
add('Outdoor', 'tree', 'Blossom tree', 2, 2, { footprint: [[0, 1], [1, 1]] });
add('Outdoor', 'cherry', 'Cherry blossom tree', 2, 2, { footprint: [[0, 1], [1, 1]] });
add('Outdoor', 'pine', 'Pine', 2, 2, { footprint: [[0, 1], [1, 1]] });
add('Outdoor', 'bush', 'Bush', 1, 1);
add('Outdoor', 'rock', 'Rock', 1, 1);
add('Outdoor', 'flowerbed', 'Flower bed', 2, 1);
add('Outdoor', 'park-bench', 'Park bench', 2, 1, row(2, 0));
add('Outdoor', 'picnic-table', 'Picnic table', 3, 3, {
  footprint: [[0, 1], [1, 1], [2, 1]], seats: [[0, 0, 0], [1, 0, 0], [2, 0, 0], [0, 2, 3], [1, 2, 3], [2, 2, 3]],
});
add('Outdoor', 'street-lamp', 'Street lamp', 1, 1);
add('Outdoor', 'bike-rack', 'Bike rack', 2, 1);
add('Outdoor', 'mailbox', 'Mailbox', 1, 1);
add('Outdoor', 'campfire', 'Campfire', 1, 1);

add('Seasonal', 'fir-tree', 'Decorated fir', 1, 1);
add('Seasonal', 'gifts', 'Gifts', 1, 1);
add('Seasonal', 'pumpkin', 'Pumpkin', 1, 1);
add('Seasonal', 'snowman', 'Snowman', 1, 1);

// The office's own life (docs/architecture/06-aya-busy-office.md): boards and things that show what happens in the company. Drawn by busy.ts.
add('Office life', 'gong', 'Deal gong', 1, 1);
add('Office life', 'pipeline-board', 'Pipeline board', 3, 1);
add('Office life', 'lead-mailbox', 'Mailbox for new leads', 1, 1);
add('Office life', 'scoreboard', 'Darts scoreboard', 1, 1);
add('Office life', 'event-board', 'Event board', 2, 1);
add('Office life', 'okr-thermometer', 'OKR thermometer', 1, 1);
add('Office life', 'sprint-board', 'Sprint board', 2, 1);
add('Office life', 'ticker-frame', 'News ticker', 4, 1);
add('Office life', 'launch-pad', 'Launch pad', 2, 1);

export const CATALOGUE: Record<string, Variant> = Object.fromEntries(list.map(v => [v.id, v]));
export const CATEGORIES: Category[] = ['Desks', 'Seating', 'Tables', 'Meeting', 'Storage', 'Kitchen', 'Leisure', 'Plants', 'Decor', 'Outdoor', 'Seasonal', 'Office life'];

/**
 * How a person's desk is put together, after the desk of the same person in the Gather space: the
 * kind of desk, the chair, the computer and what stands on the top. Only on a `desk` object; the
 * desk tile stays the desk tile whatever its kit. Places on the top are thirds of the 3 x 1 desk.
 */
export const DESK_TOPS = ['office', 'simple', 'industrial', 'drafting', 'protractor', 'reclaimed', 'zen', 'bauhaus', 'chippendale', 'executive', 'oval'] as const;
export type DeskTop = typeof DESK_TOPS[number];
export const DESK_CHAIRS = ['task', 'aeron', 'gamer', 'space', 'egg', 'wabi', 'parlor', 'beanbag', 'lounger', 'accent', 'director', 'zigzag', 'chippendale'] as const;
export type DeskChair = typeof DESK_CHAIRS[number];
export const DESK_TECH = ['monitor', 'dual', 'imac', 'gamer', 'dev', 'musician', 'laptop', 'dock', 'rugged', 'extra', 'retro'] as const;
export type DeskTech = typeof DESK_TECH[number];
export const DESK_ITEMS = [
  'plant', 'cactus', 'bonsai', 'blossom', 'terrarium', 'mug', 'tea', 'coffee', 'flask', 'cans', 'bottles', 'snack', 'cake',
  'headphones', 'book', 'notebook', 'papers', 'phone', 'tablet', 'lava', 'duck', 'camera', 'mic', 'teddy', 'figurine', 'orb',
  'printer3d', 'apple', 'inbox', 'fern', 'bigplant', 'candelabra', 'tombstone', 'skull', 'spider', 'deer', 'goblet', 'openbook', 'candle',
  'pizza', 'soup', 'headstone', 'nutcracker', 'ball', 'robotarm',
] as const;
export type DeskItem = typeof DESK_ITEMS[number];
/** What stands on the floor beside a desk in Gather, leaning on it or next to it: drawn with the desk. */
export const DESK_SIDES = ['guitar', 'broom', 'coffeecart', 'ham', 'beer', 'cake', 'lunchbag', 'sidetable'] as const;
/** The things beside a desk that take their tile; the small ones on the floor (a bottle, a bag) can be stepped round. */
export const DESK_SIDE_BLOCKS: ReadonlySet<string> = new Set(['guitar', 'broom', 'coffeecart', 'sidetable']);
export type DeskSide = typeof DESK_SIDES[number];
/**
 * `at`: the third of the top it stands on, 0 west to 2 east; `w` how many thirds its footprint takes
 * (a dual monitor takes two; as in Gather, the thing itself is drawn centred on its first third).
 * `back`: it stands in the row behind the desk in the Gather space, at the rear edge of the top.
 * Items of one third are listed in the order of the export; Gather draws the later ones further west.
 */
export interface DeskKit {
  top: DeskTop;
  chair: DeskChair;
  tech: { k: DeskTech; at: 0 | 1 | 2; w?: 1 | 2; back?: true }[];
  items: { k: DeskItem; at: 0 | 1 | 2; back?: true }[];
  /** Beside the desk, on the floor of the chair's row, by the column of the export: 0 to 2 under the desk (1 is the chair's), 3 east of it. */
  side?: { k: DeskSide; at: 0 | 1 | 2 | 3 }[];
}

export interface PlacedObject { id: number; v: string; x: number; y: number; kit?: DeskKit }
