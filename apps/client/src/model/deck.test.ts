import { describe, expect, it } from 'vitest';
import { translate } from '../i18n/index.ts';
import type { CardView } from '../net/talk.ts';
import { dockInset, ENTER_GUARD_MS, KNOCK_MS, NOT_SHOWN, RING, codeOf, deckOf, dockControls, enterPresses, placeActions, titleOf, type Deck, type DeckCode, type DeckRoom, type DockFacts } from './deck.ts';

/** Standing with Anna in the open, nothing started. */
function view(over: Partial<CardView> = {}): CardView {
  return { key: 'group:g1', scope: 'group', roomId: null, roomName: null, others: ['m_anna'], locked: false, state: 'start', inside: 0, insideIds: [], notice: null, action: 'talk', knockAt: null, held: false, ...over };
}
const room = (over: Partial<CardView> = {}): CardView => view({ key: 'room:7', scope: 'room', roomId: 7, roomName: 'Willow', ...over });
const END = new Date(2026, 0, 5, 15, 30).getTime();
const booked: DeckRoom = { booked: { subject: 'Weekly', end: END }, uninvited: null };
const uninvited: DeckRoom = { booked: null, uninvited: { subject: 'Weekly', end: END } };

/** How many buttons the deck shows, and how many of them are filled. */
const buttons = (d: Deck) => ({ filled: d.primary ? 1 : 0, quiet: d.quiet.length });

/**
 * Every notice of the card has a state of the deck, and every action of the card a button. The two
 * records are checked by the compiler: a notice or an action added in net/talk.ts fails here until
 * the deck knows it.
 */
const BY_NOTICE: Record<NonNullable<CardView['notice']>, DeckCode> = {
  off: 'off', demo: 'demo', connect: 'connect', reconnect: 'reconnect', colleague: 'colleague', nobody: 'nobody', locked: 'locked',
  wait: 'wait', unavailable: 'unavailable', lobby: 'lobby', microsoft: 'microsoft', failed: 'failed', blocked: 'blocked',
};
const BY_ACTION: Record<NonNullable<CardView['action']>, CardView> = {
  talk: view(), join: view({ state: 'join', action: 'join' }), again: view({ state: 'opened', action: 'again' }),
  retry: view({ notice: 'unavailable', action: 'retry' }), knock: view({ notice: 'locked', action: 'knock', knockAt: 'g2' }),
};

