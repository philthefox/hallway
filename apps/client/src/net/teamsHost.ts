/**
 * The office running inside Microsoft Teams, as an app in the sidebar. Teams tells the page who is
 * signed in, so nobody sees a sign-in screen there. The Teams library is only loaded inside Teams.
 */
import { TeamsHostError, messageOf, withTimeout } from './problem.ts';
import { createLinkTarget, detectInTeams, httpsLink, safeStore, targetText, type Target } from './target.ts';

type TeamsJs = typeof import('@microsoft/teams-js');

/**
 * Whether something hosts the page: Teams on the desktop and in a browser shows it in a frame, the
 * Teams mobile apps show it on its own and reach it through a bridge they put on the window.
 */
const hosted: boolean = (() => {
  try {
    const w = window as any;
    return window.self !== window.top || !!w.nativeInterface || !!w.webkit?.messageHandlers?.framelessPostMessage;
  } catch { return true; /* a frame that may not look at its parent is a frame */ }
})();
const store = safeStore(() => sessionStorage);
export const inTeams: boolean = detectInTeams({ search: location.search, hosted, store });

let ready: Promise<TeamsJs> | null = null;
function teams(): Promise<TeamsJs> {
  // Outside Teams nobody answers the library. Give up after a while, or the page would wait forever.
  ready ??= import('@microsoft/teams-js').then(async sdk => {
    await withTimeout(sdk.app.initialize(), 8000, () => new TeamsHostError('no-answer', 'Teams did not answer'));
    // Right after the start and before the page says it is up: Teams keeps only an app it saw register both.
    registerLifecycle(sdk);
    return sdk;
  }).catch(err => { throw err instanceof TeamsHostError ? err : new TeamsHostError('no-answer', messageOf(err)); });
  ready.catch(() => { ready = null; });
  return ready;
}

// ---- suspend and resume ------------------------------------------------------------------------

/**
 * What the page does when Teams puts it away and brings it back. Teams keeps a personal app that
 * registered both handlers in memory for up to half an hour once the person looks at something else
 * (Microsoft Learn, "Enable app suspension for tab app"): the frame is hidden, not unloaded, and
 * shown again with the resume handler. Without the handlers Teams loads the page anew every time.
 */
export interface TeamsLifecycle {
  /** About to be hidden. Teams waits for it (30 seconds at most): keep it short. */
  suspend: () => void | Promise<void>;
  /** Shown again. `subPageId`: what a deep link to the tab points to now, if anything. */
  resume: (at: { entityId: string; subPageId: string | null }) => void | Promise<void>;
}
let lifecycle: TeamsLifecycle | null = null;
/** Set once by the office (net/office.ts). */
export function onTeamsLifecycle(l: TeamsLifecycle): void { lifecycle = l; }

function registerLifecycle(sdk: TeamsJs): void {
  try {
    sdk.app.lifecycle.registerBeforeSuspendOrTerminateHandler(async () => {
      try { await lifecycle?.suspend(); } catch { /* Teams is told it may go on all the same */ }
    });
    sdk.app.lifecycle.registerOnResumeHandler(ctx => { void resumed(sdk, ctx.entityId); });
  } catch { /* a Teams that cannot keep the app: it loads the page anew, as before */ }
}

async function resumed(sdk: TeamsJs, entityId: string): Promise<void> {
  // Teams drops every handler of a suspended app: they are registered again.
  registerLifecycle(sdk);
  if (themeApply) watchTheme(sdk, themeApply);
  let subPageId: string | null = null;
  try { subPageId = (await sdk.app.getContext()).page.subPageId || null; } catch { /* no deep link then */ }
  try { await lifecycle?.resume({ entityId, subPageId }); } catch { /* the page is shown as it is */ }
  // The page is up again: Teams stops waiting for it.
  try { sdk.app.notifySuccess(); } catch { /* already said */ }
}

/**
 * Who Teams shows the page to: the object id and the tenant of the account, from the context Teams
 * hands over without asking Microsoft. Null outside Teams or when it does not say. Not proof of
 * anything: only good to see quickly whether a session the page still holds is that person's.
 */
export async function teamsUser(): Promise<{ oid: string; tid: string } | null> {
  if (!inTeams) return null;
  try {
    const u = (await (await teams()).app.getContext()).user;
    return u?.id && u.tenant?.id ? { oid: u.id, tid: u.tenant.id } : null;
  } catch { return null; }
}

/**
 * A token for the person signed in to Teams, to trade for a session of the office. Fails with a
 * `TeamsHostError` that says whether Teams did not answer at all or did not hand over a token.
 * Teams may leave the question open for ever: the session (session.ts) puts a time limit on it.
 */
