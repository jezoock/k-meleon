// What the builder needs to know about a tree, without the DOM: where each block is, the order the keyboard reads the blocks
// in, the names of the places a block can go ("Column 2 of Columns 1"), and the block types that fit a place. Every function
// is pure; the index of a tree is kept for that tree.

import type { ContentLoss } from '../../core';
import type { Block, BlockModel, BlockOperation, BlockTree, ContainerBlock } from '../../core/blocks';

/** Where a block is: its parent (`null`: the top level), its index there, its depth (1 at the top). */
export interface BlockPlace {
  block: Block;
  parent: ContainerBlock | null;
  index: number;
  depth: number;
}

/** A tree read once: each block by id, and the ids in reading order (a container, then what it holds). */
export interface TreeIndex {
  places: Map<string, BlockPlace>;
  order: string[];
}

const indexes = new WeakMap<BlockTree, TreeIndex>();

/** The index of a tree: one walk, kept for the tree (trees are immutable). */
export const indexTree = (tree: BlockTree): TreeIndex => {
  let index = indexes.get(tree);
  if (index) return index;
  const places = new Map<string, BlockPlace>();
  const order: string[] = [];
  const stack: [Block, ContainerBlock | null, number, number][] = [];
  for (let i = tree.blocks.length - 1; i >= 0; i--) stack.push([tree.blocks[i], null, i, 1]);
  while (stack.length) {
    const [block, parent, at, depth] = stack.pop() as [Block, ContainerBlock | null, number, number];
    places.set(block.id, { block, parent, index: at, depth });
    order.push(block.id);
    if (block.kind === 'container') for (let i = block.children.length - 1; i >= 0; i--) stack.push([block.children[i], block, i, depth + 1]);
  }
  index = { places, order };
  indexes.set(tree, index);
  return index;
};

/** The blocks of a parent (`null`: the top level). */
export const siblingsOf = (tree: BlockTree, parent: ContainerBlock | null): readonly Block[] => (parent ? parent.children : tree.blocks);

/** The block before or after a block in reading order (`-1`, `1`), or the first or last block (`'first'`, `'last'`). */
export const blockInOrder = (tree: BlockTree, from: string | undefined, step: -1 | 1 | 'first' | 'last'): string | undefined => {
  const { order } = indexTree(tree);
  if (step === 'first') return order[0];
  if (step === 'last') return order[order.length - 1];
  const at = from === undefined ? -1 : order.indexOf(from);
  if (at < 0) return undefined;
  return order[at + step];
};

/**
 * Where the focus goes once a block is removed: the block after it in its parent, else the one before, else its parent
 * (`undefined`: nothing is left there, at the top level).
 */
export const neighbourOf = (tree: BlockTree, id: string): string | undefined => {
  const place = indexTree(tree).places.get(id);
  if (!place) return undefined;
  const siblings = siblingsOf(tree, place.parent);
  return siblings[place.index + 1]?.id ?? siblings[place.index - 1]?.id ?? place.parent?.id;
};

/** How the builder names blocks and types: the label of a type, and its texts. */
export interface Naming {
  typeLabel(name: string): string;
  numbered(type: string, index: number): string;
  inside(block: string, parent: string): string;
  topLevel: string;
}

/**
 * The name of a container as a place, from the top: a block is its type and its number among the blocks of that type of its
 * parent ("Column 2"), in the block around it ("Column 2 of Columns 1"). The top level (`null`) is `naming.topLevel`.
 */
export const placeName = (tree: BlockTree, id: string | null, naming: Naming): string => {
  if (id === null) return naming.topLevel;
  const { places } = indexTree(tree);
  const names: string[] = [];
  let place = places.get(id);
  while (place) {
    const { block, parent } = place;
    const siblings = siblingsOf(tree, parent);
    let number = 0;
    for (let i = 0; i <= place.index; i++) if (siblings[i].type === block.type) number++;
    names.push(naming.numbered(naming.typeLabel(block.type), number));
    place = parent ? places.get(parent.id) : undefined;
  }
  return names.reduce((inner, outer) => naming.inside(inner, outer));
};

/** A place a block can move to, for the "Move to…" menu: the container (`null`: the top level), the index, and its name. */
export interface MoveTarget {
  parent: string | null;
  index: number;
  label: string;
}

