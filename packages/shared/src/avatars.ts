/**
 * The avatar import (`POST /api/admin/avatars`, README "Avatars like in Gather"): a JSON file that
 * describes how each person looks in another office app (Gather and the like) in plain words and
 * colours, and the mapping of that onto the closest parts of Hallway's own figure (`Outfit`). No
 * picture of another app is read or kept: only these words and colours.
 *
 * The format, version 1:
 *
 *   { "format": "hallway-avatars", "version": 1, "people": [
 *     { "email": "ada@example.com", "name": "Ada Lovelace", "avatar": {
 *         "skin": "medium-light", "hair": { "style": "bob", "color": "#6b4a2b" }, "facialHair": "none",
 *         "top": { "type": "hoodie", "color": "teal" }, "bottom": { "type": "jeans", "color": "#1f2a44" },
 *         "shoes": { "type": "sneakers", "color": "white" }, "hat": "none", "glasses": "round",
 *         "accessories": ["earrings"] } } ] }
 *
 * Every attribute of `avatar` may be left out: the figure keeps that part. Unknown keys and unknown
 * words are refused, so that a typing error does not dress someone in the wrong clothes unnoticed.
 */
import type { Outfit } from './records.ts';

export const AVATAR_FORMAT = 'hallway-avatars';
export const AVATAR_VERSION = 1;
/** At most this many people in one file. */
export const AVATAR_MAX_PEOPLE = 2000;
/** At most this many problems are named; the rest are counted. */
const MAX_ERRORS = 50;

/** One person's look, as the file says it, before it is mapped. */
export interface AvatarSpec {
  skin?: string | number;
  hair?: { style?: string; color?: string | number };
  facialHair?: string;
  top?: { type?: string; color?: string | number };
  bottom?: { type?: string; color?: string | number };
  shoes?: { type?: string; color?: string | number };
  hat?: string;
  glasses?: string;
  accessories?: string[];
}
export interface AvatarEntry { email?: string; name?: string; avatar: AvatarSpec }

// ---- the parts of Hallway's figure, by what they are -------------------------------------------------

/** The base colour of each choice the server takes (runtime.ts `OUTFIT_LIMITS`), the same as the page draws (render/palette.ts). */
export const IMPORT_SKIN = ['#f6d8c0', '#ebbf98', '#d39f72', '#b07a4f', '#8a5636'] as const;
export const IMPORT_HAIR = ['#23212b', '#7c5439', '#cf7a32', '#e3bf6a', '#a64c3b', '#9aa5b8', '#e2e6ed', '#e87ba4', '#3b6fd6'] as const;
export const IMPORT_TOP = ['#2a9d94', '#eb6834', '#2d4f9e', '#eda100', '#6250d6', '#2f7350', '#2f374b', '#f6f7f9', '#a64c3b', '#a5d3e4', '#e87ba4', '#7c5439'] as const;
export const IMPORT_BOTTOM = ['#2f374b', '#707c94', '#2d4f9e', '#7c5439', '#4a4e79', '#8f927e', '#7d3530', '#e2e6ed'] as const;
export const IMPORT_SHOES = ['#1b2030', '#f6f7f9', '#7c5439', '#eb6834', '#2d4f9e'] as const;

/** Words for colours a file may use instead of `#rrggbb`. */
export const COLOUR_WORDS: Record<string, string> = {
  black: '#1b1b1f', charcoal: '#36383f', 'dark-grey': '#4b4f5a', grey: '#8a8f99', 'light-grey': '#c9cdd4', silver: '#d5d9e0', white: '#f6f7f9',
  navy: '#1f2a5a', blue: '#2d5fc4', 'light-blue': '#9cc9e8', teal: '#2a9d94', turquoise: '#3cc0b5', green: '#2f8a50', 'dark-green': '#1f4a3c', olive: '#6b6b3a',
  yellow: '#f0c24b', gold: '#d9a521', orange: '#eb6834', red: '#c8382c', burgundy: '#6e2430', maroon: '#7d3530', pink: '#e87ba4', purple: '#6a4cc9', lavender: '#b9a6e8',
  brown: '#7c5439', 'dark-brown': '#4d3327', 'light-brown': '#a87a52', tan: '#c9a27a', beige: '#d9cbb0', khaki: '#b9b4a8', cream: '#efe6d2',
  blonde: '#e3bf6a', 'light-blonde': '#f0dc9c', 'dark-blonde': '#c49a4a', ginger: '#cf7a32', auburn: '#a64c3b', platinum: '#ecebe6',
};

