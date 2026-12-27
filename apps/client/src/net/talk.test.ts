import { describe, expect, it } from 'vitest';
import { conversationCard, groupKey, inMeetingOf, lockedOutBy, meetingAnswer, meetingOf, meetingPlace, rejoinAnswer, roomHasMeeting, roomKey, scheduledOf, talkProblem, teamsAfter, teamsCallOf, type CardInput, type TeamsKnown } from './talk.ts';

const ME = 'm_me';
/** Standing with Anna in the open, Teams connected, nothing started, the office told about meetings. */
function input(over: Partial<CardInput> = {}): CardInput {
  return {
    me: { id: ME, guest: false, inMeeting: null },
    group: { id: 'g1', memberIds: [ME, 'm_anna'], locked: false, meeting: false },
    room: null, inRoom: [],
    members: [{ id: ME, inMeeting: null }, { id: 'm_anna', inMeeting: null }, { id: 'm_far', inMeeting: null }],
    meetingEvents: true, teams: { available: true, connected: true },
    problem: null, wait: 0, opened: false,
    ...over,
  };
}
const boardroom = { id: 7, name: 'Willow', open: true, meeting: false };

describe('the card of a conversation', () => {
  it('is not there for someone alone on the open floor, nor alone in an office of their own', () => {
    expect(conversationCard(input({ group: null }))).toBeNull();
    expect(conversationCard(input({ group: null, room: { id: 3, name: null, open: false, meeting: false } }))).toBeNull();
  });

  it('offers to start the meeting of a conversation nobody has started yet', () => {
    const v = conversationCard(input())!;
    expect(v).toMatchObject({ key: 'group:g1', scope: 'group', roomId: null, roomName: null, others: ['m_anna'], state: 'start', action: 'talk', notice: null, held: false, inside: 0, insideIds: [] });
  });

  it('offers to join once a meeting was started', () => {
    expect(conversationCard(input({ group: { id: 'g1', memberIds: [ME, 'm_anna'], locked: true, meeting: true } }))).toMatchObject({ state: 'join', action: 'join', locked: true, inside: 0 });
  });

  it('says so when Microsoft reports the person inside, and offers to open Teams again', () => {
    const v = conversationCard(input({
      me: { id: ME, guest: false, inMeeting: 'group:g1' },
      members: [{ id: ME, inMeeting: 'group:g1' }, { id: 'm_anna', inMeeting: 'group:g1' }, { id: 'm_far', inMeeting: 'group:g1' }],
    }))!;
    expect(v).toMatchObject({ state: 'inside', action: 'again', inside: 3 });
    // The one who walked away is counted, but is not one of the faces here.
    expect(v.insideIds.sort()).toEqual(['m_anna', ME].sort());
  });

  it('counts the others inside and treats that as a started meeting, even before the office says so', () => {
    const v = conversationCard(input({ members: [{ id: ME, inMeeting: null }, { id: 'm_anna', inMeeting: 'group:g1' }, { id: 'm_far', inMeeting: 'group:other' }] }))!;
    expect(v).toMatchObject({ state: 'join', action: 'join', inside: 1, insideIds: ['m_anna'] });
  });

  it('being reported inside another meeting is not being inside this one', () => {
    expect(conversationCard(input({ me: { id: ME, guest: false, inMeeting: 'room:7' } }))).toMatchObject({ state: 'start', inside: 0 });
  });

  it('claims to know nobody inside when the office is not told about meetings', () => {
    const v = conversationCard(input({
      meetingEvents: false, me: { id: ME, guest: false, inMeeting: 'group:g1' },
      members: [{ id: ME, inMeeting: 'group:g1' }, { id: 'm_anna', inMeeting: 'group:g1' }],
    }))!;
    expect(v).toMatchObject({ state: 'start', inside: null, insideIds: [] });
    expect(conversationCard(input({ meetingEvents: false, group: { id: 'g1', memberIds: [ME, 'm_anna'], locked: false, meeting: true } }))).toMatchObject({ state: 'join', inside: null });
  });

  it('remembers that this page opened the meeting until Microsoft reports the person inside', () => {
    expect(conversationCard(input({ opened: true }))).toMatchObject({ state: 'opened', action: 'again' });
    expect(conversationCard(input({ opened: true, meetingEvents: false }))).toMatchObject({ state: 'opened', action: 'again', inside: null });
    expect(conversationCard(input({ opened: true, me: { id: ME, guest: false, inMeeting: 'group:g1' } }))).toMatchObject({ state: 'inside' });
  });
});

