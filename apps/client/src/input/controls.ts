import { DX, DY, PATH_MAX_NODES, RUN_STEP_MS, STEP_MS, TURN_TAP_MS, canStep, findPath, tileDistance, type Dir } from '@vo/shared';
import { idleAway } from './idle.ts';
import { t } from '../i18n/index.ts';
import { office } from '../net/office.ts';
import type { Stage } from '../render/stage.ts';
import { selPaneEscapesFromOutside, ui } from '../store.ts';
import { enterPresses } from '../model/deck.ts';
import type { Lod } from '../render/contract.ts';
import { MAP_MARK, clickReturnsToMap, commandOf, typingIn, escapeActs, escapeGoesTo, lookAfterClick, mapKeysAct, paletteKey, noteClicked, pointerClick, walkDir, watchInput } from './focus.ts';
import { DEFAULT_ZOOM, MIN_ZOOM } from './zoom.ts';
import { pageWalkGoesOn, walkOn } from './walk.ts';
import { standsAtDoor, toggleFeierabend, undoFeierabend } from './feierabend.ts';
import { isUndoKey } from '../model/feierabend.ts';

/** The button of the deck, as the Enter key of the map needs it: whether it is the filled one, since when it stands as it does, and how to press it. */
export interface DeckButton { primary: boolean; since: number; press(): void }

declare global {
  interface Window { voDesktop?: { idleSeconds(): Promise<number>; onShortcut(fn: (name: string) => void): void; setStatus(s: string): void; signIn(): void } }
}

/** Keyboard steps, double click to walk, Shift to run, shortcuts and the idle timer. */
export class Controls {
  private held: Dir[] = [];
  private nextStepAt = 0;
  private alternate = false;
  /** Shift is held (or was, when the walk to a target was asked for by a double click): steps are taken at running speed. */
  private run = false;
  private path: Dir[] = [];
  /** Where a walk of the page's own leads ("Go there", a double click), how often it was taken up again, and the walks of the office asked for when it began (walk.ts). */
  private goal: { x: number; y: number; tries: number; walks: number } | null = null;
  private lastInput = performance.now();
  private away = false;
  private idleTimer = 0;
  /** The map the zoom keys and buttons act on. There is none until the floor is up. */
  private stage: Stage | null = null;
  /** The zoom the map is set to, the middle of its view and how much detail it draws, for the buttons next to it. */
  view: { zoom: number; x: number; y: number; min: number; lod: Lod } = { zoom: DEFAULT_ZOOM, x: 0, y: 0, min: MIN_ZOOM, lod: 'near' };
  private viewWatchers = new Set<() => void>();
  /** The button of the deck while there is one, told by the dock. */
  private deck: DeckButton | null = null;

  /** Called by the floor with its map, once that is drawn. */
  attach(stage: Stage): void {
    this.stage = stage;
    const told = () => { for (const fn of this.viewWatchers) fn(); };
    stage.onView = v => { this.view = { zoom: v.zoom, x: v.x, y: v.y, min: v.min, lod: v.lod }; told(); };
    this.view = { ...this.view, lod: stage.lod() };
    told();
  }
  /** One step in (1) or out (-1). */
  zoom(dir: 1 | -1): void { this.stage?.zoomBy(dir); }
  /** The whole office in view. */
  fit(): void { this.stage?.fit(); }
  /** The whole office in view, and back to the person from there. */
  overview(): void { this.stage?.toggleOverview(); }
  /** Told by the dock whenever the button of its deck appears, changes or goes. */
  setDeck(deck: DeckButton | null): void { this.deck = deck; }
  /** Told by a hint of the first visit while it is shown: what Escape does when nothing else takes it. Null when the hint goes. */
  setHintEscape(skip: (() => void) | null): void { this.hintEscape = skip; }
  private hintEscape: (() => void) | null = null;
  /** Calls back whenever `view` changed. Returns how to stop. */
  watchView(fn: () => void): () => void { this.viewWatchers.add(fn); return () => { this.viewWatchers.delete(fn); }; }

