import { useEffect, useRef, useState } from 'react';
import { areaAt } from '@vo/shared';
import { t as sayNow } from '../../i18n/index.ts';
import { useT } from '../../i18n/start.ts';
import { controls } from '../../input/controls.ts';
import { MAP_MARK } from '../../input/focus.ts';
import { office } from '../../net/office.ts';
import { noticeOf } from '../../net/words.ts';
import { Stage } from '../../render/stage.ts';
import { MapRetries } from '../../render/stageState.ts';
import { useUi } from '../../store.ts';
import { Button } from '../kit/Button.tsx';
import { deskLabel, deskRefusal } from '../common/desks.ts';
import { bookingArrived } from '../pane/adopted.ts';
import { saidAsk, saidAsked, saidDeclined, saidKnock, saidWave, type Send } from '../dock/state.ts';
import { currentTheme, onTheme } from '../theme.ts';
import { announce } from './Announcer.tsx';
import { syncInsets } from './insets.ts';
import { stageRef } from './stageRef.ts';
import { BusyOverlay } from '../busy/BusyOverlay.tsx';
import { busyEvent } from '../busy/live.ts';

/** Gives the desk at a tile to the member an owner is choosing a desk for, and goes back to the section it was asked in. */
async function pickDesk(x: number, y: number): Promise<void> {
  const { picking, toast, set } = useUi.getState();
  const area = office.floor ? areaAt(office.floor, x, y) : null;
  if (!picking) return;
  if (area?.kind !== 'desk') { toast(sayNow('pick.notDesk'), 'warn'); return; }
  set({ picking: null });
  const r = await office.desk('assign', area.id, picking.memberId);
  toast(r.ok ? sayNow('manage.done.assigned', { name: picking.name, desk: deskLabel(area.id) }) : deskRefusal(r), r.ok ? 'info' : 'warn');
  useUi.getState().openFull('desks');
}

/** Opens the office as a list, with the focus on it: the way on without the map. */
export function toList(): void { useUi.getState().openPane({ kind: 'rooms' }, { focus: true }); }

/** The details of a room go away: a docked pane goes back to where they were opened from, one opened when asked for closes. */
function closeRoom(): void {
  const { paneDocked, backPane, closePane } = useUi.getState();
  if (paneDocked) backPane(); else closePane();
}

/**
 * The host of the canvas, and the one place where the map and the rest of the page are wired
 * together: what the stage reports goes to the store and the controls, and what the store says
 * about the map (the picker, the connection, the theme, the insets) goes to the stage.
 */
