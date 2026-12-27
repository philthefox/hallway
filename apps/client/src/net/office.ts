import { reducedMotion } from '../ui/kit/motion.ts';
import {
  ACTIONS, Mirror, PING_MS, PROTOCOL_VERSION, RECONNECT, TIMEOUT_MS, compileFloor, decode, encode, isActionName, roomAt,
  type ActionName, type ClientMessage, type CompiledFloor, type GroupRecord, type Layout, type LayoutArea,
  type MeetingRecord, type MemberRecord, type Outfit, type PetRecord, type VisitorRecord, type ServerActionName, type ServerEvent, type ServerMessage, type SpaceRecord,
} from '@vo/shared';
import { t } from '../i18n/index.ts';
import { setDemo } from '../model/demo.ts';
import { bookingsOf, dayAnswer, namedScheduled, type Booking } from '../model/bookings.ts';
import { consentOf, deskAnswer, realMarks, shownOf, switchesOf, type DeskAnswer, type Shown, type Switches } from '../model/office.ts';
import { choiceIsMine, chooseLanguage, chosenLanguage } from '../i18n/start.ts';
import { ui, type SignInProblem, type TeamsChoice } from '../store.ts';
import { contactAnswer } from './problem.ts';
import { createSession, type Trade } from './session.ts';
import { meetingAnswer, rejoinAnswer, roomHasMeeting, teamsAfter, type MeetingAnswer, type RejoinAnswer } from './talk.ts';
import { buildOf, createReporter, type ReportKind } from './report.ts';
import { HELD_KEY, RELOADED_KEY, SIGNED_OUT_KEY, forgetPerson, lagOf, languageToKeep, safeStore, versionReload } from './target.ts';
import { confirmFinal, resumeStep } from './resume.ts';
import { inTeams, linkTarget, onTeamsLifecycle, teamsLoaded, teamsToken, teamsUser } from './teamsHost.ts';
import { suspendSounds } from '../ui/busy/sound.ts';
import { bookingProblem, demoProblemOf, demoWaitMinutes, signInProblemOf, signInReturn, signedOut, teamsReturn, type BookingProblem } from './words.ts';

const params = new URLSearchParams(location.search);
/**
 * What the office wrote into the address on the way back from Microsoft is read once and then
 * taken out of the address, so that a reload or a copied link does not say it again. Everything
 * else in the address (an invitation, where to go) stays.
 */
function takeFromAddress(names: readonly string[]): void {
  const now = new URLSearchParams(location.search);
  let changed = false;
  for (const name of names) { params.delete(name); if (now.has(name)) { now.delete(name); changed = true; } }
  if (!changed) return;
  const rest = now.toString();
  history.replaceState(history.state, '', location.pathname + (rest ? `?${rest}` : '') + location.hash);
}
/** Development aid: `?lag=200` delays every frame in both directions by that many milliseconds. Not in a build for people (`lagOf`). */
const LAG = lagOf(location.search, import.meta.env.DEV);
/** What this browser keeps about the person, as opposed to the device, is dropped when they sign out or are signed out. */
const forgetHere = (): void => forgetPerson(safeStore(() => localStorage), safeStore(() => sessionStorage));

/** Every request to the office, and inside Teams the sign-in and its renewal (session.ts). */
const session = createSession({ fetch: (path, init) => fetch(path, init), teamsToken });
const api = session.api;

/** How connecting Microsoft Teams from inside Teams ended. */
export type TeamsConnectResult = 'connected' | 'consent' | 'unavailable' | 'failed';

export type { MeetingAnswer, RejoinAnswer };

type Listener = (e: ServerEvent) => void;

/** The actions with which the office walks the figure by its own path. */
const OFFICE_WALKS = new Set(['move.toDesk', 'move.toMember', 'social.follow']);

class Office {
  /** How many walks the office was asked to take for the member (to their desk, to someone, after someone): a walk of the page's own gives way to them (input/walk.ts). */
  walksAsked = 0;
  readonly mirror = new Mirror(() => (this.floor ? { floor: this.floor } : null));
  floor: CompiledFloor | null = null;
  layout: Layout | null = null;
  private layoutVersion = '';
  private ws: WebSocket | null = null;
  private lastSeq = 0;
  private lastHeard = 0;
  private attempt = 0;
  private heartbeat = 0;
  private retryTimer = 0;
  /** How long the server asked the page to wait before it connects again (`bye` with `restart`). */
  private retryInMs = 0;
  private stopped = false;
  private tickQueued = false;
  private eventListeners = new Set<Listener>();
  private changeListeners = new Set<() => void>();
  readonly api = api;