/** Skin tones by word, lightest first; Gather and others name five or six. */
const SKIN_WORDS: Record<string, number> = {
  'very-light': 0, light: 0, fair: 0, pale: 0, 'medium-light': 1, 'light-medium': 1, medium: 2, olive: 2, tan: 2,
  'medium-dark': 3, 'medium-deep': 3, brown: 3, dark: 4, deep: 4, 'very-dark': 4,
};
/** Hair styles by word (render/art.ts): 0 short, 1 bald, 2 long, 3 quiff, 4 spiky, 5 bob, 6 ponytail, 7 curly, 8 mohawk, 9 afro, 10 pigtails, 11 side fringe. */
const HAIR_WORDS: Record<string, number> = {
  short: 0, crew: 0, 'crew-cut': 0, buzz: 0, 'buzz-cut': 0, classic: 0, pixie: 0, 'short-straight': 0,
  bald: 1, shaved: 1, none: 1,
  long: 2, 'long-straight': 2, straight: 2, locs: 2, dreadlocks: 2, dreads: 2, 'long-wavy': 2, braids: 2,
  quiff: 3, pompadour: 3, 'top-knot': 3, slick: 3, 'slicked-back': 3,
  spiky: 4, spikes: 4, messy: 4,
  bob: 5, medium: 5, 'shoulder-length': 5, lob: 5, 'medium-straight': 5,
  ponytail: 6, bun: 6, 'low-bun': 6, 'high-ponytail': 6,
  curly: 7, wavy: 7, 'short-curly': 7, coily: 7, 'medium-curly': 7,
  mohawk: 8, undercut: 8, 'faux-hawk': 8,
  afro: 9, 'big-curly': 9, 'long-curly': 9, puff: 9,
  pigtails: 10, 'space-buns': 10, 'twin-tails': 10, bunches: 10,
  fringe: 11, bangs: 11, 'side-part': 11, 'side-swept': 11, emo: 11,
};
/** 0 none, 1 stubble, 2 beard. */
const FACIAL_WORDS: Record<string, number> = { none: 0, 'clean-shaven': 0, stubble: 1, shadow: 1, 'five-oclock': 1, beard: 2, 'full-beard': 2, 'short-beard': 2, goatee: 2, moustache: 2, mustache: 2, 'chin-strap': 2, sideburns: 1 };
/** 0 t-shirt, 1 hoodie, 2 shirt with collar, 3 suit and tie, 4 stripes. */
const TOP_WORDS: Record<string, number> = {
  tshirt: 0, 't-shirt': 0, tee: 0, top: 0, 'tank-top': 0, tank: 0, dress: 0, 'crop-top': 0, longsleeve: 0, 'long-sleeve': 0,
  hoodie: 1, sweatshirt: 1, sweater: 1, jumper: 1, cardigan: 1, pullover: 1, turtleneck: 1, fleece: 1,
  shirt: 2, 'button-up': 2, 'button-down': 2, polo: 2, blouse: 2, collared: 2, flannel: 2,
  suit: 3, blazer: 3, jacket: 3, tie: 3, tuxedo: 3, coat: 3,
  striped: 4, stripes: 4, 'striped-shirt': 4, 'striped-sweater': 4, sailor: 4,
};
/** 0 trousers, 1 shorts, 2 skirt. */
const BOTTOM_WORDS: Record<string, number> = { trousers: 0, pants: 0, jeans: 0, chinos: 0, leggings: 0, joggers: 0, sweatpants: 0, slacks: 0, cargo: 0, shorts: 1, skirt: 2, 'mini-skirt': 2, 'long-skirt': 2, dress: 2, kilt: 2 };
/** Shoes have one shape in Hallway: the type is taken and only the colour counts. */
const SHOE_WORDS = new Set(['sneakers', 'trainers', 'boots', 'shoes', 'loafers', 'heels', 'sandals', 'flats', 'oxfords', 'slippers', 'none']);
/** 0 none, 1 cap, 2 beanie, 3 top hat, 4 headphones, 5 crown, 6 party hat. */
const HAT_WORDS: Record<string, number> = {
  none: 0, cap: 1, 'baseball-cap': 1, 'bucket-hat': 1, visor: 1, beanie: 2, 'winter-hat': 2, toque: 2, beret: 2, bobble: 2,
  'top-hat': 3, tophat: 3, fedora: 3, bowler: 3, 'cowboy-hat': 3, headphones: 4, headset: 4, earmuffs: 4, crown: 5, tiara: 5, 'party-hat': 6, partyhat: 6,
};
/** 0 none, 1 glasses, 2 sunglasses. */
const GLASSES_WORDS: Record<string, number> = { none: 0, glasses: 1, round: 1, square: 1, rectangular: 1, 'cat-eye': 1, reading: 1, aviators: 2, sunglasses: 2, shades: 2 };
/** Accessories Hallway draws (through `hat` or `glasses` when those are not given), and those it knows but has no art for. */
const ACCESSORY_PARTS: Record<string, { hat?: number; glasses?: number }> = { glasses: { glasses: 1 }, sunglasses: { glasses: 2 }, headphones: { hat: 4 }, headset: { hat: 4 }, crown: { hat: 5 }, 'party-hat': { hat: 6 } };
const ACCESSORY_IGNORED = new Set(['earrings', 'necklace', 'scarf', 'watch', 'bag', 'backpack', 'mask', 'bow', 'bowtie', 'piercing', 'lanyard', 'badge', 'flower', 'hairclip', 'headband', 'bracelet', 'tie', 'pet']);

