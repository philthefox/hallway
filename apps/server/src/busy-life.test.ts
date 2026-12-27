/**
 * The life of the office without timer or network: the presets of round two, how a snapshot feed
 * asks and what it finds new, and the rules of each feature (birthdays by month and day only, in
 * the office's time zone, 29 February; who is new; the team's plant; which key results; the sprint
 * board; the darts leaderboard). Everything here is made up.
 */
import { describe, expect, it } from 'vitest';
import { placeBeetles, BEETLES_MAX } from '@vo/shared';
import {
  DEMO_ORG, BLANK_MAPPING, FEED_TIER, TIER_FACTOR, EXAMPLE_ORG, defaultMappings, detectSnapshot, filled, fromPreset, presetsFor, readMapping, readRecord, snapshotQuery,
  type FeedMapping, type Known, type ReadRecord,
} from './busy-feeds.ts';
import { dayIn } from './aya.ts';
import {
  birthdayOn, dartsLeaders, lifePerson, monthDay, newInTeam, pickOkr, reachedGoal, rose, sprintBoard, sprintLevel, sprintMilestone, streakStage, teamStreak,
} from './busy-life.ts';

const place = { web: 'https://app.example.test' };

describe('presets of the office life', () => {
  it('reads each list through the workspace that owns it, the members of Example Co through Team life for the darts fields', () => {
    expect(fromPreset('example.people')).toMatchObject({ workspace: 'wsexampleteam', spec: 'staff', mode: 'snapshot', cols: { birthday: 'birth_date__value', elo: 'darts_rating__value', since: 'start_date__value' } });
    expect(fromPreset('example.darts')).toMatchObject({ workspace: 'wsexampleteam', spec: 'dartsGames', sortBrick: 'finishedAt', sortDesc: true, limit: 5 });
    expect(fromPreset('example.events')!.filters).toEqual([{ brick: 'startsAt', comparator: 'greaterThanEqual', value: '$now' }, { brick: 'stage', comparator: 'inList', value: ['voting', 'scheduled'] }]);
    expect(fromPreset('example.okr')).toMatchObject({ workspace: 'wsexamplegoals', spec: 'goalResults', cols: { progress: 'progress__value' } });
    expect(fromPreset('demo.bugs')).toMatchObject({ workspace: 'wsdemoissues', spec: 'issue', cols: { assignee: 'assignee__id' } });
    expect(fromPreset('demo.bugs')!.filters).toContainEqual({ brick: 'category', comparator: 'equal', value: 'defect' });
    // A relation is filtered by its id.
    expect(fromPreset('demo.tasks')!.filters).toEqual([{ brick: 'iteration.id', comparator: 'equal', value: '$activeSprint' }]);
    expect(fromPreset('demo.people')).toMatchObject({ workspace: 'wsdemodirectory', cols: { email: 'email__value' } });
    // Demo Org has no birthday, first day, streak or darts fields.
    expect(Object.keys(fromPreset('demo.people')!.cols)).toEqual(['email']);
  });
  it('makes the tickets of Demo Org the default source of the beetles; Example Co bugs can be picked', () => {
    expect(defaultMappings(DEMO_ORG).bugs).toMatchObject({ on: true, preset: 'demo.bugs' });
    expect(defaultMappings(EXAMPLE_ORG).bugs).toMatchObject({ on: false, preset: 'example.bugs' });
    expect(presetsFor('bugs', EXAMPLE_ORG).map(p => p.id)).toEqual(['example.bugs', 'demo.bugs']);
  });
  it('reads what changes within minutes every 10 minutes, the rest hourly', () => {
    expect(['darts', 'okr', 'bugs', 'tasks'].map(f => FEED_TIER[f as 'darts'])).toEqual(['warm', 'warm', 'warm', 'warm']);
    expect(['foosball', 'foosballPlayers', 'events', 'sprints', 'people'].every(f => FEED_TIER[f as 'events'] === 'cold')).toBe(true);
    expect(TIER_FACTOR.warm * 3).toBe(10);
  });
});

