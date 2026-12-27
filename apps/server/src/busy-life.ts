/**
 * The life of the office (docs/architecture/06-aya-busy-office.md), without timer or network: what busy.ts needs to
 * turn the lists of Aya into darts on the board, posters on the event board, thermometers, beetles,
 * the sprint board, the team's plant, balloons and cakes. Pure functions, tested in busy-life.test.ts.
 *
 * Birthdays: only the month and the day are ever compared, here and only here, on the server
 * (`monthDay`); the year never leaves this file, no age is computed anywhere, nothing of it is
 * logged or written to the database. Someone born on 29 February is celebrated on 28 February in a
 * year without one (decided: the birthday stays in its month).
 */
import type { BusyItem, BusyLeader, BusySprint } from '@vo/shared';

// ---- people --------------------------------------------------------------------------------------

/** One member of Aya as the office keeps them in memory: no year of birth, only the month and day. */
export interface LifePerson {
  /** The member record's id in Aya (assignees and players point at it). */
  id: string;
  /** Their name as Aya computes it: shown only on the voluntary darts leaderboard. */
  name: string;
  email: string;
  /** "MM-DD" of the birthday, or null. Never the year. */
  birthday: string | null;
  /** The first day in the team (YYYY-MM-DD), or null. */
  since: string | null;
  /** Days in a row with time tracked, or null. */
  streak: number | null;
  /** Darts: ELO (computed in Team life) and how many results they have. */
  elo: number | null;
  games: number | null;
}

const DATE = /^(\d{4})-(\d{2})-(\d{2})/;
/** The month and day of a date (YYYY-MM-DD…), "MM-DD", or null: the year is dropped right here. */
export function monthDay(date: unknown): string | null {
  const m = typeof date === 'string' ? DATE.exec(date.trim()) : null;
  if (!m) return null;
  const mo = Number(m[2]), d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return `${m[2]}-${m[3]}`;
}
const leap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
/**
 * Whether `md` ("MM-DD") is the birthday on `day` (YYYY-MM-DD, the date of the office's time zone,
 * Europe/Berlin by default). 29 February counts on 28 February when the year has no 29th.
 */
export function birthdayOn(md: string | null, day: string): boolean {
  if (!md) return false;
  const m = DATE.exec(day);
  if (!m) return false;
  const today = `${m[2]}-${m[3]}`;
  if (md === today) return true;
  return md === '02-29' && today === '02-28' && !leap(Number(m[1]));
}

/** How many days the balloons stay: the first day in the team and the four after it (at least three working days). */
export const WELCOME_DAYS = 5;
const dayNumber = (day: string): number | null => { const m = DATE.exec(day); return m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86400_000 : null; };
/** Whether someone whose first day is `since` is new in the team on `day` (both YYYY-MM-DD): from that day on, for `WELCOME_DAYS` days. */
export function newInTeam(since: string | null, day: string, days = WELCOME_DAYS): boolean {
  const a = since ? dayNumber(since) : null, b = dayNumber(day);
  return a !== null && b !== null && b >= a && b - a < days;
}

/** A person of Aya from a record read with the people mapping: the year of a birthday is dropped before anything else sees it. */
export function lifePerson(id: string, title: string, extra: Record<string, unknown> | undefined): LifePerson | null {
  const x = extra ?? {};
  const email = typeof x.email === 'string' ? x.email.trim().toLowerCase() : '';
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() && Number.isFinite(Number(v)) ? Number(v) : null);
  const since = typeof x.since === 'string' && DATE.test(x.since) ? x.since.slice(0, 10) : null;
  return { id, name: title, email, birthday: monthDay(x.birthday), since, streak: num(x.streak), elo: num(x.elo), games: num(x.games) };
}

// ---- the team's streak plant -------------------------------------------------------------------------

/**
 * The team's streak (decided): the median of the time-tracking streaks (`tracking_streak`, days
 * in a row) of the active members who have one. A team number, no single person's: half the team
 * has tracked at least this many days in a row. Null when nobody has one.
 */
