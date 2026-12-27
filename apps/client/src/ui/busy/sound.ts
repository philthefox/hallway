/**
 * The sounds of the busy office, made in the browser (docs/architecture/06-aya-busy-office.md): no files. The gong is
 * three partials (196, 294, 415 Hz) at -20 dBFS that ring out over 900 ms; the bell two (2093 and
 * 3136 Hz) at -26 dBFS over 300 ms. Whether one may play at all is `SoundGate`'s (model/busy.ts).
 */
let ctx: AudioContext | null = null;
const audio = (): AudioContext | null => {
  if (ctx) return ctx;
  const C = (window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext }).AudioContext
    ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!C) return null;
  try { ctx = new C(); } catch { return null; }
  return ctx;
};
const db = (v: number) => Math.pow(10, v / 20);

function partials(name: string, list: readonly [number, number][], level: number, attack: number, decay: number): void {
  const a = audio();
  if (!a) return;
  if (a.state === 'suspended') void a.resume().catch(() => {});
  const t = a.currentTime, out = a.createGain();
  out.gain.value = db(level);
  out.connect(a.destination);
  for (const [hz, gain] of list) {
    const o = a.createOscillator(), g = a.createGain();
    o.type = 'sine';
    o.frequency.value = hz;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
    o.connect(g).connect(out);
    o.start(t);
    o.stop(t + attack + decay + 0.05);
  }
  (window as unknown as { __voSounds?: string[] }).__voSounds?.push(name);
}

export function playGong(): void { partials('gong', [[196, 1], [294, 0.5], [415, 0.25]], -20, 0.008, 0.9); }
export function playBell(): void { partials('bell', [[2093, 1], [3136, 0.4]], -26, 0.002, 0.25); }
/** A dart hitting the board: a short, low knock at -24 dBFS. */
export function playThud(): void { partials('thud', [[140, 1], [90, 0.6]], -24, 0.001, 0.12); }
/** The coffee machine: a soft breath of steam, a few high, quiet partials at -34 dBFS over 800 ms. */
export function playCoffee(): void { partials('coffee', [[3200, 0.5], [4100, 0.4], [5300, 0.3], [6700, 0.2]], -34, 0.15, 0.8); }

/** The page was put away (Teams suspended it): the sounds stop. The next one to play wakes the context again. */
export function suspendSounds(): void { if (ctx && ctx.state === 'running') void ctx.suspend().catch(() => {}); }
