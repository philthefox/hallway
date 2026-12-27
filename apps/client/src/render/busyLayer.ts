/**
 * The busy office on the map (docs/architecture/06-aya-busy-office.md): the gong, the pipeline wall with its notes, the lead
 * mailbox, the launch pad and its rocket, the reception bell and the Flurfunk sign, and what flies
 * when something happens (confetti, paper planes, smoke). Owned by the stage: its sprites stand among
 * the furniture (depth by row) and go with the detail level. Text (the ticker line, "+3", a badge)
 * is not drawn here: the page lays it over the map in screen space (ui/busy/BusyOverlay.tsx) at the
 * boxes this layer reports.
 */
import { Container, Sprite, Texture } from 'pixi.js';
import { TILE, type BusyLine, type BusyRecord, type CompiledFloor, type Layout } from '@vo/shared';
import { boardColumns, freshKeys, notePlaces, EffectQueue, FRESH_MS, type EffectKind } from '../model/busy.ts';
import { resolveSites, SITE_ART, type SiteId, type Sites } from '../model/busySites.ts';
import type { WorldThemeName } from './contract.ts';
import { LifeLayer, type LifeBox, type LifeWorld } from './lifeLayer.ts';
import { FURNITURE_TOP } from './art.ts';
import { BUSY, busyFrameAt, busyImage, pipelineColumns, restState, STAGE_COLOURS, TICKER_WINDOW, type BusyName } from './world/busy.ts';

/** A box of the busy office on the map, in px of the map. The stage turns it into screen px. */
export interface BusyBox {
  id: SiteId | 'more' | 'badge' | 'burst' | 'tickerText' | LifeBox['id']; key: string; x: number; y: number; w: number; h: number; text?: string; item?: LifeBox['item']; memberId?: string;
  /** When its thing last changed (performance.now()), while that is less than `FRESH_MS` ago: the page gives it a short cue. */
  fresh?: number;
  /** Screen px per px of the map, set by the stage: the page hides the small tags when the map is far away. */
  zoom?: number;
}


const tex = (canvas: HTMLCanvasElement): Texture => { const t = Texture.from(canvas); t.source.scaleMode = 'nearest'; return t; };
/** How long a one-shot shows its still frame under reduced motion (06, 2.4). */
const STILL_MS = 1200;
const FLY_MS = 2600, ROCKET_MS = 2200, ROCKET_BACK_MS = 30_000, BADGE_MS = 600_000, BURST_MS = 5000;

interface Anim { name: BusyName; state: string; t0: number; sprite: Sprite; quiet?: boolean; reducedHold?: number; done?: () => void; move?: (p: number, s: Sprite) => void; dur?: number; look?: number }

export class BusyLayer {
  private sites: Sites | null = null;
  private sprites = new Map<string, Sprite>();
  private notes: Sprite[] = [];
  private anims: Anim[] = [];
  private queue = new EffectQueue();
  private record: BusyRecord | null = null;
  private theme: WorldThemeName = 'day';
  private noteColumn = new Map<string, number>();
  private lifted = new Map<string, number>();
  private more: BusyBox[] = [];
  private badge: { text: string; until: number } | null = null;
  private burst: { n: number; until: number } | null = null;
  private rocketAway = 0;
  private stale = true;
  /** When each box last changed (`freshKeys`). */
  private fresh = new Map<string, number>();
  /** What played, in order, the last 50 (`name:state`): for the probe of the tests. */
  private log: string[] = [];
  played(): readonly string[] { return this.log; }
  private note(what: string): void { this.log.push(what); if (this.log.length > 50) this.log.shift(); }

  /**
   * `quietAt`: whether the tile lies where nobody is (a desk with its light off), so that a thing
   * there takes the quiet palette like the furniture around it.
   */
  /** The life of the office (round two): drawn by its own layer, among the same furniture. */
  private life: LifeLayer;
  constructor(private parent: Container, private reduced: () => boolean, private quietAt: (x: number, y: number) => boolean = () => false, world: LifeWorld = { deskOf: () => null, figureOf: () => null, peopleIn: () => 0 }) {
    this.life = new LifeLayer(parent, reduced, what => this.note(what), world);
  }

