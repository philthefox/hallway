import { wallOnEdge, type CompiledFloor, type Dir } from './grid.ts';
import type { GroupRecord, MemberRecord } from './records.ts';

export const tileDistance = (a: { x: number; y: number }, b: { x: number; y: number }): number =>
  Math.hypot(a.x - b.x, a.y - b.y);

/** Neighbouring tiles (8 around) with no wall in between. A diagonal needs one free L-shaped path. */
export function adjacent(f: CompiledFloor, a: { x: number; y: number }, b: { x: number; y: number }): boolean {
  const dx = b.x - a.x, dy = b.y - a.y;
  if (Math.abs(dx) > 1 || Math.abs(dy) > 1) return false;
  if (dx === 0 && dy === 0) return true;
  const h: Dir = dx > 0 ? 2 : 1, v: Dir = dy > 0 ? 0 : 3;
  if (dy === 0) return !wallOnEdge(f, a.x, a.y, h);
  if (dx === 0) return !wallOnEdge(f, a.x, a.y, v);
  const viaH = !wallOnEdge(f, a.x, a.y, h) && !wallOnEdge(f, a.x + dx, a.y, v);
  const viaV = !wallOnEdge(f, a.x, a.y, v) && !wallOnEdge(f, a.x, a.y + dy, h);
  return viaH || viaV;
}

export const zoneOf = (f: CompiledFloor, m: { x: number; y: number }): number => f.zone[m.y * f.width + m.x] ?? 0;

/** Do not disturb, and "be right back": walking up to them starts no conversation (rule 5). */
export const keepsApart = (m: { status: string }): boolean => m.status === 'busy' || m.status === 'brb';
/** "Bin konzentriert": who walks up to them knocks first (rule 5b), and they let them in or not. */
export const focusing = (m: { status: string }): boolean => m.status === 'focus';
/** A status the member chose themselves: being idle or back at the keyboard does not overwrite it. */
export const ownStatus = (m: { status: string }): boolean => keepsApart(m) || focusing(m);

/**
 * Rule 5b, for two who would talk by every other rule: whether "Bin konzentriert" keeps them apart, and who asks whom.
 * Who came last walked up (`lastMoved`, the later step); someone focused who walks up to others chose to, and talks.
 * Somebody focused who was walked up to is asked first. Null: nothing keeps them apart.
 */
export function focusBlock(p: { id: string; status: string }, q: { id: string; status: string }, lastMoved: (id: string) => number): { from: string; to: string } | null {
  if (!focusing(p) && !focusing(q)) return null;
  const pCame = lastMoved(p.id) >= lastMoved(q.id);
  const [came, stood] = pCame ? [p, q] : [q, p];
  return focusing(stood) ? { from: came.id, to: stood.id } : null;
}

export interface GroupInput {
  floor: CompiledFloor;
  /** Online, admitted members. */
  members: MemberRecord[];
  previousGroups: GroupRecord[];
  /** False while the member is walking (rule 7). */
  settled(id: string): boolean;
  newGroupId(): string;
  /** When each member last took a step (0: not since the office started). Who stepped last walked up (rule 5b). */
  lastMoved?(id: string): number;
  /** Whether `focused` let `came` in ("Annehmen" of a request from `came`, rule 5b). One way only: it lifts no block for the other direction. */
  admitted?(focused: string, came: string): boolean;
}

export interface GroupOutput {
  groups: GroupRecord[];
  /** Rule 5b: who stands at someone focused, settled, and is not let in yet: a request from `from` to `to`. */
  asks: { from: string; to: string }[];
}

/**
 * Conversation groups from positions. Rules in the order of the concept: adjacency, same room,
 * followers, different rooms, busy or right back, locked groups, no pulling in while walking.
 */
export function computeGroups(input: GroupInput): GroupOutput {
  const { floor, members, previousGroups } = input;
  const live = members.filter(m => m.online && !m.waiting);
  const zone = new Map(live.map(m => [m.id, zoneOf(floor, m)]));
  const groupBefore = new Map<string, string>();
  for (const g of previousGroups) for (const id of g.memberIds) groupBefore.set(id, g.id);
  /** Two people who were already talking stay together through a step of one of them. */
  const wereTogether = (a: string, b: string) => groupBefore.has(a) && groupBefore.get(a) === groupBefore.get(b);
  const lockedOf = new Map<string, GroupRecord>();
  for (const g of previousGroups) if (g.locked) for (const id of g.memberIds) lockedOf.set(id, g);

  const parent = new Map(live.map(m => [m.id, m.id]));
  const find = (x: string): string => {
    let r = x;
    while (parent.get(r) !== r) r = parent.get(r)!;
    parent.set(x, r);
    return r;
  };
  const union = (a: string, b: string) => { parent.set(find(a), find(b)); };
  const asks: { from: string; to: string }[] = [];
  const lastMoved = input.lastMoved ?? (() => 0);
  /** Rule 5b, asked once the other rules would put the two together: someone focused talks only to whom they let in, or kept talking to. */
  const join = (p: MemberRecord, q: MemberRecord, settled: boolean) => {
    const found = wereTogether(p.id, q.id) ? null : focusBlock(p, q, lastMoved);
    // Only the focused one lets in, and only the one who came: a grant the other way round counts for nothing.
    const block = found && input.admitted?.(found.to, found.from) ? null : found;
    if (!block) { union(p.id, q.id); return; }
    if (settled) asks.push(block);
  };

  for (let i = 0; i < live.length; i++) for (let j = i + 1; j < live.length; j++) {
    const p = live[i], q = live[j];
    if (keepsApart(p) || keepsApart(q)) continue;                                        // rule 5
    const lp = lockedOf.get(p.id), lq = lockedOf.get(q.id);
    if (lp !== lq) continue;                                                      // rule 6
    const zp = zone.get(p.id)!, zq = zone.get(q.id)!;
    if (zp !== zq) continue;                                                      // rule 4
    const settled = input.settled(p.id) && input.settled(q.id);
    if (zp !== 0) { join(p, q, settled); continue; }                              // rule 2
    const follows = p.following === q.id || q.following === p.id;
    if (follows && tileDistance(p, q) <= 2.9) { join(p, q, settled); continue; }  // rule 3
    if (!adjacent(floor, p, q)) continue;                                         // rule 1
    if (wereTogether(p.id, q.id) || settled) join(p, q, settled);                 // rule 7
  }

  const components = new Map<string, string[]>();
  for (const m of live) {
    const r = find(m.id);
    (components.get(r) ?? components.set(r, []).get(r)!).push(m.id);
  }

  // Keep the id and the lock of the previous group with the largest overlap.
  const taken = new Set<string>();
  const groups: GroupRecord[] = [];
  const sorted = [...components.values()].filter(c => c.length > 1).sort((a, b) => b.length - a.length);
  for (const ids of sorted) {
    let best: GroupRecord | null = null, bestOverlap = 0;
    for (const g of previousGroups) {
      if (taken.has(g.id)) continue;
      const overlap = g.memberIds.filter(id => ids.includes(id)).length;
      if (overlap > bestOverlap) { best = g; bestOverlap = overlap; }
    }
    if (best) taken.add(best.id);
    const z = zone.get(ids[0])!;
    groups.push({ id: best?.id ?? input.newGroupId(), memberIds: [...ids].sort(), locked: best?.locked ?? false, roomId: z || null, meeting: best?.meeting ?? false });
  }
  // Who ended up in one conversation anyway (through somebody else) has nothing to ask.
  return { groups, asks: asks.filter(k => find(k.from) !== find(k.to)) };
}
