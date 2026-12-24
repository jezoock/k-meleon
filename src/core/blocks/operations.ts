// The operations on a tree (docs/adr/0007-block-model.md): pure functions from a tree to a new tree that shares every block
// off the path to the change, with the operations that undo it. An operation that breaks a rule (placement, the bounds of
// a container, attribute values, ids) changes nothing and says why.

import type { JsonValue } from '../document';
import type { ContentLoss } from '../editor';
import { blockAttrProblem, defaultAttrs, frozenJson, jsonEqual, textTypeProblem } from './attrs';
import { staysOpaque } from './format';
import type { FormatContext } from './format';
import { MAX_ATTRS_LENGTH, MAX_BLOCKS, MAX_DEPTH, hasOwn, isPlainObject } from './limits';
import { adopt, admits, blockAt, blockProblem, containerBlock, error, heightOf, idsOf, kindOf, leafBlock, pathOf, textBlock, treeOf, walkBlocks, withNewIds } from './tree';
import type { StaysOpaque } from './tree';
import type { Block, BlockError, BlockOperation, BlockPosition, BlockTree, BlockType, ContainerBlock, ConversionResult, OperationResult } from './types';

type Step = { ok: true; tree: BlockTree; inverse: BlockOperation } | { ok: false; error: BlockError };

const fail = (code: BlockError['code'], message: string): { ok: false; error: BlockError } => ({ ok: false, error: error(code, message) });

/** Where a block is: its path, itself, its parent (`null`: the top level) and its index there. */
interface Located {
  path: number[];
  block: Block;
  parent: ContainerBlock | null;
  index: number;
}

const locate = (tree: BlockTree, id: unknown): Located | undefined => {
  if (typeof id !== 'string') return undefined;
  const path = pathOf(tree, id);
  if (!path) return undefined;
  const parent = path.length > 1 ? (blockAt(tree, path.slice(0, -1)) as ContainerBlock) : null;
  return { path, block: blockAt(tree, path) as Block, parent, index: path[path.length - 1] };
};

/** A parent of a position: the top level (`null`), or a container of the tree, with its type and its path. */
interface Parent {
  block: ContainerBlock | null;
  type: BlockType | null;
  path: number[];
  children: readonly Block[];
}

const parentOf = (context: FormatContext, tree: BlockTree, id: unknown): Parent | BlockError => {
  if (id === null) return { block: null, type: null, path: [], children: tree.blocks };
  const found = locate(tree, id);
  if (!found) return error('not-found', `There is no block ${JSON.stringify(id)} in the tree.`);
  if (found.block.kind !== 'container') return error('not-allowed', `The block "${found.block.id}" (${found.block.type}) holds no blocks.`);
  const type = context.registry.get(found.block.type);
  if (!type) return error('not-allowed', `The block type "${found.block.type}" is not registered: nothing can go into it.`);
  return { block: found.block, type, path: found.path, children: found.block.children };
};

const isError = (value: Parent | BlockError): value is BlockError => 'code' in value;

/** The tree with the children of a parent (`path`, `[]` for the top level) changed; the blocks off that path are shared. */
const withChildren = (tree: BlockTree, path: readonly number[], change: (children: readonly Block[]) => readonly Block[]): BlockTree => {
  const rebuild = (blocks: readonly Block[], depth: number): readonly Block[] => {
    if (depth === path.length) return Object.freeze(change(blocks));
    const copy = blocks.slice();
    const container = blocks[path[depth]] as ContainerBlock;
    copy[path[depth]] = containerBlock(container.id, container.type, container.attrs, rebuild(container.children, depth + 1));
    return Object.freeze(copy);
  };
  return treeOf(rebuild(tree.blocks, 0));
};

const inserted = (children: readonly Block[], index: number, block: Block) => [...children.slice(0, index), block, ...children.slice(index)];
const removed = (children: readonly Block[], index: number) => [...children.slice(0, index), ...children.slice(index + 1)];

const bounds = (type: BlockType | null) => ({ min: type?.container?.min ?? 0, max: type?.container?.max ?? Infinity });

/** Whether a block can stay in a parent once another left it: not below its `min`, unless it already was. */
const canLose = (parent: Parent): BlockError | undefined =>
  parent.children.length - 1 < bounds(parent.type).min ? error('too-few', `A block "${parent.type?.name}" holds at least ${bounds(parent.type).min} blocks.`) : undefined;
const canTake = (parent: Parent): BlockError | undefined =>
  parent.children.length + 1 > bounds(parent.type).max ? error('too-many', `A block "${parent.type?.name}" holds at most ${bounds(parent.type).max} blocks.`) : undefined;

const isIndex = (index: unknown, max: number): index is number => Number.isInteger(index) && (index as number) >= 0 && (index as number) <= max;

