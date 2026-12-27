/**
 * Who is inside which Teams meeting of the office, as Microsoft reports it.
 *
 * For every meeting the office created (a room's or a group's) it asks Microsoft Graph for change
 * notifications about the call of that meeting: started, ended, people joining and leaving. Graph
 * sends them to two public addresses of this server (app.ts), encrypted with a certificate the
 * office made for itself. There is no bot and nobody joins a call: the office only hears who is in.
 *
 * This part acts as the application, not as a person: it uses the application permission
 * OnlineMeetings.Read.All with a token from the client-credentials flow. Creating meetings stays
 * with the person who asks (teams.ts).
 *
 * Microsoft offers no way to ask who is in a call right now. So the list starts empty after a
 * restart and is kept right by the events themselves, each with the time Microsoft gave it: what
 * arrives late or twice is put where it belongs, not where it arrived. Two safety nets catch an
 * event that never came: a long timeout, and the Teams presence of connected members, which may
 * hide someone the events still list but never decides whether a meeting is in use.
 *
 * Nothing here is needed for meetings to work. When a subscription cannot be created the reason is
 * written to the log once per attempt and attempts for that meeting are spaced out. `working` says
 * whether the office can act as the application at all.
 */
import { createCipheriv, createDecipheriv, createHash, createHmac, createPrivateKey, createPublicKey, generateKeyPairSync, privateDecrypt, randomBytes, sign, timingSafeEqual, constants, X509Certificate, type KeyObject } from 'node:crypto';
import { createRemoteJWKSet, errors as joseErrors, jwtVerify } from 'jose';
import * as oidc from 'openid-client';
import type { EntraSignIn } from './auth.ts';
import type { Config } from './config.ts';
import type { Db } from './db.ts';

/** The application Microsoft Graph sends change notifications as. It is named in the tokens that come with them. */
export const GRAPH_CHANGE_TRACKING_APP = '0bf30f3b-4a52-48df-9a82-234910c4a086';
/** Graph allows 4,230 minutes for this resource. Two days leaves room for a renewal that fails a few times. */
const LIFE_MS = 48 * 3600000;
/** A subscription is renewed once less than this is left. */
const RENEW_AHEAD_MS = 24 * 3600000;
/** After Graph refused something the next attempt waits, and twice as long each time after, up to this. */
const RETRY_CAP_MS = 6 * 3600000;
/** Someone no event has named for this long is taken out of the meeting: the event that said they left got lost. */
export const STALE_MS = 4 * 3600000;
/** Polls in a row that must show "not in a call" before the presence of a member overrules the events. */
const PRESENCE_MISSES = 2;
/** The clocks of Microsoft and of this server may differ by this much. */
const SKEW_MS = 5 * 60000;
/** Graph gives up delivering a notification after four hours. What is older than this was not sent by Graph just now. */
const MAX_EVENT_AGE_MS = 5 * 3600000;
/** A subscription made within this time of its meeting counts as having listened from the start: nobody joins a meeting whose link was handed out a moment ago and is gone again within it. */
const FRESH_MS = 60000;
/** The certificate is replaced once less than this is left of it. */
const CERT_RENEW_MS = 30 * 86400000;
const CERT_KEY = 'graph.events.certificate', OK_KEY = 'graph.events.ok';

/** `urlHash`: a fingerprint of the join link the subscription is for. The link itself is not stored with it. */
interface Subscription { id: string; meeting: string; urlHash: string; stateHash: string; expires: number; created: number }
interface Certificate { id: string; der: Buffer; key: KeyObject }
/**
 * One person in one meeting. `devices`: per participant (one per device) what the latest event
 * about it said and when, by Microsoft's clock. A participant that left stays listed as out, so
 * that an older "joined" arriving late does not bring it back. `touched`: when an event last named
 * the person, by the clock of this server. `hidden`: their Teams presence says they are in no call.
 */
interface Person { devices: Map<string, { at: number; in: boolean }>; touched: number; hidden: boolean }
const inCall = (p: Person | undefined): boolean => { for (const d of p?.devices.values() ?? []) if (d.in) return true; return false; };

export interface MeetingEventsHooks {
  /** One line in the log of the server. Never a link, a token or a key. */
  audit(action: string, fields: Record<string, unknown>): void;
  /** The member of the office behind an Entra object id of the tenant, if there is one. */
  memberOf(objectId: string): string | undefined;
  /** `meeting` is the name the meeting is watched under, or null for none. */
  setInMeeting(memberId: string, meeting: string | null): void;
  /** Whether the figure of that member stands where the meeting belongs: in its room, or in its group. */
  standsAt(memberId: string, meeting: string): boolean;
  /** `working` changed. */
  workingChanged?(working: boolean): void;
  /** Microsoft reports someone inside the meeting, member of the office or not. Called at every such report. */
  entered?(meeting: string): void;
  /** Microsoft refused the first subscription for a meeting made a moment ago (`watch`). */
  refused?(meeting: string): void;
  /** How many inside a meeting are not members of the office may have changed (`visitors`). */
  visitorsChanged?(meeting: string): void;
  /**
   * Microsoft reported a member leaving the meeting: every device of theirs out, or the call ended.
   * Only then: not when the office forgets who is inside (a subscription made anew, a link thrown
   * away, nobody named for hours, their presence), which says nothing about anyone hanging up.
   * Called after the office was told where they are now.
   */
  left?(memberId: string, meeting: string): void;
}

/** The checks of a notification could not be made: Microsoft's keys or its description of the tenant did not arrive. Not a verdict on the notification. */
export class EventsUnavailable extends Error {}

/** How long after a start the subscriptions of calendar meetings nobody wants yet are kept: the calendars are read meanwhile. */
const CALENDAR_GRACE_MS = 15 * 60000;
/** A meeting the office made (a room's, a group's), as opposed to one of a member's calendar ('cal:'). */
const ownMeeting = (meeting: string): boolean => !meeting.startsWith('cal:');
/**
 * The first wait after Graph could not check the notification address of this server (see
 * `validationUnreachable`), doubled each time after, up to the normal wait (`retryMs`).
 */
const VALIDATION_RETRY_MS = 30000;
/** How often the refusal of subscriptions is said in the log while it lasts. */
const REFUSED_NOTE_MS = 3600000;
/** Microsoft says no to the subscription itself, rather than to the token, to the rate or for a moment. */
function refusal(r: GraphAnswer): boolean {
  return r.status >= 400 && r.status < 500 && ![401, 408, 429].includes(r.status) && r.json?.error?.code !== NO_TOKEN;
}
/**
 * Graph could not check the notification address of this server: before it grants a subscription
 * it posts a token there and wants it back within ten seconds, and that request timed out or did
 * not reach the server. Right after a deploy this is what happens while the new container is not
 * routed to yet. It says nothing about the subscription or the permissions, so it is no refusal.
 * Matched narrowly, on Graph's code and the wording of its message: a validation that reached the
 * server and got a wrong answer ("must respond with 200 OK") stays a refusal.
 */
