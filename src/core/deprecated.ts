// The warning of a deprecated API that the run time can see being used (docs/adr/0013-public-api-for-1.0.md, item 18):
// once per name for the page, on the console. Internal: no entry point exports it. An API that cannot be seen at run time (a
// type, a class, a custom property) has its `@deprecated` tag and the docs only.
//
// The names already warned of are on `globalThis`, under a symbol of the global symbol registry, as the text types are
// (src/default-registry.ts): the package is more than one bundle, and several may be on one page, each with its own copy of
// this module, which all warn once together.

// The suffix is the shape of the value: a Set of names.
const WARNED_KEY = Symbol.for('k-meleon.deprecation-warnings.v1');

type Page = { [WARNED_KEY]?: Set<string> };

/** Warns, the first time for a name on this page, that it is deprecated, with what to do instead. */
export const deprecated = (name: string, replacement: string): void => {
  const page = globalThis as Page;
  const warned = (page[WARNED_KEY] ??= new Set());
  if (warned.has(name)) return;
  warned.add(name);
  console.warn(`k-meleon: ${name} is deprecated and is removed in 1.0.0: ${replacement}.`);
};

/** Forgets what was warned of, for the tests. */
export const resetDeprecationWarnings = (): void => (globalThis as Page)[WARNED_KEY]?.clear();
