// The operations on a tree (docs/adr/0007-block-model.md): pure functions from a tree to a new tree that shares every block
// off the paths to the changes, with the operations that undo them. An operation that breaks a rule (placement, the bounds
// of a container, attribute values, ids, the bounds of a tree) changes nothing and says why.
//
// A list of operations is applied to a draft: the containers it changes are copied once, into lists of chunks where a block
// is found, inserted or removed without copying the rest, and the new tree is made once at the end. An index of the tree
// (where each block is) is kept with the tree an operation returns, so that the next operation on it does not walk it
// again. Applying a list costs the size of the containers it changes and the blocks it moves, not the size of the tree for
// each operation.
//
// Inverse operations are trusted in one state only. Each model gives every tree it made (read, or returned by an
// operation) a state, an object kept in a WeakMap of the model. The inverse list of an operation is remembered with the
// state of the tree it returned and the state of the tree it was applied to. Applied by the same model, whole and in
// order, to a tree of the first state, it puts back what was there without the checks that it passed once or that the
// tree read never passed (the bounds of a container, where a block may be, attribute values a type registered since
// refuses), and the tree it returns gets the second state back, so that undo and redo chain. Any other operation, an
// inverse list applied elsewhere included, is checked.

import type { JsonValue } from '../document';
import type { ContentLoss } from '../editor';
import { attrsLength, blockAttrProblem, defaultAttrs, frozenJson, jsonEqual, textTypeProblem } from './attrs';
import { opaqueDepths, opaqueHeight, sizeOf } from './format';
import type { FormatContext } from './format';
import { MAX_ATTRS_LENGTH, MAX_BLOCKS, MAX_DEPTH, hasOwn, isPlainObject } from './limits';
import {
  adopt,
  admits,
  admitsName,
  blockProblem,
  containerBlock,
  error,
  isMade,
  kindOf,
  leafBlock,
  outOfBounds,
  pathOf,
  snapshot,
  textBlock,
  treeOf,
  walkBlocks,
  withNewIds,
} from './tree';
import type { Block, BlockAttrs, BlockError, BlockOperation, BlockPosition, BlockTree, BlockType, ContainerBlock, ConversionResult, OperationResult, OpaqueBlock } from './types';

type Step = { ok: true; inverse: BlockOperation } | { ok: false; error: BlockError };

const fail = (code: BlockError['code'], message: string): { ok: false; error: BlockError } => ({ ok: false, error: error(code, message) });

const isIndex = (index: unknown, max: number): index is number => Number.isInteger(index) && (index as number) >= 0 && (index as number) <= max;

// ----- The children of a container being changed -----

const CHUNK = 256;

/**
 * The children of a container in a draft: chunks of at most `2 * CHUNK` blocks, so that inserting and removing a block
 * costs the number of chunks and the size of one, not the number of children. A block is found by a walk of the chunks
 * for the first few operations on a container, then through a map from ids to chunks, made once.
 */
class Children {
  private readonly chunks: Block[][] = [];
  private where: Map<string, Block[]> | null = null;
  private lookups = 0;
  size: number;

  constructor(blocks: readonly Block[]) {
    for (let i = 0; i < blocks.length; i += CHUNK) this.chunks.push(blocks.slice(i, i + CHUNK));
    if (!this.chunks.length) this.chunks.push([]);
    this.size = blocks.length;
  }

  private chunkOf(id: string): Block[] | undefined {
    if (!this.where && ++this.lookups > 4) {
      this.where = new Map();
      for (const chunk of this.chunks) for (const block of chunk) this.where.set(block.id, chunk);
    }
    if (this.where) return this.where.get(id);
    return this.chunks.find(chunk => chunk.some(block => block.id === id));
  }

  indexOf(id: string): number {
    const chunk = this.chunkOf(id);
    if (!chunk) return -1;
    let before = 0;
    for (const item of this.chunks) {
      if (item === chunk) break;
      before += item.length;
    }
    return before + chunk.findIndex(block => block.id === id);
  }

  insert(index: number, block: Block): void {
    let i = 0;
    let before = 0;
    while (i < this.chunks.length - 1 && before + this.chunks[i].length < index) before += this.chunks[i++].length;
    const chunk = this.chunks[i];
    chunk.splice(index - before, 0, block);
    this.where?.set(block.id, chunk);
    this.size++;
    if (chunk.length > 2 * CHUNK) {
      const tail = chunk.splice(CHUNK);
      this.chunks.splice(i + 1, 0, tail);
      if (this.where) for (const item of tail) this.where.set(item.id, tail);
    }
  }

