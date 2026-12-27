import { describe, expect, it } from 'vitest';
import { FOLLOWED_KEY, HELD_KEY, IN_TEAMS_KEY, LANG_MINE_KEY, RELOADED_KEY, RELOAD_GAP_MS, SIGNED_OUT_KEY, TARGET_KEY, TOUR_KEY, createLinkTarget, detectInTeams, forgetPerson, httpsLink, lagOf, languageToKeep, parseTarget, versionReload, type Store, HINT_KEY, GREETING_KEY } from './target.ts';

function memory(initial: Record<string, string> = {}): Store & { data: Map<string, string> } {
  const data = new Map(Object.entries(initial));
  return { data, getItem: k => data.get(k) ?? null, setItem: (k, v) => { data.set(k, v); }, removeItem: k => { data.delete(k); } };
}

describe('link targets', () => {
  it('are a person or a room, and nothing else', () => {
    expect(parseTarget('member:m_12')).toEqual({ kind: 'member', id: 'm_12' });
    expect(parseTarget('room:7')).toEqual({ kind: 'room', id: '7' });
    for (const bad of [null, undefined, '', 'member:', 'desk:4', 'room:7/../x', 'member:a b', `room:${'x'.repeat(81)}`, 'javascript:alert(1)']) expect(parseTarget(bad)).toBeNull();
  });

  it('survive the address being tidied and a sign-in that leads away and back', async () => {
    const store = memory();
    createLinkTarget({ search: '?to=room:7', store });
    expect(store.data.get(TARGET_KEY)).toBe('room:7');
    // The page loads again without the parameter.
    const again = createLinkTarget({ search: '', store });
    expect(await again.peek()).toEqual({ kind: 'room', id: '7' });
  });

  it('are not used up by looking: only once the link has been followed', async () => {
    const store = memory();
    const link = createLinkTarget({ search: '?to=room:7', store });
    // The office was not connected, so the walk could not be issued. After the reconnect it is still there.
    expect(await link.peek()).toEqual({ kind: 'room', id: '7' });
    expect(await link.peek()).toEqual({ kind: 'room', id: '7' });
    link.done();
    expect(await link.peek()).toBeNull();
    expect(store.data.has(TARGET_KEY)).toBe(false);
    expect(await createLinkTarget({ search: '', store }).peek()).toBeNull();
  });

  it('survive a reconnect while Teams is still being asked', async () => {
    let answer: (sub: string) => void = () => {};
    const link = createLinkTarget({ search: '', store: memory(), subPage: () => new Promise<string>(r => { answer = r; }) });
    const first = link.peek();   // the office is up, Teams has not answered yet
    const second = link.peek();  // the connection dropped and came back in between
    answer('member:m1');
    expect(await first).toEqual({ kind: 'member', id: 'm1' });
    expect(await second).toEqual({ kind: 'member', id: 'm1' });
    link.done();
    expect(await link.peek()).toBeNull();
  });

  it('take what Teams says over the address, ignore nonsense from Teams, and ask Teams again after a failure', async () => {
    expect(await createLinkTarget({ search: '?to=room:7', store: memory(), subPage: async () => 'member:m1' }).peek()).toEqual({ kind: 'member', id: 'm1' });
    expect(await createLinkTarget({ search: '?to=room:7', store: memory(), subPage: async () => 'nonsense' }).peek()).toEqual({ kind: 'room', id: '7' });
    let calls = 0;
    const link = createLinkTarget({ search: '', store: memory(), subPage: async () => { if (++calls === 1) throw new Error('Teams did not answer'); return 'room:3'; } });
    expect(await link.peek()).toBeNull();
    expect(await link.peek()).toEqual({ kind: 'room', id: '3' });
  });

  it('from Teams are followed once per tab: Teams names the same link again after every reload', async () => {
    const store = memory();
    const first = createLinkTarget({ search: '', store, subPage: async () => 'room:7' });
    expect(await first.peek()).toEqual({ kind: 'room', id: '7' });
    // Looking does not remember anything: a reload before the link was followed finds it again.
    expect(store.data.has(FOLLOWED_KEY)).toBe(false);
    expect(await createLinkTarget({ search: '', store, subPage: async () => 'room:7' }).peek()).toEqual({ kind: 'room', id: '7' });
    first.done();
    expect(store.data.get(FOLLOWED_KEY)).toBe('room:7');
    // The page loads again, Teams still names the link, and it is not followed a second time.
    const reloaded = createLinkTarget({ search: '', store, subPage: async () => 'room:7' });
    expect(await reloaded.peek()).toBeNull();
    expect(await reloaded.peek()).toBeNull();
    // And once more after that.
    expect(await createLinkTarget({ search: '', store, subPage: async () => 'room:7' }).peek()).toBeNull();
  });

  it('from Teams that differ from the one followed are followed, and replace what is remembered', async () => {
    const store = memory({ [FOLLOWED_KEY]: 'room:7' });
    const other = createLinkTarget({ search: '', store, subPage: async () => 'member:m1' });
    expect(await other.peek()).toEqual({ kind: 'member', id: 'm1' });
    other.done();
    expect(store.data.get(FOLLOWED_KEY)).toBe('member:m1');
    expect(await createLinkTarget({ search: '', store, subPage: async () => 'member:m1' }).peek()).toBeNull();
    expect(await createLinkTarget({ search: '', store, subPage: async () => 'room:7' }).peek()).toEqual({ kind: 'room', id: '7' });
  });

  it('from Teams are forgotten once Teams names none, and kept while Teams does not answer', async () => {
    const store = memory({ [FOLLOWED_KEY]: 'room:7' });
    await createLinkTarget({ search: '', store, subPage: async () => { throw new Error('Teams did not answer'); } }).peek();
    expect(store.data.get(FOLLOWED_KEY)).toBe('room:7');
    // The app was opened plainly: the same link, used again later, counts as new.
    expect(await createLinkTarget({ search: '', store, subPage: async () => undefined }).peek()).toBeNull();
    expect(store.data.has(FOLLOWED_KEY)).toBe(false);
    expect(await createLinkTarget({ search: '', store, subPage: async () => 'room:7' }).peek()).toEqual({ kind: 'room', id: '7' });
  });

  it('in the address are not held back by what was followed inside Teams, and remember nothing', async () => {
    const store = memory({ [FOLLOWED_KEY]: 'room:7' });
    const link = createLinkTarget({ search: '?to=room:7', store });
    expect(await link.peek()).toEqual({ kind: 'room', id: '7' });
    link.done();
    expect(store.data.get(FOLLOWED_KEY)).toBe('room:7');
    const fresh = memory();
    const plain = createLinkTarget({ search: '?to=room:7', store: fresh });
    await plain.peek(); plain.done();
    expect(fresh.data.size).toBe(0);
  });

  it('a followed link from Teams does not hide one in the address', async () => {
    const store = memory({ [FOLLOWED_KEY]: 'room:7' });
    expect(await createLinkTarget({ search: '?to=member:m2', store, subPage: async () => 'room:7' }).peek()).toEqual({ kind: 'member', id: 'm2' });
  });

  it('ignore an address that names no valid target', async () => {
    const store = memory();
    expect(await createLinkTarget({ search: '?to=desk:1', store }).peek()).toBeNull();
    expect(store.data.size).toBe(0);
  });
});