  get selfId(): string { return this.mirror.selfId; }
  /** Not stopped: not signed out, removed, or ended for good. */
  get running(): boolean { return !this.stopped; }
  get me(): MemberRecord | undefined { return this.mirror.member(this.mirror.selfId); }
  get space(): SpaceRecord | undefined { return this.mirror.confirmed.get('space', 'main'); }
  get groups(): GroupRecord[] { return [...this.mirror.confirmed.table('group').values()]; }
  myGroup(): GroupRecord | undefined { return this.groups.find(g => g.memberIds.includes(this.selfId)); }
  /** The room a member stands in, as the office sees it too (`roomAt`): its meeting is the one they are offered. */
  roomOf(m: { x: number; y: number; online: boolean } | undefined): LayoutArea | null {
    return m && m.online && this.floor ? roomAt(this.floor, m.x, m.y) : null;
  }
  /** The switches owners set for the whole office. They change while the page is open. */
  get switches(): Switches { return switchesOf(this.space); }
  /** What the page shows because of them and of who decides about Teams (`shownOf`). */
  shown(): Shown {
    const u = ui();
    return shownOf({ switches: this.switches, consent: u.consent, teams: u.teams, guest: this.guest, inTeams, meetingEvents: u.meetingEvents, notifications: u.notifications.available });
  }
  private booked = new WeakMap<object, Booking[]>();
  /** The record of what is booked in a room, or undefined where the office sent none (not linked, or a guest asks). */
  /** A meeting of an Outlook calendar someone is in ('cal:<id>'), as the office tells it to this person: the subject only where they may know it. */
  scheduledMeeting(id: string): MeetingRecord | undefined {
    const table = (this.mirror.confirmed as unknown as { tables: Map<string, Map<string, any>> }).tables.get('meeting');
    const rec = table?.get(id);
    return rec && typeof rec === 'object' ? rec as MeetingRecord : undefined;
  }
  /** The visitor figures of meetings (members only): who is in a meeting without being a member, as a figure with no name. */
  visitors(): VisitorRecord[] {
    const table = (this.mirror.confirmed as unknown as { tables: Map<string, Map<string, any>> }).tables.get('visitor');
    return table ? [...table.values()].filter(r => r && typeof r === 'object' && typeof r.id === 'string') as VisitorRecord[] : [];
  }
  /** The office pet, while the owners have it on: one for everyone, walked by the office. */
  pet(): PetRecord | undefined {
    const rec = (this.mirror.confirmed as unknown as { tables: Map<string, Map<string, any>> }).tables.get('pet')?.get('pet');
    return rec && typeof rec === 'object' && typeof rec.x === 'number' && typeof rec.y === 'number' ? rec as PetRecord : undefined;
  }
  /** Pets the pet: hearts over it for everyone. False when there was no connection to send it on. */
  patPet(): boolean { return this.act('pet.pat', {}); }
  private bookingRecord(areaId: number): { items?: unknown } | undefined {
    const table = (this.mirror.confirmed as unknown as { tables: Map<string, Map<string, any>> }).tables.get('booking');
    if (!table) return undefined;
    return table.get(String(areaId)) ?? table.get(`booking/${areaId}`) ?? [...table.values()].find(r => r?.areaId === areaId);
  }
  /** The meetings booked in a room for the next days, by when they begin. */
  bookings(areaId: number): Booking[] {
    const record = this.bookingRecord(areaId);
    if (!record) return [];
    let list = this.booked.get(record);
    if (!list) { list = bookingsOf(record.items); this.booked.set(record, list); }
    return list.some(x => x.id.startsWith('cal:')) ? this.withScheduled(areaId, list) : list;
  }
  private scheduledNamed = new Map<number, { list: Booking[]; sig: string; out: Booking[] }>();
  /**
   * A room a meeting of a calendar holds comes as a booking without a subject: named here with its
   * subject where this person may know it (`scheduledMeeting`), else just "Meeting". The same list
   * comes back while nothing changed.
   */
  private withScheduled(areaId: number, list: Booking[]): Booking[] {
    const subjects = list.map(x => (x.id.startsWith('cal:') ? this.scheduledMeeting(x.id)?.subject || '' : null));
    const sig = JSON.stringify(subjects), known = this.scheduledNamed.get(areaId);
    if (known && known.list === list && known.sig === sig) return known.out;
    const out = namedScheduled(list, subjects, s => t('meeting.scheduled.subject', { subject: s }), t('meeting.scheduled.room'));
    this.scheduledNamed.set(areaId, { list, sig, out });
    return out;
  }
  /**
   * Whether a room is linked to a mailbox of Outlook and can therefore be booked: the office names
   * those rooms (`bookableRooms`). Null where it does not say (an office from before, or a guest),
   * so the page cannot tell and lets the office answer.
   */
  roomLinked(areaId: number): boolean | null {
    const list = (this.space as { bookableRooms?: unknown } | undefined)?.bookableRooms;
    return Array.isArray(list) ? list.includes(areaId) : null;
  }
  /** Whether a meeting was started for a room, walled or not, with or without a conversation in it. */
  roomMeeting(areaId: number): boolean { return roomHasMeeting(areaId, this.space, this.groups); }
  onEvent(fn: Listener): () => void { this.eventListeners.add(fn); return () => this.eventListeners.delete(fn); }
  private resetListeners = new Set<() => void>();
  /**
   * What the office said before no longer holds: the state starts over from a fresh snapshot (a new
   * connection, which may be to a restarted office where the ids of groups begin anew), or the
   * person signs out. What a page keeps about the office's meetings is forgotten then.
   */
  onReset(fn: () => void): () => void { this.resetListeners.add(fn); return () => this.resetListeners.delete(fn); }
  private reset(): void { for (const fn of this.resetListeners) { try { fn(); } catch { /* one listener does not stop the others */ } } }
  onChange(fn: () => void): () => void { this.changeListeners.add(fn); return () => this.changeListeners.delete(fn); }

  private booting: Promise<void> | null = null;
  /**
   * Finds out who is there and opens the office, or leaves the reason why not in the store. Never
   * fails: the screens only look at the store. `trust` is for right after a sign-in by hand, where
   * the session just made is the one to use and Teams is not asked.
   */
  boot(opts: { trust?: boolean } = {}): Promise<void> {
    this.booting ??= this.start(opts).catch(err => {
      console.error(err);
      ui().set({ phase: 'signin', me: null, problem: 'unreachable', problemDetail: err instanceof Error ? err.message : String(err) });
    }).finally(() => { this.booting = null; });
    return this.booting;
  }

