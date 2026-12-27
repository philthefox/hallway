import { describe, expect, it } from 'vitest';
import { FOLD_SHARE, LABEL_GAP, LABEL_H, LABEL_MAX_STEPS, LABEL_STEP, LabelStack, collapseLabels, stackLabels, type LabelBox, type Obstacle } from './labels.ts';

/** Whether two labels touch once each is moved up by its steps. */
const touch = (a: LabelBox, sa: number, b: LabelBox, sb: number) =>
  Math.abs(a.x - b.x) * 2 < a.w + b.w && Math.abs(a.y - sa * LABEL_STEP - (b.y - sb * LABEL_STEP)) < LABEL_H;
const overlaps = (boxes: LabelBox[], steps: number[]) => {
  let n = 0;
  for (let i = 0; i < boxes.length; i++) for (let j = 0; j < i; j++) if (touch(boxes[i], steps[i], boxes[j], steps[j])) n++;
  return n;
};

describe('name labels of people who stand close', () => {
  it('stay where they are when they do not touch', () => {
    // Two tiles apart at double zoom: 128 pixels between two plates of 100.
    expect(stackLabels([{ x: 0, y: 0, w: 100 }, { x: 128, y: 0, w: 100 }])).toEqual([0, 0]);
    // Above each other, a tile apart: the plates are 20 high.
    expect(stackLabels([{ x: 0, y: 0, w: 100 }, { x: 0, y: -64, w: 100 }])).toEqual([0, 0]);
  });

  it('are stacked when two people stand side by side, and the first one stays in place', () => {
    // "Ada Lovelace (you)" next to "Grace Hopper": one tile apart, 64 pixels at double zoom.
    const boxes = [{ x: 0, y: 0, w: 150 }, { x: 64, y: 0, w: 110 }];
    const steps = stackLabels(boxes);
    expect(steps).toEqual([0, 1]);
    expect(overlaps(boxes, steps)).toBe(0);
    // Whoever comes first keeps the place, whichever side they stand on.
    expect(stackLabels([boxes[1], boxes[0]])).toEqual([0, 1]);
  });

  it('use as few rows as a line of people needs', () => {
    const row = Array.from({ length: 7 }, (_, i) => ({ x: i * 64, y: 0, w: 100 }));
    const steps = stackLabels(row);
    expect(overlaps(row, steps)).toBe(0);
    expect(steps).toEqual([0, 1, 0, 1, 0, 1, 0]);
  });

  it('do not move up into the label of someone standing behind', () => {
    // Two side by side at zoom 1 (32 pixels a tile), and one a tile further up: its label is 32 above.
    const boxes = [{ x: 0, y: 0, w: 100 }, { x: 0, y: -32, w: 100 }, { x: 32, y: 0, w: 100 }];
    const steps = stackLabels(boxes);
    expect(overlaps(boxes, steps)).toBe(0);
    expect(steps[0]).toBe(0);
    expect(steps[2]).toBeGreaterThan(1);
  });

  it('give up in a crowd too dense for the rows there are, without moving anyone further than allowed', () => {
    const crowd = Array.from({ length: 12 }, () => ({ x: 0, y: 0, w: 100 }));
    const steps = stackLabels(crowd);
    expect(Math.max(...steps)).toBe(LABEL_MAX_STEPS);
    expect(steps.slice(0, LABEL_MAX_STEPS + 1)).toEqual([0, 1, 2, 3, 4]);
    expect(steps.slice(LABEL_MAX_STEPS + 1).every(s => s === 0)).toBe(true);
  });

  it('answer the same for the same people, and write into the list they are given', () => {
    const boxes = [{ x: 0, y: 0, w: 120 }, { x: 40, y: 4, w: 90 }, { x: 90, y: -3, w: 140 }];
    const kept: number[] = [9, 9, 9, 9, 9];
    expect(stackLabels(boxes, kept)).toBe(kept);
    expect(kept).toEqual(stackLabels(boxes));
  });

  it('place 150 people standing shoulder to shoulder in well under a millisecond', () => {
    // 15 rows of 10 at zoom 1: every label touches its neighbours.
    const office: LabelBox[] = Array.from({ length: 150 }, (_, i) => ({ x: (i % 10) * 32, y: Math.floor(i / 10) * 32, w: 90 + (i % 7) * 8 }));
    const steps: number[] = [];
    for (let i = 0; i < 50; i++) stackLabels(office, steps);
    const started = performance.now();
    for (let i = 0; i < 200; i++) stackLabels(office, steps);
    const each = (performance.now() - started) / 200;
    expect(steps).toHaveLength(150);
    expect(each).toBeLessThan(1);
  });
});