describe('inside Teams or not', () => {
  it('is yes with ?inTeams=1, and stays yes for the tab while something hosts the page', () => {
    const store = memory();
    expect(detectInTeams({ search: '?inTeams=1', hosted: true, store })).toBe(true);
    expect(detectInTeams({ search: '', hosted: true, store })).toBe(true);
    expect(store.data.get(IN_TEAMS_KEY)).toBe('1');
  });

  it('a browser tab that once saw ?inTeams=1 recovers on the next load', () => {
    const store = memory();
    expect(detectInTeams({ search: '?inTeams=1', hosted: false, store })).toBe(true);
    expect(detectInTeams({ search: '', hosted: false, store })).toBe(false);
    expect(store.data.has(IN_TEAMS_KEY)).toBe(false);
    expect(detectInTeams({ search: '', hosted: true, store })).toBe(false);
  });

  it('is no without the flag, framed or not', () => {
    expect(detectInTeams({ search: '', hosted: true, store: memory() })).toBe(false);
    expect(detectInTeams({ search: '?inTeams=0', hosted: false, store: memory() })).toBe(false);
  });
});

describe('the delay for trying the page on a slow line (?lag=)', () => {
  it('is read in a development build only: an address handed around cannot slow the office people use', () => {
    expect(lagOf('?lag=200', true)).toBe(200);
    expect(lagOf('?lag=200', false)).toBe(0);
    expect(lagOf('?lag=60000&to=room:7', false)).toBe(0);
  });
  it('is a sensible number of milliseconds or nothing', () => {
    expect(lagOf('', true)).toBe(0);
    for (const bad of ['?lag=abc', '?lag=-5', '?lag=', '?lag=Infinity']) expect(lagOf(bad, true)).toBe(0);
    expect(lagOf('?lag=999999', true)).toBe(5000);
  });
});

