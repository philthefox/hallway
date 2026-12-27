/**
 * Reads the floor plan exported from a Gather space (maps/gather/gather-export.txt). Only the
 * layout is in it: where the areas are, their walls and doorways, and which catalogue item of
 * Gather stands where. No picture of Gather's art is part of it.
 *
 * Format, one section after the other:
 *
 *   DIMS <w>x<h>                       the space in tiles
 *   AREAS name|type|parentIdx|x|y|w|h|walled|doorways|floor|walls
 *                                      one line per area; parentIdx counts the lines of this list
 *                                      from 0; x, y are absolute tiles; doorways are separated by
 *                                      ':' (or ';'), each {"origin":{"x","y"},"orientation"} with
 *                                      the origin relative to the area
 *   NAMES                              then `index=catalog name@orientation`, one per line
 *   OBJS nameIdx,x,y,w,h,flags         then space separated: x, y the top left tile of the item,
 *                                      w, h its size in tiles, flags s seat, d desk, t table,
 *                                      c collides
 */
export type GatherAreaType = 'Public' | 'Common' | 'MeetingRoom' | 'Desk' | 'Team' | 'Lobby';
export type Orientation = 'Up' | 'Down' | 'Left' | 'Right';

export interface GatherDoorway { x: number; y: number; orientation: 'Horizontal' | 'Vertical' }
export interface GatherArea {
  /** The line of the area in AREAS, from 0. */
  index: number;
  name: string;
  type: GatherAreaType;
  parent: number;
  x: number; y: number; w: number; h: number;
  walled: boolean;
  doorways: GatherDoorway[];
  floor: string;
  walls: string;
}
export interface GatherObject {
  /** Catalogue name without the orientation, e.g. "Simple Chair". */
  name: string;
  orientation: Orientation;
  x: number; y: number; w: number; h: number;
  seat: boolean; desk: boolean; table: boolean; collides: boolean;
}
export interface GatherSpace { width: number; height: number; areas: GatherArea[]; objects: GatherObject[] }

export function parseGatherExport(text: string): GatherSpace {
  const lines = text.split(/\r?\n/);
  const dims = /^DIMS (\d+)x(\d+)/.exec(lines[0] ?? '');
  if (!dims) throw new Error('the export starts with "DIMS <w>x<h>"');
  const at = (prefix: string) => {
    const i = lines.findIndex(l => l.startsWith(prefix));
    if (i < 0) throw new Error(`the export has no ${prefix} section`);
    return i;
  };
  const ai = at('AREAS'), ni = at('NAMES'), oi = at('OBJS');

  const areas = lines.slice(ai + 1, ni).filter(l => l.trim()).map((line, index): GatherArea => {
    const f = line.split('|');
    if (f.length < 11) throw new Error(`area line ${index}: expected 11 fields, got ${f.length}`);
    const doorways = f[8] ? [...f[8].matchAll(/\{"origin":\{"x":(-?\d+),"y":(-?\d+)\},"orientation":"(Horizontal|Vertical)"\}/g)]
      .map(m => ({ x: Number(m[1]), y: Number(m[2]), orientation: m[3] as GatherDoorway['orientation'] })) : [];
    return {
      index, name: f[0], type: f[1] as GatherAreaType, parent: Number(f[2]),
      x: Number(f[3]), y: Number(f[4]), w: Number(f[5]), h: Number(f[6]),
      walled: f[7] === '1', doorways, floor: f[9], walls: f[10],
    };
  });

  const names = new Map<number, { name: string; orientation: Orientation }>();
  for (const line of lines.slice(ni + 1, oi)) {
    const m = /^(\d+)=(.*)@(Up|Down|Left|Right)$/.exec(line.trim());
    if (m) names.set(Number(m[1]), { name: m[2], orientation: m[3] as Orientation });
  }

  const objects = lines.slice(oi + 1).join(' ').trim().split(/\s+/).filter(Boolean).map((token): GatherObject => {
    const [n, x, y, w, h, flags = ''] = token.split(',');
    const item = names.get(Number(n));
    if (!item) throw new Error(`object ${token}: no name ${n} in NAMES`);
    return {
      ...item, x: Number(x), y: Number(y), w: Number(w), h: Number(h),
      seat: flags.includes('s'), desk: flags.includes('d'), table: flags.includes('t'), collides: flags.includes('c'),
    };
  });
  return { width: Number(dims[1]), height: Number(dims[2]), areas, objects };
}
