/**
 * The busy office on the page (docs/architecture/06-aya-busy-office.md), without the page: the words of a ticker line, which
 * stages the pipeline wall shows, where its notes sit, when a sound may play, how effects queue up,
 * how sign-ups collapse into one ding, and the personal setting "Office sounds". The stage
 * (render/busyLayer.ts), the overlay over the map (ui/busy) and the pane use these.
 */
import { fictional } from './demo.ts';
import { PIPELINE_NOTES, type BusyFeed, type BusyItem, type BusyLine, type BusyRecord, type BusyStage, type MemberRecord } from '@vo/shared';
import { isKey, type MessageKey } from '../i18n/index.ts';

// ---- words ------------------------------------------------------------------------------------------

type Say = (key: MessageKey, params?: Record<string, string | number>) => string;
/**
 * The sentence of a line in the page's language. A kind this page does not know (another branch
 * added it on the server) is shown with the English sentence the server sent along.
 */
export function lineText(line: BusyLine, say: Say): string {
  const p = line.params ?? {};
  // A private person has no name on the wire: the page says "Individual".
  const anon = say('busy.individual');
  const named = ({ lead: 'company', org: 'org', signup: 'name' } as Record<string, string>)[line.kind];
  const s = (k: string) => fictional(String(p[k] ?? ''), say) || (k === named && line.item?.individual ? anon : '');
  switch (line.kind) {
    case 'dealWon': return s('customer') ? say('busy.line.dealWon', { deal: s('deal'), customer: s('customer') }) : say('busy.line.dealWon.plain', { deal: s('deal') });
    case 'dealStage': return say('busy.line.dealStage', { deal: s('deal'), stage: s('stage') });
    case 'lead': return say('busy.line.lead', { company: s('company') });
    case 'campaign': return say('busy.line.campaign', { campaign: s('campaign') });
    case 'org': return say('busy.line.org', { org: s('org') });
    case 'signup': return s('org') ? say('busy.line.signup', { name: s('name'), org: s('org') }) : say('busy.line.signup.plain', { name: s('name') });
    case 'signups': return say('busy.line.signups', { count: Number(p.count ?? line.count ?? 0) });
    case 'generic': return say('busy.line.generic', { count: Number(p.count ?? line.count ?? 0) });
    // The life of the office (round two).
    case 'darts': return say('busy.line.darts');
    case 'foosball': return s('score') ? say('busy.line.foosball', { score: s('score') }) : say('busy.line.foosball.plain');
    case 'event': return s('date') ? say('busy.line.event', { title: s('title'), date: dayOf(s('date')) }) : say('busy.line.event.plain', { title: s('title') });
    case 'okr': return say('busy.line.okr', { kr: s('kr') });
    case 'okrRise': return say('busy.line.okrRise', { kr: s('kr') });
    case 'bugFixed': return say('busy.line.bugFixed', { title: s('title') });
    case 'taskDone': return say('busy.line.taskDone', { task: s('task') });
    case 'sprintHalf': return say('busy.line.sprintHalf', { name: s('name') });
    case 'sprintDone': return say('busy.line.sprintDone', { name: s('name') });
    case 'streak': return say('busy.line.streak', { count: Number(p.days ?? 0) });
    case 'welcome': return say('busy.line.welcome', { name: s('name') });
    case 'birthday': return say('busy.line.birthday', { name: s('name') });
    default: return line.text;
  }
}
/**
 * The lines the Flurfunk sign runs through, newest first. When nothing new came for an hour, the
 * sign says how much happened today instead (docs/architecture/06-aya-busy-office.md), then the lines again.
 */
