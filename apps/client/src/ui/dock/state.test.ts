import { beforeEach, describe, expect, it } from 'vitest';
import { useUi } from '../../store.ts';
import { LIFE } from '../../model/toasts.ts';
import { follow, leave, openDialog, pass, press, saidAsk, saidAsked, saidDeclined, saidKnock, saidWave, shown, waitingNow, type Send } from './state.ts';

const ui = () => useUi.getState();
const start = useUi.getState();
let said: [string, string][] = [];
const announce = (text: string, tone: 'polite' | 'assertive') => { said.push([text, tone]); };
let stop: () => void = () => {};
beforeEach(() => { stop(); useUi.setState(start, true); said = []; });

describe('following what is said', () => {
  it('reads out every toast once, the moment it is said, and something that went wrong interrupts', () => {
    stop = follow(announce);
    ui().toast('Link copied');
    ui().toast('Not sent', 'warn');
    expect(said).toEqual([['Link copied', 'polite'], ['Not sent', 'assertive']]);
    // Time passing, a toast leaving and one being taken back say nothing.
    pass(5000, false);
    leave(shown(ui().toasts)!.id);
    expect(said).toHaveLength(2);
  });
  it('reads out what was said before it began, and nothing twice when it begins again', () => {
    ui().toast('early');
    stop = follow(announce);
    expect(said).toEqual([['early', 'polite']]);
    stop();
    ui().toast('in between');
    stop = follow(announce);
    stop = follow(announce);
    expect(said).toEqual([['early', 'polite'], ['in between', 'polite']]);
    ui().toast('after');
    expect(said.map(x => x[0])).toEqual(['early', 'in between', 'after']);
  });
  it('reads out a toast that never reaches the screen too', () => {
    stop = follow(announce);
    for (let i = 0; i < 9; i++) ui().toast(`t${i}`);
    expect(said.map(x => x[0])).toEqual(['t0', 't1', 't2', 't3', 't4', 't5', 't6', 't7', 't8']);
  });
  it('stops when told to', () => {
    stop = follow(announce);
    stop();
    ui().toast('unheard');
    expect(said).toEqual([]);
    // Heard when it is followed again: nothing said is lost.
    stop = follow(announce);
    expect(said).toEqual([['unheard', 'polite']]);
  });
  it('whoever opens the list of recent messages has seen them', () => {
    stop = follow(announce);
    ui().toast('Booked', 'info', { actions: [{ id: 'undo', label: 'Undo', run() {} }] });
    pass(8000, false);
    expect(ui().unseen).toBe(1);
    openDialog('shortcuts');
    expect(ui().unseen).toBe(1);
    openDialog('messages');
    expect(ui().unseen).toBe(0);
  });
});

describe('the toast on screen', () => {
  it('leaves when closed, exactly that one, and time passes only for the one on screen', () => {
    const undo = ui().toast('Booked', 'info', { actions: [{ id: 'undo', label: 'Undo', run() {} }] });
    pass(3000, false);
    const plain = ui().toast('Link copied');
    expect(shown(ui().toasts)?.id).toBe(plain);
    // Held by the pointer: no time passes.
    pass(60_000, true);
    expect(shown(ui().toasts)?.id).toBe(plain);
    leave(plain);
    expect(shown(ui().toasts)?.id).toBe(undo);
    expect(ui().toasts.entries[0].left).toBe(5000);
    leave(undo);
    expect(shown(ui().toasts)).toBeNull();
    expect(ui().unseen).toBe(0);
  });
});

