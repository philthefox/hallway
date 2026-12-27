/**
 * Reads the counters the stage keeps for the tests (`window.__voProbe`), when the
 * page is opened with `?probe=1`. The reading itself is in redesign.ts with the other hooks of the
 * redesign; this file is the name the build plan gives it.
 */
export { probe, redrawsPerSecond, clearCentre, type Probe } from './redesign.ts';