describe('the card of a room', () => {
  it('is the room\'s, by name, for someone alone in it', () => {
    expect(conversationCard(input({ group: null, room: boardroom }))).toMatchObject({ key: 'room:7', scope: 'room', roomId: 7, roomName: 'Willow', others: [], state: 'start', action: 'talk' });
  });

  it('takes the room over the conversation inside walls, and shows everyone in the room', () => {
    const v = conversationCard(input({ group: { id: 'g1', memberIds: [ME, 'm_anna'], locked: false, meeting: false }, room: { ...boardroom, open: false }, inRoom: ['m_anna', 'm_busy'] }))!;
    expect(v).toMatchObject({ key: 'room:7', scope: 'room', others: ['m_anna', 'm_busy'] });
  });

  it('is joined once the room has a meeting, whoever started it', () => {
    expect(conversationCard(input({ group: null, room: { ...boardroom, meeting: true } }))).toMatchObject({ state: 'join', action: 'join' });
    expect(conversationCard(input({ room: { ...boardroom, meeting: true } }))).toMatchObject({ key: 'room:7', state: 'join', action: 'join' });
  });

  it('is not joined for a meeting the conversation brought along: the office hands out the room\'s', () => {
    // A conversation that started a meeting on the open floor and walked into a room without walls.
    const v = conversationCard(input({ group: { id: 'g1', memberIds: [ME, 'm_anna'], locked: false, meeting: true }, room: boardroom }))!;
    expect(v).toMatchObject({ key: 'room:7', state: 'start', action: 'talk' });
  });

  it('counts who is in the room\'s meeting, not who is in a conversation\'s', () => {
    const v = conversationCard(input({
      group: null, room: boardroom, inRoom: ['m_anna'],
      members: [{ id: ME, inMeeting: null }, { id: 'm_anna', inMeeting: 'room:7' }, { id: 'm_far', inMeeting: 'group:g1' }],
    }))!;
    expect(v).toMatchObject({ state: 'join', inside: 1, insideIds: ['m_anna'] });
  });
});

describe('whether the meeting of a room was started', () => {
  const walled = { id: 'g1', memberIds: [ME, 'm_anna'], locked: false, roomId: 7, meeting: true };
  const open = { id: 'g2', memberIds: [ME, 'm_anna'], locked: false, roomId: null, meeting: false };

  it('is read from the conversation of a walled room', () => {
    expect(roomHasMeeting(7, { meetingRooms: [] }, [walled])).toBe(true);
    expect(roomHasMeeting(7, undefined, [walled])).toBe(true);
    expect(roomHasMeeting(7, { meetingRooms: [] }, [{ ...walled, meeting: false }])).toBe(false);
    expect(roomHasMeeting(8, { meetingRooms: [] }, [walled])).toBe(false);
  });

  it('is read from the list of the space where the conversation carries no room: an area without walls', () => {
    expect(roomHasMeeting(40, { meetingRooms: [7, 40] }, [open])).toBe(true);
    expect(roomHasMeeting(41, { meetingRooms: [7, 40] }, [open])).toBe(false);
    // A meeting the conversation started on the open floor is not the room's.
    expect(roomHasMeeting(40, { meetingRooms: [] }, [{ ...open, meeting: true }])).toBe(false);
  });

  it('is read from the list for someone alone in the room, where there is no conversation', () => {
    expect(roomHasMeeting(7, { meetingRooms: [7] }, [])).toBe(true);
    expect(roomHasMeeting(7, { meetingRooms: [] }, [])).toBe(false);
  });

  it('is no for an office a version behind, and for a list that is not one', () => {
    expect(roomHasMeeting(7, { id: 'main' }, [])).toBe(false);
    expect(roomHasMeeting(7, null, [])).toBe(false);
    expect(roomHasMeeting(7, { meetingRooms: '7' }, [])).toBe(false);
    expect(roomHasMeeting(7, { meetingRooms: ['7'] }, [])).toBe(false);
  });

  it('gives the three cards "Join in Teams": a walled room, an area without walls, and alone in a room', () => {
    const card = (group: typeof walled | typeof open | null, areaId: number, space: object) => conversationCard(input({
      group, room: { id: areaId, name: 'Room', open: true, meeting: roomHasMeeting(areaId, space, group ? [group] : []) },
    }));
    expect(card(walled, 7, { meetingRooms: [7] })).toMatchObject({ key: 'room:7', state: 'join', action: 'join' });
    expect(card(open, 40, { meetingRooms: [40] })).toMatchObject({ key: 'room:40', state: 'join', action: 'join' });
    expect(card(null, 7, { meetingRooms: [7] })).toMatchObject({ key: 'room:7', others: [], state: 'join', action: 'join' });
    expect(card(open, 40, { meetingRooms: [] })).toMatchObject({ state: 'start', action: 'talk' });
  });
});

