/**
 * What the address the page was opened with says: whether it runs inside Teams, and which person or
 * room a link into the office names. Storage and the address are handed in, so this runs in a test.
 */
export interface Store { getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem(key: string): void }

/** Storage may be switched off in a browser: then nothing is kept, and nothing breaks. */
export function safeStore(storage: () => Store): Store {
  return {
    getItem: key => { try { return storage().getItem(key); } catch { return null; } },
    setItem: (key, value) => { try { storage().setItem(key, value); } catch { /* storage is off */ } },
    removeItem: key => { try { storage().removeItem(key); } catch { /* storage is off */ } },
  };
}

export const IN_TEAMS_KEY = 'vo.inTeams';
export const TARGET_KEY = 'vo.to';

/**
 * Whether the page runs inside Teams. The tab is opened with `?inTeams=1`. The office tidies its
 * address afterwards, so the answer is kept for the tab. The kept answer alone is only believed
 * while something hosts the page (a frame, or the bridge of a Teams mobile app): a browser tab that
 * once saw `?inTeams=1` is a plain browser tab again the next time it loads.
 */
export function detectInTeams(env: { search: string; hosted: boolean; store: Store }): boolean {
  if (new URLSearchParams(env.search).get('inTeams') === '1') { env.store.setItem(IN_TEAMS_KEY, '1'); return true; }
  if (env.store.getItem(IN_TEAMS_KEY) !== '1') return false;
  if (env.hosted) return true;
  env.store.removeItem(IN_TEAMS_KEY);
  return false;
}

export interface Target { kind: 'member' | 'room'; id: string }
const TARGET = /^(member|room):([\w.-]{1,80})$/;

/** "member:<id>" or "room:<areaId>", or null for anything else. */
export function parseTarget(text: string | null | undefined): Target | null {
  const m = text ? TARGET.exec(text) : null;
  return m ? { kind: m[1] as Target['kind'], id: m[2] } : null;
}
export const targetText = (t: Target): string => `${t.kind}:${t.id}`;

/** The link Teams named that has been followed already, kept for the tab. */
export const FOLLOWED_KEY = 'vo.to.followed';

/**
 * The target of the link that opened the office. Signing in leads away from the page and back, and
 * the office tidies its address, so the target is kept in storage as well. Looking at it does not
 * use it up: only `done()` does, called once the link has been followed. A connection that drops
 * in between therefore finds the target still there.
 *
 * Teams keeps naming the link it opened the tab with (the sub page) every time the page loads
 * again. A link from Teams that has been followed is therefore remembered for the tab and not
 * followed a second time. A different link, or Teams naming none, clears that memory.
 */
export function createLinkTarget(env: { search: string; store: Store; /** What Teams says the link points to, inside Teams. */ subPage?: () => Promise<string | null | undefined> }) {
  const fromUrl = parseTarget(new URLSearchParams(env.search).get('to'));
  if (fromUrl) env.store.setItem(TARGET_KEY, targetText(fromUrl));
  let done = false;
  let teamsOnly = false;
  let asked: Promise<Target | null> | null = null;
  /** What Teams named, once it has answered: `done()` remembers exactly that. */
  let teamsNamed: Target | null = null;
  const fromTeams = async (): Promise<Target | null> => {
    if (!env.subPage) return null;
    const named = parseTarget(await env.subPage());
    teamsNamed = named;
    const followed = env.store.getItem(FOLLOWED_KEY);
    if (named && followed === targetText(named)) return null;
    // Teams answered with another link or with none: the old one may be followed again when it comes back.
    if (followed) env.store.removeItem(FOLLOWED_KEY);
    return named;
  };
  return {
    /** Where the link points to, or null when there is none or it has been followed. */
    async peek(): Promise<Target | null> {
      if (done) return null;
      // Teams is asked once. If it does not answer, it is asked again the next time.
      asked ??= fromTeams().catch(() => { asked = null; return null; });
      const teams = await asked;
      if (done) return null;
      // After a resume only what Teams names now counts: the address of the page was followed long ago.
      return teamsOnly ? teams : teams ?? fromUrl ?? parseTarget(env.store.getItem(TARGET_KEY));
    },
    /**
     * Teams brought the page back from suspension: a deep link may have been opened meanwhile. Teams
     * is asked again; the one already followed is not followed a second time (`FOLLOWED_KEY`).
     */
    again(): void { done = false; asked = null; teamsOnly = true; },
    /** The link has been followed: it is not followed a second time, not after a reload either. */
    done(): void {
      done = true;
      env.store.removeItem(TARGET_KEY);
      if (teamsNamed) env.store.setItem(FOLLOWED_KEY, targetText(teamsNamed));
    },
  };
}