export function validationUnreachable(r: { status: number; json: any }): boolean {
  const e = r.json?.error;
  if (r.status !== 400 || typeof e?.code !== 'string' || e.code.toLowerCase() !== 'validationerror') return false;
  const message = typeof e.message === 'string' ? e.message : '';
  // Seen: "Subscription validation request timed out." The second form is Graph naming the status
  // the edge in front of the server answered while no container was behind it (502, 503, 504).
  return /validation request (has )?timed out/i.test(message)
    || /validation request failed\b.*\b(BadGateway|ServiceUnavailable|GatewayTimeout|502|503|504)\b/i.test(message);
}
/** Graph's inner error code, if it gave one ('innerError' or 'innererror'), for the log: links taken out, at most 100 characters. */
function innerCode(r: GraphAnswer): { inner?: string } {
  const inner = r.json?.error?.innerError ?? r.json?.error?.innererror;
  const code = typeof inner?.code === 'string' ? withoutLinks(inner.code).slice(0, 100) : '';
  return code ? { inner: code } : {};
}

export class MeetingEvents {
  private settings: NonNullable<Config['meetingEvents']>;
  private cert: Certificate;
  private sealKey: Buffer;
  private subs = new Map<string, Subscription>();
  /** Meetings that are alive and should be listened to, with their join link. In memory only. */
  private wanted = new Map<string, string>();
  /** Per meeting and Entra object id: what the events say about that person. */
  private roster = new Map<string, Map<string, Person>>();
  /**
   * Per meeting, the time of the last start or end of a call that is known. Events from before it
   * belong to a call that is over, however late they arrive.
   */
  private floor = new Map<string, number>();
  /**
   * Per meeting, from when on the list of who is inside is whole: the office listened from the
   * moment the meeting was made, or it has heard a call start or end since. Without an entry the
   * list may miss people (after a restart, after a subscription was started over, while Graph
   * refuses the subscription), and an empty list then says nothing.
   */
  private wholeFrom = new Map<string, number>();
  /** Meetings that were just created and are not subscribed to yet: only for those does a first subscription hear everything. */
  private fresh = new Map<string, number>();
  private misses = new Map<string, number>();
  /**
   * The participants without an account of the tenant (other organisations, anonymous, dial-in), by
   * the participant's id in the call, only to count them: nothing about them is kept or said.
   */
  private outsiders = new Map<string, Map<string, { at: number; in: boolean; touched: number }>>();
  private queue: Promise<void> = Promise.resolve();
  private timer: NodeJS.Timeout | null = null;
  /** Until the first look after a start (`startDelayMs`): subscriptions wait for it. */
  private beginTimer: NodeJS.Timeout | null = null;
  private holding = false;
  /** Per meeting, an extra look sooner than the regular one, after Graph could not check the notification address. */
  private soon = new Map<string, NodeJS.Timeout>();
  /**
   * Graph could not reach the notification address to check it (`validationUnreachable`): until
   * when it is not tried again, and how long the last wait was. The address is the same for every
   * meeting, so this is one state for all of them, whichever meeting the answer came for: the
   * others are not tried meanwhile (each try would hold up the queue for the ten seconds Graph
   * waits) but looked at once the wait is over, the wait doubles from answer to answer, and once it
   * has grown to `retryMs` the answer counts as a refusal. A granted subscription ends it.
   */
  private addressDown = { until: 0, wait: 0 };
  /**
   * Per meeting: when Graph may be asked for its subscription again after a refusal, and how long
   * the last wait was. `unreachable`: the wait was the short one, after Graph could not check the
   * notification address; the waits of the two kinds do not build on each other.
   */
  private retry = new Map<string, { at: number; wait: number; unreachable?: boolean }>();
  /** The same for the token of the application. Without one nothing can be asked for, whatever meeting it is about. */
  private tokenRetry = { at: 0, wait: 0 };
  private ok: boolean;
  /** Graph answered 401 to the token in use. */
  private rejected = false;
  private stopped = false;
  private app: { token: string; expires: number } | null = null;
  private keys: ReturnType<typeof createRemoteJWKSet> | null = null;
  private certWarnedAt = 0;
  /** The clock. Replaced in tests, so that nothing there has to wait for time to pass. */
  now: () => number = Date.now;

  constructor(private config: Config, private db: Db, private entra: EntraSignIn, private hooks: MeetingEventsHooks) {
    this.settings = config.meetingEvents!;
    this.sealKey = createHash('sha256').update(`vo-graph-certificate:${config.entra!.clientSecret}`).digest();
    this.createTable();
    const { cert, fresh } = this.loadCertificate();
    this.cert = cert;
    for (const r of db.sql.prepare('SELECT * FROM graph_subscriptions').all() as any[]) {
      this.subs.set(r.id, { id: r.id, meeting: r.meeting, urlHash: r.join_hash, stateHash: r.state_hash, expires: r.expires_at, created: r.created_at });
    }
    // What was encrypted for a certificate that is gone cannot be read any more: those subscriptions are of no use.
    if (fresh) for (const sub of this.subs.values()) sub.urlHash = '';
    // Not known to be broken counts as working: the first look after the subscriptions will tell.
    this.ok = db.setting(OK_KEY) !== '0';
  }

  /**
   * What is kept per subscription: its id at Microsoft, which meeting it is for, a fingerprint of
   * the join link (to tell after a restart whether the room still has that link), a fingerprint of
   * its secret, when it runs out and when it was made. A table from before, which held the link
   * itself, is rewritten once.
   */
  private createTable(): void {
    const sql = this.db.sql;
    const create = `CREATE TABLE IF NOT EXISTS graph_subscriptions (
      id TEXT PRIMARY KEY, meeting TEXT NOT NULL, join_hash TEXT NOT NULL, state_hash TEXT NOT NULL, expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL DEFAULT 0)`;
    sql.exec(create);
    if (!(sql.prepare('PRAGMA table_info(graph_subscriptions)').all() as any[]).some(c => c.name === 'join_url')) return;
    const rows = sql.prepare('SELECT * FROM graph_subscriptions').all() as any[];
    sql.exec('BEGIN IMMEDIATE');
    try {
      sql.exec('DROP TABLE graph_subscriptions');
      sql.exec(create);
      const insert = sql.prepare('INSERT INTO graph_subscriptions (id, meeting, join_hash, state_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?, 0)');
      for (const r of rows) insert.run(r.id, r.meeting, hash(String(r.join_url)), r.state_hash, r.expires_at);
      sql.exec('COMMIT');
    } catch (err) {
      try { sql.exec('ROLLBACK'); } catch { /* nothing was open any more */ }
      throw err;
    }
    // The links are out of the table. This takes them out of the pages of the file they were written to as well.
    try { sql.exec('VACUUM'); sql.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } catch { /* held by someone else: the pages are reused in time */ }
  }

  /** Whether the office can act as the application at Microsoft: it gets a token, and Graph takes it. Says nothing about single subscriptions. */
  get working(): boolean { return this.ok; }
  /**
   * Whether Microsoft grants subscriptions: not since one was refused (a resource only in beta, an
   * application permission or an application access policy missing, the notification address gave
   * Graph's check a wrong answer; not when the check did not reach the server at all), until
   * one is granted again. Not known at the start, which counts as yes; and once the pause after a
   * refusal is over it says yes once more, so that one try can find out.
   */
  get subscribing(): boolean { return this.granting !== false || this.now() >= this.refusal.at; }
  private granting: boolean | null = null;
  private refusal = { at: 0, wait: 0 };
  private startedAt = 0;
  private refusedNotedAt = -Infinity;
  get certificateId(): string { return this.cert.id; }
  get notificationUrl(): string { return `${this.config.publicUrl}/api/graph/notifications`; }
  get lifecycleUrl(): string { return `${this.config.publicUrl}/api/graph/lifecycle`; }