describe('what the card says when the meeting could not be opened', () => {
  it('offers to connect Teams to someone who can, and names a colleague to everyone else', () => {
    const notConnected = { available: true, connected: false };
    expect(conversationCard(input({ problem: 'connect_required', teams: notConnected }))).toMatchObject({ notice: 'connect', action: 'talk', held: false });
    expect(conversationCard(input({ problem: 'connect_required', teams: notConnected, me: { id: ME, guest: true, inMeeting: null } }))).toMatchObject({ notice: 'colleague' });
    // Signed in without Microsoft: there is nothing to connect.
    expect(conversationCard(input({ problem: 'connect_required', teams: { available: false, connected: false } }))).toMatchObject({ notice: 'colleague' });
    // Connected, and the office still asks: connecting again would not help.
    expect(conversationCard(input({ problem: 'connect_required' }))).toMatchObject({ notice: 'colleague' });
  });

  it('drops the need to connect once someone has started the meeting', () => {
    const v = conversationCard(input({ problem: 'connect_required', teams: { available: true, connected: false }, group: { id: 'g1', memberIds: [ME, 'm_anna'], locked: false, meeting: true } }))!;
    expect(v).toMatchObject({ state: 'join', action: 'join', notice: null });
  });

  it('holds the button while the office asks to wait, and lets go when the time is up', () => {
    expect(conversationCard(input({ problem: 'rate_limited', wait: 12 }))).toMatchObject({ notice: 'wait', held: true, action: 'talk' });
    expect(conversationCard(input({ problem: 'rate_limited', wait: 0 }))).toMatchObject({ notice: null, held: false, action: 'talk' });
  });

  it('says that talking needs Teams when Teams is not available, and leaves a way to try again', () => {
    expect(conversationCard(input({ problem: 'teams_unavailable' }))).toMatchObject({ notice: 'unavailable', action: 'retry', held: false });
  });

  it('names the other reasons and keeps the button', () => {
    expect(conversationCard(input({ problem: 'nobody_here' }))).toMatchObject({ notice: 'nobody', action: 'talk' });
    expect(conversationCard(input({ problem: 'failed' }))).toMatchObject({ notice: 'failed', action: 'talk' });
    expect(conversationCard(input({ problem: 'microsoft' }))).toMatchObject({ notice: 'microsoft', action: 'talk', held: false });
    // A guest still in the lobby: retrying is the same button, once someone has let them in.
    expect(conversationCard(input({ problem: 'not_admitted', me: { id: ME, guest: true, inMeeting: null } }))).toMatchObject({ notice: 'lobby', action: 'talk' });
    expect(conversationCard(input({ problem: 'blocked', group: { id: 'g1', memberIds: [ME, 'm_anna'], locked: false, meeting: true } }))).toMatchObject({ notice: 'blocked', action: 'join' });
  });
});

