// What one way into a tree accepts, the others read back (KM-31, review of PR #34): opaque blocks are self-contained and
// never change the blocks around them, wherever they move; the bounds on attributes and on the number of blocks are the
// same for reading a value, reading JSON, making a block and operations; inverse operations always restore.

import { describe, expect, it } from 'vitest';
import { fixtureRegistry } from '../fixtures/block-types';
import { MAX_ATTRS_LENGTH, MAX_BLOCKS, createBlockModel, defineBlockType, emptyTree, findBlock, walkBlocks } from '../../src/core/blocks';
import type { Block, BlockOperation, BlockTree, ContainerBlock, OpaqueBlock, TextBlock } from '../../src/core/blocks';

/** The fixtures, with a container that holds any content (`group`) and a text block with attributes (`note`, `data`). */
const testModel = () => {
  const registry = fixtureRegistry();
  registry.register(defineBlockType({ name: 'group', label: 'Group', container: { groups: ['content'] } }));
  registry.register(defineBlockType({ name: 'note', label: 'Note', attrs: { body: { type: 'string', default: '' } }, text: { defaultType: 'plain' } }));
  registry.register(defineBlockType({ name: 'data', label: 'Data', attrs: { v: { type: 'json', default: null } } }));
  return { registry, model: createBlockModel({ registry }) };
};
const { model } = testModel();
const shape = (tree: BlockTree) => model.toJSON(tree).blocks;
const countOf = (tree: BlockTree) => {
  let count = 0;
  walkBlocks(tree.blocks, () => count++);
  return count;
};

/** Writes a tree, reads it, writes it again: the same string, and the same tree. */
const expectStable = (tree: BlockTree) => {
  const value = model.serialize(tree);
  const read = model.parse(value);
  expect(shape(read.tree)).toEqual(shape(tree));
  expect(read.losses).toEqual([]);
  expect(model.serialize(read.tree)).toBe(value);
  return value;
};

/** Applies operations, expecting them to be applied, and their inverse to give back the tree as it was. */
const applied = (tree: BlockTree, operations: BlockOperation | BlockOperation[]): BlockTree => {
  const result = model.apply(tree, operations);
  if (!result.ok) throw new Error(result.error.message);
  const undone = model.apply(result.tree, result.inverse);
  if (!undone.ok) throw new Error(`undo: ${undone.error.message}`);
  expect(JSON.stringify(undone.tree)).toBe(JSON.stringify(tree));
  const redone = model.apply(undone.tree, undone.inverse);
  if (!redone.ok) throw new Error(`redo: ${redone.error.message}`);
  expect(JSON.stringify(redone.tree)).toBe(JSON.stringify(result.tree));
  return result.tree;
};

const O = (name: string) => `<!-- km:${name} -->`;
const C = (name: string) => `<!-- /km:${name} -->`;
const COLUMNS = `${O('columns')}\n${O('column')}\n${C('column')}\n${O('column')}\n${O('separator')}\n${C('column')}\n${C('columns')}`;

describe('an opaque block left open', () => {
  it.each([
    ['of a type not registered, holding one of its name', `${O('acme/x')}${O('acme/x')}hi`],
    ['misplaced, holding one of its name', `${O('column')}${O('column')}hi`],
    ['holding a chain left open', `${O('acme/x')}${O('acme/y')}${O('acme/x')}${O('acme/z')}hi`],
  ])('%s gets the closing delimiters of all it leaves open, and is stable', (_, value) => {
    const { tree } = model.parse(value);
    expect(tree.blocks).toHaveLength(1);
    expect(tree.blocks[0].kind).toBe('opaque');
    expectStable(tree);
  });

  it('does not take the blocks after it, once written', () => {
    const { tree } = model.parse(`${O('acme/x')}${O('acme/x')}hi`);
    const paragraph = model.createBlock('paragraph', { value: 'NEW USER TEXT' }).block as Block;
    const after = applied(tree, { op: 'insert', parent: null, index: 1, block: paragraph });
    expect(shape(model.parse(model.serialize(after)).tree)[1]).toEqual({ type: 'paragraph', textType: 'plain', value: 'NEW USER TEXT' });
    expectStable(after);
    applied(tree, { op: 'remove', id: tree.blocks[0].id });
  });
});