export function signLines(ticker: readonly BusyLine[], now: number): BusyLine[] {
  const lines = [...ticker].sort((a, b) => b.at - a.at);
  if (!lines.length || now - lines[0].at < 3_600_000) return lines;
  const generic: BusyLine = { id: 'generic', kind: 'generic', icon: 'event', feature: 'ticker', at: now, params: { count: lines.length }, text: `Busy day: ${lines.length} updates today`, count: lines.length };
  return [generic, ...lines];
}
/** What a thing is called on the page: its title, or "Individual" for a private person. */
/** The second line of a thing: a known option (a lead's source) in the language of the page, else as Aya sent it. */
export const itemSub = (item: BusyItem, say: Say): string => {
  const key = item.subOption ? `busy.source.${item.subOption}` : '';
  return key && isKey(key) ? say(key) : fictional(item.sub ?? '', say);
};
export const itemTitle = (item: BusyItem, say: Say): string => fictional(item.title, say) || (item.individual ? say('busy.individual') : '');
/** The kind of thing an item is, for the heading of its card. */
export const itemKind = (item: BusyItem): MessageKey => KIND_OF[item.feed];
const KIND_OF: Record<BusyFeed, MessageKey> = {
  deals: 'busy.card.deal', leads: 'busy.card.lead', campaigns: 'busy.card.campaign', orgs: 'busy.card.org', signups: 'busy.card.signup',
  darts: 'busy.card.darts', foosball: 'busy.card.foosball', foosballPlayers: 'busy.card.foosball', events: 'busy.card.event', okr: 'busy.card.okr',
  bugs: 'busy.card.bug', sprints: 'busy.card.sprint', tasks: 'busy.card.task', people: 'busy.card.person',
};
/** A date of Aya (ISO) as the day of the page's language, "Fri, 9 Jan". */
export function dayOf(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  try { return d.toLocaleDateString(document.documentElement.lang || undefined, { weekday: 'short', day: 'numeric', month: 'short' }); } catch { return iso.slice(0, 10); }
}
/** The step of a thermometer, 0–10, for its progress in percent. */
export const okrLevel = (progress: number): number => Math.max(0, Math.min(10, Math.round((Number(progress) || 0) / 10)));
/** The look of the sprint board, 0/25/50/75/100, for done of total. */
export const sprintLevel = (done: number, total: number): 0 | 25 | 50 | 75 | 100 => (total > 0 ? (Math.max(0, Math.min(4, Math.floor(done / total * 4))) * 25) as 0 | 25 | 50 | 75 | 100 : 0);

/** Whole days an open deal has been in its stage. */
export const daysIn = (item: BusyItem, now = Date.now()): number | null => (item.since ? Math.max(0, Math.floor((now - Date.parse(item.since)) / 86400_000)) : null);

// ---- the pipeline wall ------------------------------------------------------------------------------

/**
 * Which stages the wall shows: the last open stages (those nearest the win, at most five) and the
 * column of today's wins, 4 to 6 columns as the art has them. Fewer stages leave columns empty at
 * the front (null). The card lists all stages.
 */
export function boardColumns(stages: readonly BusyStage[] | null): { cols: 4 | 5 | 6; columns: (BusyStage | null)[] } {
  if (!stages?.length) return { cols: 4, columns: [null, null, null, null] };
  const won = stages[stages.length - 1], open = stages.slice(0, -1).slice(-5);
  const shown: (BusyStage | null)[] = [...open, won];
  while (shown.length < 4) shown.unshift(null);
  return { cols: shown.length as 4 | 5 | 6, columns: shown };
}
/** Where the notes of a column sit, inside a column rectangle of the board's image: stacked every 6 px, 4 at most. */
export function notePlaces(col: { x: number; y: number; w: number; h: number }, n: number): { x: number; y: number }[] {
  return Array.from({ length: Math.min(n, PIPELINE_NOTES) }, (_, i) => ({ x: col.x + Math.floor((col.w - 9) / 2), y: col.y + 2 + i * 6 }));
}

// ---- sound ------------------------------------------------------------------------------------------

/** The personal setting "Office sounds" (docs/architecture/06-aya-busy-office.md): off unless the person switched it on on this device. */
const SOUND_KEY = 'vo.sounds';
export function soundsOn(): boolean { try { return localStorage.getItem(SOUND_KEY) === '1'; } catch { return false; } }
export function setSoundsOn(on: boolean): void { try { if (on) localStorage.setItem(SOUND_KEY, '1'); else localStorage.removeItem(SOUND_KEY); } catch { /* storage is off: no sound */ } }

/** Whether the person is somewhere a sound would disturb: in a meeting or a call, on do not disturb, focusing, away or right back. */
export function quietFor(me: MemberRecord | null | undefined): boolean {
  if (!me) return true;
  const note = me.teamsNote ?? '';
  return me.status === 'busy' || me.status === 'focus' || me.status === 'away' || me.status === 'brb' || !!me.inMeeting || !!me.teamsCall || ['call', 'meeting', 'presenting', 'dnd', 'brb', 'away'].includes(note);
}

/**
 * When a busy sound may play (docs/architecture/06-aya-busy-office.md): the gong at most once a minute, the bell once
 * in 30 seconds, none within 10 seconds of the last busy sound, never for a line older than 30
 * seconds (what a reconnect brings in), never while the tab is hidden or the person is quiet.
 */
