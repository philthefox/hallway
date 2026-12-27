/**
 * The rules of the wrapper that need no Electron: which office address is accepted, what a link
 * back from the sign-in has to look like, and where the window may go. Kept apart so that
 * test/policy.test.ts can check them without starting the app.
 */

const SCHEME = 'virtualoffice';
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * The Microsoft hosts the window itself may show. Connecting Teams (/api/teams/connect) asks
 * Microsoft for consent with the office's own session, so that trip has to happen inside the
 * window. Signing in does not: that goes through the system browser (RFC 8252).
 */
const MICROSOFT_LOGIN_HOSTS = new Set(['login.microsoftonline.com', 'login.microsoft.com', 'login.live.com', 'account.live.com']);

/** Schemes handed to the operating system when the office links to them. Anything else is dropped. */
const EXTERNAL_SCHEMES = new Set(['https:', 'http:', 'mailto:', 'msteams:']);

/**
 * Checks an office address typed by a person or given in OFFICE_URL / settings.json.
 * Returns `{ ok: true, url }` with the address normalised (no trailing slash, no query or fragment)
 * or `{ ok: false, reason }` where reason is a code the setup page has words for.
 *
 * Only https, except plain http to this machine when `allowLoopbackHttp` (development and tests):
 * the session cookie and the sign-in code travel over this connection.
 */
function checkOfficeUrl(input, { allowLoopbackHttp = false } = {}) {
  let text = String(input ?? '').trim();
  if (!text) return { ok: false, reason: 'empty' };
  // "hallway.example.com" is meant as https.
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) text = `https://${text}`;
  let url;
  try { url = new URL(text); } catch { return { ok: false, reason: 'invalid' }; }
  if (url.username || url.password) return { ok: false, reason: 'credentials' };
  const loopback = LOOPBACK.has(url.hostname);
  if (url.protocol === 'http:') {
    if (!loopback) return { ok: false, reason: 'not_https' };
    if (!allowLoopbackHttp) return { ok: false, reason: 'loopback' };
  } else if (url.protocol !== 'https:') return { ok: false, reason: 'not_https' };
  if (!url.hostname || (!loopback && !url.hostname.includes('.') && !/^\[.*\]$/.test(url.hostname))) return { ok: false, reason: 'invalid' };
  const path = url.pathname.replace(/\/+$/, '');
  return { ok: true, url: `${url.origin}${path}` };
}

const originOf = url => { try { return new URL(url).origin; } catch { return ''; } };

/**
 * Where a navigation of the office window may go:
 *  - 'office'    the office itself: shown in the window
 *  - 'microsoft' the Microsoft sign-in hosts: shown in the window (consent for Teams)
 *  - 'external'  anything else the operating system can open safely: handed to it
 *  - 'drop'      file:, javascript:, data:, custom schemes of other apps: nowhere
 */
function classifyNavigation(target, base) {
  let url;
  try { url = new URL(target); } catch { return 'drop'; }
  const office = originOf(base);
  if (office && url.origin === office) return 'office';
  if (url.protocol === 'https:' && MICROSOFT_LOGIN_HOSTS.has(url.hostname)) return 'microsoft';
  if (EXTERNAL_SCHEMES.has(url.protocol)) return 'external';
  return 'drop';
}

/**
 * Reads `virtualoffice://auth?code=…`, the way back from the sign-in in the browser. Returns the
 * code, or null for anything else (another host, a code of the wrong shape, extra tricks).
 */
function parseAuthLink(link) {
  let url;
  try { url = new URL(String(link)); } catch { return null; }
  if (url.protocol !== `${SCHEME}:` || url.hostname !== 'auth') return null;
  const code = url.searchParams.get('code') ?? '';
  return /^[\w-]{16,64}$/.test(code) ? code : null;
}

/** The link of this app among command-line arguments (Windows and Linux hand it over like that). */
const linkInArgv = argv => (argv ?? []).find(a => typeof a === 'string' && a.toLowerCase().startsWith(`${SCHEME}://`)) ?? null;

/** The office's answer to a permission request: only what the office uses, only for the office. */
const ALLOWED_PERMISSIONS = new Set(['clipboard-sanitized-write', 'notifications']);
const permissionAllowed = (permission, requestingUrl, base) => ALLOWED_PERMISSIONS.has(permission) && classifyNavigation(requestingUrl, base) === 'office';

module.exports = { SCHEME, checkOfficeUrl, classifyNavigation, parseAuthLink, linkInArgv, permissionAllowed, originOf, MICROSOFT_LOGIN_HOSTS };
