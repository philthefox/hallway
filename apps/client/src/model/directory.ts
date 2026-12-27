import { formatDateTime, say, type MessageKey } from '../i18n/index.ts';

/** The directory of the organisation as owners see it (server: apps/server/src/directory.ts). Nothing here touches the page. */
/** What the last reading of the directory found (`DirectoryResult` on the server, directory.ts). */
export interface DirectoryResult { at: number; ok: boolean; problem: string | null; listed: number; added: number; claimed: number; renamed: number; gone: number; removed: number; leftOut: number; merged?: number; unclaimed?: string[]; pairs?: { placeholder: string; person: string; kind: 'claim' | 'merge' }[] }
export interface DirectoryInfo { enabled: boolean; everyHours: number | null; last: DirectoryResult | null; leftOut: number }

const PROBLEMS = ['not_allowed', 'throttled', 'failed', 'network', 'empty', 'too_many_gone', 'partial', 'backup_failed'] as const;

/** The line about the last reading: what it found, or why it found nothing. */
export function lastLine(last: DirectoryResult | null): string {
  if (!last) return say('directory.never');
  const when = formatDateTime(last.at);
  if (last.problem && (PROBLEMS as readonly string[]).includes(last.problem)) return say(`directory.problem.${last.problem}` as MessageKey, { when });
  return say('directory.last', { when, listed: last.listed, added: last.added + last.claimed, renamed: last.renamed, gone: last.gone + last.removed });
}


/** What a Probelauf found: what a reading would do now. A Probelauf that could not read says why, like the last reading. */
export function triedLine(r: DirectoryResult): string {
  if (r.problem && r.problem !== 'too_many_gone') return lastLine(r);
  return say('directory.tried', { listed: r.listed, added: r.added, claimed: r.claimed, merged: r.merged ?? 0, renamed: r.renamed, gone: r.gone + r.removed });
}