  remove(id: string): void {
    const chunk = this.chunkOf(id) as Block[];
    chunk.splice(
      chunk.findIndex(block => block.id === id),
      1,
    );
    this.where?.delete(id);
    this.size--;
    if (!chunk.length && this.chunks.length > 1) this.chunks.splice(this.chunks.indexOf(chunk), 1);
  }

  /** Puts a block in the place of the block of an id. */
  set(id: string, block: Block): void {
    const chunk = this.chunkOf(id) as Block[];
    chunk[chunk.findIndex(item => item.id === id)] = block;
    if (block.id !== id && this.where) {
      this.where.delete(id);
      this.where.set(block.id, chunk);
    }
  }

  toArray(): Block[] {
    return this.chunks.length === 1 ? this.chunks[0] : ([] as Block[]).concat(...this.chunks);
  }
}

// ----- The index of a tree -----

/** Where a block is: its parent (`null`: the top level), the block as it is, and its draft when a list is changing it. */
interface Slot {
  parent: string | null;
  block: Block;
  draft?: { type: string; attrs: BlockAttrs; children: Children };
}

interface Index {
  slots: Map<string, Slot>;
  /** How many blocks the tree holds. */
  count: number;
}

/**
 * The index of the trees operations returned; an operation takes it from its tree, and gives it to the tree it returns.
 * Only trees this module made are indexed: another can change.
 */
const indexes = new WeakMap<BlockTree, Index>();

const takeIndex = (tree: BlockTree): Index | undefined => {
  const cached = isMade(tree) ? indexes.get(tree) : undefined;
  if (cached) {
    indexes.delete(tree);
    return cached;
  }
  const slots = new Map<string, Slot>();
  let count = 0;
  const stack: [readonly Block[], string | null][] = [[tree.blocks, null]];
  while (stack.length) {
    const [blocks, parent] = stack.pop() as [readonly Block[], string | null];
    for (const block of blocks) {
      count++;
      slots.set(block.id, { parent, block });
      if (block.kind === 'container' && block.children.length) stack.push([block.children, block.id]);
    }
  }
  return slots.size === count ? { slots, count } : undefined;
};

// ----- Inverse operations -----

/** The state of a tree, for a model: an object of its own. Two trees of one state hold the same blocks. */
type State = object;

/** An inverse list a model made: its operations, the state it applies to, the state it gives back. */
interface Inverse {
  operations: readonly BlockOperation[];
  from: State;
  to: State;
}

/** What a model trusts: the state of each tree it made, and its inverse lists, by their first operation. */
interface Trust {
  states: WeakMap<BlockTree, State>;
  inverses: WeakMap<BlockOperation, Inverse>;
}

const trusts = new WeakMap<FormatContext, Trust>();

const trustOf = (context: FormatContext): Trust => {
  let trust = trusts.get(context);
  if (!trust) trusts.set(context, (trust = { states: new WeakMap(), inverses: new WeakMap() }));
  return trust;
};

/** The state of a tree this module made (a new one the first time a model sees it); none for another tree. */
const stateOf = (trust: Trust, tree: BlockTree): State | undefined => {
  if (!isMade(tree)) return undefined;
  let state = trust.states.get(tree);
  if (!state) trust.states.set(tree, (state = {}));
  return state;
};

/** The inverse list that starts at an index of a list and applies to a state, when the list holds all of it there. */
const inverseAt = (trust: Trust, list: readonly BlockOperation[], at: number, state: State | undefined): Inverse | undefined => {
  const inverse = state && isPlainObject(list[at]) ? trust.inverses.get(list[at]) : undefined;
  if (!inverse || inverse.from !== state || at + inverse.operations.length > list.length) return undefined;
  return inverse.operations.every((operation, i) => list[at + i] === operation) ? inverse : undefined;
};

const inverseOf = <O extends BlockOperation>(operation: O): O => Object.freeze(operation);

// ----- Where a block may go -----

/**
 * The depths a block may be at, given what it holds: `[lowest, highest]` (what is deepest in it no deeper than blocks nest,
 * each opaque block in it where it reads back as itself), `highest` before the opaque blocks are counted, or `undefined`
 * when an opaque block in it reads back as itself nowhere. The block itself, when opaque, is checked against its parent.
 */
