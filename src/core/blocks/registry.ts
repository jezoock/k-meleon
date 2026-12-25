// The registry of block types, apart from the one of text types but built the same way (src/core/registry.ts,
// src/default-registry.ts). The page's registry lives on `globalThis` under a symbol of the global symbol registry: the
// package is more than one bundle (`k-meleon/blocks`, the components), and each may hold a copy of this module, which must
// all find the one registry of the page. `registerBlockType()` is the public way to add a type of the page to it
// (docs/adr/0010-custom-block-types.md): stricter than `register()`, and it tells the builders that are on the page.

import { BlockTypeDefinitionError, defineBlockType, isDefinedBlockType } from './define';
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

// Who is told of a type `registerBlockType()` added: the builders on the page, of whatever bundle, hence `globalThis`.
const LISTENERS_KEY = Symbol.for('k-meleon.block-type-listeners.v1');

const listeners = (): Set<(name: BlockTypeName) => void> => {
  const page = globalThis as { [LISTENERS_KEY]?: Set<(name: BlockTypeName) => void> };
  return (page[LISTENERS_KEY] ??= new Set());
};

/** Calls `listener` after each `registerBlockType()`; gives the function that stops it. Internal: for the builder. */
export const onBlockTypeRegistered = (listener: (name: BlockTypeName) => void): (() => void) => {
  listeners().add(listener);
  return () => void listeners().delete(listener);
};

/**
 * Registers a block type of your own in the registry of the page, which every `<km-block-builder>` and `renderBlocksToHtml()`
 * without a `registry` read. The definition is checked as `defineBlockType()` checks it, and more: the name has a namespace
 * (`acme/callout`; names without one are the blocks of k-meleon) and is not registered yet. Each refusal is a
 * `BlockTypeDefinitionError`. There is no lazy loader: reading a value needs its types. Builders on the page offer the type
 * at once, and one whose value was not changed reads its unknown blocks of that type again.
 */
export const registerBlockType = (type: BlockTypeSpec): void => {
  const checked = defineBlockType(type);
  const { name } = checked;
  const registry = getBlockTypeRegistry();
  const refuse = (message: string): never => {
    throw new BlockTypeDefinitionError(name, [{ path: 'name', message }]);
  };
  if (!name.includes('/'))
    refuse(
      `"${name}" has no namespace: names without one are for the blocks of k-meleon. Name it like "acme/${name}". To replace a base block on purpose, use getBlockTypeRegistry().register().`,
    );
  if (registry.has(name)) refuse(`"${name}" is registered already. Register a type once, or give this one another name.`);
  registry.register(checked);
  for (const listener of [...listeners()]) {
    try {
      listener(name);
    } catch (error) {
      // One builder that fails does not keep the others from hearing of it.
      console.warn('k-meleon: a listener of registerBlockType() threw', error);
    }
  }
};