export async function teamsToken(): Promise<string> {
  const sdk = await teams();
  try { return await sdk.authentication.getAuthToken(); } catch (err) { throw new TeamsHostError('no-token', messageOf(err)); }
}

/** Tells Teams the page is up, or why it is not. Teams shows its own error page otherwise. */
export async function teamsLoaded(problem?: string): Promise<void> {
  try {
    const sdk = await teams();
    if (problem) sdk.app.notifyFailure({ reason: sdk.app.FailedReason.AuthFailed, message: problem });
    else sdk.app.notifySuccess();
  } catch { /* not inside Teams after all */ }
}

/**
 * Opens a link from a click. A Teams meeting opens in Teams itself when the office runs there.
 * Elsewhere the tab has to be opened while the click is still being handled, or the browser blocks
 * it: so the tab comes first and the address, which may have to be asked for, second.
 */
export async function openLink(url: string | (() => Promise<string | null>)): Promise<boolean> {
  const tab = inTeams ? null : window.open('', '_blank');
  let target: string | null = null;
  // An address that never arrives must not leave an empty tab behind.
  try { target = typeof url === 'string' ? url : await url(); } catch { target = null; }
  // Only an https address is opened, whoever handed it over: never a script, a file or an app of the machine.
  if (!target || !httpsLink(target)) { tab?.close(); return false; }
  if (inTeams) {
    try { await (await teams()).app.openLink(target); return true; } catch { return !!window.open(target, '_blank', 'noopener'); }
  }
  if (!tab) return false;
  tab.opener = null;
  tab.location.href = target;
  return true;
}

export { httpsLink };

/** For links that are plain anchors elsewhere: inside Teams the link is handed to Teams. */
export function inTeamsClick(url: string): ((e: { preventDefault(): void }) => void) | undefined {
  return inTeams ? e => { e.preventDefault(); void openLink(url); } : undefined;
}

// ---- theme -------------------------------------------------------------------------------------

export type Theme = 'light' | 'dark' | 'contrast';
// Teams calls its light theme "default". A theme this page has no colours for falls back to light.
const themeOf = (name: string | undefined): Theme => (name === 'dark' || name === 'contrast' ? name : 'light');

/** Reports the theme of Teams now and every time the user changes it. Does nothing outside Teams. */
let themeApply: ((theme: Theme) => void) | null = null;
async function watchTheme(sdk: TeamsJs, apply: (theme: Theme) => void): Promise<void> {
  try {
    sdk.app.registerOnThemeChangeHandler(name => apply(themeOf(name)));
    apply(themeOf((await sdk.app.getContext()).app.theme));
  } catch { /* Teams did not answer: the page keeps the theme it has */ }
}
export async function watchTeamsTheme(apply: (theme: Theme) => void): Promise<void> {
  if (!inTeams) return;
  themeApply = apply;
  try { await watchTheme(await teams(), apply); } catch { /* Teams did not answer: the page keeps the theme it has */ }
}

/** The language Teams runs in ("de-de"), or null outside Teams and when Teams does not say. */
export async function teamsLocale(): Promise<string | null> {
  if (!inTeams) return null;
  try { return (await (await teams()).app.getContext()).app.locale || null; } catch { return null; }
}

// ---- links into the office ---------------------------------------------------------------------

/**
 * The link that opened the office: `?to=member:<id>` or `?to=room:<areaId>` in a browser, the sub
 * page of the tab inside Teams. `peek()` tells where it points, `done()` uses it up.
 */
export const linkTarget = createLinkTarget({
  search: location.search, store,
  subPage: inTeams ? async () => (await (await teams()).app.getContext()).page.subPageId : undefined,
});
export { targetText, type Target };

/**
 * A link to a person or a room to hand to a colleague. Inside Teams it opens the office in Teams,
 * which takes the id of the Teams app and of its tab: the server tells both (`office.teamsApp`).
 * Without them, and in a browser, it is a plain address of the office.
 */
export function linkTo(target: string, app: { appId: string; entityId: string; linkAppId?: string } | null): string {
  if (inTeams && app) {
    const context = encodeURIComponent(JSON.stringify({ subEntityId: target }));
    // An app published to the catalogue of an organisation is known to Teams by another id than its own.
    return `https://teams.microsoft.com/l/entity/${encodeURIComponent(app.linkAppId || app.appId)}/${encodeURIComponent(app.entityId)}?context=${context}`;
  }
  return `${location.origin}/?to=${target}`;
}

/** Chat and call in Teams with the person behind a work address. */
export const teamsChatLink = (email: string): string => `https://teams.microsoft.com/l/chat/0/0?users=${encodeURIComponent(email)}`;
export const teamsCallLink = (email: string): string => `https://teams.microsoft.com/l/call/0/0?users=${encodeURIComponent(email)}`;