const depthsOf = (context: FormatContext, block: Block): { depths: [number, number] | undefined; deepest: number } => {
  let low = 1;
  let high = MAX_DEPTH;
  let deepest = MAX_DEPTH;
  if (block.kind !== 'container') return { depths: [low, high], deepest };
  const stack: [Block, number, BlockType | null][] = block.children.map(child => [child, 2, context.registry.get(block.type) ?? null]);
  while (stack.length) {
    const [item, level, parent] = stack.pop() as [Block, number, BlockType | null];
    deepest = Math.min(deepest, MAX_DEPTH - level + 1);
    high = Math.min(high, MAX_DEPTH - level + 1);
    if (item.kind === 'opaque') {
      const depths = opaqueDepths(context.registry, item, parent);
      if (!depths) return { depths: undefined, deepest };
      low = Math.max(low, depths[0] - level + 1);
      high = Math.min(high, depths[1] - level + 1);
      deepest = Math.min(deepest, MAX_DEPTH - opaqueHeight(item) - level + 2);
    } else if (item.kind === 'container') {
      const type = context.registry.get(item.type) ?? null;
      for (const child of item.children) stack.push([child, level + 1, type]);
    }
  }
  return { depths: low <= high ? [low, high] : undefined, deepest };
};

/** Why a block (as `depthsOf()` gives it) may not be in a parent at a depth, or `undefined`. */
const placementProblem = (
  context: FormatContext,
  block: Block,
  shape: { depths: [number, number] | undefined; deepest: number },
  parent: BlockType | null,
  depth: number,
): BlockError | undefined => {
  const where = parent ? `in a block "${parent.name}"` : 'at the top level';
  if (depth > shape.deepest) return error('too-deep', `Blocks nest at most ${MAX_DEPTH} levels deep.`);
  if (block.kind === 'opaque') {
    if (!admitsName(context.registry, parent, block.type)) return error('not-allowed', `A block "${block.type}" cannot be ${where}.`);
    const depths = opaqueDepths(context.registry, block, parent);
    if (!depths || depth < depths[0] || depth > depths[1])
      return error('opaque', `The opaque block "${block.id}" (${block.type}) would not read back as itself ${where}, at this depth.`);
  } else {
    const type = context.registry.get(block.type);
    if (!type) return error('not-allowed', `The block type "${block.type}" is not registered.`);
    if (!admits(parent, type)) return error('not-allowed', `A block "${type.name}" cannot be ${where}.`);
  }
  if (!shape.depths || depth < shape.depths[0] || depth > shape.depths[1])
    return error('opaque', `The block "${block.id}" (${block.type}) holds an opaque block that would not read back as itself ${where}, at this depth.`);
  return undefined;
};

const tooFew = (type: BlockType | null) => error('too-few', `A block "${type?.name}" holds at least ${type?.container?.min ?? 0} blocks.`);
const tooMany = (type: BlockType | null) => error('too-many', `A block "${type?.name}" holds at most ${type?.container?.max ?? Infinity} blocks.`);

/** Why a container of a type cannot lose a child, or take one: when that takes its number of children further from its bounds. */
const loseProblem = (type: BlockType | null, count: number) => (outOfBounds(type, count - 1) > outOfBounds(type, count) ? tooFew(type) : undefined);
const takeProblem = (type: BlockType | null, count: number) => (outOfBounds(type, count + 1) > outOfBounds(type, count) ? tooMany(type) : undefined);

/** Why a new block holds a container out of its bounds, or `undefined`. */
const boundsProblem = (context: FormatContext, block: Block): BlockError | undefined => {
  let problem: BlockError | undefined;
  walkBlocks([block], item => {
    if (problem || item.kind !== 'container') return;
    const type = context.registry.get(item.type) ?? null;
    const { min = 0, max = Infinity } = type?.container ?? {};
    if (item.children.length < min) problem = tooFew(type);
    else if (item.children.length > max) problem = tooMany(type);
  });
  return problem;
};

// ----- A draft of a tree -----

class Draft {
  private root: Children | null = null;
  changed = false;
  /** Whether a container was copied: an index with drafts is not kept for a tree. */
  drafted = false;
  /** The containers copied, by id. */
  private readonly copies = new Set<string>();
  /** What `depthsOf()` gave for the blocks moved, as they are: a block that changes is another object. */
  private readonly depths = new Map<Block, ReturnType<typeof depthsOf>>();