describe('a snapshot feed', () => {
  const events = fromPreset('example.events')!;
  it('fills its tokens as constants, but for "now", which is Aya\'s own now(); is not read while one cannot be filled', () => {
    const q = snapshotQuery(events, { $now: '2026-12-25T10:00:00.000Z' });
    expect(JSON.stringify(q)).toContain('{"nodeType":"condition","brickTechName":"startsAt","brickValueKey":"value","comparator":"greaterThanEqual","valueType":"dateExpression","value":"now()"}');
    expect(JSON.stringify(q)).not.toContain('2026-12-25T10:00:00.000Z');
    expect(q).toMatchObject({ sorting: [{ brickTechName: 'startsAt', brickValueKey: 'value', descending: false }], pagination: { limit: 5, offset: 0 } });
    const tasks = fromPreset('demo.tasks')!;
    expect(filled(tasks, {})).toBe(false);
    expect(filled(tasks, { $activeSprint: 's-12' })).toBe(true);
    expect(snapshotQuery(tasks, { $activeSprint: 's-12' }).filter).toEqual({ nodeType: 'condition', brickTechName: 'iteration', brickValueKey: 'id', comparator: 'equal', valueType: 'constant', value: 's-12' });
  });
  it('takes the new fields from an owner, refuses what cannot be right', () => {
    const m = readMapping({ mode: 'snapshot', workspace: 'w1', spec: 'teamEvents', sortBrick: 'startsAt', sortDesc: false, limit: 3, cols: { start: 'starts_at__value' }, filters: [{ brick: 'stage', comparator: 'inList', value: ['voting'] }, { brick: 'startsAt', comparator: 'greaterThanEqual', value: '$now' }], on: true }) as FeedMapping;
    expect(m).toMatchObject({ mode: 'snapshot', limit: 3, cols: { start: 'starts_at__value' } });
    expect(readMapping({ cols: { amount: 'x__value' } })).toBe('bad_field');
    expect(readMapping({ cols: { place: 'monetary_value__value' } })).toBe('bad_field');
    expect(readMapping({ limit: 500 })).toBe('bad_request');
    expect(readMapping({ filters: [{ brick: 'a', comparator: 'inList', value: 'x' }] })).toBe('bad_filter');
    expect(readMapping({ filters: [{ brick: 'a', comparator: 'equal', value: '$secret' }] })).toBe('bad_filter');
  });
  it('reads the named columns: shown ones into the item, the others kept apart (an assignee, an address, a birthday) and never into the item', () => {
    const r = readRecord({ id: 'm1', computedTitle: 'Erika Beispiel', values: { email__value: 'Erika@Example.test', birth_date__value: '1990-04-02', start_date__value: '2026-12-20', darts_rating__value: 1234.6, darts_games_played__value: 3 } }, fromPreset('example.people')!, 'people', 'c', place)!;
    expect(r.item).toEqual({ id: 'm1', conn: 'c', feed: 'people', title: 'Erika Beispiel', at: expect.any(String), link: 'https://app.example.test/workspace/wsexampleteam/record/staff/m1' });
    expect(r.extra).toMatchObject({ email: 'Erika@Example.test', birthday: '1990-04-02', elo: 1234.6 });
    const ev = readRecord({ id: 'e1', values: { title__value: 'Sommerfest', starts_at__value: '2027-07-01T16:00:00Z', location__value: 'Garten', attendee_count__value: 12 } }, events, 'events', 'c', place)!;
    expect(ev.item).toMatchObject({ title: 'Sommerfest', start: '2027-07-01T16:00:00Z', place: 'Garten', going: 12 });
    const kr = readRecord({ id: 'k1', computedTitle: 'NPS 50', values: { progress__value: 71.6, level__value: 'global', goal__computed_title: 'Happy customers' } }, fromPreset('example.okr')!, 'okr', 'c', place)!;
    expect(kr.item).toMatchObject({ title: 'NPS 50', progress: 72, sub: 'Happy customers' });
    const t = readRecord({ id: 't1', computedTitle: 'Login breaks', values: { status__value: 'inProgress', assignee__id: 'am-1', details__value: 'secret text' } }, fromPreset('demo.bugs')!, 'bugs', 'c', place)!;
    expect(t.item).toMatchObject({ title: 'Login breaks', status: 'inProgress', statusLabel: 'In progress' });
    expect(JSON.stringify(t.item)).not.toContain('am-1');
    expect(JSON.stringify(t)).not.toContain('secret text');
    const k = readRecord({ id: 'f1', values: { game_at__value: '2026-12-25T12:00:00Z', score_a__value: 10, score_b__value: 6 } }, fromPreset('example.foosball')!, 'foosball', 'c', place)!;
    expect(k).toBeNull(); // nothing names it: a match without a computed title is no thing to show
  });
  it('announces nothing at its baseline; then what is new, what moved and, of a complete read, what has gone', () => {
    const m = fromPreset('demo.tasks')!;
    const row = (id: string, status: string): ReadRecord => readRecord({ id, computedTitle: `Task ${id}`, values: { status__value: status, assignee__id: 'am-1' } }, m, 'tasks', 'c', null)!;
    const base = detectSnapshot(new Map(), [row('a', 'open'), row('b', 'inReview')], { baseline: true, full: true, now: 1 });
    expect(base.events).toEqual([]);
    const known = new Map<string, Known>(base.keep.map(k => [k.id, k]));
    // The assignee stays with the server's row, to find the member when the task is done.
    expect((known.get('a')!.item as unknown as { extra: { assignee: string } }).extra.assignee).toBe('am-1');
    const next = detectSnapshot(known, [row('a', 'open'), row('b', 'closed'), row('c', 'open')], { baseline: false, full: true, now: 2 });
    expect(next.events.map(e => [e.type, e.item.id])).toEqual([['moved', 'b'], ['new', 'c']]);
    expect(next.events[0]).toMatchObject({ from: 'inReview', to: 'closed', extra: { assignee: 'am-1' } });
    const gone = detectSnapshot(new Map(next.keep.map(k => [k.id, k])), [row('a', 'open')], { baseline: false, full: true, now: 3 });
    expect(gone.events.map(e => [e.type, e.item.id]).sort()).toEqual([['gone', 'b'], ['gone', 'c']]);
    expect(gone.forget.sort()).toEqual(['b', 'c']);
    // An item of an event never carries what was kept apart.
    expect(JSON.stringify(gone.events.map(e => e.item))).not.toContain('am-1');
  });
  it('a key result: its progress is its state', () => {
    const m = fromPreset('example.okr')!;
    const kr = (p: number) => readRecord({ id: 'k', computedTitle: 'KR', values: { progress__value: p, level__value: 'global' } }, m, 'okr', 'c', null)!;
    const base = detectSnapshot(new Map(), [kr(40)], { baseline: true, full: true, now: 1 });
    const up = detectSnapshot(new Map(base.keep.map(k => [k.id, k])), [kr(100)], { baseline: false, full: true, now: 2 });
    expect(up.events).toMatchObject([{ type: 'moved', from: '40', to: '100' }]);
    expect(rose('40', '100') && reachedGoal('40', '100')).toBe(true);
    expect(reachedGoal('100', '100') || rose('100', '90')).toBe(false);
  });
});

