/**
 * What the page does when something happens in the busy office (the event `busy` of the office):
 * the thing on the map plays, and the gong or the bell sounds where the person switched the sounds
 * on and nothing speaks against it (model/busy.ts). The bell rings at most once in 30 seconds; who
 * signs up meanwhile rings with the next ding, which says how many.
 */
import type { BusyLine } from '@vo/shared';
import { BellBurst, SoundGate, quietFor, soundsOn, type BusySound } from '../../model/busy.ts';
import { office } from '../../net/office.ts';
import { stage } from '../shell/stageRef.ts';
import { playBell, playCoffee, playGong, playThud } from './sound.ts';

const gate = new SoundGate();
const bell = new BellBurst();
let bellTimer = 0;

const visible = () => typeof document === 'undefined' || document.visibilityState !== 'hidden';
const PLAY: Record<BusySound, () => void> = { gong: playGong, bell: playBell, thud: playThud, coffee: playCoffee };
function sound(kind: BusySound, line: Pick<BusyLine, 'at'>): void {
  const now = Date.now();
  if (gate.allowed(kind, { now, lineAt: line.at, on: soundsOn(), visible: visible(), quiet: quietFor(office.me) })) PLAY[kind]();
}
/** The coffee machine began to steam (the stage tells): its breath, under the same rules as every busy sound. */
export function coffeeSteams(): void { sound('coffee', { at: Date.now() }); }
if (typeof window !== 'undefined') window.addEventListener('vo:steam', coffeeSteams);
function ring(line: BusyLine, n: number): void {
  const shown: BusyLine = n > 1 ? { ...line, kind: 'signups', count: n, params: { ...line.params, count: n } } : line;
  stage()?.busyPlay(shown);
  sound('bell', line);
}

export function busyEvent(line: BusyLine): void {
  if (line.kind === 'signup' || line.kind === 'signups') {
    const n = bell.arrive(Number(line.count ?? line.params.count ?? 1) || 1, Date.now());
    if (n) { ring(line, n); return; }
    // The ticker shows the line at once (it is in the record); the ding waits for its turn.
    clearTimeout(bellTimer);
    bellTimer = window.setTimeout(() => { const due = bell.due(Date.now()); if (due) ring({ ...line, at: Date.now() }, due); }, 30_500);
    return;
  }
  stage()?.busyPlay(line);
  if (line.kind === 'dealWon') sound('gong', line);
  else if (line.kind === 'darts') sound('thud', line);
}
