/**
 * The hints package: the first visit, over the map.
 *
 * The office opens dark and its lights come on, the camera travels to the person, and then up to
 * three hints follow, one at a time: walk, talk, find. A hint says one thing and goes away when the
 * person has done it. It is not a dialog: it takes no focus, the office stays usable underneath,
 * and it stands next to what it is about without covering the person's own name or a lit desk.
 * `replayFirst()` of the store starts all of it again.
 *
 * The slot the hints live in has no size (shell.css): a hint places itself in px from the origin
 * of the map area, so nothing transparent lies over the map.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useT } from '../../i18n/start.ts';
import { firstDue, firstWithMap, hintDone, hintPlace, hintSteps, lightsOrder, type Box, type HintPlace, type HintStep } from '../../model/firstVisit.ts';
import { teamsQuestion, tourMark, tourSeen } from '../../model/places.ts';
import { office } from '../../net/office.ts';
import { TOUR_KEY } from '../../net/target.ts';
import { ui, useOffice, useUi } from '../../store.ts';
import { Button } from '../kit/Button.tsx';
import { reducedMotion } from '../kit/motion.ts';
import { controls } from '../../input/controls.ts';
import { announce } from '../shell/Announcer.tsx';
import { isNarrow } from '../shell/breakpoints.ts';
import { currentInsets } from '../shell/insets.ts';
import { stage } from '../shell/stageRef.ts';

/** Who has seen the first visit on this device (`TOUR_KEY`: gone at sign-out with the rest of what the browser keeps about a person). */
const kept = (): string | null => { try { return localStorage.getItem(TOUR_KEY); } catch { return null; } };
const keep = (value: string): void => { try { localStorage.setItem(TOUR_KEY, value); } catch { /* storage is off: the first visit comes again next time */ } };

/** How long a hint that was followed stays before the next one comes. */
const NEXT_MS = 700;
/** How often a hint looks where it stands while nothing tells it to: the beat of the office. */
const LOOK_MS = 250;
/** The size a hint is taken to have before it was measured. */
const GUESS = { w: 296, h: 104 };

/** The map area, and a box of the page in its px. */
const mapArea = (): HTMLElement | null => document.querySelector<HTMLElement>('[data-testid="map"]');
function inMap(el: Element | null, map: DOMRect): Box | null {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return r.width && r.height ? { x: r.left - map.left, y: r.top - map.top, w: r.width, h: r.height } : null;
}

/** What a hint is about and what it must not cover, in px of the map area. */
function scene(step: HintStep): { anchor: Box | null; avoid: Box[]; bounds: Box; area: Box } | null {
  const s = stage(), map = mapArea()?.getBoundingClientRect();
  if (!s || !map) return null;
  const selfId = office.selfId, avoid: Box[] = [];
  const own = s.screenOf({ kind: 'member', id: selfId });
  if (own) avoid.push(own);
  let nearest: Box | null = null, best = Infinity;
  const me = office.me;
  for (const m of office.mirror.members()) {
    if (!m.online || m.waiting) continue;
    // The desk of everyone who is in is lit: a hint keeps off it.
    if (m.deskId != null) { const desk = s.screenOf({ kind: 'room', areaId: m.deskId }); if (desk) avoid.push(desk); }
    if (m.id === selfId || !me) continue;
    const box = s.screenOf({ kind: 'member', id: m.id });
    if (!box) continue;
    avoid.push(box);
    const d = Math.abs(m.x - me.x) + Math.abs(m.y - me.y);
    if (d < best) { best = d; nearest = box; }
  }
  // The clear part of the map area: what the chrome around it leaves, as the shell reported it to the map.
  const inset = currentInsets(), pad = 8;
  const bounds = { x: inset.left + pad, y: inset.top + pad, w: 0, h: 0 };
  bounds.w = Math.max(0, map.width - inset.right - pad - bounds.x);
  bounds.h = Math.max(0, map.height - inset.bottom - pad - bounds.y);
  const find = step === 'find' ? inMap(document.querySelector('[data-testid="search"]'), map) : null;
  return { anchor: step === 'move' ? own : step === 'talk' ? nearest ?? own : find, avoid, bounds, area: { x: 0, y: 0, w: map.width, h: map.height } };
}

