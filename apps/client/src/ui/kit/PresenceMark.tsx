import type { Status } from '@vo/shared';
import { useT } from '../../i18n/start.ts';

/**
 * The pixel marks of presence: a shape of its own for each status, so nothing is said by colour
 * alone (docs/architecture/03-rendering.md). 5 by 5 cells, one colour, hard edges; drawn here.
 */
const MARKS = {
  active: ['.###.', '#####', '#####', '#####', '.###.'],
  away: ['.###.', '#.#.#', '#.###', '#...#', '.###.'],
  busy: ['.###.', '#####', '#...#', '#####', '.###.'],
  /** Be right back: a cup with steam over it. */
  brb: ['.#.#.', '####.', '#####', '####.', '.##..'],
  /** "Bin konzentriert": headphones, the band over the head and a cup on each ear. */
  focus: ['.###.', '#...#', '#...#', '##.##', '##.##'],
  offline: ['.###.', '#...#', '#...#', '#...#', '.###.'],
  meeting: ['.....', '###.#', '#####', '###.#', '.....'],
  /** "Feierabend" (docs/architecture/08-presence-end-of-day.md): half a sun over the horizon. */
  feierabend: ['.....', '.###.', '#####', '.....', '#####'],
} as const satisfies Record<Status | 'meeting' | 'feierabend', readonly string[]>;

/** How someone is: a mark, and with `label` the word next to it. In a meeting the camera mark takes the place of the status. Without `label` the mark still has its name for a screen reader. */
export function PresenceMark({ status, meeting = false, label = false, size = 'm', feierabend = false }: { status: Status; meeting?: boolean; label?: boolean; size?: 'm' | 'l'; /** Out for the day: the sunset mark instead of offline. */ feierabend?: boolean }) {
  const t = useT();
  const kind = feierabend && status === 'offline' ? 'feierabend' : meeting && status !== 'offline' ? 'meeting' : status;
  const name = kind === 'meeting' ? t('meeting.inOne') : kind === 'feierabend' ? t('status.feierabend') : t(`status.${status}`);
  const squares = MARKS[kind].flatMap((row, y) => [...row].map((c, x) => (c === '#' ? <rect key={`${x}.${y}`} x={x} y={y} width="1" height="1" /> : null)));
  const mark = <svg className={`vo-mark vo-mark--${kind}${size === 'l' ? ' vo-mark--lg' : ''}`} viewBox="0 0 5 5" data-status={kind} {...(label ? { 'aria-hidden': true } : { role: 'img', 'aria-label': name })}>{squares}</svg>;
  return label ? <span className="vo-presence">{mark}{name}</span> : mark;
}
