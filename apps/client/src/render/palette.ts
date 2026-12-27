/**
 * The colours of the world, "Kontor 53" (docs/architecture/03-rendering.md). Every sprite is painted with the Day
 * colours of this file and nothing else; Evening and Plan are second tables for the same keys, and
 * `render/colourise.ts` turns a Day sprite into the other two. So a theme change recolours, it does
 * not repaint.
 *
 * Two sources of colour, no overlap: pigments (this file, everything painted into sprites) and the
 * overlay colours the stage draws with (`--vo-map-*` and the presence and meeting tokens). The marks
 * of render/world/marks.ts are sprites that show token colours; `MARK` mirrors those tokens here and
 * a unit test holds the two equal.
 */
import type { ThemeName, WorldThemeName } from './contract.ts';

export type { WorldThemeName } from './contract.ts';

/** The 53 pigments of 03 section 4.1. Ramps run dark to light. */
export const PIGMENTS = {
  n0: '#10131c', n1: '#1b2030', n2: '#2f374b', n3: '#4b566e', n4: '#707c94', n5: '#9aa5b8', n6: '#c3cad7', n7: '#e2e6ed', n8: '#f6f7f9',
  a1: '#17807a', a2: '#35d2c1', a3: '#b4f1e8',
  k1: '#4e2229', k2: '#7d3530', k3: '#a64c3b', k4: '#c7704f', k5: '#e2a37e',
  w1: '#4d3327', w2: '#7c5439', w3: '#aa784a', w4: '#cd9e64', w5: '#e7c68f', w6: '#f4e3bd',
  fo1: '#d3bf9c', fo2: '#e3d3b3', fo3: '#ecdfc4',
  s1: '#b9b4a8', s2: '#d6d2c8', s3: '#ebe8e0',
  y1: '#8a5a1c', y2: '#c98500', y3: '#eda100', y4: '#ffe08a', y5: '#fff4cf',
  p1: '#1f4a3c', p2: '#2f7350', p3: '#4fa062', p4: '#8ccb7a',
  l1: '#b5cd9f', l2: '#cddcb6',
  c1: '#9a3a22', c2: '#eb6834', c3: '#f6a37c',
  v1: '#3b2f8f', v2: '#6250d6', v3: '#a79ff0',
  r1: '#b0507a', r2: '#e87ba4', r3: '#f6bcd0',
  g1: '#2c5d7c', g2: '#5b9dbd', g3: '#a5d3e4', g4: '#e0f2f6',
} as const;

/**
 * The named floors of 03 section 4.2 (carpets of the four team slots, room carpets, the two light
 * rugs), the canal and the window glass. They are the table's own values, not new pigments; they
 * have keys so that a floor is recoloured by key like everything else. `canal` and `glass` look like
 * `g2` and `g3` and differ by one step of blue, because their Evening differs from the pigment's.
 */
export const SURFACES = {
  bay1: '#d5e1e6', bay2: '#ecdde3', bay3: '#d6e4d3', bay4: '#ece4cf',
  cgreen: '#d5e0d0', cviolet: '#dbd8ee', rugB: '#cfd6e6', rugH: '#ead5c6',
  canal: '#5b9dbe', glass: '#a5d3e5',
} as const;

/**
 * What gives light: lit screens, lamps, windows seen from outside, the standby screen. Each looks
 * like a pigment (`y5`, `y4`, `y4`, `n5`) and differs from it by one step of blue, so the reverse
 * lookup tells them apart. They keep their Day value in Evening and are not mixed by `quiet()`.
 */
export const EMISSIVE = { e_screen: '#fff4d0', e_lamp: '#ffe08b', e_window: '#ffe089', e_standby: '#9aa5b9' } as const;

export type Pigment = keyof typeof PIGMENTS;
export type EmissiveKey = keyof typeof EMISSIVE;
export type Key = Pigment | keyof typeof SURFACES | EmissiveKey;
export type Table = Readonly<Record<Key, string>>;

export const DAY: Table = { ...PIGMENTS, ...SURFACES, ...EMISSIVE };
/** All keys, in the order the index of `indexise()` counts them (from 1; 0 is "no key"). */
export const KEYS = Object.keys(DAY) as Key[];
export const PIGMENT_KEYS = Object.keys(PIGMENTS) as Pigment[];
export const EMISSIVE_KEYS = Object.keys(EMISSIVE) as EmissiveKey[];
export const isEmissive = (key: Key): key is EmissiveKey => key in EMISSIVE;

