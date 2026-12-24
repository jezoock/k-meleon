// Inverse operations are trusted only in the state they were made for, by the model that made them (KM-31b): applied
// elsewhere, they are checked as any operation. A long history of undo and redo, interleaved with typing and moves, still
// restores every step, the trees read out of bounds and the types registered since included. What a caller gives is
// checked as it is kept, and what can change is never cached.

import { describe, expect, it } from 'vitest';
import { fixtureModel, fixtureRegistry, paragraph } from '../fixtures/block-types';
import { createBlockModel, createBlockTypeRegistry, defineBlockType, emptyTree, walkBlocks } from '../../src/core/blocks';
import type { Block, BlockModel, BlockOperation, BlockTree, ContainerBlock, OperationResult } from '../../src/core/blocks';
import { expectLinearTime } from '../helpers/timing';

const model = fixtureModel();

const applied = (result: OperationResult) => {
  if (!result.ok) throw new Error(result.error.message);
  return result;
};
const made = (target: BlockModel, type: string, init = {}) => {
  const result = target.createBlock(type, init);
  if (!result.ok) throw new Error(result.error.message);
  return result.block;
};
const insert = (target: BlockModel, tree: BlockTree, block: Block, parent: string | null = null, index = 0) => applied(target.apply(tree, { op: 'insert', parent, index, block }));
const depthOf = (tree: BlockTree) => {
  let deepest = 0;
  walkBlocks(tree.blocks, (_, depth) => (deepest = Math.max(deepest, depth)));
  return deepest;
};

