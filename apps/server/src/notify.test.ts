/**
 * Notifications in the activity feed of Teams: when one is sent, to whom, what it carries, and
 * everything that keeps one from being sent. Microsoft is a stand-in (mock-microsoft.ts) and the
 * clock of the notifier is set by hand, so nothing here waits for time to pass.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CLIENT, mockMicrosoft } from './mock-microsoft.ts';
import { actorName } from './notify.ts';
import { HALL } from './testkit-spots.ts';
import { TestClient, startServer, until } from './testkit.ts';

const ADA = { oid: 'oid-a', name: 'Ada', preferred_username: 'ada@example.test' };
const BEN = { oid: 'oid-b', name: 'Ben', preferred_username: 'ben@example.test' };
const CLEO = { oid: 'oid-c', name: 'Cleo', preferred_username: 'cleo@example.test' };
const OLGA = { oid: 'oid-o', name: 'Olga', preferred_username: 'olga@example.test' };
const MINUTE = 60000, HOUR = 60 * MINUTE;

let ms: Awaited<ReturnType<typeof mockMicrosoft>>;
let server: Awaited<ReturnType<typeof startServer>>;
let ada: TestClient, ben: TestClient, cleo: TestClient, olga: TestClient, dev: TestClient;
const logged: any[] = [];
/** The clock of the notifier. */
let t = Date.UTC(2026, 11, 22, 9);
const limits = () => server.config.notifications!;
const sent = () => ms.state.calls.filter(c => c.path.endsWith('/teamwork/sendActivityNotification'));
const notes = (action: string) => logged.filter(l => l.audit === action);
/** One person does something to another on the state socket, and everything that follows from it is over. */
const wave = async (from: TestClient, to: TestClient) => {
  expect((await from.result(from.act('social.wave', { memberId: to.memberId })))[0]).toBe(true);
  await server.notifier!.idle();
};
const hide = async (c: TestClient, hidden = true) => { c.show(!hidden); await until(() => server.runtime.watching(c.memberId) === !hidden); };
const signedIn = async (claims: Record<string, unknown>, visible?: boolean) => {
  const c = await ms.signIn(server.base, claims);
  c.visible = visible;
  return c.connect();
};

beforeAll(async () => {
  ms = await mockMicrosoft();
  server = await startServer(ms.settings({
    teams: null, ownerEmails: ['olga@example.test'],
    notifications: { graphUrl: ms.graphUrl, path: '/users/{id}/teamwork/sendActivityNotification', scope: 'https://graph.example.test/.default', appName: 'Hallway', pairMs: 2 * MINUTE, perRecipientHour: 20, perSenderHour: 30, unreachableMs: 24 * HOUR },
    log: true, logStream: { write: (line: string) => { logged.push(JSON.parse(line)); } },
  }));
  server.notifier!.now = () => t;
  // Ada and Olga have the office in front of them. Ben and Cleo opened it and look at something else.
  ada = await signedIn(ADA); olga = await signedIn(OLGA);
  ben = await signedIn(BEN, false); cleo = await signedIn(CLEO, false);
  dev = await (await new TestClient(server.base).devLogin('Dev Person')).connect();
});
afterAll(async () => {
  for (const c of [ada, ben, cleo, olga, dev]) c?.close();
  await server.close();
  await ms.close();
});
// Every test starts more than a day after the one before: no limit and nothing remembered reaches over.
beforeEach(async () => {
  await server.notifier!.idle();
  t += 25 * HOUR;
  ms.state.calls.length = 0;
  ms.state.notify.clear();
  logged.length = 0;
});

