/**
 * The life of the office on the map (docs/architecture/06-aya-busy-office.md): darts in the board and the slate of
 * the leaderboard, the score over the table football, steam over the coffee bar while people gather
 * in the kitchen, the posters of the event board, the OKR thermometers, beetles for open bugs at the
 * desks of the people they are assigned to, the sprint board and the check mark over who finished a
 * task, the team plant, balloons for who is new and a cake for a birthday. Owned by the busy layer,
 * whose parent, probe log and boxes it shares. Pure drawing: what is shown comes from the record
 * `busy/main`, what plays from the lines of the office.
 */
import { Container, Sprite, Texture } from 'pixi.js';
import { TILE, placeBeetles, type BusyItem, type BusyLine, type BusyRecord } from '@vo/shared';
import type { LifeSite, LifeSites } from '../model/busySites.ts';
import { okrLevel, sprintLevel } from '../model/busy.ts';
import type { WorldThemeName } from './contract.ts';
import { FURNITURE_TOP } from './art.ts';
import { BUSY, EVENT_SLOTS, busyFrameAt, busyImage, restState, type BusyName } from './world/busy.ts';

/** What the life of the office asks the stage: whose desk is where, where a figure stands, how many are in an area. */
export interface LifeWorld {
  /** The desk area of a member, or null. */
  deskOf(memberId: string): number | null;
  /** Where a member's figure stands, px of the map (its feet), or null when it is not drawn. */
  figureOf(memberId: string): { x: number; y: number } | null;
  /** How many people are in an area now. */
  peopleIn(areaId: number): number;
  /** The coffee machine began to steam: the page may give its sound. */
  onSteam?(): void;
  /** Whether a point of the map (px) is in the window or near it: what is out of sight is not stepped. */
  inView?(x: number, y: number): boolean;
  /** The beat of the world (it counts up four times a second): beetles step with the figures, not between them. */
  beat?(): number;
}

/** A box of the life of the office for the page (ui/busy/BusyOverlay.tsx). */
export interface LifeBox { id: string; key: string; x: number; y: number; w: number; h: number; text?: string; item?: BusyItem; memberId?: string }

const tex = (canvas: HTMLCanvasElement): Texture => { const t = Texture.from(canvas); t.source.scaleMode = 'nearest'; return t; };
const STILL_MS = 1200;
/** Beetles step on the beat of the world: a quarter of a second (stage.ts BEAT). */
const BEETLE_BEAT_MS = 250;
/** A beetle walks this far around its desk, px, at this pace (px per second). */
const BEETLE_ROAM = 14, BEETLE_PACE = 8;
/** People in the kitchen from whom the coffee machine steams. */
export const STEAM_FROM = 2;
const hash = (s: string) => { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) | 0; return Math.abs(h); };

interface Anim { name: BusyName; state: string; t0: number; sprite: Sprite; dur?: number; look?: number; own?: boolean; move?: (p: number, s: Sprite) => void; done?: () => void }
interface Beetle { sprite: Sprite; item: BusyItem; home: { x: number; y: number }; phase: number; look: number; x: number; y: number; dir: string; frame: number }

export class LifeLayer {
  private sites: LifeSites | null = null;
  private record: BusyRecord | null = null;
  private theme: WorldThemeName = 'day';
  private sprites = new Map<string, Sprite>();
  private beetles = new Map<string, Beetle>();
  private beetleBeat = -1;
  private anims: Anim[] = [];
  private steaming = false;
  private steamFrame = -1;
  private lastLook = 0;
  private stale = true;

  constructor(private parent: Container, private reduced: () => boolean, private note: (what: string) => void, private world: LifeWorld) {}