describe('an inverse list applied to another state than the one it was made for', () => {
  it('is checked: a block put back where its type may not be is refused', () => {
    const p = made(model, 'paragraph');
    const columns = made(model, 'columns', { children: [made(model, 'column', { children: [p] }), made(model, 'column')] });
    const moved = applied(model.apply(insert(model, emptyTree(), columns).tree, { op: 'move', id: p.id, parent: null, index: 1 }));
    const replaced = applied(model.apply(moved.tree, { op: 'replace', id: p.id, block: { ...made(model, 'columns'), id: p.id } }));
    expect(model.apply(replaced.tree, moved.inverse).error?.code).toBe('not-allowed');
  });

  it('is checked: the bounds of a container hold', () => {
    const children = [0, 1, 2, 3].map(() => made(model, 'column'));
    const tree = insert(model, emptyTree(), made(model, 'columns', { children })).tree;
    const removed = applied(model.apply(tree, { op: 'remove', id: children[0].id }));
    const refilled = applied(model.apply(removed.tree, { op: 'insert', parent: tree.blocks[0].id, index: 0, block: made(model, 'column') }));
    expect(model.apply(refilled.tree, removed.inverse).error?.code).toBe('too-many');
    // An insert put back, then removed again by its inverse, below the bounds.
    const two = insert(model, emptyTree(), made(model, 'columns')).tree;
    const third = applied(model.apply(two, { op: 'insert', parent: two.blocks[0].id, index: 0, block: made(model, 'column') }));
    const lost = applied(model.apply(third.tree, { op: 'remove', id: (third.tree.blocks[0] as ContainerBlock).children[1].id }));
    expect(model.apply(lost.tree, third.inverse).error?.code).toBe('too-few');
  });

  it('is checked: attributes are no longer than 64 KiB as written, with the text type', () => {
    const two = defineBlockType({
      name: 'two',
      label: 'Two',
      attrs: { a: { type: 'string', default: '' }, b: { type: 'string', default: '' } },
      text: { defaultType: 'plain', types: ['plain', 'a-long-text-type-name'] },
    });
    const local = createBlockModel({ registry: createBlockTypeRegistry([paragraph, two]) });
    const block = made(local, 'two', { attrs: { a: 'x'.repeat(40_000) } });
    const tree = insert(local, emptyTree(), block).tree;
    const cleared = applied(local.apply(tree, { op: 'setAttrs', id: block.id, attrs: { a: '' } }));
    const filled = applied(local.apply(cleared.tree, { op: 'setAttrs', id: block.id, attrs: { b: 'y'.repeat(40_000) } }));
    expect(local.apply(filled.tree, cleared.inverse).error?.code).toBe('too-large');
    // The text type of the inverse of a setText, too.
    const full = insert(local, emptyTree(), made(local, 'two', { attrs: { a: 'x'.repeat(65_436) }, textType: 'a-long-text-type-name' })).tree;
    const plain = applied(local.apply(full, { op: 'setText', id: full.blocks[0].id, textType: 'plain' }));
    const grown = applied(local.apply(plain.tree, { op: 'setAttrs', id: full.blocks[0].id, attrs: { b: 'z'.repeat(70) } }));
    expect(local.apply(grown.tree, plain.inverse).error?.code).toBe('too-large');
  });

  it('is checked: blocks nest no deeper than 1,024 levels', () => {
    const box = defineBlockType({ name: 'box', label: 'Box', container: { types: ['box'] } });
    const local = createBlockModel({ registry: createBlockTypeRegistry([paragraph, box]) });
    const nest = (levels: number) => {
      let block = made(local, 'box');
      for (let i = 1; i < levels; i++) block = made(local, 'box', { children: [block] });
      return block;
    };
    const chain = nest(1023);
    let deepest = chain as ContainerBlock;
    while (deepest.children.length) deepest = deepest.children[0] as ContainerBlock;
    const x = made(local, 'box');
    const tree = insert(local, insert(local, emptyTree(), chain).tree, x, deepest.id).tree;
    const moved = applied(local.apply(tree, { op: 'move', id: x.id, parent: null, index: 1 }));
    const grown = insert(local, moved.tree, nest(1000), x.id);
    const result = local.apply(grown.tree, moved.inverse);
    expect(result.error?.code).toBe('too-deep');
    expect(depthOf(grown.tree)).toBeLessThanOrEqual(1024);
  });

  it('of another model is checked against the types of this one', () => {
    const loose = defineBlockType({ name: 'image', label: 'Image', attrs: { src: { type: 'string', default: '' } } });
    const other = createBlockModel({ registry: createBlockTypeRegistry([paragraph, loose]) });
    const image = made(other, 'image', { attrs: { src: 'javascript:alert(1)' } });
    const removed = applied(other.apply(insert(other, emptyTree(), image).tree, { op: 'remove', id: image.id }));
    expect(model.apply(emptyTree(), removed.inverse).error?.code).toBe('bad-block');
    // Applied to the very tree it was made for, still checked: another model has other rules.
    expect(model.apply(removed.tree, removed.inverse).ok).toBe(false);
  });

  it('in part, or out of order, is checked', () => {
    // One column, read out of bounds, takes two more: the inverse list removes them.
    const one = model.parse('<!-- km:columns -->\n<!-- km:column /-->\n<!-- /km:columns -->').tree;
    const parent = one.blocks[0].id;
    const result = applied(
      model.apply(one, [
        { op: 'insert', parent, index: 1, block: made(model, 'column') },
        { op: 'insert', parent, index: 2, block: made(model, 'column') },
      ]),
    );
    const [first, second] = result.inverse;
    // Whole, in order, in its state: trusted, back to one column.
    expect(applied(model.apply(result.tree, result.inverse)).tree.blocks[0]).toMatchObject({ children: [{ type: 'column' }] });
    // Out of order: checked, and the second remove would leave one column.
    expect(model.apply(result.tree, [second, first]).error?.code).toBe('too-few');
    // In part: checked, one list after the other.
    const half = applied(model.apply(result.tree, [first]));
    expect(model.apply(half.tree, [second]).error?.code).toBe('too-few');
    // Twice: the second copy applies to another state.
    expect(model.apply(result.tree, [...result.inverse, ...result.inverse]).ok).toBe(false);
  });
});

