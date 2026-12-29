// The editor that takes the keys of a new block until the new block has its own. Enter changes the tree at once, but the
// builder draws the new block, and its editor loads, frames later: the keys typed meanwhile would land at the end of the block
// Enter was pressed in. So the focus stays where it is, and that editor stands in for the new block: at the first key, it
// shows the content of the new block, caret at the start, and what it takes is the text of that block; once the editor of the
// new block can take the focus, it gets the content, the caret and the focus, and the stand-in is given its own content back.
// Without a key in between, nothing shows. A real editor takes the keys, so that an input method and an on-screen keyboard
// work as anywhere else. Here: what is kept about it, and what is drawn, without the DOM.

import type { Block, BlockModel, BlockTree } from '../../core/blocks';
import type { CarriedContent } from '../../engine';
import { indexTree } from './structure';

/** A block that Enter took out of the tree (an empty item that leaves its list), and where it was. */
export interface Leaving {
  parent: string | null;
  index: number;
  block: Block;
}

export interface StandIn {
  /** The editor that had the focus when Enter was pressed. */
  editor: HTMLKmEditorElement;
  /** The block it is drawn in. */
  home: string;
  /** The new block, whose keys it takes. */
  block: string;
  /** What it had before it took the content of the new block, to get back; `undefined` until a key comes. */
  own?: CarriedContent;
  /** Set when the block it is drawn in is no longer in the tree: it is drawn still, out of sight, while its editor has the focus. */
  leaving?: Leaving;
}

/**
 * What to go on drawing so that the editor of a block stays on the page: the block, or the outermost container around it,
 * that `after` no longer has. `undefined` when `after` still has the block.
 */
export const leavingOf = (before: BlockTree, after: BlockTree, id: string): Leaving | undefined => {
  const old = indexTree(before).places;
  const kept = indexTree(after).places;
  let gone: Leaving | undefined;
  for (let place = old.get(id); place && !kept.has(place.block.id); place = place.parent ? old.get(place.parent.id) : undefined)
    gone = { parent: place.parent?.id ?? null, index: place.index, block: place.block };
  return gone;
};

/** The tree as it is drawn: with the block that is leaving back where it was, where the rules take it there. */
export const drawnTree = (model: BlockModel, tree: BlockTree, leaving: Leaving | undefined): BlockTree => {
  if (!leaving) return tree;
  const result = model.apply(tree, { op: 'insert', parent: leaving.parent, index: leaving.index, block: leaving.block });
  return result.ok ? result.tree : tree;
};
