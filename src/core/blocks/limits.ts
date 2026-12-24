// The names and the bounds of the block model (docs/adr/0007-block-model.md).

/** A block type name: kebab-case, with an optional namespace (`paragraph`, `acme/pricing-table`). */
export const BLOCK_TYPE_NAME = /^(?:[a-z][a-z0-9]*(?:-[a-z0-9]+)*\/)?[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

/** The longest name of a block type. */
export const BLOCK_TYPE_NAME_MAX = 128;

/** In `parents`, the top level of a tree; no block type has this name. */
export const ROOT = 'root';

/** The key of the text type of a text block in the attributes of its delimiter; no attribute has this name. */
export const TEXT_TYPE_KEY = 'textType';

/** Keys never copied from untrusted input. */
export const FORBIDDEN_KEYS: readonly string[] = ['__proto__', 'constructor', 'prototype'];

/** How deep blocks nest, as RTF groups do: deeper blocks are text (in a value) or dropped (in JSON). */
export const MAX_DEPTH = 1024;

/** How many blocks a tree holds. */
export const MAX_BLOCKS = 100_000;

/** How long the JSON of the attributes of one block is, in characters. */
export const MAX_ATTRS_LENGTH = 65_536;

/** How deep the value of a `json` attribute nests. */
export const MAX_JSON_DEPTH = 64;

/** Whether a name is one of a block type. */
export const isBlockTypeName = (name: unknown): name is string => typeof name === 'string' && name.length <= BLOCK_TYPE_NAME_MAX && name !== ROOT && BLOCK_TYPE_NAME.test(name);

/** Whether an object has a property of its own (not inherited, not a getter run). */
export const hasOwn = (object: object, key: string): boolean => Object.prototype.hasOwnProperty.call(object, key);

/** Whether a value is a plain object: from a JSON text or a literal, not an array, a class instance or `null`. */
export const isPlainObject = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value) as unknown;
  return prototype === Object.prototype || prototype === null;
};