  /** A line in the log. Whatever happens to it there must not stop what is under way here. */
  private note(action: string, fields: Record<string, unknown>): void {
    try { this.hooks.audit(action, fields); } catch { /* the log is not what this is about */ }
  }
  private setWorking(ok: boolean): void {
    if (this.ok === ok) return;
    this.ok = ok;
    try { this.db.setSetting(OK_KEY, ok ? '1' : '0'); } catch { /* known in memory, which is what counts until the next start */ }
    try { this.hooks.workingChanged?.(ok); } catch { /* nobody to tell */ }
  }

  /**
   * Takes up what the database knows after a start. `live` are the meetings that still exist (the
   * rooms with a link). Subscriptions of anything else are deleted at Microsoft: those of groups,
   * which do not outlive a restart, and those of links that are gone.
   */
  start(live: Map<string, string>): void {
    this.startedAt = this.now();
    for (const [meeting, url] of live) this.wanted.set(meeting, url);
    const begin = () => {
      this.beginTimer = null;
      this.holding = false;
      if (this.stopped) return;
      this.enqueue(() => this.maintain());
      this.timer = setInterval(() => this.enqueue(() => this.maintain()), this.settings.checkMs);
    };
    // Graph checks the notification address before it grants a subscription. Right after a deploy
    // the address does not lead here yet: the platform routes to a new container only once it is
    // up and has answered its health check. Asked at once, Graph's check would time out.
    const delay = this.settings.startDelayMs ?? 0;
    if (delay > 0) { this.holding = true; this.beginTimer = setTimeout(begin, delay); } else begin();
  }

  /** The owners switched the display of who is inside a meeting off: then nothing is listened to. */
  private off = false;
  /**
   * Switched off, Microsoft is told to stop reporting: every subscription is deleted there and
   * here, and what was heard is forgotten. Switched on again, the meetings that are alive are
   * subscribed to anew. Who is inside is then unknown until a call starts or ends.
   */
  setListening(on: boolean): void {
    if (this.off === !on) return;
    this.off = !on;
    this.enqueue(async () => {
      if (!this.off) return this.maintain();
      for (const sub of [...this.subs.values()]) await this.remove(sub);
      for (const meeting of [...this.roster.keys()]) this.clear(meeting);
      this.wholeFrom.clear(); this.fresh.clear(); this.floor.clear();
    });
  }

