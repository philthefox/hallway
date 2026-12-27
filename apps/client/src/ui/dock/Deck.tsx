import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { formatTime, say } from '../../i18n/index.ts';
import { useT } from '../../i18n/start.ts';
import { controls, type DeckButton } from '../../input/controls.ts';
import { nowAndNext, type Booking } from '../../model/bookings.ts';
import { KNOCK_MS, NOT_SHOWN, RING, deckOf, type DeckAction, type DeckRoom, type Say } from '../../model/deck.ts';
import { office, type MeetingAnswer } from '../../net/office.ts';
import { conversationCard, groupKey, inMeetingOf, lockedOutBy, meetingOf, roomKey, type CardInput, type CardView, type TalkProblem } from '../../net/talk.ts';
import { MeetingPrep, bookedMeetingRuns, openPrepared, pressPrepared, reportOpened, type Ready, type Reported } from '../../net/prepare.ts';
import { openLink } from '../../net/teamsHost.ts';
import { useOffice, useUi } from '../../store.ts';
import { useNow } from '../common/rooms.tsx';
import { Button, Icon, Menu, Popover, Portrait, type MenuItem } from '../kit/index.ts';
import { announce, focusMap } from '../shell/index.ts';
import { copyLink } from '../links.tsx';
import { bookNow, quickFor } from '../pane/shared.tsx';
import { joinedHere } from './LeaveNotice.tsx';

/**
 * The meetings prepared ahead, by place: kept while the deck comes and goes, so that walking away
 * and back finds the link still at hand.
 */
export const prepared = new MeetingPrep(() => office.prepareMeeting());
// What the page kept is forgotten when the office says a meeting is gone, when the connection starts
// over (a restarted office begins its ids of groups anew) and at sign-out.
office.onEvent(e => { if (e.kind === 'meetingGone') prepared.gone(e.key, e.unopened); });
office.onReset(() => prepared.clear());
/** The page is in front of the person: preparing costs a meeting at Microsoft, so it waits for someone who is looking. */
const inFront = () => document.visibilityState === 'visible' && document.hasFocus();

/** More people than this are counted, not shown. */
const FACES = 3;
/** Where the parts of the ring that counts a wait down stand, on a grid of 5, clockwise from the top. */
const RING_AT = [[2, 0], [3, 1], [4, 2], [3, 3], [2, 4], [1, 3], [0, 2], [1, 1]] as const;

/**
 * Whether to say "this room is booked, and you are not invited": when the office answered that the
 * person is not among the invited of the booking that runs (`asked` false), or when it handed out
 * the room's own meeting and said so (`told`). The subject is named where it may be: not of a
 * private booking, and a guest is told none. Null while nothing is known, and for who is invited.
 */
function uninvitedNote(running: { subject: string; private: boolean; online: boolean; end: number } | null, own: boolean, asked: boolean | null, told: { subject: string | null; until: number } | null): { subject: string; end: number | null } | null {
  if (running) return running.online && !own && asked === false ? { subject: running.private ? '' : running.subject, end: running.end } : null;
  return told ? { subject: told.subject ?? '', end: told.until < Number.MAX_SAFE_INTEGER ? told.until : null } : null;
}

/** The ring that counts a wait down: `left` of its parts are still lit. */
function Ring({ left }: { left: number }) {
  return (
    <svg className="vo-deck-ring" viewBox="0 0 5 5" aria-hidden="true">
      {RING_AT.map(([x, y], i) => <rect key={i} x={x} y={y} width="1" height="1" className={i < left ? 'is-lit' : undefined} />)}
    </svg>
  );
}

type Outfit = Parameters<typeof Portrait>[0]['outfit'];
/**
 * What the deck reads from the office, as plain data. It is put into one sentence (JSON) whenever
 * the office says something changed, and the deck is drawn again only when the sentence is another
 * one: where people stand on the map is not in it, so nobody's steps redraw the deck. Everything
 * the deck shows of the office comes out of this, so nothing shown can be missing from it.
 */
