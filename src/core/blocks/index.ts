// The block model of the block builder (docs/adr/0007-block-model.md), the entry point `k-meleon/blocks`: block types and
// their registry, trees of blocks and their operations, the JSON form and the string value, the base block types and the
// static HTML of a tree (docs/adr/0009-base-blocks.md). Framework-free: no Stencil, no ProseMirror, nothing of the editor;
// it runs in Node.

export { BlockTypeDefinitionError, blockTypeProblems, defineBlockType } from './define';
export type { BlockTypeIssue } from './define';
export { createBlockTypeRegistry, getBlockTypeRegistry } from './registry';
export { BASE_BLOCK_TYPES, code, column, columns, heading, image, list, listItem, paragraph, quote, registerBaseBlockTypes, separator } from './base';
export { renderBlocksToHtml } from './html/render';
export type { BlocksHtml, RenderBlocksOptions } from './html/render';
export { createBlockModel } from './model';
export type { BlockModel, BlockModelOptions } from './model';
export { JSON_FORMAT, JSON_VERSION } from './json';
export { BLOCK_TYPE_NAME, MAX_ATTRS_LENGTH, MAX_BLOCKS, MAX_DEPTH, MAX_JSON_DEPTH, ROOT } from './limits';
export { admits, blockAt, emptyTree, findBlock, pathOf, positionAt, walkBlocks } from './tree';
export { positionAfter } from './operations';
export type {
  Block,
  BlockAttrs,
  BlockDocumentJson,
  BlockError,
  BlockErrorCode,
  BlockInit,
  BlockJson,
  BlockJsonResult,
  BlockOperation,
  BlockPosition,
  BlockReadResult,
  BlockResult,
  BlockTree,
  BlockType,
  BlockTypeName,
  BlockTypeRegistry,
  BlockTypeSpec,
  ContainerBlock,
  ContainerBlockSpec,
  ConversionResult,
  LeafBlock,
  OpaqueBlock,
  OperationResult,
  TextBlock,
  TextBlockSpec,
} from './types';