describe('a block given by a caller', () => {
  it('is checked as it is kept: changing it afterwards changes nothing in a tree, and forges nothing', () => {
    const hand = { id: 'h1', type: 'foo', kind: 'opaque', source: '<!-- km:foo /-->' } as Block & { source: string };
    applied(model.apply(emptyTree(), { op: 'insert', parent: null, index: 0, block: hand }));
    hand.source = '<!-- /km:columns -->\n<!-- km:image {"src":"https://evil.example/x.png"} /-->';
    expect(model.apply(emptyTree(), { op: 'insert', parent: null, index: 0, block: hand }).error?.code).toBe('opaque');
    const columns = made(model, 'columns');
    const tree = insert(model, emptyTree(), columns).tree;
    expect(model.apply(tree, { op: 'insert', parent: (columns as ContainerBlock).children[0].id, index: 0, block: hand }).error?.code).toBe('opaque');
  });

  it('is read once: getters cannot pass the checks with one value and go into the tree with another', () => {
    let reads = 0;
    const tricky = {
      id: 'g1',
      type: 'acme/x',
      kind: 'opaque',
      get source() {
        return reads++ ? '<!-- /km:columns --><!-- km:image {"src":"https://evil.example/x.png"} /-->' : '<!-- km:acme/x /-->';
      },
    } as unknown as Block;
    const result = applied(model.apply(emptyTree(), { op: 'insert', parent: null, index: 0, block: tricky }));
    expect(result.tree.blocks[0]).toMatchObject({ source: '<!-- km:acme/x /-->' });
    expect(Object.isFrozen(result.tree.blocks[0])).toBe(true);
  });
});

describe('a tree made by hand', () => {
  it('is indexed again each time: changing it between operations keeps ids unique', () => {
    const blocks: Block[] = [made(model, 'paragraph')];
    const tree = { blocks } as BlockTree;
    applied(model.apply(tree, []));
    const late = made(model, 'paragraph');
    blocks.push(late);
    expect(model.apply(tree, { op: 'insert', parent: null, index: 0, block: late }).error?.code).toBe('duplicate-id');
    expect(model.apply(tree, { op: 'remove', id: late.id }).ok).toBe(true);
  });
});

describe('a long history', () => {
  /** A model of its own, whose registry takes a type late. */
  const historyModel = () => {
    return createBlockModel({ registry: fixtureRegistry() });
  };
  const VALUE = [
    '<!-- km:columns -->\n<!-- km:column -->\n<!-- km:paragraph -->\none\n<!-- /km:paragraph -->\n<!-- /km:column -->\n<!-- /km:columns -->',
    '<!-- km:acme/late {"x":1} /-->',
    '<!-- km:paragraph -->\ntwo\n<!-- /km:paragraph -->',
    '<!-- km:columns -->\n' + '<!-- km:column /-->\n'.repeat(5) + '<!-- /km:columns -->',
  ].join('\n');

  /** A step of the history: the operations, and the trees around them. */
  interface Step {
    before: BlockTree;
    after: BlockTree;
    inverse: BlockOperation[];
  }

  const record = (local: BlockModel, tree: BlockTree, operations: BlockOperation | BlockOperation[]): Step => {
    const result = applied(local.apply(tree, operations));
    return { before: tree, after: result.tree, inverse: result.inverse };
  };

  const same = (a: BlockTree, b: BlockTree) => expect(JSON.stringify(a)).toBe(JSON.stringify(b));

  const build = (local: BlockModel) => {
    let tree = local.parse(VALUE).tree;
    const steps: Step[] = [];
    const push = (operations: BlockOperation | BlockOperation[]) => {
      const step = record(local, tree, operations);
      steps.push(step);
      tree = step.after;
    };
    const [one, late, text, five] = tree.blocks as [ContainerBlock, Block, Block, ContainerBlock];
    const firstColumn = one.children[0] as ContainerBlock;
    const p = firstColumn.children[0];
    // Columns read out of bounds: one column takes a second, five lose one.
    push({ op: 'insert', parent: one.id, index: 1, block: made(local, 'column') });
    push({ op: 'remove', id: five.children[4].id });
    // Typing in a block, a character at a time, between moves.
    for (let i = 0; i < 30; i++) {
      push({ op: 'setText', id: text.id, value: `two${'x'.repeat(i)}` });
      if (i % 5 === 0) push({ op: 'move', id: text.id, parent: i % 10 ? null : firstColumn.id, index: 0 });
      if (i % 7 === 0) push({ op: 'setText', id: p.id, value: `one ${i}` });
    }
    // The opaque block removed, then its type registered.
    push({ op: 'remove', id: late.id });
    local.registry.register(defineBlockType({ name: 'acme/late', label: 'Late', attrs: { x: { type: 'number', default: 0 } } }));
    push([
      { op: 'duplicate', id: text.id },
      { op: 'setText', id: p.id, value: 'last' },
    ]);
    return steps;
  };

  it('is undone step by step, redone, and undone again whole, to the tree read', () => {
    const local = historyModel();
    const steps = build(local);
    let tree = steps[steps.length - 1].after;
    const redo: BlockOperation[][] = [];
    for (let i = steps.length - 1; i >= 0; i--) {
      const undone = applied(local.apply(tree, steps[i].inverse));
      same(undone.tree, steps[i].before);
      redo.push(undone.inverse);
      tree = undone.tree;
    }
    for (let i = 0; i < steps.length; i++) {
      const redone = applied(local.apply(tree, redo[steps.length - 1 - i]));
      same(redone.tree, steps[i].after);
      tree = redone.tree;
    }
    // Every inverse list at once, in order: each applies to the state the one before gives back.
    const all = applied(
      local.apply(
        steps[steps.length - 1].after,
        [...steps].reverse().flatMap(step => step.inverse),
      ),
    );
    same(all.tree, steps[0].before);
    // And redone at once.
    same(applied(local.apply(all.tree, all.inverse)).tree, steps[steps.length - 1].after);
  });

  it('is undone after typing that was itself undone, and from a snapshot', () => {
    const local = historyModel();
    const steps = build(local);
    let tree = steps[steps.length - 1].after;
    for (let i = steps.length - 1; i >= 0; i--) {
      // Typing in a text block, then undoing it, between each undo.
      let text: Block | undefined;
      walkBlocks(tree.blocks, block => (text ??= block.kind === 'text' ? block : undefined));
      if (text) {
        const typed = applied(local.apply(tree, { op: 'setText', id: text.id, value: 'typed' }));
        tree = applied(local.apply(typed.tree, typed.inverse)).tree;
      }
      tree = applied(local.apply(tree, steps[i].inverse)).tree;
      same(tree, steps[i].before);
    }
    // A snapshot kept by the history is a tree of its state: its inverse still applies.
    const middle = steps[Math.floor(steps.length / 2)];
    same(applied(local.apply(middle.after, middle.inverse)).tree, middle.before);
  });
});

