// Reading again the blocks a tree could not read, once their types are registered: for a builder that was on the page
// before `registerBlockType()` (docs/adr/0010-custom-block-types.md). Internal, pure and without the DOM.

import { containerBlock, leafBlock, textBlock, walkBlocks } from './tree';
import type { Block, BlockTree, BlockTypeRegistry } from './types';

/** Whether a tree has a block kept as source whose type the registry now has. */
export const hasRevivable = (registry: BlockTypeRegistry, tree: BlockTree): boolean => {
  let found = false;
  walkBlocks(tree.blocks, block => {
    if (block.kind === 'opaque' && registry.has(block.type)) found = true;
  });
  return found;
};

const withId = (block: Block, id: string): Block => {
  switch (block.kind) {
    case 'text':
      return textBlock(id, block.type, block.attrs, block.textType, block.value);
    case 'container':
      return containerBlock(id, block.type, block.attrs, block.children);
    case 'leaf':
      return leafBlock(id, block.type, block.attrs);
    default:
      return block;
  }
};

/**
 * The blocks of the same value read twice, `before` and `after` a registration: what did not change is the block of before,
 * the same object, and a block now read has the id it had as source, so that a builder keeps its elements and its focus.
 * `before` itself when nothing changed.
 */
export const keepIds = (before: readonly Block[], after: readonly Block[]): readonly Block[] => {
  // Another number of blocks (a bound reached): nothing to pair.
  if (before.length !== after.length) return after;
  let changed = false;
  const blocks = before.map((old, index) => {
    const read = after[index];
    let block = old;
    if (old.kind === 'opaque') block = read.kind === 'opaque' ? old : withId(read, old.id);
    else if (old.kind === 'container' && read.kind === 'container') {
      const children = keepIds(old.children, read.children);
      if (children !== old.children) block = containerBlock(old.id, old.type, old.attrs, children);
    }
    if (block !== old) changed = true;
    return block;
  });
  return changed ? blocks : before;
};