describe('the state of the deck', () => {
  it('is none where there is no card', () => {
    expect(deckOf(null)).toBeNull();
  });

  it('follows every notice of the card', () => {
    for (const [notice, code] of Object.entries(BY_NOTICE)) expect(codeOf(view({ notice: notice as keyof typeof BY_NOTICE }))).toBe(code);
  });

  it('has a button for every action of the card, and carries the action on it', () => {
    for (const [action, v] of Object.entries(BY_ACTION)) {
      const d = deckOf(v)!;
      const button = d.primary ?? d.quiet[0];
      expect(button, action).toBeTruthy();
      expect(button.data).toBe(action);
    }
  });

  it('start: one filled button that starts the meeting', () => {
    const d = deckOf(view(), null, { names: ['Anna'] })!;
    expect(d).toMatchObject({ code: 'start', line: null, primary: { id: 'talk', does: 'talk', data: 'talk', label: { key: 'talk.action.talk' } }, quiet: [], more: [] });
    expect(d.title).toEqual({ key: 'talk.with.one', params: { name: 'Anna' } });
  });

  it('says "Sprechen" on the button that starts, joins and joins a booking, and names it so that the name begins with that word', () => {
    const start = deckOf(view())!.primary!, join = deckOf(view({ state: 'join', action: 'join' }))!.primary!;
    const ownBooking = deckOf(room({ state: 'join', action: 'join' }), booked)!.primary!;
    expect([start.name, join.name, ownBooking.name]).toEqual([{ key: 'talk.action.talk.name' }, { key: 'talk.action.join' }, { key: 'talk.action.booked' }]);
    for (const lang of ['de', 'en'] as const) {
      const word = lang === 'de' ? 'Sprechen' : 'Talk';
      for (const b of [start, join, ownBooking]) {
        expect(translate(lang, b.label.key)).toBe(word);
        // WCAG 2.5.3: what is heard begins with what is seen.
        expect(translate(lang, b.name!.key).startsWith(`${word} – `), `${lang} ${b.name!.key}`).toBe(true);
      }
    }
  });

  it('join: says who is inside already, and one filled button', () => {
    const v = view({ state: 'join', action: 'join', inside: 1, insideIds: ['m_anna'] });
    expect(deckOf(v, null, { insideNames: ['Anna'] })).toMatchObject({ code: 'join', line: { key: 'talk.line.joined.one', params: { name: 'Anna' } }, primary: { id: 'join', label: { key: 'talk.action.join.short' }, name: { key: 'talk.action.join' } } });
    expect(deckOf(v, null, { insideNames: ['Anna', 'Bo'] })!.line).toEqual({ key: 'talk.line.joined.many', params: { count: 2 } });
    // Where the office is not told who is inside, only that a meeting was started.
    expect(deckOf(view({ state: 'join', action: 'join', inside: null }))!.line).toEqual({ key: 'talk.status.join' });
  });

  it('opened: nothing is asked any more, the button to open Teams again is quiet', () => {
    const d = deckOf(view({ state: 'opened', action: 'again' }))!;
    expect(d).toMatchObject({ code: 'opened', line: { key: 'talk.line.opened' }, hint: { key: 'talk.status.openedTab' }, primary: null, quiet: [{ id: 'again', data: 'again' }] });
    expect(deckOf(view({ state: 'opened', action: 'again' }), null, { inTeams: true })!.hint).toEqual({ key: 'talk.status.openedTeams' });
  });

  it('inside: says so with how many are in, and the button is quiet', () => {
    expect(deckOf(view({ state: 'inside', action: 'again', inside: 3 }))).toMatchObject({ code: 'inside', line: { key: 'talk.line.inside.count', params: { count: 3 } }, primary: null, quiet: [{ id: 'again' }] });
    expect(deckOf(view({ state: 'inside', action: 'again', inside: 1 }))!.line).toEqual({ key: 'talk.line.inside' });
  });

  it('locked: knocking is the one thing to do; after it the button waits and says so', () => {
    const v = view({ notice: 'locked', action: 'knock', knockAt: 'g2' });
    const d = deckOf(v)!;
    expect(d).toMatchObject({ code: 'locked', title: { key: 'talk.title.locked' }, line: { key: 'talk.line.locked' }, alert: true, primary: { id: 'knock', does: 'knock', data: 'knock' }, quiet: [] });
    const after = deckOf(v, null, { knockLeft: KNOCK_MS })!;
    expect(after).toMatchObject({ line: { key: 'toast.knocked' }, primary: null, quiet: [{ id: 'knock', disabled: true, ring: RING, label: { key: 'talk.action.knocked' } }] });
    expect(deckOf(v, null, { knockLeft: 1 })!.quiet[0].ring).toBe(1);
    // The office refused before the page saw which conversation is locked: nothing to knock at.
    expect(buttons(deckOf(view({ notice: 'locked', action: null }))!)).toEqual({ filled: 0, quiet: 0 });
  });

  it('connect and reconnect: connecting Teams is the one thing to do', () => {
    for (const notice of ['connect', 'reconnect'] as const) {
      const d = deckOf(view({ notice }))!;
      expect(d).toMatchObject({ code: notice, line: { key: 'talk.line.connect' }, hint: { key: `talk.notice.${notice}` }, primary: { id: 'connect', does: 'connect', data: 'connect' }, quiet: [] });
    }
  });

  it('colleague: someone else has to start, the button cannot be pressed', () => {
    expect(deckOf(view({ notice: 'colleague' }))).toMatchObject({ code: 'colleague', primary: null, quiet: [{ id: 'join', disabled: true }] });
  });

  it('wait: counts down on the line and on the ring, and says the first sentence only once', () => {
    const v = view({ notice: 'wait', held: true });
    const d = deckOf(v, null, { wait: 3, waitTotal: 5 })!;
    expect(d).toMatchObject({ code: 'wait', lineKind: 'wait', line: { key: 'talk.line.wait', params: { count: 3 } }, hint: { key: 'talk.notice.wait', params: { count: 5 } }, primary: null });
    expect(d.quiet[0]).toMatchObject({ disabled: true, ring: 5 });
    expect(deckOf(v, null, { wait: 5, waitTotal: 5 })!.quiet[0].ring).toBe(RING);
    expect(deckOf(v, null, { wait: 1, waitTotal: 5 })!.quiet[0].ring).toBe(2);
  });

  it('microsoft, failed, blocked: one filled button to try again, which still carries what the card called the action', () => {
    for (const notice of ['microsoft', 'failed', 'blocked'] as const) {
      expect(deckOf(view({ notice }))).toMatchObject({ code: notice, line: { key: `talk.line.${notice}` }, alert: true, primary: { id: 'retry', does: 'talk', data: 'talk', label: { key: 'talk.action.retry' } }, quiet: [] });
    }
  });

  it('unavailable: nothing is asked, trying again stays possible', () => {
    expect(deckOf(view({ notice: 'unavailable', action: 'retry' }))).toMatchObject({ code: 'unavailable', primary: null, quiet: [{ id: 'retry', data: 'retry' }] });
  });

  it('off: one sentence and no button', () => {
    const d = deckOf(room({ notice: 'off', action: null }), uninvited)!;
    expect(d).toMatchObject({ code: 'off', line: { key: 'talk.notice.off' }, primary: null, quiet: [], uninvited: null });
  });

  it('lobby and nobody: said, and the button stays the one of the meeting', () => {
    expect(deckOf(view({ notice: 'lobby' }))).toMatchObject({ code: 'lobby', line: { key: 'talk.line.lobby' }, primary: { id: 'talk' } });
    expect(deckOf(view({ notice: 'nobody' }))).toMatchObject({ code: 'nobody', line: { key: 'talk.line.nobody' }, primary: { id: 'talk' } });
  });

  it('room-free: alone in a room nothing is pressing, the button is quiet', () => {
    const d = deckOf(room({ others: [] }))!;
    expect(d).toMatchObject({ code: 'room-free', title: { key: 'talk.title.named', params: { room: 'Willow' } }, line: { key: 'talk.count', params: { count: 1 } }, primary: null, quiet: [{ id: 'talk' }], more: ['book', 'details', 'copy'] });
    // With someone else in the room it is a conversation to start.
    expect(deckOf(room())).toMatchObject({ code: 'start', title: { key: 'talk.title.roomCount', params: { room: 'Willow', count: 2 } }, primary: { id: 'talk' } });
  });

  it('room-booked-invited: the line names the booking, the filled button joins it', () => {
    const d = deckOf(room({ others: [], state: 'join', action: 'join' }), booked)!;
    expect(d).toMatchObject({ code: 'room-booked-invited', lineKind: 'booking', hint: { key: 'talk.status.booked' }, primary: { id: 'join', data: 'join' }, quiet: [], uninvited: null });
    expect(d.line).toMatchObject({ key: 'talk.booking.now', params: { subject: 'Weekly' } });
    // Once opened or inside, the booking stays on the line.
    expect(deckOf(room({ state: 'opened', action: 'again' }), booked)).toMatchObject({ code: 'opened', lineKind: 'booking', primary: null });
  });

  it('room-booked-uninvited: says so, and a quiet button opens the room\'s own meeting, with a note that it is not the booked one', () => {
    const d = deckOf(room({ others: [] }), uninvited)!;
    expect(d).toMatchObject({ code: 'room-booked-uninvited', primary: null, uninvited: { key: 'talk.booking.uninvited', params: { subject: 'Weekly' } } });
    expect(d.line).toMatchObject({ key: 'talk.line.uninvited' });
    expect(d.quiet).toMatchObject([{ id: 'talk', note: { key: 'talk.note.openMeeting' } }]);
    // A booking whose subject may not be told, and one whose end the office did not say.
    const plain = deckOf(room(), { booked: null, uninvited: { subject: '', end: null } })!;
    expect(plain).toMatchObject({ uninvited: { key: 'talk.booking.uninvited.plain' }, line: { key: 'talk.line.uninvited.plain' } });
    // The sentence stays once the room's meeting was opened.
    expect(deckOf(room({ state: 'opened', action: 'again' }), uninvited)).toMatchObject({ code: 'opened', uninvited: { key: 'talk.booking.uninvited' } });
  });

  it('room-booked-uninvited for a Teams meeting of someone\'s calendar: no button at all, just what runs here', () => {
    const d = deckOf(room({ others: [] }), { booked: null, uninvited: { subject: '', end: null }, scheduled: true })!;
    expect(d).toMatchObject({ code: 'room-booked-uninvited', primary: null, quiet: [], uninvited: { key: 'talk.booking.uninvited.plain' } });
  });

  it('a booking without a meeting of its own is named, and the room keeps its own meeting', () => {
    const running: DeckRoom = { booked: null, uninvited: null, running: { subject: 'Lunch', end: END } };
    expect(deckOf(room({ others: [] }), running)).toMatchObject({ code: 'room-free', lineKind: 'booking', line: { key: 'talk.booking.now', params: { subject: 'Lunch' } }, primary: null, quiet: [{ id: 'talk' }] });
    expect(deckOf(room(), running)).toMatchObject({ code: 'start', lineKind: 'booking', primary: { id: 'talk' } });
    expect(deckOf(room({ notice: 'failed' }), running)).toMatchObject({ lineKind: 'plain', line: { key: 'talk.line.failed' } });
  });

  it('a booking says nothing about a conversation outside a room', () => {
    expect(deckOf(view(), booked)).toMatchObject({ code: 'start', uninvited: null });
  });

  it('shows exactly one filled button or none, never a quiet one next to it, and at most one button at all', () => {
    const rooms = [null, booked, uninvited];
    const states: Partial<CardView>[] = [{}, { state: 'join', action: 'join' }, { state: 'opened', action: 'again' }, { state: 'inside', action: 'again', inside: 2 }];
    const seen = new Set<DeckCode>();
    for (const base of [view, room, (o: Partial<CardView>) => room({ others: [], ...o })]) {
      for (const r of rooms) for (const s of states) {
        for (const notice of [null, ...Object.keys(BY_NOTICE)] as CardView['notice'][]) {
          const action: CardView['action'] = notice === 'off' || notice === 'demo' ? null : notice === 'locked' ? 'knock' : notice === 'unavailable' ? 'retry' : (s.action ?? 'talk');
          for (const facts of [{}, { knockLeft: 4000, wait: 2, waitTotal: 5 }]) {
            const d = deckOf(base({ ...s, notice, action, knockAt: notice === 'locked' ? 'g2' : null }), r, facts)!;
            seen.add(d.code);
            const b = buttons(d);
            expect(b.filled + b.quiet, d.code).toBeLessThanOrEqual(1);
            if (d.primary) expect(d.primary.disabled).toBe(false);
          }
        }
      }
    }
    // Every state the deck knows was reached.
    const all: DeckCode[] = ['start', 'join', 'opened', 'inside', 'locked', 'connect', 'reconnect', 'colleague', 'wait', 'microsoft', 'failed', 'blocked', 'unavailable', 'off', 'demo', 'lobby', 'nobody', 'room-free', 'room-booked-invited', 'room-booked-uninvited'];
    expect([...seen].sort()).toEqual([...all].sort());
  });
});

