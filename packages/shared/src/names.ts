/**
 * The name a member chooses for themselves (`POST /api/me/name`): the rules the server keeps and
 * the page checks before it asks, so that both say the same.
 */

/** At most this many characters (code points, so an emoji counts once). */
export const NAME_MAX = 40;

/**
 * Control characters, and the invisible ones that change how text around them is shown: the marks
 * that turn the direction of writing (a name that reads differently than it is written), zero-width
 * spaces and joiners on their own, the soft hyphen, the byte order mark. `\p{Cf}` is all of those.
 */
const HIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;

/** The same, but the zero-width joiner may stay: it holds emoji of several parts together (a family, a flag). */
const HIDDEN_IN_TEXT = /[\p{Cc}\p{Zl}\p{Zp}]|(?!\u200d)\p{Cf}/gu;

/**
 * A line of text a member types for others to read (the status text): control and invisible characters taken out (the
 * marks that turn the direction of writing among them), NFC, runs of spaces made one, cut to `max` code points, so that an
 * emoji is never cut in half by its surrogates.
 */
export function cleanLine(input: string, max: number): string {
  const text = input.slice(0, max * 8).replace(/\s+/gu, ' ').replace(HIDDEN_IN_TEXT, '').normalize('NFC').trim();
  return [...text].slice(0, max).join('').trim();
}

/**
 * The name as it is kept: NFC, spaces at both ends gone and runs of spaces inside made one. Null
 * when it is not one: empty, longer than NAME_MAX, or holding a control or invisible character
 * (a line break among them).
 */
export function cleanName(input: unknown): string | null {
  if (typeof input !== 'string' || input.length > NAME_MAX * 8) return null;
  if (HIDDEN.test(input)) return null;
  const name = input.normalize('NFC').replace(/\s+/gu, ' ').trim();
  if (!name || [...name].length > NAME_MAX) return null;
  return name;
}

/**
 * Letters of other scripts that look like Latin ones, as the Latin letter they pass for: Cyrillic
 * and Greek capitals and small letters, and the dotless i. A small part of Unicode's confusables
 * (UTS #39), enough that a name cannot pose as another by swapping "а" (Cyrillic) for "a".
 */
const LOOKALIKES: Record<string, string> = {
  // Cyrillic capitals and small letters.
  'А': 'a', 'В': 'b', 'Е': 'e', 'Ё': 'e', 'К': 'k', 'М': 'm', 'Н': 'h', 'О': 'o', 'Р': 'p', 'С': 'c', 'Т': 't', 'Х': 'x', 'У': 'y', 'І': 'i', 'Ј': 'j', 'Ѕ': 's', 'Ԁ': 'd', 'Ԛ': 'q', 'Ԝ': 'w',
  'а': 'a', 'е': 'e', 'ё': 'e', 'о': 'o', 'р': 'p', 'с': 'c', 'у': 'y', 'х': 'x', 'і': 'i', 'ј': 'j', 'ѕ': 's', 'ԁ': 'd', 'һ': 'h', 'ӏ': 'l', 'ԛ': 'q', 'ԝ': 'w', 'ү': 'y', 'к': 'k', 'м': 'm', 'н': 'h', 'т': 't', 'в': 'b',
  // Greek capitals and small letters.
  'Α': 'a', 'Β': 'b', 'Ε': 'e', 'Ζ': 'z', 'Η': 'h', 'Ι': 'i', 'Κ': 'k', 'Μ': 'm', 'Ν': 'n', 'Ο': 'o', 'Ρ': 'p', 'Τ': 't', 'Υ': 'y', 'Χ': 'x',
  'α': 'a', 'ο': 'o', 'ν': 'v', 'ι': 'i', 'κ': 'k', 'ρ': 'p', 'τ': 't', 'υ': 'u', 'χ': 'x', 'ε': 'e',
  // Latin letters that pass for others.
  'ı': 'i', 'ɩ': 'i', 'ℓ': 'l',
};

/**
 * What a name looks like to a reader, for comparing: compatibility forms folded (NFKC: full-width
 * and styled letters become plain ones), lookalike letters of other scripts as the Latin ones they
 * pass for, case and runs of spaces ignored.
 */
export function nameSkeleton(s: string): string {
  const swap = (t: string) => [...t].map(c => LOOKALIKES[c] ?? c).join('');
  return swap(swap(s.normalize('NFKC')).toLocaleLowerCase('de')).replace(/\s+/gu, ' ').trim();
}

/** Whether two names are the same to a reader: the same letters, whatever the case and the spaces, and whatever lookalike letters stand in for them. */
export function sameName(a: string, b: string): boolean {
  return nameSkeleton(a) === nameSkeleton(b);
}
