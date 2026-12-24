// Blocks and trees: runtime ids, making blocks of a type, the rules of placement, and finding blocks. Blocks are frozen
// plain objects; a change makes new objects on the path to it and shares the rest (operations.ts).

import type { JsonValue } from '../document';
import { blockAttrProblem, defaultAttrs, frozenJson, textTypeProblem } from './attrs';
import { MAX_ATTRS_LENGTH, MAX_BLOCKS, MAX_DEPTH, ROOT, hasOwn, isPlainObject } from './limits';
import type {
  Block,
  BlockAttrs,
  BlockError,
  BlockErrorCode,
  BlockInit,
  BlockPosition,
  BlockResult,
  BlockTree,
  BlockType,
  BlockTypeRegistry,
  ContainerBlock,
  LeafBlock,
  OpaqueBlock,
  TextBlock,
} from './types';

// Ids: a counter after a prefix drawn once per copy of this module, so that two bundles of the package on a page (each
// with its copy) do not give the same ids.
const PREFIX = `b${Math.random().toString(36).slice(2, 8)}`;
let counter = 0;

/** A new runtime id: unique on the page. */
export const newBlockId = (): string => `${PREFIX}-${(++counter).toString(36)}`;

export const error = (code: BlockErrorCode, message: string): BlockError => ({ code, message });

/** An empty tree. */
export const emptyTree = (): BlockTree => Object.freeze({ blocks: Object.freeze([]) as readonly Block[] });

/** A tree of these blocks. */
export const treeOf = (blocks: readonly Block[]): BlockTree => Object.freeze({ blocks: Object.isFrozen(blocks) ? blocks : Object.freeze([...blocks]) });

/** The blocks this module made: frozen, with frozen attributes and children. */
const made = new WeakSet<object>();
const own = <B extends Block>(block: B): B => {
  made.add(block);
  return Object.freeze(block);
};

export const textBlock = (id: string, type: string, attrs: BlockAttrs, textType: string, value: string): TextBlock => own({ id, type, kind: 'text', attrs, textType, value });
export const containerBlock = (id: string, type: string, attrs: BlockAttrs, children: readonly Block[]): ContainerBlock =>
  own({ id, type, kind: 'container', attrs, children: Object.isFrozen(children) ? children : Object.freeze([...children]) });
export const leafBlock = (id: string, type: string, attrs: BlockAttrs): LeafBlock => own({ id, type, kind: 'leaf', attrs });
export const opaqueBlock = (id: string, type: string, source: string): OpaqueBlock => own({ id, type, kind: 'opaque', source });

/**
 * A block made by this module, as it is, or a frozen copy of one made elsewhere (checked by `blockProblem()` first), so that
 * a tree never holds an object its caller can still change.
 */
export const adopt = (block: Block): Block => {
  if (made.has(block)) return block;
  const attrs = (): BlockAttrs => frozenJson(block.kind === 'opaque' ? {} : { ...block.attrs }) as BlockAttrs;
  switch (block.kind) {
    case 'text':
      return textBlock(block.id, block.type, attrs(), block.textType, block.value);
    case 'container':
      return containerBlock(block.id, block.type, attrs(), Object.freeze(block.children.map(adopt)));
    case 'leaf':
      return leafBlock(block.id, block.type, attrs());
    default:
      return opaqueBlock(block.id, block.type, block.source);
  }
};

/** The kind of the blocks of a type. */
export const kindOf = (type: BlockType): 'text' | 'container' | 'leaf' => (type.text ? 'text' : type.container ? 'container' : 'leaf');

/** The groups of a type: `content` by default. */
const groupsOf = (type: BlockType): readonly string[] => type.groups ?? ['content'];

/**
 * Whether a block of a type may be in a parent: a container type, or the top level (`null`). The container's `types` or
 * `groups` must take it, and its `parents`, when it has them, must name the container (`root` for the top level).
 */