  /** Stops the timer and waits for what is under way. Subscriptions stay: the next start takes them up. */
  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    if (this.beginTimer) clearTimeout(this.beginTimer);
    for (const t of this.soon.values()) clearTimeout(t);
    this.soon.clear();
    await this.queue;
  }

  // ---- the certificate ----------------------------------------------------------------------

  /**
   * Graph encrypts what it sends with a certificate of the receiver. The office makes its own on
   * first start: an RSA key and a self-signed certificate around it. The certificate is public and
   * stored as it is. The private key is stored the way the Graph refresh tokens are: encrypted
   * with a key derived from the client secret, so the database alone does not give it away.
   * GRAPH_CERT and GRAPH_KEY replace both, for an operator who brings a certificate of their own.
   */
  private loadCertificate(): { cert: Certificate; fresh: boolean } {
    const s = this.settings;
    if (s.cert && s.key) {
      const der = new X509Certificate(pemOrBase64(s.cert)).raw;
      const key = createPrivateKey(pemOrBase64(s.key).toString());
      const id = certificateId(der);
      // A change of certificate shows as a change of id in what is stored.
      const before = this.db.setting(CERT_KEY + '.env');
      this.db.setSetting(CERT_KEY + '.env', id);
      return { cert: { id, der, key }, fresh: before !== id };
    }
    try {
      const stored = JSON.parse(this.db.setting(CERT_KEY) ?? 'null');
      if (stored) {
        const der = Buffer.from(String(stored.cert), 'base64');
        const key = createPrivateKey(this.open(String(stored.key)));
        // A month before it runs out a new one is made. The subscriptions follow, see the constructor.
        if (timeLeft(der, Date.now()) > CERT_RENEW_MS) return { cert: { id: String(stored.id), der, key }, fresh: false };
      }
    } catch { /* unreadable, or the client secret changed: a new one is made */ }
    return { cert: this.makeCertificate(Date.now()), fresh: true };
  }
  private makeCertificate(now: number): Certificate {
    const made = selfSigned(now);
    this.db.setSetting(CERT_KEY, JSON.stringify({
      id: made.id, cert: made.der.toString('base64'),
      key: this.seal(made.key.export({ type: 'pkcs8', format: 'pem' }) as string),
    }));
    return made;
  }

  /**
   * A server runs for longer than a certificate lasts, so the look at its end is not only taken at
   * start. The office's own is replaced a month before it runs out, and every subscription is made
   * anew for it. One an operator brought can only be replaced by them: the log says so once a day.
   */
  private checkCertificate(): void {
    const now = this.now(), left = timeLeft(this.cert.der, now);
    if (left > CERT_RENEW_MS) return;
    if (this.settings.cert && this.settings.key) {
      if (now - this.certWarnedAt < 86400000) return;
      this.certWarnedAt = now;
      return this.note('meeting.events.certificate', { problem: left > 0 ? 'the certificate in GRAPH_CERT runs out soon, replace it and GRAPH_KEY' : 'the certificate in GRAPH_CERT has run out, replace it and GRAPH_KEY', daysLeft: Math.floor(left / 86400000) });
    }
    this.cert = this.makeCertificate(now);
    for (const sub of this.subs.values()) sub.urlHash = '';
    this.note('meeting.events.certificate', { replaced: true });
  }

  private seal(text: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.sealKey, iv);
    const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
  }
  private open(stored: string): string {
    const raw = Buffer.from(stored, 'base64');
    const decipher = createDecipheriv('aes-256-gcm', this.sealKey, raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
  }

  // ---- subscriptions ------------------------------------------------------------------------

  /**
   * A meeting was created: listen to it. Does not wait for Microsoft, and a failure changes nothing
   * for the meeting. `meeting` is a name the caller chose and keeps for the life of the meeting.
   */
  watch(meeting: string, url: string): void {
    this.wanted.set(meeting, url);
    this.fresh.set(meeting, this.now());
    this.enqueue(() => this.ensure(meeting));
  }

  /** A meeting ended its life (its group is gone for good, the link of the room was replaced or cleared): stop listening and forget who was in. */
  unwatch(meeting: string): void {
    this.wanted.delete(meeting);
    this.clear(meeting);
    this.floor.delete(meeting);
    this.wholeFrom.delete(meeting);
    this.fresh.delete(meeting);
    this.retry.delete(meeting);
    this.cancelSoon(meeting);
    this.enqueue(async () => { for (const sub of [...this.subs.values()]) if (sub.meeting === meeting) await this.remove(sub); });
  }

  /** One thing at a time: creating, renewing and deleting must not overtake each other. */
  private enqueue(work: () => Promise<void>): void {
    this.queue = this.queue.then(() => (this.stopped ? undefined : work())).catch(err => {
      this.note('meeting.events.error', { detail: withoutLinks(String((err as Error)?.message ?? err)).slice(0, 200) });
    });
  }

  /** Whether a subscription is the one that is wanted for its meeting now: the meeting is alive and still has the link the subscription was made for. */
  private current(sub: Subscription): boolean {
    const url = this.wanted.get(sub.meeting);
    return !!url && this.subs.get(sub.id) === sub && hash(url) === sub.urlHash;
  }

  /** Renews what runs out, removes what nobody wants any more, creates what is missing. */
  private async maintain(): Promise<void> {
    this.checkCertificate();
    // Asked for even when there is nothing to do with it, so that `working` is true to the moment.
    await this.token();
    const now = this.now();
    for (const sub of [...this.subs.values()]) {
      // After a restart the meetings of calendars are wanted again only once the calendars are read:
      // their subscriptions are kept a while for that, rather than deleted and made anew.
      if (!this.off && !this.wanted.has(sub.meeting) && !ownMeeting(sub.meeting) && now - this.startedAt < CALENDAR_GRACE_MS && sub.expires > now) continue;
      if (this.off || !this.current(sub)) await this.remove(sub);
      else if (sub.expires - now < RENEW_AHEAD_MS) await this.renew(sub);
    }
    for (const meeting of [...this.wanted.keys()]) await this.ensure(meeting);
    for (const [meeting, people] of [...this.roster]) {
      for (const [oid, person] of [...people]) if (now - person.touched >= STALE_MS) this.drop(meeting, oid);
    }
    for (const [meeting, them] of [...this.outsiders]) {
      let gone = false;
      for (const [id, o] of [...them]) if (now - o.touched >= STALE_MS) { them.delete(id); gone = true; }
      if (!them.size) this.outsiders.delete(meeting);
      if (gone) this.visitorsChanged(meeting);
    }
  }

  /**
   * How many Microsoft reports inside a meeting who are not members of the office: of another
   * organisation, anonymous or dialled in, or of the tenant without being a member here. Which of
   * these they are is never told, nor anything else about them.
   */
  visitors(meeting: string): number {
    let n = 0;
    for (const o of this.outsiders.get(meeting)?.values() ?? []) if (o.in) n++;
    for (const [oid, person] of this.roster.get(meeting) ?? []) {
      if (!inCall(person)) continue;
      try { if (!this.hooks.memberOf(oid)) n++; } catch { /* the database did not answer: not counted this time */ }
    }
    return n;
  }
  /** The meetings someone was reported inside of, member or not. */
  heard(): string[] { return [...new Set([...this.roster.keys(), ...this.outsiders.keys()])]; }
  private visitorsChanged(meeting: string): void {
    if (this.stopped) return;
    try { this.hooks.visitorsChanged?.(meeting); } catch (err) { this.note('meeting.events.error', { detail: withoutLinks(String((err as Error)?.message ?? err)).slice(0, 200) }); }
  }

  private subOf(meeting: string): Subscription | undefined {
    for (const sub of this.subs.values()) if (sub.meeting === meeting) return sub;
    return undefined;
  }
  /** After a refusal Graph is not asked again at once: not for that meeting, and for none while the application has no token. */
  private paused(meeting: string): boolean {
    const now = this.now();
    return now < this.tokenRetry.at || now < (this.retry.get(meeting)?.at ?? 0);
  }

  private async ensure(meeting: string): Promise<void> {
    const url = this.wanted.get(meeting);
    if (!url || this.off) return;
    const have = this.subOf(meeting);
    if (have && this.current(have) && have.expires > this.now()) return;
    if (have) {
      await this.remove(have);
      // Between the old subscription and the new one nobody listens: the list is no longer known to be whole.
      this.wholeFrom.delete(meeting);
      this.fresh.delete(meeting);
    }
    // Shortly after a start the first look subscribes to everything wanted by then (`start`).
    if (this.holding || this.paused(meeting)) return;
    if (this.now() < this.addressDown.until) {
      const wait = this.addressDown.until - this.now();
      if (wait < this.settings.checkMs) this.lookSoon(meeting, wait);
      return;
    }
    const clientState = randomBytes(32).toString('base64url');
    const created = this.now(), expires = created + LIFE_MS;
    const r = await this.graph('POST', '/subscriptions', {
      changeType: 'updated',
      resource: `communications/onlineMeetings(joinWebUrl='${encodeURIComponent(url)}')/meetingCallEvents`,
      includeResourceData: true,
      encryptionCertificate: this.cert.der.toString('base64'), encryptionCertificateId: this.cert.id,
      notificationUrl: this.notificationUrl, lifecycleNotificationUrl: this.lifecycleUrl,
      expirationDateTime: new Date(expires).toISOString(), clientState,
    });
    const id = typeof r.json?.id === 'string' ? r.json.id : '';
    if (r.status >= 300 || !id) {
      const madeAt = this.fresh.get(meeting), first = madeAt !== undefined;
      this.fresh.delete(meeting);
      this.failed('subscribe', meeting, r);
      // Graph could not reach this server to check the address: no word about the subscription,
      // until the short waits have grown to the normal one. An address that never leads here is
      // then taken as what it is in effect, a refusal. Until then a meeting made a moment ago stays
      // fresh: subscribed within `FRESH_MS` of being made, it was listened to from the start, and
      // a meeting only prepared can be let go of again when it turns out empty.
      if (validationUnreachable(r) && this.addressDown.wait < this.settings.retryMs) {
        if (first) this.fresh.set(meeting, madeAt);
        return;
      }
      if (refusal(r)) this.refused(meeting, r, first && this.wanted.get(meeting) === url);
      return;
    }
    this.granting = true;
    this.refusal = { at: 0, wait: 0 };
    // Only fingerprints are kept, of the secret and of the link: they are compared with, never sent again.
    const sub: Subscription = { id, meeting, urlHash: hash(url), stateHash: hash(clientState), expires: Date.parse(r.json.expirationDateTime) || expires, created };
    this.subs.set(id, sub);
    this.db.sql.prepare('INSERT OR REPLACE INTO graph_subscriptions (id, meeting, join_hash, state_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, meeting, sub.urlHash, sub.stateHash, sub.expires, created);
    this.retry.delete(meeting);
    this.cancelSoon(meeting);
    if (this.addressDown.wait) {
      // The address leads here again: what waited only for it is looked at now, not when its wait is over.
      this.addressDown = { until: 0, wait: 0 };
      for (const [other, entry] of [...this.retry]) if (entry.unreachable) { this.retry.delete(other); this.lookSoon(other, 0); }
      for (const other of [...this.soon.keys()]) this.lookSoon(other, 0);
    }
    // Subscribed right after the meeting was made: nobody can have joined unheard. A subscription
    // that came later (Graph refused the first, the server restarted) starts without knowing.
    const madeAt = this.fresh.get(meeting);
    this.fresh.delete(meeting);
    if (madeAt !== undefined && created - madeAt <= FRESH_MS && this.wanted.get(meeting) === url) this.wholeFrom.set(meeting, created);
    this.note('meeting.events.subscribed', { meeting });
    // The meeting ended its life while Microsoft answered.
    if (!this.current(sub)) await this.remove(sub);
  }

  private async renew(sub: Subscription): Promise<void> {
    if (this.paused(sub.meeting)) return;
    const expires = this.now() + LIFE_MS;
    const r = await this.graph('PATCH', `/subscriptions/${encodeURIComponent(sub.id)}`, { expirationDateTime: new Date(expires).toISOString() });
    if (r.status === 404) {
      // Microsoft no longer knows it: a new one takes its place.
      this.forget(sub);
      this.clear(sub.meeting);
      this.wholeFrom.delete(sub.meeting);
      return this.ensure(sub.meeting);
    }
    if (r.status >= 300) return this.failed('renew', sub.meeting, r);
    sub.expires = Date.parse(r.json?.expirationDateTime) || expires;
    this.db.sql.prepare('UPDATE graph_subscriptions SET expires_at = ? WHERE id = ?').run(sub.expires, sub.id);
    this.retry.delete(sub.meeting);
  }

  /** Deletes a subscription at Microsoft and here. Here in any case: one Microsoft keeps runs out by itself within two days. Its id is all that takes. */
  private async remove(sub: Subscription): Promise<void> {
    this.forget(sub);
    if (this.now() < this.tokenRetry.at) return;
    try { await this.graph('DELETE', `/subscriptions/${encodeURIComponent(sub.id)}`); } catch { /* it runs out by itself */ }
  }
  private forget(sub: Subscription): void {
    this.subs.delete(sub.id);
    this.db.sql.prepare('DELETE FROM graph_subscriptions WHERE id = ?').run(sub.id);
  }

  /** A subscription that Microsoft dropped or that missed events: start it over, and with it the list of who is in. */
  private async recreate(sub: Subscription): Promise<void> {
    this.clear(sub.meeting);
    this.wholeFrom.delete(sub.meeting);
    await this.remove(sub);
    await this.ensure(sub.meeting);
  }

  /**
   * One line that says what Graph answered, in its own words but without any link, and a pause
   * before the next attempt for that meeting: as long as Graph asks for (`Retry-After` on a 429),
   * otherwise twice as long each time. Other meetings are not held up by it. Only a token Graph
   * does not take stops everything, since nothing works without one.
   */
  private failed(what: string, meeting: string, r: GraphAnswer): void {
    // Said already, where the token was asked for.
    if (r.json?.error?.code === NO_TOKEN) return;
    let wait: number;
    const last = this.retry.get(meeting);
    if (r.status === 401) wait = this.tokenFailed();
    else if (validationUnreachable(r)) {
      // Soon again, since it heals by itself once the address leads here: in half a minute, then
      // twice as long each time, at most the normal wait. Sooner than the regular look if need be.
      const before = this.addressDown.wait;
      wait = Math.min(before ? before * 2 : VALIDATION_RETRY_MS, this.settings.retryMs);
      this.addressDown = { until: this.now() + wait, wait };
      this.retry.set(meeting, { at: this.addressDown.until, wait, unreachable: true });
      if (wait < this.settings.checkMs) this.lookSoon(meeting, wait);
    } else {
      const before = last && !last.unreachable ? last.wait : 0;
      wait = r.status === 429 && r.retryAfter > 0 ? Math.min(r.retryAfter * 1000, RETRY_CAP_MS) : Math.min(before ? before * 2 : this.settings.retryMs, RETRY_CAP_MS);
      this.retry.set(meeting, { at: this.now() + wait, wait: r.status === 429 && r.retryAfter > 0 ? before : wait });
    }
    // A refused meeting of someone's calendar is said once an hour, for all of them (`refused`).
    if (!ownMeeting(meeting) && refusal(r) && !validationUnreachable(r)) return;
    this.note('meeting.events.failed', {
      what, meeting, status: r.status, code: withoutLinks(String(r.json?.error?.code ?? '')).slice(0, 100),
      detail: withoutLinks(String(r.json?.error?.message ?? '')).slice(0, 300), ...innerCode(r), retryInSeconds: Math.round(wait / 1000),
    });
  }
  /** One look at a single meeting once its wait is over, for a wait shorter than the regular look (`checkMs`). Cancelled by `stop`. */
  private lookSoon(meeting: string, wait: number): void {
    this.cancelSoon(meeting);
    // A little after the wait, so that the clock has surely passed it.
    const t = setTimeout(() => { this.soon.delete(meeting); this.enqueue(() => this.ensure(meeting)); }, wait + 50);
    t.unref?.();
    this.soon.set(meeting, t);
  }
  private cancelSoon(meeting: string): void {
    const t = this.soon.get(meeting);
    if (t) { clearTimeout(t); this.soon.delete(meeting); }
  }

  /**
   * Microsoft refused a subscription: no more are counted on until one is granted again, one line
   * in the log says so (at most once an hour), and a meeting made a moment ago is handed back to
   * the caller (`refused`), which lets go of it if it was only prepared.
   */
  private refused(meeting: string, r: GraphAnswer, first: boolean): void {
    // A meeting of someone's calendar may be refused on its own (organised in another tenant, no
    // access policy for its organiser): that says nothing about the meetings the office makes.
    if (ownMeeting(meeting)) {
      this.granting = false;
      this.refusal.wait = Math.min(this.refusal.wait ? this.refusal.wait * 2 : this.settings.retryMs, RETRY_CAP_MS);
      this.refusal.at = this.now() + this.refusal.wait;
    }
    if (this.now() - this.refusedNotedAt >= REFUSED_NOTE_MS) {
      this.refusedNotedAt = this.now();
      this.note('meeting.events.refused', { status: r.status, code: withoutLinks(String(r.json?.error?.code ?? '')).slice(0, 100), retryInSeconds: Math.round((ownMeeting(meeting) ? this.refusal.wait : this.retry.get(meeting)?.wait ?? 0) / 1000), ...(ownMeeting(meeting) ? {} : { of: 'calendar meeting' }) });
    }
    if (first && ownMeeting(meeting)) { try { this.hooks.refused?.(meeting); } catch (err) { this.note('meeting.events.error', { detail: withoutLinks(String((err as Error)?.message ?? err)).slice(0, 200) }); } }
  }

  /** No token, or one Graph does not take: nothing is asked for a while, and `working` says no. Returns the wait. */
  private tokenFailed(): number {
    const t = this.tokenRetry;
    t.wait = Math.min(t.wait ? t.wait * 2 : this.settings.retryMs, RETRY_CAP_MS);
    t.at = this.now() + t.wait;
    this.setWorking(false);
    return t.wait;
  }

  // ---- Graph as the application -------------------------------------------------------------

  private async token(): Promise<string | null> {
    if (this.app && this.app.expires - 60000 > this.now()) return this.app.token;
    if (this.now() < this.tokenRetry.at) return null;
    try {
      const t = await oidc.clientCredentialsGrant(await this.entra.discover(), { scope: this.settings.scope });
      this.app = { token: t.access_token, expires: this.now() + (t.expires_in ?? 3000) * 1000 };
      this.tokenRetry = { at: 0, wait: 0 };
      // A token Graph refused a moment ago proves nothing yet: the next answer of Graph does.
      if (!this.rejected) this.setWorking(true);
      return t.access_token;
    } catch (err) {
      const message = err instanceof oidc.ResponseBodyError ? `${err.error}: ${err.error_description ?? ''}` : String((err as Error).message);
      const wait = this.tokenFailed();
      this.note('meeting.events.failed', { what: 'token', status: 0, code: NO_TOKEN, detail: withoutLinks(message).slice(0, 300), retryInSeconds: Math.round(wait / 1000) });
      return null;
    }
  }

  private async graph(method: string, path: string, body?: unknown): Promise<GraphAnswer> {
    const token = await this.token();
    if (!token) return { status: 401, json: { error: { code: NO_TOKEN } }, retryAfter: 0 };
    try {
      const res = await fetch(this.settings.graphBase + path, {
        method, headers: { authorization: `Bearer ${token}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
        body: body !== undefined ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15000),
      });
      if (res.status === 401) { this.app = null; this.rejected = true; } else { this.rejected = false; this.setWorking(true); }
      const text = await res.text();
      let json: any = null;
      try { json = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
      return { status: res.status, json, retryAfter: Number(res.headers.get('retry-after')) || 0 };
    } catch (err) {
      return { status: 0, json: { error: { code: 'unreachable', message: String((err as Error).message) } }, retryAfter: 0 };
    }
  }

  // ---- what Graph sends ---------------------------------------------------------------------

  /** The subscription a notification belongs to, when it carries that subscription's secret. Anything else is nobody's. */
  private known(n: any): Subscription | null {
    const sub = typeof n?.subscriptionId === 'string' ? this.subs.get(n.subscriptionId) : undefined;
    if (!sub || typeof n.clientState !== 'string') return null;
    const a = Buffer.from(hash(n.clientState)), b = Buffer.from(sub.stateHash);
    return a.length === b.length && timingSafeEqual(a, b) ? sub : null;
  }

  /**
   * Change notifications, before the request is answered. Each has to name a subscription of the
   * office with its secret, the tokens that come along have to be Microsoft's, and the content has
   * to carry the signature of the key it was encrypted with. What fails any of these is dropped,
   * and so is what belongs to a subscription that is no longer the wanted one for its meeting.
   *
   * Says 'taken' when the request is done with, whatever became of it, and 'later' when it could
   * not be checked (Microsoft's keys did not arrive) or `cancelled` came first: then nothing was
   * applied and Graph, told so, sends it again.
   */
  async notifications(body: any, cancelled?: AbortSignal): Promise<'taken' | 'later'> {
    const items: any[] = Array.isArray(body?.value) ? body.value.slice(0, 200) : [];
    const mine = items.map(n => ({ n, sub: this.known(n) })).filter((x): x is { n: any; sub: Subscription } => !!x.sub);
    if (!mine.length || this.stopped) return 'taken';
    let why: string;
    try { why = await this.tokensRefused(body.validationTokens); } catch (err) {
      if (!(err instanceof EventsUnavailable)) throw err;
      this.note('meeting.events.unavailable', { why: withoutLinks(err.message).slice(0, 200) });
      return 'later';
    }
    if (why) { this.note('meeting.events.rejected', { why: `validation token: ${why}`.slice(0, 200) }); return 'taken'; }
    const read: { sub: Subscription; event: any }[] = [];
    for (const { n, sub } of mine) {
      try { read.push({ sub, event: this.decrypt(n.encryptedContent) }); } catch (err) {
        this.note('meeting.events.rejected', { why: `content: ${(err as Error).message}`.slice(0, 200), meeting: sub.meeting });
      }
    }
    // Too late: the answer has gone out as "not now", so this delivery must leave no trace.
    if (cancelled?.aborted || this.stopped) return 'later';
    // The meeting may have ended its life, or got another link, while the tokens were checked.
    for (const { sub, event } of read) if (this.current(sub)) this.apply(sub, event);
    return 'taken';
  }

  /** Notices about the subscriptions themselves. They carry the secret too, and nothing encrypted. */
  lifecycle(body: any): void {
    const items: any[] = Array.isArray(body?.value) ? body.value.slice(0, 200) : [];
    for (const n of items) {
      const sub = this.known(n);
      if (!sub) continue;
      const event = String(n.lifecycleEvent ?? '');
      this.note('meeting.events.lifecycle', { event: event.slice(0, 40), meeting: sub.meeting });
      if (event === 'reauthorizationRequired') this.enqueue(async () => { if (this.subs.get(sub.id) === sub) await this.renew(sub); });
      else if (event === 'subscriptionRemoved' || event === 'missed') this.enqueue(async () => { if (this.subs.get(sub.id) === sub) await this.recreate(sub); });
    }
  }

  /**
   * Why the tokens of a notification are not Microsoft's for this app, or '' when they are. Throws
   * `EventsUnavailable` when that could not be found out: the keys did not arrive.
   */
  private async tokensRefused(tokens: unknown): Promise<string> {
    if (!Array.isArray(tokens) || !tokens.length || tokens.length > 20) return 'none sent';
    const e = this.config.entra!;
    let meta: oidc.ServerMetadata;
    try { meta = (await this.entra.discover()).serverMetadata(); } catch (err) { throw new EventsUnavailable(`the description of the tenant could not be fetched: ${(err as Error)?.message ?? err}`); }
    if (!meta.jwks_uri) return 'the tenant publishes no keys';
    // The keys are remembered once fetched. A fetch that hangs must not use up the time Graph gives for the answer.
    this.keys ??= createRemoteJWKSet(new URL(meta.jwks_uri), { timeoutDuration: 1500 });
    for (const token of tokens) {
      try {
        const { payload } = await jwtVerify(String(token), this.keys, {
          issuer: [meta.issuer, `https://sts.windows.net/${e.tenantId}/`], audience: e.clientId,
          algorithms: ['RS256'], clockTolerance: 60, requiredClaims: ['exp'],
        });
        if (String(payload.azp ?? payload.appid ?? '').toLowerCase() !== GRAPH_CHANGE_TRACKING_APP) return 'not issued to Microsoft Graph change tracking';
      } catch (err) {
        // As in auth.ts: the library names what is wrong with a token in errors of its own kinds.
        // Anything else is the keys not arriving, and then the token was never checked.
        const checked = err instanceof joseErrors.JOSEError && err.code !== 'ERR_JOSE_GENERIC'
          && !(err instanceof joseErrors.JWKSTimeout) && !(err instanceof joseErrors.JWKSInvalid);
        if (!checked) throw new EventsUnavailable(`the signing keys of the tenant could not be fetched: ${(err as Error)?.message ?? err}`);
        return String((err as Error).message);
      }
    }
    return '';
  }

  /**
   * Graph encrypts the content with a fresh symmetric key and that key with the certificate:
   * RSA-OAEP for the key, HMAC-SHA256 over the encrypted content as signature, AES-256-CBC with
   * PKCS7 padding for the content, the first 16 bytes of the key as initialisation vector.
   */
  private decrypt(c: any): any {
    if (!c || typeof c.data !== 'string' || typeof c.dataKey !== 'string' || typeof c.dataSignature !== 'string') throw new Error('nothing encrypted came along');
    if (c.encryptionCertificateId !== this.cert.id) throw new Error('encrypted for another certificate');
    const key = privateDecrypt({ key: this.cert.key, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha1' }, Buffer.from(c.dataKey, 'base64'));
    if (key.length !== 32) throw new Error('the key has the wrong length');
    const data = Buffer.from(c.data, 'base64');
    const expected = createHmac('sha256', key).update(data).digest(), given = Buffer.from(c.dataSignature, 'base64');
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) throw new Error('the signature does not match');
    const decipher = createDecipheriv('aes-256-cbc', key, key.subarray(0, 16));
    return JSON.parse(Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8'));
  }

  // ---- who is in ----------------------------------------------------------------------------

  /**
   * Takes one event into the list. Events do not arrive in the order they happened, so each is
   * placed by the time Microsoft gave it:
   *   - about a participant, only what is newer than the last thing known about that participant counts;
   *   - the start of a call removes what is older than the start, the end what is not newer than
   *     the end. A late "ended" of an earlier call therefore leaves a call that started since alone;
   *   - what is older than the last known start or end belongs to a call that is over.
   * An event far older than its subscription, or older than Graph ever delivers, was not sent by
   * Graph just now (someone replays it), and one from the future is no better.
   */
  private apply(sub: Subscription, event: any): void {
    const meeting = sub.meeting, now = this.now();
    const type = String(event?.eventType ?? '');
    const at = Date.parse(event?.eventDateTime);
    if (!Number.isFinite(at)) return this.note('meeting.events.rejected', { why: 'content: the event carries no time', meeting });
    if (at < sub.created - SKEW_MS || at < now - MAX_EVENT_AGE_MS) return this.note('meeting.events.rejected', { why: 'content: the event is older than its subscription, or than Graph delivers', meeting });
    if (at > now + SKEW_MS) return this.note('meeting.events.rejected', { why: 'content: the event is from the future', meeting });
    const floor = this.floor.get(meeting) ?? 0;
    if (type === 'callEnded') {
      this.floor.set(meeting, Math.max(floor, at));
      const inside = this.insideOf(meeting);
      this.clear(meeting, at, true);
      this.reportLeft(meeting, inside);
      // From the end of a call on, everything that follows is heard.
      if (!this.wholeFrom.has(meeting)) this.wholeFrom.set(meeting, at);
      return;
    }
    if (at < floor) return;
    if (type === 'callStarted') {
      this.floor.set(meeting, at); this.clear(meeting, at, false);
      if (!this.wholeFrom.has(meeting)) this.wholeFrom.set(meeting, at);
    }
    const people: any[] = Array.isArray(event?.['participants@delta']) ? event['participants@delta'] : [];
    const changed = new Set<string>();
    // Who was inside before this event: who of them is out after it left (`left`).
    const before = this.insideOf(meeting);
    let outside = false;
    for (const p of people) {
      const user = p?.info?.identity?.user;
      if (typeof p?.id !== 'string') continue;
      // People without an account of the tenant (dial-in, anonymous, other organisations) are nobody in the office: only counted.
      if (typeof user?.id !== 'string' || (user.tenantId && user.tenantId !== this.config.entra!.tenantId)) {
        let them = this.outsiders.get(meeting);
        if (!them) this.outsiders.set(meeting, them = new Map());
        const last = them.get(p.id);
        if (last && at < last.at) continue;
        them.set(p.id, { at, in: !(p.removedState || p.isInLobby === true), touched: now });
        outside = true;
        continue;
      }
      let ofMeeting = this.roster.get(meeting);
      if (!ofMeeting) this.roster.set(meeting, ofMeeting = new Map());
      let person = ofMeeting.get(user.id);
      if (!person) ofMeeting.set(user.id, person = { devices: new Map(), touched: now, hidden: false });
      const last = person.devices.get(p.id);
      // Older than what is known about this participant: it has been overtaken.
      if (last && at < last.at) continue;
      person.devices.set(p.id, { at, in: !(p.removedState || p.isInLobby === true) });
      person.touched = now;
      // Word from Microsoft about them counts for more than what their presence suggested.
      person.hidden = false;
      this.misses.delete(user.id);
      changed.add(user.id);
    }
    for (const oid of changed) this.show(oid);
    this.reportLeft(meeting, new Set([...changed].filter(oid => before.has(oid))));
    if (outside || changed.size || type === 'callStarted') this.visitorsChanged(meeting);
    if ((changed.size || outside) && this.occupied(meeting) && !this.stopped) {
      try { this.hooks.entered?.(meeting); } catch (err) { this.note('meeting.events.error', { detail: withoutLinks(String((err as Error)?.message ?? err)).slice(0, 200) }); }
    }
  }

  /** The people of the tenant Microsoft reports inside a meeting now. */
  private insideOf(meeting: string): Set<string> {
    return new Set([...this.roster.get(meeting) ?? []].filter(([, p]) => inCall(p)).map(([oid]) => oid));
  }
  /** Of those who were inside, who is out now by what Microsoft reported: their member is said to have left. Never throws. */
  private reportLeft(meeting: string, were: Set<string>): void {
    if (this.stopped || !this.hooks.left) return;
    for (const oid of were) {
      if (inCall(this.roster.get(meeting)?.get(oid))) continue;
      try { const memberId = this.hooks.memberOf(oid); if (memberId) this.hooks.left(memberId, meeting); } catch (err) { this.note('meeting.events.error', { detail: withoutLinks(String((err as Error)?.message ?? err)).slice(0, 200) }); }
    }
  }

  /** Whether Microsoft reports anyone inside that meeting. Only the events say: the presence of a member hides them, it does not empty a meeting. */
  occupied(meeting: string): boolean {
    for (const person of this.roster.get(meeting)?.values() ?? []) if (inCall(person)) return true;
    return false;
  }

  /**
   * Whether a meeting may be in use, for the one question that cannot be taken back: deleting it
   * at Microsoft. 'empty' only when the office can act as the application, holds the subscription
   * for exactly this meeting, has heard everything since some point (`wholeFrom`) and nobody is
   * inside. 'unknown' whenever any of that is missing: then nobody may conclude anything.
   */
  inUse(meeting: string): 'empty' | 'occupied' | 'unknown' {
    if (this.occupied(meeting)) return 'occupied';
    const sub = this.subOf(meeting);
    if (!this.ok || !sub || !this.current(sub) || sub.expires <= this.now() || !this.wholeFrom.has(meeting)) return 'unknown';
    return 'empty';
  }

  /** The meeting a person is in. In two at once: the one they were last seen in. */
  private meetingOf(oid: string): string | null {
    let best: string | null = null, bestAt = -1;
    for (const [meeting, people] of this.roster) {
      const person = people.get(oid);
      if (!person || person.hidden || !inCall(person)) continue;
      if (person.touched > bestAt) { best = meeting; bestAt = person.touched; }
    }
    return best;
  }
  /** Tells the office where a person is. Finding their member asks the database, which may not answer: then it is said the next time. */
  private show(oid: string): void {
    if (this.stopped) return;
    try {
      const memberId = this.hooks.memberOf(oid);
      if (memberId) this.hooks.setInMeeting(memberId, this.meetingOf(oid));
    } catch (err) {
      this.note('meeting.events.error', { detail: withoutLinks(String((err as Error)?.message ?? err)).slice(0, 200) });
    }
  }
  /** Sets everyone again: for members whose record did not exist when the event about them came, who were offline then, or whose meeting passed to another group. Never throws. */
  showAll(): void {
    const seen = new Set<string>();
    for (const people of this.roster.values()) for (const oid of people.keys()) if (!seen.has(oid)) { seen.add(oid); this.show(oid); }
  }

  private drop(meeting: string, oid: string): void {
    const people = this.roster.get(meeting);
    if (people?.delete(oid) && !people.size) this.roster.delete(meeting);
    this.show(oid);
    this.visitorsChanged(meeting);
  }
  /** Forgets who is in a meeting: everything, or only what the events said up to a time (`inclusive`) or before it. */
  private clear(meeting: string, at = Infinity, inclusive = false): void {
    for (const [oid, person] of [...this.roster.get(meeting) ?? []]) {
      for (const [id, d] of [...person.devices]) if (d.at < at || (inclusive && d.at === at)) person.devices.delete(id);
      if (!person.devices.size) this.drop(meeting, oid); else this.show(oid);
    }
    const them = this.outsiders.get(meeting);
    if (them) {
      for (const [id, o] of [...them]) if (o.at < at || (inclusive && o.at === at)) them.delete(id);
      if (!them.size) this.outsiders.delete(meeting);
    }
    this.visitorsChanged(meeting);
  }

  /**
   * The safety net for members who connected Teams: their presence, which the office reads anyway.
   * It is a weak witness. Someone who set themselves to do not disturb or away by hand shows no
   * call while sitting in one. So it only counts where nothing else speaks for the person being
   * there: no event has named them for a good while (`presenceGraceMs`), their figure does not
   * stand in the room or group of the meeting, and two polls in a row show no call. Then they are
   * no longer shown inside. They stay on the list of the meeting, so `occupied` is not touched,
   * and the next event about them, or a presence that shows a call, brings them back.
   */
  presence(oid: string, nowInCall: boolean): void {
    if (this.stopped) return;
    const now = this.now();
    const mine = [...this.roster].map(([meeting, people]) => ({ meeting, person: people.get(oid) })).filter((x): x is { meeting: string; person: Person } => inCall(x.person));
    if (!mine.length) { this.misses.delete(oid); return; }
    if (nowInCall) {
      this.misses.delete(oid);
      if (mine.some(x => x.person.hidden)) { for (const x of mine) x.person.hidden = false; this.show(oid); }
      return;
    }
    let doubtful: typeof mine = [];
    try {
      const memberId = this.hooks.memberOf(oid);
      doubtful = mine.filter(x => !x.person.hidden && now - x.person.touched >= this.settings.presenceGraceMs && !(memberId && this.hooks.standsAt(memberId, x.meeting)));
    } catch { /* the database did not answer: nobody is doubted on that account */ }
    if (!doubtful.length) { this.misses.delete(oid); return; }
    const n = (this.misses.get(oid) ?? 0) + 1;
    if (n < PRESENCE_MISSES) { this.misses.set(oid, n); return; }
    this.misses.delete(oid);
    for (const x of doubtful) x.person.hidden = true;
    this.show(oid);
  }
}

interface GraphAnswer { status: number; json: any; /** Seconds Graph asks to wait, from `Retry-After`. */ retryAfter: number }
const NO_TOKEN = 'no_application_token';
const hash = (text: string): string => createHash('sha256').update(text).digest('hex');
const certificateId = (der: Buffer): string => `office-${createHash('sha256').update(der).digest('hex').slice(0, 16)}`;
const timeLeft = (der: Buffer, now: number): number => new Date(new X509Certificate(der).validTo).getTime() - now;
/**
 * Graph repeats the resource it was asked for in its error messages, and the resource of a
 * subscription carries the join link of the meeting. Whoever has that link can walk into the
 * meeting, so neither it nor any other address goes into the log: plain or percent-encoded.
 */
export const withoutLinks = (text: string): string => text
  .replace(/joinWebUrl\s*=\s*'[^']*'?/gi, "joinWebUrl='[removed]'")
  .replace(/[a-z][a-z0-9+.-]*(?::\/\/|%3A%2F%2F|%253A%252F%252F)[^\s'"<>)]*/gi, '[link]');
/** A PEM text as it is, or one that was put into a single line as base64 for the environment. */
const pemOrBase64 = (value: string): string | Buffer => {
  if (value.includes('-----BEGIN')) return value.replace(/\\n/g, '\n');
  const raw = Buffer.from(value, 'base64');
  return raw.includes('-----BEGIN') ? raw.toString('utf8') : raw;
};

/**
 * An RSA key and a self-signed X.509 certificate around its public half, valid for two years.
 * Node can read certificates but not issue them, and the certificate is no more than a wrapping
 * Graph wants around the public key: nobody checks who signed it. So it is written out here, in
 * the few DER structures a certificate consists of, instead of bringing in a library for it.
 */
export function selfSigned(now = Date.now()): Certificate {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const der = (tag: number, ...parts: Buffer[]): Buffer => {
    const body = Buffer.concat(parts);
    const length = body.length < 128 ? [body.length] : body.length < 256 ? [0x81, body.length] : [0x82, body.length >> 8, body.length & 0xff];
    return Buffer.concat([Buffer.from([tag, ...length]), body]);
  };
  const seq = (...parts: Buffer[]) => der(0x30, ...parts);
  const oid = (...bytes: number[]) => der(0x06, Buffer.from(bytes));
  const time = (ms: number) => der(0x17, Buffer.from(new Date(ms).toISOString().replace(/[-:T]/g, '').slice(2, 14) + 'Z'));
  const sha256WithRsa = seq(oid(0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x0b), der(0x05));
  const name = seq(der(0x31, seq(oid(0x55, 0x04, 0x03), der(0x0c, Buffer.from('virtual-office')))));
  const serial = randomBytes(16);
  serial[0] = (serial[0] & 0x7f) | 0x40;   // positive, and no leading zero to trim
  const tbs = seq(
    der(0xa0, der(0x02, Buffer.from([2]))),                       // version 3
    der(0x02, serial), sha256WithRsa, name,
    seq(time(now - 86400000), time(now + 730 * 86400000)), name,
    publicKey.export({ type: 'spki', format: 'der' }),
  );
  const signature = sign('sha256', tbs, privateKey);
  const cert = seq(tbs, sha256WithRsa, der(0x03, Buffer.from([0]), signature));
  // Read it back: what Node cannot parse, or what the key did not sign, is not handed to Microsoft.
  if (!new X509Certificate(cert).verify(createPublicKey(privateKey))) throw new Error('the certificate did not come out right');
  return { id: certificateId(cert), der: cert, key: privateKey };
}
