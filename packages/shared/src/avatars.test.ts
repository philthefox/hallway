import { describe, expect, it } from 'vitest';
import { AVATAR_MAX_PEOPLE, AVATAR_WORDS, nearestColour, outfitFromAvatar, parseAvatarImport, IMPORT_HAIR, IMPORT_TOP } from './avatars.ts';
import { DEFAULT_OUTFIT } from './records.ts';

const file = (people: unknown[], more: Record<string, unknown> = {}) => ({ format: 'hallway-avatars', version: 1, people, ...more });
const errorsOf = (json: unknown) => { const r = parseAvatarImport(json); if (r.ok) throw new Error('taken'); return r.errors; };

describe('the avatar import file', () => {
  it('takes the example of the README', () => {
    const r = parseAvatarImport(file([{ email: 'Ada@Example.com', name: ' Ada  Lovelace ', avatar: {
      skin: 'medium-light', hair: { style: 'bob', color: '#6b4a2b' }, facialHair: 'none', top: { type: 'hoodie', color: 'teal' },
      bottom: { type: 'jeans', color: '#1f2a44' }, shoes: { type: 'sneakers', color: 'white' }, hat: 'none', glasses: 'round', accessories: ['earrings'],
    } }], { source: 'Gather', exportedAt: '2026-12-24' }));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.people[0]).toMatchObject({ email: 'ada@example.com', name: 'Ada Lovelace' });
    expect(r.ignored).toEqual(['earrings']);
  });

  it('refuses the whole file for any problem, and names each with where it is', () => {
    expect(errorsOf(null)).toEqual(['the file is not a JSON object']);
    expect(errorsOf({ format: 'gather', version: 2, people: [] })).toEqual(['$.format: must be "hallway-avatars"', '$.version: must be 1']);
    expect(errorsOf(file([], { extra: 1 }))).toEqual(['$.extra: not a known attribute']);
    expect(errorsOf(file({} as never))).toContain('$.people: must be a list');
    const errors = errorsOf(file([
      { avatar: {} },
      { email: 'not an address', avatar: {} },
      { name: 'Two\nlines', avatar: {} },
      { email: 'a@b.de', avatar: { skin: 'green', hair: { style: 'beehive', color: 'plaid' }, top: { type: 'cape' }, bottom: 'jeans', hat: 'sombrero', glasses: 'monocle', wings: true, accessories: ['jetpack'] } },
      { email: 'A@b.de', avatar: {} },
      { name: 'Bo', avatar: 'cool' },
    ]));
    expect(errors).toEqual([
      '$.people[0]: needs an email or a name',
      '$.people[1].email: not an email address',
      '$.people[2].name: a name of 1 to 120 characters on one line',
      '$.people[3].avatar.wings: not a known attribute',
      '$.people[3].avatar.skin: a skin word, #rrggbb or 0 to 4',
      '$.people[3].avatar.hair.style: "beehive" is not one of the known words',
      '$.people[3].avatar.hair.color: "plaid" is neither #rrggbb nor a known colour word',
      '$.people[3].avatar.top.type: "cape" is not one of the known words',
      '$.people[3].avatar.bottom: not an object',
      '$.people[3].avatar.hat: "sombrero" is not one of the known words',
      '$.people[3].avatar.glasses: "monocle" is not one of the known words',
      '$.people[3].avatar.accessories[0]: "jetpack" is not one of the known words',
      '$.people[4]: the same person as an earlier entry',
      '$.people[5].avatar: must be an object',
    ]);
  });

  it('takes at most so many people, and names at most 50 problems', () => {
    expect(errorsOf(file(Array.from({ length: AVATAR_MAX_PEOPLE + 1 }, (_, i) => ({ name: `P${i}`, avatar: {} }))))).toEqual([`$.people: at most ${AVATAR_MAX_PEOPLE} people`]);
    const many = errorsOf(file(Array.from({ length: 80 }, () => ({ avatar: {} }))));
    expect(many).toHaveLength(51);
    expect(many[50]).toBe('… and 30 more');
  });

  it('takes words whatever their case, spaces or underscores', () => {
    expect(parseAvatarImport(file([{ name: 'Bo', avatar: { hair: { style: 'Side Part' }, top: { type: 'T_Shirt' }, hat: 'Baseball Cap' } }])).ok).toBe(true);
  });
});