/**
 * `?lag=200` delays every frame to and from the office by that many milliseconds, to try the page
 * on a slow line. Only in a development build: in the office people use, an address somebody
 * hands around must not be able to slow the page down.
 */
export function lagOf(search: string, dev: boolean): number {
  if (!dev) return 0;
  const ms = Number(new URLSearchParams(search).get('lag') ?? 0);
  return Number.isFinite(ms) && ms > 0 ? Math.min(ms, 5000) : 0;
}

/** Set while the language in `vo.lang` was chosen since the last sign-out: only then is it this person's to hand up to the office. */
export const LANG_MINE_KEY = 'vo.lang.mine';
/** Who has seen the first visit on this device (ui/hints). */
export const TOUR_KEY = 'vo.tour';
/**
 * What the browser keeps about the person who is signed in, as opposed to about the device. Gone
 * at sign-out, so the next person on this browser starts without it. The language itself
 * (`vo.lang`) stays: it is how this device was set, like the theme and what Teams said about itself.
 */
/**
 * Set inside Teams once the page got into the office: the cookie inside Teams is likely still there
 * after a reload, so the page looks for it before it asks Teams (net/session.ts, `quick`). Without
 * it the page does not ask the office for a session it most likely does not have.
 */
export const HELD_KEY = 'vo.teams.held';
/** The office day the evening hint of "Feierabend" was shown on, and the day of the last morning greeting (docs/architecture/08-presence-end-of-day.md): the person's, once a day. */
export const HINT_KEY = 'vo.feierabend.hint';
export const GREETING_KEY = 'vo.feierabend.greeting';
export const PERSON_KEYS = { local: [LANG_MINE_KEY, TOUR_KEY, HINT_KEY, GREETING_KEY], session: [TARGET_KEY, FOLLOWED_KEY, HELD_KEY] } as const;
export function forgetPerson(local: Store, session: Store): void {
  for (const key of PERSON_KEYS.local) local.removeItem(key);
  for (const key of PERSON_KEYS.session) session.removeItem(key);
}

/**
 * The language to hand up to the office at sign-in, or null for none. What the office keeps wins,
 * and guests have no place there. A choice found in the browser is handed up only when it was made
 * since the last sign-out (`mine`): otherwise it may be the choice of whoever used this browser
 * before, and would become the setting of another account.
 */
export function languageToKeep(i: { kept: unknown; here: 'de' | 'en' | null; mine: boolean; guest: boolean; settings: boolean }): 'de' | 'en' | null {
  if (i.kept === 'de' || i.kept === 'en') return null;
  return i.here && i.mine && !i.guest && i.settings ? i.here : null;
}

// ---- links the page opens ------------------------------------------------------------------------

/** Whether an address is one the page opens in a tab or hands to Teams: an https address, and nothing else. */
export function httpsLink(url: unknown): boolean {
  if (typeof url !== 'string') return false;
  try { return new URL(url).protocol === 'https:'; } catch { return false; }
}

// ---- a new version of the page -------------------------------------------------------------------

/** The page loads itself anew for a new version at most this often. */
export const RELOAD_GAP_MS = 60_000;
/** Where the browser keeps when the page last did so, for as long as the tab lives. */
export const RELOADED_KEY = 'vo.reloadedAt';
/** Set for the one page load after the office ended the session of someone who signed out elsewhere: the sign-in card says so. */
export const SIGNED_OUT_KEY = 'vo.signedOut';

/**
 * What to do when the office says the page is of an older version than itself. `reload`: load the
 * page anew, now. `hold`: a dialog is open, and what was typed into it would be gone: a banner
 * says that there is a new version, and the page loads anew when the dialog closes. `ask`: the page
 * did so less than a minute ago and the office still says the same (a proxy may hand out the old
 * page): no loop, the banner offers the reload to the person.
 */
export function versionReload(q: { dialog: boolean; lastAt: number; now: number }): 'reload' | 'hold' | 'ask' {
  if (q.lastAt > 0 && q.now >= q.lastAt && q.now - q.lastAt < RELOAD_GAP_MS) return 'ask';
  return q.dialog ? 'hold' : 'reload';
}