  build(layout: Layout, floor: CompiledFloor, theme: WorldThemeName): void {
    this.theme = theme;
    for (const s of this.sprites.values()) s.destroy();
    this.sprites.clear();
    this.clearNotes();
    for (const a of this.anims) a.sprite.destroy();
    this.anims = [];
    this.sites = resolveSites(layout, floor);
    this.life.build(this.sites.life, theme);
    this.stale = true;
    this.apply();
  }
  setTheme(theme: WorldThemeName): void { this.life.setTheme(theme); if (theme !== this.theme) { this.theme = theme; this.stale = true; this.apply(); } }
  setRecord(r: BusyRecord | null): void { this.life.setRecord(r); if (r !== this.record) { this.record = r; this.stale = true; this.apply(); } }
  /** Where the beetles crawl, px (tests). */
  beetleHomes(): Record<string, { x: number; y: number }> { return this.life.beetleHomes(); }
  /** Where things stand, for the page (tests, the overlay). */
  siteMap(): Sites | null { return this.sites; }

  /** Something happened: its thing on the map plays. */
  play(line: BusyLine, now = performance.now()): void {
    const s = this.sites?.sites, on = this.record?.on;
    if (!s || !on) return;
    this.life.play(line, now);
    for (const k of freshKeys(line, this.record)) this.fresh.set(k, now);
    const reduced = this.reduced(), plan = this.theme === 'plan';
    if (line.kind === 'dealWon' && on.gong && s.gong) {
      this.oneShot('gong', 'strike', 'idle', now);
      const at = this.sites!.sales ?? { x: s.gong.x * TILE + 16, y: s.gong.y * TILE };
      if (!reduced && !plan) this.effect('confetti', () => this.fly('confetti', 'burst', at.x, at.y - 3 * TILE, now, 800, undefined, () => this.queue.done('confetti')));
    } else if (line.kind === 'lead' && on.mailbox && s.mailbox) {
      this.oneShot('mailbox', 'drop', null, now);
    } else if (line.kind === 'campaign' && on.planes && !reduced && !plan) {
      const from = this.sites!.sales, to = this.sites!.entrance;
      if (from && to) this.effect('planes', () => {
        const dir = to.x >= from.x ? 'fly-right' : 'fly-left';
        for (let i = 0; i < 3; i++) this.fly('paper-plane', dir, from.x + i * 10, from.y - i * 8, now + i * 250, FLY_MS, (p, sp) => {
          sp.position.set(from.x + (to.x - from.x) * p + i * 10, from.y + (to.y - from.y) * p - Math.sin(p * Math.PI) * 48 - i * 8);
        }, i === 2 ? () => this.queue.done('planes') : undefined);
      });
    } else if (line.kind === 'org' && on.rocket && s.launch) {
      this.badge = { text: String(line.params.org ?? ''), until: now + BADGE_MS };
      if (!reduced && !plan && !this.rocketAway) this.effect('rocket', () => this.launch(now));
    } else if ((line.kind === 'signup' || line.kind === 'signups') && on.bell && s.bell) {
      this.oneShot('bell', 'ding', 'idle', now);
      const n = line.kind === 'signups' ? Number(line.count ?? line.params.count ?? 1) : 1;
      if (n > 1) this.burst = { n, until: now + BURST_MS };
    }
    // A quiet line (a key result that rose, a task done) is not on the ticker: the sign does not flash for it.
    if (on.ticker && s.ticker && line.kind !== 'okrRise' && line.kind !== 'taskDone') this.oneShot('ticker', 'new', 'idle', now);
    this.stale = true;
  }

