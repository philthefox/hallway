/**
 * The busy office on the page without the page: the words of every ticker line in both languages,
 * the columns of the pipeline wall, when a sound may play, the queue of flying effects, how sign-ups
 * collapse into one ding, and where the things stand in the floor plan (by role, with fallbacks).
 */
import { describe, expect, it } from 'vitest';
import { compileFloor, type BusyLine, type BusyRecord, type BusyStage, type Layout, type MemberRecord } from '@vo/shared';
import layoutJson from '../../../../maps/fixtures/test-office.layout.json';
import { translate } from '../i18n/index.ts';
import { BellBurst, EffectQueue, FRESH_MS, SoundGate, boardColumns, freshKeys, daysIn, itemSub, lineText, notePlaces, quietFor, signLines } from './busy.ts';
import { areaForRole, resolveSites } from './busySites.ts';

const line = (kind: string, params: Record<string, string | number>, more: Partial<BusyLine> = {}): BusyLine => ({ id: kind, kind, icon: 'deal', feature: 'gong', at: 0, params, text: 'fallback text', ...more });
const de = (l: BusyLine) => lineText(l, (k, p) => translate('de', k, p));
const en = (l: BusyLine) => lineText(l, (k, p) => translate('en', k, p));

describe('the words of a ticker line', () => {
  it('follow the templates of the design in both languages', () => {
    expect(de(line('dealWon', { deal: 'Rollout', customer: 'Acme' }))).toBe('Deal gewonnen: Rollout mit Acme');
    expect(en(line('dealWon', { deal: 'Rollout', customer: 'Acme' }))).toBe('Deal won: Rollout with Acme');
    expect(de(line('dealWon', { deal: 'Rollout', customer: '' }))).toBe('Deal gewonnen: Rollout');
    expect(de(line('dealStage', { deal: 'Rollout', stage: 'Angebot versendet' }))).toBe('Rollout ist jetzt in Angebot versendet');
    expect(en(line('lead', { company: 'Globex' }))).toBe('New website lead: Globex');
    expect(de(line('campaign', { campaign: 'Winter' }))).toBe('Kampagne verschickt: Winter');
    expect(de(line('org', { org: 'Initech' }))).toBe('Neue Aya-Organisation: Initech');
    expect(en(line('signup', { name: 'firma.test', org: '' }))).toBe('New in Aya: firma.test');
    expect(de(line('signups', { count: 1 }))).toBe('1 neue Person in Aya');
    expect(de(line('signups', { count: 5 }))).toBe('5 neue Leute in Aya');
    expect(en(line('signups', { count: 5 }))).toBe('5 new people in Aya');
  });
  it('fall back to the sentence of the office for a kind this page does not know', () => {
    expect(de(line('pingpong', { winner: 'Ada' }))).toBe('fallback text');
  });
  it('say how much happened today when nothing new came for an hour', () => {
    const now = 10 * 3_600_000, old = [line('lead', { company: 'A' }, { at: now - 2 * 3_600_000 }), line('lead', { company: 'B' }, { at: now - 3 * 3_600_000 })];
    const shown = signLines(old, now);
    expect(shown.map(l => l.kind)).toEqual(['generic', 'lead', 'lead']);
    expect(de(shown[0])).toBe('Im Büro ist was los: 2 Neuigkeiten heute');
    expect(en(shown[0])).toBe('Busy day: 2 updates today');
    expect(signLines([line('lead', { company: 'A' }, { at: now - 60_000 })], now).map(l => l.kind)).toEqual(['lead']);
    expect(signLines([], now)).toEqual([]);
  });
});

describe('the pipeline wall', () => {
  const stage = (id: string, n = 0): BusyStage => ({ id, label: id, deals: Array.from({ length: n }, (_, i) => ({ id: `${id}${i}`, conn: 'c', feed: 'deals', title: 't', at: '' })), total: n });
  it('shows the last open stages (at most five) and the won column, 4 to 6 columns', () => {
    const eight = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'won'].map(id => stage(id));
    expect(boardColumns(eight)).toMatchObject({ cols: 6 });
    expect(boardColumns(eight).columns.map(c => c?.id)).toEqual(['c', 'd', 'e', 'f', 'g', 'won']);
    const three = ['a', 'b', 'won'].map(id => stage(id));
    expect(boardColumns(three).cols).toBe(4);
    expect(boardColumns(three).columns.map(c => c?.id ?? null)).toEqual([null, 'a', 'b', 'won']);
    expect(boardColumns(null).columns).toEqual([null, null, null, null]);
  });
  it('stacks at most four notes in a column, every 6 px', () => {
    const at = notePlaces({ x: 5, y: 10, w: 14, h: 26 }, 7);
    expect(at).toHaveLength(4);
    expect(at.map(p => p.y)).toEqual([12, 18, 24, 30]);
  });
  it('counts the days a deal has been in its stage', () => {
    expect(daysIn({ id: 'd', conn: 'c', feed: 'deals', title: '', at: '', since: new Date(Date.UTC(2026, 0, 1)).toISOString() }, Date.UTC(2026, 0, 4, 12))).toBe(3);
    expect(daysIn({ id: 'd', conn: 'c', feed: 'deals', title: '', at: '' })).toBeNull();
  });
});

