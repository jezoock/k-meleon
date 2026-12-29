// The text blocks of the page that are of the text type of one of them, for a plugin of its editor that reads the page
// (`characterNames()`: the characters of every screenplay block): from the model, so that it does not depend on the editors,
// drawn or not, as `getEntities()` (entities.ts). The blocks of the tree are its own objects, which a change replaces: what is
// read of one is kept under it.

import { walkBlocks } from '../../core/blocks';
import type { BlockTree, TextBlock } from '../../core/blocks';
import { readValue } from '../../core/format';
import type { PageBlocks } from '../../core/internal';
import type { TextTypeRegistry } from '../../core/registry';

/** The text blocks of a tree of one text type, in the order of the page, `id` among them; `undefined` if it is not. */
export const pageBlocksOf = (tree: BlockTree, id: string, textType: string, registry: TextTypeRegistry): PageBlocks | undefined => {
  const blocks: TextBlock[] = [];
  let own = -1;
  walkBlocks(tree.blocks, block => {
    if (block.kind !== 'text' || block.textType !== textType) return;
    if (block.id === id) own = blocks.length;
    blocks.push(block);
  });
  // The type of an editor that asks is loaded.
  const type = registry.get(textType);
  if (own < 0 || !type) return undefined;
  return { blocks, own, read: index => readValue(type, blocks[index].value, { resolveType: name => registry.get(name) }) };
};
