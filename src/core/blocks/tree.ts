// Blocks and trees: runtime ids, making blocks of a type, the rules of placement, and finding blocks. Blocks are frozen
// plain objects; a change makes new objects on the path to it and shares the rest (operations.ts).

import type { JsonValue } from '../document';
import { attrsLength, blockAttrProblem, defaultAttrs, frozenJson, textTypeProblem } from './attrs';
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
export const emptyTree = (): BlockTree => treeOf([]);

/** The blocks this module made: frozen, with frozen attributes and children. And the trees it made of them only. */
const made = new WeakSet<object>();

/** A tree of blocks this module made. */
export const treeOf = (blocks: readonly Block[]): BlockTree => {
  const tree = Object.freeze({ blocks: Object.isFrozen(blocks) ? blocks : Object.freeze([...blocks]) });
  made.add(tree);
  return tree;
};

/**
 * Whether a block or a tree is one this module made, frozen all through: nothing in it can change, so what is known of
 * it (its index, its shape, its state) holds.
 */
export const isMade = (value: unknown): boolean => typeof value === 'object' && value !== null && made.has(value);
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

/**
 * A frozen copy of a block given by a caller, each property read once, so that what is checked is what is kept: a block
 * changed or with getters cannot pass the checks as one block and go into the tree as another. Blocks this module made
 * are kept as they are. Nothing is copied past the depth or the number of blocks a tree holds: the checks refuse it.
 */
