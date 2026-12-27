import { useEffect, useRef, useState } from 'react';
import { fictional } from '../../model/demo.ts';
import { say } from '../../i18n/index.ts';
import { useT } from '../../i18n/start.ts';
import { FRESH_MS, lineText, signLines } from '../../model/busy.ts';
import { useUi, type BusyWhat } from '../../store.ts';
import { reducedMotion } from '../kit/motion.ts';
import { stage } from '../shell/stageRef.ts';
import { useBusy } from './BusyPane.tsx';
import { office } from '../../net/office.ts';
import { announce } from '../shell/Announcer.tsx';

type Box = ReturnType<NonNullable<ReturnType<typeof stage>>['busyBoxes']>[number];
/** Below this zoom the tags would cover the map: only the things and their cue are left. */
const TAG_ZOOM = 0.7;
/** Changed counts are said to a screen reader at most this often, gathered into one sentence. */
const SAY_MS = 10_000;
/** The things of the map that carry the tag of live data from Aya (beetles are many and small: their collection corner carries it). */
const TAGGED = new Set(['gong', 'pipeline', 'mailbox', 'launch', 'bell', 'ticker', 'scoreboard', 'dartboard', 'foosball', 'events', 'okr-0', 'okr-1', 'okr-2', 'sprint', 'plant', 'bugs', 'cake', 'balloons']);
const WHAT: Record<string, BusyWhat> = {
  gong: 'gong', pipeline: 'pipeline', mailbox: 'mailbox', launch: 'rocket', bell: 'bell', ticker: 'ticker',
  dartboard: 'darts', foosball: 'foosball', events: 'events', 'okr-0': 'okr', 'okr-1': 'okr', 'okr-2': 'okr', sprint: 'sprint', plant: 'streak', bugs: 'bugs',
};


/**
 * What the page lays over the map for the busy office: a button on each thing (to open what it
 * stands for in the pane, and for the keyboard and a screen reader), the line of the Flurfunk sign,
 * and the small texts ("+3" on the wall, "×5" at the bell, the name of a new organisation at the
 * launch pad). In screen space, so they stay sharp at every zoom; moved by the stage after every
 * picture (`onBusy`), without React.
 */
