import { IMPORT_BOTTOM, IMPORT_HAIR, IMPORT_SHOES, IMPORT_SKIN, IMPORT_TOP } from '@vo/shared';
import { describe, expect, it } from 'vitest';
import { BOTTOM_TONES, HAIR_TONES, SHOE_TONES, SKIN_TONES, TOP_TONES } from './palette.ts';

describe('the colours the avatar import maps onto', () => {
  it('are the ones the figure is drawn in, for every choice the server takes', () => {
    expect(IMPORT_SKIN).toEqual(SKIN_TONES.slice(0, IMPORT_SKIN.length).map(t => t[0]));
    expect(IMPORT_HAIR).toEqual(HAIR_TONES.slice(0, IMPORT_HAIR.length).map(t => t[1]));
    expect(IMPORT_TOP).toEqual(TOP_TONES.map(t => t[1]));
    expect(IMPORT_BOTTOM).toEqual(BOTTOM_TONES.map(t => t[1]));
    expect(IMPORT_SHOES).toEqual(SHOE_TONES);
  });
});
