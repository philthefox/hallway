import { expect, type BrowserContext, type Frame, type Page } from '@playwright/test';
import { dismissFirstVisit, expectFirstVisit, expectInOffice, watch, type ExpectedResponse } from './office.ts';

/**
 * The office inside Microsoft Teams, as close as a test gets without Teams: the office of
 * global-setup.ts that runs as a Teams app (TEAMS_APP=1) against the stand-in for Microsoft of the
 * server's own tests, shown in a frame of a page at `https://teams.microsoft.com`.
 *
 * That page never comes from Microsoft: the browser of the test is handed it from here, and every
 * request that would leave this machine is cut off. To the browser it is a page of Teams all the
 * same, on https and on another site than the office. So the office's real header about who may
 * frame it decides whether it shows (nothing is taken off an answer), its cookie is a cookie of
 * another site, and the Teams library in the office accepts the page as its host. The page answers
 * the library the way Teams does, over `postMessage`: only the few calls the office makes.
 */
export const TEAMS_BASE = process.env.VO_E2E_TEAMS_BASE ?? '';
const MICROSOFT = process.env.VO_E2E_MICROSOFT ?? '';
export const TEAMS_OWNER_EMAIL = process.env.VO_E2E_TEAMS_OWNER ?? '';
/**
 * A third office of global-setup.ts, a Teams app like the second against the same stand-in for
 * Microsoft, that also hears from Microsoft who is inside which meeting (TEAMS_MEETING_EVENTS=1).
 * Kept apart so that what it shows on top does not change what the tests of the second office see.
 */
export const MEETINGS_BASE = process.env.VO_E2E_MEETINGS_BASE ?? '';
/** Where the page around the office seems to be. The host is one of those the office lets frame it (TEAMS_FRAME_HOSTS, at its default). */
export const TEAMS_PAGE = 'https://teams.microsoft.com/_e2e/office';

/**
 * The frame test hands a page to the browser itself. Chrome then no longer knows that it came from
 * this machine and would refuse the frame's connections to the office on this machine.
 */
export const EMBEDDED_LAUNCH = { args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-features=LocalNetworkAccessChecks,LocalNetworkAccessChecksWebSockets'] };

/**
 * The same, in a browser that keeps no cookie for a page shown inside a page of another site and
 * sends none from there: what browsers do more and more, and some Teams clients always did. (Taking
 * the cookie off the answers on their way would not do: what hands the answer on keeps the cookie.)
 */
export const EMBEDDED_LAUNCH_NO_COOKIES = { args: [...EMBEDDED_LAUNCH.args, '--test-third-party-cookie-phaseout'] };

/** Someone of the made-up tenant, as Teams knows them. */
export interface TeamsPerson { oid: string; name: string; email: string }
export const teamsPerson = (name: string): TeamsPerson => {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '.');
  return { oid: `oid-${slug}`, name, email: `${slug}@example.test` };
};
export const teamsOwner = (): TeamsPerson => ({ oid: 'oid-olive-owner', name: 'Olive Owner', email: TEAMS_OWNER_EMAIL });

/** The token Teams hands the page of this person. */
export async function teamsToken(p: TeamsPerson, base = TEAMS_BASE): Promise<string> {
  if (!base || !MICROSOFT) throw new Error('global-setup.ts did not start the office that runs as a Teams app');
  const q = new URLSearchParams({ oid: p.oid, name: p.name, email: p.email, host: new URL(base).host });
  return ((await (await fetch(`${MICROSOFT}/token?${q}`)).json()) as { token: string }).token;
}
/** What the office asked of the stand-in for Microsoft so far: on whose behalf it exchanged a token. */
export const microsoftState = async (): Promise<{ exchanges: string[]; appTokens: number; /** Every presence the office set or cleared at Microsoft, oldest first. */ presence: { oid: string; path: string; body: any }[] }> => (await fetch(`${MICROSOFT}/state`)).json() as any;
/** Tells the stand-in for Microsoft something (microsoft/cli.ts): an entry of a calendar, what Teams says about someone, an event of a call. */
export async function toMicrosoft(path: '/event' | '/presence' | '/call' | '/directory', body: unknown): Promise<any> {
  const res = await fetch(MICROSOFT + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const json = await res.json();
  if (!res.ok) throw new Error(`the stand-in for Microsoft answered ${path} with ${res.status}: ${JSON.stringify(json)}`);
  return json;
}
/** Has the stand-in for Microsoft send the office a notice about the subscription to the call of that meeting (`subscriptionRemoved`, `missed`, `reauthorizationRequired`), as Graph would. Answers the office's status. */
export async function lifecycleOf(joinUrl: string, lifecycleEvent: string, office = MEETINGS_BASE): Promise<{ status: number; subscription: string }> {
  const res = await fetch(`${MICROSOFT}/lifecycle`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ joinUrl, office, lifecycleEvent }) });
  const json = await res.json();
  if (!res.ok) throw new Error(`the stand-in for Microsoft answered /lifecycle with ${res.status}: ${JSON.stringify(json)}`);
  return json;
}
/** The id of the subscription the office holds for the call of that meeting, or null. A new one after the office made it anew. */
export const subscriptionOf = async (joinUrl: string): Promise<string | null> => ((await (await fetch(`${MICROSOFT}/subscription?${new URLSearchParams({ joinUrl })}`)).json()) as { id: string | null }).id;
/** The calls of meetings the offices listen to at Microsoft, by their resource. */
export const listenedTo = async (): Promise<string[]> => ((await (await fetch(`${MICROSOFT}/subscriptions`)).json()) as { resources: string[] }).resources;

