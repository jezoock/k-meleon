// The block types the builder brings, so that it works with nothing registered: `paragraph`, the default block of the model
// (text outside delimiters, a value without any), a text block of any text type, plain text by default. KM-33 brings the base
// blocks (headings, lists, quotes, code, separators, columns, images) and a fuller paragraph.

import { defineBlockType } from '../../core/blocks';
import type { BlockType, BlockTypeRegistry } from '../../core/blocks';

/** A text block of any text type: the default block of the builder. */
export const paragraph = defineBlockType({
  name: 'paragraph',
  label: 'Paragraph',
  text: { defaultType: 'plain' },
});

/** The block types of the builder. */
export const BUILT_IN_BLOCK_TYPES: readonly BlockType[] = [paragraph];

/**
 * Registers the block types of the builder in a registry (the page's) where it has none of their names: a type the page
 * registered under the same name, before or after, is the one used.
 */
export const registerBuiltInBlockTypes = (registry: BlockTypeRegistry): void => {
  for (const type of BUILT_IN_BLOCK_TYPES) if (!registry.has(type.name)) registry.register(type);
};