export const snapshot = (block: unknown): unknown => {
  let count = 0;
  const attrs = (value: unknown) => (isPlainObject(value) ? frozenJson(value as JsonValue) : value);
  const copy = (item: unknown, depth: number): unknown => {
    if (isMade(item) || !isPlainObject(item) || depth > MAX_DEPTH + 1 || ++count > MAX_BLOCKS + 1) return item;
    const { id, type, kind } = item;
    switch (kind) {
      case 'text':
        return Object.freeze({ id, type, kind, attrs: attrs(item.attrs), textType: item.textType, value: item.value });
      case 'container': {
        const children = item.children;
        return Object.freeze({
          id,
          type,
          kind,
          attrs: attrs(item.attrs),
          children: Array.isArray(children) ? Object.freeze(children.map(child => copy(child, depth + 1))) : children,
        });
      }
      case 'leaf':
        return Object.freeze({ id, type, kind, attrs: attrs(item.attrs) });
      case 'opaque':
        return Object.freeze({ id, type, kind, source: item.source });
      default:
        return Object.freeze({ id, type, kind });
    }
  };
  return copy(block, 1);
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

/** The depths at which an opaque block in a parent reads back as itself (format.ts reads it), or `undefined`. */
export type OpaqueDepths = (block: OpaqueBlock, parent: BlockType | null) => [number, number] | undefined;

/**
 * Whether a block of a type, registered or not, may be put in a parent: as `admits()`, a type that is not registered taken as
 * one with no `parents` in the group `content`. For opaque blocks: one of a type that is not registered goes only where any
 * content does.
 */
export const admitsName = (registry: BlockTypeRegistry, parent: BlockType | null, name: string): boolean =>
  admits(parent, registry.get(name) ?? ({ name, label: name } as BlockType));

/** How far a number of children is from the bounds of a container type: 0 within them. */
export const outOfBounds = (type: BlockType | null, count: number): number => {
  const min = type?.container?.min ?? 0;
  const max = type?.container?.max ?? Infinity;
  return count < min ? min - count : count > max ? count - max : 0;
};

/** Why the attributes of a block are not those of its type (every attribute declared, each value allowed), or `undefined`. */
const attrsProblem = (type: BlockType, attrs: unknown, textType?: string): string | undefined => {
  if (!isPlainObject(attrs)) return 'has no attributes object';
  const specs = type.attrs ?? {};
  for (const key of Object.keys(attrs)) if (!hasOwn(specs, key)) return `has the attribute "${key}", which "${type.name}" does not declare`;
  for (const [name, spec] of Object.entries(specs)) {
    const problem = blockAttrProblem(spec, attrs[name]);
    if (problem) return `has the attribute "${name}" that ${problem}`;
  }
  return attrsLength(type, attrs as BlockAttrs, textType) > MAX_ATTRS_LENGTH ? `has attributes longer than ${MAX_ATTRS_LENGTH} characters as written` : undefined;
};

/**
 * Why a block, given to an operation, is not one that may be in a parent at a depth: its shape, its type and kind, its
 * attributes and text type, the bounds of its containers, the placement of it and of what it holds (an opaque block where
 * it reads back as itself, and only where its type would be taken), its ids (none `taken`, none twice). `undefined` and
 * its number of blocks for a good one.
 */
export const blockProblem = (
  registry: BlockTypeRegistry,
  block: unknown,
  parent: BlockType | null,
  depth: number,
  taken: (id: string) => boolean,
  opaqueDepths: OpaqueDepths,
): { error: BlockError; size?: undefined } | { error?: undefined; size: number } => {
  const fail = (code: BlockErrorCode, message: string) => ({ error: error(code, message) });
  const ids = new Set<string>();
  const stack: [unknown, BlockType | null, number][] = [[block, parent, depth]];
  while (stack.length) {
    const [item, container, level] = stack.pop() as [unknown, BlockType | null, number];
    if (!isPlainObject(item) || typeof item.id !== 'string' || !item.id || typeof item.type !== 'string')
      return fail('bad-block', 'A block is an object with an `id`, a `type` and a `kind`: make it with createBlock().');
    if (ids.has(item.id) || taken(item.id)) return fail('duplicate-id', `The id "${item.id}" is already in the tree. Copy the block with new ids (duplicate).`);
    ids.add(item.id);
    if (ids.size > MAX_BLOCKS) return fail('too-large', `A tree holds at most ${MAX_BLOCKS} blocks.`);
    if (level > MAX_DEPTH) return fail('too-deep', `Blocks nest at most ${MAX_DEPTH} levels deep.`);
    const where = container ? `in a block "${container.name}"` : 'at the top level';
    if (item.kind === 'opaque') {
      if (typeof item.source !== 'string') return fail('bad-block', `The opaque block "${item.id}" has no source.`);
      if (!admitsName(registry, container, item.type)) return fail('not-allowed', `A block "${item.type}" cannot be ${where}.`);
      const depths = opaqueDepths(item as unknown as OpaqueBlock, container);
      if (!depths || level < depths[0] || level > depths[1])
        return fail('opaque', `The opaque block "${item.id}" (${item.type}) would not read back as itself ${where}, at this depth.`);
      continue;
    }
    const type = registry.get(item.type);
    if (!type) return fail('bad-block', `The block type "${item.type}" is not registered.`);
    if (item.kind !== kindOf(type)) return fail('bad-block', `A block of the type "${type.name}" is of the kind "${kindOf(type)}", not ${JSON.stringify(item.kind)}.`);
    if (!admits(container, type)) return fail('not-allowed', `A block "${type.name}" cannot be ${where}.`);
    if (item.kind === 'text') {
      const textProblem = textTypeProblem(type, item.textType);
      if (textProblem) return fail('bad-block', `The text type ${JSON.stringify(item.textType)} of the block "${item.id}" ${textProblem}.`);
      if (typeof item.value !== 'string') return fail('bad-block', `The text block "${item.id}" has no string value.`);
    }
    const problem = attrsProblem(type, item.attrs, item.kind === 'text' ? (item.textType as string) : undefined);
    if (problem) return fail(problem.includes('longer') ? 'too-large' : 'bad-block', `The block "${item.id}" (${type.name}) ${problem}.`);
    if (item.kind === 'container') {
      if (!Array.isArray(item.children)) return fail('bad-block', `The container "${item.id}" has no children list.`);
      const { min = 0, max = Infinity } = type.container ?? {};
      if (item.children.length < min) return fail('too-few', `A block "${type.name}" holds at least ${min} blocks.`);
      if (item.children.length > max) return fail('too-many', `A block "${type.name}" holds at most ${max} blocks.`);
      for (let i = item.children.length - 1; i >= 0; i--) stack.push([item.children[i], type, level + 1]);
    }
  }
  return { size: ids.size };
};

/**
 * Makes a block of a type, with its defaults and what `init` gives, checked: attributes the type declares, with values
 * it allows (every required one), a text type it allows, children it takes (its first child type `min` times, when no
 * children are given and it needs some). Each block gets a new id. `{ ok: false, error }` when that cannot be, and for
 * types whose `min` would fill containers deeper than blocks nest or with more blocks than a tree holds.
 */
export const createBlock = (registry: BlockTypeRegistry, name: string, init: BlockInit = {}, opaqueDepths: OpaqueDepths = () => undefined): BlockResult => {
  const budget = { blocks: 0 };
  return makeBlock(registry, name, init, opaqueDepths, 1, budget);
};

const makeBlock = (registry: BlockTypeRegistry, name: string, init: BlockInit, opaqueDepths: OpaqueDepths, depth: number, budget: { blocks: number }): BlockResult => {
  const fail = (code: BlockErrorCode, message: string): BlockResult => ({ ok: false, error: error(code, message) });
  if (depth > MAX_DEPTH) return fail('too-deep', `A block "${name}" would hold blocks deeper than ${MAX_DEPTH} levels.`);
  if (++budget.blocks > MAX_BLOCKS) return fail('too-large', `A block "${name}" would hold more than ${MAX_BLOCKS} blocks.`);
  const type = registry.get(name);
  if (!type) return fail('bad-block', `The block type "${name}" is not registered.`);
  if (typeof init !== 'object' || init === null) return fail('bad-block', 'What a new block has is an object: { attrs?, textType?, value?, children? }.');
  const attrs = defaultAttrs(type);
  if (init.attrs !== undefined && !isPlainObject(init.attrs)) return fail('bad-block', 'The attributes are an object.');
  for (const [key, value] of Object.entries(init.attrs ?? {})) {
    const spec = hasOwn(type.attrs ?? {}, key) ? type.attrs?.[key] : undefined;
    if (!spec) return fail('bad-block', `"${key}" is not an attribute of "${name}".`);
    const problem = blockAttrProblem(spec, value);
    if (problem) return fail('bad-block', `The attribute "${key}" of "${name}" ${problem}.`);
    attrs[key] = frozenJson(value as JsonValue);
  }
  const missing = Object.keys(type.attrs ?? {}).find(key => !hasOwn(attrs, key));
  if (missing) return fail('bad-block', `The attribute "${missing}" of "${name}" is required.`);
  const frozen = Object.freeze(attrs);
  const kind = kindOf(type);
  if (kind !== 'text' && (init.textType !== undefined || init.value !== undefined)) return fail('not-text', `"${name}" is not a text block: it has no text.`);
  if (kind !== 'container' && init.children !== undefined) return fail('bad-block', `"${name}" is not a container: it has no children.`);
  const tooLong = (textType?: string) =>
    attrsLength(type, frozen, textType) > MAX_ATTRS_LENGTH
      ? fail('too-large', `The attributes of "${name}" are longer than ${MAX_ATTRS_LENGTH} characters as written.`)
      : undefined;
  if (type.text) {
    const textType = init.textType ?? type.text.defaultType;
    const problem = textTypeProblem(type, textType);
    if (problem) return fail('bad-block', `The text type ${JSON.stringify(textType)} ${problem}.`);
    if (init.value !== undefined && typeof init.value !== 'string') return fail('bad-block', 'The value of a text block is a string.');
    return tooLong(textType) ?? { ok: true, block: textBlock(newBlockId(), name, frozen, textType, init.value ?? '') };
  }
  const long = tooLong();
  if (long) return long;
  if (type.container) {
    const { min = 0, max = Infinity } = type.container;
    let children = init.children;
    if (children === undefined) {
      const filled: Block[] = [];
      const first = type.container.types?.find(child => registry.get(child) && admits(type, registry.get(child) as BlockType));
      for (let i = 0; i < min && first; i++) {
        const child = makeBlock(registry, first, {}, opaqueDepths, depth + 1, budget);
        if (!child.ok) return child;
        filled.push(child.block);
      }
      children = filled;
    }
    if (!Array.isArray(children)) return fail('bad-block', 'The children of a container are a list.');
    if (children.length < min) return fail('too-few', `A block "${name}" holds at least ${min} blocks.`);
    if (children.length > max) return fail('too-many', `A block "${name}" holds at most ${max} blocks.`);
    const ids = new Set<string>();
    children = children.map(snapshot) as Block[];
    for (const child of children) {
      const checked = blockProblem(registry, child, type, depth + 1, id => ids.has(id), opaqueDepths);
      if (checked.error) return { ok: false, error: checked.error };
      walkBlocks([child], block => ids.add(block.id));
      budget.blocks += checked.size;
      if (budget.blocks > MAX_BLOCKS) return fail('too-large', `A block "${name}" would hold more than ${MAX_BLOCKS} blocks.`);
    }
    return { ok: true, block: containerBlock(newBlockId(), name, frozen, children.map(adopt)) };
  }
  return { ok: true, block: leafBlock(newBlockId(), name, frozen) };
};