describe('when a sound may play', () => {
  const ok = { on: true, visible: true, quiet: false };
  it('never while switched off, hidden, quiet, or for an old line', () => {
    const g = new SoundGate();
    expect(g.allowed('gong', { ...ok, on: false, now: 1e6, lineAt: 1e6 })).toBe(false);
    expect(g.allowed('gong', { ...ok, visible: false, now: 1e6, lineAt: 1e6 })).toBe(false);
    expect(g.allowed('gong', { ...ok, quiet: true, now: 1e6, lineAt: 1e6 })).toBe(false);
    expect(g.allowed('gong', { ...ok, now: 1e6, lineAt: 1e6 - 31_000 })).toBe(false);
    expect(g.allowed('gong', { ...ok, now: 1e6, lineAt: 1e6 })).toBe(true);
  });
  it('the gong once a minute, the bell once in 30 s, nothing within 10 s of the last', () => {
    const g = new SoundGate(), at = (now: number) => ({ ...ok, now, lineAt: now });
    expect(g.allowed('gong', at(0 + 1e6))).toBe(true);
    expect(g.allowed('bell', at(5_000 + 1e6))).toBe(false);
    expect(g.allowed('bell', at(11_000 + 1e6))).toBe(true);
    expect(g.allowed('gong', at(50_000 + 1e6))).toBe(false);
    expect(g.allowed('gong', at(61_000 + 1e6))).toBe(true);
    expect(g.allowed('bell', at(75_000 + 1e6))).toBe(true);
  });
  it('is quiet in a meeting, a call, on do not disturb, away or right back', () => {
    const me = { status: 'active', teamsNote: '', inMeeting: null, teamsCall: null } as unknown as MemberRecord;
    expect(quietFor(me)).toBe(false);
    expect(quietFor({ ...me, inMeeting: 'room:3' })).toBe(true);
    expect(quietFor({ ...me, teamsCall: { since: '', with: null } })).toBe(true);
    expect(quietFor({ ...me, teamsNote: 'dnd' })).toBe(true);
    expect(quietFor({ ...me, status: 'away' })).toBe(true);
    expect(quietFor({ ...me, status: 'brb' as MemberRecord['status'] })).toBe(true);
    // Focusing: the office's own sounds stay quiet.
    expect(quietFor({ ...me, status: 'focus' })).toBe(true);
    expect(quietFor(undefined)).toBe(true);
  });
});

describe('effects and the bell', () => {
  it('run three at once, each kind once; more wait in a queue of three, the oldest dropped', () => {
    const q = new EffectQueue(), ran: string[] = [];
    expect(q.request('confetti', () => ran.push('c1'))).toBe('now');
    expect(q.request('confetti', () => ran.push('c2'))).toBe('queued');
    expect(q.request('planes', () => ran.push('p1'))).toBe('now');
    expect(q.request('rocket', () => ran.push('r1'))).toBe('now');
    q.request('confetti', () => ran.push('c3')); q.request('confetti', () => ran.push('c4')); q.request('planes', () => ran.push('p2'));
    expect(q.queued).toBe(3);
    q.done('confetti');
    expect(ran).toEqual(['c1', 'p1', 'r1', 'c3']);
  });
  it('rings once in 30 s; who signs up meanwhile rings with the next ding, with the count', () => {
    const b = new BellBurst();
    expect(b.arrive(1, 0)).toBe(1);
    expect(b.arrive(1, 5_000)).toBe(0);
    expect(b.arrive(3, 9_000)).toBe(0);
    expect(b.due(20_000)).toBe(0);
    expect(b.due(30_000)).toBe(4);
    expect(b.arrive(2, 70_000)).toBe(2);
  });
});

