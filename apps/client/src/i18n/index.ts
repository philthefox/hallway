/**
 * The office in two languages, without a library: a catalogue per language (en.ts, de.ts), `t()` to
 * say a sentence, and the formats of `Intl` for numbers, lists, dates and times. Nothing here
 * touches the page, so it runs in a test and in the browser tests. The page side is in `start.ts`.
 */
import { de } from './de.ts';
import { en, type Message, type MessageKey, type Plural } from './en.ts';

export type Lang = 'de' | 'en';
export type { MessageKey };
export const LANGS: readonly Lang[] = ['de', 'en'];
export const CATALOGUES: Record<Lang, Record<MessageKey, Message>> = { de, en };

/** The parameters a sentence names, read from the English catalogue: `t()` does not compile without them. */
type Names<S extends string> = S extends `${string}{${infer P}}${infer R}` ? P | Names<R> : never;
type ParamNames<M> = M extends string ? Names<M> : M extends { other: infer O extends string } ? Names<O> | 'count' : never;
export type Params<K extends MessageKey> = { [P in ParamNames<(typeof en)[K]>]: string | number };
type Args<K extends MessageKey> = [ParamNames<(typeof en)[K]>] extends [never] ? [] : [params: Params<K>];

/** German for every language tag that starts with "de", English for everything else. */
export const langOf = (tag: string | null | undefined): Lang => (/^de\b/i.test(String(tag ?? '').trim()) ? 'de' : 'en');

/**
 * Which language the office speaks: what the person chose in the settings, else the language of
 * Teams when the office runs there, else the language of the browser.
 */
export function pickLanguage(from: { chosen?: string | null; teams?: string | null; browser?: string | null }): Lang {
  if (from.chosen === 'de' || from.chosen === 'en') return from.chosen;
  return langOf(from.teams || from.browser);
}

// ---- the language in use -----------------------------------------------------------------------

let lang: Lang = 'en';
/** The full tag for `Intl`: the browser's own when it is of the language in use ("en-GB" keeps its 24 hours), else a default. */
let locale = 'en-US';
const listeners = new Set<() => void>();
const formats = new Map<string, unknown>();

export const language = (): Lang => lang;
export const localeTag = (): string => locale;
export function onLanguage(fn: () => void): () => void { listeners.add(fn); return () => listeners.delete(fn); }

export function setLanguage(next: Lang, tags: readonly string[] = []): void {
  const tag = tags.find(x => langOf(x) === next && /^(de|en)\b/i.test(x)) ?? (next === 'de' ? 'de-DE' : 'en-US');
  if (next === lang && tag === locale) return;
  lang = next; locale = tag;
  formats.clear();
  for (const fn of [...listeners]) fn();
}

function cached<T>(key: string, make: () => T): T {
  let f = formats.get(key) as T | undefined;
  if (!f) { f = make(); formats.set(key, f); }
  return f;
}

// ---- sentences ---------------------------------------------------------------------------------

const PARAM = /\{(\w+)\}/g;

/** The parameters a message names, over all of its forms. */
export function paramsOf(m: Message): string[] {
  const texts = typeof m === 'string' ? [m] : Object.values(m);
  const names = new Set<string>(typeof m === 'string' ? [] : ['count']);
  for (const text of texts) for (const hit of text.matchAll(PARAM)) names.add(hit[1]);
  return [...names].sort();
}

/** The forms a language tells apart for whole numbers ("one", "other"; more in other languages). */
export function pluralForms(l: Lang): string[] {
  return new Intl.PluralRules(l).resolvedOptions().pluralCategories;
}

export function formatNumber(n: number): string {
  return cached('number', () => new Intl.NumberFormat(locale)).format(n);
}

/** A sentence in a given language. `t()` is this for the language in use. */
export function translate<K extends MessageKey>(l: Lang, key: K, params?: Record<string, string | number>): string {
  const m: Message | undefined = CATALOGUES[l][key] ?? CATALOGUES.en[key];
  // A key that is in no catalogue is a mistake of the page, never something to show a sentence for.
  if (m === undefined) return key;
  let text: string;
  if (typeof m === 'string') text = m;
  else {
    const form = new Intl.PluralRules(l).select(Number(params?.count ?? 0)) as keyof Plural;
    text = m[form] ?? m.other;
  }
  if (!params) return text;
  const number = l === lang ? formatNumber : (n: number) => new Intl.NumberFormat(l).format(n);
  return text.replace(PARAM, (whole, name: string) => {
    const v = params[name];
    return v === undefined ? whole : typeof v === 'number' ? number(v) : v;
  });
}

export function t<K extends MessageKey>(key: K, ...args: Args<K>): string {
  return translate(lang, key, args[0] as Record<string, string | number> | undefined);
}

/** Whether a text is a key of the catalogue: for keys that are put together, as for a status. */
export const isKey = (key: string): key is MessageKey => Object.prototype.hasOwnProperty.call(en, key);

// ---- names, dates and times --------------------------------------------------------------------

/** "Anna, Bo and Cy" / "Anna, Bo und Cy". */
export function formatList(items: readonly string[]): string {
  return cached('list', () => new Intl.ListFormat(locale, { style: 'long', type: 'conjunction' })).format(items);
}

/** The time of day. German always counts 24 hours, English as the person's region does. */
export function formatTime(date: Date | number | string): string {
  const f = cached('time', () => new Intl.DateTimeFormat(locale, lang === 'de' ? { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' } : { hour: 'numeric', minute: '2-digit' }));
  return f.format(new Date(date));
}

/** A day and a time of day, short: "22 Dec 2026, 14:05" / "22.12.2026, 14:05". For lists of what happened when. */
export function formatDateTime(date: Date | number | string): string {
  const f = cached('datetime', () => new Intl.DateTimeFormat(locale, lang === 'de'
    ? { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }
    : { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }));
  return f.format(new Date(date));
}

/** "22 December 2026" / "22. Dezember 2026". */
export function formatDate(date: Date | number | string): string {
  return cached('date', () => new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', year: 'numeric' })).format(new Date(date));
}

/**
 * A day in a heading: "Saturday, December 26" / "Samstag, 26. Dezember", with the year only when it
 * is not this one. `short` names the weekday short ("Sun, December 27" / "So., 27. Dezember"), for a row that has less room.
 */
export function formatDayLong(date: Date | number | string, short = false): string {
  const d = new Date(date);
  const other = d.getFullYear() !== new Date().getFullYear();
  return cached(`daylong${short ? '-s' : ''}${other ? '-y' : ''}`, () => new Intl.DateTimeFormat(locale, { weekday: short ? 'short' : 'long', day: 'numeric', month: 'long', ...(other ? { year: 'numeric' as const } : {}) })).format(d);
}

/** "Tuesday" / "Dienstag". */
export function formatWeekday(date: Date | number | string): string {
  return cached('weekday', () => new Intl.DateTimeFormat(locale, { weekday: 'long' })).format(new Date(date));
}

/** Compares two names the way the language in use sorts them. */
export function compareNames(a: string, b: string): number {
  return cached('collator', () => new Intl.Collator(locale, { sensitivity: 'base', numeric: true })).compare(a, b);
}

/** `t()` for a key that is only known when the page runs, as the label of a status. No check of the parameters. */
export const say = (key: MessageKey, params?: Record<string, string | number>): string => translate(lang, key, params);