export const admits = (parent: BlockType | null, child: BlockType): boolean => {
  if (!parent) return !child.parents || child.parents.includes(ROOT);
  const container = parent.container;
  if (!container) return false;
  const taken = !!container.types?.includes(child.name) || !!container.groups?.some(group => groupsOf(child).includes(group));
  return taken && (!child.parents || child.parents.includes(parent.name));
};

/** The children of a parent: a block, or the top level of a tree. */
export const childrenOf = (parent: BlockTree | Block): readonly Block[] | undefined =>
  'blocks' in parent ? parent.blocks : parent.kind === 'container' ? parent.children : undefined;

/** The path of a block, as indices from the top level; `undefined` when the tree has no block of that id. */
export const pathOf = (tree: BlockTree, id: string): number[] | undefined => {
  const stack: [readonly Block[], number[]][] = [[tree.blocks, []]];
  while (stack.length) {
    const [blocks, path] = stack.pop() as [readonly Block[], number[]];
    for (let i = 0; i < blocks.length; i++) {
      const block = blocks[i];
      if (block.id === id) return [...path, i];
      if (block.kind === 'container' && block.children.length) stack.push([block.children, [...path, i]]);
    }
  }
  return undefined;
};

/** The block at a path; `undefined` when there is none. */
export const blockAt = (tree: BlockTree, path: readonly number[]): Block | undefined => {
  let blocks: readonly Block[] | undefined = tree.blocks;
  let block: Block | undefined;
  for (const index of path) {
    block = blocks?.[index];
    if (!block) return undefined;
    blocks = block.kind === 'container' ? block.children : undefined;
  }
  return block;
};

/** The block of an id; `undefined` when there is none. */
export const findBlock = (tree: BlockTree, id: string): Block | undefined => {
  const path = pathOf(tree, id);
  return path && blockAt(tree, path);
};

/**
 * The position a path of indices names: its last index in the container that the rest names (`[2, 0, 1]`: index 1 in the
 * block at `[2, 0]`), or at the top level for one index. `undefined` when the rest names no container.
 */
export const positionAt = (tree: BlockTree, path: readonly number[]): BlockPosition | undefined => {
  if (!path.length || !path.every(index => Number.isInteger(index) && index >= 0)) return undefined;
  if (path.length === 1) return { parent: null, index: path[0] };
  const parent = blockAt(tree, path.slice(0, -1));
  return parent?.kind === 'container' ? { parent: parent.id, index: path[path.length - 1] } : undefined;
};

/** Calls `visit` on every block of a list and what they hold, in document order, with its depth (1 at the top). */
export const walkBlocks = (blocks: readonly Block[], visit: (block: Block, depth: number) => void): void => {
  const stack: [Block, number][] = [];
  for (let i = blocks.length - 1; i >= 0; i--) stack.push([blocks[i], 1]);
  while (stack.length) {
    const [block, depth] = stack.pop() as [Block, number];
    visit(block, depth);
    if (block.kind === 'container') for (let i = block.children.length - 1; i >= 0; i--) stack.push([block.children[i], depth + 1]);
  }
};

/** How many levels a block spans: 1 for a block without children. */
export const heightOf = (block: Block): number => {
  let height = 0;
  walkBlocks([block], (_, depth) => (height = Math.max(height, depth)));
  return height;
};

/** A copy of a block with new ids, for it and what it holds. */
export const withNewIds = (block: Block): Block => {
  switch (block.kind) {
    case 'text':
      return textBlock(newBlockId(), block.type, block.attrs, block.textType, block.value);
    case 'container':
      return containerBlock(newBlockId(), block.type, block.attrs, block.children.map(withNewIds));
    case 'leaf':
      return leafBlock(newBlockId(), block.type, block.attrs);
    default:
      return opaqueBlock(newBlockId(), block.type, block.source);
  }
};

/** Whether an opaque block stays one, read again in a parent at a depth: given by the string format (format.ts), which reads it. */
export type StaysOpaque = (block: OpaqueBlock, parent: BlockType | null, depth: number) => boolean;

