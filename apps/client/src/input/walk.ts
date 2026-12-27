import { PATH_MAX_NODES, findPath, type CompiledFloor, type Dir } from '@vo/shared';

/** How often a walk to a place is taken up again from where the office says the figure stands, before it gives up. */
export const WALK_RETRIES = 3;

/**
 * The way on to the goal of a walk the page started ("Go there", a double click), once the steps it
 * planned are spent or one ran into a wall. The way was planned from where the page showed the
 * figure. The office may have stood it elsewhere: one or two steps of a walk the office takes for the
 * member (to their desk after a call) that had not reached the page yet when the walk was asked for.
 * Each step of the page then lands beside where it was meant to, and the walk ends short of the
 * goal, outside the door of a room. So it is taken up again from where the figure stands now, but
 * only once every step is answered (no step on the way: the page shows where the office has the
 * figure), and only a few times. Null: nothing to walk.
 */
export function walkOn(floor: CompiledFloor, at: { x: number; y: number }, goal: { x: number; y: number } | null, stepsOnTheWay: number, tries: number): Dir[] | null {
  if (!goal || stepsOnTheWay > 0 || tries >= WALK_RETRIES) return null;
  if (at.x === goal.x && at.y === goal.y) return null;
  const path = findPath(floor, at.x, at.y, goal.x, goal.y, PATH_MAX_NODES);
  return path?.length ? path : null;
}

/**
 * Whether a walk of the page goes on: not once the office was asked to walk the figure since it
 * began (to the desk, to someone, after someone). The page's remaining steps would each end the
 * office's walk again. `walks`: the count of such requests when the page's walk began.
 */
export const pageWalkGoesOn = (goal: { walks: number } | null, walksAsked: number): boolean => !goal || goal.walks === walksAsked;