describe('a wave and a knock', () => {
  let sent: [string, unknown][] = [];
  let connected = true;
  const send: Send = (name, args) => { sent.push([name, args]); return connected; };
  const bo = { id: 'm_bo', name: 'Bo' };
  const queue = () => ui().toasts.entries.map(e => e.toast);
  beforeEach(() => { sent = []; connected = true; });

  it('a wave offers to wave back and to walk over; waving back sends the wave to that person and the toast is gone', () => {
    const id = saidWave(bo, send);
    const toast = shown(ui().toasts)!;
    expect(toast).toMatchObject({ id, tone: 'info' });
    expect(toast.text).toContain('Bo');
    expect(toast.actions?.map(a => a.id)).toEqual(['wave-back', 'walk']);
    expect(sent).toEqual([]);
    expect(press(id, 'wave-back')).toBe(true);
    expect(sent).toEqual([['social.wave', { memberId: 'm_bo' }]]);
    expect(queue()).toEqual([]);
    // Pressed once: a second press finds nothing and sends nothing.
    expect(press(id, 'wave-back')).toBe(false);
    expect(sent).toHaveLength(1);
  });
  it('walking over sends the walk to that person and the toast is gone', () => {
    const id = saidWave(bo, send);
    expect(press(id, 'walk')).toBe(true);
    expect(sent).toEqual([['move.toMember', { memberId: 'm_bo' }]]);
    expect(queue()).toEqual([]);
  });
  it('a knock offers to unlock to who may; pressing it unlocks the conversation and the toast is gone', () => {
    const id = saidKnock({ name: 'Cy' }, true, send);
    const toast = shown(ui().toasts)!;
    expect(toast.text).toContain('Cy');
    expect(toast.actions?.map(a => a.id)).toEqual(['unlock']);
    expect(press(id, 'unlock')).toBe(true);
    expect(sent).toEqual([['group.unlock', undefined]]);
    expect(queue()).toEqual([]);
  });
  it('a request to someone focusing offers to accept, which lets that person in; the one who asked is only told', () => {
    const id = saidAsk(bo, send);
    const toast = shown(ui().toasts)!;
    expect(toast).toMatchObject({ id, tone: 'info' });
    expect(toast.text).toContain('Bo');
    expect(toast.actions?.map(a => a.id)).toEqual(['admit']);
    expect(press(id, 'admit')).toBe(true);
    expect(sent).toEqual([['social.admit', { memberId: 'm_bo' }]]);
    expect(queue()).toEqual([]);
    const told = saidAsked({ name: 'Cy' });
    expect(shown(ui().toasts)).toMatchObject({ id: told });
    expect(shown(ui().toasts)).not.toHaveProperty('actions');
    expect(shown(ui().toasts)!.text).toContain('Cy');
    pass(LIFE.plain, false);
    expect(queue()).toEqual([]);
  });
  it('a knock offers nothing to who may not unlock, and then lives as long as a plain toast', () => {
    const id = saidKnock({ name: 'Cy' }, false, send);
    expect(shown(ui().toasts)).not.toHaveProperty('actions');
    expect(press(id, 'unlock')).toBe(false);
    expect(sent).toEqual([]);
    pass(LIFE.plain, false);
    expect(queue()).toEqual([]);
  });
  it('both live eight seconds while they offer something, and removing one leaves the other', () => {
    const wave = saidWave(bo, send);
    pass(7999, false);
    expect(queue().map(x => x.id)).toEqual([wave]);
    const knock = saidKnock({ name: 'Cy' }, true, send);
    // The knock has the screen for its eight seconds; the wave waits with the millisecond it had left, and gets the time to be read when it comes back.
    pass(7999, false);
    expect(queue().map(x => x.id)).toEqual([knock, wave]);
    expect(press(wave, 'walk')).toBe(true);
    expect(queue().map(x => x.id)).toEqual([knock]);
    pass(1, false);
    expect(queue()).toEqual([]);
    // The knock offered something nobody took: it counts as not seen.
    expect(ui().unseen).toBe(1);
  });
  it('without a connection the answer is not sent, that is said, and the offer stays to be pressed again', () => {
    connected = false;
    const id = saidWave(bo, send);
    expect(press(id, 'wave-back')).toBe(false);
    expect(shown(ui().toasts)).toMatchObject({ tone: 'warn' });
    // The wave waits behind the warning, with both things it offered.
    expect(queue().map(x => x.id)).toContain(id);
    expect(queue().find(x => x.id === id)?.actions?.map(a => a.id)).toEqual(['wave-back', 'walk']);
    expect(press(id, 'walk')).toBe(false);
    expect(queue().map(x => x.id)).toContain(id);
    // Nothing is said by itself while there is no connection: one warning per press, none in between.
    expect(queue().filter(x => x.tone === 'warn')).toHaveLength(2);
    pass(60_000, false);
    expect(queue().filter(x => x.tone === 'warn')).toHaveLength(2);
    // The connection is back: the same toast is pressed again, the wave goes out, the toast leaves.
    connected = true;
    expect(press(id, 'wave-back')).toBe(true);
    expect(sent.at(-1)).toEqual(['social.wave', { memberId: 'm_bo' }]);
    expect(queue().map(x => x.id)).not.toContain(id);
  });
  it('a knock that could not be answered keeps its offer too', () => {
    connected = false;
    const knock = saidKnock({ name: 'Cy' }, true, send);
    expect(press(knock, 'unlock')).toBe(false);
    expect(queue().find(x => x.id === knock)?.actions?.map(a => a.id)).toEqual(['unlock']);
    connected = true;
    expect(press(knock, 'unlock')).toBe(true);
    expect(queue().map(x => x.id)).not.toContain(knock);
  });
  it('an offer that failed to send comes back to the screen once the warning is closed, with time to be pressed', () => {
    connected = false;
    const id = saidWave(bo, send);
    pass(7900, false);
    press(id, 'wave-back');
    const warning = shown(ui().toasts)!;
    expect(warning.tone).toBe('warn');
    // Its time does not run while the warning has the screen.
    pass(60_000, false);
    leave(warning.id);
    expect(shown(ui().toasts)?.id).toBe(id);
    pass(1900, false);
    expect(shown(ui().toasts)?.id).toBe(id);
  });
});