export function Hints() {
  const t = useT();
  const first = useUi(s => s.first), hint = useUi(s => s.hint);
  const dialog = useUi(s => s.dialog), full = useUi(s => s.full), teams = useUi(s => s.teams), consent = useUi(s => s.consent), seenBefore = useUi(s => s.tourSeen);
  const noMap = useUi(s => s.mapFailed);
  // Asked with every change in the office, drawn again only when one of these is different.
  const memberId = useOffice(() => office.me?.id ?? '');
  const guest = useOffice(() => office.me?.role === 'guest');
  const waiting = useOffice(() => !office.me || office.me.waiting);
  const steps = hintSteps(guest);
  const decided = useRef('');
  const blocked = !!dialog || !!full || teamsQuestion({ inTeams: office.inTeams, guest, consent, teams });

  // Tests and style sheets read where the first visit stands from the map.

  // Whether this is a first visit: decided once for a person, as early as it can be, so the map opens dark.
  useEffect(() => {
    if (!memberId || decided.current === memberId || first !== 'done') return;
    if (seenBefore || tourSeen(kept(), memberId)) { decided.current = memberId; return; }
    // Without a map there is nothing to light and nothing to point at: the first visit waits for a visit with one.
    if (!firstDue({ seen: false, waiting, dialog: blocked, teamsQuestion: false, noMap })) return;
    decided.current = memberId;
    ui().set({ first: 'lights', hint: 0 });
  }, [memberId, waiting, blocked, first, seenBefore, noMap]);

  // The map went while the first visit ran (or it was asked for again without one): it ends, with nothing shown or said.
  useEffect(() => { if (noMap && first !== 'done') ui().set({ first: 'done', hint: 0 }); }, [noMap, first]);

  // The lights: the stage plays them, and whatever cuts them short ends them. Then the hints.
  useEffect(() => {
    if (first !== 'lights' || !memberId || waiting) return;
    decided.current = memberId;
    let over = false, timer = 0;
    const done = () => {
      if (over) return;
      over = true;
      keep(tourMark(kept(), memberId));
      // Kept at the office too. Where that does not work, this browser still knows.
      if (!ui().tourSeen) { ui().set({ tourSeen: true }); void office.rememberForMember({ tourSeen: true }); }
      ui().set({ first: 'hints', hint: 1 });
    };
    // A key, or a press on the map, before the lights have begun ends the first picture too: while the map
    // is not up, or stands dark and waits, nobody else hears it. From the moment they play the map itself does.
    const early = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.repeat : !(e.target as Element | null)?.closest?.('[data-testid="map"]')) return;
      done();
    };
    const hear = (on: boolean) => { for (const type of ['keydown', 'pointerdown']) { if (on) window.addEventListener(type, early, true); else window.removeEventListener(type, early, true); } };
    hear(true);
    const start = (tries: number) => {
      if (over) return;
      const s = stage();
      // The map is not up yet, or never comes up. Then there is no first visit this time: it is not marked
      // as seen, so it comes once a map is there.
      const map = firstWithMap({ up: !!s && !!office.floor, failed: ui().mapFailed, triesLeft: tries });
      if (map === 'wait') { timer = window.setTimeout(() => start(tries - 1), 100); return; }
      if (map === 'defer' || !s) { over = true; hear(false); ui().set({ first: 'done', hint: 0 }); return; }
      // In a narrow window an open panel covers the map the lights are on.
      if (isNarrow() && ui().pane) ui().closePane();
      const order = lightsOrder(office.mirror.members(), office.selfId);
      announce(t('first.lights', { count: order.length }));
      hear(false);
      void s.playLightsOn(order).then(done);
    };
    start(80);
    return () => { over = true; clearTimeout(timer); hear(false); };
  }, [first, memberId, waiting]);

  const end = () => { ui().set({ first: 'done', hint: 0 }); };
  const next = () => {
    const n = ui().hint + 1;
    if (n > steps.length) { end(); return; }
    ui().set({ hint: n as 1 | 2 | 3 });
  };
  // A hint number beyond what this person gets (a guest who was a member before): nothing more to say.
  useEffect(() => { if (first === 'hints' && (hint < 1 || hint > steps.length)) end(); }, [first, hint, steps.length]);

  if (first !== 'hints' || noMap || waiting || blocked || hint < 1 || hint > steps.length) return null;
  return <Hint key={hint} step={steps[hint - 1]} n={hint} total={steps.length} guest={guest} onDone={next} onSkip={end} />;
}

