import { IDLE_MINUTES } from '@vo/shared';

/**
 * Whether the person counts as away from the machine, from its idle time in seconds (-1: unknown),
 * or null when that cannot be told. Only the desktop app knows it, for the whole machine. A page in
 * a browser or inside Teams only knows whether it is touched itself, and someone working in a chat
 * or another tab is not away: switching away never changes the status anyone sees (docs/architecture, "Switching
 * away"). Away in Teams shows as the note Teams reports.
 */
export function idleAway(systemIdleSeconds: number): boolean | null {
  return systemIdleSeconds >= 0 ? systemIdleSeconds * 1000 > IDLE_MINUTES * 60000 : null;
}
