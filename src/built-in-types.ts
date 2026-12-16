// The built-in text types of the lazy build (the script-tag and CDN use, `k-meleon/loader`): registered as lazy loaders when
// the build starts (src/global.ts), so `<km-editor type="markdown">` works without a `registerTextType()` call
// (docs/adr/0005-packaging-and-entry-points.md, decided question 1). A loader costs nothing until an editor uses its type: the
// bundler cuts each dynamic import into a chunk, loaded then. The standalone custom elements (`k-meleon/components`) do not run
// this: the application registers what it uses, so that its bundler includes only that.
//
// Adding a type: one line in the list.

import type { TextTypeLoader, TextTypeName, TextTypeRegistry } from './core';

/** The built-in types but `plain` (always registered, by the registry itself): name and loader. */
export const BUILT_IN_TYPES: readonly (readonly [TextTypeName, TextTypeLoader])[] = [
  // ['markdown', () => import('./types/markdown')],
  // ['html', () => import('./types/html')],
  // ['rtf', () => import('./types/rtf')],
  // ['screenplay', () => import('./types/screenplay')],
  // ['code', () => import('./types/code')],
];

/**
 * Registers built-in types as lazy loaders. A name the application already registered is left alone, so what the
 * application chose wins whichever script ran first (one it registers later replaces the built-in one).
 */
export const registerBuiltInTypes = (registry: TextTypeRegistry, types: readonly (readonly [TextTypeName, TextTypeLoader])[] = BUILT_IN_TYPES): void => {
  for (const [name, loader] of types) {
    if (!registry.has(name)) registry.register(name, loader);
  }
};
