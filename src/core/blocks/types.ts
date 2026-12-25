// The shapes of the block model of the block builder (docs/adr/0007-block-model.md): block types, blocks, trees,
// operations and their results. Types only.

import type { JsonValue } from '../document';
import type { ContentLoss } from '../editor';
import type { AttrSpec } from '../schema';

/** The name of a block type: kebab-case, with an optional namespace (`paragraph`, `columns`, `acme/pricing-table`). */
export type BlockTypeName = string;

/** The attributes of a block: every attribute its type declares, with its value. */
export type BlockAttrs = Readonly<Record<string, JsonValue>>;

/** What makes a block type a text block: one text, of one text type, edited by its own `<km-editor>`. */
export interface TextBlockSpec {
  /** The text type of a new block (`plain`, `markdown`). */
  defaultType: string;
  /** The text types a block may have; it includes `defaultType`. Default: any. */
  types?: readonly string[];
}

/** What makes a block type a container: the blocks it holds. */
export interface ContainerBlockSpec {
  /** The block types it takes as children. */
  types?: readonly BlockTypeName[];
  /** The groups of block types it takes as children (`content`). */
  groups?: readonly string[];
  /** The fewest children it has. Default 0. */
  min?: number;
  /** The most children it has. Default: no limit. */
  max?: number;
}

/**
 * What a renderer of a block type returns: data, never markup. An element is a plain object, a string (or a number) a text,
 * a list its items, and `false`, `null` and `undefined` nothing. Whatever it says goes through one allow-list of elements
 * and attributes, with URLs checked and everything escaped (html/nodes.ts): no `script`, no `style`, no event handler.
 */
export type BlockHtml =
  | string
  | number
  | false
  | null
  | undefined
  | readonly BlockHtml[]
  | {
      readonly tag: string;
      /** `class`, `href` and `title` (`a`), `src`, `alt`, `title`, `width` and `height` (`img`), `start` (`ol`). */
      readonly attrs?: Readonly<Record<string, string | number | undefined>>;
      readonly children?: readonly BlockHtml[];
    };

/** What a renderer gets of a block. */
export interface BlockRenderingInput {
  /** Every attribute of the type, each with a value the type allows: the block's, else the default. */
  readonly attrs: BlockAttrs;
}

/** What `render.html` gets: the block, and the places where what it holds goes. */
export interface BlockHtmlInput extends BlockRenderingInput {
  /**
   * What a container holds, or the text of a text block as blocks (`<p>`, lists…): put it where it goes, as a child. It is
   * a placeholder, written once. `undefined` when there is nothing.
   */
  readonly content?: BlockHtml;
  /** The text of a text block as inline content, for an element that holds text only (`<h3>`): instead of `content`. */
  readonly inline?: BlockHtml;
}

/**
 * How the blocks of a type of your own are drawn (docs/adr/0010-custom-block-types.md): pure functions of the block, without
 * the DOM, so that a server writes the same HTML. The input is untrusted data. A function that throws, returns something
 * that is not `BlockHtml`, returns too much or leaves out what the block holds is set aside for that block: it is drawn as
 * one of a type without renderers.
 */
export interface BlockRendering {
  /** The static HTML of a block (`renderBlocksToHtml()`). */
  html?(block: BlockHtmlInput): BlockHtml;
  /**
   * In the builder, an inert preview: the body of a leaf, or what a container shows above its blocks. Links are not links
   * there. Not for a text block, whose body is its editor. Nothing: the label of the type.
   */
  preview?(block: BlockRenderingInput): BlockHtml;
  /** In the builder, more classes on the element of the block, for the stylesheet of the page. */
  classes?(block: BlockRenderingInput): readonly string[];
  /** In the builder, the direction of the blocks of a container: `vertical` (default) or `horizontal`. */
  orientation?: 'vertical' | 'horizontal';
}

/**
 * A block type, as `defineBlockType()` takes it. A block type is a text block (`text`), a container (`container`), or a
 * leaf, with attributes only (neither).
 */
export interface BlockTypeSpec {
  name: BlockTypeName;
  /** The name shown in menus, in English. */
  label: string;
  /** A sentence shown under the label in menus. */
  description?: string;
  /** The groups it belongs to, which containers name. Default `['content']`. */
  groups?: readonly string[];
  /**
   * Its attributes, checked as those of text types (`src/core/attrs.ts`): `format: 'url'` holds safe URLs only. An attribute
   * without a default is required. `textType` is not a name for one.
   */
  attrs?: Readonly<Record<string, AttrSpec>>;
  text?: TextBlockSpec;
  container?: ContainerBlockSpec;
  /** The container types it may be in; `root` is the top level of the tree. Default: anywhere a container takes it, and the top level. */
  parents?: readonly BlockTypeName[];
  /** How its blocks are drawn, in the static HTML and in the builder. Default: its text or its blocks in a `<div>`, a leaf not at all. */
  render?: BlockRendering;
}

/** A block type checked and frozen by `defineBlockType()`. */
export type BlockType = Readonly<BlockTypeSpec>;