/** Trades a Teams token for a session from outside any page, as a member of the tenant. For setting a test up. */
export async function tradeAs(p: TeamsPerson, base = TEAMS_BASE): Promise<{ status: number; body: any; call: (method: string, path: string, body?: unknown) => Promise<{ status: number; json: any }> }> {
  const res = await fetch(`${base}/api/auth/teams`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: await teamsToken(p, base) }) });
  const body = await res.json() as any;
  const call = async (method: string, path: string, send?: unknown) => {
    const r = await fetch(base + path, { method, headers: { authorization: `Bearer ${body.session?.token}`, ...(send ? { 'content-type': 'application/json' } : {}) }, body: send ? JSON.stringify(send) : undefined });
    return { status: r.status, json: await r.json().catch(() => null) };
  };
  return { status: res.status, body, call };
}

/** The object id and the tenant a token of the stand-in names. */
function claimsOf(token: string): { oid: string; tid: string } {
  const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')) as { oid: string; tid: string };
  return { oid: claims.oid, tid: claims.tid };
}

/**
 * Teams puts the page away, as when the person clicks on a chat (`beforeUnload` to the Teams library),
 * and waits until the page says it is ready (`readyToUnload`), as Teams does.
 */
export async function suspendInTeams(page: Page): Promise<void> {
  const before = await page.evaluate(() => ((window as any).__asked as string[]).filter(f => f === 'readyToUnload').length);
  await page.evaluate(() => { (document.getElementById('office') as HTMLIFrameElement).contentWindow!.postMessage({ func: 'beforeUnload', args: [] }, '*'); });
  await expect.poll(() => page.evaluate(() => ((window as any).__asked as string[]).filter(f => f === 'readyToUnload').length)).toBe(before + 1);
}
/** Teams shows the page again (`load` to the Teams library), with a deep link to the tab when `subPageId` is given. */
export async function resumeInTeams(page: Page, subPageId?: string): Promise<void> {
  await page.evaluate(sub => {
    (window as any).__subPageId = sub ?? '';
    (document.getElementById('office') as HTMLIFrameElement).contentWindow!.postMessage({ func: 'load', args: [{ entityId: 'office', contentUrl: location.href }] }, '*');
  }, subPageId ?? null);
}

export interface Embedded {
  /** The office, inside the frame. */
  frame: Frame;
  /** What the office asked Teams, by the names of the Teams library, in order. */
  asked: () => Promise<string[]>;
  /** Every trade of a Teams token for a session the page made: the status, and the key it was given. */
  trades: { status: number; key: string | null; code: string | null }[];
  /** Every request of the page to the office: what key it carried, and whether it carried a cookie. */
  requests: { method: string; path: string; key: string | null; cookie: boolean; status: number }[];
  /** Whether the office sent a cookie with an answer to a trade. */
  sentCookie: boolean;
  /** The headers the office sent with its page, as the browser got them. */
  pageHeaders: Record<string, string>;
}

export interface EmbedOptions {
  /** The language Teams says it runs in. */
  locale?: string;
  /** The test moves the clock of the page (`page.clock`). Time passes as usual until it does. */
  clock?: boolean;
  /** Answers of the office from 400 on that belong to this test. */
  expected?: ExpectedResponse[];
  /** The page around the office, when it is not Teams. */
  at?: string;
  /** Where the problems of the page go (the `problems` of the test). */
  problems: string[];
  /** The office in the frame, when it is not the second office of global-setup.ts (`MEETINGS_BASE`). */
  base?: string;
}