  start(): () => void {
    const down = (e: KeyboardEvent) => this.keyDown(e);
    const up = (e: KeyboardEvent) => this.keyUp(e);
    const blur = () => { this.held = []; this.run = false; };
    const active = () => { this.lastInput = performance.now(); };
    // What the person last used, a key or the pointer: noted before anything on the page can stop the event (`watchInput`).
    const unwatch = watchInput(window);
    const click = (e: MouseEvent) => this.clicked(e);
    window.addEventListener('click', click, true);
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    window.addEventListener('pointerdown', active);
    window.addEventListener('pointermove', active);
    this.idleTimer = window.setInterval(() => void this.checkIdle(), 10000);
    window.voDesktop?.onShortcut(name => this.shortcut(name));
    return () => {
      unwatch();
      window.removeEventListener('click', click, true);
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', blur);
      window.removeEventListener('pointerdown', active);
      window.removeEventListener('pointermove', active);
      clearInterval(this.idleTimer);
    };
  }

  /** Puts the focus on the map, where the keys act. From a list or a bar that is what Escape does. */
  focusMap(): boolean {
    const map = document.querySelector<HTMLElement>(`[${MAP_MARK}]`);
    map?.focus({ preventScroll: true });
    return !!map;
  }

  /**
   * A click with the mouse, a finger or a pen on a button around the map: once it has done its work,
   * the focus goes back to the map, so that the keys walk again (`clickReturnsToMap` says when).
   * A click by keyboard is left alone: the focus of whoever walks the page with Tab stays where it is.
   */
  private clicked(e: MouseEvent): void {
    if (!pointerClick(e as MouseEvent & { pointerType?: string })) return;
    const button = (e.target as HTMLElement | null)?.closest?.<HTMLElement>('button, a[href], [role="button"]') ?? null;
    noteClicked(button);
    if (!button) return;
    // After the click was handled and the page drawn again: then it shows whether something opened.
    // Not when a key came in the meantime: the focus is where that key put it (`lookAfterClick`).
    lookAfterClick(fn => setTimeout(fn, 0), () => {
      const at = document.activeElement;
      if (clickReturnsToMap(button, { dialog: !!ui().dialog || !!document.querySelector('[aria-modal="true"]'), focus: at as HTMLElement | null, focusIsButton: at === button })) this.focusMap();
    });
  }

  /** Whether something lies over the office that keeps the keys to itself: a dialog, the full view, the tour. */
  private under(): boolean {
    return !!ui().dialog || !!ui().full || !!document.querySelector('[aria-modal="true"]');
  }
  /** What `under` said when the key that is held now went down: a key that repeats (walking) does not look through the page again. */
  private wasUnder = false;
  /** Set while Escape is handed to what lies on top, so that it is not handed on again should nobody take it. */
  private handing = false;