describe('the deck in the public demo', () => {
  it('says what an office of one\'s own would do, with the button that does it greyed out, and nothing to press', () => {
    for (const v of [view({ notice: 'demo', action: null }), room({ notice: 'demo', action: null }), view({ notice: 'demo', action: null, state: 'join' })]) {
      const d = deckOf(v, uninvited)!;
      expect(d).toMatchObject({ code: 'demo', line: { key: 'talk.notice.demo' }, hint: { key: 'talk.notice.demo.hint' }, primary: null, uninvited: null, alert: false });
      expect(d.quiet).toHaveLength(1);
      expect(d.quiet[0]).toMatchObject({ disabled: true, note: { key: 'talk.notice.demo' } });
    }
  });
});

describe('the title of the deck', () => {
  it('names up to two people and counts the rest', () => {
    expect(titleOf(view(), 'start', [])).toEqual({ key: 'talk.title' });
    expect(titleOf(view(), 'start', ['Anna', 'Bo'])).toEqual({ key: 'talk.with.two', params: { a: 'Anna', b: 'Bo' } });
    expect(titleOf(view(), 'start', ['Anna', 'Bo', 'Cy', 'Di'])).toEqual({ key: 'talk.with.more', params: { a: 'Anna', count: 3 } });
  });
  it('is the room without a name where it has none', () => {
    expect(titleOf(room({ roomName: null }), 'start', ['Anna'])).toEqual({ key: 'talk.title.room' });
  });
});

