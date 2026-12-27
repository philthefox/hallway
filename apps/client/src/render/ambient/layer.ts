/**
 * The ambience and the pet on the map (docs/architecture/06-aya-busy-office.md), as one piece the stage
 * owns: the light of the time of day over the office, the weather in the windows and falling
 * outdoors, the pet with its bed, its bowl and the hearts of a petting.
 *
 * It reads what the office says once a frame and answers whether the picture changed; the stage
 * draws on demand and only then. Animation goes by the frames of the art, so a rainy office is
 * redrawn a few times a second, not sixty. Under reduced motion nothing moves that is only for
 * looks: the light changes in one step, no rain or snow falls (the windows still show the weather),
 * the pet stands on its tile, one still heart stands for the hearts.
 *
 * Where things go comes from the floor plan by role, never by coordinate: windows are the steel
 * windows of outer north walls (`windowTiles`), the outdoors is the ground outside every walled
 * area (`indoors`), the bed and bowl stand by their kind of furniture (`petSpots`).
 */
import { Container, Graphics, Sprite, Texture, TilingSprite } from 'pixi.js';
import { TILE, indoors, petSpots, windowTiles, type CompiledFloor, type Layout, type PetRecord, type WeatherNow } from '@vo/shared';
import type { Lod, WorldThemeName } from '../contract.ts';
import { WALL_OUTER_H, type Phase } from '../world/index.ts';
import { PET_ART, WINDOW_PANES, fallFrameAt, fallOf, fallTile, heartImage, petBedImage, petBowlImage, petFrameAt, petImage, windowFrameAt, windowImage } from './art.ts';
import { HEARTS_MS, PET_BEAT_MS, heartsAt, lightBetween, lightFor, petAt, petPose, phaseAt, type PetWalk, type Place } from './model.ts';

/** What the layer needs to know each frame, from the office and the stage. */
export interface AmbientInput {
  /** The switch of daylight and weather. */
  ambience: boolean;
  pet: PetRecord | undefined;
  weather: WeatherNow | null | undefined;
  place: Place;
  /** Wall clock (for the time of day) and frame clock (for animation), in ms. */
  now: number;
  frameNow: number;
  dt: number;
  lod: Lod;
  still: boolean;
  /** The part of the map in view, in px of the map: what is not in it is not drawn again. */
  view: { x: number; y: number; w: number; h: number };
}
/** The phase of the day is looked at again this often: it changes a few times a day. */
const PHASE_EVERY_MS = 30_000;

function texture(canvas: HTMLCanvasElement): Texture {
  const tx = Texture.from(canvas);
  tx.source.scaleMode = 'nearest';
  return tx;
}
const hex = (c: string): number => parseInt(c.replace('#', '').slice(0, 6), 16);

export class AmbientLayer {
  /** Over floor and furniture, under the signals and the tags: the light of the time of day and the weather (normal blend, flat). */
  readonly light = new Container();
  /** Rain and snow over the ground outside the building. */
  readonly outdoors = new Container();
  /** Hearts over the pet: over the figures. */
  readonly over = new Container();
  private washes = new Map<string, Sprite>();
  private fall = new TilingSprite({ texture: Texture.EMPTY, width: 1, height: 1 });
  private mask = new Graphics();
  private panes: Sprite[] = [];
  private pet = new Container();
  private petSprite = new Sprite();
  private petShadow = new Graphics();
  private bed = new Sprite();
  private bowl = new Sprite();
  private hearts: Sprite[] = [];
  private theme: WorldThemeName = 'day';
  private entities: Container | null = null;
  private floor: CompiledFloor | null = null;
  private size = { w: 1, h: 1 };
  /** Where the pet is drawn, in px of the map, and what was last drawn (a key per part: only a change draws). */
  private petAt: { x: number; y: number } | null = null;
  private walk: PetWalk | null = null;
  private shown = { light: '', panes: '', fall: '', pet: '', hearts: '', spots: '' };
  private phase: { at: number; phase: Phase; zone: string } | null = null;
  /** The light as it is now, and the change under way. */
  private lightNow = new Map<string, number>();
  private lightChange: { from: Map<string, number>; to: Map<string, number>; key: string; at: number } | null = null;
  private pats = -1;
  private patAt = -Infinity;