  constructor(
    private readonly context: FormatContext,
    private readonly tree: BlockTree,
    readonly index: Index,
  ) {}

  private get slots() {
    return this.index.slots;
  }

  private slot(id: unknown): Slot | undefined {
    return typeof id === 'string' ? this.slots.get(id) : undefined;
  }

  /** The type name of a parent: `null` for the top level. */
  private typeName(parent: string | null): string | null {
    if (parent === null) return null;
    const slot = this.slots.get(parent) as Slot;
    return slot.draft ? slot.draft.type : slot.block.type;
  }

  private typeOf(parent: string | null): BlockType | null {
    const name = this.typeName(parent);
    return name === null ? null : (this.context.registry.get(name) ?? null);
  }

  /** The depth of a parent: 0 for the top level. */
  private depthOf(parent: string | null): number {
    let depth = 0;
    for (let id = parent; id !== null; id = (this.slots.get(id) as Slot).parent) depth++;
    return depth;
  }

  private countOf(parent: string | null): number {
    if (parent === null) return this.root ? this.root.size : this.tree.blocks.length;
    const slot = this.slots.get(parent) as Slot;
    return slot.draft ? slot.draft.children.size : (slot.block as ContainerBlock).children.length;
  }

  /** The children of a parent, to change: the container is copied once, and so are the containers around it. */
  private children(parent: string | null): Children {
    this.drafted = true;
    if (parent === null) return (this.root ??= new Children(this.tree.blocks));
    const slot = this.slots.get(parent) as Slot;
    if (!slot.draft) {
      this.children(slot.parent);
      const block = slot.block as ContainerBlock;
      slot.draft = { type: block.type, attrs: block.attrs, children: new Children(block.children) };
      this.copies.add(parent);
    }
    return slot.draft.children;
  }

  /** The index of a block in its parent, without copying the parent. */
  private indexIn(parent: string | null, id: string): number {
    const slot = parent === null ? undefined : (this.slots.get(parent) as Slot);
    if (parent === null ? this.root : slot?.draft) return (parent === null ? (this.root as Children) : (slot?.draft?.children as Children)).indexOf(id);
    const blocks = parent === null ? this.tree.blocks : (slot?.block as ContainerBlock).children;
    return blocks.findIndex(block => block.id === id);
  }

  /** A container of the draft made a block, with what it holds. */
  private freeze(id: string, slot: Slot): Block {
    const draft = slot.draft;
    if (!draft) return slot.block;
    slot.block = containerBlock(id, draft.type, draft.attrs, this.frozen(draft.children));
    delete slot.draft;
    this.copies.delete(id);
    return slot.block;
  }

  /** The blocks of a list of children: they are as they are, but the containers copied, made blocks. */
  private frozen(children: Children): Block[] {
    const blocks = children.toArray();
    if (this.copies.size) for (let i = 0; i < blocks.length; i++) if (this.copies.has(blocks[i].id)) blocks[i] = this.freeze(blocks[i].id, this.slots.get(blocks[i].id) as Slot);
    return blocks;
  }

  /** The block of an id as it now is. */
  private current(id: string): Block {
    const slot = this.slots.get(id) as Slot;
    if (!slot.draft) return slot.block;
    const block = this.freeze(id, slot);
    this.children(slot.parent).set(id, block);
    return block;
  }

  private remember(block: Block, parent: string | null): void {
    const stack: [Block, string | null][] = [[block, parent]];
    while (stack.length) {
      const [item, at] = stack.pop() as [Block, string | null];
      this.slots.set(item.id, { parent: at, block: item });
      if (item.kind === 'container') for (const child of item.children) stack.push([child, item.id]);
    }
  }

  private forget(block: Block): void {
    walkBlocks([block], item => this.slots.delete(item.id));
  }

  /** The tree the draft is, made once. */
  finish(): BlockTree {
    if (!this.changed || !this.root) return this.tree;
    const blocks = Object.freeze(this.frozen(this.root));
    // A tree made of the blocks of a tree made elsewhere holds blocks that can change: it is not indexed.
    if (!isMade(this.tree)) return Object.freeze({ blocks });
    const tree = treeOf(blocks);
    indexes.set(tree, this.index);
    return tree;
  }