interface Seen {
  me: { id: string; guest: boolean; inMeeting: string | null; outfit: Outfit; /** Set to "be right back". */ brb?: boolean };
  group: CardInput['group'];
  room: CardInput['room'];
  inRoom: string[];
  lockedBy: string | null;
  /** Everyone who is there, for who is inside the meeting. */
  members: { id: string; inMeeting: string | null }[];
  /** The others of the conversation and of the room, for the portraits and the names. */
  people: { id: string; name: string; outfit: Outfit; handRaised: boolean }[];
  /** What is booked in the room. */
  bookings: Booking[];
  /** What the office lets be shown: not read from here, but a change of it is a change. */
  shown: unknown;
}
const NOBODY: Seen = { me: { id: '', guest: false, inMeeting: null, outfit: undefined as unknown as Outfit }, group: null, room: null, inRoom: [], lockedBy: null, members: [], people: [], bookings: [], shown: null };
function seenNow(): Seen {
  const me = office.me!;
  const group = office.myGroup() ?? null;
  const area = office.roomOf(me);
  const members = office.mirror.members().filter(m => m.online && !m.waiting);
  const inRoom = area ? members.filter(m => m.id !== me.id && office.roomOf(m)?.id === area.id).map(m => m.id) : [];
  const near = [...new Set([...inRoom, ...(group?.memberIds ?? [])])].filter(id => id !== me.id).sort();
  return {
    me: { id: me.id, guest: me.role === 'guest', inMeeting: inMeetingOf(me), outfit: me.outfit, brb: me.status === 'brb' },
    group: group && { id: group.id, memberIds: group.memberIds, locked: group.locked, meeting: meetingOf(group) },
    room: area && { id: area.id, name: area.name ?? null, open: area.kind === 'room' || !!area.teams, meeting: office.roomMeeting(area.id) },
    inRoom,
    lockedBy: lockedOutBy(me.id, area?.id ?? null, office.groups, id => { const m = office.mirror.member(id); return m && m.online && !m.waiting ? office.roomOf(m)?.id ?? null : null; }),
    members: members.map(m => ({ id: m.id, inMeeting: inMeetingOf(m) })),
    people: near.flatMap(id => { const m = office.mirror.member(id); return m ? [{ id: m.id, name: m.name, outfit: m.outfit, handRaised: !!m.handRaised }] : []; }),
    bookings: area ? office.bookings(area.id) : [],
    shown: office.shown(),
  };
}

/**
 * The deck: the upper part of the dock, there while the person stands with someone or in a room to
 * meet in. Who is here, one line about the meeting, and the one button, which is the only filled
 * button on the page when there is something to do. The office carries no sound and no picture of
 * its own: the button opens the Teams meeting of this conversation or this room. What the deck
 * shows is decided in `model/deck.ts`, on top of `conversationCard()` in `net/talk.ts`.
 */