  constructor() {
    this.fall.visible = false;
    this.outdoors.addChild(this.fall, this.mask);
    this.outdoors.mask = this.mask;
    this.pet.addChild(this.petShadow, this.petSprite);
    this.pet.visible = false;
    this.bed.visible = this.bowl.visible = false;
  }

  /** Puts the pet, its places and the windows among the things the stage sorts by depth. */
  attach(entities: Container): void {
    this.entities = entities;
    entities.addChild(this.pet, this.bed, this.bowl);
  }

  /** The office was built (another floor plan): the windows, the ground outside and the places of the pet anew. */
  build(layout: Layout, floor: CompiledFloor): void {
    this.floor = floor;
    this.size = { w: layout.width * TILE, h: layout.height * TILE };
    this.fall.width = this.size.w; this.fall.height = this.size.h;
    for (const s of this.washes.values()) { s.width = this.size.w; s.height = this.size.h; }
    this.mask.clear();
    // Ground outside, in runs per row. Over a building below, the face of its outer north wall stands in the lower part of the
    // tile (WALL_OUTER_H): no rain falls on a wall, so there only the strip above it is outside.
    const kind = (x: number, y: number): 0 | 1 | 2 => x >= floor.width || indoors(floor, x, y) ? 0 : y + 1 < floor.height && indoors(floor, x, y + 1) ? 2 : 1;
    for (let y = 0; y < floor.height; y++) {
      let run = -1, runKind: 0 | 1 | 2 = 0;
      for (let x = 0; x <= floor.width; x++) {
        const k = kind(x, y);
        if (k === runKind) continue;
        if (runKind) this.mask.rect(run * TILE, y * TILE, (x - run) * TILE, runKind === 1 ? TILE : TILE - WALL_OUTER_H);
        run = x; runKind = k;
      }
    }
    this.mask.fill({ color: 0xffffff });
    for (const s of this.panes) s.destroy();
    this.panes = windowTiles(floor).map(([x, y]) => {
      const s = new Sprite();
      s.position.set(x * TILE + WINDOW_PANES.dx, y * TILE - WALL_OUTER_H + WINDOW_PANES.dy);
      // Just in front of the strip of the wall it sits in.
      s.zIndex = y * TILE + 0.25;
      s.visible = false;
      this.entities?.addChild(s);
      return s;
    });
    const spots = petSpots(floor);
    this.bed.position.set(spots.bed[0] * TILE + 5, spots.bed[1] * TILE + 16);
    this.bed.zIndex = spots.bed[1] * TILE + 8;
    this.bowl.position.set(spots.bowl[0] * TILE + 10, spots.bowl[1] * TILE + 20);
    this.bowl.zIndex = spots.bowl[1] * TILE + 8;
    this.petAt = null;
    this.reset();
  }

  setTheme(theme: WorldThemeName): void {
    if (theme === this.theme) return;
    this.theme = theme;
    this.reset();
  }

  /** Everything is looked at again with the next frame. */
  private reset(): void { this.shown = { light: '', panes: '', fall: '', pet: '', hearts: '', spots: '' }; }

  /** The pet's box on the map, in px of the map: its body as drawn, what a click hits and nothing around it. Null without a pet in sight. */
  petBox(): { x: number; y: number; w: number; h: number } | null {
    if (!this.pet.visible || !this.petAt) return null;
    return { x: this.petAt.x + 6, y: this.petAt.y + 12, w: 20, h: 18 };
  }
  /** For the probe of the tests: how many hearts are up, and whether the windows show the weather. */
  get heartCount(): number { return this.hearts.length; }
  /** How often the pet asked for a redraw, for the probe of the tests: never while it is out of view. */
  petDraws = 0;
  get windowsShown(): boolean { return this.panes.some(s => s.visible); }
  /** Whether a point of the map (px) is on the pet. */
  hits(wx: number, wy: number): boolean {
    const b = this.petBox();
    return !!b && wx >= b.x && wx <= b.x + b.w && wy >= b.y && wy <= b.y + b.h;
  }

