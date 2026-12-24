// A block model: the block types of a registry, and the block of text outside delimiters, with every function of the
// model over them. What `<km-block-builder>` (KM-32) holds.

import { TEXT_TYPE_NAME } from '../text-type-name';
import { lossCollector, parseBlocks, serializeTree, staysOpaque } from './format';
import type { FormatContext } from './format';
import { treeFromJson, treeToJson } from './json';
import { isBlockTypeName } from './limits';
import { applyOperations, convertBlock, moveTargets } from './operations';
import { getBlockTypeRegistry } from './registry';
import { createBlock, treeOf } from './tree';
import type {
  Block,
  BlockDocumentJson,
  BlockInit,
  BlockJsonResult,
  BlockOperation,
  BlockReadResult,
  BlockResult,
  BlockTree,
  BlockTypeRegistry,
  ConversionResult,
  OperationResult,
} from './types';

export interface BlockModelOptions {
  /** The block types. Default: the registry of the page (`getBlockTypeRegistry()`). */
  registry?: BlockTypeRegistry;
  /** The text block type of text outside delimiters, and of a value without any. Default `paragraph`. */
  defaultBlock?: string;
  /** The text type of that text. Default: the default of that block type. */
  defaultTextType?: string;
}

/** The functions of the block model, over the block types of a registry. Every one is pure: a tree is never changed. */
export interface BlockModel {
  readonly registry: BlockTypeRegistry;
  readonly defaultBlock: string;
  /**
   * Reads a value: its blocks, and what was lost (attributes refused for their defaults). Never throws, linear in the length
   * of the value. A value without delimiters is one block of the default type holding all of it.
   */
  parse(value: string): BlockReadResult;
  /** Writes a tree as a value. Deterministic; `parse(serialize(tree))` is the tree but for its ids. */
  serialize(tree: BlockTree): string;
  /** The JSON form of a tree. */
  toJSON(tree: BlockTree): BlockDocumentJson;
  /** Reads the JSON form of a tree from untrusted input (text or parsed). Never throws. */
  fromJSON(json: unknown): BlockJsonResult;
  /** A new block of a type, with new ids: its defaults, and what `init` gives, checked. */
  createBlock(type: string, init?: BlockInit): BlockResult;
  /** Applies operations, all or none: the new tree and the operations that undo them, or why nothing changed. */
  apply(tree: BlockTree, operations: BlockOperation | readonly BlockOperation[]): OperationResult;
  /** Where a block can move (`null`: the top level), but where it is: for the "Move to…" menu. */
  moveTargets(tree: BlockTree, id: string): (string | null)[];
  /** A block converted to another type of the same kind, keeping its id, for a `replace` operation; what it loses is reported. */
  convert(block: Block, type: string): ConversionResult;
}

/** Creates a block model. Throws a `TypeError` for a `defaultBlock` or `defaultTextType` that is not a name. */
export const createBlockModel = (options: BlockModelOptions = {}): BlockModel => {
  const registry = options.registry ?? getBlockTypeRegistry();
  const defaultBlock = options.defaultBlock ?? 'paragraph';
  if (!isBlockTypeName(defaultBlock)) throw new TypeError(`"${defaultBlock}" is not the name of a block type.`);
  if (options.defaultTextType !== undefined && !TEXT_TYPE_NAME.test(options.defaultTextType)) throw new TypeError(`"${options.defaultTextType}" is not the name of a text type.`);
  const context: FormatContext = { registry, defaultBlock, defaultTextType: options.defaultTextType };
  return {
    registry,
    defaultBlock,
    parse(value) {
      const { losses, report } = lossCollector();
      return { tree: treeOf(parseBlocks(context, value, null, 1, report)), losses };
    },
    serialize: tree => serializeTree(registry, tree),
    toJSON: tree => treeToJson(registry, tree),
    fromJSON: json => treeFromJson(context, json),
    createBlock: (type, init) => createBlock(registry, type, init, (block, parent, depth) => staysOpaque(context, block, parent, depth)),
    apply: (tree, operations) => applyOperations(context, tree, operations),
    moveTargets: (tree, id) => moveTargets(context, tree, id),
    convert: (block, type) => convertBlock(context, block, type),
  };
};