export function Deck() {
  const t = useT();
  const teams = useUi(s => s.teams);
  const demo = useUi(s => !!s.methods.demo);
  // What may be shown (`office.shown()`) follows these too.
  useUi(s => s.meetingEvents);
  useUi(s => s.consent);
  const clock = useNow();
  const hintId = useId();
  const [busy, setBusy] = useState(false);
  /** The booked meeting the office said it handed out, for where the page was not sent the bookings of the room. */
  const [told, setTold] = useState<{ key: string; subject: string; end: number } | null>(null);
  /** The office said that a booked meeting runs here which the person is not invited to, and handed out the room's own meeting. */
  const [toldOther, setToldOther] = useState<{ key: string; subject: string | null; until: number } | null>(null);
  /** Which bookings of the room the person organises or is invited to, as the office answered when asked: the record of the room does not say. */
  const [invited, setInvited] = useState<{ room: number; ids: Set<string> } | null>(null);
  /** What the last try ended with, and for which meeting: a note about one place is not shown at the next. */
  const [note, setNote] = useState<{ key: string; problem: TalkProblem; until: number; /** The seconds the office asked to wait, as said once when the note appeared. */ wait?: number } | null>(null);
  const [opened, setOpened] = useState<string | null>(null);
  /** The person knocked at this conversation, and until when the deck says so. */
  const [knocked, setKnocked] = useState<{ at: string; until: number } | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [menu, setMenu] = useState(false);
  const more = useRef<HTMLButtonElement>(null);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const before = useRef<{ key: string; state: CardView['state'] } | null>(null);

  // What the office says, as far as the deck shows it: read anew on every change of the office, and drawn anew only when it differs.
  const heard = useOffice(() => (office.me ? JSON.stringify(seenNow()) : ''));
  const o = useMemo(() => (heard ? JSON.parse(heard) as Seen : NOBODY), [heard]);
  const me = o.me, group = o.group, area = o.room, members = o.members;
  const key = area ? roomKey(area.id) : group ? groupKey(group.id) : '';
  const mine = note && note.key === key ? note : null;
  const wait = mine?.problem === 'rate_limited' ? Math.max(0, Math.ceil((mine.until - now) / 1000)) : 0;
  const show = office.shown();
  const meetingEvents = show.meetingMarks;
  // Whether the page has the bookings of this room. Then they are the answer, and nothing running is
  // one too: what the office told at an earlier press counts only where the page has none, so a
  // booking cancelled or ended early is over here at once and not at the end it was told.
  const listed = !!area && show.bookings;
  // The page names the booking that began first where two overlap; the office names another at a press (bookings.ts, `running`).
  const running = listed ? nowAndNext(o.bookings, clock).current : null;
  const booked = running ? { subject: running.private ? say('cal.private') : running.subject, end: running.end } : !listed && told && told.key === key && told.end > clock ? told : null;
  // A booked meeting is joined by who organises it and who is invited. Everyone else in the room talks in the room's own meeting.
  const own = !!running && running.organiserMemberId === me.id;
  // A meeting of someone's calendar holding the room: the office told already whether the person is invited.
  const scheduled = !!running && running.id.startsWith('cal:');
  const asked = scheduled ? office.scheduledMeeting(running!.id)?.invited ?? false : running && invited && invited.room === area?.id ? invited.ids.has(running.id) : null;
  const joinsBooked = running ? running.online && (own || asked === true) : !!booked;
  const other = !listed && toldOther && toldOther.key === key && toldOther.until > clock ? toldOther : null;
  // Said once the office has answered that the person is not among the invited, or when it handed out the room's meeting instead.
  const uninvited = uninvitedNote(running && scheduled ? { ...running, private: true } : running, own, asked, other);
  const view = conversationCard({
    me: { id: me.id, guest: me.guest, inMeeting: me.inMeeting },
    group, room: area, inRoom: o.inRoom, lockedBy: o.lockedBy, members,
    meetingEvents, teams, problem: mine?.problem ?? null, wait, opened: opened === key && key !== '', talkOff: !show.talk, demo,
    // Only a booking with a Teams meeting has one to join. One without is said, and the room keeps its own meeting.
    booked: joinsBooked,
  });

  // Whether the booking that runs is the person's to join is asked once per booking, and not for their own.
  const runningId = running && running.online && !own && !scheduled ? running.id : '', runningRoom = area?.id ?? null;
  useEffect(() => {
    if (!runningId || runningRoom == null) return;
    let dead = false;
    void office.invitedTo(runningRoom).then(ids => { if (!dead && ids) setInvited({ room: runningRoom, ids }); });
    return () => { dead = true; };
  }, [runningId, runningRoom]);

  const knockLeft = knocked && view?.knockAt === knocked.at ? Math.max(0, knocked.until - now) : 0;
  // The seconds of a wait, and of "knocked", count down on the deck.
  useEffect(() => {
    if (!wait && !knockLeft) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.min(1000, knockLeft || 1000));
    return () => clearTimeout(timer);
  }, [wait, knockLeft, now]);

  // Connected in the meantime: what stood in the way is gone, and the button starts the meeting.
  useEffect(() => { if (teams.connected) setNote(n => (n?.problem === 'connect_required' || n?.problem === 'reconnect_required' ? null : n)); }, [teams.connected]);

  const state = view?.state ?? null;
  useEffect(() => {
    const was = before.current;
    before.current = view && state ? { key: view.key, state } : null;
    // Walked away while the answer was under way: the deck is gone, so the reason is said in passing.
    if (!view) {
      if (note?.problem === 'nobody_here') useUi.getState().toast(say('toast.nobody'));
      if (note) setNote(null);
      if (opened) setOpened(null);
      if (toldOther) setToldOther(null);
      if (menu) setMenu(false);
      return;
    }
    if (!was || was.key !== view.key) return;
    // Left the meeting in Teams: the deck offers to join again instead of claiming it is still open.
    if (was.state === 'inside' && state !== 'inside' && opened) setOpened(null);
  }, [view?.key, state]);

  // The rest of the page is told that the deck is there: the meeting that starts is not also said in a toast.
  const there = !!view;
  useEffect(() => {
    useUi.getState().set({ deckShown: there });
    return () => { if (there) useUi.getState().set({ deckShown: false }); };
  }, [there]);

  const people = view ? view.others.map(id => o.people.find(p => p.id === id)).filter(p => !!p) : [];
  const insideIds = new Set(view?.insideIds ?? []);
  const room: DeckRoom | null = view?.scope === 'room' ? {
    booked: joinsBooked && booked ? { subject: booked.subject || say('cal.noTitle'), end: booked.end } : null,
    uninvited,
    running: booked && !joinsBooked ? { subject: booked.subject || say('cal.noTitle'), end: booked.end } : null,
    scheduled,
  } : null;
  const deck = deckOf(view, room, {
    names: people.map(p => p.name), insideNames: people.filter(p => insideIds.has(p.id)).map(p => p.name),
    busy, wait, waitTotal: mine?.wait ?? wait, knockLeft, inTeams: office.inTeams,
  });

  // The meeting is prepared ahead once the person has stood still here for two seconds, where the
  // button would open the meeting of this place (net/prepare.ts): talking is possible, nothing stands
  // in the way, and no booked meeting runs in the room: not one theirs to join, and not one they are
  // not invited to (a room a meeting of a calendar holds included), since the room's meeting is that
  // one while it lasts. Not for guests, not for whoever cannot start a meeting nobody started yet,
  // and only while the page is in front of the person. "Do not disturb" does not matter: nobody sees any of it.
  const bookedHere = !!area && bookedMeetingRuns(listed ? o.bookings.filter(b => b.room !== 'declined' && b.start <= clock && clock < b.end) : null, !!booked, !!other);
  const may = !!view && !!deck && view.notice === null && (view.action === 'talk' || view.action === 'join')
    && (view.state === 'start' || view.state === 'join') && !joinsBooked && !bookedHere && show.talk && teams.available
    && !me.guest && (teams.connected || view.state === 'join') && !mine && !busy;
  // The place beyond the key, for cooling down: a room, or for a group the people in it, whose id is new each time it forms.
  const place = area ? roomKey(area.id) : group ? `people:${[...group.memberIds].sort().join(',')}` : '';
  const where = useRef({ key: '', may: false, place: '' });
  where.current = { key: view?.key ?? '', may, place };
  useEffect(() => {
    const look = () => { const m = office.me; prepared.stand(where.current.key || null, m ? `${m.x},${m.y}` : '', where.current.may && inFront(), where.current.place); };
    look();
    // Every step changes the spot and starts the wait anew. Looking away stops it.
    const off = office.onChange(look);
    window.addEventListener('focus', look); window.addEventListener('blur', look); document.addEventListener('visibilitychange', look);
    return () => { off(); window.removeEventListener('focus', look); window.removeEventListener('blur', look); document.removeEventListener('visibilitychange', look); };
  }, [view?.key, may, place]);
  useEffect(() => () => prepared.stand(null, '', false), []);

  /** Asks the people of the locked conversation to be let in. They hear it, and unlock or do not. */
  const knock = () => {
    if (!view?.knockAt) return;
    // Without a connection nobody hears it: that is said instead of "you knocked".
    if (office.act('group.knock', { groupId: view.knockAt })) { setNow(Date.now()); setKnocked({ at: view.knockAt, until: Date.now() + KNOCK_MS }); }
    else useUi.getState().toast(t('toast.notSent'), 'warn');
  };

  /** What the office answered about the meeting, taken in: the booking it named, and whether the meeting opened. */
  const handed = (answer: Ready, at: string, shown: boolean) => {
    // The office says whose meeting it handed out. That is where the person stood when it
    // answered, which is not always where they stood when they asked.
    const of = answer.key || at;
    setTold(answer.booking ? { key: of, ...answer.booking } : null);
    // Until the booking ends, where the office said when that is: for a guest it says only that there is one, which is kept for this visit to the room.
    setToldOther(answer.uninvited ? { key: of, subject: answer.uninvited.subject, until: answer.uninvited.end ?? Number.MAX_SAFE_INTEGER } : null);
    // A booked meeting is the booking's, not the room's: it is not the one to open here next time.
    if (!answer.booking) prepared.keep(of, answer);
    if (shown) setOpened(of); else setNote({ key: of, problem: 'blocked', until: 0 });
    // Opened in a room: walking out of it while still inside is said (LeaveNotice.tsx).
    if (shown) joinedHere(answer);
  };

  /** A press is under way: a second click or Enter in the meantime does nothing (no second tab, no second report). */
  const pressing = useRef(false);
  const talk = async () => {
    if (busy || !view || pressing.current) return;
    pressing.current = true;
    // Whoever starts or joins the meeting is back.
    if (office.me?.status === 'brb') office.act('presence.setBrb', { brb: false });
    try { await talkNow(view.key); } finally { pressing.current = false; }
  };
  const talkNow = async (at: string) => {
    // Prepared ahead: opened at once, inside this click, so that the tab is never left empty while
    // Microsoft makes the meeting. Then the office is told, and the others see the meeting start.
    const handy = openPrepared(prepared, at, joinsBooked, openLink);
    if (handy) {
      const { ready } = handy;
      setNote(null);
      // Told whether or not the deck is still there, and again a few times when the office did not
      // answer or asked to wait: until it hears of it, nobody else knows the meeting is open. It
      // names the place and the link, so that it opens nothing where the person stands by then;
      // and it stops when the office stops or someone else signs in. The button is free again as
      // soon as the tab is open: the report goes on without it.
      const me = office.selfId;
      const still = () => office.running && office.selfId === me;
      const after = ({ answer, retried, stopped }: Reported) => {
        if (stopped) return;
        if (!answer.ok) {
          // Opened all the same. What the office refused (the person walked on, the link is not the
          // one of the place any more, a conversation was locked) is not said over the meeting that
          // is open; the link is not used again.
          prepared.forget(at);
          return;
        }
        // Another link in the first answer: opened too, where that can still be done. Never for a
        // retry, which may come long after, wherever the person is by then.
        if (answer.url !== ready.url) { if (!retried) void openLink(answer.url).then(again => { if (alive.current) handed(answer, at, again); }); }
        else if (!answer.booking) prepared.keep(answer.key || at, answer);
      };
      const shown = await pressPrepared(handy.shown, () => reportOpened(() => office.meeting({ key: at, url: ready.url }), still), after);
      if (alive.current) handed(ready, at, shown);
      return;
    }
    setBusy(true); setNote(null);
    const got: { answer?: MeetingAnswer } = {};
    // The first to ask starts the meeting, everyone after gets the same one.
    const shown = await openLink(async () => { got.answer = await office.meeting(); return got.answer.ok ? got.answer.url : null; });
    if (!alive.current) return;
    setBusy(false);
    const answer = got.answer;
    if (answer?.ok) {
      handed(answer, at, shown);
    } else if (answer?.problem === 'offline') {
      useUi.getState().toast(t('common.noAnswer'), 'warn');
    } else {
      setNow(Date.now());
      setNote({ key: at, problem: answer?.problem ?? 'failed', until: Date.now() + (answer?.wait ?? 0) * 1000, wait: answer?.wait ?? 0 });
      // The office says the same on the state socket. Taken from the answer too, in case that is slower.
      if (answer?.problem === 'reconnect_required') useUi.getState().set({ teams: { ...useUi.getState().teams, connected: false } });
    }
  };

  /** Connects Microsoft Teams: inside Teams on the spot, in a browser by way of Microsoft and back. */
  const connect = async () => {
    if (!office.inTeams) { location.assign('/api/teams/connect'); return; }
    if (busy) return;
    setBusy(true);
    const result = await office.connectTeams();
    if (result === 'connected') useUi.getState().toast(say('toast.teamsConnected'));
    else useUi.getState().toast(say(`teams.problem.${result}`), 'warn');
    if (alive.current) setBusy(false);
  };

  const button = deck ? deck.primary ?? deck.quiet[0] ?? null : null;
  const press = (a: DeckAction) => { if (a.disabled || a.busy) return; if (a.does === 'knock') knock(); else if (a.does === 'connect') void connect(); else void talk(); };
  const pressNow = useRef<() => void>(() => {});
  pressNow.current = () => { if (deck?.primary) press(deck.primary); };

  // The Enter key of the map presses the filled button, but not in the moment it appears or changes.
  const primary = deck?.primary && !deck.primary.disabled ? `${view!.key} ${deck.primary.id}` : '';
  const tr = (s: Say): string => (t as (key: Say['key'], params?: Say['params']) => string)(s.key, s.params);
  const said = deck?.primary ? tr(deck.primary.label) : '';
  useEffect(() => {
    if (!there) { controls.setDeck(null); return; }
    // The half second counts from when the button is on screen, not from when the page was told to
    // draw it: until the frame after this one is painted the key presses nothing (`NOT_SHOWN`).
    const button: DeckButton = { primary: !!primary, since: NOT_SHOWN, press: () => pressNow.current() };
    controls.setDeck(button);
    let frame = requestAnimationFrame(() => { frame = requestAnimationFrame(() => { button.since = performance.now(); }); });
    if (primary) announce(t('talk.said.enter', { action: said }));
    return () => { cancelAnimationFrame(frame); controls.setDeck(null); };
  }, [there, primary]);

  if (!view || !deck) return null;
  const title = tr(deck.title);
  const faces = people.slice(0, FACES - 1), rest = people.length - faces.length;
  // "Jetzt buchen" in a room that is free for the slot of now: the room only, to the next half hour, with a way to take it back in the toast.
  const quick = view.roomId == null ? null : quickFor(view.roomId, Date.now());
  const roomName = view.roomId == null ? '' : office.floor?.areas.find(x => x.id === view.roomId)?.name ?? '';
  const items: MenuItem[] = view.roomId == null ? [] : [
    ...(quick ? [{ id: 'book-now', label: t('book.now', { time: formatTime(quick.end) }), icon: 'calendar' as const, testid: 'talk-book-now', onSelect: () => { setMenu(false); void bookNow({ id: view.roomId!, name: roomName }); focusMap(); } }] : []),
    ...(show.bookings ? [{ id: 'book', label: t('book.action'), icon: 'calendar' as const, testid: 'talk-book', onSelect: () => { setMenu(false); useUi.getState().openPane({ kind: 'book', areaId: view.roomId }); } }] : []),
    { id: 'details', label: t('room.details'), icon: 'door' as const, testid: 'talk-room', onSelect: () => { setMenu(false); useUi.getState().openPane({ kind: 'room', areaId: view.roomId! }); } },
    { id: 'copy', label: t('talk.copyRoom'), icon: 'link' as const, testid: 'talk-copy', onSelect: () => { setMenu(false); void copyLink(roomKey(view.roomId!)); focusMap(); } },
  ];
  const lineProps: Record<string, string | undefined> = deck.lineKind === 'booking' ? { 'data-testid': 'talk-booking', role: 'status' }
    : deck.lineKind === 'wait' ? { 'data-testid': 'talk-wait', 'data-notice': 'wait' }
    : deck.alert ? { role: 'alert', 'data-notice': view.notice ?? undefined }
    : deck.code === 'off' || deck.code === 'demo' ? { role: 'note', 'data-notice': deck.code } : { role: 'status' };
  return (
    <section className={`vo-deck${deck.primary ? ' vo-deck--ask' : ''}`} aria-label={view.scope === 'room' ? t('talk.region.room') : t('talk.region.group')} data-testid="conversation" data-scope={view.scope} data-state={view.state} data-code={deck.code}>
      <ul className="vo-deck-pile">
        {faces.map(p => (
          <li key={p.id}>
            <button type="button" className={`vo-deck-face${insideIds.has(p.id) ? ' is-inside' : ''}`} title={p.name} aria-haspopup="dialog" onClick={() => useUi.getState().set({ selected: p.id })}>
              <Portrait outfit={p.outfit} size={32} />
              <span className="vo-sr">{p.name}</span>
              {p.handRaised && <span className="vo-deck-hand"><Icon name="hand" size={16} /><span className="vo-sr">{t('talk.hand')}</span></span>}
              {insideIds.has(p.id) && <span className="vo-sr">{t('meeting.mark')}</span>}
            </button>
          </li>
        ))}
        {rest > 0 && <li className="vo-deck-rest"><span aria-hidden="true">{t('talk.pile.more', { count: rest })}</span><span className="vo-sr">{t('talk.more', { count: rest })}</span></li>}
        <li className={`vo-deck-face vo-deck-face--self${insideIds.has(me.id) ? ' is-inside' : ''}`}>
          <Portrait outfit={o.me.outfit} size={32} />
          <span className="vo-sr">{t('talk.you')}</span>
          {insideIds.has(me.id) && <span className="vo-sr">{t('meeting.mark')}</span>}
        </li>
      </ul>
      <div className="vo-deck-text">
        <h2 className="vo-deck-title" title={title}>
          <span className="vo-deck-name">{title}</span>
          {view.locked && deck.code !== 'locked' && <span className="vo-deck-tag" data-testid="locked" title={t('talk.locked.hint')}><Icon name="lock" size={16} />{t('talk.locked')}</span>}
        </h2>
        {deck.line && (
          <p className={`vo-deck-line${deck.alert ? ' vo-deck-line--alert' : ''}`} title={deck.hint ? tr(deck.hint) : undefined} {...lineProps}>
            {tr(deck.line)}
            {/* The long explanation is for a screen reader; the eye gets it on hover. The one of a wait is said by itself below, once. */}
            {deck.alert && deck.hint && deck.lineKind !== 'wait' && <span className="vo-sr">{tr(deck.hint)}</span>}
          </p>
        )}
        {/* The seconds of a wait count down in a line that is not read out: an alert that changes every second is said again every second.
            What is said, once, is the sentence as it stood when the wait began. */}
        {deck.lineKind === 'wait' && deck.hint && <p className="vo-sr" role="alert" data-testid="talk-wait-said">{tr(deck.hint)}</p>}
        {/* Right back: nobody starts a conversation with the person, and the deck says how to be back. "Sprechen" still works and ends it. */}
        {/* No live region: the change itself is said once by the dock (Dock.tsx), not again here. */}
        {me.brb && <p className="vo-deck-line" data-testid="talk-brb">{t(typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches ? 'talk.line.brb.touch' : 'talk.line.brb')}</p>}
        {deck.uninvited && <p className="vo-sr" role="note" data-testid="talk-uninvited">{tr(deck.uninvited)}</p>}
        {deck.hint && !deck.alert && <p className="vo-sr" id={hintId}>{tr(deck.hint)}</p>}
      </div>
      <div className="vo-deck-actions">
        {button && (
          <Button
            variant={button === deck.primary ? 'filled' : 'outline'} icon={button.does === 'knock' ? 'knock' : button.does === 'connect' ? 'link' : 'meet'}
            className="vo-deck-button" data-testid="talk-action" data-action={button.data} busy={button.busy} disabled={button.disabled}
            aria-label={button.name ? tr(button.name) : undefined} title={button.note ? tr(button.note) : undefined}
            aria-describedby={deck.hint && !deck.alert ? hintId : undefined} onClick={() => press(button)}
          >
            {tr(button.label)}
            {button.ring !== null && <Ring left={button.ring} />}
          </Button>
        )}
        {button?.note && <span className="vo-sr" role="note">{tr(button.note)}</span>}
        {items.length > 0 && (
          <>
            <button type="button" ref={more} className="vo-deck-more" data-testid="deck-more" title={t('talk.more.menu')} aria-label={t('talk.more.menu')} aria-haspopup="true" aria-expanded={menu} onClick={() => setMenu(v => !v)}><Icon name="more" /></button>
            {menu && (
                <Popover anchor={more.current} open onClose={() => setMenu(false)} placement="above" label={t('talk.more.menu')} menu testid="deck-menu">
                  <Menu items={items} label={t('talk.more.menu')} />
                </Popover>
            )}
          </>
        )}
      </div>
    </section>
  );
}
