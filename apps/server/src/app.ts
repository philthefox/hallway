import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import cookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyError, type FastifyReply, type FastifyRequest } from 'fastify';
import { WebSocketServer, type WebSocket } from 'ws';
import {
  BUSY_FEATURES, BUSY_FEEDS, FEIERABEND_FROM_DEFAULT, isClockTime, HELLO_TIMEOUT_MS, OFFICE_SWITCHES, PROTOCOL_VERSION, SESSION_DAYS, SOCKET_TOKEN_MS, can, decode, encode,
  type BusyFeed,
  BOOKING_MIN_MINUTES, type BusyBlock, type ByeReason, type ClientMessage, type Layout, type OfficeSwitch, type ServerMessage,
  AVATAR_FORMAT, AVATAR_MAX_PEOPLE, AVATAR_VERSION, parseAvatarImport,
} from '@vo/shared';
import { Ambience, readAmbience } from './ambience.ts';
import { importAvatars, type AvatarImportResult } from './avatars.ts';
import { ACCT_MISSING, EntraSignIn, SignInError, SignInUnavailable, provision, type Identity } from './auth.ts';
import { AYA_DEFAULT_URL, AYA_FEATURES, AYA_MAX_BYTES, AYA_MAX_CONNECTIONS, AyaSync, type AyaConnection, type AyaConnectionChange } from './aya.ts';
import { BusyOffice } from './busy.ts';
import { DailyBackup } from './backup.ts';
import { TEST_LAYOUT_PATH, withDemo, type Config } from './config.ts';
import { DEMO_PROVIDER, DEMO_REJOINS_PER_HOUR, DemoOffice, demoWeatherFetch, prepareDemoDatabase, type JoinRefusal } from './demo.ts';
import { Db, hasJoined, isDbError, newId, shownName, type TeamsChoice } from './db.ts';
import { COPIES_KEPT_DAYS, DirectorySync, pruneCopies } from './directory.ts';
import { legalLanguage, legalPages } from './legal.ts';
import { guardedFetch } from './net-guard.ts';
import { Budget, RateLimiter, addressKey, clientIp, demoAddressKey, forwardedChain, shortAddress } from './limits.ts';
import { STALE_MS, withoutLinks } from './meeting-events.ts';
import { TEAMS_ENTITY_ID, TeamsNotifier, applicationToken, type NotifyPerson } from './notify.ts';
import { BOOKING_AHEAD_DAYS, BOOKING_DAYS, BOOKING_MAX_ATTENDEES, BOOKING_MAX_HOURS, FAILED_READS, INVITATIONS_PER_HOUR, ROOM_ANSWER_LAST_MS, ROOM_ANSWER_MS, RoomTaken, type Booking } from './bookings.ts';
import { migrateLayout } from './layout-migration.ts';
import { Rooms } from './rooms.ts';
import { ABSENT_MEETING_MS, SpaceRuntime, makeConn, readOutfit, type Conn, type Refusal } from './runtime.ts';
import { GROUP_GRACE_MS, ROOM_LINK_HOURS, SWITCHED_OFF, Teams, TeamsError, UNCONFIRMED_POLLS } from './teams.ts';

const SESSION_COOKIE = 'vo_session';
const FLOW_COOKIE = 'vo_signin';
const TEAMS_COOKIE = 'vo_teams';
/** The session of the office embedded in Teams. Kept apart, because it has to be sent inside a frame of another site. */
const EMBEDDED_COOKIE = 'vo_session_teams';
/**
 * Some Teams clients do not send the cookie of an embedded page back. For those the page keeps a
 * session key in memory and sends it in a header. It is short-lived: the page gets a new one from
 * Teams without anyone noticing, and a key that only lives in memory is gone with the page anyway.
 */
const BEARER_SESSION_MS = 60 * 60000;
/**
 * How long the cookie of the office inside Teams lasts. The page there trades a fresh Teams token
 * for a session every time it starts, so this cookie only has to carry a reload in between. A day
 * instead of the week of the site's own cookie: someone who was removed or disabled at Microsoft
 * gets no new token from Teams, and what they still hold runs out within a day.
 */
export const EMBEDDED_SESSION_HOURS = 24;
/** The record of who did what never holds more rows than this, whatever the retention: the oldest go first. */
const AUDIT_MAX_ROWS = 200000;
/**
 * Lines of the record that name no actor (the office itself noted something) are few by nature.
 * They have a budget of their own, per hour and per day, and a small number of rows of their own:
 * whatever produces them, and however fast, they never push out a line about what a person did.
 */
export const AUDIT_ANONYMOUS = { perHour: 20, perDay: 100, maxRows: 1000 };
/** How many lines of the record the file with one's own data holds at most, newest first. The file says when there were more. */
export const EXPORT_RECORD_LIMIT = 5000;
/** How many lines of the record wait in memory for a database that is held. What comes after is counted, not kept. */
const AUDIT_QUEUE = 500;
/** Whether `verifier` is the secret whose SHA-256, base64url, is `challenge` (PKCE, S256). Compared in constant time. */
export function pkceMatches(verifier: string, challenge: string): boolean {
  if (!/^[\w-]{43,128}$/.test(verifier)) return false;
  const a = Buffer.from(createHash('sha256').update(verifier).digest('base64url')), b = Buffer.from(challenge);
  return a.length === b.length && timingSafeEqual(a, b);
}
/**
 * The policy of the office's page (and of everything else the server sends that brings none of its own). Scripts, styles,
 * fonts and pictures from the office itself only; no eval (Pixi is told so by `pixi.js/unsafe-eval`, render/stage.ts).
 * What is allowed beyond 'self', and why:
 * - `img-src data: blob:`: figures and pictures the page draws itself (avatars, canvas snapshots) are handed around as such.
 * - `style-src 'unsafe-inline'`: React sets `style` attributes (positions, colours), which a policy counts as inline style.
 * `connect-src` and `frame-ancestors` are added per server (the socket's address, Teams). `connect-src` also names
 * TEAMS_SDK_ORIGIN: @microsoft/teams-js fetches its list of valid hosts (validDomains.json) from there.
 */
export const TEAMS_SDK_ORIGIN = 'https://res.cdn.office.net';
export const APP_CSP = "default-src 'self'; script-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'";
/** Sends a message on a state socket, unless the other end stopped reading: more than SOCKET_BUDGET.maxBuffered unsent ends the connection. */
export function socketSender(ws: Pick<WebSocket, 'readyState' | 'OPEN' | 'bufferedAmount' | 'send' | 'terminate'>): (m: ServerMessage) => void {
  return m => {
    if (ws.readyState !== ws.OPEN) return;
    if (ws.bufferedAmount > SOCKET_BUDGET.maxBuffered) { ws.terminate(); return; }
    ws.send(encode(m));
  };
}
/** What one connection to the state socket may send and leave unread (app.ts, `wss.on('connection')`). */
export const SOCKET_BUDGET = { perSecond: 40, burst: 80, maxBuffered: 1024 * 1024 };
/**
 * Where in the target of a line of the record a member is named, by action: the whole target, or
 * one of its parts (`<member>:<role>`, `<desk>:<member>`). For the file with one's own data, in
 * which other people appear by name at most and never by their id.
 */
const MEMBER_IN_TARGET: Record<string, number> = {
  'guest.admit': 0, 'guest.deny': 0, 'guest.remove': 0, 'member.rename': 0, 'member.kick': 0, 'member.block': 0, 'member.unblock': 0, 'member.leave': 0, 'member.setRole': 0, 'desk.assign': 1,
};
/** What a refusal of an owner's or member's request is answered with. */
const REFUSAL_STATUS: Record<Refusal, number> = {
  not_found: 404, not_allowed: 403, bad_role: 400, self: 409, guest: 409, not_a_guest: 409, last_owner: 409,
  owner_by_config: 409, not_blockable: 409, already_blocked: 409, not_waiting: 409, bad_name: 400, name_taken: 409,
  desk_taken: 409, claim_off: 409, no_desk: 409, not_yours: 409,
};

