// Text as a filter compares it: small letters without accents (`Élé` → `ele`), so that what a person types finds a label
// whatever its case and accents. Shared by the "/" menu of the block builder and the autocompletion (k-meleon/autocomplete),
// which also mark where a label holds what was typed: ranges of the label itself, not of its folded copy, whose length differs
// (a decomposed accent is a character of its own, and goes).

/** A text as a filter compares it: small letters, without accents (combining marks). */
export const fold = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** The start of a word: the start of the text, or after a character that is no letter, digit or mark. */
const WORD_START = /[^\p{L}\p{N}\p{M}]/u;

/**
 * Where a label holds a query, compared folded: `[start, end]` in the code units of `label` (as `slice()`), the first match
 * that starts a word, else the first match; none for an empty query or no match. A match ends after the accents of its last
 * letter. Linear in the length of the label (the search is `indexOf()`, which is linear in practice for short labels).
 */
export const foldedMatch = (label: string, query: string): [number, number] | undefined => {
  const wanted = fold(query);
  if (!wanted) return undefined;
  // The folded label, and for each of its code units the offset in `label` of the character it comes from.
  let folded = '';
  const origins: number[] = [];
  let offset = 0;
  for (const char of label) {
    const part = fold(char);
    for (let i = 0; i < part.length; i++) origins.push(offset);
    folded += part;
    offset += char.length;
  }
  origins.push(label.length);
  const startsWord = (at: number) => at === 0 || WORD_START.test(label.slice(origins[at] - 1, origins[at]) || ' ');
  let found = folded.indexOf(wanted);
  let first = found;
  while (found >= 0 && !startsWord(found)) found = folded.indexOf(wanted, found + 1);
  if (found >= 0) first = found;
  if (first < 0) return undefined;
  const start = origins[first];
  // After the last folded unit of the match: the start of the next character, past the marks that fold to nothing.
  let end = origins[first + wanted.length];
  while (end < label.length && !fold(label[end])) end++;
  return [start, Math.max(end, start + 1)];
};