/** The ramps, dark to light: what "one tone darker" means for a key. */
export const RAMPS: readonly (readonly Key[])[] = [
  ['n0', 'n1', 'n2', 'n3', 'n4', 'n5', 'n6', 'n7', 'n8'], ['a1', 'a2', 'a3'], ['k1', 'k2', 'k3', 'k4', 'k5'],
  ['w1', 'w2', 'w3', 'w4', 'w5', 'w6'], ['fo1', 'fo2', 'fo3'], ['s1', 's2', 's3'], ['y1', 'y2', 'y3', 'y4', 'y5'],
  ['p1', 'p2', 'p3', 'p4'], ['l1', 'l2'], ['c1', 'c2', 'c3'], ['v1', 'v2', 'v3'], ['r1', 'r2', 'r3'], ['g1', 'g2', 'g3', 'g4'],
];

// ---- colour maths ----------------------------------------------------------------------------

export type Rgb = [number, number, number];
export const hexToRgb = (hex: string): Rgb => { const n = parseInt(hex.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; };
export const rgbToHex = (c: readonly number[]): string => '#' + c.map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
/** A mix in sRGB: `t` of `b` in `a`. */
export const mix = (a: string, b: string, t: number): string => { const A = hexToRgb(a), B = hexToRgb(b); return rgbToHex([A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t, A[2] + (B[2] - A[2]) * t]); };
const toLinear = (v: number): number => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const toSrgb = (v: number): number => 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.max(v, 0) ** (1 / 2.4) - 0.055);
export function toLab(hex: string): Rgb {
  const [r, g, b] = hexToRgb(hex).map(toLinear);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
export function fromLab([L, a, b]: readonly number[]): string {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return rgbToHex([toSrgb(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s), toSrgb(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s), toSrgb(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s)]);
}
/** 03 section 4.4: the same office after sunset. */
export const eveningOf = (hex: string): string => { const [L, a, b] = toLab(hex); return fromLab([0.12 + 0.36 * L, 0.75 * a - 0.004, 0.75 * b - 0.028]); };
/** People are mapped more gently, so a face stays a face. */
export const eveningOfPeople = (hex: string): string => { const [L, a, b] = toLab(hex); return fromLab([0.2 + 0.62 * L, 0.9 * a - 0.002, 0.9 * b - 0.014]); };
/** Relative luminance and contrast as WCAG 2 defines them. */
export const luminance = (hex: string): number => { const [r, g, b] = hexToRgb(hex).map(toLinear); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
export const contrast = (a: string, b: string): number => { const x = luminance(a), y = luminance(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

// ---- the three tables ------------------------------------------------------------------------

const mapTable = (f: (key: Key, hex: string) => string): Table => Object.fromEntries(KEYS.map(k => [k, f(k, DAY[k])])) as Table;

/** Hand-set Evening values: where the formula's answer is not the wanted one. */
const EVENING_SET: Partial<Record<Key, string>> = {
  // The canal sinks to the ground of the dark page (01's --vo-map-ground); windows go dark.
  // Seen from inside at dusk a window is the lightest cool thing on a wall: the sky.
  canal: '#141c2b', glass: '#6d8db5',
};
export const EVENING: Table = mapTable((k, hex) => (isEmissive(k) ? hex : EVENING_SET[k] ?? eveningOf(hex)));

/**
 * The Evening of floors and of walls is authored, not only computed. The formula alone turns the
 * whole building one mid blue-grey: floors and wall caps end a step apart and the light has nothing
 * to stand out from. So floors go clearly darker, by material (wood keeps a trace of warmth,
 * concrete goes cool, carpets keep a breath of their hue), and walls get values of their own: the
 * cap of an inner wall at least two steps of value above every floor, the clinker cap quieter than
 * by day, the faces of rooms with enough hue to stay flags. Furniture keeps the formula, so it
 * stands lighter than the floor it is on. What the tables do not name is the formula's answer.
 */
const EVENING_FLOOR_SET: Partial<Record<Key, string>> = {
  fo1: '#2b2621', fo2: '#383129', fo3: '#423a30',
  n6: '#1f2533', n7: '#272e3d', n8: '#323a4b',
  s1: '#25262b', s2: '#2c2d32', s3: '#33343a', k5: '#57423a',
  l1: '#17231f', l2: '#1e2b26',
  bay1: '#25343f', bay2: '#382d37', bay3: '#26352d', bay4: '#383327',
  cgreen: '#25322b', cviolet: '#2d2a45', rugB: '#2e3549', rugH: '#3f322a',
};
export const EVENING_FLOOR: Table = mapTable((k, hex) => (isEmissive(k) ? hex : EVENING_FLOOR_SET[k] ?? EVENING_SET[k] ?? eveningOf(hex)));
const EVENING_WALL_SET: Partial<Record<Key, string>> = {
  n8: '#8d97ab', n6: '#586279', n5: '#465068', n7: '#aab2c2',
  k5: '#4b3537', k4: '#3e2b2e', k3: '#4c262a', k2: '#361c21',
  g1: '#24506e', p2: '#2a6045', p1: '#1e4336', w2: '#5e402c', w1: '#3a2820', w3: '#74522f', v1: '#3d3192', c2: '#c25a30',
  g4: '#b4cbe4',
};
export const EVENING_WALL: Table = mapTable((k, hex) => (isEmissive(k) ? hex : EVENING_WALL_SET[k] ?? EVENING_SET[k] ?? eveningOf(hex)));
/** The line a dark thing gets in the evening where it would sink into the floor: lighter than every Evening floor. */
export const EVENING_RIM = '#55607a';
/** From a Day colour to the colour of the same key in another table: for painters that paint a world directly. */
export const dayTo = (t: Table): Map<string, string> => new Map(KEYS.map(k => [DAY[k], t[k]]));

/** Plan (high contrast): what a surface inside a sprite becomes. Outlines are drawn white by `colourise`. */
export const PLAN_FILL = '#1c1c1c', PLAN_LINE = '#8a8a8a', PLAN_INK = '#ffffff', PLAN_GROUND = '#000000';
export const PLAN: Table = mapTable((k, hex) => (isEmissive(k) ? PLAN_INK : k in SURFACES ? PLAN_GROUND : luminance(hex) < 0.02 ? PLAN_LINE : PLAN_FILL));

/** Where nobody is: every colour mixed 45 % towards `n5`. What gives light is left alone. */
export const QUIET_MIX = 0.45;
export const quietOf = (hex: string): string => mix(hex, DAY.n5, QUIET_MIX);
export function quiet(t: Table): Table {
  if (t === DAY) return DAY_QUIET;
  if (t === EVENING) return EVENING_QUIET;
  if (t === PLAN) return PLAN_QUIET;
  return Object.fromEntries(KEYS.map(k => [k, isEmissive(k) ? t[k] : mix(t[k], t.n5, QUIET_MIX)])) as Table;
}
const DAY_QUIET: Table = mapTable((k, hex) => (isEmissive(k) ? hex : quietOf(hex)));
/** The Evening quiet table is the Day quiet table seen through the Evening formula. */
const EVENING_QUIET: Table = mapTable((k, hex) => (isEmissive(k) ? hex : EVENING_SET[k] ? mix(EVENING_SET[k]!, eveningOf(DAY.n5), QUIET_MIX) : eveningOf(quietOf(hex))));
/** In Plan a quiet object is its outline in grey and nothing else. */
const PLAN_QUIET: Table = mapTable(() => PLAN_LINE);

const TABLES: Record<WorldThemeName, Table> = { day: DAY, evening: EVENING, plan: PLAN };
export function table(theme: WorldThemeName, quietToo = false): Table {
  return quietToo ? quiet(TABLES[theme]) : TABLES[theme];
}
/** The world that goes with a theme of the page: light is Day, dark is Evening, contrast is Plan. */
export function worldThemeFor(theme: ThemeName): WorldThemeName {
  return theme === 'dark' ? 'evening' : theme === 'contrast' ? 'plan' : 'day';
}

/** The ink of a theme: the outline of people, the colour of contact shadows. */
export const inkOf = (theme: WorldThemeName): string => (theme === 'evening' ? DAY.n0 : theme === 'plan' ? PLAN_INK : DAY.n1);
/** How dark a contact shadow is: 18 % by day, 32 % in the evening, none on a plan. */
export const shadowAlpha = (theme: WorldThemeName): number => (theme === 'evening' ? 0.32 : theme === 'plan' ? 0 : 0.18);

/**
 * The token colours the marks and door plates show, per world. Mirrors of `ui/styles/tokens.css`
 * (light, dark, contrast); `palette.test.ts` reads that file and fails when one drifts.
 * `key` and `blank` build the shape (03 section 4.6), the rest is the second channel.
 */
export interface MarkColours {
  key: string; blank: string; available: string; away: string; dnd: string; offline: string; meeting: string; meetingFill: string;
  doorOuter: string; doorInner: string; doorFree: string; doorSoon: string; doorMeeting: string; doorLocked: string; doorGlyph: string;
  signal: string; signalKey: string; ground: string;
}
export const MARK: Record<WorldThemeName, MarkColours> = {
  day: {
    key: '#1b2030', blank: '#f6f7f9', available: '#16923f', away: '#a86c00', dnd: '#d32535', offline: '#6b6b70', meeting: '#6e4aed', meetingFill: '#6e4aed',
    doorOuter: '#1b2030', doorInner: '#f6f7f9', doorFree: '#e2e6ed', doorSoon: '#6e4aed', doorMeeting: '#6e4aed', doorLocked: '#1b2030', doorGlyph: '#f6f7f9',
    signal: '#17807a', signalKey: '#f6f7f9', ground: '#5b9dbd',
  },
  evening: {
    key: '#f6f7f9', blank: '#10131c', available: '#3fc172', away: '#f0b429', dnd: '#f2616b', offline: '#a1a1aa', meeting: '#a79ff0', meetingFill: '#6e4aed',
    doorOuter: '#f6f7f9', doorInner: '#10131c', doorFree: '#4b566e', doorSoon: '#a79ff0', doorMeeting: '#6e4aed', doorLocked: '#1b2030', doorGlyph: '#f6f7f9',
    signal: '#35d2c1', signalKey: '#10131c', ground: '#141c2b',
  },
  plan: {
    key: '#000000', blank: '#000000', available: '#3ff23f', away: '#ffff00', dnd: '#ff9a80', offline: '#ffffff', meeting: '#ffffff', meetingFill: '#ffffff',
    doorOuter: '#ffffff', doorInner: '#000000', doorFree: '#000000', doorSoon: '#ffffff', doorMeeting: '#ffffff', doorLocked: '#ffffff', doorGlyph: '#000000',
    signal: '#1aebff', signalKey: '#000000', ground: '#000000',
  },
};

// ---- people (03 section 4.3) -----------------------------------------------------------------
// The colours a person wears are their choice and are not pigments of the world: they keep their
// Day value by day and go through the people formula in the evening.

/** Skin: base, shade. Index 0 to 4 as stored today, 5 is new. */
export const SKIN_TONES: readonly (readonly [string, string])[] = [['#f6d8c0', '#dfae92'], ['#ebbf98', '#cf9670'], ['#d39f72', '#b17a52'], ['#b07a4f', '#8c5a38'], ['#8a5636', '#683c26'], ['#5c3826', '#432619']];
/** Hair: dark, base, light. Index 0 to 8 as stored today, 9 to 11 are new. */
export const HAIR_TONES: readonly (readonly [string, string, string])[] = [
  ['#10131c', '#23212b', '#4b566e'], ['#4d3327', '#7c5439', '#aa784a'], ['#9a3a22', '#cf7a32', '#eda100'], ['#c98500', '#e3bf6a', '#f4e3bd'],
  ['#7d3530', '#a64c3b', '#c7704f'], ['#707c94', '#9aa5b8', '#c3cad7'], ['#c3cad7', '#e2e6ed', '#f6f7f9'], ['#b0507a', '#e87ba4', '#f6bcd0'],
  ['#16337a', '#3b6fd6', '#6cc0ff'], ['#2b1d1a', '#4d3327', '#7c5439'], ['#4e2229', '#7d3530', '#aa784a'], ['#17807a', '#35d2c1', '#b4f1e8'],
];
/** Tops and bottoms: shade, base. */
export const TOP_TONES: readonly (readonly [string, string])[] = [['#17807a', '#2a9d94'], ['#9a3a22', '#eb6834'], ['#16337a', '#2d4f9e'], ['#c98500', '#eda100'], ['#3b2f8f', '#6250d6'], ['#1f4a3c', '#2f7350'], ['#1b2030', '#2f374b'], ['#c3cad7', '#f6f7f9'], ['#7d3530', '#a64c3b'], ['#5b9dbd', '#a5d3e4'], ['#b0507a', '#e87ba4'], ['#4d3327', '#7c5439']];
export const BOTTOM_TONES: readonly (readonly [string, string])[] = [['#1b2030', '#2f374b'], ['#4b566e', '#707c94'], ['#16337a', '#2d4f9e'], ['#4d3327', '#7c5439'], ['#2c2f52', '#4a4e79'], ['#b9b4a8', '#8f927e'], ['#4e2229', '#7d3530'], ['#c3cad7', '#e2e6ed']];
export const SHOE_TONES: readonly string[] = ['#1b2030', '#f6f7f9', '#7c5439', '#eb6834', '#2d4f9e'];