  build(sites: LifeSites, theme: WorldThemeName): void {
    for (const s of this.sprites.values()) s.destroy();
    for (const b of this.beetles.values()) b.sprite.destroy();
    for (const a of this.anims) if (a.own) a.sprite.destroy();
    this.sprites.clear(); this.beetles.clear(); this.anims = [];
    this.sites = sites; this.theme = theme; this.steaming = false;
    this.stale = true;
  }
  setTheme(theme: WorldThemeName): void { if (theme !== this.theme) { this.theme = theme; this.stale = true; } }
  setRecord(r: BusyRecord | null): void { if (r !== this.record) { this.record = r; this.stale = true; } }
  siteMap(): LifeSites | null { return this.sites; }
  /** Where each beetle crawls (bug id → desk area or null for the corner), for tests. */
  beetleHomes(): Record<string, { x: number; y: number }> { return Object.fromEntries([...this.beetles].map(([id, b]) => [id, b.home])); }
  get moving(): boolean { return this.anims.length > 0 || this.stale || this.steaming; }

  /** Something happened: its thing plays. */
  play(line: BusyLine, now: number): void {
    const s = this.sites, on = this.record?.on;
    if (!s || !on) return;
    const reduced = this.reduced(), plan = this.theme === 'plan';
    switch (line.kind) {
      case 'darts': {
        if (!on.darts) break;
        const board = s.dartboard;
        if (board) {
          const bx = board.x * TILE + 17, by = board.y * TILE - 9;
          const hit = () => this.oneShot('darts', 'dartboard-darts', 'thud', now + (reduced ? 0 : 450));
          if (!reduced && !plan) this.fly('dart', 'fly', bx + 3 * TILE, by - 6, now, 450, (p, sp) => sp.position.set(bx + 3 * TILE * (1 - p), by - 6 - Math.sin(p * Math.PI) * 12 + 6 * p), hit);
          else hit();
        }
        this.oneShot('scoreboard', 'scoreboard', 'update', now, 0);
        break;
      }
      case 'foosball':
        if (!on.foosball) break;
        this.oneShot('foosball', 'foosball-score', 'goal', now);
        this.oneShot('scoreboard', 'scoreboard', 'update', now, 1);
        break;
      case 'event':
        if (on.events) this.oneShot('poster-0', 'event-poster', 'new', now, 0, 4000);
        break;
      case 'okrRise': case 'okr': {
        if (!on.okr) break;
        const i = (this.record?.okr ?? []).findIndex(k => k.id === line.item?.id);
        const site = s.okr[i < 0 ? 0 : i];
        if (!site) break;
        const x = site.x * TILE + 16, y = site.y * TILE - FURNITURE_TOP;
        if (line.kind === 'okr') {
          this.oneShot(`okr-${i < 0 ? 0 : i}`, 'okr-thermometer', 'goal', now, undefined, 2000);
          if (!reduced && !plan) this.fly('fireworks', 'burst', x, y - 4, now, 800);
        } else if (!reduced && !plan) for (let k = 0; k < 3; k++) this.fly('trail-puff', 'fade', x + (k - 1) * 3, y + 6 - k * 6, now + k * 200, 600, (p, sp) => sp.position.set(x + (k - 1) * 3, y + 6 - k * 6 - p * 10));
        break;
      }
      case 'taskDone': {
        if (!on.sprint) break;
        const id = line.memberId;
        const at = id ? this.world.figureOf(id) ?? this.deskSpot(id) : null;
        if (at) this.fly('check-pop', 'pop', at.x, at.y - TILE - 10, now, 1500);
        break;
      }
      case 'sprintDone':
        if (on.sprint && s.sprint && !reduced && !plan) this.fly('fireworks', 'burst', s.sprint.x * TILE + TILE, s.sprint.y * TILE - FURNITURE_TOP, now, 800);
        break;
      case 'streak': this.note('streak-plant:grow'); break;
      case 'welcome': this.note('balloons:bob'); break;
      case 'birthday': this.note('birthday-cake:flame'); break;
      default: break;
    }
    this.stale = true;
  }