describe('an opaque block that holds a closing delimiter of no block', () => {
  const value = `${O('acme/x')}\n${C('columns')}\n<!-- km:image {"src":"/forged.png"} /-->\n${C('acme/x')}\n${COLUMNS}`;

  it('keeps it as text in its source, escaped, so that it closes nothing where the block moves', () => {
    const { tree } = model.parse(value);
    const source = (tree.blocks[0] as OpaqueBlock).source;
    expect(source).toBe(`${O('acme/x')}\n<!--\\ /km:columns -->\n<!-- km:image {"src":"/forged.png"} /-->\n${C('acme/x')}`);
    const column = (tree.blocks[1] as ContainerBlock).children[0];
    expect(model.moveTargets(tree, tree.blocks[0].id)).toContain(column.id);
    const moved = applied(tree, { op: 'move', id: tree.blocks[0].id, parent: column.id, index: 0 });
    expect(expectStable(moved)).not.toContain('<!-- /km:columns -->\n<!-- km:image');
    expect(shape(model.parse(model.serialize(moved)).tree)).toHaveLength(1);
  });

  it('from JSON, too', () => {
    const json = {
      format: 'k-meleon/blocks',
      version: 1,
      blocks: [
        {
          type: 'columns',
          children: [
            { type: 'column', children: [{ type: 'acme/x', source: `${O('acme/x')}\n${C('columns')}\n${C('acme/x')}` }] },
            { type: 'column', children: [] },
          ],
        },
      ],
    };
    const result = model.fromJSON(json);
    if (!result.ok) throw new Error(result.error);
    expect(result.losses).toEqual([]);
    expect(((result.tree.blocks[0] as ContainerBlock).children[0] as ContainerBlock).children[0]).toMatchObject({
      kind: 'opaque',
      source: `${O('acme/x')}\n<!--\\ /km:columns -->\n${C('acme/x')}`,
    });
    expectStable(result.tree);
    // In a block of a type not registered, the source of an entry is kept as one block, self-contained.
    const nested = model.fromJSON({ format: 'k-meleon/blocks', version: 1, blocks: [{ type: 'acme/y', children: [{ type: 'acme/x', source: `${O('acme/x')}${C('acme/y')}` }] }] });
    expect(nested.ok && nested.tree.blocks).toHaveLength(1);
    expect(nested.ok && (nested.tree.blocks[0] as OpaqueBlock).source).toBe(`${O('acme/y')}\n${O('acme/x')}<!--\\ /km:acme/y -->\n${C('acme/x')}\n${C('acme/y')}`);
  });

  it('inside a container that moves', () => {
    const { tree } = model.parse(`${O('group')}${O('acme/x')}${C('columns')}${C('acme/x')}${C('group')}\n${COLUMNS}`);
    const column = (tree.blocks[1] as ContainerBlock).children[0];
    expectStable(applied(tree, { op: 'move', id: tree.blocks[0].id, parent: column.id, index: 0 }));
  });
});

describe('an opaque block and the depth', () => {
  it('may not move where what it holds would be deeper than blocks nest', () => {
    const { tree } = model.parse(`${O('group').repeat(1020)}${C('group').repeat(1020)}\n${O('group')}${O('acme/x').repeat(5)}${C('acme/x').repeat(5)}${C('group')}`);
    let deepest: Block | undefined;
    walkBlocks(tree.blocks, (block, depth) => depth === 1020 && (deepest = block));
    const result = model.apply(tree, { op: 'move', id: tree.blocks[1].id, parent: (deepest as Block).id, index: 0 });
    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe('too-deep');
    expect(model.moveTargets(tree, tree.blocks[1].id)).not.toContain((deepest as Block).id);
  });

  it('keeps the blocks too deep where it was read as text, escaped', () => {
    const { tree } = model.parse(`${O('group').repeat(1023)}${O('acme/x')}${O('acme/x')}${O('acme/x')}x${C('acme/x')}${C('acme/x')}`);
    let opaque: OpaqueBlock | undefined;
    walkBlocks(tree.blocks, block => block.kind === 'opaque' && (opaque = block));
    expect(opaque?.source).toBe(`${O('acme/x')}<!--\\ km:acme/x --><!--\\ km:acme/x -->x${C('acme/x')}`);
    expectStable(tree);
  });
});

