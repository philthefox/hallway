import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { WEATHER_DEFAULTS, weatherAgent, type WeatherOptions } from './weather.ts';

const env = process.env;
const root = fileURLToPath(new URL('../../../', import.meta.url));

/**
 * The Microsoft Teams clients, by the application ids Microsoft gave them. One list for two things:
 * deploy/teams-app-entra.mjs lets exactly these ask for a token without a prompt, and the server
 * takes a Teams token only when one of them asked for it. Teams only: the clients of Outlook and
 * of the Microsoft 365 app are left out on purpose, the office is not offered there.
 */
export const TEAMS_CLIENTS: { id: string; name: string }[] = JSON.parse(readFileSync(new URL('./teams-clients.json', import.meta.url), 'utf8'));
/** Who may show the office in a frame when it is offered as a Teams app: Teams in the browser and the Teams desktop client. */
export const TEAMS_FRAME_HOSTS = ['teams.microsoft.com', '*.teams.microsoft.com', 'teams.cloud.microsoft'];

export interface Config {
  port: number;
  host: string;
  publicUrl: string;
  /** Signs the short-lived cookies of a sign-in under way. Without one the server makes one up per start, which is refused in production (`startErrors`). */
  sessionSecret: string | null;
  dbPath: string;
  layoutPath: string;
  seatingPath: string;
  /**
   * A file that links rooms of the floor plan to room mailboxes (ROOMS_PATH), so that a fresh
   * deployment starts with its rooms bookable. Read at start when it exists; what an owner sets
   * afterwards (`POST /api/admin/rooms`) wins. The format is in maps/rooms.example.json.
   */
  roomsPath: string;
  /**
   * Who decides about Microsoft Teams (TEAMS_CONSENT). `personal`, the default: each member is
   * asked and connects or declines for themselves. `organisation`: the organisation has decided
   * for everyone, each member is connected when they sign in, nobody is asked and nobody
   * disconnects for themselves. Only these two words are taken: with anything else the server
   * does not start (`teamsConsentInvalid`, `startErrors`), because a typing mistake must not
   * decide for a whole organisation.
   */
  teamsConsent: 'organisation' | 'personal';
  /** What TEAMS_CONSENT was set to when it is neither of the two words. Null: it is fine. */
  teamsConsentInvalid: string | null;
  /**
   * The settings that exist for tests only and that are set (ENTRA_ISSUER, GRAPH_URL,
   * RATE_LIMIT_FACTOR): each points the office at a stand-in for Microsoft or takes its limits
   * away. In production the server does not start with one of them, unless
   * ALLOW_TEST_ENDPOINTS=1 says that this is meant (`allowTestSettings`).
   */
  testSettings: string[];
  allowTestSettings: boolean;
  /**
   * For tests (ARRIVE_IN_ORDER=1): someone new arrives on the next free tile of a fixed order, next to nobody, no chair and
   * no free desk, where the office otherwise picks a tile of the lobby by chance (arrival.ts). Never on in production.
   */
  arriveInOrder: boolean;
  /** The development login creates users from a name. Never on in production. */
  devLogin: boolean;
  ownerEmails: string[];
  entra: { tenantId: string; clientId: string; clientSecret: string; issuer: string } | null;
  /** The office may be shown inside Microsoft Teams as an app: embedding by Teams and sign-in with a Teams token. */
  teamsApp: boolean;
  /** Application ids of the clients whose Teams tokens are taken (`azp`, or `appid` in version 1 tokens). */
  teamsClients: string[];
  /** Hosts that may frame the office when `teamsApp` is on. */
  teamsFrameHosts: string[];
  /**
   * A Microsoft token must carry the optional claim `acct` and say "member of the tenant" with it:
   * the access token Teams hands over, and the ID token of the sign-in in the browser alike.
   * On unless TEAMS_REQUIRE_ACCT=0, which is for the hours between deploying this server and the
   * app registration issuing the claim: without the claim an external guest account passes as a member.
   */
  teamsRequireAcct: boolean;
  /** `GET /metrics` answers only to this token, and does not exist without one. */
  metricsToken: string | null;
  /** Serve the built client from this folder, when set. */
  /**
   * Microsoft Teams over Graph. Needs Entra sign-in. `graphUrl` and `pollMs` are overridden in tests.
   * `bookingsPollMs`: how often the calendars of connected members are read for the bookings of
   * rooms (default five minutes). `appRetryMs`: how long the office reads presence per person after
   * Graph refused to answer it as the application (default fifteen minutes). `roomAnswerMs`: how
   * long after a booking was made its event is read again for the answer of the room (default
   * after 20 and after 90 seconds).
   */
  teams: { graphUrl: string; pollMs: number; bookingsPollMs?: number; appRetryMs?: number; roomAnswerMs?: number[] } | null;
  /**
   * Live membership of the office's Teams meetings over Graph change notifications
   * (TEAMS_MEETING_EVENTS=1, needs `teams` and an https PUBLIC_URL that Microsoft can reach).
   * `graphBase` is where subscriptions are kept, `scope` what the application token is asked for.
   * `cert` and `key` replace the certificate the server makes for itself. The rest are timings,
   * shortened in tests: how often subscriptions are looked after, how long to wait after Graph
   * refused one, how long after the last event about a member their presence may overrule the
   * events, and how long a notification may be checked before Graph is told to send it again.
   */
  meetingEvents: {
    graphBase: string; scope: string; cert: string | null; key: string | null; checkMs: number; retryMs: number; presenceGraceMs: number; answerMs: number;
    /**
     * How long after a start the first subscriptions wait, so that Graph's check of the notification
     * address reaches this server and not a deploy still under way. Absent: none. Counted from
     * `MeetingEvents.start()`, which runs just before the server listens. It is a guess at how long
     * the platform takes to route to a new container, not a guarantee: what keeps a slower switch
     * harmless is the short retry after Graph's check timed out, and that only waits that have grown
     * to `retryMs` count as a refusal (meeting-events.ts, `validationUnreachable`).
     */
    startDelayMs?: number;
  } | null;
  /**
   * Teams activity-feed notifications for a knock, a wave and a waiting guest (TEAMS_NOTIFICATIONS=1,
   * needs the Microsoft sign-in settings and TEAMS_APP=1, because the notification leads into the
   * app in Teams). Sent by the office as the application. `path` is the Graph request, with `{id}`
   * for the Entra object id of the recipient; `appName` the topic the notification is filed under.
   * The rest are the limits against spam, see notify.ts.
   */
  /**
   * Reading the people of the tenant from its directory (directory.ts; application permission
   * User.Read.All), so that everyone has a place in the office before they first come. Needs Entra
   * sign-in; on unless DIRECTORY_SYNC=0. `everyMs`: how often (DIRECTORY_SYNC_HOURS, default 6).
   * `startDelayMs`: how long after the start the first reading waits.
   */
  directory: { graphUrl: string; everyMs: number; startDelayMs: number } | null;
  notifications: { graphUrl: string; path: string; scope: string; appName: string; pairMs: number; perRecipientHour: number; perSenderHour: number; unreachableMs: number } | null;
  /**
   * The language of what the office writes at Microsoft for someone whose own choice it does not
   * know: the subject of a Teams meeting (DEFAULT_LANG, `de` or `en`). The pages have their own choice.
   */
  defaultLang: 'de' | 'en';
  /** How many days the record of who did what is kept in the database (AUDIT_RETENTION_DAYS). 0: for good. */
  auditRetentionDays: number;
  /** A copy of the database once a day, made by the server itself (BACKUP_DIR, BACKUP_KEEP). Null: none. */
  backup: { dir: string; keep: number } | null;
  /** What a page is told to wait before it connects again, when the server says goodbye for a restart. */
  restartRetryMs: number;
  /** How often Aya is asked for where people work today, when the owners switched it on (AYA_POLL_MS). Default 10 minutes. */
  ayaPollMs: number;
  /** The wait between two tests of an Aya connection (10 s); none with RATE_LIMIT_FACTOR=0. */
  ayaTestGapMs: number;
  /**
   * Whether the address of Aya may be a plain http one. Only outside production, for a stand-in on
   * this machine (the tests): in production the key is only ever sent over https.
   */
  ayaPlainHttp: boolean;
  /**
   * Whether the address of Aya may lead to the server itself or a private network (loopback, private ranges, link-local,
   * ULA, CGNAT). Only outside production, for a stand-in on this machine (the tests): in production an owner cannot point
   * the office at what only the server reaches (net-guard.ts).
   */
  ayaPrivateHosts: boolean;
  /** The time zone whose date is "today" for Aya: TZ, else Europe/Berlin. */
  ayaTimeZone: string;
  /**
   * The busy office (busy.ts): the hot interval its feeds are read at (BUSY_POLL_MS, 3 minutes;
   * warm and cold are multiples of it), when (BUSY_HOURS: `always` or days and hours like
   * `1-5 07-20`, the default) and how many requests per connection and hour at most (BUSY_BUDGET, 150).
   */
  busyHotMs: number;
  busyHours: string;
  busyBudget: number;
  /** Waits before a failed read of the busy office is tried again (each try counts against the budget). Not from the environment: tests shorten it. */
  busyRetryMs?: number[];
  staticDir: string | null;
  desktopScheme: string;
  /**
   * How many reverse proxies stand in front of the server. Only then is `X-Forwarded-For` believed,
   * and only its last entries, which those proxies wrote. 0: the address of the connection counts.
   */
  trustProxy: number;
  /** ALLOW_UNTRUSTED_PROXY=1: start in production as a Teams app with TRUST_PROXY=0 all the same, see `startErrors`. */
  allowUntrustedProxy: boolean;
  /** Attempts per minute. 0 switches a limit off. */
  rateLimits: RateLimits;
  /** Structured log lines on the standard output. `logStream` takes them instead, in tests. */
  log: boolean;
  logStream?: { write(line: string): void };
  /**
   * Reading the weather outside the office from MET Norway (weather.ts), while the owners have the
   * ambience on. WEATHER=0 never reads it; WEATHER_URL points at another endpoint of the same kind
   * (the browser tests' stand-in). Only the place of the office is sent, with a User-Agent naming
   * Hallway and PUBLIC_URL; no key and nothing about anyone.
   */
  weather: WeatherOptions | null;
  /** How often the office pet is moved on, in milliseconds (pet.ts). 0: never by itself, for tests. */
  petTickMs: number;
  /**
   * Who runs the office, for the privacy, terms and imprint pages (legal.ts). Empty values show as placeholders there.
   * `imprint`: the address of an imprint elsewhere, linked from every page (OPERATOR_IMPRINT).
   * `address`: the postal address for the built-in imprint at /imprint, its lines separated by a line break,
   * a written `\n` or `|` (OPERATOR_ADDRESS); while it is set and `imprint` is not, the pages link to /imprint.
   * `phone`: a telephone number for the imprint, said only when set (OPERATOR_PHONE). `hostLogDays`: how many days the
   * hosting provider keeps the logs of the server at most (OPERATOR_HOST_LOG_DAYS), said on the
   * demo's privacy page; 0 while not said.
   */
  operator: { name: string; contact: string; retention: string; terms: string; reviewed: boolean; imprint?: string; address?: string; phone?: string; hostLogDays?: number };
  /**
   * The public demo (DEMO_MODE=1, README "Demo mode", demo.ts): visitors come in with a name and an
   * outfit, no Microsoft at all, into a fictional office with simulated colleagues and made-up
   * feeds. Null: a normal office, and nothing of the demo exists.
   */
  demo: DemoConfig | null;
}

