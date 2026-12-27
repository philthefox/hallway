import { useEffect, useState, type KeyboardEvent } from 'react';
import { DEFAULT_TIME_ZONE, officeDay } from '@vo/shared';
import { useT } from '../../i18n/start.ts';
import { bindFeierabend, comeBack, doorTile, friday, goFeierabend } from '../../input/feierabend.ts';
import { controls } from '../../input/controls.ts';
import { typingIn } from '../../input/focus.ts';
import { GREETING_KEY, HINT_KEY, hintDue, outBody } from '../../model/feierabend.ts';
import { feierabendOf } from '../../model/office.ts';
import { inMeetingOf, teamsCallOf } from '../../net/talk.ts';
import { office } from '../../net/office.ts';
import { useOffice, useUi, ui } from '../../store.ts';
import { Button, Icon } from '../kit/index.ts';
import { stage } from '../shell/stageRef.ts';

/** Local storage, where the browser allows it: the hint and the greeting remember their day there. */
const store = (): Storage | null => { try { return localStorage; } catch { return null; } };
const zone = () => office.space?.timeZone || DEFAULT_TIME_ZONE;

/**
 * "Feierabend" on the page (docs/architecture/08-presence-end-of-day.md): the evening scrim and the self card while the person is out
 * (or the slim bar while they look around), the bubble of the entrance door, the evening hint over
 * the Ich button and the morning greeting. Lies in the layer of the map area, under the dock.
 */
export function Feierabend() {
  useEffect(() => bindFeierabend(), []);
  const out = useUi(s => s.out);
  const look = useUi(s => s.outLook);
  const doorAsk = useUi(s => s.doorAsk);
  const hint = useUi(s => s.eveningHint);
  return (
    <>
      {out && <div className="vo-fa-scrim" aria-hidden="true" data-testid="feierabend-scrim" />}
      {out && (look ? <OutBar /> : <OutCard />)}
      {doorAsk && !out && <DoorBubble />}
      {hint && !out && <EveningHint />}
      <EveningWatch />
      <MorningGreeting />
    </>
  );
}

/** The self card: "Schönen Feierabend, Ada.", why, and the two ways on: back in, or looking around. A region, not a dialog. */
function OutCard() {
  const t = useT();
  const out = useUi(s => s.out)!;
  const name = useOffice(() => office.me?.name ?? '');
  // In the public demo the visit stays while the visitor is out, and ends like any idle visit: said on the card.
  const demo = useUi(s => s.methods.demo);
  const toLook = () => { ui().set({ outLook: true }); controls.focusMap(); };
  const keys = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); toLook(); } };
  const title = t(friday() ? 'feierabend.card.title.friday' : 'feierabend.card.title', { name });
  return (
    <section className="vo-fa-card" role="region" aria-labelledby="vo-fa-title" data-testid="feierabend-card" data-reason={out} onKeyDown={keys}>
      <span className="vo-fa-glyph" aria-hidden="true"><Icon name="sunset" size={24} /></span>
      <h2 className="vo-fa-title" id="vo-fa-title">{title}</h2>
      <p className="vo-fa-body" data-testid="feierabend-body">{t(outBody(out) as 'feierabend.card.body')}</p>
      {demo && <p className="vo-fa-body" data-testid="feierabend-demo">{t('feierabend.card.demo', { minutes: demo.idleMinutes })}</p>}
      <div className="vo-fa-actions">
        <Button autoFocus variant="filled" data-testid="feierabend-back" onClick={() => comeBack()}>{t('feierabend.back')}</Button>
        <Button variant="quiet" data-testid="feierabend-look" onClick={toLook}>{t('feierabend.look')}</Button>
      </div>
    </section>
  );
}

/** Looking around while out: a slim bar at the top of the map, "Feierabend · Ich bin wieder da". */
function OutBar() {
  const t = useT();
  return (
    <section className="vo-fa-bar" role="region" aria-label={t('feierabend.region')} data-testid="feierabend-bar">
      <Icon name="sunset" size={16} />
      <span className="vo-fa-bar-text">{t('feierabend.bar')}</span>
      <Button size="s" variant="filled" data-testid="feierabend-back" onClick={() => comeBack()}>{t('feierabend.back')}</Button>
    </section>
  );
}