export type BusySound = 'gong' | 'bell' | 'thud' | 'coffee';
/** How long after a sound of a kind the next of the kind may come, ms: the coffee machine at most every ten minutes. */
const SOUND_GAP: Record<BusySound, number> = { gong: 60_000, bell: 30_000, thud: 30_000, coffee: 600_000 };
export class SoundGate {
  private last: Record<BusySound, number> = { gong: -Infinity, bell: -Infinity, thud: -Infinity, coffee: -Infinity };
  private any = -Infinity;
  allowed(kind: BusySound, o: { now: number; lineAt: number; on: boolean; visible: boolean; quiet: boolean }): boolean {
    if (!o.on || !o.visible || o.quiet || o.now - o.lineAt > 30_000) return false;
    if (o.now - this.last[kind] < SOUND_GAP[kind] || o.now - this.any < 10_000) return false;
    this.last[kind] = this.any = o.now;
    return true;
  }
}

// ---- effects ----------------------------------------------------------------------------------------

export type EffectKind = 'confetti' | 'planes' | 'rocket';
/**
 * Flying effects at once (docs/architecture/06-aya-busy-office.md): three instances in the office, each kind once; more wait
 * in a queue of three, the oldest dropped (the ticker keeps the line).
 */
export class EffectQueue {
  private running = new Set<EffectKind>();
  private waiting: { kind: EffectKind; run: () => void }[] = [];
  /** Runs it now when it may, else queues it. */
  request(kind: EffectKind, run: () => void): 'now' | 'queued' {
    if (!this.running.has(kind) && this.running.size < 3) { this.running.add(kind); run(); return 'now'; }
    this.waiting.push({ kind, run });
    if (this.waiting.length > 3) this.waiting.shift();
    return 'queued';
  }
  /** An effect ended: the next that may, runs. */
  done(kind: EffectKind): void {
    this.running.delete(kind);
    const i = this.waiting.findIndex(w => !this.running.has(w.kind));
    if (i >= 0 && this.running.size < 3) { const [w] = this.waiting.splice(i, 1); this.running.add(w.kind); w.run(); }
  }
  get size(): number { return this.running.size; }
  get queued(): number { return this.waiting.length; }
}

/**
 * The bell rings at most once in 30 seconds; who signs up meanwhile rings with the next ding, which
 * then says how many ("×5", docs/architecture/06-aya-busy-office.md). `arrive` returns how many the ding rings for, or 0
 * when it waits; `due` the count of the waiting ones once their ding is due.
 */
export class BellBurst {
  private lastDing = -Infinity;
  private pending = 0;
  arrive(n: number, now: number): number {
    if (now - this.lastDing >= 30_000) { const count = this.pending + n; this.pending = 0; this.lastDing = now; return count; }
    this.pending += n;
    return 0;
  }
  due(now: number): number {
    if (!this.pending || now - this.lastDing < 30_000) return 0;
    const count = this.pending; this.pending = 0; this.lastDing = now;
    return count;
  }
}

/** The record of the busy office in a store of records (the page's mirror). */
export function busyOf(tables: Map<string, Map<string, unknown>> | undefined): BusyRecord | null {
  const r = tables?.get('busy')?.get('main') as BusyRecord | undefined;
  return r && typeof r === 'object' && r.on ? r : null;
}

/** How long a thing that changed counts as new, for the cue the page lays over it. */
export const FRESH_MS = 2600;

/** Which boxes of the page a line of the busy office changes: the thing it plays on, and the sign that shows it. */
export function freshKeys(line: BusyLine, r: BusyRecord | null): string[] {
  const okr = () => { const i = (r?.okr ?? []).findIndex(k => k.id === line.item?.id); return `okr-${i < 0 ? 0 : i}`; };
  const keys: Record<string, string[]> = {
    dealWon: ['gong', 'pipeline'], dealStage: ['pipeline'], lead: ['mailbox'], org: ['launch'], signup: ['bell'], signups: ['bell'],
    darts: ['dartboard', 'scoreboard'], foosball: ['foosball', 'scoreboard'], event: ['events'], okr: [okr()], okrRise: [okr()],
    taskDone: ['sprint'], sprintDone: ['sprint'], sprintHalf: ['sprint'], streak: ['plant'], bug: ['bugs'], bugNew: ['bugs'], bugFixed: ['bugs'],
  };
  const out = [...(keys[line.kind] ?? [])];
  if (line.kind !== 'okrRise' && line.kind !== 'taskDone') out.push('ticker');
  return out;
}
