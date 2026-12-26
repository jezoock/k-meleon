// Whether the source of a regular expression compiles, for the checks of definitions (input rules, placeholder patterns). The new
// expression is used (`test()`): a minifier takes a bare `new RegExp()` for an expression without effects and removes it, which
// removed these checks from the bundles of 0.4.0, so that a pattern that does not compile was accepted there.

/** The message of the error a source and flags give, or `undefined` when they compile. */
export const regexpError = (source: string, flags = ''): string | undefined => {
  try {
    new RegExp(source, flags).test('');
    return undefined;
  } catch (error) {
    return (error as Error).message || 'invalid regular expression';
  }
};