  /** Steps what is moving; true when the picture changed. */
  step(now: number): boolean {
    let changed = this.life.step(now) || this.stale;
    this.stale = false;
    if (this.badge && now > this.badge.until) { this.badge = null; changed = true; }
    if (this.burst && now > this.burst.until) { this.burst = null; changed = true; }
    if (this.rocketAway && now > this.rocketAway) { this.rocketAway = 0; this.apply(); changed = true; }
    for (const [id, until] of this.lifted) if (now > until) { this.lifted.delete(id); this.stale = true; }
    if (this.stale) { this.stale = false; this.apply(); changed = true; }
    if (!this.anims.length) return changed;
    const reduced = this.reduced();
    const keep: Anim[] = [];
    for (const a of this.anims) {
      const ms = now - a.t0;
      if (ms < 0) { a.sprite.visible = false; keep.push(a); continue; }
      a.sprite.visible = true;
      let f: number;
      if (a.dur !== undefined) f = ms < a.dur ? busyFrameAt(a.name, a.state, ms % 10_000, reduced) : -1;
      else if (reduced) f = ms < (a.reducedHold ?? STILL_MS) ? (a.name === 'lead-mailbox' ? 4 : 1) : -1;
      else f = busyFrameAt(a.name, a.state, ms, false);
      if (f < 0) { a.done?.(); continue; }
      a.sprite.texture = tex(busyImage(a.name, a.state, f, this.theme, { look: a.look, quiet: a.quiet }));
      if (a.move && a.dur) a.move(Math.min(1, ms / a.dur), a.sprite);
      keep.push(a);
      changed = true;
    }
    if (keep.length !== this.anims.length) changed = true;
    this.anims = keep;
    return changed;
  }
  /** Whether something is moving: the stage keeps drawing while it is. */
  get moving(): boolean { return this.anims.length > 0 || this.stale || this.lifted.size > 0 || this.life.moving; }

  /** The boxes for the page: one per thing on the map (to click and to read), and the texts on them. */
  boxes(now = performance.now()): BusyBox[] {
    const s = this.sites?.sites, on = this.record?.on, r = this.record;
    if (!s || !on || !r) return [];
    const out: BusyBox[] = [];
    const obj = (id: SiteId, w = SITE_ART[id].w) => { const at = s[id]!; return { x: at.x * TILE, y: at.y * TILE - FURNITURE_TOP, w: w * TILE, h: TILE + FURNITURE_TOP }; };
    if (on.gong && s.gong) out.push({ id: 'gong', key: 'gong', ...obj('gong') });
    if (on.pipeline && s.pipeline && r.pipeline) { out.push({ id: 'pipeline', key: 'pipeline', ...obj('pipeline') }); out.push(...this.more); }
    if (on.mailbox && s.mailbox) out.push({ id: 'mailbox', key: 'mailbox', ...obj('mailbox'), text: String(r.leads.count) });
    if (on.rocket && s.launch) {
      out.push({ id: 'launch', key: 'launch', ...obj('launch') });
      if (this.badge) out.push({ id: 'badge', key: 'badge', x: s.launch.x * TILE, y: s.launch.y * TILE - FURNITURE_TOP - 14, w: 2 * TILE, h: 12, text: this.badge.text });
    }
    if (on.bell && s.bell) {
      const b = s.bell, x = b.px !== undefined ? b.px - 11 : b.x * TILE + 5, y = b.py !== undefined ? b.py - 18 : b.y * TILE - 4;
      out.push({ id: 'bell', key: 'bell', x, y, w: 22, h: 20 });
      if (this.burst && now < this.burst.until) out.push({ id: 'burst', key: 'burst', x: x + 14, y: y - 8, w: 16, h: 10, text: String(this.burst.n) });
    }
    if (on.ticker && s.ticker) {
      const t = obj('ticker');
      out.push({ id: 'ticker', key: 'ticker', ...t });
      out.push({ id: 'tickerText', key: 'tickerText', x: t.x + TICKER_WINDOW.x, y: t.y + TICKER_WINDOW.y, w: TICKER_WINDOW.w, h: TICKER_WINDOW.h });
    }
    out.push(...this.life.boxes());
    for (const b of out) { const t = this.fresh.get(b.key); if (t !== undefined && now - t < FRESH_MS) b.fresh = t; }
    return out;
  }

  // ---- inside -------------------------------------------------------------------------------------------