describe('where the things of the busy office stand', () => {
  const layout = layoutJson as unknown as Layout, floor = compileFloor(layout);
  it('finds the roles in the office without any being named: the entrance, the sales corner, the hallway', () => {
    expect(areaForRole(layout, 'entrance')?.kind).toBe('spawn');
    expect(areaForRole(layout, 'sales')?.name).toBe('Customer lounge');
    expect(areaForRole(layout, 'hallway')?.name).toBe('Street');
  });
  it('takes the things the floor plan places itself, puts the rest on free tiles of its area, and the bell on a counter of the entrance', () => {
    const { sites, sales, entrance } = resolveSites(layout, floor);
    expect(Object.keys(sites).sort()).toEqual(['bell', 'gong', 'launch', 'mailbox', 'pipeline', 'ticker']);
    expect(sites.gong!.areaId).toBe(areaForRole(layout, 'sales')!.id);
    expect(sites.pipeline!.areaId).toBe(areaForRole(layout, 'sales')!.id);
    expect(sites.ticker!.areaId).toBe(areaForRole(layout, 'hallway')!.id);
    expect(sites.mailbox!.areaId).toBe(areaForRole(layout, 'entrance')!.id);
    expect(sales && entrance).toBeTruthy();
    // The office of the Gather map places the gong, the wall, the mailbox, the ticker and the pad itself: those are drawn as furniture.
    for (const id of ['gong', 'pipeline', 'mailbox', 'ticker', 'launch'] as const) expect(sites[id]!.fromLayout, id).toBe(true);
    const placed = (v: string) => layout.objects!.find(o => o.v === v)!;
    expect(sites.gong).toMatchObject({ x: placed('gong').x, y: placed('gong').y });
    // What the office places itself: on a tile one can stand on, nothing on top of another.
    const tiles = new Set<string>();
    for (const [id, s] of Object.entries(sites)) {
      if (s!.fromLayout || (id === 'bell' && s!.px !== undefined)) continue;
      const w = { gong: 1, pipeline: 3, mailbox: 1, ticker: 4, launch: 2, bell: 1 }[id as 'gong']!;
      for (let i = 0; i < w; i++) { const k = `${s!.x + i},${s!.y}`; expect(tiles.has(k)).toBe(false); tiles.add(k); expect(floor.blocked[s!.y * floor.width + s!.x + i]).toBe(0); }
    }
  });
  it('follows a floor plan that names roles and places the things itself', () => {
    // Without the things of the Gather map: the office finds places for them by the roles of the areas.
    const busy = new Set(['gong', 'pipeline-board', 'lead-mailbox', 'ticker-frame', 'launch-pad']);
    const bare = (layout.objects ?? []).filter(o => !busy.has(o.v));
    const named: Layout = { ...layout, areas: layout.areas.map(a => (a.name === 'Street' ? { ...a, role: 'sales' as const } : a)), objects: [...bare, { id: 99001, v: 'gong', x: 30, y: 25 }] };
    const { sites } = resolveSites(named, compileFloor(named));
    expect(sites.gong).toMatchObject({ x: 30, y: 25, fromLayout: true });
    expect(sites.pipeline).toMatchObject({ fromLayout: false, areaId: named.areas.find(a => a.name === 'Street')!.id });
  });
});

describe('a private person', () => {
  it('is "Individual" in a line and on a card, never a name', () => {
    const item = { id: 'l', conn: 'c', feed: 'leads' as const, title: '', at: '', individual: true as const };
    expect(de(line('lead', { company: '' }, { item }))).toBe('Neuer Lead über die Website: Privatperson');
    expect(en(line('org', { org: '' }, { item: { ...item, feed: 'orgs' } }))).toBe('New Aya organisation: Individual');
    expect(de(line('signup', { name: '', org: '' }, { item: { ...item, feed: 'signups' } }))).toBe('Neu in Aya: Privatperson');
  });
});

describe('the source of a lead', () => {
  it('is said in the language of the page by its option, else as Aya sent it', () => {
    const item = { id: 'l', conn: 'c', feed: 'leads' as const, title: 'Acme', at: '', sub: 'Other', subOption: 'other' };
    expect(itemSub(item, (k, p) => translate('de', k, p))).toBe('Sonstiges');
    expect(itemSub(item, (k, p) => translate('en', k, p))).toBe('Other');
    expect(itemSub({ ...item, sub: 'Messe', subOption: 'messe' }, (k, p) => translate('de', k, p))).toBe('Messe');
    expect(itemSub({ ...item, sub: 'Plan', subOption: undefined }, (k, p) => translate('de', k, p))).toBe('Plan');
  });
});

describe('the cue of a thing that changed', () => {
  const line = (kind: string, item?: { id: string }): BusyLine => ({ id: kind, kind, icon: 'deal', feature: 'gong', params: {}, text: '', at: 0, ...(item ? { item } : {}) } as unknown as BusyLine);
  it('names the boxes a line plays on, and the sign that shows it', () => {
    expect(freshKeys(line('dealWon'), null)).toEqual(['gong', 'pipeline', 'ticker']);
    expect(freshKeys(line('lead'), null)).toEqual(['mailbox', 'ticker']);
    expect(freshKeys(line('signups'), null)).toEqual(['bell', 'ticker']);
    // A quiet line is not on the sign.
    expect(freshKeys(line('taskDone'), null)).toEqual(['sprint']);
    const r = { okr: [{ id: 'a' }, { id: 'b' }] } as unknown as BusyRecord;
    expect(freshKeys(line('okrRise', { id: 'b' }), r)).toEqual(['okr-1']);
    expect(freshKeys(line('somethingNew'), null)).toEqual(['ticker']);
    expect(FRESH_MS).toBeGreaterThanOrEqual(2000);
  });
});
