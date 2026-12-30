// What the builder draws while an editor stands in for a new block, without the DOM.

import { describe, expect, it } from 'vitest';
import type { Block, BlockTree } from '../../core/blocks';
import { fixtureModel } from '../../../test/fixtures/block-types';
import { drawnTree, leavingOf } from './stand-in';

const p = (text: string) => `<!-- km:paragraph -->\n${text}\n<!-- /km:paragraph -->`;
const columns = (...items: string[]) => `<!-- km:columns -->\n${items.map(item => `<!-- km:column -->\n${item}\n<!-- /km:column -->`).join('\n')}\n<!-- /km:columns -->`;

const model = fixtureModel();
const read = (value: string) => model.parse(value).tree;
const childrenOf = (block: Block) => (block.kind === 'container' ? block.children : []);
const applied = (tree: BlockTree, operation: Parameters<typeof model.apply>[1]) => {
  const result = model.apply(tree, operation);
  if (!result.ok) throw new Error(result.error.message);
  return result.tree;
};

describe('the block that stays on the page for its editor', () => {
  it('is none when the tree still has the block', () => {
    const tree = read(`${p('A')}\n${p('B')}`);
    const [a, b] = tree.blocks;
    expect(leavingOf(tree, applied(tree, { op: 'remove', id: b.id }), a.id)).toBeUndefined();
    expect(drawnTree(model, tree, undefined)).toBe(tree);
  });

  it('is the block, where it was, and is drawn there', () => {
    const tree = read(`${p('A')}\n${p('B')}\n${p('C')}`);
    const [, b] = tree.blocks;
    const after = applied(tree, { op: 'remove', id: b.id });
    const leaving = leavingOf(tree, after, b.id);
    expect(leaving).toEqual({ parent: null, index: 1, block: b });
    expect(drawnTree(model, after, leaving).blocks.map(block => block.id)).toEqual(tree.blocks.map(block => block.id));
  });

  it('is the outermost container that went with it', () => {
    const tree = read(`${p('A')}\n${columns(p('B'), p('C'))}`);
    const [a, row] = tree.blocks;
    const inner = childrenOf(childrenOf(row)[0])[0];
    const after = applied(tree, { op: 'remove', id: row.id });
    const leaving = leavingOf(tree, after, inner.id);
    expect(leaving).toEqual({ parent: null, index: 1, block: row });
    expect(drawnTree(model, after, leaving).blocks.map(block => block.id)).toEqual([a.id, row.id]);
  });

  it('is left out where the rules no longer take it', () => {
    const tree = read(columns(p('B'), p('C')));
    const [row] = tree.blocks;
    const [first] = childrenOf(row);
    const empty = read('');
    // Its container is gone too: nothing is drawn for it rather than a tree the model refuses.
    expect(drawnTree(model, empty, { parent: row.id, index: 0, block: first })).toBe(empty);
  });
});