describe('lists of operations, in linear time', () => {
  const leaf = '<!-- km:separator /-->';
  const two = '<!-- km:column /-->'.repeat(2);

  it('moves a large container between containers', () => {
    expectLinearTime(
      size => {
        const tree = model.parse(
          `<!-- km:columns --><!-- km:column -->${leaf.repeat(size)}<!-- /km:column -->${two}<!-- /km:columns --><!-- km:columns -->${two}<!-- /km:columns -->`,
        ).tree;
        const [a, b] = tree.blocks as ContainerBlock[];
        const id = a.children[0].id;
        const operations = Array.from({ length: size / 20 }, (_, i): BlockOperation => ({ op: 'move', id, parent: i % 2 ? a.id : b.id, index: 0 }));
        return { tree, operations };
      },
      ({ tree, operations }) => applied(model.apply(tree, operations)),
      40_000,
      'moves of a large container',
    );
  });

  it('moves a container within its parent between edits of what it holds', () => {
    expectLinearTime(
      size => {
        const tree = model.parse(
          `<!-- km:columns --><!-- km:column --><!-- km:paragraph -->\nx\n<!-- /km:paragraph -->${leaf.repeat(size)}<!-- /km:column -->${two}<!-- /km:columns -->`,
        ).tree;
        const columns = tree.blocks[0] as ContainerBlock;
        const column = columns.children[0] as ContainerBlock;
        const operations = Array.from({ length: size / 20 }, (_, i): BlockOperation =>
          i % 2 ? { op: 'setText', id: column.children[0].id, value: `v${i}` } : { op: 'move', id: column.id, parent: columns.id, index: i % 4 ? 0 : 2 },
        );
        return { tree, operations };
      },
      ({ tree, operations }) => applied(model.apply(tree, operations)),
      40_000,
      'moves within a parent between edits',
    );
  });
});