/** Why a block may not move into a parent at a depth (that of its children), or `undefined`. */
const placementProblem = (context: FormatContext, block: Block, parent: Parent, stays: StaysOpaque): BlockError | undefined => {
  if (parent.path.length + heightOf(block) > MAX_DEPTH) return error('too-deep', `Blocks nest at most ${MAX_DEPTH} levels deep.`);
  if (block.kind === 'opaque')
    return stays(block, parent.type, parent.path.length + 1)
      ? undefined
      : error('opaque', `The block "${block.id}" (${block.type}) cannot be edited, and would not read the same there: it can move within its container only.`);
  const type = context.registry.get(block.type);
  if (!type) return error('not-allowed', `The block type "${block.type}" is not registered.`);
  return admits(parent.type, type) ? undefined : error('not-allowed', `A block "${type.name}" cannot be ${parent.type ? `in a block "${parent.type.name}"` : 'at the top level'}.`);
};

const applyOne = (context: FormatContext, tree: BlockTree, operation: BlockOperation): Step => {
  const stays: StaysOpaque = (block, parent, depth) => staysOpaque(context, block, parent, depth);
  if (!isPlainObject(operation)) return fail('bad-operation', 'An operation is an object: { op, ... }.');
  const op = operation as BlockOperation;
  switch (op.op) {
    case 'insert': {
      const parent = parentOf(context, tree, op.parent);
      if (isError(parent)) return { ok: false, error: parent };
      if (!isIndex(op.index, parent.children.length)) return fail('bad-index', `${JSON.stringify(op.index)} is not an index from 0 to ${parent.children.length}.`);
      const problem = canTake(parent) ?? blockProblem(context.registry, op.block, parent.type, parent.path.length + 1, idsOf(tree.blocks), stays);
      if (problem) return { ok: false, error: problem };
      const block = adopt(op.block);
      return { ok: true, tree: withChildren(tree, parent.path, children => inserted(children, op.index, block)), inverse: { op: 'remove', id: block.id } };
    }
    case 'remove': {
      const found = locate(tree, op.id);
      if (!found) return fail('not-found', `There is no block ${JSON.stringify(op.id)} in the tree.`);
      const parent = parentOf(context, tree, found.parent?.id ?? null);
      if (isError(parent)) return { ok: false, error: parent };
      const problem = canLose(parent);
      if (problem) return { ok: false, error: problem };
      return {
        ok: true,
        tree: withChildren(tree, parent.path, children => removed(children, found.index)),
        inverse: { op: 'insert', parent: found.parent?.id ?? null, index: found.index, block: found.block },
      };
    }
    case 'move': {
      const found = locate(tree, op.id);
      if (!found) return fail('not-found', `There is no block ${JSON.stringify(op.id)} in the tree.`);
      const from = parentOf(context, tree, found.parent?.id ?? null);
      const to = parentOf(context, tree, op.parent);
      if (isError(from)) return { ok: false, error: from };
      if (isError(to)) return { ok: false, error: to };
      const back: BlockOperation = { op: 'move', id: found.block.id, parent: found.parent?.id ?? null, index: found.index };
      if (to.block === from.block) {
        if (!isIndex(op.index, to.children.length - 1)) return fail('bad-index', `${JSON.stringify(op.index)} is not an index from 0 to ${to.children.length - 1}.`);
        if (op.index === found.index) return { ok: true, tree, inverse: back };
        return { ok: true, tree: withChildren(tree, to.path, children => inserted(removed(children, found.index), op.index, found.block)), inverse: back };
      }
      if (to.path.length >= found.path.length && found.path.every((index, i) => to.path[i] === index))
        return fail('into-itself', `The block "${found.block.id}" cannot move into itself.`);
      if (!isIndex(op.index, to.children.length)) return fail('bad-index', `${JSON.stringify(op.index)} is not an index from 0 to ${to.children.length}.`);
      const problem = canLose(from) ?? canTake(to) ?? placementProblem(context, found.block, to, stays);
      if (problem) return { ok: false, error: problem };
      const without = withChildren(tree, from.path, children => removed(children, found.index));
      const target = to.block ? (pathOf(without, to.block.id) as number[]) : [];
      return { ok: true, tree: withChildren(without, target, children => inserted(children, op.index, found.block)), inverse: back };
    }
    case 'replace': {
      const found = locate(tree, op.id);
      if (!found) return fail('not-found', `There is no block ${JSON.stringify(op.id)} in the tree.`);
      const parent = parentOf(context, tree, found.parent?.id ?? null);
      if (isError(parent)) return { ok: false, error: parent };
      const ids = idsOf(tree.blocks);
      walkBlocks([found.block], block => ids.delete(block.id));
      const problem = blockProblem(context.registry, op.block, parent.type, found.path.length, ids, stays);
      if (problem) return { ok: false, error: problem };
      const block = adopt(op.block);
      return {
        ok: true,
        tree: withChildren(tree, parent.path, children => Object.assign(children.slice(), { [found.index]: block })),
        inverse: { op: 'replace', id: block.id, block: found.block },
      };
    }
    case 'setAttrs': {
      const found = locate(tree, op.id);
      if (!found) return fail('not-found', `There is no block ${JSON.stringify(op.id)} in the tree.`);
      const block = found.block;
      if (block.kind === 'opaque') return fail('opaque', `The block "${block.id}" (${block.type}) cannot be edited.`);
      const type = context.registry.get(block.type);
      if (!type) return fail('bad-block', `The block type "${block.type}" is not registered.`);
      if (!isPlainObject(op.attrs)) return fail('bad-operation', 'The attributes are an object.');
      const attrs: Record<string, JsonValue> = { ...block.attrs };
      const old: Record<string, JsonValue> = {};
      for (const [name, value] of Object.entries(op.attrs)) {
        const spec = hasOwn(type.attrs ?? {}, name) ? type.attrs?.[name] : undefined;
        if (!spec) return fail('bad-block', `"${name}" is not an attribute of "${type.name}".`);
        const problem = blockAttrProblem(spec, value);
        if (problem) return fail('bad-block', `The attribute "${name}" of "${type.name}" ${problem}.`);
        old[name] = block.attrs[name];
        attrs[name] = frozenJson(value);
      }
      const inverse: BlockOperation = { op: 'setAttrs', id: block.id, attrs: old };
      if (Object.keys(old).every(name => jsonEqual(old[name], attrs[name]))) return { ok: true, tree, inverse };
      if (JSON.stringify(attrs).length > MAX_ATTRS_LENGTH) return fail('too-large', `The attributes of "${type.name}" are longer than ${MAX_ATTRS_LENGTH} characters of JSON.`);
      const frozen = Object.freeze(attrs);
      const changed =
        block.kind === 'text'
          ? textBlock(block.id, block.type, frozen, block.textType, block.value)
          : block.kind === 'container'
            ? containerBlock(block.id, block.type, frozen, block.children)
            : leafBlock(block.id, block.type, frozen);
      return { ok: true, tree: withChildren(tree, found.path.slice(0, -1), children => Object.assign(children.slice(), { [found.index]: changed })), inverse };
    }
    case 'setText': {
      const found = locate(tree, op.id);
      if (!found) return fail('not-found', `There is no block ${JSON.stringify(op.id)} in the tree.`);
      const block = found.block;
      if (block.kind !== 'text') return fail('not-text', `The block "${block.id}" (${block.type}) is not a text block.`);
      const type = context.registry.get(block.type);
      if (!type) return fail('bad-block', `The block type "${block.type}" is not registered.`);
      if (op.value !== undefined && typeof op.value !== 'string') return fail('bad-operation', 'The value of a text block is a string.');
      if (op.textType !== undefined) {
        const problem = textTypeProblem(type, op.textType);
        if (problem) return fail('bad-block', `The text type ${JSON.stringify(op.textType)} ${problem}.`);
      }
      const inverse: BlockOperation = {
        op: 'setText',
        id: block.id,
        ...(op.value !== undefined ? { value: block.value } : {}),
        ...(op.textType !== undefined ? { textType: block.textType } : {}),
      };
      const value = op.value ?? block.value;
      const textType = op.textType ?? block.textType;
      if (value === block.value && textType === block.textType) return { ok: true, tree, inverse };
      const changed = textBlock(block.id, block.type, block.attrs, textType, value);
      return { ok: true, tree: withChildren(tree, found.path.slice(0, -1), children => Object.assign(children.slice(), { [found.index]: changed })), inverse };
    }
    case 'duplicate': {
      const found = locate(tree, op.id);
      if (!found) return fail('not-found', `There is no block ${JSON.stringify(op.id)} in the tree.`);
      const parent = parentOf(context, tree, found.parent?.id ?? null);
      if (isError(parent)) return { ok: false, error: parent };
      const problem = canTake(parent);
      if (problem) return { ok: false, error: problem };
      let count = 0;
      walkBlocks(tree.blocks, () => count++);
      walkBlocks([found.block], () => count++);
      if (count > MAX_BLOCKS) return fail('too-large', `A tree holds at most ${MAX_BLOCKS} blocks.`);
      const copy = withNewIds(found.block);
      return { ok: true, tree: withChildren(tree, parent.path, children => inserted(children, found.index + 1, copy)), inverse: { op: 'remove', id: copy.id } };
    }
    default:
      return fail('bad-operation', `${JSON.stringify((op as { op?: unknown }).op)} is not an operation (insert, remove, move, replace, setAttrs, setText, duplicate).`);
  }
};