  private async start(opts: { trust?: boolean }): Promise<void> {
    ui().set({ phase: 'loading', problem: null, problemDetail: '', signInError: null, signInDetail: '', signedOut: false });
    // Back from Microsoft: `signin` or `teams` say that something came back, `code` says what.
    const signin = params.get('signin'), back = params.get('teams'), code = params.get('code') ?? '';
    takeFromAddress(['signin', 'teams', 'code']);
    // The desktop wrapper signs in through the system browser and comes back with a one-time code.
    const desktopCode = params.get('desktop_code');
    let desktopProblem: SignInProblem | null = null;
    if (desktopCode) {
      // The secret of the desktop app (PKCE, main.cjs) comes in the fragment; both are taken out of the address at once.
      const verifier = /(?:^#|&)desktop_verifier=([\w-]{43,128})/.exec(location.hash)?.[1] ?? '';
      if (location.hash) history.replaceState(history.state, '', location.pathname + location.search);
      takeFromAddress(['desktop_code']);
      // A code that ran out, was used already or does not match the secret leaves the person at the sign-in, told why.
      try {
        const r = await api('POST', '/api/auth/desktop-exchange', { code: desktopCode, verifier });
        if (r.status !== 200) desktopProblem = r.json?.code === 'blocked' ? 'blocked' : r.status === 429 ? 'rate' : 'expired';
      } catch { desktopProblem = 'offline'; }
    }
    // Inside Teams nobody signs in by hand: Teams vouches for the person in front of it, every time the page starts.
    const byTeams = inTeams && !opts.trust;
    // After a reload inside Teams the session still held is taken up at once when it is the person's
    // Teams shows the page to; Teams vouches behind it (session.ts, `quick`).
    const tab = safeStore(() => sessionStorage);
    const found = await session.start({ teams: byTeams, who: byTeams && tab.getItem(HELD_KEY) === '1' ? teamsUser() : undefined });
    if (byTeams) void teamsLoaded(found.ok ? undefined : found.problem ?? 'no-session');
    if (inTeams) { if (found.ok) tab.setItem(HELD_KEY, '1'); else tab.removeItem(HELD_KEY); }
    if (found.ok) {
      const json = found.me;
      if (found.confirm) void found.confirm.then(t => this.confirmed(t, json.memberId));
      this.teamsApp = json.teamsApp ?? null;
      const teams = json.teams ?? { available: false, connected: false };
      // An office that does not say what the person chose has not asked them: nothing to offer then.
      const choice: TeamsChoice = json.teamsChoice === 'unset' || json.teamsChoice === 'on' || json.teamsChoice === 'off' ? json.teamsChoice : teams.connected ? 'on' : 'off';
      ui().set({
        me: { memberId: json.memberId, name: json.user.name, role: json.role, msName: typeof json.user.msName === 'string' ? json.user.msName : json.user.name, chosenName: !!json.user.chosenName }, methods: (setDemo(!!json.demo), json),
        teams: { available: !!teams.available, connected: !!teams.connected, choice }, consent: consentOf(json.teams), meetingEvents: json.meetingEvents === true,
        notifications: { available: json.notifications?.available === true, enabled: json.notifications?.enabled !== false },
        tourSeen: json.settings?.tourSeen === true,
      });
      this.guest = json.role === 'guest';
      // The language the person chose on another device holds here too. A choice made on this one
      // since the last sign-out, before the office kept any, is handed up once: one left behind by
      // whoever used this browser before is not (`languageToKeep`). Guests keep theirs in the browser alone.
      const kept = json.settings?.lang, here = chosenLanguage();
      if (kept === 'de' || kept === 'en') { if (kept !== here) chooseLanguage(kept, false); }
      const up = languageToKeep({ kept, here, mine: choiceIsMine(), guest: this.guest, settings: !!json.settings });
      if (up) void this.saveSettings({ lang: up });
      // Back from connecting Microsoft Teams. The office says how it went as a code (words.ts).
      if (back) {
        const went = teamsReturn(code);
        ui().toast(went.code ? t('common.code', { text: t(went.key), code: went.code }) : t(went.key), went.ok ? 'info' : 'warn');
      }
      history.replaceState(null, '', location.pathname + (LAG ? `?lag=${LAG}` : ''));
      void this.connect();
      return;
    }
    // The page was loaded anew because the office ended the session of someone who signed out elsewhere: said once.
    const store = safeStore(() => sessionStorage), elsewhere = store.getItem(SIGNED_OUT_KEY) === '1';
    store.removeItem(SIGNED_OUT_KEY);
    ui().set({
      signedOut: elsewhere,
      phase: 'signin', me: null, methods: (setDemo(!!found.answer?.demo), found.answer ?? { devLogin: false, sso: false }),
      problem: found.problem, problemDetail: found.detail,
      ...(r => (r ? { signInError: r.problem, signInDetail: r.detail } : {}))(desktopProblem ? { problem: desktopProblem, detail: '' } : signin ? signInReturn(code) : null),
    });
  }

  /**
   * The trade with Teams behind a session taken up at once has ended. Teams named somebody else: the
   * trade ended the other's session, and the page starts anew as the person Teams named. Teams
   * refused for good: the page goes to the gate, as it would have without the session it held.
   */
  private confirmed(t: Trade, memberId: string, tries = 1): void {
    if (this.stopped) return;
    if (t.ok) { if (typeof t.json?.memberId === 'string' && t.json.memberId !== memberId) location.reload(); return; }
    // Asked again until Teams answers. Teams handing over no token time after time is a no: an account
    // the app is not assigned to must not live on through reloads on the cookie it got once.
    if (!confirmFinal(t.problem, tries)) {
      window.setTimeout(() => void session.trade().then(next => this.confirmed(next, memberId, tries + 1)), Math.max(1000, t.retryIn));
      return;
    }
    safeStore(() => sessionStorage).removeItem(HELD_KEY);
    this.stopped = true;
    clearInterval(this.heartbeat); clearTimeout(this.retryTimer);
    const ws = this.ws;
    this.ws = null;
    try { ws?.close(); } catch { /* closing anyway */ }
    this.reset();
    ui().set({ phase: 'signin', me: null, problem: t.problem, problemDetail: t.detail });
  }

  /**
   * Teams put the page away (net/teamsHost.ts). Nothing changes for anyone else: the connection stays
   * open as long as Teams lets it, and should it close, the office keeps the person where they are
   * (server `holdOf`). Here the map stops drawing and the sounds stop, and the office hears that the
   * page is out of sight, so a knock reaches the person in Teams instead.
   */
  suspended = false;
  suspend(): void {
    this.suspended = true;
    suspendSounds();
    this.sendRaw({ type: 'visible', visible: false });
  }
  /**
   * Teams shows the page again. A lost connection is opened again at once, the session is looked
   * at behind the page, and a deep link opened meanwhile is followed (`resumeStep`).
   */
  resume(at: { subPageId: string | null }): void {
    this.suspended = false;
    const step = resumeStep({ running: this.running, phase: ui().phase, open: this.ws?.readyState === WebSocket.OPEN, silentMs: performance.now() - this.lastHeard });
    if (step === 'nothing') return;
    if (step === 'boot') { void this.boot(); return; }
    if (at.subPageId) { linkTarget.again(); ui().set({ resumed: ui().resumed + 1 }); }
    if (step === 'reconnect') {
      clearTimeout(this.retryTimer); clearInterval(this.heartbeat);
      this.attempt = 0;
      const ws = this.ws;
      this.ws = null;
      try { ws?.close(); } catch { /* it was closing anyway */ }
      void this.connect();
    } else {
      this.sendRaw({ type: 'visible', visible: document.visibilityState !== 'hidden' });
      void this.checkSession();
    }
  }
  /** Whether the session still is this person's, asked behind the page. Renewed through Teams where it ran out (session.ts). */
  private async checkSession(): Promise<void> {
    let r: { status: number; json: any; renewal?: { problem: any; detail: string; final: boolean } };
    try { r = await api('GET', '/api/me'); } catch { return; }
    if (this.stopped) return;
    if (r.status === 200) { if (r.json?.memberId && this.selfId && r.json.memberId !== this.selfId) location.reload(); return; }
    if (r.status === 401 && r.renewal?.final) {
      this.stopped = true;
      clearInterval(this.heartbeat); clearTimeout(this.retryTimer);
      this.ws?.close(); this.ws = null;
      ui().set({ phase: 'signin', me: null, problem: r.renewal.problem, problemDetail: r.renewal.detail });
    }
  }

  /**
   * Deletes the account of the person for good. When the office did it, this page is over: it shows
   * the end screen and does not come back, whether or not the goodbye of the office still arrived.
   */
  async deleteAccount(): Promise<{ ok: true } | { ok: false; status: number; json: any }> {
    let r: { status: number; json: any };
    try { r = await api('DELETE', '/api/me?confirm=delete'); } catch { return { ok: false, status: 0, json: null }; }
    if (r.status !== 200) return { ok: false, status: r.status, json: r.json };
    this.stopped = true;
    clearInterval(this.heartbeat); clearTimeout(this.retryTimer);
    this.ws?.close();
    session.forget();
    forgetHere();
    ui().set({ phase: 'ended', endReason: 'deleted', dialog: null, selected: null, picking: null });
    return { ok: true };
  }

  private reporter = createReporter(report => {
    void fetch('/api/client-error', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(report), keepalive: true, credentials: 'same-origin' }).catch(() => { /* the report is lost */ });
  }, buildOf(import.meta.url));
  /** Tells the office about an error nobody caught: one line in its server log, nothing about the person (net/report.ts). */
  report(kind: ReportKind, err: unknown): void { this.reporter(kind, err); }
  /**
   * The page broke while it was drawn and shows a sentence instead of the office. The connection is
   * closed and not opened again: the person would otherwise stay shown as present, to everyone,
   * for as long as the broken page stays open.
   */
  crashed(err: unknown): void {
    this.stopped = true;
    clearInterval(this.heartbeat); clearTimeout(this.retryTimer);
    const ws = this.ws;
    this.ws = null;
    try { ws?.close(); } catch { /* it was closing anyway */ }
    this.report('render', err);
  }

