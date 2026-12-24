// Round trips over random trees: trees made by random operations (with content that looks like delimiters, opaque blocks,
// every block type of the fixtures) are written and read back as themselves, in the string format and in JSON, and the
// inverse operations give back the tree they started from. Random values, however broken, read into a tree that writes a
// fixed point, and keep their text.

import { describe, expect, it } from 'vitest';
import { fixtureModel } from '../../../test/fixtures/block-types';
import { walkBlocks } from './tree';
import type { Block, BlockOperation, BlockTree, ContainerBlock } from './types';

const model = fixtureModel();

/** A seeded generator of numbers in [0, 1). */
const generator = (seed: number) => {
  let state = seed;
  return () => (state = (state * 48271) % 2147483647) / 2147483647;
};
type Random = () => number;
const pick = <T>(random: Random, items: readonly T[]): T => items[Math.floor(random() * items.length)];

const FRAGMENTS = [
  'a',
  'word',
  ' ',
  '\n',
  '\r\n',
  '\r',
  '\t',
  '<!--',
  '-->',
  '--',
  '<!-- km:paragraph -->',
  '<!-- /km:paragraph -->',
  '<!-- /km:column -->',
  '<!-- km:columns {"a":1} -->',
  '<!--\\ km:x',
  '<!--\\\\ /km:',
  '\\',
  '{"textType":"html"}',
  '**b**',
  '<p>x</p>',
  'é',
  '😀',
  '\u2028',
];
const text = (random: Random) => Array.from({ length: Math.floor(random() * 7) }, () => pick(random, FRAGMENTS)).join('');

/** A tree to start from: with unknown, misplaced and invalid blocks, text in columns, and the fixtures. */
const START = model.parse(`<!-- km:heading {"level":3} -->
H
<!-- /km:heading -->
<!-- km:columns -->
loose text
<!-- km:column -->
<!-- km:paragraph -->A<!-- /km:paragraph -->
<!-- km:acme/unknown {"x":"<!--"} -->inner<!-- km:paragraph -->p<!-- /km:paragraph --><!-- /km:acme/unknown -->
<!-- /km:column -->
<!-- km:column -->
<!-- km:columns --><!-- km:column /--><!-- km:column /--><!-- /km:columns -->
<!-- /km:column -->
<!-- /km:columns -->
<!-- km:separator -->text in a leaf<!-- /km:separator -->
<!-- km:acme/open -->`).tree;

/** The blocks of a tree, with their parents. */
const entries = (tree: BlockTree) => {
  const list: { block: Block; parent: string | null }[] = [];
  const visit = (blocks: readonly Block[], parent: string | null) => {
    for (const block of blocks) {
      list.push({ block, parent });
      if (block.kind === 'container') visit(block.children, block.id);
    }
  };
  visit(tree.blocks, null);
  return list;
};

const newBlock = (random: Random): Block | undefined => {
  const type = pick(random, ['paragraph', 'heading', 'separator', 'image', 'columns', 'column']);
  const init =
    type === 'paragraph'
      ? { value: text(random), textType: pick(random, ['plain', 'markdown', 'html']) }
      : type === 'heading'
        ? { value: text(random), attrs: { level: 1 + Math.floor(random() * 6) } }
        : type === 'image'
          ? { attrs: { src: pick(random, ['', '/a.png', 'https://e.invalid/--><x>']), alt: pick(random, ['', 'alt --> <!-- km:x', '"quoted"']) } }
          : {};
  const result = model.createBlock(type, init);
  return result.ok ? result.block : undefined;
};

/** A random operation on a tree, which may be refused. */
const randomOperation = (random: Random, tree: BlockTree): BlockOperation | undefined => {
  const all = entries(tree);
  const containers = [null, ...all.filter(entry => entry.block.kind === 'container').map(entry => entry.block.id)];
  const target = all.length ? pick(random, all).block : undefined;
  const choice = random();
  if (choice < 0.35 || !target) {
    const block = newBlock(random);
    const parent = pick(random, containers);
    const size = parent === null ? tree.blocks.length : ((all.find(entry => entry.block.id === parent)?.block as ContainerBlock).children.length ?? 0);
    return block && { op: 'insert', parent, index: Math.floor(random() * (size + 1)), block };
  }
  if (choice < 0.45) return { op: 'remove', id: target.id };
  if (choice < 0.6) return { op: 'move', id: target.id, parent: pick(random, containers), index: Math.floor(random() * 3) };
  if (choice < 0.8) return { op: 'setText', id: target.id, value: text(random) };
  if (choice < 0.9) return { op: 'setAttrs', id: target.id, attrs: target.type === 'heading' ? { level: 1 + Math.floor(random() * 6) } : { alt: text(random) } };
  return { op: 'duplicate', id: target.id };
};

/** A random tree, the operations that made it, and their inverses in the order that undoes them. */
const randomTree = (seed: number, steps: number) => {
  const random = generator(seed);
  let tree = START;
  const undo: BlockOperation[] = [];
  let applied = 0;
  for (let i = 0; i < steps; i++) {
    const operation = randomOperation(random, tree);
    if (!operation) continue;
    const result = model.apply(tree, operation);
    if (!result.ok) continue;
    applied++;
    tree = result.tree;
    undo.unshift(...result.inverse);
  }
  return { tree, undo, applied };
};

const shape = (tree: BlockTree) => model.toJSON(tree).blocks;