  /**
   * Escape that nobody with the focus took (the focus is on the page itself, on the map, on a
   * button elsewhere) goes to what lies on top: the topmost modal, else a pane opened when asked
   * for (a docked pane takes Escape only from inside, `selPaneEscapesFromOutside`). It is given to
   * that element as its own key, so each closes the way it does with the focus inside.
   */
  private escape(e: KeyboardEvent, at: HTMLElement | null): boolean {
    if (this.handing || e.defaultPrevented) return false;
    const modals = () => document.querySelectorAll<HTMLElement>('[aria-modal="true"]');
    const to = escapeGoesTo(e, { focus: at, modal: () => modals().length > 0, pane: selPaneEscapesFromOutside(ui()) });
    if (!to) return false;
    const top = to === 'modal' ? [...modals()].at(-1) : document.getElementById('vo-pane');
    // It came from inside: that one saw the key already and left it.
    if (!top || (at && top.contains(at))) return to === 'modal';
    this.handing = true;
    try { top.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true })); } finally { this.handing = false; }
    e.preventDefault();
    return true;
  }


  private keyDown(e: KeyboardEvent): void {
    this.lastInput = performance.now();
    // Which key means what, and from where, is decided in one place (`commandOf`): the keys of the map
    // act with the focus on the map or on nothing, + - and 0 also on the zoom control, and anywhere
    // else a key belongs to what is focused, with Escape leading back to the map.
    const at = e.target as HTMLElement | null;
    // Looked for on the page at most once per key, and not again while the key repeats.
    let known: boolean | null = null;
    const under = (): boolean => known ??= e.repeat ? this.wasUnder : (this.wasUnder = this.under());
    if (this.escape(e, at)) return;
    // Ctrl or ⌘ with K: the one place that opens and closes the palette by key.
    const palette = paletteKey(e, { palette: ui().palette, dialog: ui().dialog, full: ui().full, modal: () => !!document.querySelector('[aria-modal="true"]:not([data-testid="palette"])') });
    if (palette) { e.preventDefault(); ui().set({ palette: palette === 'open' }); return; }
    // Ctrl or ⌘ with Z while the toast of "Feierabend" is up: undone. Not in a field, where it undoes the typing.
    if (ui().undo && isUndoKey(e) && !typingIn(at) && !under()) { e.preventDefault(); undoFeierabend(); return; }
    // Shift pressed while already walking starts to run: with the arrow keys, and on the way to where a double click sent the figure.
    if (e.key === 'Shift') { if (mapKeysAct(at) && !under()) this.run = true; return; }
    const command = commandOf(e, at, under);
    if (!command) return;
    switch (command.kind) {
      case 'walk': {
        // Out for the day by hand: nobody to walk. The bar's "Ich bin wieder da" says how to come back (docs/architecture/08-presence-end-of-day.md).
        if (ui().out === 'hand') { e.preventDefault(); if (!e.repeat) this.nudgeBack(); return; }
        this.run = e.shiftKey;
        const dir = command.dir as Dir;
        e.preventDefault();
        if (e.repeat || this.held.includes(dir)) return;
        this.held.push(dir);
        this.path = [];
        this.goal = null;
        const me = office.me;
        const now = performance.now();
        if (me && me.dir !== dir && this.held.length === 1 && !me.seated) {
          // A short tap turns without stepping. Holding on starts to walk. Sitting, a key stands up and steps at once: sitting faces the chair's way.
          office.act('move.face', { dir });
          this.nextStepAt = Math.max(this.nextStepAt, now + TURN_TAP_MS);
        } else {
          // Already facing that way: step at once, so a quick tap is not lost between two frames.
          this.frame(now);
        }
        return;
      }
      // A menu or a popover that closed on this Escape has put the focus back where it came from: it stays there.
      case 'toMap': if (!e.defaultPrevented && this.focusMap()) e.preventDefault(); return;
      case 'palette': e.preventDefault(); ui().set({ palette: true }); return;
      case 'zoomIn': e.preventDefault(); this.zoom(1); return;
      case 'zoomOut': e.preventDefault(); this.zoom(-1); return;
      case 'overview': e.preventDefault(); this.overview(); return;
      case 'feierabend': toggleFeierabend(); return;
      case 'busy': this.shortcut('busy'); return;
      case 'brb': this.shortcut('brb'); return;
      case 'focus': this.shortcut('focus'); return;
      case 'hand': this.shortcut('hand'); return;
      case 'toDesk': this.toDesk(); return;
      case 'interact': this.interact(); return;
      case 'list': ui().openPane({ kind: 'rooms' }, { focus: true }); return;
      case 'keys': ui().set({ dialog: 'shortcuts' }); return;
      // A card that is open goes first, then the conversation.
      case 'escape': {
        const does = escapeActs({ card: !!ui().selected, talking: !!office.myGroup(), hint: !!this.hintEscape });
        if (does === 'card') ui().set({ selected: null }); else if (does === 'hint') this.hintEscape?.(); else this.leave();
        return;
      }
      case 'enter': {
        const deck = this.deck;
        if (deck && enterPresses({ primary: deck.primary, since: deck.since, now: performance.now() })) { e.preventDefault(); deck.press(); }
        return;
      }
    }
  }

  /** Walks to the person's desk, or says how to get one. */
  toDesk(): void {
    const me = office.me;
    if (!me) return;
    if (me.deskId == null) { if (me.role !== 'guest') ui().toast(t('toast.noDesk')); return; }
    office.act('move.toDesk');
  }

  private keyUp(e: KeyboardEvent): void {
    // Shift let go: walking again. Only Shift pressed on the map starts to run (`keyDown`), not a capital typed in a field on the way.
    if (!e.shiftKey) this.run = false;
    const dir = walkDir(e.code);
    if (dir !== undefined) this.held = this.held.filter(d => d !== dir);
  }

  shortcut(name: string): void {
    const me = office.me;
    if (!me) return;
    // The desktop wrapper may still send "mic" and "cam": microphone and camera belong to Teams now, so those do nothing.
    if (name === 'busy') office.act('presence.setBusy', { busy: me.status !== 'busy' });
    // Be right back, or back again: the one switches the other off (shared/actions.ts).
    else if (name === 'brb') office.act('presence.setBrb', { brb: me.status !== 'brb' });
    // Focusing, until ended (the Ich menu also offers it for a while), or not any more.
    else if (name === 'focus') office.act('presence.setFocus', { focus: me.status !== 'focus', minutes: null });
    // A hand is raised in a conversation and nowhere else. One that is still up outside (the conversation ended) can be taken down.
    else if (name === 'hand') { if (office.myGroup() || me.handRaised) office.act('social.raiseHand', { raised: !me.handRaised }); }
  }

  /** The bar of someone out for the day shakes its button once: walking does not bring them back, that button does. */
  nudgeBack(): void {
    const btn = document.querySelector<HTMLElement>('[data-testid="feierabend-back"]');
    if (!btn) return;
    btn.classList.remove('is-nudged'); void btn.offsetWidth; btn.classList.add('is-nudged');
  }

  /** Waves at the person in front. At the entrance door: "Feierabend machen?". Sitting needs no key: a figure that stops on a chair sits down (the office decides it). */
  interact(): void {
    const me = office.me, floor = office.floor;
    if (!me || !floor) return;
    if (ui().out === 'hand') { this.nudgeBack(); return; }
    if (!ui().out && me.role !== 'guest' && standsAtDoor()) { ui().set({ doorAsk: true }); return; }
    const fx = me.x + DX[me.dir], fy = me.y + DY[me.dir];
    const other = office.mirror.members().find(m => m.online && m.id !== me.id && m.x === fx && m.y === fy);
    if (other) office.act('social.wave', { memberId: other.id });
  }

  /** Steps out of the current conversation: two tiles in the direction that leads away from the others. */
  leave(): void {
    const me = office.me, floor = office.floor, group = office.myGroup();
    if (!me || !floor || !group) return;
    const others = group.memberIds.filter(id => id !== me.id).map(id => office.mirror.member(id)).filter(Boolean) as { x: number; y: number }[];
    let best: Dir | null = null, bestScore = -1;
    for (const dir of [0, 1, 2, 3] as Dir[]) {
      if (!canStep(floor, me.x, me.y, dir)) continue;
      const p = { x: me.x + DX[dir] * 2, y: me.y + DY[dir] * 2 };
      const score = Math.min(...others.map(o => tileDistance(p, o)));
      if (score > bestScore) { bestScore = score; best = dir; }
    }
    if (best !== null) { this.path = [best, best]; this.goal = null; }
  }

  /**
   * Walks to a tile along the shortest way. With `run` (Shift held at the double click) the way is run; Shift pressed or let go
   * on the way changes that from the next step on. False when there is no way there.
   */
  walkTo(x: number, y: number, run = false): boolean {
    const me = office.me, floor = office.floor;
    if (!me || !floor) return false;
    const path = findPath(floor, me.x, me.y, x, y, PATH_MAX_NODES);
    if (!path) return false;
    this.path = path;
    this.goal = { x, y, tries: 0, walks: office.walksAsked };
    this.run = run;
    return true;
  }

  /** Walks into an area, to the free tile closest to its middle that can be reached. False if there is none. */
  walkToArea(areaId: number, run = false): boolean {
    const me = office.me, floor = office.floor;
    const area = floor?.areas.find(a => a.id === areaId);
    if (!me || !floor || !area) return false;
    const cx = area.x + (area.w - 1) / 2, cy = area.y + (area.h - 1) / 2;
    const tiles: [number, number][] = [];
    for (let y = area.y; y < area.y + area.h; y++) for (let x = area.x; x < area.x + area.w; x++) tiles.push([x, y]);
    tiles.sort((a, b) => Math.hypot(a[0] - cx, a[1] - cy) - Math.hypot(b[0] - cx, b[1] - cy));
    // Most rooms answer on the first tile. The limit keeps a walled-off room from freezing the page.
    for (const [x, y] of tiles.slice(0, 24)) {
      const path = findPath(floor, me.x, me.y, x, y, PATH_MAX_NODES);
      if (path) { this.path = path; this.goal = { x, y, tries: 0, walks: office.walksAsked }; this.run = run; return true; }
    }
    return false;
  }

  /** Called every frame. Sends at most one step per step interval. */
  frame(now: number): void {
    const me = office.me;
    if (!me || !office.connected || now < this.nextStepAt) return;
    // Out for the day by hand: looking around, not walking (docs/architecture/08-presence-end-of-day.md).
    if (ui().out === 'hand') { this.path = []; this.goal = null; return; }
    let dir: Dir | undefined;
    if (this.held.length) {
      const last = this.held[this.held.length - 1], prev = this.held[this.held.length - 2];
      // Two keys at a right angle alternate step by step, which reads as a diagonal.
      const diagonal = prev !== undefined && (DX[last] === 0) !== (DX[prev] === 0);
      this.alternate = !this.alternate;
      dir = diagonal && this.alternate ? prev : last;
    } else {
      // A walk of the office asked for since the page's walk began goes first: the rest of the page's way is dropped (walk.ts).
      if (!pageWalkGoesOn(this.goal, office.walksAsked)) { this.path = []; this.goal = null; }
      if (!this.path.length && this.goal) {
        // The planned steps are spent short of the goal: on from where the office has the figure (walk.ts).
        const goal = this.goal, again = walkOn(office.floor!, me, goal, office.mirror.pendingCount, goal.tries);
        if (again) { this.path = again; goal.tries++; } else if (office.mirror.pendingCount === 0) this.goal = null;
      }
      dir = this.path.shift();
    }
    if (dir === undefined) return;
    const before = `${me.x},${me.y}`;
    // Running is a step every RUN_STEP_MS, twice as fast: the office allows that much (STEP_BUCKET) and shows it to everybody.
    office.act('move.step', { dir, run: this.run });
    const after = office.me;
    if (!this.held.length && after && `${after.x},${after.y}` === before) this.path = [];
    this.nextStepAt = now + (this.run ? RUN_STEP_MS : STEP_MS);
  }

  private async checkIdle(): Promise<void> {
    const me = office.me;
    if (!me || !office.connected) return;
    // The desktop wrapper reports the idle time of the whole machine, if the user allowed it.
    const system = window.voDesktop ? await window.voDesktop.idleSeconds().catch(() => -1) : -1;
    const away = idleAway(system);
    if (away === null) return;
    if (away !== this.away) {
      this.away = away;
      office.act('presence.report', { state: away ? 'away' : 'active' });
    }
  }
}

export const controls = new Controls();