describe('what the browser keeps about a person', () => {
  it('is gone when they sign out, and what belongs to the device stays', () => {
    const local = memory({ 'vo.lang': 'de', [LANG_MINE_KEY]: '1', [TOUR_KEY]: '["m_1"]' });
    const session = memory({ [TARGET_KEY]: 'member:m_7', [FOLLOWED_KEY]: 'room:3', [IN_TEAMS_KEY]: '1', 'vo.theme': 'dark', 'vo.teamsLocale': 'de-de' });
    forgetPerson(local, session);
    expect([...local.data]).toEqual([['vo.lang', 'de']]);
    expect([...session.data.keys()].sort()).toEqual([IN_TEAMS_KEY, 'vo.teamsLocale', 'vo.theme'].sort());
  });
  it('covers every key the page writes: each is either the person\'s or the device\'s', async () => {
    const { readFileSync, readdirSync } = await import('node:fs');
    const { fileURLToPath } = await import('node:url');
    const root = fileURLToPath(new URL('..', import.meta.url));
    const keys = new Set<string>();
    for (const file of readdirSync(root, { recursive: true }) as string[]) {
      if (!/\.tsx?$/.test(file) || /\.test\.ts$/.test(file)) continue;
      for (const m of readFileSync(`${root}/${file}`, 'utf8').matchAll(/'(vo\.[a-zA-Z.]+)'/g)) keys.add(m[1]);
    }
    const person = [LANG_MINE_KEY, TOUR_KEY, HINT_KEY, GREETING_KEY, TARGET_KEY, FOLLOWED_KEY, HELD_KEY], device = ['vo.lang', 'vo.theme', 'vo.theme.choice', 'vo.teamsLocale', IN_TEAMS_KEY, 'vo.sounds'];
    // About the tab itself, and nobody: when it last loaded itself anew, and that the next sign-in card says "signed out" once.
    const tab = [RELOADED_KEY, SIGNED_OUT_KEY];
    expect([...keys].sort()).toEqual([...person, ...device, ...tab].sort());
  });
});

describe('the language handed up to the office at sign-in', () => {
  const base = { kept: undefined, here: 'de', mine: true, guest: false, settings: true } as const;
  it('is the one chosen in this browser since the last sign-out, when the office keeps none', () => {
    expect(languageToKeep(base)).toBe('de');
  });
  it('is never one left behind by whoever used the browser before', () => {
    // Ada chose German and signed out (which takes the mark away). Bo signs in on the same browser: German stays on screen, and is not made Bo's setting.
    expect(languageToKeep({ ...base, mine: false })).toBeNull();
  });
  it('is nothing where the office keeps one already, for a guest, without a choice, or where the office keeps no settings', () => {
    expect(languageToKeep({ ...base, kept: 'en' })).toBeNull();
    expect(languageToKeep({ ...base, kept: 'de' })).toBeNull();
    expect(languageToKeep({ ...base, guest: true })).toBeNull();
    expect(languageToKeep({ ...base, here: null })).toBeNull();
    expect(languageToKeep({ ...base, settings: false })).toBeNull();
  });
});

describe('links the page opens', () => {
  it('opens an https address and nothing else', () => {
    expect(httpsLink('https://teams.microsoft.com/l/meetup-join/19%3ameeting')).toBe(true);
    for (const bad of ['http://teams.microsoft.com/l/meetup-join/x', 'javascript:alert(1)', 'data:text/html,<script>1</script>', 'file:///etc/passwd', 'msteams://teams.microsoft.com/l/x', '/relative', '', 'https//missing-colon', null, undefined, 7]) expect(httpsLink(bad), String(bad)).toBe(false);
  });
});

describe('a newer version of the office', () => {
  const now = 1_800_000_000_000;
  it('loads the page anew at once when nothing is open', () => {
    expect(versionReload({ dialog: false, lastAt: 0, now })).toBe('reload');
    expect(versionReload({ dialog: false, lastAt: now - RELOAD_GAP_MS, now })).toBe('reload');
  });
  it('waits while a dialog is open: what was typed there is not thrown away', () => {
    expect(versionReload({ dialog: true, lastAt: 0, now })).toBe('hold');
    expect(versionReload({ dialog: true, lastAt: now - 5 * RELOAD_GAP_MS, now })).toBe('hold');
  });
  it('does not load anew twice within a minute, with or without a dialog: the person is asked instead', () => {
    expect(RELOAD_GAP_MS).toBe(60_000);
    expect(versionReload({ dialog: false, lastAt: now - 1000, now })).toBe('ask');
    expect(versionReload({ dialog: true, lastAt: now - 59_999, now })).toBe('ask');
    // A clock that was set back does not lock the page out.
    expect(versionReload({ dialog: false, lastAt: now + 5000, now })).toBe('reload');
  });
});