/** Where a block can move (but where it is), at the end of each place, with the names of the places, in reading order. */
export const moveTargetsOf = (model: BlockModel, tree: BlockTree, id: string, naming: Naming): MoveTarget[] => {
  const { places } = indexTree(tree);
  return model.moveTargets(tree, id).map(parent => {
    const container = parent === null ? null : places.get(parent)?.block;
    const count = container ? (container.kind === 'container' ? container.children.length : 0) : tree.blocks.length;
    return { parent, index: count, label: placeName(tree, parent, naming) };
  });
};

/** Which block types the menus may offer. */
export type Offered = (name: string) => boolean;

const all: Offered = () => true;

/**
 * The names of a list given as an array, as JSON, or separated by spaces or commas; `undefined` when no list is given at all
 * (no attribute), which is not the empty list (`""`, `[]`).
 */
export const parseNames = (value: readonly string[] | string | null | undefined): readonly string[] | undefined => {
  if (value === undefined || value === null) return undefined;
  if (Array.isArray(value)) return value.map(String);
  const text = String(value).trim();
  if (text.startsWith('[')) {
    try {
      const parsed: unknown = JSON.parse(text);
      if (Array.isArray(parsed)) return parsed.map(String);
    } catch {
      // Not JSON: nothing is offered, which shows.
      return [];
    }
  }
  return text.split(/[\s,]+/).filter(Boolean);
};

/**
 * The block types the menus of a builder offer: those of `allowed`, and those that only go in one of them (`list-item` with
 * `list`, `column` with `columns`), which are useless without them. Without `allowed`, every type.
 */
export const offeredTypes = (model: BlockModel, allowed: readonly string[] | undefined): Offered => {
  if (!allowed) return all;
  const offered = new Set(allowed);
  const names = model.registry.names();
  for (let size = -1; size !== offered.size;) {
    size = offered.size;
    for (const name of names) if (model.registry.get(name)?.parents?.some(parent => offered.has(parent))) offered.add(name);
  }
  return name => offered.has(name);
};

/** The block types that a new block may have at a place (a parent, `null` at the top level, and an index), in the order of the registry. */
export const insertableTypes = (model: BlockModel, tree: BlockTree, parent: string | null, index: number, offered: Offered = all): string[] =>
  model.registry.names().filter(name => {
    if (!offered(name)) return false;
    const created = model.createBlock(name);
    return created.ok && model.apply(tree, { op: 'insert', parent, index, block: created.block }).ok;
  });

/** Whether a container (`null`: the top level) is full: it holds as many blocks as its type allows. A cheap check, for the inserters. */
export const isFull = (model: BlockModel, parent: ContainerBlock | null): boolean => {
  if (!parent) return false;
  const max = model.registry.get(parent.type)?.container?.max;
  return max !== undefined && parent.children.length >= max;
};

/** A type a block can become, and what it would lose. */
export interface TransformOption {
  type: string;
  operation: BlockOperation;
  losses: readonly ContentLoss[];
}

/**
 * Whether two leaves have nothing to do with each other: attributes, and none of the same name. One "transformed" into the
 * other would lose all it is (an image into a separator).
 */
const unrelated = (from: Block, to: Block): boolean => {
  if (from.kind !== 'leaf' || to.kind !== 'leaf') return false;
  const names = Object.keys(to.attrs);
  return (!!names.length || !!Object.keys(from.attrs).length) && !Object.keys(from.attrs).some(name => names.includes(name));
};

/** The types of the same kind a block can become where it is (`model.convert()`, then a `replace` that the rules accept). */
export const transformOptions = (model: BlockModel, tree: BlockTree, id: string, offered: Offered = all): TransformOption[] => {
  const block = indexTree(tree).places.get(id)?.block;
  if (!block || block.kind === 'opaque') return [];
  return model.registry.names().flatMap(name => {
    if (name === block.type || !offered(name)) return [];
    const converted = model.convert(block, name);
    if (!converted.ok || unrelated(block, converted.block)) return [];
    const operation: BlockOperation = { op: 'replace', id, block: converted.block };
    return model.apply(tree, operation).ok ? [{ type: name, operation, losses: converted.losses }] : [];
  });
};
