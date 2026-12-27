/**
 * Notifications in the activity feed of Microsoft Teams, for what a person would otherwise miss:
 * someone knocks on their locked conversation, waves at them, or a guest waits to be let in.
 *
 * Sent only to someone who is not looking at the office: no page open, or a page that said it is
 * in the background (`visible` on the state socket). Whoever has the office in front of them sees
 * the knock there, and is not told twice.
 *
 * The office sends as the application (client credentials, application permission
 * TeamsActivity.Send), so the person who knocks needs no Teams connection. The recipient is named
 * by their Entra object id and must have the office installed as an app in Teams: Graph answers
 * 403 or 404 otherwise, which is remembered for a day and not tried again. A 403 that is about the
 * office itself (the permission was not granted) is told apart from that: see `appRefused`.
 *
 * What is sent carries no sentence: an activity type (`knock`, `wave`, `guestWaiting`) and who it
 * is from. Teams makes the text from the app package (apps/teams-app/src/build.ts), in the
 * language of the reader. The link leads into the office, to that person. Of a member the name is
 * sent, cleaned (`actorName`). Of a guest never: a guest types their own name, and it would stand
 * in the Teams of people who have not let them in yet. A guest is "A guest".
 *
 * Nothing here is waited for and nothing here may fail loudly: a notification that is not sent is
 * a knock that was only seen in the office.
 */
import * as oidc from 'openid-client';
import type { Nudge } from './runtime.ts';
import { withoutLinks } from './meeting-events.ts';

/** The tab of the app in Teams, as the app package names it (apps/teams-app/src/build.ts). */
export const TEAMS_ENTITY_ID = 'office';
/** The activity types of the app package. Whatever is sent has to be one of them. */
export const ACTIVITY_TYPES: Record<Nudge, string> = { knock: 'knock', wave: 'wave', guestWaiting: 'guestWaiting' };

export interface NotifySettings {
  graphUrl: string; path: string; scope: string; appName: string; pairMs: number; perRecipientHour: number; perSenderHour: number; unreachableMs: number;
  /** The language of the label for a guest while the reader has chosen none (DEFAULT_LANG). */
  lang?: 'de' | 'en';
}
/** Who a notification is for or from, as the office knows them. */
export interface NotifyPerson {
  memberId: string; userId: string; name: string; role: string; provider: string; tenantId: string; subject: string; notify: boolean; blocked: boolean;
  /** The language the person chose for the office ('de', 'en'), '' when they left it to the browser. */
  lang?: string;
}
export interface NotifyHooks {
  /** A token for Graph as the application, or null when there is none to be had right now. */
  token(scope: string): Promise<string | null>;
  person(memberId: string): NotifyPerson | undefined;
  /** Whether the member has the office open in front of them. */
  watching(memberId: string): boolean;
  /** One line in the log. Never a link or a token. */
  audit(action: string, fields: Record<string, unknown>): void;
}
/** Why a notification was not sent. For tests and for the log. */
export type NotSent = 'watching' | 'guest' | 'not_microsoft' | 'opted_out' | 'blocked' | 'unreachable' | 'pair_limit' | 'recipient_limit' | 'sender_limit' | 'paused' | 'stopped';

const HOUR = 3600000;
/** How long nothing is sent after Microsoft refused the office itself, or gave it no token. */
const APP_PAUSE_MS = 15 * 60000;
/**
 * This many different people in a row refused with 403, and nobody reached in between: that is not
 * three people without the app, it is the office that may not send. Whatever Microsoft wrote.
 */
const REFUSED_IN_A_ROW = 3;
/** What a 403 that is about the office and not about the recipient says: a permission or consent is missing. */
const APP_REFUSAL = /missing role|permission|consent|scope|roles? claim|not authorized to (?:call|perform)|authorization_requestdenied|accessdenied|invalidauthenticationtoken/i;

/** Who a notification is from when that is not to be said by name, in the language of whoever reads it. */
const LABELS = { de: { guest: 'Ein Gast', someone: 'Jemand' }, en: { guest: 'A guest', someone: 'Someone' } } as const;
/**
 * A name as it may stand in someone's Teams: letters of any script, spaces, hyphens, apostrophes,
 * and digits next to letters. Everything else goes: a dot or a slash makes a name into something
 * Teams shows as a link, and a name of digits only is a phone number or a code. At most 60
 * characters. Empty when nothing of a name is left.
 */