describe('birthdays: the month and the day only', () => {
  it('drops the year at once, and compares month and day of the office\'s date', () => {
    expect(monthDay('1987-03-14')).toBe('03-14');
    expect(monthDay('1987-03-14T00:00:00Z')).toBe('03-14');
    expect(monthDay('14.03.1987')).toBeNull();
    expect(monthDay(null)).toBeNull();
    expect(birthdayOn('03-14', '2027-03-14')).toBe(true);
    expect(birthdayOn('03-14', '2027-03-15')).toBe(false);
    expect(birthdayOn(null, '2027-03-14')).toBe(false);
  });
  it('celebrates 29 February on 28 February in a year without one, and on the day itself in a leap year', () => {
    expect(birthdayOn('02-29', '2027-02-28')).toBe(true);
    expect(birthdayOn('02-29', '2027-03-01')).toBe(false);
    expect(birthdayOn('02-29', '2028-02-29')).toBe(true);
    expect(birthdayOn('02-29', '2028-02-28')).toBe(false);
    expect(birthdayOn('02-29', '2100-02-28')).toBe(true); // 2100 is no leap year
  });
  it('takes the day in Europe/Berlin: just after midnight there is already the birthday, still the day before in UTC', () => {
    const at = Date.parse('2027-03-13T23:30:00Z'); // 00:30 on 14 March in Berlin
    expect(birthdayOn('03-14', dayIn('Europe/Berlin', at))).toBe(true);
    expect(birthdayOn('03-14', dayIn('UTC', at))).toBe(false);
  });
  it('keeps no year of a person, nothing an age could be computed from', () => {
    const p = lifePerson('m1', 'Erika Beispiel', { email: 'Erika@Example.test', birthday: '1990-04-02', since: '2026-12-20', streak: '12', elo: 1200, games: 4 })!;
    expect(p).toEqual({ id: 'm1', name: 'Erika Beispiel', email: 'erika@example.test', birthday: '04-02', since: '2026-12-20', streak: 12, elo: 1200, games: 4 });
    expect(JSON.stringify(p)).not.toContain('1990');
  });
});

describe('new in the team', () => {
  it('from the first day for five days, not before', () => {
    expect(newInTeam('2026-12-21', '2026-12-21')).toBe(true);
    expect(newInTeam('2026-12-21', '2026-12-25')).toBe(true);
    expect(newInTeam('2026-12-21', '2026-12-26')).toBe(false);
    expect(newInTeam('2027-01-04', '2026-12-25')).toBe(false);
    expect(newInTeam(null, '2026-12-25')).toBe(false);
  });
});