/**
 * Applies operations to a tree, in order: all of them, or none. The result is a new tree that shares every block off the
 * paths to the changes (the same tree when nothing changed), with the operations that undo them, to apply in their order.
 */
export const applyOperations = (context: FormatContext, tree: BlockTree, operations: BlockOperation | readonly BlockOperation[]): OperationResult => {
  const list = Array.isArray(operations) ? operations : [operations as BlockOperation];
  let current = tree;
  const inverse: BlockOperation[] = [];
  for (let i = 0; i < list.length; i++) {
    const step = applyOne(context, current, list[i]);
    if (step.ok === false) return { ok: false, error: list.length > 1 ? { ...step.error, operation: i } : step.error };
    current = step.tree;
    inverse.unshift(step.inverse);
  }
  return { ok: true, tree: current, inverse };
};

/**
 * Where a block can move: the top level (`null`) and the containers of the tree that would take it at their end, but its
 * own parent, itself and what it holds. For the "Move to…" menu.
 */
export const moveTargets = (context: FormatContext, tree: BlockTree, id: string): (string | null)[] => {
  const found = locate(tree, id);
  if (!found) return [];
  const from = parentOf(context, tree, found.parent?.id ?? null);
  if (isError(from) || canLose(from)) return [];
  const stays: StaysOpaque = (block, parent, depth) => staysOpaque(context, block, parent, depth);
  const candidates: (string | null)[] = [null];
  walkBlocks(tree.blocks, block => block.kind === 'container' && candidates.push(block.id));
  return candidates.filter(candidate => {
    if (candidate === (found.parent?.id ?? null)) return false;
    const to = parentOf(context, tree, candidate);
    if (isError(to)) return false;
    if (to.path.length >= found.path.length && found.path.every((index, i) => to.path[i] === index)) return false;
    return !canTake(to) && !placementProblem(context, found.block, to, stays);
  });
};