export async function createApp(given: Config) {
  // The demo turns off every way to Microsoft whatever else is set (config.ts, `withDemo`), and starts on a fresh database (demo.ts).
  const config = withDemo(given);
  const demoCreated = config.demo ? prepareDemoDatabase(config.dbPath, config.demo.wipeOnStart) : false;
  const db = new Db(config.dbPath);
  // The cookie inside Teams lasted a week once. A session from then is cut down to what one lasts now.
  db.capSessions('embedded', EMBEDDED_SESSION_HOURS * 3600000);
  const layoutText = readFileSync(config.layoutPath, 'utf8');
  const layout = JSON.parse(layoutText) as Layout;
  // Positions and desks saved against an older drawing of the plan, brought in line with this one (layout-migration.ts).
  // A copy of the database is made next to it first, when something is moved. Only the office's own map has a plan before it.
  // Copies of the database made before a change (the directory, the floor plan) are kept for a month (directory.ts).
  const prunedCopies = pruneCopies(config.dbPath);
  const migrationWarnings: string[] = [];
  const migrated = migrateLayout(db, layout, {
    legacy: resolve(config.layoutPath) === resolve(TEST_LAYOUT_PATH),
    backupTo: config.dbPath === ':memory:' ? undefined : `${config.dbPath}.before-layout-${new Date().toISOString().replace(/[:.]/g, '-')}`,
    warn: m => migrationWarnings.push(m),
  });
  const seating = existsSync(config.seatingPath) ? JSON.parse(readFileSync(config.seatingPath, 'utf8')) : {};
  const runtime = new SpaceRuntime(db, layout, createHash('sha256').update(layoutText).digest('hex').slice(0, 12), seating, config.arriveInOrder);
  // Which room is which room mailbox: from the operator's file, and from what owners set since (rooms.ts).
  let roomsFile: unknown, roomsFileError = '';
  if (existsSync(config.roomsPath)) { try { roomsFile = JSON.parse(readFileSync(config.roomsPath, 'utf8')); } catch (err) { roomsFileError = (err as Error).message; } }
  const rooms = new Rooms(db, runtime, roomsFile);
  /**
   * The floor plan as pages get it, which is not the file as it is. `capacity` is left out: rooms
   * have no limit, and what is not sent cannot be shown. `real` is what the owners say (rooms.ts).
   * And a guest gets no names with the desks: who sits where is not told to guests (the desks of
   * people who never signed in carry their names in the file).
   */
  const served = { member: '', guest: '', version: '' };
  const serveLayout = () => {
    const real = new Map(rooms.list().map(r => [r.areaId, r.real]));
    const areas = (guest: boolean) => layout.areas.map(({ capacity: _capacity, real: _real, ...a }) => ({
      ...a, ...(real.get(a.id) ? { real: true } : {}), ...(guest && a.kind === 'desk' && a.owner ? { owner: null } : {}),
    }));
    // A name an older layout file still carries is no part of what pages get: the office shows no name.
    const { floor: _floor, ...plan } = layout;
    served.member = JSON.stringify({ ...plan, areas: areas(false) });
    served.guest = JSON.stringify({ ...plan, areas: areas(true) });
    served.version = createHash('sha256').update(served.member).digest('hex').slice(0, 12);
    runtime.setLayoutVersion(served.version);
  };
  serveLayout();
  rooms.onRealChange = serveLayout;
  const entra = config.entra ? new EntraSignIn(config) : null;
  const teams = entra && config.teams ? new Teams(config, db, runtime, entra, rooms) : null;
  /** Whether the organisation decided about Teams for everyone (TEAMS_CONSENT), instead of each member for themselves. */
  const organisation = config.teamsConsent === 'organisation';
  const secure = config.publicUrl.startsWith('https://');
  const socketTokens = new Map<string, { memberId: string; expires: number }>();
  /** Set when the server is told to stop. From then on no new state socket is opened. */
  let closing = false;
  const retrySeconds = Math.max(1, Math.ceil(config.restartRetryMs / 1000));
  const desktopCodes = new Map<string, { userId: string; expires: number; challenge?: string }>();

  /** The address a request comes from. A forwarded address only counts behind the proxies the operator named. */
  const ipOf = (req: IncomingMessage) => clientIp(req.socket.remoteAddress, req.headers['x-forwarded-for'], config.trustProxy);

  // Tokens and cookies never reach the log. Of a request only the path is written: what follows
  // the question mark can be a sign-in code or an invitation. Bodies and headers are not logged
  // at all; the redaction is there for the day someone adds them.
  // `req.ip` of the framework is not used anywhere: `ipOf` is the one place that decides whose address counts.
  // `bodyLimit`: no request the office's pages make comes near 64 KB. The few routes that take more say so themselves
  // (avatars, Microsoft Graph's notifications); everything else is refused with 413 before it is read to the end.
  const app = Fastify({ bodyLimit: 64 * 1024, logger: config.log ? {
    level: 'info',
    redact: { paths: ['req.headers.cookie', 'req.headers.authorization', 'res.headers["set-cookie"]', 'token', '*.token', 'session', '*.session'], censor: '[redacted]' },
    serializers: { req: (req: FastifyRequest) => ({ method: req.method, url: String(req.url).split('?')[0], ip: ipOf(req.raw) }) },
    ...(config.logStream ? { stream: config.logStream } : {}),
  } : false });
  // Whatever breaks inside a route: the log gets what broke, the client a code and nothing of the inside (no message, no
  // stack, no text of a library). What the framework refuses about a request itself (too large, not JSON) keeps its status.
  app.setErrorHandler((err: FastifyError, req, reply) => {
    const status = typeof err.statusCode === 'number' && err.statusCode >= 400 && err.statusCode < 500 ? err.statusCode : 500;
    if (status === 500) req.log.error({ err: { message: err.message, stack: err.stack, code: err.code } }, 'request failed');
    const code = status === 500 ? 'internal' : status === 413 ? 'too_large' : status === 415 ? 'unsupported_type' : status === 429 ? 'rate_limited' : 'bad_request';
    return reply.code(status).send({ error: code, code: code });
  });
  /**
   * One line in the log for what an operator may have to answer for later: who signed in and how,
   * who was refused and why, what administrators did. Never a token, a cookie or a meeting link.
   *
   * This and nothing else is where the lines go that only say that someone was here or used the
   * office: signing in and out, the hourly renewal of the session inside Teams, a refused sign-in,
   * Teams being connected by the office itself at a sign-in, a meeting someone opened to talk,
   * the download of one's own data. In the table owners read, they would add up to a record of
   * when each person had the office open, and that is not what the record is for.
   */
  const logAudit = (action: string, fields: Record<string, unknown> = {}) => app.log.info({ audit: action, ...fields }, 'audit');
  // Such lines from an earlier version, which wrote them into the table owners read, are deleted
  // from it at every start. One line says how many went; a start that finds none says nothing.
  const presenceRows = db.dropPresenceAudit();
  if (presenceRows) logAudit('audit.presence.deleted', { rows: presenceRows });
  /**
   * The same line, kept in the database too, where owners can read it (`GET /api/admin/audit`) for
   * as long as AUDIT_RETENTION_DAYS says: for what someone did to the office or to someone else in
   * it. The copy in the database leaves out where a request came from (the network address stays
   * in the log of the operator), every link, and anything that could be a key. Lines without an
   * actor have a small budget of their own (AUDIT_ANONYMOUS).
   */
  const anonymous = new Budget([[3600000, AUDIT_ANONYMOUS.perHour], [86400000, AUDIT_ANONYMOUS.perDay]]);
  /**
   * Lines the database did not take, with their time, to be written once it does. A line never
   * waits for a database that is held (`auditNow`): a wait holds up the whole office, and a note
   * is not worth that. They wait here instead, the first few hundred of them.
   */
  const unwritten: [actor: string, action: string, target: string, detail: string, at: number][] = [];
  let auditHeldUntil = 0;
  /** Lines that found the queue full while the database was held: they are in the log only. The record says how many, once it can be written again. */
  let lost = 0;
  const writeAudit = (now = Date.now()) => {
    if (now < auditHeldUntil) return;
    try {
      while (unwritten.length) { db.auditNow(...unwritten[0]); unwritten.shift(); }
      if (lost) {
        // One line for all of them, so that whoever reads the record knows it has a gap here.
        db.auditNow('', 'audit.lost', '', JSON.stringify({ lines: lost }), now);
        logAudit('audit.lost', { lines: lost });
        lost = 0;
      }
    } catch (err) {
      auditHeldUntil = now + 10000;
      app.log.error({ err: (err as Error).message, waiting: unwritten.length }, 'audit lines could not be kept in the database, trying again later');
    }
  };
  const audit = (action: string, fields: Record<string, unknown> = {}, target = '') => {
    logAudit(action, fields);
    try {
      const { memberId, userId, ip: _ip, forwarded: _forwarded, target: _target, ...rest } = fields;
      const actor = typeof memberId === 'string' ? memberId : typeof userId === 'string' ? db.membershipOfUser(userId)?.id ?? '' : '';
      if (!actor && !anonymous.take()) return;
      const detail: Record<string, string | number | boolean> = {};
      for (const [key, value] of Object.entries(rest)) {
        if (/token|secret|cookie|session|password|url|link/i.test(key)) continue;
        if (typeof value === 'string') detail[key] = withoutLinks(value).slice(0, 300);
        else if (typeof value === 'number' || typeof value === 'boolean') detail[key] = value;
      }
      if (unwritten.length < AUDIT_QUEUE) unwritten.push([actor, action, withoutLinks(target || (typeof _target === 'string' ? _target : '')).slice(0, 200), Object.keys(detail).length ? JSON.stringify(detail) : '', Date.now()]);
      else lost++;
      writeAudit();
    } catch (err) {
      // The line is in the log. Nothing about keeping it may undo what was just done.
      app.log.error({ err: (err as Error).message }, 'an audit line could not be prepared for the database');
    }
  };
  // What the runtime notes it has written to the table itself, in one step with what it did.
  runtime.onAudit = (memberId, action, target) => logAudit(action, { memberId, target });
  // Owners the operator named are made owner again at every sign-in (auth.ts, `provision`).
  runtime.ownerByConfig = memberId => { const email = db.member(memberId)?.email.toLowerCase(); return !!email && config.ownerEmails.includes(email); };
  const person = (memberId: string): NotifyPerson | undefined => {
    const row = db.member(memberId), user = row && db.getUser(row.user_id);
    return row && user ? { memberId, userId: user.id, name: row.name, role: row.role, provider: row.provider, tenantId: row.tenant_id, subject: row.subject, notify: user.notify !== 0, blocked: row.block_id != null, lang: user.lang } : undefined;
  };
  // Who knocked on whom is nobody's record to keep: these lines go to the log only, and the one
  // for a notification that was sent names no people.
  const notifier = config.notifications && entra ? new TeamsNotifier({ lang: config.defaultLang, ...config.notifications }, config.entra!.tenantId, config.entra!.clientId, {
    token: applicationToken(() => entra.discover()), person, watching: id => runtime.watching(id),
    audit: (action, fields) => logAudit(action, action === 'teams.notify.sent' ? { type: fields.type } : fields),
  }) : null;
  // Nothing is sent while the owners have notifications in Teams switched off for the office.
  if (notifier) runtime.onNudge = (kind, fromId, toIds) => { if (runtime.switchOn('teamsNotifications')) notifier.nudge(kind, fromId, toIds); };
  for (const m of migrationWarnings) app.log.warn(m);
  if (prunedCopies) app.log.info({ copies: prunedCopies }, `copies of the database older than ${COPIES_KEPT_DAYS} days deleted`);
  if (migrated) app.log.warn({ moved: migrated.moved, cleared: migrated.cleared, desksMoved: migrated.desksMoved.length, desksFreed: migrated.desksFreed.length }, 'the floor plan changed: saved positions and desks were carried over to it');
  if (roomsFileError) app.log.error({ err: roomsFileError }, 'the rooms file (ROOMS_PATH) could not be read, no room is linked by it');
  for (const problem of rooms.problems) app.log.warn({ rooms: problem }, 'the rooms file (ROOMS_PATH) has an entry that was skipped or is out of date');
  // The office as a place: its light, the weather outside, the pet (ambience.ts). A line in the record when reading the
  // weather starts or stops working, not one for every quarter of an hour; the log of the operator has the others.
  const ambience = new Ambience(db, runtime, {
    weather: config.weather, petTickMs: config.petTickMs,
    // The demo's weather is a fixed one, answered here: nothing is asked of MET Norway (demo.ts).
    ...(config.demo ? { fetchFn: demoWeatherFetch } : {}),
    onWeatherResult: (r, changed) => {
      if (!changed) { logAudit(r.ok ? 'weather.ok' : 'weather.failed', { detail: r.detail }); return; }
      if (r.ok) audit('weather.ok', { detail: r.detail }); else audit('weather.failed', { detail: r.detail });
    },
  });
  const backup = config.backup ? new DailyBackup(db.sql, config.backup.dir, config.backup.keep, logAudit) : null;
  runtime.onDbError = (doing, err) => app.log.error({ err: err.message }, `the database did not take a write while ${doing}, carrying on`);
  // Connected or disconnected because the person asked for it (in the settings, inside Teams, or
  // by saying no): the record owners read. Everything else is something that happened to the
  // person, not something they did: connected by the office itself at a sign-in, a grant Microsoft
  // revoked, a stored connection that cannot be read any more, a connection Graph refused. Those go
  // to the log of the operator only, where they do not stand under the person's name as an action.
  const ASKED = /^(asked for|declined)/;
  if (teams) teams.onChange = (userId, what, why) => (ASKED.test(why) ? audit : logAudit)(`teams.${what}`, { userId, why });
  // What goes wrong with nobody waiting (a meeting that could not be deleted, a poll that failed)
  // is the operator's to read: it goes to the log, not into the record of who did what.
  if (teams) teams.onAudit = logAudit;
  // That someone could not be connected by the office: the log of the operator, once per person and
  // reason. Owners see the reason in the list of members (`teamsProblem`), not as a line of the record.
  if (teams) teams.onProblem = (userId, why) => logAudit('teams.connect.failed', { userId, why });
  // What the server knows about a member's Teams changes without their page asking: Microsoft
  // revokes a grant, a stored connection turns out unreadable, the office starts or stops hearing
  // who is in which meeting. The pages that show it are told, each member only about themselves.
  if (teams) teams.onConnection = (userId, connected) => {
    const membership = db.membershipOfUser(userId);
    if (membership) runtime.notify([membership.id], { kind: 'teams', connected });
  };
  // Where people work today, from Aya: off until the owners switch it on (aya.ts). Its lines go to
  // the log of the operator only, as the other lines about asking a service do; what owners change
  // is in the record.
  const ayaMembers = () => db.allMembers().filter(r => r.block_id == null && r.role !== 'guest').map(r => ({ id: r.id, emails: [r.email, r.mail].filter(Boolean) }));
  const aya = new AyaSync({
    store: db, secret: config.sessionSecret ?? config.entra?.clientSecret ?? null, members: ayaMembers,
    publish: byMember => runtime.setAya(byMember), places: places => runtime.setAyaPlace(places), newId: () => newId(6),
    log: (action, fields) => logAudit(action, typeof fields.detail === 'string' ? { ...fields, detail: withoutLinks(fields.detail) } : fields),
    timeZone: config.ayaTimeZone, pollMs: config.ayaPollMs, testGapMs: config.ayaTestGapMs,
    // An address an owner typed in: never the server itself or its private network in production, and answers of a bounded size.
    fetch: guardedFetch({ allowPrivate: config.ayaPrivateHosts, maxBytes: AYA_MAX_BYTES }),
  });
  runtime.ayaOf = row => (row.role === 'guest' ? null : aya.statusFor([row.email, row.mail]));
  // The busy office: what happens in the company, read from Aya through the same connections (busy.ts).
  // Its record and its events go to members only; its lines about asking Aya go to the operator's log.
  const busy = new BusyOffice({
    // Members as the busy office needs them: to find an assignee or a person of Aya by address, and whether they ever signed in (welcome balloons).
    members: () => db.allMembers().filter(r => r.block_id == null && r.role !== 'guest').map(r => ({ id: r.id, name: r.name, emails: [r.email, r.mail].filter(Boolean), lastSeen: runtime.member(r.id)?.online ? Date.now() : r.last_seen_at })),
    store: db, aya, publish: record => runtime.setBusy(record), send: line => runtime.notifyMembers({ kind: 'busy', line }), newId: () => newId(6),
    log: (action, fields) => logAudit(action, typeof fields.detail === 'string' ? { ...fields, detail: withoutLinks(fields.detail) } : fields),
    timeZone: config.ayaTimeZone, hotMs: config.busyHotMs, hours: config.busyHours, budget: config.busyBudget, retryMs: config.busyRetryMs, testGapMs: config.ayaTestGapMs === 0 ? 0 : undefined,
  });
  aya.onSettings = () => busy.settingsChanged();
  // Everyone of the tenant, read from its directory (directory.ts): needs Entra and the application permission User.Read.All.
  const directory = entra && config.directory ? new DirectorySync({
    db, config, runtime, token: applicationToken(() => entra.discover()),
    log: (action, fields) => logAudit(action, fields),
    // Counts only: who is in the directory is Microsoft's to keep.
    audit: (actorId, counts) => audit('directory.sync', actorId ? { memberId: actorId, ...counts } : counts),
    imported: ids => busy.knownBefore(ids),
    backupTo: config.dbPath === ':memory:' ? undefined : `${config.dbPath}.before-directory-${new Date().toISOString().replace(/[:.]/g, '-')}`,
  }) : null;
  // The public demo: visitors, simulated colleagues, made-up feeds, the reset at night (demo.ts). Nothing of it exists otherwise.
  const demo = config.demo ? new DemoOffice({ db, runtime, layout, config: config.demo, timeZone: config.ayaTimeZone, created: demoCreated, log: (action, fields = {}) => logAudit(action, fields) }) : null;
  if (teams) teams.onMeetingEvents = working => runtime.notify([...runtime.members()].filter(m => m.online && m.role !== 'guest').map(m => m.id), { kind: 'teams', meetingEvents: working });
  await app.register(cookie, { secret: config.sessionSecret ?? randomBytes(32).toString('hex') });

  // The state socket, named as well as 'self': older browsers do not count ws: and wss: as 'self'.
  // And the one address outside the office the page reaches: the Teams SDK fetches its list of valid hosts from Microsoft's CDN.
  const socketOrigin = `${new URL(config.publicUrl).origin.replace(/^http/, 'ws')} ${TEAMS_SDK_ORIGIN}`;
  app.addHook('onSend', async (req, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'same-origin');
    // The office uses neither camera, microphone nor screen: calls happen in Teams. Said to the
    // browser, so that nothing loaded into the page can ask for them either.
    reply.header('Permissions-Policy', 'camera=(), microphone=(), display-capture=()');
    // Whoever reached the office over https once is not sent to it without again.
    if (secure) reply.header('Strict-Transport-Security', 'max-age=31536000');
    // Answers of the interface can carry session keys and personal data: nothing in between keeps them.
    if (req.url.startsWith('/api/') && !reply.hasHeader('ETag')) reply.header('Cache-Control', 'no-store');
    // A page that brought its own policy (privacy and terms) keeps it.
    if (reply.hasHeader('Content-Security-Policy')) return;
    // Nobody may frame the office, except Teams when the office is offered there as an app. Teams
    // only: Outlook and the Microsoft 365 app, which can show Teams apps too, are not on the list.
    reply.header('Content-Security-Policy', `${APP_CSP}; connect-src 'self' ${socketOrigin}; frame-ancestors ${config.teamsApp ? `'self' ${config.teamsFrameHosts.map(h => `https://${h}`).join(' ')}` : "'none'"}`);
    if (!config.teamsApp) reply.header('X-Frame-Options', 'DENY');
  });
  const own = new URL(config.publicUrl).origin;
  /**
   * Whether a navigation (a GET a person's browser makes) came from the office itself: by `Sec-Fetch-Site`, which no page can
   * set, or, from a browser too old for it, by `Origin` or `Referer` (the office sends `Referrer-Policy: same-origin`, so its
   * own pages always name themselves). A request that says nothing at all is not taken as ours.
   */
  const ownNavigation = (req: FastifyRequest) => {
    const site = req.headers['sec-fetch-site'];
    if (site) return site === 'same-origin' || site === 'none';
    if (req.headers.origin) return req.headers.origin === own;
    try { return !!req.headers.referer && new URL(req.headers.referer).origin === own; } catch { return false; }
  };
  /** One-time keys for the silent step after a sign-in (`/api/teams/connect?silent=1`): the step comes in by a redirect through Microsoft, so `Sec-Fetch-Site` says cross-site; the key says it is ours. */
  const silentKeys = new Map<string, { userId: string; expires: number }>();
  {
    // No page of another site may change anything here. The embedded session travels with requests
    // from other sites, so there this is the only guard; the cookie of the site itself is
    // `SameSite=Lax`, which stops most of it, and this check stops the rest whatever a browser
    // makes of that attribute. So it holds on every server, with or without the Teams app. A
    // browser says where a request comes from, in a header no page can set: only requests of the
    // office's own pages pass. Older browsers name the page instead. A proxy in front may rewrite
    // that name (dev tunnels do), which is why it is only the fallback. What is no browser (the
    // desktop app's exchange, Microsoft Graph, a script) sends neither header and passes.
    //
    // A request that proves its session with a key in the `Authorization` header is let through
    // without this check. It is not exposed to the attack the check is for: a browser never adds
    // that header by itself, another site cannot read the key (it lives in the memory of the
    // office's page), and the request is judged by the header alone, its cookies are ignored.
    app.addHook('onRequest', async (req, reply) => {
      if (req.method === 'GET' || req.method === 'HEAD') return;
      const bearer = bearerOf(req);
      if (bearer && db.sessionUser(bearer, 'bearer')) return;
      const site = req.headers['sec-fetch-site'];
      const origin = req.headers.origin;
      const ours = site ? site === 'same-origin' || site === 'none' : !origin || origin === own;
      if (!ours) return reply.code(403).send({ error: 'request from another site', code: 'cross_site' });
    });
  }

  // What the demo does not have, for anyone: invitations and guests, the owners' pages, choosing a name other than the one a visitor came in
  // with (that one passed the demo's filter). Refused before anything else, with a code the page knows.
  if (config.demo) {
    const closed = /^\/api\/(invites|guests|admin)(\/|\?|$)/;
    app.addHook('onRequest', async (req, reply) => {
      const path = req.url.split('?')[0];
      if (closed.test(path) || (path === '/api/me/name' && req.method !== 'GET')) return reply.code(403).send({ error: 'not part of the demo', code: 'demo_disabled' });
    });
  }

  const cookieOptions = { path: '/', httpOnly: true, secure, sameSite: 'lax' as const };
  /**
   * A new session cookie, for a sign-in, a demo visit or a guest who accepted. The session the request still carried in its
   * cookie ends on the server too: whoever got hold of that key (a shared computer, a fixed session) is not kept signed in.
   * Returns the new key.
   */
  const setSession = (req: FastifyRequest, reply: FastifyReply, userId: string, ms = SESSION_DAYS * 86400000) => {
    const previous = req.cookies[SESSION_COOKIE];
    if (previous) db.deleteSession(previous);
    const token = db.createSession(userId, ms, 'web');
    reply.setCookie(SESSION_COOKIE, token, { ...cookieOptions, maxAge: Math.round(ms / 1000) });
    return token;
  };
  /** A partitioned cookie is only sent back inside the site it was set under: inside Teams, that is. */
  const setEmbeddedSession = (reply: FastifyReply, userId: string) => {
    reply.setCookie(EMBEDDED_COOKIE, db.createSession(userId, EMBEDDED_SESSION_HOURS * 3600000, 'embedded'), {
      path: '/', httpOnly: true, secure, maxAge: EMBEDDED_SESSION_HOURS * 3600,
      ...(secure ? { sameSite: 'none' as const, partitioned: true } : { sameSite: 'lax' as const }),
    });
  };
  /** The session key a request carries in its header. Only looked at where the office runs inside Teams. */
  function bearerOf(req: FastifyRequest): string | null {
    if (!config.teamsApp) return null;
    const m = /^Bearer ([A-Za-z0-9_-]{16,128})$/.exec(req.headers.authorization ?? '');
    return m ? m[1] : null;
  }
  const currentUser = (req: FastifyRequest) => {
    // A request that names a session in its header is that session or nobody. Falling back to the
    // cookies would let a stale key pass as someone, and the page would never learn to renew it.
    const bearer = bearerOf(req);
    if (bearer) return db.sessionUser(bearer, 'bearer');
    return db.sessionUser(req.cookies[SESSION_COOKIE], 'web') ?? db.sessionUser(req.cookies[EMBEDDED_COOKIE], 'embedded');
  };
  const currentMember = (req: FastifyRequest) => {
    const user = currentUser(req);
    const membership = user && db.membershipOfUser(user.id);
    return user && membership ? { user, membership } : null;
  };
  // `demo`: the office is the public demo (README, "Demo mode"): the page offers "Try the demo" and says that everything is made up.
  const methods = () => ({ devLogin: config.devLogin, sso: !!entra, ...(config.demo ? { demo: { idleMinutes: Math.round(config.demo.idleMs / 60000), maxVisitors: config.demo.maxVisitors } } : {}) });
  /** Whether someone wants Teams connected. Guests are never asked. */
  const choiceOf = (me: { user: { teams_choice: TeamsChoice }; membership: { role: string } }): TeamsChoice => (me.membership.role === 'guest' ? 'unset' : organisation ? 'on' : me.user.teams_choice);
  /** What `disconnect` and `decline` answer where the organisation decided for everyone: nobody switches Teams off for themselves. */
  const organisationDecides = (reply: FastifyReply) => reply.code(409).send({ error: 'The organisation has decided about Microsoft Teams for everyone.', code: 'organisation_decides' });
  /** Every answer that says "sign in first" carries the same code, so the page can tell it from other refusals. */
  const notSignedIn = (reply: FastifyReply, more: Record<string, unknown> = {}) => reply.code(401).send({ error: 'not signed in', code: 'not_signed_in', ...more });
  type Me = NonNullable<ReturnType<typeof currentMember>>;
  /**
   * The signed-in member when `may` says yes, otherwise the answer is sent and null returned.
   * These answers carry a `code` and no sentence: the page has the words.
   */
  const allowed = (req: FastifyRequest, reply: FastifyReply, may: (me: Me) => boolean): Me | null => {
    const me = currentMember(req);
    if (!me) { notSignedIn(reply); return null; }
    if (!may(me)) { reply.code(403).send({ code: 'not_allowed' }); return null; }
    return me;
  };
  const isOwner = (me: Me) => me.membership.role === 'owner';
  /**
   * The address of Aya an owner typed, made plain (scheme, host, port, path, no slash at the end), or
   * null when it is none: https only, except outside production, where a plain http address is
   * taken for a stand-in on this machine. No user name, password, query or fragment.
   */
  const ayaAddress = (value: unknown): string | null => {
    if (typeof value !== 'string') return null;
    const typed = value.trim();
    if (!typed) return AYA_DEFAULT_URL;
    if (typed.length > 300) return null;
    let url: URL;
    try { url = new URL(typed); } catch { return null; }
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && config.ayaPlainHttp)) return null;
    if (url.username || url.password || url.search || url.hash) return null;
    return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
  };
  /**
   * Runs something an owner or member asked for. `null` from it is done; a reason is answered with
   * its code. A database that does not take the write right now is 503 `not_saved`, and nothing changed.
   */
  const done = (reply: FastifyReply, work: () => Refusal | null, more: Record<string, unknown> = {}) => {
    let refusal: Refusal | null;
    try { refusal = work(); } catch (err) {
      if (!isDbError(err)) throw err;
      app.log.error({ err: err.message }, 'the database did not take a write that was asked for over HTTP');
      return reply.code(503).header('Retry-After', 2).send({ code: 'not_saved', retryAfter: 2 });
    }
    return refusal ? reply.code(REFUSAL_STATUS[refusal]).send({ code: refusal }) : reply.send({ ok: true, ...more });
  };
  /** One-time tickets for the state socket that were handed to someone who is out now are void. */
  const voidSocketTokens = (memberId: string) => { for (const [k, v] of socketTokens) if (v.memberId === memberId) socketTokens.delete(k); };
  // Whoever is removed, blocked or gone, on whatever way (HTTP, the state socket, a guest who
  // leaves): once the database took it, what is kept about them in memory goes too.
  runtime.onGone = (memberId, userId) => { voidSocketTokens(memberId); if (userId) notifier?.forget(userId, memberId); };
  /**
   * Where a sign-in came from, for the log: the address the server took for the client, and how
   * many addresses the request named in `X-Forwarded-For`. With both an operator can check
   * TRUST_PROXY after the first deployment, without the log repeating what a client wrote into the header.
   */
  const from = (req: FastifyRequest) => ({ ip: ipOf(req.raw), forwarded: forwardedChain(req.headers['x-forwarded-for']).length });
  /**
   * Whether an owner blocked this account. Asked before anything is created or renewed for it, on
   * every way in: the browser, Teams, the desktop app, the development login. The block names the
   * account as Microsoft does, so it holds for an account that was removed and comes back.
   * A refusal for it is written down but not counted against the address: nobody is guessing.
   */
  const blockedOut = (req: FastifyRequest, who: { provider: string; tenantId: string; subject: string; email?: string }, method: string): boolean => {
    const block = db.blockOf(who.provider, who.tenantId, who.subject);
    if (!block) return false;
    // Someone the operator named in OWNER_EMAILS is never kept out by a block: they are who puts
    // an office right in which the owners locked each other out. A block on them (from before this
    // rule, or from before they were named) is lifted here, and the record says so.
    const email = (who.email || db.findUser(who.provider, who.tenantId, who.subject)?.email || '').toLowerCase();
    if (email && who.provider !== 'guest' && config.ownerEmails.includes(email)) {
      runtime.unblockMember(db.memberOfBlock(block)?.id ?? '', block.id, 'owner_by_config');
      return false;
    }
    logAudit('signin.refused', { method, reason: 'blocked', ...from(req) });
    return true;
  };
  const BLOCKED = { error: 'blocked', code: 'blocked' };
  const signIn = (req: FastifyRequest, reply: FastifyReply, who: Identity, method: string) => {
    const { user, membership } = provision(db, config, who);
    runtime.ensureMember(membership.id);
    const session = setSession(req, reply, user.id);
    logAudit('signin', { method, userId: user.id, memberId: membership.id, ...(who.acctMissing ? { acct: 'missing' } : {}), ...from(req) });
    return { user, membership, session };
  };
  /** The reason is one the server wrote itself. It names what was wrong with a token, never the token. */
  const refused = (req: FastifyRequest, method: string, reason: string) => {
    signInFailed(req);
    logAudit('signin.refused', { method, reason: reason.slice(0, 200), ...from(req) });
  };

  // Limits per minute on what can be tried over and over: per address before anyone is known,
  // per member after. `name` keeps the counters of different things apart.
  const limiter = new RateLimiter();
  const rates = config.rateLimits;
  const limited = (req: FastifyRequest, reply: FastifyReply, name: string, max: number, memberId?: string): boolean => {
    const wait = limiter.take(memberId ? `${name}:member:${memberId}` : `${name}:ip:${addressKey(ipOf(req.raw))}`, max);
    if (!wait) return false;
    tooMany(reply, wait);
    return true;
  };
  const tooMany = (reply: FastifyReply, wait: number) => reply.code(429).header('Retry-After', wait).send({ error: 'too many requests', code: 'rate_limited', retryAfter: wait });
  // Signing in is limited by what fails, per address and way in. A whole company may sit behind
  // one address, and behind a proxy the server was not told about everyone does: counting every
  // sign-in would let one person who hammers the door lock the others out. Someone guessing is
  // stopped all the same, and whoever signs in properly never adds to the count.
  const signInKey = (req: FastifyRequest) => `signin:${req.routeOptions.url}:ip:${addressKey(ipOf(req.raw))}`;
  function signInFailed(req: FastifyRequest): void { limiter.take(signInKey(req), rates.signIn); }
  const signInLimited = (req: FastifyRequest, reply: FastifyReply): boolean => {
    const wait = limiter.blocked(signInKey(req), rates.signIn);
    if (wait) tooMany(reply, wait);
    return !!wait;
  };

  // Up: the process answers. Ready: the database can be read and written too. Both are open to
  // everyone, so they say nothing else: not what is configured, and not how people sign in.
  app.get('/healthz', { logLevel: 'warn' }, async () => ({ ok: true }));
  // A page that broke says so, signed in or not: what the error was called, the first lines of
  // where in the program it happened, and which build of the page it was. One line in the log of
  // the operator, never in the record owners read. The page sends no address of a page and nothing
  // about the person (client, report.ts). Here every link is taken out once more, the line names
  // nobody, and the number per address is limited.
  app.post('/api/client-error', { bodyLimit: 8 * 1024 }, async (req, reply) => {
    if (limited(req, reply, 'clientError', rates.clientError)) return;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const text = (v: unknown, max: number) => (typeof v === 'string' ? withoutLinks(v).replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').trim().slice(0, max) : '');
    const message = text(body.message, 300);
    if (!message) return reply.code(400).send({ code: 'bad_request' });
    logAudit('client.error', { kind: body.kind === 'render' || body.kind === 'rejection' ? body.kind : 'error', detail: message, stack: text(body.stack, 1200), build: text(body.build, 40) });
    return reply.code(204).send();
  });
  // Finding out whether the database takes a write holds it for a moment. Anyone can ask, as
  // often as they like, so the answer is kept for a second: a flood of questions costs one look.
  const readiness = { at: 0, database: false };
  app.get('/readyz', { logLevel: 'warn' }, async (_req, reply) => {
    const now = Date.now();
    if (now - readiness.at >= 1000 || now < readiness.at) { readiness.database = db.alive(); readiness.at = now; }
    const database = readiness.database;
    return reply.code(database ? 200 : 503).header('Cache-Control', 'no-store').send({ ok: database, database });
  });

  // Privacy and terms, which the Teams app package links to, and the imprint. Plain pages for a tab of their own:
  // no script, nothing loaded from elsewhere (the favicon comes from the office itself), and no other site may frame them.
  const legalFacts: Parameters<typeof legalPages>[1] = { sessionDays: SESSION_DAYS, embeddedHours: EMBEDDED_SESSION_HOURS, auditMaxRows: AUDIT_MAX_ROWS, exportMaxEntries: EXPORT_RECORD_LIMIT, bearerMinutes: BEARER_SESSION_MS / 60000, roomLinkHours: ROOM_LINK_HOURS, groupGraceMinutes: GROUP_GRACE_MS / 60000, absentMinutes: ABSENT_MEETING_MS / 60000, staleHours: STALE_MS / 3600000, bookingDays: BOOKING_DAYS, bookingMaxHours: BOOKING_MAX_HOURS, bookingAheadDays: BOOKING_AHEAD_DAYS, maxAttendees: BOOKING_MAX_ATTENDEES, invitationsPerHour: INVITATIONS_PER_HOUR, failedReads: FAILED_READS, unconfirmedPolls: UNCONFIRMED_POLLS, roomAnswerSeconds: (config.teams?.roomAnswerMs ?? ROOM_ANSWER_MS).map(ms => Math.round(ms / 1000)), roomAnswerLastMinutes: Math.round(ROOM_ANSWER_LAST_MS / 60000) };
  const legal = legalPages(config, legalFacts);
  // German and English: `?lang=` decides (the link on the page), the language the browser asks for otherwise.
  // The imprint is built in (OPERATOR_ADDRESS, legal.ts) unless the operator has one elsewhere (OPERATOR_IMPRINT): then /imprint leads there.
  for (const which of ['privacy', 'terms', 'imprint'] as const) {
    app.get(`/${which}`, async (req, reply) => {
      if (which === 'imprint' && config.operator.imprint) return reply.redirect(config.operator.imprint, 302);
      const lang = legalLanguage((req.query as Record<string, unknown>).lang, req.headers['accept-language']);
      return reply
        .header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; frame-ancestors 'self'")
        .header('Content-Language', lang).header('Vary', 'Accept-Language')
        // While Aya is read, the privacy page says so, naming the organisations: written anew, they can change at any time.
        .type('text/html; charset=utf-8').send((aya.presenceSources().length ? legalPages(config, legalFacts, aya.presenceSources()) : legal)[lang][which]);
    });
  }
  // Numbers about the office are for whoever runs it: the route answers to METRICS_TOKEN only
  // (`Authorization: Bearer <token>`), and without that setting it does not exist.
  const metricsKey = config.metricsToken ? createHash('sha256').update(config.metricsToken).digest() : null;
  app.get('/metrics', { logLevel: 'warn' }, async (req, reply) => {
    if (!metricsKey) return reply.code(404).send({ error: 'not found', code: 'not_found' });
    const given = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1] ?? '';
    if (!timingSafeEqual(createHash('sha256').update(given).digest(), metricsKey)) return reply.code(401).header('WWW-Authenticate', 'Bearer').send({ error: 'metrics token required', code: 'metrics_token_required' });
    const online = [...runtime.members()].filter(m => m.online).length;
    reply.type('text/plain').send([
      `vo_connections ${runtime.conns.size}`,
      `vo_members_online ${online}`,
      `vo_groups ${runtime.store.table('group').size}`,
      `vo_flush_ms_last ${runtime.stats.lastFlushMs.toFixed(3)}`,
      `vo_flush_ms_max ${runtime.stats.maxFlushMs.toFixed(3)}`,
      `vo_deltas_total ${runtime.stats.deltas}`,
      `vo_actions_total ${runtime.stats.actions}`,
    ].join('\n') + '\n');
  });

  app.get('/api/me', async (req, reply) => {
    const me = currentMember(req);
    if (!me) return notSignedIn(reply, methods());
    // Teams is offered to people who signed in with Microsoft. Everyone connects it for themselves.
    // `consent`: who decides, the organisation for everyone or each person for themselves.
    const teamsState = { available: !!teams && me.user.provider === 'entra', connected: !!teams && teams.isConnected(me.user.id), consent: config.teamsConsent };
    // The id of the app in Teams is the id of the app registration. It is in every app package, so no secret.
    const teamsApp = config.teamsApp ? { appId: config.entra!.clientId, entityId: TEAMS_ENTITY_ID } : null;
    // Teams notifications: whether this office sends any to this person at all, and whether they want them.
    const notifications = { available: !!notifier && runtime.switchOn('teamsNotifications') && me.user.provider === 'entra' && me.membership.role !== 'guest', enabled: me.user.notify !== 0 };
    // What the person set for themselves and the office keeps, so that it holds on every device.
    const settings = { tourSeen: me.user.tour_seen === 1, lang: me.user.lang === 'de' || me.user.lang === 'en' ? me.user.lang : null };
    // `name`: the name the office shows. `msName`: the one Microsoft gives; `chosenName`: whether the person chose `name` themselves.
    // `teamsUser`: who this is at Microsoft (object id and tenant), for the page inside Teams to see at once whether a
    // session it still holds is the one of the person Teams shows it to (net/session.ts), before Teams has handed over a token.
    const teamsUser = me.user.provider === 'entra' && me.user.subject ? { oid: me.user.subject, tid: me.user.tenant_id } : null;
    return { user: { name: shownName(me.user), email: me.user.email, msName: me.user.name, chosenName: !!me.user.display_name, teamsUser }, memberId: me.membership.id, role: me.membership.role, teams: teamsState, teamsChoice: choiceOf(me), teamsApp, meetingEvents: me.membership.role !== 'guest' && !!teams?.events?.working && runtime.switchOn('meetingDisplay'), notifications, settings, ...methods() };
  });

  // ---- sign-in ------------------------------------------------------------------------------

  if (config.devLogin) {
    app.post('/api/auth/dev', async (req, reply) => {
      if (signInLimited(req, reply)) return;
      const name = String((req.body as any)?.name ?? '').trim().slice(0, 60);
      if (!name) { signInFailed(req); return reply.code(400).send({ error: 'name required', code: 'name_required' }); }
      // An address may come along (the browser tests use it to stand for someone of Aya): the development login only, never in production.
      const given = String((req.body as any)?.email ?? '').trim().toLowerCase().slice(0, 200);
      const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(given) ? given : '';
      if (blockedOut(req, { provider: 'dev', tenantId: '', subject: name.toLowerCase() }, 'dev')) return reply.code(403).send(BLOCKED);
      signIn(req, reply, { provider: 'dev', tenantId: '', subject: name.toLowerCase(), email, name }, 'dev');
      return { ok: true };
    });
  }

  if (demo && config.demo) {
    // "Try the demo": a name and an outfit, and the visitor is in. Refusals carry a code: bad_outfit, bad_name,
    // name_blocked, name_taken, demo_full, address_full, rate_limited (with `retryAfter`, in seconds).
    // Only visits that begin count against the limits of sign-ups: DEMO_SIGNUPS_PER_HOUR per address (behind the
    // proxies TRUST_PROXY names, the client's address; an IPv6 address by its /48, `demoAddressKey`, since whoever has
    // one /64 usually has a whole /48 to choose from), and DEMO_SIGNUPS_PER_MINUTE of everyone together, against many
    // addresses at once. A request a limit refuses is never counted, so trying again does not push the wait further
    // out: a whole company may sit behind one address. A refused name counts as a failed sign-in, per address as the
    // demo counts it (RATE_LIMITS signIn a minute), so whoever hammers the form is still stopped.
    // A browser that comes back with the session of a visit still there goes on with that visit (`rejoin`): no new
    // account and no new session, nothing spent of the address, DEMO_REJOINS_PER_HOUR times an hour per visit.
    const signups = new RateLimiter(3600000), allSignups = new RateLimiter(60000), rejoins = new RateLimiter(3600000);
    const demoOptions = config.demo;
    const refusedJoin = (reply: FastifyReply, failKey: string, code: JoinRefusal) => {
      // Full is a limit, not a mistake: not counted. A name the office refuses is.
      if (code !== 'demo_full' && code !== 'address_full') limiter.take(failKey, rates.signIn);
      const status = code === 'demo_full' ? 503 : code === 'address_full' ? 429 : code === 'name_taken' ? 409 : 400;
      return reply.code(status).send({ error: 'not let in', code: code, ...(code === 'demo_full' ? { max: demoOptions.maxVisitors } : code === 'address_full' ? { max: demoOptions.perAddress } : {}) });
    };
    app.post('/api/demo/join', { bodyLimit: 4096 }, async (req, reply) => {
      const ip = ipOf(req.raw), key = demoAddressKey(ip), failKey = `signin:demo:ip:${key}`;
      const failed = limiter.blocked(failKey, rates.signIn);
      if (failed) return tooMany(reply, failed);
      const me = currentMember(req);
      const returning = me && me.user.provider === DEMO_PROVIDER ? me.membership.id : '';
      const rejoinKey = `demo:rejoin:${returning}`;
      const wait = returning
        ? rejoins.blocked(rejoinKey, DEMO_REJOINS_PER_HOUR)
        : signups.blocked(`demo:ip:${key}`, demoOptions.signupsPerHour) || allSignups.blocked('demo:all', demoOptions.signupsPerMinute);
      if (wait) return tooMany(reply, wait);
      const body = (req.body ?? {}) as { name?: unknown; outfit?: unknown };
      const outfit = readOutfit(body.outfit);
      if (!outfit) { limiter.take(failKey, rates.signIn); return reply.code(400).send({ error: 'outfit required', code: 'bad_outfit' }); }
      try {
        if (returning) {
          const back = demo.visitors.rejoin(returning, body.name, outfit);
          if (typeof back === 'object') {
            rejoins.take(rejoinKey, DEMO_REJOINS_PER_HOUR);
            logAudit('signin', { method: 'demo', userId: back.userId, memberId: back.memberId, ip: shortAddress(ip), forwarded: from(req).forwarded, returning: true });
            return { ok: true, memberId: back.memberId };
          }
          if (back !== 'gone') return refusedJoin(reply, failKey, back);
          // The visit ended in the meantime: this is a sign-up like any other, and the limits of sign-ups hold.
          const again = signups.blocked(`demo:ip:${key}`, demoOptions.signupsPerHour) || allSignups.blocked('demo:all', demoOptions.signupsPerMinute);
          if (again) return tooMany(reply, again);
        }
        const joined = demo.visitors.join(body.name, outfit, key);
        if (typeof joined === 'string') return refusedJoin(reply, failKey, joined);
        signups.take(`demo:ip:${key}`, demoOptions.signupsPerHour);
        allSignups.take('demo:all', demoOptions.signupsPerMinute);
        setSession(req, reply, joined.userId, demoOptions.sessionMs);
        // Strangers sign in here: the line says roughly where from (a /24 or /48), not the address itself.
        logAudit('signin', { method: 'demo', userId: joined.userId, memberId: joined.memberId, ip: shortAddress(ip), forwarded: from(req).forwarded });
        return { ok: true, memberId: joined.memberId };
      } catch (err) {
        if (!isDbError(err)) throw err;
        return reply.code(503).header('Retry-After', 2).send({ code: 'not_saved', retryAfter: 2 });
      }
    });
  }

  // Inside Teams: the page gets a token for the signed-in Teams user and trades it for a session.
  /** Checks a Teams token. Answers and returns null when it is refused. */
  const teamsIdentity = async (req: FastifyRequest, reply: FastifyReply, status: 400 | 401): Promise<{ who: Identity; token: string } | null> => {
    const token = String((req.body as any)?.token ?? '');
    if (!token || token.length > 8192) { signInFailed(req); reply.code(400).send({ error: 'token missing', code: 'token_rejected' }); return null; }
    try { return { who: await entra!.verifyTeamsToken(token), token }; } catch (err) {
      if (!(err instanceof SignInError)) {
        // Not checked is not refused: Microsoft's keys could not be fetched, or something broke
        // here. Nobody tried anything, so nothing is counted, and the answer says "later", not
        // "no": the page keeps the session it has and asks again.
        const wait = err instanceof SignInUnavailable ? err.retryAfter : 5;
        app.log.error({ audit: 'signin.unavailable', method: 'teams', reason: String((err as Error)?.message ?? err).slice(0, 200), ...from(req) }, 'audit');
        reply.code(503).header('Retry-After', wait).send({ error: 'sign-in is not possible at the moment, trying again shortly', code: 'signin_unavailable', retryAfter: wait });
        return null;
      }
      // A token of the tenant that lacks the `acct` claim was signed by Microsoft: nobody is
      // guessing, the app registration is behind. It is written down, but not counted against the address.
      if (err.code === ACCT_MISSING) logAudit('signin.refused', { method: 'teams', reason: (err.message + err.forLog).slice(0, 300), ...from(req) });
      else refused(req, 'teams', err.message + err.forLog);
      reply.code(status).send({ error: err.message, code: err.code });
      return null;
    }
  };

  app.post('/api/auth/teams', async (req, reply) => {
    if (!entra || !config.teamsApp) return reply.code(404).send({ error: 'the Teams app is not enabled on this server', code: 'teams_app_disabled' });
    if (signInLimited(req, reply)) return;
    const checked = await teamsIdentity(req, reply, 401);
    if (!checked) return;
    // Trades that succeed are not counted per address (see above), but each one writes a session.
    // So they are counted per person: a page trades once an hour, a replayed token many times a second.
    const wait = limiter.take(`teamstrade:user:${checked.who.tenantId}:${checked.who.subject}`, rates.teamsTrade);
    if (wait) return tooMany(reply, wait);
    // Teams vouches for who it is, not for whether they are welcome: a blocked account gets no session.
    if (blockedOut(req, checked.who, 'teams')) return reply.code(403).send(BLOCKED);
    const { user, membership } = provision(db, config, checked.who);
    runtime.ensureMember(membership.id);
    // The token says who sits in front of Teams now, and it wins. A session this request still
    // carries for someone else (a colleague used this Teams before, or the account was switched)
    // ends here, on the server too. Otherwise the page would go on as the other person.
    for (const [name, kind] of [[SESSION_COOKIE, 'web'], [EMBEDDED_COOKIE, 'embedded']] as const) {
      const other = db.sessionUser(req.cookies[name], kind);
      if (!other || other.id === user.id) continue;
      db.deleteSession(req.cookies[name]!);
      if (kind === 'web') reply.clearCookie(SESSION_COOKIE, { path: '/' });
    }
    const key = bearerOf(req), keyUser = key ? db.sessionUser(key, 'bearer') : undefined;
    if (key && keyUser && keyUser.id !== user.id) db.deleteSession(key);
    // The session goes out twice. As a cookie, for the clients that keep one: a page that is loaded
    // again is still signed in. And in the answer, for the clients that do not: the page keeps that
    // key in memory, sends it as `Authorization: Bearer`, and trades a fresh Teams token for a new
    // one when it runs out. A cookie that already came back for this person is left as it is.
    // Neither piles up: of each kind a person keeps a handful of sessions, the oldest go (db.ts, MAX_SESSIONS).
    if (db.sessionUser(req.cookies[EMBEDDED_COOKIE], 'embedded')?.id !== user.id) setEmbeddedSession(reply, user.id);
    const session = { token: db.createSession(user.id, BEARER_SESSION_MS, 'bearer'), expiresIn: BEARER_SESSION_MS / 1000 };
    logAudit('signin', { method: 'teams', userId: user.id, memberId: membership.id, ...(checked.who.acctMissing ? { acct: 'missing' } : {}), ...from(req) });
    // Where each person decides for themselves, signing in connects nobody to Teams: that is asked
    // for with POST /api/teams/connect-embedded, and only a connection the person asked for and
    // lost is taken up again. Where the organisation decided for everyone, whoever is not
    // connected is connected now, on behalf of them. Either way the answer does not wait for
    // Microsoft: it says what is known now, and the page hears the rest (`teams` event).
    if (organisation) teams?.autoConnect(user, checked.token); else teams?.reconnect(user, checked.token);
    return { ok: true, memberId: membership.id, teamsConnected: !!teams && teams.isConnected(user.id), teamsChoice: choiceOf({ user, membership }), session };
  });

  app.get('/api/auth/start', async (req, reply) => {
    if (!entra) return reply.code(404).send({ error: 'single sign-on is not configured', code: 'sso_not_configured' });
    // Not limited: starting a sign-in tries nothing. What comes back from Microsoft is counted, when it fails.
    const q = req.query as Record<string, string>;
    // The desktop app starts with the hash of its secret (PKCE between app and office, RFC 8252, main.cjs): S256, base64url.
    const challenge = q.desktop === '1' ? String(q.challenge ?? '') : '';
    // A desktop app from before PKCE opened this in the browser: the office page there says to update the app.
    if (q.desktop === '1' && !/^[\w-]{43}$/.test(challenge)) return reply.redirect(`${config.publicUrl}/?signin=${encodeURIComponent('the desktop app has to be updated')}&code=desktop_outdated`);
    const flow = await entra.start(q.silent === '1');
    reply.setCookie(FLOW_COOKIE, JSON.stringify({ state: flow.state, nonce: flow.nonce, verifier: flow.verifier, desktop: q.desktop === '1', ...(challenge ? { challenge } : {}) }),
      { ...cookieOptions, maxAge: 600, signed: true });
    return reply.redirect(flow.url);
  });

  app.get('/api/auth/callback', async (req, reply) => {
    if (!entra) return reply.code(404).send({ error: 'single sign-on is not configured', code: 'sso_not_configured' });
    if (signInLimited(req, reply)) return;
    const raw = req.cookies[FLOW_COOKIE];
    const unsigned = raw ? req.unsignCookie(raw) : null;
    reply.clearCookie(FLOW_COOKIE, { path: '/' });
    if (!unsigned?.valid || !unsigned.value) { refused(req, 'entra', 'no sign-in was started in this browser, or it expired'); return reply.code(400).send({ error: 'sign-in expired, start again', code: 'signin_expired' }); }
    const saved = JSON.parse(unsigned.value);
    const q = req.query as Record<string, string>;
    // A silent renewal that needs interaction falls back to the normal sign-in page.
    if (q.error === 'login_required' || q.error === 'interaction_required') return reply.redirect(`${config.publicUrl}/?signin=required&code=signin_required`);
    try {
      const who = await entra.finish(new URL(req.url, config.publicUrl), saved);
      if (blockedOut(req, who, 'entra')) return reply.redirect(`${config.publicUrl}/?signin=blocked&code=blocked`);
      const { user, membership, session } = signIn(req, reply, who, saved.desktop ? 'entra, for the desktop app' : 'entra');
      if (saved.desktop) {
        const code = newId(24);
        desktopCodes.set(code, { userId: user.id, expires: Date.now() + 120000, challenge: saved.challenge });
        // The browser only carried the sign-in: its session is not kept, here or on the server.
        db.deleteSession(session);
        reply.clearCookie(SESSION_COOKIE, { path: '/' });
        return reply.redirect(`${config.desktopScheme}://auth?code=${code}`);
      }
      // Where the organisation decided about Teams for everyone, the sign-in goes on to connect
      // Teams, without a question: one more trip to Microsoft that shows nothing (`prompt=none`),
      // because the tenant has consented. As a step of its own, so that a tenant that has not
      // consented after all still signs people in: that step then fails, and they are in.
      if (teams?.wantsSilentConnect(user) && membership.role !== 'guest') {
        const key = newId(24);
        silentKeys.set(key, { userId: user.id, expires: Date.now() + 120000 });
        return reply.redirect(`${config.publicUrl}/api/teams/connect?silent=1&key=${key}`);
      }
      return reply.redirect(`${config.publicUrl}/`);
    } catch (err) {
      if (!(err instanceof SignInError)) throw err;
      // An ID token without the `acct` claim: the app registration is behind, as for a Teams token
      // (see `teamsIdentity`). Written down with what to do about it, not counted against the address.
      if (err.code === ACCT_MISSING) logAudit('signin.refused', { method: 'entra', reason: (err.message + err.forLog).slice(0, 300), ...from(req) });
      else refused(req, 'entra', err.message + err.forLog);
      // `code` is what the page chooses its words by. `signin` still carries the English sentence for pages from before.
      return reply.redirect(`${config.publicUrl}/?signin=${encodeURIComponent(err.message)}&code=${encodeURIComponent(err.code)}`);
    }
  });

  app.post('/api/auth/desktop-exchange', async (req, reply) => {
    if (signInLimited(req, reply)) return;
    const code = String((req.body as any)?.code ?? ''), verifier = String((req.body as any)?.verifier ?? '');
    const entry = desktopCodes.get(code);
    desktopCodes.delete(code);
    if (!entry || entry.expires < Date.now()) { refused(req, 'desktop', 'code unknown or expired'); return reply.code(400).send({ error: 'code expired', code: 'code_expired' }); }
    // Only with the secret whose hash the sign-in started with: a code caught on its way to the app is worth nothing.
    if (!entry.challenge || !pkceMatches(verifier, entry.challenge)) { refused(req, 'desktop', 'the secret of the desktop app did not match'); return reply.code(400).send({ error: 'code expired', code: 'code_expired' }); }
    // Blocked in the two minutes between the sign-in in the browser and this exchange.
    const account = db.getUser(entry.userId);
    if (!account || blockedOut(req, { provider: account.provider, tenantId: account.tenant_id, subject: account.subject, email: account.email }, 'desktop')) return reply.code(403).send(BLOCKED);
    setSession(req, reply, entry.userId);
    logAudit('signin', { method: 'desktop', userId: entry.userId, ip: ipOf(req.raw) });
    return { ok: true };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    // A key in the header that names nobody (it ran out) is nobody everywhere else. Here the cookies
    // are asked as well, or signing out with a stale key would leave the person's other sessions alive.
    const user = currentUser(req) ?? db.sessionUser(req.cookies[SESSION_COOKIE], 'web') ?? db.sessionUser(req.cookies[EMBEDDED_COOKIE], 'embedded');
    // Every session the request shows ends: the key in the header and both cookies.
    for (const token of [bearerOf(req), req.cookies[SESSION_COOKIE], req.cookies[EMBEDDED_COOKIE]]) if (token) db.deleteSession(token);
    if (user) {
      // And every other session of that person: the browser, the tab in Teams, the desktop app.
      // Signing out means out everywhere. The state socket goes with them, and tickets for a new
      // one that were handed out a moment ago are void.
      db.deleteSessionsOfUser(user.id);
      const memberId = db.membershipOfUser(user.id)?.id;
      if (memberId) {
        voidSocketTokens(memberId);
        // A visitor of the demo who signs out is gone, with everything kept of them: nothing of a visit outlives it.
        if (demo && user.provider === DEMO_PROVIDER) demo.visitors.remove(memberId);
        else runtime.signOut(memberId);
      }
      logAudit('signout', { userId: user.id });
    }
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    reply.clearCookie(EMBEDDED_COOKIE, { path: '/', ...(secure ? { secure, sameSite: 'none' as const, partitioned: true } : {}) });
    return { ok: true };
  });

  // ---- Microsoft Teams ----------------------------------------------------------------------

  const teamsUser = (req: FastifyRequest, reply: FastifyReply) => {
    const me = currentMember(req);
    if (teams && !me) { notSignedIn(reply); return null; }
    if (!teams || !me || me.user.provider !== 'entra') { reply.code(teams ? 403 : 404).send({ error: 'Microsoft Teams is not available', code: 'teams_unavailable' }); return null; }
    return me;
  };
  const teamsFailure = (reply: FastifyReply, err: unknown) => {
    if (err instanceof TeamsError) return reply.code(err.status).send({ error: err.message, code: err.code });
    throw err;
  };
  /** What a member says about connecting Teams is kept, and nothing connects them against it. */
  const choose = (me: NonNullable<ReturnType<typeof currentMember>>, choice: TeamsChoice) => { db.setTeamsChoice(me.user.id, choice); me.user.teams_choice = choice; };

  app.get('/api/teams/connect', async (req, reply) => {
    // `silent=1`: the step after a sign-in where the organisation decided for everyone. Microsoft shows nothing.
    const q = req.query as Record<string, string>;
    const silent = organisation && q.silent === '1';
    // Nobody asked for that step, and a browser is in the middle of a sign-in: whatever is in its
    // way, the person lands in the office, connected or not, and never on an answer made for a page.
    const home = () => reply.redirect(`${config.publicUrl}/`);
    // Another site must not send someone off to connect Teams: the step after a sign-in shows the one-time key the
    // sign-in gave it, everything else has to come from a page of the office (inside the Teams tab too, which is ours).
    if (silent) {
      const key = silentKeys.get(String(q.key ?? ''));
      silentKeys.delete(String(q.key ?? ''));
      const who = currentMember(req);
      if (!key || key.expires < Date.now() || !who || key.userId !== who.user.id) return home();
    } else if (!ownNavigation(req)) return reply.code(403).send({ error: 'request from another site', code: 'cross_site' });
    if (silent && (!teams || currentMember(req)?.user.provider !== 'entra')) return home();
    const me = teamsUser(req, reply);
    if (!me) return;
    let flow: Awaited<ReturnType<Teams['connectUrl']>>;
    try { flow = await teams!.connectUrl(me.user, silent); } catch (err) {
      if (!silent) throw err;
      teams!.connectFailed(me.user.id, 'connect_failed');
      return home();
    }
    reply.setCookie(TEAMS_COOKIE, JSON.stringify({ state: flow.state, nonce: flow.nonce, verifier: flow.verifier, silent }), { ...cookieOptions, maxAge: 600, signed: true });
    return reply.redirect(flow.url);
  });

  app.get('/api/teams/callback', async (req, reply) => {
    const me = teamsUser(req, reply);
    if (!me) return;
    const raw = req.cookies[TEAMS_COOKIE];
    const unsigned = raw ? req.unsignCookie(raw) : null;
    reply.clearCookie(TEAMS_COOKIE, { path: '/' });
    // `code` is what the page chooses its words by. `teams` still carries the English sentence for pages from before.
    const back = (result: string, code: string) => reply.redirect(`${config.publicUrl}/?teams=${encodeURIComponent(result)}&code=${encodeURIComponent(code)}`);
    if (!unsigned?.valid || !unsigned.value) return back('The request expired, try again', 'request_expired');
    const q = req.query as Record<string, string>;
    const saved = JSON.parse(unsigned.value) as { state: string; nonce: string; verifier: string; silent?: boolean };
    // Nobody asked for the silent step, so nobody is told how it ended: the person is in the office,
    // connected or not. Why not is in the log of the server (`teams.connect.failed`) and, for the owners, in the list of members.
    const quietly = (why: string) => { teams!.connectFailed(me.user.id, why); return reply.redirect(`${config.publicUrl}/`); };
    if (q.error) {
      const consent = ['access_denied', 'consent_required', 'interaction_required', 'login_required'].includes(q.error);
      if (saved.silent) return quietly(consent ? 'consent_required' : 'microsoft_error');
      return consent && q.error !== 'interaction_required' && q.error !== 'login_required' ? back('Access was not granted', 'access_denied') : back(`Microsoft answered: ${q.error}`, 'microsoft_error');
    }
    try {
      await teams!.finishConnect(new URL(req.url, config.publicUrl), saved, me.user);
      if (!organisation) choose(me, 'on');
      // The silent step belongs to the sign-in it follows, and is written where sign-ins are: in the log only.
      (saved.silent ? logAudit : audit)('teams.connect', { userId: me.user.id, memberId: me.membership.id, why: saved.silent ? 'for everyone, as the organisation decided, at sign-in' : 'asked for in the settings' });
      void teams!.poll();
      return saved.silent ? reply.redirect(`${config.publicUrl}/`) : back('connected', 'connected');
    } catch (err) {
      if (err instanceof TeamsError) return saved.silent ? quietly(err.code) : back(err.message, err.code);
      throw err;
    }
  });

  app.post('/api/teams/disconnect', async (req, reply) => {
    const me = teamsUser(req, reply);
    if (!me) return;
    if (organisation) return organisationDecides(reply);
    // The no is written first: nothing that runs at the same moment may connect them again.
    choose(me, 'off');
    await teams!.disconnect(me.user, me.membership.id);
    audit('teams.disconnect', { userId: me.user.id, memberId: me.membership.id, why: 'asked for in the settings' });
    return { ok: true };
  });

  // Inside Teams there is no trip to Microsoft: the page asks, the member says yes with a button,
  // and the page sends a fresh Teams token here. It is checked like the one for signing in, has to
  // name the person who is signed in, and is then exchanged on behalf of them.
  app.post('/api/teams/connect-embedded', async (req, reply) => {
    const me = teamsUser(req, reply);
    if (!me) return;
    if (!config.teamsApp) return reply.code(404).send({ error: 'the Teams app is not enabled on this server', code: 'teams_app_disabled' });
    if (signInLimited(req, reply) || limited(req, reply, 'teamsconnect', rates.teamsConnect, me.membership.id)) return;
    // 400 and not 401 for a refused token: 401 means "your session ended" everywhere else.
    const checked = await teamsIdentity(req, reply, 400);
    if (!checked) return;
    if (checked.who.subject !== me.user.subject || checked.who.tenantId !== me.user.tenant_id) {
      refused(req, 'teams', 'the token to connect Teams names someone else than the session');
      return reply.code(400).send({ error: 'that is a different Microsoft account', code: 'different_account' });
    }
    const result = await teams!.connectOnBehalf(me.user, checked.token);
    if (result === 'consent_required') return reply.code(409).send({ error: 'Your organisation has not agreed to the Teams permissions of the office yet, or Microsoft wants you to sign in again.', code: result });
    if (result !== 'connected') return reply.code(502).send({ error: 'Microsoft Teams could not be connected', code: result });
    if (!organisation) choose(me, 'on');
    void teams!.poll();
    return { connected: true };
  });

  // "No, thanks" to the question whether to connect Teams. It is not asked again, and nothing connects by itself.
  app.post('/api/teams/decline', async (req, reply) => {
    const me = teamsUser(req, reply);
    if (!me) return;
    if (organisation) return organisationDecides(reply);
    choose(me, 'off');
    if (teams!.isConnected(me.user.id)) {
      await teams!.disconnect(me.user, me.membership.id);
      audit('teams.disconnect', { userId: me.user.id, memberId: me.membership.id, why: 'declined' });
    }
    return { choice: 'off' };
  });

  app.get('/api/teams/status', async (req, reply) => {
    const me = teamsUser(req, reply);
    if (!me) return;
    return { connected: teams!.isConnected(me.user.id), choice: choiceOf(me), presence: teams!.lastPresence(me.user.id), lastWrite: teams!.lastWrite(me.user.id), setByOffice: teams!.lastApplied(me.membership.id) };
  });

  app.get('/api/teams/calendar', async (req, reply) => {
    const me = teamsUser(req, reply);
    if (!me) return;
    const q = req.query as Record<string, string>;
    const from = new Date(q.from), to = new Date(q.to);
    // One day, as the browser sees it. Never more than two.
    if (isNaN(+from) || isNaN(+to) || +to <= +from || +to - +from > 2 * 86400000) return reply.code(400).send({ error: 'from and to must span a day', code: 'bad_request' });
    try { return { events: await teams!.calendar(me.user, from, to) }; } catch (err) { return teamsFailure(reply, err); }
  });

  // A meeting is created at Microsoft in the name of whoever asks. The link is not written anywhere but to the people it is for.
  // That someone opened a meeting to talk says when they were here and talking: the log only, not the record owners read.
  const meetingCreated = (memberId: string, where: string) => {
    logAudit('meeting.create', { memberId, where });
  };
  const meetingLimited = (req: FastifyRequest, reply: FastifyReply, memberId: string) => limited(req, reply, 'meeting', rates.meeting, memberId);

  // The Teams meeting for where the member stands: the room's, or the one of the group they stand
  // in. Open to everyone in the office, guests included: once someone who connected Teams has
  // started a meeting, the others who stand there get the same link. `/api/teams/zone` is the
  // older name of the same thing, from when only marked rooms had a meeting.
  for (const path of ['/api/teams/meeting', '/api/teams/zone']) {
    app.post(path, async (req, reply) => {
      const me = currentMember(req);
      if (teams && !me) return notSignedIn(reply);
      if (!teams || !me) return reply.code(404).send({ error: 'Microsoft Teams is not available', code: 'teams_unavailable' });
      // Someone who has not been let in yet is not in the office.
      if (!me.membership.admitted) return reply.code(403).send({ error: 'You have not been let in yet.', code: 'not_admitted' });
      if (!runtime.switchOn('teamsMeetings')) return teamsFailure(reply, SWITCHED_OFF());
      if (meetingLimited(req, reply, me.membership.id)) return;
      // `opened`: the page opened a link it was handed before and says so now (net/prepare.ts). It
      // counts only for the place and the link it names: see teams.ts, `meeting`.
      const body = req.body as { opened?: { key?: unknown; url?: unknown } } | undefined;
      const opened = body?.opened && typeof body.opened.key === 'string' && typeof body.opened.url === 'string' ? { key: body.opened.key, url: body.opened.url } : undefined;
      try {
        const { name, ...r } = await teams.meeting(me.user, me.membership.id, { opened });
        if (r.created) meetingCreated(me.membership.id, r.scope === 'room' ? `room ${name}` : 'conversation');
        return r.scope === 'room' ? { ...r, zone: name } : r;
      } catch (err) { return teamsFailure(reply, err); }
    });
  }

  // The same meeting, asked for ahead by the page while the member stands still with someone, so
  // that the link is at hand when they press the button (teams.ts, `meeting` with `prepare`).
  // Nothing anyone else sees changes, and nothing is written to any log: that is for the press.
  // Only ever a wish: whatever stands in the way is answered with 200 and `url: null`, and
  // the page then asks as it always did when the button is pressed. Members only. Counted on a
  // limit of its own, as large as that of the button, so that preparing never makes a press wait,
  // and refused while the button's own limit is used up.
  app.post('/api/teams/meeting/prepare', async (req, reply) => {
    const me = currentMember(req);
    if (teams && !me) return notSignedIn(reply);
    const none = (code: string) => ({ url: null, code });
    if (!teams || !me) return none('teams_unavailable');
    if (!me.membership.admitted) return none('not_admitted');
    if (me.membership.role === 'guest') return none('guest');
    if (!runtime.switchOn('teamsMeetings')) return none('switched_off');
    // A prepared meeting nobody opens is deleted at Microsoft only once Microsoft's reports say it
    // is empty. Without those reports it would stay there for good: so nothing is prepared then.
    if (!teams.events?.working || !teams.events.subscribing || !runtime.switchOn('meetingDisplay')) return none('no_events');
    if (limiter.blocked(`meeting:member:${me.membership.id}`, rates.meeting) || limiter.take(`meetingprep:member:${me.membership.id}`, rates.meeting)) return none('rate_limited');
    try {
      const { name, created: _, ...r } = await teams.meeting(me.user, me.membership.id, { prepare: true });
      return r.scope === 'room' ? { ...r, zone: name } : r;
    } catch (err) {
      if (err instanceof TeamsError) return none(err.code);
      throw err;
    }
  });

  // The link of a meeting the member is in, to go back to it in Teams after walking out of its room
  // (teams.ts, `rejoinUrl`): only one the office knows them to be in, or a meeting of a calendar
  // they are invited to. Members only, on the limit of the button. Nothing is logged: it opens nothing.
  app.post('/api/teams/meeting/rejoin', async (req, reply) => {
    const me = currentMember(req);
    if (teams && !me) return notSignedIn(reply);
    if (!teams || !me) return reply.code(404).send({ error: 'Microsoft Teams is not available', code: 'teams_unavailable' });
    if (me.membership.role === 'guest' || !me.membership.admitted) return reply.code(403).send({ error: 'not allowed', code: 'not_allowed' });
    const meeting = (req.body as { meeting?: unknown } | undefined)?.meeting;
    if (typeof meeting !== 'string' || meeting.length > 80 || !/^(room:\d+|cal:[0-9a-f]{16})$/.test(meeting)) return reply.code(400).send({ error: 'which meeting?', code: 'bad_request' });
    if (meetingLimited(req, reply, me.membership.id)) return;
    try { return { url: teams.rejoinUrl(me.membership.id, meeting) }; } catch (err) { return teamsFailure(reply, err); }
  });

  // An owner can throw a room's meeting link away: when it got into the wrong hands, or the meeting
  // behind it is one nobody wants to land in any more. The next person who asks opens a new meeting.
  app.post('/api/teams/zone/reset', async (req, reply) => {
    const me = currentMember(req);
    if (teams && !me) return notSignedIn(reply);
    if (!teams || !me) return reply.code(404).send({ error: 'Microsoft Teams is not available', code: 'teams_unavailable' });
    if (me.membership.role !== 'owner') return reply.code(403).send({ error: 'not allowed', code: 'not_allowed' });
    const areaId = Number((req.body as any)?.areaId);
    if (!Number.isInteger(areaId) || !runtime.hasArea(areaId)) return reply.code(400).send({ error: 'no such room', code: 'no_such_room' });
    const cleared = teams.clearRoomLink(areaId);
    audit('meeting.reset', { memberId: me.membership.id, areaId, cleared }, `room ${areaId}`);
    return { ok: true, cleared };
  });

  // ---- guests -------------------------------------------------------------------------------

  app.post('/api/invites', async (req, reply) => {
    const me = currentMember(req);
    if (!me || !can(me.membership.role, 'admin.guests')) return reply.code(403).send({ error: 'not allowed', code: 'not_allowed' });
    if (limited(req, reply, 'invite', rates.invite, me.membership.id)) return;
    const body = (req.body ?? {}) as { hours?: number; maxUses?: number };
    const hours = Math.min(Math.max(Number(body.hours) || 24, 1), 24 * 7);
    const maxUses = Math.min(Math.max(Number(body.maxUses) || 1, 1), 20);
    const token = db.createInvite(me.membership.id, hours, maxUses);
    const made = db.invites().find(i => i.created_by === me.membership.id);
    audit('invite.create', { memberId: me.membership.id, hours, maxUses }, `${hours}h x${maxUses}`);
    // The link is shown this once: the office keeps a fingerprint of it only. `id` is what it is listed and revoked by.
    return { url: `${config.publicUrl}/?invite=${token}`, id: made?.id ?? null, expiresAt: made?.expires_at ?? Date.now() + hours * 3600000, maxUses };
  });

  const inviteOf = (i: ReturnType<Db['invites']>[number]) => ({ id: i.id, createdAt: i.created_at || null, expiresAt: i.expires_at, maxUses: i.max_uses, uses: i.uses, createdBy: i.created_by, createdByName: db.member(i.created_by)?.name ?? null });
  // The invitations that still work, for everyone who may invite. Without their links: those cannot be shown again.
  app.get('/api/invites', async (req, reply) => {
    const me = allowed(req, reply, m => can(m.membership.role, 'admin.guests'));
    if (!me) return;
    return { invites: db.invites().map(inviteOf) };
  });
  // Taking an invitation back: its link stops working. Whoever came in with it stays until someone sends them away.
  app.delete('/api/invites/:id', async (req, reply) => {
    const me = allowed(req, reply, m => can(m.membership.role, 'admin.guests'));
    if (!me) return;
    const id = Number((req.params as { id: string }).id);
    if (!Number.isInteger(id) || !db.revokeInvite(id)) return reply.code(404).send({ code: 'not_found' });
    audit('invite.revoke', { memberId: me.membership.id }, String(id));
    return { ok: true };
  });

  // Guests, for everyone who may let them in: who waits, who is inside.
  app.get('/api/guests', async (req, reply) => {
    const me = allowed(req, reply, m => can(m.membership.role, 'admin.guests'));
    if (!me) return;
    return { guests: [...runtime.members()].filter(m => m.role === 'guest').map(m => ({ id: m.id, name: m.name, waiting: m.waiting, online: m.online })) };
  });
  for (const [verb, path, act] of [
    ['POST', '/api/guests/:id/admit', (actor: string, id: string) => runtime.admitGuest(actor, id)],
    ['POST', '/api/guests/:id/deny', (actor: string, id: string) => runtime.removeGuest(actor, id, 'guest.deny')],
    ['DELETE', '/api/guests/:id', (actor: string, id: string) => runtime.removeGuest(actor, id, 'guest.remove')],
  ] as const) {
    app.route({ method: verb, url: path, handler: async (req, reply) => {
      const me = allowed(req, reply, m => can(m.membership.role, 'admin.guests'));
      if (!me) return;
      return done(reply, () => act(me.membership.id, String((req.params as { id: string }).id)));
    } });
  }

  app.post('/api/invites/accept', async (req, reply) => {
    if (limited(req, reply, 'guest', rates.guest)) return;
    const body = (req.body ?? {}) as { token?: string; name?: string };
    const name = String(body.name ?? '').trim().slice(0, 60);
    if (!name || !body.token) return reply.code(400).send({ error: 'name and invitation required', code: 'bad_request' });
    const inviter = db.useInvite(String(body.token));
    if (inviter === null) { refused(req, 'guest', 'invitation unknown, used up or expired'); return reply.code(403).send({ error: 'this invitation is no longer valid', code: 'invitation_invalid' }); }
    const { membership } = signIn(req, reply, { provider: 'guest', tenantId: '', subject: newId(12), email: '', name }, 'guest');
    // Whose guest this is: that member hears that they wait at the door, wherever they are (runtime.ts, `attach`).
    runtime.invitedBy.set(membership.id, inviter);
    return { ok: true };
  });

  // ---- people -------------------------------------------------------------------------------

  // The work address of a colleague, to write to them in Teams. Addresses are not part of what
  // the office shows of its members, so guests never have them. They are handed out one at a time,
  // to people of the same Microsoft tenant, about people of that tenant.
  app.get('/api/members/:id/contact', async (req, reply) => {
    const me = currentMember(req);
    if (!me) return notSignedIn(reply);
    if (me.user.provider !== 'entra' || me.membership.role === 'guest') return reply.code(403).send({ error: 'not allowed', code: 'not_allowed' });
    if (limited(req, reply, 'contact', rates.contact, me.membership.id)) return;
    const row = db.member(String((req.params as { id: string }).id));
    // A colleague who has a desk but never signed in is known from the seating file of the operator.
    const colleague = !!row && row.role !== 'guest' && (row.provider === 'seed' || (row.provider === 'entra' && row.tenant_id === me.user.tenant_id));
    if (!row || !colleague || !row.email) return reply.code(404).send({ error: 'no address known', code: 'no_address' });
    return { memberId: row.id, name: row.name, email: row.email };
  });

  // ---- what owners do -----------------------------------------------------------------------
  // The same rules as the actions on the state socket (runtime.ts), for a page that lists and
  // manages people without standing next to them. Owners only. Answers carry codes, no sentences.

  // Everyone with a place in the office, the blocked ones included: those are on no other list.
  app.get('/api/admin/members', async (req, reply) => {
    if (!allowed(req, reply, isOwner)) return;
    const now = Date.now();
    return { members: db.allMembers().filter(r => r.role !== 'guest').map(r => {
      const live = runtime.member(r.id);
      // `never`: a desk placeholder from the floor plan, someone of the directory who never came, or an account that has not opened the office yet.
      const connection = live?.online ? 'online' : !hasJoined(r) || !r.last_seen_at ? 'never' : 'offline';
      return {
        // `msName`: the name Microsoft gives, where it is not the one shown (`chosenName`: the member chose `name` themselves).
        id: r.id, name: r.name, msName: r.ms_name, chosenName: !!r.display_name, email: r.email, role: r.role, provider: r.provider, connection, status: live?.status ?? 'offline',
        // `joined`: has signed in at least once. `directory`: listed by the directory of the tenant at its last reading, or no longer ('gone').
        joined: hasJoined(r), directory: r.directory === 1 ? 'listed' : r.directory === 2 ? 'gone' : null,
        lastSeenAt: live?.online ? now : r.last_seen_at || null, blocked: r.block_id != null, blockId: r.block_id, deskId: r.desk_area_id,
        // `teamsProblem`: why the office could not connect them by itself (`consent_required`, ...), null when connected or never tried.
        teamsConnected: !!teams?.isConnected(r.user_id), teamsProblem: teams?.problemOf(r.user_id) ?? null, ownerByConfig: !!r.email && config.ownerEmails.includes(r.email.toLowerCase()),
      };
    }) };
  });

  app.post('/api/admin/members/:id/role', async (req, reply) => {
    const me = allowed(req, reply, isOwner);
    if (!me) return;
    return done(reply, () => runtime.setRole(me.membership.id, String((req.params as { id: string }).id), (req.body as any)?.role));
  });

  // Takes back the name a member chose for themselves: they are shown by the name Microsoft gives again.
  // That is all an owner can do with someone else's name; choosing one is for the person themselves.
  app.post('/api/admin/members/:id/name', async (req, reply) => {
    const me = allowed(req, reply, isOwner);
    if (!me) return;
    if ((req.body as any)?.name !== null) return reply.code(400).send({ code: 'bad_request' });
    return done(reply, () => runtime.rename(me.membership.id, String((req.params as { id: string }).id), null));
  });

  // The avatar import (docs/architecture, "Avatars like in Gather"): what is kept for people who are not members yet.
  app.get('/api/admin/avatars', async (req, reply) => {
    if (!allowed(req, reply, isOwner)) return;
    const kept = db.pendingAvatarCount();
    return { format: AVATAR_FORMAT, version: AVATAR_VERSION, maxPeople: AVATAR_MAX_PEOPLE, pending: kept.n, importedAt: kept.at };
  });
  // `{ file, dryRun? }`: the file as JSON (shared/avatars.ts). Refused as a whole for any problem in it,
  // 400 `bad_file` with the problems named. A dry run says what would happen and changes nothing.
  app.post('/api/admin/avatars', { bodyLimit: 2 * 1024 * 1024 }, async (req, reply) => {
    const me = allowed(req, reply, isOwner);
    if (!me) return;
    if (limited(req, reply, 'avatars', rates.avatars, me.membership.id)) return;
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (body.dryRun !== undefined && typeof body.dryRun !== 'boolean') return reply.code(400).send({ code: 'bad_request' });
    const parsed = parseAvatarImport(body.file);
    if (!parsed.ok) return reply.code(400).send({ code: 'bad_file', errors: parsed.errors });
    const dryRun = body.dryRun === true;
    let result: AvatarImportResult;
    try { result = importAvatars(db, parsed.people, dryRun, (id, outfit) => runtime.showOutfit(id, outfit)); } catch (err) {
      if (!isDbError(err)) throw err;
      return reply.code(503).header('Retry-After', 2).send({ code: 'not_saved', retryAfter: 2 });
    }
    // Counts only: who looks how is nobody's record to keep.
    if (!dryRun) audit('avatars.import', { memberId: me.membership.id, people: parsed.people.length, matched: result.matched, applied: result.applied, keptOwn: result.keptOwn, ambiguous: result.ambiguous.length, pending: result.pending.length });
    return { ok: true, dryRun, people: parsed.people.length, ...result, ignored: parsed.ignored };
  });
  // Forgets the looks kept for people who are not members yet. Outfits already given stay.
  app.delete('/api/admin/avatars', async (req, reply) => {
    const me = allowed(req, reply, isOwner);
    if (!me) return;
    const n = db.pendingAvatarCount().n;
    return done(reply, () => { db.setPendingAvatars([]); audit('avatars.clear', { memberId: me.membership.id, pending: n }); return null; });
  });

  // The directory of the tenant (directory.ts): what the last reading found, and a reading now.
  app.get('/api/admin/directory', async (req, reply) => {
    if (!allowed(req, reply, isOwner)) return;
    const leftOut = (db.sql.prepare('SELECT count(*) AS n FROM directory_left_out').get() as { n: number }).n;
    return { enabled: !!directory, everyHours: config.directory ? config.directory.everyMs / 3600000 : null, last: directory?.last() ?? null, leftOut };
  });
  app.post('/api/admin/directory', async (req, reply) => {
    const me = allowed(req, reply, isOwner);
    if (!me) return;
    if (!directory) return reply.code(409).send({ code: 'directory_off' });
    if (limited(req, reply, 'directory', rates.directory, me.membership.id)) return;
    return { ok: true, result: await directory.run(me.membership.id) };
  });
  // A Probelauf: what a reading would do now, with nothing changed and nothing written down.
  app.post('/api/admin/directory/try', async (req, reply) => {
    const me = allowed(req, reply, isOwner);
    if (!me) return;
    if (!directory) return reply.code(409).send({ code: 'directory_off' });
    if (limited(req, reply, 'directory', rates.directory, me.membership.id)) return;
    return { ok: true, result: await directory.tryOut() };
  });
  // Brings back, at the next reading, the people of the directory an owner removed or who left.
  app.delete('/api/admin/directory/left-out', async (req, reply) => {
    const me = allowed(req, reply, isOwner);
    if (!me) return;
    return done(reply, () => { const n = db.clearDirectoryLeftOut(); audit('directory.leftOut.clear', { memberId: me.membership.id, people: n }); return null; });
  });

  // Signs someone out everywhere and keeps them out, until an owner takes it back (runtime.ts, `blockMember`).
  app.post('/api/admin/members/:id/block', async (req, reply) => {
    const me = allowed(req, reply, isOwner);
    if (!me) return;
    // What is kept about them in memory goes with the block, here and on every other way to it: `runtime.onGone`.
    return done(reply, () => runtime.blockMember(me.membership.id, String((req.params as { id: string }).id)));
  });

  // Every block, also of accounts that were removed since: a block outlives the account, so that it holds when the person comes back.
  app.get('/api/admin/blocks', async (req, reply) => {
    if (!allowed(req, reply, isOwner)) return;
    return { blocks: db.blocks().map(b => ({ id: b.id, name: b.name, email: b.email, blockedAt: b.blocked_at, blockedBy: b.blocked_by, blockedByName: db.member(b.blocked_by)?.name ?? null, memberId: db.memberOfBlock(b)?.id ?? null })) };
  });
  app.delete('/api/admin/blocks/:id', async (req, reply) => {
    const me = allowed(req, reply, isOwner);
    if (!me) return;
    return done(reply, () => runtime.unblockMember(me.membership.id, Number((req.params as { id: string }).id)));
  });

  // Removes a member and what the office keeps of them. What that is: docs/architecture, "Removing a member".
  app.delete('/api/admin/members/:id', async (req, reply) => {
    const me = allowed(req, reply, isOwner);
    if (!me) return;
    const id = String((req.params as { id: string }).id), row = db.member(id);
    if (row?.role === 'guest') return reply.code(409).send({ code: 'guest' });
    return done(reply, () => runtime.removeByOwner(me.membership.id, id));
  });

  // The record of who did what, newest first, a page at a time: `before` is the `next` of the page before.
  app.get('/api/admin/audit', async (req, reply) => {
    if (!allowed(req, reply, isOwner)) return;
    const q = req.query as Record<string, string>;
    const limit = Math.min(Math.max(Math.floor(Number(q.limit)) || 50, 1), 200);
    const before = q.before === undefined || q.before === '' ? null : Number(q.before);
    if (before !== null && (!Number.isInteger(before) || before < 1)) return reply.code(400).send({ code: 'bad_request' });
    const rows = db.auditPage(before, limit + 1), page = rows.slice(0, limit);
    const names = new Map<string, string | null>();
    const nameOf = (memberId: string) => { if (!names.has(memberId)) names.set(memberId, db.member(memberId)?.name ?? null); return names.get(memberId)!; };
    return {
      entries: page.map(r => {
        let detail: Record<string, unknown> = {};
        try { detail = r.detail ? JSON.parse(r.detail) : {}; } catch { /* written by an older version: shown without */ }
        // Whoever is gone from the office is still named by their id here, and by nothing else.
        return { id: r.id, at: r.at, action: r.action, actor: r.actor_id ? { memberId: r.actor_id, name: nameOf(r.actor_id) } : null, target: r.target, targetName: r.target.split(':').map(nameOf).find(Boolean) ?? null, detail };
      }),
      next: rows.length > limit ? page.at(-1)!.id : null, retentionDays: config.auditRetentionDays,
    };
  });

  // What owners switch on and off for the whole office: whether members may take a free desk
  // themselves, and what of Microsoft Teams the office uses. A change holds at once, for everyone.
  const switches = () => Object.fromEntries(OFFICE_SWITCHES.map(name => [name, runtime.switchOn(name)])) as Record<OfficeSwitch, boolean>;
  app.get('/api/admin/settings', async (req, reply) => {
    if (!allowed(req, reply, isOwner)) return;
    return switches();
  });
  app.post('/api/admin/settings', async (req, reply) => {
    const me = allowed(req, reply, isOwner);
    if (!me) return;
    // Any of the switches, and nothing else: a body that names none, or one with a value that is no yes or no, changes nothing.
    const body = (req.body ?? {}) as Record<string, unknown>;
    const given = OFFICE_SWITCHES.filter(name => body[name] !== undefined);
    if (!given.length || given.some(name => typeof body[name] !== 'boolean')) return reply.code(400).send({ code: 'bad_request' });
    let answer: Record<string, boolean> = {};
    return done(reply, () => { for (const name of given) runtime.setSwitch(me.membership.id, name, body[name] as boolean); Object.assign(answer, switches()); return null; }, answer);
  });

  // "Feierabend" (docs/architecture/08-presence-end-of-day.md): the evening threshold, office time. The two switches that go with it are above.
  app.get('/api/admin/feierabend', async (req, reply) => {
    if (!allowed(req, reply, isOwner)) return;
    return { from: runtime.store.get('space', 'main')!.feierabendFrom ?? FEIERABEND_FROM_DEFAULT };
  });
  app.post('/api/admin/feierabend', async (req, reply) => {
    const me = allowed(req, reply, isOwner);
    if (!me) return;
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (Object.keys(body).some(k => k !== 'from') || !isClockTime(body.from)) return reply.code(400).send({ code: 'bad_request' });
    const from = body.from;
    return done(reply, () => { runtime.setFeierabendFrom(me.membership.id, from); return null; }, { from });
  });

  // Where the office is and its pet (ambience.ts): the place the weather is read for, the time zone the light
  // goes by, the kind and the name of the pet. Whether they show are the switches above.
  app.get('/api/admin/ambience', async (req, reply) => {
    if (!allowed(req, reply, isOwner)) return;
    return ambience.settings();
  });
  app.post('/api/admin/ambience', async (req, reply) => {
    const me = allowed(req, reply, isOwner);
    if (!me) return;
    const change = readAmbience(req.body);
    if (!change) return reply.code(400).send({ code: 'bad_request' });
    let settings;
    try { settings = ambience.update(change); } catch (err) {
      if (!isDbError(err)) throw err;
      return reply.code(503).header('Retry-After', 2).send({ code: 'not_saved', retryAfter: 2 });
    }
    audit('ambience.update', { memberId: me.membership.id, fields: Object.keys(change).sort().join(',') });
    return { ok: true, ...settings };
  });

  // Which room of the floor plan is which room mailbox, and which rooms exist as real ones. A
  // linked room can be booked. Owners only: the addresses are nobody else's to see or to set.
  app.get('/api/admin/rooms', async (req, reply) => {
    if (!allowed(req, reply, isOwner)) return;
    return { rooms: rooms.list() };
  });
  app.post('/api/admin/rooms', async (req, reply) => {
    const me = allowed(req, reply, isOwner);
    if (!me) return;
    // `{ rooms: [{ areaId, mailbox?, real? }] }`, or the list itself.
    const body = req.body as any, list = Array.isArray(body) ? body : body?.rooms;
    let refusal: ReturnType<Rooms['update']>;
    try { refusal = rooms.update(me.membership.id, list); } catch (err) {
      if (!isDbError(err)) throw err;
      return reply.code(503).header('Retry-After', 2).send({ code: 'not_saved', retryAfter: 2 });
    }
    if (refusal) return reply.code(refusal === 'not_found' ? 404 : refusal === 'mailbox_in_use' ? 409 : 400).send({ code: refusal });
    return { ok: true, rooms: rooms.list() };
  });

  // Aya: where people work today, from one or more connections to Aya (one per organisation).
  // Owners only. A key goes in and never comes out: answers say whether one is kept, nothing more.
  app.get('/api/admin/aya', async (req, reply) => {
    if (!allowed(req, reply, isOwner)) return;
    return aya.view();
  });
  /** A change of a connection from a request body, or the code of what is wrong with it. */
  const ayaChange = (body: Record<string, unknown>): AyaConnectionChange | string => {
    const change: AyaConnectionChange = {};
    if (body.label !== undefined) { if (typeof body.label !== 'string' || body.label.trim().length > 60) return 'bad_request'; change.label = body.label.trim(); }
    if (body.enabled !== undefined) { if (typeof body.enabled !== 'boolean') return 'bad_request'; change.enabled = body.enabled; }
    if (body.baseUrl !== undefined) { const url = ayaAddress(body.baseUrl); if (!url) return 'bad_address'; change.baseUrl = url; }
    const idOf = (v: unknown): string | null => { const id = typeof v === 'string' ? v.trim() : null; return id !== null && /^[0-9a-z]{0,64}$/i.test(id) ? id.toLowerCase() : null; };
    if (body.peopleWorkspace !== undefined) { const id = idOf(body.peopleWorkspace); if (id === null) return 'bad_workspace'; change.peopleWorkspace = id; }
    if (body.orgId !== undefined) { const id = idOf(body.orgId); if (id === null) return 'bad_org'; change.orgId = id; }
    if (body.key !== undefined) {
      const key = body.key === null ? null : typeof body.key === 'string' ? body.key.trim() : undefined;
      if (key === undefined || (key !== null && (!key || key.length > 1000 || /\s/.test(key)))) return 'bad_key';
      change.key = key;
    }
    // `{ presence: { on?, workspace? } }`: each feature on or off, and the workspace that owns its list.
    if (body.features !== undefined) {
      const f = body.features as Record<string, any>;
      if (!f || typeof f !== 'object') return 'bad_request';
      const features: NonNullable<AyaConnectionChange['features']> = {};
      for (const [name, v] of Object.entries(f)) {
        if (!(AYA_FEATURES as readonly string[]).includes(name) || !v || typeof v !== 'object') return 'bad_request';
        const one: { on?: boolean; workspace?: string } = {};
        if (v.on !== undefined) { if (typeof v.on !== 'boolean') return 'bad_request'; one.on = v.on; }
        if (v.workspace !== undefined) { const id = idOf(v.workspace); if (id === null) return 'bad_workspace'; one.workspace = id; }
        features[name as keyof typeof features] = one;
      }
      change.features = features;
    }
    return change;
  };
  /** Writes a change and its line of the record in one step; 503 when the database did not take it. */
  const ayaWrite = (reply: FastifyReply, memberId: string, action: string, target: string, work: () => Record<string, unknown> | null): boolean => {
    try {
      db.tx(() => {
        const detail = work();
        // The record says what changed, never the key and never an address itself.
        if (detail) db.audit(memberId, action, target, JSON.stringify({ ...detail, ...('baseUrl' in detail ? { baseUrl: undefined, address: 'changed' } : {}) }));
      });
    } catch (err) {
      if (!isDbError(err)) throw err;
      reply.code(503).header('Retry-After', 2).send({ code: 'not_saved', retryAfter: 2 });
      return false;
    }
    logAudit(action, { memberId, target });
    aya.settingsChanged();
    return true;
  };
  /**
   * A connection that is switched on needs a key (kept, or given now; a new address drops a kept
   * one, see `update`), the workspace of its people, and the workspace of each feature that is on.
   */
  const ayaReady = (before: AyaConnection | null, change: AyaConnectionChange): boolean => {
    const enabled = change.enabled ?? before?.enabled ?? true;
    if (!enabled) return true;
    const addressChanges = !!before && change.baseUrl !== undefined && change.baseUrl !== before.baseUrl;
    const key = change.key !== undefined ? change.key !== null : addressChanges || !before ? false : aya.keySaved(before.id);
    const features = AYA_FEATURES.every(f => {
      const on = change.features?.[f]?.on ?? before?.features[f].on ?? f === 'presence';
      return !on || !!(change.features?.[f]?.workspace ?? before?.features[f].workspace);
    });
    return key && !!(change.peopleWorkspace ?? before?.peopleWorkspace) && features;
  };
  // The master switch.
  app.post('/api/admin/aya', async (req, reply) => {
    const me = allowed(req, reply, isOwner);
    if (!me) return;
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (typeof body.enabled !== 'boolean') return reply.code(400).send({ code: 'bad_request' });
    const on = body.enabled;
    if (!ayaWrite(reply, me.membership.id, 'aya.switch', on ? 'on' : 'off', () => (aya.setEnabled(on) ? { enabled: on } : null))) return;
    return { ok: true, ...aya.view() };
  });
  app.post('/api/admin/aya/connections', async (req, reply) => {
    const me = allowed(req, reply, isOwner);
    if (!me) return;
    const change = ayaChange((req.body ?? {}) as Record<string, unknown>);
    if (typeof change === 'string') return reply.code(400).send({ code: change });
    if (!change.label) return reply.code(400).send({ code: 'bad_request' });
    if (aya.connections().length >= AYA_MAX_CONNECTIONS) return reply.code(409).send({ code: 'too_many' });
    if (!ayaReady(null, change)) return reply.code(409).send({ code: 'aya_not_configured' });
    let id = '';
    if (!ayaWrite(reply, me.membership.id, 'aya.connection.add', '', () => { id = aya.add(change); return { connection: id, label: change.label ?? '', peopleWorkspace: change.peopleWorkspace ?? '', key: change.key ? 'saved' : 'none' }; })) return;
    return { ok: true, id, ...aya.view() };
  });
  app.patch('/api/admin/aya/connections/:id', async (req, reply) => {
    const me = allowed(req, reply, isOwner);
    if (!me) return;
    const id = (req.params as { id: string }).id, before = aya.connection(id);
    if (!before) return reply.code(404).send({ code: 'not_found' });
    const change = ayaChange((req.body ?? {}) as Record<string, unknown>);
    if (typeof change === 'string') return reply.code(400).send({ code: change });
    if (!Object.keys(change).length) return reply.code(400).send({ code: 'bad_request' });
    if (!ayaReady(before, change)) return reply.code(409).send({ code: 'aya_not_configured' });
    if (!ayaWrite(reply, me.membership.id, 'aya.connection.update', id, () => { const changed = aya.update(id, change); return changed && Object.keys(changed).length ? { connection: id, ...changed } : null; })) return;
    return { ok: true, ...aya.view() };
  });
  app.delete('/api/admin/aya/connections/:id', async (req, reply) => {
    const me = allowed(req, reply, isOwner);
    if (!me) return;
    const id = (req.params as { id: string }).id, before = aya.connection(id);
    if (!before) return reply.code(404).send({ code: 'not_found' });
    if (!ayaWrite(reply, me.membership.id, 'aya.connection.remove', id, () => (aya.remove(id) ? { connection: id, label: before.label } : null))) return;
    return { ok: true, ...aya.view() };
  });
  // "Test the connection": asks Aya now, with what is saved, and says what came of it in a code. Only while the master switch is on.
  app.post('/api/admin/aya/connections/:id/test', async (req, reply) => {
    if (!allowed(req, reply, isOwner)) return;
    const id = (req.params as { id: string }).id;
    if (!aya.connection(id)) return reply.code(404).send({ code: 'not_found' });
    // One test at a time for the whole office: each asks Aya several times.
    const wait = aya.testWait();
    if (wait) return reply.code(429).header('Retry-After', wait).send({ error: 'a connection was just tested', code: 'aya_test_wait', retryAfter: wait });
    // What the test found, as codes: not the HTTP status of what answered (it would tell what stands behind an address).
    const { status: _status, ...result } = await aya.test(id);
    return result;
  });

  // The busy office (busy.ts): its switches, and per connection to Aya the mapping of each feed. Owners only.
  app.get('/api/admin/busy', async (req, reply) => {
    if (!allowed(req, reply, isOwner)) return;
    return busy.view();
  });
  /** Writes a change of the busy office and its line of the record in one step; 503 when the database did not take it. */
  const busyWrite = (reply: FastifyReply, memberId: string, action: string, target: string, work: () => Record<string, unknown> | null): boolean => {
    try {
      db.tx(() => { const detail = work(); if (detail) db.audit(memberId, action, target, JSON.stringify(detail)); });
    } catch (err) {
      if (!isDbError(err)) throw err;
      reply.code(503).header('Retry-After', 2).send({ code: 'not_saved', retryAfter: 2 });
      return false;
    }
    logAudit(action, { memberId, target });
    busy.settingsChanged();
    return true;
  };
  // `{ gong?: boolean, pipeline?: boolean, … }`: the office-wide switches of the busy office.
  app.post('/api/admin/busy', async (req, reply) => {
    const me = allowed(req, reply, isOwner);
    if (!me) return;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const given = BUSY_FEATURES.filter(f => body[f] !== undefined);
    if (!given.length || given.some(f => typeof body[f] !== 'boolean')) return reply.code(400).send({ code: 'bad_request' });
    for (const f of given) if (!busyWrite(reply, me.membership.id, 'busy.switch', `${f}:${body[f] ? 'on' : 'off'}`, () => (busy.setSwitch(f, body[f] as boolean) ? { feature: f, on: body[f] } : null))) return;
    return { ok: true, ...busy.view() };
  });
  // The mapping of one feed of one connection: a preset, or the fields by hand (busy-feeds.ts, `readMapping`).
  app.patch('/api/admin/busy/connections/:id/feeds/:feed', async (req, reply) => {
    const me = allowed(req, reply, isOwner);
    if (!me) return;
    const { id, feed } = req.params as { id: string; feed: string };
    if (!(BUSY_FEEDS as readonly string[]).includes(feed)) return reply.code(404).send({ code: 'not_found' });
    if (!aya.connection(id)) return reply.code(404).send({ code: 'not_found' });
    let refused = '';
    if (!busyWrite(reply, me.membership.id, 'busy.feed.update', `${id}:${feed}`, () => {
      const r = busy.setMapping(id, feed as BusyFeed, req.body ?? {});
      if (typeof r === 'string') { refused = r; return null; }
      return Object.keys(r.changed).length ? { connection: id, feed, ...r.changed } : null;
    })) return;
    if (refused) return reply.code(refused === 'not_found' ? 404 : 400).send({ code: refused });
    return { ok: true, ...busy.view() };
  });
  // "Test mapping": reads one record as the mapping says (the saved one, or the one in the body). One test every 5 seconds for the office.
  app.post('/api/admin/busy/connections/:id/feeds/:feed/test', async (req, reply) => {
    if (!allowed(req, reply, isOwner)) return;
    const { id, feed } = req.params as { id: string; feed: string };
    if (!(BUSY_FEEDS as readonly string[]).includes(feed) || !aya.connection(id)) return reply.code(404).send({ code: 'not_found' });
    const wait = busy.testWait();
    if (wait) return reply.code(429).header('Retry-After', wait).send({ code: 'aya_test_wait', retryAfter: wait });
    const body = req.body && typeof req.body === 'object' && Object.keys(req.body as object).length ? req.body : undefined;
    const r = await busy.test(id, feed as BusyFeed, body);
    if (typeof r === 'string') return reply.code(r === 'not_found' ? 404 : 400).send({ code: r });
    // As for the test of a connection: codes, not the HTTP status of what answered.
    const { status: _status, ...result } = r as typeof r & { status?: number };
    return result;
  });

  // The desks of the floor plan and who has each. For members: guests are not told who sits where.
  app.get('/api/desks', async (req, reply) => {
    if (!allowed(req, reply, m => m.membership.role !== 'guest')) return;
    return { claim: runtime.switchOn('deskClaim'), desks: runtime.desks() };
  });
  // The same four things the state socket takes as actions, for a page that wants to hear why not.
  const deskOf = (req: FastifyRequest) => Number((req.params as { areaId: string }).areaId);
  app.post('/api/desks/:areaId/assign', async (req, reply) => {
    const me = allowed(req, reply, m => can(m.membership.role, 'admin.desks'));
    if (!me) return;
    const memberId = (req.body as any)?.memberId;
    if (typeof memberId !== 'string' || !memberId) return reply.code(400).send({ code: 'bad_request' });
    return done(reply, () => runtime.assignDeskTo(me.membership.id, deskOf(req), memberId));
  });
  app.post('/api/desks/:areaId/unassign', async (req, reply) => {
    const me = allowed(req, reply, m => can(m.membership.role, 'admin.desks'));
    if (!me) return;
    return done(reply, () => runtime.unassignDesk(me.membership.id, deskOf(req)));
  });
  app.post('/api/desks/:areaId/claim', async (req, reply) => {
    const me = allowed(req, reply, m => can(m.membership.role, 'desk.claim'));
    if (!me) return;
    return done(reply, () => runtime.claimDesk(me.membership.id, deskOf(req)));
  });
  app.post('/api/desks/:areaId/release', async (req, reply) => {
    const me = allowed(req, reply, m => can(m.membership.role, 'desk.claim'));
    if (!me) return;
    return done(reply, () => runtime.releaseDesk(me.membership.id, deskOf(req)));
  });

  // ---- bookings of rooms --------------------------------------------------------------------
  // Members only: guests are told neither who booked a room nor what for. Refusals carry a code.

  /** The member who asks, when bookings exist on this server and are switched on. Otherwise the answer is sent. */
  const bookingUser = (req: FastifyRequest, reply: FastifyReply) => {
    const me = allowed(req, reply, m => m.membership.role !== 'guest');
    if (!me) return null;
    if (!teams) { reply.code(404).send({ code: 'teams_unavailable' }); return null; }
    if (!runtime.switchOn('teamsCalendar')) { reply.code(409).send({ code: 'switched_off' }); return null; }
    return me;
  };
  const roomOf = (req: FastifyRequest, reply: FastifyReply) => {
    const room = rooms.get(Number((req.params as { areaId: string }).areaId));
    if (!room) reply.code(404).send({ code: 'not_found' });
    return room;
  };
  const bookingFailure = (reply: FastifyReply, err: unknown) => {
    if (err instanceof RoomTaken) return reply.code(409).send({ code: err.code, conflict: err.conflict });
    if (err instanceof TeamsError) return reply.code(err.status).send({ code: err.code, ...(err.code === 'too_many_attendees' ? { max: BOOKING_MAX_ATTENDEES } : {}) });
    throw err;
  };

  // The bookings of one room. With `day=YYYY-MM-DD` those of that day, for the form that books: the
  // day as the clock of the server sees it, or the span the page names with `from` and `to` (its
  // own day, at most two days long). For a day the office has not read, Microsoft is asked when
  // the room is taken (`busy`: spans without a name), with the access of whoever asks. `known`
  // says where the answer comes from, see bookings.ts, `day`.
  app.get('/api/rooms/:areaId/bookings', async (req, reply) => {
    const me = bookingUser(req, reply);
    if (!me) return;
    const room = roomOf(req, reply);
    if (!room) return;
    // Asked by one person, so this answer may say what the record of the room (the same for everyone) cannot:
    // whether the booking is theirs to walk into (`invited`: they organise it or are invited).
    const q = req.query as Record<string, string>, item = (b: Booking) => ({ ...teams!.bookings.item(b), invited: teams!.bookings.invited(b, me.user) });
    if (q.day === undefined) return { areaId: room.areaId, linked: !!room.mailbox, bookings: teams!.bookings.ofRoom(room.areaId).map(item) };
    const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(q.day));
    const from = q.from !== undefined ? Date.parse(q.from) : day ? new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3])).getTime() : NaN;
    const to = q.to !== undefined ? Date.parse(q.to) : day ? new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3]) + 1).getTime() : NaN;
    if (!day || !Number.isFinite(from) || !Number.isFinite(to) || to <= from || to - from > 50 * 3600000) return reply.code(400).send({ code: 'bad_request' });
    // Each look at a day that is not read is a request to Microsoft.
    if (to > Date.now() + BOOKING_DAYS * 86400000 && limited(req, reply, 'availability', rates.availability, me.membership.id)) return;
    const found = await teams!.bookings.day(me.user, room.areaId, from, to);
    return {
      areaId: room.areaId, linked: !!room.mailbox, day: q.day, known: found.known, bookings: found.bookings.map(item),
      busy: found.busy.map((k): BusyBlock => ({ start: new Date(k.start).toISOString(), end: new Date(k.end).toISOString(), subject: null, busyOnly: true })),
    };
  });
  // Every room's bookings that touch a span of time. The office knows the next days only (see bookings.ts).
  app.get('/api/bookings', async (req, reply) => {
    if (!bookingUser(req, reply)) return;
    const q = req.query as Record<string, string>, now = Date.now();
    const from = q.from === undefined ? now : Date.parse(q.from), to = q.to === undefined ? now + BOOKING_DAYS * 86400000 : Date.parse(q.to);
    if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) return reply.code(400).send({ code: 'bad_request' });
    return { bookings: teams!.bookings.between(from, to).map(b => ({ areaId: b.areaId, ...teams!.bookings.item(b) })) };
  });

  app.post('/api/rooms/:areaId/bookings', async (req, reply) => {
    const me = bookingUser(req, reply);
    if (!me) return;
    if (me.user.provider !== 'entra') return reply.code(403).send({ code: 'teams_unavailable' });
    if (limited(req, reply, 'booking', rates.booking, me.membership.id)) return;
    const room = roomOf(req, reply);
    if (!room) return;
    const body = (req.body ?? {}) as Record<string, unknown>;
    // To the whole second, as Graph keeps a time: what is checked here is what the event will carry.
    const second = (v: unknown) => (typeof v === 'string' ? Math.floor(Date.parse(v) / 1000) * 1000 : NaN);
    const start = second(body.start), end = second(body.end);
    const ids = body.attendees === undefined ? [] : body.attendees;
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || (body.subject !== undefined && typeof body.subject !== 'string')
      || !Array.isArray(ids) || ids.length > 500 || ids.some(id => typeof id !== 'string')) return reply.code(400).send({ code: 'bad_request' });
    // An invitation is mail in somebody's inbox: one booking sends a bounded number of them.
    if (new Set(ids as string[]).size > BOOKING_MAX_ATTENDEES) return reply.code(400).send({ code: 'too_many_attendees', max: BOOKING_MAX_ATTENDEES });
    // A minute of grace: "now" on the page is a moment ago here.
    if (start < Date.now() - 60000) return reply.code(400).send({ code: 'in_the_past' });
    if (end - start < BOOKING_MIN_MINUTES * 60000) return reply.code(400).send({ code: 'too_short', minutes: BOOKING_MIN_MINUTES });
    if (end - start > BOOKING_MAX_HOURS * 3600000) return reply.code(400).send({ code: 'too_long' });
    if (start > Date.now() + BOOKING_AHEAD_DAYS * 86400000) return reply.code(400).send({ code: 'too_far', days: BOOKING_AHEAD_DAYS });
    // Invited are members of the office, by their id: the page never handles addresses. Oneself is the organiser anyway.
    const attendees: { name: string; email: string }[] = [];
    for (const id of new Set(ids as string[])) {
      if (id === me.membership.id) continue;
      const row = db.member(id);
      if (!row || row.role === 'guest' || row.block_id != null) return reply.code(400).send({ code: 'bad_request' });
      // Someone the office has no address of (a desk nobody signed in for, without one in the seating file) cannot be invited.
      if (!row.email && !row.mail) return reply.code(400).send({ code: 'no_address', memberId: id });
      // Their mail address where the office knows it, otherwise the name they sign in with, which is the same for most.
      attendees.push({ name: row.name, email: row.mail || row.email });
    }
    // What somebody typed, without anything a calendar could not show.
    const subject = String(body.subject ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 200);
    try {
      const made = await teams!.bookings.book(me.user, room.areaId, { start, end, subject, attendees });
      // When and where, not what for: the subject is somebody's words.
      audit('booking.create', { memberId: me.membership.id, areaId: room.areaId, start: new Date(start).toISOString(), end: new Date(end).toISOString(), invited: attendees.length }, `room ${room.areaId}`);
      teams!.refreshBookings(me.user.id);
      return reply.code(201).send({ ok: true, booking: teams!.bookings.item(made) });
    } catch (err) { return bookingFailure(reply, err); }
  });

  app.delete('/api/rooms/:areaId/bookings/:id', async (req, reply) => {
    const me = bookingUser(req, reply);
    if (!me) return;
    if (limited(req, reply, 'booking', rates.booking, me.membership.id)) return;
    const room = roomOf(req, reply);
    if (!room) return;
    try {
      const gone = await teams!.bookings.cancel(room.areaId, String((req.params as { id: string }).id), me.user, isOwner(me));
      audit('booking.cancel', { memberId: me.membership.id, areaId: room.areaId, start: new Date(gone.start).toISOString(), own: gone.userId === me.user.id }, `room ${room.areaId}`);
      teams!.refreshBookings(gone.userId);
      return { ok: true };
    } catch (err) { return bookingFailure(reply, err); }
  });

  // ---- one's own account --------------------------------------------------------------------

  app.post('/api/me/settings', async (req, reply) => {
    const me = allowed(req, reply, () => true);
    if (!me) return;
    // Any of the three, and nothing else: a body that names none of them, or one with a value that
    // is not one, changes nothing at all.
    const body = (req.body ?? {}) as Record<string, unknown>;
    const { teamsNotifications: on, tourSeen, lang } = body;
    const given = [on, tourSeen, lang].filter(v => v !== undefined).length;
    if (!given || (on !== undefined && typeof on !== 'boolean') || (tourSeen !== undefined && typeof tourSeen !== 'boolean')
      || (lang !== undefined && lang !== 'de' && lang !== 'en' && lang !== null)) return reply.code(400).send({ code: 'bad_request' });
    return done(reply, () => {
      if (typeof on === 'boolean') db.setNotify(me.user.id, on);
      if (typeof tourSeen === 'boolean') db.setTourSeen(me.user.id, tourSeen);
      if (lang !== undefined) db.setLang(me.user.id, lang === null ? '' : lang as string);
      return null;
    }, { ...(on === undefined ? {} : { teamsNotifications: on }), ...(tourSeen === undefined ? {} : { tourSeen }), ...(lang === undefined ? {} : { lang }) });
  });

  // The name the person is shown by (`name`, shared/names.ts), or back to the one Microsoft gives (`null`).
  // Members only: a guest keeps the name they came in with. Sign-ins and Microsoft never overwrite it.
  app.post('/api/me/name', async (req, reply) => {
    const me = allowed(req, reply, m => m.membership.role !== 'guest');
    if (!me) return;
    const name = (req.body as any)?.name;
    if (name !== null && typeof name !== 'string') return reply.code(400).send({ code: 'bad_request' });
    if (limited(req, reply, 'rename', rates.rename, me.membership.id)) return;
    return done(reply, () => runtime.rename(me.membership.id, me.membership.id, name), {});
  });

  // The lively office, one's own: whether one's birthday shows in the office (a cake at the desk, a
  // line on the Flurfunk). On unless the person switched it off; members only (guests are shown nothing of it).
  app.get('/api/me/busy', async (req, reply) => {
    const me = allowed(req, reply, () => true);
    if (!me) return;
    if (me.membership.role === 'guest') return reply.code(403).send({ code: 'forbidden' });
    return { birthday: busy.birthdayShown(me.membership.id) };
  });
  app.post('/api/me/busy', async (req, reply) => {
    const me = allowed(req, reply, () => true);
    if (!me) return;
    if (me.membership.role === 'guest') return reply.code(403).send({ code: 'forbidden' });
    const on = (req.body as Record<string, unknown> | null)?.birthday;
    if (typeof on !== 'boolean') return reply.code(400).send({ code: 'bad_request' });
    busy.setBirthdayShown(me.membership.id, on);
    return { birthday: busy.birthdayShown(me.membership.id) };
  });

  // Everything the office keeps about the person who asks, as one JSON file. No key of a session,
  // no join link, and of the Teams connection only that it exists. Of the record of who did what:
  // the lines about what they did and the lines about what was done to them. Other people appear
  // in those by name at most, never by their id: the name is what the person saw in the office anyway.
  app.get('/api/me/export', async (req, reply) => {
    const me = allowed(req, reply, () => true);
    if (!me) return;
    if (limited(req, reply, 'export', rates.contact, me.membership.id)) return;
    const m = me.membership, u = db.sql.prepare('SELECT * FROM users WHERE id = ?').get(me.user.id) as any;
    const json = (text: string) => { try { return JSON.parse(text); } catch { return null; } };
    const connection = db.sql.prepare('SELECT updated_at FROM graph_tokens WHERE user_id = ?').get(me.user.id) as { updated_at: number } | undefined;
    const meetings = db.settingsWith('teams.meeting.room.').map(s => ({ areaId: Number(s.key.slice('teams.meeting.room.'.length)), link: json(s.value) }))
      .filter(x => x.link?.by === me.user.id).map(x => ({ room: x.areaId, roomName: runtime.areaName(x.areaId) ?? null, createdAt: Number(x.link.at) || null }));
    // Newest first, EXPORT_RECORD_LIMIT at most: the file says how many it may hold and whether that was all.
    const rows = db.auditAbout(m.id, EXPORT_RECORD_LIMIT + 1), names = new Map<string, string | null>();
    const nameOf = (id: string) => { if (!names.has(id)) names.set(id, db.member(id)?.name ?? null); return names.get(id)!; };
    const record = rows.slice(0, EXPORT_RECORD_LIMIT).map(r => {
      const at = MEMBER_IN_TARGET[r.action];
      const target = r.target.split(':').map((part, i) => (part === m.id ? 'you' : i === at && part ? nameOf(part) ?? '(someone)' : part)).join(':');
      return { at: r.at, action: r.action, by: r.actor_id === m.id ? 'you' : r.actor_id ? nameOf(r.actor_id) ?? '(someone)' : null, target, detail: r.detail ? json(r.detail) : null };
    });
    // Asking for one's own data is nobody else's to know: the log of the operator, not the record owners read.
    logAudit('export', { memberId: m.id });
    return reply.header('Content-Disposition', 'attachment; filename="hallway-export.json"').send({
      exportedAt: Date.now(),
      account: { name: u.name, chosenName: u.display_name || null, email: u.email, signInWith: u.provider, organisation: u.tenant_id, identifier: u.subject, createdAt: u.created_at, teamsChoice: u.teams_choice, teamsNotifications: u.notify !== 0, tourSeen: u.tour_seen === 1, language: u.lang || null },
      membership: { id: m.id, role: m.role, deskAreaId: m.desk_area_id, outfit: json(m.outfit_json), outfitChosen: !!m.outfit_custom, statusText: m.status_text, lastPosition: m.last_x == null ? null : { x: m.last_x, y: m.last_y, dir: m.last_dir }, lastSeenAt: m.last_seen_at || null, admitted: !!m.admitted,
        // Whether one's birthday shows in the office (Settings): the choice only, never a date (the office keeps none).
        ...(m.role === 'guest' ? {} : { showBirthdayInOffice: busy.birthdayShown(m.id) }) },
      sessions: db.sessionsOf(me.user.id).map(s => ({ kind: s.kind, expiresAt: s.expires_at })),
      teams: { connected: !!connection, connectedSince: connection?.updated_at ?? null, meetingsOrganised: meetings },
      invitations: db.invites().filter(i => i.created_by === m.id).map(i => ({ id: i.id, createdAt: i.created_at || null, expiresAt: i.expires_at, maxUses: i.max_uses, uses: i.uses })),
      record, recordLimit: EXPORT_RECORD_LIMIT, recordComplete: rows.length <= EXPORT_RECORD_LIMIT,
    });
  });

  // Deletes the account of the person who asks, with everything `DELETE /api/admin/members/:id`
  // deletes. `?confirm=delete` has to be there, so that no stray request does this.
  app.delete('/api/me', async (req, reply) => {
    const me = allowed(req, reply, () => true);
    if (!me) return;
    if ((req.query as Record<string, string>).confirm !== 'delete') return reply.code(400).send({ code: 'confirmation_required' });
    return done(reply, () => {
      const refusal = runtime.leave(me.membership.id);
      if (refusal) return refusal;
      reply.clearCookie(SESSION_COOKIE, { path: '/' });
      reply.clearCookie(EMBEDDED_COOKIE, { path: '/', ...(secure ? { secure, sameSite: 'none' as const, partitioned: true } : {}) });
      return null;
    });
  });

  // ---- space --------------------------------------------------------------------------------

  app.get('/api/layout', async (req, reply) => {
    const me = currentMember(req);
    if (!me) return notSignedIn(reply);
    // A guest, let in or not, gets the floor plan without the names at the desks (see `serveLayout`).
    const guest = me.membership.role === 'guest';
    reply.header('ETag', guest ? `${served.version}-g` : served.version).type('application/json').send(guest ? served.guest : served.member);
  });

  app.post('/api/socket-token', async (req, reply) => {
    const me = currentMember(req);
    if (!me) return notSignedIn(reply);
    // Every connection of the state socket starts here, so this is where a member's attempts are
    // counted. Not per address as well: only people who are signed in get this far, and a company
    // behind one address must not share a count.
    // On its way out the server takes no new connections: the page waits and finds the next one.
    if (closing) return reply.code(503).header('Retry-After', retrySeconds).send({ code: 'restarting', retryAfter: retrySeconds });
    if (limited(req, reply, 'socket', rates.socketUser, me.membership.id)) return;
    runtime.ensureMember(me.membership.id);
    demo?.visitors.touch(me.membership.id);
    const token = newId(24);
    socketTokens.set(token, { memberId: me.membership.id, expires: Date.now() + SOCKET_TOKEN_MS });
    return { token };
  });

  // ---- Microsoft Graph change notifications -------------------------------------------------

  // Two addresses Microsoft Graph posts to: who joined and left the office's Teams meetings, and
  // notices about the subscriptions themselves (meeting-events.ts). Nobody is signed in here, by
  // nature. What makes a request count is inside it: the secret of a subscription, tokens signed
  // by Microsoft and content encrypted for the office's certificate. To everything else the answer
  // is the same 202 and nothing happens, so the answer tells nobody which subscriptions exist.
  // The check for requests from other sites (above) holds here too: Graph is no browser and sends
  // neither `Origin` nor `Sec-Fetch-Site`, and a page of another site that posts here is refused.
  const events = teams?.events;
  if (events) {
    await app.register(async hooks => {
      // Graph decides what it sends as what. The body is taken as text, whatever it is called, and read below.
      hooks.removeAllContentTypeParsers();
      hooks.addContentTypeParser('*', { parseAs: 'string' }, (_req, body, done) => done(null, body));
      for (const kind of ['notifications', 'lifecycle'] as const) {
        hooks.post(`/api/graph/${kind}`, {
          bodyLimit: 512 * 1024,
          // Before the body is read: the limit per address, and the greeting of a new subscription.
          // Graph sends a token in the address and wants it back as plain text within ten seconds.
          onRequest: async (req, reply) => {
            if (limited(req, reply, 'graphhook', rates.graphHook)) return reply;
            const token = (req.query as Record<string, unknown>).validationToken;
            if (typeof token === 'string' && token.length <= 2000) return reply.code(200).type('text/plain; charset=utf-8').send(token);
          },
        }, async (req, reply) => {
          let body: unknown = null;
          try { body = JSON.parse(String(req.body ?? '')); } catch { /* not for us */ }
          if (!body || typeof body !== 'object') return reply.code(202).send();
          const failed = (err: unknown) => app.log.error({ err: String((err as Error)?.message ?? err).slice(0, 200) }, `a Graph ${kind} request could not be worked through`);
          if (kind === 'lifecycle') {
            try { events.lifecycle(body); } catch (err) { failed(err); }
            return reply.code(202).send();
          }
          // Graph wants its answer within three seconds, and takes 202 as "received, do not send
          // again". So the checks come first: secret, Microsoft's tokens, decryption. When they
          // cannot be made in time (Microsoft's keys do not arrive), the answer is 503 and Graph
          // sends the notification again later; nothing of this delivery is applied then.
          //
          // What names no subscription of the office with its secret gets the empty 202 at once,
          // the same as a notification that was taken, so the answer tells nobody which
          // subscriptions exist. One that does carry the secret takes a little longer to answer.
          // That difference only shows to someone who has the secret already.
          const late = new AbortController();
          let timer: NodeJS.Timeout | undefined;
          const outcome = await Promise.race([
            events.notifications(body, late.signal).catch((err): 'later' => { failed(err); return 'later'; }),
            new Promise<'later'>(resolve => { timer = setTimeout(() => { late.abort(); resolve('later'); }, config.meetingEvents!.answerMs); }),
          ]);
          clearTimeout(timer);
          return outcome === 'taken' ? reply.code(202).send() : reply.code(503).header('Retry-After', '10').send();
        });
      }
    });
  }

  if (config.staticDir) await app.register(fastifyStatic, { root: config.staticDir });
  // What is no route: the page for an address of the office, and a refusal with a code for the
  // interface, also where no pages are served (a route that is switched off on this server).
  app.setNotFoundHandler((req, reply) => (config.staticDir && !req.url.startsWith('/api') ? reply.sendFile('index.html') : reply.code(404).send({ error: 'not found', code: 'not_found' })));

  // ---- state socket -------------------------------------------------------------------------

  const wss = new WebSocketServer({ noServer: true, maxPayload: 4096 });
  // A socket that is turned away is still a raw one, and nobody listens for its errors. A peer that
  // resets it while the answer is written would otherwise raise an error nobody caught, which ends
  // the process (main.ts). So the listener comes first, then the answer, then the socket goes.
  const turnAway = (socket: Duplex, answer?: string) => {
    socket.on('error', () => socket.destroy());
    if (answer) socket.end(answer, () => socket.destroy()); else socket.destroy();
  };
  // Connections cost before they say who they are, so they are limited per address. Counted are
  // the ones that did not show a valid one-time token in time: a member who connects properly never
  // adds to the count, however many colleagues share the address (or, behind a proxy the server
  // was not told about, however many strangers do). Connections that have not said anything yet
  // count as failed until they do, or a crowd of silent ones would pass before the first times out.
  // On top there is a wide limit on every attempt, whatever becomes of it, against a flood.
  // Per member, connections are counted where the one-time token is handed out.
  const silentSockets = new Map<string, number>();
  app.server.on('upgrade', (req, socket, head) => {
    if (req.url !== '/ws') { turnAway(socket); return; }
    if (closing) { turnAway(socket, `HTTP/1.1 503 Service Unavailable\r\nRetry-After: ${retrySeconds}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`); return; }
    const address = addressKey(ipOf(req)), failedKey = `ws:failed:ip:${address}`;
    const silent = silentSockets.get(address) ?? 0;
    let wait = limiter.take(`ws:ip:${address}`, rates.socketRawIp);
    if (!wait && rates.socketIp > 0) wait = silent >= rates.socketIp ? Math.ceil(HELLO_TIMEOUT_MS / 1000) : limiter.blocked(failedKey, rates.socketIp - silent);
    if (wait) { turnAway(socket, `HTTP/1.1 429 Too Many Requests\r\nRetry-After: ${wait}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`); return; }
    silentSockets.set(address, silent + 1);
    let open = true;
    /** Called once per connection: when it showed a valid token, or when it ended or ran out of time without one. */
    const settle = (shown: boolean) => {
      if (!open) return;
      open = false;
      const left = (silentSockets.get(address) ?? 1) - 1;
      if (left > 0) silentSockets.set(address, left); else silentSockets.delete(address);
      if (!shown) limiter.take(failedKey, rates.socketIp);
    };
    socket.once('close', () => settle(false));
    wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, settle));
  });

  wss.on('connection', (ws: WebSocket, settle: (shown: boolean) => void) => {
    let conn: Conn | null = null;
    const bye = (reason: ByeReason, retryInMs?: number) => {
      if (ws.readyState === ws.OPEN) { ws.send(encode({ type: 'bye', reason, ...(retryInMs !== undefined ? { retryInMs } : {}) })); ws.close(); }
    };
    const helloTimer = setTimeout(() => { if (!conn) { settle(false); ws.close(); } }, HELLO_TIMEOUT_MS);
    // What one connection may send: SOCKET_BUDGET.perSecond messages a second, with room for a burst of
    // SOCKET_BUDGET.burst. Every message counts, whatever it is and whether it worked. A page never comes
    // near it (a ping every 5 s, a step at most every ~60 ms); a connection that floods is closed (1008).
    let tokens = SOCKET_BUDGET.burst, refilled = Date.now(), lastPing = 0;

    ws.on('message', (data: Buffer, isBinary: boolean) => {
      const now = Date.now();
      tokens = Math.min(SOCKET_BUDGET.burst, tokens + (now - refilled) * SOCKET_BUDGET.perSecond / 1000);
      refilled = now;
      if (tokens < 1) { ws.close(1008, 'rate'); return; }
      tokens -= 1;
      let msg: ClientMessage;
      try { msg = decode<ClientMessage>(data); } catch { ws.close(); return; }
      if (!isBinary || !msg || typeof msg !== 'object') { ws.close(); return; }
      if (!conn) {
        if (msg.type !== 'hello') { ws.close(); return; }
        const entry = socketTokens.get(String(msg.token));
        if (!entry || entry.expires < Date.now()) { socketTokens.delete(String(msg.token)); settle(false); return bye('auth'); }
        settle(true);
        // After the look at the token: a member whose page is from before an update is told to load
        // the new one (the client reloads on 'version'), and that is not counted as a failed connection.
        // A whole office reconnecting with old pages after a deployment must not lock its address out.
        // The token is not used up by it. Without a valid one the version is not answered at all.
        if (msg.clientVersion !== PROTOCOL_VERSION) { clearTimeout(helloTimer); return bye('version'); }
        socketTokens.delete(String(msg.token));
        clearTimeout(helloTimer);
        // A connection that does not read what it is sent (more than SOCKET_BUDGET.maxBuffered waiting) is ended,
        // so that it cannot make the server hold an ever longer queue for it.
        conn = makeConn(entry.memberId, socketSender(ws), bye);
        // A page that opens in the background says so with its first word.
        if (msg.visible === false) conn.pageVisible = false;
        // A page that asked for less motion: the office walks nobody in for it.
        if (msg.still === true) conn.still = true;
        if (!runtime.attach(conn)) { conn = null; bye('auth'); }
        return;
      }
      conn.lastSeen = Date.now();
      if (msg.type === 'act') { demo?.visitors.touch(conn.memberId); runtime.handleAct(conn, msg.tx, msg.name, msg.args); }
      // A ping is answered at most once a second.
      else if (msg.type === 'ping') { if (now - lastPing >= 1000) { lastPing = now; conn.send({ type: 'ping', t: Number(msg.t) || 0, lastSeq: conn.seq }); } }
      else if (msg.type === 'visible') runtime.setPageVisible(conn, msg.visible !== false);
    });
    ws.on('close', () => { clearTimeout(helloTimer); if (conn) runtime.detach(conn); });
    ws.on('error', () => ws.close());
  });

  /** `now` is for tests. */
  const sweep = (now = Date.now()) => {
    for (const [k, v] of socketTokens) if (v.expires < now) socketTokens.delete(k);
    for (const [k, v] of desktopCodes) if (v.expires < now) desktopCodes.delete(k);
    for (const [k, v] of silentKeys) if (v.expires < now) silentKeys.delete(k);
    limiter.sweep(now);
    // A database that another process holds for a moment must not take the server down from inside
    // a timer. Expired sessions are refused when they are presented anyway; removing them can wait.
    // Sessions of every kind go here, and invitations that ran out.
    writeAudit(now);
    try { db.deleteExpiredSessions(); db.deleteExpiredInvites(); } catch (err) { app.log.error({ err: (err as Error).message }, 'expired sessions could not be removed, trying again later'); }
  };
  const sweeper = setInterval(sweep, 30000);
  /**
   * Once an hour, and once at start: the record of who did what loses what is older than
   * AUDIT_RETENTION_DAYS (0 keeps it), and the copy of the database is made when the last one is a
   * day old. `now` is for tests.
   */
  const hourly = (now = Date.now()) => {
    try {
      const gone = db.pruneAudit(config.auditRetentionDays > 0 ? now - config.auditRetentionDays * 86400000 : 0, AUDIT_MAX_ROWS, AUDIT_ANONYMOUS.maxRows);
      if (gone) logAudit('audit.pruned', { entries: gone });
    } catch (err) { app.log.error({ err: (err as Error).message }, 'old audit entries could not be removed, trying again later'); }
    backup?.check();
  };
  let hourlyTimer: NodeJS.Timeout | undefined;

  return {
    app, db, runtime, rooms, teams, entra, notifier, backup, sweep, hourly, readiness, audit, aya, busy, ambience, directory, demo, config,
    async listen() {
      runtime.start();
      teams?.start();
      // The demo asks Aya nothing: its busy office comes from made-up feeds (demo.ts).
      if (!demo) { aya.start(); busy.start(); }
      ambience.start();
      demo?.start();
      directory?.start();
      hourly();
      hourlyTimer = setInterval(hourly, 3600000);
      await app.listen({ port: config.port, host: config.host });
      const address = app.server.address();
      return typeof address === 'object' && address ? address.port : config.port;
    },
    async close() {
      // First of all the open pages are told: the server goes, come back in a moment. Then
      // nothing new is let in, and what is under way is finished.
      closing = true;
      runtime.sayGoodbye(config.restartRetryMs);
      // Where everyone stands, and when they were last seen, is written before anything slow: a shutdown that is cut
      // short while Teams is taken back still brings everyone back where they were (runtime.ts, `attach`).
      runtime.persistNow();
      clearInterval(sweeper);
      clearInterval(hourlyTimer);
      aya.stop();
      busy.stop();
      demo?.stop();
      await directory?.stop();
      await notifier?.stop();
      await teams?.stop();
      ambience.stop();
      runtime.stop('restart');
      auditHeldUntil = 0;
      writeAudit();
      for (const ws of wss.clients) ws.terminate();
      wss.close();
      await app.close();
      db.close();
    },
  };
}