  /**
   * A thing that stands. Where the floor plan places it itself (`fromLayout`), the furniture of the
   * stage draws its rest state already: the sprite is kept but hidden then, and shows only in another
   * state (a full mailbox, a wall of five columns, the empty pad) and while a one-shot plays.
   */
  private sprite(key: string, name: BusyName, state: string, x: number, y: number, z: number, look?: number, site?: SiteId): Sprite {
    let s = this.sprites.get(key);
    if (!s) { s = new Sprite(); this.parent.addChild(s); this.sprites.set(key, s); }
    const art = BUSY[name];
    const at = site ? this.sites?.sites[site] : undefined;
    const quiet = at ? this.quietAt(at.x, at.y) : this.quietAt(Math.floor(x / TILE), Math.floor((y + FURNITURE_TOP) / TILE));
    s.texture = tex(busyImage(name, state, 0, this.theme, { look, quiet }));
    // Things with a footprint are given the top-left of their image, like furniture; the others their anchor point.
    if ('tiles' in art && art.tiles) s.position.set(x, y); else s.position.set(x - art.anchor[0], y - art.anchor[1]);
    s.zIndex = z;
    s.visible = !(at?.fromLayout && state === restState(name));
    return s;
  }
  private hide(key: string): void { const s = this.sprites.get(key); if (s) s.visible = false; }
  private clearNotes(): void { for (const n of this.notes) n.destroy(); this.notes = []; this.more = []; }

  /** Puts everything where the record says, in the theme's colours. Animations draw over it. */
  private apply(): void {
    const s = this.sites?.sites, r = this.record, on = r?.on;
    const objAt = (id: SiteId) => ({ x: s![id]!.x * TILE, y: s![id]!.y * TILE - FURNITURE_TOP, z: (s![id]!.y + 1) * TILE - 6 + 0.25 });
    const animated = (key: string) => this.anims.some(a => a.sprite === this.sprites.get(key));
    if (!s || !on) { for (const k of this.sprites.keys()) this.hide(k); this.clearNotes(); return; }
    if (on.gong && s.gong) { const a = objAt('gong'); if (!animated('gong')) this.sprite('gong', 'gong', 'idle', a.x, a.y, a.z, undefined, 'gong'); } else this.hide('gong');
    if (on.mailbox && s.mailbox) {
      const a = objAt('mailbox'), n = r!.leads.count;
      if (!animated('mailbox')) this.sprite('mailbox', 'lead-mailbox', n <= 0 ? 'empty' : n === 1 ? 'one' : n === 2 ? 'two' : 'many', a.x, a.y, a.z, undefined, 'mailbox');
    } else this.hide('mailbox');
    if (on.ticker && s.ticker) { const a = objAt('ticker'); if (!animated('ticker')) this.sprite('ticker', 'ticker-frame', 'idle', a.x, a.y, a.z, undefined, 'ticker'); } else this.hide('ticker');
    if (on.rocket && s.launch) {
      const a = objAt('launch');
      this.sprite('launch', 'launch-pad', this.rocketAway ? 'clear' : 'ready', a.x, a.y, a.z, undefined, 'launch');
      if (!this.rocketAway && !animated('rocket')) this.sprite('rocket', 'rocket', 'ready', a.x + TILE, a.y + FURNITURE_TOP + 14, a.z + 0.1);
      else if (this.rocketAway && !animated('rocket')) this.hide('rocket');
    } else { this.hide('launch'); this.hide('rocket'); }
    if (on.bell && s.bell) {
      const b = s.bell;
      if (!animated('bell')) this.sprite('bell', 'reception-bell', 'idle', b.px ?? b.x * TILE + 16, b.py ?? b.y * TILE + 20, (b.z ?? (b.y + 1) * TILE) + 1);
    } else this.hide('bell');
    this.clearNotes();
    if (on.pipeline && s.pipeline && r!.pipeline) {
      const a = objAt('pipeline'), { cols, columns } = boardColumns(r!.pipeline);
      this.sprite('pipeline', 'pipeline-board', `cols-${cols}`, a.x, a.y, a.z, undefined, 'pipeline');
      const rects = pipelineColumns(cols), seen = new Map<string, number>();
      columns.forEach((stage, i) => {
        if (!stage) return;
        const won = i === columns.length - 1, look = won ? STAGE_COLOURS.length - 1 : Math.max(0, i - (columns.length - Math.min(columns.length, STAGE_COLOURS.length)));
        const places = notePlaces(rects[i], stage.deals.length);
        stage.deals.slice(0, places.length).forEach((d, k) => {
          seen.set(d.id, i);
          const before = this.noteColumn.get(d.id);
          if (before !== undefined && before !== i && !this.reduced()) this.lifted.set(d.id, performance.now() + 600);
          const n = new Sprite(tex(busyImage('pipeline-note', this.lifted.has(d.id) ? 'lift' : won ? 'won' : 'rest', 0, this.theme, { look })));
          n.position.set(a.x + places[k].x, a.y + places[k].y);
          n.zIndex = a.z + 0.01;
          this.parent.addChild(n);
          this.notes.push(n);
        });
        if (stage.total > places.length) {
          const c = rects[i];
          this.more.push({ id: 'more', key: `more-${stage.id}`, x: a.x + c.x, y: a.y + c.y + c.h - 6, w: c.w, h: 8, text: String(stage.total - places.length) });
        }
      });
      this.noteColumn = seen;
    } else this.hide('pipeline');
  }

