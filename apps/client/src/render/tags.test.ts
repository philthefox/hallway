import { describe, expect, it } from 'vitest';
import { MARK, MARKS, Shelves, TAG_H, TAG_PAD, TAG_TIP, TagAtlas, tagBox, tagKey, type TagSpec } from './tags.ts';

describe('the shelves of the atlas', () => {
  it('fills a row from the left and opens a new one when it is full', () => {
    const s = new Shelves(100, 100, 2);
    expect(s.alloc(40, 20)).toEqual({ x: 0, y: 0, w: 40, h: 20 });
    expect(s.alloc(40, 20)).toEqual({ x: 42, y: 0, w: 40, h: 20 });
    expect(s.alloc(40, 20)).toEqual({ x: 0, y: 22, w: 40, h: 20 });
  });
  it('never lets two pieces overlap', () => {
    const s = new Shelves(256, 256), got = [];
    for (let i = 0; i < 60; i++) { const slot = s.alloc(20 + (i * 7) % 50, 18 + (i % 3) * 6); if (slot) got.push(slot); }
    expect(got.length).toBeGreaterThan(20);
    for (let i = 0; i < got.length; i++) for (let j = i + 1; j < got.length; j++) {
      const a = got[i], b = got[j];
      expect(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y).toBe(true);
    }
    for (const a of got) { expect(a.x + a.w).toBeLessThanOrEqual(256); expect(a.y + a.h).toBeLessThanOrEqual(256); }
  });
  it('says when there is no room left, and has room again after a reset', () => {
    const s = new Shelves(50, 24);
    expect(s.alloc(60, 10)).toBeNull();
    expect(s.alloc(50, 24)).not.toBeNull();
    expect(s.alloc(10, 10)).toBeNull();
    s.reset();
    expect(s.alloc(10, 10)).toEqual({ x: 0, y: 0, w: 10, h: 10 });
  });
});

describe('the atlas of the tags', () => {
  const make = (w = 200, h = 48) => {
    const drawn: string[] = []; let wiped = 0;
    const atlas = new TagAtlas<string>(new Shelves(w, h), s => ({ w: s.length * 10, h: 20 }), s => { drawn.push(s); }, () => { wiped++; });
    return { atlas, drawn, wiped: () => wiped };
  };
  it('draws a tag once, however often it is asked for', () => {
    const { atlas, drawn } = make();
    const a = atlas.get('ada', 'ada');
    for (let i = 0; i < 100; i++) expect(atlas.get('ada', 'ada')).toBe(a);
    expect(drawn).toEqual(['ada']);
    expect(atlas.draws).toBe(1);
  });
  it('draws 150 names once each and nothing more while nothing changes: no text is laid out per frame', () => {
    const drawn: string[] = [];
    const atlas = new TagAtlas<string>(new Shelves(2048, 2048), () => ({ w: 120, h: 26 }), s => { drawn.push(s); });
    const names = Array.from({ length: 150 }, (_, i) => `person ${i}`);
    for (let frame = 0; frame < 60; frame++) for (const n of names) atlas.get(n, n);
    expect(atlas.draws).toBe(150);
    expect(atlas.evictions).toBe(0);
    expect(atlas.generation).toBe(1);
  });
  it('empties itself as a whole when it is full, and says so by its generation', () => {
    const { atlas, drawn, wiped } = make(100, 24);
    atlas.get('a', 'aaaa'); atlas.get('b', 'bbbb');
    expect(atlas.generation).toBe(1);
    const c = atlas.get('c', 'cccc');
    expect(atlas.generation).toBe(2);
    expect(atlas.evictions).toBe(1);
    expect(wiped()).toBe(1);
    expect(c).toEqual({ x: 0, y: 0, w: 40, h: 20 });
    expect(atlas.size).toBe(1);
    atlas.get('a', 'aaaa');
    expect(drawn).toEqual(['aaaa', 'bbbb', 'cccc', 'aaaa']);
  });
  it('gives every label of a layout its own piece again when it ran full in the middle of it: the layout is done once more', () => {
    // Labels as the map keeps them: each remembers its tag, its piece and the generation it got it in.
    const { atlas } = make(100, 48);
    const labels = ['aaaa', 'bbbb', 'cccc', 'dddd'].map(text => ({ text, gen: 0, slot: { x: 0, y: 0, w: 0, h: 0 } }));
    // Earlier frames filled the atlas with tags nobody shows any more.
    atlas.get('old1', 'oooo'); atlas.get('old2', 'pppp'); atlas.get('old3', 'qqqq');
    const pass = () => { const before = atlas.generation; for (const l of labels) if (l.gen !== atlas.generation) { l.slot = atlas.get(l.text, l.text); l.gen = atlas.generation; } return atlas.generation !== before; };
    const apart = () => labels.every((a, i) => labels.every((b, j) => i >= j || a.slot.x + a.slot.w <= b.slot.x || b.slot.x + b.slot.w <= a.slot.x || a.slot.y + a.slot.h <= b.slot.y || b.slot.y + b.slot.h <= a.slot.y));
    // The first pass runs full after its first label: what was placed before the atlas was emptied points at a piece that was wiped, and that the next tag may be drawn on.
    expect(pass()).toBe(true);
    expect(atlas.evictions).toBe(1);
    expect(labels.filter(l => l.gen !== atlas.generation).map(l => l.text)).toEqual(['aaaa']);
    // The same layout once more, in the same frame: everyone asks in the new generation, and nothing is emptied again.
    expect(pass()).toBe(false);
    expect(labels.every(l => l.gen === atlas.generation)).toBe(true);
    expect(apart()).toBe(true);
    expect(atlas.evictions).toBe(1);
  });
  it('still answers for a tag larger than the whole atlas', () => {
    const { atlas } = make(30, 24);
    const s = atlas.get('x', 'xxxxxxxx');
    expect(s.w).toBeLessThanOrEqual(30);
  });
  it('is emptied on a change of theme or language', () => {
    const { atlas, drawn } = make();
    atlas.get('a', 'aa'); atlas.clear(); atlas.get('a', 'aa');
    expect(drawn).toHaveLength(2);
    expect(atlas.generation).toBe(2);
  });
});