// ---- reading the file --------------------------------------------------------------------------------

const word = (v: string) => v.trim().toLowerCase().replace(/[\s_]+/g, '-');
const HEX = /^#[0-9a-f]{6}$/i;
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/;

/** A colour as `#rrggbb`, or null where the value is none: a word of COLOUR_WORDS, or a hex colour. */
function colourOf(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  if (HEX.test(v.trim())) return v.trim().toLowerCase();
  return COLOUR_WORDS[word(v)] ?? null;
}
const rgb = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
/** The index of the closest colour, by a distance weighted the way the eye sees (redmean). */
export function nearestColour(hex: string, choices: readonly string[]): number {
  const [r1, g1, b1] = rgb(hex);
  let best = 0, bestD = Infinity;
  choices.forEach((c, i) => {
    const [r2, g2, b2] = rgb(c), rm = (r1 + r2) / 2, dr = r1 - r2, dg = g1 - g2, db = b1 - b2;
    const d = (2 + rm / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rm) / 256) * db * db;
    if (d < bestD) { bestD = d; best = i; }
  });
  return best;
}

type Problems = string[];
const keysOnly = (o: Record<string, unknown>, allowed: readonly string[], at: string, problems: Problems) => {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) problems.push(`${at}.${k}: not a known attribute`);
};
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

function checkWord(v: unknown, words: Record<string, number> | Set<string>, at: string, problems: Problems): void {
  if (v === undefined) return;
  const known = typeof v === 'string' && (words instanceof Set ? words.has(word(v)) : Object.prototype.hasOwnProperty.call(words, word(v)));
  if (!known) problems.push(`${at}: ${JSON.stringify(v).slice(0, 40)} is not one of the known words`);
}
function checkColour(v: unknown, at: string, problems: Problems, indices = 0): void {
  if (v === undefined) return;
  if (indices && typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < indices) return;
  if (colourOf(v) === null) problems.push(`${at}: ${JSON.stringify(v).slice(0, 40)} is neither #rrggbb nor a known colour word`);
}
function checkPart(v: unknown, words: Record<string, number> | Set<string>, at: string, problems: Problems, colours: number): void {
  if (v === undefined) return;
  if (!isObject(v)) { problems.push(`${at}: not an object`); return; }
  keysOnly(v, ['type', 'color'], at, problems);
  checkWord(v.type, words, `${at}.type`, problems);
  checkColour(v.color, `${at}.color`, problems, colours);
}

/**
 * Reads an import file. Every problem is named (the first 50), with where it is; a file with any
 * problem is refused as a whole. `ignored`: accessories that are known but that Hallway does not draw.
 */