/** Why the attributes of a block are not those of its type (every attribute declared, each value allowed), or `undefined`. */
const attrsProblem = (type: BlockType, attrs: unknown): string | undefined => {
  if (!isPlainObject(attrs)) return 'has no attributes object';
  const specs = type.attrs ?? {};
  for (const key of Object.keys(attrs)) if (!hasOwn(specs, key)) return `has the attribute "${key}", which "${type.name}" does not declare`;
  for (const [name, spec] of Object.entries(specs)) {
    const problem = blockAttrProblem(spec, attrs[name]);
    if (problem) return `has the attribute "${name}" that ${problem}`;
  }
  return JSON.stringify(attrs).length > MAX_ATTRS_LENGTH ? `has attributes longer than ${MAX_ATTRS_LENGTH} characters of JSON` : undefined;
};

/**
 * Why a block, given to an operation, is not one that may be in a parent of a tree: its shape, its type and kind, its
 * attributes and text type, the placement of it and of what it holds, its ids (not among `ids`, which it adds its own to),
 * its depth from `depth`. `undefined` for a good one. The bounds of the children of its containers are not checked: a block
 * read out of bounds can be put back.
 */
export const blockProblem = (
  registry: BlockTypeRegistry,
  block: unknown,
  parent: BlockType | null,
  depth: number,
  ids: Set<string>,
  staysOpaque: StaysOpaque,
): BlockError | undefined => {
  const stack: [unknown, BlockType | null, number][] = [[block, parent, depth]];
  while (stack.length) {
    const [item, container, level] = stack.pop() as [unknown, BlockType | null, number];
    if (!isPlainObject(item) || typeof item.id !== 'string' || !item.id || typeof item.type !== 'string')
      return error('bad-block', 'A block is an object with an `id`, a `type` and a `kind`: make it with createBlock().');
    if (ids.has(item.id)) return error('duplicate-id', `The id "${item.id}" is already in the tree. Copy the block with new ids (duplicate).`);
    ids.add(item.id);
    if (ids.size > MAX_BLOCKS) return error('too-large', `A tree holds at most ${MAX_BLOCKS} blocks.`);
    if (level > MAX_DEPTH) return error('too-deep', `Blocks nest at most ${MAX_DEPTH} levels deep.`);
    if (item.kind === 'opaque') {
      if (typeof item.source !== 'string') return error('bad-block', `The opaque block "${item.id}" has no source.`);
      if (!staysOpaque(item as unknown as OpaqueBlock, container, level))
        return error('opaque', `The block "${item.id}" (${item.type}) cannot be edited, and would not read the same here: it can move within its container only.`);
      continue;
    }
    const type = registry.get(item.type);
    if (!type) return error('bad-block', `The block type "${item.type}" is not registered.`);
    if (item.kind !== kindOf(type)) return error('bad-block', `A block of the type "${type.name}" is of the kind "${kindOf(type)}", not ${JSON.stringify(item.kind)}.`);
    if (!admits(container, type)) return error('not-allowed', `A block "${type.name}" cannot be ${container ? `in a block "${container.name}"` : 'at the top level'}.`);
    const problem = attrsProblem(type, item.attrs);
    if (problem) return error('bad-block', `The block "${item.id}" (${type.name}) ${problem}.`);
    if (item.kind === 'text') {
      const textProblem = textTypeProblem(type, item.textType);
      if (textProblem) return error('bad-block', `The text type ${JSON.stringify(item.textType)} of the block "${item.id}" ${textProblem}.`);
      if (typeof item.value !== 'string') return error('bad-block', `The text block "${item.id}" has no string value.`);
    }
    if (item.kind === 'container') {
      if (!Array.isArray(item.children)) return error('bad-block', `The container "${item.id}" has no children list.`);
      for (let i = item.children.length - 1; i >= 0; i--) stack.push([item.children[i], type, level + 1]);
    }
  }
  return undefined;
};