/** The way it was done before: every label compared with every one before it. What the grid answers has to be the same. */
function everyoneWithEveryone(boxes: readonly LabelBox[]): number[] {
  const steps: number[] = [], reach = LABEL_MAX_STEPS * LABEL_STEP + LABEL_H + LABEL_GAP;
  for (let i = 0; i < boxes.length; i++) {
    const b = boxes[i];
    steps[i] = 0;
    const near: number[] = [];
    for (let j = 0; j < i; j++) { const p = boxes[j]; if (Math.abs(p.x - b.x) * 2 < p.w + b.w + 2 * LABEL_GAP && Math.abs(p.y - b.y) < reach) near.push(j); }
    if (!near.length) continue;
    for (let step = 0; step <= LABEL_MAX_STEPS; step++) {
      const y = b.y - step * LABEL_STEP;
      if (near.every(j => Math.abs(boxes[j].y - steps[j] * LABEL_STEP - y) >= LABEL_H + LABEL_GAP)) { steps[i] = step; break; }
    }
  }
  return steps;
}

describe('placing labels by looking only at the ones nearby', () => {
  it('answers exactly what comparing everyone with everyone answers, for crowds and for people spread out, at any place on the map', () => {
    let seed = 7;
    const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
    for (let round = 0; round < 300; round++) {
      const n = 1 + Math.floor(rnd() * 160), spread = [60, 300, 1500, 6000][round % 4], off = round % 3 === 0 ? -4000 : round % 3 === 1 ? 0 : 9000;
      const boxes: LabelBox[] = Array.from({ length: n }, () => ({ x: off + Math.round(rnd() * spread), y: off + Math.round(rnd() * spread * 0.6), w: 40 + Math.round(rnd() * 220) }));
      expect(stackLabels(boxes), `round ${round}`).toEqual(everyoneWithEveryone(boxes));
    }
  });
});

describe('the name of a room on the map', () => {
  // "Willow" with its calendar mark: 90 wide, 15 high, its left upper corner at 100, 100.
  const room: Obstacle = { x: 100, y: 100, w: 90, h: 15 };
  const covers = (b: LabelBox, step: number, o: Obstacle) => Math.abs(o.x + o.w / 2 - b.x) * 2 < o.w + b.w && Math.abs(o.y + o.h / 2 - (b.y - step * LABEL_STEP)) * 2 < o.h + LABEL_H;

  it('is not covered by the label of someone who stands under it: the label moves up, the own one too', () => {
    const under: LabelBox = { x: 150, y: 110, w: 100 };
    expect(covers(under, 0, room)).toBe(true);
    const [step] = stackLabels([under], [], [room]);
    expect(step).toBeGreaterThan(0);
    expect(covers(under, step, room)).toBe(false);
    // Without the room in the way the label stays right above its avatar.
    expect(stackLabels([under])).toEqual([0]);
  });
  it('does not move a label that stands beside it, far below it or far above it', () => {
    expect(stackLabels([{ x: 300, y: 110, w: 100 }, { x: 150, y: 400, w: 100 }, { x: 150, y: 20, w: 100 }], [], [room])).toEqual([0, 0, 0]);
  });
  it('is kept free by two people as well, who then make room for each other above it', () => {
    const boxes = [{ x: 140, y: 112, w: 100 }, { x: 170, y: 112, w: 100 }];
    const steps = stackLabels(boxes, [], [room]);
    expect(covers(boxes[0], steps[0], room) || covers(boxes[1], steps[1], room)).toBe(false);
    expect(steps[0]).not.toBe(steps[1]);
  });
  it('is covered rather than a label moved further than allowed, where a higher name fills every row', () => {
    const tall: Obstacle = { x: 100, y: -100, w: 90, h: 230 };
    expect(stackLabels([{ x: 150, y: 110, w: 100 }], [], [tall])).toEqual([0]);
  });
});

