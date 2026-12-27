import { useCallback, useEffect, useRef, useState } from 'react';
import { areaAt } from '@vo/shared';
import { useT } from '../../i18n/start.ts';
import { controls } from '../../input/controls.ts';
import { DOCK_NARROW_PX, dockControls, dockInset, type DockControl, type PlaceAction } from '../../model/deck.ts';
import { goFeierabend, comeBack } from '../../input/feierabend.ts';
import { office } from '../../net/office.ts';
import { useOffice, useUi } from '../../store.ts';
import { deskRefusal } from '../common/desks.ts';
import { Portrait, PresenceMark, type IconName } from '../kit/index.ts';
import { DOCK_AIR, announce, mapWidth, setInset, useMapSize } from '../shell/index.ts';
import { Bar, type BarItem } from './Bar.tsx';
import { Deck } from './Deck.tsx';
import { IchMenu } from './IchMenu.tsx';
import { LeaveNotice } from './LeaveNotice.tsx';
import { MoreMenu, type MoreItem } from './MoreMenu.tsx';

/** Taking a free desk or giving one's own back. The office answers why not, and that is said. */
async function deskDo(what: 'claim' | 'release', areaId: number): Promise<void> {
  const r = await office.desk(what, areaId);
  if (!r.ok) useUi.getState().toast(deskRefusal(r), 'warn');
}

const PLACE: Record<PlaceAction, { testid: string; icon: IconName; label: 'tools.takeDesk' | 'tools.toDesk' | 'tools.releaseDesk'; hint: 'tools.takeDesk.hint' | 'tools.toDesk.hint' | 'tools.releaseDesk.hint' }> = {
  take: { testid: 'tool-take-desk', icon: 'desk', label: 'tools.takeDesk', hint: 'tools.takeDesk.hint' },
  toDesk: { testid: 'tool-desk', icon: 'desk', label: 'tools.toDesk', hint: 'tools.toDesk.hint' },
  release: { testid: 'tool-release-desk', icon: 'remove', label: 'tools.releaseDesk', hint: 'tools.releaseDesk.hint' },
};

/**
 * The dock: the one bar at the bottom of the map. Its lower part is always there: the person
 * (their menu), "do not disturb", one thing about the desk they stand at, and "more". Sitting has no
 * button: a figure that stops on a chair sits down, and a step stands it up (the office decides it).
 * In a conversation it holds what belongs to that instead: raise hand, "do not disturb", lock,
 * leave. Its upper part, the deck, rises while there is someone to talk to or a room to meet in;
 * above it stands the notice for who walked out of a room while still in its meeting.
 * No button of the lower part is ever filled: the one filled button of the page is the deck's.
 */