function Hint({ step, n, total, guest, onDone, onSkip }: { step: HintStep; n: number; total: number; guest: boolean; onDone: () => void; onSkip: () => void }) {
  const t = useT();
  const box = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<HintPlace | null>(null);
  const [followed, setFollowed] = useState(false);
  const relook = useRef<() => void>(() => {});
  const shown = !!place;
  // On the page now, with its real size: placed once more by that.
  useLayoutEffect(() => { if (shown) relook.current(); }, [shown]);
  const said = useRef(false);
  const alone = useOffice(() => office.mirror.members().filter(m => m.online && !m.waiting).length < 2);

  // Where it stands: looked at again when the view of the map changed, when the window did, and with the beat of
  // the office (people walk four tiles a second at most). Not with every frame: looking reads the layout of the page.
  useLayoutEffect(() => {
    let raf = 0, last = '';
    const look = () => {
      const sc = scene(step), el = box.current;
      const size = el?.offsetWidth ? { w: el.offsetWidth, h: el.offsetHeight } : GUESS;
      // No map, or what the hint is about is not on screen: then there is no hint (it is not on the page at all).
      const p = sc ? hintPlace({ size, anchor: sc.anchor, bounds: sc.bounds, area: sc.area, avoid: sc.avoid }) : null;
      const key = p ? `${p.x}|${p.y}` : '';
      if (key !== last) { last = key; setPlace(p); }
    };
    relook.current = look;
    look();
    // Once more a frame on: the hint has its size then, and the map may only just have come to rest.
    raf = requestAnimationFrame(look);
    const offView = controls.watchView(look);
    const beat = window.setInterval(look, LOOK_MS);
    window.addEventListener('resize', look);
    return () => { cancelAnimationFrame(raf); offView(); clearInterval(beat); window.removeEventListener('resize', look); };
  }, [step]);

  // What the person does: the hint is done when they did what it says.
  useEffect(() => {
    const from = office.me ? { x: office.me.x, y: office.me.y } : null;
    let searched = false, timer = 0, done = false;
    const check = () => {
      if (done) return;
      const me = office.me, s = ui();
      if (s.palette) searched = true;
      if (!hintDone(step, { from, at: me ? { x: me.x, y: me.y } : null, talking: s.deckShown || !!office.myGroup(), searched })) return;
      done = true;
      setFollowed(true);
      timer = window.setTimeout(onDone, reducedMotion() ? 0 : NEXT_MS);
    };
    const typed = (e: Event) => { if ((e.target as Element | null)?.closest?.('[data-testid="search"], [data-testid="palette"], [type="search"]')) { searched = true; check(); } };
    const off = useUi.subscribe(check);
    document.addEventListener('input', typed, true);
    check();
    return () => { off(); clearTimeout(timer); document.removeEventListener('input', typed, true); };
  }, [step]);
  // Escape skips the hint through the one place that hears the key, as the last thing it does: after the palette,
  // a dialog, the pane, a card and the conversation. Only while the hint is there to be seen.
  useEffect(() => { if (!shown) return; controls.setHintEscape(onSkip); return () => controls.setHintEscape(null); }, [step, shown]);

  const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
  const text = step === 'move' ? (coarse ? t('hint.move.touch') : t('hint.move'))
    : step === 'talk' ? (alone ? t('hint.talk.alone') : guest ? t('hint.talk.guest') : t('hint.talk'))
      : coarse ? t('hint.find.touch') : t('hint.find', { key: mac ? t('hint.key.mac') : t('hint.key.other') });
  // Said to a screen reader as it comes up: the hint itself takes no focus.
  // Once, and only when it is there to be seen: a hint that is not shown is not said either.
  useEffect(() => { if (!shown || said.current) return; said.current = true; announce(t('hint.said', { n, total, text })); }, [step, shown]);

  if (!place) return null;
  return (
    <div ref={box} className={`vo-hint is-placed${followed ? ' is-followed' : ''}`} data-testid="hint" data-hint={step} data-side={place.side} role="note" aria-label={t('hint.label')}
      style={{ left: place.x, top: place.y }}>
      <p className="vo-hint-text">{text}</p>
      <p className="vo-hint-count">{t('hint.count', { n, total })}</p>
      <Button variant="quiet" size="s" className="vo-hint-skip" data-testid="hint-skip" onClick={onSkip}>{n === total ? t('hint.close') : t('hint.skip')}</Button>
    </div>
  );
}