  /**
   * The office runs a newer version than this page. The page loads itself anew, unless a dialog is
   * open (what was typed there would be lost: then when it closes) or it did so a moment ago
   * (`versionReload`). Until then the connection stays closed and a banner says what is up.
   */
  private newVersion(): void {
    const store = safeStore(() => sessionStorage);
    const go = (): boolean => {
      const what = versionReload({ dialog: !!ui().dialog, lastAt: Number(store.getItem(RELOADED_KEY)) || 0, now: Date.now() });
      if (what !== 'reload') return what === 'hold';
      store.setItem(RELOADED_KEY, String(Date.now()));
      location.reload();
      return false;
    };
    this.stopped = true;
    clearInterval(this.heartbeat); clearTimeout(this.retryTimer);
    if (!go() && ui().newVersion) return;
    ui().set({ newVersion: true });
    if (this.versionTimer) return;
    // Looked at again while the banner stands: the dialog closes at some point, and the minute passes.
    this.versionTimer = window.setInterval(() => { if (!ui().dialog) go(); }, 1000);
  }
  private versionTimer = 0;
  /** Loads the page anew because the person asked for it on the banner. */
  reloadNow(): void { safeStore(() => sessionStorage).setItem(RELOADED_KEY, String(Date.now())); location.reload(); }

