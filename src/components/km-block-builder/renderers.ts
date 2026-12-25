// How the builder draws the body of a block of a given type: the extension point of the block types that are not text
// (docs/adr/0008-block-builder.md, "Renderers"). Internal: those of the base blocks are in base-renderers.tsx, and a type of
// the page says its own with data (`render` of its definition), drawn by custom-renderers.tsx.
//
// A renderer is a set of pure functions of the block: the builder calls them on each render, and keeps the elements they
// return across renders as Stencil keeps any element (by position, or by `key`). A renderer must return the same structure
// for the same block, so that what it holds (the list of a container's children, with their editors) is not drawn anew.

import type { VNode } from '@stencil/core';
import type { Block, BlockType, ContainerBlock, LeafBlock } from '../../core/blocks';
import { isBaseBlockType } from '../../core/blocks/define';
import { BASE_RENDERERS } from './base-renderers';
import { customRenderer } from './custom-renderers';
import type { UploadState } from './upload';

/** What the builder offers the renderer of a leaf whose content is a file (the image). */
export interface BlockFileActions {
  /** The host takes files (`upload`). */
  canUpload: boolean;
  /** The upload of this block: pending, or what became of it when it did not end well. */
  upload: UploadState | undefined;
  /** The block is the selected one. */
  selected: boolean;
  /** Opens the settings of the block on one of its fields. */
  editSetting(name: string): void;
  /** Asks the user for a file, and gives it to the host. */
  choose(): void;
  /** Gives the file of a failed upload to the host again. */
  retry(): void;
  /** Cancels a pending upload, or forgets a failed one. */
  cancel(): void;
}

/** What a renderer gets: the block, its type, its label (translated), whether the user can change it, and the builder's texts. */
export interface BlockRenderContext<B extends Block = Block> {
  block: B;
  /** Its type; `undefined` for a type that is no longer registered. */
  type: BlockType | undefined;
  /** The label of its type, in the language of the builder ("Image"). */
  label: string;
  /** The user cannot change the block: the builder is `readonly` or disabled. */
  readonly: boolean;
  /** A text of the builder's `labels` (a label key), with its English fallback. */
  text(key: string, fallback: string): string;
  /** For a leaf block. */
  file?: BlockFileActions;
}

/** What drawing a part may return: elements of the vdom, a text (shown as text), or nothing. */
export type BlockRenderResult = VNode | VNode[] | string | null;

/** How to draw the blocks of a type. Every member is optional: the builder has a default for each. */
export interface BlockRenderer {
  /** The body of a leaf block (an image, a separator). Default: the label of its type. */
  leaf?(context: BlockRenderContext<LeafBlock>): BlockRenderResult;
  /** The direction of the list of a container's children: `vertical` (default) or `horizontal` (columns side by side). */
  orientation?: 'vertical' | 'horizontal';
  /**
   * The body of a container around the list of its children (`list`, drawn by the builder: its blocks, their handles and
   * toolbars, and the "+" at its end), which it must hold once, at the same place on each render. Default: the list.
   */
  container?(context: BlockRenderContext<ContainerBlock>, list: VNode): BlockRenderResult;
  /** The label of the type is not shown above the body of a container (what it draws says what it is). */
  hideLabel?: boolean;
  /** Attributes of the `<km-editor>` of a text block (`attr:spellcheck` for code: Stencil's prefix for an attribute). */
  editorAttributes?: Readonly<Record<string, string>>;
  /** Classes of the element of the block, besides the builder's (`km-block-builder__block`, `--<kind>`, `--selected`; the type is its `data-type`). */
  classes?(context: BlockRenderContext): readonly string[];
}

const renderers = new Map<string, BlockRenderer>();

/** Sets how the blocks of a type are drawn (`undefined`: the defaults). The builders draw them so from their next render. */
export const setBlockRenderer = (name: string, renderer: BlockRenderer | undefined): void => {
  if (renderer) renderers.set(name, Object.freeze({ ...renderer }));
  else renderers.delete(name);
};

/**
 * How the blocks of a type are drawn: what was set for its name, else how the base block is, for a base type only (a type of
 * the page under a base name is drawn as any other of its own), else what the `render` of the type says; `undefined` for the
 * defaults.
 */
export const blockRenderer = (name: string, type: BlockType | undefined): BlockRenderer | undefined =>
  renderers.get(name) ?? (isBaseBlockType(type) && Object.prototype.hasOwnProperty.call(BASE_RENDERERS, name) ? BASE_RENDERERS[name] : customRenderer(type));