export function MapArea() {
  const t = useT();
  const host = useRef<HTMLDivElement>(null);
  const failed = useUi(s => s.mapFailed);
  // Why there is no map: it stopped while it ran (the graphics context was lost), or it never came up.
  const [lost, setLost] = useState(false);
  // Where the first visit stands is on the map element, for the style sheets and for whoever looks at the page from outside.
  const first = useUi(s => s.first);
  useEffect(() => {
    let stage = new Stage();
    let stop = () => {};
    let dead = false;
    // A map that lost its graphics context for good is replaced by a fresh one, once.
    const tries = new MapRetries();
    let replaced = false;
    // No map: the office goes on as a list, and since no map counts the frames any more, walking is driven from here.
    const fail = () => {
      const stopKeys = controls.start();
      let frame = requestAnimationFrame(function step(now) { controls.frame(now); frame = requestAnimationFrame(step); });
      stop = () => { stopKeys(); cancelAnimationFrame(frame); };
      useUi.getState().set({ mapFailed: true, selected: null });
      useUi.getState().openPane({ kind: 'rooms' });
    };
    const mount = (stage: Stage): void => void stage.init(host.current!).then(() => {
      if (dead) { stage.destroy(); return; }
      stageRef.current = stage;
      // The theme first: the map is built once, in the world it is shown in.
      stage.setTheme(currentTheme());
      stage.build(office.layout!, office.floor!);
      // The graphics context was lost and did not come back in time: this map is taken down.
      stage.onLost = () => {
        if (dead || stageRef.current !== stage) return;
        stop();
        stageRef.current = null;
        stop = () => {};
        try { stage.destroy(); } catch { /* its context is gone already */ }
        // A new canvas gets a new context where the old one is beyond repair. Only when that one goes too, the list takes over.
        if (tries.next() === 'fresh') { replaced = true; fresh(); return; }
        setLost(true);
        fail();
      };
      // A single click looks, a double click walks (input/taps.ts).
      stage.onTile = (x, y) => {
        // An owner choosing a desk for someone: the click gives the desk, and nobody walks.
        if (!useUi.getState().picking) return false;
        void pickDesk(x, y);
        return true;
      };
      stage.onWalk = (to, run) => {
        if (useUi.getState().picking) return;
        if (to.kind === 'person') { office.act('move.toMember', { memberId: to.id, run }); return; }
        // A tile nobody can stand on (a wall, the name of a room in the plan): into that room, if it lies in one. No way there: said.
        if (controls.walkTo(to.x, to.y, run) || (to.room !== null && controls.walkToArea(to.room, run))) return;
        useUi.getState().toast(sayNow(to.room !== null ? 'toast.link.noWay' : 'toast.walk.noWay'), 'warn');
      };
      // Beside a docked pane a click opens at once. Where the pane or a sheet opens over the map, it waits for a second click.
      stage.lookWaits = () => !useUi.getState().paneDocked;
      stage.onFrame = now => controls.frame(now);
      // A room on the map opens what there is to know about it. Beside a docked pane the map stays as it is (`fromMap`); where the
      // pane or a sheet opens over the map, the map brings the room into the part left free. Not while an owner chooses a desk.
      stage.onRoom = areaId => {
        const { picking, pane, paneDocked, openPane } = useUi.getState();
        if (picking || (pane?.kind === 'room' && pane.areaId === areaId)) return;
        openPane({ kind: 'room', areaId, fromMap: paneDocked });
      };
      // The open floor: the details of a room that were open close (the card of a person has closed already). Lists and a booking form stay.
      stage.onFloor = () => { if (useUi.getState().pane?.kind === 'room') closeRoom(); };
      stage.onPick = areaId => useUi.getState().pickRoom(areaId);
      // The office pet: its card. Not while an owner chooses a desk.
      // The entrance door asks "Feierabend machen?" (docs/architecture/08-presence-end-of-day.md): members who are in, and nobody choosing a desk.
      stage.onDoor = () => { const s = useUi.getState(), me = office.me; if (!s.picking && !s.out && me?.online && me.role !== 'guest') s.set({ doorAsk: true }); };
      stage.onPet = () => { if (!useUi.getState().picking) useUi.getState().set({ petCard: true, selected: null }); };
      // Where things stand at the moment the map comes up.
      stage.setPicker(useUi.getState().picker);
      stage.setDisconnected(useUi.getState().phase === 'reconnecting');
      syncInsets();
      controls.attach(stage);
      // The map has the keys from the start, when nothing else has the focus: skip links and a screen reader begin there, and the arrows walk.
      if (!document.activeElement || document.activeElement === document.body) controls.focusMap();
      // The zoom and the level of detail stand on the map element too: the zoom control is not there in a narrow window.
      const told = stage.onView, el = host.current;
      const mark = (v: { zoom: number; lod: string }) => { if (el) { el.dataset.zoom = String(Math.round(v.zoom * 1000) / 1000); el.dataset.lod = v.lod; } };
      stage.onView = v => { told?.(v); mark(v); };
      mark(stage.view());
      stop = controls.start();
    }, err => {
      // A browser without WebGL, or one that switched it off.
      console.warn(err);
      try { stage.destroy(); } catch { /* it never came up */ }
      if (dead) return;
      // The fresh map after a lost context did not come up either: said as what it is, a map that stopped.
      if (replaced) setLost(true);
      fail();
    });
    const fresh = (): void => { stage = new Stage(); mount(stage); };
    mount(stage);
    // What the store and the theme say about the map, handed to the stage as it changes.
    const offStore = useUi.subscribe((s, prev) => {
      if (s.picker !== prev.picker) stageRef.current?.setPicker(s.picker);
      if (s.phase !== prev.phase) stageRef.current?.setDisconnected(s.phase === 'reconnecting');
    });
    const offTheme = onTheme(theme => stageRef.current?.setTheme(theme));
    const off = office.onEvent(e => {
      const { toast, permissions, deckShown } = useUi.getState();
      const from = 'from' in e ? office.mirror.member(e.from) : undefined;
      const send: Send = (name, args) => office.act(name, args);
      // What a wave and a knock say and offer is the dock's (ui/dock/state.ts), where it is tested.
      if (e.kind === 'wave' && from) {
        saidWave(from, send);
        stageRef.current?.ripple(from.id, 'wave');
      } else if (e.kind === 'knock' && from) {
        // Only who is in a locked conversation and may unlock it is offered to.
        saidKnock(from, !!office.myGroup()?.locked && permissions.includes('group.lock'), send);
        stageRef.current?.ripple(from.id, 'knock');
      } else if (e.kind === 'ask' && from) {
        // Someone walked up while the person is focused: a quiet request, no sound (ui/dock/state.ts).
        saidAsk(from, send);
      } else if (e.kind === 'asked') {
        const to = office.mirror.member(e.to);
        if (to) saidAsked(to);
      }
      // The office sends a notice as a code (words.ts). One the page has no sentence for is said in general, with its code.
      else if (e.kind === 'notice') {
        const n = noticeOf(e);
        // A declined booking offers another room for the same time (ui/dock/state.ts).
        if ('key' in n && n.key === 'toast.booking.declined') saidDeclined(n.room, n.slot, n.subject);
        // A booking that was said to have failed is there after all (ui/pane/adopted.ts).
        else if ('key' in n && n.key === 'book.done') bookingArrived(n);
        else toast('raw' in n ? n.raw : n.key === 'manage.error.generic' ? sayNow('common.code', { text: sayNow(n.key), code: n.code }) : sayNow(n.key), 'key' in n && n.key === 'toast.focusOver' ? 'info' : 'warn');
      }
      // The link is not part of the event: the card of the conversation offers to join.
      // Who has the deck in front of them reads it there already: for them it is only said aloud.
      else if (e.kind === 'meeting') {
        const text = from ? sayNow('toast.meetingBy', { name: from.name }) : sayNow('toast.meeting');
        if (deckShown) announce(text); else toast(text);
      }
      // Said only when the connection went away by itself: a disconnect in the settings is no news to the one who asked for it.
      // Something happened in the busy office: its thing on the map plays, and perhaps a sound (ui/busy/live.ts).
      else if (e.kind === 'busy') busyEvent(e.line);
      else if (e.kind === 'teams' && e.connected === false && useUi.getState().teams.choice === 'on') toast(sayNow('toast.teamsLost'), 'warn');
    });
    return () => {
      dead = true; off(); offStore(); offTheme(); stop();
      useUi.getState().set({ mapFailed: false });
      setLost(false);
      // Before init has finished there is nothing to destroy yet. The `dead` flag takes care of it then.
      if (stageRef.current === stage) { stageRef.current = null; stage.destroy(); }
    };
  }, []);
  if (failed) {
    return (
      <div className="vo-stage is-failed" ref={host}>
        <div className="vo-stage-failed" role="alert" data-testid="map-failed">
          <h2>{t(lost ? 'map.lost.title' : 'map.failed.title')}</h2>
          <p>{t(lost ? 'map.lost.text' : 'map.failed.text')}</p>
          {lost && <Button variant="filled" data-testid="map-failed-reload" data-focus-home onClick={() => office.reloadNow()}>{t('app.crashed.reload')}</Button>}
          <Button variant={lost ? 'outline' : 'filled'} data-testid="map-failed-list" data-focus-home={lost ? undefined : true} onClick={toList}>{t('app.skipToList')}</Button>
        </div>
      </div>
    );
  }
  // The map takes the focus, and its keys act while it has it (controls.ts). For a screen reader it
  // is one thing with a name: what it shows is in the list of rooms and people, and the keys are said with it.
  return (
    <>
      <div className="vo-stage" ref={host} tabIndex={0} role="application" aria-label={t('app.map')} aria-describedby="map-keys" data-testid="map" data-first={first} {...{ [MAP_MARK]: '' }} data-focus-home />
      <span id="map-keys" hidden>{t('app.map.keys')}</span>
      <BusyOverlay />
    </>
  );
}
