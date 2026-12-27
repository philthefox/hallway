import { compareNames, say } from '../../i18n/index.ts';
import { deskNames } from '../../model/manage.ts';
import type { DeskAnswer } from '../../model/office.ts';
import { office } from '../../net/office.ts';
import { useUi } from '../../store.ts';

/** Words about desks that several parts of the page say. Moved here from the old App.tsx and Manage.tsx unchanged. */

/** How a desk is called, for a person: the area it stands in and its number there. */
export function deskLabel(areaId: number): string {
  const desk = deskNames(office.layout?.areas ?? [], compareNames).find(d => d.id === areaId);
  if (!desk) return String(areaId);
  return desk.team === null ? say('manage.desks.deskPrivate', { n: desk.n }) : say('manage.desks.desk', { team: desk.team, n: desk.n });
}

/** Why the office did not change a desk, in the sentence for the code of its answer. */
export function deskRefusal(r: Exclude<DeskAnswer, { ok: true }>): string {
  if (r.problem === 'offline') return say('common.noAnswer');
  if (r.problem === 'generic') return say('common.code', { text: say('desk.error.generic'), code: r.code });
  // Whoever hands out desks can free the one that is in the way, and is told so.
  if (r.problem === 'desk_taken' && useUi.getState().permissions.includes('admin.desks')) return say('desk.error.desk_taken.owner');
  return say(`desk.error.${r.problem}`);
}