describe('the Enter key of the map', () => {
  it('presses only a filled button, and not for a moment after it appeared or changed', () => {
    expect(enterPresses({ primary: true, since: 1000, now: 1000 + ENTER_GUARD_MS })).toBe(true);
    expect(enterPresses({ primary: true, since: 1000, now: 1000 + ENTER_GUARD_MS - 1 })).toBe(false);
    // Not on screen yet: however late the key comes, it presses nothing.
    expect(enterPresses({ primary: true, since: NOT_SHOWN, now: 1e12 })).toBe(false);
    expect(enterPresses({ primary: false, since: 0, now: 10_000 })).toBe(false);
  });
});

describe('the lower part of the dock', () => {
  const rest: DockFacts = { inGroup: false, mayLock: true, freeDesk: false, ownDeskHere: false, hasDesk: false };
  it('holds at rest: the person, how they are (be right back, focusing, do not disturb), Feierabend, one thing about the place, more', () => {
    expect(dockControls({ ...rest, hasDesk: true, feierabend: true })).toEqual({ bar: ['ich', 'brb', 'focus', 'busy', 'feierabend', 'place', 'more'], place: 'toDesk', more: [] });
    expect(dockControls({ ...rest, freeDesk: true, hasDesk: true })).toMatchObject({ place: 'take', more: ['toDesk'] });
    // A guest does not leave for the day; who may not set a status of their own has do not disturb alone.
    expect(dockControls({ ...rest, hasDesk: true }).bar).toEqual(['ich', 'brb', 'focus', 'busy', 'place', 'more']);
    expect(dockControls({ ...rest, presence: false }).bar).toEqual(['ich', 'busy', 'more']);
  });
  it('puts the desk under "more" where the map area is narrow (the Teams side pane), and keeps how one is on the bar', () => {
    expect(dockControls({ ...rest, hasDesk: true, feierabend: true, narrow: true })).toEqual({ bar: ['ich', 'brb', 'focus', 'busy', 'feierabend', 'more'], place: null, more: ['toDesk'] });
  });
  it('offers the way back while out for the day, and little else', () => {
    expect(dockControls({ ...rest, hasDesk: true, feierabend: true, out: true })).toEqual({ bar: ['ich', 'feierabend', 'more'], place: null, more: ['toDesk'] });
  });
  it('holds no place control where nothing about the place applies, and never puts giving a desk up on the bar', () => {
    expect(dockControls(rest).bar).toEqual(['ich', 'brb', 'focus', 'busy', 'more']);
    expect(dockControls({ ...rest, ownDeskHere: true, hasDesk: true })).toEqual({ bar: ['ich', 'brb', 'focus', 'busy', 'place', 'more'], place: 'toDesk', more: ['release'] });
  });
  it('holds six in a conversation, and the hand only there', () => {
    const talk = dockControls({ ...rest, inGroup: true, hasDesk: true });
    expect(talk.bar).toEqual(['ich', 'hand', 'busy', 'lock', 'leave', 'more']);
    expect(talk).toMatchObject({ place: null, more: ['toDesk'] });
    expect(dockControls(rest).bar).not.toContain('hand');
    // Who may not lock has five.
    expect(dockControls({ ...rest, inGroup: true, mayLock: false }).bar).toEqual(['ich', 'hand', 'busy', 'leave', 'more']);
  });
  it('lists everything about seats and desks that applies', () => {
    expect(placeActions({ ...rest, freeDesk: true, hasDesk: true, ownDeskHere: false })).toEqual(['take', 'toDesk']);
  });
});

describe('what the dock reports to the map', () => {
  it('is its own height, and the sheet of the Ich menu less the air while that lies over it', () => {
    expect(dockInset(56, 0, 24)).toBe(56);
    expect(dockInset(56, 380, 24)).toBe(356);
    // A sheet lower than the dock does not make the dock smaller.
    expect(dockInset(120, 100, 24)).toBe(120);
  });
});
