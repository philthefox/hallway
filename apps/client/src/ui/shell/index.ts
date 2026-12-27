/**
 * What the packages may use of the shell.
 * `announce` is the plan's `say(text, tone)` under another name: `say` is already the catalogue's
 * way of saying a key (i18n/index.ts), and the two must not be mixed up.
 */
import { controls } from '../../input/controls.ts';

export { announce } from './Announcer.tsx';
export { BP, mapSize, mapWidth, measureMapSize, sizeOf, useMapSize, type MapSize } from './breakpoints.ts';
export { DOCK_AIR, MIN_MAP, TOP_INSET, currentInsets, paneInset, paneTakesAll, setInset, type InsetSource } from './insets.ts';
export { toList } from './MapArea.tsx';
export { stage, stageRef } from './stageRef.ts';

/** Puts the focus on the map, where the single keys act. False when there is no map on the page. */
export const focusMap = (): boolean => controls.focusMap();