export function Dock() {
  const t = useT();
  const permissions = useUi(s => s.permissions);
  const unread = useUi(s => s.unseen);
  // What the bar shows of the office, each as a value that stays the same while others walk: the
  // person's own record, their conversation, and whether the desk they stand at is free to take.
  const me = useOffice(() => office.me!);
  const group = useOffice(() => office.myGroup());
  const inMeeting = useOffice(() => !!office.me?.inMeeting && office.shown().meetingMarks);
  const floor = office.floor!;
  const here = areaAt(floor, me.x, me.y);
  // An office can switch off that members take a free desk themselves: then owners hand them out.
  const deskFree = useOffice(() => {
    const self = office.me, at = self && office.floor ? areaAt(office.floor, self.x, self.y) : null;
    return at?.kind === 'desk' && office.space?.deskClaim !== false && !office.mirror.members().some(x => x.deskId === at.id);
  });
  const freeDesk = here?.kind === 'desk' && permissions.includes('desk.claim') && me.deskId !== here.id && deskFree;
  // Standing at one's own desk: it can be given up, whoever handed it out.
  const ownDesk = here?.kind === 'desk' && me.deskId === here.id;
  const busy = me.status === 'busy';

  // Getting a desk or losing it is said, because an owner may have done it from elsewhere.
  const desk = useRef(me.deskId);
  useEffect(() => {
    if (desk.current === me.deskId) return;
    useUi.getState().toast(me.deskId == null ? t('toast.deskGone') : t('toast.deskYours'));
    desk.current = me.deskId;
  }, [me.deskId]);

  // "Be right back" set or ended, however (G, the menu, the palette, a step): said once, here.
  const brb = me.status === 'brb';
  const wasBrb = useRef(brb);
  useEffect(() => {
    if (wasBrb.current === brb) return;
    wasBrb.current = brb;
    announce(t(brb ? 'status.brb.on' : 'status.brb.off'));
  }, [brb]);
  // Focusing set or ended (C, the bar, the menu, its time being up): said once, here.
  const focus = me.status === 'focus';
  const wasFocus = useRef(focus);
  useEffect(() => {
    if (wasFocus.current === focus) return;
    wasFocus.current = focus;
    announce(t(focus ? 'status.focus.on' : 'status.focus.off'));
  }, [focus]);
  const out = useUi(s => s.out);
  // The width decides whether the desk control has a place of its own; asked again when the map area crosses a breakpoint, and with every draw.
  useMapSize();
  const narrow = mapWidth() < DOCK_NARROW_PX;

  // A hand is raised in a conversation. When that ends, the hand goes down with it.
  const inGroup = !!group;
  useEffect(() => { if (!inGroup && office.me?.handRaised) office.act('social.raiseHand', { raised: false }); }, [inGroup, me.handRaised]);

  // How much of the map the dock covers, for the camera and for what stands above it.
  const root = useRef<HTMLDivElement>(null);
  /**
   * How much the Ich menu covers while it is a sheet (under 640 px). It lies over the dock, so the
   * dock says it as its own height: the pane says its sheet as `sheet`, and two parts writing one
   * number would undo each other. The 24 px of air the map keeps above the dock are taken off.
   */
  const covered = useRef(0);
  const tell = useRef(() => {});
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    tell.current = () => setInset('dock', dockInset(el.offsetHeight, covered.current, DOCK_AIR));
    tell.current();
    const seen = new ResizeObserver(() => tell.current());
    seen.observe(el);
    return () => { seen.disconnect(); tell.current = () => {}; setInset('dock', 0); };
  }, []);
  const onCover = useCallback((px: number) => { covered.current = px; tell.current(); }, []);

  const [open, setOpen] = useState<'ich' | 'more' | null>(null);
  const ich = useRef<HTMLButtonElement | null>(null), more = useRef<HTMLButtonElement | null>(null);

  const mayPresence = permissions.includes('presence');
  const plan = dockControls({ inGroup, mayLock: permissions.includes('group.lock'), presence: mayPresence, feierabend: mayPresence && me.role !== 'guest', out: out === 'hand', narrow, freeDesk: !!freeDesk, ownDeskHere: !!ownDesk, hasDesk: me.deskId != null });
  const doPlace = (a: PlaceAction) => {
    if (a === 'toDesk') controls.toDesk();
    else if (a === 'take') { if (here) void deskDo('claim', here.id); }
    else if (me.deskId != null) void deskDo('release', me.deskId);
  };
  const place = (a: PlaceAction): BarItem => ({ id: 'place', testid: PLACE[a].testid, label: t(PLACE[a].label), hint: t(PLACE[a].hint), icon: PLACE[a].icon, onClick: () => doPlace(a) });
  const item: Record<DockControl, () => BarItem> = {
    ich: () => ({
      id: 'ich', testid: 'dock-ich', label: t('dock.ich'), bare: true, rule: true, menu: true, open: open === 'ich', anchor: el => { ich.current = el; },
      face: <span className="vo-dock-face"><Portrait outfit={me.outfit} size={32} /><PresenceMark status={me.status} meeting={inMeeting} /></span>,
      onClick: () => setOpen(v => (v === 'ich' ? null : 'ich')),
    }),
    hand: () => ({ id: 'hand', testid: 'tool-hand', label: t('tools.hand'), hint: t('tools.hand.hint'), icon: 'hand', pressed: me.handRaised, onClick: () => controls.shortcut('hand') }),
    // The name of a switch stays the same: whether it is on is said by `aria-pressed`, and shown by its filled icon.
    busy: () => ({ id: 'busy', testid: 'tool-busy', label: t('tools.busy'), hint: t('tools.busy.hint'), icon: 'dnd', pressed: busy, onClick: () => controls.shortcut('busy') }),
    brb: () => ({ id: 'brb', testid: 'tool-brb', label: t('tools.brb'), hint: t('tools.brb.hint'), icon: 'clock', pressed: brb, onClick: () => controls.shortcut('brb') }),
    focus: () => ({ id: 'focus', testid: 'tool-focus', label: t('tools.focus'), hint: t('tools.focus.hint'), icon: 'focus', pressed: focus, onClick: () => controls.shortcut('focus') }),
    // Leaving for the day is an action, not a switch: out, the same place is the way back.
    feierabend: () => out === 'hand'
      ? { id: 'feierabend', testid: 'tool-back', label: t('tools.back'), hint: t('tools.back.hint'), icon: 'sunrise', onClick: () => { comeBack(); } }
      : { id: 'feierabend', testid: 'tool-feierabend', label: t('tools.feierabend'), hint: t('tools.feierabend.hint'), icon: 'sunset', onClick: () => { goFeierabend(); } },
    place: () => place(plan.place!),
    lock: () => ({ id: 'lock', testid: 'tool-lock', label: t('tools.lock'), hint: t('tools.lock.hint'), icon: group?.locked ? 'lock' : 'unlock', pressed: !!group?.locked, onClick: () => { office.act(group?.locked ? 'group.unlock' : 'group.lock'); } }),
    leave: () => ({ id: 'leave', testid: 'tool-leave', label: t('tools.leave'), hint: t('tools.leave.hint'), icon: 'leave', danger: true, onClick: () => controls.leave() }),
    more: () => ({
      id: 'more', testid: 'dock-more', label: unread > 0 ? t('dock.more.unread', { count: unread }) : t('dock.more'), hint: t('dock.more'), icon: 'more', bare: true, menu: true, open: open === 'more', badge: unread,
      anchor: el => { more.current = el; }, onClick: () => setOpen(v => (v === 'more' ? null : 'more')),
    }),
  };
  const extra: MoreItem[] = plan.more.map(a => ({ id: a, testid: PLACE[a].testid, label: t(PLACE[a].label), icon: PLACE[a].icon, danger: a === 'release', run: () => doPlace(a) }));
  return (
    <div ref={root} className="vo-dock" data-deck={useUi(s => s.deckShown)}>
      <LeaveNotice />
      <Deck />
      <Bar label={t('tools.label')} items={plan.bar.map(id => item[id]())} />
      <IchMenu anchor={ich.current} open={open === 'ich'} onClose={() => setOpen(null)} onCover={onCover} />
      <MoreMenu anchor={more.current} open={open === 'more'} onClose={() => setOpen(null)} extra={extra} unread={unread} />
    </div>
  );
}