describe('what a tag is made of', () => {
  it('has a key that tells every difference that is drawn', () => {
    const base: TagSpec = { kind: 'person', text: 'Ada', lead: 'available' };
    const keys = [base, { ...base, text: 'Adb' }, { ...base, kind: 'self' as const }, { ...base, lead: 'away' as const }, { ...base, trail: ['hand' as const] }, { ...base, tip: true }, { ...base, word: 'free' }].map(tagKey);
    expect(new Set(keys).size).toBe(keys.length);
    expect(tagKey({ ...base })).toBe(keys[0]);
  });
  it('is 20 px high, with the tip and a px of air around it on top', () => {
    const plain = tagBox({ kind: 'person', text: 'Ada' }, 30);
    expect(plain.plateH).toBe(TAG_H);
    expect(plain.h).toBe(TAG_H + 2 * TAG_PAD);
    expect(tagBox({ kind: 'person', text: 'Ada', tip: true }, 30).h).toBe(TAG_H + TAG_TIP + 2 * TAG_PAD);
  });
  it('gets wider by each mark and by the word', () => {
    const w = (s: TagSpec, word = 0): number => tagBox(s, 30, word).w;
    const plain = w({ kind: 'person', text: 'Ada' });
    expect(w({ kind: 'person', text: 'Ada', lead: 'available' })).toBeGreaterThanOrEqual(plain + MARK);
    expect(w({ kind: 'person', text: 'Ada', trail: ['camera', 'hand'] })).toBeGreaterThanOrEqual(plain + 2 * MARK);
    expect(w({ kind: 'room', text: 'Ada', word: 'free' }, 24)).toBeGreaterThan(w({ kind: 'room', text: 'Ada' }));
  });
  it('has every mark as five rows of five cells', () => {
    for (const rows of Object.values(MARKS)) {
      expect(rows).toHaveLength(5);
      for (const r of rows) expect(r).toHaveLength(5);
    }
  });
});