  /** A state that plays once on a thing that stands, then goes back to its rest (`back`) or to what the record says (null). */
  private oneShot(id: SiteId, state: string, back: string | null, now: number): void {
    const key = id === 'mailbox' ? 'mailbox' : id;
    const s = this.sprites.get(key);
    // Hidden at rest where the floor plan draws it (`sprite`): it still plays.
    if (!s) return;
    const name: BusyName = ({ gong: 'gong', mailbox: 'lead-mailbox', bell: 'reception-bell', ticker: 'ticker-frame', pipeline: 'pipeline-board', launch: 'launch-pad' } as const)[id];
    this.anims = this.anims.filter(a => a.sprite !== s);
    this.note(`${name}:${state}`);
    const at = this.sites?.sites[id];
    this.anims.push({ name, state, t0: now, sprite: s, quiet: at ? this.quietAt(at.x, at.y) : false, done: () => { this.stale = true; } });
    void back;
  }
  private effect(kind: EffectKind, run: () => void): void { this.queue.request(kind, run); }
  /** A sprite that exists only while it flies, at the depth of the air. */
  private fly(name: BusyName, state: string, x: number, y: number, t0: number, dur: number, move?: (p: number, s: Sprite) => void, done?: () => void): void {
    this.note(`${name}:${state}`);
    const s = new Sprite(tex(busyImage(name, state, 0, this.theme)));
    const art = BUSY[name];
    s.pivot.set(art.anchor[0], art.anchor[1]);
    s.position.set(x, y);
    s.zIndex = 1e7;
    s.visible = false;
    this.parent.addChild(s);
    this.anims.push({ name, state, t0, sprite: s, dur, move, done: () => { s.destroy(); done?.(); } });
  }
  /** The rocket: ignites, lifts off with a trail of puffs over smoke, and stands on its pad again a while later. */
  private launch(now: number): void {
    const pad = this.sites!.sites.launch!, x = pad.x * TILE + TILE, y = pad.y * TILE + 14;
    const r = this.sprites.get('rocket');
    if (r) r.visible = false;
    this.rocketAway = now + ROCKET_BACK_MS;
    this.fly('launch-smoke', 'billow', x, y + 4, now + 300, 900);
    this.fly('rocket', 'fly', x, y, now, ROCKET_MS, (p, s) => { s.position.set(x, y - (p < 0.15 ? 0 : (p - 0.15) * (p - 0.15) * 900)); }, () => this.queue.done('rocket'));
    for (let i = 0; i < 4; i++) this.fly('trail-puff', 'fade', x, y - 30 - i * 40, now + 700 + i * 250, 600);
    this.stale = true;
  }
}