/** The bubble over the entrance door: "Feierabend machen?" with one button. The door asks, it never decides. */
function DoorBubble() {
  const t = useT();
  useUi(s => s.tick);
  // Walking away puts the question away; asked by a click from afar, it stays until the person moves.
  const door = doorTile(), me = office.me;
  const [from] = useState(() => (me ? `${me.x},${me.y}` : ''));
  const near = !!door && !!me && Math.abs(me.x - door[0]) + Math.abs(me.y - door[1]) <= 1;
  const moved = !!me && `${me.x},${me.y}` !== from;
  useEffect(() => { if (moved && !near) ui().set({ doorAsk: false }); }, [moved, near]);
  const box = door ? stage()?.screenOf({ kind: 'tile', x: door[0], y: door[1] }) : null;
  const close = () => { ui().set({ doorAsk: false }); controls.focusMap(); };
  const style = box ? { left: box.x + box.w / 2, top: box.y } : undefined;
  return (
    <div className={`vo-fa-door${box ? '' : ' vo-fa-door--free'}`} style={style} role="dialog" aria-label={t('door.label')} data-testid="door-bubble"
      onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); close(); } }}>
      <p className="vo-fa-door-text">{t('door.ask')}</p>
      <div className="vo-fa-actions">
        <Button autoFocus size="s" variant="filled" data-testid="door-go" onClick={() => goFeierabend()}>{t('door.go')}</Button>
        <Button size="s" variant="quiet" data-testid="door-stay" onClick={close}>{t('door.stay')}</Button>
      </div>
    </div>
  );
}

/** Asks every half minute whether the evening hint is due (`hintDue`), and shows it once that day. */
function EveningWatch() {
  useEffect(() => {
    const look = () => {
      const me = office.me, space = office.space;
      // Not in the public demo: a visit there is short, and the evening means nothing to a visitor.
      if (!me || !space || me.role === 'guest' || ui().eveningHint || ui().methods.demo) return;
      const s = store();
      const due = hintDue({
        now: Date.now(), timeZone: zone(), from: space.feierabendFrom, on: feierabendOf(space).feierabendHint,
        seen: s?.getItem(HINT_KEY) ?? null, in: me.online && !ui().out, visible: document.visibilityState === 'visible',
        talking: !!office.myGroup(), meeting: !!inMeetingOf(me) || !!teamsCallOf(me), typing: typingIn(document.activeElement as HTMLElement | null),
      });
      if (!due) return;
      s?.setItem(HINT_KEY, officeDay(zone()));
      ui().set({ eveningHint: true });
    };
    const timer = setInterval(look, 30_000);
    const first = setTimeout(look, 5_000);
    return () => { clearInterval(timer); clearTimeout(first); };
  }, []);
  return null;
}

/** The hint over the Ich button: "Schon Feierabend? Mit F verabschiedest du dich aus dem Büro." No sound, not a toast, once. It takes no focus. */
function EveningHint() {
  const t = useT();
  const [at, setAt] = useState<{ left: number; bottom: number } | null>(null);
  useEffect(() => {
    const place = () => {
      const btn = document.querySelector<HTMLElement>('[data-testid="dock-ich"]'), layer = btn?.closest<HTMLElement>('.vo-layer');
      if (!btn || !layer) { setAt(null); return; }
      const b = btn.getBoundingClientRect(), l = layer.getBoundingClientRect();
      setAt({ left: Math.max(8, b.left - l.left), bottom: Math.max(8, l.bottom - b.top + 8) });
    };
    place();
    addEventListener('resize', place);
    return () => removeEventListener('resize', place);
  }, []);
  const later = () => ui().set({ eveningHint: false });
  useEffect(() => {
    const esc = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape' && ui().eveningHint) later(); };
    addEventListener('keydown', esc, true);
    return () => removeEventListener('keydown', esc, true);
  }, []);
  return (
    <aside className="vo-fa-hint" style={at ?? undefined} aria-label={t('feierabend.hint.go')} data-testid="evening-hint">
      <p className="vo-fa-hint-text"><Icon name="sunset" size={16} />{t('feierabend.hint')}</p>
      <div className="vo-fa-actions">
        <Button size="s" variant="filled" data-testid="evening-hint-go" onClick={() => { later(); goFeierabend(); }}>{t('feierabend.hint.go')}</Button>
        <Button size="s" variant="quiet" data-testid="evening-hint-later" onClick={later}>{t('feierabend.hint.later')}</Button>
      </div>
    </aside>
  );
}

/** Once a day, on the first arrival in the morning (before noon, office time), not on the first visit ever on this device: "Guten Morgen, Ada." for four seconds, no sound. */
function MorningGreeting() {
  const t = useT();
  const name = useOffice(() => (office.me?.online && office.me.role !== 'guest' ? office.me.name : ''));
  const [shown, setShown] = useState('');
  useEffect(() => {
    if (!name) return;
    const s = store(), day = officeDay(zone()), last = s?.getItem(GREETING_KEY) ?? null;
    if (last === day) return;
    // The very first time on this device the first visit says hello instead: from the next day on, the morning does.
    if (last === null) { s?.setItem(GREETING_KEY, day); return; }
    const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: zone(), hour: '2-digit', hourCycle: 'h23' }).format(new Date()));
    s?.setItem(GREETING_KEY, day);
    if (hour >= 12) return;
    setShown(t('greeting.morning', { name }));
    const timer = setTimeout(() => setShown(''), 4000);
    return () => clearTimeout(timer);
  }, [name]);
  if (!shown) return null;
  return <p className="vo-fa-greeting" role="status" data-testid="morning-greeting">{shown}</p>;
}