describe('a locked conversation in the room', () => {
  const locked = { id: 'g_locked', memberIds: ['m_anna', 'm_ben'], locked: true };
  const roomOf = (where: Record<string, number | null>) => (id: string) => where[id] ?? null;
  const inRoom = input({ group: null, room: { ...boardroom, meeting: true }, inRoom: ['m_anna', 'm_ben'], lockedBy: 'g_locked' });

  it('keeps out whoever stands in that room and is not part of it, as the office decides it', () => {
    const where = roomOf({ m_anna: 7, m_ben: 7 });
    expect(lockedOutBy(ME, 7, [locked], where)).toBe('g_locked');
    // Not its own members, not a conversation that is open, not one in another room, and nobody on the open floor.
    expect(lockedOutBy('m_anna', 7, [locked], where)).toBeNull();
    expect(lockedOutBy(ME, 7, [{ ...locked, locked: false }], where)).toBeNull();
    expect(lockedOutBy(ME, 8, [locked], where)).toBeNull();
    expect(lockedOutBy(ME, null, [locked], where)).toBeNull();
    expect(lockedOutBy(ME, 7, [locked], roomOf({ m_anna: null, m_ben: null }))).toBeNull();
    // One of them in the room is enough: the office goes by the same.
    expect(lockedOutBy(ME, 7, [locked], roomOf({ m_anna: 7, m_ben: null }))).toBe('g_locked');
  });

  it('does not offer the meeting of the room to someone it keeps out, started or not: it offers to knock', () => {
    expect(conversationCard(inRoom)).toMatchObject({ key: 'room:7', notice: 'locked', action: 'knock', knockAt: 'g_locked', held: false });
    expect(conversationCard({ ...inRoom, room: boardroom })).toMatchObject({ notice: 'locked', action: 'knock', knockAt: 'g_locked' });
    // Not even when Microsoft reports people inside, or this page opened the meeting before the lock.
    const busy = conversationCard({ ...inRoom, opened: true, members: [{ id: ME, inMeeting: null }, { id: 'm_anna', inMeeting: 'room:7' }] })!;
    expect(busy).toMatchObject({ notice: 'locked', action: 'knock' });
    for (const offered of ['talk', 'join', 'again']) expect(busy.action).not.toBe(offered);
    // Whatever the last try ended with, the lock is what there is to say.
    for (const problem of ['connect_required', 'microsoft', 'rate_limited', 'nobody_here'] as const) expect(conversationCard({ ...inRoom, problem, wait: 9 })).toMatchObject({ notice: 'locked', action: 'knock', held: false });
  });

  it('says the same when the office refused before the page saw the lock, with nothing to press until it does', () => {
    expect(conversationCard(input({ group: null, room: { ...boardroom, meeting: true }, inRoom: ['m_anna'], problem: 'locked' }))).toMatchObject({ notice: 'locked', action: null, knockAt: null });
  });

  it('changes nothing for the people of the locked conversation, nor once it is unlocked', () => {
    const mine = input({ group: { id: 'g_locked', memberIds: [ME, 'm_anna'], locked: true, meeting: true }, room: { ...boardroom, meeting: true }, inRoom: ['m_anna'], lockedBy: null });
    expect(conversationCard(mine)).toMatchObject({ notice: null, action: 'join', locked: true, knockAt: null });
    expect(conversationCard({ ...inRoom, lockedBy: null })).toMatchObject({ notice: null, action: 'join', knockAt: null });
  });
});

describe('a Teams connection that got lost', () => {
  it('is said with an offer to connect again, until it is back or someone else has started the meeting', () => {
    const lost = input({ problem: 'reconnect_required', teams: { available: true, connected: false } });
    expect(conversationCard(lost)).toMatchObject({ notice: 'reconnect', action: 'talk', state: 'start' });
    expect(conversationCard({ ...lost, teams: { available: true, connected: true } })).toMatchObject({ notice: null, action: 'talk' });
    expect(conversationCard({ ...lost, group: { id: 'g1', memberIds: [ME, 'm_anna'], locked: false, meeting: true } })).toMatchObject({ notice: null, action: 'join' });
  });

  it('reaches a page that did not ask, and so does what the office hears about its meetings', () => {
    const known: TeamsKnown = { teams: { available: true, connected: true, choice: 'on' }, meetingEvents: true };
    expect(teamsAfter(known, { connected: false })).toEqual({ teams: { available: true, connected: false, choice: 'on' }, meetingEvents: true });
    expect(teamsAfter(known, { meetingEvents: false })).toEqual({ teams: known.teams, meetingEvents: false });
    expect(teamsAfter(known, { connected: false, meetingEvents: false })).toEqual({ teams: { available: true, connected: false, choice: 'on' }, meetingEvents: false });
    // Connected from elsewhere: that was a yes.
    const off: TeamsKnown = { teams: { available: true, connected: false, choice: 'unset' }, meetingEvents: false };
    expect(teamsAfter(off, { connected: true, meetingEvents: true })).toEqual({ teams: { available: true, connected: true, choice: 'on' }, meetingEvents: true });
    // What the event does not say, or says in a way nobody agreed on, stays as it was: the same object, so nothing is drawn again.
    expect(teamsAfter(known, {})).toEqual(known);
    expect(teamsAfter(known, {}).teams).toBe(known.teams);
    expect(teamsAfter(known, { connected: true }).teams).toBe(known.teams);
    expect(teamsAfter(known, { connected: 'no', meetingEvents: 0 })).toEqual(known);
  });
});