  /** Whether the person is a guest: the office keeps no settings for guests. */
  private guest = false;
  /**
   * What a person sets for themselves and the office keeps for every device: Teams notifications,
   * that the tour has been seen, the language. Says whether it was kept. Never fails.
   */
  /**
   * Chooses the name one is shown by (`name`), or goes back to the one Microsoft gives (null). On
   * success what the page knows about the person follows: the name comes with the member record.
   */
  async rename(name: string | null): Promise<{ ok: true } | { ok: false; status: number; json: any }> {
    let r: { status: number; json: any };
    try { r = await api('POST', '/api/me/name', { name }); } catch { return { ok: false, status: 0, json: null }; }
    if (r.status !== 200) return { ok: false, status: r.status, json: r.json };
    const me = ui().me;
    if (me) ui().set({ me: { ...me, name: name === null || name.trim() === me.msName ? me.msName ?? me.name : name.trim().replace(/\s+/g, ' '), chosenName: !(name === null || name.trim() === me.msName) } });
    return { ok: true };
  }
  async saveSettings(settings: { teamsNotifications?: boolean; tourSeen?: boolean; lang?: 'de' | 'en' | null }): Promise<boolean> {
    try { return (await api('POST', '/api/me/settings', settings)).status === 200; } catch { return false; }
  }
  /** The same for what only members have a place for at the office. A guest's stays in the browser, and that counts as kept. */
  async rememberForMember(settings: { tourSeen?: boolean; lang?: 'de' | 'en' | null }): Promise<boolean> {
    return this.guest || ui().phase !== 'live' ? true : this.saveSettings(settings);
  }

  /**
   * Gives a desk to a member, frees one, or takes and gives back one's own, over HTTP: the office
   * answers whether it did, and why not (`deskAnswer`). Never fails.
   */
  async desk(what: 'assign' | 'unassign' | 'claim' | 'release', areaId: number, memberId?: string): Promise<DeskAnswer> {
    try {
      const r = await api('POST', `/api/desks/${areaId}/${what}`, what === 'assign' ? { memberId } : undefined);
      return deskAnswer(r.status, r.json);
    } catch { return { ok: false, problem: 'offline', code: '' }; }
  }

  /** Books a room. The office creates the meeting at Microsoft and says what stands in the way otherwise. Never fails. */
  /**
   * Books a room. The answer carries the id of the booking, so that it can be taken back at once
   * (`cancelBooking`); empty when the office named none. No time limit on this side: the office waits
   * for Microsoft up to about two minutes and always answers, and giving up earlier here would leave
   * a booking that may still be made. Whoever calls shows that it takes long (ui/pane/Booking.tsx).
   */
  async book(areaId: number, body: { start: string; end: string; subject: string; attendees: string[] }): Promise<{ ok: true; id: string } | ({ ok: false } & BookingProblem)> {
    try {
      const r = await api('POST', `/api/rooms/${areaId}/bookings`, body);
      const id = (r.json as { booking?: { id?: unknown } } | null)?.booking?.id;
      return r.status === 200 || r.status === 201 ? { ok: true, id: typeof id === 'string' ? id : '' } : { ok: false, ...bookingProblem(r.status, r.json) };
    } catch { return { ok: false, problem: 'offline', code: '', taken: null }; }
  }

  /** Cancels a booked meeting: for who booked it, and for owners. Never fails. */
  /**
   * Which of the bookings of a room are this person's to walk into: they organise them or are
   * invited. The record of a room is the same for everyone and does not say, so the office is asked.
   * Null when it did not answer (a guest is not told anything about bookings).
   */
  async invitedTo(areaId: number): Promise<Set<string> | null> {
    try {
      const r = await api('GET', `/api/rooms/${areaId}/bookings`);
      if (r.status !== 200 || !Array.isArray(r.json?.bookings)) return null;
      return new Set((r.json.bookings as any[]).filter(b => b?.invited === true && typeof b.id === 'string').map(b => b.id as string));
    } catch { return null; }
  }

  /**
   * What is booked in a room on a day, as far as the office or Microsoft knows (`dayAnswer`): for a
   * day the office has not read it asks Microsoft when the room is taken. Null when the office did not answer.
   */
  async bookedOn(areaId: number, day: string, from: Date, to: Date): Promise<ReturnType<typeof dayAnswer> | null> {
    try {
      const r = await api('GET', `/api/rooms/${areaId}/bookings?day=${day}&from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(to.toISOString())}`);
      return r.status === 200 ? dayAnswer(r.json, areaId) : null;
    } catch { return null; }
  }