describe('a booking the room declined', () => {
  it('is a warning that stays and offers another room: the booking form for the same time, with no room chosen', () => {
    const id = saidDeclined('North Star', { start: 1_000_000, end: 4_600_000 });
    const toast = shown(ui().toasts)!;
    expect(toast).toMatchObject({ id, tone: 'warn' });
    expect(toast.text).toContain('North Star');
    expect(toast.actions?.map(a => a.id)).toEqual(['other-room']);
    pass(600_000, false);
    expect(shown(ui().toasts)?.id).toBe(id);
    expect(press(id, 'other-room')).toBe(true);
    expect(ui().pane).toEqual({ kind: 'book', areaId: null, start: 1_000_000, end: 4_600_000 });
    expect(ui().toasts.entries).toEqual([]);
  });
  it('carries what the booking was about into the form for another room', () => {
    const id = saidDeclined('North Star', { start: 1_000_000, end: 4_600_000 }, 'Quarterly review');
    expect(press(id, 'other-room')).toBe(true);
    expect(ui().pane).toEqual({ kind: 'book', areaId: null, start: 1_000_000, end: 4_600_000, subject: 'Quarterly review' });
  });
  it('offers nothing where the office does not say when it was, or it was not booked here', () => {
    const id = saidDeclined('North Star', null);
    expect(shown(ui().toasts)).toMatchObject({ id, tone: 'warn' });
    expect(shown(ui().toasts)).not.toHaveProperty('actions');
    expect(press(id, 'other-room')).toBe(false);
    expect(ui().pane).toBeNull();
  });
});

describe('guests in the waiting area', () => {
  let sent: [string, unknown][] = [];
  const send: Send = (name, args) => { sent.push([name, args]); return true; };
  const maria = { id: 'g_maria', name: 'Maria' }, tom = { id: 'g_tom', name: 'Tom' };
  const texts = () => ui().toasts.entries.map(e => e.toast.text);
  const idOf = (name: string) => ui().toasts.entries.find(e => e.toast.text.includes(name))!.toast.id;
  // The list of who was said is kept for the life of the page: an empty list forgets it between tests.
  beforeEach(() => { waitingNow([], false, send); useUi.setState(start, true); sent = []; });

  it('one toast per guest for who may admit, with "let in" and "decline", and it stays until answered', () => {
    waitingNow([maria, tom], true, send);
    expect(texts()).toHaveLength(2);
    expect(texts().some(x => x.includes('Maria')) && texts().some(x => x.includes('Tom'))).toBe(true);
    for (const e of ui().toasts.entries) expect(e.toast.actions?.map(a => a.id)).toEqual(['admit', 'decline']);
    pass(600_000, false);
    expect(texts()).toHaveLength(2);
  });
  it('none for who may not admit', () => {
    waitingNow([maria], false, send);
    expect(texts()).toEqual([]);
  });
  it('the same list sent again says nothing again, also after the person closed the toast', () => {
    waitingNow([maria], true, send);
    waitingNow([maria], true, send);
    waitingNow([{ ...maria }], true, send);
    expect(texts()).toHaveLength(1);
    leave(idOf('Maria'));
    waitingNow([maria], true, send);
    expect(texts()).toEqual([]);
    // Someone new is said; the one closed before is not said again.
    waitingNow([maria, tom], true, send);
    expect(texts()).toHaveLength(1);
    expect(texts()[0]).toContain('Tom');
  });
  it('letting in sends the command for that guest and the toast is gone; the other guest keeps theirs', () => {
    waitingNow([maria, tom], true, send);
    expect(press(idOf('Maria'), 'admit')).toBe(true);
    expect(sent).toEqual([['guest.admit', { memberId: 'g_maria' }]]);
    expect(texts()).toHaveLength(1);
    expect(texts()[0]).toContain('Tom');
    expect(press(idOf('Tom'), 'decline')).toBe(true);
    expect(sent[1]).toEqual(['guest.deny', { memberId: 'g_tom' }]);
    expect(texts()).toEqual([]);
  });
  it('closes for everyone once someone answered or the guest left: the guest is off the list, the toast is taken back', () => {
    // Two pages would each hold this state; here it is the page of someone who did not answer.
    waitingNow([maria, tom], true, send);
    const other = ui().toast('Link copied');
    waitingNow([tom], true, send);
    expect(texts().some(x => x.includes('Maria'))).toBe(false);
    expect(texts().some(x => x.includes('Tom'))).toBe(true);
    expect(ui().toasts.entries.some(e => e.toast.id === other)).toBe(true);
    expect(sent).toEqual([]);
    // Maria comes again later: that is a new wait and is said again.
    waitingNow([tom, maria], true, send);
    expect(texts().filter(x => x.includes('Maria'))).toHaveLength(1);
  });
  it('whoever loses the right loses the toasts', () => {
    waitingNow([maria], true, send);
    waitingNow([maria], false, send);
    expect(texts()).toEqual([]);
    waitingNow([maria], true, send);
    expect(texts()).toHaveLength(1);
  });
});