  private depthsOf(block: Block): ReturnType<typeof depthsOf> {
    let depths = this.depths.get(block);
    if (!depths) this.depths.set(block, (depths = depthsOf(this.context, block)));
    return depths;
  }

  /** The parent named by an operation: the top level, or a container of the draft. */
  private parentProblem(parent: unknown): BlockError | undefined {
    if (parent === null) return undefined;
    const slot = this.slot(parent);
    if (!slot) return error('not-found', `There is no block ${JSON.stringify(parent)} in the tree.`);
    if (slot.block.kind !== 'container') return error('not-allowed', `The block "${slot.block.id}" (${slot.block.type}) holds no blocks.`);
    if (!this.typeOf(parent as string)) return error('not-allowed', `The block type "${slot.block.type}" is not registered: nothing can go into it.`);
    return undefined;
  }

  /** The ids of a block that are already in the draft, but for those of `except`: whether there is one. */
  private takenIn(block: Block, except?: Set<string>): boolean {
    let taken = false;
    walkBlocks([block], item => (taken ||= this.slots.has(item.id) && !except?.has(item.id)));
    return taken;
  }

  /** Applies an operation: checked, or, `trusted`, an operation of an inverse list in the state it was made for. */
  apply(operation: BlockOperation, trusted: boolean): Step {
    if (!isPlainObject(operation)) return fail('bad-operation', 'An operation is an object: { op, ... }.');
    const op = operation as BlockOperation;
    const { registry } = this.context;
    const depthsIn = (block: OpaqueBlock, parent: BlockType | null) => opaqueDepths(registry, block, parent);
    switch (op.op) {
      case 'insert': {
        const problem = this.parentProblem(op.parent);
        if (problem) return { ok: false, error: problem };
        const parent = op.parent;
        const count = this.countOf(parent);
        if (!isIndex(op.index, count)) return fail('bad-index', `${JSON.stringify(op.index)} is not an index from 0 to ${count}.`);
        const type = this.typeOf(parent);
        const depth = this.depthOf(parent) + 1;
        let size: number;
        const given = (trusted ? op.block : snapshot(op.block)) as Block;
        if (trusted) {
          if (this.takenIn(given)) return fail('duplicate-id', 'A block put back has an id that is already in the tree.');
          size = sizeOf(given);
        } else {
          const bounds = takeProblem(type, count);
          if (bounds) return { ok: false, error: bounds };
          const checked = blockProblem(registry, given, type, depth, id => this.slots.has(id), depthsIn);
          if (checked.error) return { ok: false, error: checked.error };
          size = checked.size;
        }
        if (this.index.count + size > MAX_BLOCKS) return fail('too-large', `A tree holds at most ${MAX_BLOCKS} blocks.`);
        const block = adopt(given);
        this.children(parent).insert(op.index, block);
        this.remember(block, parent);
        this.index.count += size;
        this.changed = true;
        return { ok: true, inverse: inverseOf({ op: 'remove', id: block.id }) };
      }
      case 'remove': {
        const slot = this.slot(op.id);
        if (!slot) return fail('not-found', `There is no block ${JSON.stringify(op.id)} in the tree.`);
        const parent = slot.parent;
        if (!trusted) {
          const bounds = loseProblem(this.typeOf(parent), this.countOf(parent));
          if (bounds) return { ok: false, error: bounds };
        }
        const block = this.current(op.id);
        const children = this.children(parent);
        const index = children.indexOf(op.id);
        children.remove(op.id);
        this.forget(block);
        this.index.count -= sizeOf(block);
        this.changed = true;
        return { ok: true, inverse: inverseOf({ op: 'insert', parent, index, block }) };
      }
      case 'move': {
        const slot = this.slot(op.id);
        if (!slot) return fail('not-found', `There is no block ${JSON.stringify(op.id)} in the tree.`);
        const problem = this.parentProblem(op.parent);
        if (problem) return { ok: false, error: problem };
        const from = slot.parent;
        const to = op.parent;
        const id = op.id as string;
        const back = (index: number) => inverseOf<BlockOperation>({ op: 'move', id, parent: from, index });
        if (to === from) {
          const count = this.countOf(from);
          if (!isIndex(op.index, count - 1)) return fail('bad-index', `${JSON.stringify(op.index)} is not an index from 0 to ${count - 1}.`);
          const index = this.indexIn(from, id);
          if (index !== op.index) {
            // A container being changed moves as it is: the tree is made of its draft at the end.
            const children = this.children(from);
            children.remove(id);
            children.insert(op.index, slot.block);
            this.changed = true;
          }
          return { ok: true, inverse: back(index) };
        }
        for (let at: string | null = to; at !== null; at = (this.slots.get(at) as Slot).parent)
          if (at === id) return fail('into-itself', `The block "${id}" cannot move into itself.`);
        const count = this.countOf(to);
        if (!isIndex(op.index, count)) return fail('bad-index', `${JSON.stringify(op.index)} is not an index from 0 to ${count}.`);
        let block = slot.block;
        if (!trusted) {
          const toType = this.typeOf(to);
          const bounds = loseProblem(this.typeOf(from), this.countOf(from)) ?? takeProblem(toType, count);
          if (bounds) return { ok: false, error: bounds };
          // What the block holds is checked as it now is.
          block = this.current(id);
          const placement = placementProblem(this.context, block, this.depthsOf(block), toType, this.depthOf(to) + 1);
          if (placement) return { ok: false, error: placement };
        }
        const children = this.children(from);
        const index = children.indexOf(op.id);
        children.remove(op.id);
        this.children(to).insert(op.index, block);
        slot.parent = to;
        this.changed = true;
        return { ok: true, inverse: back(index) };
      }
      case 'replace': {
        const slot = this.slot(op.id);
        if (!slot) return fail('not-found', `There is no block ${JSON.stringify(op.id)} in the tree.`);
        const parent = slot.parent;
        const old = this.current(op.id);
        const freed = new Set<string>();
        walkBlocks([old], item => freed.add(item.id));
        let size: number;
        const given = (trusted ? op.block : snapshot(op.block)) as Block;
        if (trusted) {
          if (this.takenIn(given, freed)) return fail('duplicate-id', 'A block put back has an id that is already in the tree.');
          size = sizeOf(given);
        } else {
          const checked = blockProblem(registry, given, this.typeOf(parent), this.depthOf(parent) + 1, id => this.slots.has(id) && !freed.has(id), depthsIn);
          if (checked.error) return { ok: false, error: checked.error };
          size = checked.size;
        }
        if (this.index.count - freed.size + size > MAX_BLOCKS) return fail('too-large', `A tree holds at most ${MAX_BLOCKS} blocks.`);
        const block = adopt(given);
        this.children(parent).set(op.id, block);
        this.forget(old);
        this.remember(block, parent);
        this.index.count += size - freed.size;
        this.changed = true;
        return { ok: true, inverse: inverseOf({ op: 'replace', id: block.id, block: old }) };
      }
      case 'setAttrs': {
        const slot = this.slot(op.id);
        if (!slot) return fail('not-found', `There is no block ${JSON.stringify(op.id)} in the tree.`);
        const block = slot.block;
        if (block.kind === 'opaque') return fail('opaque', `The block "${block.id}" (${block.type}) cannot be edited.`);
        const type = registry.get(block.type);
        if (!type) return fail('bad-block', `The block type "${block.type}" is not registered.`);
        if (!isPlainObject(op.attrs)) return fail('bad-operation', 'The attributes are an object.');
        const restoring = trusted;
        const current = slot.draft ? slot.draft.attrs : block.attrs;
        const attrs: Record<string, JsonValue> = { ...current };
        const old: Record<string, JsonValue> = {};
        for (const [name, value] of Object.entries(op.attrs)) {
          if (!restoring) {
            const spec = hasOwn(type.attrs ?? {}, name) ? type.attrs?.[name] : undefined;
            if (!spec) return fail('bad-block', `"${name}" is not an attribute of "${type.name}".`);
            const problem = blockAttrProblem(spec, value);
            if (problem) return fail('bad-block', `The attribute "${name}" of "${type.name}" ${problem}.`);
          }
          old[name] = current[name];
          if (value === undefined) delete attrs[name];
          else attrs[name] = restoring ? value : frozenJson(value);
        }
        const inverse = inverseOf<BlockOperation>({ op: 'setAttrs', id: block.id, attrs: Object.freeze(old) });
        if (Object.keys(old).every(name => jsonEqual(old[name], attrs[name]))) return { ok: true, inverse };
        if (!restoring && attrsLength(type, attrs, block.kind === 'text' ? block.textType : undefined) > MAX_ATTRS_LENGTH)
          return fail('too-large', `The attributes of "${type.name}" are longer than ${MAX_ATTRS_LENGTH} characters as written.`);
        const frozen = Object.freeze(attrs);
        if (slot.draft) slot.draft.attrs = frozen;
        else {
          slot.block =
            block.kind === 'text'
              ? textBlock(block.id, block.type, frozen, block.textType, block.value)
              : block.kind === 'container'
                ? containerBlock(block.id, block.type, frozen, block.children)
                : leafBlock(block.id, block.type, frozen);
          this.children(slot.parent).set(block.id, slot.block);
        }
        this.changed = true;
        return { ok: true, inverse };
      }
      case 'setText': {
        const slot = this.slot(op.id);
        if (!slot) return fail('not-found', `There is no block ${JSON.stringify(op.id)} in the tree.`);
        const block = slot.block;
        if (block.kind !== 'text') return fail('not-text', `The block "${block.id}" (${block.type}) is not a text block.`);
        const type = registry.get(block.type);
        if (!type) return fail('bad-block', `The block type "${block.type}" is not registered.`);
        if (op.value !== undefined && typeof op.value !== 'string') return fail('bad-operation', 'The value of a text block is a string.');
        const restoring = trusted;
        if (op.textType !== undefined && !restoring) {
          const problem = textTypeProblem(type, op.textType);
          if (problem) return fail('bad-block', `The text type ${JSON.stringify(op.textType)} ${problem}.`);
        }
        const inverse = inverseOf<BlockOperation>({
          op: 'setText',
          id: block.id,
          ...(op.value !== undefined ? { value: block.value } : {}),
          ...(op.textType !== undefined ? { textType: block.textType } : {}),
        });
        const value = op.value ?? block.value;
        const textType = op.textType ?? block.textType;
        if (value === block.value && textType === block.textType) return { ok: true, inverse };
        if (!restoring && textType !== block.textType && attrsLength(type, block.attrs, textType) > MAX_ATTRS_LENGTH)
          return fail('too-large', `The attributes of "${type.name}" with the text type would be longer than ${MAX_ATTRS_LENGTH} characters as written.`);
        slot.block = textBlock(block.id, block.type, block.attrs, textType, value);
        this.children(slot.parent).set(block.id, slot.block);
        this.changed = true;
        return { ok: true, inverse };
      }
      case 'duplicate': {
        const slot = this.slot(op.id);
        if (!slot) return fail('not-found', `There is no block ${JSON.stringify(op.id)} in the tree.`);
        const parent = slot.parent;
        const bounds = takeProblem(this.typeOf(parent), this.countOf(parent));
        if (bounds) return { ok: false, error: bounds };
        const block = this.current(op.id);
        const inner = boundsProblem(this.context, block);
        if (inner) return { ok: false, error: inner };
        const size = sizeOf(block);
        if (this.index.count + size > MAX_BLOCKS) return fail('too-large', `A tree holds at most ${MAX_BLOCKS} blocks.`);
        const copy = withNewIds(block);
        const children = this.children(parent);
        children.insert(children.indexOf(op.id) + 1, copy);
        this.remember(copy, parent);
        this.index.count += size;
        this.changed = true;
        return { ok: true, inverse: inverseOf({ op: 'remove', id: copy.id }) };
      }
      default:
        return fail('bad-operation', `${JSON.stringify((op as { op?: unknown }).op)} is not an operation (insert, remove, move, replace, setAttrs, setText, duplicate).`);
    }
  }
}