export interface DemoConfig {
  /** How many visitors may be in the demo at once (DEMO_MAX_VISITORS, 50). */
  maxVisitors: number;
  /** A visitor who did nothing for this long is removed with everything kept of them (DEMO_IDLE_MINUTES, 20). */
  idleMs: number;
  /** The longest a visitor's session lasts, active or not (DEMO_SESSION_HOURS, 8). */
  sessionMs: number;
  /**
   * Visits begun per address (an IPv6 address by its /48) and hour (DEMO_SIGNUPS_PER_HOUR, 20). Only a sign-up that
   * lets someone in counts: not a refused one, not one a limit turned away, not a browser coming back with a valid session.
   */
  signupsPerHour: number;
  /** Visits begun by everyone together per minute (DEMO_SIGNUPS_PER_MINUTE, 20); counted as `signupsPerHour`. */
  signupsPerMinute: number;
  /** Visitors at once from one address (an IPv6 address by its /48) (DEMO_PER_ADDRESS, 8; never more than `maxVisitors`). */
  perAddress: number;
  /** A visitor without a page connected is removed this long after they came in or their last page went (DEMO_OFFLINE_MINUTES, 10). */
  offlineMs: number;
  /** How many simulated colleagues walk the office (DEMO_BOTS, 10; at most 12). */
  bots: number;
  /** The hour of the office's day (TZ) at which every visitor goes and the office is put back as it started (DEMO_RESET_HOUR, 4). */
  resetHour: number;
  /** About how often something happens in the made-up feeds, in milliseconds (DEMO_FEED_SECONDS, 45). */
  feedMs: number;
  /** How often the simulated colleagues are looked at (2 s; tests shorten it). */
  botTickMs: number;
  /** The database is deleted and made anew at every start (on unless DEMO_KEEP_DB=1). Only ever a database the demo made itself, see demo.ts. */
  wipeOnStart: boolean;
}