  async cancelBooking(areaId: number, id: string): Promise<{ ok: true } | ({ ok: false } & BookingProblem)> {
    try {
      const r = await api('DELETE', `/api/rooms/${areaId}/bookings/${encodeURIComponent(id)}`);
      return r.status === 200 || r.status === 204 ? { ok: true } : { ok: false, ...bookingProblem(r.status, r.json) };
    } catch { return { ok: false, problem: 'offline', code: '', taken: null }; }
  }

  get inviteToken(): string | null { return params.get('invite'); }
  readonly inTeams = inTeams;
  /**
   * The office as an app in Teams, for links into Teams: the app's id and the id of its tab. Null
   * where the server does not offer the app. `linkAppId` is the id links have to carry when it is
   * not the app's own, as for an app published to the catalogue of the organisation.
   */
  teamsApp: { appId: string; entityId: string; linkAppId?: string } | null = null;

  /**
   * The Teams meeting for where the person stands: the room's inside walls, the conversation's
   * otherwise. The first to ask starts it. The link comes from here and from nowhere else. Never fails.
   */
  /**
   * The meeting of where the person stands: made or opened, as at a press. With `opened`, the page
   * says instead that it opened that link (kept for that place, net/prepare.ts): the office opens
   * the meeting only if it is still the one of where the person stands, and answers 409 otherwise.
   */
  async meeting(opened?: { key: string; url: string }): Promise<MeetingAnswer> {
    try {
      const r = await api('POST', '/api/teams/meeting', opened ? { opened } : undefined);
      return meetingAnswer(r.status, r.json, r.retryAfter);
    } catch { return { ok: false, problem: 'offline', wait: 0 }; }
  }

  /**
   * The link of a meeting the person is in ('room:<areaId>' or 'cal:<id>'), to go back to it in
   * Teams after walking out of its room. The office hands it out only for a meeting it knows them to
   * be in, or one of a calendar they are invited to: else `not_inside`. `rate_limited` comes with
   * the seconds to wait, `offline` when the office did not answer. Never fails.
   */
  async rejoin(meeting: string): Promise<RejoinAnswer> {
    try {
      const r = await api('POST', '/api/teams/meeting/rejoin', { meeting });
      return rejoinAnswer(r.status, r.json, r.retryAfter);
    } catch { return { ok: false, code: 'offline', wait: 0 }; }
  }

  /**
   * The same meeting, prepared ahead while the person stands still (net/prepare.ts). The office
   * tells nobody about it. Null when it prepared none, for whatever reason: the press then asks.
   */
  async prepareMeeting(): Promise<MeetingAnswer | null> {
    try {
      const r = await api('POST', '/api/teams/meeting/prepare');
      const answer = r.status === 200 && r.json?.url ? meetingAnswer(r.status, r.json) : null;
      return answer?.ok ? answer : null;
    } catch { return null; }
  }

  /**
   * The work address of a colleague, to write to them in Teams. `keep` says whether the answer may be
   * remembered: an address and a plain "none known" may, a refusal for now or no answer may not.
   */
  async contact(memberId: string): Promise<{ email: string | null; keep: boolean }> {
    const r = await api('GET', `/api/members/${encodeURIComponent(memberId)}/contact`);
    return contactAnswer(r.status, r.json);
  }

  /**
   * Connects Microsoft Teams for the person from inside Teams: a fresh token from Teams is handed to
   * the office, which asks Microsoft for the permissions on their behalf. In a browser the person is
   * sent to Microsoft instead (`/api/teams/connect`).
   */
  async connectTeams(): Promise<TeamsConnectResult> {
    try {
      const token = await session.teamsToken();
      const r = await api('POST', '/api/teams/connect-embedded', { token });
      if (r.status === 200 && r.json?.connected) {
        ui().set({ teams: { available: true, connected: true, choice: 'on' } });
        return 'connected';
      }
      return r.json?.code === 'consent_required' ? 'consent' : r.json?.code === 'teams_unavailable' ? 'unavailable' : 'failed';
    } catch { return 'failed'; }
  }

  /** "Not now": the office does not ask again. Connecting stays possible in the settings. */
  async declineTeams(): Promise<void> {
    ui().set({ teams: { ...ui().teams, choice: 'off' } });
    try { await api('POST', '/api/teams/decline'); } catch { /* asked again the next time, no harm done */ }
  }

  async disconnectTeams(): Promise<boolean> {
    try {
      const r = await api('POST', '/api/teams/disconnect');
      if (r.status !== 200) return false;
      ui().set({ teams: { available: true, connected: false, choice: 'off' } });
      return true;
    } catch { return false; }
  }

  /** Signing in by name. Never fails: what went wrong is left in the store for the card to show. */
  async devLogin(name: string): Promise<void> {
    try {
      const r = await api('POST', '/api/auth/dev', { name });
      if (r.status !== 200) { ui().set({ signInError: signInProblemOf(r.status, r.json, false), signInDetail: '' }); return; }
    } catch { ui().set({ signInError: 'offline', signInDetail: '' }); return; }
    await this.boot({ trust: true });
  }

