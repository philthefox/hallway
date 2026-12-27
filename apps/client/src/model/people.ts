/**
 * The people list: who is shown under which heading, in which order, and what the search finds.
 * Nothing here touches the page or the office, so it runs in a test.
 */
/** `msName`: the name Microsoft gives, where the person chose another one; the search finds them by it too. */
export interface Person { id: string; name: string; msName?: string; role: string; online: boolean; waiting: boolean; statusText: string; deskId: number | null; /** Out for the day (docs/architecture/08-presence-end-of-day.md). */ off?: 'feierabend' | null }
export interface Area { id: number; name?: string; parent?: number }

/** Where someone belongs: the team whose carpet their desk stands on, an office of their own, no desk yet, or the guests. */
export type Team = { kind: 'team'; name: string } | { kind: 'private' | 'noDesk' | 'guests' };

export function teamOf(m: Pick<Person, 'role' | 'deskId'>, areas: readonly Area[]): Team {
  if (m.deskId == null) return { kind: m.role === 'guest' ? 'guests' : 'noDesk' };
  const desk = areas.find(a => a.id === m.deskId);
  const parent = desk?.parent != null ? areas.find(a => a.id === desk.parent) : undefined;
  return parent?.name ? { kind: 'team', name: parent.name } : { kind: 'private' };
}

/** `kind` says what the heading is: who stands with the person (`near`), who is in and who is not (`present`, `absent`), or a team. */
export interface Section<P extends Person> { key: string; kind: 'near' | 'present' | 'feierabend' | 'absent' | 'team'; label: string; people: P[]; online: number }

const ORDER: Record<Team['kind'], number> = { team: 0, private: 1, noDesk: 2, guests: 3 };

/**
 * The list in sections. The search looks at the name (also the one from Microsoft), the team and the status text. Guests still
 * waiting to be let in are left out.
 *
 * By presence (the usual way): first everyone who is in the office, then everyone who is not, so
 * nobody who is in stands below someone who is away. The own line is the very first. Within each
 * of the two, people of one team stay together, in the order of the teams, then by name.
 *
 * By team (`byTeam`): a section for each team, as the office is laid out. In each, the own line
 * first, then who is in, then by name.
 */
export function sections<P extends Person>(members: readonly P[], o: {
  query: string; areas: readonly Area[]; selfId?: string; byTeam?: boolean;
  /** The heading of a team, in the language of the page. */
  label: (team: Team) => string;
  /** The headings "in the office" and "not in". Needed unless `byTeam`. */
  presence?: { present: string; absent: string; near?: string; /** "Feierabend": who left for the day (docs/architecture/08-presence-end-of-day.md). Left out: they stand under "not in". */ feierabend?: string };
  /** The people who stand with the person (their conversation, their room). They get a section of their own, first. Not with `byTeam`. */
  near?: ReadonlySet<string>;
  compare: (a: string, b: string) => number;
}): Section<P>[] {
  const q = o.query.trim().toLocaleLowerCase();
  const found: { m: P; team: Team; label: string }[] = [];
  for (const m of members) {
    if (m.waiting) continue;
    const team = teamOf(m, o.areas), label = o.label(team);
    if (q && !m.name.toLocaleLowerCase().includes(q) && !(m.msName ?? '').toLocaleLowerCase().includes(q) && !label.toLocaleLowerCase().includes(q) && !m.statusText.toLocaleLowerCase().includes(q)) continue;
    found.push({ m, team, label });
  }
  const self = (m: P) => (m.id === o.selfId ? 0 : 1);
  if (!o.byTeam) {
    const byTeamThenName = (a: (typeof found)[number], b: (typeof found)[number]) =>
      self(a.m) - self(b.m) || ORDER[a.team.kind] - ORDER[b.team.kind] || o.compare(a.label, b.label) || o.compare(a.m.name, b.m.name);
    const split = o.presence?.feierabend !== undefined;
    const kindOf = (m: P): 'present' | 'feierabend' | 'absent' => (m.online ? 'present' : split && m.off === 'feierabend' ? 'feierabend' : 'absent');
    // Who left for the day stand by name, not by team and not by when they left (docs/architecture/08-presence-end-of-day.md).
    const byName = (a: (typeof found)[number], b: (typeof found)[number]) => self(a.m) - self(b.m) || o.compare(a.m.name, b.m.name);
    const section = (kind: 'present' | 'feierabend' | 'absent', label: string): Section<P> => {
      const people = found.filter(f => kindOf(f.m) === kind).sort(kind === 'feierabend' ? byName : byTeamThenName).map(f => f.m);
      return { key: kind, kind, label, people, online: kind === 'present' ? people.length : 0 };
    };
    const present = section('present', o.presence?.present ?? ''), absent = section('absent', o.presence?.absent ?? '');
    const feierabend = section('feierabend', o.presence?.feierabend ?? '');
    // Who stands with the person comes first, under a heading of their own. The person themselves stays the first of "in the office".
    const isNear = (m: P) => !!o.near?.has(m.id) && m.id !== o.selfId;
    const near: Section<P> = { key: 'near', kind: 'near', label: o.presence?.near ?? '', people: present.people.filter(isNear), online: 0 };
    near.online = near.people.length;
    if (near.people.length) { present.people = present.people.filter(m => !isNear(m)); present.online = present.people.length; }
    return [near, present, feierabend, absent].filter(s => s.people.length > 0);
  }
  const out = new Map<string, Section<P> & { order: number }>();
  for (const { m, team, label } of found) {
    const key = team.kind === 'team' ? `team:${team.name}` : team.kind;
    let s = out.get(key);
    if (!s) { s = { key, kind: 'team', label, people: [], online: 0, order: ORDER[team.kind] }; out.set(key, s); }
    s.people.push(m);
    if (m.online) s.online++;
  }
  const list = [...out.values()].sort((a, b) => a.order - b.order || o.compare(a.label, b.label));
  for (const s of list) s.people.sort((a, b) => self(a) - self(b) || Number(b.online) - Number(a.online) || o.compare(a.name, b.name));
  return list.map(({ order: _order, ...s }) => s);
}