/** The plan of the demo: an example office with neutral names and nobody at the desks. Also the default map. */
export const DEMO_LAYOUT_PATH = `${root}maps/demo.layout.json`;
/** The demo asks no weather service: this address is never requested, the answer comes from demo.ts. */
export const DEMO_WEATHER_URL = 'https://weather.demo.invalid/compact';

/**
 * What DEMO_MODE turns off, whatever else is set: every way to Microsoft (sign-in, Teams, Graph,
 * the directory, notifications), the development login, the people and rooms files of an operator,
 * and the real weather. The rest of the configuration stays as it is.
 */
export function withDemo(config: Config): Config {
  if (!config.demo) return config;
  return {
    ...config,
    entra: null, teams: null, meetingEvents: null, teamsApp: false, notifications: null, directory: null,
    devLogin: false, ownerEmails: [], seatingPath: '', roomsPath: '',
    weather: config.weather ? { ...config.weather, url: DEMO_WEATHER_URL } : null,
  };
}

export interface RateLimits {
  /**
   * Failed sign-ins, per address and way to sign in: development login, the answer of Microsoft,
   * the Teams token, the desktop code. Only failures count, so that someone guessing cannot lock
   * out the colleagues who share the address and sign in properly.
   */
  signIn: number;
  /** Accepting an invitation, per address. */
  guest: number;
  /** Creating invitations, per member. */
  invite: number;
  /** Importing avatars, per owner: each import rewrites the looks kept for people who have not come. */
  avatars: number;
  /** Reading the directory now, or trying it out (Probelauf), per owner: each reading asks Microsoft for every person of the tenant. */
  directory: number;
  /** Connecting Teams from inside Teams, per member: each attempt is a request to Microsoft. */
  teamsConnect: number;
  /**
   * Asking for a Teams meeting, per member. There is no limit per address on top: everyone who
   * asks is signed in and counted for themselves, and a whole company behind one address asks often.
   */
  meeting: number;
  /** Asking for a colleague's address, per member. */
  contact: number;
  /** Trading a Teams token for a session, per person. Every trade writes a session. */
  teamsTrade: number;
  /**
   * The state socket. `socketUser`: one-time tokens for it, per member. `socketIp`: connections
   * per address that did not show a valid one-time token in time (connections that did are not
   * counted). `socketRawIp`: every connection attempt per address, whatever became of it, as a
   * guard against a flood.
   */
  socketUser: number;
  socketIp: number;
  socketRawIp: number;
  /** Notifications from Microsoft Graph, per address. They come from few addresses and in bursts. */
  graphHook: number;
  /** Booking a room or cancelling a booking, per member: each is a request to Microsoft. */
  booking: number;
  /** Asking whether a room is free on a day the office has not read, per member: each is a request to Microsoft. */
  availability: number;
  /** Error reports of pages, per address. A page sends few by itself (see the client, report.ts). */
  clientError: number;
  /** Choosing one's own name, per member. */
  rename: number;
}
/** Per address the limits are wide: a whole company may sit behind one address. */
export const DEFAULT_RATE_LIMITS: RateLimits = { signIn: 120, guest: 10, invite: 20, avatars: 20, directory: 10, teamsConnect: 10, meeting: 10, contact: 60, teamsTrade: 30, socketUser: 30, socketIp: 600, socketRawIp: 6000, graphHook: 1200, booking: 20, availability: 30, clientError: 20, rename: 5 };