  /** Coming into the public demo with a name and an outfit. Never fails: what went wrong is left in the store for the card to show. */
  async demoJoin(name: string, outfit: Outfit): Promise<void> {
    try {
      const r = await api('POST', '/api/demo/join', { name, outfit });
      if (r.status !== 200) { ui().set({ signInError: demoProblemOf(r.status, r.json, r.retryAfter), signInDetail: '', signInWait: demoWaitMinutes(r.json, r.retryAfter) }); return; }
    } catch { ui().set({ signInError: 'offline', signInDetail: '' }); return; }
    await this.boot({ trust: true });
  }

  async acceptInvite(name: string): Promise<void> {
    try {
      const r = await api('POST', '/api/invites/accept', { token: this.inviteToken, name });
      if (r.status !== 200) { ui().set({ signInError: signInProblemOf(r.status, r.json, true), signInDetail: '' }); return; }
    } catch { ui().set({ signInError: 'offline', signInDetail: '' }); return; }
    params.delete('invite');
    await this.boot({ trust: true });
  }

  /**
   * Signs out. The office is asked first and the page only lets go once it has answered: a sign-out
   * that never reached the office would leave the session alive behind a page that looks signed
   * out. An answer is not a yes: only one that says the session is gone counts (`signedOut`). Says
   * false when it did not work, and the office stays open as it was.
   */
  async logout(): Promise<boolean> {
    try { if (!signedOut((await api('POST', '/api/auth/logout')).status)) return false; } catch { return false; }
    this.stopped = true;
    this.reset();
    this.ws?.close();
    session.forget();
    forgetHere();
    location.href = '/';
    return true;
  }

  private async connect(): Promise<void> {
    if (this.stopped) return;
    ui().set({ phase: this.attempt ? 'reconnecting' : 'connecting' });
    try {
      const token = await api('POST', '/api/socket-token');
      if (token.status === 401) {
        // The session ran out. Inside Teams the sign-in page of Microsoft cannot be shown in a frame,
        // so there is no redirect to try. Elsewhere, with single sign-on, a silent redirect renews it.
        if (session.renewable) {
          // Teams was asked to vouch again. A hiccup on the way (Teams slow, the office busy or asking
          // to wait) is a lost connection, tried again like one. Only a clear no ends the session.
          const renewal = token.renewal ?? { problem: 'no-session' as const, detail: '', final: true };
          if (!renewal.final) throw new Error('the session could not be renewed yet');
          ui().set({ phase: 'signin', me: null, problem: renewal.problem, problemDetail: renewal.detail });
          return;
        }
        if (ui().methods.sso && !inTeams) { location.href = '/api/auth/start?silent=1'; return; }
        ui().set({ phase: 'signin', me: null, problem: inTeams ? 'no-session' : null, problemDetail: '' });
        return;
      }
      if (token.status !== 200) throw new Error('no socket token');
      if (!this.layout) {
        const layout = await api<Layout>('GET', '/api/layout');
        if (layout.status !== 200) throw new Error('no layout');
        this.layout = layout.json;
        this.floor = compileFloor(layout.json);
      }
      const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
      ws.binaryType = 'arraybuffer';
      this.ws = ws;
      ws.onopen = () => this.sendRaw({ type: 'hello', token: token.json.token, spaceId: 'main', clientVersion: PROTOCOL_VERSION, visible: document.visibilityState === 'visible' && !this.suspended, ...(inTeams ? { embedded: true } : {}), ...(reducedMotion() ? { still: true } : {}) });
      ws.onmessage = ev => {
        const msg = decode<ServerMessage>(ev.data as ArrayBuffer);
        if (LAG) setTimeout(() => this.receive(ws, msg), LAG); else this.receive(ws, msg);
      };
      ws.onclose = () => { if (this.ws === ws) this.lost(); };
    } catch {
      this.lost();
    }
  }

  private lost(): void {
    this.ws = null;
    clearInterval(this.heartbeat);
    if (this.stopped) return;
    ui().set({ phase: 'reconnecting' });
    const base = Math.min(RECONNECT.capMs, RECONNECT.startMs * Math.pow(RECONNECT.factor, this.attempt++));
    // A server that is being replaced says when to come back: not before that, and not everyone in the same instant.
    const delay = Math.max(base * (1 + (Math.random() * 2 - 1) * RECONNECT.jitter), this.retryInMs * (1 + Math.random() * RECONNECT.jitter));
    this.retryInMs = 0;
    clearTimeout(this.retryTimer);
    this.retryTimer = window.setTimeout(() => void this.connect(), delay);
  }

