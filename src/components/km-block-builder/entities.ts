// The linked entities of a page of blocks (`<km-block-builder>.getEntities()`): read from the model, that is from the value of
// each text block in its text type, so that it does not depend on the editors, whether drawn, loaded or not. Blocks are read in
// the order of the page, containers included. An opaque block (a type the page does not have) is its source, not text of a
// type: it is not read.

import { walkBlocks } from '../../core/blocks';
import type { Block, BlockTree } from '../../core/blocks';
import { entitiesOf } from '../../core/entity';
import type { Entity } from '../../core/entity';
import { readValue } from '../../core/format';
import type { TextTypeRegistry } from '../../core/registry';

/** The entities of the text blocks of a tree, in order; the text types that are not loaded yet are loaded first. */
export const entitiesOfBlocks = async (tree: BlockTree, registry: TextTypeRegistry): Promise<Entity[]> => {
  // The tree as it is now: a change made while a type loads is for the next call.
  const texts: Extract<Block, { kind: 'text' }>[] = [];
  walkBlocks(tree.blocks, block => {
    if (block.kind === 'text') texts.push(block);
  });
  // A type that cannot be loaded leaves its blocks out: their editors read them as plain text, which has no entity.
  await Promise.all([...new Set(texts.map(block => block.textType))].map(name => registry.load(name).catch(() => undefined)));
  return texts.flatMap(block => {
    const type = registry.get(block.textType);
    return type ? entitiesOf(readValue(type, block.value, { resolveType: name => registry.get(name) })) : [];
  });
};