describe('what an answer of the office means', () => {
  it('reads every refusal the office has a code for', () => {
    // As the office sends them: docs/architecture, "Calls are Teams meetings".
    expect(talkProblem(409, 'locked')).toBe('locked');
    expect(talkProblem(409, 'reconnect_required')).toBe('reconnect_required');
    expect(talkProblem(403, 'not_admitted')).toBe('not_admitted');
    expect(talkProblem(404, 'teams_unavailable')).toBe('teams_unavailable');
    expect(talkProblem(502, 'meeting_failed')).toBe('microsoft');
    expect(talkProblem(409, 'nobody_here')).toBe('nobody_here');
    expect(talkProblem(409, 'connect_required')).toBe('connect_required');
    expect(talkProblem(429, 'rate_limited')).toBe('rate_limited');
    // The code counts for more than the status it came with.
    expect(talkProblem(500, 'locked')).toBe('locked');
    expect(talkProblem(500, 'meeting_failed')).toBe('microsoft');
    // Without a code, as from an office a version behind or a proxy in between, the status is read.
    expect(talkProblem(403, undefined)).toBe('not_admitted');
    expect(talkProblem(404, null)).toBe('teams_unavailable');
    expect(talkProblem(502, undefined)).toBe('microsoft');
    expect(talkProblem(429, undefined)).toBe('rate_limited');
    expect(talkProblem(409, undefined)).toBe('failed');
    // And each has something of its own to say on the card.
    const said = (['locked', 'reconnect_required', 'not_admitted', 'teams_unavailable', 'microsoft', 'nobody_here', 'connect_required', 'rate_limited', 'failed'] as const)
      .map(problem => conversationCard(input({ problem, wait: 5, teams: { available: true, connected: false } }))!.notice);
    expect(said).toEqual(['locked', 'reconnect', 'lobby', 'unavailable', 'microsoft', 'nobody', 'connect', 'wait', 'failed']);
  });

  it('goes by the code, then by the status', () => {
    expect(talkProblem(409, 'nobody_here')).toBe('nobody_here');
    expect(talkProblem(409, 'connect_required')).toBe('connect_required');
    expect(talkProblem(503, 'teams_unavailable')).toBe('teams_unavailable');
    expect(talkProblem(429, 'rate_limited')).toBe('rate_limited');
    expect(talkProblem(429, undefined)).toBe('rate_limited');
    expect(talkProblem(404, undefined)).toBe('teams_unavailable');
    expect(talkProblem(409, 'something_new')).toBe('failed');
    // Microsoft did not create the meeting: the one refusal that comes without a code.
    expect(talkProblem(502, null)).toBe('microsoft');
    expect(talkProblem(502, undefined)).toBe('microsoft');
    expect(talkProblem(500, undefined)).toBe('failed');
    // One code, two meanings: no Teams on this office (404), or a guest nobody has let in yet (403).
    expect(talkProblem(404, 'teams_unavailable')).toBe('teams_unavailable');
    expect(talkProblem(403, 'teams_unavailable')).toBe('not_admitted');
    expect(talkProblem(401, 'not_signed_in')).toBe('failed');
    // `blocked` is the browser's doing, never the office's word.
    expect(talkProblem(400, 'blocked')).toBe('failed');
  });
});