describe('where an opaque block may go', () => {
  const { tree } = model.parse(`${O('acme/x')}${C('acme/x')}\n${COLUMNS}\n${O('group')}${C('group')}`);
  const columns = tree.blocks[1] as ContainerBlock;

  it('only where its type, as one in the group content, would be taken', () => {
    expect(model.moveTargets(tree, tree.blocks[0].id)).toEqual([columns.children[0].id, columns.children[1].id, tree.blocks[2].id]);
    expect(model.apply(tree, { op: 'move', id: tree.blocks[0].id, parent: columns.id, index: 0 }).error?.code).toBe('not-allowed');
  });

  it('with a source that names its type', () => {
    const forged = { id: 'forged', type: 'paragraph', kind: 'opaque', source: '<!-- km:acme/x /-->' } as Block;
    expect(model.apply(emptyTree(), { op: 'insert', parent: null, index: 0, block: forged }).error?.code).toBe('opaque');
    const fine = { id: 'fine', type: 'acme/x', kind: 'opaque', source: '<!-- km:acme/x /-->' } as Block;
    expect(model.apply(emptyTree(), { op: 'insert', parent: null, index: 0, block: fine }).ok).toBe(true);
  });

  it('with a self-contained source', () => {
    for (const source of [`${O('acme/x')}`, `${O('acme/x')}${C('columns')}${C('acme/x')}`, `${O('acme/x')}${C('acme/x')}x`, `x${O('acme/x')}${C('acme/x')}`]) {
      const block = { id: 'o', type: 'acme/x', kind: 'opaque', source } as Block;
      expect(model.apply(emptyTree(), { op: 'insert', parent: null, index: 0, block }).error?.code, source).toBe('opaque');
    }
  });
});

describe('the length of attributes', () => {
  it('is measured as written, the same when making a block, reading a value and reading JSON', () => {
    expect(model.createBlock('note', { attrs: { body: '<'.repeat(12_000) } }).error?.code).toBe('too-large');
    expect(model.createBlock('note', { attrs: { body: 'a'.repeat(MAX_ATTRS_LENGTH - 11) }, textType: 'markdown' }).error?.code).toBe('too-large');
    const fits = model.createBlock('note', { attrs: { body: 'a'.repeat(MAX_ATTRS_LENGTH - 11) } });
    expect(fits.ok).toBe(true);
    const tree = applied(emptyTree(), { op: 'insert', parent: null, index: 0, block: fits.block as Block });
    expectStable(tree);
    const json = model.fromJSON(model.toJSON(tree));
    expect(json.ok && json.losses).toEqual([]);
    expect(model.apply(tree, { op: 'setText', id: tree.blocks[0].id, textType: 'markdown' }).error?.code).toBe('too-large');
  });

  it('of attributes that read short and write long: dropped when reading, and reported', () => {
    const value = `<!-- km:data {"v":[${'1e20,'.repeat(10_000)}1]} /-->`;
    const { tree, losses } = model.parse(value);
    expect(losses).toEqual([{ kind: 'attr', name: 'data.*', count: 1, fallback: 'defaults' }]);
    expectStable(tree);
    applied(tree, { op: 'remove', id: tree.blocks[0].id });
    const json = model.fromJSON({ format: 'k-meleon/blocks', version: 1, blocks: [{ type: 'data', attrs: { v: Array.from({ length: 10_001 }, () => 1e20) } }] });
    expect(json.ok && json.losses).toEqual([{ kind: 'attr', name: 'data.*', count: 1, fallback: 'defaults' }]);
  });
});

