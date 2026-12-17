// Trimming without regular expressions: `/[ \t]+$/` tries every start of a run of spaces in the middle of a text and scans to
// its end each time, which is quadratic. These loops are linear.

/** The characters that are spaces of a line (not line ends). */
export const SPACES = ' \t';
/** Spaces and line ends. */
export const BLANKS = ' \t\n';

/** The text without the characters of `set` at its end. */
export const trimEnd = (text: string, set: string = SPACES): string => {
  let end = text.length;
  while (end > 0 && set.includes(text[end - 1])) end--;
  return end === text.length ? text : text.slice(0, end);
};

/** The text without the characters of `set` at its start. */
export const trimStart = (text: string, set: string = SPACES): string => {
  let start = 0;
  while (start < text.length && set.includes(text[start])) start++;
  return start === 0 ? text : text.slice(start);
};

/** The number of Unicode whitespace characters (`\s`) at the end of a text, in UTF-16 units. */
export const trailingWhitespace = (text: string): number => {
  let end = text.length;
  while (end > 0 && /\s/u.test(text[end - 1])) end--;
  return text.length - end;
};

/** The number of Unicode whitespace characters (`\s`) at the start of a text, in UTF-16 units. */
export const leadingWhitespace = (text: string): number => {
  let start = 0;
  while (start < text.length && /\s/u.test(text[start])) start++;
  return start;
};

/**
 * The closing run of a character at the end of a line (`## Title ##`), as the offsets of the run and the text it follows: the
 * run must be the start of the line or follow a space or tab; spaces after it are allowed. `null` when there is none.
 */
export const closingRun = (line: string, char: string): { runStart: number; runEnd: number; before: number } | null => {
  const runEnd = trimEnd(line).length;
  let runStart = runEnd;
  while (runStart > 0 && line[runStart - 1] === char) runStart--;
  if (runStart === runEnd) return null;
  if (runStart > 0 && !SPACES.includes(line[runStart - 1])) return null;
  let before = runStart;
  while (before > 0 && SPACES.includes(line[before - 1])) before--;
  return { runStart, runEnd, before };
};
