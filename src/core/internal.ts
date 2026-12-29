// What the parts of k-meleon tell each other beside the public contracts (src/core/plugin.ts): the engine, the block builder
// and `characterNames()` of `k-meleon/autocomplete`, which bundles its copy of this module. Neither exported by `k-meleon` nor
// part of its API: a plugin or a host of an application has neither (docs/adr/0011-autocomplete.md, "Amendment (KM-46)").

import type { KmDocument } from './document';

/**
 * A member of an `EditorUpdate` of the user that changed the document: where the one textblock that holds every change starts,
 * in the new document; absent when the changes reach further (another block, several, the structure of the document). A
 * symbol of the registry of the page, as the entry points are bundles of their own.
 */
export const CHANGED_TEXTBLOCK: unique symbol = Symbol.for('k-meleon.changed-textblock');

/** The event a plugin dispatches on the element of its editor (bubbling) to read the page around it: a block builder answers. */
export const PAGE_BLOCKS_EVENT = 'kmPageBlocks';

/** The text blocks of the page that are of one text type, as the block builder gives them. */
export interface PageBlocks {
  /**
   * Its blocks of that type, in the order of the page, drawn or not. Each is an object that stays the same while the block
   * does not change: what was read of it can be kept under it.
   */
  blocks: readonly object[];
  /** The index of the block of the editor that asks. */
  own: number;
  /** The document of a block, read from its value. */
  read(index: number): KmDocument;
}

/** The `detail` of `PAGE_BLOCKS_EVENT`. */
export interface PageBlocksDetail {
  textType: string;
  /** Set by the builder, during the dispatch. */
  page?: PageBlocks;
}