/**
 * Applies operations to a tree, in order: all of them, or none. The result is a new tree that shares every block off the
 * paths to the changes (the same tree when nothing changed), with the operations that undo them, to apply in their order.
 */
export const applyOperations = (context: FormatContext, tree: BlockTree, operations: BlockOperation | readonly BlockOperation[]): OperationResult => {
  try {
    if (!isPlainObject(tree) || !Array.isArray(tree.blocks)) return fail('bad-operation', 'The tree is not a tree of blocks: { blocks: [...] }.');
    const list = Array.isArray(operations) ? operations : [operations as BlockOperation];
    const index = takeIndex(tree);
    if (!index) return fail('bad-operation', 'The tree holds two blocks with the same id.');
    const draft = new Draft(context, tree, index);
    const trust = trustOf(context);
    const before = stateOf(trust, tree);
    // The state of the draft: known while the operations are whole inverse lists made for it.
    let state = before;
    const inverse: BlockOperation[] = [];
    for (let i = 0; i < list.length;) {
      const trusted = inverseAt(trust, list, i, state);
      const end = trusted ? i + trusted.operations.length : i + 1;
      for (; i < end; i++) {
        const step = draft.apply(list[i], !!trusted);
        if (step.ok === false) return { ok: false, error: list.length > 1 ? { ...step.error, operation: i } : step.error };
        inverse.push(step.inverse);
      }
      state = trusted?.to;
    }
    const result = draft.finish();
    if (result === tree && !draft.drafted && isMade(tree)) indexes.set(tree, index);
    inverse.reverse();
    Object.freeze(inverse);
    if (result !== tree && isMade(result)) trust.states.set(result, state ?? {});
    const after = stateOf(trust, result);
    if (before && after && inverse.length) trust.inverses.set(inverse[0], { operations: inverse, from: after, to: before });
    return { ok: true, tree: result, inverse: inverse.slice() };
  } catch (thrown) {
    // Only a tree or an operation made by hand, with getters or cycles, gets here.
    return fail('bad-operation', `The operations could not be applied: ${thrown instanceof Error ? thrown.message : String(thrown)}`);
  }
};