describe('the labels of a map from frame to frame', () => {
  const frame = (stack: LabelStack, boxes: LabelBox[]) => { boxes.forEach((b, i) => stack.set(i, b.x, b.y, b.w)); return stack.place(boxes.length); };
  it('are placed again only when a label moved, changed its width, came or went, or the rooms changed', () => {
    const stack = new LabelStack();
    const people = [{ x: 0, y: 0, w: 150 }, { x: 64, y: 0, w: 110 }];
    expect(frame(stack, people)).toBe(true);
    expect(stack.steps).toEqual([0, 1]);
    // Nobody moved: a hundred frames place nothing.
    for (let i = 0; i < 100; i++) expect(frame(stack, people)).toBe(false);
    expect(stack.runs).toBe(1);
    // Someone takes a step.
    expect(frame(stack, [people[0], { x: 300, y: 0, w: 110 }])).toBe(true);
    expect(stack.steps).toEqual([0, 0]);
    // A name gets longer (a hand is raised).
    expect(frame(stack, [people[0], { x: 300, y: 0, w: 130 }])).toBe(true);
    // Someone leaves, someone comes.
    expect(frame(stack, [people[0]])).toBe(true);
    expect(stack.steps).toEqual([0]);
    expect(frame(stack, people)).toBe(true);
    // A room gets a mark.
    stack.avoid([{ x: -50, y: -10, w: 60, h: 15 }]);
    expect(frame(stack, people)).toBe(true);
    expect(stack.steps[0]).toBeGreaterThan(0);
    expect(frame(stack, people)).toBe(false);
    expect(stack.runs).toBe(6);
  });
  it('are not placed again for the same names of rooms told once more', () => {
    const stack = new LabelStack();
    const people = [{ x: 0, y: 0, w: 150 }, { x: 64, y: 0, w: 110 }];
    // The map fills one list anew with every layout and hands it over: the same list, the same boxes.
    const rooms = [{ x: -50, y: -10, w: 60, h: 15 }];
    stack.avoid(rooms);
    expect(frame(stack, people)).toBe(true);
    for (let i = 0; i < 50; i++) {
      rooms.length = 0; rooms.push({ x: -50, y: -10, w: 60, h: 15 });
      stack.avoid(rooms);
      expect(frame(stack, people)).toBe(false);
    }
    // Another list that says the same is the same, too.
    stack.avoid([{ x: -50, y: -10, w: 60, h: 15 }]);
    expect(frame(stack, people)).toBe(false);
    expect(stack.runs).toBe(1);
    // The same list with a name that moved (the map was moved) is another: seen although the list is the one handed over before.
    rooms[0].x = 400;
    stack.avoid(rooms);
    expect(frame(stack, people)).toBe(true);
    // One name more, one less.
    stack.avoid([...rooms, { x: 0, y: -40, w: 10, h: 10 }]);
    expect(frame(stack, people)).toBe(true);
    stack.avoid([]);
    expect(frame(stack, people)).toBe(true);
    stack.avoid([]);
    expect(frame(stack, people)).toBe(false);
  });
});

describe('tags that would cover each other', () => {
  const at = (x: number, y = 100, w = 60): LabelBox => ({ x, y, w });
  it('are 20 px high', () => { expect(LABEL_H).toBe(20); });
  it('stay as they are while they overlap by a third of the narrower one or less', () => {
    const r = collapseLabels([at(0), at(40), at(200)], [false, false, false]);
    expect(r.lead).toEqual([0, 1, 2]);
    expect(r.more).toEqual([0, 0, 0]);
    expect(60 - 40).toBeLessThanOrEqual(60 * FOLD_SHARE);
  });
  it('become one that counts the others where they overlap by more', () => {
    const r = collapseLabels([at(0), at(30), at(35), at(200)], [false, false, false, false]);
    expect(r.lead).toEqual([0, 0, 0, 3]);
    expect(r.more).toEqual([2, 0, 0, 0]);
  });
  it('measure the overlap against the narrower tag', () => {
    expect(collapseLabels([at(0, 100, 200), at(95, 100, 30)], [false, false]).lead).toEqual([0, 0]);
    expect(collapseLabels([at(0, 100, 200), at(108, 100, 30)], [false, false]).lead).toEqual([0, 1]);
  });
  it('leave tags on different lines alone', () => {
    expect(collapseLabels([at(0, 100), at(0, 100 + LABEL_H)], [false, false]).lead).toEqual([0, 1]);
  });
  it('never fold the person\'s own tag, their conversation\'s or the one pointed at, and fold others into those', () => {
    const r = collapseLabels([at(0), at(5), at(10), at(12)], [false, true, false, true]);
    expect(r.lead[1]).toBe(1);
    expect(r.lead[3]).toBe(3);
    expect(r.lead[0]).toBe(1);
    expect(r.lead[2]).toBe(1);
    expect(r.more[1]).toBe(2);
  });
  it('account for everyone: who shows plus who is counted is all there are', () => {
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let round = 0; round < 50; round++) {
      const n = 1 + Math.floor(rnd() * 150);
      const boxes = Array.from({ length: n }, () => at(Math.round(rnd() * 600), 100 + Math.round(rnd() * 5) * 24, 40 + Math.round(rnd() * 80)));
      const keep = boxes.map(() => rnd() < 0.05);
      const r = collapseLabels(boxes, keep);
      const shown = r.lead.filter((l, i) => l === i).length;
      expect(shown + r.more.reduce((a, b) => a + b, 0)).toBe(n);
      r.lead.forEach((l, i) => { expect(r.lead[l]).toBe(l); if (keep[i]) expect(l).toBe(i); });
    }
  });
});
