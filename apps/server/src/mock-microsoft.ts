/**
 * A stand-in for Microsoft, for tests: the sign-in of a tenant (OpenID Connect) and the parts of
 * Microsoft Graph the office asks. Nothing here reaches Microsoft. teams.test.ts has an older,
 * larger one of its own; this one is for the test files written since.
 */
import { createServer, type Server } from 'node:http';
import { SignJWT, exportJWK, generateKeyPair } from 'jose';
import { TEAMS_CLIENTS, type Config } from './config.ts';
import { TestClient } from './testkit.ts';

export const TENANT = '11111111-2222-3333-4444-555555555555';
export const CLIENT = 'office-client-id';

export interface GraphCall { method: string; path: string; body: any; oid: string; query: string }

export async function mockMicrosoft() {
  const keys = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(keys.publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };
  let issuer = '';
  const state = {
    /** What the token endpoint puts into the next ID token. */
    nextClaims: {} as Record<string, unknown>,
    calls: [] as GraphCall[],
    meetings: 0,
    deletedMeetings: [] as string[],
    subscriptions: new Map<string, any>(),
    /** What Graph answers to a new subscription. */
    subscribe: 'ok' as 'ok' | 'refused',
    /** What Graph answers to an activity notification, by the object id of the recipient. Default 204. */
    notify: new Map<string, { status: number; retryAfter?: number; code?: string; message?: string }>(),
    /** Whether the application was granted TeamsActivity.Send. Without it Graph refuses every notification, whoever it is for. */
    notifyPermission: 'granted' as 'granted' | 'missing',
    appTokens: 0,
    /** The people of the tenant, by object id: who an event is organised by, and whose calendar an invitation lands in. */
    people: new Map<string, { name: string; email: string }>(),
    /** What Teams says about each of them. Default: available. */
    presence: new Map<string, { availability: string; activity: string }>(),
    /** Whether Graph answers presences to the application (Presence.Read.All), and how often it was asked. */
    appPresence: 'ok' as 'ok' | 'refused',
    presenceBatches: [] as string[][],
    /** What Microsoft answers to an exchange on behalf of a user, and to a request that may not show anything (`prompt=none`). */
    exchange: 'ok' as 'ok' | 'no consent',
    consent: 'ok' as 'ok' | 'missing',
    /** Every trip to the sign-in page: what was asked for, and whether it was allowed to show anything. */
    authorizes: [] as { scope: string; prompt: string | null }[],
    exchanges: [] as string[],
    /** The calendars, by object id of their owner. An event lies in the organiser's and in each attendee's. */
    events: new Map<string, any[]>(),
    /** Room mailboxes that decline what they are invited to. All others accept by themselves. */
    declines: new Set<string>(),
    /**
     * What Graph answers to a new event. `lost`: it makes the event and the answer never arrives,
     * `lost once` the same for the next request only, `silent`: it makes nothing and does not answer, `silent once` the same for the next request only.
     */
    createEvent: 'ok' as 'ok' | 'refused' | 'forbidden' | 'lost' | 'lost once' | 'silent' | 'silent once',
    eventCount: 0,
    /** Mail addresses that differ from the name someone signs in with, by object id. Events name such a person by this address, and invitations reach them under it. */
    mail: new Map<string, string>(),
    /** Whether room mailboxes answer an invitation at once (`auto`) or leave it open until `answerRoom` (`none`). */
    roomAnswer: 'auto' as 'auto' | 'none',
    /** How many entries of a calendar Graph hands out per page. 0: all at once. */
    pageSize: 0,
    /** What Graph answers when a calendar is read, by object id of its owner, instead of the calendar. `page`: only from that page on. */
    calendarFails: new Map<string, { status: number; page?: number }>(),
    /** When a room mailbox is taken by someone whose calendar the office does not read, by its address. */
    busy: new Map<string, { start: number; end: number }[]>(),
    /** What Graph answers to a question for free and busy. `throttled once`: 429 with `Retry-After: 30` to the next one, `unavailable`: 503 to all. */
    schedule: 'ok' as 'ok' | 'refused' | 'throttled once' | 'unavailable' | 'mailbox error' | 'bad request',
    /** Whether a new event sent again with the same `transactionId` is answered with the first (`honoured`), or made a second time. */
    transactionIds: 'honoured' as 'honoured' | 'ignored',
    /** How long Exchange takes before a read of a calendar shows a new event, counted by `now`. */
    calendarLagMs: 0,
    /** While set, a calendar that is read is answered only when this settles, with what it held when it was asked. */
    calendarGate: null as Promise<void> | null,
    /**
     * How long Exchange takes before a new event shows in free and busy: until then `getSchedule`
     * answers as if it were not there. Counted by `now`, which a test moves instead of waiting.
     */
    scheduleLagMs: 0,
    now: () => Date.now(),
    /**
     * A room mailbox answers an event made from now on only when its organiser's copy is read by
     * its id for this many times: the reads before it show the answer as open. 0: as `roomAnswer` says.
     */
    roomAnswersAtRead: 0,
    /** What Graph answers to the application asking for presences, instead of them: a status (with `retryAfter` seconds), or no answer at all. */
    appPresenceFails: null as null | { status: number; retryAfter?: number } | 'no answer',
    /** People Graph leaves out of an answer with presences. */
    presenceMissing: new Set<string>(),
    /** What Graph answers to a person asking for their own presence, instead of it. */
    ownPresenceFails: null as null | { status: number; retryAfter?: number },
    /**
     * The directory of the tenant as Graph lists it to the application (`GET /users`, User.Read.All):
     * entries as Graph has them, rooms and guests among them if a test puts them there.
     */
    directory: [] as any[],
    /** Whether the application may read it, and how many entries a page holds (0: all at once). */
    directoryAccess: 'ok' as 'ok' | 'refused',
    directoryPageSize: 0,
    /** A link to the next page that replaces the one to Graph (a test of a link elsewhere). */
    directoryNextLink: '',
    /** The queries the directory was read with. */
    directoryReads: [] as string[],
  };
  const calendar = (oid: string) => { let c = state.events.get(oid); if (!c) state.events.set(oid, c = []); return c; };
  const mailOf = (oid: string) => state.mail.get(oid) ?? state.people.get(oid)?.email ?? `${oid}@example.test`;
  /** Whose mailbox an address is: their mail address, or the name they sign in with where they have no other. */
  const oidOf = (address: string) => [...state.people.keys()].find(oid => mailOf(oid).toLowerCase() === address.toLowerCase());
  const at = (v: any) => Date.parse(`${String(v.dateTime).slice(0, 19)}Z`);
  /** When each event was made, by iCalUId, and the answers of rooms that are still to come, by the id of the organiser's copy. */
  const madeAt = new Map<string, number>();
  const late = new Map<string, { reads: number; answers: { mailbox: string; response: 'accepted' | 'declined' }[] }>();
  /** Puts an event into the calendars it belongs in, the way Exchange does: the organiser's, and one copy per attendee who is a person of the tenant. Rooms answer by themselves. */
  const addEvent = (organiserOid: string, body: any): any => {
    // A request sent again with the same transaction id is answered with the event of the first.
    const before = body.transactionId && state.transactionIds === 'honoured' ? calendar(organiserOid).find(e => e.isOrganizer && e.transactionId === body.transactionId) : null;
    if (before) return before;
    const n = ++state.eventCount, organiser = state.people.get(organiserOid) ?? { name: organiserOid, email: `${organiserOid}@example.test` };
    // A mailbox that is nobody's of the tenant is a room: it answers by itself, unless told to wait.
    const waits = state.roomAnswersAtRead > 0, later: { mailbox: string; response: 'accepted' | 'declined' }[] = [];
    const answer = (a: any) => {
      const address = String(a.emailAddress?.address ?? '').toLowerCase();
      if (oidOf(address)) return 'none';
      if (waits) { later.push({ mailbox: address, response: state.declines.has(address) ? 'declined' : 'accepted' }); return 'none'; }
      return state.declines.has(address) ? 'declined' : state.roomAnswer === 'auto' ? 'accepted' : 'none';
    };
    const attendees = (body.attendees ?? []).map((a: any) => ({ ...a, status: { response: answer(a) } }));
    const event = {
      iCalUId: `ical-${n}`, subject: body.subject ?? '', start: body.start, end: body.end, isAllDay: !!body.isAllDay, isCancelled: false, sensitivity: body.sensitivity ?? 'normal',
      organizer: { emailAddress: { name: organiser.name, address: mailOf(organiserOid) } }, attendees,
      location: body.location ?? {}, locations: body.location ? [body.location] : [],
      onlineMeeting: body.isOnlineMeeting ? { joinUrl: `https://teams.example.test/l/booked-${n}` } : null, body: body.body ?? null,
    };
    // What the application wrote onto the event stays on the organiser's copy: Exchange does not send it along.
    const own = { ...event, id: `ev-${n}-${organiserOid}`, isOrganizer: true, singleValueExtendedProperties: body.singleValueExtendedProperties ?? [], ...(body.transactionId ? { transactionId: body.transactionId } : {}) };
    calendar(organiserOid).push(own);
    madeAt.set(event.iCalUId, state.now());
    if (later.length) late.set(own.id, { reads: state.roomAnswersAtRead, answers: later });
    // Only the organiser's copy learns what the others answer.
    const copy = { ...event, attendees: attendees.map((a: any) => ({ ...a, status: { response: 'none' } })) };
    for (const a of attendees) { const oid = oidOf(String(a.emailAddress?.address ?? '')); if (oid && oid !== organiserOid) calendar(oid).push({ ...copy, id: `ev-${n}-${oid}`, isOrganizer: false, singleValueExtendedProperties: [] }); }
    return own;
  };
  /** A room mailbox answers an invitation it had left open: the organiser's copy says so from then on. */
  const answerRoom = (iCalUId: string, mailbox: string, response: 'accepted' | 'declined') => {
    for (const list of state.events.values()) for (const e of list) {
      if (e.iCalUId === iCalUId && e.isOrganizer) e.attendees = e.attendees.map((a: any) => (String(a.emailAddress?.address).toLowerCase() === mailbox.toLowerCase() ? { ...a, status: { response } } : a));
    }
  };
  let graphUrl = '';
  const server: Server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const text = Buffer.concat(chunks).toString();
    const send = (body: unknown, status = 200, headers: Record<string, string> = {}) => {
      res.statusCode = status; res.setHeader('content-type', 'application/json');
      for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
      res.end(body === null ? '' : JSON.stringify(body));
    };
    const url = new URL(req.url!, 'http://x');
    if (url.pathname.endsWith('/.well-known/openid-configuration')) {
      return send({ issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/keys`,
        response_types_supported: ['code'], subject_types_supported: ['pairwise'], id_token_signing_alg_values_supported: ['RS256'] });
    }
    if (url.pathname.endsWith('/keys')) return send({ keys: [jwk] });
    // The sign-in page, for a real browser that is sent here (the desktop app's tests): whoever is
    // asked signs in at once as the default person and is sent back with a code. A request that may
    // show nothing (`prompt=none`) comes back with `login_required`, as from someone not signed in.
    if (url.pathname.endsWith('/authorize')) {
      const q = url.searchParams, back = new URL(q.get('redirect_uri') ?? 'http://invalid');
      state.authorizes.push({ scope: q.get('scope') ?? '', prompt: q.get('prompt') });
      if (q.get('prompt') === 'none') back.searchParams.set('error', 'login_required');
      else { state.nextClaims = { nonce: q.get('nonce') }; back.searchParams.set('code', 'mock-code'); }
      back.searchParams.set('state', q.get('state') ?? '');
      res.statusCode = 302; res.setHeader('location', back.href); res.end(); return;
    }
    if (url.pathname.endsWith('/token')) {
      const form = new URLSearchParams(text);
      if (form.get('grant_type') === 'client_credentials') { state.appTokens++; return send({ access_token: 'at|app', token_type: 'Bearer', expires_in: 3600 }); }
      if (form.get('grant_type') === 'urn:ietf:params:oauth:grant-type:jwt-bearer') {
        const asserted = JSON.parse(Buffer.from(form.get('assertion')!.split('.')[1], 'base64url').toString()), oid = asserted.oid;
        if (asserted.preferred_username) state.people.set(oid, { name: String(asserted.name ?? ''), email: String(asserted.preferred_username) });
        state.exchanges.push(oid);
        if (state.exchange === 'no consent') return send({ error: 'invalid_grant', error_description: 'AADSTS65001: The user or administrator has not consented to use the application.' }, 400);
        return send({ access_token: `at|${oid}`, token_type: 'Bearer', expires_in: 3600, refresh_token: `rt|${oid}|1` });
      }
      if (form.get('grant_type') === 'refresh_token') {
        const [, oid, n] = form.get('refresh_token')!.split('|');
        return send({ access_token: `at|${oid}`, token_type: 'Bearer', expires_in: 3600, refresh_token: `rt|${oid}|${Number(n) + 1}` });
      }
      const now = Math.floor(Date.now() / 1000);
      const claims = { tid: TENANT, oid: 'oid-a', name: 'Ada', preferred_username: 'ada@example.test', acct: 0, ...state.nextClaims };
      // Whoever signs in is a person of the tenant, with a calendar.
      state.people.set(claims.oid, { name: claims.name, email: claims.preferred_username });
      const idToken = await new SignJWT(claims).setProtectedHeader({ alg: 'RS256', kid: 'k1' })
        .setIssuer(issuer).setAudience(CLIENT).setSubject(`sub-${claims.oid}`).setIssuedAt(now - 5).setExpirationTime(now + 300).sign(keys.privateKey);
      return send({ access_token: `at|${claims.oid}`, token_type: 'Bearer', expires_in: 3600, id_token: idToken, refresh_token: `rt|${claims.oid}|1` });
    }
    if (url.pathname.startsWith('/graph/')) {
      const oid = String(req.headers.authorization ?? '').replace('Bearer at|', '');
      const path = url.pathname.slice('/graph'.length);
      const body = text ? JSON.parse(text) : null;
      state.calls.push({ method: req.method!, path, body, oid, query: url.search });
      if (path === '/me') { const p = state.people.get(oid); return send({ mail: state.mail.get(oid) ?? p?.email ?? null, userPrincipalName: p?.email ?? null }); }
      if (path === '/me/presence') {
        const fails = state.ownPresenceFails;
        if (fails) return send({ error: { code: 'TooManyRequests' } }, fails.status, fails.retryAfter ? { 'retry-after': String(fails.retryAfter) } : {});
        return send(state.presence.get(oid) ?? { availability: 'Available', activity: 'Available' });
      }
      if (path === '/users' && req.method === 'GET') {
        if (oid !== 'app' || state.directoryAccess === 'refused') return send({ error: { code: 'Authorization_RequestDenied', message: 'Insufficient privileges to complete the operation.' } }, 403);
        state.directoryReads.push(url.search);
        const skip = Number(url.searchParams.get('$skiptoken') ?? 0), size = state.directoryPageSize || Infinity;
        const next = new URL(`${graphUrl}/users${url.search}`);
        next.searchParams.set('$skiptoken', String(skip + size));
        return send({ value: state.directory.slice(skip, skip + size), ...(skip + size < state.directory.length ? { '@odata.nextLink': state.directoryNextLink || next.href } : {}) });
      }
      if (path === '/communications/getPresencesByUserId' && req.method === 'POST') {
        // Only the application may ask for everyone, and only with the permission for it.
        if (oid !== 'app' || state.appPresence === 'refused') return send({ error: { code: 'Forbidden', message: 'Missing role Presence.Read.All. See https://learn.example.test/presence?tenant=secret' } }, 403);
        state.presenceBatches.push(body.ids);
        const fails = state.appPresenceFails;
        // No answer at all: the connection is cut, as a network that fails does.
        if (fails === 'no answer') { req.socket.destroy(); return; }
        if (fails) return send({ error: { code: fails.status === 429 ? 'TooManyRequests' : 'ServiceUnavailable', message: 'Not now.' } }, fails.status, fails.retryAfter ? { 'retry-after': String(fails.retryAfter) } : {});
        return send({ value: (body.ids as string[]).filter(id => !state.presenceMissing.has(id)).map(id => ({ id, ...(state.presence.get(id) ?? { availability: 'Available', activity: 'Available' }) })) });
      }
      // What an application wrote onto an event is handed out only to who asks for it by its id.
      const shownWith = (expand: string) => (e: any) => ({ ...e, singleValueExtendedProperties: undefined, ...(e.singleValueExtendedProperties?.some((p: any) => expand.includes(`id eq '${p.id}'`)) ? { singleValueExtendedProperties: e.singleValueExtendedProperties.filter((p: any) => expand.includes(`id eq '${p.id}'`)) } : {}) });
      if (path === '/me/calendarView') {
        const from = Date.parse(url.searchParams.get('startDateTime')!), to = Date.parse(url.searchParams.get('endDateTime')!);
        const skip = Number(url.searchParams.get('$skip') ?? 0), size = state.pageSize || Infinity;
        const fails = state.calendarFails.get(oid);
        if (fails && skip / (state.pageSize || 1) >= (fails.page ?? 0)) return send({ error: { code: 'ServiceUnavailable', message: 'Not now.' } }, fails.status);
        // An entry for whole days has no hour: it is found by its days, a day wider than asked for.
        const touches = (e: any) => (e.isAllDay ? at(e.start) - 86400000 < to && at(e.end) + 86400000 > from : at(e.start) < to && at(e.end) > from);
        const expand = url.searchParams.get('$expand') ?? '';
        const shown = shownWith(expand);
        const all = calendar(oid).filter(touches).filter(e => state.now() - (madeAt.get(e.iCalUId) ?? 0) >= state.calendarLagMs).sort((a, b) => at(a.start) - at(b.start));
        if (state.calendarGate) await state.calendarGate;
        const next = new URL(`${graphUrl}/me/calendarView${url.search}`);
        next.searchParams.set('$skip', String(skip + size));
        return send({ value: all.slice(skip, skip + size).map(shown), ...(skip + size < all.length ? { '@odata.nextLink': next.href } : {}) });
      }
      if (path === '/me/calendar/getSchedule' && req.method === 'POST') {
        if (state.schedule === 'refused') return send({ error: { code: 'ErrorAccessDenied', message: 'Access is denied.' } }, 403);
        if (state.schedule === 'bad request') return send({ error: { code: 'ErrorInvalidRequest', message: 'No. See https://learn.example.test/why?user=ada@example.test' } }, 400);
        if (state.schedule === 'mailbox error') return send({ value: (body.schedules as string[]).map(id => ({ scheduleId: id, error: { message: `Unable to resolve ${id}`, responseCode: 'ErrorMailRecipientNotFound' } })) });
        if (state.schedule === 'unavailable') return send({ error: { code: 'ServiceUnavailable', message: 'Not now.' } }, 503);
        if (state.schedule === 'throttled once') { state.schedule = 'ok'; return send({ error: { code: 'TooManyRequests', message: 'Not now.' } }, 429, { 'retry-after': '30' }); }
        const from = at(body.startTime), to = at(body.endTime);
        return send({ value: (body.schedules as string[]).map(id => {
          // Taken by what lies in anyone's calendar with this mailbox invited and not declining, and by what a test says.
          const seen = new Set<string>(), items: any[] = [];
          for (const list of state.events.values()) for (const e of list) {
            const room = e.isOrganizer && !e.isCancelled ? (e.attendees as any[]).find(a => String(a.emailAddress?.address).toLowerCase() === id.toLowerCase()) : null;
            if (!room || room.status.response === 'declined' || seen.has(e.iCalUId) || !(at(e.start) < to && at(e.end) > from)) continue;
            // Exchange has not caught up with an event that was made a moment ago.
            if (state.now() - (madeAt.get(e.iCalUId) ?? 0) < state.scheduleLagMs) continue;
            seen.add(e.iCalUId);
            items.push({ status: room.status.response === 'accepted' ? 'busy' : 'tentative', start: e.start, end: e.end });
          }
          const time = (ms: number) => ({ dateTime: `${new Date(ms).toISOString().slice(0, 19)}.0000000`, timeZone: 'UTC' });
          for (const b of state.busy.get(id.toLowerCase()) ?? []) if (b.start < to && b.end > from) items.push({ status: 'busy', start: time(b.start), end: time(b.end) });
          return { scheduleId: id, availabilityView: '', scheduleItems: items };
        }) });
      }
      if (path === '/me/events' && req.method === 'POST') {
        const mode = state.createEvent;
        if (mode === 'lost once' || mode === 'silent once') state.createEvent = 'ok';
        // The connection is cut, as it is for a request that ran out of time: with the event made, or without.
        if (mode === 'lost' || mode === 'lost once' || mode === 'silent' || mode === 'silent once') { if (mode === 'lost' || mode === 'lost once') addEvent(oid, body); req.socket.destroy(); return; }
        if (mode !== 'ok') return send({ error: { code: 'ErrorAccessDenied', message: 'Access is denied.' } }, mode === 'forbidden' ? 403 : 500);
        return send(addEvent(oid, body), 201);
      }
      const one = /^\/me\/events\/([^/]+)$/.exec(path);
      if (one && req.method === 'GET') {
        // One event of one's own calendar, by its id, on whatever day it lies.
        const id = decodeURIComponent(one[1]), waiting = late.get(id);
        if (waiting && --waiting.reads <= 0) {
          late.delete(id);
          const mine = calendar(oid).find(e => e.id === id);
          if (mine) for (const a of waiting.answers) answerRoom(mine.iCalUId, a.mailbox, a.response);
        }
        const mine = calendar(oid).find(e => e.id === id);
        if (!mine) return send({ error: { code: 'ErrorItemNotFound' } }, 404);
        return send(shownWith(url.searchParams.get('$expand') ?? '')(mine));
      }
      const cancel = /^\/me\/events\/([^/]+)\/cancel$/.exec(path);
      if (cancel && req.method === 'POST') {
        const mine = calendar(oid).find(e => e.id === decodeURIComponent(cancel[1]));
        if (!mine) return send({ error: { code: 'ErrorItemNotFound' } }, 404);
        // Gone from the organiser's calendar, marked as cancelled in everyone else's.
        for (const [owner, list] of state.events) state.events.set(owner, owner === oid ? list.filter(e => e !== mine) : list.map(e => (e.iCalUId === mine.iCalUId ? { ...e, isCancelled: true } : e)));
        return send(null, 202);
      }
      if (path === '/me/onlineMeetings') { const n = ++state.meetings; return send({ id: `mid-${n}`, joinWebUrl: `https://teams.example.test/l/meeting-${n}` }, 201); }
      if (path.startsWith('/me/onlineMeetings/') && req.method === 'DELETE') { state.deletedMeetings.push(decodeURIComponent(path.slice('/me/onlineMeetings/'.length))); return send(null, 204); }
      if (path.startsWith('/subscriptions')) {
        const id = decodeURIComponent(path.slice('/subscriptions/'.length));
        if (req.method === 'POST') {
          if (state.subscribe === 'refused') return send({ error: { code: 'Forbidden', message: 'No application access policy found for this app.' } }, 403);
          const sub = { id: `sub-${state.subscriptions.size + 1}-${state.calls.length}`, body };
          state.subscriptions.set(sub.id, sub);
          return send({ id: sub.id, expirationDateTime: body.expirationDateTime }, 201);
        }
        if (req.method === 'DELETE') { state.subscriptions.delete(id); return send(null, 204); }
        return send({ id, expirationDateTime: body?.expirationDateTime });
      }
      const notify = /^\/users\/([^/]+)\/teamwork\/sendActivityNotification$/.exec(path);
      if (notify && req.method === 'POST') {
        // Only the application may send these, as the office does.
        if (oid !== 'app') return send({ error: { code: 'Forbidden', message: 'Missing role TeamsActivity.Send.' } }, 403);
        if (state.notifyPermission === 'missing') return send({ error: { code: 'Forbidden', message: "Missing role permissions on the request. API requires one of 'TeamsActivity.Send'. See https://learn.example.test/why?tenant=secret" } }, 403);
        const answer = state.notify.get(decodeURIComponent(notify[1]));
        if (!answer) return send(null, 204);
        return send({ error: { code: answer.code ?? 'Forbidden', message: answer.message ?? 'The app is not installed for the user. See https://learn.example.test/why?user=secret' } }, answer.status, answer.retryAfter ? { 'retry-after': String(answer.retryAfter) } : {});
      }
      return send({});
    }
    res.statusCode = 404; res.end();
  });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${(server.address() as any).port}`;
  issuer = `${origin}/${TENANT}/v2.0`;
  graphUrl = `${origin}/graph`;

  /** The settings of an office that signs in at this tenant. */
  const settings = (more: Partial<Config> = {}): Partial<Config> => ({
    devLogin: true, publicUrl: 'http://office.test', teamsApp: true,
    entra: { tenantId: TENANT, clientId: CLIENT, clientSecret: 'secret', issuer },
    // The test files from before the organisation could decide for everyone are about each person
    // deciding for themselves. organisation.test.ts and bookings.test.ts say `organisation`.
    teams: { graphUrl, pollMs: 3600000 }, teamsConsent: 'personal', ...more,
  });
  /** Runs a redirect flow of the office the way a browser would and returns where it ends. */
  const flow = async (base: string, client: TestClient, start: string, callback: string, claims: Record<string, unknown>): Promise<string> => {
    const jar = new Map<string, string>();
    if (client.cookie) jar.set('vo_session', client.cookie.split('=')[1]);
    // `site`: what the browser says with `Sec-Fetch-Site`. A link of the office's page is `same-origin`; a redirect that went
    // through Microsoft on its way (the step after a sign-in) is `cross-site`.
    const call = async (path: string, site = 'same-origin') => {
      const res = await fetch(base + path, { redirect: 'manual', headers: { 'sec-fetch-site': site, cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') } });
      for (const c of res.headers.getSetCookie()) {
        const pair = c.split(';')[0], i = pair.indexOf('=');
        if (pair.slice(i + 1)) jar.set(pair.slice(0, i), pair.slice(i + 1)); else jar.delete(pair.slice(0, i));
      }
      return res;
    };
    /** One trip to Microsoft and back. Where Microsoft may show nothing and consent is missing, it comes back with an error instead of a code. */
    const trip = async (from: string, to: string, site = 'same-origin') => {
      const authorize = new URL((await call(from, site)).headers.get('location')!);
      const prompt = authorize.searchParams.get('prompt'), scope = authorize.searchParams.get('scope') ?? '';
      state.authorizes.push({ scope, prompt });
      state.nextClaims = { nonce: authorize.searchParams.get('nonce'), ...claims };
      const refused = prompt === 'none' && state.consent === 'missing' && scope.includes('Presence.Read');
      return call(`${to}?${refused ? 'error=consent_required' : 'code=abc'}&state=${authorize.searchParams.get('state')}`);
    };
    let done = await trip(start, callback);
    // Where the organisation decided about Teams for everyone, a sign-in goes on to connect Teams without a question.
    const next = done.headers.get('location') ?? '';
    if (next.includes('/api/teams/connect?silent=1')) { const u = new URL(next); done = await trip(u.pathname + u.search, '/api/teams/callback', 'cross-site'); }
    client.cookie = jar.has('vo_session') ? `vo_session=${jar.get('vo_session')}` : '';
    return decodeURIComponent(done.headers.get('location') ?? '');
  };
  /** Signs someone in through the browser. `location` is where the sign-in ended. */
  const signIn = async (base: string, claims: Record<string, unknown>) => {
    const client = new TestClient(base);
    const location = await flow(base, client, '/api/auth/start', '/api/auth/callback', claims);
    return Object.assign(client, { location });
  };
  const connectTeams = (base: string, client: TestClient, claims: Record<string, unknown>) => flow(base, client, '/api/teams/connect', '/api/teams/callback', claims);
  /** The token Teams hands the page it embeds. */
  const teamsToken = async (claims: Record<string, unknown>, host = 'office.test') => {
    const now = Math.floor(Date.now() / 1000);
    return new SignJWT({ tid: TENANT, scp: 'access_as_user', azp: TEAMS_CLIENTS[0].id, acct: 0, ...claims })
      .setProtectedHeader({ alg: 'RS256', kid: 'k1' }).setIssuer(issuer).setAudience(`api://${host}/${CLIENT}`).setIssuedAt(now - 5).setExpirationTime(now + 300).sign(keys.privateKey);
  };
  /** Trades such a token for a session, as the page inside Teams does. */
  const trade = async (base: string, claims: Record<string, unknown>) => {
    const res = await fetch(base + '/api/auth/teams', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: await teamsToken(claims) }) });
    const body = await res.json() as any;
    const client = new TestClient(base);
    client.bearer = body.session?.token ?? '';
    return { status: res.status, body, client, cookies: res.headers.getSetCookie() };
  };
  return { state, issuer, graphUrl, settings, addEvent, answerRoom, flow, signIn, connectTeams, teamsToken, trade, close: () => new Promise<void>(r => server.close(() => r())) };
}