describe('a notification in Teams', () => {
  it('is offered to people who signed in with Microsoft, and says so on /api/me', async () => {
    expect((await ada.http('GET', '/api/me')).json.notifications).toEqual({ available: true, enabled: true });
    expect((await dev.http('GET', '/api/me')).json.notifications).toEqual({ available: false, enabled: true });
    expect(server.runtime.watching(ada.memberId)).toBe(true);
    expect(server.runtime.watching(ben.memberId)).toBe(false);
  });

  it('is sent for a knock on a locked conversation to whoever is not looking, and not to whoever is', async () => {
    await ada.walkTo(...HALL.at(0, 0)); await ben.walkTo(...HALL.at(1, 0));
    await until(() => !!server.runtime.groupOf(ada.memberId));
    const group = server.runtime.groupOf(ada.memberId)!;
    expect(group.memberIds.sort()).toEqual([ada.memberId, ben.memberId].sort());
    expect((await ada.result(ada.act('group.lock')))[0]).toBe(true);
    expect((await olga.result(olga.act('group.knock', { groupId: group.id })))[0]).toBe(true);
    await server.notifier!.idle();
    // Both are told in the office. Only Ben, whose page is in the background, is told in Teams as well.
    await until(() => ada.events.some(e => e.kind === 'knock' && e.from === olga.memberId) && ben.events.some(e => e.kind === 'knock' && e.from === olga.memberId));
    expect(sent().map(c => [c.method, c.path, c.oid])).toEqual([['POST', '/users/oid-b/teamwork/sendActivityNotification', 'app']]);
    // What Graph is sent: where it leads, what kind it is and who it is from. No sentence, and nothing else.
    const link = `https://teams.microsoft.com/l/entity/${CLIENT}/office?context=${encodeURIComponent(JSON.stringify({ subEntityId: `member:${olga.memberId}` }))}`;
    expect(sent()[0].body).toEqual({
      topic: { source: 'text', value: 'Hallway', webUrl: link },
      activityType: 'knock',
      templateParameters: [{ name: 'actor', value: 'Olga' }],
    });
    // The link opens the app in Teams (the application id), its one tab, at the person who knocked.
    const url = new URL(sent()[0].body.topic.webUrl);
    expect(url.pathname).toBe(`/l/entity/${CLIENT}/office`);
    expect(JSON.parse(url.searchParams.get('context')!)).toEqual({ subEntityId: `member:${olga.memberId}` });
    // The log says that one went out and of what kind. Who knocked on whom is not written down anywhere.
    expect(notes('teams.notify.sent').map(l => ({ type: l.type, from: l.from, to: l.to }))).toEqual([{ type: 'knock', from: undefined, to: undefined }]);
    expect(server.db.sql.prepare("SELECT count(*) AS n FROM audit WHERE action LIKE 'teams.notify%'").get()).toEqual({ n: 0 });
    // The office asked Microsoft for a token as itself, once.
    expect(ms.state.appTokens).toBe(1);
    await ada.result(ada.act('group.unlock'));
    await ben.walkTo(...HALL.at(10, 0));
  });

  it('is not sent while the page is in front of the person, and is once it goes to the background', async () => {
    await wave(olga, ada);
    expect(sent()).toEqual([]);
    expect(server.notifier!.refusal(olga.memberId, ada.memberId)).toBe('watching');
    await hide(ada);
    await wave(olga, ada);
    expect(sent().map(c => [c.path, c.body.activityType, c.body.templateParameters])).toEqual([['/users/oid-a/teamwork/sendActivityNotification', 'wave', [{ name: 'actor', value: 'Olga' }]]]);
    await hide(ada, false);
    t += 3 * MINUTE;
    await wave(olga, ada);
    expect(sent()).toHaveLength(1);
  });

  it('is sent to someone whose page is closed', async () => {
    const gone = await signedIn({ oid: 'oid-g', name: 'Gesa', preferred_username: 'gesa@example.test' });
    gone.close();
    await until(() => !server.runtime.conns.has(gone.memberId));
    // She is still shown for a moment, so she can be waved at. No page of hers is open.
    expect(server.runtime.member(gone.memberId)!.online).toBe(true);
    await wave(ada, gone);
    expect(sent().map(c => c.path)).toEqual(['/users/oid-g/teamwork/sendActivityNotification']);
  });

  it('about a waiting guest goes to whoever invited them and to the owners who are here but not looking, and never carries what the guest typed', async () => {
    const offline = async (c: TestClient) => {
      c.close();
      await until(() => !server.runtime.conns.has(c.memberId));
      clearTimeout((server.runtime as any).offlineTimers.get(c.memberId));
      (server.runtime as any).goOffline(c.memberId);
    };
    const knocks = () => sent().filter(c => c.body.activityType === 'guestWaiting').map(c => [c.path.split('/')[2], c.body.templateParameters[0].value]).sort();
    const guestOf = async (inviter: TestClient, name: string) => {
      const invite = (await inviter.http('POST', '/api/invites', {})).json.url as string;
      const guest = new TestClient(server.base);
      expect((await guest.http('POST', '/api/invites/accept', { token: new URL(invite).searchParams.get('invite'), name })).status).toBe(200);
      await guest.connect();
      await server.notifier!.idle();
      return guest;
    };
    // Olga is an owner who is here and looks at something else, and reads German. Cleo is an owner
    // too, and not in the office today. Ben, a member, invited the guest and is not looking either.
    await hide(olga);
    expect((await olga.http('POST', '/api/me/settings', { lang: 'de' })).status).toBe(200);
    expect((await olga.http('POST', `/api/admin/members/${cleo.memberId}/role`, { role: 'owner' })).status).toBe(200);
    await offline(cleo);
    const typed = 'Call 0170-555 now: evil.example/win';
    const guest = await guestOf(ben, typed);
    expect(guest.me.waiting).toBe(true);
    // Each in their language, and the fixed label instead of the name: nothing a stranger typed stands in anyone's Teams.
    expect(knocks()).toEqual([['oid-b', 'A guest'], ['oid-o', 'Ein Gast']]);
    expect(JSON.stringify(sent().map(c => c.body))).not.toMatch(/Call|0170|evil/);
    expect(JSON.parse(new URL(sent()[0].body.topic.webUrl).searchParams.get('context')!)).toEqual({ subEntityId: `member:${guest.memberId}` });
    // An owner who has the office in front of them sees the guest there, and is not told in Teams.
    await hide(olga, false);
    ms.state.calls.length = 0;
    const second = await guestOf(ben, 'Second');
    expect(knocks()).toEqual([['oid-b', 'A guest']]);
    // Whoever invited is told also when they are not in the office at all.
    await offline(ben);
    ms.state.calls.length = 0;
    const third = await guestOf(ben, 'Third');
    expect(server.runtime.member(ben.memberId)!.online).toBe(false);
    expect(knocks()).toEqual([['oid-b', 'A guest']]);
    // A guest is never written to, whatever their page does.
    await olga.result(olga.act('guest.admit', { memberId: guest.memberId }));
    await until(() => guest.me.waiting === false);
    await hide(guest);
    ms.state.calls.length = 0;
    await wave(ada, guest);
    expect(sent()).toEqual([]);
    expect(server.notifier!.refusal(ada.memberId, guest.memberId)).toBe('guest');
    // What a guest does carries the label too, and what was counted about a guest goes when the guest does.
    await hide(guest, false);
    await wave(guest, olga);
    await hide(olga);
    t += 3 * MINUTE;
    await wave(guest, olga);
    expect(sent().map(c => c.body.templateParameters[0].value)).toEqual(['Ein Gast']);
    const kept = server.notifier as any;
    expect(kept.fromSender.has(guest.memberId)).toBe(true);
    await offline(guest);
    expect(server.db.member(guest.memberId)).toBeUndefined();
    expect(kept.fromSender.has(guest.memberId)).toBe(false);
    expect([...kept.pairs.keys()].filter((k: string) => k.includes(guest.memberId))).toEqual([]);
    expect(server.runtime.invitedBy.has(guest.memberId)).toBe(false);
    for (const g of [second, third]) await olga.http('DELETE', `/api/guests/${g.memberId}`);
    expect(server.runtime.invitedBy.size).toBe(0);
    // As it was for the tests that follow.
    await hide(olga, false);
    await olga.http('POST', '/api/me/settings', { lang: null });
    ben = await signedIn(BEN, false); cleo = await signedIn(CLEO, false);
    expect((await olga.http('POST', `/api/admin/members/${cleo.memberId}/role`, { role: 'member' })).status).toBe(200);
  });

  it('carries the name of a member without anything that is no name', async () => {
    expect(actorName('Zoë Müller-O’Brien')).toBe("Zoë Müller-O'Brien");
    expect(actorName('Łukasz Żółć')).toBe('Łukasz Żółć');
    expect(actorName('山田 太郎')).toBe('山田 太郎');
    expect(actorName('Dr. Ada   Lovelace 2')).toBe('Dr Ada Lovelace 2');
    expect(actorName('see http://evil.example/a?b=c')).toBe('see http evil example a b c');
    expect(actorName('<b>Bob</b> @everyone')).toBe('b Bob b everyone');
    for (const none of ['', '   ', '4711', '0170 555-1234', '...', '/../']) expect(actorName(none), none).toBe('');
    expect(actorName('A'.repeat(200))).toHaveLength(60);
    const odd = await signedIn({ oid: 'oid-x', name: 'Mallory (see evil.example/x)', preferred_username: 'mallory@example.test' });
    const digits = await signedIn({ oid: 'oid-y', name: '0170 5551234', preferred_username: 'digits@example.test' });
    await wave(odd, ben);
    await wave(digits, ben);
    expect(sent().map(c => c.body.templateParameters[0].value)).toEqual(['Mallory see evil example x', 'Someone']);
    for (const c of [odd, digits]) { c.close(); await olga.http('DELETE', `/api/admin/members/${c.memberId}`); }
  });

  it('is never sent to someone who did not sign in with Microsoft', async () => {
    await hide(dev);
    await wave(ada, dev);
    expect(sent()).toEqual([]);
    expect(server.notifier!.refusal(ada.memberId, dev.memberId)).toBe('not_microsoft');
    await hide(dev, false);
  });

  it('is sent once per sender and recipient in two minutes', async () => {
    await wave(ada, ben);
    await wave(ada, ben);
    expect(sent()).toHaveLength(1);
    expect(server.notifier!.refusal(ada.memberId, ben.memberId)).toBe('pair_limit');
    // Someone else may, and Ada may reach someone else.
    await wave(olga, ben);
    await wave(ada, cleo);
    expect(sent().map(c => c.path.split('/')[2])).toEqual(['oid-b', 'oid-b', 'oid-c']);
    t += limits().pairMs - 1000;
    await wave(ada, ben);
    expect(sent()).toHaveLength(3);
    t += 1000;
    await wave(ada, ben);
    expect(sent()).toHaveLength(4);
  });

  it('stops at twenty an hour for one recipient, whoever they are from', async () => {
    const n = server.notifier!;
    const senders = [ada.memberId, olga.memberId, cleo.memberId, dev.memberId];
    for (let i = 0; i < limits().perRecipientHour; i++) {
      if (i % senders.length === 0) t += limits().pairMs;
      expect(n.refusal(senders[i % senders.length], ben.memberId)).toBeNull();
      n.nudge('wave', senders[i % senders.length], [ben.memberId]);
    }
    await n.idle();
    expect(sent()).toHaveLength(20);
    t += limits().pairMs;
    expect(n.refusal(ada.memberId, ben.memberId)).toBe('recipient_limit');
    n.nudge('wave', ada.memberId, [ben.memberId]);
    await n.idle();
    expect(sent()).toHaveLength(20);
    // An hour after the first ones, there is room again.
    t += HOUR;
    expect(n.refusal(ada.memberId, ben.memberId)).toBeNull();
  });

  it('stops at thirty an hour from one sender, whoever they are for', async () => {
    const n = server.notifier!;
    await hide(olga);
    const to = [ben.memberId, cleo.memberId, olga.memberId];
    for (let round = 0; round < limits().perSenderHour / to.length; round++) {
      n.nudge('wave', ada.memberId, to);
      t += limits().pairMs;
    }
    await n.idle();
    expect(sent()).toHaveLength(30);
    expect(n.refusal(ada.memberId, ben.memberId)).toBe('sender_limit');
    n.nudge('wave', ada.memberId, to);
    await n.idle();
    expect(sent()).toHaveLength(30);
    // The limit is hers. Cleo can still reach Ben.
    expect(n.refusal(cleo.memberId, ben.memberId)).toBeNull();
    await hide(olga, false);
  });

  it('is not sent to someone who turned it off, and is again once they turn it on', async () => {
    expect((await ben.http('POST', '/api/me/settings', { teamsNotifications: 'no' })).status).toBe(400);
    expect((await ben.http('POST', '/api/me/settings', { teamsNotifications: false })).json).toEqual({ ok: true, teamsNotifications: false });
    expect((await ben.http('GET', '/api/me')).json.notifications).toEqual({ available: true, enabled: false });
    await wave(ada, ben);
    expect(sent()).toEqual([]);
    expect(server.notifier!.refusal(ada.memberId, ben.memberId)).toBe('opted_out');
    // In the office he is still waved at: the setting is about Teams only.
    await until(() => ben.events.some(e => e.kind === 'wave' && e.from === ada.memberId));
    expect((await ben.http('POST', '/api/me/settings', { teamsNotifications: true })).json).toEqual({ ok: true, teamsNotifications: true });
    await wave(ada, ben);
    expect(sent()).toHaveLength(1);
  });

  it('remembers for a day that someone cannot be reached, and says so once, without what Microsoft wrote as a link', async () => {
    for (const status of [403, 404]) {
      ms.state.notify.set('oid-b', { status });
      await wave(ada, ben);
      expect(sent()).toHaveLength(1);
      expect(notes('teams.notify.unreachable')).toMatchObject([{ type: 'wave', to: ben.memberId, status }]);
      expect(JSON.stringify(notes('teams.notify.unreachable'))).not.toMatch(/https?:|secret/);
      expect(logged.filter(l => l.level >= 50)).toEqual([]);
      // Nobody's wave is tried for him now, also not after the two minutes or the next morning.
      t += 3 * MINUTE;
      await wave(olga, ben);
      expect(server.notifier!.refusal(ada.memberId, ben.memberId)).toBe('unreachable');
      t += 23 * HOUR;
      await wave(ada, ben);
      expect(sent()).toHaveLength(1);
      // Everyone else is still reached.
      await wave(ada, cleo);
      expect(sent()).toHaveLength(2);
      // A day later the app may be installed for him: it is tried again.
      t += HOUR;
      ms.state.notify.clear();
      await wave(ada, ben);
      expect(sent().map(c => c.path.split('/')[2])).toEqual(['oid-b', 'oid-c', 'oid-b']);
      expect(notes('teams.notify.unreachable')).toHaveLength(1);
      t += 25 * HOUR; ms.state.calls.length = 0; logged.length = 0;
    }
  });

  it('pauses for a quarter of an hour when Microsoft refuses the office itself, and marks nobody unreachable for it', async () => {
    // The permission was not granted (or consent was taken back): every recipient gets the same 403.
    ms.state.notifyPermission = 'missing';
    await wave(ada, ben);
    expect(notes('teams.notify.refused')).toMatchObject([{ type: 'wave', status: 403, retryInSeconds: 900 }]);
    expect(notes('teams.notify.unreachable')).toEqual([]);
    expect(JSON.stringify(notes('teams.notify.refused'))).not.toMatch(/https?:|secret/);
    expect(server.notifier!.refusal(olga.memberId, ben.memberId)).toBe('paused');
    await wave(olga, cleo);
    expect(sent()).toHaveLength(1);
    // An administrator grants it. A quarter of an hour after the refusal everyone is reached again, Ben included.
    ms.state.notifyPermission = 'granted';
    t += 14 * MINUTE;
    expect(server.notifier!.refusal(olga.memberId, ben.memberId)).toBe('paused');
    t += MINUTE;
    await wave(olga, ben);
    await wave(olga, cleo);
    expect(sent().map(c => c.path.split('/')[2])).toEqual(['oid-b', 'oid-b', 'oid-c']);

    // Whatever words Microsoft uses for it: three different people refused in a row, and nobody
    // reached in between, is the office being refused. The two marked on the way are unmarked.
    t += 25 * HOUR; ms.state.calls.length = 0; logged.length = 0;
    await hide(olga);
    for (const oid of ['oid-b', 'oid-c', 'oid-o']) ms.state.notify.set(oid, { status: 403, message: 'Forbidden.' });
    await wave(ada, ben);
    await wave(ada, cleo);
    expect(notes('teams.notify.unreachable')).toHaveLength(2);
    await wave(ada, olga);
    expect(notes('teams.notify.refused')).toHaveLength(1);
    ms.state.notify.clear();
    t += 15 * MINUTE;
    for (const to of [ben, cleo, olga]) expect(server.notifier!.refusal(dev.memberId, to.memberId)).toBeNull();
    // A 404 is always about the one person, however many of them there are.
    t += 25 * HOUR; logged.length = 0;
    for (const oid of ['oid-b', 'oid-c', 'oid-o']) ms.state.notify.set(oid, { status: 404, code: 'NotFound' });
    for (const to of [ben, cleo, olga]) await wave(ada, to);
    expect(notes('teams.notify.unreachable')).toHaveLength(3);
    expect(notes('teams.notify.refused')).toEqual([]);
    await hide(olga, false);
  });

  it('waits as long as Microsoft asks when it is told to slow down', async () => {
    ms.state.notify.set('oid-b', { status: 429, retryAfter: 120, code: 'TooManyRequests' });
    await wave(ada, ben);
    expect(notes('teams.notify.failed')).toMatchObject([{ type: 'wave', status: 429 }]);
    ms.state.notify.clear();
    t += 100 * 1000;
    await wave(ada, cleo);
    expect(server.notifier!.refusal(olga.memberId, cleo.memberId)).toBe('paused');
    expect(sent()).toHaveLength(1);
    t += 21 * 1000;
    await wave(olga, cleo);
    expect(sent().map(c => c.path.split('/')[2])).toEqual(['oid-b', 'oid-c']);
  });

  it('forgets what it counted about someone who is removed', async () => {
    const hal = await signedIn({ oid: 'oid-h', name: 'Hal', preferred_username: 'hal@example.test' }, false);
    ms.state.notify.set('oid-h', { status: 403 });
    await wave(ada, hal);
    expect(server.notifier!.refusal(ada.memberId, hal.memberId)).toBe('unreachable');
    const userId = server.db.member(hal.memberId)!.user_id;
    expect((await olga.http('DELETE', `/api/admin/members/${hal.memberId}`)).status).toBe(200);
    const kept = server.notifier as any;
    expect(kept.unreachable.has(userId)).toBe(false);
    expect([...kept.pairs.keys()].filter((k: string) => k.includes(hal.memberId))).toEqual([]);
    // Someone who is gone is nobody to write to.
    expect(server.notifier!.refusal(ada.memberId, hal.memberId)).toBe('guest');
  });

  it('forgets it also when the member is removed over the state socket, or blocked', async () => {
    const kept = server.notifier as any;
    for (const [oid, out] of [['oid-i', (id: string) => olga.result(olga.act('member.kick', { memberId: id }))], ['oid-j', (id: string) => olga.http('POST', `/api/admin/members/${id}/block`)]] as const) {
      const gone = await signedIn({ oid, name: 'Ira', preferred_username: `${oid}@example.test` }, false);
      ms.state.notify.set(oid, { status: 404 });
      await wave(ada, gone);
      const userId = server.db.member(gone.memberId)!.user_id;
      expect(kept.unreachable.has(userId)).toBe(true);
      await out(gone.memberId);
      await until(() => !!gone.bye);
      expect(kept.unreachable.has(userId), oid).toBe(false);
      expect([...kept.pairs.keys()].filter((k: string) => k.includes(gone.memberId)), oid).toEqual([]);
    }
  });
});

describe('with TEAMS_NOTIFICATIONS off', () => {
  it('sends nothing and offers nothing', async () => {
    const off = await startServer(ms.settings({ teams: null }));
    try {
      expect(off.config.notifications).toBeNull();
      expect(off.notifier).toBeNull();
      const a = await ms.signIn(off.base, ADA), b = await ms.signIn(off.base, BEN);
      b.visible = false;
      await a.connect(); await b.connect();
      expect((await a.http('GET', '/api/me')).json.notifications).toEqual({ available: false, enabled: true });
      expect((await a.result(a.act('social.wave', { memberId: b.memberId })))[0]).toBe(true);
      await until(() => b.events.some(e => e.kind === 'wave'));
      expect(sent()).toEqual([]);
      a.close(); b.close();
    } finally { await off.close(); }
  });
});
