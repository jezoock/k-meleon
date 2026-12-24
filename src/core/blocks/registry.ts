// The registry of block types, apart from the one of text types but built the same way (src/core/registry.ts,
// src/default-registry.ts). The page's registry lives on `globalThis` under a symbol of the global symbol registry: the
// package is more than one bundle (`k-meleon/blocks`, the components), and each may hold a copy of this module, which must
// all find the one registry of the page. KM-34 makes `registerBlockType()` public over it.

import { defineBlockType, isDefinedBlockType } from './define';
import type { BlockType, BlockTypeName, BlockTypeRegistry, BlockTypeSpec } from './types';

/**
 * Creates a registry of block types, with built-in ones that are always there and cannot be replaced. A type given as an
 * object that `defineBlockType()` did not make is checked as it checks one; a type is kept frozen.
 */
export const createBlockTypeRegistry = (builtIns: readonly BlockTypeSpec[] = []): BlockTypeRegistry => {
  // A Map, not an object: a name such as `constructor` is not a type.
  const types = new Map<BlockTypeName, BlockType>();
  const check = (type: BlockTypeSpec): BlockType => {
    if (typeof type !== 'object' || type === null) throw new TypeError('A block type is an object: use defineBlockType().');
    return isDefinedBlockType(type) ? type : defineBlockType(type);
  };
  for (const type of builtIns) {
    const checked = check(type);
    types.set(checked.name, checked);
  }
  const reserved = new Set(types.keys());
  return {
    register(type) {
      const checked = check(type);
      if (reserved.has(checked.name)) throw new Error(`The block type "${checked.name}" is built in and cannot be replaced.`);
      types.set(checked.name, checked);
    },
    has: name => types.has(name),
    get: name => types.get(name),
    names: () => [...types.keys()],
  };
};

// The suffix is the shape of the registry: a breaking change to `BlockTypeRegistry` bumps it (v2…), so that two versions of
// the package on one page do not share a registry they read differently.
const REGISTRY_KEY = Symbol.for('k-meleon.block-type-registry.v1');
const METHODS = ['register', 'has', 'get', 'names'] as const;

/** The registry of block types of the page, created empty on first use. */
export const getBlockTypeRegistry = (): BlockTypeRegistry => {
  const page = globalThis as { [REGISTRY_KEY]?: BlockTypeRegistry };
  const found: unknown = page[REGISTRY_KEY];
  if (found !== undefined) {
    if (typeof found === 'object' && found !== null && METHODS.every(method => typeof (found as Record<string, unknown>)[method] === 'function')) return found as BlockTypeRegistry;
    // Something else took the key: not used, replaced by our own, and said once.
    console.warn('k-meleon: the global registry of block types is not one: a new one replaces it.');
  }
  return (page[REGISTRY_KEY] = createBlockTypeRegistry());
};