const DEFAULT_PUBLIC_URL = 'http://localhost:5173';
/** The map an office runs on when LAYOUT_PATH names none: the example office of maps/demo.layout.json. */
export const DEFAULT_LAYOUT_PATH = DEMO_LAYOUT_PATH;
/**
 * The plan the tests run on: the same building as the demo, with made-up room names and desk owners,
 * so that seeding desks can be tested. Only with it is an older drawing of the plan known
 * (layout-legacy.ts, layout-migration.ts).
 */
export const TEST_LAYOUT_PATH = `${root}maps/fixtures/test-office.layout.json`;

export function loadConfig(overrides: Partial<Config> = {}): Config {
  const production = env.NODE_ENV === 'production';
  const demo = env.DEMO_MODE === '1';
  const demoMax = Math.max(1, wholeNumber(env.DEMO_MAX_VISITORS, 50));
  const tenantId = env.ENTRA_TENANT_ID ?? '';
  const teamsOn = !!(tenantId && env.ENTRA_CLIENT_ID && env.ENTRA_CLIENT_SECRET) && env.TEAMS_INTEGRATION !== '0';
  const graphUrl = env.GRAPH_URL ?? 'https://graph.microsoft.com/v1.0';
  const consent = (env.TEAMS_CONSENT ?? '').trim();
  const config: Config = {
    port: Number(env.PORT ?? 8787),
    host: env.HOST ?? '127.0.0.1',
    publicUrl: env.PUBLIC_URL ?? DEFAULT_PUBLIC_URL,
    sessionSecret: env.SESSION_SECRET?.trim() || null,
    dbPath: env.DB_PATH ?? `${root}data/office.sqlite`,
    layoutPath: env.LAYOUT_PATH ?? (demo ? DEMO_LAYOUT_PATH : DEFAULT_LAYOUT_PATH),
    seatingPath: env.SEATING_PATH || `${root}maps/office.seating.json`,
    roomsPath: env.ROOMS_PATH || `${root}maps/rooms.json`,
    teamsConsent: consent === 'organisation' ? 'organisation' : 'personal',
    teamsConsentInvalid: consent === '' || consent === 'organisation' || consent === 'personal' ? null : consent,
    testSettings: ['ENTRA_ISSUER', 'GRAPH_URL', 'RATE_LIMIT_FACTOR'].filter(name => env[name] !== undefined && env[name] !== ''),
    allowTestSettings: env.ALLOW_TEST_ENDPOINTS === '1',
    arriveInOrder: !production && env.ARRIVE_IN_ORDER === '1',
    devLogin: !production && env.DEV_LOGIN !== '0',
    ownerEmails: (env.OWNER_EMAILS ?? '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean),
    entra: tenantId && env.ENTRA_CLIENT_ID && env.ENTRA_CLIENT_SECRET
      ? {
          tenantId, clientId: env.ENTRA_CLIENT_ID, clientSecret: env.ENTRA_CLIENT_SECRET,
          issuer: env.ENTRA_ISSUER ?? `https://login.microsoftonline.com/${tenantId}/v2.0`,
        }
      : null,
    teams: teamsOn ? { graphUrl, pollMs: Number(env.TEAMS_POLL_MS ?? 15000), bookingsPollMs: Math.max(30000, Number(env.TEAMS_BOOKINGS_POLL_MS ?? 300000) || 300000) } : null,
    meetingEvents: teamsOn && env.TEAMS_MEETING_EVENTS === '1'
      ? {
          graphBase: subscriptionsBase(graphUrl, env.GRAPH_SUBSCRIPTIONS_BASE), scope: `${new URL(graphUrl).origin}/.default`,
          cert: env.GRAPH_CERT?.trim() || null, key: env.GRAPH_KEY?.trim() || null,
          checkMs: 5 * 60000, retryMs: 15 * 60000, presenceGraceMs: 10 * 60000, answerMs: 2000, startDelayMs: 20000,
        }
      : null,
    teamsApp: !!(tenantId && env.ENTRA_CLIENT_ID && env.ENTRA_CLIENT_SECRET) && env.TEAMS_APP === '1',
    notifications: !!(tenantId && env.ENTRA_CLIENT_ID && env.ENTRA_CLIENT_SECRET) && env.TEAMS_APP === '1' && env.TEAMS_NOTIFICATIONS === '1'
      ? {
          graphUrl, path: env.TEAMS_NOTIFY_PATH?.trim() || '/users/{id}/teamwork/sendActivityNotification', scope: `${new URL(graphUrl).origin}/.default`,
          appName: (env.TEAMS_APP_NAME ?? '').trim() || 'Hallway',
          pairMs: 2 * 60000, perRecipientHour: 20, perSenderHour: 30, unreachableMs: 24 * 3600000,
        }
      : null,
    directory: tenantId && env.ENTRA_CLIENT_ID && env.ENTRA_CLIENT_SECRET && env.DIRECTORY_SYNC !== '0'
      ? { graphUrl, everyMs: Math.max(0.25, Number(env.DIRECTORY_SYNC_HOURS ?? 6) || 6) * 3600000, startDelayMs: 30000 }
      : null,
    defaultLang: env.DEFAULT_LANG?.trim().toLowerCase() === 'de' ? 'de' : 'en',
    auditRetentionDays: wholeNumber(env.AUDIT_RETENTION_DAYS, 90),
    backup: env.BACKUP_DIR?.trim() ? { dir: env.BACKUP_DIR.trim(), keep: Math.max(1, wholeNumber(env.BACKUP_KEEP, 7)) } : null,
    restartRetryMs: wholeNumber(env.RESTART_RETRY_MS, 5000),
    ayaPollMs: Math.max(1000, wholeNumber(env.AYA_POLL_MS, 600000)),
    ayaTestGapMs: env.RATE_LIMIT_FACTOR !== undefined && Number(env.RATE_LIMIT_FACTOR) === 0 ? 0 : 10_000,
    ayaPlainHttp: !production,
    ayaPrivateHosts: !production,
    ayaTimeZone: zoneOr(env.TZ, 'Europe/Berlin'),
    busyHotMs: Math.max(100, wholeNumber(env.BUSY_POLL_MS, 180000)),
    busyHours: env.BUSY_HOURS?.trim() || '1-5 07-20',
    busyBudget: Math.max(1, wholeNumber(env.BUSY_BUDGET, 150)),
    teamsClients: list(env.TEAMS_CLIENT_IDS) ?? TEAMS_CLIENTS.map(c => c.id),
    teamsFrameHosts: list(env.TEAMS_FRAME_HOSTS) ?? TEAMS_FRAME_HOSTS,
    teamsRequireAcct: env.TEAMS_REQUIRE_ACCT !== '0',
    metricsToken: env.METRICS_TOKEN?.trim() || null,
    staticDir: env.STATIC_DIR ?? null,
    desktopScheme: 'virtualoffice',
    trustProxy: Math.max(0, Math.floor(Number(env.TRUST_PROXY ?? 0)) || 0),
    allowUntrustedProxy: env.ALLOW_UNTRUSTED_PROXY === '1',
    rateLimits: scaled(DEFAULT_RATE_LIMITS, env.RATE_LIMIT_FACTOR === undefined ? 1 : Number(env.RATE_LIMIT_FACTOR)),
    // In production the log is on unless switched off. Elsewhere it is asked for.
    log: env.LOG === '1' || (production && env.LOG !== '0'),
    weather: env.WEATHER === '0' ? null : { ...WEATHER_DEFAULTS, url: env.WEATHER_URL?.trim() || WEATHER_DEFAULTS.url, userAgent: weatherAgent((env.RAILWAY_GIT_COMMIT_SHA ?? '').slice(0, 7), env.PUBLIC_URL ?? DEFAULT_PUBLIC_URL) },
    petTickMs: wholeNumber(env.PET_TICK_MS, 100),
    operator: {
      name: (env.OPERATOR_NAME ?? '').trim(), contact: (env.OPERATOR_CONTACT ?? '').trim(),
      retention: (env.OPERATOR_RETENTION ?? '').trim(), terms: (env.OPERATOR_TERMS ?? '').trim(),
      reviewed: env.LEGAL_TEXT_REVIEWED === '1',
      imprint: /^https?:\/\//.test((env.OPERATOR_IMPRINT ?? '').trim()) ? env.OPERATOR_IMPRINT!.trim() : '',
      address: (env.OPERATOR_ADDRESS ?? '').trim(), phone: (env.OPERATOR_PHONE ?? '').trim(),
      hostLogDays: wholeNumber(env.OPERATOR_HOST_LOG_DAYS, 0),
    },
    demo: demo ? {
      maxVisitors: demoMax,
      idleMs: Math.max(1, wholeNumber(env.DEMO_IDLE_MINUTES, 20)) * 60000,
      sessionMs: Math.max(1, wholeNumber(env.DEMO_SESSION_HOURS, 8)) * 3600000,
      signupsPerHour: Math.max(1, wholeNumber(env.DEMO_SIGNUPS_PER_HOUR, 20)),
      signupsPerMinute: Math.max(1, wholeNumber(env.DEMO_SIGNUPS_PER_MINUTE, 20)),
      // One company network behind one address: a team fits, the whole demo does not.
      perAddress: Math.min(demoMax, Math.max(1, wholeNumber(env.DEMO_PER_ADDRESS, 8))),
      offlineMs: Math.max(1, wholeNumber(env.DEMO_OFFLINE_MINUTES, 10)) * 60000,
      bots: Math.min(12, wholeNumber(env.DEMO_BOTS, 10)),
      resetHour: Math.min(23, wholeNumber(env.DEMO_RESET_HOUR, 4)),
      feedMs: Math.max(5, wholeNumber(env.DEMO_FEED_SECONDS, 45)) * 1000,
      botTickMs: 2000,
      wipeOnStart: env.DEMO_KEEP_DB !== '1',
    } : null,
  };
  return withDemo({ ...config, ...overrides });
}

/**
 * Where Graph keeps subscriptions. Microsoft's pages disagree on whether the call events of a
 * meeting can be subscribed to on `v1.0` or only on `beta`, so GRAPH_SUBSCRIPTIONS_BASE names the
 * version (or a whole address). Default: the version everything else uses.
 */
function subscriptionsBase(graphUrl: string, value: string | undefined): string {
  const v = (value ?? '').trim().replace(/\/+$/, '');
  if (!v) return graphUrl;
  return /^https?:\/\//.test(v) ? v : graphUrl.replace(/\/[^/]*$/, `/${v}`);
}

/** A whole number that is not negative, or the default when the setting is missing or is no such number. */
/** A time zone Intl knows, else the other one. */
function zoneOr(value: string | undefined, otherwise: string): string {
  const zone = (value ?? '').trim();
  if (!zone) return otherwise;
  try { new Intl.DateTimeFormat('en', { timeZone: zone }); return zone; } catch { return otherwise; }
}

function wholeNumber(value: string | undefined, otherwise: number): number {
  const n = Number((value ?? '').trim() || NaN);
  return Number.isInteger(n) && n >= 0 ? n : otherwise;
}

/** A comma separated list from the environment, lower case. Nothing set: undefined, so the default applies. */
function list(value: string | undefined): string[] | undefined {
  const items = (value ?? '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  return items.length ? items : undefined;
}

/**
 * What an operator has to hear at start, however the log is set. Behind a proxy that is not named
 * in TRUST_PROXY every request seems to come from the proxy: all people share the limits per
 * address, and the log names the proxy instead of the client.
 */
export function startWarnings(config: Config, production = env.NODE_ENV === 'production'): string[] {
  const out: string[] = [];
  if (production && config.trustProxy === 0) {
    out.push('TRUST_PROXY is 0 in production. If a proxy stands in front of this server (Railway, Caddy, a load balancer), '
      + 'every request seems to come from that proxy: all people share one limit per address and the log shows the proxy. '
      + 'Set TRUST_PROXY to the number of proxies, then check the "ip" of a sign-in line in the log against your own address. See docs/architecture, "Behind a proxy".');
  }
  if (config.teamsApp && !config.publicUrl.startsWith('https://')) {
    out.push('TEAMS_APP is on but PUBLIC_URL is not an https address. Teams shows https pages only, and the session cookie for Teams needs https.');
  }
  if (config.meetingEvents && !config.publicUrl.startsWith('https://')) {
    out.push('TEAMS_MEETING_EVENTS is on but PUBLIC_URL is not an https address. Microsoft Graph sends notifications to https addresses only, '
      + 'so nobody will be shown inside a meeting.');
  }
  if (config.meetingEvents && !!config.meetingEvents.cert !== !!config.meetingEvents.key) {
    out.push('Only one of GRAPH_CERT and GRAPH_KEY is set. Both are needed to replace the certificate the server makes for itself, so neither is used.');
  }
  if (env.TEAMS_NOTIFICATIONS === '1' && !config.notifications) {
    out.push('TEAMS_NOTIFICATIONS is 1 but nothing will be sent: notifications need the Microsoft sign-in settings and TEAMS_APP=1, because they lead into the app in Teams.');
  }
  if (config.demo && (env.ENTRA_TENANT_ID || env.TEAMS_APP === '1' || env.DEV_LOGIN === '1')) {
    out.push('DEMO_MODE is 1: the Microsoft sign-in settings, TEAMS_* and DEV_LOGIN are ignored. Visitors come in by name only, and nothing is asked of Microsoft.');
  }
  if (config.entra && !config.teamsRequireAcct) {
    out.push('TEAMS_REQUIRE_ACCT is 0: Microsoft tokens without the acct claim are taken, in the browser and inside Teams, so an external guest account of the tenant may pass as a member. '
      + 'Run deploy/teams-app-entra.sh, wait until the sign-in lines of the log no longer say "acct":"missing", then remove this setting.');
  }
  return out;
}

/**
 * What the server does not start with: a TEAMS_CONSENT that is neither of its two words, wherever
 * it runs, and the rest in production (NODE_ENV=production). Every problem is named, so that one
 * failed start is enough to fix them all.
 *
 * As a Teams app the office is reached through a proxy (Teams shows https pages only). With
 * TRUST_PROXY=0 every request then counts under the proxy's address, and one outsider who fills a
 * limit per address locks out everybody.
 *
 * PUBLIC_URL is what sign-in comes back to and what decides whether cookies are for https only:
 * left at its default or without https, sessions would travel in the clear or sign-in would end
 * on somebody's own machine. Without SESSION_SECRET every restart would break the sign-ins under
 * way, and several instances could not read each other's cookies.
 */
/** The shortest SESSION_SECRET a production server starts with. */
export const SESSION_SECRET_MIN = 32;

export function startErrors(config: Config, production = env.NODE_ENV === 'production'): string[] {
  const out: string[] = [];
  // Wherever it runs: a word that is neither of the two would otherwise decide by being mistyped.
  if (config.teamsConsentInvalid !== null) {
    out.push(`TEAMS_CONSENT is "${config.teamsConsentInvalid.slice(0, 40)}". It takes exactly one of two words: personal (each member is asked, the default) `
      + 'or organisation (the organisation has decided for everyone). Set one of them, in lower case, or remove the setting.');
  }
  if (!production) return out;
  if (config.testSettings.length && !config.allowTestSettings) {
    out.push(`${config.testSettings.join(', ')} ${config.testSettings.length === 1 ? 'is' : 'are'} set in production. These settings exist for tests: they point the office at a stand-in for Microsoft `
      + '(ENTRA_ISSUER, GRAPH_URL) or change every limit at once (RATE_LIMIT_FACTOR). Remove them. If this really is meant, set ALLOW_TEST_ENDPOINTS=1.');
  }
  const https = config.publicUrl.startsWith('https://');
  if (config.publicUrl === DEFAULT_PUBLIC_URL) out.push('PUBLIC_URL is not set. Set it to the https address people reach the office at, for example https://office.example.com.');
  else if (!https) out.push(`PUBLIC_URL is ${config.publicUrl}, which is not an https address. Sessions and sign-in need https in production.`);
  if (!config.sessionSecret) out.push('SESSION_SECRET is not set. Set it to a long random value (openssl rand -hex 32) and keep it the same across restarts.');
  // It signs the cookies of a sign-in under way and encrypts the keys to Aya: a short one can be guessed.
  else if ([...config.sessionSecret].length < SESSION_SECRET_MIN) out.push(`SESSION_SECRET is ${[...config.sessionSecret].length} characters long; at least ${SESSION_SECRET_MIN} are needed in production. Make a new one with openssl rand -hex 32 (64 characters) and set it. Changing it signs nobody out of the office, but a sign-in under way has to start again and the keys to Aya have to be entered again.`);
  if (config.meetingEvents && !https) out.push('TEAMS_MEETING_EVENTS=1 needs an https PUBLIC_URL: Microsoft Graph sends its notifications to https addresses only. Fix PUBLIC_URL or remove TEAMS_MEETING_EVENTS.');
  if (production && config.teamsApp && config.trustProxy === 0 && !config.allowUntrustedProxy) {
    out.push('TEAMS_APP=1 with TRUST_PROXY=0 in production. Behind a proxy (Railway, Caddy, a load balancer) every request would seem to come from '
      + 'the proxy, and one outsider who fills a limit per address would keep every member out. Set TRUST_PROXY to the number of proxies in front '
      + 'of this server (2 on Railway, 1 behind the Caddy of deploy/docker-compose.yml; docs/architecture, "Behind a proxy"). '
      + 'If this server really is reached directly, set ALLOW_UNTRUSTED_PROXY=1 to start with TRUST_PROXY=0.');
  }
  if (config.demo && config.trustProxy === 0 && !config.allowUntrustedProxy) {
    out.push('DEMO_MODE=1 with TRUST_PROXY=0 in production. The demo counts sign-ups per address: behind a proxy every visitor would seem to come '
      + 'from the proxy, and a handful of strangers would close the demo for everyone. Set TRUST_PROXY to the number of proxies in front of this '
      + 'server (2 on Railway, 1 behind the Caddy of deploy/docker-compose.yml). If it really is reached directly, set ALLOW_UNTRUSTED_PROXY=1.');
  }
  return out;
}

/** `RATE_LIMIT_FACTOR` widens or narrows every limit at once. 0 switches them off. */
function scaled(limits: RateLimits, factor: number): RateLimits {
  const f = Number.isFinite(factor) && factor >= 0 ? factor : 1;
  return Object.fromEntries(Object.entries(limits).map(([k, v]) => [k, f === 0 ? 0 : Math.max(1, Math.round(v * f))])) as unknown as RateLimits;
}