describe('the answer to asking for a meeting', () => {
  const url = 'https://teams.microsoft.com/l/meetup-join/abc';

  it('names the room by its number and the conversation by its text', () => {
    expect(meetingAnswer(200, { url, scope: 'room', id: 7, created: true, zone: 'Willow' })).toEqual({ ok: true, url, booking: null, uninvited: null, key: 'room:7' });
    expect(meetingAnswer(200, { url, scope: 'group', id: 'g_4f2a', created: false })).toEqual({ ok: true, url, booking: null, uninvited: null, key: 'group:g_4f2a' });
    // The keys are the ones the card goes by.
    expect(meetingAnswer(200, { url, scope: 'room', id: 7 })).toMatchObject({ key: roomKey(7) });
    expect(meetingAnswer(200, { url, scope: 'group', id: 'g1' })).toMatchObject({ key: groupKey('g1') });
  });

  it('still hands over the link when the office does not say whose meeting it is', () => {
    expect(meetingAnswer(200, { url })).toEqual({ ok: true, url, booking: null, uninvited: null, key: '' });
    expect(meetingAnswer(200, { url, scope: 'room', id: '7' })).toEqual({ ok: true, url, booking: null, uninvited: null, key: '' });
    expect(meetingAnswer(200, { url, scope: 'floor', id: 3 })).toEqual({ ok: true, url, booking: null, uninvited: null, key: '' });
  });

  it('is a failure without a link, whatever the status says', () => {
    expect(meetingAnswer(200, { scope: 'room', id: 7 })).toEqual({ ok: false, problem: 'failed', wait: 0 });
    expect(meetingAnswer(200, null)).toEqual({ ok: false, problem: 'failed', wait: 0 });
  });

  it('reads the refusals of the office', () => {
    expect(meetingAnswer(502, { error: 'Microsoft did not create the meeting' })).toEqual({ ok: false, problem: 'microsoft', wait: 0 });
    expect(meetingAnswer(403, { error: 'Microsoft Teams is not available', code: 'teams_unavailable' })).toEqual({ ok: false, problem: 'not_admitted', wait: 0 });
    expect(meetingAnswer(404, { error: 'Microsoft Teams is not available', code: 'teams_unavailable' })).toEqual({ ok: false, problem: 'teams_unavailable', wait: 0 });
    expect(meetingAnswer(409, { code: 'connect_required' })).toEqual({ ok: false, problem: 'connect_required', wait: 0 });
    expect(meetingAnswer(409, { code: 'nobody_here' })).toEqual({ ok: false, problem: 'nobody_here', wait: 0 });
    expect(meetingAnswer(409, { error: 'This conversation is locked. Knock and wait to be let in.', code: 'locked' })).toEqual({ ok: false, problem: 'locked', wait: 0 });
    expect(meetingAnswer(409, { error: 'Microsoft Teams has to be connected again.', code: 'reconnect_required' })).toEqual({ ok: false, problem: 'reconnect_required', wait: 0 });
    expect(meetingAnswer(403, { error: 'You have not been let in yet.', code: 'not_admitted' })).toEqual({ ok: false, problem: 'not_admitted', wait: 0 });
    expect(meetingAnswer(502, { error: 'Microsoft did not create the meeting', code: 'meeting_failed' })).toEqual({ ok: false, problem: 'microsoft', wait: 0 });
  });

  it('waits as long as the office asks, and half a minute when it does not say', () => {
    expect(meetingAnswer(429, { code: 'rate_limited', retryAfter: 12 }, 12)).toEqual({ ok: false, problem: 'rate_limited', wait: 12 });
    expect(meetingAnswer(429, { code: 'rate_limited', retryAfter: 7 })).toEqual({ ok: false, problem: 'rate_limited', wait: 7 });
    expect(meetingAnswer(429, null)).toEqual({ ok: false, problem: 'rate_limited', wait: 30 });
  });
});

describe('records of an office that is a version behind', () => {
  it('are read as nobody in a meeting and no meeting started', () => {
    expect(inMeetingOf({ id: 'm1' })).toBeNull();
    expect(inMeetingOf({ inMeeting: '' })).toBeNull();
    expect(inMeetingOf({ inMeeting: 7 })).toBeNull();
    expect(inMeetingOf(undefined)).toBeNull();
    expect(inMeetingOf({ inMeeting: 'room:7' })).toBe('room:7');
    expect(meetingOf({ id: 'g1' })).toBe(false);
    expect(meetingOf({ meeting: 'yes' })).toBe(false);
    expect(meetingOf({ meeting: true })).toBe(true);
    expect(roomKey(7)).toBe('room:7');
    expect(groupKey('g1')).toBe('group:g1');
  });
});