/**
 * Everything about the members that decides who stands under which heading and in which order
 * (`sections`), as one text: while it stays the same, the list is the one from before with the
 * records of now (`sectionsNow`), and nothing is sorted. Where people stand is not part of it, so a
 * step of anyone does not sort a few hundred names again.
 */
export function sectionsKey(members: readonly Person[], query: string): string {
  const q = query.trim() !== '';
  let key = '';
  for (const m of members) key += `${m.id}\u0001${m.name}\u0001${m.role}\u0001${m.online ? 1 : 0}${m.waiting ? 1 : 0}${m.off ? 1 : 0}\u0001${m.deskId ?? ''}\u0001${q ? m.statusText : ''}\u0002`;
  return key;
}

/** The sections of before with every person as they are now. Someone who is gone is left out (the key says so first, this is for safety). */
export function sectionsNow<P extends Person>(before: readonly Section<P>[], now: (id: string) => P | undefined): Section<P>[] {
  return before.map(s => ({ ...s, people: s.people.map(p => now(p.id)).filter((p): p is P => !!p) }));
}

/** Whether nobody else is in the office: the person is on their own, whoever is on the list as offline. */
export const alone = (members: readonly Pick<Person, 'id' | 'online' | 'waiting'>[], selfId: string): boolean =>
  !members.some(m => m.id !== selfId && m.online && !m.waiting);

// ---- a long list -------------------------------------------------------------------------------

/**
 * Which lines of a long list are drawn: the ones in view and a few around them. `heights` are the
 * heights of all lines in pixels. `before` and `after` are the room the lines left out take up.
 * A short list (up to `min` lines) is drawn whole, so it stays a plain list for everything that reads it.
 */
export function windowOf(heights: readonly number[], scrollTop: number, viewport: number, o: { overscan?: number; min?: number } = {}): { start: number; end: number; before: number; after: number } {
  const n = heights.length, min = o.min ?? 80, overscan = o.overscan ?? 12;
  let total = 0;
  for (const h of heights) total += h;
  if (n <= min) return { start: 0, end: n, before: 0, after: 0 };
  // A list that got shorter while it was scrolled down: the browser moves it back up, and until it says so the old position counts as the end.
  scrollTop = Math.max(0, Math.min(scrollTop, total - viewport));
  let start = 0, y = 0;
  while (start < n && y + heights[start] <= scrollTop) y += heights[start++];
  let end = start, bottom = y;
  while (end < n && bottom < scrollTop + viewport) bottom += heights[end++];
  const first = Math.max(0, start - overscan), last = Math.min(n, end + overscan);
  let before = y, after = total - bottom;
  for (let i = first; i < start; i++) before -= heights[i];
  for (let i = end; i < last; i++) after -= heights[i];
  return { start: first, end: last, before: Math.max(0, before), after: Math.max(0, after) };
}

/** A name that is too long for a label on the map, cut with an ellipsis. Whole names are in the lists. */
export function shortName(name: string, max = 24): string {
  const chars = [...name];
  return chars.length <= max ? name : `${chars.slice(0, max - 1).join('').trimEnd()}…`;
}

/**
 * What a visitor figure of a meeting is called: "Gast", "Gast 2", … in the order they came. Never
 * anything Microsoft knows about the person. `say` is the translation function.
 */
export function visitorName(n: number, say: (key: string, params?: Record<string, string | number>) => string): string {
  return n <= 1 ? say('visitor.name') : say('visitor.nameN', { n });
}