export function parseAvatarImport(json: unknown): { ok: true; people: AvatarEntry[]; ignored: string[] } | { ok: false; errors: string[] } {
  const problems: Problems = [];
  if (!isObject(json)) return { ok: false, errors: ['the file is not a JSON object'] };
  keysOnly(json, ['format', 'version', 'people', 'source', 'exportedAt'], '$', problems);
  if (json.format !== AVATAR_FORMAT) problems.push(`$.format: must be "${AVATAR_FORMAT}"`);
  if (json.version !== AVATAR_VERSION) problems.push(`$.version: must be ${AVATAR_VERSION}`);
  if (json.source !== undefined && (typeof json.source !== 'string' || json.source.length > 100)) problems.push('$.source: a short text');
  if (json.exportedAt !== undefined && (typeof json.exportedAt !== 'string' || json.exportedAt.length > 40)) problems.push('$.exportedAt: a date as text');
  if (!Array.isArray(json.people)) return { ok: false, errors: [...problems, '$.people: must be a list'] };
  if (json.people.length > AVATAR_MAX_PEOPLE) return { ok: false, errors: [...problems, `$.people: at most ${AVATAR_MAX_PEOPLE} people`] };
  const seen = new Set<string>(), ignored = new Set<string>();
  json.people.forEach((p, i) => {
    const at = `$.people[${i}]`;
    if (!isObject(p)) { problems.push(`${at}: not an object`); return; }
    keysOnly(p, ['email', 'name', 'avatar'], at, problems);
    if (p.email === undefined && p.name === undefined) problems.push(`${at}: needs an email or a name`);
    if (p.email !== undefined && (typeof p.email !== 'string' || !EMAIL.test(p.email.trim()))) problems.push(`${at}.email: not an email address`);
    if (p.name !== undefined && (typeof p.name !== 'string' || !p.name.trim() || p.name.length > 120 || /[\p{Cc}\p{Cf}]/u.test(p.name))) problems.push(`${at}.name: a name of 1 to 120 characters on one line`);
    const key = typeof p.email === 'string' ? `e:${p.email.trim().toLowerCase()}` : typeof p.name === 'string' ? `n:${p.name.trim().toLocaleLowerCase('de')}` : '';
    if (key && seen.has(key)) problems.push(`${at}: the same person as an earlier entry`);
    seen.add(key);
    const a = p.avatar;
    if (!isObject(a)) { problems.push(`${at}.avatar: must be an object`); return; }
    const aa = `${at}.avatar`;
    keysOnly(a, ['skin', 'hair', 'facialHair', 'top', 'bottom', 'shoes', 'hat', 'glasses', 'accessories'], aa, problems);
    if (a.skin !== undefined && !(typeof a.skin === 'number' && Number.isInteger(a.skin) && a.skin >= 0 && a.skin < IMPORT_SKIN.length)
      && !(typeof a.skin === 'string' && (Object.prototype.hasOwnProperty.call(SKIN_WORDS, word(a.skin)) || HEX.test(a.skin.trim())))) problems.push(`${aa}.skin: a skin word, #rrggbb or 0 to ${IMPORT_SKIN.length - 1}`);
    if (a.hair !== undefined) {
      if (!isObject(a.hair)) problems.push(`${aa}.hair: not an object`);
      else { keysOnly(a.hair, ['style', 'color'], `${aa}.hair`, problems); checkWord(a.hair.style, HAIR_WORDS, `${aa}.hair.style`, problems); checkColour(a.hair.color, `${aa}.hair.color`, problems, IMPORT_HAIR.length); }
    }
    checkWord(a.facialHair, FACIAL_WORDS, `${aa}.facialHair`, problems);
    checkPart(a.top, TOP_WORDS, `${aa}.top`, problems, IMPORT_TOP.length);
    checkPart(a.bottom, BOTTOM_WORDS, `${aa}.bottom`, problems, IMPORT_BOTTOM.length);
    checkPart(a.shoes, SHOE_WORDS, `${aa}.shoes`, problems, IMPORT_SHOES.length);
    checkWord(a.hat, HAT_WORDS, `${aa}.hat`, problems);
    checkWord(a.glasses, GLASSES_WORDS, `${aa}.glasses`, problems);
    if (a.accessories !== undefined) {
      if (!Array.isArray(a.accessories) || a.accessories.length > 10) problems.push(`${aa}.accessories: a list of at most 10 words`);
      else a.accessories.forEach((x, j) => {
        const w = typeof x === 'string' ? word(x) : '';
        if (ACCESSORY_IGNORED.has(w)) ignored.add(w);
        else if (!Object.prototype.hasOwnProperty.call(ACCESSORY_PARTS, w)) problems.push(`${aa}.accessories[${j}]: ${JSON.stringify(x).slice(0, 40)} is not one of the known words`);
      });
    }
  });
  if (problems.length) return { ok: false, errors: problems.length > MAX_ERRORS ? [...problems.slice(0, MAX_ERRORS), `… and ${problems.length - MAX_ERRORS} more`] : problems };
  const people = (json.people as Record<string, any>[]).map(p => ({
    ...(typeof p.email === 'string' ? { email: p.email.trim().toLowerCase() } : {}),
    ...(typeof p.name === 'string' ? { name: p.name.trim().replace(/\s+/g, ' ') } : {}),
    avatar: p.avatar as AvatarSpec,
  }));
  return { ok: true, people, ignored: [...ignored].sort() };
}