/**
 * A block converted to another type of the same kind, keeping its id: the attributes both types have (when the target
 * allows their values), the text (and its text type, when the target allows it), the children (when the target takes them
 * all). What it does not keep is reported. `{ ok: false }` when the kinds differ, the block is opaque, or the target needs
 * what the block does not have.
 */
export const convertBlock = (context: FormatContext, block: Block, name: string): ConversionResult => {
  if (block.kind === 'opaque') return fail('opaque', `The block "${block.id}" (${block.type}) cannot be edited.`);
  const type = context.registry.get(name);
  if (!type) return fail('bad-block', `The block type "${name}" is not registered.`);
  if (kindOf(type) !== block.kind) return fail('incompatible', `A ${block.kind} block cannot become a block "${name}", which is a ${kindOf(type)} block.`);
  const losses: ContentLoss[] = [];
  const from = context.registry.get(block.type);
  const attrs = defaultAttrs(type);
  for (const [attr, value] of Object.entries(block.attrs)) {
    const spec = hasOwn(type.attrs ?? {}, attr) ? type.attrs?.[attr] : undefined;
    if (spec && !blockAttrProblem(spec, value)) attrs[attr] = value;
    else if (!(from?.attrs?.[attr] && jsonEqual(from.attrs[attr].default, value))) losses.push({ kind: 'attr', name: `${block.type}.${attr}`, count: 1 });
  }
  const missing = Object.keys(type.attrs ?? {}).find(attr => !hasOwn(attrs, attr));
  if (missing) return fail('incompatible', `A block "${name}" needs the attribute "${missing}".`);
  const frozen = Object.freeze(attrs);
  if (block.kind === 'text') {
    let textType = block.textType;
    if (textTypeProblem(type, textType)) {
      textType = type.text?.defaultType as string;
      losses.push({ kind: 'attr', name: `${block.type}.textType`, count: 1, fallback: textType });
    }
    return { ok: true, block: textBlock(block.id, name, frozen, textType, block.value), losses };
  }
  if (block.kind === 'container') {
    const { min, max } = bounds(type);
    if (block.children.length < min || block.children.length > max) return fail('incompatible', `A block "${name}" holds ${min} to ${max} blocks.`);
    const target: Parent = { block: null, type, path: [], children: block.children };
    for (const child of block.children) {
      const problem = placementProblem(context, child, target, (opaque, parent, depth) => staysOpaque(context, opaque, parent, depth));
      if (problem) return fail('incompatible', `A block "${name}" cannot hold the block "${child.id}" (${child.type}).`);
    }
    return { ok: true, block: containerBlock(block.id, name, frozen, block.children), losses };
  }
  return { ok: true, block: leafBlock(block.id, name, frozen), losses };
};

/** The position after a block (its parent, its index + 1), to insert next to it. */
export const positionAfter = (tree: BlockTree, id: string): BlockPosition | undefined => {
  const found = locate(tree, id);
  return found && { parent: found.parent?.id ?? null, index: found.index + 1 };
};