export function BusyOverlay() {
  const t = useT();
  const record = useBusy();
  const host = useRef<HTMLDivElement>(null);
  const [keys, setKeys] = useState<Box[]>([]);
  const sig = useRef('');
  const texts = useRef(new Map<string, string>());
  const changed = useRef(new Map<string, number>());
  const again = useRef(0);
  const [far, setFar] = useState(false);
  const heard = useRef(new Map<string, string>());
  const pending = useRef(new Map<string, string>());
  const lastSaid = useRef(0);
  const sayTimer = useRef(0);
  const [at, setAt] = useState(0);
  const lines = record ? signLines(record.ticker, Date.now()) : [];
  const line = lines.length ? lines[at % lines.length] : null;

  useEffect(() => {
    let raf = 0;
    const place = () => {
      const now = performance.now();
      const boxes = (stage()?.busyBoxes() ?? []).map(b => {
        // A count that changed is news too, also where no line of the ticker said so.
        const was = texts.current.get(b.key);
        if (was !== undefined && was !== (b.text ?? '') && b.id !== 'beetle') changed.current.set(b.key, now);
        texts.current.set(b.key, b.text ?? '');
        const own = changed.current.get(b.key), t = Math.max(b.fresh ?? 0, own !== undefined && now - own < FRESH_MS ? own : 0);
        return t ? { ...b, fresh: t } : { ...b, fresh: undefined };
      });
      const far = (boxes.find(b => b.zoom)?.zoom ?? 1) < TAG_ZOOM;
      const next = `${far}|` + boxes.map(b => `${b.key}:${b.text ?? ''}:${b.fresh ?? ''}`).join('|');
      if (next !== sig.current) { sig.current = next; setKeys(boxes); setFar(far); }
      // The cue ends by itself; the page looks again when it has, as nothing on the map may move meanwhile.
      const soonest = Math.min(...boxes.map(b => (b.fresh ? b.fresh + FRESH_MS - now : Infinity)));
      clearTimeout(again.current);
      if (Number.isFinite(soonest)) again.current = window.setTimeout(place, Math.max(50, soonest + 20));
      const el = host.current;
      if (!el) return;
      for (const b of boxes) {
        const n = el.querySelector<HTMLElement>(`[data-box="${b.key}"]`);
        if (!n) continue;
        n.style.transform = `translate(${Math.round(b.x)}px, ${Math.round(b.y)}px)`;
        n.style.width = `${Math.round(b.w)}px`;
        n.style.height = `${Math.round(b.h)}px`;
        if (b.id === 'tickerText' || b.id === 'more' || b.id === 'badge' || b.id === 'burst') n.style.fontSize = `${Math.max(9, Math.round(b.h * 0.72))}px`;
      }
    };
    const hook = () => {
      const s = stage();
      if (!s) { raf = requestAnimationFrame(hook); return; }
      s.onBusy = place;
      place();
    };
    hook();
    return () => { cancelAnimationFrame(raf); clearTimeout(again.current); clearTimeout(sayTimer.current); const s = stage(); if (s?.onBusy === place) s.onBusy = null; };
  }, []);
  // The boxes came anew (a re-render put new elements down): placed at once, not with the next picture.
  useEffect(() => { stage()?.onBusy?.(); }, [keys]);
  // With reduced motion the line changes every 6 seconds; otherwise each runs through the window once (`animationiteration`).
  const reduced = reducedMotion();
  useEffect(() => {
    if (!reduced || lines.length < 2) return;
    const timer = setInterval(() => setAt(n => n + 1), 6000);
    return () => clearInterval(timer);
  }, [reduced, lines.length]);
  // A new line comes first.
  const newest = lines[0]?.id;
  useEffect(() => { setAt(0); }, [newest]);

  if (!record) return null;
  const openView = (what: BusyWhat) => useUi.getState().openPane({ kind: 'busy', what });
  const demo = useUi.getState().methods.demo;
  const label = (b: Box): string => {
    switch (b.id) {
      case 'gong': return t('busy.gong');
      case 'pipeline': return t('busy.pipeline', { count: (record.pipeline ?? []).slice(0, -1).reduce((n, s) => n + s.total, 0) });
      case 'mailbox': return t('busy.mailbox', { count: record.leads.count });
      case 'launch': return t('busy.rocket', { count: record.orgs.length });
      case 'bell': return t(demo ? 'busy.bell.demo' : 'busy.bell', { count: record.signups.count });
      case 'scoreboard': return t('busy.scoreboard');
      case 'dartboard': return t('busy.dartboard', { count: Number(b.text ?? 0) });
      case 'foosball': return t('busy.foosball', { score: b.text ?? '' });
      case 'events': return t('busy.events', { count: Number(b.text ?? 0) });
      case 'okr-0': case 'okr-1': case 'okr-2': return t('busy.okr.label', { kr: fictional(record.okr?.[Number(b.id.slice(4))]?.title ?? '', say), n: Number(b.text ?? 0) });
      case 'sprint': { const [done, total] = (b.text ?? '0/0').split('/'); return t('busy.sprint.label', { done: Number(done), total: Number(total) }); }
      case 'plant': return t('busy.plant.label', { count: Number(b.text ?? 0) });
      case 'bugs': return t('busy.bugs.count', { count: Number(b.text ?? 0) });
      case 'beetle': return t('busy.beetle.label', { title: fictional(b.item?.title ?? '', say) });
      case 'cake': return t('busy.cake.label', { name: office.mirror.member(b.memberId ?? '')?.name ?? '' });
      case 'balloons': return t('busy.balloons.label', { name: office.mirror.member(b.memberId ?? '')?.name ?? '' });
      default: return t('busy.ticker.label');
    }
  };
  /** The number a thing shows on its tag, readable at the zoom people work at; none where a dot says enough. */
  const count = (b: Box): string => {
    switch (b.id) {
      case 'gong': return String(record.deals.length);
      case 'pipeline': return String((record.pipeline ?? []).slice(0, -1).reduce((n, s) => n + s.total, 0));
      case 'mailbox': return String(record.leads.count);
      case 'launch': return String(record.orgs.length);
      case 'bell': return String(record.signups.count);
      case 'okr-0': case 'okr-1': case 'okr-2': return Number(b.text ?? 0) ? t('busy.live.percent', { n: Number(b.text) }) : '';
      case 'dartboard': case 'events': case 'sprint': case 'plant': case 'bugs': case 'foosball': return b.text ?? '';
      default: return '';
    }
  };
  /** The count on the tag: none for a nought, which says nothing (a gong without a deal yet), only the dot then. */
  const shown = (b: Box): string => { const c = count(b); return /^[0\s%]*$/.test(c) ? '' : c; };
  // Changed counts of tagged things, said politely and at most every `SAY_MS`, all that changed meanwhile in one sentence.
  for (const b of keys) {
    if (!TAGGED.has(b.id)) continue;
    const c = shown(b), was = heard.current.get(b.key);
    heard.current.set(b.key, c);
    if (was !== undefined && was !== c && c) pending.current.set(b.key, `${label(b)}: ${c}`);
  }
  const flush = () => {
    sayTimer.current = 0;
    if (!pending.current.size) return;
    announce(t('busy.live', { what: [...pending.current.values()].join('; ') }), 'polite');
    pending.current.clear(); lastSaid.current = Date.now();
  };
  if (pending.current.size && !sayTimer.current) sayTimer.current = window.setTimeout(flush, Math.max(0, lastSaid.current + SAY_MS - Date.now()));
  const tag = (b: Box) => {
    if (!TAGGED.has(b.id)) return null;
    // A nought says nothing (a gong without a deal yet): only the dot then.
    const n = shown(b), small = b.id === 'cake' || b.id === 'balloons';
    return (
      <span className={`vo-busy-tag${small ? ' is-small' : ''}`} aria-hidden="true" data-testid={`busy-tag-${b.id}`}>
        <span className="vo-busy-tag-dot" />
        <span className="vo-busy-tag-mark">{t('busy.live.mark')}</span>
        {n && !small && <span className="vo-busy-tag-count">{n}</span>}
      </span>
    );
  };
  return (
    <div className={`vo-busy-overlay${far ? ' is-far' : ''}`} ref={host} data-testid="busy-overlay">
      {keys.map(b => {
        if (b.id === 'more') return <span key={b.key} data-box={b.key} className="vo-busy-more" aria-hidden="true">{t('busy.pipeline.more', { n: b.text ?? '' })}</span>;
        if (b.id === 'badge') return <span key={b.key} data-box={b.key} className="vo-busy-badge" data-testid="busy-badge">{b.text}</span>;
        if (b.id === 'burst') return <span key={b.key} data-box={b.key} className="vo-busy-burst" data-testid="busy-burst">{t('busy.burst', { n: b.text ?? '' })}</span>;
        if (b.id === 'tickerText') {
          const text = line ? lineText(line, say) : '';
          return (
            <button
              key={b.key} type="button" data-box={b.key} className={`vo-busy-tickertext${reduced ? ' is-still' : ''}`} data-testid="busy-ticker-text" data-kind={line?.kind ?? ''}
              aria-label={text || t('busy.ticker.label')} onClick={() => (line?.item ? useUi.getState().openPane({ kind: 'busyItem', item: line.item, line }) : openView('ticker'))}
            >
              {text && <span key={`${line!.id}:${at}`} onAnimationIteration={() => setAt(n => n + 1)}>{text}</span>}
            </button>
          );
        }
        // The life of the office: a beetle opens the card of its bug, a cake or balloons the card of the person, the scoreboard the game being played.
        const click = b.id === 'beetle' && b.item ? () => useUi.getState().openPane({ kind: 'busyItem', item: b.item! })
          : (b.id === 'cake' || b.id === 'balloons') && b.memberId ? () => useUi.getState().set({ selected: b.memberId! })
            : b.id === 'scoreboard' ? () => openView(record.on.darts && record.darts ? 'darts' : 'foosball')
              : () => openView(WHAT[b.id] ?? 'ticker');
        const testid = b.id === 'beetle' || b.id === 'cake' || b.id === 'balloons' ? `busy-${b.id}-${b.text}` : `busy-${b.id}`;
        const name = label(b), live = t('busy.live', { what: name }), n = TAGGED.has(b.id) ? shown(b) : '';
        return (
          <button key={b.key} type="button" data-box={b.key} className={`vo-busy-hit${b.fresh ? ' is-fresh' : ''}`} data-testid={testid} data-kind={b.id} data-count={b.text} data-fresh={b.fresh ? 'true' : undefined} aria-label={TAGGED.has(b.id) ? (n ? `${live}, ${n}` : live) : name} title={live} onClick={click}>
            {b.fresh && <span key={b.fresh} className="vo-busy-cue" aria-hidden="true" />}
            {tag(b)}
          </button>
        );
      })}
    </div>
  );
}