describe('the line next to someone in a meeting', () => {
  const people = [
    { id: 'm_anna', name: 'Anna', inMeeting: 'group:g1' }, { id: 'm_ben', name: 'Ben', inMeeting: 'group:g1' },
    { id: 'm_cem', name: 'Cem', inMeeting: 'group:g1' }, { id: 'm_dua', name: 'Dua', inMeeting: 'group:g1' },
    { id: 'm_eve', name: 'Eve', inMeeting: 'room:7' }, { id: 'm_fay', name: 'Fay', inMeeting: 'group:g2' }, { id: 'm_gus', name: 'Gus', inMeeting: null },
  ];
  const roomName = (id: number) => (id === 7 ? 'Willow' : null);
  const of = (id: string, events = true) => meetingPlace(people.find(p => p.id === id)!, people, roomName, events);

  it('names the room', () => {
    expect(of('m_eve')).toEqual({ kind: 'room', name: 'Willow' });
    expect(meetingPlace({ id: 'x', inMeeting: 'room:9' }, people, roomName, true)).toEqual({ kind: 'room', name: null });
  });

  it('names one of the others in a conversation and counts the rest', () => {
    expect(of('m_ben')).toEqual({ kind: 'group', first: 'Anna', more: 2 });
    expect(of('m_anna')).toEqual({ kind: 'group', first: 'Ben', more: 2 });
    expect(of('m_fay')).toEqual({ kind: 'group', first: null, more: 0 });
  });

  it('is empty for someone in no meeting, for nonsense, and whenever the office is not told about meetings', () => {
    expect(of('m_gus')).toBeNull();
    expect(meetingPlace({ id: 'x', inMeeting: 'desk:4' }, people, roomName, true)).toBeNull();
    expect(of('m_eve', false)).toBeNull();
    expect(of('m_ben', false)).toBeNull();
  });
});

describe('what the office decided for everyone, and a booked meeting in the room', () => {
  it('offers nothing to talk with where talking in Teams is switched off, and says so', () => {
    const v = conversationCard(input({ talkOff: true }))!;
    expect(v).toMatchObject({ notice: 'off', action: null, knockAt: null });
    // Also where a meeting runs, where the conversation is locked, and whatever else went wrong before.
    expect(conversationCard(input({ talkOff: true, group: { id: 'g1', memberIds: [ME, 'm_anna'], locked: false, meeting: true } }))).toMatchObject({ notice: 'off', action: null });
    expect(conversationCard(input({ talkOff: true, lockedBy: 'g2' }))).toMatchObject({ notice: 'off', action: null, knockAt: null });
    expect(conversationCard(input({ talkOff: true, problem: 'failed' }))).toMatchObject({ notice: 'off', action: null });
    // Switched on again, the card is as it was.
    expect(conversationCard(input({ talkOff: false }))).toMatchObject({ notice: null, action: 'talk' });
  });
  it('in the public demo, offers no meeting at all, whatever else is true, and says so', () => {
    expect(conversationCard(input({ demo: true }))).toMatchObject({ notice: 'demo', action: null, knockAt: null });
    expect(conversationCard(input({ demo: true, talkOff: true, lockedBy: 'g2', problem: 'failed' }))).toMatchObject({ notice: 'demo', action: null, knockAt: null });
    expect(conversationCard(input({ demo: false }))).toMatchObject({ notice: null, action: 'talk' });
  });
  it('joins the booked meeting that runs in a room: there is nothing to start', () => {
    const room = { ...boardroom };
    expect(conversationCard(input({ group: null, room, inRoom: [ME] }))).toMatchObject({ state: 'start', action: 'talk' });
    expect(conversationCard(input({ group: null, room, inRoom: [ME], booked: true }))).toMatchObject({ state: 'join', action: 'join', scope: 'room' });
    // Not outside a room: a conversation on the open floor has no booking.
    expect(conversationCard(input({ booked: true }))).toMatchObject({ state: 'start', action: 'talk' });
  });
  it('reads the booked meeting out of the answer of the office', () => {
    const url = 'https://teams.microsoft.com/l/meetup-join/abc';
    expect(meetingAnswer(200, { url, scope: 'room', id: 7, booking: { subject: 'Sprint planning', end: '2026-03-10T15:00:00.000Z' } }))
      .toEqual({ ok: true, url, key: roomKey(7), uninvited: null, booking: { subject: 'Sprint planning', end: Date.parse('2026-03-10T15:00:00.000Z') } });
    // The name the office carries the booked meeting by, where it says one, and only one of its form.
    expect(meetingAnswer(200, { url, scope: 'room', id: 7, booking: { subject: 'S', end: '2026-03-10T15:00:00.000Z', ref: 'cal:0123456789abcdef' } }))
      .toMatchObject({ ok: true, booking: { subject: 'S', ref: 'cal:0123456789abcdef' } });
    expect((meetingAnswer(200, { url, scope: 'room', id: 7, booking: { subject: 'S', end: '2026-03-10T15:00:00.000Z', ref: 'room:7' } }) as any).booking).not.toHaveProperty('ref');
    // Not invited: the link is the room's own meeting, and the answer says that a booking runs. A member is told which, a guest only that.
    expect(meetingAnswer(200, { url, scope: 'room', id: 7, booked: true, bookedMeeting: { subject: 'Sprint planning', end: '2026-03-10T15:00:00.000Z' } }))
      .toEqual({ ok: true, url, key: roomKey(7), booking: null, uninvited: { subject: 'Sprint planning', end: Date.parse('2026-03-10T15:00:00.000Z') } });
    expect(meetingAnswer(200, { url, scope: 'room', id: 7, booked: true })).toMatchObject({ booking: null, uninvited: { subject: null, end: null } });
    expect(meetingAnswer(200, { url, scope: 'room', id: 7, booked: 'yes' })).toMatchObject({ uninvited: null });
    expect(meetingAnswer(200, { url, scope: 'room', id: 7, booking: { subject: 7, end: 'soon' } })).toMatchObject({ ok: true, booking: null });
    expect(meetingAnswer(200, { url, scope: 'room', id: 7, booking: { end: '2026-03-10T15:00:00.000Z' } })).toMatchObject({ booking: { subject: '' } });
  });
});