export function teamStreak(values: readonly (number | null)[]): number | null {
  const v = values.filter((x): x is number => x !== null && x >= 0).sort((a, b) => a - b);
  if (!v.length) return null;
  return Math.floor(v[Math.floor((v.length - 1) / 2)]);
}
/** The stage of the plant by days (docs/architecture/06-aya-busy-office.md): seed, 1–2, 3–4, 5–9, 10–19, 20+ in flower. It never wilts: a broken streak is a seed again. */
export function streakStage(days: number): number {
  return days >= 20 ? 5 : days >= 10 ? 4 : days >= 5 ? 3 : days >= 3 ? 2 : days >= 1 ? 1 : 0;
}

// ---- darts and foosball ------------------------------------------------------------------------------

/** The voluntary darts leaderboard: players who have played (results > 0), by ELO, top 10. */
export function dartsLeaders(people: readonly LifePerson[], memberOf: (email: string) => string | null, max = 10): BusyLeader[] {
  return people.filter(p => (p.games ?? 0) > 0 && p.elo !== null && p.name)
    .sort((a, b) => b.elo! - a.elo! || a.name.localeCompare(b.name))
    .slice(0, max)
    .map(p => { const memberId = p.email ? memberOf(p.email) : null; return { name: p.name.slice(0, 60), score: Math.round(p.elo!), ...(memberId ? { memberId } : {}) }; });
}

// ---- OKR ---------------------------------------------------------------------------------------------

const LEVEL_RANK: Record<string, number> = { global: 0, company: 0, team: 1 };
/**
 * The key results on the thermometers (at most 3): company level first, then team; never personal
 * ones (also when a mapping lets them through). Within a level the one nearest its goal first.
 */
export function pickOkr<T extends { item: BusyItem; level?: unknown }>(rows: readonly T[], max = 3): BusyItem[] {
  return rows
    .filter(r => typeof r.item.progress === 'number' && (LEVEL_RANK[String(r.level ?? 'global')] ?? -1) >= 0)
    .sort((a, b) => (LEVEL_RANK[String(a.level ?? 'global')] - LEVEL_RANK[String(b.level ?? 'global')]) || (b.item.progress! - a.item.progress!) || a.item.title.localeCompare(b.item.title))
    .slice(0, max)
    .map(r => r.item);
}
/** A key result reached its goal between two reads. */
export const reachedGoal = (from: string, to: string): boolean => Number(from) < 100 && Number(to) >= 100;
/** Progress rose between two reads (the thermometer bubbles). */
export const rose = (from: string, to: string): boolean => Number.isFinite(Number(from)) && Number.isFinite(Number(to)) && Number(to) > Number(from);

// ---- the sprint board --------------------------------------------------------------------------------

/**
 * The board of the active sprint: its tasks counted per status column, in the order of the open
 * values, then the done column. A task in no column (discarded) is not counted.
 */
export function sprintBoard(sprint: BusyItem, extra: { end?: unknown } | undefined, tasks: readonly { status: string }[], m: { openValues: string[]; doneValues: string[]; labels: Record<string, string> }): BusySprint {
  const cols = [...m.openValues.map(v => ({ id: v, done: false })), ...m.doneValues.slice(0, 1).map(v => ({ id: v, done: true }))];
  const columns = cols.map(c => ({ id: c.id, label: m.labels[c.id] || c.id, done: c.done, count: tasks.filter(t => (c.done ? m.doneValues.includes(t.status) : t.status === c.id)).length }));
  const total = columns.reduce((n, c) => n + c.count, 0), done = columns.filter(c => c.done).reduce((n, c) => n + c.count, 0);
  return { item: sprint, start: sprint.start ?? '', end: typeof extra?.end === 'string' ? extra.end : '', columns, done, total };
}
/** The art's level of the board: 0, 25, 50, 75, 100 by done of total, rounded down. */
export const sprintLevel = (done: number, total: number): 0 | 25 | 50 | 75 | 100 => {
  if (!total) return 0;
  const p = (done / total) * 100;
  return p >= 100 ? 100 : p >= 75 ? 75 : p >= 50 ? 50 : p >= 25 ? 25 : 0;
};
/** Whether a task done made the sprint cross its half or finish (docs/architecture/06-aya-busy-office.md: the ticker says only these). */
export function sprintMilestone(before: { done: number; total: number }, after: { done: number; total: number }): 'half' | 'done' | null {
  if (!after.total) return null;
  if (after.done >= after.total && before.done < before.total) return 'done';
  if (after.done * 2 >= after.total && before.done * 2 < (before.total || after.total)) return 'half';
  return null;
}