  /** Brings everything to this frame. Returns whether the picture changed. */
  frame(i: AmbientInput): boolean {
    if (!this.floor) return false;
    const detail = i.lod !== 'overview';
    if (!this.phase || i.now - this.phase.at > PHASE_EVERY_MS || this.phase.zone !== `${i.place.timeZone}|${i.place.sun?.rise}|${i.place.sun?.set}`) {
      this.phase = { at: i.now, phase: phaseAt(i.now, i.place), zone: `${i.place.timeZone}|${i.place.sun?.rise}|${i.place.sun?.set}` };
    }
    let changed = this.frameLight(i, detail);
    changed = this.frameWeather(i, detail) || changed;
    changed = this.framePet(i, detail) || changed;
    return changed;
  }

  private frameLight(i: AmbientInput, detail: boolean): boolean {
    const weather = i.ambience ? i.weather ?? null : null;
    const target = i.ambience && detail ? lightFor(this.phase!.phase, weather?.kind ?? null, this.theme) : new Map<string, number>();
    const key = [...target].map(([c, a]) => `${c}:${a}`).join(',');
    if (!this.lightChange || this.lightChange.key !== key) {
      // A new light: from what lies there now, in steps. The theme or the overview changes at once.
      const atOnce = !this.shown.light;
      this.lightChange = { from: atOnce ? target : new Map(this.lightNow), to: target, key, at: i.frameNow };
    }
    const now = lightBetween(this.lightChange.from, this.lightChange.to, i.frameNow - this.lightChange.at, i.still);
    const drawn = [...now].map(([c, a]) => `${c}:${a}`).join(',') + `|${this.theme}`;
    if (drawn === this.shown.light) return false;
    this.shown.light = drawn;
    this.lightNow = now;
    for (const [c, s] of this.washes) if (!now.has(c)) s.visible = false;
    for (const [c, a] of now) {
      let s = this.washes.get(c);
      if (!s) {
        s = new Sprite(Texture.WHITE);
        s.tint = hex(c);
        s.width = this.size.w; s.height = this.size.h;
        this.washes.set(c, s);
        this.light.addChild(s);
      }
      s.alpha = a;
      s.visible = true;
    }
    return true;
  }

  private frameWeather(i: AmbientInput, detail: boolean): boolean {
    let changed = false;
    const w = i.ambience && detail && this.theme !== 'plan' ? i.weather ?? null : null;
    // The windows: the sky by weather and time of day, in the Day world. The Evening keeps its lit windows (06, 3.14); no weather known: the glass as painted.
    const phase = this.phase!.phase;
    const sky = w && this.theme === 'day' ? w : null;
    const frame = sky ? windowFrameAt(sky.kind, phase, i.frameNow, i.still) : 0;
    const panes = sky ? `${sky.kind}|${phase}|${frame}|${this.theme}` : 'none';
    if (panes !== this.shown.panes) {
      this.shown.panes = panes;
      const tx = sky ? texture(windowImage(sky.kind, phase, frame, this.theme)) : null;
      for (const s of this.panes) { s.visible = !!tx; if (tx) s.texture = tx; }
      changed = true;
    }
    // Outdoors: rain and snow fall over the ground outside. Not under reduced motion: the windows say it still.
    const what = w && !i.still ? fallOf(w.kind) : null;
    const ff = what ? fallFrameAt(what, i.frameNow) : 0;
    const fall = what ? `${what}|${ff}|${this.theme}` : 'none';
    if (fall !== this.shown.fall) {
      this.shown.fall = fall;
      this.fall.visible = !!what;
      if (what) this.fall.texture = texture(fallTile(what, ff, this.theme));
      changed = true;
    }
    return changed;
  }