export function actorName(name: string): string {
  const cleaned = name.normalize('NFC').replace(/[\u2019\u02BC]/g, "'").replace(/[^\p{L}\p{M}\p{Nd} '-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 60).trim();
  return /\p{L}/u.test(cleaned) ? cleaned : '';
}

export class TeamsNotifier {
  /** The clock. Replaced in tests, so that nothing there has to wait for time to pass. */
  now: () => number = Date.now;
  /** Per sender and recipient: when the last notification went out. */
  private pairs = new Map<string, number>();
  /** Per recipient and per sender: when each notification of the last hour went out. */
  private toRecipient = new Map<string, number[]>();
  private fromSender = new Map<string, number[]>();
  /** Recipients Graph could not reach (the app is not installed for them), by user id, with when to try again. */
  private unreachable = new Map<string, number>();
  /** After Graph asked to slow down, or refused the office itself: nothing is sent before this. */
  private pausedUntil = 0;
  /** Who was refused with 403 since anyone was last reached, by user id: see REFUSED_IN_A_ROW. */
  private refusedInARow = new Set<string>();
  private jobs = new Set<Promise<void>>();
  private stopped = false;

  constructor(private settings: NotifySettings, private tenantId: string, private appId: string, private hooks: NotifyHooks) {}

  /** Waits for what is on its way. After it nothing is sent any more. */
  async stop(): Promise<void> {
    this.stopped = true;
    await Promise.allSettled([...this.jobs]);
  }

  /** Resolves when nothing is on its way any more. For tests. */
  async idle(): Promise<void> { while (this.jobs.size) await Promise.allSettled([...this.jobs]); }

  /** A person was removed or blocked: nothing about them is kept here. */
  forget(userId: string, memberId: string): void {
    this.unreachable.delete(userId);
    this.refusedInARow.delete(userId);
    this.toRecipient.delete(memberId);
    this.fromSender.delete(memberId);
    for (const key of [...this.pairs.keys()]) if (key.startsWith(`${memberId}>`) || key.endsWith(`>${memberId}`)) this.pairs.delete(key);
  }

  /** Something happened that `toIds` should hear of. Returns at once; what is sent is sent in the background. */
  nudge(kind: Nudge, fromId: string, toIds: string[]): void {
    for (const toId of new Set(toIds)) {
      if (toId === fromId) continue;
      const refused = this.refusal(fromId, toId);
      if (refused) continue;
      const from = this.hooks.person(fromId), to = this.hooks.person(toId);
      if (!from || !to) continue;
      this.count(fromId, toId);
      const job: Promise<void> = this.send(kind, from, to)
        .catch(err => this.note('teams.notify.failed', { type: kind, reason: withoutLinks(String((err as Error)?.message ?? err)).slice(0, 200) }))
        .finally(() => { this.jobs.delete(job); });
      this.jobs.add(job);
    }
  }

  /**
   * Why `toId` is not told about something `fromId` did, or null when they are. The order is from
   * what never changes (a guest is never written to) to what passes (a limit).
   */
  refusal(fromId: string, toId: string): NotSent | null {
    if (this.stopped) return 'stopped';
    const to = this.hooks.person(toId);
    // Guests have no account at Microsoft that the office knows, and are never written to anywhere.
    if (!to || to.role === 'guest') return 'guest';
    if (to.provider !== 'entra' || to.tenantId !== this.tenantId || !to.subject) return 'not_microsoft';
    if (to.blocked) return 'blocked';
    if (!to.notify) return 'opted_out';
    if (this.hooks.watching(toId)) return 'watching';
    const now = this.now();
    if ((this.unreachable.get(to.userId) ?? 0) > now) return 'unreachable';
    if (now < this.pausedUntil) return 'paused';
    const last = this.pairs.get(`${fromId}>${toId}`);
    if (last !== undefined && now - last < this.settings.pairMs) return 'pair_limit';
    if (recent(this.toRecipient, toId, now).length >= this.settings.perRecipientHour) return 'recipient_limit';
    if (recent(this.fromSender, fromId, now).length >= this.settings.perSenderHour) return 'sender_limit';
    return null;
  }

  /** Counted when a notification is decided on, not when Graph took it: a failing Graph is not asked more often for it. */
  private count(fromId: string, toId: string): void {
    const now = this.now();
    this.pairs.set(`${fromId}>${toId}`, now);
    recent(this.toRecipient, toId, now).push(now);
    recent(this.fromSender, fromId, now).push(now);
    // What nobody needs any more goes, so that the tables stay as small as the office.
    if (this.pairs.size > 5000) for (const [key, at] of this.pairs) if (now - at >= this.settings.pairMs) this.pairs.delete(key);
  }

  /** The link into the office inside Teams, to a person: the same form the page itself hands out. */
  linkTo(memberId: string): string {
    const context = encodeURIComponent(JSON.stringify({ subEntityId: `member:${memberId}` }));
    return `https://teams.microsoft.com/l/entity/${encodeURIComponent(this.appId)}/${encodeURIComponent(TEAMS_ENTITY_ID)}?context=${context}`;
  }

  /** What Graph is sent. Kept in one place: this is the part to adjust if Microsoft wants it differently. */
  payload(kind: Nudge, from: NotifyPerson, to?: Pick<NotifyPerson, 'lang'>): Record<string, unknown> {
    const label = LABELS[(to?.lang === 'de' || to?.lang === 'en' ? to.lang : this.settings.lang) === 'de' ? 'de' : 'en'];
    return {
      // The topic is what the notification is filed under: the app, by its name. No sentence.
      topic: { source: 'text', value: this.settings.appName, webUrl: this.linkTo(from.memberId) },
      activityType: ACTIVITY_TYPES[kind],
      // The text is made by Teams from the app package: "{actor} knocked ..." in the reader's language.
      // A guest is never named: what they typed as their name reaches nobody's Teams.
      templateParameters: [{ name: 'actor', value: from.role === 'guest' ? label.guest : actorName(from.name) || label.someone }],
    };
  }

  private async send(kind: Nudge, from: NotifyPerson, to: NotifyPerson): Promise<void> {
    const token = await this.hooks.token(this.settings.scope);
    if (this.stopped) return;
    if (!token) { this.pause(APP_PAUSE_MS); return this.note('teams.notify.failed', { type: kind, reason: 'no token as the application' }); }
    const res = await fetch(this.settings.graphUrl + this.settings.path.replace('{id}', encodeURIComponent(to.subject)), {
      method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(this.payload(kind, from, to)), signal: AbortSignal.timeout(10000),
    });
    if (res.status < 300) { this.refusedInARow.clear(); return this.note('teams.notify.sent', { type: kind, from: from.memberId, to: to.memberId }); }
    const text = await res.text().catch(() => '');
    let error: any = null;
    try { error = JSON.parse(text)?.error; } catch { /* not JSON */ }
    const said = { status: res.status, code: withoutLinks(String(error?.code ?? '')).slice(0, 100), detail: withoutLinks(String(error?.message ?? '')).slice(0, 200) };
    if (res.status === 403) {
      // The office itself may not send: the permission was not granted, or consent was taken back.
      // That is nobody's fault among the recipients, and marking each of them unreachable would
      // keep the feature dark for a day after an administrator has put it right. So the whole
      // feature pauses for a quarter of an hour and then tries again, and nobody is marked.
      this.refusedInARow.add(to.userId);
      if (APP_REFUSAL.test(`${said.code} ${said.detail}`) || this.refusedInARow.size >= REFUSED_IN_A_ROW) return this.appRefused(kind, said);
    }
    if (res.status === 403 || res.status === 404) {
      // The app is not installed for this person, or they cannot be written to. Quietly: one line,
      // and nothing more is tried for them for a day.
      this.unreachable.set(to.userId, this.now() + this.settings.unreachableMs);
      return this.note('teams.notify.unreachable', { type: kind, to: to.memberId, ...said });
    }
    if (res.status === 429) this.pause(Math.min((Number(res.headers.get('retry-after')) || 60) * 1000, HOUR));
    else if (res.status === 401) this.pause(APP_PAUSE_MS);
    this.note('teams.notify.failed', { type: kind, ...said });
  }

  /**
   * Microsoft refused the office, not a person. Whoever was marked unreachable on the way to
   * finding that out (the first of REFUSED_IN_A_ROW) is reachable again as far as anyone knows.
   */
  private appRefused(kind: Nudge, said: Record<string, unknown>): void {
    for (const userId of this.refusedInARow) this.unreachable.delete(userId);
    this.refusedInARow.clear();
    this.pause(APP_PAUSE_MS);
    this.note('teams.notify.refused', { type: kind, retryInSeconds: APP_PAUSE_MS / 1000, ...said });
  }

  private pause(ms: number): void { this.pausedUntil = Math.max(this.pausedUntil, this.now() + ms); }
  private note(action: string, fields: Record<string, unknown>): void {
    try { this.hooks.audit(action, fields); } catch { /* the log is not what this is about */ }
  }
}

/** The times of the last hour under a key, older ones dropped. */
function recent(table: Map<string, number[]>, key: string, now: number): number[] {
  const kept = (table.get(key) ?? []).filter(at => now - at < HOUR);
  table.set(key, kept);
  return kept;
}

/**
 * A token for Graph as the application itself, from the client-credentials flow, kept until
 * shortly before it runs out. The same kind of token meeting-events.ts asks for, for the same
 * scope (`.default`: whatever application permissions an administrator consented to).
 */
export function applicationToken(discover: () => Promise<oidc.Configuration>, now: () => number = Date.now): (scope: string) => Promise<string | null> {
  let cached: { token: string; expires: number; scope: string } | null = null;
  let running: Promise<string | null> | null = null;
  return scope => {
    if (cached && cached.scope === scope && cached.expires - 60000 > now()) return Promise.resolve(cached.token);
    running ??= (async () => {
      try {
        const t = await oidc.clientCredentialsGrant(await discover(), { scope });
        cached = { token: t.access_token, expires: now() + (t.expires_in ?? 3000) * 1000, scope };
        return t.access_token;
      } catch { return null; } finally { running = null; }
    })();
    return running;
  };
}