/** The ids of a tree. */
export const idsOf = (blocks: readonly Block[]): Set<string> => {
  const ids = new Set<string>();
  walkBlocks(blocks, block => ids.add(block.id));
  return ids;
};

/**
 * Makes a block of a type, with its defaults and what `init` gives, checked: attributes the type declares, with values
 * it allows (every required one), a text type it allows, children it takes (its first child type `min` times, when no
 * children are given and it needs some). Each block gets a new id. `{ ok: false, error }` when that cannot be.
 */
export const createBlock = (registry: BlockTypeRegistry, name: string, init: BlockInit = {}, staysOpaque: StaysOpaque = () => false): BlockResult => {
  const type = registry.get(name);
  if (!type) return { ok: false, error: error('bad-block', `The block type "${name}" is not registered.`) };
  const attrs = defaultAttrs(type);
  for (const [key, value] of Object.entries(init.attrs ?? {})) {
    const spec = type.attrs?.[key];
    if (!spec || !hasOwn(type.attrs ?? {}, key)) return { ok: false, error: error('bad-block', `"${key}" is not an attribute of "${name}".`) };
    const problem = blockAttrProblem(spec, value);
    if (problem) return { ok: false, error: error('bad-block', `The attribute "${key}" of "${name}" ${problem}.`) };
    attrs[key] = frozenJson(value as JsonValue);
  }
  const missing = Object.keys(type.attrs ?? {}).find(key => !hasOwn(attrs, key));
  if (missing) return { ok: false, error: error('bad-block', `The attribute "${missing}" of "${name}" is required.`) };
  if (JSON.stringify(attrs).length > MAX_ATTRS_LENGTH)
    return { ok: false, error: error('too-large', `The attributes of "${name}" are longer than ${MAX_ATTRS_LENGTH} characters of JSON.`) };
  const frozen = Object.freeze(attrs);
  const kind = kindOf(type);
  if (kind !== 'text' && (init.textType !== undefined || init.value !== undefined))
    return { ok: false, error: error('not-text', `"${name}" is not a text block: it has no text.`) };
  if (kind !== 'container' && init.children !== undefined) return { ok: false, error: error('bad-block', `"${name}" is not a container: it has no children.`) };
  if (type.text) {
    const textType = init.textType ?? type.text.defaultType;
    const problem = textTypeProblem(type, textType);
    if (problem) return { ok: false, error: error('bad-block', `The text type ${JSON.stringify(textType)} ${problem}.`) };
    if (init.value !== undefined && typeof init.value !== 'string') return { ok: false, error: error('bad-block', 'The value of a text block is a string.') };
    return { ok: true, block: textBlock(newBlockId(), name, frozen, textType, init.value ?? '') };
  }
  if (type.container) {
    const { min = 0, max = Infinity } = type.container;
    let children = init.children;
    if (children === undefined) {
      const filled: Block[] = [];
      const first = type.container.types?.find(child => registry.get(child) && admits(type, registry.get(child) as BlockType));
      for (let i = 0; i < min && first; i++) {
        const child = createBlock(registry, first, {}, staysOpaque);
        if (!child.ok) return child;
        filled.push(child.block);
      }
      children = filled;
    }
    if (!Array.isArray(children)) return { ok: false, error: error('bad-block', 'The children of a container are a list.') };
    if (children.length < min) return { ok: false, error: error('too-few', `A block "${name}" holds at least ${min} blocks.`) };
    if (children.length > max) return { ok: false, error: error('too-many', `A block "${name}" holds at most ${max} blocks.`) };
    const ids = new Set<string>();
    for (const child of children) {
      const problem = blockProblem(registry, child, type, 2, ids, staysOpaque);
      if (problem) return { ok: false, error: problem };
    }
    return { ok: true, block: containerBlock(newBlockId(), name, frozen, children.map(adopt)) };
  }
  return { ok: true, block: leafBlock(newBlockId(), name, frozen) };
};
