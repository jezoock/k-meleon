// The default registry: the text types of the page. Every `<km-editor>` reads it, and `registerTextType()` writes to it.
// The core knows no text type (src/core/ imports no other layer), so this module, above the layers, gives it `plain`.
//
// The registry lives on `globalThis`, under a symbol of the global symbol registry, not in a module variable: the package
// is more than one bundle (`k-meleon`, the lazy loader, each standalone component), and a bundler may include several of
// them, each with its own copy of this module. `registerTextType()` from `k-meleon` must reach the editors of another
// bundle, so they all find the one registry of the page.

import { createTextTypeRegistry } from './core';
import type { TextType, TextTypeLoader, TextTypeName, TextTypeRegistry } from './core';
import { plain } from './types/plain';

// The suffix is the shape of the registry: a breaking change to the contract of `TextTypeRegistry` bumps it (v2…), so that
// two versions of the package on one page do not share a registry they read differently.
const REGISTRY_KEY = Symbol.for('k-meleon.text-type-registry.v1');

const METHODS = ['register', 'has', 'get', 'load', 'names'] as const;

/** The registry of the page, created with `plain` on first use. */
export const getDefaultRegistry = (): TextTypeRegistry => {
  const page = globalThis as { [REGISTRY_KEY]?: TextTypeRegistry };
  const found: unknown = page[REGISTRY_KEY];
  if (found !== undefined) {
    if (METHODS.every(method => typeof (found as Record<string, unknown>)[method] === 'function')) return found as TextTypeRegistry;
    // Something else took the key: not used, replaced by our own, and said once.
    console.warn(
      `k-meleon: the global registry of text types is not one (it lacks ${METHODS.filter(method => typeof (found as Record<string, unknown>)?.[method] !== 'function').join(', ')}): a new one replaces it.`,
    );
  }
  return (page[REGISTRY_KEY] = createTextTypeRegistry([plain]));
};

/**
 * Registers a text type in the registry of the page, as an object (`registerTextType(bbcode)`) or as a loader that runs
 * when an editor first uses it (`registerTextType('markdown', () => import('k-meleon/types/markdown'))`). Registering a
 * name again replaces it for the editors that use it from then on; `plain` is always there and cannot be replaced.
 */
export function registerTextType(type: TextType): void;
export function registerTextType(name: TextTypeName, loader: TextTypeLoader): void;
export function registerTextType(first: TextType | TextTypeName, loader?: TextTypeLoader): void {
  const registry = getDefaultRegistry();
  // Whatever the arguments, the registry checks them (a JavaScript caller does not get the overloads).
  if (typeof first === 'string') registry.register(first, loader as TextTypeLoader);
  else registry.register(first);
}
