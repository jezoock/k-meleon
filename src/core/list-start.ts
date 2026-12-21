/** The largest number a list may start at: nine digits, as in CommonMark (a longer one is not a list marker). */
export const MAX_LIST_START = 999999999;

/** The number an ordered list starts at: an integer from 0 to 999999999, whatever was read, pasted or typed (anything else is 1). */
export const listStart = (value: unknown): number => {
  const number = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
  if (!Number.isFinite(number)) return 1;
  return Math.min(MAX_LIST_START, Math.max(0, Math.trunc(number)));
};