describe('inverse operations', () => {
  const column = `${O('column')}\n${O('separator')}\n${C('column')}\n`;
  const columnsOf = (count: number) => model.parse(`${O('columns')}\n${column.repeat(count)}${C('columns')}\n${O('columns')}\n${column.repeat(3)}${C('columns')}`).tree;

  it('restore a container out of its bounds, as it was read', () => {
    const one = columnsOf(1);
    const column = (one.blocks[0] as ContainerBlock).children[0];
    applied(one, { op: 'insert', parent: one.blocks[0].id, index: 0, block: model.createBlock('column').block as Block });
    applied(one, { op: 'duplicate', id: column.id });
    // Into a container below its bounds, and back.
    applied(one, { op: 'move', id: (one.blocks[1] as ContainerBlock).children[0].id, parent: one.blocks[0].id, index: 1 });
    const five = columnsOf(5);
    applied(five, { op: 'remove', id: (five.blocks[0] as ContainerBlock).children[0].id });
  });

  it('refuse what takes a container further from its bounds', () => {
    const one = columnsOf(1);
    expect(model.apply(one, { op: 'remove', id: (one.blocks[0] as ContainerBlock).children[0].id }).error?.code).toBe('too-few');
    const five = columnsOf(5);
    expect(model.apply(five, { op: 'duplicate', id: (five.blocks[0] as ContainerBlock).children[0].id }).error?.code).toBe('too-many');
  });

  it('restore a block of a type registered since', () => {
    const { registry, model: late } = testModel();
    const { tree } = late.parse('<!-- km:acme/x /-->');
    const removed = late.apply(tree, { op: 'remove', id: tree.blocks[0].id });
    registry.register(defineBlockType({ name: 'acme/x', label: 'X' }));
    const undone = late.apply(removed.tree as BlockTree, removed.inverse as BlockOperation[]);
    expect(undone.ok).toBe(true);
    expect(undone.tree?.blocks[0]).toBe(tree.blocks[0]);
    // An insert of the same block by hand is checked: it would not read back as itself.
    expect(late.apply(removed.tree as BlockTree, { op: 'insert', parent: null, index: 0, block: tree.blocks[0] }).error?.code).toBe('opaque');
  });

  it('are frozen', () => {
    const { tree } = model.parse('<!-- km:separator /-->');
    const result = model.apply(tree, { op: 'remove', id: tree.blocks[0].id });
    expect(Object.isFrozen(result.inverse?.[0])).toBe(true);
  });
});

describe('the bounds of new containers', () => {
  it('hold for blocks made by hand, inserted or put in the place of another', () => {
    const column = () => model.createBlock('column').block as Block;
    const tree = applied(emptyTree(), { op: 'insert', parent: null, index: 0, block: model.createBlock('columns').block as Block });
    for (const count of [0, 1, 5]) {
      const block = { id: `c${count}`, type: 'columns', kind: 'container', attrs: {}, children: Array.from({ length: count }, column) } as Block;
      const code = count < 2 ? 'too-few' : 'too-many';
      expect(model.apply(tree, { op: 'insert', parent: null, index: 0, block }).error?.code).toBe(code);
      expect(model.apply(tree, { op: 'replace', id: tree.blocks[0].id, block }).error?.code).toBe(code);
    }
  });
});

describe('the number of blocks', () => {
  it('of a value is at most MAX_BLOCKS, text blocks counted; the rest is one text block, and reported', () => {
    const { tree, losses } = model.parse('<!-- km:separator /-->a'.repeat(100_000));
    expect(countOf(tree)).toBe(MAX_BLOCKS);
    const last = tree.blocks[tree.blocks.length - 1] as TextBlock;
    expect(last.kind).toBe('text');
    expect(last.value.startsWith('a<!-- km:separator /-->a')).toBe(true);
    expect(losses.map(loss => loss.name).sort()).toEqual(['paragraph', 'separator']);
    expect(losses.reduce((sum, loss) => sum + loss.count, 0)).toBe(200_000 - (MAX_BLOCKS - 1));
    expectStable(tree);
    expect(model.apply(tree, { op: 'insert', parent: null, index: 0, block: model.createBlock('separator').block as Block }).error?.code).toBe('too-large');
    applied(tree, { op: 'remove', id: tree.blocks[0].id });
  });

  it('of JSON is at most MAX_BLOCKS, opaque blocks counted, and what is past it reported', () => {
    const result = model.fromJSON({ format: 'k-meleon/blocks', version: 1, blocks: Array.from({ length: 150_000 }, () => ({ type: 'acme/x' })) });
    expect(result.ok && countOf(result.tree)).toBe(MAX_BLOCKS);
    expect(result.ok && result.losses).toEqual([{ kind: 'block', name: 'acme/x', count: 50_000 }]);
  });

  it('counts an opaque block as one, whatever its source holds', () => {
    const { tree } = model.parse(`${O('acme/x')}${'<!-- km:separator /-->'.repeat(60_000)}${C('acme/x')}\n${O('paragraph')}\nafter\n${C('paragraph')}`);
    const doubled = applied(tree, { op: 'duplicate', id: tree.blocks[0].id });
    expect(shape(model.parse(model.serialize(doubled)).tree)[2]).toEqual({ type: 'paragraph', textType: 'plain', value: 'after' });
    expectStable(doubled);
  });
});