/** The registry of block types of a page or of a builder. */
export interface BlockTypeRegistry {
  /**
   * Registers a block type, checked as `defineBlockType()` checks it (a `BlockTypeDefinitionError`). Registering a name again
   * replaces it for what reads or checks blocks from then on; the built-in types cannot be replaced.
   */
  register(type: BlockTypeSpec): void;
  has(name: BlockTypeName): boolean;
  get(name: BlockTypeName): BlockType | undefined;
  /** The registered names: the built-in ones first, then in order of registration. */
  names(): BlockTypeName[];
}

interface BlockBase {
  /** Its runtime id: unique in its tree, never serialized. */
  readonly id: string;
  readonly type: BlockTypeName;
}

/** A block of text: its source in the syntax of its text type, kept as it is. */
export interface TextBlock extends BlockBase {
  readonly kind: 'text';
  readonly attrs: BlockAttrs;
  readonly textType: string;
  readonly value: string;
}

/** A block that holds blocks. */
export interface ContainerBlock extends BlockBase {
  readonly kind: 'container';
  readonly attrs: BlockAttrs;
  readonly children: readonly Block[];
}

/** A block with attributes only (a separator, an image). */
export interface LeafBlock extends BlockBase {
  readonly kind: 'leaf';
  readonly attrs: BlockAttrs;
}

/**
 * A block the model keeps but cannot edit: of a type that is not registered, where its type may not be, or with attributes
 * it cannot have. `source` is the text it was read from, from its opening delimiter to its closing one, written back as it is.
 */
export interface OpaqueBlock extends BlockBase {
  readonly kind: 'opaque';
  readonly source: string;
}

export type Block = TextBlock | ContainerBlock | LeafBlock | OpaqueBlock;

/** A tree of blocks: the content of a builder. */
export interface BlockTree {
  readonly blocks: readonly Block[];
}

/** Where a block is or goes: in a container (its id), or at the top level (`null`), at an index of its children. */
export interface BlockPosition {
  parent: string | null;
  index: number;
}

/** What a new block has; the rest takes its defaults. */
export interface BlockInit {
  attrs?: Readonly<Record<string, JsonValue>>;
  textType?: string;
  value?: string;
  children?: readonly Block[];
}

/** An operation on a tree, as data. Blocks are named by id. */
export type BlockOperation =
  /** Inserts a block at a position. */
  | { op: 'insert'; parent: string | null; index: number; block: Block }
  /** Removes a block, with what it holds. */
  | { op: 'remove'; id: string }
  /** Moves a block to a position: `index` is its index there once it has left its place. Within a container or across containers. */
  | { op: 'move'; id: string; parent: string | null; index: number }
  /** Puts another block in the place of a block (a block converted to another type: `model.convert()`). */
  | { op: 'replace'; id: string; block: Block }
  /** Sets attributes of a block; the others keep their values. */
  | { op: 'setAttrs'; id: string; attrs: Readonly<Record<string, JsonValue>> }
  /** Sets the text and/or the text type of a text block. */
  | { op: 'setText'; id: string; value?: string; textType?: string }
  /** Inserts a copy of a block after it, with new ids. */
  | { op: 'duplicate'; id: string };

/** Why an operation was refused. */
export type BlockErrorCode =
  | 'bad-operation'
  | 'not-found'
  | 'bad-index'
  | 'bad-block'
  | 'not-allowed'
  | 'too-few'
  | 'too-many'
  | 'into-itself'
  | 'duplicate-id'
  | 'not-text'
  | 'opaque'
  | 'too-deep'
  | 'too-large'
  | 'incompatible';

export interface BlockError {
  code: BlockErrorCode;
  /** What is wrong, in English. */
  message: string;
  /** The index of the operation that was refused, in a list. */
  operation?: number;
}

/** What `apply()` did: the new tree and the operations that undo it, or why nothing was done. */
export type OperationResult = { ok: true; tree: BlockTree; inverse: BlockOperation[]; error?: undefined } | { ok: false; error: BlockError; tree?: undefined; inverse?: undefined };

/** A block made, or why not. */
export type BlockResult = { ok: true; block: Block; error?: undefined } | { ok: false; error: BlockError; block?: undefined };

/** A block converted to another type, with what it could not keep, or why not. */
export type ConversionResult = { ok: true; block: Block; losses: ContentLoss[]; error?: undefined } | { ok: false; error: BlockError; block?: undefined };

/** What was read: the tree, and what could not be kept as it was (attributes dropped for their defaults, blocks past a bound). */
export interface BlockReadResult {
  tree: BlockTree;
  losses: ContentLoss[];
}

/** What `fromJSON()` read, or why it read nothing. */
export type BlockJsonResult = ({ ok: true; error?: undefined } & BlockReadResult) | { ok: false; error: string; tree?: undefined };

/** A block of the JSON form. */
export type BlockJson =
  | { type: string; attrs?: Record<string, JsonValue>; textType: string; value: string }
  | { type: string; attrs?: Record<string, JsonValue>; children: BlockJson[] }
  | { type: string; attrs?: Record<string, JsonValue> }
  | { type: string; source: string };

/** The JSON form of a tree. */
export interface BlockDocumentJson {
  format: 'k-meleon/blocks';
  version: 1;
  blocks: BlockJson[];
}