describe('an answer to a waiting guest that could not be sent', () => {
  let sent: [string, unknown][] = [];
  let connected = true;
  const send: Send = (name, args) => { sent.push([name, args]); return connected; };
  const maria = { id: 'g_maria', name: 'Maria' };
  const guestToasts = () => ui().toasts.entries.filter(e => e.toast.text.includes('Maria')).map(e => e.toast);
  beforeEach(() => { waitingNow([], false, send); useUi.setState(start, true); sent = []; connected = true; });

  it('keeps the toast with both offers, says that it was not sent, and makes no second toast when the list comes again', () => {
    waitingNow([maria], true, send);
    const id = guestToasts()[0].id;
    connected = false;
    expect(press(id, 'admit')).toBe(false);
    expect(guestToasts().map(x => x.id)).toEqual([id]);
    expect(guestToasts()[0].actions?.map(a => a.id)).toEqual(['admit', 'decline']);
    expect(ui().toasts.entries.filter(e => e.toast.tone === 'warn')).toHaveLength(1);
    // The list is sent again and again while offline: no further toast, no further warning.
    for (let i = 0; i < 5; i++) waitingNow([{ ...maria }], true, send);
    pass(600_000, false);
    expect(guestToasts().map(x => x.id)).toEqual([id]);
    expect(ui().toasts.entries.filter(e => e.toast.tone === 'warn')).toHaveLength(1);
    expect(press(id, 'decline')).toBe(false);
    expect(guestToasts().map(x => x.id)).toEqual([id]);
  });
  it('is answered from the same toast when the connection is back, and then it leaves', () => {
    waitingNow([maria], true, send);
    const id = guestToasts()[0].id;
    connected = false;
    press(id, 'admit');
    connected = true;
    waitingNow([maria], true, send);
    expect(press(id, 'admit')).toBe(true);
    expect(sent).toEqual([['guest.admit', { memberId: 'g_maria' }], ['guest.admit', { memberId: 'g_maria' }]]);
    expect(guestToasts()).toEqual([]);
    // Answered: the list without her changes nothing more, and with her still on it (the office has not said yet) she is not said again.
    waitingNow([maria], true, send);
    expect(guestToasts()).toEqual([]);
  });
  it('is still taken back when the guest leaves the list meanwhile', () => {
    waitingNow([maria], true, send);
    connected = false;
    press(guestToasts()[0].id, 'admit');
    waitingNow([], true, send);
    expect(guestToasts()).toEqual([]);
  });
});

describe('the offer of another room', () => {
  it('sends nothing, so it cannot fail to send: it opens the form and leaves', () => {
    const id = saidDeclined('North Star', { start: 1_000_000, end: 4_600_000 });
    expect(press(id, 'other-room')).toBe(true);
    expect(ui().pane).toMatchObject({ kind: 'book', areaId: null });
    expect(ui().toasts.entries).toEqual([]);
  });
});
