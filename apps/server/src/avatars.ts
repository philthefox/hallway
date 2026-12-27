/**
 * The avatar import (docs/architecture, "Avatars like in Gather"): looks from a file (shared/avatars.ts) put
 * onto the members they belong to, and kept for those who are not members yet until they come.
 * A look a person chose themselves (`outfit_custom`) is never replaced.
 */
import { DEFAULT_OUTFIT, outfitFromAvatar, sameName, type AvatarEntry, type AvatarSpec, type Outfit } from '@vo/shared';
import type { Db, MemberRow } from './db.ts';

export interface AvatarImportResult {
  /** Entries that found exactly one member. */
  matched: number;
  /** Of those, whose outfit was (or, in a dry run, would be) set. */
  applied: number;
  /** Of those, who chose their outfit themselves and keep it. */
  keptOwn: number;
  /** Entries whose name fits more than one member: nothing is done for them. Give an address. */
  ambiguous: string[];
  /** Entries that fit nobody yet: kept, and given to the person when they first come. */
  pending: string[];
}

const outfitOf = (row: MemberRow): Outfit => { try { return { ...DEFAULT_OUTFIT, ...JSON.parse(row.outfit_json) }; } catch { return { ...DEFAULT_OUTFIT }; } };
/** The key a look is kept under for someone who is not a member yet. */
export const pendingKey = (e: { email?: string; name?: string }): string => (e.email ? `e:${e.email.toLowerCase()}` : `n:${(e.name ?? '').toLocaleLowerCase('de')}`);

/** The members an entry fits: by address (sign-in name or mail), else by name (shown or from Microsoft). Guests and blocked accounts never. */
function membersFor(e: AvatarEntry, members: readonly MemberRow[]): MemberRow[] {
  if (e.email) {
    const byMail = members.filter(m => m.email.toLowerCase() === e.email || (!!m.mail && m.mail === e.email));
    if (byMail.length || !e.name) return byMail.slice(0, 1);
  }
  return members.filter(m => sameName(m.name, e.name!) || sameName(m.ms_name, e.name!));
}

/**
 * Puts the looks of a checked file onto the members, all in one step of the database. `shown(id,
 * outfit)` tells the pages about one, once that step is kept (never for a look that was undone);
 * not called in a dry run. The looks nobody fits replace what an earlier import kept.
 */
export function importAvatars(db: Db, entries: readonly AvatarEntry[], dryRun: boolean, shown: (memberId: string, outfit: Outfit) => void): AvatarImportResult {
  const members = db.allMembers().filter(m => m.role !== 'guest' && m.block_id == null);
  const result: AvatarImportResult = { matched: 0, applied: 0, keptOwn: 0, ambiguous: [], pending: [] };
  const later: { key: string; spec: AvatarSpec }[] = [], put: [string, Outfit][] = [];
  const work = () => {
    for (const e of entries) {
      const found = membersFor(e, members), label = e.email ?? e.name ?? '';
      if (found.length > 1) { result.ambiguous.push(label); continue; }
      if (!found.length) { result.pending.push(label); later.push({ key: pendingKey(e), spec: e.avatar }); continue; }
      result.matched++;
      const m = found[0];
      if (m.outfit_custom) { result.keptOwn++; continue; }
      result.applied++;
      if (!dryRun) { const outfit = outfitFromAvatar(e.avatar, outfitOf(m)); db.saveOutfit(m.id, outfit, false); put.push([m.id, outfit]); }
    }
    if (!dryRun) db.setPendingAvatars(later);
  };
  if (dryRun) work(); else db.tx(work);
  for (const [id, outfit] of put) shown(id, outfit);
  return result;
}

/**
 * The look kept for someone who just became a member, by their address or their name, put on and
 * then forgotten. Returns whether there was one. A guest never gets one.
 */
export function applyPendingAvatar(db: Db, memberId: string): boolean {
  const m = db.member(memberId);
  if (!m || m.role === 'guest' || m.outfit_custom) return false;
  const keys = [m.email && `e:${m.email.toLowerCase()}`, m.mail && `e:${m.mail}`, `n:${m.name.toLocaleLowerCase('de')}`, `n:${m.ms_name.toLocaleLowerCase('de')}`].filter((k): k is string => !!k);
  const row = db.pendingAvatar(keys);
  if (!row) return false;
  let spec: AvatarSpec;
  try { spec = JSON.parse(row.spec_json); } catch { db.deletePendingAvatar(row.key); return false; }
  db.tx(() => { db.saveOutfit(m.id, outfitFromAvatar(spec, outfitOf(m)), false); db.deletePendingAvatar(row.key); });
  return true;
}
