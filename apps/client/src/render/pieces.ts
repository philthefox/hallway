/**
 * The furniture of the office as both levels of detail show it: which image every placed piece has
 * and where it stands. The stage draws these images in the detail level; the overview draws the very
 * same images, shrunk to its tile (overview.ts), so that zooming out never changes what a piece of
 * furniture looks like: not its colours, not its shape.
 */
import { CATALOGUE, TILE, areaAt, type CompiledFloor, type DeskChair, type DeskKit, type Layout } from '@vo/shared';
import type { DeskLight } from '../model/world.ts';
import { FURNITURE_TOP, hasFront, variantImage } from './art.ts';
import type { WorldThemeName } from './palette.ts';
import { CHAIR_IN, chairFabric, deskImages, isQuiet, type Fabric } from './world/index.ts';
import { KIT_RAISE } from './world/desk-kits.ts';

/** One image of a placed piece: a piece that covers a person has a second one in front of them. */
export interface Piece {
  /** The placed object, and its id: what picks one of the looks of its variant. */
  id: number; v: string; x: number; y: number;
  layer: 'base' | 'front';
  kind: 'desk' | 'chair' | 'thing';
  /** The desk area it stands in: its light is the light of that desk. */
  desk?: number;
  /** What a chair is covered with. */
  fabric?: Fabric;
  /** The kit of a desk, and the kind of chair of the kit at the chair in front of it. */
  kit?: DeskKit; chair?: DeskChair;
  /** A chair right under a desk: pushed in while nobody is there. */
  tucks: boolean;
  /** Where the top of its image is, in px of the art from the top of the map. */
  top: number;
  /** The order in which the pieces stand, from the back to the front: the stage's z-index. */
  z: number;
}

/** Every image of every piece of furniture on the floor, in the order of the floor's objects. */
export function piecesOf(layout: Layout, floor: CompiledFloor): Piece[] {
  const desks = floor.objects.filter(o => o.v === 'desk' || o.v === 'standing-desk');
  const deskAbove = (o: { x: number; y: number }) => desks.find(d => d.y === o.y - 1 && o.x >= d.x && o.x < d.x + (CATALOGUE[d.v]?.w ?? 3));
  const out: Piece[] = [];
  for (const o of floor.objects) {
    const v = CATALOGUE[o.v];
    if (!v) continue;
    const seat = (v.seats?.length ?? 0) > 0, chair = o.v.startsWith('chair-'), desk = o.v === 'desk' || o.v === 'standing-desk';
    const at = areaAt(floor, o.x, o.y), area = at?.kind === 'desk' ? at : null;
    const fabric = chair ? chairFabric(layout, o.x, o.y) : undefined;
    const tucks = o.v === 'chair-up' && !!area && !!deskAbove(o);
    // The desk of a person is put together as in the Gather space, and the chair at it is the chair of its kit.
    const kit = desk ? o.kit : tucks ? deskAbove(o)?.kit : undefined;
    // A desk of a kit stands on a taller canvas, for what rises above its rear edge (desk-kits.ts).
    const top = o.y * TILE - FURNITURE_TOP - (desk && o.v === 'desk' && kit ? KIT_RAISE : 0);
    const piece = (layer: 'base' | 'front', z: number): Piece => ({
      id: o.id, v: o.v, x: o.x, y: o.y, layer, kind: desk ? 'desk' : chair ? 'chair' : 'thing', tucks, top, z,
      ...(area ? { desk: area.id } : {}), ...(fabric ? { fabric } : {}), ...(desk && kit ? { kit } : {}), ...(chair && kit ? { chair: kit.chair } : {}),
    });
    out.push(piece('base', v.flat ? -1 : seat ? o.y * TILE + 2 : (o.y + v.h) * TILE - 6));
    if (hasFront(o.v)) out.push(piece('front', (o.y + 1) * TILE + 1));
  }
  return out;
}

/**
 * The light a piece is shown in: that of its desk; a desk that is nobody's place is free; everything
 * outside a desk stands as it does when nobody is there, in the colours of the day's work.
 */
export function pieceLight(p: Pick<Piece, 'desk' | 'kind'>, lights: ReadonlyMap<number, DeskLight>): DeskLight {
  if (p.desk !== undefined) return lights.get(p.desk) ?? 'quiet';
  return p.kind === 'desk' ? 'free' : 'lit';
}

/** The image of a piece in a light and a world, and how far below its `top` it is drawn (a chair pushed in). */
export function pieceImage(p: Pick<Piece, 'v' | 'id' | 'layer' | 'kind' | 'fabric' | 'kit' | 'chair' | 'tucks'>, light: DeskLight, theme: WorldThemeName): { image: HTMLCanvasElement; dy: number } {
  const quiet = isQuiet(light), seed = p.id >>> 0;
  const image = p.kind === 'desk' && p.layer === 'base'
    ? deskImages(p.v, seed, light, theme, p.kit).back
    : variantImage(p.v, p.layer, seed, theme, { fabric: p.fabric, quiet: p.kind !== 'thing' && quiet, chair: p.chair });
  return { image, dy: p.tucks && quiet ? CHAIR_IN : 0 };
}