/**
 * Where a block can move: the top level (`null`) and the containers of the tree that would take it at their end, but its
 * own parent, itself and what it holds. For the "Move to…" menu. One walk of the tree, and one of the block.
 */
export const moveTargets = (context: FormatContext, tree: BlockTree, id: string): (string | null)[] => {
  const path = pathOf(tree, id);
  if (!path) return [];
  const { registry } = context;
  let siblings = tree.blocks;
  let parent: ContainerBlock | null = null;
  for (const index of path.slice(0, -1)) {
    parent = siblings[index] as ContainerBlock;
    siblings = parent.children;
  }
  const block = siblings[path[path.length - 1]];
  const parentType = parent ? (registry.get(parent.type) ?? null) : null;
  if (loseProblem(parentType, siblings.length)) return [];
  const shape = depthsOf(context, block);
  const targets: (string | null)[] = [];
  const consider = (target: ContainerBlock | null, depth: number) => {
    const type = target ? registry.get(target.type) : null;
    if (type === undefined || target === parent) return;
    if (takeProblem(type, target ? target.children.length : tree.blocks.length)) return;
    if (!placementProblem(context, block, shape, type, depth + 1)) targets.push(target ? target.id : null);
  };
  consider(null, 0);
  const stack: [Block, number][] = [];
  for (let i = tree.blocks.length - 1; i >= 0; i--) stack.push([tree.blocks[i], 1]);
  while (stack.length) {
    const [item, depth] = stack.pop() as [Block, number];
    if (item.kind !== 'container' || item === block) continue;
    consider(item, depth);
    for (let i = item.children.length - 1; i >= 0; i--) stack.push([item.children[i], depth + 1]);
  }
  return targets;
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
    const { min = 0, max = Infinity } = type.container ?? {};
    if (block.children.length < min || block.children.length > max) return fail('incompatible', `A block "${name}" holds ${min} to ${max} blocks.`);
    for (const child of block.children) {
      const taken =
        child.kind === 'opaque'
          ? admitsName(context.registry, type, child.type) && !!opaqueDepths(context.registry, child, type)
          : !!context.registry.get(child.type) && admits(type, context.registry.get(child.type) as BlockType);
      if (!taken) return fail('incompatible', `A block "${name}" cannot hold the block "${child.id}" (${child.type}).`);
    }
    return { ok: true, block: containerBlock(block.id, name, frozen, block.children), losses };
  }
  return { ok: true, block: leafBlock(block.id, name, frozen), losses };
};

/** The position after a block (its parent, its index + 1), to insert next to it. */
export const positionAfter = (tree: BlockTree, id: string): BlockPosition | undefined => {
  const path = pathOf(tree, id);
  if (!path) return undefined;
  let parent: string | null = null;
  let blocks = tree.blocks;
  for (const index of path.slice(0, -1)) {
    parent = blocks[index].id;
    blocks = (blocks[index] as ContainerBlock).children;
  }
  return { parent, index: path[path.length - 1] + 1 };
};