describe('the team plant', () => {
  it('grows with the median streak of the team, never wilts below a seed', () => {
    expect(teamStreak([3, 12, 40, null, 0])).toBe(3);
    expect(teamStreak([10, 20])).toBe(10);
    expect(teamStreak([null, null])).toBeNull();
    expect([0, 1, 2, 3, 4, 5, 9, 10, 19, 20, 240].map(streakStage)).toEqual([0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5]);
  });
});

describe('darts', () => {
  it('lists who played, by ELO, top 10, with the member of the office where the address matches', () => {
    const people = [
      lifePerson('1', 'Ada', { email: 'ada@x.test', elo: 1300, games: 5 })!, lifePerson('2', 'Bo', { email: 'bo@x.test', elo: 1500, games: 0 })!,
      lifePerson('3', 'Cy', { email: 'cy@x.test', elo: 1100.4, games: 2 })!, lifePerson('4', 'Di', { email: '', elo: null, games: 3 })!,
    ];
    expect(dartsLeaders(people, e => (e === 'ada@x.test' ? 'mem-ada' : null))).toEqual([{ name: 'Ada', score: 1300, memberId: 'mem-ada' }, { name: 'Cy', score: 1100 }]);
  });
});

describe('OKR thermometers', () => {
  const kr = (id: string, progress: number, level: string) => ({ item: { id, conn: 'c', feed: 'okr' as const, title: `KR ${id}`, at: '', progress }, level });
  it('takes company key results first, then team, never personal ones, at most three', () => {
    expect(pickOkr([kr('t1', 90, 'team'), kr('p1', 99, 'person'), kr('g1', 20, 'global'), kr('g2', 50, 'global'), kr('t2', 10, 'team')]).map(i => i.id)).toEqual(['g2', 'g1', 't1']);
    expect(pickOkr([kr('p1', 99, 'person')])).toEqual([]);
  });
});

describe('the sprint board', () => {
  const m = fromPreset('demo.tasks')!;
  const sprint = { id: 's', conn: 'c', feed: 'sprints' as const, title: 'Sprint Dezember', at: '', start: '2026-12-01' };
  it('counts the tasks per column, done of total, discarded ones not at all', () => {
    const b = sprintBoard(sprint, { end: '2026-12-31' }, [{ status: 'open' }, { status: 'open' }, { status: 'inReview' }, { status: 'closed' }, { status: 'rejected' }], m);
    expect(b.columns.map(c => [c.id, c.count, c.done])).toEqual([['open', 2, false], ['design', 0, false], ['inProgress', 0, false], ['inReview', 1, false], ['closed', 1, true]]);
    expect([b.done, b.total, b.start, b.end]).toEqual([1, 4, '2026-12-01', '2026-12-31']);
    expect([sprintLevel(0, 0), sprintLevel(1, 4), sprintLevel(2, 4), sprintLevel(3, 4), sprintLevel(4, 4)]).toEqual([0, 25, 50, 75, 100]);
  });
  it('says the half and the end once each', () => {
    expect(sprintMilestone({ done: 1, total: 4 }, { done: 2, total: 4 })).toBe('half');
    expect(sprintMilestone({ done: 2, total: 4 }, { done: 3, total: 4 })).toBeNull();
    expect(sprintMilestone({ done: 3, total: 4 }, { done: 4, total: 4 })).toBe('done');
    expect(sprintMilestone({ done: 4, total: 4 }, { done: 4, total: 4 })).toBeNull();
  });
});

describe('beetles', () => {
  const bug = (id: string, memberId?: string) => ({ id, ...(memberId ? { memberId } : {}) });
  const desks: Record<string, number> = { ada: 11, bo: 12 };
  it('crawl at the assignee\'s desk, two at most there; no assignee or no desk: the collection corner; eight at most in all', () => {
    const r = placeBeetles([bug('1', 'ada'), bug('2', 'ada'), bug('3', 'ada'), bug('4'), bug('5', 'nodesk'), bug('6', 'bo')], id => desks[id] ?? null);
    expect(r.shown.map(s => [s.bug.id, s.desk])).toEqual([['1', 11], ['2', 11], ['3', null], ['4', null], ['5', null], ['6', 12]]);
    const many = placeBeetles(Array.from({ length: 12 }, (_, i) => bug(String(i), 'bo')), id => desks[id] ?? null);
    expect(many.shown).toHaveLength(BEETLES_MAX);
    expect(many.more).toBe(4);
    expect(many.shown.filter(s => s.desk === 12)).toHaveLength(2);
  });
  it('the blank mapping knows the snapshot fields', () => { expect(BLANK_MAPPING).toMatchObject({ cols: {}, limit: 100 }); });
});