/** The page that stands in for Teams: the office in a frame, and the answers of Teams to the Teams library. */
export const teamsPageHtml = (locale: string, base = TEAMS_BASE): string => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>host</title></head>
<body style="margin:0;height:3000px"><div style="height:60px"></div>
<iframe id="office" title="office" src="${base}/?inTeams=1" style="display:block;width:1200px;height:700px;border:0"></iframe>
<script>
  // What Teams answers the Teams library of a page it shows. Each request carries an id, and the answer names it.
  const frame = document.getElementById('office');
  const runtime = JSON.stringify({ apiVersion: 4, isLegacyTeams: false, supports: {} });
  window.__asked = [];
  addEventListener('message', async ev => {
    const m = ev.data;
    if (ev.source !== frame.contentWindow || !m || typeof m.func !== 'string') return;
    window.__asked.push(m.func);
    const answer = (...args) => ev.source.postMessage({ id: m.id, uuidAsString: m.uuidAsString, args }, ev.origin);
    if (m.func === 'initialize') answer('content', 'web', runtime, '2.1.2');
    else if (m.func === 'getContext') {
      // Who is signed in (the object id and the tenant of the token), and where a deep link to the tab points (\`window.__subPageId\`).
      const who = window.__teamsUser ? await window.__teamsUser() : null;
      answer({ locale: ${JSON.stringify(locale)}, theme: 'default', entityId: 'office', frameContext: 'content', hostClientType: 'web', ...(who ? { userObjectId: who.oid, tid: who.tid } : {}), ...(window.__subPageId ? { subEntityId: window.__subPageId } : {}) });
    }
    else if (m.func === 'authentication.getAuthToken') {
      // A test can make Teams slow to hand over a token (\`window.__tokenDelayMs\`).
      if (window.__tokenDelayMs) await new Promise(r => setTimeout(r, window.__tokenDelayMs));
      const token = await window.__teamsToken(); if (token) answer(true, token); else answer(false, 'CancelledByUser');
    }
    else if (m.func === 'executeDeepLink') answer(true);
  });
</script></body></html>`;

/**
 * Opens the office inside the stand-in for Teams, with `person` signed in to Teams (null: Teams
 * hands over no token). Ends when the frame of the office is there; what it shows is up to the test.
 */
export async function openInTeams(page: Page, person: TeamsPerson | null, options: EmbedOptions): Promise<Embedded> {
  const context: BrowserContext = page.context();
  const at = options.at ?? TEAMS_PAGE, base = options.base ?? TEAMS_BASE;
  const out: Embedded = { frame: null as unknown as Frame, asked: () => page.evaluate(() => [...(window as any).__asked as string[]]), trades: [], requests: [], pageHeaders: {}, sentCookie: false };
  // Nothing leaves this machine: what is not the office itself is answered here or cut off.
  await context.route(url => url.hostname !== '127.0.0.1', route => route.abort());
  // The Teams library asks Microsoft which hosts count as Teams. It gets the one of this test.
  await context.route('https://res.cdn.office.net/**', route => route.fulfill({ json: { validOrigins: ['teams.microsoft.com'] } }));
  await context.route(at, route => route.fulfill({ contentType: 'text/html', body: teamsPageHtml(options.locale ?? 'en-us', base) }));
  await page.exposeFunction('__teamsToken', () => (person ? teamsToken(person, base) : null));
  // What Teams tells about the signed-in person in its context: the ids its tokens carry.
  await page.exposeFunction('__teamsUser', async () => (person ? claimsOf(await teamsToken(person, base)) : null));
  watch(page, base, options.problems, options.expected ?? []);
  page.on('response', async res => {
    const url = new URL(res.url());
    if (url.origin !== base) return;
    const request = res.request();
    if (request.isNavigationRequest() && url.pathname === '/') out.pageHeaders = await res.allHeaders().catch(() => ({}));
    if (!url.pathname.startsWith('/api/')) return;
    const headers = await request.allHeaders().catch(() => ({} as Record<string, string>));
    out.requests.push({ method: request.method(), path: url.pathname, key: /^Bearer (.+)$/.exec(headers.authorization ?? '')?.[1] ?? null, cookie: !!headers.cookie, status: res.status() });
    if (url.pathname === '/api/auth/teams') {
      if ((await res.allHeaders().catch(() => ({} as Record<string, string>)))['set-cookie']) out.sentCookie = true;
      const json = await res.json().catch(() => null);
      out.trades.push({ status: res.status(), key: json?.session?.token ?? null, code: json?.code ?? null });
    }
  });
  // A clock the test can set has to be there before the page: the office keeps the clock it finds when it loads.
  if (options.clock) await page.clock.install();
  await page.goto(at);
  const frame = page.frames().find(f => f !== page.mainFrame());
  if (!frame) throw new Error('the page around the office has no frame');
  out.frame = frame;
  return out;
}

/** The office is on screen inside the frame, and what comes up on a first visit is out of the way. */
export async function expectInOfficeEmbedded(frame: Frame, options: { firstVisit?: 'keep' } = {}): Promise<void> {
  await expectInOffice(frame, 20_000);
  // Everyone in these tests is new to the office, so the first visit comes up for each of them.
  await expectFirstVisit(frame);
  if (options.firstVisit !== 'keep') await dismissFirstVisit(frame);
}