describe('random trees', () => {
  it('are written and read back as themselves; writing is a fixed point', () => {
    let applied = 0;
    let opaque = 0;
    for (let seed = 1; seed <= 300; seed++) {
      const { tree, applied: count } = randomTree(seed, 40);
      applied += count;
      walkBlocks(tree.blocks, block => block.kind === 'opaque' && opaque++);
      const value = model.serialize(tree);
      const read = model.parse(value);
      expect(read.losses, `seed ${seed}`).toEqual([]);
      expect(shape(read.tree), `seed ${seed}`).toEqual(shape(tree));
      expect(model.serialize(read.tree), `seed ${seed}`).toBe(value);
    }
    // The operations did something, and the trees kept opaque blocks.
    expect(applied).toBeGreaterThan(300 * 15);
    expect(opaque).toBeGreaterThan(300);
  });

  it('go through JSON, as an object and as text, unchanged', () => {
    for (let seed = 1; seed <= 150; seed++) {
      const { tree } = randomTree(seed, 40);
      const json = model.toJSON(tree);
      for (const input of [json, JSON.stringify(json)]) {
        const result = model.fromJSON(input);
        if (!result.ok) throw new Error(result.error);
        expect(result.losses, `seed ${seed}`).toEqual([]);
        expect(model.toJSON(result.tree), `seed ${seed}`).toEqual(json);
      }
    }
  });

  it('are undone by the inverse operations, to the tree they started from', () => {
    for (let seed = 1; seed <= 150; seed++) {
      const { tree, undo } = randomTree(seed, 40);
      const result = model.apply(tree, undo);
      if (!result.ok) throw new Error(`seed ${seed}: ${result.error.message}`);
      expect(model.serialize(result.tree), `seed ${seed}`).toBe(model.serialize(START));
      const ids = (blocks: readonly Block[]) => {
        const list: string[] = [];
        walkBlocks(blocks, block => list.push(block.id));
        return list;
      };
      expect(ids(result.tree.blocks), `seed ${seed}`).toEqual(ids(START.blocks));
    }
  });

  it('keep ids unique', () => {
    for (let seed = 1; seed <= 100; seed++) {
      const ids = new Set<string>();
      let count = 0;
      walkBlocks(randomTree(seed, 60).tree.blocks, block => (ids.add(block.id), count++));
      expect(ids.size).toBe(count);
    }
  });

  it('list as targets of a block exactly the other containers where it moves, and moved there, it reads back as itself', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const { tree } = randomTree(seed, 40);
      const blocks: Block[] = [];
      walkBlocks(tree.blocks, block => blocks.push(block));
      const containers = blocks.filter(block => block.kind === 'container');
      for (const block of blocks.filter((_, i) => i % 3 === 0)) {
        const targets = new Set(model.moveTargets(tree, block.id));
        const own = containers.find(container => (container as ContainerBlock).children.includes(block))?.id;
        for (const parent of [null, ...containers.map(container => container.id)]) {
          const result = model.apply(tree, { op: 'move', id: block.id, parent, index: 0 });
          if (parent !== null && parent !== own) expect(result.ok, `${seed} ${block.id} into ${parent}`).toBe(targets.has(parent));
          if (!result.ok) continue;
          const written = model.serialize(result.tree);
          expect(shape(model.parse(written).tree), `${seed} ${block.id} into ${parent}`).toEqual(shape(result.tree));
        }
      }
    }
  });
});

const PIECES = [
  '<!-- km:paragraph -->',
  '<!-- /km:paragraph -->',
  '<!-- km:columns -->',
  '<!-- /km:columns -->',
  '<!-- km:column -->',
  '<!-- /km:column -->',
  '<!-- km:separator /-->',
  '<!-- km:heading {"level":3} -->',
  '<!-- /km:heading -->',
  '<!-- km:acme/x -->',
  '<!-- /km:acme/x -->',
  '<!-- km:image {"src":"javascript:x"} /-->',
  '<!-- km:paragraph {bad} -->',
  '<!--',
  '-->',
  '<!-- ',
  'km:',
  '/km:',
  '{"a":',
  '}',
  '\\',
  ' ',
  '\n',
  '\r\n',
];

describe('random values', () => {
  it('read into a tree that writes a fixed point, keep every word, and never throw', () => {
    for (let seed = 1; seed <= 2000; seed++) {
      const random = generator(seed);
      const words: string[] = [];
      const value = Array.from({ length: Math.floor(random() * 30) }, (_, i) => {
        if (random() < 0.3) {
          words.push(`zq${i}`);
          return `zq${i}`;
        }
        return pick(random, PIECES);
      }).join('');
      const first = model.parse(value);
      const written = model.serialize(first.tree);
      const again = model.parse(written);
      expect(shape(again.tree), JSON.stringify(value)).toEqual(shape(first.tree));
      expect(model.serialize(again.tree), JSON.stringify(value)).toBe(written);
      for (const word of words) expect(written, `${JSON.stringify(value)}: ${word}`).toContain(word);
    }
  });

  it('never throw on any prefix of a value', () => {
    const value = model.serialize(randomTree(7, 60).tree);
    for (let end = 0; end <= value.length; end++) {
      const read = model.parse(value.slice(0, end));
      const written = model.serialize(read.tree);
      expect(model.serialize(model.parse(written).tree)).toBe(written);
    }
  });
});