describe('making a block', () => {
  it('of a type whose min would fill it without end is refused', () => {
    const self = createBlockModel({ registry: fixtureRegistry() });
    self.registry.register(defineBlockType({ name: 'loop', label: 'Loop', container: { types: ['loop'], min: 1 } }));
    expect(self.createBlock('loop').error?.code).toBe('too-deep');
    self.registry.register(defineBlockType({ name: 'ping', label: 'Ping', container: { types: ['pong'], min: 1 } }));
    self.registry.register(defineBlockType({ name: 'pong', label: 'Pong', container: { types: ['ping'], min: 1 } }));
    expect(self.createBlock('ping').error?.code).toBe('too-deep');
    self.registry.register(defineBlockType({ name: 'wide', label: 'Wide', container: { types: ['wider'], min: 1000 } }));
    self.registry.register(defineBlockType({ name: 'wider', label: 'Wider', container: { types: ['separator'], min: 1000 } }));
    expect(self.createBlock('wide').error?.code).toBe('too-large');
  });
});

describe('JSON entries', () => {
  it('report the children of an entry that cannot have them', () => {
    const result = model.fromJSON({
      format: 'k-meleon/blocks',
      version: 1,
      blocks: [
        { type: 'acme/x', value: 'v', children: [{ type: 'paragraph', value: 'LOST' }] },
        { type: 'paragraph', value: 'w', children: [{ type: 'separator' }] },
      ],
    });
    expect(result.ok && result.losses).toEqual([
      { kind: 'block', name: 'paragraph', count: 1 },
      { kind: 'block', name: 'separator', count: 1 },
    ]);
  });

  it('report a loss once', () => {
    const result = model.fromJSON({ format: 'k-meleon/blocks', version: 1, blocks: [{ type: 'acme/x', children: [{ type: 'acme/y', attrs: 5 }] }] });
    expect(result.ok && result.losses).toEqual([{ kind: 'attr', name: 'acme/y.*', count: 1 }]);
  });
});

describe('text types', () => {
  it('are names that are not keys of objects', () => {
    const { tree, losses } = model.parse('<!-- km:paragraph {"textType":"constructor"} -->\nx\n<!-- /km:paragraph -->');
    expect((tree.blocks[0] as TextBlock).textType).toBe('plain');
    expect(losses).toEqual([{ kind: 'attr', name: 'paragraph.textType', count: 1, fallback: 'plain' }]);
    expect(model.createBlock('note', { textType: 'prototype' }).ok).toBe(false);
  });
});

describe('a tree with an index kept', () => {
  it('gives the same results as a tree read again', () => {
    let tree = model.parse(`${COLUMNS}\n${O('group')}${O('paragraph')}a${C('paragraph')}${C('group')}`).tree;
    const paragraph = model.createBlock('paragraph', { value: 'p' }).block as Block;
    tree = (model.apply(tree, { op: 'insert', parent: tree.blocks[1].id, index: 0, block: paragraph }) as { tree: BlockTree }).tree;
    // A no-op on the tree, then an operation: both on the same tree.
    expect(model.apply(tree, { op: 'move', id: paragraph.id, parent: tree.blocks[1].id, index: 0 }).tree).toBe(tree);
    const moved = model.apply(tree, { op: 'move', id: paragraph.id, parent: (tree.blocks[0] as ContainerBlock).children[0].id, index: 0 });
    expect(moved.ok && findBlock(moved.tree, paragraph.id)).toBe(paragraph);
    expect(moved.ok && countOf(moved.tree)).toBe(countOf(tree));
  });
});