  step(now: number): boolean {
    let changed = false;
    if (this.stale) { this.stale = false; this.apply(now); changed = true; }
    const reduced = this.reduced();
    // The coffee machine steams while people gather in the kitchen (looked at once a second).
    if (now - this.lastLook > 1000) {
      this.lastLook = now;
      const s = this.sites, on = this.record?.on;
      const steam = !!(s?.coffee && s.kitchenId != null && on?.coffee && this.world.peopleIn(s.kitchenId) >= STEAM_FROM);
      if (steam !== this.steaming) { this.steaming = steam; if (steam) { this.note('steam:loop'); this.world.onSteam?.(); } this.apply(now); changed = true; }
    }
    if (this.steaming) {
      const sp = this.sprites.get('steam');
      const f = busyFrameAt('steam', 'loop', now, reduced);
      if (sp && f !== this.steamFrame) { this.steamFrame = f; sp.texture = tex(busyImage('steam', 'loop', f, this.theme)); changed = true; }
    }
    // Beetles crawl round their desk, slowly, all on the beat of the world (4 steps a second at most,
    // so beetles at rest cost at most 4 pictures a second however many there are); one out of sight is
    // not stepped. With reduced motion they sit still.
    const beat = this.world.beat ? this.world.beat() : Math.floor(now / BEETLE_BEAT_MS);
    if (!reduced && beat !== this.beetleBeat) { this.beetleBeat = beat; const at = beat * BEETLE_BEAT_MS; for (const b of this.beetles.values()) {
      if (this.world.inView && !this.world.inView(b.home.x, b.home.y)) continue;
      const t = at / 1000 * BEETLE_PACE / BEETLE_ROAM + b.phase;
      const x = Math.round(b.home.x + Math.cos(t) * BEETLE_ROAM), y = Math.round(b.home.y + Math.sin(t) * BEETLE_ROAM * 0.4);
      const frame = busyFrameAt('beetle', 'walk-right', at, false);
      if (x === b.x && y === b.y && frame === b.frame) continue;
      const dx = x - b.x, dy = y - b.y;
      const dir = Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? 'walk-right' : 'walk-left') : (dy >= 0 ? 'walk-down' : 'walk-up');
      b.x = x; b.y = y; b.frame = frame;
      b.dir = dir;
      b.sprite.texture = tex(busyImage('beetle', dir, frame, this.theme, { look: b.look }));
      this.place(b.sprite, 'beetle', x, y);
      b.sprite.zIndex = y;
      changed = true;
    } }
    if (this.anims.length) {
      const keep: Anim[] = [], list = this.anims;
      this.anims = [];
      for (const a of list) {
        const ms = now - a.t0;
        if (ms < 0) { if (a.own) a.sprite.visible = false; keep.push(a); continue; }
        a.sprite.visible = true;
        const dur = a.dur ?? Infinity;
        let f: number;
        if (reduced) f = ms < Math.min(dur, STILL_MS) ? busyFrameAt(a.name, a.state, 0, true) : -1;
        else { f = busyFrameAt(a.name, a.state, ms % 60_000, false); if (ms >= dur) f = -1; }
        if (f < 0) { a.done?.(); if (a.own) a.sprite.destroy(); else this.stale = true; changed = true; continue; }
        a.sprite.texture = tex(busyImage(a.name, a.state, f, this.theme, { look: a.look }));
        if (a.move && a.dur) a.move(Math.min(1, ms / a.dur), a.sprite);
        keep.push(a);
        changed = true;
      }
      // What ended may have started the next (a beetle that ran off vanishes).
      this.anims = keep.concat(this.anims);
    }
    return changed;
  }

  boxes(): LifeBox[] {
    const s = this.sites, r = this.record, on = r?.on;
    if (!s || !r || !on) return [];
    const out: LifeBox[] = [];
    const obj = (id: string, site: LifeSite, text?: string) => out.push({ id, key: id, x: site.x * TILE, y: site.y * TILE - FURNITURE_TOP, w: site.w * TILE, h: TILE + FURNITURE_TOP, text });
    if (this.games(r)) { if (s.scoreboard) obj('scoreboard', s.scoreboard); }
    if (on.darts && r.darts && s.dartboard) obj('dartboard', s.dartboard, String(r.darts.matches.length));
    if (on.foosball && r.foosball?.last && s.foosball) obj('foosball', s.foosball, r.foosball.last.score ?? '');
    if (on.events && s.eventBoard) obj('events', s.eventBoard, String((r.events ?? []).length));
    if (on.okr) (r.okr ?? []).slice(0, s.okr.length).forEach((k, i) => obj(`okr-${i}`, s.okr[i], String(k.progress ?? 0)));
    if (on.sprint && r.sprint && s.sprint) obj('sprint', s.sprint, `${r.sprint.done}/${r.sprint.total}`);
    if (on.streak && r.streak && s.plant) obj('plant', s.plant, String(r.streak.days));
    if (on.bugs && r.bugs?.total && s.bugCorner) out.push({ id: 'bugs', key: 'bugs', x: s.bugCorner.x - 16, y: s.bugCorner.y - 26, w: 32, h: 30, text: String(r.bugs.total) });
    for (const [id, b] of this.beetles) out.push({ id: 'beetle', key: `beetle-${id}`, x: b.x - 9, y: b.y - 12, w: 18, h: 14, text: id, item: b.item });
    const desk = (kind: 'cake' | 'balloons', ids: readonly string[], dx: number) => {
      for (const m of ids) { const at = this.deskSpot(m); if (at) out.push({ id: kind, key: `${kind}-${m}`, x: at.x + dx - 10, y: at.y - 34, w: 20, h: 30, text: m, memberId: m }); }
    };
    if (on.birthday) desk('cake', r.people?.birthday ?? [], -18);
    if (on.welcome) desk('balloons', r.people?.welcome ?? [], 18);
    return out;
  }

  // ---- inside -------------------------------------------------------------------------------------------

  /** Whether a game is being played: darts with a match or a leader, foosball with a match or a leader. The slate stands only then. */
  private games(r: BusyRecord): boolean {
    const d = r.on.darts && r.darts && (r.darts.matches.length > 0 || r.darts.leaders.length > 0);
    const f = r.on.foosball && r.foosball && (!!r.foosball.last || r.foosball.leaders.length > 0);
    return !!(d || f);
  }
  private deskSpot(memberId: string): { x: number; y: number } | null {
    const d = this.world.deskOf(memberId);
    return d == null ? null : this.sites?.desks.get(d) ?? null;
  }
  /** Puts a sprite of a thing with an anchor at a point of the map. */
  private place(s: Sprite, name: BusyName, x: number, y: number): void {
    const art = BUSY[name];
    s.position.set(x - art.anchor[0], y - art.anchor[1]);
  }
  private sprite(key: string, name: BusyName, state: string, at: { x: number; y: number }, z: number, o: { look?: number; site?: LifeSite } = {}): Sprite {
    let s = this.sprites.get(key);
    if (!s) { s = new Sprite(); this.parent.addChild(s); this.sprites.set(key, s); }
    if (!this.anims.some(a => a.sprite === s)) s.texture = tex(busyImage(name, state, 0, this.theme, { look: o.look }));
    if (o.site) s.position.set(o.site.x * TILE, o.site.y * TILE - FURNITURE_TOP); else this.place(s, name, at.x, at.y);
    s.zIndex = z;
    // Where the floor plan's furniture draws the thing at rest, the sprite shows only while it plays.
    s.visible = !(o.site?.drawn && state === restState(name) && !this.anims.some(a => a.sprite === s));
    return s;
  }
  private hide(prefix: string): void { for (const [k, s] of this.sprites) if (k === prefix || k.startsWith(`${prefix}-`)) s.visible = false; }

  private apply(now: number): void {
    const s = this.sites, r = this.record, on = r?.on;
    if (!s || !r || !on) { for (const sp of this.sprites.values()) sp.visible = false; for (const id of [...this.beetles.keys()]) this.dropBeetle(id, now, false); return; }
    const z = (site: LifeSite) => (site.y + 1) * TILE - 6 + 0.3;
    const games = this.games(r);
    if (games && s.scoreboard) {
      this.sprite('scoreboard', 'scoreboard', 'idle', { x: 0, y: 0 }, z(s.scoreboard), { site: s.scoreboard, look: on.darts && r.darts ? 0 : 1 });
      const leader = (on.darts ? r.darts?.leaders[0] : undefined) ?? (on.foosball ? r.foosball?.leaders[0] : undefined);
      if (leader) this.sprite('crown', 'leader-crown', 'idle', { x: s.scoreboard.x * TILE + 16, y: s.scoreboard.y * TILE - FURNITURE_TOP - 2 }, z(s.scoreboard) + 0.1);
      else this.hide('crown');
    } else { this.hide('scoreboard'); this.hide('crown'); }
    if (on.darts && r.darts?.matches.length && s.dartboard) {
      const n = Math.min(3, r.darts.matches.length);
      const sp = this.sprite('darts', 'dartboard-darts', `d${n}`, { x: 0, y: 0 }, z(s.dartboard) + 0.1);
      sp.position.set(s.dartboard.x * TILE, s.dartboard.y * TILE - FURNITURE_TOP);
    } else this.hide('darts');
    if (on.foosball && r.foosball?.last && s.foosball) this.sprite('foosball', 'foosball-score', 'idle', { x: s.foosball.x * TILE + TILE, y: s.foosball.y * TILE - FURNITURE_TOP - 2 }, (s.foosball.y + 2) * TILE);
    else this.hide('foosball');
    if (this.steaming && s.coffee) this.sprite('steam', 'steam', 'loop', { x: s.coffee.x * TILE + 20, y: s.coffee.y * TILE - 10 }, z(s.coffee) + 0.2);
    else this.hide('steam');
    if (on.events && s.eventBoard) {
      this.sprite('board', 'event-board', 'idle', { x: 0, y: 0 }, z(s.eventBoard), { site: s.eventBoard });
      const events = (r.events ?? []).slice(0, EVENT_SLOTS.length);
      this.hide('poster');
      events.forEach((_, i) => {
        const slot = EVENT_SLOTS[i], sp = this.sprite(`poster-${i}`, 'event-poster', 'rest', { x: 0, y: 0 }, z(s.eventBoard!) + 0.1, { look: i % 4 });
        sp.position.set(s.eventBoard!.x * TILE + slot.x, s.eventBoard!.y * TILE - FURNITURE_TOP + slot.y);
        sp.visible = true;
      });
    } else { this.hide('board'); this.hide('poster'); }
    this.hide('okr');
    if (on.okr) (r.okr ?? []).slice(0, s.okr.length).forEach((k, i) => {
      this.sprite(`okr-${i}`, 'okr-thermometer', `l${okrLevel(k.progress ?? 0)}`, { x: 0, y: 0 }, z(s.okr[i]), { site: s.okr[i] });
    });
    if (on.sprint && r.sprint && s.sprint) this.sprite('sprint', 'sprint-board', `p${sprintLevel(r.sprint.done, r.sprint.total)}`, { x: 0, y: 0 }, z(s.sprint), { site: s.sprint });
    else this.hide('sprint');
    if (on.streak && r.streak && s.plant) this.sprite('plant', 'streak-plant', `s${Math.max(0, Math.min(5, r.streak.stage))}`, { x: s.plant.x * TILE + 16, y: s.plant.y * TILE + 28 }, z(s.plant));
    else this.hide('plant');
    // Balloons for who is new, a cake and a garland for a birthday, at their desk.
    this.hide('balloons'); this.hide('cake'); this.hide('garland');
    if (on.welcome) for (const m of r.people?.welcome ?? []) { const at = this.deskSpot(m); if (at) this.sprite(`balloons-${m}`, 'balloons', 'bob', { x: at.x + 18, y: at.y }, at.y + TILE).visible = true; }
    if (on.birthday) for (const m of r.people?.birthday ?? []) {
      const at = this.deskSpot(m);
      if (!at) continue;
      this.sprite(`cake-${m}`, 'birthday-cake', 'flame', { x: at.x - 18, y: at.y }, at.y + TILE).visible = true;
      const g = this.sprite(`garland-${m}`, 'garland', 'sway', { x: 0, y: 0 }, at.y + TILE);
      g.position.set(at.x - 32, at.y - 40); g.visible = true;
    }
    // Beetles: the open bugs, at the desks of their assignees or in the corner.
    const want = on.bugs && r.bugs ? placeBeetles(r.bugs.items, m => this.world.deskOf(m)).shown : [];
    const seen = new Set<string>();
    const corner = new Map<number | null, number>();
    for (const { bug, desk } of want) {
      const base = desk != null ? s.desks.get(desk) ?? null : s.bugCorner;
      if (!base) continue;
      const n = corner.get(desk) ?? 0; corner.set(desk, n + 1);
      const home = { x: base.x + (n % 2 ? 10 : -10), y: base.y + (desk != null ? 20 : 0) + Math.floor(n / 2) * 6 };
      seen.add(bug.id);
      const b = this.beetles.get(bug.id);
      if (b) { b.item = bug; b.home = home; if (this.reduced()) { b.x = home.x; b.y = home.y; this.place(b.sprite, 'beetle', home.x, home.y); } continue; }
      const sp = new Sprite(tex(busyImage('beetle', 'walk-right', 0, this.theme, { look: hash(bug.id) % 3 })));
      this.parent.addChild(sp);
      this.place(sp, 'beetle', home.x, home.y);
      sp.zIndex = home.y;
      this.beetles.set(bug.id, { sprite: sp, item: bug, home, phase: (hash(bug.id) % 628) / 100, look: hash(bug.id) % 3, x: home.x, y: home.y, dir: 'walk-right', frame: 0 });
    }
    for (const id of [...this.beetles.keys()]) if (!seen.has(id)) this.dropBeetle(id, now, on.bugs);
  }

  /** A beetle whose bug was closed scurries off and vanishes (only while the feature is on: switched off, it is just gone). */
  private dropBeetle(id: string, now: number, scurry: boolean): void {
    const b = this.beetles.get(id);
    if (!b) return;
    this.beetles.delete(id);
    if (!scurry) { b.sprite.destroy(); return; }
    this.note('beetle:vanish');
    const from = { x: b.x, y: b.y };
    if (this.reduced()) { this.anims.push({ name: 'beetle', state: 'vanish', t0: now, sprite: b.sprite, own: true, look: b.look, dur: STILL_MS }); return; }
    this.anims.push({ name: 'beetle', state: 'walk-right', t0: now, sprite: b.sprite, own: false, look: b.look, dur: 700, move: (p, sp) => this.place(sp, 'beetle', from.x + p * 40, from.y), done: () => {
      this.anims.push({ name: 'beetle', state: 'vanish', t0: performance.now(), sprite: b.sprite, own: true, look: b.look, dur: 300 });
    } });
  }

  /** A state that plays once on a thing that stands (its sprite), then back to what the record says. */
  private oneShot(key: string, name: BusyName, state: string, t0: number, look?: number, dur?: number): void {
    const s = this.sprites.get(key);
    this.note(`${name}:${state}`);
    if (!s) return;
    this.anims = this.anims.filter(a => a.sprite !== s);
    s.visible = true;
    const st = BUSY[name].states[state as keyof typeof BUSY[typeof name]['states']] as { frames: number; ms: number } | undefined;
    this.anims.push({ name, state, t0, sprite: s, look, dur: dur ?? (st ? st.frames * st.ms : STILL_MS) });
  }
  /** A sprite that exists only while it flies. */
  private fly(name: BusyName, state: string, x: number, y: number, t0: number, dur: number, move?: (p: number, s: Sprite) => void, done?: () => void): void {
    this.note(`${name}:${state}`);
    const s = new Sprite(tex(busyImage(name, state, 0, this.theme)));
    const art = BUSY[name];
    s.pivot.set(art.anchor[0], art.anchor[1]);
    s.position.set(x, y);
    s.zIndex = 1e7;
    s.visible = false;
    this.parent.addChild(s);
    this.anims.push({ name, state, t0, sprite: s, dur, move, own: true, done });
  }
}
