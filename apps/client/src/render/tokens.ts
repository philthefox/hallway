/**
 * The colours the stage draws over the world with (outline, cursor, path, tags, marks, door
 * states): the `--vo-map-*`, presence and meeting tokens of the style sheet, read once per change
 * of theme. Pigments painted into sprites are not here: they come by key from the
 * art package's palette.
 */

/** A colour as the renderer takes it, with how solid it is, and as the canvas takes it. */
export interface Colour { rgb: number; alpha: number; css: string }

/** Reads `#rgb`, `#rrggbb`, `#rrggbbaa` and `rgb(r g b / a)` in both its spellings. Anything else is `fallback`. */
export function parseColour(text: string, fallback = '#ff00ff'): Colour {
  const s = text.trim();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(s);
  if (hex) {
    const h = hex[1].length === 3 ? [...hex[1]].map(c => c + c).join('') : hex[1];
    return { rgb: parseInt(h.slice(0, 6), 16), alpha: h.length === 8 ? parseInt(h.slice(6), 16) / 255 : 1, css: s };
  }
  const fn = /^rgba?\(([^)]+)\)$/i.exec(s);
  if (fn) {
    const parts = fn[1].split(/[\s,/]+/).filter(Boolean);
    const n = parts.slice(0, 3).map(p => (p.endsWith('%') ? Math.round(parseFloat(p) * 2.55) : Math.round(parseFloat(p))));
    const a = parts[3] === undefined ? 1 : parts[3].endsWith('%') ? parseFloat(parts[3]) / 100 : parseFloat(parts[3]);
    if (n.length === 3 && n.every(v => v >= 0 && v <= 255) && a >= 0 && a <= 1) return { rgb: (n[0] << 16) | (n[1] << 8) | n[2], alpha: a, css: s };
  }
  return s === fallback ? { rgb: 0xff00ff, alpha: 1, css: fallback } : parseColour(fallback, fallback);
}

/** A time of the style sheet (`200ms`, `0.3s`) in milliseconds. */
export function parseMs(text: string, fallback: number): number {
  const m = /^([\d.]+)(ms|s)$/.exec(text.trim());
  if (!m) return fallback;
  const v = parseFloat(m[1]) * (m[2] === 's' ? 1000 : 1);
  return Number.isFinite(v) ? v : fallback;
}

const COLOURS = {
  tagBg: ['--vo-map-tag-bg', '#eef0f4'], tagBorder: ['--vo-map-tag-border', '#4b566e'], tagText: ['--vo-map-tag-text', '#1b2030'],
  selfBg: ['--vo-map-tag-self-bg', '#17807a'], selfText: ['--vo-map-tag-self-text', '#ffffff'], selfBorder: ['--vo-map-tag-self-border', '#1b2030'], selfKey: ['--vo-map-tag-self-key', '#f6f7f9'],
  signal: ['--vo-map-signal', '#17807a'], signalKey: ['--vo-map-signal-key', '#f6f7f9'], focus: ['--vo-map-focus', '#17807a'],
  other: ['--vo-map-outline-other', '#4b566e'], meeting: ['--vo-map-outline-meeting', '#6e4aed'],
  markKey: ['--vo-map-mark-key', '#1b2030'], markBlank: ['--vo-map-mark-blank', '#f6f7f9'],
  doorOuter: ['--vo-map-door-frame-outer', '#1b2030'], doorInner: ['--vo-map-door-frame-inner', '#f6f7f9'],
  doorFree: ['--vo-map-door-free', '#e2e6ed'], doorSoon: ['--vo-map-door-soon', '#6e4aed'], doorMeeting: ['--vo-map-door-meeting', '#6e4aed'], doorLocked: ['--vo-map-door-locked', '#1b2030'], doorGlyph: ['--vo-map-door-glyph', '#f6f7f9'],
  ground: ['--vo-map-ground', '#5b9dbd'],
  meetingFill: ['--vo-color-meeting-fill', '#6e4aed'], onMeeting: ['--vo-color-text-on-meeting', '#ffffff'],
  available: ['--vo-color-presence-available', '#16923f'], away: ['--vo-color-presence-away', '#a86c00'], dnd: ['--vo-color-presence-dnd', '#d32535'], offline: ['--vo-color-presence-offline', '#6b6b70'], inMeeting: ['--vo-color-presence-meeting', '#6e4aed'],
} as const;
const TIMES = { pane: ['--vo-duration-normal', 200], view: ['--vo-duration-slow', 300], camera: ['--vo-duration-camera', 1200] } as const;

export type MapTokens = { [K in keyof typeof COLOURS]: Colour } & { [K in keyof typeof TIMES]: number } & { fontSans: string; fontMono: string; saturation: number };

/** The tokens as they are when nothing can be read (a test, a page without the style sheet): the light theme. */
export function defaultMapTokens(): MapTokens {
  const out: Record<string, unknown> = { fontSans: 'system-ui, sans-serif', fontMono: 'ui-monospace, monospace', saturation: 0.25 };
  for (const [k, [, fallback]] of Object.entries(COLOURS)) out[k] = parseColour(fallback);
  for (const [k, [, fallback]] of Object.entries(TIMES)) out[k] = fallback;
  return out as MapTokens;
}

/** Reads the tokens as they stand on the page right now. Called once per change of theme. */
export function readMapTokens(el: Element | null = typeof document === 'undefined' ? null : document.documentElement): MapTokens {
  const out = defaultMapTokens() as Record<string, unknown>;
  if (!el || typeof getComputedStyle !== 'function') return out as MapTokens;
  const cs = getComputedStyle(el), v = (name: string): string => cs.getPropertyValue(name).trim();
  for (const [k, [name, fallback]] of Object.entries(COLOURS)) out[k] = parseColour(v(name) || fallback, fallback);
  for (const [k, [name, fallback]] of Object.entries(TIMES)) out[k] = parseMs(v(name), fallback);
  out.fontSans = v('--vo-font-ui') || (out.fontSans as string);
  out.fontMono = v('--vo-font-mono') || (out.fontMono as string);
  const sat = parseFloat(v('--vo-map-disconnected-saturation'));
  if (Number.isFinite(sat)) out.saturation = sat;
  return out as MapTokens;
}
