import type { StageApi } from '../../render/contract.ts';

/**
 * The map that is up right now, for everything outside it. Null before it came up, after it went,
 * and in a browser without WebGL: every caller has to live with that (`stage()?.focusOn(…)`).
 * Set by `MapArea` and by nobody else.
 */
export const stageRef: { current: StageApi | null } = { current: null };
export const stage = (): StageApi | null => stageRef.current;