// ---- onto Hallway's figure -------------------------------------------------------------------------

const pick = (v: string | number | undefined, choices: readonly string[]): number | undefined => {
  if (v === undefined) return undefined;
  if (typeof v === 'number') return v;
  const hex = colourOf(v);
  return hex ? nearestColour(hex, choices) : undefined;
};

/**
 * The outfit for a look the file describes (checked by `parseAvatarImport`): every part it names
 * replaced by the closest one Hallway has, every part it leaves out taken from `base`.
 */
export function outfitFromAvatar(a: AvatarSpec, base: Outfit): Outfit {
  const o: Outfit = { ...base };
  const set = <K extends keyof Outfit>(k: K, v: number | undefined) => { if (v !== undefined) o[k] = v; };
  if (typeof a.skin === 'number') o.body = a.skin;
  else if (typeof a.skin === 'string') set('body', HEX.test(a.skin.trim()) ? nearestColour(a.skin.trim().toLowerCase(), IMPORT_SKIN) : SKIN_WORDS[word(a.skin)]);
  if (a.hair?.style) set('hair', HAIR_WORDS[word(a.hair.style)]);
  set('hairColor', pick(a.hair?.color, IMPORT_HAIR));
  if (a.facialHair) set('beard', FACIAL_WORDS[word(a.facialHair)]);
  if (a.top?.type) set('topStyle', TOP_WORDS[word(a.top.type)]);
  set('top', pick(a.top?.color, IMPORT_TOP));
  if (a.bottom?.type) set('bottomStyle', BOTTOM_WORDS[word(a.bottom.type)]);
  set('bottom', pick(a.bottom?.color, IMPORT_BOTTOM));
  set('shoes', pick(a.shoes?.color, IMPORT_SHOES));
  // Accessories that Hallway draws as a hat or glasses count where the file does not name those itself.
  for (const x of a.accessories ?? []) {
    const part = ACCESSORY_PARTS[word(x)];
    if (part?.hat !== undefined && a.hat === undefined) o.hat = part.hat;
    if (part?.glasses !== undefined && a.glasses === undefined) o.glasses = part.glasses;
  }
  if (a.hat) set('hat', HAT_WORDS[word(a.hat)]);
  if (a.glasses) set('glasses', GLASSES_WORDS[word(a.glasses)]);
  return o;
}

/** The words the file may use for each attribute, for the documentation and the page. */
export const AVATAR_WORDS = {
  skin: Object.keys(SKIN_WORDS), hairStyle: Object.keys(HAIR_WORDS), facialHair: Object.keys(FACIAL_WORDS), topType: Object.keys(TOP_WORDS),
  bottomType: Object.keys(BOTTOM_WORDS), shoesType: [...SHOE_WORDS], hat: Object.keys(HAT_WORDS), glasses: Object.keys(GLASSES_WORDS),
  accessories: [...Object.keys(ACCESSORY_PARTS), ...ACCESSORY_IGNORED], colours: Object.keys(COLOUR_WORDS),
} as const;