describe('calls and meetings of calendars, as the office sends them', () => {
  it('reads a call with care, and tells a meeting of a calendar from one of the office', () => {
    expect(teamsCallOf({ teamsCall: { since: '2026-12-23T10:14:00.000Z', with: 'm2' } })).toEqual({ since: Date.parse('2026-12-23T10:14:00.000Z'), with: 'm2' });
    expect(teamsCallOf({ teamsCall: { since: '2026-12-23T10:14:00.000Z', with: null } })).toEqual({ since: Date.parse('2026-12-23T10:14:00.000Z'), with: null });
    // An office a version behind, or nonsense: no call.
    expect(teamsCallOf({})).toBeNull();
    expect(teamsCallOf({ teamsCall: { since: 'soon' } })).toBeNull();
    expect(scheduledOf({ inMeeting: 'cal:abc' })).toBe('cal:abc');
    expect(scheduledOf({ inMeeting: 'room:7' })).toBeNull();
    // A meeting of a calendar is no place of the office: nothing is said of a room or a conversation.
    expect(meetingPlace({ id: 'a', inMeeting: 'cal:abc' }, [], () => 'Room', true)).toBeNull();
  });
});

describe('the way back into a meeting', () => {
  it('reads the link, or why there is none', () => {
    const url = 'https://teams.example.test/l/x';
    expect(rejoinAnswer(200, { url })).toEqual({ ok: true, url });
    expect(rejoinAnswer(409, { code: 'not_inside' })).toEqual({ ok: false, code: 'not_inside', wait: 0 });
    expect(rejoinAnswer(429, { code: 'rate_limited', retryAfter: 12 })).toEqual({ ok: false, code: 'rate_limited', wait: 12 });
    expect(rejoinAnswer(429, null, 3)).toEqual({ ok: false, code: 'rate_limited', wait: 3 });
    expect(rejoinAnswer(0, null)).toEqual({ ok: false, code: 'offline', wait: 0 });
    for (const [status, json] of [[200, {}], [403, { code: 'not_allowed' }], [409, { code: 'switched_off' }], [500, null]] as const) expect(rejoinAnswer(status, json)).toEqual({ ok: false, code: 'failed', wait: 0 });
  });
});