  private framePet(i: AmbientInput, detail: boolean): boolean {
    // No creatures in the plan or the overview (06, 2.4).
    const pet = i.pet, shown = !!pet && detail && this.theme !== 'plan';
    let changed = false;
    const spots = `${shown}|${this.theme}`;
    if (spots !== this.shown.spots) {
      this.shown.spots = spots;
      this.bed.visible = this.bowl.visible = shown;
      if (shown) { this.bed.texture = texture(petBedImage(this.theme)); this.bowl.texture = texture(petBowlImage(this.theme)); }
      changed = true;
    }
    if (!pet) {
      if (this.pet.visible || this.hearts.length) { this.pet.visible = false; this.dropHearts(); changed = true; }
      this.petAt = null; this.pats = -1; this.shown.pet = '';
      return changed;
    }
    // Where it is drawn: on its way from the last tile to the one the office names, in steps on the beat.
    const to = { x: pet.x * TILE, y: pet.y * TILE };
    if (!this.walk || this.walk.to.x !== to.x || this.walk.to.y !== to.y) this.walk = { from: this.petAt ? { ...this.petAt } : to, to, at: i.frameNow };
    const step = petAt(this.walk, i.frameNow, i.still);
    this.petAt = { x: step.x, y: step.y };
    // Out of view it is not drawn again: no redraw for a pet nobody sees (one tile of slack).
    const v = i.view, seen = step.x + 2 * TILE > v.x && step.x - TILE < v.x + v.w && step.y + 2 * TILE > v.y && step.y - TILE < v.y + v.h;
    const pose = petPose(pet, step.walking);
    // Walking, the frames go with its steps; else by the clock of the art, on the beat.
    const frame = step.walking ? step.beat % 4 : petFrameAt(pet.kind, pose, Math.floor(i.frameNow / PET_BEAT_MS) * PET_BEAT_MS, i.still);
    const x = step.x, y = step.y;
    if (!seen && this.pet.visible === shown && this.shown.pet) { this.pats = pet.pats; return changed; }
    const key = `${shown}|${pet.kind}|${pose}|${frame}|${x}|${y}|${this.theme}`;
    if (key !== this.shown.pet) {
      this.shown.pet = key;
      this.pet.visible = shown;
      this.petSprite.texture = texture(petImage(pet.kind, pose, frame, this.theme));
      // The feet on the lower middle of the tile.
      this.pet.position.set(x + TILE / 2 - PET_ART.anchor[0], y + TILE - 4 - PET_ART.anchor[1]);
      // Just behind a person who stands on the same row.
      this.pet.zIndex = y + TILE - 6;
      // The figure shadow of 03, 10 x 3.
      this.petShadow.clear().ellipse(PET_ART.anchor[0], PET_ART.anchor[1], 5, 1.5).fill({ color: 0x000000, alpha: this.theme === 'evening' ? 0.3 : 0.16 });
      changed = true;
    }
    // Petted: the hearts, for everyone. Not for what was petted before the page came.
    if (this.pats >= 0 && pet.pats > this.pats) this.patAt = i.frameNow;
    this.pats = pet.pats;
    const drawn = this.frameHearts(i, shown) || changed;
    if (drawn) this.petDraws++;
    return drawn;
  }

  private frameHearts(i: AmbientInput, shown: boolean): boolean {
    // On the beat, like everything else that moves for looks.
    const t = Math.floor((i.frameNow - this.patAt) / PET_BEAT_MS) * PET_BEAT_MS;
    const list = shown && this.petAt ? heartsAt(t, i.still) : [];
    const key = list.map(h => `${h.dx},${h.dy},${h.alpha}`).join(';');
    if (key === this.shown.hearts) return false;
    this.shown.hearts = key;
    if (!list.length) { this.dropHearts(); if (t >= HEARTS_MS) this.patAt = -Infinity; return true; }
    const tx = texture(heartImage(this.theme));
    while (this.hearts.length < list.length) { const s = new Sprite(tx); this.over.addChild(s); this.hearts.push(s); }
    while (this.hearts.length > list.length) this.hearts.pop()!.destroy();
    const head = { x: Math.round(this.petAt!.x) + TILE / 2 - 4, y: Math.round(this.petAt!.y) + TILE - 4 - PET_ART.anchor[1] - 6 };
    list.forEach((h, n) => { const s = this.hearts[n]; s.texture = tx; s.position.set(head.x + h.dx, head.y + h.dy); s.alpha = h.alpha; });
    return true;
  }

  private dropHearts(): void { for (const s of this.hearts) s.destroy(); this.hearts = []; }

  destroy(): void {
    this.dropHearts();
    for (const s of this.panes) s.destroy();
    this.panes = [];
  }
}