  private receive(ws: WebSocket, msg: ServerMessage): void {
    if (this.ws !== ws) return;
    this.lastHeard = performance.now();
    switch (msg.type) {
      case 'welcome':
        this.mirror.selfId = msg.memberId;
        ui().set({ permissions: msg.permissions });
        clearInterval(this.heartbeat);
        this.heartbeat = window.setInterval(() => this.beat(), PING_MS);
        break;
      case 'snapshot':
        if (msg.part === 1) { this.mirror.reset(); this.reset(); }
        // What is booked in a room is kept by the room: a record that names none of its own is given the room's.
        for (const b of msg.records.booking ?? []) if (b && b.id === undefined && b.areaId !== undefined) b.id = String(b.areaId);
        this.mirror.loadSnapshot(msg.records);
        this.lastSeq = msg.seq;
        if (msg.last) {
          this.attempt = 0;
          const space = this.space;
          if (space && this.layoutVersion && space.layoutVersion !== this.layoutVersion) { location.reload(); return; }
          this.layoutVersion = space?.layoutVersion ?? '';
          const me = this.me;
          if (me) ui().set({ phase: 'live', restarting: false, me: { memberId: me.id, name: me.name, role: me.role, msName: me.msName || me.name, chosenName: !!me.msName } });
          this.changed();
        }
        break;
      case 'delta':
        // A gap means a lost frame: start over with a fresh snapshot.
        if (msg.seq !== this.lastSeq + 1) { ws.close(); return; }
        this.lastSeq = msg.seq;
        this.mirror.applyDelta(msg.patches, msg.acks);
        for (const e of msg.events ?? []) {
          // What the office learned about the person's Teams without this page asking.
          if (e.kind === 'teams') ui().set(teamsAfter(ui(), e));
          for (const fn of this.eventListeners) fn(e);
        }
        if (msg.patches.length || msg.acks.length) this.changed();
        if (this.space && this.layoutVersion && this.space.layoutVersion !== this.layoutVersion) void this.relayout(this.space.layoutVersion);
        break;
      case 'ping':
        ui().set({ rtt: Math.round(performance.now() - msg.t) });
        break;
      case 'bye':
        // The connection closes next and is opened again like any that was lost. The banner says why.
        if (msg.reason === 'restart') { this.retryInMs = Math.min(60_000, Math.max(0, Number(msg.retryInMs) || 0)); ui().set({ restarting: true }); break; }
        if (msg.reason === 'timeout') break;
        if (msg.reason === 'version') { this.ws = null; ws.close(); this.newVersion(); return; }
        if (msg.reason === 'auth') {
          this.ws = null; ws.close();
          // Inside Teams, Teams vouches for the person again, as for any session that ran out.
          if (inTeams || session.renewable) { this.lost(); return; }
          // Elsewhere the person signed out, here or in another window. Signing them in again behind
          // their back through the single sign-on would undo that: they are shown the way in instead.
          // The page is loaded anew, as after signing out here: nothing of the person stays in it
          // (who they are, what they may do, their Teams, what the office sent). The card says why.
          this.stopped = true;
          this.reset();
          clearInterval(this.heartbeat); clearTimeout(this.retryTimer);
          session.forget();
          forgetHere();
          safeStore(() => sessionStorage).setItem(SIGNED_OUT_KEY, '1');
          location.href = '/';
          return;
        }
        this.stopped = true;
        ui().set({ phase: 'ended', endReason: msg.reason });
        break;
    }
  }

  private beat(): void {
    if (!this.ws) return;
    if (performance.now() - this.lastHeard > TIMEOUT_MS) { this.ws.close(); return; }
    this.sendRaw({ type: 'ping', t: performance.now(), lastSeq: this.lastSeq });
  }

  visible(visible: boolean): void { if (ui().phase === 'live') this.sendRaw({ type: 'visible', visible }); }

  private sendRaw(msg: ClientMessage): void {
    const ws = this.ws;
    if (!ws) return;
    const go = () => { if (ws.readyState === WebSocket.OPEN) ws.send(encode(msg)); };
    if (LAG) setTimeout(go, LAG); else go();
  }

  /**
   * The floor plan changed while the page is open. Where only the marks of real rooms differ (an
   * owner ticked one), they are taken over as they are. Anything else needs the page anew.
   */
  private async relayout(version: string): Promise<void> {
    this.layoutVersion = version;
    try {
      const fresh = await api<Layout>('GET', '/api/layout');
      const marks = fresh.status === 200 && this.layout ? realMarks(this.layout, fresh.json) : null;
      if (!marks || !this.layout) { location.reload(); return; }
      for (const area of this.layout.areas) { if (marks.has(area.id)) area.real = true; else delete area.real; }
      this.changed();
    } catch { location.reload(); }
  }

  private changed(): void {
    for (const fn of this.changeListeners) fn();
    if (this.tickQueued) return;
    this.tickQueued = true;
    requestAnimationFrame(() => { this.tickQueued = false; ui().set({ tick: ui().tick + 1 }); });
  }

  get connected(): boolean { return this.ws?.readyState === WebSocket.OPEN && ui().phase === 'live'; }

  /**
   * Sends an action. Predictable ones show at once, the others when the server answers. Says
   * whether it was sent: without a connection nothing goes out, and whoever tells the person
   * "done" has to know that (a wave, a knock, a saved look).
   */
  act<N extends ActionName>(name: N, args: Parameters<(typeof ACTIONS)[N]['predict']>[2]): boolean;
  act(name: ServerActionName, args?: Record<string, unknown>): boolean;
  act(name: string, args: any = {}): boolean {
    if (!this.connected) return false;
    const tx = isActionName(name) ? this.mirror.act(name, args) : this.mirror.serverTx();
    if (!tx) return false;
    if (OFFICE_WALKS.has(name)) this.walksAsked++;
    this.sendRaw({ type: 'act', tx, name, args });
    if (isActionName(name)) this.changed();
    return true;
  }
}

export const office = new Office();

// Teams keeps the page when the person looks elsewhere, and shows it again (net/teamsHost.ts).
onTeamsLifecycle({ suspend: () => office.suspend(), resume: at => office.resume(at) });

office.onChange(() => window.voDesktop?.setStatus(office.me?.status ?? ''));

// The office is told whether the page is in front of the person: while it is not, a knock or a wave may reach them in Teams instead.
document.addEventListener('visibilitychange', () => office.visible(document.visibilityState === 'visible'));

// A handle for the console while developing.
if (import.meta.env.DEV) (window as any).office = office;