describe('onto Hallway\'s figure', () => {
  const base = { ...DEFAULT_OUTFIT, body: 3, hair: 4, hairColor: 2, top: 5, bottom: 1, shoes: 2, hat: 1, glasses: 1, beard: 1, topStyle: 2, bottomStyle: 1 };

  it('keeps every part the file leaves out', () => {
    expect(outfitFromAvatar({}, base)).toEqual(base);
    expect(outfitFromAvatar({ hair: { style: 'long' } }, base)).toEqual({ ...base, hair: 2 });
  });

  it('maps words and colours to the closest part', () => {
    const o = outfitFromAvatar({
      skin: 'dark', hair: { style: 'afro', color: 'blonde' }, facialHair: 'goatee', top: { type: 'blazer', color: '#2b4fa0' },
      bottom: { type: 'skirt', color: 'khaki' }, shoes: { color: 'white' }, hat: 'beanie', glasses: 'sunglasses',
    }, base);
    expect(o).toEqual({ ...base, body: 4, hair: 9, hairColor: 3, beard: 2, topStyle: 3, top: 2, bottomStyle: 2, bottom: 5, shoes: 1, hat: 2, glasses: 2 });
    expect(outfitFromAvatar({ skin: '#f5dac2' }, base).body).toBe(0);
    expect(outfitFromAvatar({ skin: 2, top: { color: 7 } }, base)).toMatchObject({ body: 2, top: 7 });
    expect(outfitFromAvatar({ hat: 'none', glasses: 'none', facialHair: 'clean-shaven' }, base)).toMatchObject({ hat: 0, glasses: 0, beard: 0 });
  });

  it('draws accessories it has art for, unless the file names that part itself', () => {
    expect(outfitFromAvatar({ accessories: ['headphones', 'sunglasses'] }, { ...DEFAULT_OUTFIT })).toMatchObject({ hat: 4, glasses: 2 });
    expect(outfitFromAvatar({ hat: 'cap', glasses: 'none', accessories: ['headphones', 'sunglasses'] }, { ...DEFAULT_OUTFIT })).toMatchObject({ hat: 1, glasses: 0 });
  });

  it('stays inside what the server takes for every word it knows', () => {
    const limits = { body: 5, hair: 12, hairColor: 9, top: 12, bottom: 8, hat: 7, glasses: 3, beard: 3, topStyle: 5, bottomStyle: 3, shoes: 5 } as const;
    const all = [
      ...AVATAR_WORDS.skin.map(skin => ({ skin })), ...AVATAR_WORDS.hairStyle.map(style => ({ hair: { style } })), ...AVATAR_WORDS.facialHair.map(facialHair => ({ facialHair })),
      ...AVATAR_WORDS.topType.map(type => ({ top: { type } })), ...AVATAR_WORDS.bottomType.map(type => ({ bottom: { type } })), ...AVATAR_WORDS.hat.map(hat => ({ hat })),
      ...AVATAR_WORDS.glasses.map(glasses => ({ glasses })), ...AVATAR_WORDS.colours.map(color => ({ hair: { color }, top: { color }, bottom: { color }, shoes: { color } })),
    ];
    for (const a of all) {
      const o = outfitFromAvatar(a, { ...DEFAULT_OUTFIT }) as unknown as Record<string, number>;
      for (const [k, max] of Object.entries(limits)) expect(o[k] ?? 0, `${JSON.stringify(a)} ${k}`).toBeLessThan(max);
    }
  });

  it('finds the nearest colour', () => {
    expect(nearestColour('#000000', IMPORT_HAIR)).toBe(0);
    expect(nearestColour('#f06a30', IMPORT_TOP)).toBe(1);
    expect(nearestColour('#ffffff', IMPORT_TOP)).toBe(7);
  });
});
